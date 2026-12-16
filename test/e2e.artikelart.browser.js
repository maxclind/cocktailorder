'use strict';
// Browser-Durchlauf Bestelltexte je Artikelart: Ein Snack heißt am iPad und Handy nirgends „Drink“.
//   node test/e2e.artikelart.browser.js [screenshot-ordner]

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const D = require('../server/domain');
const { createApp } = require('../server/app');
const { loadConfig } = require('../server/config');

let playwright;
try { playwright = require('playwright'); } catch { playwright = require(process.env.PLAYWRIGHT_PATH || 'playwright'); }

(async () => {
  const shots = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'cb-shots'));
  fs.mkdirSync(shots, { recursive: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-e2e-art-'));
  const config = loadConfig({ argv: [], env: {}, overrides: { data: dir, port: 0 } });
  config.adminPassword = 'messe-admin-2026';
  config.barPassword = 'messe-bar-2026';
  const app = await createApp({ config, log: () => {} });
  const ev = await require('../server/seed').seedDemoEvent(app.repo);
  ev.categories.push({ id: 'cat_snacks', name: 'Snacks' });
  ev.drinks.push({ ...D.emptyDrink(), id: 'snk', name: 'Laugenbrezel', kind: 'snack', status: 'published', categoryId: 'cat_snacks', shortDescription: 'Frisch vom Bäcker', story: 'Vom Bäcker nebenan.', ingredients: ['Weizenmehl', 'Salz'], allergens: ['gluten'], sponsorOrgIds: [ev.organizations[0].id] });
  ev.settings.maxItemsPerOrder = 1; // Einzelbestellung ohne Warenkorb
  ev.settings.mobileOrdering = true;
  ev.status = 'open';
  ev.settings.workflow = 'full'; // Ablauf mit „Abholbereit“
  await app.repo.saveEvent(ev);
  await app.repo.setActiveEventId(ev.id);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await playwright.chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const errors = [];
  const watch = (page, name) => {
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`${name}: ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  };
  const step = (s) => console.log(`✓ ${s}`);

  try {
    // iPad: Snack ohne Drink-Wörter
    const kiosk = await (await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true })).newPage();
    watch(kiosk, 'kiosk');
    await kiosk.goto(`${base}/kiosk`);
    await kiosk.click('[data-act="menu"]');
    await kiosk.click('.drink:has-text("Laugenbrezel")');
    const detail = await kiosk.locator('.sheet').innerText();
    assert.doesNotMatch(detail, /Drink/, detail);
    assert.match(detail, /Warum gibt es das bei uns\?/);
    await kiosk.click('[data-act="choose"]');
    const summary = await kiosk.locator('.sheet').innerText();
    assert.doesNotMatch(summary, /Drink/, summary);
    await kiosk.click('button:has-text("Jetzt bestellen")');
    await kiosk.waitForSelector('.confirm .number');
    step('iPad: Snack mit „Auswählen“ und „Jetzt bestellen“');

    // Drink behält „Drink bestellen“
    await kiosk.click('[data-act="done"]');
    await kiosk.click('[data-act="menu"]');
    await kiosk.click('.drink >> nth=0');
    await kiosk.click('text=Diesen Drink wählen');
    await kiosk.waitForSelector('button:has-text("Drink bestellen")');
    step('iPad: Drink weiter mit „Drink bestellen“');

    // Handy: Status ohne „Dein Drink“
    const phone = await (await browser.newContext({ ...playwright.devices['iPhone 13'] })).newPage();
    watch(phone, 'phone');
    await phone.goto(`${base}/m`);
    await phone.click('.drink:has-text("Laugenbrezel")');
    await phone.click('[data-act="choose"]');
    await phone.click('button:has-text("Jetzt bestellen")');
    await phone.waitForSelector('.confirm .number');
    const number = (await phone.textContent('.confirm .number')).trim();
    const conf = await phone.locator(".confirm").innerText();
    assert.doesNotMatch(conf, /Drink/, conf);

    const bar = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    watch(bar, 'bar');
    await bar.goto(`${base}/login`);
    await bar.fill('#password', 'messe-bar-2026');
    await bar.click('button:has-text("Anmelden")');
    await bar.waitForURL(/\/bar/);
    await bar.click(`.order:has-text("${number}") >> button:has-text("Abholbereit")`);
    await phone.waitForSelector('text=Deine Bestellung ist abholbereit!', { timeout: 15000 });
    step('Handy: „Deine Bestellung ist abholbereit!“');

    assert.deepEqual(errors, []);
    console.log('Alles gut.');
  } catch (err) {
    console.error(err);
    console.error(errors);
    process.exitCode = 1;
  } finally {
    await browser.close();
    app.closeStreams();
    app.server.close();
    fs.rmSync(dir, { recursive: true, force: true });
    setTimeout(() => process.exit(process.exitCode || 0), 200);
  }
})();
