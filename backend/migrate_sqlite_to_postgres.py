"""Copy an existing CampusIQ SQLite database to an empty PostgreSQL database.

Set CAMPIQ_DATABASE_URL to the PostgreSQL target and CAMPIQ_SOURCE_SQLITE_URL
to the source SQLite URL, then run this script once before starting the app.
The source database is opened read-only and is never modified.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

from sqlalchemy import create_engine, inspect, text

from backend.app.database import Base, engine as target_engine
from backend.app import models  # noqa: F401 - register all table metadata


def main() -> int:
    source_url = os.environ.get("CAMPIQ_SOURCE_SQLITE_URL")
    if not source_url or not source_url.startswith("sqlite:///"):
        print("Set CAMPIQ_SOURCE_SQLITE_URL=sqlite:////absolute/path/to/campiq.db", file=sys.stderr)
        return 2
    if target_engine.dialect.name != "postgresql":
        print("CAMPIQ_DATABASE_URL must point to PostgreSQL.", file=sys.stderr)
        return 2

    source_path = Path(source_url.removeprefix("sqlite:///"))
    if not source_path.is_file():
        print(f"SQLite source does not exist: {source_path}", file=sys.stderr)
        return 2

    source_engine = create_engine(
        f"sqlite:///file:{source_path}?mode=ro&uri=true",
        connect_args={"check_same_thread": False},
    )
    Base.metadata.create_all(target_engine)
    source_tables = set(inspect(source_engine).get_table_names())
    copied = 0
    try:
        with target_engine.begin() as target:
            for table in Base.metadata.sorted_tables:
                if table.name not in source_tables:
                    continue
                existing = target.execute(text(f'SELECT COUNT(*) FROM "{table.name}"')).scalar_one()
                if existing:
                    raise RuntimeError(
                        f"Target table {table.name!r} is not empty; refusing to merge or overwrite data."
                    )
            with source_engine.connect() as source:
                for table in Base.metadata.sorted_tables:
                    if table.name not in source_tables:
                        continue
                    rows = source.execute(table.select()).mappings().all()
                    for offset in range(0, len(rows), 1000):
                        batch = [dict(row) for row in rows[offset : offset + 1000]]
                        if batch:
                            target.execute(table.insert(), batch)
                            copied += len(batch)

            for table in Base.metadata.sorted_tables:
                if table.name not in source_tables or "id" not in table.c:
                    continue
                target.execute(
                    text(
                        "SELECT setval(pg_get_serial_sequence(:table_name, 'id'), "
                        f'COALESCE((SELECT MAX(id) FROM "{table.name}"), 1), '
                        f'EXISTS (SELECT 1 FROM "{table.name}")'
                        ")"
                    ),
                    {"table_name": table.name},
                )
    finally:
        source_engine.dispose()

    print(f"Copied {copied} rows into PostgreSQL. SQLite source remains unchanged.")
    print("Target: configured PostgreSQL database")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
