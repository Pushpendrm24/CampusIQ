"""Tests for the hardened SQLite-to-PostgreSQL migration utility.

All tests use temporary SQLite databases as both source and target. No
PostgreSQL server, no external network, and no modification of the real
``data/campiq.db`` is required.
"""

from __future__ import annotations

import json
import os
import shutil
import tempfile
from datetime import date, datetime, timezone
from pathlib import Path

import pytest
from sqlalchemy import create_engine, inspect, text

from backend.app import models  # noqa: F401 - register all table metadata
from backend.app.database import Base
from backend.migrate_sqlite_to_postgres import (
    DEFAULT_BATCH_SIZE,
    PRODUCTION_LIKE_NAMES,
    REHEARSAL_KEYWORD,
    _affinity,
    _canonical,
    _check_target_empty,
    _copy_table_bounded,
    _counts,
    _expected_index_sets,
    _normalize_sql,
    _prepare_row_for_insert,
    _row_fingerprints,
    _safe_report_url,
    _safe_url,
    _schema_issues,
    _set_sequences,
    _sqlite_affinity,
    _target_schema_issues,
    _verify_foreign_keys,
    run_migration,
)

MODELED_TABLE_COUNT = len(Base.metadata.tables)
FIXED_TS = "2026-01-01 00:00:00"


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------

@pytest.fixture
def temp_dir():
    """Create a temporary directory that is cleaned up after the test."""
    path = Path(tempfile.mkdtemp(prefix="campiq-migration-test-"))
    yield path
    shutil.rmtree(path, ignore_errors=True)


@pytest.fixture
def source_url(temp_dir):
    """URL for a fresh SQLite source database."""
    return f"sqlite:///{temp_dir / 'source.db'}"


@pytest.fixture
def target_url(temp_dir):
    """URL for a fresh empty SQLite target database."""
    return f"sqlite:///{temp_dir / 'target.db'}"


def _create_source_db(url: str, populate: bool = True) -> None:
    """Create a SQLite database matching the CampusIQ SQLAlchemy model."""
    engine = create_engine(url, connect_args={"check_same_thread": False})
    try:
        Base.metadata.create_all(bind=engine)
        if populate:
            _populate_source(engine)
    finally:
        engine.dispose()


def _populate_source(engine) -> None:
    """Insert a small, referentially-correct dataset into the source.

    Uses SQLAlchemy Core inserts so Python-side defaults (created_at,
    updated_at) are applied automatically.
    """
    Account = models.Account
    Course = models.Course
    Professor = models.Professor
    CourseOffering = models.CourseOffering
    GradeDistribution = models.GradeDistribution
    OfferingInstructor = models.OfferingInstructor
    UserProfile = models.UserProfile
    UserPreference = models.UserPreference
    UserSetting = models.UserSetting
    AdminSession = models.AdminSession
    AccountSession = models.AccountSession
    AccountToken = models.AccountToken

    with engine.begin() as conn:
        conn.execute(Account.__table__.insert(), [
            {"id": 1, "email": "alice@example.test", "password_hash": "hash1",
             "role": "USER", "is_verified": True, "is_active": True, "name": "Alice"},
            {"id": 2, "email": "bob@example.test", "password_hash": "hash2",
             "role": "USER", "is_verified": True, "is_active": True, "name": "Bob"},
        ])
        conn.execute(Course.__table__.insert(), [
            {"id": 1, "code": "CS101", "title": "Intro to CS",
             "department": "Computer Science", "is_demo": False, "notes": None},
            {"id": 2, "code": "MATH201", "title": "Calculus II",
             "department": "Mathematics", "is_demo": False, "notes": None},
        ])
        conn.execute(Professor.__table__.insert(), [
            {"id": 1, "name": "Dr. Ada", "department": "Computer Science",
             "is_demo": False, "notes": None},
            {"id": 2, "name": "Prof. Babbage", "department": "Mathematics",
             "is_demo": False, "notes": None},
        ])
        conn.execute(CourseOffering.__table__.insert(), [
            {"id": 1, "course_id": 1, "academic_year": "2025-26", "semester": "Odd",
             "enrollment": 40, "students_graded": 30, "agp": 8.5, "source": "Manual entry",
             "verification_status": "unverified", "is_demo": False, "notes": None,
             "import_batch_id": None,
             "imported_at": datetime(2026, 1, 1, 0, 0, 0)},
            {"id": 2, "course_id": 2, "academic_year": "2025-26", "semester": "Even",
             "enrollment": 35, "students_graded": 25, "agp": 7.0, "source": "Manual entry",
             "verification_status": "unverified", "is_demo": False, "notes": None,
             "import_batch_id": None,
             "imported_at": datetime(2026, 1, 2, 0, 0, 0)},
        ])
        conn.execute(GradeDistribution.__table__.insert(), [
            {"id": 1, "offering_id": 1, "grade_label": "A", "count": 15},
            {"id": 2, "offering_id": 1, "grade_label": "B", "count": 10},
            {"id": 3, "offering_id": 1, "grade_label": "C", "count": 5},
            {"id": 4, "offering_id": 2, "grade_label": "A", "count": 10},
            {"id": 5, "offering_id": 2, "grade_label": "B", "count": 15},
        ])
        conn.execute(OfferingInstructor.__table__.insert(), [
            {"id": 1, "offering_id": 1, "professor_id": 1},
            {"id": 2, "offering_id": 2, "professor_id": 2},
        ])
        conn.execute(UserProfile.__table__.insert(), [
            {"id": 1, "account_id": 1, "department": "Computer Science",
             "program": "BSc", "roll_number": "A-1"},
            {"id": 2, "account_id": 2, "department": "Mathematics",
             "program": "BSc", "roll_number": "B-2"},
        ])
        conn.execute(UserPreference.__table__.insert(), [
            {"account_id": 1, "theme": "dark"},
            {"account_id": 2, "theme": "light"},
        ])
        conn.execute(UserSetting.__table__.insert(), [
            {"key": "theme", "value": {"value": "dark"}},
            {"key": "grade_scale", "value": [{"label": "A", "points": 10}]},
        ])
        conn.execute(AdminSession.__table__.insert(), [
            {"id": 1, "token_hash": "adminhash1", "csrf_token": "admincsrf1",
             "auth_fingerprint": "adminfp1",
             "expires_at": datetime(2026, 12, 31, 23, 59, 59)},
        ])
        conn.execute(AccountSession.__table__.insert(), [
            {"id": 1, "account_id": 1, "token_hash": "sessionhash1",
             "csrf_token": "sessioncsrf1",
             "expires_at": datetime(2026, 12, 31, 23, 59, 59)},
        ])
        conn.execute(AccountToken.__table__.insert(), [
            {"id": 1, "account_id": 1, "token_hash": "tokenhash1",
             "purpose": "verify",
             "expires_at": datetime(2026, 12, 31, 23, 59, 59)},
        ])


def _assert_counts_equal(conn, expected: dict[str, int]) -> None:
    for table, count in expected.items():
        actual = conn.execute(text(f'SELECT COUNT(*) FROM "{table}"')).scalar_one()
        assert actual == count, f"Table {table}: expected {count}, got {actual}"


# ---------------------------------------------------------------------------
# URL safety tests (issues 1, 2)
# ---------------------------------------------------------------------------

class TestUrlSafety:
    def test_rehearsal_requires_rehearsal_keyword(self):
        for bad in ["postgresql+psycopg://x@localhost/campiq",
                    "postgresql://x@localhost/production"]:
            with pytest.raises(ValueError, match=f"contain '{REHEARSAL_KEYWORD}'"):
                _safe_url(bad, "rehearsal")

    def test_rehearsal_refuses_exact_production_names(self):
        for name in PRODUCTION_LIKE_NAMES:
            with pytest.raises(ValueError, match=f"contain '{REHEARSAL_KEYWORD}'"):
                _safe_url(f"postgresql+psycopg://x@localhost/{name}", "rehearsal")

    def test_rehearsal_accepts_valid_name(self):
        url = _safe_url("postgresql+psycopg://x@localhost/campiq_rehearsal_2026", "rehearsal")
        assert url.database == "campiq_rehearsal_2026"

    def test_production_requires_confirm_for_production_like_names(self):
        os.environ.pop("CAMPIQ_MIGRATION_CONFIRM", None)
        for name in PRODUCTION_LIKE_NAMES:
            with pytest.raises(ValueError, match="looks like production"):
                _safe_url(f"postgresql+psycopg://x@localhost/{name}", "production")

    def test_production_accepts_with_confirm(self):
        os.environ["CAMPIQ_MIGRATION_CONFIRM"] = "yes"
        try:
            url = _safe_url("postgresql+psycopg://x@localhost/campiq", "production")
            assert url.database == "campiq"
        finally:
            os.environ.pop("CAMPIQ_MIGRATION_CONFIRM", None)

    def test_production_rejects_non_postgresql(self):
        with pytest.raises(ValueError, match="must be a PostgreSQL database"):
            _safe_url("sqlite:////tmp/foo.db", "production")

    def test_safe_report_url_redacts_password(self):
        from sqlalchemy.engine import make_url
        url = make_url("postgresql+psycopg://user:secret@host/dbname")
        safe = _safe_report_url(url)
        assert "secret" not in safe
        assert "***" in safe  # SQLAlchemy masks passwords in str(URL)


# ---------------------------------------------------------------------------
# Schema validation tests (issues 5, 6)
# ---------------------------------------------------------------------------

class TestSchemaValidation:
    def test_schema_issues_empty_for_matching_source(self, source_url):
        _create_source_db(source_url, populate=True)
        engine = create_engine(source_url, connect_args={"check_same_thread": False})
        try:
            issues = _schema_issues(engine)
            assert issues == [], f"Unexpected schema issues: {issues}"
        finally:
            engine.dispose()

    def test_schema_issues_detects_missing_table(self, source_url, temp_dir):
        _create_source_db(source_url, populate=True)
        engine = create_engine(source_url, connect_args={"check_same_thread": False})
        try:
            with engine.begin() as conn:
                conn.execute(text('DROP TABLE "user_preferences"'))
            issues = _schema_issues(engine)
            assert any("user_preferences" in i and "missing" in i for i in issues)
        finally:
            engine.dispose()

    def test_schema_issues_detects_extra_table(self, source_url, temp_dir):
        _create_source_db(source_url, populate=True)
        engine = create_engine(source_url, connect_args={"check_same_thread": False})
        try:
            with engine.begin() as conn:
                conn.execute(text('CREATE TABLE "unmodeled_table" (id INTEGER)'))
            issues = _schema_issues(engine)
            assert any("unmodeled_table" in i and "unmodeled" in i for i in issues)
        finally:
            engine.dispose()

    def test_exact_table_count_gate(self, source_url):
        _create_source_db(source_url, populate=True)
        engine = create_engine(source_url, connect_args={"check_same_thread": False})
        try:
            names = set(inspect(engine).get_table_names())
            expected = set(Base.metadata.tables)
            assert names == expected
            assert len(names) == MODELED_TABLE_COUNT
        finally:
            engine.dispose()

    def test_target_schema_issues_after_create_all(self, target_url):
        _create_source_db(target_url, populate=False)
        engine = create_engine(target_url, connect_args={"check_same_thread": False})
        try:
            issues = _target_schema_issues(engine)
            assert issues == [], f"Unexpected target schema issues: {issues}"
        finally:
            engine.dispose()


# ---------------------------------------------------------------------------
# Target emptiness tests (issues 3, 4)
# ---------------------------------------------------------------------------

class TestTargetEmptiness:
    def test_empty_target_passes(self, target_url):
        engine = create_engine(target_url, connect_args={"check_same_thread": False})
        try:
            issues = _check_target_empty(engine)
            assert issues == [], f"Unexpected emptiness issues: {issues}"
        finally:
            engine.dispose()

    def test_non_empty_target_fails(self, target_url):
        _create_source_db(target_url, populate=False)
        engine = create_engine(target_url, connect_args={"check_same_thread": False})
        try:
            issues = _check_target_empty(engine)
            assert len(issues) > 0
            assert any("courses" in i for i in issues)
        finally:
            engine.dispose()


# ---------------------------------------------------------------------------
# Count and fingerprint tests (issue 7)
# ---------------------------------------------------------------------------

class TestCountsAndFingerprints:
    def test_counts_match_source(self, source_url, target_url):
        _create_source_db(source_url, populate=True)
        _create_source_db(target_url, populate=True)
        src_engine = create_engine(source_url, connect_args={"check_same_thread": False})
        tgt_engine = create_engine(target_url, connect_args={"check_same_thread": False})
        try:
            with src_engine.connect() as src:
                src_counts = _counts(src, sorted(Base.metadata.tables))
            with tgt_engine.connect() as tgt:
                tgt_counts = _counts(tgt, sorted(Base.metadata.tables))
            assert src_counts == tgt_counts
        finally:
            src_engine.dispose()
            tgt_engine.dispose()

    def test_fingerprints_match_source(self, source_url, target_url):
        _create_source_db(source_url, populate=True)
        # Migrate source to target, then compare fingerprints
        report = run_migration(source_url, target_url, mode="production", confirm=True)
        assert report["status"] == "passed; migration committed", report.get("error")
        src_engine = create_engine(source_url, connect_args={"check_same_thread": False})
        tgt_engine = create_engine(target_url, connect_args={"check_same_thread": False})
        try:
            table = Base.metadata.tables["accounts"]
            with src_engine.connect() as src:
                before = _row_fingerprints(src, table)
            with tgt_engine.connect() as tgt:
                after = _row_fingerprints(tgt, table)
            assert before == after
        finally:
            src_engine.dispose()
            tgt_engine.dispose()

    def test_fingerprints_detect_mismatch(self, source_url, target_url):
        _create_source_db(source_url, populate=True)
        engine = create_engine(target_url, connect_args={"check_same_thread": False})
        try:
            Base.metadata.create_all(bind=engine)
            with engine.begin() as conn:
                conn.execute(
                    models.Account.__table__.insert(),
                    [{"id": 1, "email": "different@example.test",
                      "password_hash": "hash", "role": "USER",
                      "is_verified": True, "is_active": True, "name": "X"}],
                )
            table = Base.metadata.tables["accounts"]
            with engine.connect() as conn:
                after = _row_fingerprints(conn, table)
            src_engine = create_engine(source_url, connect_args={"check_same_thread": False})
            try:
                with src_engine.connect() as src:
                    before = _row_fingerprints(src, table)
                assert before != after
                assert len(before) == 2
                assert len(after) == 1
            finally:
                src_engine.dispose()
        finally:
            engine.dispose()


# ---------------------------------------------------------------------------
# Foreign-key verification tests (issue 8)
# ---------------------------------------------------------------------------

class TestForeignKeyVerification:
    def test_no_fk_violations_for_valid_source(self, source_url):
        _create_source_db(source_url, populate=True)
        engine = create_engine(source_url, connect_args={"check_same_thread": False})
        try:
            with engine.connect() as conn:
                violations = _verify_foreign_keys(conn)
            assert all(v == 0 for v in violations.values()), violations
        finally:
            engine.dispose()

    def test_fk_violations_detected(self, source_url, target_url):
        _create_source_db(source_url, populate=True)
        engine = create_engine(target_url, connect_args={"check_same_thread": False})
        try:
            Base.metadata.create_all(bind=engine)
            with engine.begin() as conn:
                conn.execute(
                    models.CourseOffering.__table__.insert(),
                    [{"id": 999, "course_id": 99999, "academic_year": "2025-26",
                      "semester": "Odd", "enrollment": 0, "students_graded": 0,
                      "agp": 0, "source": "X", "verification_status": "unverified",
                      "is_demo": False, "notes": None, "import_batch_id": None}],
                )
            with engine.connect() as conn:
                violations = _verify_foreign_keys(conn)
            assert any(v > 0 for v in violations.values()), violations
        finally:
            engine.dispose()


# ---------------------------------------------------------------------------
# Sequence alignment tests (issue 10)
# ---------------------------------------------------------------------------

class TestSequenceAlignment:
    def test_set_sequences_noop_for_sqlite(self, target_url):
        engine = create_engine(target_url, connect_args={"check_same_thread": False})
        try:
            adjusted = _set_sequences(engine)
            assert adjusted == []
        finally:
            engine.dispose()

    def test_all_integer_pks_have_autoincrement(self):
        from sqlalchemy.sql.sqltypes import Integer as SAInteger
        for table in Base.metadata.sorted_tables:
            for column in table.primary_key.columns:
                if isinstance(column.type, SAInteger):
                    assert column.autoincrement is not False, (
                        f"{table.name}.{column.name} is an integer PK but "
                        "autoincrement is False"
                    )


# ---------------------------------------------------------------------------
# Bounded batching tests (issue 9)
# ---------------------------------------------------------------------------

class TestBoundedBatching:
    def test_copy_table_bounded_small_batch(self, source_url, target_url):
        _create_source_db(source_url, populate=True)
        _create_source_db(target_url, populate=False)
        src_engine = create_engine(source_url, connect_args={"check_same_thread": False})
        tgt_engine = create_engine(target_url, connect_args={"check_same_thread": False})
        try:
            table = Base.metadata.tables["accounts"]
            with src_engine.connect() as src:
                with tgt_engine.begin() as tgt:
                    copied = _copy_table_bounded(tgt, src, table, batch_size=1)
            assert copied == 2
            with tgt_engine.connect() as tgt:
                count = tgt.execute(text('SELECT COUNT(*) FROM "accounts"')).scalar_one()
            assert count == 2
        finally:
            src_engine.dispose()
            tgt_engine.dispose()

    def test_copy_table_bounded_large_table(self, source_url, target_url):
        _create_source_db(source_url, populate=True)
        _create_source_db(target_url, populate=False)
        src_engine = create_engine(source_url, connect_args={"check_same_thread": False})
        tgt_engine = create_engine(target_url, connect_args={"check_same_thread": False})
        try:
            table = Base.metadata.tables["grade_distributions"]
            with src_engine.connect() as src:
                source_count = src.execute(
                    text('SELECT COUNT(*) FROM "grade_distributions"')
                ).scalar_one()
            with src_engine.connect() as src:
                with tgt_engine.begin() as tgt:
                    copied = _copy_table_bounded(tgt, src, table, batch_size=2)
            assert copied == source_count
            with tgt_engine.connect() as tgt:
                target_count = tgt.execute(
                    text('SELECT COUNT(*) FROM "grade_distributions"')
                ).scalar_one()
            assert target_count == source_count
        finally:
            src_engine.dispose()
            tgt_engine.dispose()


# ---------------------------------------------------------------------------
# JSON / date-time compatibility tests (issue 14)
# ---------------------------------------------------------------------------

class TestJsonDateTimeCompatibility:
    def test_prepare_row_for_insert_parses_json_string(self, source_url):
        _create_source_db(source_url, populate=True)
        engine = create_engine(source_url, connect_args={"check_same_thread": False})
        try:
            table = Base.metadata.tables["user_settings"]
            with engine.connect() as conn:
                row = conn.execute(
                    text("SELECT key, value FROM user_settings WHERE key='grade_scale'")
                ).mappings().first()
            prepared = _prepare_row_for_insert(table, dict(row))
            assert isinstance(prepared["value"], list), (
                f"Expected list, got {type(prepared['value'])}"
            )
            assert prepared["value"][0]["label"] == "A"
        finally:
            engine.dispose()

    def test_prepare_row_for_insert_parses_datetime_string(self, source_url):
        _create_source_db(source_url, populate=True)
        engine = create_engine(source_url, connect_args={"check_same_thread": False})
        try:
            table = Base.metadata.tables["admin_sessions"]
            with engine.connect() as conn:
                row = conn.execute(
                    text("SELECT id, expires_at FROM admin_sessions LIMIT 1")
                ).mappings().first()
            prepared = _prepare_row_for_insert(table, dict(row))
            assert isinstance(prepared["expires_at"], datetime)
        finally:
            engine.dispose()


# ---------------------------------------------------------------------------
# End-to-end migration tests (success, failure, rollback)
# ---------------------------------------------------------------------------

class TestEndToEndMigration:
    def test_successful_migration(self, source_url, target_url):
        _create_source_db(source_url, populate=True)
        report = run_migration(source_url, target_url, mode="production", confirm=True)
        assert report["status"] == "passed; migration committed", report.get("error")
        assert report["schema_issues"] == []
        assert report["target_emptiness_issues"] == []
        assert report["target_schema_issues"] == []
        assert report["row_content_mismatches"] == {}
        assert all(v == 0 for v in report["foreign_key_violations"].values())
        assert report["pre_migration_counts"] == report["post_migration_counts"]
        assert report["total_rows_copied"] > 0

    def test_migration_preserves_all_rows(self, source_url, target_url):
        _create_source_db(source_url, populate=True)
        report = run_migration(source_url, target_url, mode="production", confirm=True)
        # Pre and post counts must match exactly for all tables
        assert report["pre_migration_counts"] == report["post_migration_counts"]
        # Populated tables must have the expected counts
        expected_populated = {
            "accounts": 2,
            "courses": 2,
            "professors": 2,
            "course_offerings": 2,
            "grade_distributions": 5,
            "offering_instructors": 2,
            "user_profiles": 2,
            "user_preferences": 2,
            "user_settings": 2,
            "admin_sessions": 1,
            "account_sessions": 1,
            "account_tokens": 1,
        }
        for table, count in expected_populated.items():
            assert report["pre_migration_counts"][table] == count

    def test_fails_on_non_empty_target(self, source_url, target_url):
        _create_source_db(source_url, populate=True)
        _create_source_db(target_url, populate=True)
        report = run_migration(source_url, target_url, mode="production", confirm=True)
        assert report["status"] == "failed"
        assert len(report["target_emptiness_issues"]) > 0

    def test_fails_on_source_schema_mismatch(self, source_url, target_url):
        _create_source_db(source_url, populate=True)
        engine = create_engine(source_url, connect_args={"check_same_thread": False})
        try:
            with engine.begin() as conn:
                conn.execute(text('DROP TABLE "user_preferences"'))
        finally:
            engine.dispose()
        report = run_migration(source_url, target_url, mode="production", confirm=True)
        assert report["status"] == "failed"
        assert len(report["schema_issues"]) > 0
        assert report["total_rows_copied"] == 0

    def test_rollback_on_simulated_failure(self, source_url, target_url, monkeypatch):
        _create_source_db(source_url, populate=True)

        original = _copy_table_bounded
        call_count = {"n": 0}

        def failing_copy(connection, source, table, batch_size):
            call_count["n"] += 1
            if call_count["n"] > 1:
                raise RuntimeError("Simulated copy failure")
            return original(connection, source, table, batch_size)

        monkeypatch.setattr(
            "backend.migrate_sqlite_to_postgres._copy_table_bounded", failing_copy
        )

        report = run_migration(source_url, target_url, mode="production", confirm=True)
        assert report["status"] == "failed"
        assert "Simulated copy failure" in report["error"]

        # Verify target was rolled back (empty)
        tgt_engine = create_engine(target_url, connect_args={"check_same_thread": False})
        try:
            issues = _check_target_empty(tgt_engine)
            assert issues == [], f"Target not empty after rollback: {issues}"
        finally:
            tgt_engine.dispose()

    def test_rehearsal_mode_rolls_back(self, source_url, target_url):
        _create_source_db(source_url, populate=True)
        report = run_migration(source_url, target_url, mode="rehearsal")
        assert report["status"] == "passed; all rehearsal DDL and data rolled back"
        assert report["rollback_verified"] is True

        # Verify target is actually empty after rehearsal
        tgt_engine = create_engine(target_url, connect_args={"check_same_thread": False})
        try:
            issues = _check_target_empty(tgt_engine)
            assert issues == [], f"Target not empty after rehearsal rollback: {issues}"
        finally:
            tgt_engine.dispose()

    def test_reports_structured_output(self, source_url, target_url):
        _create_source_db(source_url, populate=True)
        report = run_migration(source_url, target_url, mode="production", confirm=True)
        required_keys = [
            "mode", "source", "target", "started_at", "completed_at",
            "status", "schema_issues", "target_emptiness_issues",
            "source_tables", "pre_migration_counts", "post_migration_counts",
            "target_schema_issues", "foreign_key_violations",
            "row_content_mismatches", "sequence_adjustments",
            "total_rows_copied", "batch_size", "rollback_verified",
        ]
        for key in required_keys:
            assert key in report, f"Missing report key: {key}"
        # No raw credentials in the target URL string
        assert "secret" not in report["target"]
        assert "password" not in report["target"].lower()


# ---------------------------------------------------------------------------
# Integration with main() CLI entry point (safety)
# ---------------------------------------------------------------------------

class TestMainEntryPoint:
    def test_main_rejects_missing_target_url(self, monkeypatch):
        monkeypatch.setenv("CAMPIQ_SOURCE_SQLITE_URL", "sqlite:////tmp/nonexistent.db")
        monkeypatch.delenv("CAMPIQ_MIGRATION_DATABASE_URL", raising=False)
        from backend.migrate_sqlite_to_postgres import main
        assert main() == 2

    def test_main_rejects_non_postgresql_target(self, monkeypatch):
        monkeypatch.setenv("CAMPIQ_SOURCE_SQLITE_URL", "sqlite:////tmp/nonexistent.db")
        monkeypatch.setenv("CAMPIQ_MIGRATION_DATABASE_URL", "sqlite:////tmp/target.db")
        from backend.migrate_sqlite_to_postgres import main
        assert main() == 2

    def test_main_reads_migration_url_not_app_url(self, monkeypatch):
        monkeypatch.setenv("CAMPIQ_SOURCE_SQLITE_URL", "sqlite:////tmp/nonexistent.db")
        monkeypatch.setenv("CAMPIQ_DATABASE_URL", "postgresql+psycopg://x@localhost/campiq")
        monkeypatch.delenv("CAMPIQ_MIGRATION_DATABASE_URL", raising=False)
        from backend.migrate_sqlite_to_postgres import main
        assert main() == 2


# ---------------------------------------------------------------------------
# Regression tests for schema-comparison false positives
# ---------------------------------------------------------------------------

class TestNormalizeSql:
    """Tests for _normalize_sql handling PostgreSQL-specific representations."""

    def test_plain_constraint(self):
        assert _normalize_sql("role = 'USER'") == "role=user"

    def test_type_cast_stripped(self):
        # PostgreSQL stores ::text casts; SQLite does not.
        assert _normalize_sql("role = 'USER'::text") == "role=user"

    def test_extra_parentheses_stripped(self):
        # PostgreSQL may wrap constraints in extra parens.
        assert _normalize_sql("((role = 'USER'))") == "role=user"

    def test_cast_and_parentheses_combined(self):
        assert _normalize_sql("((semester IN ('Odd','Even','Summer'))::text)") == "semesterin(odd,even,summer)"

    def test_any_array_to_in(self):
        # PostgreSQL stores semester IN (...) as semester = ANY (ARRAY[...])
        assert (
            _normalize_sql("semester = ANY (ARRAY['Odd','Even','Summer'])")
            == "semesterin(odd,even,summer)"
        )

    def test_any_array_to_in_with_type_casts(self):
        # PostgreSQL may store array elements with ::text casts
        assert (
            _normalize_sql("semester = ANY (ARRAY['Odd'::text,'Even'::text,'Summer'::text])")
            == "semesterin(odd,even,summer)"
        )

    def test_any_array_to_in_with_extra_spaces(self):
        assert (
            _normalize_sql("semester  =  ANY  (  ARRAY  [  'Odd' , 'Even' , 'Summer'  ]  )")
            == "semesterin(odd,even,summer)"
        )

    def test_any_array_to_in_curly_braces(self):
        # PostgreSQL array literal syntax: ANY ('{Odd,Even,Summer}')
        assert (
            _normalize_sql("semester = ANY ('{Odd,Even,Summer}')")
            == "semesterin(odd,even,summer)"
        )

    def test_any_array_to_in_with_quoted_column(self):
        # PostgreSQL may quote column names: "semester" = ANY (ARRAY[...])
        assert (
            _normalize_sql('"semester" = ANY (ARRAY[\'Odd\',\'Even\',\'Summer\'])')
            == "semesterin(odd,even,summer)"
        )

    def test_any_array_to_in_with_quoted_column_and_type_casts(self):
        assert (
            _normalize_sql('"semester" = ANY (ARRAY[\'Odd\'::text,\'Even\'::text,\'Summer\'::text])')
            == "semesterin(odd,even,summer)"
        )

    def test_any_array_matches_in_clause(self):
        # SQLite model uses IN; PostgreSQL uses ANY(ARRAY[...]) — they normalize identically
        in_form = _normalize_sql("semester IN ('Odd','Even','Summer')")
        any_form = _normalize_sql("semester = ANY (ARRAY['Odd','Even','Summer'])")
        assert in_form == any_form

    def test_quoted_column_matches_unquoted(self):
        # Quoted and unquoted column names normalize identically
        quoted = _normalize_sql('"semester" = ANY (ARRAY[\'Odd\',\'Even\',\'Summer\'])')
        unquoted = _normalize_sql("semester = ANY (ARRAY['Odd','Even','Summer'])")
        assert quoted == unquoted

    def test_different_constraints_not_equal(self):
        # Genuinely different constraints must not normalize identically
        assert _normalize_sql("semester IN ('Odd','Even','Summer')") != _normalize_sql(
            "students_graded > 0"
        )
        assert _normalize_sql("role = 'USER'") != _normalize_sql("semester IN ('Odd','Even')")

    def test_quotes_removed(self):
        assert _normalize_sql('"role" = \'USER\'') == "role=user"

    def test_whitespace_removed(self):
        assert _normalize_sql("role  =  'USER'") == "role=user"

    def test_none_and_empty(self):
        assert _normalize_sql(None) == ""
        assert _normalize_sql("") == ""


class TestExpectedIndexSets:
    """Tests for _expected_index_sets including implicit constraint indexes."""

    def test_explicit_index_only(self):
        table = Base.metadata.tables["course_offerings"]
        sets = _expected_index_sets(table)
        # course_offerings has an explicit index on academic_year and semester
        assert (("academic_year",), False) in sets
        assert (("semester",), False) in sets

    def test_unique_constraint_creates_implicit_index(self):
        table = Base.metadata.tables["courses"]
        sets = _expected_index_sets(table)
        # courses has UniqueConstraint("code", "is_demo")
        assert (("code", "is_demo"), True) in sets

    def test_primary_key_is_checked_separately(self):
        """Primary key indexes are not in _expected_index_sets; they are
        checked separately via get_pk_constraint."""
        table = Base.metadata.tables["accounts"]
        sets = _expected_index_sets(table)
        # PK indexes are NOT included in _expected_index_sets
        assert (("id",), True) not in sets
        # But UniqueConstraint indexes ARE included
        assert (("email",), True) in sets
        assert (("is_verified",), False) in sets

    def test_user_preferences_has_no_indexes(self):
        """user_preferences has no explicit indexes or UniqueConstraints."""
        table = Base.metadata.tables["user_preferences"]
        sets = _expected_index_sets(table)
        assert sets == set()

    def test_user_settings_has_no_indexes(self):
        """user_settings has no explicit indexes or UniqueConstraints."""
        table = Base.metadata.tables["user_settings"]
        sets = _expected_index_sets(table)
        assert sets == set()


class TestSchemaComparisonNoFalsePositives:
    """Tests that schema comparison does not flag PostgreSQL implicit indexes
    or check constraint normalization differences."""

    def test_source_schema_with_unique_constraints(self, source_url, temp_dir):
        """SQLite source with UniqueConstraints should not produce false
        positive index differences."""
        _create_source_db(source_url, populate=False)
        engine = create_engine(source_url, connect_args={"check_same_thread": False})
        try:
            issues = _schema_issues(engine)
            assert issues == [], f"Unexpected schema issues: {issues}"
        finally:
            engine.dispose()

    def test_target_schema_with_unique_constraints(self, source_url, target_url):
        """Migrate source to target, then check target schema has no false
        positive index or check constraint differences."""
        _create_source_db(source_url, populate=True)
        report = run_migration(source_url, target_url, mode="production", confirm=True)
        assert report["status"] == "passed; migration committed", report.get("error")
        assert report["target_schema_issues"] == [], (
            f"Unexpected target schema issues: {report['target_schema_issues']}"
        )

    def test_target_schema_check_constraints_match(self, source_url, target_url):
        """Check constraints with type casts should normalize to match."""
        _create_source_db(source_url, populate=True)
        report = run_migration(source_url, target_url, mode="production", confirm=True)
        assert report["status"] == "passed; migration committed", report.get("error")
        # No check constraint differences should be reported
        check_issues = [
            i for i in report["target_schema_issues"] if "check constraints" in i
        ]
        assert check_issues == [], f"Unexpected check constraint issues: {check_issues}"


class TestRollbackVerification:
    """Tests that rollback_verified is correctly reported."""

    def test_rehearsal_rollback_verified_true(self, source_url, target_url):
        """Rehearsal mode should report rollback_verified=True after
        confirming the target is empty."""
        _create_source_db(source_url, populate=True)
        report = run_migration(source_url, target_url, mode="rehearsal")
        assert report["status"] == "passed; all rehearsal DDL and data rolled back"
        assert report["rollback_verified"] is True

    def test_failed_migration_rollback_verified(self, source_url, target_url):
        """A failed migration should still report rollback_verified after
        cleanup."""
        _create_source_db(source_url, populate=True)
        # Force a failure by making the target non-empty
        _create_source_db(target_url, populate=True)
        report = run_migration(source_url, target_url, mode="production", confirm=True)
        assert report["status"] == "failed"
        # After _drop_all_tables cleanup, target should be empty
        assert report["rollback_verified"] is True

    def test_target_empty_after_rehearsal(self, source_url, target_url):
        """External verification that the target is empty after rehearsal."""
        _create_source_db(source_url, populate=True)
        report = run_migration(source_url, target_url, mode="rehearsal")
        assert report["rollback_verified"] is True
        # External check
        tgt_engine = create_engine(target_url, connect_args={"check_same_thread": False})
        try:
            issues = _check_target_empty(tgt_engine)
            assert issues == [], f"Target not empty after rehearsal: {issues}"
        finally:
            tgt_engine.dispose()


# ---------------------------------------------------------------------------
# Regression tests for database URL environment variable resolution
# ---------------------------------------------------------------------------

class TestDatabaseUrlResolution:
    """Tests for CAMPIQ_DATABASE_URL / DATABASE_URL environment variable
    resolution and precedence in config.py."""

    def _reload_settings(self, monkeypatch):
        import backend.app.config as config_module
        import importlib
        importlib.reload(config_module)
        return config_module.settings

    def test_campiq_database_url_takes_precedence(self, monkeypatch):
        monkeypatch.setenv("CAMPIQ_DATABASE_URL", "postgresql+psycopg://campiq:secret@db.example.com/campiq")
        monkeypatch.setenv("DATABASE_URL", "postgresql+psycopg://should-not-be-used/db")
        settings = self._reload_settings(monkeypatch)
        assert settings.resolved_database_url == "postgresql+psycopg://campiq:secret@db.example.com/campiq"

    def test_database_url_used_when_campiq_unset(self, monkeypatch):
        monkeypatch.delenv("CAMPIQ_DATABASE_URL", raising=False)
        monkeypatch.setenv("DATABASE_URL", "postgresql+psycopg://campiq:secret@db.example.com/campiq")
        settings = self._reload_settings(monkeypatch)
        assert settings.resolved_database_url == "postgresql+psycopg://campiq:secret@db.example.com/campiq"

    def test_postgres_url_normalized_to_psycopg(self, monkeypatch):
        monkeypatch.delenv("CAMPIQ_DATABASE_URL", raising=False)
        monkeypatch.setenv("DATABASE_URL", "postgres://campiq:secret@db.example.com/campiq")
        settings = self._reload_settings(monkeypatch)
        assert settings.resolved_database_url == "postgresql+psycopg://campiq:secret@db.example.com/campiq"

    def test_postgresql_url_normalized_to_psycopg(self, monkeypatch):
        monkeypatch.delenv("CAMPIQ_DATABASE_URL", raising=False)
        monkeypatch.setenv("DATABASE_URL", "postgresql://campiq:secret@db.example.com/campiq")
        settings = self._reload_settings(monkeypatch)
        assert settings.resolved_database_url == "postgresql+psycopg://campiq:secret@db.example.com/campiq"

    def test_sqlite_fallback_when_neither_set(self, monkeypatch, tmp_path):
        monkeypatch.delenv("CAMPIQ_DATABASE_URL", raising=False)
        monkeypatch.delenv("DATABASE_URL", raising=False)
        monkeypatch.setenv("CAMPIQ_DATA_DIR", str(tmp_path))
        settings = self._reload_settings(monkeypatch)
        assert settings.resolved_database_url == f"sqlite:///{tmp_path / 'campiq.db'}"

    def test_settings_module_can_be_reimported(self, monkeypatch):
        """Ensure no leftover state between tests by reimporting settings."""
        monkeypatch.delenv("CAMPIQ_DATABASE_URL", raising=False)
        monkeypatch.delenv("DATABASE_URL", raising=False)
        import backend.app.config as config_module
        import importlib
        importlib.reload(config_module)
        assert config_module.settings.resolved_database_url.startswith("sqlite:///")
