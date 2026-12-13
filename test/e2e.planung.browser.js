'use strict';
// Browser-Durchlauf Planung (1.18.0): eigene Seite /planung mit Zutatenpreisen und Rezept mit Kalkulation,
// in die Veranstaltung übernehmen, neuen Artikel „auch in die Planung“ speichern, Rezept und Zutatenpreis
// ändern und in der Veranstaltung abgleichen, Schalter aus/an.
//   node test/e2e.planung.browser.js [screenshot-ordner]

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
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
  ev.settings.features = { ...(ev.settings.features || {}), paid: true };
  ev.settings.payment = { mode: 'manual', timing: 'at_pickup', readers: [] };
  await app.repo.saveEvent(ev);
  await app.repo.setActiveEventId(ev.id);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await playwright.chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const errors = [];
  const shot = (page, name) => page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: false });
  const step = (s) => console.log(`✓ ${s}`);

  try {
    const admin = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    admin.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    admin.on('pageerror', (e) => errors.push(e.message));
    admin.on('dialog', (d) => d.accept());
    await admin.goto(`${base}/login?next=/admin`);
    await admin.fill('input[type=password]', 'messe-admin-2026');
    await admin.press('input[type=password]', 'Enter');
    await admin.waitForSelector('nav');

    // Planung: eigene Seite, Zutatenpreise
    const plan = await admin.context().newPage();
    plan.on('pageerror', (e) => errors.push(e.message));
    plan.on('dialog', (d) => d.accept());
    assert.equal(await admin.locator('nav a[href="/planung"]').count(), 1);
    await plan.goto(`${base}/planung`);
    await plan.waitForSelector('h2:has-text("Planung")');
        {
    const admin = plan;
    await admin.click('[data-act="ingredient-add"]');
    const row = admin.locator('[data-ingrows] tr').last();
    await row.locator('[name=i_name]').fill('Weißer Rum');
    await row.locator('[name=i_pack]').fill('700');
    await row.locator('[name=i_price]').fill('14,00');
    await admin.click('#ingredientForm button:has-text("Zutatenpreise speichern")');
    await admin.waitForSelector('[data-ingrows] td:has-text("0,20")');
    step('Zutatenpreis gespeichert (je 10 ml 0,20 €)');

    // Neues Rezept mit Kalkulation
    await admin.click('[data-act="catalog-new"]');
    const form = admin.locator('form[data-productform="new"]');
    await form.locator('[name=name]').fill('Mojito');
    await form.locator('[name=categoryName]').fill('Cocktails');
    await form.locator('[name=shortDescription]').fill('Rum, Limette, Minze');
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
    await form.scrollIntoViewIfNeeded();
    await form.locator('[data-calcbox]').scrollIntoViewIfNeeded();
    await shot(admin, '130-planung-kalkulation');
    // Art wechseln: Steuersatz bleibt gewählt (Vorschlag nur, wenn leer)
    await form.locator('[name=kind]').selectOption('snack');
    assert.equal(await form.locator('[name=vatRate]').inputValue(), '19');
    await form.locator('[name=kind]').selectOption('drink');
    await form.locator('button:has-text("Rezept speichern")').click();
    await admin.waitForSelector('.list-item h3:has-text("Mojito")');
    step('Rezept mit Kalkulation auf eigener Seite: Wareneinsatz 1,70 €, DB 3,26 €, Vorschlag 8,10 €');
    }

    // In die Veranstaltung übernehmen (Administration neu laden, damit sie die Planung kennt)
    await admin.reload();
    await admin.waitForSelector('nav');
    await admin.click(`nav >> text=Drinks & Kategorien`);
    await admin.click('[data-act="catalog-pick"]');
    await admin.check('label:has-text("Mojito") input[data-catalogpick]');
    await admin.click('[data-act="catalog-pick-apply"]');
    await admin.waitForSelector('.list-item h3:has-text("Mojito")');
    await admin.click('.list-item:has(h3:has-text("Mojito")) [data-drinkopen]');
    await admin.waitForSelector('text=Rezept „Mojito“');
    await admin.locator('[data-drinkcalc]').scrollIntoViewIfNeeded();
    const itemCalc = await admin.locator('[data-drinkcalc]').innerText();
    assert.match(itemCalc, /Wareneinsatz je Stück\s+1,70\s€ \(aus der Planung\)/);
    assert.match(itemCalc, /Deckungsbeitrag je Stück\s+3,26\s€/);
    await shot(admin, '131-artikel-aus-planung');
    // Neuer Artikel kommt nach dem Speichern in die Planung
    await admin.click('[data-act="add-drink"]');
    const nd = admin.locator('.list-item').last();
    await nd.locator('[data-bind$=".name"]').first().fill('Hugo');
    assert.equal(await nd.locator('[data-bind$=".catalogSave"]').isChecked(), true);
    await nd.locator('[data-centsbind$=".costCents"]').fill('1,50');
    await admin.click('#save');
    await admin.waitForSelector('text=in der Planung angelegt');
    assert.match((await app.repo.getEvent(ev.id)).drinks.find((d) => d.name === 'Hugo').catalogId, /^prd_/);
    step('Aus der Planung übernommen, neuer Artikel nach dem Speichern in die Planung übernommen');

    // Planung: beide Rezepte; Rezept umbenennen und Rumpreis erhöhen → Veranstaltung sieht „In der Planung geändert“
    await plan.reload();
    await plan.waitForSelector('.list-item h3:has-text("Hugo")');
    assert.match(await plan.locator('.list-item:has(h3:has-text("Hugo"))').innerText(), /Wareneinsatz 1,50/);
    await plan.click('.list-item:has(h3:has-text("Mojito")) [data-catalogedit]');
    await plan.locator('form[data-productform] [name=name]').fill('Mojito Classic');
    await plan.click('form[data-productform] button:has-text("Rezept speichern")');
    await plan.waitForSelector('.list-item h3:has-text("Mojito Classic")');
    await plan.locator('[data-ingrows] [name=i_price]').first().fill('21,00');
    await plan.click('#ingredientForm button:has-text("Zutatenpreise speichern")');
    await plan.waitForSelector('.list-item:has(h3:has-text("Mojito Classic")) :text("Wareneinsatz 2,10")');
    await shot(plan, '132-planung-liste');
    await admin.reload();
    await admin.waitForSelector('nav');
    await admin.click(`nav >> text=Drinks & Kategorien`);
    await admin.waitForSelector('.pill:has-text("In der Planung geändert")');
    await admin.click('.list-item:has(.pill:has-text("In der Planung geändert")) [data-drinkopen]');
    await admin.click('[data-catalogcompare]');
    await admin.waitForSelector('.banner:has-text("Unterschiede zur Planung")');
    const diffText = await admin.locator('.banner:has-text("Unterschiede zur Planung")').innerText();
    assert.match(diffText, /Name/);
    assert.match(diffText, /Wareneinsatz/);
    await shot(admin, '133-vergleich-mit-planung');
    await admin.click('[data-catalogapply]');
    await admin.waitForSelector('.list-item h3:has-text("Mojito Classic")');
    await admin.click('#save');
    await admin.waitForSelector('text=Gespeichert.');
    const saved = await app.repo.getEvent(ev.id);
    const m = saved.drinks.find((d) => d.name === 'Mojito Classic');
    assert.equal(m.catalogRev, 2);
    assert.equal(m.priceCents, 600);
    assert.equal(m.costCents, 210);
    step('Rezept und Zutatenpreis geändert, verglichen und in die Veranstaltung übernommen (Wareneinsatz 2,10 €)');

    // Schalter: aus → Link und Leiste weg, Seite sagt „ausgeschaltet“; wieder an
    await admin.click('nav >> text=Passwörter & Netzwerk');
    await admin.uncheck('#planningEnabled');
    await admin.waitForSelector('text=Planung ausgeschaltet.');
    assert.equal(await admin.locator('nav a[href="/planung"]').count(), 0);
    await plan.reload();
    await plan.waitForSelector('text=Die Planung ist ausgeschaltet');
    await admin.check('#planningEnabled');
    await admin.waitForSelector('nav a[href="/planung"]');
    step('Schalter aus und wieder an');

    assert.deepEqual(errors, []);
    step('keine Browserfehler');
  } finally { await browser.close(); app.closeStreams(); app.server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
})().catch((e) => { console.error(e); process.exit(1); });
