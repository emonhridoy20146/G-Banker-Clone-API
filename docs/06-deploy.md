# 06 — Deploying the API

The API is one Node.js process. It needs PostgreSQL and somewhere to keep uploaded files.
Any host that runs a Docker image or Node 22 works; the steps below use the image in this repository.

## VPS deployment (recommended setup): PostgreSQL + API + web app on one server

This is the setup for one Ubuntu 24.04 VPS. PostgreSQL, the API and the web app all run on it. The API is a separate service at its own address (e.g. `https://api.example.com`), and the web app (`https://app.example.com`) calls it from the browser.

```
browser ──► https://app.example.com ──► Nginx ──► Next.js web app (port 3000)
        └─► https://api.example.com ──► Nginx ──► MicroFin Banker API (port 4000) ──► PostgreSQL 16 (localhost:5432)
                                                                                └─► /var/lib/microfin/uploads (photos, signatures)
```

### 1. Server packages

```bash
sudo apt update && sudo apt install -y postgresql nginx git curl
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs
sudo npm install -g pm2
sudo ufw allow OpenSSH && sudo ufw allow 'Nginx Full' && sudo ufw enable   # PostgreSQL stays closed to the internet
```

### 2. Database

```bash
sudo -u postgres psql -c "CREATE USER microfin WITH PASSWORD 'a-long-random-password';"
sudo -u postgres psql -c "CREATE DATABASE microfin OWNER microfin;"
```

In the API `.env`: `DATABASE_URL=postgres://microfin:a-long-random-password@localhost:5432/microfin` and `DATABASE_SSL=false` (the connection never leaves the server).

### 3. API

```bash
sudo mkdir -p /opt/microfin /var/lib/microfin/uploads && sudo chown -R $USER /opt/microfin /var/lib/microfin
cd /opt/microfin && git clone https://github.com/<owner>/g-banker-clone-api.git api && cd api
cp .env.example .env    # then edit it, see the table below
npm ci && npm run build
npm run db:migrate
npm run db:seed         # first organisation (code MAIN) and its admin; no --demo on a real server
pm2 start dist/server.js --name microfin-api && pm2 save && pm2 startup
```

| `.env` key | VPS value |
|---|---|
| `NODE_ENV` | `production` |
| `PORT` | `4000` |
| `PUBLIC_URL` | `https://api.example.com` |
| `CORS_ORIGINS` | `https://app.example.com` (the web app's address; several are comma-separated) |
| `STORAGE_DRIVER` / `STORAGE_LOCAL_DIR` | `local` / `/var/lib/microfin/uploads` (or `s3` with a bucket) |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `SECRETS_KEY` | three different `openssl rand -hex 32` values |
| `SEED_ADMIN_USERNAME`, `SEED_ADMIN_PASSWORD`, `SEED_ORG_NAME` | the first organisation and its admin |

To update later: `git pull && npm ci && npm run build && npm run db:migrate && pm2 restart microfin-api`.

### 4. Web app

```bash
cd /opt/microfin && git clone https://github.com/<owner>/g-banker-clone-web.git web && cd web
echo "NEXT_PUBLIC_API_URL=https://api.example.com" > .env.production
npm ci && npm run build
pm2 start npm --name microfin-web -- start && pm2 save
```

`NEXT_PUBLIC_API_URL` is built into the web app, so rebuild after changing it.

### 5. Nginx and HTTPS

`/etc/nginx/sites-available/microfin`:

```nginx
server {
  server_name api.example.com;
  client_max_body_size 10m;                      # photo and signature uploads
  location / { proxy_pass http://127.0.0.1:4000; proxy_set_header Host $host; proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for; proxy_set_header X-Forwarded-Proto $scheme; proxy_read_timeout 300s; }
}
server {
  server_name app.example.com;
  location / { proxy_pass http://127.0.0.1:3000; proxy_set_header Host $host; proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for; proxy_set_header X-Forwarded-Proto $scheme; }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/microfin /etc/nginx/sites-enabled/ && sudo nginx -t && sudo systemctl reload nginx
sudo apt install -y certbot python3-certbot-nginx && sudo certbot --nginx -d api.example.com -d app.example.com
```

`proxy_read_timeout 300s` gives day end, month end and big report exports time to finish.

### 6. Several NGOs on the same server

Every organisation's data is kept apart by `org_id`; users sign in with the **organisation code**, user name and password.
The seeded admin of the first organisation is the platform administrator. Add an NGO either in the web app (Platform > Organizations) or on the server:

```bash
cd /opt/microfin/api && ORG_ADMIN_PASSWORD='its-admin-password' npm run org:create -- --code NGO2 --name "Second NGO" --admin admin
```

The new organisation gets its roles, page permissions, chart of accounts, account mapping, settings, a head office (level 1) and a "Head Office" (99999) that can run work days. Its admin then adds zones, areas, branches, products and users.

### 7. Backups

```bash
sudo mkdir -p /var/backups/microfin && sudo chown postgres /var/backups/microfin
# /etc/cron.d/microfin-backup: nightly database dump, kept 14 days
30 1 * * * postgres pg_dump -Fc microfin > /var/backups/microfin/microfin-$(date +\%F).dump && find /var/backups/microfin -name '*.dump' -mtime +14 -delete
```

Also copy `/var/lib/microfin/uploads` (member photos and signatures) off the server regularly, or use `STORAGE_DRIVER=s3`.
Restore: `pg_restore -d microfin --clean /var/backups/microfin/microfin-YYYY-MM-DD.dump`.

---

# Other ways to host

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
