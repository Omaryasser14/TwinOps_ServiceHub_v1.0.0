# TwinOps ServiceHub

Monitoring and maintenance portal for a **hybrid digital twin of a plastic thermoforming line**
(heating station, forming station, cooling/output conveyor). Built for CSE362c / CSE5531 Web Design Concepts, Fall 2026.

- **Team 231487:** Omar Mashhoor (231487, omar.yasser14@msa.edu.eg), Amr Yehya (234853, amr.yehya@msa.edu.eg)
- **Users:** line operators (watch machine condition, report faults) and maintenance engineers (handle the faults)
- **Stack:** semantic HTML, plain CSS, vanilla JavaScript ES modules · Node.js + Express · SQLite (better-sqlite3) · express-session + bcrypt · Node test runner + Supertest

## Prerequisites

- Node.js 22 or newer (LTS; tested on Node 22.23 / npm 10.9) — better-sqlite3 13 requires Node 22+
- No database server is needed: data lives in one SQLite file, `data/twinops.db`
- Optional, only to regenerate evidence: Python 3 with Playwright (`pip install playwright && python -m playwright install chromium`), bash and curl

## Setup and run (tested)

```bash
npm install          # uses the prebuilt binaries bundled in better-sqlite3 and bcrypt (no C++ tools needed, see .npmrc)
npm run setup        # creates .env with random secrets, then seeds the database
npm start            # http://localhost:3000
```

In a second terminal you can feed live readings from the twin simulator:

```bash
npm run simulate                       # posts a reading for every machine every 10 s (Ctrl+C to stop)
npm run simulate -- --once             # a single round
npm run simulate -- --drift heating    # push the heater upward to watch Warning → Out of range
```

**Troubleshooting:** `Error: Cannot find module …` → run `npm install` in the project folder; port in use → set `PORT=3001` in `.env`;
"SESSION_SECRET is missing" → run `npm run setup`; simulator 401 → the simulator must use the same `.env` as the server
(close terminals that exported an old `SIM_API_KEY`).

Other commands: `npm test` (58 automated tests), `npm run seed` (reset the demo data),
`node scripts/db-query.js "SELECT * FROM tickets"` (read-only SQL for demos and evidence).

**Demo accounts** (created by the seed): `sara.op`, `youssef.op` (operators) and `nour.eng`, `hassan.eng` (engineers).
They all use the `DEMO_PASSWORD` that `npm run setup` wrote to your local `.env`. `.env` is git-ignored; no password is in the repository.

## The three user journeys

| | Journey | Browser | HTTP | Server rules | Stored data |
|---|---|---|---|---|---|
| **J1** | Browse, filter, inspect | Line overview: search by name, filter by status, sort; Machine detail (last 20 readings, ticket history); Tickets page filters | `GET /api/machines?status=&q=`, `GET /api/machines/:id`, `GET /api/tickets?status=&priority=&machineId=` | login required (401); status computed on the server from the latest reading and the safe band; unknown id → 404 | reads `machines`, `readings`, `tickets` |
| **J2** | Create a maintenance request | New request form (machine, fault type, priority, optional °C, description) | `POST /api/tickets` → 201 + `Location` | logged in; machine exists and is active; fault type/priority from lists; description 10–500 chars after trimming; temperature 0–400 °C; **no other non-resolved ticket for the same machine + fault type (409)** | new row in `tickets`, status `open` |
| **J3** | Progress / resolve a ticket | Ticket detail: Assign to me, Start work, Mark as resolved (notes) | `PATCH /api/tickets/:id` | engineer role from the server session (operator 403, anonymous 401); forward one step only, Open → In progress → Resolved (else 409); resolving needs notes ≥ 10 chars (400); resolved tickets are locked (409) | `status`, `assigned_to`, `resolution_notes`, `started_at`, `resolved_at` updated |

Full API reference: [docs/API.md](docs/API.md). Diagnosis cases and open defects: [docs/DIAGNOSIS.md](docs/DIAGNOSIS.md).
Demo script: [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md). Evidence index: [evidence/README.md](evidence/README.md).

## Project structure

```
server/            Express app (app.js), start-up (index.js), config, db, validation, status rule, session store
  routes/          auth.js · machines.js · tickets.js · sim.js
  middleware/      auth.js (loadUser, requireAuth, requireRole) · security.js (headers, JSON-only writes, login limiter)
public/            index.html · css/styles.css · js/{api,state,render,events,main}.js
db/schema.sql      tables, constraints, indexes (including the partial unique index for the duplicate rule)
scripts/           setup-env.js · seed.js · simulator.js · db-query.js
test/              unit, J1–J3, business rules, security and restart-persistence tests
evidence/          01-ui · 02-http · 03-data · 04-quality · 05-security · 06-diagnosis · tools (capture scripts)
docs/              API, diagnosis, demo script, diagrams
```

## Regenerating the evidence

```bash
npm run seed && bash evidence/tools/capture_http.sh          # HTTP + DB transcripts (starts its own server)
npm run seed && npm start                                     # then, in another terminal:
python evidence/tools/capture_ui.py                           # screenshots, HAR, keyboard walkthrough, axe scan
python evidence/tools/compat_check.py                         # console errors / overflow at 4 widths
```

## Security summary

bcrypt password hashes · server-side sessions stored in SQLite (HttpOnly, SameSite=Lax cookie, new id on login) ·
role checks on the server (`requireRole('engineer')`) · server-side validation on every write · parameterised SQL only ·
user text rendered with `textContent` · CSP and other security headers · state-changing requests must be JSON (CSRF mitigation) ·
5 failed logins → 429 · secrets in an uncommitted `.env`.

## Version

Final version tag: `v1.0.0` (see `git tag` / `git log` for the hash).
