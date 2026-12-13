'use strict';
// Regeln des Schiedsrichters (mit nachgestellter Uhr) und die Weiterleitung für reine Windows-Aufbauten
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createSchiedsrichter, createWeiterleitung, parseKnoten } = require('../server/failover/schiedsrichter');
const { loadConfig } = require('../server/config');

const S = 'test-schluessel-0123456789';
function aufbau(dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-sr-'))) {
  const uhr = { t: 1000 };
  const sr = createSchiedsrichter({ schluessel: S, dataDir: dir, fristMs: 6000, log: () => {}, jetzt: () => uhr.t });
  return { sr, uhr, dir };
}

test('erster Start: wartet auf beide und wählt den neuesten Stand', () => {
  const { sr, uhr } = aufbau();
  assert.equal(sr.anfrage({ name: 'b', epoch: 2, seq: 50 }).erteilt, false); // wartet auf a
  assert.equal(sr.anfrage({ name: 'a', epoch: 2, seq: 40 }).erteilt, false); // b ist neuer
  const r = sr.anfrage({ name: 'b', epoch: 2, seq: 50 });
  assert.deepEqual([r.erteilt, r.epoch], [true, 3]);
  // Nur einer meldet sich: nach der Anlaufzeit bekommt er es
  const x = aufbau();
  assert.equal(x.sr.anfrage({ name: 'a' }).erteilt, false);
  x.uhr.t += 13000;
  assert.equal(x.sr.anfrage({ name: 'a' }).erteilt, true);
  assert.equal(uhr.t, 1000);
});

test('Übergabe nur nach Frist plus Spanne und nur an einen aktuellen Ersatz; Zustand überlebt Neustart', () => {
  const { sr, uhr, dir } = aufbau();
  sr.anfrage({ name: 'a' }); sr.anfrage({ name: 'b' });
  uhr.t += 13000;
  assert.equal(sr.anfrage({ name: 'a' }).erteilt, true);
  assert.equal(sr.anfrage({ name: 'b' }).erteilt, false);
  uhr.t += 7000; // Frist abgelaufen, Spanne noch nicht
  assert.equal(sr.anfrage({ name: 'b' }).erteilt, false);
  uhr.t += 2000; // Frist + Spanne vorbei, aber Ersatz nicht als aktuell gemeldet
  assert.match(sr.anfrage({ name: 'b' }).grund, /nicht auf dem aktuellen Stand/);
  // a verlängert und meldet b aktuell
  assert.equal(sr.anfrage({ name: 'a', epoch: 1, ersatzAktuell: true }).ersatzAktuell, true);
  uhr.t += 5000;
  assert.equal(sr.anfrage({ name: 'b' }).erteilt, false, 'Frist läuft noch');
  uhr.t += 4000;
  const r = sr.anfrage({ name: 'b' });
  assert.deepEqual([r.erteilt, r.epoch, r.wechsel, r.ersatzAktuell], [true, 2, true, false]);
  // Alter Inhaber kommt zurück: kein Recht mehr
  assert.equal(sr.anfrage({ name: 'a', epoch: 1 }).holder, 'b');
  assert.equal(sr.anfrage({ name: 'a', epoch: 1 }).erteilt, false);
  // Neustart des Schiedsrichters: Inhaber und Amtszeit bleiben, Frist läuft neu
  const neu = createSchiedsrichter({ schluessel: S, dataDir: dir, fristMs: 6000, log: () => {}, jetzt: () => uhr.t });
  assert.deepEqual([neu.status().holder, neu.status().epoch], ['b', 2]);
  assert.equal(neu.anfrage({ name: 'a' }).erteilt, false);
});

test('Schlüssel und Einstellungen werden geprüft', () => {
  assert.throws(() => createSchiedsrichter({ schluessel: 'kurz', dataDir: os.tmpdir() }), /16 Zeichen/);
  assert.throws(() => createSchiedsrichter({ schluessel: 'HIER-DEN-GEMEINSAMEN-SCHLUESSEL', dataDir: os.tmpdir() }), /Platzhalter/);
  assert.throws(() => parseKnoten('c=http://x:1'), /Format/);
  assert.deepEqual(parseKnoten('a=http://10.0.0.1:8080/,b=http://10.0.0.2:8080'), { a: 'http://10.0.0.1:8080', b: 'http://10.0.0.2:8080' });
  const env = { FAILOVER: 'an', FAILOVER_NAME: 'a', FAILOVER_PARTNER: 'http://10.0.0.2:8080', FAILOVER_SCHIEDSRICHTER: 'http://10.0.0.3:8070', FAILOVER_SCHLUESSEL: S };
  assert.equal(loadConfig({ argv: [], env }).failover.an, true);
  assert.equal(loadConfig({ argv: [], env: {} }).failover.an, false);
  assert.throws(() => loadConfig({ argv: [], env: { ...env, FAILOVER_NAME: 'c' } }), /a oder b/);
  assert.throws(() => loadConfig({ argv: [], env: { ...env, FAILOVER_PARTNER: '' } }), /FAILOVER_PARTNER/);
  assert.throws(() => loadConfig({ argv: [], env: { ...env, FAILOVER_SCHLUESSEL: 'zu-kurz' } }), /16 Zeichen/);
});

test('Weiterleitung geht an den Inhaber und reicht Live-Verbindungen durch', async (t) => {
  const ziele = {};
  for (const name of ['a', 'b']) {
    ziele[name] = http.createServer((req, res) => {
      if (req.url === '/live') { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.write(`data: ${name}\n\n`); return; }
      res.end(JSON.stringify({ name, fwd: req.headers['x-forwarded-for'] }));
    }).listen(0, '127.0.0.1');
    await new Promise((r) => ziele[name].once('listening', r));
  }
  const { sr, uhr } = aufbau();
  const w = http.createServer(createWeiterleitung(sr, { a: `http://127.0.0.1:${ziele.a.address().port}`, b: `http://127.0.0.1:${ziele.b.address().port}` }, { log: () => {} })).listen(0, '127.0.0.1');
  await new Promise((r) => w.once('listening', r));
  t.after(() => { w.closeAllConnections(); w.close(); for (const z of Object.values(ziele)) { z.closeAllConnections(); z.close(); } });
  const url = `http://127.0.0.1:${w.address().port}`;
  assert.equal((await fetch(`${url}/x`)).status, 503); // noch niemand
  sr.anfrage({ name: 'a' }); sr.anfrage({ name: 'b' }); uhr.t += 13000; sr.anfrage({ name: 'a' });
  let r = await (await fetch(`${url}/x`)).json();
  assert.equal(r.name, 'a');
  assert.match(r.fwd, /127\.0\.0\.1/);
  const ctrl = new AbortController();
  const live = await fetch(`${url}/live`, { signal: ctrl.signal });
  const reader = live.body.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /data: a/);
  ctrl.abort();
  sr.anfrage({ name: 'a', epoch: 1, ersatzAktuell: true }); uhr.t += 9000; sr.anfrage({ name: 'b' });
  r = await (await fetch(`${url}/x`)).json();
  assert.equal(r.name, 'b');
});
