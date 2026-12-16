'use strict';
// Browser-Durchlauf zu den Notizen aus der Führung (1.24.0): Bestätigung beginnt oben,
// „Noch da?“ vor dem Rücksprung, Link am Handy-Kiosk, Warenkorb übersteht Neuladen,
// Bar ohne Übergabe-Kasten und ohne „Maschine offline“, Administration zeigt die bearbeitete Veranstaltung.
//   node test/e2e.fuehrung.browser.js [screenshot-ordner]

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createApp } = require('../server/app');
const { loadConfig } = require('../server/config');

let playwright;
try { playwright = require('playwright'); } catch { playwright = require(process.env.PLAYWRIGHT_PATH || 'playwright'); }

(async () => {
  const shots = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'cb-shots'));
  fs.mkdirSync(shots, { recursive: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-e2e-f-'));
  const config = loadConfig({ argv: [], env: {}, overrides: { data: dir, port: 0 } });
  config.adminPassword = 'messe-admin-2026';
  config.barPassword = 'messe-bar-2026';
  const app = await createApp({ config, log: () => {} });
  const ev = await require('../server/seed').seedDemoEvent(app.repo);
  ev.settings.maxItemsPerOrder = 3;
  ev.settings.maxDrinksPerOrder = 2;
  ev.settings.mobileOrdering = true;
  ev.settings.workflow = 'full'; // Hinweis zu „Übernehmen“ gibt es nur im ausführlichen Ablauf
  ev.settings.trackOnPhone = true;
  ev.settings.kioskResetSeconds = 45;
  ev.settings.idleResetSeconds = 120;
  ev.settings.guestAccess = { ...(ev.settings.guestAccess || {}), localUrl: 'http://127.0.0.1/m' };
  ev.settings.features = { ...(ev.settings.features || {}), machine: true };
  ev.settings.machine = { ...(ev.settings.machine || {}), mode: 'off' };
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
    // --- Gäste-iPad mit gesteuerter Uhr
    const kioskCtx = await browser.newContext({ viewport: { width: 1180, height: 560 }, hasTouch: true });
    const kiosk = await kioskCtx.newPage();
    watch(kiosk, 'kiosk');
    await kiosk.clock.install();
    await kiosk.goto(`${base}/kiosk`);
    await kiosk.click('[data-act="menu"]');
    await kiosk.click('.drink:has-text("Gartenfizz")');
    await kiosk.click('[data-act="add"]');
    await kiosk.waitForSelector('.cart-bar >> text=1 Artikel');
    await kiosk.click('[data-act="cart"]');
    await kiosk.waitForSelector('.pay-hint, .cart-line');
    await kiosk.evaluate(() => window.scrollTo(0, 400));
    await kiosk.click('button:has-text("Jetzt bestellen")');
    await kiosk.waitForSelector('.confirm .number');
    assert.equal(await kiosk.evaluate(() => window.scrollY), 0);
    assert.equal(await kiosk.locator('text=Auf diesem Handy öffnen').count(), 0);
    step('iPad: Bestätigung beginnt oben, kein Handy-Link auf dem iPad');

    await kiosk.clock.runFor(36000);
    await kiosk.waitForSelector('.still-there >> text=Noch da?');
    await shot(kiosk, '160-ipad-noch-da');
    await kiosk.click('.still-there button');
    await kiosk.waitForSelector('.still-there', { state: 'detached' });
    assert.equal(await kiosk.textContent('#cd'), '45');
    step('iPad: „Noch da?“ erscheint, „Ich lese noch“ setzt die Zeit zurück');
    await kiosk.clock.runFor(46000);
    await kiosk.waitForSelector('[data-act="menu"]');
    step('iPad: ohne Berührung zurück zum Start');

    await kiosk.click('[data-act="menu"]');
    await kiosk.waitForSelector('.drink');
    await kiosk.clock.runFor(111000);
    await kiosk.waitForSelector('.still-there >> text=Noch da?');
    await kiosk.clock.runFor(11000);
    await kiosk.waitForSelector('[data-act="menu"]');
    assert.equal(await kiosk.locator('.still-there').count(), 0);
    step('iPad: Karte fragt vor dem Rücksprung nach');

    // --- /kiosk auf einem Handy: Link statt nur QR-Code
    const smallCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const small = await smallCtx.newPage();
    watch(small, 'kiosk-handy');
    await small.goto(`${base}/kiosk`);
    await small.click('[data-act="menu"]');
    await small.click('.drink:has-text("Gartenfizz")');
    await small.click('[data-act="add"]');
    await small.click('[data-act="cart"]');
    await small.click('button:has-text("Jetzt bestellen")');
    await small.waitForSelector('.confirm .number');
    const href = await small.getAttribute('.track-phone a:has-text("Auf diesem Handy öffnen")', 'href');
    assert.match(href, /\/m\?/);
    await shot(small, '161-kiosk-am-handy-link');
    step('Kiosk am Handy: Link „Auf diesem Handy öffnen“');

    // --- Handy: Warenkorb übersteht Neuladen
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const phone = await phoneCtx.newPage();
    watch(phone, 'handy');
    await phone.goto(`${base}/m`);
    await phone.click('[data-act="menu"]').catch(() => {});
    await phone.click('.drink:has-text("Gartenfizz")');
    await phone.click('[data-act="add"]');
    await phone.waitForSelector('.cart-bar >> text=1 Artikel');
    await phone.reload();
    await phone.click('[data-act="menu"]').catch(() => {});
    await phone.waitForSelector('.cart-bar >> text=1 Artikel');
    step('Handy: Warenkorb nach Neuladen noch da');

    // --- Bar
    const staffCtx = await browser.newContext({ viewport: { width: 1180, height: 820 } });
    const bar = await staffCtx.newPage();
    watch(bar, 'bar');
    await bar.goto(`${base}/login`);
    await bar.fill('#password', 'messe-admin-2026');
    await bar.click('button:has-text("Anmelden")');
    await bar.waitForURL(/\/(admin|bar)/);
    await bar.goto(`${base}/bar`);
    await bar.waitForSelector('.order');
    assert.equal(await bar.locator('text=Bei der Übergabe sagen').count(), 0);
    assert.equal(await bar.locator('.machine-panel >> text=offline').count(), 0);
    assert.ok(await bar.isVisible('.claim-hint'));
    await shot(bar, '162-bar-ohne-uebergabe');
    step('Bar: kein Übergabe-Kasten, keine „Maschine offline“, Hinweis zu „Übernehmen“');

    // --- Administration: zweite Veranstaltung bearbeiten
    const admin = await staffCtx.newPage();
    watch(admin, 'admin');
    await admin.goto(`${base}/admin`);
    await admin.click('[data-section="events"]');
    await admin.waitForSelector('text=Neue Veranstaltung anlegen');
    await admin.fill('#newEvent input[name="name"]', 'Zweite Veranstaltung');
    await admin.click('#newEvent button');
    await admin.waitForSelector('.editing-banner >> text=nicht aktiv auf den Geräten');
    await shot(admin, '163-admin-nicht-aktiv');
    await admin.click('.editing-banner button:has-text("Zur aktiven")');
    await admin.waitForSelector('.editing-banner:not(.banner-warn) >> text=aktiv auf den Geräten');
    await admin.click('[data-section="events"]');
    await admin.waitForSelector('tr.row-editing >> text=wird gerade bearbeitet');
    step('Administration: bearbeitete Veranstaltung deutlich, Wechsel zur aktiven');

    assert.deepEqual(errors, []);
    console.log('Alle Schritte bestanden.');
  } finally {
    await browser.close();
    app.server.close();
    await app.close?.();
  }
})().catch((err) => { console.error(err); process.exitCode = 1; });
