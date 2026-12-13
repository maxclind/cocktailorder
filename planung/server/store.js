'use strict';
// Speicher der Planung: eigene SQLite-Datei (Standard data/planung/planung.sqlite), getrennt von der
// Datenbank des Veranstaltungsservers. Tabelle eintraege: Rezepte (typ product) und Zutatenpreise
// (typ ingredient) als JSON; Tabelle einstellungen: z. B. Kartengebühr.
// Vor jedem Start und danach alle 30 Minuten (bei Änderungen) eine Kopie in backups/ (die letzten 30 bleiben).

const fs = require('node:fs');
const path = require('node:path');

function loadSqlite() {
  const orig = process.emitWarning;
  process.emitWarning = function (w, ...rest) {
    if (/sqlite/i.test(String((w && w.message) || w))) return undefined;
    return orig.call(process, w, ...rest);
  };
  try { return require('node:sqlite'); } catch { return null; } finally { process.emitWarning = orig; }
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS eintraege (id TEXT PRIMARY KEY, typ TEXT NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS einstellungen (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
`;
const BACKUP_EVERY_MS = 30 * 60 * 1000;
const KEEP_BACKUPS = 30;

class PlanungStore {
  constructor(dataDir) {
    const sqlite = loadSqlite();
    if (!sqlite) throw new Error('Die Planung braucht Node.js 22.13 oder neuer (eingebautes SQLite).');
    fs.mkdirSync(dataDir, { recursive: true });
    this.dir = dataDir;
    this.file = path.join(dataDir, 'planung.sqlite');
    this.db = new sqlite.DatabaseSync(this.file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
    this.db.exec(SCHEMA);
    this.db.prepare('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)').run('format', '1');
    this.dirty = false;
    this.backup('start');
    this.timer = setInterval(() => { if (this.dirty) this.backup('auto'); }, BACKUP_EVERY_MS);
    this.timer.unref();
  }

  list() { return this.db.prepare('SELECT data FROM eintraege').all().map((r) => JSON.parse(r.data)); }
  putMany(list) {
    const st = this.db.prepare('INSERT INTO eintraege (id, typ, data) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET typ = excluded.typ, data = excluded.data');
    this.tx(() => { for (const e of list) st.run(e.id, e.type, JSON.stringify(e)); });
  }
  deleteMany(ids) {
    const st = this.db.prepare('DELETE FROM eintraege WHERE id = ?');
    this.tx(() => { for (const id of ids) st.run(id); });
  }
  // Mehrere Änderungen gemeinsam: alles oder nichts
  tx(fn) {
    if (this.inTx) { fn(); return; } // innerhalb einer laufenden Transaktion
    this.db.exec('BEGIN IMMEDIATE');
    this.inTx = true;
    try { fn(); this.db.exec('COMMIT'); this.dirty = true; } catch (err) { this.db.exec('ROLLBACK'); throw err; } finally { this.inTx = false; }
  }
  get(key, fallback = null) {
    const r = this.db.prepare('SELECT value FROM einstellungen WHERE key = ?').get(key);
    return r ? JSON.parse(r.value) : fallback;
  }
  set(key, value) { this.db.prepare('INSERT INTO einstellungen (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value)); this.dirty = true; }

  // Konsistente Kopie (auch bei laufendem Programm)
  backup(reason) {
    const dir = path.join(this.dir, 'backups');
    fs.mkdirSync(dir, { recursive: true });
    const name = `planung-${new Date().toISOString().replace(/[:.]/g, '-')}-${reason}.sqlite`;
    try {
      this.db.exec(`VACUUM INTO '${path.join(dir, name).replace(/'/g, "''")}'`);
      this.dirty = false;
      const all = fs.readdirSync(dir).filter((f) => /^planung-.*\.sqlite$/.test(f)).sort();
      for (const f of all.slice(0, Math.max(0, all.length - KEEP_BACKUPS))) fs.rmSync(path.join(dir, f), { force: true });
    } catch { /* Sicherung darf den Betrieb der Planung nicht stoppen */ }
  }
  close() {
    clearInterval(this.timer);
    try { this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* egal */ }
    this.db.close();
  }
}

module.exports = { PlanungStore };
