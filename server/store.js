'use strict';
// Dauerhafte Speicherung als JSON-Datei mit atomarem Schreiben (temp-Datei + fsync + rename).
// Jede Änderung wird sofort geschrieben, bevor der Server antwortet. Zusätzlich entstehen
// regelmäßige Sicherungskopien in data/backups/.

const fs = require('node:fs');
const path = require('node:path');

const SCHEMA_VERSION = 1;

class Store {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.file = path.join(dataDir, 'db.json');
    this.backupDir = path.join(dataDir, 'backups');
    this.mediaDir = path.join(dataDir, 'media');
    fs.mkdirSync(this.backupDir, { recursive: true });
    fs.mkdirSync(this.mediaDir, { recursive: true });
    this.data = this.load();
    this.lastBackup = 0;
  }

  load() {
    if (!fs.existsSync(this.file)) {
      return { schemaVersion: SCHEMA_VERSION, activeEventId: null, events: [], orders: [], offerClicks: {}, donationClicks: {}, sessions: {}, config: {}, members: [] };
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
        fs.copyFileSync(this.file, path.join(this.backupDir, `db-${stamp}.json`));
        this.pruneBackups();
      } catch (err) {
        console.error('Sicherungskopie fehlgeschlagen:', err.message);
      }
    }
  }

  pruneBackups(keep = 60) {
    const files = fs.readdirSync(this.backupDir).filter((f) => f.startsWith('db-')).sort();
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

module.exports = { Store, SCHEMA_VERSION };
