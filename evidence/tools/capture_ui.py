"""
Reproducible UI evidence: screenshots at 375 px and 1280 px, a browser network log (HAR + text),
a keyboard-only walkthrough and axe-core accessibility scans.

Prerequisites: Python 3 + Playwright (pip install playwright && python -m playwright install chromium),
the server running on http://localhost:3000 with a freshly seeded database (npm run seed && npm start),
and node_modules/axe-core installed (npm install).
Run from the project root:  python evidence/tools/capture_ui.py
"""
import json
import pathlib
import re
import sys

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
BASE = "http://localhost:3000"
UI = ROOT / "evidence" / "01-ui"
HTTP = ROOT / "evidence" / "02-http"
QUALITY = ROOT / "evidence" / "04-quality"
SECURITY = ROOT / "evidence" / "05-security"
for d in (UI, HTTP, QUALITY, SECURITY):
    d.mkdir(parents=True, exist_ok=True)

PASSWORD = re.search(r"^DEMO_PASSWORD=(.+)$", (ROOT / ".env").read_text(), re.M).group(1).strip()
AXE = (ROOT / "node_modules" / "axe-core" / "axe.min.js").read_text()
WIDTHS = {"375": {"width": 375, "height": 812}, "1280": {"width": 1280, "height": 900}}

network_lines = []
axe_report = {}
dialogs = []


def log_network(response):
    url = response.url
    if "/api/" in url:
        req = response.request
        body = ""
        if req.method != "GET" and req.post_data:
            body = "  body=" + req.post_data[:160].replace(PASSWORD, "<redacted>")
        network_lines.append(f"{req.method:6} {url.replace(BASE, '')}  ->  {response.status}{body}")


def new_page(browser, size, har=None):
    ctx = browser.new_context(viewport=WIDTHS[size], record_har_path=str(har) if har else None)
    page = ctx.new_page()
    page.on("response", log_network)
    page.on("dialog", lambda d: (dialogs.append(d.message), d.accept()))
    return ctx, page


def login(page, username):
    page.goto(f"{BASE}/#/login")
    page.wait_for_selector("#login-form")
    page.fill("#login-username", username)
    page.fill("#login-password", PASSWORD)
    page.click("#login-form button[type=submit]")
    page.wait_for_selector(".machine-card")
    page.wait_for_timeout(250)


def shot(page, name):
    page.wait_for_timeout(250)
    page.screenshot(path=str(UI / f"{name}.png"), full_page=True)


def axe(page, label):
    page.evaluate(AXE)  # via DevTools protocol, so the page CSP does not block it
    result = page.evaluate("""async () => {
        const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] } });
        return { violations: r.violations.map(v => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length })),
                 passes: r.passes.length, incomplete: r.incomplete.map(v => v.id) };
    }""")
    axe_report[label] = result


def goto(page, hash_, wait):
    page.goto(f"{BASE}/{hash_}")
    page.wait_for_selector(wait)
    page.wait_for_timeout(300)


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch()

        # ---------- Narrow (375 px) and wide (1280 px) J1 views + login ----------
        for size in WIDTHS:
            ctx, page = new_page(browser, size)
            page.goto(BASE)
            page.wait_for_selector("#login-form")
            shot(page, f"00-login-{size}")
            if size == "1280":
                axe(page, "login")
            login(page, "sara.op")
            shot(page, f"J1-1-overview-unfiltered-{size}")
            if size == "1280":
                axe(page, "line overview")
            page.select_option("#ov-status", "warning,out_of_range")
            page.wait_for_function("() => document.querySelectorAll('.machine-card').length === 2")
            shot(page, f"J1-2-overview-filtered-needs-attention-{size}")
            page.fill("#ov-q", "zzz")
            page.wait_for_selector(".empty-state")
            shot(page, f"J1-3-overview-empty-result-{size}")
            goto(page, "#/machines/1", ".temp-big")
            shot(page, f"J1-4-machine-detail-{size}")
            if size == "1280":
                axe(page, "machine detail")
            ctx.close()

        # ---------- Main recorded session (HAR) at 1280 px ----------
        ctx, page = new_page(browser, "1280", har=HTTP / "browser-session.har")
        login(page, "sara.op")
        goto(page, "#/machines/999", ".notice-error")
        shot(page, "J1-5-machine-404-controlled-error-1280")
        goto(page, "#/tickets", "table")
        page.select_option("#tf-status", "open")
        page.wait_for_timeout(400)
        shot(page, "J1-6-tickets-filtered-open-1280")
        axe(page, "tickets list")

        # J2: form, client + server validation, duplicate rule, confirmation
        goto(page, "#/tickets/new", "#ticket-form")
        page.wait_for_function("() => document.querySelectorAll('#nt-machine option').length > 1")
        shot(page, "J2-1-new-request-form-1280")
        axe(page, "new request form")
        page.select_option("#nt-machine", label="Forming Station FRM-01")
        page.select_option("#nt-fault", "under_temperature")
        page.select_option("#nt-priority", "medium")
        page.fill("#nt-desc", "too short")
        page.click("#ticket-form button[type=submit]")
        page.wait_for_selector("#nt-desc[aria-invalid=true]")
        shot(page, "J2-2-validation-short-description-1280")
        page.fill("#nt-desc", "Mould temperature dropped below 25 °C during the second shift.")
        page.fill("#nt-temp", "450")  # not checked in the browser on purpose: the server rejects it (400)
        page.click("#ticket-form button[type=submit]")
        page.wait_for_selector("#nt-temp[aria-invalid=true]")
        shot(page, "J2-3-server-400-temperature-out-of-range-1280")
        page.select_option("#nt-machine", label="Output Conveyor CNV-01")
        page.select_option("#nt-fault", "overheating")
        page.fill("#nt-temp", "43")
        page.click("#ticket-form button[type=submit]")
        page.wait_for_selector("#ticket-form-status .notice-error")
        page.wait_for_timeout(200)
        shot(page, "J2-4-server-409-duplicate-open-ticket-1280")
        page.select_option("#nt-machine", label="Forming Station FRM-01")
        page.select_option("#nt-fault", "under_temperature")
        page.fill("#nt-temp", "22.5")
        page.click("#ticket-form button[type=submit]")
        page.wait_for_selector(".notice-success")
        shot(page, "J2-5-confirmation-ticket-created-1280")
        created_text = page.inner_text(".notice-success")
        new_id = re.search(r"#(\d+)", created_text).group(1)
        goto(page, "#/overview", ".machine-card")
        shot(page, "J3-0-overview-open-count-before-1280")
        goto(page, f"#/tickets/{new_id}", ".meta-list")
        shot(page, "J3-1-operator-view-no-status-actions-1280")
        ctx.close()

        # J2 on a phone width
        ctx, page = new_page(browser, "375")
        login(page, "youssef.op")
        goto(page, "#/tickets/new?machine=1", "#ticket-form")
        page.wait_for_function("() => document.querySelectorAll('#nt-machine option').length > 1")
        shot(page, "J2-6-new-request-form-375")
        goto(page, "#/tickets", "table")
        shot(page, "J1-7-tickets-list-stacked-375")
        ctx.close()

        # J3 as engineer
        ctx, page = new_page(browser, "1280")
        login(page, "nour.eng")
        goto(page, f"#/tickets/{new_id}", "[data-action=start-work]")
        shot(page, "J3-2-engineer-open-ticket-1280")
        axe(page, "ticket detail (engineer)")
        page.click("[data-action=start-work]")
        page.wait_for_selector("#resolve-form")
        shot(page, "J3-3-in-progress-assigned-1280")
        page.click("#resolve-form button[type=submit]")
        page.wait_for_selector("#rs-notes[aria-invalid=true]")
        shot(page, "J3-4-resolve-without-notes-400-1280")
        page.fill("#rs-notes", "Mould chiller setpoint was 18 °C instead of 35 °C; corrected and verified 38 °C at the mould.")
        page.click("#resolve-form button[type=submit]")
        page.wait_for_selector(".badge-resolved")
        page.wait_for_timeout(300)
        shot(page, "J3-5-resolved-locked-1280")
        goto(page, "#/overview", ".machine-card")
        shot(page, "J3-6-overview-open-count-after-1280")
        ctx.close()

        # ---------- XSS check: payload is shown as text and no dialog opens ----------
        ctx, page = new_page(browser, "1280")
        login(page, "sara.op")
        xss_id = page.evaluate("""async () => {
            const r = await fetch('/api/tickets', { method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ machineId: 1, faultType: 'other', priority: 'low',
                description: '<img src=x onerror=alert(1)><script>alert(2)</script> heater zone 1 tripped' }) });
            const d = await r.json(); return d.ticket ? d.ticket.id : (await fetch('/api/tickets?q=heater%20zone').then(x => x.json())).tickets[0].id;
        }""")
        goto(page, f"#/tickets/{xss_id}", ".description")
        page.wait_for_timeout(500)
        page.screenshot(path=str(SECURITY / "xss-rendered-as-text.png"), full_page=True)
        img_count = page.evaluate("document.querySelectorAll('.description img, .description script').length")
        (SECURITY / "xss-check.txt").write_text(
            f"Ticket #{xss_id} description rendered: {page.inner_text('.description')!r}\n"
            f"<img>/<script> elements created inside the description: {img_count}\n"
            f"Browser dialogs (alert) opened during the whole UI run: {len(dialogs)} {dialogs}\n")
        ctx.close()

        # ---------- Keyboard-only walkthrough ----------
        ctx, page = new_page(browser, "1280")
        page.goto(BASE)
        page.wait_for_selector("#login-form")
        steps = []

        def focused():
            return page.evaluate("""() => { const e = document.activeElement; if (!e) return 'none';
                const label = e.labels && e.labels[0] ? e.labels[0].textContent.trim() : (e.getAttribute('aria-label') || e.textContent.trim());
                return `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''} "${label.slice(0, 50)}"`; }""")

        def tab(n=1, note=""):
            for _ in range(n):
                page.keyboard.press("Tab")
            steps.append(f"Tab x{n:<2} -> {focused()} {note}")

        steps.append(f"page loaded   -> focus on {focused()} (the page heading receives focus on every route change)")
        tab(1); page.keyboard.type("sara.op")
        tab(1); page.keyboard.type(PASSWORD)
        steps.append(f"typed username and password, focus on {focused()}")
        page.keyboard.press("Enter")
        page.wait_for_selector(".machine-card")
        page.wait_for_timeout(300)
        steps.append(f"Enter    -> logged in; URL {page.url.replace(BASE, '')}; focus on {focused()}")
        n = 0
        while "Skip to main" not in focused() and n < 12:
            page.keyboard.press("Shift+Tab"); n += 1
        steps.append(f"Shift+Tab x{n} -> {focused()} (skip link is the first focusable element in the document)")
        page.keyboard.press("Enter")
        page.wait_for_timeout(300)
        steps.append(f"Enter    -> URL {page.url.replace(BASE, '')}; focus on {focused()} (skip link moves focus to <main>, page unchanged)")
        tab(1)
        while "ov-q" not in focused():
            tab(1)
        page.keyboard.type("heat")
        page.wait_for_timeout(600)
        steps.append(f"typed 'heat' in search -> {page.locator('.machine-card').count()} card(s) shown")
        tab(1, "(status filter)")
        page.keyboard.press("ArrowDown")  # All statuses -> Needs attention
        page.wait_for_timeout(500)
        steps.append(f"ArrowDown on status -> value {page.eval_on_selector('#ov-status', 'e => e.value')!r}, {page.locator('.machine-card').count()} card(s)")
        page.screenshot(path=str(QUALITY / "keyboard-focus-visible-status-filter.png"))
        while "Inspect" not in focused():
            tab(1)
        page.keyboard.press("Enter")
        page.wait_for_selector(".temp-big")
        page.wait_for_timeout(300)
        steps.append(f"Enter on 'Inspect' -> URL {page.url.replace(BASE, '')}, focus {focused()}")
        page.screenshot(path=str(QUALITY / "keyboard-machine-detail-focus-on-heading.png"))
        (QUALITY / "keyboard-walkthrough.txt").write_text(
            "Keyboard-only walkthrough (Playwright, Chromium, 1280 px) — no mouse events used\n\n" + "\n".join(steps) + "\n")
        ctx.close()
        browser.close()

    # Never commit the demo password or live session ids: redact them from the HAR file.
    har_path = HTTP / "browser-session.har"
    har = json.loads(har_path.read_text().replace(PASSWORD, "<redacted>"))
    for entry in har["log"]["entries"]:
        for part in (entry["request"], entry["response"]):
            for c in part.get("cookies", []):
                if c.get("name") == "twinops.sid":
                    c["value"] = "<redacted>"
            for hd in part.get("headers", []):
                hd["value"] = re.sub(r"(twinops\.sid=)[^;]+", r"\1<redacted>", hd["value"])
    har_path.write_text(json.dumps(har, indent=1))
    (HTTP / "browser-network-log.txt").write_text(
        "API requests made by the browser during the UI evidence run (from Playwright response events)\n\n" + "\n".join(network_lines) + "\n")
    lines = ["axe-core scan (WCAG 2.0/2.1 A + AA + best-practice), Chromium\n"]
    for label, r in axe_report.items():
        lines.append(f"{label:28} violations: {len(r['violations'])}   rules passed: {r['passes']}   needs manual review: {', '.join(r['incomplete']) or '-'}")
        for v in r["violations"]:
            lines.append(f"    - [{v['impact']}] {v['id']}: {v['help']} ({v['nodes']} element(s))")
    (QUALITY / "axe-accessibility-scan.txt").write_text("\n".join(lines) + "\n")
    (QUALITY / "axe-accessibility-scan.json").write_text(json.dumps(axe_report, indent=2))
    print("\n".join(lines))
    print("UI evidence written to", UI)


if __name__ == "__main__":
    sys.exit(main())
