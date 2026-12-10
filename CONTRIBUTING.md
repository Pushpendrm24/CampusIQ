# Contributing to CampusIQ

Thank you for considering a contribution to CampusIQ! This is an academic
intelligence and productivity workspace with public read-only course pages,
private user workspaces, and one owner-controlled admin account.

## How to contribute

1. **Fork the repo** and create your branch from `main`.
2. **Set up the environment** — see the README "Quick start" section.
3. **Make your changes** and test them:
   ```bash
   # backend tests
   .venv/bin/python -m pytest

   # frontend checks
   cd frontend
   npm run typecheck
   npm run build
   ```
4. **Commit with a clear message** describing what and why.
5. **Open a pull request** against `main`.

## Guidelines

- Keep secrets out of commits. `.env`, `.env.backup_*`, and `.env.rehearsal`
  are gitignored — never commit real credentials.
- Backend changes must keep the test suite green (`39 passed`).
- Frontend changes must pass `npm run typecheck` and `npm run build`.
- Database schema changes require a migration note — legacy academic records
  must not be altered or reassigned.
- All API responses must carry `Cache-Control: no-store`.

## Code style

- Python: follow the existing conventions in `backend/app/`; type hints
  required on public functions.
- TypeScript: follow `frontend/src/` conventions; run `npm run typecheck`
  before committing.

## Security

Please do not disclose security vulnerabilities in public issues. See
[SECURITY.md](SECURITY.md) for responsible disclosure.
