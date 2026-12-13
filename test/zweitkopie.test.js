'use strict';
// Zweite Sicherungskopie (BACKUP_DIR2), z. B. auf einem USB-Stick
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRepository } = require('../server/repository');
const { sqliteAvailable } = require('../server/sqlite-repository');
const { loadConfig } = require('../server/config');

for (const storage of ['sqlite', 'json']) {
  test(`${storage}: jede Sicherungskopie landet auch im zweiten Ordner`, { skip: storage === 'sqlite' && !sqliteAvailable() }, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-zk-'));
    const zweit = path.join(dir, 'stick', 'cocktail-sicherung');
    const repo = createRepository({ storage, dataDir: path.join(dir, 'data'), backupDir2: zweit });
    await repo.updateConfig({ test: 1 });
    const kopien = fs.readdirSync(zweit);
    assert.equal(kopien.length, 1, kopien.join(','));
    assert.match(kopien[0], storage === 'sqlite' ? /^db-.*\.sqlite$/ : /^db-.*\.json$/);
    assert.deepEqual(kopien, fs.readdirSync(path.join(dir, 'data', 'backups')).filter((f) => /^db-\d/.test(f)));
    assert.equal(repo.zweitkopie.status.ok, true);
    if (repo.close) repo.close();
  });
}

test('fehlender Stick stört den Betrieb nicht', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-zk-'));
  const keinOrdner = path.join(dir, 'datei');
  fs.writeFileSync(keinOrdner, 'kein Ordner');
  const meldungen = [];
  const orig = console.error;
  console.error = (m) => meldungen.push(String(m));
  try {
    const repo = createRepository({ storage: 'json', dataDir: path.join(dir, 'data'), backupDir2: path.join(keinOrdner, 'x') });
    await repo.updateConfig({ test: 1 });
    assert.equal(repo.zweitkopie.status.ok, false);
    assert.equal((await repo.getConfig()).test, 1, 'Buchung trotzdem gespeichert');
  } finally {
    console.error = orig;
  }
  assert.equal(meldungen.filter((m) => /Zweite Sicherungskopie/.test(m)).length, 1);
});

test('BACKUP_DIR2 aus Umgebung oder Kommandozeile', () => {
  assert.equal(loadConfig({ argv: [], env: {} }).backupDir2, '');
  assert.equal(loadConfig({ argv: [], env: { BACKUP_DIR2: '/media/stick' } }).backupDir2, path.resolve('/media/stick'));
  assert.equal(loadConfig({ argv: ['node', 'x', '--backup-dir2', '/mnt/b'], env: {} }).backupDir2, path.resolve('/mnt/b'));
});
