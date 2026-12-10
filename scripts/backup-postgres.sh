#!/usr/bin/env bash
# Daily production PostgreSQL backup. Provide CAMPIQ_DATABASE_URL and
# CAMPIQ_DATA_DIR through the service user's environment (never in this file).
set -euo pipefail
umask 077

if [[ -z "${CAMPIQ_DATABASE_URL:-}" ]]; then
  echo "CAMPIQ_DATABASE_URL must be set." >&2
  exit 2
fi
if ! command -v pg_dump >/dev/null 2>&1; then
  echo "Install the PostgreSQL client tools (pg_dump)." >&2
  exit 2
fi

DATA_DIR="${CAMPIQ_DATA_DIR:-./data}"
BACKUP_DIR="$DATA_DIR/backups"
RETENTION_DAYS="${CAMPIQ_BACKUP_RETENTION_DAYS:-30}"
mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%d_%H%M%S)"
TARGET="$BACKUP_DIR/campiq_${STAMP}_scheduled.dump"

PG_CONNINFO="${CAMPIQ_DATABASE_URL/+psycopg/}"
PGDATABASE="$PG_CONNINFO" pg_dump --format=custom --file="$TARGET"
find "$BACKUP_DIR" -type f -name 'campiq_*_scheduled.dump' -mtime "+$RETENTION_DAYS" -delete
echo "Created PostgreSQL backup: $TARGET"
