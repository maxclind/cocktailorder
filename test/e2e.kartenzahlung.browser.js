'use strict';
// Browser-Durchlauf „Nur Kartenzahlung“: Hinweise und Preis mit Menge am iPad, an der Bar
// „Karte bezahlt“ statt Bargeld, Storno einer bezahlten Bestellung nur mit Grund, Erstattung mit Grund.
//   node test/e2e.kartenzahlung.browser.js [screenshot-ordner]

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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-e2e-k-'));
  const config = loadConfig({ argv: [], env: {}, overrides: { data: dir, port: 0 } });
  config.adminPassword = 'messe-admin-2026';
  config.barPassword = 'messe-bar-2026';
  const app = await createApp({ config, log: () => {} });
  const ev = await require('../server/seed').seedDemoEvent(app.repo);
  const seller = ev.organizations[0];
  ev.settings.features = { ...(ev.settings.features || {}), paid: true };
  ev.settings.payment = { mode: 'manual', timing: 'at_pickup', readers: [] };
  ev.categories.push({ id: 'cat_snacks', name: 'Snacks' });
  ev.drinks.push({ ...D.emptyDrink(), id: 'snk', name: 'Laugenbrezel', kind: 'snack', status: 'published', categoryId: 'cat_snacks', shortDescription: 'Frisch vom Bäcker', ingredients: ['Weizenmehl', 'Salz'], priceCents: 250, vatRate: 7, volume: '1 Stück', sellerOrgId: seller.id });
  ev.drinks.push({ ...D.emptyDrink(), id: 'food1', name: 'Gemüsewrap', kind: 'food', status: 'published', categoryId: 'cat_snacks', shortDescription: 'Mit Hummus', ingredients: ['Weizen', 'Kichererbsen'], allergenCodes: ['gluten', 'sesame'], priceCents: 550, vatRate: 7, volume: '1 Stück', sellerOrgId: seller.id });
  ev.drinks.push({ ...D.emptyDrink(), id: 'merch1', name: 'Stand-Shirt', kind: 'merch', status: 'published', categoryId: 'cat_snacks', shortDescription: 'Bio-Baumwolle', ingredients: [], priceCents: 1500, vatRate: 19, volume: '1 Stück', sellerOrgId: seller.id });
  const mule = ev.drinks.find((d) => d.name === 'Netzwerk-Mule');
  Object.assign(mule, { priceCents: 450, vatRate: 19, volume: '0,3 l', sellerOrgId: seller.id, sponsorOrgIds: [] });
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
    const kioskCtx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true });
    const kiosk = await kioskCtx.newPage();
    watch(kiosk, 'kiosk');
    await kiosk.goto(`${base}/kiosk`);
    await kiosk.click('[data-act="menu"]');
    await kiosk.waitForSelector('.pay-note >> text=nur mit Karte oder Handy, kein Bargeld');
    await kiosk.waitForSelector('.age-note >> text=nur ab 18 Jahren');
    await kiosk.waitForSelector('.drink:has-text("Netzwerk-Mule") .drink-price >> text=0,3 l');
    await kiosk.waitForSelector('.drink:has-text("Gemüsewrap") >> text=Allergene: Glutenhaltiges Getreide, Sesam');
    await kiosk.waitForSelector('.drink:has-text("Stand-Shirt") >> text=🎁');
    assert.equal(await kiosk.locator('.drink:has-text("Stand-Shirt") >> text=Zutaten').count(), 0);
    await shot(kiosk, '80-ipad-nur-karte-hinweise');
    await kiosk.click('nav.cats >> text=Snacks');
    await shot(kiosk, '84-ipad-speise-fanartikel');
    await kiosk.click('nav.cats >> text=Alle');
    step('iPad: Hinweise Kartenzahlung und Jugendschutz, Preis mit Menge');
    await kiosk.click('.drink:has-text("Netzwerk-Mule")');
    await kiosk.waitForSelector('.sheet >> text=nur ab 18 Jahren');
    await kiosk.waitForSelector('.sheet .drink-price >> text=4,50');
    await kiosk.click('.sheet [data-act="choose"]');
    await kiosk.waitForSelector('.sheet >> text=an der Theke am Kartenterminal');
    await shot(kiosk, '80b-ipad-zusammenfassung-preis');
    await kiosk.click('.sheet button[type="submit"]');
    await kiosk.waitForSelector('.number');
    step('iPad: Mule bestellt');

    const staffCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const bar = await staffCtx.newPage();
    watch(bar, 'bar');
    await bar.goto(`${base}/login`);
    await bar.fill('#password', 'messe-bar-2026');
    await bar.click('button:has-text("Anmelden")');
    await bar.waitForURL(/\/bar/);
    await bar.waitForSelector('.order >> text=Netzwerk-Mule');
    await bar.waitForSelector('.order .pill-age >> text=ab 18');
    await bar.waitForSelector('.order >> text=Nur Kartenzahlung, kein Bargeld annehmen');
    assert.equal(await bar.locator('text=Bar bezahlt').count(), 0);
    await shot(bar, '81-bar-karte-bezahlt-knopf');
    await bar.click('[data-pay="paid"]');
    await bar.waitForSelector('.pay-row >> text=bezahlt');
    await bar.waitForSelector('.pay-row >> text=Karte, anderes Gerät');
    step('Bar: Karte bezahlt, ab-18-Marke, kein Bargeld-Knopf');

    // Storno einer bezahlten Bestellung braucht einen Grund
    await bar.click('[data-do="cancel-ask"]');
    await bar.waitForSelector('[data-cancel-reason]');
    await bar.click('[data-do="cancel"]');
    await bar.waitForSelector('text=Bitte einen Grund für das Storno angeben');
    assert.equal((await app.repo.listOrders({ eventId: ev.id }))[0].status !== 'cancelled', true);
    step('Bar: Storno ohne Grund abgelehnt');

    // Erstattung mit Grund
    await bar.click('[data-do="refund-ask"]');
    await bar.fill('[data-refund-reason]', 'Gast hatte doppelt bezahlt');
    await shot(bar, '82-bar-erstattung');
    await bar.click('[data-do="refund"]');
    await bar.waitForSelector('.pay-row >> text=erstattet');
    const [o] = await app.repo.listOrders({ eventId: ev.id });
    assert.equal(o.payment.status, 'refunded');
    assert.equal(o.payment.refundReason, 'Gast hatte doppelt bezahlt');
    step('Bar: Erstattung mit Grund gespeichert');

    // Administration: Umsatz-Export sichtbar
    const adm = await staffCtx.newPage();
    watch(adm, 'admin');
    await adm.goto(`${base}/login`);
    await adm.fill('#password', 'messe-admin-2026');
    await adm.click('button:has-text("Anmelden")');
    await adm.goto(`${base}/admin`);
    await adm.click('nav >> text=Auswertung & Export');
    await adm.waitForSelector('text=Umsätze je Position (Buchhaltung)');
    await shot(adm, '83-admin-umsatz-export');
    step('Admin: Umsatz-Export angeboten');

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
    fs.rmSync(dir, { recursive: true, force: true });
    setTimeout(() => process.exit(process.exitCode || 0), 200);
  }
})();
