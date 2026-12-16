'use strict';
// Windows-Autostart: Die Skripte verweisen aufeinander und auf den Wächter. Legt keine Aufgabe an.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.join(__dirname, '../deploy/windows');
const lies = (f) => fs.readFileSync(path.join(DIR, f), 'utf8');

test('Autostart-Skripte passen zusammen', () => {
  const ps = lies('autostart-einrichten.ps1');
  assert.ok(ps.startsWith('﻿'), 'ohne BOM liest Windows PowerShell 5.1 Umlaute falsch');
  assert.match(ps, /Join-Path \$PSScriptRoot 'server-starten\.cmd'/);
  assert.match(ps, /-AtLogOn/);
  assert.match(ps, /-RunLevel Limited/);
  assert.match(ps, /-ExecutionTimeLimit \(\[TimeSpan\]::Zero\)/, 'sonst beendet Windows die Aufgabe nach 3 Tagen');
  assert.match(lies('autostart-einrichten.bat'), /%~dp0autostart-einrichten\.ps1/);
  const cmd = lies('server-starten.cmd');
  assert.match(cmd, /^node server\\waechter\.js\r?$/m, 'ohne --seed');
  assert.match(cmd, /call "data\\umgebung\.cmd"/);
  for (const f of ['server-starten.cmd', 'autostart-einrichten.bat']) assert.match(lies(f), /^[\x00-\x7f]*$/, `${f} nur ASCII`);
});
