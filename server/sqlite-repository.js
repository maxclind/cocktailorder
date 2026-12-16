'use strict';
// Speicherschicht auf SQLite (data/db.sqlite), mit dem in Node eingebauten Modul node:sqlite.
// Gleiche Schnittstelle wie JsonRepository (test/repository.test.js prüft beide).
//
// Aufbau: Jede Tabelle hat die Spalten, nach denen gesucht wird, plus eine Spalte data mit dem
// vollständigen Datensatz als JSON. So bleibt die Fachlogik unverändert, und Auswertungen sind
// trotzdem mit normalem SQL möglich (z. B. mit DB Browser for SQLite oder sqlite3).
//
// Beim ersten Start mit SQLite übernimmt der Server eine vorhandene db.json einmalig. Die Datei
// wird vorher nach backups/ kopiert und danach in db.json.uebernommen-<zeit> umbenannt.

const fs = require('node:fs');
const path = require('node:path');
const { Store, SCHEMA_VERSION, DEFAULT_TENANT } = require('./store');

// node:sqlite gibt es ab Node 22.5 (ohne Schalter ab 22.13). Die Hinweismeldung „experimental“
// unterdrücken wir, sie würde sonst bei jedem Start im Serverfenster stehen.
function loadSqlite() {
  const orig = process.emitWarning;
  process.emitWarning = function (w, ...rest) {
    if (/sqlite/i.test(String((w && w.message) || w))) return undefined;
    return orig.call(process, w, ...rest);
  };
  try { return require('node:sqlite'); } catch { return null; } finally { process.emitWarning = orig; }
}
const sqlite = loadSqlite();
const sqliteAvailable = () => !!sqlite;

const clone = (x) => (x === undefined ? undefined : structuredClone(x));
const parse = (row) => (row ? JSON.parse(row.data) : null);
const BACKUP_EVERY_MS = 5 * 60 * 1000;
// Änderungen aus dem Schreibpuffer (db.sqlite-wal) spätestens nach dieser Zeit in db.sqlite übertragen,
// damit db.sqlite allein eine vollständige Kopie ist.
const CHECKPOINT_EVERY_MS = 60 * 1000;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS tenants (id TEXT PRIMARY KEY, name TEXT, active_event_id TEXT);
CREATE TABLE IF NOT EXISTS config (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, role TEXT, expires_at TEXT, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, slug TEXT, name TEXT, status TEXT, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS events_slug ON events (tenant_id, slug);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY, event_id TEXT NOT NULL, number TEXT, status TEXT, test INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT, client_id TEXT, member_id TEXT, created_at TEXT, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS orders_event ON orders (event_id, status);
CREATE INDEX IF NOT EXISTS orders_key ON orders (idempotency_key);
CREATE INDEX IF NOT EXISTS orders_member ON orders (member_id);
CREATE INDEX IF NOT EXISTS orders_client ON orders (client_id);
CREATE TABLE IF NOT EXISTS members (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS media (name TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, created_at TEXT);
CREATE TABLE IF NOT EXISTS feedback (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, created_at TEXT, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS clicks (kind TEXT NOT NULL, event_id TEXT NOT NULL, item_id TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (kind, event_id, item_id));

-- Lesehilfen für Auswertungen und den Abgleich mit CocktailBerry (werden bei jedem Start neu angelegt)
DROP VIEW IF EXISTS v_rezepte;
CREATE VIEW v_rezepte AS
  SELECT e.id AS event_id, e.name AS veranstaltung, json_extract(d.value, '$.id') AS drink_id, json_extract(d.value, '$.name') AS drink,
         i.key + 1 AS reihenfolge, json_extract(i.value, '$.name') AS zutat, json_extract(i.value, '$.amountMl') AS menge_ml,
         json_extract(i.value, '$.alcohol') AS alkohol_prozent, json_extract(i.value, '$.hand') AS von_hand
  FROM events e, json_each(e.data, '$.drinks') d, json_each(d.value, '$.recipe.items') i;
DROP VIEW IF EXISTS v_bestellpositionen;
CREATE VIEW v_bestellpositionen AS
  SELECT o.event_id, o.number AS nummer, o.status, json_extract(o.data, '$.channel') AS kanal, o.created_at AS bestellt_um, o.test,
         json_extract(l.value, '$.itemId') AS artikel_id, json_extract(l.value, '$.name') AS artikel, json_extract(l.value, '$.status') AS position_status
  FROM orders o, json_each(o.data, '$.lines') l;
`;

class SqliteRepository {
  constructor(dataDir, { tenantId = DEFAULT_TENANT } = {}) {
    if (!sqlite) throw new Error(`SQLite braucht Node.js 22.13 oder neuer (installiert: ${process.version}). Mit STORAGE=json läuft die App auch mit älteren Versionen.`);
    this.tenantId = tenantId;
    this.kind = 'sqlite';
    this.dataDir = dataDir;
    this.file = path.join(dataDir, 'db.sqlite');
    this.backupDir = path.join(dataDir, 'backups');
    this.mediaDir = path.join(dataDir, 'media');
    fs.mkdirSync(this.backupDir, { recursive: true });
    fs.mkdirSync(this.mediaDir, { recursive: true });
    this._queue = Promise.resolve();
    this.lastBackup = 0;
    this.importedFrom = null;
    const isNew = !fs.existsSync(this.file);
    this.db = new sqlite.DatabaseSync(this.file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;');
    this.db.exec(SCHEMA);
    this.#q = new Map();
    const v = Number(this.#meta('schemaVersion')) || 0;
    if (v > SCHEMA_VERSION) {
      this.db.close();
      throw new Error(`Die Datenbank ${this.file} stammt von einer neueren Programmversion (Speicherformat ${v}, dieses Programm kennt ${SCHEMA_VERSION}). Bitte das Programm aktualisieren.`);
    }
    if (isNew || !v) this.#init();
    this.checkpoint();
    this.dirty = false;
    this.checkpointTimer = setInterval(() => { if (this.dirty) this.checkpoint(); }, CHECKPOINT_EVERY_MS);
    this.checkpointTimer.unref();
  }

  // Schreibpuffer in die Hauptdatei übertragen und leeren
  checkpoint() {
    try {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      this.dirty = false;
      return true;
    } catch (err) {
      console.error('Übertragen in db.sqlite fehlgeschlagen:', err.message);
      return false;
    }
  }

  // Vorbereitete Abfragen werden einmal erzeugt und wiederverwendet.
  #q;
  #s(sql) {
    let st = this.#q.get(sql);
    if (!st) { st = this.db.prepare(sql); this.#q.set(sql, st); }
    return st;
  }
  #meta(key) {
    const r = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
    return r ? r.value : null;
  }

  #tx(fn) {
    // Ausfallsicherung (server/failover/): Jede Schreibtransaktion bekommt eine laufende Nummer in meta
    // und wird als Änderungssatz (SQLite-Session) an das Ersatzgerät gegeben. Ohne Failover: nichts davon.
    const repl = this.replikation;
    const session = repl ? this.db.createSession() : null;
    this.db.exec('BEGIN IMMEDIATE');
    let r;
    let seq = 0;
    try {
      r = fn();
      if (repl) {
        seq = (Number(this.#meta('replSeq')) || 0) + 1;
        this.#s('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run('replSeq', String(seq));
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      if (session) session.close();
      throw err;
    }
    if (session) {
      const cs = session.changeset();
      session.close();
      repl.weitergeben(seq, cs);
    }
    this.#afterWrite();
    return r;
  }
  // Stand für die Ausfallsicherung: laufende Nummer der letzten Schreibtransaktion und Amtszeit
  replStand() { return { seq: Number(this.#meta('replSeq')) || 0, epoch: Number(this.#meta('replEpoch')) || 0 }; }
  setReplEpoch(epoch) { this.#tx(() => this.#s('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run('replEpoch', String(epoch))); }
  // Vollständige, konsistente Kopie für das Ersatzgerät; liefert den Stand, der darin steckt
  abzug(target) {
    const stand = this.replStand();
    this.db.prepare('VACUUM INTO ?').run(target);
    return stand;
  }

  // Neue Datenbank: vorhandene db.json übernehmen (mit allen Umstellungen des JSON-Formats).
  #init() {
    const json = path.join(this.dataDir, 'db.json');
    let data = null;
    if (fs.existsSync(json)) {
      data = new Store(this.dataDir).data;
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      fs.copyFileSync(json, path.join(this.backupDir, `db-vor-sqlite-${stamp}.json`));
      this.importedFrom = json;
      this._renameAfterImport = `${json}.uebernommen-${stamp}`;
    }
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const st = (sql) => this.db.prepare(sql);
      st('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run('schemaVersion', String(SCHEMA_VERSION));
      st('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run('createdAt', new Date().toISOString());
      const tenants = data && data.tenants && data.tenants.length ? data.tenants : [{ id: DEFAULT_TENANT, name: 'Lokal' }];
      for (const t of tenants) st('INSERT OR IGNORE INTO tenants (id, name, active_event_id) VALUES (?, ?, ?)').run(t.id, t.name || t.id, t.id === DEFAULT_TENANT && data ? (data.activeEventId || null) : null);
      if (data) {
        for (const [k, v] of Object.entries(data.config || {})) st('INSERT INTO config (key, value) VALUES (?, ?)').run(k, JSON.stringify(v));
        for (const [t, s] of Object.entries(data.sessions || {})) this.#putSessionRow(t, s);
        for (const e of data.events || []) this.#putEventRow(e);
        for (const o of data.orders || []) this.#putOrderRow(o);
        for (const m of data.members || []) this.#putMemberRow(m);
        for (const f of data.feedback || []) this.#putFeedbackRow(f);
        for (const m of data.media || []) st('INSERT OR IGNORE INTO media (name, tenant_id, created_at) VALUES (?, ?, ?)').run(m.name, m.tenantId || DEFAULT_TENANT, m.createdAt || null);
        for (const [kind, bucket] of [['offer', data.offerClicks || {}], ['donation', data.donationClicks || {}]]) {
          for (const [eventId, counts] of Object.entries(bucket)) {
            for (const [id, n] of Object.entries(counts)) st('INSERT INTO clicks (kind, event_id, item_id, count) VALUES (?, ?, ?, ?)').run(kind, eventId, id, Number(n) || 0);
          }
        }
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      this.db.close();
      try { fs.unlinkSync(this.file); } catch { /* egal */ }
      throw err;
    }
    if (this._renameAfterImport) fs.renameSync(json, this._renameAfterImport);
  }

  #putSessionRow(token, s) {
    this.#s('INSERT INTO sessions (token, tenant_id, role, expires_at, data) VALUES (?, ?, ?, ?, ?) ON CONFLICT(token) DO UPDATE SET tenant_id = excluded.tenant_id, role = excluded.role, expires_at = excluded.expires_at, data = excluded.data')
      .run(token, s.tenantId || DEFAULT_TENANT, s.role || null, s.expiresAt || null, JSON.stringify(s));
  }
  #putEventRow(e) {
    this.#s('INSERT INTO events (id, tenant_id, slug, name, status, data) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET tenant_id = excluded.tenant_id, slug = excluded.slug, name = excluded.name, status = excluded.status, data = excluded.data')
      .run(e.id, e.tenantId || DEFAULT_TENANT, e.slug || null, e.name || null, e.status || null, JSON.stringify(e));
  }
  #putOrderRow(o) {
    this.#s(`INSERT INTO orders (id, event_id, number, status, test, idempotency_key, client_id, member_id, created_at, data)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET event_id = excluded.event_id, number = excluded.number,
      status = excluded.status, test = excluded.test, idempotency_key = excluded.idempotency_key, client_id = excluded.client_id,
      member_id = excluded.member_id, created_at = excluded.created_at, data = excluded.data`)
      .run(o.id, o.eventId, o.number == null ? null : String(o.number), o.status || null, o.test ? 1 : 0, o.idempotencyKey || null, o.clientId || null, o.memberId || null, o.createdAt || null, JSON.stringify(o));
  }
  #putMemberRow(m) {
    this.#s('INSERT INTO members (id, tenant_id, data) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET tenant_id = excluded.tenant_id, data = excluded.data').run(m.id, m.tenantId || DEFAULT_TENANT, JSON.stringify(m));
  }

  #putFeedbackRow(f) {
    this.#s('INSERT INTO feedback (id, tenant_id, created_at, data) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET tenant_id = excluded.tenant_id, created_at = excluded.created_at, data = excluded.data').run(f.id, f.tenantId || DEFAULT_TENANT, f.createdAt || null, JSON.stringify(f));
  }

  // Sicherungskopie höchstens alle 5 Minuten nach einer Änderung (VACUUM INTO: konsistente Kopie im laufenden Betrieb).
  #afterWrite() {
    this.dirty = true;
    const now = Date.now();
    if (now - this.lastBackup < BACKUP_EVERY_MS) return;
    this.lastBackup = now;
    this.backupNow();
  }
  backupNow(name) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const target = path.join(this.backupDir, name || `db-${stamp}.sqlite`);
    try {
      this.db.prepare('VACUUM INTO ?').run(target);
      this.#pruneBackups();
      if (this.zweitkopie && !name) this.zweitkopie.kopieren(target);
      return target;
    } catch (err) {
      console.error('Sicherungskopie fehlgeschlagen:', err.message);
      return null;
    }
  }
  #pruneBackups(keep = 60) {
    const files = fs.readdirSync(this.backupDir).filter((f) => /^db-\d.*\.sqlite$/.test(f)).sort();
    for (const f of files.slice(0, Math.max(0, files.length - keep))) fs.unlinkSync(path.join(this.backupDir, f));
  }

  close() {
    clearInterval(this.checkpointTimer);
    if (this.db.isOpen !== false) this.checkpoint();
    try { this.db.close(); } catch { /* schon zu */ }
  }

  withLock(fn) {
    const run = this._queue.then(() => fn());
    this._queue = run.catch(() => {});
    return run;
  }

  // ---------------------------------------------------------------- Konfiguration
  async getConfig() {
    const out = {};
    for (const r of this.#s('SELECT key, value FROM config').all()) out[r.key] = JSON.parse(r.value);
    return out;
  }
  async updateConfig(patch) {
    this.#tx(() => {
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) this.#s('DELETE FROM config WHERE key = ?').run(k);
        else this.#s('INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)').run(k, JSON.stringify(v));
      }
    });
  }

  // ---------------------------------------------------------------- Sitzungen
  async getSession(token) {
    const r = this.#s('SELECT data FROM sessions WHERE token = ? AND tenant_id = ?').get(String(token), this.tenantId);
    return parse(r);
  }
  async putSession(token, session) { this.#tx(() => this.#putSessionRow(token, { ...clone(session), tenantId: this.tenantId })); }
  async deleteSession(token) { this.#tx(() => this.#s('DELETE FROM sessions WHERE token = ?').run(String(token))); }
  async deleteSessions({ role, exceptToken, expired, withoutRole, all } = {}) {
    return this.#tx(() => {
      let n = 0;
      for (const r of this.#s('SELECT token, data FROM sessions').all()) {
        const s = JSON.parse(r.data);
        const t = r.token;
        const mine = (s.tenantId || DEFAULT_TENANT) === this.tenantId;
        const isExpired = Date.parse(s.expiresAt) < Date.now();
        if (!mine && !(expired && isExpired)) continue;
        const hit = all || (role && s.role === role && t !== exceptToken) || (expired && isExpired) || (withoutRole && !s.role);
        if (hit) { this.#s('DELETE FROM sessions WHERE token = ?').run(t); n++; }
      }
      return n;
    });
  }

  // ---------------------------------------------------------------- Veranstaltungen
  async listEvents() { return this.#s('SELECT data FROM events WHERE tenant_id = ? ORDER BY rowid').all(this.tenantId).map(parse); }
  async getEvent(id) { return parse(this.#s('SELECT data FROM events WHERE id = ? AND tenant_id = ?').get(String(id), this.tenantId)); }
  async getEventBySlug(slug) { return parse(this.#s('SELECT data FROM events WHERE slug = ? AND tenant_id = ? ORDER BY rowid LIMIT 1').get(String(slug), this.tenantId)); }
  async insertEvent(ev) {
    this.#tx(() => {
      if (this.#s('SELECT 1 FROM events WHERE id = ?').get(ev.id)) throw new Error(`Veranstaltung ${ev.id} gibt es schon`);
      this.#putEventRow({ ...clone(ev), tenantId: this.tenantId });
    });
  }
  async saveEvent(ev) {
    this.#tx(() => {
      if (!this.#s('SELECT 1 FROM events WHERE id = ? AND tenant_id = ?').get(String(ev.id), this.tenantId)) throw new Error(`Veranstaltung ${ev.id} nicht gefunden`);
      this.#putEventRow({ ...clone(ev), tenantId: this.tenantId });
    });
  }
  async deleteEvent(id) {
    this.#tx(() => {
      if (!this.#s('SELECT 1 FROM events WHERE id = ? AND tenant_id = ?').get(String(id), this.tenantId)) return;
      this.#s('DELETE FROM events WHERE id = ?').run(id);
      this.#s('DELETE FROM orders WHERE event_id = ?').run(id);
      this.#s('DELETE FROM clicks WHERE event_id = ?').run(id);
      this.#s('UPDATE tenants SET active_event_id = NULL WHERE active_event_id = ?').run(id);
    });
  }
  async getActiveEventId() {
    const r = this.#s('SELECT active_event_id FROM tenants WHERE id = ?').get(this.tenantId);
    return (r && r.active_event_id) || null;
  }
  async setActiveEventId(id) {
    this.#tx(() => this.#s('INSERT INTO tenants (id, name, active_event_id) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET active_event_id = excluded.active_event_id')
      .run(this.tenantId, this.tenantId, id || null));
  }
  async getActiveEvent() { const id = await this.getActiveEventId(); return id ? this.getEvent(id) : null; }

  async nextSequence(eventId, key) {
    return this.#tx(() => {
      const ev = parse(this.#s('SELECT data FROM events WHERE id = ?').get(String(eventId)));
      if (!ev) throw new Error(`Veranstaltung ${eventId} nicht gefunden`);
      ev.counters = ev.counters || {};
      const seq = ev.counters[key] || 1;
      ev.counters[key] = seq + 1;
      this.#putEventRow(ev);
      return seq;
    });
  }
  async resetSequence(eventId, key) {
    this.#tx(() => {
      const ev = parse(this.#s('SELECT data FROM events WHERE id = ?').get(String(eventId)));
      if (!ev) return;
      ev.counters = ev.counters || {};
      ev.counters[key] = 1;
      this.#putEventRow(ev);
    });
  }

  // ---------------------------------------------------------------- Bestellungen
  async getOrder(id) { return parse(this.#s('SELECT data FROM orders WHERE id = ?').get(String(id))); }
  async findOrderByKey(key, eventId) {
    const r = eventId
      ? this.#s('SELECT data FROM orders WHERE idempotency_key = ? AND event_id = ? ORDER BY rowid LIMIT 1').get(String(key), String(eventId))
      : this.#s('SELECT data FROM orders WHERE idempotency_key = ? ORDER BY rowid LIMIT 1').get(String(key));
    return parse(r);
  }
  async listOrders(filter = {}) {
    const where = ['e.tenant_id = ?'];
    const args = [this.tenantId];
    if (filter.eventId) { where.push('o.event_id = ?'); args.push(String(filter.eventId)); }
    if (filter.memberId) { where.push('o.member_id = ?'); args.push(String(filter.memberId)); }
    if (filter.clientId) { where.push('o.client_id = ?'); args.push(String(filter.clientId)); }
    if (filter.test !== undefined) { where.push('o.test = ?'); args.push(filter.test ? 1 : 0); }
    if (filter.statuses) {
      if (!filter.statuses.length) return [];
      where.push(`o.status IN (${filter.statuses.map(() => '?').join(',')})`);
      args.push(...filter.statuses.map(String));
    }
    return this.#s(`SELECT o.data FROM orders o JOIN events e ON e.id = o.event_id WHERE ${where.join(' AND ')} ORDER BY o.rowid`).all(...args).map(parse);
  }
  async insertOrder(order) {
    this.#tx(() => {
      if (this.#s('SELECT 1 FROM orders WHERE id = ?').get(order.id)) throw new Error(`Bestellung ${order.id} gibt es schon`);
      this.#putOrderRow(clone(order));
    });
  }
  async updateOrder(order) {
    this.#tx(() => {
      if (!this.#s('SELECT 1 FROM orders WHERE id = ?').get(String(order.id))) throw new Error(`Bestellung ${order.id} nicht gefunden`);
      this.#putOrderRow(clone(order));
    });
  }
  async updateOrders(list) {
    this.#tx(() => { for (const o of list) if (this.#s('SELECT 1 FROM orders WHERE id = ?').get(String(o.id))) this.#putOrderRow(clone(o)); });
  }
  async deleteOrders({ eventId, test }) {
    return this.#tx(() => {
      const r = test === undefined
        ? this.#s('DELETE FROM orders WHERE event_id = ?').run(String(eventId))
        : this.#s('DELETE FROM orders WHERE event_id = ? AND test = ?').run(String(eventId), test ? 1 : 0);
      return Number(r.changes);
    });
  }

  // ---------------------------------------------------------------- Mitglieder
  async listMembers() { return this.#s('SELECT data FROM members WHERE tenant_id = ? ORDER BY rowid').all(this.tenantId).map(parse); }
  async getMember(id) { return parse(this.#s('SELECT data FROM members WHERE id = ? AND tenant_id = ?').get(String(id), this.tenantId)); }
  async insertMembers(list) { this.#tx(() => { for (const m of list) this.#putMemberRow({ ...clone(m), tenantId: this.tenantId }); }); }
  async updateMember(member) {
    this.#tx(() => {
      if (!this.#s('SELECT 1 FROM members WHERE id = ? AND tenant_id = ?').get(String(member.id), this.tenantId)) throw new Error(`Mitglied ${member.id} nicht gefunden`);
      this.#putMemberRow({ ...clone(member), tenantId: this.tenantId });
    });
  }
  async replaceMembers(list) {
    this.#tx(() => {
      this.#s('DELETE FROM members WHERE tenant_id = ?').run(this.tenantId);
      for (const m of list) this.#putMemberRow({ ...clone(m), tenantId: this.tenantId });
    });
  }
  async deleteMember(id) {
    this.#tx(() => {
      if (!this.#s('SELECT 1 FROM members WHERE id = ? AND tenant_id = ?').get(String(id), this.tenantId)) return;
      this.#s('DELETE FROM members WHERE id = ?').run(String(id));
      for (const r of this.#s('SELECT data FROM orders WHERE member_id = ?').all(String(id))) {
        const o = JSON.parse(r.data);
        o.memberName = null;
        this.#putOrderRow(o);
      }
    });
  }

  // ---------------------------------------------------------------- Medien
  async addMedia(name) {
    this.#tx(() => this.#s('INSERT OR REPLACE INTO media (name, tenant_id, created_at) VALUES (?, ?, ?)').run(String(name), this.tenantId, new Date().toISOString()));
  }
  async listMedia() {
    return this.#s('SELECT name, tenant_id, created_at FROM media WHERE tenant_id = ? ORDER BY rowid').all(this.tenantId)
      .map((r) => ({ name: r.name, tenantId: r.tenant_id, createdAt: r.created_at }));
  }

  // ---------------------------------------------------------------- Rückmeldungen
  async listFeedback() { return this.#s('SELECT data FROM feedback WHERE tenant_id = ? ORDER BY created_at, rowid').all(this.tenantId).map(parse); }
  async getFeedback(id) { return parse(this.#s('SELECT data FROM feedback WHERE id = ? AND tenant_id = ?').get(String(id), this.tenantId)); }
  async insertFeedback(f) { this.#tx(() => this.#putFeedbackRow({ ...clone(f), tenantId: this.tenantId })); }
  async updateFeedback(f) {
    this.#tx(() => {
      if (!this.#s('SELECT 1 FROM feedback WHERE id = ? AND tenant_id = ?').get(String(f.id), this.tenantId)) throw new Error(`Rückmeldung ${f.id} nicht gefunden`);
      this.#putFeedbackRow({ ...clone(f), tenantId: this.tenantId });
    });
  }
  async deleteFeedback(id) { this.#tx(() => this.#s('DELETE FROM feedback WHERE id = ? AND tenant_id = ?').run(String(id), this.tenantId)); }

  // ---------------------------------------------------------------- Klickzähler
  async countClick(kind, eventId, id) {
    const k = kind === 'donation' ? 'donation' : 'offer';
    this.#tx(() => this.#s('INSERT INTO clicks (kind, event_id, item_id, count) VALUES (?, ?, ?, 1) ON CONFLICT(kind, event_id, item_id) DO UPDATE SET count = count + 1')
      .run(k, String(eventId), String(id)));
  }
  async getClicks(kind, eventId) {
    const k = kind === 'donation' ? 'donation' : 'offer';
    const out = {};
    for (const r of this.#s('SELECT item_id, count FROM clicks WHERE kind = ? AND event_id = ?').all(k, String(eventId))) out[r.item_id] = Number(r.count);
    return out;
  }
}

module.exports = { SqliteRepository, sqliteAvailable };
