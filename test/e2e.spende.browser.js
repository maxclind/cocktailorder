'use strict';
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.join(__dirname, '..');
const { createApp } = require(root + '/server/app');
const { seedDemoEvent } = require(root + '/server/seed');
let playwright;
try { playwright = require('playwright'); } catch { playwright = require(process.env.PLAYWRIGHT_PATH || 'playwright'); }
(async () => {
  const shots = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'cb-shots')); fs.mkdirSync(shots, { recursive: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-d-'));
  const app = await createApp({ dataDir: dir, port: 0, adminPassword: 'messe-admin-2026', barPassword: 'messe-bar-2026', log: () => {} });
  const ev = await seedDemoEvent(app.repo);
  ev.status = 'open'; ev.settings.mobileOrdering = true; await app.repo.saveEvent(ev);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await playwright.chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const errors = [];
  const watch = (p, n) => { p.on('pageerror', (e) => errors.push(`${n}: ${e.message}`)); p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load/.test(m.text())) errors.push(`${n}: ${m.text()}`); }); };
  const shot = (p, n) => p.screenshot({ path: path.join(shots, `${n}.png`), fullPage: true });
  try {
    const staffCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const admin = await staffCtx.newPage(); watch(admin, 'admin');
    await admin.goto(`${base}/login?next=/admin`);
    await admin.fill('#password', 'messe-admin-2026'); await admin.click('button:has-text("Anmelden")');
    await admin.waitForURL(/\/admin/);
    await admin.click('nav >> text=Grunddaten'); await admin.check('[data-bind="settings.donation.enabled"]'); // Grundentscheidung einschalten
    await admin.click('nav >> text=Freiwillige Spende');
    await admin.check('input[data-bind="settings.donation.enabled"]');
    await admin.click('[data-act=add-donation][data-type=girocode]');
    const giroP = await admin.locator('input[data-bind$=".recipient"]').getAttribute('data-bind');
    const p = giroP.replace(/\.recipient$/, '');
    await admin.fill(`input[data-bind="${p}.recipient"]`, 'netzbegrünung e.V.');
    await admin.fill(`input[data-bind="${p}.iban"]`, 'DE89 3704 0044 0532 0130 00');
    await admin.fill(`input[data-bind="${p}.amount"]`, '5');
    await admin.selectOption(`select[data-bind="${p}.orgId"]`, { label: 'netzbegrünung e.V.' });
    await admin.click('[data-act=add-donation][data-type=paypal]');
    await admin.fill('input[type=url][data-bind$=".url"] >> nth=0', 'https://www.paypal.com/donate/?hosted_button_id=DEMO123');
    await admin.click('[data-act=add-donation][data-type=sumup]');
    await admin.fill('input[type=url][data-bind$=".url"] >> nth=1', 'https://pay.sumup.com/b2c/QDEMO123');
    await admin.selectOption('select[data-bind="settings.donation.monitorOptionId"]', { index: 1 });
    await admin.click('#save'); await admin.waitForSelector('#toasts >> text=Gespeichert');
    await admin.waitForTimeout(500);
    await shot(admin, '50-admin-spende');
    console.log('✓ Admin: Spende eingerichtet');

    const kiosk = await (await browser.newContext({ viewport: { width: 1180, height: 820 } })).newPage(); watch(kiosk, 'kiosk');
    await kiosk.goto(`${base}/kiosk`);
    await kiosk.click('text=Zur Getränkekarte').catch(() => {});
    await kiosk.click('.drink >> nth=0'); await kiosk.click('text=Diesen Drink wählen'); await kiosk.click('button:has-text("Drink bestellen")');
    await kiosk.waitForSelector('.donation .qr');
    assert.equal(await kiosk.locator('.donation .donation-opt').count(), 3);
    await shot(kiosk, '51-ipad-bestaetigung-spende');

    const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })).newPage(); watch(phone, 'phone');
    await phone.goto(`${base}/m`);
    await phone.click('.drink >> nth=1'); await phone.click('text=Diesen Drink wählen'); await phone.click('button:has-text("Drink bestellen")');
    await phone.waitForSelector('.donation');
    await phone.click('.donation summary');
    await phone.waitForSelector('.donation .bank');
    await phone.locator('.donation').screenshot({ path: path.join(shots, '52-handy-spende.png') });
    const href = await phone.locator('.donation a.donation-opt >> nth=0').getAttribute('href');
    assert.match(href, /^\/go\/spende\/don_/);

    const mon = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage(); watch(mon, 'monitor');
    await mon.goto(`${base}/monitor`);
    await mon.waitForSelector('.mon-donation-qr');
    await mon.screenshot({ path: path.join(shots, '53-monitor-spende.png') });
    console.log('✓ iPad, Handy, Monitor zeigen Spende');
    assert.deepEqual(errors, []);
    console.log('✓ keine Browserfehler');
  } finally { await browser.close(); app.closeStreams(); app.server.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
