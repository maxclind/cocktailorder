'use strict';
// Geführte Terminal-Hilfe (1.26.0): Zugangsdaten speichern und sichtbar nur, wo erlaubt; Zustand der
// Terminals; Koppeln von der Bar, neu und als Ersatz für ein vorhandenes Terminal.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../server/app');
const { loadConfig } = require('../server/config');
const { fakeSumUp } = require('./fake-sumup');
const aufraeumen = require('./aufraeumen');

function client(base) {
  let cookie = '';
  return async function call(method, url, body) {
    const res = await fetch(base + url, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const text = await res.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* kein JSON */ }
    return { status: res.status, data, headers: res.headers };
  };
}

test('Terminal-Hilfe: Zugangsdaten, Zustand, Koppeln von der Bar', async (t) => {
  const fake = fakeSumUp();
  await new Promise((r) => fake.server.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-th-'));
  const config = loadConfig({ argv: [], env: { SUMUP_API_URL: `http://127.0.0.1:${fake.server.address().port}`, SUMUP_API_KEY: 'sup_sk_test', SUMUP_MERCHANT_CODE: 'MTEST1' }, overrides: { data: dir, port: 0 } });
  config.adminPassword = 'admin-geheim-1';
  config.barPassword = 'bar-geheim-12';
  const app = await createApp({ config, log: () => {} });
  const ev = await require('../server/seed').seedDemoEvent(app.repo);
  const org = ev.organizations[0];
  ev.settings.features.paid = true;
  ev.settings.payment = { mode: 'sumup_cloud', timing: 'at_pickup', readers: [] };
  await app.repo.saveEvent(ev);
  await app.repo.setActiveEventId(ev.id);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => { app.closeStreams(); app.server.close(); fake.server.close(); aufraeumen(dir); });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const admin = client(base);
  const bar = client(base);
  const anon = client(base);
  assert.equal((await admin('POST', '/api/login', { password: 'admin-geheim-1' })).status, 200);
  assert.equal((await bar('POST', '/api/login', { password: 'bar-geheim-12' })).status, 200);

  // Ohne Anmeldung nichts, die Bar darf keine Zugangsdaten bearbeiten
  assert.equal((await anon('GET', '/api/bar/terminal-hilfe')).status, 401);
  assert.equal((await anon('POST', '/api/bar/terminal-hilfe/koppeln', { pairingCode: 'ABC123' })).status, 401);
  assert.equal((await bar('GET', '/api/admin/zugaenge')).status, 403);
  assert.equal((await bar('PUT', '/api/admin/zugaenge', { items: [] })).status, 403);

  // Speichern: leere Einträge fallen weg, unbekannte Art wird „sonstiges“, Längen begrenzt
  let r = await admin('PUT', '/api/admin/zugaenge', { items: [
    { kind: 'wlan', label: 'Stand-WLAN', user: 'Thekenwerk', secret: 'wlan-pass-123', note: '2,4 GHz', bar: true },
    { kind: 'sumup', label: 'SumUp verdigado', user: 'kasse@example.org', secret: 'sumup-geheim', bar: false },
    { kind: 'pin', label: 'Solo Bar', secret: '4711' },
    { kind: 'quatsch', label: 'Router', secret: 'x'.repeat(500) },
    { kind: 'wlan', label: '', user: '', secret: '' },
  ] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.items.length, 4);
  assert.equal(r.data.items[3].kind, 'sonstiges');
  assert.equal(r.data.items[3].secret.length, 200);
  assert.equal(r.data.items[2].bar, true, 'ohne Angabe für die Bar sichtbar');
  assert.ok(r.data.items.every((z) => /^zg_[0-9a-f]{12}$/.test(z.id)));
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal((await admin('PUT', '/api/admin/zugaenge', { items: Array.from({ length: 51 }, () => ({ label: 'x' })) })).status, 400);
  const ids = r.data.items.map((z) => z.id);
  r = await admin('PUT', '/api/admin/zugaenge', { items: r.data.items });
  assert.deepEqual(r.data.items.map((z) => z.id), ids, 'Kennungen bleiben beim erneuten Speichern');

  // Ohne Terminal: Server erreicht SumUp, keine Terminals
  r = await bar('GET', '/api/bar/terminal-hilfe');
  assert.equal(r.status, 200);
  assert.equal(r.data.serverOk, true);
  assert.deepEqual(r.data.readers, []);
  assert.equal(r.data.admin, false);
  assert.deepEqual(r.data.zugaenge.map((z) => z.label), ['Stand-WLAN', 'Solo Bar', 'Router'], 'Bar sieht die SumUp-Anmeldung nicht');
  r = await admin('GET', '/api/bar/terminal-hilfe');
  assert.equal(r.data.zugaenge.length, 4);
  assert.equal(r.data.admin, true);

  // Orte (1.27.0): Veranstaltung mit Ort zeigt „überall“ und ihren Ort
  r = await admin('PUT', '/api/admin/zugaenge', { items: [
    ...(await admin('GET', '/api/admin/zugaenge')).data.items,
    { kind: 'wlan', label: 'WLAN Messe', ort: 'Messe Frankfurt', secret: 'messe-1', bar: true },
    { kind: 'wlan', label: 'WLAN Vereinsheim', ort: 'Vereinsheim', secret: 'verein-1', bar: true },
  ] });
  assert.equal(r.data.items.find((z) => z.label === 'WLAN Messe').ort, 'Messe Frankfurt');
  assert.equal((await bar('GET', '/api/bar/terminal-hilfe')).data.zugaenge.length, 5, 'ohne Ort alle für die Bar freigegebenen');
  {
    const e2 = await app.repo.getEvent(ev.id);
    e2.settings.zugangOrt = 'messe frankfurt';
    await app.repo.saveEvent(e2);
  }
  r = await bar('GET', '/api/bar/terminal-hilfe');
  assert.equal(r.data.ort, 'messe frankfurt');
  assert.deepEqual(r.data.zugaenge.map((z) => z.label), ['Stand-WLAN', 'Solo Bar', 'Router', 'WLAN Messe']);
  // Ort wird beim Speichern der Veranstaltung übernommen und gekürzt
  {
    const adm = (await admin('GET', `/api/admin/events/${ev.id}`)).data.event;
    adm.settings.zugangOrt = '  Vereinsheim  ';
    const put = await admin('PUT', `/api/admin/events/${ev.id}`, adm);
    assert.equal(put.status, 200, JSON.stringify(put.data).slice(0, 300));
    assert.equal((await app.repo.getEvent(ev.id)).settings.zugangOrt, 'Vereinsheim');
  }
  r = await bar('GET', '/api/bar/terminal-hilfe');
  assert.deepEqual(r.data.zugaenge.map((z) => z.label), ['Stand-WLAN', 'Solo Bar', 'Router', 'WLAN Vereinsheim']);

  // Koppeln von der Bar: falscher Code, ungültiger Code, dann neu
  assert.equal((await bar('POST', '/api/bar/terminal-hilfe/koppeln', { eventId: ev.id, pairingCode: '!!' })).status, 400);
  r = await bar('POST', '/api/bar/terminal-hilfe/koppeln', { eventId: ev.id, pairingCode: 'XXX999' });
  assert.equal(r.status, 409);
  r = await bar('POST', '/api/bar/terminal-hilfe/koppeln', { eventId: ev.id, pairingCode: 'abc 123', name: 'Solo Bar', sellerOrgId: org.id });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.reader, { id: 'rdr_1', name: 'Solo Bar', replaced: false });
  let saved = await app.repo.getEvent(ev.id);
  assert.deepEqual(saved.settings.payment.readers, [{ id: 'rdr_1', name: 'Solo Bar', stationId: null, sellerOrgId: org.id }]);

  // Station setzen, dann Kopplung verloren: als Ersatz neu koppeln, Name/Verkäufer/Station bleiben
  saved.settings.payment.readers[0].stationId = 'bar';
  await app.repo.saveEvent(saved);
  assert.equal((await bar('POST', '/api/bar/terminal-hilfe/koppeln', { eventId: ev.id, pairingCode: 'ABC123', replaceId: 'rdr_gibtsnicht' })).status, 404);
  r = await bar('POST', '/api/bar/terminal-hilfe/koppeln', { eventId: ev.id, pairingCode: 'ABC123', replaceId: 'rdr_1', name: 'egal' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.reader, { id: 'rdr_2', name: 'Solo Bar', replaced: true });
  saved = await app.repo.getEvent(ev.id);
  assert.deepEqual(saved.settings.payment.readers, [{ id: 'rdr_2', name: 'Solo Bar', stationId: 'bar', sellerOrgId: org.id }]);

  // Zustand: online mit Akku, dann offline
  r = await bar('GET', '/api/bar/terminal-hilfe');
  assert.equal(r.data.readers.length, 1);
  assert.equal(r.data.readers[0].online, true);
  assert.equal(r.data.readers[0].battery, 80);
  assert.equal(r.data.readers[0].seller, org.name);
  fake.st.offline = true;
  r = await bar('GET', '/api/bar/terminal-hilfe');
  assert.equal(r.data.readers[0].online, false);
  assert.equal(r.data.serverOk, true);

  // SumUp nicht erreichbar: der Server sagt es
  fake.server.close();
  fake.server.closeAllConnections && fake.server.closeAllConnections();
  r = await bar('GET', '/api/bar/terminal-hilfe');
  assert.equal(r.data.serverOk, false);
  assert.ok(r.data.readers[0].error);
});

test('Terminal-Hilfe: Seiten binden die Hilfe ein', () => {
  const root = path.join(__dirname, '..');
  for (const f of ['public/bar.html', 'public/admin.html']) assert.match(fs.readFileSync(path.join(root, f), 'utf8'), /\/js\/terminal-hilfe\.js/);
  const bar = fs.readFileSync(path.join(root, 'public/js/bar.js'), 'utf8');
  assert.match(bar, /data-terminal-help/);
  // Tooltip am belegten Terminal-Knopf wird nicht mehr als ganzer String maskiert (zeigte nur „Hier“)
  assert.doesNotMatch(bar, /\$\{b \? `title="/);
});
