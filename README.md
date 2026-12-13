<a id="readme-top"></a>

<div align="center">
  <a href="https://nexoshare.nl">
    <img src="./frontend/public/logo.svg" alt="Nexo Share" width="96" />
  </a>

  <h1>Nexo Share</h1>

  <p>
    <strong>Self-hosted WeTransfer alternative</strong> — private file sharing, reverse uploads, gallery view, and in-browser Office preview.
  </p>

  <p>
    <a href="https://github.com/minemap-nl/nexoshare/releases"><img src="https://img.shields.io/github/v/release/minemap-nl/nexoshare?style=flat-square" alt="Release" /></a>
    <a href="https://github.com/minemap-nl/nexoshare/blob/main/LICENSE"><img src="https://img.shields.io/github/license/minemap-nl/nexoshare?style=flat-square" alt="License: MIT" /></a>
    <a href="https://github.com/minemap-nl/nexoshare/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/minemap-nl/nexoshare/ci.yml?branch=main&style=flat-square" alt="CI" /></a>
    <a href="https://github.com/minemap-nl/nexoshare/pkgs/container/nexoshare"><img src="https://img.shields.io/badge/GHCR-nexoshare-2496ED?style=flat-square&logo=docker&logoColor=white" alt="GHCR" /></a>
  </p>

  <p>
    <a href="https://nexoshare.nl"><strong>Website</strong></a>
    ·
    <a href="https://nexoshare.nl/docs"><strong>Docs</strong></a>
    ·
    <a href="https://demo.nexoshare.nl"><strong>Live demo</strong></a>
    ·
    <a href="https://github.com/minemap-nl/nexoshare/issues/new?template=bug_report.md"><strong>Report a bug</strong></a>
    ·
    <a href="https://github.com/minemap-nl/nexoshare/issues/new?template=feature_request.md"><strong>Request a feature</strong></a>
  </p>
</div>

> **First login (change immediately):** `admin@nexoshare.nl` / `admin123`  
> This default exists only until you create a real admin (or change the password). Do not expose the instance to the internet before rotating it.

<br />

<div align="center">
  <img src="./screenshots/screenshot1.png" alt="Nexo Share upload" width="88%" />
</div>

<br />

## Why Nexo Share?

Public transfer services put files on someone else’s cloud. **Nexo Share** runs on your infrastructure so storage, access, retention, and scanning stay under your policies — with a transfer UX teams already understand.

## Quick start

**Requirements:** Docker + Docker Compose.

```sh
git clone https://github.com/minemap-nl/nexoshare.git
cd nexoshare
cp .env.example .env   # set DB_PASSWORD and JWT_SECRET (DB_PASSWORD is used by app + Postgres)
docker compose up -d
```

Open **http://localhost:3000**, sign in with the default admin above, and change the password immediately.

The repo ships a ready [`docker-compose.yml`](./docker-compose.yml) (app + PostgreSQL + ClamAV) and [`.env.example`](./.env.example). Compose interpolates variables from `.env` for both the app and Postgres.

### Behind Cloudflare / a reverse proxy

Set `APP_URL` and `ALLOWED_ORIGINS` to your public HTTPS origin (same value is fine for a single host). Align proxy body/upload limits with **Settings → Max file size** and ClamAV `StreamMaxLength`. For passkeys, `RP_ID` / `ORIGIN` default from `APP_URL`; override only if needed.

### Without ClamAV

ClamAV uses a lot of memory and a long first start (virus definitions). You can omit it for a lighter lab/dev stack:

1. Remove the `clamav` service and its `depends_on` entry from `docker-compose.yml`.
2. Set `CLAMAV_HOST=` (empty) in `.env`. Compose passes that through as `${CLAMAV_HOST-clamav}` (empty stays empty; only unset falls back to `clamav`).

**Important:** reverse-share uploads are **fail-closed**. With no scanner (or ClamAV offline) and reverse scanning enforced, **guest uploads are refused**. Internal shares can still work when internal scanning is off in **Settings → Security**. Prefer keeping ClamAV for any public drop-off link.

## Features

| Feature | Details |
| --- | --- |
| **Sharing** | Passwords, expiry, download limits, smart share / native share sheet |
| **Large files & folders** | Resumable TUS uploads, background ZIP cache |
| **Reverse shares** | Guests upload to you without an account |
| **Gallery & mobile** | Auto gallery layouts and a mobile-friendly UI |
| **Security** | Enforceable 2FA, passkeys, ClamAV, OIDC SSO, audit logs |
| **Office preview** | DOCX / XLSX / PPTX in the browser; spreadsheet recalc is session-only |

### Security notes

- **2FA** is optional per user unless an admin enables **Require 2FA**.
- **ClamAV:** always enforced for **reverse** uploads when scanning applies; **internal** shares are optional via settings.
- **OIDC admin groups:** empty list = skipped; non-empty = authoritative for admin status on login (exact group-name match). Missing IdP groups claim does not mass-demote admins.
- **Audit logs** record logins, share/file actions, and admin events (auto-prune after ~1 year).

## Screenshots

<div align="center">
  <img src="./screenshots/screenshot1.png" alt="Upload" width="45%" />
  <img src="./screenshots/screenshot4.png" alt="Gallery" width="45%" />
  <br />
  <img src="./screenshots/screenshot2.png" alt="My Shares" width="45%" />
  <img src="./screenshots/screenshot3.png" alt="Reverse share drop-off" width="45%" />
</div>

## Upgrade & backup

```sh
docker compose pull
docker compose up -d
```

Database dump:

```sh
docker compose exec postgres pg_dump -U nexoshare nexoshare > backup.sql
```

Keep `./uploads` (and `./data`) on persistent volumes. See [Backup & Restore](https://nexoshare.nl/docs/backup-restore) and [Production Deployment](https://nexoshare.nl/docs/production-deployment).

## Stack

React · TypeScript · Bun · Express · PostgreSQL · Docker · ClamAV (recommended) · Silurus (Office preview)

## Roadmap (near term)

- Stronger first-run admin bootstrap (no fixed `admin123` in production paths)
- Deeper in-cell spreadsheet editing / mobile recalc UX
- Continued Office preview fidelity and ops docs

## Contributing

Use the [bug](https://github.com/minemap-nl/nexoshare/issues/new?template=bug_report.md) / [feature](https://github.com/minemap-nl/nexoshare/issues/new?template=feature_request.md) templates. Open an issue before large PRs.

## Security

Report vulnerabilities via [nexoshare.nl/contact](https://nexoshare.nl/contact) or **security@nexoshare.nl** — see [SECURITY.md](./SECURITY.md).

## License

Released under the [MIT License](./LICENSE)

## Contact

**Minemap / Famretera** · [nexoshare.nl](https://nexoshare.nl) · [GitHub](https://github.com/minemap-nl/nexoshare)

<p align="right"><a href="#readme-top">Back to top</a></p>
