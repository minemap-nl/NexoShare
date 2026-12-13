# ---------------------------------------
# STAGE 1: Frontend Bouwen
# ---------------------------------------
FROM oven/bun:1 AS frontend-builder
WORKDIR /app

RUN apt-get update \
  && apt-get upgrade -y --no-install-recommends \
  && rm -rf /var/lib/apt/lists/*

# Gedeelde Zod-schema's (frontend + backend)
COPY shared/package.json shared/bun.lock ./shared/
COPY shared/src ./shared/src

# Kopieer package files
WORKDIR /app/frontend
COPY frontend/package.json frontend/bun.lock ./
# Installeer dependencies (skip lifecycle scripts — supply-chain)
RUN bun install --frozen-lockfile --ignore-scripts

# Kopieer broncode en bouw
COPY frontend/ .

# Excel browser recalc is always on in product images (do not ship without this).
ARG VITE_EXCEL_RECALC=1
ENV VITE_EXCEL_RECALC=1

RUN bun run build

# ---------------------------------------
# STAGE 2: Backend & Final Runs
# ---------------------------------------
FROM oven/bun:1-alpine
WORKDIR /app/backend

# Tijdzone data (vaak nodig) + OS patches
RUN apk update && apk upgrade --no-cache \
  && apk add --no-cache tzdata

# Gedeelde schema's: /app/shared (backend importeert via ../../shared/src), met eigen dependencies
COPY shared/package.json shared/bun.lock /app/shared/
RUN cd /app/shared && bun install --frozen-lockfile --production --ignore-scripts
COPY shared/src /app/shared/src

# Kopieer backend package config + dedupe-script (nodig voor postinstall)
COPY backend/package.json backend/bun.lock ./
COPY backend/scripts/dedupe-peculiar.mjs ./scripts/dedupe-peculiar.mjs

# Installeer productie dependencies
# (sharp: prebuilt musl binaries via @img/sharp-linuxmusl-* optional deps; geen vips-dev nodig)
# --ignore-scripts voorkomt lifecycle scripts van derden; draai onze eigen dedupe expliciet.
RUN bun install --frozen-lockfile --production --ignore-scripts \
  && bun scripts/dedupe-peculiar.mjs

# Kopieer broncode (Bun voert TS direct uit, dus geen build stap nodig)
COPY backend/src ./src
COPY backend/tsconfig.json ./

# Kopieer de gebouwde frontend assets naar de juiste plek relatief aan backend
COPY --from=frontend-builder /app/frontend/dist ../frontend/dist

# Maak de upload map aan en zet rechten (Bun image gebruikt user 'bun' met id 1000)
RUN mkdir -p uploads && chown -R bun:bun /app

# Environment defaults
ENV TZ=UTC
ENV NODE_ENV=production
ENV PORT=3000

# Schakel over naar de veilige 'bun' gebruiker
USER bun

EXPOSE 3000

# Start de applicatie
CMD ["bun", "src/index.ts"]
