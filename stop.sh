#!/usr/bin/env bash
# Stop a CampusIQ instance started by ./start.sh.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PID_FILE="$ROOT/data/campiq.pid"

if [ ! -f "$PID_FILE" ]; then
  printf 'CampusIQ is not running (no pid file at %s).\n' "$PID_FILE"
  exit 0
fi

PID="$(cat "$PID_FILE" 2>/dev/null || true)"
if [ -z "${PID:-}" ] || ! kill -0 "$PID" 2>/dev/null; then
  printf 'CampusIQ is not running (stale pid file).\n'
  rm -f "$PID_FILE"
  exit 0
fi

printf 'Stopping CampusIQ (pid %s)...\n' "$PID"
kill "$PID" 2>/dev/null || true
for _ in $(seq 1 20); do
  if ! kill -0 "$PID" 2>/dev/null; then
    rm -f "$PID_FILE"
    printf 'CampusIQ stopped.\n'
    exit 0
  fi
  sleep 0.25
done

printf 'Process did not exit; forcing it to stop.\n'
kill -9 "$PID" 2>/dev/null || true
rm -f "$PID_FILE"
printf 'CampusIQ stopped.\n'
