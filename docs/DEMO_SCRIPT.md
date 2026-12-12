# Demo script (about 10 minutes)

**Before the demo:** `npm run seed`, `npm start`, open http://localhost:3000 in two browser windows (normal + private),
open DevTools → Network in the first. Keep a terminal ready for `node scripts/db-query.js`.
Each team member should be able to run any part of this script and explain the code behind it.

| Time | Who | Step | What to point out |
|---|---|---|---|
| 0:00 | Omar | Problem: heaters drift → deformed cups / holes; faults found too late. Show the architecture diagram. | browser → Express → SQLite, simulator stands in for the twin feed |
| 1:00 | Amr | Log in as `sara.op` (operator). | `POST /api/auth/login` 200, HttpOnly cookie, focus moves to the page heading |
| 1:30 | Amr | **J1** Line overview: badges (colour + text + shape), band bars. Filter "Needs attention", search "heat", then "zzz" → empty state. | `GET /api/machines?status=warning,out_of_range` 200; status computed on the server |
| 2:30 | Amr | Inspect Heating Station → last 20 readings, ticket history. Open `#/machines/999`. | `GET /api/machines/999` 404 → controlled message |
| 3:00 | Omar | Terminal: `npm run simulate -- --drift heating --interval 3`; wait for the heater to go Out of range (or press Refresh). | readings `POST …/readings` 201 with `X-Sim-Key` |
| 3:45 | Omar | **J2** Report fault on the heater: submit with a 5-character description → field error. Enter 450 °C → server 400 beside the field. Choose Output Conveyor + Overheating → 409 duplicate. Fix → "Ticket #N created", row highlighted. | browser check vs server check; aria-live announcements; `POST /api/tickets` 201 |
| 5:00 | Omar | `node scripts/db-query.js "SELECT * FROM tickets ORDER BY id DESC LIMIT 1"`; stop the server (Ctrl+C), `npm start` again, reload the ticket. | data and session survive a restart |
| 6:00 | Amr | In the private window log in as `nour.eng` (engineer). **J3** Open ticket #N → Start work → Mark as resolved without notes (400) → with notes (200). | `PATCH /api/tickets/:id`; forward-only workflow; resolved ticket locked |
| 7:00 | Amr | Back in Sara's window, open the same ticket: no status buttons. In DevTools console: `fetch('/api/tickets/N',{method:'PATCH',headers:{'Content-Type':'application/json'},body:'{"status":"open"}'}).then(r=>r.status)` → 403. | role from the server session, not the browser |
| 7:45 | Omar | Overview: open-ticket count dropped by one. Run the DB query again (status, assigned_to, resolved_at). | HTTP 200 is not the proof — the stored row is |
| 8:15 | Both | `npm test` (58 passing). Show `evidence/` folders, D2 diagnosis and the open-defects table. | business-rule tests, security tests, regression evidence |
| 9:15 | Both | Questions. | |

**Fallback if something fails live:** the same steps are recorded in `evidence/01-ui` (screenshots) and `evidence/02-http` (transcripts).
