# SQLite-to-PostgreSQL migration rehearsal

## Existing utility safety review

`backend/migrate_sqlite_to_postgres.py` is not a production-ready migration:

1. It reads its target from `CAMPIQ_DATABASE_URL`, so the configured app/production database can accidentally be selected.
2. It does not require a target name that identifies a rehearsal database.
3. `Base.metadata.create_all()` runs before target emptiness checks, creating schema even when the command later refuses to copy.
4. It checks only modeled tables for rows. Unknown tables, views, schemas, and other unexpected target relations are not rejected.
5. It silently skips source tables missing from the source or unknown to the model; there is no exact 31-table compatibility gate.
6. It does not compare source and model columns, types, nullability, primary keys, foreign keys, unique constraints, check constraints, or indexes.
7. It does not compare source/target row counts after copy, compare row contents, or detect missing/extra records.
8. It does not verify foreign-key integrity, constraints, or indexes after copying.
9. It reads each entire table into memory before batching inserts, which is unbounded for larger databases.
10. It sets sequences only for columns literally named `id`; other generated integer primary keys are omitted. A missing sequence can also fail late.
11. It prints only an aggregate row total and has no structured migration report or representative account/session checks.
12. Although its inserts are inside a transaction, table creation is outside that transaction and can remain after a failed run.
13. It has no rollback test and no post-rollback verification.
14. SQLite date/time and JSON serialization compatibility is assumed rather than checked.

## Safe rehearsal command

`backend/rehearse_sqlite_to_postgres.py` is intentionally rollback-only. It
reads `data/campiq.db` read-only, requires the dedicated
`CAMPIQ_REHEARSAL_DATABASE_URL`, rejects target names without `rehearsal`, and
refuses a target containing user relations or non-public schemas. DDL, copied
records, sequence alignment, and verification occur in one PostgreSQL
transaction. The command always rolls that transaction back and verifies that
the target is empty afterward; there is no commit option.

Before running it, create a separate disposable PostgreSQL database, e.g.
`campiq_rehearsal_2026`, and set its URL in the shell's secret environment.
Do not set or change the active application database URL for this rehearsal.
The command writes a permission-restricted JSON report to
`data/migration-reports/postgres_rehearsal_latest.json`; it does not put
credentials in the report.

```sh
CAMPIQ_REHEARSAL_DATABASE_URL='postgresql+psycopg://…/campiq_rehearsal_2026' \
  .venv/bin/python -m backend.rehearse_sqlite_to_postgres
```

The script validates the full modeled table set and schema shape, compares
pre/post row counts and row fingerprints for every table, checks foreign-key
orphans, and checks sequence alignment before rolling back. The post-rollback
emptiness check demonstrates that the rehearsal left no schema or records
behind. A passing rehearsal is not authorization to run the original
copy utility or to migrate production.
