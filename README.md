# MicroFin Banker — API

Backend of **MicroFin Banker** (placeholder product name), a micro-finance / micro-banking system for NGOs and
co-operatives: offices and samities, members, savings, loans, daily collections, accounting, day / month / year
processes, reports, role-based security, audit logs and SMS.

The web frontend is a separate project: `g-banker-clone-web`. This repository is only the REST API.

- [Progress: what is done and what is left](#progress)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [How the system works](#how-the-system-works)
- [Decisions made so far](#decisions-made-so-far)

## Stack

| Part | Choice |
|---|---|
| Runtime | Node.js 22, TypeScript (strict, ES modules) |
| HTTP | Express 5, Zod validation, Helmet, CORS, Pino logs |
| Database | PostgreSQL 15+ (Neon or any hosted Postgres) with Drizzle ORM and SQL migrations |
| Auth | JWT access token (15 min) + rotating refresh token, bcrypt passwords, login lockout |
| Files | Member photo / signature uploads to local disk or any S3-compatible storage (Cloudflare R2, AWS S3, Backblaze B2, MinIO). Only the file reference is stored in the database. |
| Reports | JSON for the screen, plus XLSX (ExcelJS) and PDF (PDFKit) downloads |

## Documentation

| Doc | What it holds |
|---|---|
| [docs/01-system-analysis.md](docs/01-system-analysis.md) | Product scope, roles, modules, workflows, decisions |
| [docs/02-page-inventory.md](docs/02-page-inventory.md) | Every screen with its exact fields, labels and columns |
| [docs/03-data-model.md](docs/03-data-model.md) | PostgreSQL data model |
| [docs/04-api-contract.md](docs/04-api-contract.md) | REST API contract the frontend builds against |
| [docs/05-reports-catalog.md](docs/05-reports-catalog.md) | All 177 reports with slugs and parameters |
| [docs/06-deploy.md](docs/06-deploy.md) | Deploying on a VPS (PostgreSQL, API, web app, Nginx, backups); Docker, Neon and S3 options |
| [docs/openapi.json](docs/openapi.json) | OpenAPI 3.1 document (also served at `GET /api/v1/openapi.json`) |
| [catalog/pages.json](catalog/pages.json), [catalog/reports.json](catalog/reports.json) | Machine-readable menu / permission catalog and report catalog |

## Quick start

You need Node.js 22+ and a PostgreSQL database.

```bash
npm install
cp .env.example .env          # then edit .env (see Configuration)
npm run db:migrate            # creates all tables
npm run db:seed -- --demo     # first organisation, offices, admin user, chart of accounts, demo products
npm run dev                   # http://localhost:4000/api/v1/health
```

Sign in with `POST /api/v1/auth/login` using `SEED_ADMIN_USERNAME` / `SEED_ADMIN_PASSWORD` from `.env`, and change
the password after the first login. `--demo` adds sample products, one employee, one samity and one group so the
screens are not empty; leave it out for a clean production database. The seed can be run again safely.

### Using Neon (cloud PostgreSQL)

1. Create a project at neon.tech and copy the connection string from the dashboard.
2. Put it in `.env` as `DATABASE_URL=postgres://…neon.tech/dbname?sslmode=require` and set `DATABASE_SSL=true`.
3. Run `npm run db:migrate` and `npm run db:seed`. The first migration enables the `pg_trgm` extension (used for
   member name search); Neon allows this.

For the app, the pooled connection string (host containing `-pooler`) is the right one. Run migrations with the
direct (non-pooled) string.

### Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Starts the API with reload on change |
| `npm run build` / `npm start` | Compiles to `dist/` and runs the compiled server |
| `npm run typecheck` | Type check only |
| `npm test` | Automated tests (need a separate test database, see [Tests](#tests)) |
| `npm run db:generate` | Creates a new migration after a schema change in `src/db/schema` |
| `npm run db:migrate` | Applies pending migrations |
| `npm run db:seed` | Seeds reference data (add `-- --demo` for sample data) |
| `npm run openapi` | Writes `docs/openapi.json` from the mounted routes |
| `npm run catalog` | Rebuilds `catalog/*.json` and `docs/05-reports-catalog.md` from `scripts/build-catalog.mjs` |

## Configuration

All settings come from environment variables (`.env` in development). `.env.example` lists every one.

| Variable | Meaning |
|---|---|
| `PORT`, `NODE_ENV` | Server port and mode |
| `CORS_ORIGINS` | Comma-separated web origins allowed to call the API (the frontend URL) |
| `DATABASE_URL`, `DATABASE_SSL` | PostgreSQL connection; set SSL to `true` for Neon and most hosted databases |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | Long random strings (`openssl rand -hex 32`) |
| `SECRETS_KEY` | Key that encrypts stored third-party secrets such as the SMS token |
| `STORAGE_DRIVER` | `local` (folder `STORAGE_LOCAL_DIR`, served at `/uploads`) or `s3` |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_PUBLIC_URL` | Settings of the S3-compatible bucket. With `S3_PUBLIC_URL` empty, short-lived signed URLs are returned. |
| `PUBLIC_URL` | Public base URL of this API (file links with the local driver) |
| `SEED_ADMIN_USERNAME`, `SEED_ADMIN_PASSWORD`, `SEED_ORG_NAME` | First login and organisation created by the seed |

Never commit `.env`. On a host with an ephemeral disk (most cloud app hosts) use `STORAGE_DRIVER=s3`, because
files in a local folder are lost on redeploy.

## Project layout

```
catalog/            pages.json (311 pages = menu + permission keys), reports.json (177 reports)
docs/               analysis, page inventory, data model, API contract, reports catalog
drizzle/            SQL migrations
scripts/            build-catalog.mjs (source of the catalogs)
src/
  config/env.ts     validated environment
  db/               Drizzle schema (schema/*), migrations runner, seed
  lib/              errors, money, dates, permissions, generic CRUD builder, business-day helpers
  middleware/       authentication, page permissions + audit trail, error handler
  storage/          local and S3 file storage
  modules/
    auth/           login, refresh, office selection, menu
    setup.ts        products, investors, purposes, designations, holidays, ceilings, account mapping, settings
    offices.ts      offices, samities (centers), employees, working area log
    members.ts      groups, categories, pass books, members, approvals, photos, detail panels
    security.ts     page permissions, roles, users, employee-office map, audit trail, audit logs
    accounts/       chart of accounts, vouchers, reconcile, budgets, batch posting
    finance/        savings accounts, loans, collections, corrections, write-off / closing, transfers
    process/        day start / end, auto vouchers, ledger posting, month / year closing, LLP, interest
    reports/        report engine, operational and accounting reports, XLSX / PDF export
    dashboard.ts, sms.ts, lookups.ts, files.ts
```

## How the system works

- **Base URL** `/api/v1`. JSON in camelCase. Lists answer `{ data, meta: { page, pageSize, total } }` and accept
  `page`, `pageSize`, `all=true`, `sort`, `order`, `q`, `dateFrom`, `dateTo` and any column as a filter. Errors
  answer `{ error: { code, message, details } }`. Money is a string with two decimals, dates are `YYYY-MM-DD`.
  The full contract is in [docs/04-api-contract.md](docs/04-api-contract.md).
- **Offices** form a tree: head office, zone, area, branch. A user signs in, picks an office and sees that office
  and everything below it.
- **Permissions** are per page. The organisation switches pages on, then each role gets `readonly` or `full` on a
  page. The Super Admin role sees everything. Every successful write is recorded in the audit trail.
- **Work day.** A branch starts a work day (*Start Work Process*). All transactions take that date. At the end of
  the day: *Voucher Collections* builds the automatic vouchers from the day's loan, savings and fee transactions
  (using *Setup > Product Mapping*), *Post To Ledger* posts them, and *Complete Work Process* closes the day.
  A day cannot be closed until both steps are done; any later transaction on that day asks for them again.
- **Month and year.** *Monthly Process* locks the month. *LLP Voucher Process* books loan-loss provision by
  overdue age. *Half Yearly Saving Interest* calculates interest on month-end balances and a second step adds it
  to the accounts. *Pre Year Closing* checks that the year is ready, *Year Closing* moves income and expenditure
  to Retained Surplus.
- **Loans.** Proposal, approval (with approval ceilings), full or partial disbursement, an instalment schedule
  that skips holidays, collection by samity sheet or by member, special collection, rebate, write-off, transfer
  to another product. A payment covers service charge first, then principal, oldest instalment first.
- **Corrections** on a past day reverse the wrong entry, post the right one on the same date and rebuild that
  day's vouchers and ledger. They are refused once the month is closed. Every correction is logged.

## Decisions made so far

These were chosen so work could continue; all of them can be changed.

| Topic | Decision |
|---|---|
| Product name and branding | Site name "Ashar Alo Sarvik Gram Unnoyon Somobay Somiti Limited" (`APP_NAME`; `npm run db:seed` also replaces the old placeholder title "MicroFin Banker" in existing databases). No name, logo or sample data of the reference product is used. |
| One or many organisations | One organisation (NGO) with many offices and branches; users sign in with user name and password. Tables carry `org_id`, but no screen adds a second organisation. |
| SMS billing | One bill per month from the sent-SMS log, priced at setting `sms.rate` (default 0.00), status `unbilled`; no tariff screen exists in the reference. |
| Field names | The API follows the keys of [docs/02-page-inventory.md](docs/02-page-inventory.md) exactly. |
| Financial year | Starts in July (column `fiscal_year_start_month` of the organisation). |
| Weekly holiday | Friday (setting `holiday.weekly`). Holidays are skipped when instalment dates are generated. |
| Member code | Office code + 8-digit serial. Loan no: office code + `L` + 7-digit serial. Voucher no: serial-year per office. |
| Second loan of the same product | Not allowed while one is open (setting `loan.allow_dual`). |
| Loan-loss provision rates | Regular 1%, 1–30 days 5%, 31–180 days 25%, 181–365 days 75%, over 365 days 100%. |
| Savings interest | Sum of month-end balances × yearly rate ÷ 12. |
| Monthly process | Allowed only when the last completed day is within 7 days of the month end (or with `force: true`). |
| SMS gateway | Twilio-style HTTP API configured in *Security > SMS Config*; without it messages stay in the queue as failed. |
| File storage | Local folder in development; any S3-compatible bucket in production. |
| Reports | Only report names were given, so layouts are standard tables (grouping, sub totals, grand total, signature line). A catalogued report without a builder would answer `501 NOT_IMPLEMENTED`; today every report has one. |
| Default report layouts | 69 reports had no layout at all. They use the default layouts in `src/modules/reports/defaults.ts` (table below) until the real formats are supplied. |
| Report periods | Year + month, quarter (Q1 = Jan–Mar … Q4 = Oct–Dec), half year (January–June / July–December) and week (week 1 starts on 1 January of the business date's year) become a date range. A single date means the month up to that date. |
| Settings and users shapes | `GET /settings` returns `[{ key, value, description }]`; users accept `userName` as well as `username`; voucher rows carry `transactionType` and `receivedAt`. Matched to what the web app expects. |

### Default report layouts

| Layout | What it shows | Reports using it |
|---|---|---|
| Loan statement | Per product / main product / branch / fund source: opening outstanding, disbursed (no. and amount), principal and service charge recovered, write-off, closing outstanding, borrowers, overdue | POMIS-2 (all variants), POMIS2HQ, MRA MIS-4A / 4B, Monthly Project Statement, Branch Wise Loan Information (Con), Fund Management, Quarterly Supplementary 01, Notes to Balance Sheet (Loan) |
| Savings statement | Per product or branch: opening balance, deposit, interest, withdrawal, closing balance, accounts, savers by gender | POMIS-1 (all variants), POMIS1HQ, MRA MIS-3A / 3B, MRAMIS3B, Monthly Savings (DPS) Info, Yearly Saving Closing (fiscal year to date), Quarterly Supplementary 02 |
| Overdue ageing | Outstanding split by overdue age (the five LLP classes) with required provision; one variant by loan age from disbursement | POMIS-3 (all variants), Provision Consolidate, Overdue Ageing (Disburse Date), Quarterly Supplementary 03 |
| Branch MIS summary | Per branch: active members by gender, borrowers, disbursed, recovered, outstanding, overdue, savings | ProgramMIS, OfficeWise ProgramMIS, Monthly Statistical Report, Head Office Consolidation, MRA Report (both), MRACDB 03 |
| Member collection statement | Per member: loan principal / service charge collected, loan balance, savings deposit / withdrawal / balance | Loan & Savings Coll. Statement / Report (Borrower Wise), Weekly Monitoring Report |
| Single-purpose | Ratio analysis (recovery rate, PAR, savings to loan, per-organizer figures), credit score (share of instalments paid on time), dual loans, advance adjustment (paid ahead of schedule), post write-off recovery, loan closing summary, balance compare (stored vs rebuilt balances), savings interest payable (member-wise and product-wise), term deposits by staff, product interest | Reports of the same names; the three Balance Compare reports share one |
| Existing report | Reused as is | Changes / FO-wise Changes (correction list), Staff Profile (Consolidate), POMIS3 Employment (working log), POMIS-5A Note & WriteOff (write-off list), Notes to Balance Sheet (DMF) and POMIS5A (notes), POMIS Target Achievement, Weekly Cash Flow (receive & payment for the week), monthly / fortnightly collection sheets, DPS info AccNoWise (savings balance) |

## Tests

`npm test` runs the API against a real PostgreSQL database named by `TEST_DATABASE_URL` (default
`postgres://mfb:mfb@localhost:5432/mfb_test`). The database is recreated from the migrations on every run.

## Progress

The to-do list of the backend. It is updated with every change.

### Done

- [x] Study of the 207 reference screenshots
- [x] System analysis, page inventory, data model, API contract, reports catalog (docs 01–05)
- [x] Project setup: TypeScript, Express, Drizzle, migrations, seed, environment validation, logging, error format
- [x] Database schema: 79 tables with constraints (balanced vouchers, one open day per office, status checks)
- [x] Auth: login, refresh, logout, office selection, change password, lockout, menu by permission
- [x] Permissions: 311-page catalog, organisation pages, role permissions (readonly / full), audit trail
- [x] File storage: local and S3-compatible drivers, image type check, member photo / thumbnail / signature
- [x] Setup: products, investors, purposes, designations, holidays, approval ceilings, product account mapping, office account mapping, application settings
- [x] Offices: office tree, samities with next code, employees, working area log
- [x] Members: groups, categories, pass book stock and register, member entry with addresses, search, approval with fees, family / land / house / asset / other / legacy panels
- [x] Opening entries: savings account opening, cumulative MIS / AIS, MRA welfare, remittance, training, MFI info
- [x] Loans: quote, proposal, approval with ceiling, rejection, disbursement, partial disbursement, schedule
- [x] Collections: loan sheet, savings sheet, savings interest sheet, member-wise loan and savings collection, special loan collection (cash / bank / rebate / transfer from savings), special savings collection, miscellaneous entry
- [x] Corrections: loan instalment, savings instalment, disbursement, saving summary, account code
- [x] Write-off declaration and final write-off, close accounts, immature LTS, expire info
- [x] Recovery after write-off: entry (cash or bank, up to the written-off balance), list per loan, removal on the same open day; feeds the Post Write-off Recovery report and its auto voucher
- [x] Transfers: member, employee, disbursement (product), member category
- [x] Accounts: chart of accounts tree, vouchers (cash / bank / journal), reconcile, budgets, budget particulars, target achievement, notes, batch posting
- [x] Processes: start work, voucher collections (auto vouchers), post to ledger, complete work, manage day initial, monthly process, LLP voucher, half yearly interest (calculate + add), pre year closing, year closing
- [x] Dashboard figures
- [x] Reports: engine with JSON, XLSX and PDF output; all 177 reports run. 108 have layouts modelled on the reference; 69 use the default layouts listed above
- [x] Security screens: users, roles, permissions, employee-office mapping, audit trail, five correction logs
- [x] SMS: gateway config, single send, queue, bulk send, loan collection messages, log, summary; payment log
- [x] Automated tests (60, `npm test`): sign-in, validation, work-day rules, member → savings → loan → collection, day end, trial balance in balance, correction of a completed day, write-off and recovery after write-off, account closing, category, samity, employee and disbursement (product) transfer, immature LTS closing, half-yearly savings interest (calculate and add once), year-closing readiness checks and a full year closing, member photo upload (and refusal of non-images), SMS queue, period-closing rules, every report runs, PDF export embeds the Bangla font, response shapes the web app relies on, read-only role, every seeded role can sign in and sees only its screens, loan calculation, SMS billing
- [x] Seed has all 495 upazilas of the 64 districts (added to older databases on the next `npm run db:seed`)
- [x] Fixes from the web app run: pending members show their category's fees, member summary loans give due figures, today's collections grid includes samity sheet entries
- [x] Response shapes aligned with the web app (settings list, `userName`, voucher `transactionType` / `receivedAt`, help links)
- [x] Docs 03 and 04 updated to the final endpoints and copied to the Web repo
- [x] OpenAPI 3.1 document generated from the mounted routes (`GET /api/v1/openapi.json`, `npm run openapi`), with the fields of every CRUD create/update body
- [x] Dockerfile, docker-compose.yml and deploy guide (docs/06), including a step-by-step VPS setup: PostgreSQL, API and web app on one server behind Nginx with HTTPS, backups
- [x] SMS billing per month
- [x] `db:migrate` and `db:seed` work on Windows too (they used to exit silently there) and name the database they wrote to
- [x] 14 default roles (Accountant, Administrator, AIS HQ, Area Manager, FO, HO IT, Manager, MIS HQ, MIS Zone, Operator, P. Manager, PKSF User, Super Admin, Zonal Manager) with page permissions per role (`src/db/seed-data/roles.ts`); `npm run db:seed` adds missing roles to older databases and leaves existing roles as they are
- [x] The old placeholder name "MicroFin Banker" is never shown: migration 0004 renames the stored title, organisation and consolidation office; an old `APP_NAME` in `.env` is mapped to the site name
- [x] Home page at `/` (and `/api/v1`): service name, version, status, database connection, uptime and links; JSON for non-browser clients
- [x] Bangla text in PDF exports: Noto Sans Bengali (SIL Open Font License, `assets/fonts/OFL.txt`) draws Bangla and Latin; XLSX keeps Bangla as is
- [x] Whole codebase passes the project's TypeScript pattern checks (no raw loops, switch, nested ternaries, magic numbers or parameter mutation; every regex documented)
- [x] End-to-end run on a fresh database: day start → member → approval → savings → loan → disbursement → collections → vouchers → ledger → day end → corrections → transfers → month closing

### Remaining

- [ ] Replace the 69 default report layouts with the real formats (regulatory POMIS / MRA statements first) once samples are available
- [ ] Declining-balance service charge is implemented and unit-tested, but not yet checked against real figures of the reference system
- [ ] Live check of the S3 storage driver and the SMS gateway with real accounts
- [ ] Field-level request bodies in the OpenAPI document for the 81 custom actions (approve, disburse, sheets, processes…); the 64 CRUD create/update bodies already list their fields, and docs/04 covers the rest
- [ ] Deploy to the VPS (docs/06) and check it there; the production start path was run locally
