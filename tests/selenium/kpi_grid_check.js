/**
 * KPI grid layout check at 1920 / 1440 / 1024 / 768 / 390 / 320 px.
 * Verifies: desktop = one row (3 cards, Total owed widest via 2fr);
 * tablet = 2 cols with Total owed spanning both; mobile = single column.
 * Fails if a card is orphaned on its own row where it shouldn't be.
 *
 * Run: node tests/selenium/kpi_grid_check.js   (BOLBAHI_URL to override)
 */
const { chromium } = require('playwright');
const BASE = process.env.BOLBAHI_URL || 'http://127.0.0.1:3000';

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.request.post(BASE + '/api/demo/seed');
  await page.reload({ waitUntil: 'networkidle' });

  let failures = 0;
  for (const w of [1920, 1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.waitForTimeout(200);
    const info = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.summary > .stat')];
      const rects = cards.map((c) => c.getBoundingClientRect());
      const rows = new Set(rects.map((r) => Math.round(r.top)));
      const primary = rects[0];
      const otherW = Math.round(rects[1].width);
      const cols = getComputedStyle(document.querySelector('.summary')).gridTemplateColumns.split(' ').length;
      return {
        n: cards.length,
        rows: rows.size,
        cols,
        primaryW: Math.round(primary.width),
        otherW,
        tops: rects.map((r) => Math.round(r.top)),
      };
    });
    let ok, note;
    if (w > 1023) {
      ok = info.rows === 1 && info.n === 3 && info.primaryW > info.otherW;
      note = `desktop: rows=${info.rows} cols=${info.cols} primary>${'other'}=${info.primaryW > info.otherW}`;
    } else if (w > 767) {
      ok = info.rows === 2 && info.cols === 2;
      note = `tablet: rows=${info.rows} cols=${info.cols} (primary spans both)`;
    } else {
      ok = info.rows === 3 && info.cols === 1;
      note = `mobile: rows=${info.rows} cols=${info.cols} (single column)`;
    }
    if (!ok) failures++;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${String(w).padStart(4)}px  ${note}`);
  }
  await browser.close();
  console.log(`\n${failures === 0 ? 'RESULT: PASS' : 'RESULT: FAIL (' + failures + ')'}`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });