<a id="readme-top"></a>

<div align="center">
  <a href="https://nexoshare.nl">
    <img src="./frontend/public/logo.svg" alt="Nexo Share" width="96" />
  </a>

  <h1>Nexo Share</h1>

  <p>
    <strong>Self-hosted WeTransfer alternative</strong> with private file sharing, reverse uploads, gallery view, and in-browser Office preview.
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
> Change this password before you put the instance on the internet.

<br />

<div align="center">
  <img src="./screenshots/screenshot1.png" alt="Nexo Share upload" width="88%" />
</div>

<br />

## Why Nexo Share?

Public transfer tools store files on someone else's servers. Nexo Share runs on your own stack, so you keep control over storage, access, retention, and scanning.

## Quick start

Needs Docker and Docker Compose.

```sh
git clone https://github.com/minemap-nl/nexoshare.git
cd nexoshare
cp .env.example .env   # set DB_PASSWORD and JWT_SECRET (same DB_PASSWORD for app + Postgres)
docker compose up -d
```

Open **http://localhost:3000**, log in with the default admin above, and change the password right away.

[`docker-compose.yml`](./docker-compose.yml) runs the app, PostgreSQL, and ClamAV. Values come from [`.env.example`](./.env.example) / your `.env`.

### Behind Cloudflare / a reverse proxy

Set `APP_URL` and `ALLOWED_ORIGINS` to your public HTTPS origin. Match proxy upload limits with **Settings → Max file size** and ClamAV `StreamMaxLength`. Passkeys use `RP_ID` / `ORIGIN` from `APP_URL` unless you override them.

### Without ClamAV

ClamAV needs a fair amount of RAM and a slow first start (virus definitions). For a lighter lab setup:

1. Remove the `clamav` service and its `depends_on` entry from `docker-compose.yml`.
2. Set `CLAMAV_HOST=` (empty) in `.env`. Compose uses `${CLAMAV_HOST-clamav}` so an empty value stays empty; only an unset value falls back to `clamav`.

**Important:** reverse-share uploads are fail-closed. Without a scanner (or if ClamAV is down) and with reverse scanning on, guest uploads are refused. Internal shares can still work if internal scanning is off under **Settings → Security**. Keep ClamAV if you use public drop-off links.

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

- **2FA** is optional per user unless an admin turns on **Require 2FA**.
- **ClamAV** is always enforced for reverse uploads when scanning applies. Internal shares can be optional in settings.
- **OIDC admin groups:** empty list = skipped; non-empty = source of truth for admin on login (exact group-name match). A missing IdP groups claim does not mass-demote admins.
- **Audit logs** cover logins, share/file actions, and admin events. Old entries are pruned after about a year.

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

Keep `./uploads` and `./data` on persistent volumes. More detail: [Backup & Restore](https://nexoshare.nl/docs/backup-restore) and [Production Deployment](https://nexoshare.nl/docs/production-deployment).

## Stack

React · TypeScript · Bun · Express · PostgreSQL · Docker · ClamAV (recommended) · Silurus (Office preview)

## Roadmap

- Better first-run admin setup (no fixed `admin123` on production paths)
- More spreadsheet editing / mobile recalc work
- Office preview and ops docs improvements

## Contributing

Use the [bug](https://github.com/minemap-nl/nexoshare/issues/new?template=bug_report.md) / [feature](https://github.com/minemap-nl/nexoshare/issues/new?template=feature_request.md) templates. Open an issue before large PRs.

## Security

Use [nexoshare.nl/contact](https://nexoshare.nl/contact) or email **security@nexoshare.nl**. Details in [SECURITY.md](./SECURITY.md).

## License

Released under the [MIT License](./LICENSE)

## Contact

**Minemap / Famretera** · [nexoshare.nl](https://nexoshare.nl) · [GitHub](https://github.com/minemap-nl/nexoshare)

<p align="right"><a href="#readme-top">Back to top</a></p>
