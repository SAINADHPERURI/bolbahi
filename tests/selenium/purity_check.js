/**
 * Language-purity check: render every view in en / hi / te with demo data
 * (including Devanagari + Telugu-script customers) and fail if any visible
 * text contains a script that does not match the UI language.
 *
 * Allowed in every language: Latin (brand "Bolbahi", unmapped names, units,
 * numerals, ₹). Hindi UI must not show Telugu and vice-versa.
 *
 * Run (app serving):  node tests/selenium/purity_check.js
 * Env: BOLBAHI_URL (default http://127.0.0.1:3000). Exit 0 pass / 1 fail.
 */
const { chromium } = require('playwright');
const BASE = process.env.BOLBAHI_URL || 'http://127.0.0.1:3000';

const DEV = /[\u0900-\u097F]/;
const TEL = /[\u0C00-\u0C7F]/;
const VIEWS = ['home', 'customers', 'ledger', 'passport', 'insights', 'settings'];

function foreignScript(text, lang) {
  const hasDev = DEV.test(text), hasTel = TEL.test(text);
  if (lang === 'hi' && hasTel) return 'Telugu-in-Hindi';
  if (lang === 'te' && hasDev) return 'Devanagari-in-Telugu';
  return null;
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(BASE, { waitUntil: 'networkidle' });

  // Seed demo data + add Devanagari & Telugu-script customers (canonicalized
  // server-side to Ramu/Sita, so they exercise the display map too).
  await page.request.post(BASE + '/api/demo/seed');
  await page.request.post(BASE + '/api/entries', { data: { customer: 'रामू', amount: 175, type: 'credit' } });
  await page.request.post(BASE + '/api/entries', { data: { customer: 'రాము', amount: 90, type: 'credit' } });

  let failures = 0;
  for (const lang of ['en-IN', 'hi-IN', 'te-IN']) {
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.selectOption('#langSelect', lang);
    await page.waitForTimeout(200);
    const key = lang.split('-')[0];
    for (const view of VIEWS) {
      await page.evaluate((v) => { location.hash = '#/' + v; }, view);
      await page.waitForTimeout(250);
      // Visible text only (exclude script/style/attributes).
      const text = await page.evaluate(() => {
        const clone = document.body.cloneNode(true);
        // Drop non-visible / multi-script chrome: scripts, styles, form option
        // lists (a <select> always holds all language options), hidden nodes.
        clone.querySelectorAll('script,style,select,option,.hidden,[hidden],[aria-hidden="true"]')
          .forEach((n) => n.remove());
        return clone.innerText;
      });
      const bad = foreignScript(text, key);
      // Document title too.
      const title = await page.title();
      const titleBad = foreignScript(title, key);
      if (bad || titleBad) {
        failures++;
        const sample = (bad ? text : title).match(DEV) ? (text.match(/[^\s]{0,8}[\u0900-\u097F\u0C00-\u0C7F][^\s]{0,8}/) || [''])[0] : '';
        console.log(`FAIL [${key}] ${view}: ${bad || titleBad}  e.g. "${sample}"`);
      } else {
        console.log(`PASS [${key}] ${view}`);
      }
    }
  }
  await browser.close();
  console.log(`\n${failures === 0 ? 'RESULT: PASS' : 'RESULT: FAIL (' + failures + ')'}`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });