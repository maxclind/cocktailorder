'use strict';
// Browser-Durchlauf Pfand-Rückgabe (1.17.0): Pfand-QR am Handy, Knopf „Pfand zurückholen“ bleibt nach
// Abholen und neuer Bestellung, Bestätigung der Rückgabe, Liste „offenes Pfand“ an der Bar, Becher-Tausch.
//   node test/e2e.pfandtausch.browser.js [screenshot-ordner]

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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-e2e-pt-'));
  const config = loadConfig({ argv: [], env: {}, overrides: { data: dir, port: 0 } });
  config.adminPassword = 'messe-admin-2026';
  config.barPassword = 'messe-bar-2026';
  const app = await createApp({ config, log: () => {} });
  const ev = await require('../server/seed').seedDemoEvent(app.repo);
  const seller = ev.organizations[0];
  seller.address = 'Musterweg 1\n12345 Musterstadt';
  ev.settings.features = { ...(ev.settings.features || {}), paid: true };
  ev.settings.payment = { mode: 'manual', timing: 'at_pickup', readers: [], depositDonation: true };
  ev.settings.mobileOrdering = true;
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
  const orderMule = async (page) => {
    await page.waitForSelector('.drink:has-text("Netzwerk-Mule")');
    await page.click('.drink:has-text("Netzwerk-Mule")');
    await page.click('.sheet [data-act="choose"]');
    await page.waitForSelector('.sheet .deposit-hint >> text=Gutschrift kann einige Tage dauern');
    await page.fill('.sheet input[name="callName"]', 'Mara').catch(() => {});
    await page.click('.sheet button[type="submit"]');
    await page.waitForSelector('.number');
    return (await page.textContent('.number')).trim();
  };

  try {
    const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true })).newPage();
    watch(phone, 'handy');
    await phone.goto(`${base}/m`);
    const start = await phone.$('[data-act="menu"]');
    if (start) await start.click();
    const num = await orderMule(phone);
    assert.equal(await phone.$('.deposit-btn'), null); // unbezahlt: noch kein Pfand offen
    step(`Handy: Drink mit Pfand bestellt (${num})`);

    const bar = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
    watch(bar, 'bar');
    await bar.goto(`${base}/login?next=/bar`);
    await bar.fill('input[type=password]', 'messe-bar-2026');
    await bar.press('input[type=password]', 'Enter');
    await bar.waitForSelector(`.order:has-text("${num}") >> text=Becher getauscht`);
    await bar.click(`.order:has-text("${num}") >> [data-pay=paid]`);
    await bar.waitForSelector(`.order:has-text("${num}") >> text=Pfand zurück (1 offen)`);

    // Handy: Pfand-QR auf der Bestellseite und Knopf oben
    await phone.waitForSelector('.deposit-card img.qr');
    await phone.waitForSelector('.deposit-btn >> text=Pfand zurückholen (1)');
    await shot(phone, '110-handy-pfand-qr');
    step('Handy: Pfand-QR und Knopf „Pfand zurückholen (1)“ nach dem Bezahlen');

    // Ausgegeben, Seite neu geladen (Browser war zu): Karte erscheint, Knopf bleibt
    const oid = (await app.repo.listOrders({ eventId: ev.id })).find((x) => x.number === num).id;
    await bar.evaluate((id) => fetch(`/api/bar/orders/${id}/status`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'picked_up' }) }), oid);
    await phone.reload();
    const again = await phone.waitForSelector('[data-act="menu"], .drink');
    if (await again.getAttribute('data-act') === 'menu') await again.click();
    await phone.waitForSelector('.deposit-btn >> text=Pfand zurückholen (1)');
    await phone.click('.deposit-btn');
    await phone.waitForSelector(`.sheet .deposit-qr >> text=${num}`);
    const qrSrc = await phone.getAttribute('.sheet .deposit-qr img.qr', 'src');
    assert.match(decodeURIComponent(qrSrc), /\/beleg\/[A-Za-z0-9_-]{24}$/);
    await shot(phone, '111-handy-pfand-zurueckholen');
    await phone.click('.sheet .sheet-actions [data-act="close-modal"]');
    step('Handy: nach Abholen und Neuladen bleibt der Knopf, Fenster zeigt den Pfand-QR');

    // Bar: Liste „offenes Pfand“, Suche nach Rufname, Rückgabe
    await bar.click('#depositsBtn');
    await bar.waitForSelector('#depositSheet >> text=1 Becher noch draußen');
    await bar.fill('#depositSearch', 'niemand');
    await bar.waitForSelector('#depositRows >> text=Nichts gefunden');
    await bar.fill('#depositSearch', 'mar');
    await bar.waitForSelector(`#depositRows [data-depopen] >> text=${num}`);
    await shot(bar, '112-bar-offenes-pfand');
    await bar.click('#depositRows [data-depopen]');
    await bar.waitForSelector('#orderSheet >> text=Pfand: 1 Stück');
    await bar.click('#orderSheet [data-depret=external]');
    await bar.waitForSelector('#orderSheet', { state: 'detached' }); // alles erledigt: Fenster schließt von selbst
    step('Bar: Bestellung über „♻️ Pfand“ und Rufname gefunden, Pfand zurück');

    // Handy: Bestätigung der Rückgabe mit Link zum Beleg
    await phone.waitForSelector('.deposit-btn >> text=Pfand erledigt');
    await phone.click('.deposit-btn');
    await phone.waitForSelector('.sheet .deposit-done >> text=1 Becher zurückgegeben');
    await phone.waitForSelector('.sheet a[href^="/beleg/"]');
    await shot(phone, '113-handy-pfand-bestaetigung');
    await phone.click('.sheet .sheet-actions [data-act="close-modal"]');
    step('Handy: Bestätigung „✓ 1 Becher zurückgegeben“ mit Beleg als Nachweis');

    // Becher-Tausch: neue Bestellung, Becher abgegeben → kein neues Pfand, keine Zahlung nötig
    const num2 = await orderMule(phone);
    await bar.waitForSelector(`.order:has-text("${num2}") >> text=Becher getauscht`);
    await shot(bar, '114-bar-becher-getauscht');
    await bar.click(`.order:has-text("${num2}") >> [data-swapnow]`); // ein Becher: ein Tipp genügt
    await bar.waitForSelector(`.order:has-text("${num2}") >> text=1 Becher getauscht, kein neues Pfand`);
    const o2 = (await app.repo.listOrders({ eventId: ev.id })).find((x) => x.number === num2);
    assert.deepEqual([o2.payment.status, o2.payment.amountCents], ['free', 0]);
    await shot(bar, '115-bar-tausch-kostenlos');
    // zurücknehmen
    await bar.click(`.order:has-text("${num2}") >> text=Ändern`);
    await bar.click('#orderSheet [data-depswap="0"]');
    await bar.waitForSelector(`.order:has-text("${num2}") >> text=inkl. Pfand`);
    step('Bar: Becher getauscht macht die Bestellung kostenlos, Tausch lässt sich zurücknehmen');

    // Selbstbedienung mit iPad-Bestellung: am iPad bestellt, per QR aufs Handy geholt, Rückgabe am Handy angemeldet
    const r3 = await fetch(`${base}/api/guest/orders`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ eventId: ev.id, itemId: mule.id, idempotencyKey: 'ipad-bestellung-3', channel: 'kiosk', callName: 'Jo' }) });
    const o3k = (await r3.json()).order;
    const num3 = o3k.number;
    await bar.click(`.order:has-text("${num3}") >> [data-pay=paid]`);
    await bar.waitForSelector(`.order:has-text("${num3}") >> text=Pfand zurück (1 offen)`);
    await phone.goto(`${base}/m?bestellung=ipad-bestellung-3`);
    await phone.waitForSelector(`.number >> text=${num3}`);
    await phone.waitForSelector('.deposit-card img.qr');
    assert.equal(await phone.$('.deposit-card [data-act="pfand-request"]'), null); // erst nach der Ausgabe
    await bar.evaluate((id) => fetch(`/api/bar/orders/${id}/status`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'picked_up' }) }), o3k.id);
    await phone.waitForSelector('.deposit-card [data-act="pfand-request"]');
    await phone.click('.deposit-card [data-act="pfand-request"]');
    await phone.waitForSelector('.deposit-wait >> text=Rückgabe angemeldet: 1 Becher');
    await shot(phone, '118-handy-rueckgabe-angemeldet');
    await bar.waitForSelector('#depositsBtn >> text=1 angemeldet');
    await bar.click('#depositsBtn');
    await bar.waitForSelector(`#depositRows [data-depopen]:has-text("${num3}") >> text=1 Becher angemeldet`);
    await shot(bar, '119-bar-rueckgabe-angemeldet');
    await bar.click(`#depositRows [data-depopen]:has-text("${num3}")`);
    await bar.waitForSelector('#orderSheet >> text=am Handy angemeldet');
    await bar.click('#orderSheet [data-depret=external]');
    await bar.waitForSelector('#orderSheet', { state: 'detached' }); // alles erledigt: Fenster schließt von selbst
    await phone.waitForSelector('.deposit-card .deposit-done >> text=1 Becher zurückgegeben');
    await bar.waitForSelector('#depositsBtn:not(:has-text("angemeldet"))');
    step('Selbstbedienung: iPad-Bestellung am Handy verfolgt, Rückgabe angemeldet, Bar bestätigt, Handy zeigt die Erstattung');

    // Pfand spenden am Handy: neue Bestellung bezahlt und ausgegeben, Gast spendet statt zurückzuholen
    await bar.click(`.order:has-text("${num2}") >> [data-pay=paid]`);
    await bar.waitForSelector(`.order:has-text("${num2}") >> text=Pfand zurück (1 offen)`);
    await bar.evaluate((id) => fetch(`/api/bar/orders/${id}/status`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'picked_up' }) }), o2.id);
    await phone.click('.deposit-btn');
    await phone.waitForSelector(`.sheet .deposit-entry:has-text("${num2}") [data-act="pfand-donate"]`);
    await phone.click(`.sheet .deposit-entry:has-text("${num2}") [data-act="pfand-donate"]`);
    await phone.waitForSelector('.deposit-donate >> text=wirklich spenden');
    await shot(phone, '116-handy-pfand-spenden');
    await phone.click('[data-act="pfand-donate-yes"]');
    await phone.waitForSelector('.deposit-done >> text=gespendet');
    await shot(phone, '117-handy-pfand-gespendet');
    const o3 = await app.repo.getOrder(o2.id);
    assert.equal(o3.payment.depositDonations[0].cents, 200);
    assert.equal((o3.payment.depositReturns || []).length, 0);
    await bar.click('#depositsBtn');
    await bar.waitForSelector('#depositSheet >> text=Kein Pfand offen');
    await bar.click('#depositSheet [data-close]');
    step('Handy: Pfand gespendet, nichts erstattet, an der Bar nicht mehr offen');

    // Foto des iPad-QR „Bestellung am Handy verfolgen“ gilt an der Bar als Pfand-Nachweis
    const lk = await bar.evaluate((u) => fetch(`/api/bar/lookup?q=${encodeURIComponent(u)}`).then((x) => x.json()), `${base}/m?bestellung=${encodeURIComponent(o2.idempotencyKey)}`);
    assert.equal(lk.order.number, num2);
    step('Bar: iPad-QR der Bestellung wird im Scanfeld als Pfand-Nachweis erkannt');

    // Rückgabe nur vermerken (Andrang oder SumUp antwortet nicht): Betrieb läuft weiter, Erstattung später
    const ou = await bar.evaluate(({ eventId, id }) => fetch('/api/bar/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ eventId, itemIds: [id], callName: 'Uli', idempotencyKey: 'e2e-unklar' }) }).then((x) => x.json()), { eventId: ev.id, id: mule.id });
    const numU = ou.order.number;
    await bar.click(`.order:has-text("${numU}") >> [data-pay=paid]`);
    await bar.waitForSelector(`.order:has-text("${numU}") >> text=Pfand zurück (1 offen)`);
    await bar.click(`.order:has-text("${numU}") >> text=Pfand zurück (1 offen)`);
    await bar.click('#orderSheet [data-depret=note]');
    await bar.waitForSelector('.toast >> text=Rückgabe für 1 Becher vermerkt');
    await bar.waitForSelector('#orderSheet', { state: 'detached' }); // Fenster schließt, weiter im Betrieb
    await bar.waitForSelector('#depositsBtn >> text=1 später prüfen');
    await bar.waitForSelector(`.order:has-text("${numU}") >> text=1 Becher zurück, Erstattung später prüfen`);
    await bar.click('#depositsBtn');
    await bar.waitForSelector(`#depositRows [data-depopen]:has-text("${numU}") >> text=Erstattung prüfen`);
    await shot(bar, '120-bar-pfand-spaeter-pruefen');
    await bar.click(`#depositRows [data-depopen]:has-text("${numU}")`);
    await bar.waitForSelector('#orderSheet >> text=1 Becher zurück, Erstattung steht noch aus');
    assert.equal(await bar.$('#orderSheet [data-depret=note]'), null); // kein Becher mehr draußen
    await shot(bar, '121-bar-erstattung-nachholen');
    await bar.click('#orderSheet [data-depret=settle-external]');
    await bar.waitForSelector('#orderSheet', { state: 'detached' }); // alles erledigt: Fenster schließt von selbst
    await bar.waitForSelector('#depositsBtn:not(:has-text("später prüfen"))');
    step('Bar: Rückgabe vermerkt ohne Stopp, später über „♻️ Pfand“ erstattet');

    // Ungeklärte Erstattung (SumUp hat nicht geantwortet): Becher gilt als zurück, Klärung später
    const ok2 = await bar.evaluate(({ eventId, id }) => fetch('/api/bar/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ eventId, itemIds: [id], callName: 'Vera', idempotencyKey: 'e2e-unklar2' }) }).then((x) => x.json()), { eventId: ev.id, id: mule.id });
    const numV = ok2.order.number;
    await bar.click(`.order:has-text("${numV}") >> [data-pay=paid]`);
    await bar.waitForSelector(`.order:has-text("${numV}") >> text=Pfand zurück (1 offen)`);
    const stuck = await app.repo.getOrder(ok2.order.id);
    stuck.payment.depositRefundPending = { at: new Date().toISOString(), units: 1, cents: 200, by: 'Theke', unclear: true, error: 'SumUp ist nicht erreichbar.' };
    await app.repo.updateOrder(stuck);
    await bar.reload();
    await bar.click(`.order:has-text("${numV}") >> text=Erstattung später prüfen`);
    await bar.waitForSelector('#orderSheet >> text=bei SumUp ungeklärt');
    assert.equal(await bar.$('#orderSheet [data-depret]'), null); // keine zweite Erstattung möglich
    await shot(bar, '122-bar-erstattung-ungeklaert');
    await bar.click('#orderSheet [data-depresolve=refunded]');
    await bar.waitForSelector('#orderSheet >> text=vollständig zurückgegeben');
    const solved = await app.repo.getOrder(ok2.order.id);
    assert.deepEqual([solved.payment.depositRefundPending, solved.payment.depositReturns.length], [undefined, 1]);
    await bar.click('#orderSheet [data-close]');
    step('Bar: ungeklärte Erstattung später nach Blick ins SumUp-Konto festgehalten');

    // Schlange: am Handy angemeldete Rückgabe steht oben in der Bar, ein Tipp bestätigt
    const oq = await bar.evaluate(({ eventId, id }) => fetch('/api/bar/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ eventId, itemIds: [id], callName: 'Quinn', idempotencyKey: 'e2e-schlange' }) }).then((x) => x.json()), { eventId: ev.id, id: mule.id });
    const numQ = oq.order.number;
    await bar.click(`.order:has-text("${numQ}") >> [data-pay=paid]`);
    await bar.waitForSelector(`.order:has-text("${numQ}") >> text=Pfand zurück (1 offen)`);
    await bar.evaluate((id) => fetch(`/api/bar/orders/${id}/status`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'picked_up' }) }), oq.order.id);
    const rq = await bar.evaluate((eventId) => fetch('/api/guest/orders/by-key/e2e-schlange/deposit-request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ eventId, units: 1 }) }).then((x) => x.status), ev.id);
    assert.equal(rq, 200);
    await bar.waitForSelector(`#depositQueue li:has-text("${numQ}") >> text=1 Becher`);
    await bar.waitForSelector('#depositQueue >> text=Pfand-Rückgaben angemeldet (1)');
    await shot(bar, '123-bar-pfand-schlange');
    await bar.click(`#depositQueue li:has-text("${numQ}") [data-queueok]`);
    await bar.waitForSelector('#depositQueue', { state: 'detached' });
    const qd = await app.repo.getOrder(oq.order.id);
    assert.deepEqual([qd.payment.depositRequest, qd.payment.depositNoted.units], [undefined, 1]); // ohne SumUp: vermerkt, später erstatten
    step('Bar: Schlange zeigt die Anmeldung, ein Tipp bestätigt, Schlange ist wieder leer');

    // Administration: Pfand-Übersicht und Warnung beim Beenden, solange eine Erstattung offen ist
    const admin = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    watch(admin, 'admin');
    await admin.goto(`${base}/login?next=/admin`);
    await admin.fill('input[type=password]', 'messe-admin-2026');
    await admin.press('input[type=password]', 'Enter');
    await admin.waitForSelector(`#depositOverview >> text=1 Becher zurück, Erstattung noch offen`);
    await admin.waitForSelector(`#depositOverview li:has-text("${numQ}")`);
    await admin.locator('#depositOverview').scrollIntoViewIfNeeded();
    await shot(admin, '124-admin-pfand-abschluss');
    await admin.click('[data-act="close"]');
    await admin.click('[data-act="close"]');
    await admin.waitForSelector('.toast >> text=noch nicht erstattet');
    await admin.waitForSelector('[data-act="close"] >> text=Trotzdem beenden');
    assert.equal((await app.repo.getEvent(ev.id)).status, 'open');
    await admin.click('[data-act="close"]');
    await admin.waitForSelector('[data-act="reopen-draft"]');
    assert.equal((await app.repo.getEvent(ev.id)).status, 'closed');
    step('Administration: Pfand-Übersicht, Beenden warnt bei offener Erstattung und geht erst beim zweiten Mal');

    assert.deepEqual(errors, []);
    console.log('Alle Schritte bestanden.');
  } finally {
    await browser.close();
    app.closeStreams();
    app.server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((err) => { console.error(err); process.exit(1); });
