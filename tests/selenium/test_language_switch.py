"""
Selenium E2E: language switching (debug + regression guard).

Issue under test
----------------
"Switching to any language except English fails to update the UI."

This script systematically verifies that selecting a non-English option in the
language dropdown updates EVERY localized surface:
  - visible text  (data-i18n)
  - placeholders  (data-i18n-ph)
  - aria-labels   (data-i18n-aria)
  - <html lang>   and the app's I18N.getLang()

Design notes
------------
* Robust synchronization: every assertion is wrapped in an explicit
  WebDriverWait that polls until the DOM actually reflects the new language.
  No fixed sleeps for correctness (a short settle is used only for animation).
* Strong oracle: a failed switch is detected because the localized string must
  (a) DIFFER from the English value and (b) EQUAL the expected translation.
  Merely "contains no raw i18n key" is NOT enough (English also has no keys).
* Debuggable: on any mismatch it prints expected vs actual and saves a
  screenshot + page HTML to tests/selenium/artifacts/.

Run
---
    python tests/selenium/test_language_switch.py
    BOLBAHI_URL=http://localhost:3000 python tests/selenium/test_language_switch.py

Exit code 0 = all languages pass, 1 = at least one failure.
Requires: selenium>=4.6 (Selenium Manager auto-resolves the driver),
          and either Microsoft Edge or Google Chrome installed.
"""

from __future__ import annotations

import os
import sys
import time
import traceback

from selenium import webdriver
from selenium.webdriver.chrome.options import Options as ChromeOptions
from selenium.webdriver.edge.options import Options as EdgeOptions
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait, Select
from selenium.webdriver.support import expected_conditions as EC

BASE_URL = os.environ.get("BOLBAHI_URL", "http://127.0.0.1:3000").rstrip("/")
ARTIFACTS = os.path.join(os.path.dirname(__file__), "artifacts")
WAIT_SECONDS = 10  # hard ceiling for any single condition

# ---------------------------------------------------------------------------
# Expected localized values per language.
# Each entry: lang-code -> { description, checks }
# A "check" is (By, selector, attribute, expected, human-label).
#   attribute is one of: "text", "placeholder", "aria-label", "lang-attr".
# These mirror app/static/i18n.js DICT values; keep them in sync if copy changes.
# ---------------------------------------------------------------------------
LANGUAGES = {
    "en-IN": {
        "label": "English",
        "checks": [
            (By.CSS_SELECTOR, ".hero-headline", "text", "Speak. We'll write it down.", "hero headline"),
            (By.CSS_SELECTOR, "#micLabel", "text", "Tap to speak", "mic label"),
            (By.CSS_SELECTOR, ".stat-label[data-i18n='stat_outstanding']", "text", "Total owed", "outstanding label"),
            (By.CSS_SELECTOR, "#typedInput", "placeholder", "or type here...", "input placeholder"),
            (By.CSS_SELECTOR, "#langSelect", "aria-label", "Language", "lang aria-label"),
        ],
    },
    "hi-IN": {
        "label": "Hindi",
        "checks": [
            (By.CSS_SELECTOR, ".hero-headline", "text", "बोलिए। हम लिख देंगे।", "hero headline"),
            (By.CSS_SELECTOR, "#micLabel", "text", "बोलने के लिए दबाएँ", "mic label"),
            (By.CSS_SELECTOR, ".stat-label[data-i18n='stat_outstanding']", "text", "कुल बाकी", "outstanding label"),
            (By.CSS_SELECTOR, "#typedInput", "placeholder", "या यहाँ टाइप करें…", "input placeholder"),
            (By.CSS_SELECTOR, "#langSelect", "aria-label", "भाषा", "lang aria-label"),
        ],
    },
    "te-IN": {
        "label": "Telugu",
        "checks": [
            (By.CSS_SELECTOR, ".hero-headline", "text", "మాట్లాడండి. మేము రాస్తాము.", "hero headline"),
            (By.CSS_SELECTOR, "#micLabel", "text", "మాట్లాడటానికి నొకండి", "mic label"),
            (By.CSS_SELECTOR, ".stat-label[data-i18n='stat_outstanding']", "text", "మొత్తం బాకీ", "outstanding label"),
            (By.CSS_SELECTOR, "#typedInput", "placeholder", "లేదా ఇక్కడ టైప్ చేయండి…", "input placeholder"),
            (By.CSS_SELECTOR, "#langSelect", "aria-label", "భాష", "lang aria-label"),
        ],
    },
}

# The English values, used as the "must differ from English" oracle.
ENGLISH_VALUES = {c[3] for c in LANGUAGES["en-IN"]["checks"]}


# ---------------------------------------------------------------------------
# Driver setup — prefer Edge (always present on Windows), fall back to Chrome.
# Selenium Manager (bundled in 4.6+) downloads the matching driver.
# ---------------------------------------------------------------------------
def make_driver() -> webdriver.Remote:
    try:
        opts = EdgeOptions()
        opts.add_argument("--headless=new")
        opts.add_argument("--window-size=1280,900")
        opts.add_argument("--force-device-scale-factor=1")
        return webdriver.Edge(options=opts)
    except Exception as e:  # noqa: BLE001
        print(f"[setup] Edge unavailable ({e}); trying Chrome…")

    opts = ChromeOptions()
    opts.add_argument("--headless=new")
    opts.add_argument("--window-size=1280,900")
    opts.add_argument("--force-device-scale-factor=1")
    return webdriver.Chrome(options=opts)


# ---------------------------------------------------------------------------
# Synchronization helpers — the heart of "wait until fully processed".
# ---------------------------------------------------------------------------
def _read_attr(driver, by, selector, attribute):
    el = driver.find_element(by, selector)
    if attribute == "text":
        return el.text
    if attribute == "placeholder":
        return el.get_attribute("placeholder") or ""
    if attribute == "aria-label":
        return el.get_attribute("aria-label") or ""
    if attribute == "lang-attr":
        return el.get_attribute("lang") or ""
    raise ValueError(attribute)


def wait_for_value(driver, by, selector, attribute, expected, timeout=WAIT_SECONDS):
    """Poll until the element's value equals `expected` (case-sensitive)."""
    def _cond(d):
        try:
            return _read_attr(d, by, selector, attribute) == expected
        except Exception:  # noqa: BLE001 - element may be mid-rerender
            return False

    return WebDriverWait(driver, timeout, poll_frequency=0.1).until(_cond)


def wait_for_i18n_state(driver, lang_code, timeout=WAIT_SECONDS):
    """Wait until <html lang> and I18N.getLang() both reflect the selection."""
    expected_key = lang_code.split("-")[0]

    def _cond(d):
        html_lang = d.execute_script("return document.documentElement.lang;")
        i18n_lang = d.execute_script("return window.I18N && I18N.getLang();")
        return html_lang == lang_code and i18n_lang == expected_key

    return WebDriverWait(driver, timeout, poll_frequency=0.1).until(_cond)


# ---------------------------------------------------------------------------
# Artifacts for debugging a failure.
# ---------------------------------------------------------------------------
def save_artifacts(driver, tag):
    os.makedirs(ARTIFACTS, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    shot = os.path.join(ARTIFACTS, f"fail-{tag}-{stamp}.png")
    html = os.path.join(ARTIFACTS, f"fail-{tag}-{stamp}.html")
    try:
        driver.save_screenshot(shot)
        with open(html, "w", encoding="utf-8") as fh:
            fh.write(driver.page_source)
        print(f"[debug] saved screenshot -> {shot}")
        print(f"[debug] saved page HTML  -> {html}")
    except Exception as e:  # noqa: BLE001
        print(f"[debug] could not save artifacts: {e}")


# ---------------------------------------------------------------------------
# One structured test case per language.
# ---------------------------------------------------------------------------
def verify_language(driver, lang_code, spec):
    """Return (ok, failures[]). Each failure is a human-readable string."""
    failures = []

    # 1) Drive the dropdown exactly like a user would.
    Select(driver.find_element(By.CSS_SELECTOR, "#langSelect")).select_by_value(lang_code)

    # 2) Wait for the app-level language state to flip (synchronization gate).
    try:
        wait_for_i18n_state(driver, lang_code)
    except Exception:  # noqa: BLE001
        actual = (
            driver.execute_script("return document.documentElement.lang;"),
            driver.execute_script("return window.I18N && I18N.getLang();"),
        )
        failures.append(
            f"language state did not switch: expected html.lang={lang_code}, "
            f"I18N={lang_code.split('-')[0]}; got {actual}"
        )
        return False, failures  # no point checking text if state didn't flip

    # 3) Verify every localized surface, each with its own WebDriverWait.
    for by, selector, attribute, expected, label in spec["checks"]:
        try:
            wait_for_value(driver, by, selector, attribute, expected)
        except Exception:  # noqa: BLE001
            actual = _safe_read(driver, by, selector, attribute)
            hint = ""
            if actual in ENGLISH_VALUES and expected not in ENGLISH_VALUES:
                hint = "  <-- STUCK ON ENGLISH (the reported bug)"
            failures.append(
                f"[{lang_code}] {label}: expected {expected!r}, got {actual!r}{hint}"
            )

    return (len(failures) == 0), failures


def _safe_read(driver, by, selector, attribute):
    try:
        return _read_attr(driver, by, selector, attribute)
    except Exception:  # noqa: BLE001
        return "<element not found>"


# ---------------------------------------------------------------------------
# Orchestration.
# ---------------------------------------------------------------------------
def main() -> int:
    print(f"[target] {BASE_URL}")
    driver = make_driver()
    driver.set_page_load_timeout(30)

    results = []  # (lang, ok, failures)
    try:
        driver.get(BASE_URL)
        WebDriverWait(driver, WAIT_SECONDS).until(
            EC.presence_of_element_located((By.CSS_SELECTOR, "#langSelect"))
        )
        # Ensure the I18N module is ready before we start.
        WebDriverWait(driver, WAIT_SECONDS).until(
            lambda d: d.execute_script("return !!(window.I18N && I18N.DICT);")
        )

        for lang_code, spec in LANGUAGES.items():
            print(f"\n=== Testing {spec['label']} ({lang_code}) ===")
            ok, failures = verify_language(driver, lang_code, spec)
            results.append((lang_code, ok, failures))
            if ok:
                print(f"PASS  {spec['label']} ({lang_code}) — all surfaces localized")
            else:
                print(f"FAIL  {spec['label']} ({lang_code}) — {len(failures)} problem(s):")
                for f in failures:
                    print("   -", f)
                save_artifacts(driver, lang_code)
    except Exception:  # noqa: BLE001
        print("[fatal] unexpected error while driving the browser:")
        traceback.print_exc()
        save_artifacts(driver, "fatal")
        results.append(("<fatal>", False, ["unexpected error (see traceback above)"]))
    finally:
        driver.quit()

    # Summary
    print("\n================ SUMMARY ================")
    passed = sum(1 for _, ok, _ in results if ok)
    total = len(results)
    for lang_code, ok, failures in results:
        status = "PASS" if ok else "FAIL"
        print(f"  {status}  {lang_code}" + ("" if ok else f"  ({len(failures)} issue(s))"))
    print(f"\n{passed}/{total} languages passed")
    if passed != total:
        print("\nRESULT: FAIL — language switching is broken for one or more languages.")
        return 1
    print("\nRESULT: PASS — all languages switch the UI correctly.")
    return 0


if __name__ == "__main__":
    sys.exit(main())