'use strict';
// Ausfallsicherung: zwei Server (a, b) und ein Schiedsrichter als echte Prozesse. Die Verbindungen
// zwischen ihnen laufen über kleine Durchreichen, die der Test kappen kann (Netz getrennt).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { sqliteAvailable } = require('../server/sqlite-repository');

const ROOT = path.join(__dirname, '..');
const SCHLUESSEL = 'test-schluessel-0123456789';
const FRIST = 1500;
const ok = (r) => r.status === 200 || r.status === 201;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const skip = !sqliteAvailable() && 'braucht node:sqlite';

function freePort() {
  return new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
}

// Durchreiche mit Schalter: getrennt = Verbindungen hängen (wie ein abgerissenes Kabel)
async function durchreiche(zielPort) {
  const port = await freePort();
  const offen = new Set();
  let getrennt = false;
  const server = net.createServer((c) => {
    offen.add(c);
    c.on('close', () => offen.delete(c));
    c.on('error', () => {});
    if (getrennt) return; // nichts tun: Anfrage läuft in die Zeitüberschreitung
    const z = net.connect(zielPort, '127.0.0.1');
    offen.add(z);
    z.on('close', () => offen.delete(z));
    z.on('error', () => c.destroy());
    c.pipe(z);
    z.pipe(c);
  }).listen(port, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  return {
    url: `http://127.0.0.1:${port}`,
    trennen() { getrennt = true; for (const s of offen) s.destroy(); },
    verbinden() { getrennt = false; },
    close() { for (const s of offen) s.destroy(); server.close(); },
  };
}

async function json(url, opts = {}) {
  try {
    const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(opts.timeout || 1500) });
    let data = null;
    try { data = await r.json(); } catch { data = null; }
    return { status: r.status, data, headers: r.headers };
  } catch (err) { return { status: 0, error: err.message }; }
}

async function warteBis(fn, ms = 20000, was = '') {
  const ende = Date.now() + ms;
  let letzter;
  while (Date.now() < ende) { letzter = await fn(); if (letzter) return letzter; await sleep(100); }
  throw new Error(`Zeit abgelaufen: ${was}`);
}

async function aufbau(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-failover-'));
  const ports = { a: await freePort(), b: await freePort(), sr: await freePort() };
  const sperren = { a: await freePort(), b: await freePort() }; // je Server eine eigene Sperre (vertrag/sperre.js), sonst startet nur einer
  const wege = {
    aSr: await durchreiche(ports.sr), bSr: await durchreiche(ports.sr),
    aB: await durchreiche(ports.b), bA: await durchreiche(ports.a),
  };
  const procs = {};
  const logs = { a: '', b: '', sr: '' };
  const exits = {};
  function starteSr() {
    const p = spawn(process.execPath, [path.join(ROOT, 'server/failover/schiedsrichter.js'), '--port', String(ports.sr), '--schluessel', SCHLUESSEL, '--data', path.join(dir, 'sr'), '--frist-ms', String(FRIST)], { stdio: ['ignore', 'pipe', 'pipe'] });
    p.stdout.on('data', (c) => { logs.sr += c; });
    p.stderr.on('data', (c) => { logs.sr += c; });
    procs.sr = p;
  }
  function starte(name) {
    const env = {
      ...process.env, DATA_DIR: path.join(dir, name), PORT: String(ports[name]), SPERRE_PORT: String(sperren[name]), HOST: '127.0.0.1',
      ADMIN_PASSWORD: 'admin-geheim-1', BAR_PASSWORD: 'bar-geheim-22',
      FAILOVER: 'an', FAILOVER_NAME: name, FAILOVER_SCHLUESSEL: SCHLUESSEL, FAILOVER_FRIST_MS: String(FRIST),
      FAILOVER_PARTNER: name === 'a' ? wege.aB.url : wege.bA.url,
      FAILOVER_SCHIEDSRICHTER: name === 'a' ? wege.aSr.url : wege.bSr.url,
      FAILOVER_ADRESSE_AN: `node -e "require('fs').appendFileSync(process.argv[1], 'an\\n')" ${path.join(dir, `adresse-${name}.txt`)}`,
      FAILOVER_ADRESSE_AUS: `node -e "require('fs').appendFileSync(process.argv[1], 'aus\\n')" ${path.join(dir, `adresse-${name}.txt`)}`,
    };
    const p = spawn(process.execPath, [path.join(ROOT, 'server/index.js'), '--seed'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    p.stdout.on('data', (c) => { logs[name] += c; });
    p.stderr.on('data', (c) => { logs[name] += c; });
    exits[name] = null;
    p.on('exit', (code) => { exits[name] = { code, at: Date.now() }; });
    procs[name] = p;
    return p;
  }
  const health = async (name) => (await json(`http://127.0.0.1:${ports[name]}/api/health`, { timeout: 800 })).data;
  const rolle = async (name) => { const h = await health(name); return h && h.failover ? h.failover.rolle : null; };
  const adresse = (name) => { try { return fs.readFileSync(path.join(dir, `adresse-${name}.txt`), 'utf8').trim().split('\n'); } catch { return []; } };
  t.after(() => {
    for (const p of Object.values(procs)) { try { p.kill('SIGKILL'); } catch { /* weg */ } }
    for (const w of Object.values(wege)) w.close();
    if (process.env.FAILOVER_LOG) console.log(logs);
  });
  starteSr();
  starte('a');
  starte('b');
  return { dir, ports, wege, procs, logs, exits, starte, starteSr, health, rolle, adresse };
}

// Sitzung als Bar/Admin an einem Server
function sitzung(port) {
  let cookie = '';
  return async (method, url, body) => {
    try {
      const res = await fetch(`http://127.0.0.1:${port}${url}`, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(4000) });
      const sc = res.headers.get('set-cookie');
      if (sc) cookie = sc.split(';')[0];
      let data = null;
      try { data = await res.json(); } catch { data = null; }
      return { status: res.status, data };
    } catch (err) { return { status: 0, error: err.message }; }
  };
}

async function veranstaltungOeffnen(port) {
  const s = sitzung(port);
  assert.equal((await s('POST', '/api/login', { password: 'admin-geheim-1' })).status, 200);
  const evs = (await s('GET', '/api/admin/events')).data;
  const ev = (evs.events || evs)[0];
  for (const step of ['activate', 'open']) {
    const r = await s('POST', `/api/admin/events/${ev.id}/${step}`, { force: true });
    assert.ok([200, 409].includes(r.status), JSON.stringify(r.data));
  }
  return { s, eventId: ev.id };
}

async function bestellen(s, eventId, key) {
  const state = (await s('GET', '/api/bar/state')).data;
  const item = state.event.drinks.find((d) => d.status === 'published');
  return s('POST', '/api/bar/orders', { eventId, itemIds: [item.id], idempotencyKey: key });
}

test('Absturz des aktiven Servers: Ersatz übernimmt mit allen Bestellungen, alter Server holt danach auf', { skip, timeout: 90000 }, async (t) => {
  const v = await aufbau(t);
  await warteBis(async () => (await v.rolle('a')) === 'aktiv', 20000, 'a aktiv');
  assert.equal(await v.rolle('b'), 'bereit');
  await warteBis(async () => { const h = await v.health('a'); return h.failover.ersatzAktuell; }, 20000, 'Ersatz aktuell');
  assert.deepEqual(v.adresse('a').slice(-1), ['an']);

  const { s, eventId } = await veranstaltungOeffnen(v.ports.a);
  const nummern = [];
  for (let i = 0; i < 3; i++) {
    const r = await bestellen(s, eventId, `k${i}`);
    assert.ok(ok(r), JSON.stringify(r.data));
    nummern.push(r.data.order.number);
  }
  // Ersatz beantwortet keine Bestellungen
  assert.equal((await json(`http://127.0.0.1:${v.ports.b}/api/bar/state`)).status, 503);

  // Hauptserver fällt hart aus
  const weg = Date.now();
  v.procs.a.kill('SIGKILL');
  await warteBis(async () => (await v.rolle('b')) === 'aktiv', 20000, 'b übernimmt');
  const dauer = Date.now() - weg;
  assert.ok(dauer < 6 * FRIST, `Übernahme dauerte ${dauer} ms`);
  assert.deepEqual(v.adresse('b').slice(-1), ['an']);
  const h = await v.health('b');
  assert.ok(h.failover.uebernommenUm);

  // Alle Bestellungen da, Bar-Anmeldung gilt weiter, Nummern laufen weiter
  const sb = sitzung(v.ports.b);
  assert.equal((await sb('POST', '/api/login', { password: 'admin-geheim-1' })).status, 200);
  const state = (await sb('GET', '/api/bar/state')).data;
  assert.deepEqual(state.orders.map((o) => o.number).sort(), [...nummern].sort());
  assert.ok(state.failover.uebernommenUm, 'Bar sieht den Wechsel');
  // Gerät wiederholt eine Bestellung mit demselben Schlüssel: keine Doppelbestellung
  const wieder = await bestellen(sb, eventId, 'k2');
  assert.equal(wieder.data.order.number, nummern[2]);
  const neu = await bestellen(sb, eventId, 'k3');
  assert.ok(ok(neu));
  assert.ok(!nummern.includes(neu.data.order.number));

  // Alter Server kommt zurück: wird Ersatz, holt auf, Ersatz wieder aktuell
  v.starte('a');
  await warteBis(async () => (await v.rolle('a')) === 'bereit', 20000, 'a bereit');
  await warteBis(async () => (await v.health('b')).failover.ersatzAktuell, 20000, 'a aktuell');
  assert.equal(await v.rolle('b'), 'aktiv');

  // Und wieder zurück: b fällt aus, a übernimmt mit der Bestellung, die b angenommen hat
  v.procs.b.kill('SIGKILL');
  await warteBis(async () => (await v.rolle('a')) === 'aktiv', 20000, 'a übernimmt wieder');
  const sa = sitzung(v.ports.a);
  assert.equal((await sa('POST', '/api/login', { password: 'admin-geheim-1' })).status, 200);
  const st2 = (await sa('GET', '/api/bar/state')).data;
  assert.ok(st2.orders.some((o) => o.number === neu.data.order.number));
  assert.equal(st2.orders.length, 4);
});

test('Netz getrennt: der abgeschnittene Server hört auf, bevor der Ersatz übernimmt; unbestätigte Buchung geht nicht durch', { skip, timeout: 90000 }, async (t) => {
  const v = await aufbau(t);
  await warteBis(async () => (await v.rolle('a')) === 'aktiv', 20000, 'a aktiv');
  await warteBis(async () => (await v.health('a')).failover.ersatzAktuell, 20000, 'Ersatz aktuell');
  const { s, eventId } = await veranstaltungOeffnen(v.ports.a);
  assert.ok(ok(await bestellen(s, eventId, 'vorher')));

  // a verliert Schiedsrichter und Ersatz (Geräte erreichen a im Test weiterhin direkt)
  v.wege.aSr.trennen();
  v.wege.aB.trennen();
  v.wege.bA.trennen();
  const r = await bestellen(s, eventId, 'waehrend');
  assert.ok(!ok(r), 'Buchung ohne Ersatz und Schiedsrichter darf nicht bestätigt werden');
  await warteBis(async () => v.exits.a, 10000, 'a hört auf');
  assert.equal(v.exits.a.code, 75);
  await warteBis(async () => (await v.rolle('b')) === 'aktiv', 20000, 'b übernimmt');
  // a hat aufgehört, bevor b das Buchungsrecht bekam
  const bAktivSeit = Date.now();
  assert.ok(v.exits.a.at <= bAktivSeit);
  assert.deepEqual(v.adresse('a').slice(-1), ['aus']);
  const sb = sitzung(v.ports.b);
  await sb('POST', '/api/login', { password: 'admin-geheim-1' });
  const nummern = (await sb('GET', '/api/bar/state')).data.orders.map((o) => o.number);
  assert.equal(nummern.length, 1, 'nur die bestätigte Bestellung');
  // Die unbestätigte Bestellung wiederholt das Gerät beim neuen Server: genau einmal
  const r2 = await bestellen(sb, eventId, 'waehrend');
  assert.ok(ok(r2));
  assert.equal((await sb('GET', '/api/bar/state')).data.orders.length, 2);
  assert.match(v.logs.b, /Übernehme das Buchungsrecht/);
});

test('Schiedsrichter fällt aus: Betrieb läuft weiter; fällt dann auch der Ersatz aus, hört der Server auf', { skip, timeout: 90000 }, async (t) => {
  const v = await aufbau(t);
  await warteBis(async () => (await v.rolle('a')) === 'aktiv', 20000, 'a aktiv');
  await warteBis(async () => (await v.health('a')).failover.ersatzAktuell, 20000, 'Ersatz aktuell');
  const { s, eventId } = await veranstaltungOeffnen(v.ports.a);
  v.procs.sr.kill('SIGKILL');
  await sleep(3 * FRIST);
  assert.equal(await v.rolle('a'), 'aktiv');
  assert.equal(await v.rolle('b'), 'bereit');
  assert.ok(ok(await bestellen(s, eventId, 'ohne-sr')));
  // Ersatz weg: Ausfall nicht vom Netzproblem zu unterscheiden, also aufhören
  v.procs.b.kill('SIGKILL');
  await warteBis(async () => v.exits.a, 10000, 'a hört auf');
  assert.equal(v.exits.a.code, 75);
});

test('Ersatz fällt aus: aktiver Server meldet es und bucht allein weiter; Ersatz kommt zurück und holt auf', { skip, timeout: 90000 }, async (t) => {
  const v = await aufbau(t);
  await warteBis(async () => (await v.rolle('a')) === 'aktiv', 20000, 'a aktiv');
  await warteBis(async () => (await v.health('a')).failover.ersatzAktuell, 20000, 'Ersatz aktuell');
  const { s, eventId } = await veranstaltungOeffnen(v.ports.a);
  v.procs.b.kill('SIGKILL');
  const r = await bestellen(s, eventId, 'allein');
  assert.ok(ok(r), JSON.stringify(r.data));
  assert.equal((await v.health('a')).failover.ersatzAktuell, false);
  // Schiedsrichter weiß Bescheid: der veraltete Ersatz dürfte nicht übernehmen
  const st = await json(`http://127.0.0.1:${v.ports.sr}/schiedsrichter/status`, { headers: { 'x-failover-schluessel': SCHLUESSEL } });
  assert.equal(st.data.ersatzAktuell, false);
  for (let i = 0; i < 5; i++) assert.ok(ok(await bestellen(s, eventId, `allein${i}`)));
  v.starte('b');
  await warteBis(async () => (await v.health('a')).failover.ersatzAktuell, 20000, 'b wieder aktuell');
  v.procs.a.kill('SIGKILL');
  await warteBis(async () => (await v.rolle('b')) === 'aktiv', 20000, 'b übernimmt');
  const sb = sitzung(v.ports.b);
  await sb('POST', '/api/login', { password: 'admin-geheim-1' });
  assert.equal((await sb('GET', '/api/bar/state')).data.orders.length, 6);
});
