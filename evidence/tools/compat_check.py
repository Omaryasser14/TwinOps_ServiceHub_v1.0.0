"""Compatibility smoke check: Chromium and Google Chrome at 4 widths; reports console errors and
horizontal overflow on every main page. Run with the server up and a seeded database:
python evidence/tools/compat_check.py"""
import pathlib, re
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
PASSWORD = re.search(r"^DEMO_PASSWORD=(.+)$", (ROOT / ".env").read_text(), re.M).group(1).strip()
BASE = "http://localhost:3000"
PAGES = [("#/overview", ".machine-card"), ("#/machines/1", ".temp-big"), ("#/tickets", "table"),
         ("#/tickets/new", "#ticket-form"), ("#/tickets/1", ".meta-list")]
lines = ["Compatibility smoke check (console errors + horizontal overflow per page)\n"]
with sync_playwright() as p:
    for label, kwargs in [("Chromium (Playwright)", {}), ("Google Chrome stable", {"channel": "chrome"})]:
        try:
            browser = p.chromium.launch(**kwargs)
        except Exception as e:  # browser not installed on this machine
            lines.append(f"{label}: not available ({str(e).splitlines()[0][:80]})"); continue
        lines.append(f"{label} {browser.version}")
        for w, hgt in [(375, 812), (768, 1024), (1280, 900), (1920, 1080)]:
            page = browser.new_page(viewport={"width": w, "height": hgt})
            errors = []
            page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(BASE); page.wait_for_selector("#login-form")
            page.fill("#login-username", "nour.eng"); page.fill("#login-password", PASSWORD)
            page.click("#login-form button[type=submit]"); page.wait_for_selector(".machine-card")
            overflow = []
            for hash_, sel in PAGES:
                page.goto(f"{BASE}/{hash_}"); page.wait_for_selector(sel); page.wait_for_timeout(200)
                if page.evaluate("document.documentElement.scrollWidth > window.innerWidth + 1"):
                    overflow.append(hash_)
            lines.append(f"  {w:>4}px: pages checked {len(PAGES)}, console errors {len(errors)}, horizontal overflow: {', '.join(overflow) or 'none'}")
            for e in errors: lines.append(f"         error: {e[:150]}")
            page.close()
        browser.close()
lines.append("\nNot run here: Firefox and Safari/WebKit (browsers not installable in this environment) -> manual check by the team.")
out = ROOT / "evidence" / "04-quality" / "compatibility-check.txt"
out.write_text("\n".join(lines) + "\n"); print("\n".join(lines))
