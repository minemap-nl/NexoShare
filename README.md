<a id="readme-top"></a>

<div align="center">
  <a href="https://nexoshare.nl">
    <img src="./frontend/public/logo.svg" alt="Nexo Share" width="96" />
  </a>

  <h1>Nexo Share</h1>

  <p>
    <strong>Self-hosted file sharing you control</strong> — secure transfers, reverse uploads, and in-browser Office preview.
  </p>

  <p>
    <a href="https://github.com/minemap-nl/nexoshare/stargazers"><img src="https://img.shields.io/github/stars/minemap-nl/nexoshare?style=flat-square" alt="Stars" /></a>
    <a href="https://github.com/minemap-nl/nexoshare/network/members"><img src="https://img.shields.io/github/forks/minemap-nl/nexoshare?style=flat-square" alt="Forks" /></a>
    <a href="https://github.com/minemap-nl/nexoshare/issues"><img src="https://img.shields.io/github/issues/minemap-nl/nexoshare?style=flat-square" alt="Issues" /></a>
    <a href="https://github.com/minemap-nl/nexoshare/releases"><img src="https://img.shields.io/github/v/release/minemap-nl/nexoshare?style=flat-square" alt="Release" /></a>
    <a href="https://github.com/minemap-nl/nexoshare/blob/main/LICENSE"><img src="https://img.shields.io/github/license/minemap-nl/nexoshare?style=flat-square" alt="License: MIT" /></a>
    <img src="https://img.shields.io/badge/deploy-Docker-2496ED?style=flat-square&logo=docker&logoColor=white" alt="Docker" />
  </p>

  <p>
    <a href="https://nexoshare.nl"><strong>Website &amp; docs</strong></a>
    ·
    <a href="https://demo-nexoshare.famretera.nl"><strong>Live demo</strong></a>
    ·
    <a href="https://github.com/minemap-nl/nexoshare/releases"><strong>Releases</strong></a>
    ·
    <a href="https://github.com/minemap-nl/nexoshare/issues/new?template=bug_report.md"><strong>Report a bug</strong></a>
    ·
    <a href="https://github.com/minemap-nl/nexoshare/issues/new?template=feature_request.md"><strong>Request a feature</strong></a>
  </p>
</div>

<br />

<div align="center">
  <img src="./screenshots/screenshot1.png" alt="Nexo Share dashboard" width="48%" />
  <img src="./screenshots/screenshot2.png" alt="Share view" width="48%" />
</div>

<br />

## Why Nexo Share?

Public file-transfer services are convenient — until compliance, retention, or trust get in the way. **Nexo Share** runs on your infrastructure so uploads, downloads, and previews stay under your policies.

Built for teams that need **strong auth**, **virus scanning**, and **guest drop-off links**, without giving up a polished UI.

## Features

| Area | What you get |
| --- | --- |
| **Sharing** | Password-protected links, expiry, download limits, smart share text / native share sheet |
| **Large files** | Resumable chunked uploads (TUS), folder uploads, background ZIP cache |
| **Reverse shares** | Guests upload to you — no account required |
| **Security** | TOTP 2FA (admins can **require** it for everyone), passkeys, ClamAV scanning, SSO (OIDC) |
| **Virus scan** | **Always on for reverse shares**; **optional for internal shares**. Fail-closed mode when enforced |
| **SSO** | OIDC (Authentik, Keycloak, …). Admin groups: **empty = skipped**; **non-empty = authoritative** for admin status |
| **Preview** | In-browser DOCX / XLSX / PPTX; spreadsheet recalc is **session-only** (never written back to the share) |
| **Admin** | Users, branding, SMTP, **audit logs**, share presets / policies |

## Quick start

**Requirements:** Docker + Docker Compose.

```sh
mkdir nexoshare && cd nexoshare
# Create docker-compose.yml (see below), then:
docker compose up -d
```

Open **http://localhost:3000**

| | |
| --- | --- |
| Default admin | `admin@nexoshare.nl` / `admin123` |

> Change these credentials immediately after first login.

<details>
<summary><strong>Recommended <code>docker-compose.yml</code> (app + Postgres + ClamAV)</strong></summary>

```yaml
services:
  nexoshare:
    image: ghcr.io/minemap-nl/nexoshare:latest
    container_name: nexoshare
    restart: unless-stopped
    ports:
      - "3000:3000"
    environment:
      PORT: 3000
      DB_HOST: postgres
      DB_PORT: 5432
      DB_NAME: nexoshare
      DB_USER: nexoshare
      DB_PASSWORD: CHANGE_THIS_PASSWORD
      JWT_SECRET: CHANGE_THIS_SECRET
      UPLOAD_DIR: /app/backend/uploads
      APP_URL: http://localhost:3000
      ALLOWED_ORIGINS: http://localhost:3000
      NODE_ENV: production
      TZ: UTC
      APP_LOCALE: en-GB
      CLAMAV_HOST: clamav
      CLAMAV_PORT: 3310
      # Optional: SHARE_ZIPS_DIR, WEBHOOK_ALLOWLIST, EMBED_FRAME_ANCESTORS,
      # CSP_EXTRA_CONNECT_ORIGINS, DISABLE_SILURUS_PREVIEW=1
    volumes:
      - ./uploads:/app/backend/uploads
    depends_on:
      postgres:
        condition: service_healthy
      clamav:
        condition: service_healthy

  postgres:
    image: postgres:17-alpine
    container_name: nexoshare_db
    restart: unless-stopped
    environment:
      POSTGRES_USER: nexoshare
      POSTGRES_PASSWORD: CHANGE_THIS_PASSWORD
      POSTGRES_DB: nexoshare
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U nexoshare -d nexoshare"]
      interval: 10s
      timeout: 5s
      retries: 5
    volumes:
      - ./data:/var/lib/postgresql/data

  clamav:
    image: clamav/clamav:latest
    container_name: nexoshare_clamav
    restart: unless-stopped
    environment:
      - CLAMD_CONF_StreamMaxLength=25M
      - CLAMD_CONF_MaxScanSize=100M
      - CLAMD_CONF_MaxFileSize=50M
      - CLAMD_CONF_MaxFiles=10000
      - CLAMD_CONF_MaxRecursion=16
      - CLAMD_CONF_MaxScanTime=120000
    healthcheck:
      test: ["CMD", "nc", "-z", "localhost", "3310"]
      interval: 30s
      timeout: 10s
      retries: 5
      start_period: 120s
    volumes:
      - ./clamav:/var/lib/clamav
```

</details>

<details>
<summary><strong>Without ClamAV</strong> (less RAM, faster start — not recommended for public reverse shares)</summary>

ClamAV often needs ~2&nbsp;GB RAM and a long first-start while definitions download. You can omit it:

1. Remove the entire `clamav:` service.
2. Remove `clamav` from `nexoshare.depends_on`.
3. Set `CLAMAV_HOST: ""` (empty) on the app service.

Reverse uploads are designed to be scanned when ClamAV is available; without a scanner, treat public drop-off carefully and keep **Enforce virus scan** / internal-scan settings aligned with your risk model in **Settings → Security**.

</details>

Images: [`ghcr.io/minemap-nl/nexoshare`](https://github.com/minemap-nl/nexoshare/pkgs/container/nexoshare) · changelog on [Releases](https://github.com/minemap-nl/nexoshare/releases) (current line: **v1.08**).

## Screenshots

<div align="center">
  <img src="./screenshots/screenshot3.png" alt="Admin settings" width="45%" />
  <img src="./screenshots/screenshot4.png" alt="Mobile" width="45%" />
  <br />
  <img src="./screenshots/screenshot5.png" alt="Upload" width="45%" />
  <img src="./screenshots/screenshot6.png" alt="Gallery" width="45%" />
</div>

## Stack

React · TypeScript · Bun · Express · PostgreSQL · Docker · ClamAV (optional) · Silurus (Office preview)

## Contributing

Bug reports and feature requests via the [templates](https://github.com/minemap-nl/nexoshare/issues/new/choose) are welcome. Open an issue before large PRs so we can align on direction.

## License

Released under the [MIT License](./LICENSE) — free to use, modify, and redistribute, including commercially.

## Contact

**Minemap / Famretera** · [nexoshare.nl](https://nexoshare.nl) · [github.com/minemap-nl/nexoshare](https://github.com/minemap-nl/nexoshare)

<p align="right"><a href="#readme-top">Back to top</a></p>
