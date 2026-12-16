'use strict';
// Raspberry Pi: Dienstdatei, Installationsskript und Passwort-Einrichtung ohne Serverstart.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const aufraeumen = require('./aufraeumen');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'deploy/raspberrypi');

test('Dienstdatei und Installationsskript passen zusammen', () => {
  const unit = fs.readFileSync(path.join(DIR, 'cocktailbestellung.service'), 'utf8');
  const sh = fs.readFileSync(path.join(DIR, 'install.sh'), 'utf8');
  const val = (k) => (unit.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1];
  assert.equal(val('User'), 'cocktail');
  assert.equal(val('Restart'), 'always');
  assert.equal(val('WantedBy'), 'multi-user.target');
  assert.equal(val('ExecStart'), '/usr/bin/node server/waechter.js');
  assert.ok(fs.existsSync(path.join(ROOT, 'server/waechter.js')));
  const appDir = sh.match(/^APP_DIR=(.*)$/m)[1];
  const dataDir = sh.match(/^DATA_DIR=(.*)$/m)[1];
  assert.equal(val('WorkingDirectory'), appDir);
  assert.equal(val('ReadWritePaths'), dataDir, 'Dienst darf genau ins Datenverzeichnis schreiben');
  assert.match(unit, new RegExp(`^Environment=DATA_DIR=${dataDir}$`, 'm'));
  assert.match(unit, /^ProtectSystem=strict$/m);
  assert.match(unit, /^NoNewPrivileges=true$/m);
  assert.doesNotMatch(unit, /^MemoryDenyWriteExecute=true/m, 'würde Node (JIT) blockieren');
  // Alle Umgebungsvariablen, die Dienst und Beispiel-Einstellungen nennen, kennt server/config.js
  const config = fs.readFileSync(path.join(ROOT, 'server/config.js'), 'utf8');
  const names = new Set([...unit.matchAll(/^Environment=([A-Z_]+)=/gm), ...sh.matchAll(/^# ([A-Z_]+)=/gm)].map((m) => m[1]).filter((n) => n !== 'NODE_ENV'));
  assert.ok(names.size >= 5, [...names].join(','));
  for (const n of names) assert.ok(config.includes(`'${n}'`), `unbekannte Einstellung ${n}`);
  // Skript: Syntax, strikter Modus, Daten werden nie mitkopiert
  execFileSync('bash', ['-n', path.join(DIR, 'install.sh')]);
  assert.match(sh, /^set -euo pipefail$/m);
  assert.match(sh, /--exclude=\.\/data/);
  assert.match(sh, /db-vor-update-/);
  // Windows kennt kein Ausführen-Recht an Dateien
  if (process.platform !== 'win32') assert.ok(fs.statSync(path.join(DIR, 'install.sh')).mode & 0o100, 'install.sh ist ausführbar');
});

test('--nur-passwoerter speichert Passwörter und Beispielveranstaltung, ohne Server zu starten', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-pi-'));
  const env = { ...process.env, DATA_DIR: dir, ADMIN_PASSWORD: 'admin-geheim-1', BAR_PASSWORD: 'bar-geheim-22', PORT: '1' };
  let r = spawnSync(process.execPath, ['server/index.js', '--nur-passwoerter', '--seed'], { cwd: ROOT, env, encoding: 'utf8', timeout: 20000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Passwörter gespeichert/);
  assert.doesNotMatch(r.stdout, /admin-geheim-1|läuft/);
  // Danach meldet sich der Server mit genau diesen Passwörtern an
  const { createApp } = require('../server/app');
  const app = await createApp({ dataDir: dir, log: () => {} });
  const cfg = await app.repo.getConfig();
  assert.ok(cfg.adminPasswordHash && cfg.barPasswordHash);
  assert.equal((await app.repo.listEvents()).length, 1);
  app.server.emit('close');
  // Zu kurzes Passwort: Abbruch mit Fehler
  r = spawnSync(process.execPath, ['server/index.js', '--nur-passwoerter'], { cwd: ROOT, env: { ...env, ADMIN_PASSWORD: 'kurz' }, encoding: 'utf8', timeout: 20000 });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Mindestens/);
  aufraeumen(dir);
});
