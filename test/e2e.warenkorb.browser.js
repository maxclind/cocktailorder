'use strict';
// Browser-Durchlauf Warenkorb: Drink und Snack in einer Bestellung, Drink-Grenze, Bar sieht beide.
//   node test/e2e.warenkorb.browser.js [screenshot-ordner]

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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-e2e-w-'));
  const config = loadConfig({ argv: [], env: {}, overrides: { data: dir, port: 0 } });
  config.adminPassword = 'messe-admin-2026';
  config.barPassword = 'messe-bar-2026';
  const app = await createApp({ config, log: () => {} });
  const ev = await require('../server/seed').seedDemoEvent(app.repo);
  const org = ev.organizations[1];
  ev.categories.push({ id: 'cat_snacks', name: 'Snacks' });
  ev.drinks.push({ ...D.emptyDrink(), id: 'snk', name: 'Laugenbrezel', kind: 'snack', status: 'published', categoryId: 'cat_snacks', shortDescription: 'Frisch vom Bäcker', ingredients: ['Weizenmehl', 'Salz'], sponsorOrgIds: [org.id] });
  if (ev.sponsorRule.mode === 'perDrink') ev.drinks.find((d) => d.id === 'snk').sponsorOrgIds = [org.id];
  ev.settings.maxItemsPerOrder = 3;
  ev.settings.maxDrinksPerOrder = 1;
  ev.status = 'open';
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
  const shot = (page, name) => page.screenshot({ path: path.join(shots, `${name}.png`) });
  const step = (s) => console.log(`✓ ${s}`);

  try {
    const kioskCtx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true });
    const kiosk = await kioskCtx.newPage();
    watch(kiosk, 'kiosk');
    await kiosk.goto(`${base}/kiosk`);
    await kiosk.click('text=Zur Getränkekarte');
    await kiosk.click('.drink:has-text("Gartenfizz")');
    await kiosk.click('[data-act="add"]');
    await kiosk.waitForSelector('.cart-bar >> text=1 Artikel');
    step('iPad: Drink im Warenkorb');
    // Zweiter Drink geht nicht (höchstens 1 Drink)
    await kiosk.click('.drink:has-text("Moscow Mule"), .drink >> nth=1');
    await kiosk.waitForSelector('text=Pro Bestellung gibt es einen Drink');
    assert.equal(await kiosk.locator('[data-act="add"]').isDisabled(), true);
    await kiosk.click('[data-act="close-modal"].btn');
    step('iPad: zweiter Drink gesperrt');
    await kiosk.click('.drink:has-text("Laugenbrezel")');
    await kiosk.click('[data-act="add"]');
    await kiosk.waitForSelector('.cart-bar >> text=2 Artikel');
    await shot(kiosk, '50-ipad-warenkorb-leiste');
    await kiosk.click('[data-act="cart"]');
    await kiosk.waitForSelector('.cart-line >> text=Gartenfizz');
    await kiosk.waitForSelector('.cart-line >> text=Laugenbrezel');
    await kiosk.fill('#callName', 'Kim');
    await shot(kiosk, '51-ipad-warenkorb');
    await kiosk.click('button:has-text("Jetzt bestellen")');
    await kiosk.waitForSelector('.number');
    await kiosk.waitForSelector('text=Laugenbrezel');
    await shot(kiosk, '52-ipad-bestaetigung');
    step('iPad: Drink und Snack bestellt');

    const staffCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const bar = await staffCtx.newPage();
    watch(bar, 'bar');
    await bar.goto(`${base}/login`);
    await bar.fill('#password', 'messe-bar-2026');
    await bar.click('button:has-text("Anmelden")');
    await bar.waitForURL(/\/bar/);
    await bar.waitForSelector('text=2 Artikel');
    await bar.waitForSelector('text=Artikel 2 von 2');
    await bar.waitForSelector('.order >> text=Laugenbrezel');
    await shot(bar, '53-bar-drink-und-snack');
    step('Bar: Bestellung mit Drink und Snack');

    const orders = await app.repo.listOrders({ eventId: ev.id });
    assert.equal(orders.length, 1);
    assert.deepEqual(orders[0].lines.map((l) => l.kind), ['drink', 'snack']);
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
