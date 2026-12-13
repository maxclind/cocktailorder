'use strict';
// Planung und Veranstaltung bleiben getrennt (Max 2026-12-13): Der Veranstaltungscode importiert
// nichts aus der Planung. Einzige Schnittstelle ist server/uebernahme.js (Übernahme-Paket).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SERVER = path.join(__dirname, '..', 'server');
const PUBLIC_JS = path.join(__dirname, '..', 'public', 'js');
const requires = (file) => [...fs.readFileSync(file, 'utf8').matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]);

test('Veranstaltungscode importiert nichts aus der Planung', () => {
  for (const name of fs.readdirSync(SERVER).filter((f) => f.endsWith('.js'))) {
    const reqs = requires(path.join(SERVER, name)).filter((r) => /planung|catalog|katalog/.test(r));
    if (name === 'app.js') assert.deepEqual(reqs, ['./planung/routes'], 'app.js bindet nur die Routen der Planung ein');
    else assert.deepEqual(reqs, [], `${name} darf die Planung nicht kennen`);
  }
  assert.deepEqual(requires(path.join(SERVER, 'uebernahme.js')), ['./domain'], 'Schnittstelle hängt nur am Datenmodell der Veranstaltung');
});

test('Bestellweg liest die Planung nicht', () => {
  const app = fs.readFileSync(path.join(SERVER, 'app.js'), 'utf8');
  assert.equal(/listCatalog|catalogFeePercent/.test(app), false, 'Tabellen der Planung nur über server/planung/');
  for (const name of ['guest.js', 'bar.js', 'monitor.js', 'beleg.js']) {
    assert.equal(fs.readFileSync(path.join(PUBLIC_JS, name), 'utf8').includes('/api/planung'), false, `${name} ruft die Planung nicht auf`);
  }
});
