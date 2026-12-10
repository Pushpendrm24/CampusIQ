"""Rollback-only PostgreSQL migration rehearsal.

This command never commits its target transaction. It requires the dedicated
CAMPIQ_REHEARSAL_DATABASE_URL setting and a database name containing
"rehearsal"; it never reads CAMPIQ_DATABASE_URL or the application's engine.
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.engine import URL, make_url
from sqlalchemy.sql.sqltypes import Boolean, Date, DateTime, Float, Integer, JSON, String, Text

from backend.app import models  # noqa: F401 - register all table metadata
from backend.app.database import Base

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "data" / "campiq.db"
REPORT_DIR = ROOT / "data" / "migration-reports"


def _safe_url(raw: str) -> URL:
    url = make_url(raw)
    if url.drivername not in {"postgresql", "postgresql+psycopg"}:
        raise ValueError("Rehearsal target must be PostgreSQL.")
    if not url.database or "rehearsal" not in url.database.lower():
        raise ValueError("Target database name must explicitly contain 'rehearsal'.")
    if url.database.lower() in {"campiq", "production", "campiq_prod"}:
        raise ValueError("Production-like database name refused.")
    return url


def _affinity(value: Any) -> str:
    if isinstance(value, Boolean):
        return "boolean"
    if isinstance(value, Integer):
        return "integer"
    if isinstance(value, Float):
        return "float"
    if isinstance(value, DateTime):
        return "datetime"
    if isinstance(value, Date):
        return "date"
    if isinstance(value, (JSON,)):
        return "json"
    if isinstance(value, (String, Text)):
        return "text"
    return type(value).__name__.lower()


def _sqlite_affinity(declaration: str | None) -> str:
    value = str(declaration or "").upper()
    if "JSON" in value:
        return "json"
    if "BOOL" in value:
        return "boolean"
    if "INT" in value:
        return "integer"
    if any(token in value for token in ("CHAR", "CLOB", "TEXT")):
        return "text"
    if any(token in value for token in ("REAL", "FLOA", "DOUB")):
        return "float"
    if "DATE" in value or "TIME" in value:
        return "datetime" if "TIME" in value else "date"
    return "text"


def _schema_issues(source_engine) -> list[str]:
    source_inspector = inspect(source_engine)
    expected = set(Base.metadata.tables)
    actual = set(source_inspector.get_table_names())
    issues: list[str] = []
    for name in sorted(expected - actual):
        issues.append(f"SQLite source missing modeled table: {name}")
    for name in sorted(actual - expected):
        issues.append(f"SQLite source has unmodeled table: {name}")
    for name in sorted(expected & actual):
        table = Base.metadata.tables[name]
        source_columns = {item["name"]: item for item in source_inspector.get_columns(name)}
        expected_columns = set(table.columns.keys())
        if set(source_columns) != expected_columns:
            issues.append(
                f"{name}: column mismatch; missing={sorted(expected_columns-set(source_columns))}; "
                f"extra={sorted(set(source_columns)-expected_columns)}"
            )
            continue
        for column in table.columns:
            found = source_columns[column.name]
            expected_type = _affinity(column.type)
            actual_type = _sqlite_affinity(found.get("type"))
            # SQLite stores SQLAlchemy booleans as INTEGER and dates as text.
            compatible = actual_type == expected_type or (
                expected_type == "boolean" and actual_type == "integer"
            )
            if not compatible:
                issues.append(
                    f"{name}.{column.name}: incompatible type "
                    f"{found.get('type')} (SQLite affinity {actual_type}; expected {expected_type})"
                )
            if bool(found.get("nullable", True)) != bool(column.nullable):
                issues.append(f"{name}.{column.name}: nullability differs from model")
        source_pk = tuple(source_inspector.get_pk_constraint(name).get("constrained_columns") or ())
        expected_pk = tuple(column.name for column in table.primary_key.columns)
        if set(source_pk) != set(expected_pk):
            issues.append(f"{name}: primary-key columns differ")
        expected_fks = {
            (tuple(fk.parent.name for fk in constraint.elements),
             tuple(fk.column.name for fk in constraint.elements),
             tuple(fk.ondelete.upper() if fk.ondelete else None for fk in constraint.elements))
            for constraint in table.foreign_key_constraints
        }
        source_fks = {
            (tuple(item.get("constrained_columns") or ()),
             tuple(item.get("referred_columns") or ()),
             tuple((item.get("options") or {}).get("ondelete", "").upper() or None
                   for _ in (item.get("constrained_columns") or ())))
            for item in source_inspector.get_foreign_keys(name)
        }
        if expected_fks != source_fks:
            issues.append(f"{name}: foreign-key definitions differ from model")
        expected_unique = {
            tuple(constraint.columns.keys())
            for constraint in table.constraints
            if constraint.__class__.__name__ == "UniqueConstraint"
        }
        source_unique = {
            tuple(item.get("column_names") or ())
            for item in source_inspector.get_unique_constraints(name)
        }
        if expected_unique != source_unique:
            issues.append(f"{name}: unique constraints differ from model")
        def normalize_sql(value: str | None) -> str:
            return "".join((value or "").lower().replace('"', "").split())

        expected_checks = {
            normalize_sql(str(constraint.sqltext))
            for constraint in table.constraints
            if constraint.__class__.__name__ == "CheckConstraint"
        }
        source_checks = {
            normalize_sql(item.get("sqltext"))
            for item in source_inspector.get_check_constraints(name)
        }
        if expected_checks != source_checks:
            issues.append(f"{name}: check constraints differ from model")
        expected_indexes = {
            (tuple(index.columns.keys()), bool(index.unique))
            for index in table.indexes
        }
        source_indexes = {
            (tuple(item.get("column_names") or ()), bool(item.get("unique")))
            for item in source_inspector.get_indexes(name)
        }
        # Unique constraints may also appear as SQLite indexes; compare modeled
        # ordinary indexes separately from unique constraints.
        if expected_indexes != source_indexes:
            issues.append(f"{name}: indexes differ from model")
    return issues


def _canonical(value: Any) -> Any:
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, bytes):
        return {"bytes_sha256": hashlib.sha256(value).hexdigest()}
    if isinstance(value, dict):
        return {str(key): _canonical(value[key]) for key in sorted(value)}
    if isinstance(value, (list, tuple)):
        return [_canonical(item) for item in value]
    return value


def _row_fingerprints(connection, table) -> list[str]:
    columns = list(table.primary_key.columns)
    order = columns or list(table.columns)
    results = []
    for row in connection.execute(table.select().order_by(*order)).mappings():
        payload = json.dumps(_canonical(dict(row)), sort_keys=True, separators=(",", ":"))
        results.append(hashlib.sha256(payload.encode()).hexdigest())
    return results


def _counts(connection, tables: list[str]) -> dict[str, int]:
    return {
        name: int(connection.execute(text(f'SELECT COUNT(*) FROM "{name}"')).scalar_one())
        for name in tables
    }


def _check_target_empty(engine) -> list[str]:
    inspector = inspect(engine)
    relations = (
        set(inspector.get_table_names())
        | set(inspector.get_view_names())
        | set(inspector.get_materialized_view_names())
    )
    sequences = set(inspector.get_sequence_names())
    schemas = set(inspector.get_schema_names()) - {"information_schema", "pg_catalog"}
    # A dedicated rehearsal database must have no user tables, views, or
    # non-public schemas. PostgreSQL's default public schema is permitted.
    user_schemas = schemas - {"public"}
    issues = [f"Unexpected target relation: {name}" for name in sorted(relations)]
    issues.extend(f"Unexpected target sequence: {name}" for name in sorted(sequences))
    issues.extend(f"Unexpected target schema: {name}" for name in sorted(user_schemas))
    return issues


def _write_report(report: dict[str, Any]) -> Path:
    REPORT_DIR.mkdir(mode=0o700, parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S_%f")
    report_path = REPORT_DIR / f"postgres_rehearsal_{stamp}.json"
    report_path.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
    report_path.chmod(0o600)
    return report_path


def _verify_foreign_keys(connection) -> dict[str, int]:
    results: dict[str, int] = {}
    for table in Base.metadata.sorted_tables:
        for fk in table.foreign_key_constraints:
            pairs = list(fk.elements)
            local = ", ".join(f'"{item.parent.name}"' for item in pairs)
            remote_table = pairs[0].column.table.name
            remote = ", ".join(f'r."{item.column.name}"' for item in pairs)
            condition = " AND ".join(
                f't."{item.parent.name}" = r."{item.column.name}"' for item in pairs
            )
            stmt = text(
                f'SELECT COUNT(*) FROM "{table.name}" t LEFT JOIN "{remote_table}" r '
                f'ON {condition} WHERE t.{local.split(", ")[0]} IS NOT NULL '
                f'AND r.{remote.split(", ")[0]} IS NULL'
            )
            failures = int(connection.execute(stmt).scalar_one())
            results[f"{table.name}->{remote_table}"] = failures
    return results


def _target_schema_issues(connection) -> list[str]:
    inspector = inspect(connection)
    issues: list[str] = []
    actual_tables = set(inspector.get_table_names())
    expected_tables = set(Base.metadata.tables)
    if actual_tables != expected_tables:
        issues.append(
            f"Target table set differs: missing={sorted(expected_tables-actual_tables)}, "
            f"extra={sorted(actual_tables-expected_tables)}"
        )
    for name in sorted(expected_tables & actual_tables):
        table = Base.metadata.tables[name]
        actual_columns = {item["name"] for item in inspector.get_columns(name)}
        if actual_columns != set(table.columns.keys()):
            issues.append(f"{name}: target columns differ from model")
        actual_pk = set(inspector.get_pk_constraint(name).get("constrained_columns") or ())
        expected_pk = {column.name for column in table.primary_key.columns}
        if actual_pk != expected_pk:
            issues.append(f"{name}: target primary key differs from model")
        expected_fks = {
            (tuple(fk.parent.name for fk in constraint.elements),
             tuple(fk.column.table.name for fk in constraint.elements),
             tuple(fk.column.name for fk in constraint.elements),
             tuple(fk.ondelete.upper() if fk.ondelete else None for fk in constraint.elements))
            for constraint in table.foreign_key_constraints
        }
        actual_fks = {
            (tuple(item.get("constrained_columns") or ()),
             (item.get("referred_table"),),
             tuple(item.get("referred_columns") or ()),
             tuple((item.get("options") or {}).get("ondelete", "").upper() or None
                   for _ in (item.get("constrained_columns") or ()))
            )
            for item in inspector.get_foreign_keys(name)
        }
        if expected_fks != actual_fks:
            issues.append(f"{name}: target foreign keys differ from model")
        expected_unique = {
            tuple(constraint.columns.keys())
            for constraint in table.constraints
            if constraint.__class__.__name__ == "UniqueConstraint"
        }
        actual_unique = {
            tuple(item.get("column_names") or ())
            for item in inspector.get_unique_constraints(name)
        }
        if expected_unique != actual_unique:
            issues.append(f"{name}: target unique constraints differ from model")
        normalize_sql = lambda value: "".join((value or "").lower().replace('"', "").split())
        expected_checks = {
            normalize_sql(str(constraint.sqltext))
            for constraint in table.constraints
            if constraint.__class__.__name__ == "CheckConstraint"
        }
        actual_checks = {
            normalize_sql(item.get("sqltext"))
            for item in inspector.get_check_constraints(name)
        }
        if expected_checks != actual_checks:
            issues.append(f"{name}: target check constraints differ from model")
        expected_indexes = {
            (tuple(index.columns.keys()), bool(index.unique))
            for index in table.indexes
        }
        actual_indexes = {
            (tuple(item.get("column_names") or ()), bool(item.get("unique")))
            for item in inspector.get_indexes(name)
        }
        if expected_indexes != actual_indexes:
            issues.append(f"{name}: target indexes differ from model")
    return issues


def main() -> int:
    raw_url = os.environ.get("CAMPIQ_REHEARSAL_DATABASE_URL")
    if not raw_url:
        report: dict[str, Any] = {
            "mode": "rollback-only rehearsal",
            "status": "blocked; no dedicated PostgreSQL target configured",
            "source": "data/campiq.db",
            "target": "not configured; credentials not read or recorded",
            "source_tables": [],
            "schema_issues": [],
            "pre_migration_counts": {},
            "post_migration_counts": {},
            "foreign_key_violations": {},
            "row_content_mismatches": {},
            "rollback_verified": False,
        }
        if SOURCE.is_file():
            source_engine = create_engine(
                f"sqlite:///file:{SOURCE.resolve()}?mode=ro&uri=true",
                connect_args={"check_same_thread": False},
            )
            try:
                names = sorted(inspect(source_engine).get_table_names())
                report["source_tables"] = names
                report["schema_issues"] = _schema_issues(source_engine)
                with source_engine.connect() as source:
                    report["pre_migration_counts"] = _counts(source, names)
            finally:
                source_engine.dispose()
        path = _write_report(report)
        print(f"Report: {path.relative_to(ROOT)}")
        print("Blocked: set CAMPIQ_REHEARSAL_DATABASE_URL to a separate, disposable PostgreSQL database whose name contains 'rehearsal'.")
        return 2

    try:
        target_url = _safe_url(raw_url)
    except Exception as exc:
        print(f"Blocked: invalid rehearsal target ({exc}).")
        return 2
    if not SOURCE.is_file():
        print("Blocked: expected SQLite source data/campiq.db was not found.")
        return 2

    source_engine = create_engine(
        f"sqlite:///file:{SOURCE.resolve()}?mode=ro&uri=true",
        connect_args={"check_same_thread": False},
    )
    target_engine = create_engine(target_url, pool_pre_ping=True)
    report: dict[str, Any] = {
        "mode": "rollback-only rehearsal",
        "source": "data/campiq.db",
        "target_database": target_url.database,
        "target_host": target_url.host,
        "source_tables": sorted(inspect(source_engine).get_table_names()),
        "schema_issues": [],
        "pre_migration_counts": {},
        "post_migration_counts": {},
        "row_content_mismatches": {},
        "foreign_key_violations": {},
        "rollback_verified": False,
        "status": "failed",
    }
    try:
        source_names = set(report["source_tables"])
        expected_names = set(Base.metadata.tables)
        report["schema_issues"] = _schema_issues(source_engine)
        if len(source_names) != 31 or source_names != expected_names:
            report["schema_issues"].append(
                f"Expected exactly 31 modeled source tables; found {len(source_names)}."
            )
        if report["schema_issues"]:
            raise RuntimeError("SQLite schema compatibility checks failed.")
        target_issues = _check_target_empty(target_engine)
        if target_issues:
            raise RuntimeError("; ".join(target_issues))

        with source_engine.connect() as source:
            report["pre_migration_counts"] = _counts(source, sorted(source_names))
        connection = target_engine.connect()
        transaction = connection.begin()
        try:
            Base.metadata.create_all(bind=connection)
            with source_engine.connect() as source:
                for table in Base.metadata.sorted_tables:
                    rows = source.execute(table.select()).mappings().all()
                    for offset in range(0, len(rows), 500):
                        batch = [dict(row) for row in rows[offset:offset + 500]]
                        if batch:
                            connection.execute(table.insert(), batch)
            # Explicitly set every integer primary-key sequence, including
            # non-id primary keys (which have no sequence and are skipped).
            for table in Base.metadata.sorted_tables:
                for column in table.primary_key.columns:
                    if not isinstance(column.type, Integer) or column.autoincrement is False:
                        continue
                    sequence = connection.execute(
                        text("SELECT pg_get_serial_sequence(:qualified, :column)"),
                        {"qualified": f'public."{table.name}"', "column": column.name},
                    ).scalar_one()
                    if sequence:
                        connection.execute(
                            text("SELECT setval(:sequence, COALESCE((SELECT MAX("
                                 f'"{column.name}"' + f') FROM "{table.name}"), 1), '
                                 f'EXISTS (SELECT 1 FROM "{table.name}"))'),
                            {"sequence": sequence},
                        )
            report["post_migration_counts"] = _counts(connection, sorted(source_names))
            report["target_schema_issues"] = _target_schema_issues(connection)
            report["foreign_key_violations"] = _verify_foreign_keys(connection)
            with source_engine.connect() as source:
                for table in Base.metadata.sorted_tables:
                    before = _row_fingerprints(source, table)
                    after = _row_fingerprints(connection, table)
                    if before != after:
                        report["row_content_mismatches"][table.name] = {
                            "source_rows": len(before), "target_rows": len(after)
                        }
            report["schema_verification"] = {
                "target_tables": sorted(inspect(connection).get_table_names()),
                "primary_keys": "created from the checked SQLAlchemy model metadata",
                "foreign_keys": "created from model metadata; data checked for orphans",
                "unique_constraints_and_indexes": "created from checked model metadata",
                "type_mapping": "SQLite reflected types compared with model affinities",
            }
            with source_engine.connect() as source:
                report["representative_account_session_checks"] = {
                    "accounts": _counts(source, ["accounts"])["accounts"],
                    "account_sessions": _counts(source, ["account_sessions"])["account_sessions"],
                    "account_tokens": _counts(source, ["account_tokens"])["account_tokens"],
                    "account_ids_match": _row_fingerprints(source, Base.metadata.tables["accounts"])
                    == _row_fingerprints(connection, Base.metadata.tables["accounts"]),
                    "session_records_match": _row_fingerprints(
                        source, Base.metadata.tables["account_sessions"]
                    ) == _row_fingerprints(connection, Base.metadata.tables["account_sessions"]),
                    "token_records_match": _row_fingerprints(
                        source, Base.metadata.tables["account_tokens"]
                    ) == _row_fingerprints(connection, Base.metadata.tables["account_tokens"]),
                    "password_hashes_reported": False,
                }
            if report["pre_migration_counts"] != report["post_migration_counts"]:
                raise RuntimeError("Pre/post row counts differ.")
            if report["target_schema_issues"]:
                raise RuntimeError("PostgreSQL schema differs from the expected model.")
            if report["row_content_mismatches"]:
                raise RuntimeError("Row-level source/target fingerprints differ.")
            if any(report["foreign_key_violations"].values()):
                raise RuntimeError("Foreign-key orphan verification failed.")
            transaction.rollback()
        except Exception:
            if transaction.is_active:
                transaction.rollback()
            raise
        finally:
            connection.close()
        report["rollback_verified"] = not bool(_check_target_empty(target_engine))
        if not report["rollback_verified"]:
            raise RuntimeError("Target is not empty after rollback.")
        report["status"] = "passed; all rehearsal DDL and data rolled back"
    except Exception as exc:
        report["error"] = str(exc)
    finally:
        source_engine.dispose()
        target_engine.dispose()

    report_path = _write_report(report)
    print(f"Report: {report_path.relative_to(ROOT)}")
    print(f"Status: {report['status']}")
    if report.get("error"):
        print(f"Error: {report['error']}")
    if report["pre_migration_counts"]:
        for name in sorted(report["pre_migration_counts"]):
            print(f"{name}: source={report['pre_migration_counts'][name]} "
                  f"target={report['post_migration_counts'].get(name, 'not migrated')}")
    return 0 if report["status"].startswith("passed") else 1


if __name__ == "__main__":
    raise SystemExit(main())
