# TwinOps ServiceHub — REST API

All endpoints are under `/api`, accept and return JSON, and use the `twinops.sid` session cookie set by `POST /api/auth/login`.
Errors always have the shape `{ "error": "message", "fields": { "fieldName": "message" } }` (`fields` only for validation errors).
`POST`, `PUT` and `PATCH` must send `Content-Type: application/json` (otherwise **415**); this is part of the CSRF protection.

| Status | Meaning in this API |
|---|---|
| 200 / 201 / 204 | OK / created (with `Location`) / deleted, no body |
| 400 | validation failed (`fields` explains each problem), malformed JSON, malformed id |
| 401 | not logged in (or wrong simulator key) |
| 403 | logged in but the role or ownership does not allow it |
| 404 | record or route does not exist |
| 409 | business rule conflict (duplicate open ticket, illegal status change, locked ticket, machine has open tickets) |
| 413 / 415 / 429 | body over 20 kB / not JSON / too many failed logins |

## Auth

| Method & path | Who | Body | Responses |
|---|---|---|---|
| `POST /api/auth/login` | anyone | `{ username, password }` | 200 `{ user }` + cookie · 400 missing fields · 401 invalid · 429 after 5 failures (per user + IP, 15 min) |
| `POST /api/auth/logout` | anyone | – | 204 (session row deleted) |
| `GET /api/auth/me` | anyone | – | 200 `{ user }` or `{ user: null }` |

## Machines (J1 + registry CRUD)

| Method & path | Who | Notes |
|---|---|---|
| `GET /api/machines?q=&status=&active=` | logged in | `status` = `normal`, `warning`, `out_of_range`, `no_data` or a comma list; each item has `latestTempC`, `latestRecordedAt`, server-computed `status`, `openTickets` |
| `GET /api/machines/:id` | logged in | `{ machine, readings (last 20, newest first), tickets }` · 404 unknown · 400 malformed id |
| `GET /api/machines/:id/readings?limit=` | logged in | 1–200 readings |
| `POST /api/machines` | engineer | `{ name (2–60, unique), type (heating/forming/cooling/other), minTempC, maxTempC (0–400, min < max), active }` → 201 |
| `PUT /api/machines/:id` | engineer | same body → 200 |
| `DELETE /api/machines/:id` | engineer | 204 · **409 while the machine has non-resolved tickets** (readings and resolved tickets are deleted with it) |
| `POST /api/machines/:id/readings` | simulator (`X-Sim-Key`) or engineer | `{ temperatureC, recordedAt? }` → 201 `{ reading, machineStatus }` |
| `GET /api/sim/machines` | simulator (`X-Sim-Key`) | read-only list used by `scripts/simulator.js` |

**Status rule** (`server/status.js`): no reading → `no_data`; outside `[min, max]` → `out_of_range`;
within 10 % of the band width from either limit → `warning`; otherwise `normal`.
Example for 145–175 °C: warning below 148 or above 172 °C.

## Tickets (J2, J3, cancel)

| Method & path | Who | Notes |
|---|---|---|
| `GET /api/tickets?status=&priority=&machineId=&mine=&q=` | logged in | newest first; `status` may be a comma list |
| `GET /api/tickets/:id` | logged in | 404 unknown |
| `POST /api/tickets` | logged in | **J2** – see rules below → 201 + `Location: /api/tickets/:id` |
| `PATCH /api/tickets/:id` | engineer | **J3** – `{ status?, assignToMe?, resolutionNotes? }` → 200 |
| `DELETE /api/tickets/:id` | the creator | cancel while `open` → 204 · other user 403 · not open 409 |

**POST rules:** `machineId` exists and is active · `faultType` ∈ overheating, under_temperature, slow_warmup, mechanical, other ·
`priority` ∈ low, medium, high · `description` 10–500 characters after trimming · `observedTempC` optional, a number 0–400 ·
**no other non-resolved ticket for the same machine and fault type → 409** (`existingTicketId` returned). The rule is checked in a
transaction in the handler and backed by a partial unique index in SQLite.

**PATCH rules:** role read from the server session (operator 403, anonymous 401) · unknown fields 400 · status moves forward
one step only: `open → in_progress → resolved` (anything else 409) · moving to `in_progress` sets `started_at` and assigns the
engineer if unassigned · `resolved` requires `resolutionNotes` ≥ 10 characters (400) and sets `assigned_to` and `resolved_at` ·
a resolved ticket is locked: any PATCH → 409.

## Example (J2)

```http
POST /api/tickets HTTP/1.1
Content-Type: application/json
Cookie: twinops.sid=…

{"machineId":2,"faultType":"under_temperature","priority":"medium","observedTempC":22.5,
 "description":"Mould temperature dropped below 25 °C during the second shift."}

HTTP/1.1 201 Created
Location: /api/tickets/5
{"ticket":{"id":5,"machineId":2,"machineName":"Forming Station FRM-01","status":"open", …}}
```
