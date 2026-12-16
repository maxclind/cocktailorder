'use strict';
// Stellt sicher, dass Hilfeseiten und Änderungsprotokoll mit den Funktionen mitwachsen (siehe CLAUDE.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const HELP = require('../public/js/help-content.js');
const D = require('../server/domain');

const root = path.join(__dirname, '..');
const admin = fs.readFileSync(path.join(root, 'public/js/admin.js'), 'utf8');

test('Hilfe-Version entspricht der obersten Version im CHANGELOG', () => {
  const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
  const top = (/^## (\d+\.\d+\.\d+)/m.exec(changelog) || [])[1];
  assert.ok(top, 'CHANGELOG.md braucht Einträge der Form „## 1.2.3 – Datum“');
  assert.equal(HELP.version, top, 'version in public/js/help-content.js an CHANGELOG.md angleichen');
});

test('Jeder Bereich der Administration hat ein Hilfethema', () => {
  const block = /const SECTIONS = \[([\s\S]*?)\];/.exec(admin)[1];
  const ids = [...block.matchAll(/id: '([a-z]+)'/g)].map((m) => m[1]);
  ids.push('events', 'members', 'system', 'feedback', 'zugaenge');
  const covered = new Set(HELP.topics.flatMap((t) => t.sections));
  const missing = ids.filter((id) => !covered.has(id));
  assert.deepEqual(missing, [], `Bereiche ohne Hilfethema: ${missing.join(', ')}`);
});

test('Jede Einstellung der Veranstaltung ist in einem Hilfethema erklärt', () => {
  const inAdmin = [...admin.matchAll(/['`]settings\.([a-zA-Z]+)/g)].map((m) => m[1]);
  const inModel = Object.keys(D.emptyEvent('x').settings);
  const all = [...new Set([...inAdmin, ...inModel])];
  const covered = new Set(HELP.topics.flatMap((t) => t.covers));
  // Technische Felder ohne eigene Bedienung
  const internal = new Set([]);
  const missing = all.filter((k) => !covered.has(k) && !internal.has(k));
  assert.deepEqual(missing, [], `Einstellungen ohne Hilfe: ${missing.join(', ')} → in help-content.js unter covers eintragen und erklären`);
});

test('Hilfethemen sind vollständig', () => {
  const ids = new Set();
  for (const t of HELP.topics) {
    assert.match(t.id, /^[a-z]+$/);
    assert.ok(!ids.has(t.id), `doppeltes Thema ${t.id}`);
    ids.add(t.id);
    assert.ok(t.title && t.text.length > 80, `Thema ${t.id} braucht Titel und Text`);
  }
});
