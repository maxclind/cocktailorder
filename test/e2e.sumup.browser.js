'use strict';
// Browser-Durchlauf SumUp-Terminal (nachgebaute SumUp-API): Terminal in der Administration koppeln,
// an der Bar „Karte am Terminal“, Ergebnis kommt an, Bestellung bezahlt.
//   node test/e2e.sumup.browser.js [screenshot-ordner]

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const D = require('../server/domain');
const { createApp } = require('../server/app');
const { loadConfig } = require('../server/config');
const { fakeSumUp } = require('./fake-sumup');

let playwright;
try { playwright = require('playwright'); } catch { playwright = require(process.env.PLAYWRIGHT_PATH || 'playwright'); }

(async () => {
  const shots = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'cb-shots'));
  fs.mkdirSync(shots, { recursive: true });
  const fake = fakeSumUp();
  await new Promise((r) => fake.server.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-e2e-su-'));
  const config = loadConfig({ argv: [], env: { SUMUP_API_URL: `http://127.0.0.1:${fake.server.address().port}`, SUMUP_API_KEY: 'sup_sk_test', SUMUP_MERCHANT_CODE: 'MTEST1' }, overrides: { data: dir, port: 0 } });
  config.adminPassword = 'messe-admin-2026';
  config.barPassword = 'messe-bar-2026';
  const app = await createApp({ config, log: () => {} });
  const ev = await require('../server/seed').seedDemoEvent(app.repo);
  const org = ev.organizations[0];
  ev.settings.features.paid = true;
  ev.settings.payment = { mode: 'sumup_cloud', timing: 'at_pickup', readers: [] };
  ev.settings.maxItemsPerOrder = 2;
  ev.categories.push({ id: 'cat_snacks', name: 'Snacks' });
  ev.drinks.push({ ...D.emptyDrink(), id: 'snk', name: 'Laugenbrezel', kind: 'snack', status: 'published', categoryId: 'cat_snacks', shortDescription: 'Frisch', ingredients: ['Mehl'], priceCents: 350, vatRate: 7, sellerOrgId: org.id });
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
  const shot = (page, name) => page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true });
  const step = (s) => console.log(`✓ ${s}`);

  try {
    const staffCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const admin = await staffCtx.newPage();
    watch(admin, 'admin');
    await admin.goto(`${base}/admin`);
    await admin.waitForURL(/\/login/);
    await admin.fill('#password', 'messe-admin-2026');
    await admin.click('button:has-text("Anmelden")');
    await admin.waitForURL(/\/admin/);
    await admin.click('nav >> text=Drinks & Kategorien');
    await admin.waitForSelector('text=Kartenterminals (SumUp Solo)');
    await admin.waitForSelector('text=Noch kein Terminal gekoppelt');
    await admin.fill('#pairForm [name="pairingCode"]', 'abc123');
    await admin.fill('#pairForm [name="name"]', 'Solo Theke');
    await admin.click('#pairForm button:has-text("Koppeln")');
    await admin.waitForSelector('text=Terminal gekoppelt.');
    await admin.waitForSelector('text=online');
    await admin.locator('text=Kartenterminals (SumUp Solo)').scrollIntoViewIfNeeded();
    await admin.screenshot({ path: path.join(shots, '60-admin-terminal.png') });
    step('Admin: Terminal gekoppelt');

    const kioskCtx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true });
    const kiosk = await kioskCtx.newPage();
    watch(kiosk, 'kiosk');
    await kiosk.goto(`${base}/kiosk`);
    await kiosk.click('[data-act="menu"]');
    await kiosk.click('.drink:has-text("Laugenbrezel")');
    await kiosk.click('[data-act="add"]');
    await kiosk.click('[data-act="cart"]');
    await kiosk.waitForSelector('text=Zu zahlen:');
    await kiosk.click('button:has-text("Jetzt bestellen")');
    await kiosk.waitForSelector('.number');
    step('iPad: Brezel bestellt (3,50 €)');

    const bar = await staffCtx.newPage();
    watch(bar, 'bar');
    await bar.goto(`${base}/bar?view=prep`);
    // „Karte anderes Gerät“ fragt erst nach (1.16.4)
    await bar.click('[data-pay="paid-ask"]');
    await bar.waitForSelector('text=wirklich an einem anderen Kartengerät bezahlt');
    await bar.click('[data-pay="paid-abort"]');
    await bar.waitForSelector('text=wirklich an einem anderen Kartengerät bezahlt', { state: 'detached' });
    step('Bar: Rückfrage bei „Karte anderes Gerät“');
    await bar.click('[data-terminal]');
    await bar.waitForSelector('text=Terminal wartet auf die Karte');
    await shot(bar, '61-bar-terminal-wartet');
    assert.equal(fake.st.checkouts[0].body.total_amount.value, 350);
    // Zweite Bestellung, während das Terminal noch wartet: Knopf zeigt „belegt“ (1.25.1)
    const ev2 = await app.repo.getEvent(ev.id);
    await fetch(`${base}/api/guest/orders`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ eventId: ev2.id, itemId: 'snk', idempotencyKey: 'zweite', channel: 'kiosk' }) });
    await bar.waitForSelector('.terminal-busy >> text=belegt (A-001)', { timeout: 10000 });
    await shot(bar, '63-bar-terminal-belegt');
    step('Bar: zweite Bestellung zeigt das Terminal als belegt');
    fake.st.tx.set('ctx_1', { status: 'SUCCESSFUL', transaction_code: 'TX1' });
    await bar.waitForSelector('.pay-row >> text=bezahlt', { timeout: 10000 });
    await bar.waitForSelector('.terminal-busy', { state: 'detached', timeout: 10000 });
    await shot(bar, '62-bar-bezahlt');
    step('Bar: Karte am Terminal, bezahlt');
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
    fake.server.close();
    fs.rmSync(dir, { recursive: true, force: true });
    setTimeout(() => process.exit(process.exitCode || 0), 200);
  }
})();
