# Security Policy

## Supported versions

| Version | Supported |
|---------|-----------|
| 1.0.0   | ✅        |

## Reporting a vulnerability

CampusIQ handles personal academic data, admin sessions, and (optionally)
SMTP and Google OAuth credentials. Please report security issues
**privately** — do not open a public GitHub issue for vulnerabilities.

Email the maintainer with:

- A description of the issue and its impact
- Steps to reproduce (including any affected endpoints)
- Suggested fix or mitigation, if you have one
- Your contact information

We will acknowledge receipt within 3 business days and keep you updated on
the investigation and any fix.

## Security practices already in place

- Admin and user sessions use separate, revocable HTTP-only SameSite cookies
  with CSRF protection.
- Email verification and password reset use time-limited, single-use tokens.
- Login attempts are rate limited; email enumeration is prevented with
  generic responses.
- All API responses carry `Cache-Control: no-store`.
- `.env`, backups, and rehearsal files are gitignored — never commit secrets.
- Legacy academic records are never altered or reassigned by schema changes.

## Secrets

If you accidentally commit a secret, rotate it immediately. Do not rely on
removing the file from history alone.
