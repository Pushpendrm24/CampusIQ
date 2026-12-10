#!/usr/bin/env bash
# CampusIQ local launcher for macOS.
# Builds the frontend when needed and serves the whole app from FastAPI.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

HOST="${CAMPIQ_HOST:-127.0.0.1}"
PORT="${CAMPIQ_PORT:-8000}"
PID_FILE="$ROOT/data/campiq.pid"
LOG_FILE="$ROOT/data/campiq.log"
HEALTH_URL="http://$HOST:$PORT/api/health"

mkdir -p "$ROOT/data"

say() { printf '%s\n' "$*"; }
fail() { printf 'Error: %s\n' "$*" >&2; exit 1; }

if ! command -v python3 >/dev/null 2>&1; then
  fail "python3 was not found. Install Python 3.11 or newer (https://www.python.org)."
fi
if ! command -v npm >/dev/null 2>&1; then
  fail "npm was not found. Install Node.js 20 or newer (https://nodejs.org)."
fi

if [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE" 2>/dev/null)" 2>/dev/null; then
  say "CampusIQ is already running (pid $(cat "$PID_FILE"))."
  say "Open http://$HOST:$PORT"
  exit 0
fi
rm -f "$PID_FILE"

if curl -sf "$HEALTH_URL" >/dev/null 2>&1; then
  say "CampusIQ already responds at http://$HOST:$PORT (started outside this script)."
  exit 0
fi

if [ ! -x "$ROOT/.venv/bin/python" ]; then
  say "Creating the Python virtual environment..."
  python3 -m venv "$ROOT/.venv"
fi

if ! "$ROOT/.venv/bin/python" -c "import fastapi, sqlalchemy, pandas, pymupdf, argon2, psycopg" >/dev/null 2>&1; then
  say "Installing backend dependencies (first run only)..."
  "$ROOT/.venv/bin/python" -m pip install --upgrade pip >/dev/null
  "$ROOT/.venv/bin/python" -m pip install -r "$ROOT/backend/requirements.txt"
fi

if [ ! -d "$ROOT/frontend/node_modules" ]; then
  say "Installing frontend dependencies (first run only)..."
  (cd "$ROOT/frontend" && npm install)
fi

needs_build=0
if [ ! -f "$ROOT/frontend/dist/index.html" ]; then
  needs_build=1
elif [ -n "$(find "$ROOT/frontend/src" "$ROOT/frontend/index.html" "$ROOT/frontend/package.json" \
  "$ROOT/frontend/vite.config.ts" "$ROOT/frontend/tailwind.config.js" \
  -newer "$ROOT/frontend/dist/index.html" -print -quit 2>/dev/null)" ]; then
  needs_build=1
fi
if [ "$needs_build" -eq 1 ]; then
  say "Building the frontend..."
  (cd "$ROOT/frontend" && npm run build)
fi

say "Starting CampusIQ on http://$HOST:$PORT ..."
nohup "$ROOT/.venv/bin/uvicorn" backend.app.main:app \
  --host "$HOST" --port "$PORT" \
  >"$LOG_FILE" 2>&1 &
echo $! >"$PID_FILE"

for _ in $(seq 1 60); do
  if curl -sf "$HEALTH_URL" >/dev/null 2>&1; then
    say "CampusIQ is ready: http://$HOST:$PORT"
    say "Logs: $LOG_FILE"
    say "Stop with: ./stop.sh"
    exit 0
  fi
  if ! kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
    break
  fi
  sleep 0.5
done

say "CampusIQ did not start in time. Last log lines:"
tail -n 40 "$LOG_FILE" 2>/dev/null || true
rm -f "$PID_FILE"
exit 1
