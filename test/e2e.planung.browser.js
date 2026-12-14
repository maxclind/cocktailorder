'use strict';
// Browser-Durchlauf Planung als eigenes Programm (1.18.0, Variante B):
// Planung: CSV-Preisimport, Zutat mit Portion und Quelle, Rezept mit Eis und Kalkulation, Exportdatei einer Veranstaltung einlesen,
// Warenkorb mit Stückzahlen, Paket herunterladen; nach der Veranstaltung Reste zählen und Verbrauch einlesen.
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
    // Preise aus CSV (wie von Claude recherchiert): Vorschau, dann übernehmen
    const csv = 'Zutat;Händler;Gebinde;Einheit;Preis;Link;Datum\nWeißer Rum;Metro;0,7;l;14,00;https://example.org/rum;13.12.2026\nWeißer Rum;Getränkemarkt;1;l;21,00;;13.12.2026\nLimette;Markt;10;Liter-Fehler;2,99;;';
    await plan.setInputFiles('#csvFile', { name: 'preise.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await plan.waitForSelector('text=Vorschau: preise.csv');
    const csvPrev = await plan.locator('section:has-text("Preise aus CSV importieren")').innerText();
    assert.match(csvPrev, /1 neue Zutaten, 2 neue Quellen/);
    assert.match(csvPrev, /Unbekannte Einheit „Liter-Fehler“/);
    await plan.locator('section:has-text("Preise aus CSV importieren")').scrollIntoViewIfNeeded();
    await shot(plan, '140-planung-csv-vorschau');
    await plan.click('[data-act="csv-apply"]');
    await plan.waitForSelector('.list-item:has(h3:text-is("Weißer Rum")) :text("14,00 € je 700 ml (Metro) · 0,20 € je 10 ml")');
    step('CSV-Preisimport: Vorschau mit Fehlerzeile, 2 Quellen übernommen, Metro als Kalkulationspreis (0,20 € je 10 ml)');

    // Neue Zutat mit eigener Portion „Sprühstoß“ und Preis von Hand
    await plan.click('[data-act="ingredient-new"]');
    const ing = plan.locator('form[data-ingform="new"]');
    await ing.locator('[name=name]').fill('Angostura');
    await ing.locator('[data-act="portion-add"]').click();
    await ing.locator('[name=p_name]').fill('Sprühstoß');
    await ing.locator('[name=p_menge]').fill('0,1');
    await ing.locator('[name=handGebinde]').fill('200');
    await ing.locator('[name=handPreis]').fill('12,00');
    await ing.locator('button:has-text("Zutat speichern")').click();
    await plan.waitForSelector('.list-item:has(h3:text-is("Angostura")) :text("Sprühstoß = 0,1 ml")');
    // Quelle hinzufügen und als Kalkulationspreis wählen
    await plan.click('.list-item:has(h3:text-is("Angostura")) [data-ingedit]');
    const ing2 = plan.locator('form[data-ingform]');
    await ing2.locator('[data-act="quelle-add"]').click();
    await ing2.locator('[name=q_haendler]').fill('Bar-Shop');
    await ing2.locator('[name=q_gebinde]').fill('200');
    await ing2.locator('[name=q_preis]').fill('12,00');
    await ing2.locator('[data-quellen] input[type=radio]').check();
    await ing2.locator('[name=ing_zusatz][value=farbstoff]').check();
    await ing2.locator('[data-quellen]').scrollIntoViewIfNeeded();
    await shot(plan, '141-planung-zutat-portion-quelle');
    await ing2.locator('button:has-text("Zutat speichern")').click();
    await plan.waitForSelector('.list-item:has(h3:text-is("Angostura")) :text("(Bar-Shop)")');
    step('Zutat mit Portion „Sprühstoß = 0,1 ml“, Quelle als Kalkulationspreis gewählt');

    // Material: Becher mit Füllmenge, 100 Stück für 10,00 €
    await plan.click('[data-act="material-new"]');
    const mat = plan.locator('form[data-ingform="new-material"]');
    assert.equal(await mat.locator('[name=einheit]').inputValue(), 'stueck');
    await mat.locator('[name=name]').fill('Becher 0,3 l');
    await mat.locator('[name=fuellmengeMl]').fill('300');
    await mat.locator('[name=handGebinde]').fill('100');
    await mat.locator('[name=handPreis]').fill('10,00');
    await mat.locator('button:has-text("Zutat speichern")').click();
    await plan.waitForSelector('.list-item:has(h3:text-is("Becher 0,3 l")) .pill:has-text("Material")');
    step('Material „Becher 0,3 l“ angelegt (0,10 € je Stück, fasst 300 ml)');

    // Eis als Material in g mit Portion „Schaufel“ (2 kg für 3,00 €)
    await plan.click('[data-act="material-new"]');
    const eis = plan.locator('form[data-ingform="new-material"]');
    await eis.locator('[name=name]').fill('Crushed Ice');
    await eis.locator('[name=einheit]').selectOption('g');
    await eis.locator('[data-act="portion-add"]').click();
    await eis.locator('[name=p_name]').fill('Schaufel');
    await eis.locator('[name=p_menge]').fill('180');
    await eis.locator('[name=handGebinde]').fill('2000');
    await eis.locator('[name=handPreis]').fill('3,00');
    await eis.locator('button:has-text("Zutat speichern")').click();
    await plan.waitForSelector('.list-item:has(h3:text-is("Crushed Ice")) :text("Schaufel = 180 g")');
    step('Eis als Material „Crushed Ice“ in g, Schaufel = 180 g');

    await plan.click('[data-act="catalog-new"]');
    const form = plan.locator('form[data-productform="new"]');
    await form.locator('[name=name]').fill('Mojito');
    await form.locator('[name=categoryName]').fill('Cocktails');
    await form.locator('[name=shortDescription]').fill('Rum, Limette, Minze');
    await form.locator('[name=ingredients]').fill('Rum\nLimette\nMinze');
    await form.locator('[name=volume]').fill('0,3 l');
    await form.locator('[data-act="catalog-add-ritem"]').click();
    await form.locator('[name=ri_name]').last().fill('Weißer Rum');
    await form.locator('[name=ri_menge]').last().fill('4');
    await form.locator('[name=ri_einheit]').last().fill('cl');
    await form.locator('[data-act="catalog-add-ritem"]').click();
    await form.locator('[name=ri_name]').last().fill('Angostura');
    await form.locator('[name=ri_menge]').last().fill('2');
    await form.locator('[name=ri_einheit]').last().fill('Sprühstoß');
    await form.locator('[name=gefaess]').selectOption('Becher 0,3 l');
    await form.locator('[name=zubereitung]').selectOption('bauen');
    await form.locator('[name=werkzeug]').fill('Stößel, Barlöffel');
    await form.locator('[name=eisGlas_name]').fill('Crushed Ice');
    await form.locator('[name=eisGlas_menge]').fill('1');
    await form.locator('[name=eisGlas_einheit]').fill('Schaufel');
    await form.locator('[name=extraCostCents]').fill('0,90');
    await form.locator('[name=priceCents]').fill('6,00');
    await form.locator('[name=targetCostPercent]').fill('25');
    await form.locator('[data-calcbox]:has-text("Preisvorschlag aus Zielquote")').waitFor();
    // 4 cl Rum 0,80 € + 2 Sprühstöße Angostura 0,01 € + Eis 180 g 0,27 € + Becher 0,10 € + Verpackung 0,90 € = 2,08 €
    await form.locator('[data-calcbox]:has-text("2,08")').waitFor();
    const calcText = await form.locator('[data-calcbox]').innerText();
    assert.match(calcText, /Wareneinsatz je Stück\s+2,08\s€ \(Rezept \+ 0,10\s€ Gefäß \+ 0,90\s€ Verpackung; darin 0,27\s€ Eis\)/);
    assert.match(calcText, /Deckungsbeitrag je Stück\s+2,88\s€/);
    assert.match(calcText, /Preisvorschlag aus Zielquote\s+9,90\s€/);
    assert.match(calcText, /Hinweise\s+mit Farbstoff/, 'Hinweis der Zutat Angostura');
    assert.doesNotMatch(calcText.split('Für Gäste')[1], /Crushed Ice/, 'Eis nie für Gäste');
    await plan.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
    await form.locator('[name=eisGlas_name]').scrollIntoViewIfNeeded();
    await shot(plan, '142-planung-rezept-eis');
    await form.locator('[data-calcbox]').scrollIntoViewIfNeeded();
    await shot(plan, '130-planung-kalkulation');
    await form.locator('button:has-text("Rezept speichern")').click();
    await plan.waitForSelector('.list-item h3:has-text("Mojito")');
    assert.match(await plan.locator('.list-item:has(h3:text-is("Mojito"))').innerText(), /Wareneinsatz 2,08/);
    step('Rezept mit cl, Sprühstoß, Eis im Glas und Becher: Wareneinsatz 2,08 €, DB 2,88 €, Vorschlag 9,90 €, Hinweis Farbstoff für Gäste');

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
    // Warenkorb: Stückzahlen, Reserve 10 %, Eis-Zuschlag 20 % → ganze Gebinde
    const mojitoId = await plan.locator('.list-item:has(h3:text-is("Mojito")) [data-pick]').getAttribute('data-pick');
    await plan.fill(`[data-stueck="${mojitoId}"]`, '100');
    await plan.waitForSelector('[data-warenkorb] td:text-is("Weißer Rum")');
    const wkText = await plan.locator('[data-warenkorb]').innerText();
    // 100 × 4 cl = 4 l, + 10 % = 4,4 l → 7 Flaschen à 0,7 l; Eis 100 × 180 g = 18 kg, + 20 % + 10 % = 23,76 kg → 12 Säcke à 2 kg
    assert.match(wkText, /Weißer Rum\s+Zutat\s+4 l\s+7 × 700 ml/);
    assert.match(wkText, /Crushed Ice\s+Material\s+21,6 kg\s+12 × 2 kg/);
    assert.match(wkText, /Becher 0,3 l\s+Material\s+100 Stück\s+2 × 100 Stück/);
    assert.match(wkText, /Einkauf gesamt/);
    await plan.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
    await plan.evaluate(() => window.scrollTo(0, 0));
    await shot(plan, '131-planung-paket');
    await plan.locator('[data-warenkorb]').scrollIntoViewIfNeeded();
    await shot(plan, '150-planung-warenkorb');
    step('Warenkorb: 100 Mojito → 7 Flaschen Rum, 12 Säcke Crushed Ice, 2 × 100 Becher');
    const [dl] = await Promise.all([plan.waitForEvent('download'), plan.click('[data-act="paket-download"]')]);
    assert.match(dl.suggestedFilename(), /^veranstaltungspaket-messe-mai-\d{4}-\d{2}-\d{2}\.json$/);
    const paketPath = path.join(dir, dl.suggestedFilename());
    await dl.saveAs(paketPath);
    const paket = JSON.parse(fs.readFileSync(paketPath, 'utf8'));
    assert.equal(paket.typ, 'veranstaltungspaket');
    assert.ok(paket.warenkorb.some((z) => z.name === 'Weißer Rum' && z.menge === 4900), 'Warenkorb im Paket');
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
    assert.deepEqual([mojito.status, mojito.costCents, mojito.priceCents, mojito.recipe.glass, mojito.additiveCodes], ['hidden', 208, 600, 'Becher 0,3 l', ['farbstoff']]);
    assert.match(mojito.recipe.amounts, /Eis im Glas: 1 Schaufel Crushed Ice \(ca\. 180 g\)/);
    assert.match(mojito.recipe.steps, /^Im Glas bauen · Werkzeug: Stößel, Barlöffel\./);
    const seedItem = saved.drinks.find((d) => d.name === firstSeed);
    const before = JSON.parse(exportFile).event.drinks[0];
    assert.deepEqual([seedItem.shortDescription, seedItem.costCents, seedItem.priceCents, seedItem.status], ['Neue Beschreibung aus der Planung', 110, before.priceCents, before.status]);
    assert.match(seedItem.catalogId, /^prd_/);
    await admin.click('.list-item:has(h3:has-text("Mojito")) [data-drinkopen]');
    assert.equal(await admin.locator('.list-item:has(h3:has-text("Mojito")) [data-additive][value=farbstoff]').isChecked(), true, 'Hinweis im Artikel der Veranstaltung angekreuzt');
    await admin.locator('[data-drinkcalc]').first().scrollIntoViewIfNeeded();
    assert.match(await admin.locator('.list-item:has(h3:has-text("Mojito")) [data-drinkcalc]').innerText(), /Wareneinsatz je Stück\s+2,08\s€ \(aus der Planung\)/);
    await shot(admin, '133-artikel-aus-paket');
    step('Import im Entwurf: Mojito neu (ausgeblendet, 2,08 €, Hinweis Farbstoff), vorhandener Artikel über seine Kennung aktualisiert, Preis und Sichtbarkeit unverändert');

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

    // Nach der Veranstaltung: Reste zählen, Verbrauch herunterladen, in der Planung einlesen
    saved = await app.repo.getEvent(ev.id);
    const mojitoArtikel = saved.drinks.find((d) => d.name === 'Mojito');
    await app.repo.insertOrder({ id: 'ord_e2ewk0001', eventId: ev.id, number: 'A-900', seq: 900, status: 'picked_up', channel: 'ipad', createdAt: new Date().toISOString(), lines: [{ itemId: mojitoArtikel.id, name: 'Mojito', kind: 'drink', quantity: 80, sponsors: [] }] });
    saved.status = 'closed';
    await app.repo.saveEvent(saved);
    await admin.reload();
    await admin.waitForSelector('nav');
    await admin.click('nav >> text=Auswertung & Export');
    await admin.waitForSelector('text=🧺 Warenkorb und Restbestand');
    const rumId = paket.warenkorb.find((z) => z.name === 'Weißer Rum').id;
    await admin.fill(`[data-rest="${rumId}"]`, '2,5');
    await admin.click('[data-act="rest-save"]');
    await admin.waitForSelector('.toast:has-text("Zählung gespeichert")');
    assert.match(await admin.locator('tr:has([data-rest="' + rumId + '"])').innerText(), /3,15 l/);
    await admin.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
    await admin.locator('text=🧺 Warenkorb und Restbestand').scrollIntoViewIfNeeded();
    await shot(admin, '151-veranstaltung-restbestand');
    const verbrauch = await admin.evaluate(async (id) => (await fetch(`/api/admin/events/${id}/verbrauch.json`)).text(), ev.id);
    assert.equal(JSON.parse(verbrauch).typ, 'verbrauchsabschluss');
    step('Beendete Veranstaltung: Rest 2,5 Flaschen Rum gezählt → Verbrauch 3,15 l, Verbrauchsdatei heruntergeladen');

    await plan.setInputFiles('#verbrauchFile', { name: 'verbrauch.json', mimeType: 'application/json', buffer: Buffer.from(verbrauch) });
    await plan.waitForSelector('.toast:has-text("eingelesen")');
    const vbText = await plan.locator('section:has-text("Verbrauch aus Veranstaltungen")').innerText();
    // 80 Mojito × 4 cl = 3,2 l laut Verkäufen; gezählt 3,15 l → −50 ml (−1,6 %)
    assert.match(vbText, /Weißer Rum\s+4,9 l\s+1,75 l\s+3,15 l\s+3,2 l\s+-50 ml \(-1,6 %\)/);
    await plan.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
    await plan.locator('section:has-text("Verbrauch aus Veranstaltungen")').scrollIntoViewIfNeeded();
    await shot(plan, '152-planung-verbrauch');
    await plan.evaluate(() => window.scrollTo(0, 0));
    assert.equal(await plan.locator(`[data-stueck="${mojitoId}"]`).inputValue(), '80', 'Vorschlag aus Verkaufszahlen');
    step('Planung: Verbrauch eingelesen, Rum 3,15 l gezählt gegen 3,2 l laut Verkäufen; nächste Stückzahl schlägt 80 vor');

    assert.deepEqual(errors, []);
    step('keine Browserfehler');
  } finally {
    await browser.close(); app.closeStreams(); app.server.close(); planung.server.close(); planung.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exit(1); });
