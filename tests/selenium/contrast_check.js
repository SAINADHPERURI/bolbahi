/**
 * Contrast check (WCAG) for the Home hero + "What I understood" panel.
 *
 * Renders the panel in light and dark themes and computes the contrast ratio
 * for each text/background pair, compositing translucent backgrounds over
 * their parent. Fails below 4.5:1 (3:1 for bold/large UI labels).
 *
 * Run (app must be serving):  node tests/selenium/contrast_check.js
 * Env: BOLBAHI_URL (default http://127.0.0.1:3000)
 * Exit 0 = pass, 1 = at least one pair below threshold.
 * Uses the dev-only Playwright already installed for the E2E suite.
 */
const { chromium } = require('playwright');
const BASE = process.env.BOLBAHI_URL || 'http://127.0.0.1:3000';

function parseColor(s) {
  const m = s.match(/[\d.]+/g).map(Number);
  return { r: m[0], g: m[1], b: m[2], a: m.length > 3 ? m[3] : 1 };
}
function over(fg, bg) { // composite fg (with alpha) over opaque bg
  const a = fg.a + bg.a * (1 - fg.a);
  return {
    r: (fg.r * fg.a + bg.r * bg.a * (1 - fg.a)) / a,
    g: (fg.g * fg.a + bg.g * bg.a * (1 - fg.a)) / a,
    b: (fg.b * fg.a + bg.b * bg.a * (1 - fg.a)) / a,
    a,
  };
}
function lum(c) {
  const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
}
function ratio(fg, bg) {
  const L1 = lum(fg), L2 = lum(bg);
  const hi = Math.max(L1, L2), lo = Math.min(L1, L2);
  return (hi + 0.05) / (lo + 0.05);
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.setItem('bolbahi_lang', 'en-IN'));
  await page.reload({ waitUntil: 'networkidle' });
  // Readiness gate: app + i18n ready before we drive the input.
  await page.waitForSelector('#typedInput', { timeout: 15000 });
  await page.waitForFunction(() => window.I18N && window.I18N.DICT, null, { timeout: 15000 });
  // Reveal the panel with a long-ish value to also exercise wrapping.
  await page.fill('#typedInput', 'Ramu 100');
  await page.click('#sendBtn');
  await page.waitForSelector('#understood:not(.hidden)', { timeout: 15000 });

  let failures = 0;
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    await page.waitForTimeout(150);
    const d = await page.evaluate(() => {
      const g = (s, p) => { const e = document.querySelector(s); return e ? getComputedStyle(e)[p] : null; };
      return {
        panel: g('.understood', 'backgroundColor'),
        title: g('.u-title', 'color'),
        label: g('.u-k', 'color'),
        value: g('.u-v', 'color'),
        chip: g('.u-chip', 'backgroundColor'),
        reply: g('.u-reply', 'color'),
      };
    });
    const panel = parseColor(d.panel);
    const chip = over(parseColor(d.chip), panel); // chip bg may be opaque already
    const pairs = [
      ['title', d.title, panel, 4.5],
      ['chip label', d.label, chip, 4.5],
      ['chip value', d.value, chip, 4.5],
      ['footer hint', d.reply, panel, 4.5],
    ];
    console.log(`\n[${theme}]`);
    for (const [name, fg, bg, min] of pairs) {
      const r = ratio(parseColor(fg), bg);
      const ok = r >= min;
      if (!ok) failures++;
      console.log(`  ${ok ? 'PASS' : 'FAIL'} ${name.padEnd(12)} ${r.toFixed(2)}:1  (min ${min})`);
    }
  }
  await browser.close();
  console.log(`\n${failures === 0 ? 'RESULT: PASS' : 'RESULT: FAIL (' + failures + ')'}`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });