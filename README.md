# MicroFin Banker — API

Backend of **MicroFin Banker** (placeholder product name), a micro-finance / micro-banking system for NGOs and
co-operatives: offices and samities, members, savings, loans, daily collections, accounting, day/month/year
processes, reports, role-based security, audit logs and SMS.

The web frontend is a separate project: `g-banker-clone-web`.

## Documentation

| Doc | What it holds |
|---|---|
| [docs/01-system-analysis.md](docs/01-system-analysis.md) | Product scope, roles, modules, workflows, decisions |
| [docs/02-page-inventory.md](docs/02-page-inventory.md) | Every screen with its exact fields, labels and columns |
| [docs/03-data-model.md](docs/03-data-model.md) | PostgreSQL data model |
| [docs/04-api-contract.md](docs/04-api-contract.md) | REST API contract the frontend builds against |
| [docs/05-reports-catalog.md](docs/05-reports-catalog.md) | All 177 reports with slugs and parameters |
| [catalog/pages.json](catalog/pages.json), [catalog/reports.json](catalog/reports.json) | Machine-readable menu / permission catalog and report catalog |

## Progress

- [x] Study of the 207 reference screenshots
- [x] System analysis, page inventory, data model, API contract, reports catalog
- [ ] Backend project setup (in progress)
- [ ] Backend modules (see the checklist that will be kept here)
