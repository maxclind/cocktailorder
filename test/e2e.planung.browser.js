'use strict';
// Browser-Durchlauf Planung als eigenes Programm (1.18.0, Variante B):
// Planung: Zutatenpreis, Rezept mit Kalkulation, Exportdatei einer Veranstaltung einlesen, Paket herunterladen.
// Veranstaltung (Entwurf): Paket importieren mit Vorschau, übernehmen; zweiter Import ändert nichts;
// eröffnete Veranstaltung: kein Import.
//   node test/e2e.planung.browser.js [screenshot-ordner]

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createApp } = require('../server/app');
const { loadConfig } = require('../server/config');
const { createPlanungApp } = require('../planung/server/app');

let playwright;
try { playwright = require('playwright'); } catch { playwright = require(process.env.PLAYWRIGHT_PATH || 'playwright'); }

(async () => {
  const shots = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'cb-shots'));
  fs.mkdirSync(shots, { recursive: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-e2e-k-'));
  const config = loadConfig({ argv: [], env: {}, overrides: { data: path.join(dir, 'veranstaltung'), port: 0 } });
  config.adminPassword = 'messe-admin-2026';
  config.barPassword = 'messe-bar-2026';
  const app = await createApp({ config, log: () => {} });
  const ev = await require('../server/seed').seedDemoEvent(app.repo);
  ev.settings.features = { ...(ev.settings.features || {}), paid: true };
  ev.settings.payment = { mode: 'manual', timing: 'at_pickup', readers: [] };
  await app.repo.saveEvent(ev);
  await app.repo.setActiveEventId(ev.id);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  // Im Betrieb laufen beide nie gleichzeitig (Sperre in den Startpunkten); der Test startet sie direkt.
  const planung = createPlanungApp({ dataDir: path.join(dir, 'planung') });
  await new Promise((r) => planung.server.listen(0, '127.0.0.1', r));
  const planBase = `http://127.0.0.1:${planung.server.address().port}`;
  const browser = await playwright.chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const errors = [];
  const shot = (page, name) => page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: false });
  const step = (s) => console.log(`✓ ${s}`);
  const watch = (page) => {
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => d.accept());
    return page;
  };

  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
    const admin = watch(await ctx.newPage());
    await admin.goto(`${base}/login?next=/admin`);
    await admin.fill('input[type=password]', 'messe-admin-2026');
    await admin.press('input[type=password]', 'Enter');
    await admin.waitForSelector('nav');
    assert.equal(await admin.locator('a[href="/planung"]').count(), 0, 'Administration verlinkt keine Planung');
    assert.equal((await (await fetch(`${base}/planung`)).status), 404);

    // Exportdatei der Veranstaltung holen (wie „Veranstaltung exportieren“)
    const exportFile = await admin.evaluate(async (id) => (await fetch(`/api/admin/events/${id}/export.json`)).text(), ev.id);
    assert.ok(JSON.parse(exportFile).event.drinks.length > 0);

    // Planung: eigenes Programm
    const plan = watch(await ctx.newPage());
    await plan.goto(planBase);
    await plan.waitForSelector('h2:has-text("Planung")');
    await plan.click('[data-act="ingredient-add"]');
    const row = plan.locator('[data-ingrows] tr').last();
    await row.locator('[name=i_name]').fill('Weißer Rum');
    await row.locator('[name=i_pack]').fill('700');
    await row.locator('[name=i_price]').fill('14,00');
    await plan.click('#ingredientForm button:has-text("Zutatenpreise speichern")');
    await plan.waitForSelector('[data-ingrows] td:has-text("0,20")');
    step('Zutatenpreis gespeichert (je 10 ml 0,20 €)');

    await plan.click('[data-act="catalog-new"]');
    const form = plan.locator('form[data-productform="new"]');
    await form.locator('[name=name]').fill('Mojito');
    await form.locator('[name=categoryName]').fill('Cocktails');
    await form.locator('[name=shortDescription]').fill('Rum, Limette, Minze');
    await form.locator('[name=ingredients]').fill('Rum\nLimette\nMinze');
    await form.locator('[name=volume]').fill('0,3 l');
    await form.locator('[data-act="catalog-add-ritem"]').click();
    await form.locator('[name=ri_name]').last().fill('Weißer Rum');
    await form.locator('[name=ri_ml]').last().fill('40');
    await form.locator('[name=extraCostCents]').fill('0,90');
    await form.locator('[name=priceCents]').fill('6,00');
    await form.locator('[name=targetCostPercent]').fill('25');
    await form.locator('[data-calcbox]:has-text("Deckungsbeitrag je Stück")').waitFor();
    const calcText = await form.locator('[data-calcbox]').innerText();
    assert.match(calcText, /Wareneinsatz je Stück\s+1,70\s€/);
    assert.match(calcText, /Deckungsbeitrag je Stück\s+3,26\s€/);
    assert.match(calcText, /Preisvorschlag aus Zielquote\s+8,10\s€/);
    await form.locator('[data-calcbox]').scrollIntoViewIfNeeded();
    await shot(plan, '130-planung-kalkulation');
    await form.locator('button:has-text("Rezept speichern")').click();
    await plan.waitForSelector('.list-item h3:has-text("Mojito")');
    step('Rezept mit Kalkulation im Planungsprogramm: Wareneinsatz 1,70 €, DB 3,26 €, Vorschlag 8,10 €');

    // Exportdatei der Veranstaltung einlesen: Rezepte für die vorhandenen Artikel
    await plan.setInputFiles('#eventFile', { name: 'veranstaltung.json', mimeType: 'application/json', buffer: Buffer.from(exportFile) });
    await plan.waitForSelector('.toast:has-text("angelegt")');
    const firstSeed = JSON.parse(exportFile).event.drinks[0].name;
    await plan.waitForSelector(`.list-item h3:has-text("${firstSeed}")`);
    step(`Exportdatei eingelesen, Rezepte für die Artikel der Veranstaltung angelegt (z. B. „${firstSeed}“)`);

    // Rezept aus der Veranstaltung ändern, Paket mit zwei Rezepten herunterladen
    await plan.click(`.list-item:has(h3:text-is("${firstSeed}")) [data-catalogedit]`);
    await plan.locator('form[data-productform] [name=shortDescription]').fill('Neue Beschreibung aus der Planung');
    await plan.locator('form[data-productform] [name=purchaseCents]').fill('1,10');
    await plan.click('form[data-productform] button:has-text("Rezept speichern")');
    await plan.waitForSelector('.toast:has-text("Rezept gespeichert")');
    await plan.check('.list-item:has(h3:text-is("Mojito")) [data-pick]');
    await plan.check(`.list-item:has(h3:text-is("${firstSeed}")) [data-pick]`);
    await plan.fill('#paketEvent', 'Messe Mai');
    await plan.locator('#paketEvent').dispatchEvent('change');
    await plan.waitForSelector('button:has-text("Paket mit 2 Rezepten herunterladen")');
    await plan.evaluate(() => window.scrollTo(0, 0));
    await shot(plan, '131-planung-paket');
    const [dl] = await Promise.all([plan.waitForEvent('download'), plan.click('[data-act="paket-download"]')]);
    assert.match(dl.suggestedFilename(), /^veranstaltungspaket-messe-mai-\d{4}-\d{2}-\d{2}\.json$/);
    const paketPath = path.join(dir, dl.suggestedFilename());
    await dl.saveAs(paketPath);
    const paket = JSON.parse(fs.readFileSync(paketPath, 'utf8'));
    assert.equal(paket.typ, 'veranstaltungspaket');
    assert.equal(paket.artikel.length, 2);
    step('Veranstaltungspaket mit 2 Rezepten heruntergeladen');

    // Veranstaltung (Entwurf): importieren mit Vorschau
    await admin.click('nav >> text=Drinks & Kategorien');
    await admin.waitForSelector('text=Veranstaltungspaket importieren');
    await admin.setInputFiles('#planPaketFile', paketPath);
    await admin.waitForSelector('text=Vorschau · Paket für „Messe Mai“');
    const preview = await admin.locator('section:has-text("Vorschau")').first().innerText();
    assert.match(preview, /Neu[\s\S]*Mojito/);
    assert.match(preview, new RegExp(`Geändert[\\s\\S]*${firstSeed}: [^\\n]*Kurzbeschreibung`));
    assert.match(preview, /Wareneinsatz/);
    await shot(admin, '132-veranstaltung-paket-vorschau');
    await admin.click('[data-act="plan-paket-apply"]');
    await admin.waitForSelector('.toast:has-text("Übernommen: 1 neu, 1 geändert")');
    let saved = await app.repo.getEvent(ev.id);
    const mojito = saved.drinks.find((d) => d.name === 'Mojito');
    assert.deepEqual([mojito.status, mojito.costCents, mojito.priceCents], ['hidden', 170, 600]);
    const seedItem = saved.drinks.find((d) => d.name === firstSeed);
    const before = JSON.parse(exportFile).event.drinks[0];
    assert.deepEqual([seedItem.shortDescription, seedItem.costCents, seedItem.priceCents, seedItem.status], ['Neue Beschreibung aus der Planung', 110, before.priceCents, before.status]);
    assert.match(seedItem.catalogId, /^prd_/);
    await admin.click('.list-item:has(h3:has-text("Mojito")) [data-drinkopen]');
    await admin.locator('[data-drinkcalc]').first().scrollIntoViewIfNeeded();
    assert.match(await admin.locator('.list-item:has(h3:has-text("Mojito")) [data-drinkcalc]').innerText(), /Wareneinsatz je Stück\s+1,70\s€ \(aus der Planung\)/);
    await shot(admin, '133-artikel-aus-paket');
    step('Import im Entwurf: Mojito neu (ausgeblendet, 1,70 €), vorhandener Artikel über seine Kennung aktualisiert, Preis und Sichtbarkeit unverändert');

    // Dasselbe Paket noch einmal: nichts zu tun
    await admin.setInputFiles('#planPaketFile', paketPath);
    await admin.waitForSelector('text=Dieses Paket wurde schon importiert');
    assert.equal(await admin.locator('[data-act="plan-paket-apply"]').count(), 0);
    await admin.click('[data-act="plan-paket-cancel"]');
    step('Zweiter Import desselben Pakets ändert nichts');

    // Eröffnet: kein Import mehr
    saved = await app.repo.getEvent(ev.id);
    saved.status = 'open';
    await app.repo.saveEvent(saved);
    await admin.reload();
    await admin.waitForSelector('nav');
    await admin.click('nav >> text=Drinks & Kategorien');
    await admin.waitForSelector('text=nur importieren, solange die Veranstaltung ein Entwurf ist');
    assert.equal(await admin.locator('#planPaketFile').count(), 0);
    step('Eröffnete Veranstaltung: kein Import');

    assert.deepEqual(errors, []);
    step('keine Browserfehler');
  } finally {
    await browser.close(); app.closeStreams(); app.server.close(); planung.server.close(); planung.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exit(1); });
