# SQLite-to-PostgreSQL migration

This document describes the CampusIQ migration tooling for copying an existing
SQLite database to a production PostgreSQL database (e.g. Neon). It covers the
hardened migration utility, safety checks, rehearsal, backup, rollback, and
recovery procedures.

## Files

- `backend/migrate_sqlite_to_postgres.py` — hardened migration utility.
  Reads `CAMPIQ_SOURCE_SQLITE_URL` (source) and
  `CAMPIQ_MIGRATION_DATABASE_URL` (target). Never reads
  `CAMPIQ_DATABASE_URL`.
- `backend/rehearse_sqlite_to_postgres.py` — rollback-only rehearsal utility.
  Requires `CAMPIQ_REHEARSAL_DATABASE_URL`. Always rolls back.
- `backend/tests/test_migration.py` — automated tests for success, failure,
  partial migration, and rollback scenarios.

## The 14 safety fixes

The original `migrate_sqlite_to_postgres.py` had 14 safety and reliability
issues. All are resolved in the hardened version:

1. **Target from `CAMPIQ_DATABASE_URL`** → The migration utility now reads its
   target exclusively from `CAMPIQ_MIGRATION_DATABASE_URL`. The application's
   own `CAMPIQ_DATABASE_URL` is never read by the script.
2. **No rehearsal target name requirement** → Rehearsal mode requires a target
   database name containing `rehearsal`; production mode requires explicit
   `CAMPIQ_MIGRATION_CONFIRM=yes` for production-like names.
3. **`create_all()` before emptiness check** → The target is checked for
   emptiness (tables, views, sequences, schemas) before any schema is created.
4. **Only modeled tables checked** → Full target emptiness check including
   views, materialized views, sequences, and non-public schemas.
5. **Silent table skips / no 31-table gate** → An exact match between source
   tables and the SQLAlchemy model (31 tables) is enforced; missing or extra
   tables fail the migration.
6. **No schema comparison** → Source schema is compared against the model for
   columns, types, nullability, primary keys, foreign keys, unique constraints,
   check constraints, and indexes.
7. **No row count/content verification** → Pre/post row counts, row-content
   fingerprints (SHA-256), and foreign-key orphan checks are all performed.
8. **No FK verification** → Foreign-key orphan counts are checked per
   relationship after the copy.
9. **Unbounded memory reads** → Tables are copied in bounded batches (default
   500 rows); entire tables are never read into memory at once.
10. **Sequences only for `id` columns** → Sequences are aligned for ALL
    integer autoincrement primary keys, not just columns named `id`.
11. **Only aggregate row total** → A structured JSON migration report is
    written to `data/migration-reports/postgres_migration_<timestamp>.json`
    with counts, mismatches, FK checks, sequence adjustments, and timestamps.
12. **DDL outside transaction** → All DDL and data operations run in a single
    transaction; on failure the transaction is rolled back.
13. **No rollback test** → Rehearsal mode always rolls back and verifies the
    target is empty afterward. Failed migrations trigger best-effort table
    cleanup.
14. **Date/time and JSON compatibility assumed** → SQLite JSON TEXT values are
    parsed into Python objects; SQLite date/time strings are parsed into Python
    `datetime`/`date` objects before insertion into PostgreSQL.

## Usage

### Step 1: Rehearsal (rollback-only — safe to run first)

Create a separate, disposable PostgreSQL database whose name contains
`rehearsal` (e.g. `campiq_rehearsal_2026`). Set its URL in the shell
environment — never in `.env`. Then run:

```sh
CAMPIQ_MIGRATION_DATABASE_URL='postgresql+psycopg://…/campiq_rehearsal_2026' \
CAMPIQ_SOURCE_SQLITE_URL='sqlite:////absolute/path/to/data/campiq.db' \
CAMPIQ_MIGRATION_MODE=rehearsal \
.venv/bin/python -m backend.migrate_sqlite_to_postgres
```

The rehearsal:

- Reads `data/campiq.db` **read-only** (the source is never modified).
- Validates all 31 modeled tables, schema shape, and type compatibility.
- Copies data inside a single transaction.
- Verifies row counts, row fingerprints, FK integrity, and sequence alignment.
- **Always rolls back** and verifies the target is empty afterward.
- Writes a permission-restricted (`0o600`) JSON report to
  `data/migration-reports/`.

A passing rehearsal (`status: "passed; all rehearsal DDL and data rolled back"`)
is required before proceeding to production migration.

### Step 2: Pre-migration backup

Before migrating production, take an off-band copy of the SQLite database:

```sh
cp data/campiq.db data/campiq.db.pre-migration-$(date -u +%Y%m%d_%H%M%S)
```

The source database is opened read-only by all migration scripts and is never
modified, so this file is your authoritative rollback source.

### Step 3: Production migration

Create a fresh, **completely empty** PostgreSQL database for production. The
migration utility refuses to copy into a target that contains any tables,
views, sequences, or non-public schemas.

Run:

```sh
CAMPIQ_MIGRATION_DATABASE_URL='postgresql+psycopg://…/campiq_prod' \
CAMPIQ_SOURCE_SQLITE_URL='sqlite:////absolute/path/to/data/campiq.db' \
CAMPIQ_MIGRATION_MODE=production \
CAMPIQ_MIGRATION_CONFIRM=yes \
.venv/bin/python -m backend.migrate_sqlite_to_postgres
```

- `CAMPIQ_MIGRATION_CONFIRM=yes` is required for production-like target names
  (e.g. `campiq`, `production`, `campiq_prod`).
- The migration commits only after all verification checks pass.
- A structured JSON report is written to `data/migration-reports/`.

After the migration, point `CAMPIQ_DATABASE_URL` at the new PostgreSQL
database and start the app. The app's `create_all()` is non-destructive
(it only creates missing tables).

## Backup strategy

- **SQLite backups:** `backend/app/services/backup.py` creates SQLite backups
  using `sqlite3.Connection.backup()` with `PRAGMA integrity_check`.
  Backup files are `chmod 0o600`.
- **PostgreSQL backups:** `scripts/backup-postgres.sh` runs `pg_dump
  --format=custom` with retention (`CAMPIQ_BACKUP_RETENTION_DAYS`, default 30)
  and `umask 077`. Requires `pg_dump` installed on the server.
- **Backups are stored on the same filesystem** as the database
  (`data/backups/`). Copy them off-site (e.g. S3, separate volume) for
  production durability.

## Rollback and recovery

### Rollback before cutover

If the migration fails or verification detects issues, the target PostgreSQL
database is left empty (best-effort table cleanup is performed). Simply
re-point `CAMPIQ_DATABASE_URL` back to the SQLite source and investigate the
migration report in `data/migration-reports/`.

### Rollback after cutover

If problems arise after pointing production at PostgreSQL:

1. Stop the application.
2. Restore the pre-migration SQLite backup:
   ```sh
   cp data/campiq.db.pre-migration-*.db data/campiq.db
   ```
3. Re-point `CAMPIQ_DATABASE_URL` to the SQLite database (or unset it to use
   the default `sqlite:///./data/campiq.db`).
4. Start the app. The app's `create_all()` is non-destructive.

### PostgreSQL point-in-time recovery

If using a managed PostgreSQL provider (e.g. Neon), use the provider's
backup/restore or branching feature to restore the database to its pre-migration
state. The migration utility does not produce PostgreSQL rollback artifacts;
the pre-migration SQLite file is the authoritative rollback source.

## Running the tests

```sh
.venv/bin/python -m pytest backend/tests/test_migration.py
```

All tests use temporary SQLite databases. No PostgreSQL server, no external
network, and no modification of `data/campiq.db` is required.