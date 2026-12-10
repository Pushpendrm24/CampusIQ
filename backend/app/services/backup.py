from __future__ import annotations

import re
import os
import shutil
import sqlite3
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from ..config import settings
from ..database import engine
from .settings_service import get_setting, set_setting

BACKUP_RE = re.compile(r"^[A-Za-z0-9_.-]+\.(?:db|dump)$")
EXPECTED_TABLES = {"courses", "professors", "course_offerings", "grade_distributions"}


def _timestamp() -> str:
    return datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")


def _pg_conninfo() -> str:
    return settings.resolved_database_url.replace(
        "postgresql+psycopg://", "postgresql://", 1
    )


def create_backup(db, *, reason: str = "manual") -> dict[str, Any]:
    settings.ensure_dirs()
    safe_reason = re.sub(r"[^a-zA-Z0-9_-]", "", reason)[:24] or "backup"
    is_sqlite = engine.dialect.name == "sqlite"
    extension = "db" if is_sqlite else "dump"
    filename = f"campiq_{_timestamp()}_{safe_reason}.{extension}"
    target = settings.backups_dir / filename
    if is_sqlite:
        db_path = settings.database_path
        if not db_path or not db_path.exists():
            raise FileNotFoundError("Database file does not exist yet.")
        source = sqlite3.connect(db_path)
        destination = sqlite3.connect(target)
        try:
            source.backup(destination)
            result = destination.execute("PRAGMA integrity_check").fetchone()
            if not result or result[0] != "ok":
                raise ValueError("Backup integrity check failed.")
        finally:
            source.close()
            destination.close()
    else:
        if not shutil.which("pg_dump"):
            raise RuntimeError("PostgreSQL backups require the pg_dump client utility.")
        result = subprocess.run(
            ["pg_dump", "--format=custom", "--file", str(target)],
            capture_output=True,
            text=True,
            check=False,
            env={**os.environ, "PGDATABASE": _pg_conninfo()},
        )
        if result.returncode:
            target.unlink(missing_ok=True)
            raise RuntimeError(f"PostgreSQL backup failed: {result.stderr.strip()[:500]}")
    target.chmod(0o600)
    stamp = datetime.now(timezone.utc).isoformat()
    set_setting(db, "last_backup_at", stamp)
    return {
        "filename": filename,
        "size_bytes": target.stat().st_size,
        "created_at": stamp,
        "reason": reason,
        "path": target,
    }


def list_backups() -> list[dict[str, Any]]:
    settings.ensure_dirs()
    items = []
    for path in sorted(
        [*settings.backups_dir.glob("*.db"), *settings.backups_dir.glob("*.dump")],
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    ):
        if not BACKUP_RE.fullmatch(path.name):
            continue
        stat = path.stat()
        items.append(
            {
                "filename": path.name,
                "size_bytes": stat.st_size,
                "created_at": datetime.fromtimestamp(stat.st_mtime, timezone.utc).isoformat(),
                "kind": "auto" if "pre-restore" in path.name else "manual",
                "database": "postgresql" if path.suffix == ".dump" else "sqlite",
            }
        )
    return items


def backup_path(filename: str) -> Path:
    if not BACKUP_RE.fullmatch(filename):
        raise ValueError("Invalid backup filename.")
    path = settings.backups_dir / filename
    if path.parent != settings.backups_dir or not path.exists():
        raise FileNotFoundError("Backup not found.")
    return path


def validate_sqlite(path: Path) -> None:
    if path.stat().st_size < 1024:
        raise ValueError("The file is too small to be a CampusIQ database backup.")
    connection = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    try:
        check = connection.execute("PRAGMA integrity_check").fetchone()
        if not check or check[0] != "ok":
            raise ValueError("SQLite integrity check failed for the supplied file.")
        tables = {
            row[0]
            for row in connection.execute(
                "SELECT name FROM sqlite_master WHERE type='table'"
            ).fetchall()
        }
        missing = EXPECTED_TABLES - tables
        if missing:
            raise ValueError(
                "The supplied database is not a CampusIQ backup. Missing tables: "
                + ", ".join(sorted(missing))
            )
    finally:
        connection.close()


def validate_backup(path: Path) -> None:
    if path.suffix == ".db":
        validate_sqlite(path)
        return
    if path.suffix != ".dump" or not shutil.which("pg_restore"):
        raise ValueError("PostgreSQL backups require a .dump file and pg_restore.")
    result = subprocess.run(
        ["pg_restore", "--list", str(path)],
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode or "TABLE public courses" not in result.stdout:
        raise ValueError("The supplied file is not a valid CampusIQ PostgreSQL backup.")


def restore_from_file(source_path: Path, db, *, source_label: str) -> dict[str, Any]:
    validate_backup(source_path)
    if (engine.dialect.name == "sqlite") != (source_path.suffix == ".db"):
        raise ValueError("This backup belongs to a different database engine.")
    settings.ensure_dirs()
    pre_backup = create_backup(db, reason="pre-restore")
    db.close()
    engine.dispose()
    if engine.dialect.name != "sqlite":
        result = subprocess.run(
            [
                "pg_restore",
                "--clean",
                "--if-exists",
                "--no-owner",
                str(source_path),
            ],
            capture_output=True,
            text=True,
            check=False,
            env={**os.environ, "PGDATABASE": _pg_conninfo()},
        )
        if result.returncode:
            engine.dispose()
            raise ValueError(f"PostgreSQL restore failed: {result.stderr.strip()[:500]}")
        engine.dispose()
        from ..security import revoke_all_sessions

        revoke_all_sessions()
        return {
            "status": "restored",
            "source": source_label,
            "pre_restore_backup": pre_backup["filename"],
            "restored_at": datetime.now(timezone.utc).isoformat(),
            "note": "PostgreSQL database restored from a validated custom-format backup.",
        }
    db_path = settings.database_path
    if db_path is None:
        raise ValueError("A SQLite database path is not configured.")
    destination = sqlite3.connect(db_path)
    source = sqlite3.connect(source_path)
    try:
        source.backup(destination)
        destination.commit()
        check = destination.execute("PRAGMA integrity_check").fetchone()
        if not check or check[0] != "ok":
            raise ValueError("Restored database failed its integrity check.")
    finally:
        source.close()
        destination.close()
        engine.dispose()
    from ..security import revoke_all_sessions

    revoke_all_sessions()
    return {
        "status": "restored",
        "source": source_label,
        "pre_restore_backup": pre_backup["filename"],
        "restored_at": datetime.now(timezone.utc).isoformat(),
        "note": "Reload the app. Existing browser data will now read from the restored database.",
    }


def restore_backup(filename: str, db) -> dict[str, Any]:
    path = backup_path(filename)
    return restore_from_file(path, db, source_label=filename)


def save_uploaded_backup(source: Path, filename: str) -> Path:
    settings.ensure_dirs()
    safe_name = re.sub(r"[^A-Za-z0-9_.-]", "_", Path(filename).name)
    if not safe_name.endswith((".db", ".dump")):
        safe_name += ".db"
    unique = f"upload_{_timestamp()}_{safe_name}"
    target = settings.uploads_dir / unique
    shutil.copyfile(source, target)
    return target
