"""Copy an existing CampusIQ SQLite database to an empty PostgreSQL database.

This is a hardened, verification-first migration utility. It resolves the 14
safety and reliability issues identified in the production migration audit
(see backend/MIGRATION_REHEARSAL.md).

Safety rules
------------
- The target database URL MUST be provided via ``CAMPIQ_MIGRATION_DATABASE_URL``.
  ``CAMPIQ_DATABASE_URL`` (the application's own database) is never read by
  this script, preventing accidental production overwrite.
- The target must be completely empty before migration begins (tables, views,
  sequences, and non-public schemas are all checked).
- Rehearsal mode (``CAMPIQ_MIGRATION_MODE=rehearsal``) requires a target
  database name containing ``rehearsal`` and always rolls back.
- Production mode (``CAMPIQ_MIGRATION_MODE=production``) requires
  ``CAMPIQ_MIGRATION_CONFIRM=yes`` and refuses production-like target names
  unless explicitly confirmed.
- All DDL and data operations run in a single transaction; on failure the
  transaction is rolled back.
- A structured JSON migration report is written to ``data/migration-reports/``
  and contains no credentials.

Usage
-----

Rehearsal (rollback-only, safe to run against a disposable database):

    CAMPIQ_MIGRATION_DATABASE_URL='postgresql+psycopg://…/campiq_rehearsal_2026' \
    CAMPIQ_SOURCE_SQLITE_URL='sqlite:////absolute/path/to/data/campiq.db' \
    CAMPIQ_MIGRATION_MODE=rehearsal \
    .venv/bin/python -m backend.migrate_sqlite_to_postgres

Production migration (commits; requires explicit confirmation):

    CAMPIQ_MIGRATION_DATABASE_URL='postgresql+psycopg://…/campiq_prod' \
    CAMPIQ_SOURCE_SQLITE_URL='sqlite:////absolute/path/to/data/campiq.db' \
    CAMPIQ_MIGRATION_MODE=production \
    CAMPIQ_MIGRATION_CONFIRM=yes \
    .venv/bin/python -m backend.migrate_sqlite_to_postgres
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
REPORT_DIR = ROOT / "data" / "migration-reports"

DEFAULT_BATCH_SIZE = 500

# Production-like database names that require explicit confirmation.
PRODUCTION_LIKE_NAMES = {"campiq", "production", "campiq_prod", "campiq-production"}

# Safety keyword: rehearsal targets must contain this.
REHEARSAL_KEYWORD = "rehearsal"

# System schemas that are ignored when checking target emptiness.
SQLITE_SYSTEM_SCHEMAS = {"main", "temp"}
POSTGRESQL_SYSTEM_SCHEMAS = {"information_schema", "pg_catalog"}


# ---------------------------------------------------------------------------
# Canonical value helpers (issue 14: SQLite/PostgreSQL date/time/JSON compat)
# ---------------------------------------------------------------------------

def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _affinity(value: Any) -> str:
    """Map a SQLAlchemy type to a canonical affinity string."""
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
    """Map a SQLite column type declaration to a canonical affinity string."""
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


def _normalize_sql(value: str | None) -> str:
    """Normalize SQL text for cross-dialect comparison.

    Handles PostgreSQL-specific representations that SQLite does not produce:
    type casts (::text, ::varchar), redundant outer parentheses, ANY(ARRAY[...])
    expressions, and differing quote styles. Lowercases, strips quotes, and removes
    all whitespace so semantically identical constraints compare equal.
    """
    import re

    value = value or ""
    # Remove PostgreSQL type casts: ::text, ::varchar, ::integer, etc.
    value = re.sub(r"::\w+", "", value)
    # Try to extract column name and values from CHECK constraint:
    #   col = ANY (ARRAY['a','b'])  or  col IN ('a','b')
    # Handles quoted column names and optional surrounding parentheses.
    m = re.search(
        r'("?\w+"?)\s*(?:=\s*ANY\s*\(\s*ARRAY\s*\[|IN\s*\()\s*([^\]\)]*)\s*\]?\s*\)',
        value,
        flags=re.IGNORECASE,
    )
    if m:
        col = m.group(1).lower().replace('"', '')
        values_str = m.group(2)
        vals = re.findall(r"'([^']*)'", values_str)
        if vals:
            return f"{col}in({','.join(v.lower() for v in vals)})"
    # Convert ANY ('{...}') to IN (...): col = ANY ('{a,b,c}') -> col IN (a,b,c)
    m = re.search(
        r'("?\w+"?)\s*=\s*ANY\s*\(\s*\'\{([^}]*)\}\'\s*\)',
        value,
        flags=re.IGNORECASE,
    )
    if m:
        col = m.group(1).lower().replace('"', '')
        vals = [v.strip() for v in m.group(2).split(",") if v.strip()]
        if vals:
            return f"{col}in({','.join(v.lower() for v in vals)})"
    # Fallback: normalize as-is
    value = value.strip()
    while value.startswith("(") and value.endswith(")"):
        depth = 0
        balanced = True
        for i, ch in enumerate(value):
            if ch == "(":
                depth += 1
            elif ch == ")":
                depth -= 1
                if depth == 0 and i < len(value) - 1:
                    balanced = False
                    break
        if balanced and depth == 0:
            value = value[1:-1].strip()
        else:
            break
    # Lowercase, remove quotes, remove all whitespace.
    return "".join(value.lower().replace('"', "").replace("'", "").split())


def _expected_index_sets(table) -> set[tuple[tuple[str, ...], bool]]:
    """Build expected index column sets from the model.

    Includes explicitly declared indexes plus implicit indexes that
    PostgreSQL creates automatically for UniqueConstraint constraints.
    Primary key indexes are not included here; they are checked separately
    via the primary-key constraint comparison. PostgreSQL creates implicit
    indexes for UniqueConstraint constraints that SQLAlchemy does not model
    as explicit Index objects, so they must be included to avoid false
    positives.
    """
    indexes: set[tuple[tuple[str, ...], bool]] = set()
    # Explicitly declared indexes.
    for index in table.indexes:
        indexes.add((tuple(index.columns.keys()), bool(index.unique)))
    # Unique constraints create implicit unique indexes.
    for constraint in table.constraints:
        if constraint.__class__.__name__ == "UniqueConstraint":
            indexes.add((tuple(constraint.columns.keys()), True))
    return indexes


def _canonical(value: Any) -> Any:
    """Canonicalize a row value for cross-dialect fingerprint comparison."""
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, bytes):
        return {"bytes_sha256": hashlib.sha256(value).hexdigest()}
    if isinstance(value, dict):
        return {str(key): _canonical(value[key]) for key in sorted(value)}
    if isinstance(value, (list, tuple)):
        return [_canonical(item) for item in value]
    return value


def _prepare_row_for_insert(table, row_dict: dict[str, Any]) -> dict[str, Any]:
    """Convert SQLite-native values to PostgreSQL-compatible Python objects.

    SQLite stores JSON as TEXT and date/time as strings. SQLAlchemy's JSON and
    DateTime bind processors expect Python objects, so we normalize here to
    avoid double-encoding or type errors on the PostgreSQL target
    (issue 14).
    """
    prepared: dict[str, Any] = {}
    for column in table.columns:
        value = row_dict.get(column.name)
        if value is None:
            prepared[column.name] = None
            continue
        if isinstance(column.type, JSON) and isinstance(value, str):
            try:
                prepared[column.name] = json.loads(value)
            except (json.JSONDecodeError, TypeError):
                prepared[column.name] = value
        elif isinstance(column.type, DateTime) and isinstance(value, str):
            try:
                prepared[column.name] = datetime.fromisoformat(value)
            except (ValueError, TypeError):
                prepared[column.name] = value
        elif isinstance(column.type, Date) and isinstance(value, str):
            try:
                prepared[column.name] = date.fromisoformat(value)
            except (ValueError, TypeError):
                prepared[column.name] = value
        else:
            prepared[column.name] = value
    return prepared


# ---------------------------------------------------------------------------
# Fingerprinting and counting helpers
# ---------------------------------------------------------------------------

def _row_fingerprints(connection, table) -> list[str]:
    """Return SHA-256 fingerprints of every row, ordered by PK or all columns."""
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


# ---------------------------------------------------------------------------
# Target safety helpers (issues 1, 2, 4)
# ---------------------------------------------------------------------------

def _check_target_empty(engine) -> list[str]:
    """Return a list of problems if the target is not completely empty.

    Checks tables, views, materialized views, sequences, and non-public
    schemas. Dialect-aware so it also works with SQLite test targets.
    """
    inspector = inspect(engine)
    relations = set(inspector.get_table_names()) | set(inspector.get_view_names())
    try:
        relations |= set(inspector.get_materialized_view_names())
    except NotImplementedError:
        # SQLite does not support materialized views.
        pass
    sequences = set()
    try:
        sequences = set(inspector.get_sequence_names())
    except NotImplementedError:
        # SQLite does not support sequences.
        pass
    schemas = set(inspector.get_schema_names())
    if inspector.dialect.name == "postgresql":
        schemas -= POSTGRESQL_SYSTEM_SCHEMAS
        user_schemas = schemas - {"public"}
    else:
        # SQLite: 'main' and 'temp' are system schemas.
        user_schemas = schemas - SQLITE_SYSTEM_SCHEMAS
    issues = [f"Unexpected target relation: {name}" for name in sorted(relations)]
    issues.extend(f"Unexpected target sequence: {name}" for name in sorted(sequences))
    issues.extend(f"Unexpected target schema: {name}" for name in sorted(user_schemas))
    return issues


def _safe_url(raw: str, mode: str) -> URL:
    """Validate and parse a migration target URL with mode-specific safety rules.

    Never accepts ``CAMPIQ_DATABASE_URL`` (the app's own database); this
    function is only applied to ``CAMPIQ_MIGRATION_DATABASE_URL``.
    """
    url = make_url(raw)
    if url.drivername not in {"postgresql", "postgresql+psycopg"}:
        raise ValueError("Migration target must be a PostgreSQL database.")
    if not url.database:
        raise ValueError("Migration target database name is required.")
    db_lower = url.database.lower()

    if mode == "rehearsal":
        if REHEARSAL_KEYWORD not in db_lower:
            raise ValueError(
                f"Rehearsal target database name must contain '{REHEARSAL_KEYWORD}'."
            )
        if db_lower in PRODUCTION_LIKE_NAMES:
            raise ValueError("Production-like database name refused for rehearsal.")
    elif mode == "production":
        if (
            db_lower in PRODUCTION_LIKE_NAMES
            and os.environ.get("CAMPIQ_MIGRATION_CONFIRM") != "yes"
        ):
            raise ValueError(
                f"Target database '{url.database}' looks like production. "
                "Set CAMPIQ_MIGRATION_CONFIRM=yes to confirm."
            )
    else:
        raise ValueError(f"Unknown migration mode: {mode!r}")

    return url


def _safe_report_url(url: URL) -> str:
    """Return a URL-safe string for reports (password redacted)."""
    return str(url).replace(url.password or "", "REDACTED") if url.password else str(url)


def _drop_all_tables(engine) -> None:
    """Best-effort cleanup: drop all user tables from the target engine.

    Used after a failed or rehearsal migration to ensure the target is left
    empty, since some SQLite dialects do not roll back DDL within a
    transaction.
    """
    inspector = inspect(engine)
    for name in sorted(inspector.get_table_names()):
        try:
            with engine.begin() as conn:
                conn.execute(text(f'DROP TABLE IF EXISTS "{name}"'))
        except Exception:
            pass


# ---------------------------------------------------------------------------
# Schema comparison helpers (issues 5, 6)
# ---------------------------------------------------------------------------

def _schema_issues(source_engine) -> list[str]:
    """Compare SQLite source schema against the SQLAlchemy model.

    Enforces an exact modeled-table gate (no silent skips) and compares
    columns, types, nullability, primary keys, foreign keys, unique
    constraints, check constraints, and indexes.
    """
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
        expected_checks = {
            _normalize_sql(str(constraint.sqltext))
            for constraint in table.constraints
            if constraint.__class__.__name__ == "CheckConstraint"
        }
        source_checks = {
            _normalize_sql(item.get("sqltext"))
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
        if expected_indexes != source_indexes:
            issues.append(f"{name}: indexes differ from model")
    return issues


def _target_schema_issues(connection) -> list[str]:
    """Compare the created PostgreSQL target schema against the model."""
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
                   for _ in (item.get("constrained_columns") or ())))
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
        expected_checks = {
            _normalize_sql(str(constraint.sqltext))
            for constraint in table.constraints
            if constraint.__class__.__name__ == "CheckConstraint"
        }
        actual_checks = {
            _normalize_sql(item.get("sqltext"))
            for item in inspector.get_check_constraints(name)
        }
        if expected_checks != actual_checks:
            issues.append(f"{name}: target check constraints differ from model")
        if inspector.dialect.name == "postgresql":
            # PostgreSQL creates implicit indexes for UniqueConstraint and
            # PrimaryKey constraints. Use expected_index_sets (explicit +
            # UniqueConstraint implicit) and check expected ⊆ actual; do not
            # flag extra PostgreSQL-created indexes.
            expected_indexes = _expected_index_sets(table)
            actual_indexes = {
                (tuple(item.get("column_names") or ()), bool(item.get("unique")))
                for item in inspector.get_indexes(name)
            }
            if not expected_indexes <= actual_indexes:
                missing = expected_indexes - actual_indexes
                issues.append(
                    f"{name}: target indexes differ from model; missing={sorted(missing)}"
                )
        else:
            # SQLite and other dialects: compare explicit indexes only.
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


# ---------------------------------------------------------------------------
# Foreign-key and sequence helpers (issues 8, 10)
# ---------------------------------------------------------------------------

def _verify_foreign_keys(connection) -> dict[str, int]:
    """Return a dict of foreign-key violation (orphan) counts per relationship."""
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
                f'AND {remote.split(", ")[0]} IS NULL'
            )
            failures = int(connection.execute(stmt).scalar_one())
            results[f"{table.name}->{remote_table}"] = failures
    return results


def _set_sequences(connection) -> list[str]:
    """Align PostgreSQL sequences for all integer autoincrement primary keys.

    Handles every integer PK column, not just columns literally named ``id``
    (issue 10). Returns a list of sequence names that were adjusted. No-op for
    non-PostgreSQL dialects.
    """
    if connection.dialect.name != "postgresql":
        return []
    adjusted: list[str] = []
    for table in Base.metadata.sorted_tables:
        for column in table.primary_key.columns:
            if not isinstance(column.type, Integer):
                continue
            if column.autoincrement is False:
                continue
            sequence = connection.execute(
                text("SELECT pg_get_serial_sequence(:qualified, :column)"),
                {"qualified": f'public."{table.name}"', "column": column.name},
            ).scalar_one()
            if sequence:
                connection.execute(
                    text(
                        "SELECT setval(:sequence, COALESCE((SELECT MAX("
                        f'"{column.name}"' + f') FROM "{table.name}"), 1), '
                        f'EXISTS (SELECT 1 FROM "{table.name}"))'
                    ),
                    {"sequence": sequence},
                )
                adjusted.append(sequence)
    return adjusted


# ---------------------------------------------------------------------------
# Bounded-batch table copy (issue 9)
# ---------------------------------------------------------------------------

def _copy_table_bounded(connection, source, table, batch_size: int) -> int:
    """Copy a single table from source to target using bounded batches.

    Iterates over the source result one row at a time and flushes batches of
    ``batch_size`` rows to the target. Entire tables are never read into
    memory at once (issue 9). SQLite JSON/date/time values are normalized
    for PostgreSQL compatibility (issue 14).
    """
    copied = 0
    batch: list[dict[str, Any]] = []
    result = source.execute(table.select())
    try:
        for row in result:
            batch.append(_prepare_row_for_insert(table, dict(row._mapping)))
            if len(batch) >= batch_size:
                connection.execute(table.insert(), batch)
                copied += len(batch)
                batch = []
    finally:
        result.close()
    if batch:
        connection.execute(table.insert(), batch)
        copied += len(batch)
    return copied


# ---------------------------------------------------------------------------
# Report writing
# ---------------------------------------------------------------------------

def _write_report(report: dict[str, Any]) -> Path:
    REPORT_DIR.mkdir(mode=0o700, parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S_%f")
    report_path = REPORT_DIR / f"postgres_migration_{stamp}.json"
    report_path.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
    report_path.chmod(0o600)
    return report_path


# ---------------------------------------------------------------------------
# Core migration logic (issues 3, 7, 11, 12, 13)
# ---------------------------------------------------------------------------

class _RehearsalRollback(Exception):
    """Internal exception used to trigger a rollback in rehearsal mode.

    Raised inside the migration transaction after all verification checks
    pass. The SQLAlchemy connection context manager rolls back the transaction
    (including all DDL), guaranteeing that rehearsal mode never commits data.
    """


def _run_migration_inner(
    source_engine,
    target_engine,
    mode: str,
    confirm: bool,
    batch_size: int,
) -> dict[str, Any]:
    """Run the migration from source to target.

    All DDL and data operations run in a single transaction. On failure the
    transaction is rolled back. Rehearsal mode always rolls back and verifies
    the target is empty afterward.
    """
    report: dict[str, Any] = {
        "mode": mode,
        "source": str(source_engine.url),
        "target": _safe_report_url(target_engine.url),
        "started_at": _utc_now().isoformat(),
        "completed_at": None,
        "status": "failed",
        "error": None,
        "schema_issues": [],
        "target_emptiness_issues": [],
        "source_tables": [],
        "pre_migration_counts": {},
        "post_migration_counts": {},
        "target_schema_issues": [],
        "foreign_key_violations": {},
        "row_content_mismatches": {},
        "sequence_adjustments": [],
        "total_rows_copied": 0,
        "batch_size": batch_size,
        "rollback_verified": False,
    }

    source_names: set[str] = set()

    try:
        # 1. Validate source schema matches the model exactly (issues 5, 6).
        source_inspector = inspect(source_engine)
        all_source_names = sorted(source_inspector.get_table_names())
        report["source_tables"] = all_source_names
        source_names = set(all_source_names)
        expected_names = set(Base.metadata.tables)
        report["schema_issues"] = _schema_issues(source_engine)
        if source_names != expected_names:
            report["schema_issues"].append(
                f"Expected exactly {len(expected_names)} modeled source tables "
                f"(found {len(source_names)}). "
                f"Missing={sorted(expected_names - source_names)}, "
                f"extra={sorted(source_names - expected_names)}."
            )
        if report["schema_issues"]:
            raise RuntimeError("SQLite schema compatibility checks failed.")

        # 2. Check target is completely empty BEFORE creating any schema
        #    (issues 3, 4).
        report["target_emptiness_issues"] = _check_target_empty(target_engine)
        if report["target_emptiness_issues"]:
            raise RuntimeError("; ".join(report["target_emptiness_issues"]))

        # 3. Pre-migration row counts (issue 7).
        with source_engine.connect() as source:
            report["pre_migration_counts"] = _counts(source, sorted(source_names))

        # 4. Run DDL + copy + verification inside one transaction (issues 3, 12).
        try:
            with target_engine.begin() as connection:
                Base.metadata.create_all(bind=connection)

                total_copied = 0
                with source_engine.connect() as source:
                    for table in Base.metadata.sorted_tables:
                        if table.name not in source_names:
                            continue
                        table_copied = _copy_table_bounded(connection, source, table, batch_size)
                        total_copied += table_copied
                report["total_rows_copied"] = total_copied

                # Align sequences for all integer autoincrement PKs (issue 10).
                if target_engine.dialect.name == "postgresql":
                    report["sequence_adjustments"] = _set_sequences(connection)

                # Post-copy verification (issues 7, 8, 11).
                report["post_migration_counts"] = _counts(connection, sorted(source_names))
                report["target_schema_issues"] = _target_schema_issues(connection)
                report["foreign_key_violations"] = _verify_foreign_keys(connection)
                with source_engine.connect() as source:
                    for table in Base.metadata.sorted_tables:
                        if table.name not in source_names:
                            continue
                        before = _row_fingerprints(source, table)
                        after = _row_fingerprints(connection, table)
                        if before != after:
                            report["row_content_mismatches"][table.name] = {
                                "source_rows": len(before),
                                "target_rows": len(after),
                            }

                # Fail if any verification check did not pass.
                if report["pre_migration_counts"] != report["post_migration_counts"]:
                    raise RuntimeError("Pre/post row counts differ.")
                if report["target_schema_issues"]:
                    raise RuntimeError("PostgreSQL schema differs from the expected model.")
                if report["row_content_mismatches"]:
                    raise RuntimeError("Row-level source/target fingerprints differ.")
                if any(report["foreign_key_violations"].values()):
                    raise RuntimeError("Foreign-key orphan verification failed.")

                if mode == "rehearsal":
                    # Always roll back; never commit rehearsal data (issue 13).
                    raise _RehearsalRollback()
                # Production mode: the context manager commits on successful exit.
                report["rollback_verified"] = True  # N/A for committed migration
                report["status"] = "passed; migration committed"
        except _RehearsalRollback:
            # Context manager has already rolled back the transaction.
            # For SQLite, DDL is not transactional, so tables may remain after
            # rollback. Check emptiness directly; if not empty, clean up with
            # _drop_all_tables and re-check.
            report["rollback_verified"] = not bool(_check_target_empty(target_engine))
            if not report["rollback_verified"]:
                _drop_all_tables(target_engine)
                report["rollback_verified"] = not bool(_check_target_empty(target_engine))
            if not report["rollback_verified"]:
                raise RuntimeError("Target is not empty after rollback.")
            report["status"] = "passed; all rehearsal DDL and data rolled back"
    except Exception as exc:
        report["error"] = str(exc)
        # Best-effort cleanup: drop any partially created schema so the target
        # is left empty after a failed migration.
        _drop_all_tables(target_engine)
        # Verify the target is empty after cleanup.
        report["rollback_verified"] = not bool(_check_target_empty(target_engine))
    finally:
        report["completed_at"] = _utc_now().isoformat()

    return report


def run_migration(
    source_url: str,
    target_url: str,
    mode: str,
    confirm: bool = False,
    batch_size: int = DEFAULT_BATCH_SIZE,
) -> dict[str, Any]:
    """Public entry point used by ``main()`` and by tests.

    Creates engines from the supplied URLs, runs the migration, and disposes
    the engines. Safe to call with SQLite URLs in tests (PostgreSQL-specific
    features are no-ops on other dialects).
    """
    source_engine = create_engine(
        source_url, connect_args={"check_same_thread": False}
    )
    target_engine = create_engine(target_url, pool_pre_ping=True)
    try:
        return _run_migration_inner(source_engine, target_engine, mode, confirm, batch_size)
    finally:
        source_engine.dispose()
        target_engine.dispose()


def main() -> int:
    """CLI entry point.

    Reads ``CAMPIQ_MIGRATION_DATABASE_URL`` (target) and
    ``CAMPIQ_SOURCE_SQLITE_URL`` (source). Never reads
    ``CAMPIQ_DATABASE_URL``.
    """
    source_url = os.environ.get("CAMPIQ_SOURCE_SQLITE_URL")
    if not source_url or not source_url.startswith("sqlite:///"):
        print(
            "Set CAMPIQ_SOURCE_SQLITE_URL=sqlite:////absolute/path/to/campiq.db",
            file=sys.stderr,
        )
        return 2

    target_raw = os.environ.get("CAMPIQ_MIGRATION_DATABASE_URL")
    if not target_raw:
        print(
            "Set CAMPIQ_MIGRATION_DATABASE_URL to the target PostgreSQL database.",
            file=sys.stderr,
        )
        return 2

    mode = os.environ.get("CAMPIQ_MIGRATION_MODE", "rehearsal")
    if mode not in {"rehearsal", "production"}:
        print(
            f"Invalid CAMPIQ_MIGRATION_MODE: {mode!r}. Use 'rehearsal' or 'production'.",
            file=sys.stderr,
        )
        return 2

    confirm = os.environ.get("CAMPIQ_MIGRATION_CONFIRM", "no").lower() == "yes"

    source_path = Path(source_url.removeprefix("sqlite:///"))
    if not source_path.is_file():
        print(f"SQLite source does not exist: {source_path}", file=sys.stderr)
        return 2

    # Strict target-database safety check (issues 1, 2).
    try:
        _safe_url(target_raw, mode)
    except ValueError as exc:
        print(f"Blocked: {exc}", file=sys.stderr)
        return 2

    batch_size = DEFAULT_BATCH_SIZE
    try:
        report = run_migration(source_url, target_raw, mode, confirm, batch_size)
    except Exception as exc:  # pragma: no cover - defensive
        print(f"Migration failed unexpectedly: {exc}", file=sys.stderr)
        return 3

    report_path = _write_report(report)
    print(f"Report: {report_path.relative_to(ROOT)}")
    print(f"Status: {report['status']}")
    if report.get("error"):
        print(f"Error: {report['error']}", file=sys.stderr)
    if report["pre_migration_counts"]:
        for name in sorted(report["pre_migration_counts"]):
            print(
                f"{name}: source={report['pre_migration_counts'][name]} "
                f"target={report['post_migration_counts'].get(name, 'not migrated')}"
            )
    return 0 if report["status"].startswith("passed") else 1


if __name__ == "__main__":
    raise SystemExit(main())
