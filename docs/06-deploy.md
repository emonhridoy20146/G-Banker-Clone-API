# 06 — Deploying the API

The API is one Node.js process. It needs PostgreSQL and somewhere to keep uploaded files.
Any host that runs a Docker image or Node 22 works; the steps below use the image in this repository.

## 1. Database (Neon)

1. Create a Neon project and a database (e.g. `mfb`).
2. Copy the **pooled** connection string and keep `?sslmode=require`.
3. Set `DATABASE_URL` to it and `DATABASE_SSL=true`.

Any other PostgreSQL 14+ works the same way.

## 2. File storage

Production should use `STORAGE_DRIVER=s3` with any S3-compatible bucket (Cloudflare R2, AWS S3, Backblaze B2, MinIO).
Fill `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`.
Leave `S3_PUBLIC_URL` empty to serve files through short-lived signed URLs (recommended for member photos and signatures).

`STORAGE_DRIVER=local` keeps files in `/app/uploads`; mount a persistent volume there if you use it.

## 3. Secrets and settings

Set these on the host (never commit them):

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `PORT` | Port the host routes to (default 4000) |
| `PUBLIC_URL` | Public URL of the API, e.g. `https://api.example.com` |
| `CORS_ORIGINS` | URL of the web app, e.g. `https://app.example.com` |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `SECRETS_KEY` | Long random strings (`openssl rand -hex 32`), all different |
| `SEED_ADMIN_USERNAME`, `SEED_ADMIN_PASSWORD`, `SEED_ORG_NAME` | Only used by the first seed |

The full list with defaults is in `.env.example`.

## 4. Build and run

```bash
docker build -t microfin-banker-api .
docker run -d --name mfb-api --env-file .env.production -p 4000:4000 microfin-banker-api
```

The container applies pending migrations on every start, then starts the server.
`GET /api/v1/health` answers when the process is up; `GET /api/v1/health/ready` also checks the database.

First deploy only, create the organisation, head office and admin login:

```bash
docker exec mfb-api node dist/db/seed.js
```

Sign in with `SEED_ADMIN_USERNAME` / `SEED_ADMIN_PASSWORD` and change the password at once.
Do not run the seed with `--demo` on a real database; it adds sample members and loans.

## 5. Local stack with Docker Compose

```bash
cp .env.example .env      # edit the secrets
docker compose up --build
docker compose exec api node dist/db/seed.js --demo
```

Compose starts PostgreSQL 16 and the API on http://localhost:4000.

## 6. Hosts known to fit

| Host | Notes |
|---|---|
| Render / Railway / Fly.io | Deploy from this repo's Dockerfile; set the variables above; health check path `/api/v1/health` |
| A VPS | `docker compose` with the `db` service removed and `DATABASE_URL` pointing at Neon; put Caddy or Nginx in front for HTTPS |

Serverless functions are not a good fit: day-end, month-end and report exports run for several seconds and hold a database transaction.

## 7. Without Docker

```bash
npm ci && npm run build
npm prune --omit=dev
node dist/db/migrate.js && node dist/server.js
```

## 8. API document

`GET /api/v1/openapi.json` returns an OpenAPI 3.1 document built from the mounted routes (every path and method,
auth requirement and error envelope). `npm run openapi` writes the same document to `docs/openapi.json`.
Field-level request and response shapes are in [04-api-contract.md](04-api-contract.md).
