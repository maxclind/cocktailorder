'use strict';
// Browser-Durchlauf „Bezahlen am Handy“ (nachgebaute SumUp-API): Einstellung in der Administration,
// iPad zeigt QR-Code zur Bezahlseite und danach „Bezahlt“, Bar zeigt „am Handy bezahlt“, Handy springt
// nach „Zahlungspflichtig bestellen“ zur Bezahlseite.
//   node test/e2e.onlinezahlung.browser.js [screenshot-ordner]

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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-e2e-onl-'));
  const config = loadConfig({ argv: [], env: { SUMUP_API_URL: `http://127.0.0.1:${fake.server.address().port}`, SUMUP_API_KEY: 'sup_sk_test', SUMUP_MERCHANT_CODE: 'MTEST1' }, overrides: { data: dir, port: 0 } });
  config.adminPassword = 'messe-admin-2026';
  config.barPassword = 'messe-bar-2026';
  const app = await createApp({ config, log: () => {} });
  const ev = await require('../server/seed').seedDemoEvent(app.repo);
  const org = ev.organizations[0];
  org.address = 'Musterweg 1, 12345 Musterstadt';
  ev.settings.features.paid = true;
  ev.settings.mobileOrdering = true;
  ev.settings.payment = { mode: 'sumup_cloud', timing: 'at_pickup', readers: [{ id: 'rdr_1', name: 'Solo Theke', stationId: null, sellerOrgId: org.id }] };
  ev.categories.push({ id: 'cat_snacks', name: 'Snacks' });
  ev.drinks.push({ ...D.emptyDrink(), id: 'snk', name: 'Laugenbrezel', kind: 'snack', status: 'published', categoryId: 'cat_snacks', shortDescription: 'Frisch', ingredients: ['Mehl'], allergens: ['gluten'], priceCents: 350, vatRate: 7, volume: '1 Stück', sellerOrgId: org.id });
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
    const box = admin.locator('[data-bind="settings.payment.online"]');
    await box.scrollIntoViewIfNeeded();
    await box.check();
    await admin.click('#save'); await admin.waitForSelector('#toasts >> text=Gespeichert');
    assert.equal((await app.repo.getEvent(ev.id)).settings.payment.online, true, 'Einstellung gespeichert');
    await admin.locator('text=Bezahlen am Handy').first().scrollIntoViewIfNeeded();
    await admin.screenshot({ path: path.join(shots, '160-admin-bezahlen-am-handy.png') });
    step('Admin: Bezahlen am Handy eingeschaltet');

    // iPad: Bestellung, QR-Code zur Bezahlseite
    const kioskCtx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true });
    const kiosk = await kioskCtx.newPage();
    watch(kiosk, 'kiosk');
    await kiosk.goto(`${base}/kiosk`);
    await kiosk.click('[data-act="menu"]');
    await kiosk.click('.drink:has-text("Laugenbrezel")');
    await kiosk.click('[data-act="choose"]');
    await kiosk.waitForSelector('text=am Handy (Apple Pay, Google Pay oder Karte)');
    await kiosk.click('button:has-text("Zahlungspflichtig bestellen")');
    await kiosk.waitForSelector('.number');
    await kiosk.waitForSelector('img[alt="QR-Code: Mit dem Handy bezahlen"]');
    assert.equal(fake.st.online.size, 1);
    await shot(kiosk, '161-ipad-mit-handy-bezahlen');
    step('iPad: QR-Code „Mit dem Handy bezahlen“');

    const bar = await staffCtx.newPage();
    watch(bar, 'bar');
    await bar.goto(`${base}/bar?view=prep`);
    await bar.waitForSelector('.pay-online-open');
    step('Bar: Hinweis „Bezahlseite am Handy ist offen“');

    fake.payOnline('chk_1', 1);
    await kiosk.waitForSelector('.pay-done', { timeout: 15000 });
    await shot(kiosk, '162-ipad-bezahlt');
    await bar.waitForSelector('text=am Handy bezahlt', { timeout: 15000 });
    await shot(bar, '163-bar-am-handy-bezahlt');
    step('Gast bezahlt am Handy: iPad „Bezahlt“, Bar „am Handy bezahlt“');

    // Handy: bestellt selbst und springt zur Bezahlseite
    const phoneCtx = await browser.newContext({ ...playwright.devices['iPhone 13'] });
    const phone = await phoneCtx.newPage();
    watch(phone, 'handy');
    await phone.route('https://checkout.sumup.com/**', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>SumUp</title><h1>SumUp Bezahlseite (Test)</h1>' }));
    await phone.goto(`${base}/m`);
    const menu = phone.locator('[data-act="menu"]');
    if (await menu.count()) await menu.click();
    await phone.click('.drink:has-text("Laugenbrezel")');
    await phone.click('[data-act="choose"]');
    await phone.click('button:has-text("Zahlungspflichtig bestellen")');
    await phone.waitForSelector('[data-act="pay-online"]');
    await shot(phone, '164-handy-jetzt-bezahlen');
    await phone.click('[data-act="pay-online"]');
    await phone.waitForURL(/checkout\.sumup\.com\/pay\/c-chk_2/);
    assert.match(fake.st.online.get('chk_2').redirect_url, /\/m\?bestellung=/);
    step('Handy: „Jetzt am Handy bezahlen“ öffnet die SumUp-Seite, Rücksprung gesetzt');
    fake.payOnline('chk_2', 2);
    await phone.goto(fake.st.online.get('chk_2').redirect_url);
    await phone.waitForSelector('.pay-done', { timeout: 15000 });
    await shot(phone, '165-handy-zurueck-bezahlt');
    step('Handy: zurück, „Bezahlt“');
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
