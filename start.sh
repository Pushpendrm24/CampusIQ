#!/usr/bin/env bash
# CampusIQ launcher for local development and Render deployment.
# Builds the frontend when needed and serves the whole app from FastAPI.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

HOST="${CAMPIQ_HOST:-0.0.0.0}"
PORT="${CAMPIQ_PORT:-${PORT:-8000}}"

mkdir -p "$ROOT/data"

say() { printf '%s\n' "$*"; }
fail() { printf 'Error: %s\n' "$*" >&2; exit 1; }

if ! command -v python3 >/dev/null 2>&1; then
  fail "python3 was not found. Install Python 3.11 or newer."
fi
if ! command -v npm >/dev/null 2>&1; then
  fail "npm was not found. Install Node.js 20 or newer."
fi

if [ ! -x "$ROOT/.venv/bin/python" ]; then
  say "Creating the Python virtual environment..."
  python3 -m venv "$ROOT/.venv"
fi

if ! "$ROOT/.venv/bin/python" -c "import fastapi, sqlalchemy, pandas, pymupdf, argon2, psycopg" >/dev/null 2>&1; then
  say "Installing backend dependencies..."
  "$ROOT/.venv/bin/python" -m pip install --upgrade pip >/dev/null
  "$ROOT/.venv/bin/python" -m pip install -r "$ROOT/backend/requirements.txt"
fi

if [ ! -d "$ROOT/frontend/node_modules" ]; then
  say "Installing frontend dependencies..."
  (cd "$ROOT/frontend" && npm install)
fi

if [ ! -f "$ROOT/frontend/dist/index.html" ]; then
  say "Building the frontend..."
  (cd "$ROOT/frontend" && npm run build)
fi

say "Starting CampusIQ on http://$HOST:$PORT ..."
exec "$ROOT/.venv/bin/uvicorn" backend.app.main:app --host "$HOST" --port "$PORT"
