# Evidence index

All evidence is reproducible with the scripts in `tools/` (see the main README). Times are UTC.
Demo passwords and session ids are redacted.

| Folder | Contents |
|---|---|
| `01-ui/` | Screenshots at 375 px and 1280 px: login; J1 overview unfiltered / filtered / empty, machine detail, 404 state, ticket filters, stacked table on phones; J2 form, client-side error, server 400 beside the field, 409 duplicate, confirmation; J3 operator view (no actions), engineer open → in progress → resolve without notes (400) → resolved and locked; overview open-ticket count before/after |
| `02-http/` | `J1-…`, `J2-create-ticket`, `J2-invalid-input` (with row counts before/after each request), `J3-review-update` (DB row and overview count before/after), `CRUD-machines-and-cancel`; `browser-session.har` + `browser-network-log.txt` (requests made by the real UI) |
| `03-data/` | `persistence-restart.txt` (create → stop server → start → read back + SQLite row); server access log of the capture run |
| `04-quality/` | `test-run.txt` (58 passing), `axe-accessibility-scan.txt/json` (0 violations on 6 pages) and the scan before the label fix, `keyboard-walkthrough.txt` + focus screenshots, `compatibility-check.txt`, `fresh-clone-setup-test.txt` (clone → install → setup → start → login → tests) |
| `05-security/` | `security-controls.txt` (headers, CSRF 415, brute-force 429, bcrypt hashes, SQL injection attempt, forged cookie, `.env` ignored), `xss-rendered-as-text.png` + `xss-check.txt` |
| `06-diagnosis/` | D1 (CSP blocked inline style), D2 (stale feed — insufficient initial evidence), D3 (skip link broke the router): before/after files; see `docs/DIAGNOSIS.md` |
| `tools/` | `capture_http.sh`, `capture_ui.py`, `compat_check.py` |
