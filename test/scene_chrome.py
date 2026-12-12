"""Run with python test/scene_chrome.py PORT against an existing local demo."""
import sys

from playwright.sync_api import sync_playwright


def check_demo(port):
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True)
        page = browser.new_page(viewport={"width": 1440, "height": 920})
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        response = page.goto(f"http://127.0.0.1:{port}/")
        assert response.status == 200 and "Voost X" in page.title()
        if page.locator("#saveTests").is_visible():
            page.locator("#saveTests").uncheck()
        page.locator("#play").click()
        page.get_by_text("Redare încheiată", exact=True).wait_for(timeout=80000)
        report = page.evaluate("window.voostExport()")
        print(browser.version, report)
        assert not errors, errors
        assert report["source"] == "demo" and report["status"] == "complete"
        assert report["duration_ms"] == 60000
        cards = page.locator("button.event").all_inner_texts()
        assert len(cards) == len(report["events"]) == 4, cards
        assert cards[0].startswith("Posibil X la nivelul capului"), cards
        assert all(card.startswith("Posibil X deasupra capului") for card in cards[1:]), cards
        browser.close()


if __name__ == "__main__":
    check_demo(int(sys.argv[1]))
