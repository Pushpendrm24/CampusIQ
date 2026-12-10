# CampusIQ

CampusIQ is an academic intelligence and productivity workspace with public
read-only course and professor pages, private user workspaces, and one
owner-controlled admin account. Visitors can browse without an account; user
registration is public, while global academic-data writes remain owner-only.

The app combines course and professor history, grade analytics, academic and
student utilities, local PDF/image tools, planning, and a guided CSV/Excel
import pipeline in a pearl, graphite and cobalt interface with selective
Liquid Glass surfaces.

> **Data honesty first.** CampusIQ never invents grade distributions, ratings
> or AGP values. Missing values are shown as missing. Demo records live in a
> separate sandbox and are always labelled. The default grade scale is an
> editable template, **not** a claim about official IITK grade points.

---

## Quick start (macOS)

Requirements: **Python 3.11+** and **Node.js 20+** (with npm). To enable owner
write access, configure the admin environment variables below before starting.

```bash
cd /Users/pushpendramina/CampusIQ
chmod +x start.sh stop.sh        # first time only
./start.sh
```

Open **http://127.0.0.1:8000**. Public pages are available without signing in.
Create an account for a personal workspace, or use **Admin login** to manage
shared records.

`start.sh` will:

1. create `.venv` and install `backend/requirements.txt` if needed,
2. install frontend dependencies if `node_modules` is missing,
3. build the React app when `frontend/dist` is missing or older than the source,
4. start FastAPI in the background, wait for `/api/health`, and write
   `data/campiq.pid` plus `data/campiq.log`.

Stop it with:

```bash
./stop.sh
```

Your database, uploads and backups survive restarts. The first launch creates
an empty database automatically.

### Development mode

Run the API and Vite separately for hot reload:

```bash
# terminal 1
.venv/bin/uvicorn backend.app.main:app --reload --host 127.0.0.1 --port 8000

# terminal 2
cd frontend
npm run dev
```

Vite serves http://127.0.0.1:5173 and proxies `/api` to port 8000.

### Configuration

Copy `.env.example` to `.env` to override defaults. All variables are optional:

| Variable | Default | Purpose |
| --- | --- | --- |
| `CAMPIQ_DATA_DIR` | `./data` | Database, uploads and backup folder |
| `CAMPIQ_DATABASE_URL` | `sqlite:///./data/campiq.db` | Full SQLAlchemy URL |
| `CAMPIQ_MAX_UPLOAD_MB` | `20` | Import/file upload size limit |
| `CAMPIQ_MAX_IMPORT_ROWS` | `50000` | Rows accepted in one import |
| `CAMPIQ_HOST` / `CAMPIQ_PORT` | `127.0.0.1` / `8000` | Used by `start.sh` |
| `CAMPIQ_CORS_ORIGINS` | Vite dev origins | Development only |
| `CAMPIQ_ADMIN_USERNAME` | unset | The sole admin username; no registration |
| `CAMPIQ_ADMIN_PASSWORD` | unset | Admin passphrase (12+ chars); Argon2id verified |
| `CAMPIQ_SMTP_HOST` / `CAMPIQ_SMTP_PORT` | unset / `587` | SMTP host and TLS port for verification/reset email |
| `CAMPIQ_SMTP_USERNAME` / `CAMPIQ_SMTP_PASSWORD` | unset | Required credentials; Gmail requires a Google App Password |
| `CAMPIQ_SMTP_FROM` | unset | Required sender, matching the authenticated sender or verified alias |
| `CAMPIQ_PUBLIC_APP_URL` | `http://127.0.0.1:8000` | Public base URL for verification/reset links |
| `CAMPIQ_GOOGLE_CLIENT_ID` | unset | Google OAuth web application client ID |
| `CAMPIQ_GOOGLE_CLIENT_SECRET` | unset | Google OAuth client secret; server-side only |
| `CAMPIQ_GOOGLE_REDIRECT_URI` | `<public URL>/api/account/google/callback` | Exact callback URI registered with Google |
| `CAMPIQ_SESSION_TTL_HOURS` | `12` | Admin session lifetime (1–168 hours) |
| `CAMPIQ_COOKIE_SECURE` | `false` | Set `true` when served through HTTPS |
| `CAMPIQ_MAX_BACKUP_MB` | `1024` | Max uploaded backup restore size |

Generate a strong password with
`python3 -c 'import secrets; print(secrets.token_urlsafe(32))'`. Set it only in
the server environment or ignored `.env` file. CampusIQ never includes admin
credentials in the frontend. Passwords are verified with Argon2id; sessions
use revocable, expiring HTTP-only SameSite cookies and CSRF tokens. Login
attempts are rate limited. If credentials are absent or the password is too
short, public browsing still works but admin login is disabled and writes fail
closed.

#### Gmail SMTP setup

Public registration and password reset email require the following server-side
variables. For Gmail, create a Google **App Password** (2-Step Verification
must be enabled); do not use your regular Gmail password. Put these values in
the ignored `.env` file or your service's secret manager:

```sh
CAMPIQ_SMTP_HOST=smtp.gmail.com
CAMPIQ_SMTP_PORT=587
CAMPIQ_SMTP_USERNAME=your.address@gmail.com
CAMPIQ_SMTP_PASSWORD=your_google_app_password
CAMPIQ_SMTP_FROM='CampusIQ <your.address@gmail.com>'
CAMPIQ_PUBLIC_APP_URL=http://127.0.0.1:8000
```

Port `587` uses STARTTLS; port `465` uses SSL/TLS. In production, use the
public HTTPS URL for `CAMPIQ_PUBLIC_APP_URL`. Keep `.env` permissions at `600`;
credentials are not sent to the frontend or written to application logs.
Restart CampusIQ after changing mail configuration.

#### Google sign-in

Create an OAuth **Web application** client in Google Cloud Console. Register
the exact callback URI
`https://your-public-host/api/account/google/callback` as an authorized
redirect URI, then set `CAMPIQ_GOOGLE_CLIENT_ID`,
`CAMPIQ_GOOGLE_CLIENT_SECRET`, and (if the derived URI differs)
`CAMPIQ_GOOGLE_REDIRECT_URI` in the server environment. Keep the client secret
server-side; it is never included in the frontend. The backend uses
authorization code flow with PKCE, state and nonce checks, and validates the
Google ID-token signature, issuer, audience and expiry. Only a validated token
with `email_verified=true` can sign in or link an existing account. Linking is
by that verified email, preserving the existing account and password; no
separate Google-identity database table is required.

### Public and admin access

- Public: the complete website, including course/professor pages, analytics,
  charts, academic calculators, student planning, productivity and temporary
  PDF/image processing.
- Anonymous planning/productivity entries are stored only in the visitor's
  browser, never in the shared CampusIQ database. File processing returns
  results without adding uploads to academic records.
- Admin-only: shared academic database changes, imports, source management,
  backups, admin settings, private owner notes, import artifacts and backup
  downloads. Demo mode and its illustrative records are also admin-only.
- Backend authorization protects API calls even if the frontend is bypassed.
  Cookie-authenticated writes require a CSRF token and an allowed request
  origin. Logging out revokes the server-side session immediately.
- There is one admin identity configured by the server. There is no public
  admin registration or user-management endpoint. Public accounts have the
  fixed `USER` role; personal data is keyed to the server-authenticated account.
- User-owned routes verify the account session and CSRF token independently;
  record lookups include the authenticated account ID. Legacy owner workspace
  tables are intentionally not reassigned to public accounts.

### Production PostgreSQL and HTTPS

For production, use a persistent PostgreSQL database and terminate HTTPS at a
trusted reverse proxy or hosting platform. Example server environment:

```sh
CAMPIQ_DATABASE_URL='postgresql+psycopg://campiq:...@db-host:5432/campiq'
CAMPIQ_ADMIN_USERNAME='owner'
CAMPIQ_ADMIN_PASSWORD='(strong secret from your secret manager)'
CAMPIQ_COOKIE_SECURE=true
CAMPIQ_CORS_ORIGINS='https://campiq.example.com'
CAMPIQ_DATA_DIR='/persistent/campiq-data'
```

Keep these values on the server, restrict the database to the application
network, and configure HTTPS/HSTS at the proxy. PostgreSQL deployments need
`pg_dump` and `pg_restore` installed for the in-app backup/restore feature.

#### Preserve and migrate the existing SQLite database

The app does not migrate or overwrite databases automatically. First make and
verify an out-of-band copy of `data/campiq.db`. Create an **empty persistent**
PostgreSQL database, set `CAMPIQ_DATABASE_URL` to it, and run the copy utility
with the source path:

```sh
CAMPIQ_DATABASE_URL='postgresql+psycopg://...' \
CAMPIQ_SOURCE_SQLITE_URL='sqlite:////absolute/path/to/data/campiq.db' \
.venv/bin/python -m backend.migrate_sqlite_to_postgres
```

The utility refuses a non-empty target, preserves row IDs and records, and
does not modify the SQLite source. Verify the migrated counts and backup before
pointing production traffic to PostgreSQL.

#### Scheduled backups

The admin dashboard supports manual engine-native backups. For a daily
PostgreSQL off-site backup, install PostgreSQL client tools and schedule
`scripts/backup-postgres.sh` under the service account (for example, a daily
cron job). Provide `CAMPIQ_DATABASE_URL`, `CAMPIQ_DATA_DIR`, and optionally
`CAMPIQ_BACKUP_RETENTION_DAYS` through the service manager/secret store.
Backups are permission-restricted, but should still be encrypted and copied to
storage separate from the database host.

---

## What is included

### Overview
- Dashboard with data-health summary, department analytics, recent activity,
  verified database counts and shortcuts to existing public tools.
- Global search across courses, professors and public tools with
  keyboard-friendly results.
- Demo mode and illustrative records are restricted to the authenticated owner.

### Course Intelligence
- Course directory, filters and detail pages with per-term offerings.
- Reported AGP is kept separate from AGP computed from grade counts; every
  number carries its provenance (`reported`, `computed`, or unavailable).
- Grade distributions, instructor links, verification status, source notes.
- Admin-only CRUD for courses, offerings, grade counts and instructors.
- Professor Intelligence pages plus side-by-side comparison of 2–6
  professors, with an explicit methodology note and no invented ratings.

### Academic Tools
- SPI/CPI calculator using the public grade scale. Visitor-saved results remain
  in browser storage; admin-saved results are private database records.
- Scientific calculator, matrix operations, percentage conversion and unit
  conversion.
- Classification rules are visible in Settings; thresholds remain configurable.

### IITK Student Tools
- Planned courses and credit totals.
- Weekly timetable.
- Attendance tracker with target percentage, safe bunks and classes needed.
- Semester records and term-wise SPI/CPI summary.
- Available publicly; visitor entries stay in browser storage.

### Local file tools
- PDF merge, split by page ranges, compress, and PDF → images.
- Images → PDF, plus image resize, compress and format conversion.
- Public tools temporarily process uploads on the CampusIQ server and return
  downloads directly; files are not added to the academic database.

### Productivity
- Tasks with priority, due date/time, categories and completion state.
- Notes with tags and pinning.
- Day planner blocks.
- Study-session log with charts.
- Client-side Pomodoro timer whose completed sessions are saved locally.
- Productivity tools are public; anonymous workspace data stays in the visitor's
  browser, while private owner records remain admin-only.
- The day planner is manually maintained; there is no institutional calendar
  feed or external calendar synchronization.

### Data Management
- Guided CSV/XLSX/XLS import wizard with column mapping, preview, per-row
  errors/warnings, duplicate detection, grade reconciliation and a reversible
  batch history.
- Manual export of courses, professors and offerings to CSV or XLSX.
- Data audit for missing/inconsistent values.
- One-click backups, download, restore-from-file and delete.
- Demo sandbox load/clear, fully isolated from real records.
- CSV/XLSX import templates are available from the owner-only import wizard.

### Settings
- Profile (name, roll number, department, program).
- Appearance (theme, sidebar mode, reduced motion).
- Editable grade scale and classification thresholds.
- Read-only explanation of the ordered classification rules.

---

### Current scope note

CampusIQ does not currently include an institutional academic-calendar feed,
public document/resource library, or notification center. Calendar-like entries
are personal planner blocks; they are not official academic dates. No documents,
dates, or integrations are fabricated by the interface.

## Data integrity rules

These are enforced by the backend, not just the UI:

- **Validation is never silent.** Import previews list every invalid row and
  the reason. Invalid rows are never committed.
- **Duplicates are reported.** Existing courses/professors/offerings are
  matched by scoped keys; the wizard says whether a row will be skipped or
  updated.
- **Create-missing toggles are enforced.** If "Create missing courses" or
  "Create missing professors" is off, rows that need a new record fail with an
  explicit explanation instead of creating it anyway.
- **Grade totals must agree.** If grade counts do not match `students_graded`,
  the row fails unless you explicitly enable reconciliation, which is shown as
  a warning.
- **AGP is not fabricated.** A reported AGP is stored as reported. Otherwise
  CampusIQ computes it from grade counts using your current scale and labels
  it as computed. If neither is possible, AGP stays empty.
- **Imports are reversible.** Each batch stores the IDs it created and the
  previous values it changed. Reverting removes created records and restores
  updated ones where it is safe to do so.
- **Demo data is separate.** Demo courses/professors/offerings carry
  `is_demo = true`; real queries never mix them. Clearing demo data preserves
  real records and detaches personal notes from demo items.
- **Backups are real SQLite files.** Restores create a `pre-restore` backup
  first, so a restore can itself be undone.
- **Uploads are constrained.** File extensions, sizes, row counts, page counts
  and image dimensions are limited. Backup/upload paths are validated against
  directory traversal.

### Grade scale disclaimer

The default scale in Settings (`A*`/`A = 10` … `F = 0`) is an **editable
template** provided so the calculators and analytics have a starting point.
It is not asserted to be the official IIT Kanpur conversion. Verify grade
points against official academic policy and edit the scale in **Settings →
Grade scale** before relying on CPI/SPI results.

### Import workflow

1. **Data → Import**, upload `.csv`, `.xlsx` or `.xls`.
2. Pick the import type and worksheet. CampusIQ auto-detects columns; adjust
   the mapping so each source column points at the right target field.
3. Map grade columns to `grade:<label>` (wide format only).
4. Review the preview: totals, valid/error/duplicate counts, every error row,
   and warnings.
5. Commit. The result reports imported, updated, skipped and failed rows.
6. Use **Import history → Revert** to undo the entire batch.

Templates are downloadable from the wizard and from
`/api/imports/template/{offerings|courses|professors}.{csv|xlsx}`.

Sample files live in [`samples/`](samples/README.md). They are **fictional**
and exist only to test the wizard.

---

## Testing

The automated backend suite uses an isolated temporary database, so it never
touches `data/campiq.db`:

```bash
.venv/bin/python -m pytest
```

Covered: health/settings, course/offering analytics, professor comparison,
productivity and student-tool CRUD, import upload → preview → commit → revert,
duplicate detection and grade reconciliation, demo isolation, exports, backups,
every PDF/image operation, public read-only access, denied anonymous writes,
CSRF/origin checks, admin CRUD, logout revocation and expired-session denial,
public account verification and cross-account note isolation, plus mocked SMTP
STARTTLS/SSL transport checks. Expected result: **39 passed**.

Frontend checks:

```bash
cd frontend
npm run typecheck
npm run build
```

The production build is written to `frontend/dist` and served by FastAPI.

### Manual smoke checklist

1. `./start.sh`, open http://127.0.0.1:8000.
2. Switch **Real / Demo** in the sidebar; confirm the warning banner only
   appears in demo mode.
3. Import `samples/offerings_sample.csv`, inspect errors/warnings, commit,
   then revert from Import history.
4. Create a backup, download it, and confirm the file starts with
   `SQLite format 3`.
5. Calculate an SPI in Academic Tools and reload the page to confirm it was
   saved.
6. Merge or split a PDF in File Tools and confirm the download opens.

---

## Project layout

```
CampusIQ/
├── backend/
│   ├── app/
│   │   ├── config.py          # environment + paths
│   │   ├── database.py        # SQLite engine/session, pragmas
│   │   ├── models.py          # SQLAlchemy models
│   │   ├── schemas.py         # Pydantic request/response models
│   │   ├── services/          # analytics, importer, backups, demo, settings
│   │   └── routers/           # dashboard, courses, professors, imports, …
│   ├── tests/                 # pytest suite (isolated temp DB)
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── components/        # layout, UI primitives, charts, modals
│   │   ├── lib/               # API client, types, contexts, hooks
│   │   └── pages/             # all app screens
│   ├── dist/                  # production build (generated)
│   └── package.json
├── samples/                   # fictional import files + generator
├── data/                      # local database/uploads/backups (gitignored)
├── start.sh / stop.sh
├── .env.example
└── pytest.ini
```

Tech stack: React 19 + TypeScript + Vite + Tailwind CSS + Recharts + Lucide;
FastAPI + SQLAlchemy + SQLite + Pandas + OpenPyXL; PyMuPDF/Pillow for local
file tools.

---

## API overview

Interactive docs: **http://127.0.0.1:8000/api/docs**.

Key groups (all under `/api`):

- `/dashboard`, `/search`, `/activity`
- `/courses`, `/courses/offerings`, `/professors`, `/professors/compare`
- `/imports/upload|preview|commit|history|template`
- `/data/export|audit|demo`
- `/backups`
- `/tasks`, `/notes`, `/blocks`, `/study-sessions`, `/pomodoro`
- `/planned-courses`, `/timetable`, `/attendance`, `/semester-records`
- `/academic/scale|calculate|calculations`
- `/settings`, `/settings/profile|appearance|grade-scale|classification-rules`
- `/files/pdf/merge|split|compress|images`, `/files/images/pdf`, `/files/image/process`

List endpoints that show course/professor data accept `mode=real|demo`.

---

## Privacy and limitations

- The server binds to `127.0.0.1` by default. Do not expose it to a network
  unless you understand the risk; it has no authentication by design.
- File processing is local but capped (PDF 30 MB, image 20 MB, combined
  120 MB, 300 pages per merge, 100 pages per PDF→image request).
- Analytics describe the data you imported. They are not official transcripts,
  placement predictions, or verified instructor evaluations.
- CampusIQ intentionally ships no scraped IITK data and no fabricated ratings.
  You add your own verified records through the UI or import wizard.
- Email verification and password reset require a configured SMTP sender.
- Existing SQLite academic records are retained. New account tables are added
  non-destructively; legacy owner-only workspace rows are not reassigned.
  Back up SQLite before upgrades and use the documented PostgreSQL copy
  utility for a production database migration.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `Frontend is not built yet` | Run `./start.sh` or `cd frontend && npm run build`. |
| Port 8000 already in use | Run `./stop.sh`, or set `CAMPIQ_PORT` and restart. |
| Python dependency error | `rm -rf .venv && ./start.sh` to recreate it. |
| Import rejects a file | Check the preview error rows; extensions are limited to `.csv`, `.xlsx`, `.xls`. |
| Restore seems to do nothing | Reload the browser; restore swaps the SQLite file underneath the app. |
| Logs | `data/campiq.log` |
