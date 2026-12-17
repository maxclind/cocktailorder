'use strict';
// Browser-Durchlauf Terminal-Hilfe (1.26.0): Zugangsdaten in der Administration hinterlegen, an der Bar
// „🛠 Terminal“ → Störung Schritt für Schritt mit WLAN-Passwort, Kopplung verloren → neu koppeln als Ersatz.
//   node test/e2e.terminalhilfe.browser.js [screenshot-ordner]

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-e2e-th-'));
  const config = loadConfig({ argv: [], env: { SUMUP_API_URL: `http://127.0.0.1:${fake.server.address().port}`, SUMUP_API_KEY: 'sup_sk_test', SUMUP_MERCHANT_CODE: 'MTEST1' }, overrides: { data: dir, port: 0 } });
  config.adminPassword = 'messe-admin-2026';
  config.barPassword = 'messe-bar-2026';
  const app = await createApp({ config, log: () => {} });
  const ev = await require('../server/seed').seedDemoEvent(app.repo);
  ev.settings.features.paid = true;
  ev.settings.payment = { mode: 'sumup_cloud', timing: 'at_pickup', readers: [{ id: 'rdr_alt', name: 'Solo Theke', stationId: null, sellerOrgId: null }] };
  ev.status = 'draft';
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
  const shot = (page, name) => page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: false });
  const step = (s) => console.log(`✓ ${s}`);

  try {
    // Administration: Zugangsdaten hinterlegen
    const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const admin = await adminCtx.newPage();
    watch(admin, 'admin');
    await admin.goto(`${base}/admin`);
    await admin.waitForURL(/\/login/);
    await admin.fill('#password', 'messe-admin-2026');
    await admin.click('button:has-text("Anmelden")');
    await admin.waitForURL(/\/admin/);
    await admin.click('nav >> text=🔑 Zugangsdaten');
    await admin.waitForSelector('text=Noch nichts hinterlegt.');
    await admin.click('button:has-text("+ WLAN")');
    await admin.fill('[data-zg="0"][data-field="label"]', 'Stand-WLAN');
    await admin.fill('[data-zg="0"][data-field="user"]', 'Thekenwerk');
    await admin.fill('[data-zg="0"][data-field="secret"]', 'Limette-2026');
    await admin.fill('[data-zg="0"][data-field="note"]', 'Router liegt im Koffer');
    assert.equal(await admin.getAttribute('[data-zg="0"][data-field="secret"]', 'type'), 'password', 'Passwort verdeckt');
    await admin.click('button:has-text("+ PIN / Code")');
    await admin.fill('[data-zg="1"][data-field="label"]', 'Solo Theke');
    await admin.fill('[data-zg="1"][data-field="secret"]', '4711');
    await admin.click('button:has-text("+ SumUp-Anmeldung")');
    await admin.fill('[data-zg="2"][data-field="label"]', 'SumUp Stand');
    await admin.fill('[data-zg="2"][data-field="user"]', 'kasse@example.org');
    await admin.fill('[data-zg="2"][data-field="secret"]', 'nur-fuer-admin');
    assert.equal(await admin.isChecked('[data-zg="2"][data-field="bar"]'), false, 'SumUp-Anmeldung zuerst nicht für die Bar');
    await admin.click('button:has-text("+ WLAN")');
    await admin.fill('[data-zg="3"][data-field="ort"]', 'Vereinsheim');
    await admin.fill('[data-zg="3"][data-field="label"]', 'WLAN Vereinsheim');
    await admin.fill('[data-zg="3"][data-field="secret"]', 'Vereinsheim-99');
    await admin.click('[data-zgshow="3"]');
    assert.equal(await admin.getAttribute('[data-zg="3"][data-field="secret"]', 'type'), 'text');
    await admin.click('button:has-text("Zugangsdaten speichern")');
    await admin.waitForSelector('text=Zugangsdaten gespeichert.');
    await shot(admin, '160-admin-zugangsdaten');
    step('Admin: Zugangsdaten gespeichert');

    // Grunddaten: Ort „Messe“ (dort gibt es kein WLAN mit Ort), dann Öffnen mit Rückfrage
    await admin.click('nav >> text=Grunddaten & Einstieg');
    await admin.fill('[data-bind="settings.zugangOrt"]', 'Messe');
    await admin.click('#save');
    await admin.waitForSelector('#savebar.hidden, .savebar.hidden', { state: 'attached' }).catch(() => {});
    await admin.waitForTimeout(500);
    await admin.click('nav >> text=Übersicht & Öffnen');
    await admin.waitForSelector('text=🔑 Zugangsdaten am Stand');
    assert.equal(await admin.locator('section:has-text("Zugangsdaten am Stand") >> text=WLAN Vereinsheim').count(), 0, 'anderer Ort ausgeblendet');
    await admin.click('[data-act="open"]');
    await admin.waitForSelector('#zgConfirm >> text=Stimmen die Zugangsdaten noch?');
    await admin.waitForSelector('#zgConfirm >> text=Stand-WLAN');
    await shot(admin, '164-admin-zugangsdaten-pruefen');
    await admin.click('#zgConfirm button:has-text("Stimmt so, öffnen")');
    await admin.waitForSelector('text=Veranstaltung beenden');
    step('Admin: Ort gewählt, Rückfrage beim Öffnen');

    // Bar: Terminal offline → Hilfe
    fake.st.offline = true;
    const barCtx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true });
    const bar = await barCtx.newPage();
    watch(bar, 'bar');
    await bar.goto(`${base}/bar`);
    await bar.waitForURL(/\/login/);
    await bar.fill('#password', 'messe-bar-2026');
    await bar.click('button:has-text("Anmelden")');
    await bar.waitForURL(/\/bar/);
    await bar.waitForSelector('#terminalHelpBtn:not(.hidden)');
    await bar.click('#terminalHelpBtn');
    await bar.waitForSelector('.th-sheet >> text=Solo Theke');
    await bar.waitForSelector('.th-reader >> text=offline');
    await bar.waitForSelector('text=Server erreicht SumUp');
    await shot(bar, '161-bar-terminalhilfe-start');
    await bar.click('button:has-text("Terminal geht nicht")');
    await bar.waitForSelector('text=Ist das Terminal an und geladen?');
    await bar.click('button:has-text("Hat nicht geholfen, weiter")');
    await bar.waitForSelector('text=Hat das Terminal Internet?');
    await bar.waitForSelector('.th-zugang >> text=Thekenwerk');
    assert.equal(await bar.locator('.th-secret').first().textContent(), '••••••••');
    await bar.click('.th-zugang button:has-text("Zeigen")');
    await bar.waitForSelector('.th-secret >> text=Limette-2026');
    await bar.waitForSelector('text=Router liegt im Koffer');
    await shot(bar, '162-bar-terminalhilfe-wlan');
    step('Bar: Störung, Schritt WLAN mit Passwort');
    await bar.click('button:has-text("Hat nicht geholfen, weiter")');
    await bar.click('button:has-text("Hat nicht geholfen, weiter")');
    await bar.waitForSelector('text=Terminal neu starten');
    await bar.waitForSelector('.th-zugang >> text=Solo Theke');
    assert.equal(await bar.locator('text=nur-fuer-admin').count(), 0);
    assert.equal(await bar.locator('.th-zugang >> text=SumUp Stand').count(), 0, 'SumUp-Anmeldung nicht an der Bar');
    await bar.click('button:has-text("Hat nicht geholfen, weiter")');
    await bar.waitForSelector('text=Ist das Terminal noch gekoppelt?');
    await bar.click('button:has-text("Jetzt neu koppeln")');
    await bar.click('button:has-text("Erledigt, weiter")');
    await bar.click('button:has-text("Erledigt, weiter")');
    await bar.waitForSelector('text=Code am Terminal holen und hier eintippen');
    await bar.fill('#thPair [name="code"]', 'falsch1');
    await bar.click('#thPair button:has-text("Koppeln")');
    await bar.waitForSelector('.th-pair .banner-danger');
    await bar.selectOption('#thPair [name="replaceId"]', 'rdr_alt');
    await bar.fill('#thPair [name="code"]', 'abc123');
    fake.st.offline = false;
    await bar.click('#thPair button:has-text("Koppeln")');
    await bar.waitForSelector('text=ist neu gekoppelt');
    await bar.waitForSelector('.th-reader >> text=online');
    await shot(bar, '163-bar-terminalhilfe-gekoppelt');
    const saved = await app.repo.getEvent(ev.id);
    assert.deepEqual(saved.settings.payment.readers.map((r) => [r.id, r.name]), [['rdr_1', 'Solo Theke']]);
    step('Bar: als Ersatz neu gekoppelt, online');
    await bar.click('.th-sheet button[aria-label="Schließen"]');
    await bar.waitForSelector('.th-sheet', { state: 'detached' });

    // Administration: Hilfe öffnet sich aus den Kartenterminals und zeigt auch die SumUp-Anmeldung
    await admin.click('nav >> text=Drinks & Kategorien');
    await admin.click('button:has-text("Geführte Terminal-Hilfe")');
    await admin.click('.th-sheet button:has-text("Zugangsdaten zeigen")');
    await admin.waitForSelector('.th-zugang >> text=SumUp Stand');
    step('Admin: Hilfe mit allen Zugangsdaten');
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
