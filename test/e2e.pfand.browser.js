'use strict';
// Browser-Durchlauf Pfand, Beleg und Barcode-Scanner (1.16.0): Pfand auf der Karte am iPad,
// Bestellung per Scanfeld an der Bar finden, Pfand zurück, Beleg-QR, Thekenbestellung per Barcode,
// Belegseite, DATEV-Bereich in der Administration.
//   node test/e2e.pfand.browser.js [screenshot-ordner]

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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-e2e-p-'));
  const config = loadConfig({ argv: [], env: {}, overrides: { data: dir, port: 0 } });
  config.adminPassword = 'messe-admin-2026';
  config.barPassword = 'messe-bar-2026';
  const app = await createApp({ config, log: () => {} });
  const ev = await require('../server/seed').seedDemoEvent(app.repo);
  const seller = ev.organizations[0];
  seller.address = 'Musterweg 1\n12345 Musterstadt';
  seller.taxId = 'DE123456789';
  ev.settings.features = { ...(ev.settings.features || {}), paid: true };
  ev.settings.payment = { mode: 'manual', timing: 'at_pickup', readers: [] };
  ev.categories.push({ id: 'cat_fan', name: 'Fanartikel' });
  ev.drinks.push({ ...D.emptyDrink(), id: 'merch1', name: 'Stand-Shirt', kind: 'merch', status: 'published', categoryId: 'cat_fan', shortDescription: 'Bio-Baumwolle', priceCents: 1500, vatRate: 19, volume: '1 Stück', sellerOrgId: seller.id, barcode: '4006381333931' });
  const mule = ev.drinks.find((d) => d.name === 'Netzwerk-Mule');
  Object.assign(mule, { depositCents: 200, vatRate: 19, sellerOrgId: seller.id });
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
    const kiosk = await (await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true })).newPage();
    watch(kiosk, 'kiosk');
    await kiosk.goto(`${base}/kiosk`);
    await kiosk.click('[data-act="menu"]');
    await kiosk.waitForSelector('.drink:has-text("Netzwerk-Mule") .drink-price >> text=2,00 € Pfand');
    await kiosk.click('.drink:has-text("Netzwerk-Mule")');
    await kiosk.click('.sheet [data-act="choose"]');
    await kiosk.waitForSelector('.cart-total >> text=2,00 € Pfand');
    await kiosk.click('.sheet button[type="submit"]');
    await kiosk.waitForSelector('.number');
    const num = (await kiosk.textContent('.number')).trim();
    step(`iPad: gesponserter Drink mit Pfand bestellt (${num})`);

    const barCtx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const bar = await barCtx.newPage();
    watch(bar, 'bar');
    await bar.goto(`${base}/login?next=/bar`);
    await bar.fill('input[type=password]', 'messe-bar-2026');
    await bar.press('input[type=password]', 'Enter');
    await bar.waitForSelector(`.order:has-text("${num}") >> text=inkl. Pfand`);
    // Abholbereit, aber noch nicht bezahlt: „Ausgegeben“ gesperrt (1.16.4)
    const oid = (await app.repo.listOrders({ eventId: ev.id })).find((x) => x.number === num).id;
    await bar.evaluate((id) => fetch(`/api/bar/orders/${id}/status`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'ready' }) }), oid);
    await bar.click('#tabs [data-tab="all"]');
    await bar.waitForSelector(`.order:has-text("${num}") >> text=Erst bezahlen lassen`);
    assert.equal(await bar.isDisabled(`.order:has-text("${num}") button:has-text("Ausgegeben")`), true);
    step('Bar: Ausgegeben gesperrt, solange nicht bezahlt');
    await bar.click(`.order:has-text("${num}") >> [data-pay=paid]`);
    await bar.waitForSelector(`.order:has-text("${num}") [data-do="picked_up"]`);
    await bar.waitForSelector(`.order:has-text("${num}") >> text=Pfand zurück (1 offen)`);
    step('Bar: Pfand an der Bestellung, Karte bezahlt');

    // Scanfeld: Bestellnummer eintippen
    await bar.fill('#scan', num);
    await bar.press('#scan', 'Enter');
    await bar.waitForSelector('#orderSheet >> text=Pfand: 1 Stück');
    await shot(bar, '100-bar-pfand-zurueck');
    await bar.click('#orderSheet [data-depret=external]');
    // Rückgabe-Modus: Fenster schließt von selbst, Scanfeld ist wieder bereit
    await bar.waitForSelector('#orderSheet', { state: 'detached' });
    assert.equal(await bar.evaluate(() => document.activeElement.id), 'scan');
    await bar.keyboard.type(num);
    await bar.keyboard.press('Enter');
    await bar.waitForSelector('#orderSheet >> text=vollständig zurückgegeben');
    await bar.click('#orderSheet [data-receiptqr]');
    await bar.waitForSelector('#orderSheet img.qr');
    await shot(bar, '101-bar-beleg-qr');
    await bar.click('#orderSheet [data-close]');
    step('Bar: Bestellung per Scanfeld gefunden, Pfand erstattet, Beleg-QR gezeigt');

    // Barcode-Scanner: Artikel öffnet die Thekenbestellung, zweiter Scan legt ihn dazu
    await bar.fill('#scan', '4006381333931');
    await bar.press('#scan', 'Enter');
    await bar.waitForSelector('#manualForm .theke-items >> text=Stand-Shirt');
    await bar.fill('[data-scan-theke]', '4006381333931');
    await bar.press('[data-scan-theke]', 'Enter');
    await bar.waitForSelector('#manualForm >> text=Zu zahlen: 30,00 €');
    await shot(bar, '102-bar-theke-scanner');
    await bar.click('#manualForm .btn-primary');
    await bar.waitForSelector('.sheet .num');
    await bar.click('.sheet [data-close]');
    step('Bar: Thekenbestellung mit zwei gescannten Shirts');

    // Belegseite (wie am Gästehandy)
    const orders = await app.repo.listOrders({ eventId: ev.id });
    const o = orders.find((x) => x.number === num);
    const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })).newPage();
    watch(phone, 'beleg');
    await phone.goto(`${base}/beleg/${o.receiptToken}`);
    await phone.waitForSelector(`h1 >> text=Beleg ${num}`);
    await phone.waitForSelector('text=Musterstadt');
    await phone.waitForSelector('text=Pfand zurück');
    await phone.waitForSelector('text=Endbetrag nach Pfandrückgabe');
    await phone.waitForSelector('text=spendiert von');
    await shot(phone, '103-handy-beleg');
    step('Beleg: Verkäufer mit Anschrift, Pfand, Rückgabe, gesponserter Drink');

    // Administration: Felder und DATEV-Bereich
    const admin = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    watch(admin, 'admin');
    await admin.goto(`${base}/login?next=/admin`);
    await admin.fill('input[type=password]', 'messe-admin-2026');
    await admin.press('input[type=password]', 'Enter');
    await admin.waitForSelector('nav');
    await admin.click('nav >> text=Auswertung');
    await admin.click('summary >> text=DATEV-Export');
    await admin.waitForSelector(`text=${seller.name} >> xpath=.. >> text=DATEV-Datei herunterladen`);
    await shot(admin, '104-admin-datev');
    // Ohne Berater-/Mandantennummer: Hinweis statt roher Fehlerseite (1.16.4)
    await admin.click(`text=${seller.name} >> xpath=.. >> text=DATEV-Datei herunterladen`);
    await admin.waitForSelector('.toast >> text=/Berater|Mandant/');
    assert.match(admin.url(), /\/admin/);
    step('Administration: DATEV-Bereich mit Verkäufer');

    assert.deepEqual(errors, []);
    step('keine Browserfehler');
  } finally { await browser.close(); app.closeStreams(); app.server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
})().catch((e) => { console.error(e); process.exit(1); });
