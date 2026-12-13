'use strict';
// Wächter: Neustart nach Absturz und nach Hänger, kein Neustart bei Startfehler, Aufgeben bei Dauerausfall.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
}

async function health(port) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(500) });
    return r.ok ? r.json() : null;
  } catch { return null; }
}

async function warteBis(fn, ms = 15000) {
  const ende = Date.now() + ms;
  while (Date.now() < ende) { const v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('Zeit abgelaufen');
}

function starteWaechter(port, dir, extraEnv = {}) {
  const env = { ...process.env, DATA_DIR: dir, WAECHTER_SERVER: path.join(__dirname, 'waechter-testserver.js'), WAECHTER_TAKT_MS: '200', WAECHTER_ANLAUF_MS: '3000', ...extraEnv };
  const p = spawn(process.execPath, [path.join(ROOT, 'server/waechter.js'), '--port', String(port)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  p.out = '';
  p.stdout.on('data', (c) => { p.out += c; });
  p.stderr.on('data', (c) => { p.out += c; });
  return p;
}

test('Wächter startet nach Absturz und nach Hänger neu und schreibt ein Protokoll', async (t) => {
  const port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-waechter-'));
  const w = starteWaechter(port, dir);
  t.after(() => w.kill('SIGKILL'));
  await warteBis(() => /Server antwortet\./.test(w.out));
  const erst = await health(port);

  // Absturz: neuer Prozess antwortet
  await fetch(`http://127.0.0.1:${port}/absturz`);
  const zweit = await warteBis(async () => { const h = await health(port); return h && h.pid !== erst.pid ? h : null; });
  await warteBis(() => /antwortet wieder/.test(w.out));
  assert.notEqual(zweit.pid, erst.pid);
  assert.match(w.out, /Server beendet/);

  // Hänger: Prozess lebt, antwortet aber nicht mehr → wird beendet und neu gestartet
  await fetch(`http://127.0.0.1:${port}/haengen`);
  const dritt = await warteBis(async () => { const h = await health(port); return h && h.pid !== zweit.pid ? h : null; });
  assert.notEqual(dritt.pid, zweit.pid);
  assert.match(w.out, /antwortet seit \d+ Sekunden nicht/);
  assert.throws(() => process.kill(zweit.pid, 0), 'hängender Prozess ist beendet');

  const logs = fs.readdirSync(path.join(dir, 'logs'));
  assert.equal(logs.length, 1);
  const log = fs.readFileSync(path.join(dir, 'logs', logs[0]), 'utf8');
  assert.match(log, /Testserver läuft/);
  assert.match(log, /Wächter/);

  // Beenden: Wächter und Server gehen
  w.kill('SIGTERM');
  await new Promise((r) => w.on('exit', r));
  await warteBis(async () => !(await health(port)));
});

test('Wächter startet bei Startfehler nicht endlos neu', async () => {
  const port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-waechter-'));
  const kaputt = path.join(dir, 'kaputt.js');
  fs.writeFileSync(kaputt, "console.error('Start abgebrochen: Testfehler'); process.exit(1);");
  const w = starteWaechter(port, dir, { WAECHTER_SERVER: kaputt });
  const code = await new Promise((r) => w.on('exit', r));
  assert.equal(code, 1);
  assert.match(w.out, /konnte nicht starten/);
  assert.equal((w.out.match(/Testfehler/g) || []).length, 1);
});

test('Wächter gibt nach zu vielen Ausfällen auf', async () => {
  const port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-waechter-'));
  const absturz = path.join(dir, 'absturz.js');
  // antwortet kurz (gilt als gestartet) und stürzt dann ab
  fs.writeFileSync(absturz, `require('node:http').createServer((q, s) => s.end('{}')).listen(${port}, '127.0.0.1'); setTimeout(() => process.exit(3), 600);`);
  const w = starteWaechter(port, dir, { WAECHTER_SERVER: absturz });
  const code = await new Promise((r) => w.on('exit', r));
  assert.equal(code, 1);
  assert.match(w.out, /gibt auf/);
});

test('echter Server unter dem Wächter: /api/health liest die Datenbank', async (t) => {
  const port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-waechter-'));
  const env = { ...process.env, DATA_DIR: dir, ADMIN_PASSWORD: 'admin-geheim-1', BAR_PASSWORD: 'bar-geheim-22' };
  const w = spawn(process.execPath, [path.join(ROOT, 'server/waechter.js'), '--port', String(port)], { env, stdio: 'ignore' });
  t.after(() => w.kill('SIGKILL'));
  const h = await warteBis(() => health(port), 20000);
  assert.equal(h.ok, true);
  assert.equal(h.zweitkopie, 'aus');
  w.kill('SIGTERM');
  await new Promise((r) => w.on('exit', r));
});
