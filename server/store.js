'use strict';
// Dauerhafte Speicherung als JSON-Datei mit atomarem Schreiben (temp-Datei + fsync + rename).
// Jede Änderung wird sofort geschrieben, bevor der Server antwortet. Zusätzlich entstehen
// regelmäßige Sicherungskopien in data/backups/.

const fs = require('node:fs');
const path = require('node:path');

const SCHEMA_VERSION = 2;
const DEFAULT_TENANT = 'local';

// Umstellungen des Speicherformats, der Reihe nach. Vor der ersten Umstellung wird db.json
// nach backups/db-vor-schema-<n>-<zeit>.json kopiert.
const MIGRATIONS = {
  // 2: Mandanten-ID an Veranstaltungen, Sitzungen, Mitgliedern und Medien (lokal genau ein Mandant)
  2(data, { mediaDir }) {
    data.tenants = Array.isArray(data.tenants) && data.tenants.length ? data.tenants : [{ id: DEFAULT_TENANT, name: 'Lokal' }];
    for (const e of data.events) e.tenantId = e.tenantId || DEFAULT_TENANT;
    for (const m of data.members) m.tenantId = m.tenantId || DEFAULT_TENANT;
    for (const sess of Object.values(data.sessions)) sess.tenantId = sess.tenantId || DEFAULT_TENANT;
    const known = new Set((data.media || []).map((x) => x.name));
    data.media = data.media || [];
    data.feedback = data.feedback || [];
    let files = [];
    try { files = fs.readdirSync(mediaDir); } catch { /* kein Medienordner */ }
    for (const name of files) {
      if (known.has(name) || name.startsWith('.')) continue;
      let createdAt = null;
      try { createdAt = fs.statSync(path.join(mediaDir, name)).mtime.toISOString(); } catch { /* egal */ }
      data.media.push({ name, tenantId: DEFAULT_TENANT, createdAt });
    }
  },
};

class Store {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.file = path.join(dataDir, 'db.json');
    this.backupDir = path.join(dataDir, 'backups');
    this.mediaDir = path.join(dataDir, 'media');
    fs.mkdirSync(this.backupDir, { recursive: true });
    fs.mkdirSync(this.mediaDir, { recursive: true });
    this.lastBackup = 0;
    this.migratedFrom = null;
    this.data = this.load();
  }

  load() {
    if (!fs.existsSync(this.file)) {
      return { schemaVersion: SCHEMA_VERSION, tenants: [{ id: DEFAULT_TENANT, name: 'Lokal' }], activeEventId: null, events: [], orders: [], offerClicks: {}, donationClicks: {}, sessions: {}, config: {}, members: [], media: [], feedback: [] };
    }
    const raw = fs.readFileSync(this.file, 'utf8');
    const data = JSON.parse(raw);
    data.offerClicks = data.offerClicks || {};
    data.donationClicks = data.donationClicks || {};
    data.sessions = data.sessions || {};
    data.config = data.config || {};
    data.orders = data.orders || [];
    data.events = data.events || [];
    data.members = data.members || [];
    data.media = data.media || [];
    const from = Number(data.schemaVersion) || 1;
    if (from > SCHEMA_VERSION) {
      throw new Error(`Die Datei ${this.file} stammt von einer neueren Programmversion (Speicherformat ${from}, dieses Programm kennt ${SCHEMA_VERSION}). Bitte das Programm aktualisieren.`);
    }
    if (from < SCHEMA_VERSION) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      fs.copyFileSync(this.file, path.join(this.backupDir, `db-vor-schema-${SCHEMA_VERSION}-${stamp}.json`));
      for (let v = from + 1; v <= SCHEMA_VERSION; v++) if (MIGRATIONS[v]) MIGRATIONS[v](data, { mediaDir: this.mediaDir });
      data.schemaVersion = SCHEMA_VERSION;
      this.migratedFrom = from;
      this.data = data;
      this.save();
    }
    return data;
  }

  save() {
    const tmp = `${this.file}.tmp`;
    const json = JSON.stringify(this.data);
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeSync(fd, json);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, this.file);
    const now = Date.now();
    if (now - this.lastBackup > 5 * 60 * 1000) {
      this.lastBackup = now;
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      try {
        const target = path.join(this.backupDir, `db-${stamp}.json`);
        fs.copyFileSync(this.file, target);
        this.pruneBackups();
        if (this.zweitkopie) this.zweitkopie.kopieren(target);
      } catch (err) {
        console.error('Sicherungskopie fehlgeschlagen:', err.message);
      }
    }
  }

  pruneBackups(keep = 60) {
    const files = fs.readdirSync(this.backupDir).filter((f) => f.startsWith('db-') && !f.startsWith('db-vor-schema-')).sort();
    for (const f of files.slice(0, Math.max(0, files.length - keep))) fs.unlinkSync(path.join(this.backupDir, f));
  }

  getEvent(id) {
    return this.data.events.find((e) => e.id === id) || null;
  }

  activeEvent() {
    return this.getEvent(this.data.activeEventId);
  }

  ordersFor(eventId) {
    return this.data.orders.filter((o) => o.eventId === eventId);
  }
}

module.exports = { Store, SCHEMA_VERSION, DEFAULT_TENANT, MIGRATIONS };
