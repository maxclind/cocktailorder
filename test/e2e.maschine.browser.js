'use strict';
// Browser-Durchlauf Cocktailmaschine (nachgebaut): Admin-Bereich, Wahl am iPad, Warteschlange an der Bar,
// Flaschenwechsel, automatisch abholbereit, Rangliste auf dem Monitor.
//   node test/e2e.maschine.browser.js [screenshot-ordner]

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createApp } = require('../server/app');
const { loadConfig } = require('../server/config');
const M = require('../server/machine');

let playwright;
try { playwright = require('playwright'); } catch { playwright = require(process.env.PLAYWRIGHT_PATH || 'playwright'); }

const GIN = [{ name: 'Gin', amountMl: 40, alcohol: 40, hand: false }, { name: 'Tonic', amountMl: 160, alcohol: 0, hand: false }, { name: 'Gurke', amountMl: 0, alcohol: 0, hand: true }];

(async () => {
  const shots = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'cb-shots'));
  fs.mkdirSync(shots, { recursive: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-e2e-m-'));
  const config = loadConfig({ argv: [], env: { MACHINE_SIM_MS: '2500' }, overrides: { data: dir, port: 0 } });
  config.adminPassword = 'messe-admin-2026';
  config.barPassword = 'messe-bar-2026';
  const app = await createApp({ config, log: () => {} });
  const ev = await require('../server/seed').seedDemoEvent(app.repo);
  ev.drinks.find((d) => d.name === 'Gartenfizz').recipe.items = GIN;
  ev.settings.features.machine = true;
  Object.assign(ev.settings.machine, {
    mode: 'simulator', leaderboard: true,
    sizes: [{ id: 'normal', label: 'Normal', volumeMl: 0 }, { id: 'gross', label: 'Groß', volumeMl: 300 }],
    strengths: [{ id: 'normal', label: 'Normal', factor: 1 }, { id: 'stark', label: 'Stark', factor: 1.5 }],
  });
  ev.ingredientStock = M.normalizeStock([{ name: 'Gin', fullBottles: 2, inMachine: true, machineMl: 100 }, { name: 'Tonic', bottleMl: 1000, fullBottles: 3 }]);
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
    await admin.click('nav >> text=Maschine & Zutaten');
    await admin.waitForSelector('text=Zutatenbestand');
    await admin.waitForSelector('.stock-table >> text=Gin');
    // Fehlende Zutat (Gurke) aus den Rezepten übernehmen, wird sofort gespeichert
    await admin.click('[data-act="stock-add-missing"]');
    await admin.waitForSelector('.stock-table >> text=Gurke');
    // Gurke mit 0 Portionen sperrt den Gartenfizz: Hinweis, dann Portionen eintragen
    await admin.waitForSelector('text=Gerade nicht bestellbar');
    await admin.fill('input[data-stock="Gurke"][data-field="openMl"]', '30');
    await admin.press('input[data-stock="Gurke"][data-field="openMl"]', 'Tab');
    await admin.waitForSelector('text=Gerade nicht bestellbar', { state: 'detached' });
    // Lagerbestand Tonic ändern
    await admin.fill('input[data-stock="Tonic"][data-field="fullBottles"]', '4');
    await admin.press('input[data-stock="Tonic"][data-field="fullBottles"]', 'Tab');
    await admin.waitForSelector('text=Bestand gespeichert.');
    assert.equal((await app.repo.getEvent(ev.id)).ingredientStock.find((s) => s.name === 'Tonic').fullBottles, 4);
    await shot(admin, '40-admin-maschine');
    step('Admin: Maschine & Zutaten, Bestand übernommen und geändert');

    // --- Gäste-iPad: Größe und Stärke wählen
    const kioskCtx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true });
    const kiosk = await kioskCtx.newPage();
    watch(kiosk, 'kiosk');
    await kiosk.goto(`${base}/kiosk`);
    await kiosk.click('text=Zur Getränkekarte');
    await kiosk.click('.drink:has-text("Gartenfizz")');
    await kiosk.waitForSelector('text=Größe');
    await kiosk.click('[data-act="choice"][data-value="gross"]');
    await kiosk.click('[data-act="choice"][data-value="stark"]');
    await shot(kiosk, '41-ipad-auswahl');
    await kiosk.click('[data-act="choose"]');
    await kiosk.waitForSelector('.choice-text:has-text("Groß · Stark")');
    await kiosk.click('button:has-text("Drink bestellen")');
    await kiosk.waitForSelector('.number');
    await kiosk.waitForSelector('.choice-text:has-text("Groß, Stark")');
    await shot(kiosk, '42-ipad-bestaetigung');
    step('iPad: Groß und Stark gewählt und bestellt');

    // --- Bar: Wahl sichtbar, Maschine mixt, Flasche wechseln
    const bar = await staffCtx.newPage();
    watch(bar, 'bar');
    await bar.goto(`${base}/bar?view=prep`);
    await bar.waitForSelector('text=Groß, Stark');
    await bar.waitForSelector('[data-machine-state]');
    await bar.waitForSelector('.machine-panel >> text=Nachgebaute Maschine');
    await bar.waitForSelector('.alert-swap');
    await shot(bar, '43-bar-maschine');
    await bar.click('.alert-swap [data-swap="Gin"]');
    await bar.waitForSelector('text=Gin: neue Flasche in der Maschine.');
    const gin = (await app.repo.getEvent(ev.id)).ingredientStock.find((s) => s.name === 'Gin');
    assert.equal(gin.fullBottles, 1);
    assert.equal(gin.machineMl, 700);
    step('Bar: Wahl, Maschinenstatus und Flaschenwechsel');
    // Maschine fertig → abholbereit
    await bar.click('#tabs [data-tab="pickup"]');
    await bar.waitForSelector('.order.st-ready', { timeout: 15000 });
    await shot(bar, '44-bar-abholbereit');
    step('Bar: Maschine fertig, Bestellung abholbereit');

    // --- Monitor: Rangliste
    const monCtx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
    const mon = await monCtx.newPage();
    watch(mon, 'monitor');
    await mon.goto(`${base}/monitor`);
    await mon.waitForSelector('#board:not(.hidden) >> text=Rangliste');
    await shot(mon, '45-monitor-rangliste');
    step('Monitor: Rangliste sichtbar');

    assert.deepEqual(errors, []);
    console.log('Alles gut.');
  } catch (err) {
    console.error(err);
    console.error(errors);
    process.exitCode = 1;
  } finally {
    await browser.close();
    app.closeStreams && app.closeStreams();
    app.server.close();
    fs.rmSync(dir, { recursive: true, force: true });
    setTimeout(() => process.exit(process.exitCode || 0), 200);
  }
})();
