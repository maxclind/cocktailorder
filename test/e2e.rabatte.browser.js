'use strict';
// Browsertest: Rabatt für eine bevorzugte Gruppe (1.22.0) einschalten, am Handy mit Gruppenlink
// den rabattierten Preis sehen und bestellen, Bar zeigt Rabatt und Grund.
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
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const d0 = ev.drinks[0];
  ev.status = 'open';
  ev.settings.features = { ...(ev.settings.features || {}), paid: true, groups: true };
  ev.settings.payment = { mode: 'manual', timing: 'at_pickup', readers: [] };
  ev.drinks[0] = { ...d0, priceCents: 600, vatRate: 19, volume: '0,3 l', sellerOrgId: ev.organizations[0].id, status: 'published' };
  ev.settings.priorityGroups = [{ id: 'pg_m', active: true, name: 'Vereinsmitglieder', label: 'Mitglied', access: 'link', code: 'RABA-TT23', organizations: [], window: 'event', numberPrefix: 'M', drinksPerOrder: 1 }];
  ev.settings.guestAccess.localUrl = `${base}/m`;
  await app.repo.saveEvent(ev);
  const browser = await playwright.chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const errors = [];
  const watch = (p, n) => { p.on('pageerror', (e) => errors.push(`${n}: ${e.message}`)); p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load|409/.test(m.text())) errors.push(`${n}: ${m.text()}`); }); };
  const shot = (p, n) => p.screenshot({ path: path.join(shots, `${n}.png`), fullPage: true });
  try {
    const staffCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const admin = await staffCtx.newPage(); watch(admin, 'admin');
    await admin.goto(`${base}/login?next=/admin`);
    await admin.fill('#password', 'messe-admin-2026'); await admin.click('button:has-text("Anmelden")');
    await admin.waitForURL(/\/admin/);
    await admin.click('nav >> text=Grunddaten'); await admin.check('[data-bind="settings.features.discounts"]');
    await admin.click('nav >> text=Bevorzugte Gruppen');
    await admin.locator('input[data-bind$=".discountPercent"]').first().fill('25');
    await admin.locator('input[data-bind$=".discountPercent"]').first().dispatchEvent('change');
    await shot(admin, '80-admin-rabatt');
    await admin.click('#save'); await admin.waitForSelector('#toasts >> text=Gespeichert');
    const saved = await app.repo.getEvent(ev.id);
    assert.equal(saved.settings.features.discounts, true);
    assert.equal(saved.settings.priorityGroups[0].discountPercent, 25);
    console.log('✓ Admin: Rabatt 25 % für Vereinsmitglieder gespeichert');

    const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage(); watch(phone, 'phone');
    await phone.goto(`${base}/m?gruppe=RABA-TT23`);
    await phone.waitForSelector('text=Willkommen, Vereinsmitglieder!');
    await phone.waitForSelector('text=4,50 € statt 6,00 € (−25 % Mitglied)');
    await shot(phone, '81-handy-rabattpreis');
    await phone.click(`.drink:has-text("${d0.name}")`);
    await phone.click('text=Diesen Drink wählen');
    await phone.waitForSelector('.cart-total >> text=4,50');
    await shot(phone, '82-handy-bestaetigen');
    await phone.click('button:has-text("bestellen")');
    await phone.waitForSelector('text=M-001');
    const order = (await app.repo.listOrders({ eventId: ev.id }))[0];
    assert.equal(order.payment.amountCents, 450);
    assert.equal(order.lines[0].discountLabel, '−25 % Mitglied');
    console.log('✓ Handy: rabattierter Preis sichtbar, M-001 kostet 4,50 €');

    const bar = await staffCtx.newPage(); watch(bar, 'bar');
    await bar.goto(`${base}/bar`);
    await bar.waitForSelector('text=M-001');
    await bar.waitForSelector('.discount-note >> text=−25 % Mitglied: 1,50 € weniger');
    await shot(bar, '83-bar-rabatt');
    console.log('✓ Bar: Rabatt mit Grund an der Bestellung');
    assert.deepEqual(errors, []);
    console.log('✓ keine Browserfehler');
    console.log('Alles gut.');
  } catch (err) {
    console.error('✗', err.message);
    for (const p of browser.contexts().flatMap((c) => c.pages())) await p.screenshot({ path: path.join(shots, `fehler-${Math.random().toString(36).slice(2, 6)}.png`) }).catch(() => {});
    console.error(errors.join('\n'));
    process.exitCode = 1;
  } finally {
    await browser.close();
    app.closeStreams(); app.server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})();
