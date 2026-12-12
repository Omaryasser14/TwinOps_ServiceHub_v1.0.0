# Defect diagnosis log

Evidence for every case is in `evidence/06-diagnosis/` (or the folder named below). Each fix was followed by a full
`npm test` run (58/58 passing) as a regression check, plus a re-run of the UI evidence script.

## D1 — Temperature marker always drawn at the left edge (M2 defect, fixed)

- **Symptom:** on the Line overview every machine's marker sat at 0 % of the band bar, whatever the temperature
  (`D1-before-band-marker-stuck-at-left.png`). The status badges and numbers were correct, so the data was fine.
- **Evidence:** `getComputedStyle(marker).left` was `0px` although the element had `style="left:92.9%"`; the console showed
  *"Applying inline style violates the following Content Security Policy directive 'style-src 'self''"* (`D1-before-console.txt`).
- **Root cause:** our own CSP (`style-src 'self'`) blocks `style=""` attributes. `render.js` set styles with `setAttribute('style', …)`.
- **Fix:** the `h()` helper now applies styles through the CSSOM (`el.style.cssText`), which CSP allows. The band gradient was also
  aligned with the marker scale (band = 16.7–83.3 % of the bar). Commit "Fix D1".
- **After:** markers at the right place, no console errors (`D1-after-band-marker-fixed.png`, `D1-after-console.txt`).

## D2 — "The overview isn't changing" (insufficient initial evidence)

- **Initial report/evidence:** with the simulator started, the overview still showed the same temperatures and statuses
  (`D2-1-initial-evidence-overview-looks-normal.png`). The page looked healthy: no error message, badges displayed, and
  "Last reading 12 min ago" in small text.
- **Why this was not enough to find a root cause:** the same screen is produced by at least five different causes:
  (1) the machines really are stable; (2) the simulator is not running; (3) the simulator runs but its requests are rejected;
  (4) the server accepts readings but the overview query picks the wrong "latest" row (e.g. clock/timestamp ordering);
  (5) the browser is not polling (tab hidden, JavaScript error). A screenshot cannot separate these, and at that point the
  server wrote no request log.
- **Further evidence needed and collected:**
  1. *Server access log* — added a one-line-per-request logger (method, path, status, time, caller). It showed
     `GET /api/sim/machines 401 … simulator-key` and no `POST …/readings` at all (`D2-3-server-access-log.txt`) → rules out 1, 4, 5.
  2. *Simulator output* — `Simulator error: Cannot list machines: 401 (is the server running…?)` (`D2-2-simulator-output.txt`).
     The hint was misleading: the server was running.
  3. *Database* — `MAX(recorded_at)` per machine was 12 minutes old with 30 readings each (`D2-4-database-latest-reading.txt`)
     → nothing new had been stored.
- **Root cause:** the simulator was started from a shell that still exported an old `SIM_API_KEY` (from before `.env` was
  regenerated). `dotenv` does not override variables that are already set, so the simulator sent the wrong key.
- **Fixes / next actions taken:** clearer 401 message in the simulator ("SIM_API_KEY does not match the server…");
  access log kept on by default (`LOG_REQUESTS=false` to silence); the UI now shows *"No new reading for N min. Status may be out
  of date: check the twin feed"* when the latest reading is older than 5 minutes (`D2-5-after-stale-feed-indicator.png`), so an
  operator can tell a stale feed from a stable machine. After using the right key, readings are stored (`D2-6-simulator-after-fix.txt`).
- **Still open:** the stale threshold (5 min) is a guess; the real twin's sampling rate is needed to set it. The UI cannot yet
  distinguish "simulator stopped" from "simulator rejected" — only the server log can.

## D3 — Skip link opened "Page not found" (found by the keyboard check, fixed)

- **Symptom:** activating "Skip to main content" while logged in replaced the page with "Page not found" (`D3-before.txt`,
  `D3-before-skip-link-breaks-router.png`).
- **Root cause:** `href="#main"` changes `location.hash`; the hash router treated `#main` as an unknown route.
- **Fix:** a click handler on `.skip-link` prevents the navigation and focuses `<main>` (`D3-after.txt`, `D3-after-skip-link-fixed.png`).

## D4 — Fresh clone could not install (setup defect, fixed)

- **Symptom:** in a clean clone, `npm install` failed with `gyp ERR! … 403 downloading node-v22.23.5-headers.tar.gz` in
  `node_modules/better-sqlite3`; every later command failed with `Cannot find module`. The original working copy had installed fine.
- **Root cause:** better-sqlite3 13 bundles prebuilt binaries and sets `"gypfile": false`, but when npm installs from
  `package-lock.json` it does not see that flag, finds `binding.gyp` and runs `node-gyp rebuild`, which needs C++ build tools and
  Node headers (most student Windows laptops have neither).
- **Fix:** project `.npmrc` with `ignore-scripts=true`; both native packages load their bundled prebuilt binary at runtime.
  Re-test from a fresh clone: install, setup, start, login, simulator and 58/58 tests pass (`evidence/04-quality/fresh-clone-setup-test.txt`).
- **Lesson:** "works on my machine" was not evidence; only the fresh-clone test found this.

## A11y-1 — axe "label-content-name-mismatch" (fixed)

- `evidence/04-quality/axe-scan-BEFORE-label-fix.txt`: 3 "Report fault" links had `aria-label="Report a fault on …"`, which does not
  contain the visible text (speech-input users say "click Report fault"). Changed to "Report fault on …"; re-scan: 0 violations on 6 pages.

## Process incident — demo password captured in the HAR evidence (fixed before submission)

The first UI evidence run recorded the login request body (with the local demo password) and live session ids in
`browser-session.har` and the network log. The capture script now redacts both, the files were regenerated, and the commit was
rewritten before the repository was shared. Lesson: evidence files are code-reviewed like source files.

## Open defects and next actions

| # | Issue | Impact | Next action |
|---|---|---|---|
| O1 | Failed-login counter is in memory | resets on restart; not shared across processes | store attempts in SQLite if deployed |
| O2 | Deleting a machine also deletes its resolved ticket history | loss of maintenance records | prefer "inactive"; consider soft delete or block delete when any ticket exists |
| O3 | CSRF protection relies on JSON-only writes + SameSite=Lax (no token) | adequate for a same-origin local app; weaker if CORS is ever enabled | add a synchronizer token before any deployment |
| O4 | Firefox and Safari not tested automatically (only Chromium/Chrome available in our CI environment) | possible layout differences | manual check on Firefox and Safari/iOS before the demo |
| O5 | Overview polls every 15 s | fine for 3 machines; wasteful for many | Server-Sent Events if the twin feed becomes real-time |
| O6 | Times shown in the browser's locale/time zone, stored in UTC | could confuse if a browser is mis-set | show the time zone in the UI |
| O7 | Warning margin fixed at 10 % of the band | may not match process engineering limits | make it a per-machine setting |
