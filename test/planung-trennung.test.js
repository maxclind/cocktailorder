'use strict';
// Planung und Veranstaltung bleiben getrennt (Max 2026-12-13): zwei Programme, zwei Datenbanken,
// Austausch nur über Dateien nach vertrag/. Kein Code der einen Seite lädt Code der anderen.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { builtinModules } = require('node:module');

const ROOT = path.join(__dirname, '..');
const requires = (file) => [...fs.readFileSync(file, 'utf8').matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]);
const jsFiles = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? jsFiles(path.join(dir, e.name)) : e.name.endsWith('.js') ? [path.join(dir, e.name)] : []));
const builtin = (r) => r.startsWith('node:') || builtinModules.includes(r);

test('Veranstaltungsserver lädt nichts aus der Planung', () => {
  for (const file of jsFiles(path.join(ROOT, 'server'))) {
    for (const r of requires(file)) {
      assert.equal(/planung/i.test(r), false, `${path.relative(ROOT, file)} lädt ${r}`);
      if (!r.startsWith('.')) continue;
      const ziel = path.relative(ROOT, path.resolve(path.dirname(file), r)).split(path.sep).join('/');
      assert.match(ziel, /^(server\/|vertrag\/(paket|sperre|verbrauch)$|public\/js\/)/, `${path.relative(ROOT, file)}: außerhalb von server/ nur der Vertrag`);
    }
  }
  assert.deepEqual(requires(path.join(ROOT, 'server', 'uebernahme.js')).sort(), ['../vertrag/paket', './domain', './warenkorb']);
});

test('Planung lädt nichts aus dem Veranstaltungsserver', () => {
  for (const file of jsFiles(path.join(ROOT, 'planung'))) {
    for (const r of requires(file)) {
      const ok = builtin(r) || r.startsWith('./') || /^\.\.\/\.\.\/vertrag\/(paket|sperre|verbrauch)$/.test(r);
      assert.ok(ok, `${path.relative(ROOT, file)} lädt ${r}`);
    }
  }
  for (const name of fs.readdirSync(path.join(ROOT, 'planung', 'public'))) {
    const text = fs.readFileSync(path.join(ROOT, 'planung', 'public', name), 'utf8');
    assert.equal(/\/js\/(common|admin)\.js|\bCB\./.test(text), false, `${name} nutzt keine Dateien der Veranstaltung`);
  }
});

test('Vertrag hängt nur an Node selbst und passt zum Datenmodell der Veranstaltung', () => {
  for (const file of jsFiles(path.join(ROOT, 'vertrag'))) {
    for (const r of requires(file)) assert.ok(builtin(r) || r === './paket', `${path.relative(ROOT, file)} lädt ${r}`);
  }
  const V = require('../vertrag/paket');
  const D = require('../server/domain');
  assert.deepEqual([...V.ALLERGEN_IDS].sort(), D.ALLERGENS.map((a) => a.id).sort());
  assert.deepEqual([...V.ITEM_KINDS].sort(), [...D.ITEM_KINDS].sort());
  const drink = D.emptyDrink();
  for (const k of V.PAKET_FELDER) assert.ok(k in drink, `Paketfeld ${k} fehlt im Artikel`);
});

test('Seiten der Veranstaltung rufen die Planung nicht auf', () => {
  for (const file of jsFiles(path.join(ROOT, 'public', 'js'))) {
    const text = fs.readFileSync(file, 'utf8');
    assert.equal(/\/api\/planung|href="\/planung/.test(text), false, `${path.basename(file)} ruft die Planung auf`);
  }
  assert.equal(fs.existsSync(path.join(ROOT, 'public', 'planung.html')), false);
});

test('Beide Startpunkte belegen die gemeinsame Sperre', () => {
  assert.match(fs.readFileSync(path.join(ROOT, 'server', 'index.js'), 'utf8'), /sperre\.belegen\('Der Veranstaltungsserver'\)/);
  assert.match(fs.readFileSync(path.join(ROOT, 'planung', 'server', 'index.js'), 'utf8'), /sperre\.belegen\('Die Planung'\)/);
});
