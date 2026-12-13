#!/usr/bin/env node
'use strict';
// Schiedsrichter der Ausfallsicherung: vergibt das Buchungsrecht an genau einen der beiden Server.
//
//   node server/failover/schiedsrichter.js --port 8090 --schluessel <geheim> [--data ./schiedsrichter-daten]
//          [--frist-ms 6000] [--weiterleitung-port 8080 --knoten a=http://192.168.178.21:8080,b=http://192.168.178.22:8080]
//   (gleich als Umgebungsvariablen: SCHIEDSRICHTER_PORT, FAILOVER_SCHLUESSEL, SCHIEDSRICHTER_DATEN,
//    FAILOVER_FRIST_MS, WEITERLEITUNG_PORT, FAILOVER_KNOTEN)
//
// Regeln (siehe docs/FAILOVER.md):
// - Das Buchungsrecht hat eine Frist (Standard 6 s) und wird vom aktiven Server jede Sekunde verlängert.
// - Der andere Server bekommt es erst, wenn die Frist plus eine Sicherheitsspanne abgelaufen ist UND der
//   aktive Server ihn zuletzt als „aktuell“ gemeldet hat (er hat jede bestätigte Buchung).
// - Jede Übergabe erhöht die Amtszeit (epoch).
// - Beim allerersten Start (kein Zustand gespeichert) bekommt der Server mit dem neuesten Datenstand das Recht.
// Der Schiedsrichter hat keine Fachdaten. Sein Zustand (wer, Amtszeit, aktuell) liegt in schiedsrichter.json.
//
// Weiterleitung (für reine Windows-Aufbauten ohne gemeinsame Adresse): Auf WEITERLEITUNG_PORT nimmt der
// Schiedsrichter alle Anfragen der Geräte an und reicht sie an den Server mit dem Buchungsrecht weiter.

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { schluesselOk, leseJson, sende } = require('./netz');

const NAMEN = ['a', 'b'];

function createSchiedsrichter({ schluessel, dataDir, fristMs = 6000, log = console.log, jetzt = () => performance.now() }) {
  if (!schluessel || String(schluessel).length < 16 || /^HIER-/.test(schluessel)) throw new Error('FAILOVER_SCHLUESSEL fehlt, ist noch der Platzhalter oder kürzer als 16 Zeichen.');
  const spanne = Math.round(fristMs / 3);
  const anlaufMs = 2 * fristMs; // so lange wartet der allererste Start auf beide Server
  fs.mkdirSync(dataDir, { recursive: true });
  const datei = path.join(dataDir, 'schiedsrichter.json');
  const gestartet = jetzt();
  // holder: Name mit Buchungsrecht; epoch: Amtszeit; ersatzAktuell: Ersatz hat jede bestätigte Buchung
  let zustand = { holder: null, epoch: 0, ersatzAktuell: false, seit: null };
  if (fs.existsSync(datei)) {
    try { zustand = { ...zustand, ...JSON.parse(fs.readFileSync(datei, 'utf8')) }; } catch (err) { log(`Schiedsrichter: ${datei} unlesbar (${err.message}), starte leer.`); }
  }
  // Nach einem Neustart des Schiedsrichters läuft die Frist des bisherigen Inhabers neu an.
  let fristBis = zustand.holder ? jetzt() + fristMs : 0;
  const gemeldet = {}; // name → { epoch, seq, at } für den allerersten Start
  const zuletzt = {}; // name → Zeitpunkt der letzten Anfrage (nur Anzeige)

  function speichern() {
    const tmp = `${datei}.tmp`;
    const fd = fs.openSync(tmp, 'w');
    try { fs.writeSync(fd, JSON.stringify(zustand)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, datei);
  }

  const besser = (x, y) => (x.epoch !== y.epoch ? x.epoch > y.epoch : x.seq !== y.seq ? x.seq > y.seq : x.name < y.name);

  // Anfrage eines Servers: verlängern (Inhaber) oder übernehmen (anderer). Liefert die Antwort.
  function anfrage({ name, epoch = 0, seq = 0, ersatzAktuell }) {
    if (!NAMEN.includes(name)) return { erteilt: false, grund: 'Unbekannter Name (a oder b).' };
    const t = jetzt();
    zuletzt[name] = Date.now();
    if (zustand.holder === name) {
      fristBis = t + fristMs;
      if (typeof ersatzAktuell === 'boolean' && ersatzAktuell !== zustand.ersatzAktuell && Number(epoch) === zustand.epoch) {
        zustand.ersatzAktuell = ersatzAktuell;
        speichern();
        log(`Schiedsrichter: Ersatz ist ${ersatzAktuell ? 'aktuell' : 'nicht aktuell'} (Amtszeit ${zustand.epoch}).`);
      }
      return { erteilt: true, holder: name, epoch: zustand.epoch, fristMs, ersatzAktuell: zustand.ersatzAktuell };
    }
    if (zustand.holder) {
      if (t < fristBis + spanne) return { erteilt: false, holder: zustand.holder, epoch: zustand.epoch, grund: 'Buchungsrecht ist vergeben.' };
      if (!zustand.ersatzAktuell) return { erteilt: false, holder: zustand.holder, epoch: zustand.epoch, grund: 'Dieser Server ist nicht auf dem aktuellen Stand und darf nicht übernehmen.' };
      const alt = zustand.holder;
      zustand = { holder: name, epoch: zustand.epoch + 1, ersatzAktuell: false, seit: new Date().toISOString() };
      fristBis = t + fristMs;
      speichern();
      log(`Schiedsrichter: ${name} übernimmt von ${alt} (Amtszeit ${zustand.epoch}).`);
      return { erteilt: true, holder: name, epoch: zustand.epoch, fristMs, wechsel: true, ersatzAktuell: false };
    }
    // Allererster Start: auf beide warten (höchstens anlaufMs), dann den neuesten Stand wählen
    gemeldet[name] = { name, epoch: Number(epoch) || 0, seq: Number(seq) || 0, at: t };
    const kandidaten = Object.values(gemeldet).filter((g) => t - g.at < 3 * fristMs);
    if (kandidaten.length < NAMEN.length && t - gestartet < anlaufMs) return { erteilt: false, holder: null, epoch: 0, grund: 'Warte auf den zweiten Server.' };
    const best = kandidaten.reduce((a, b) => (besser(a, b) ? a : b));
    if (best.name !== name) return { erteilt: false, holder: null, epoch: 0, grund: `Server ${best.name} hat den neueren Stand.` };
    zustand = { holder: name, epoch: Math.max(...kandidaten.map((k) => k.epoch)) + 1, ersatzAktuell: false, seit: new Date().toISOString() };
    fristBis = t + fristMs;
    speichern();
    log(`Schiedsrichter: erster Start, ${name} bekommt das Buchungsrecht (Amtszeit ${zustand.epoch}).`);
    return { erteilt: true, holder: name, epoch: zustand.epoch, fristMs, ersatzAktuell: false };
  }

  function status() {
    const rest = zustand.holder ? Math.max(0, Math.round(fristBis - jetzt())) : 0;
    return { holder: zustand.holder, epoch: zustand.epoch, ersatzAktuell: zustand.ersatzAktuell, seit: zustand.seit, fristRestMs: rest, fristMs, zuletzt };
  }

  async function handler(req, res) {
    const p = new URL(req.url, 'http://x').pathname;
    if (req.method === 'GET' && p === '/api/health') return sende(res, 200, { ok: true, rolle: 'schiedsrichter' });
    if (!p.startsWith('/schiedsrichter/')) return sende(res, 404, { error: 'Nicht gefunden' });
    if (!schluesselOk(req, schluessel)) return sende(res, 401, { error: 'Schlüssel fehlt oder falsch' });
    try {
      if (req.method === 'GET' && p === '/schiedsrichter/status') return sende(res, 200, status());
      if (req.method === 'POST' && p === '/schiedsrichter/anfrage') return sende(res, 200, anfrage(await leseJson(req)));
    } catch (err) {
      return sende(res, 400, { error: err.message });
    }
    return sende(res, 404, { error: 'Nicht gefunden' });
  }

  return { anfrage, status, handler, get zustand() { return zustand; } };
}

// Weiterleitung an den Server mit dem Buchungsrecht (alle Pfade, auch Live-Verbindungen)
function createWeiterleitung(sr, knoten, { log = console.log } = {}) {
  return (req, res) => {
    const ziel = sr.zustand.holder && knoten[sr.zustand.holder];
    if (!ziel) { res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '2' }); res.end('Kein Server mit Buchungsrecht. Bitte kurz warten.'); return; }
    const u = new URL(ziel);
    const fwd = String(req.headers['x-forwarded-for'] || '');
    const headers = { ...req.headers, 'x-forwarded-for': (fwd ? `${fwd}, ` : '') + (req.socket.remoteAddress || ''), 'x-forwarded-host': req.headers.host || '', 'x-forwarded-proto': 'http' };
    const auf = http.request({ host: u.hostname, port: u.port || 80, path: req.url, method: req.method, headers }, (antwort) => {
      res.writeHead(antwort.statusCode, antwort.headers);
      antwort.pipe(res);
    });
    auf.on('error', (err) => {
      if (!res.headersSent) { res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '2' }); res.end('Server gerade nicht erreichbar. Bitte kurz warten.'); } else res.destroy();
      log(`Weiterleitung an ${sr.zustand.holder}: ${err.message}`);
    });
    req.on('aborted', () => auf.destroy());
    res.on('close', () => auf.destroy());
    req.pipe(auf);
  };
}

function parseKnoten(s) {
  const out = {};
  for (const teil of String(s || '').split(',').map((x) => x.trim()).filter(Boolean)) {
    const [name, url] = teil.split('=');
    if (!NAMEN.includes(name) || !url) throw new Error(`FAILOVER_KNOTEN: „${teil}“ ist nicht im Format a=http://adresse:port.`);
    new URL(url);
    out[name] = url.replace(/\/+$/, '');
  }
  return out;
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const arg = (n, env, d) => { const i = argv.indexOf(`--${n}`); if (i >= 0 && argv[i + 1]) return argv[i + 1]; return process.env[env] || d; };
  try {
    const port = Number(arg('port', 'SCHIEDSRICHTER_PORT', 8090));
    const fristMs = Number(arg('frist-ms', 'FAILOVER_FRIST_MS', 6000));
    const sr = createSchiedsrichter({ schluessel: arg('schluessel', 'FAILOVER_SCHLUESSEL', ''), dataDir: path.resolve(arg('data', 'SCHIEDSRICHTER_DATEN', path.join(__dirname, '..', '..', 'data', 'schiedsrichter'))), fristMs });
    http.createServer(sr.handler).listen(port, '0.0.0.0', () => console.log(`Schiedsrichter läuft auf Port ${port}. Stand: ${JSON.stringify(sr.status())}`));
    const wport = Number(arg('weiterleitung-port', 'WEITERLEITUNG_PORT', 0));
    if (wport) {
      const knoten = parseKnoten(arg('knoten', 'FAILOVER_KNOTEN', ''));
      if (!knoten.a || !knoten.b) throw new Error('Für die Weiterleitung FAILOVER_KNOTEN=a=http://…,b=http://… angeben.');
      const w = http.createServer(createWeiterleitung(sr, knoten));
      w.requestTimeout = 0;
      w.listen(wport, '0.0.0.0', () => console.log(`Weiterleitung für die Geräte auf Port ${wport} → Server mit Buchungsrecht.`));
    }
    const ende = () => process.exit(0);
    process.on('SIGINT', ende);
    process.on('SIGTERM', ende);
  } catch (err) {
    console.error(`Schiedsrichter: ${err.message}`);
    process.exit(1);
  }
}

module.exports = { createSchiedsrichter, createWeiterleitung, parseKnoten };
