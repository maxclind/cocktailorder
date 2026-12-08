'use strict';
// Browsertest: Ehrengast-Gruppe mit Zeitfenster und exklusives Zeitfenster auf iPad, Handy, Monitor und Bar.
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.join(__dirname, '..');
const { createApp } = require(root + '/server/app');
const { seedDemoEvent } = require(root + '/server/seed');
let playwright;
try { playwright = require('playwright'); } catch { playwright = require(process.env.PLAYWRIGHT_PATH || 'playwright'); }
const localStr = (ms) => { const d = new Date(ms); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
(async () => {
  const shots = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'cb-shots')); fs.mkdirSync(shots, { recursive: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-d-'));
  const app = await createApp({ dataDir: dir, port: 0, adminPassword: 'messe-admin-2026', barPassword: 'messe-bar-2026', log: () => {} });
  const ev = await seedDemoEvent(app.repo);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  ev.status = 'open'; ev.settings.mobileOrdering = false; ev.settings.priorityGroups = [{ id: 'pg_mitglied1', active: true, name: 'Mitglieder', label: 'Mitglied', access: 'personal', organizations: [], window: 'event', numberPrefix: 'M', drinksPerOrder: 1 }]; ev.settings.guestAccess.localUrl = `${base}/m`;
  await app.repo.saveEvent(ev);
  const browser = await playwright.chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const errors = [];
  const watch = (p, n) => { p.on('pageerror', (e) => errors.push(`${n}: ${e.message}`)); p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load|409/.test(m.text())) errors.push(`${n}: ${m.text()}`); }); };
  const shot = (p, n) => p.screenshot({ path: path.join(shots, `${n}.png`), fullPage: true });
  const now = Date.now(); const H = 3600e3;
  try {
    const staffCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const admin = await staffCtx.newPage(); watch(admin, 'admin');
    await admin.goto(`${base}/login?next=/admin`);
    await admin.fill('#password', 'messe-admin-2026'); await admin.click('button:has-text("Anmelden")');
    await admin.waitForURL(/\/admin/);
    await admin.click('nav >> text=Grunddaten'); await admin.check('[data-bind="settings.features.groups"]'); // Grundentscheidung einschalten
    await admin.click('nav >> text=Bevorzugte Gruppen');
    await admin.click('[data-act=add-group][data-access=link]');
    const item = admin.locator('.list-item').nth(1);
    await item.locator('input[data-bind$=".name"]').fill('BAG Digitales und Medien');
    await item.locator('input[data-bind$=".from"]').fill(localStr(now - H / 2));
    await item.locator('input[data-bind$=".until"]').fill(localStr(now + H / 2));
    await item.locator('input[data-bind$=".exclusive"]').check();
    await admin.click('#save'); await admin.waitForSelector('#toasts >> text=Gespeichert');
    await admin.waitForSelector('text=Gruppenlink');
    const link = await admin.locator('.list-item code').first().textContent();
    assert.match(link, /\/m\?gruppe=[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    await shot(admin, '60-admin-ehrengaeste');
    console.log('✓ Admin: Gruppe mit Zeitfenster, Link', link);

    const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage(); watch(phone, 'phone');
    await phone.goto(link);
    await phone.waitForSelector('text=Willkommen, BAG Digitales und Medien!');
    assert.ok(!(await phone.url()).includes('gruppe='), 'Code aus Adresszeile entfernt');
    await shot(phone, '61-handy-ehrengast');
    await phone.click('.drink >> nth=0'); await phone.click('text=Diesen Drink wählen');
    await phone.click('button:has-text("Drink bestellen")');
    await phone.waitForSelector('text=E-001');
    console.log('✓ Handy: Ehrengast bestellt E-001 trotz abgeschalteter Handybestellung');

    const other = await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage(); watch(other, 'other');
    await other.goto(`${base}/m`);
    await other.waitForSelector('.exclusive-banner');
    assert.match(await other.locator('.exclusive-banner').textContent(), /nur Mitglieder und Ehrengäste/);
    await shot(other, '62-handy-exklusiv');

    const kiosk = await (await browser.newContext({ viewport: { width: 1180, height: 820 } })).newPage(); watch(kiosk, 'kiosk');
    await kiosk.goto(`${base}/kiosk`);
    await kiosk.click('text=Zur Getränkekarte').catch(() => {});
    await kiosk.waitForSelector('.exclusive-banner');
    await kiosk.click('.drink >> nth=0');
    assert.equal(await kiosk.locator('button:has-text("Diesen Drink wählen")').isDisabled(), true);
    await shot(kiosk, '63-ipad-exklusiv');
    console.log('✓ iPad und Handy: Hinweis im exklusiven Zeitfenster, Bestellen gesperrt');

    const mon = await (await browser.newContext({ viewport: { width: 1600, height: 900 } })).newPage(); watch(mon, 'monitor');
    await mon.goto(`${base}/monitor`);
    await mon.waitForSelector('#exclusive:not(.hidden)');
    await shot(mon, '64-monitor-exklusiv');
    console.log('✓ Monitor: Hinweis sichtbar');

    const bar = await staffCtx.newPage(); watch(bar, 'bar');
    await bar.goto(`${base}/bar`);
    await bar.waitForSelector('text=★ Ehrengast · BAG Digitales und Medien');
    await shot(bar, '65-bar-ehrengast');
    console.log('✓ Bar: Ehrengast markiert');
    assert.deepEqual(errors, []);
    console.log('✓ keine Browserfehler');
  } finally {
    await browser.close(); app.closeStreams(); app.server.close(); fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exit(1); });
