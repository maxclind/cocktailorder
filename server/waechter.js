#!/usr/bin/env node
'use strict';
// Wächter: startet den Server und startet ihn neu, wenn er abstürzt oder hängt.
//
//   node server/waechter.js [gleiche Schalter wie server/index.js]
//
// Der Wächter hat keine Fachlogik und fasst keine Daten an. Er fragt alle 5 Sekunden /api/health.
// Antwortet der Server dreimal hintereinander nicht, wird er beendet und neu gestartet. Daten gehen
// dabei nicht verloren: Jede Buchung ist gespeichert, bevor ein Gerät sie bestätigt bekommt.
// Startet der Server mehr als 5-mal in 2 Minuten neu (z. B. kaputte Datenbank), gibt der Wächter
// auf und meldet das deutlich, statt endlos neu zu starten.
//
// Die Ausgabe des Servers erscheint im Fenster und zusätzlich in data/logs/server-<datum>.log.
//
// Nur für Tests: WAECHTER_SERVER (anderes Serverskript), WAECHTER_TAKT_MS, WAECHTER_ANLAUF_MS.

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { loadConfig } = require('./config');

const args = process.argv.slice(2);
const SERVER = process.env.WAECHTER_SERVER ? path.resolve(process.env.WAECHTER_SERVER) : path.join(__dirname, 'index.js');

// Nur Passwörter setzen: kein Dauerbetrieb, also ohne Wächter durchreichen
if (args.includes('--nur-passwoerter')) {
  const c = spawn(process.execPath, [SERVER, ...args], { stdio: 'inherit' });
  c.on('exit', (code) => process.exit(code == null ? 1 : code));
  return;
}

let config;
try {
  config = loadConfig();
} catch (err) {
  console.error(`Start abgebrochen: ${err.message}`);
  process.exit(1);
}

const TAKT_MS = Number(process.env.WAECHTER_TAKT_MS) || 5000; // so oft wird gefragt
const ANTWORT_MS = Math.min(3000, TAKT_MS); // so lange darf eine Antwort dauern
const FEHLVERSUCHE = 3; // so viele Fehlversuche hintereinander lösen den Neustart aus
const ANLAUF_MS = Number(process.env.WAECHTER_ANLAUF_MS) || 120000; // so lange darf der Start dauern (Umstellung großer Daten)
const MAX_NEUSTARTS = 5;
const NEUSTART_FENSTER_MS = 2 * 60 * 1000;
const host = !config.host || config.host === '0.0.0.0' || config.host === '::' ? '127.0.0.1' : config.host;

// Protokolldatei: data/logs/server-JJJJ-MM-TT.log
const logDir = path.join(config.dataDir, 'logs');
function logFile() { return path.join(logDir, `server-${new Date().toISOString().slice(0, 10)}.log`); }
function schreibe(text) {
  try {
    fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(logFile(), text);
  } catch { /* Protokoll ist nur Hilfe, der Betrieb geht vor */ }
}
function melde(text) {
  const zeile = `[Wächter ${new Date().toLocaleTimeString('de-DE')}] ${text}`;
  console.log(zeile);
  schreibe(`${new Date().toISOString()} ${zeile}\n`);
}

let kind = null;
let gesund = false; // hat der aktuelle Server schon einmal geantwortet?
let fehlversuche = 0;
let gestartetUm = 0;
let beenden = false;
let neustartGeplant = false;
const neustarts = [];

function start() {
  neustartGeplant = false;
  gesund = false;
  fehlversuche = 0;
  gestartetUm = Date.now();
  kind = spawn(process.execPath, [SERVER, ...args], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CB_WAECHTER: '1' } });
  const weiter = (ziel) => (chunk) => { ziel.write(chunk); schreibe(chunk); };
  kind.stdout.on('data', weiter(process.stdout));
  kind.stderr.on('data', weiter(process.stderr));
  const dieses = kind;
  kind.on('exit', (code, signal) => {
    if (dieses !== kind) return;
    kind = null;
    if (beenden) { process.exit(0); return; }
    const warGesund = gesund;
    if (!warGesund && code === 1) {
      // Startfehler (Einstellung, Datenbank einer neueren Version …): Neustart hilft nicht
      melde('Der Server konnte nicht starten (Meldung siehe oben). Kein Neustart.');
      process.exit(1);
      return;
    }
    melde(`Server beendet (${signal ? `Signal ${signal}` : `Code ${code}`}). Neustart …`);
    neustart();
  });
}

function neustart() {
  if (neustartGeplant || beenden) return;
  neustartGeplant = true;
  const jetzt = Date.now();
  while (neustarts.length && jetzt - neustarts[0] > NEUSTART_FENSTER_MS) neustarts.shift();
  neustarts.push(jetzt);
  if (neustarts.length > MAX_NEUSTARTS) {
    melde('');
    melde('!!! Der Server ist in 2 Minuten mehr als 5-mal ausgefallen. Der Wächter gibt auf. !!!');
    melde('!!! Bitte die Meldungen oben ansehen und den Rechner neu starten. Weiterarbeiten auf Papier (P-Nummern). !!!');
    melde('');
    beenden = true;
    if (kind) kind.kill('SIGKILL');
    process.exitCode = 1;
    setTimeout(() => process.exit(1), 500).unref();
    return;
  }
  // Kurz warten, damit Port und Datenbank frei sind; bei wiederholtem Ausfall etwas länger
  setTimeout(start, Math.min(5000, 500 * neustarts.length));
}

function frage() {
  return new Promise((resolve) => {
    const req = http.get({ host, port: config.port, path: '/api/health', timeout: ANTWORT_MS, headers: { 'x-cb-waechter': '1' } }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode === 200));
    });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  });
}

async function pruefe() {
  if (!kind || beenden || neustartGeplant) return;
  const ok = await frage();
  if (!kind || beenden || neustartGeplant) return;
  if (ok) {
    if (!gesund) { gesund = true; melde(neustarts.length ? 'Server antwortet wieder.' : 'Server antwortet.'); }
    fehlversuche = 0;
    return;
  }
  // Während des Starts noch nicht zählen
  if (!gesund && Date.now() - gestartetUm < ANLAUF_MS) return;
  fehlversuche++;
  if (fehlversuche < FEHLVERSUCHE) return;
  melde(gesund ? `Server antwortet seit ${Math.round((FEHLVERSUCHE * TAKT_MS) / 1000)} Sekunden nicht. Er wird beendet und neu gestartet.` : 'Server ist nach dem Start nicht erreichbar. Er wird beendet und neu gestartet.');
  const alt = kind;
  kind = null; // der exit-Handler des alten Prozesses meldet nichts mehr
  alt.kill('SIGKILL');
  neustart();
}

setInterval(() => { pruefe().catch(() => {}); }, TAKT_MS);

// Beenden (Strg+C, Fenster schließen, systemd stop): Server sauber beenden lassen, dann selbst gehen
function stopp() {
  if (beenden) return;
  beenden = true;
  if (!kind) process.exit(0);
  // Unter Windows bekommt der Server Strg+C selbst über das gemeinsame Fenster; sonst weiterreichen
  if (process.platform !== 'win32') kind.kill('SIGTERM');
  setTimeout(() => { if (kind) kind.kill('SIGKILL'); process.exit(0); }, 5000).unref();
}
process.on('SIGINT', stopp);
process.on('SIGTERM', stopp);
process.on('SIGHUP', stopp);
if (process.platform === 'win32') process.on('SIGBREAK', stopp);

melde(`Wächter aktiv: Der Server wird bei Absturz oder Hänger automatisch neu gestartet. Protokoll: ${logDir}`);
start();
