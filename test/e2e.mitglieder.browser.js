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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-m-'));
  const app = await createApp({ dataDir: dir, port: 0, adminPassword: 'messe-admin-2026', barPassword: 'messe-bar-2026', log: () => {} });
  const ev = await seedDemoEvent(app.repo);
  ev.status = 'open'; ev.settings.mobileOrdering = false; ev.settings.guestAccess.publicUrl = 'https://drinks.example.org/m'; await app.repo.saveEvent(ev);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await playwright.chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const errors = [];
  const watch = (p, n) => { p.on('pageerror', (e) => errors.push(`${n}: ${e.message}`)); p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load/.test(m.text())) errors.push(`${n}: ${m.text()}`); }); };
  const shot = (p, n) => p.screenshot({ path: path.join(shots, `${n}.png`) });
  try {
    const staffCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const admin = await staffCtx.newPage(); watch(admin, 'admin');
    await admin.goto(`${base}/login?next=/admin`);
    await admin.fill('#password', 'messe-admin-2026'); await admin.click('button:has-text("Anmelden")');
    await admin.waitForURL(/\/admin/);
    await admin.click('nav >> text=Gästezugang');
    await admin.check('input[data-bind="settings.members.enabled"]');
    await admin.waitForSelector('text=Begrüßung für Mitglieder');
    await admin.selectOption('select[data-bind="settings.members.orgId"]', { label: 'netzbegrünung e.V.' });
    await admin.fill('input[data-bind="settings.members.drinksPerOrder"]', '2');
    await admin.click('#save'); await admin.waitForSelector('text=Gespeichert');
    await admin.waitForTimeout(800);
    await admin.locator('#memberSettings').screenshot({ path: path.join(shots, '40-admin-mitglieder-einstellung.png') });
    await admin.click('nav >> text=Mitglieder');
    await admin.fill('textarea[name=names]', 'Anna Beispiel\nBen Muster\nCem Probe');
    await admin.click('text=Anlegen und Codes erzeugen');
    await admin.waitForSelector('text=3 Mitglieder');
    // CSV-Import mit Zusage
    const csvPath = path.join(dir, 'import.csv');
    fs.writeFileSync(csvPath, 'Vorname;Nachname;Organisation;Mitgliedsnummer;Zusage\nDora;Import;netzbegrünung e.V.;2001;ja\nAnna;Beispiel;;;ja\n');
    await admin.setInputFiles('#memberImportFile', csvPath);
    await admin.waitForSelector('#memberImportBox >> text=1 neu · 1 geändert');
    await admin.screenshot({ path: path.join(shots, '47-admin-import-vorschau.png') });
    await admin.click('[data-act=member-import-apply]');
    await admin.waitForSelector('text=4 Mitglieder');
    console.log('✓ Admin: CSV-Import mit Vorschau');
    await shot(admin, '41-admin-mitgliederliste');
    await admin.click('[data-memberqr] >> nth=0');
    await admin.waitForSelector('.member-card img.qr');
    const link = await admin.locator('.member-card code').textContent();
    assert.match(link, /^https:\/\/drinks\.example\.org\/m\?mitglied=/);
    await shot(admin, '42-admin-mitglied-qr');
    await admin.click('.member-card >> text=Schließen');
    const code = decodeURIComponent(link.split('mitglied=')[1]);
    console.log('✓ Admin: Mitglieder angelegt, Link', link);

    // Handy mit persönlichem Link (lokal statt öffentlicher Adresse)
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const phone = await phoneCtx.newPage(); watch(phone, 'phone');
    await phone.goto(`${base}/m?mitglied=${encodeURIComponent(code)}`);
    await phone.waitForSelector('.member-banner');
    assert.ok(!phone.url().includes('mitglied='), 'Code aus Adresszeile entfernt');
    await shot(phone, '43-handy-mitglied-karte');
    await phone.click('.drink >> nth=0'); await phone.click('text=Diesen Drink wählen');
    assert.equal(await phone.inputValue('#callName'), 'Anna');
    await phone.waitForSelector('select[data-extra="0"]');
    await phone.selectOption('select[data-extra="0"]', { index: 2 });
    await phone.screenshot({ path: path.join(shots, '48-handy-gast-einladen.png') });
    await phone.click('button:has-text("Drink bestellen")');
    await phone.waitForSelector('.confirm .number');
    assert.equal((await phone.textContent('.confirm .number')).trim(), 'M-001');
    assert.equal(await phone.locator('.confirm .sponsor-box').count(), 2, 'zwei Drinks bestätigt');
    await shot(phone, '44-handy-mitglied-bestaetigung');
    console.log('✓ Handy: Mitgliederbestellung M-001 trotz abgeschalteter Handybestellung');

    // Normaler Gast am Handy: kein Bestellen, aber Code-Eingabe
    const g = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage(); watch(g, 'gast');
    await g.goto(`${base}/m`);
    await g.waitForSelector('text=Code eingeben');
    await g.waitForSelector('text=Die Handybestellung ist gerade nicht aktiv');
    await g.click('text=Code eingeben');
    await g.fill('#memberCode', 'FALS-CH12'); await g.click('text=Code prüfen');
    await g.waitForSelector('.sheet .banner-danger');
    console.log('✓ Gast: falscher Code abgelehnt');

    // Kiosk-Bestellung eines normalen Gastes, dann Bar: Mitglied oben
    const kiosk = await (await browser.newContext({ viewport: { width: 1180, height: 820 } })).newPage(); watch(kiosk, 'kiosk');
    await kiosk.goto(`${base}/kiosk`);
    await kiosk.click('text=Zur Getränkekarte').catch(() => {});
    await kiosk.click('.drink >> nth=1'); await kiosk.click('text=Diesen Drink wählen'); await kiosk.click('button:has-text("Drink bestellen")');
    await kiosk.waitForSelector('.confirm .number');
    // zweite Mitgliederbestellung von Ben über die Code-Eingabe
    const ben = (await app.repo.listMembers()).find((m) => m.name === 'Ben Muster').code;
    await g.fill('#memberCode', ben.toLowerCase()); await g.click('text=Code prüfen');
    await g.waitForSelector('.member-banner');
    await g.click('.drink >> nth=2'); await g.click('text=Diesen Drink wählen'); await g.click('button:has-text("Drink bestellen")');
    await g.waitForSelector('.confirm .number');
    assert.equal((await g.textContent('.confirm .number')).trim(), 'M-002');
    const bar = await staffCtx.newPage(); watch(bar, 'bar');
    await bar.goto(`${base}/bar?view=prep`);
    await bar.waitForSelector('.order.is-member');
    const nums = await bar.$$eval('.order .num', (els) => els.map((e) => e.textContent.trim()));
    assert.deepEqual(nums, ['M-001', 'M-002', 'A-001']);
    await shot(bar, '45-bar-mitglieder-oben');
    assert.equal(await bar.locator('.order.is-member >> nth=0 >> .order-line').count(), 2);
    console.log('✓ Bar: Reihenfolge', nums.join(', '));
    await bar.click('#manualBtn'); await bar.waitForSelector('#manualForm input[name=member]');
    await bar.locator('#manualForm').screenshot({ path: path.join(shots, '46-bar-theke-mitglied.png') });

    await admin.click('nav >> text=Veranstaltungen'); 
    await admin.click('nav >> text=Mitglieder');
    await admin.waitForSelector('.members-table');
    assert.deepEqual(errors, []);
    console.log('✓ keine Browserfehler');
  } finally { await browser.close(); app.closeStreams(); app.server.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
