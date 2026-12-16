'use strict';
// Browser-Durchlauf mit Playwright (optional, nicht Teil von `npm test`):
//   npm i -D playwright && npx playwright install chromium
//   node test/e2e.browser.js [screenshot-ordner]
// Prüft Einrichten → Öffnen → iPad-Bestellung → Bar → Monitor → Ausgabe → Handy → Netzabbruch → Auswertung.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createApp } = require('../server/app');
const { seedDemoEvent } = require('../server/seed');

let playwright;
try { playwright = require('playwright'); } catch { playwright = require(process.env.PLAYWRIGHT_PATH || 'playwright'); }

(async () => {
  const shots = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'cb-shots'));
  fs.mkdirSync(shots, { recursive: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-e2e-'));
  const app = await createApp({ dataDir: dir, port: 0, adminPassword: 'messe-admin-2026', barPassword: 'messe-bar-2026', log: () => {} });
  { const ev = await seedDemoEvent(app.repo); ev.settings.workflow = 'full'; await app.repo.saveEvent(ev); } // ausführlicher Ablauf mit „Übernehmen“
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await playwright.chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const errors = [];
  const watch = (page, name) => {
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_INTERNET_DISCONNECTED|ERR_FAILED/.test(m.text())) errors.push(`${name}: ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  };
  const shot = (page, name) => page.screenshot({ path: path.join(shots, `${name}.png`) });
  const step = (s) => console.log(`✓ ${s}`);

  try {
    // --- Team-Gerät: Anmeldung, Administration, Öffnen
    const staffCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const admin = await staffCtx.newPage();
    watch(admin, 'admin');
    await admin.goto(`${base}/admin`);
    await admin.waitForURL(/\/login/);
    await admin.fill('#password', 'messe-admin-2026');
    await admin.click('button:has-text("Anmelden")');
    await admin.waitForURL(/\/admin/);
    await admin.waitForSelector('text=Prüfung vor dem Öffnen');
    await admin.waitForSelector('text=Alles vollständig');
    step('Admin: Prüfung vollständig');

    // Sponsorregel-Vorschau: Wechsel auf „eine Organisation“ zeigt Auswirkungen, dann verwerfen
    await admin.click('nav >> text=2. Sponsorregel');
    await admin.click('text=Alle Drinks von einer Organisation');
    await admin.selectOption('select[data-bind="sponsorRule.singleOrgId"]', { label: 'netzbegrünung e.V.' });
    await admin.waitForSelector('text=Vorschau der Änderung');
    await admin.waitForSelector('table >> text=Gartenfizz');
    await shot(admin, '05-admin-sponsor-vorschau');
    await admin.click('#discard');
    step('Admin: Vorschau Moduswechsel');

    // Organisation entfernen zeigt Verweise
    await admin.click('nav >> text=1. Organisationen');
    await admin.click('[data-orgremove] >> nth=0');
    await admin.waitForSelector('text=wird noch verwendet');
    await shot(admin, '06-admin-organisation-verweise');
    await admin.click('[data-act="cancel-orgremove"]');
    step('Admin: Verweise bei Organisation');

    await admin.click('nav >> text=Übersicht & Öffnen');
    await admin.click('button:has-text("Veranstaltung öffnen")');
    await admin.waitForSelector('text=Veranstaltung beenden');
    step('Admin: Veranstaltung geöffnet');

    // --- Gäste-iPad (Querformat)
    const kioskCtx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true });
    const kiosk = await kioskCtx.newPage();
    watch(kiosk, 'kiosk');
    await kiosk.goto(`${base}/kiosk`);
    await kiosk.waitForSelector('[data-act="menu"]');
    await shot(kiosk, '01-ipad-einstieg');
    await kiosk.click('[data-act="menu"]');
    await kiosk.waitForSelector('.drink');
    assert.equal(await kiosk.locator('.drink').count(), 3);
    assert.ok(await kiosk.isVisible('text=Ein Drink von verdigado eG und netzbegrünung e.V.'));
    await shot(kiosk, '02-ipad-karte');
    await kiosk.click('.drink:has-text("Gartenfizz")');
    await kiosk.waitForSelector('.sheet >> text=Zutaten');
    assert.ok(await kiosk.isVisible('.sheet >> text=Ein Drink von verdigado eG'));
    await kiosk.click('text=Diesen Drink wählen');
    await kiosk.waitForSelector('text=Wie dürfen wir dich bei der Abholung rufen?');
    await kiosk.fill('#callName', 'Alex');
    await shot(kiosk, '03-ipad-zusammenfassung');
    await kiosk.click('button:has-text("Drink bestellen")');
    await kiosk.waitForSelector('.confirm .number');
    assert.equal(await kiosk.textContent('.confirm .number'), 'A-001');
    assert.ok(await kiosk.isVisible('text=Gartenfizz geht aufs Haus. Gesponsert von verdigado eG.'));
    assert.equal(await kiosk.locator('.offers .offer img.qr').count(), 2);
    assert.equal(await kiosk.locator('.track-phone img.qr').count(), 1);
    await shot(kiosk, '04-ipad-bestaetigung');
    step('iPad: Bestellung A-001 bestätigt mit Sponsor und Angeboten');
    await kiosk.click('text=Fertig / nächste Bestellung');
    await kiosk.waitForSelector('[data-act="menu"]');
    step('iPad: Rücksetzen für nächsten Gast');

    // --- Bar (eigenes Gerät mit Bar-Passwort, ohne Zugriff auf die Administration)
    const barCtx = await browser.newContext({ viewport: { width: 1180, height: 820 } });
    const bar = await barCtx.newPage();
    await bar.goto(`${base}/bar`);
    await bar.waitForURL(/\/login/);
    await bar.fill('#password', 'messe-bar-2026');
    await bar.click('button:has-text("Anmelden")');
    await bar.waitForURL(/\/bar/);
    await bar.click('.viewmenu summary');
    assert.ok(await bar.isVisible('text=Administration (Admin-Passwort)'));
    await shot(bar, '14-bar-ansicht-wechseln');
    await bar.click('.viewmenu summary');
    step('Bar: Anmeldung mit Bar-Passwort, Ansichtsmenü');
    watch(bar, 'bar');
    await bar.setViewportSize({ width: 1180, height: 820 });
    await bar.goto(`${base}/bar`);
    await bar.fill('#station', 'Bar-iPad 1');
    await bar.waitForSelector('.order:has-text("A-001")');
    // Den Sponsortext sagt die Bar ohne Anzeige (Max 2026-12-14: nimmt zu viel Platz ein)
    assert.equal(await bar.locator('.order >> text=Gartenfizz geht aufs Haus. Gesponsert von verdigado eG.').count(), 0);
    assert.ok(await bar.isVisible('.order >> text=Alex'));
    await bar.click('.order:has-text("A-001") >> text=Übernehmen');
    await bar.waitForSelector('.order:has-text("A-001") >> text=In Zubereitung');
    await shot(bar, '07-bar-zubereitung');
    await bar.click('.order:has-text("A-001") >> button:has-text("Abholbereit")');
    await bar.click('#tabs >> text=Ausgabe');
    await bar.waitForSelector('.order.st-ready:has-text("A-001")');
    await shot(bar, '08-ausgabe');
    step('Bar: übernommen und abholbereit');

    // --- Monitor
    const monCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const mon = await monCtx.newPage();
    watch(mon, 'monitor');
    await mon.goto(`${base}/monitor`);
    await mon.waitForSelector('.ready .mon-num:has-text("A-001")');
    assert.ok(!(await mon.isVisible('text=Alex')), 'Monitor zeigt keine Rufnamen');
    step('Monitor: A-001 abholbereit, ohne Namen');

    // --- Handy
    await bar.click('#tabs >> text=Verfügbarkeit');
    await bar.click('text=Handybestellung per QR-Code aktiv');
    await bar.waitForTimeout(300);
    const phoneCtx = await browser.newContext({ ...playwright.devices['iPhone 13'] });
    const phone = await phoneCtx.newPage();
    watch(phone, 'phone');
    await phone.goto(`${base}/m`);
    await phone.click('.drink:has-text("Grüne Brause")');
    await phone.click('text=Diesen Drink wählen');
    await phone.click('button:has-text("Drink bestellen")');
    await phone.waitForSelector('.confirm .number');
    const phoneNumber = await phone.textContent('.confirm .number');
    assert.equal(phoneNumber, 'A-002');
    assert.ok(await phone.isVisible('text=Gesponsert von verdigado eG und netzbegrünung e.V.'));
    await bar.click('#tabs >> text=Zubereitung');
    await bar.click('.order:has-text("A-002") >> button:has-text("Abholbereit")');
    await phone.waitForSelector('text=Dein Drink ist abholbereit!', { timeout: 15000 });
    await shot(phone, '09-handy-abholbereit');
    step('Handy: Bestellung A-002, Status live auf abholbereit');

    await mon.waitForSelector('.ready .mon-num:has-text("A-002")');
    await shot(mon, '10-monitor');

    // Ausgabe verbuchen
    await bar.click('#tabs >> text=Ausgabe');
    await bar.click('.order:has-text("A-001") >> button:has-text("Ausgegeben")');
    await mon.waitForSelector('.ready .mon-num:has-text("A-001")', { state: 'detached', timeout: 15000 });
    step('Ausgabe A-001 verbucht, Monitor aktualisiert');

    // Ausverkauft live auf dem iPad
    await bar.click('#tabs >> text=Verfügbarkeit');
    await bar.click('.card:has-text("Netzwerk-Mule") >> button:has-text("Ausverkauft")');
    await kiosk.click('[data-act="menu"]');
    await kiosk.waitForSelector('.drink.soldout:has-text("Netzwerk-Mule")', { timeout: 15000 });
    step('Ausverkauft erscheint live auf dem iPad');

    // --- Netzabbruch genau beim Absenden: Server nimmt an, Antwort geht verloren
    let dropped = false;
    await kiosk.route('**/api/guest/orders', async (route) => {
      if (!dropped) { dropped = true; await route.fetch(); return route.abort('internetdisconnected'); }
      return route.continue();
    });
    await kiosk.click('.drink:has-text("Gartenfizz")');
    await kiosk.click('text=Diesen Drink wählen');
    await kiosk.fill('#callName', 'Kim');
    await kiosk.click('button:has-text("Drink bestellen")');
    await kiosk.waitForSelector('text=Wir prüfen, ob deine Bestellung angekommen ist.');
    await shot(kiosk, '11-ipad-verbindung-unterbrochen');
    await kiosk.waitForSelector('.confirm .number', { timeout: 15000 });
    const retryNumber = await kiosk.textContent('.confirm .number');
    const kimOrders = (await app.repo.listOrders()).filter((o) => o.callName === 'Kim');
    assert.equal(kimOrders.length, 1, 'genau eine Bestellung trotz Wiederholung');
    assert.equal(retryNumber, kimOrders[0].number);
    step(`Netzabbruch: dieselbe Bestellung ${retryNumber} aufgelöst, keine Doppelbestellung`);

    // --- Annahmepause
    await bar.click('#accepting');
    await kiosk.click('text=Fertig / nächste Bestellung');
    await kiosk.click('[data-act="menu"]');
    await kiosk.waitForSelector('text=kurze Pause', { timeout: 15000 });
    step('Annahmepause sichtbar');
    await bar.click('#accepting');

    // --- Auswertung
    await admin.click('nav >> text=Auswertung & Export');
    await admin.waitForSelector('text=Drinks je Sponsor');
    await shot(admin, '12-auswertung');
    step('Auswertung');

    // --- Monitor gestalten mit Live-Vorschau
    await admin.click('nav >> text=Abholmonitor gestalten');
    await admin.waitForSelector('#monitorPreview');
    await admin.fill('input[type=text][data-bind="settings.monitor.bgColor"]', '#f4f1e8');
    await admin.fill('input[type=text][data-bind="settings.monitor.textColor"]', '#1d2420');
    await admin.fill('input[type=text][data-bind="settings.monitor.readyColor"]', '#2f7d4f');
    await admin.fill('textarea[data-bind="settings.monitor.footerText"]', 'Danke an verdigado eG und netzbegrünung e.V. · Prost!');
    const frame = admin.frameLocator('#monitorPreview');
    await frame.locator('.mon-foot-text:has-text("Prost!")').waitFor();
    const bg = await frame.locator('body').evaluate((b) => getComputedStyle(b).backgroundColor);
    assert.equal(bg, 'rgb(244, 241, 232)');
    await shot(admin, '15-admin-monitor-gestalten');
    await admin.click('#save');
    await admin.waitForSelector('#savebar.hidden', { state: 'attached' });
    await mon.waitForFunction(() => getComputedStyle(document.body).backgroundColor === 'rgb(244, 241, 232)', null, { timeout: 15000 });
    await shot(mon, '16-monitor-gestaltet');
    step('Monitor: Farben und Footer angepasst, live auf dem Monitor');

    // --- Ansicht wechseln mit Vollbild: Bar → Monitor → (verstecktes Menü) → Bar
    const sw = await barCtx.newPage();
    watch(sw, 'switch');
    await sw.goto(`${base}/bar`);
    await sw.click('.viewmenu summary');
    await sw.click('.viewmenu-list >> text=Abholmonitor');
    await sw.waitForURL(/\/monitor$/);
    await sw.waitForSelector('.fs-prompt');
    await shot(sw, '17-vollbild-antippen');
    await sw.click('.fs-prompt');
    await sw.waitForFunction(() => !!document.fullscreenElement, null, { timeout: 5000 });
    assert.equal(await sw.locator('.viewmenu').count(), 0, 'Monitor zeigt keine Wechselleiste');
    const box = await sw.locator('.staff-corner').boundingBox();
    await sw.mouse.move(box.x + 20, box.y + 20);
    await sw.mouse.down();
    await sw.waitForTimeout(2300);
    await sw.mouse.up();
    await sw.waitForSelector('.staff-overlay >> text=Bar · Zubereitung');
    await shot(sw, '18-verstecktes-menue');
    await sw.click('.staff-overlay >> text=Bar · Zubereitung');
    await sw.waitForURL(/\/bar\?view=prep$/);
    await sw.waitForSelector('.fs-prompt');
    await sw.close();
    step('Ansicht wechseln: Monitor im Vollbild ohne Leiste, verstecktes Menü zurück zur Bar');

    // --- Folgeveranstaltung
    await admin.click('nav >> text=Veranstaltungen');
    await admin.click('[data-duplicate] >> nth=0');
    await admin.waitForSelector('text=Grunddaten & Einstieg');
    await admin.waitForSelector('.ipad-frame');
    await shot(admin, '13-admin-ipad-vorschau');
    step('Duplizieren und iPad-Vorschau');

    assert.deepEqual(errors, []);
    console.log(`\nAlle Schritte erfolgreich. Screenshots: ${shots}`);
  } catch (err) {
    console.error('FEHLER:', err);
    if (errors.length) console.error('Konsole:', errors);
    process.exitCode = 1;
  } finally {
    await browser.close();
    app.closeStreams();
    app.server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})();
