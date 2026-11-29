/**
 * "What I understood" chips test.
 *
 * For inputs (a) rules single and (b) AI multi-entry (mocked) in en/hi/te:
 *   - every .u-chip has NON-EMPTY innerText
 *   - every chip's text contrast vs its background is >= 4.5:1
 *   - the multi-entry case renders one row per entry (2 entries -> 2 rows)
 *
 * Run (app serving): node tests/selenium/chips_check.js
 * Env: BOLBAHI_URL (default http://127.0.0.1:3000). Exit 0 pass / 1 fail.
 */
const { chromium } = require('playwright');
const BASE = process.env.BOLBAHI_URL || 'http://127.0.0.1:3000';

const AI_MULTI = {
  intent: 'add_credit', customer: 'Ramu', item: null, amount: 150, quantity: null,
  confidence: 0.9, raw: 'Ramu ko 150 udhaar aur Sita 200', source: 'ai',
  entries: [
    { intent: 'add_credit', customer: 'Ramu', item: null, quantity: null, amount: 150, confidence: 0.9 },
    { intent: 'add_credit', customer: 'Sita', item: null, quantity: null, amount: 200, confidence: 0.9 },
  ],
};

function parseColor(s) { const m = s.match(/[\d.]+/g).map(Number); return { r: m[0], g: m[1], b: m[2], a: m[3] == null ? 1 : m[3] }; }
function over(fg, bg) { const a = fg.a + bg.a * (1 - fg.a); return { r: (fg.r * fg.a + bg.r * bg.a * (1 - fg.a)) / a, g: (fg.g * fg.a + bg.g * bg.a * (1 - fg.a)) / a, b: (fg.b * fg.a + bg.b * bg.a * (1 - fg.a)) / a, a }; }
function lum(c) { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); }
function ratio(fg, bg) { const L1 = lum(fg), L2 = lum(bg), hi = Math.max(L1, L2), lo = Math.min(L1, L2); return (hi + 0.05) / (lo + 0.05); }

async function checkChips(page, label, expectRows) {
  const data = await page.evaluate(() => {
    const panel = document.querySelector('#understood');
    const rows = panel.querySelectorAll('.u-entry').length;
    const chips = [...panel.querySelectorAll('.u-chip')].map((c) => {
      const cs = getComputedStyle(c);
      const k = c.querySelector('.u-k'), v = c.querySelector('.u-v');
      return {
        text: c.innerText.trim(),
        color: getComputedStyle(v || c).color,
        bg: cs.backgroundColor,
        kColor: k ? getComputedStyle(k).color : null,
      };
    });
    return { rows, chips };
  });
  let ok = true;
  const problems = [];
  if (expectRows != null && data.rows !== expectRows) { ok = false; problems.push(`rows=${data.rows} expected ${expectRows}`); }
  if (data.chips.length === 0) { ok = false; problems.push('no chips rendered'); }
  const panelBg = await page.evaluate(() => getComputedStyle(document.querySelector('.understood')).backgroundColor);
  const pbg = over(parseColor(panelBg), { r: 255, g: 255, b: 255, a: 1 });
  for (const c of data.chips) {
    if (!c.text) { ok = false; problems.push('empty chip text'); continue; }
    const bg = over(parseColor(c.bg), pbg);
    const r = ratio(parseColor(c.color), bg);
    const rk = c.kColor ? ratio(parseColor(c.kColor), bg) : r;
    if (r < 4.5 || rk < 4.5) { ok = false; problems.push(`contrast value=${r.toFixed(2)} label=${rk.toFixed(2)} "${c.text}"`); }
  }
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}  chips=${data.chips.length} rows=${data.rows}` + (ok ? '' : `  -> ${problems.join('; ')}`));
  return ok;
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  let failures = 0;
  for (const lang of ['en-IN', 'hi-IN', 'te-IN']) {
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.selectOption('#langSelect', lang);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.I18N && window.I18N.DICT);

    // (a) rules single
    await page.fill('#typedInput', 'Ramu took 200 rupees credit');
    await page.click('#sendBtn');
    await page.waitForSelector('#understood:not(.hidden)', { timeout: 15000 });
    if (!(await checkChips(page, `${lang} (a) rules`, 1))) failures++;
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    if (await page.locator('#confirmModal:not(.hidden)').count()) { await page.click('#cancelBtn').catch(() => {}); await page.waitForTimeout(150); }

    // (b) AI multi (mocked)
    await page.route('**/api/parse', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(AI_MULTI) }));
    await page.fill('#typedInput', 'Ramu ko 150 udhaar aur Sita 200');
    await page.click('#sendBtn');
    await page.waitForTimeout(400);
    if (!(await checkChips(page, `${lang} (b) AI multi`, 2))) failures++;
    await page.unroute('**/api/parse');
  }
  await browser.close();
  console.log(`\n${failures === 0 ? 'RESULT: PASS' : 'RESULT: FAIL (' + failures + ')'}`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });