'use strict';
// Speicherschicht. Der Rest des Servers spricht nur mit dieser Schnittstelle, nie direkt mit
// store.data. Alle Methoden sind async und liefern Kopien: Wer etwas ändert, muss es mit der
// passenden save-/update-Methode zurückschreiben. So lässt sich die JSON-Datei später durch eine
// Datenbank ersetzen, ohne die Fachlogik anzufassen. Die SQLite-Umsetzung steht in sqlite-repository.js.
//
// Schreibende Abläufe, die erst lesen und dann schreiben (z. B. Bestellung mit Idempotenzschlüssel),
// laufen in withLock(), damit sich zwei gleichzeitige Anfragen nicht in die Quere kommen.

const { Store, DEFAULT_TENANT } = require('./store');

const clone = (x) => (x === undefined ? undefined : structuredClone(x));

class JsonRepository {
  // Mandant: lokal gibt es genau einen („local“). Alles, was angelegt wird, bekommt diese tenantId;
  // gelesen wird nur, was zu diesem Mandanten gehört. Für den Onlinebetrieb mit mehreren Vereinen
  // bekommt jede Anfrage später ihr eigenes Repository mit passender tenantId.
  constructor(dataDir, { tenantId = DEFAULT_TENANT } = {}) {
    this.tenantId = tenantId;
    this.store = new Store(dataDir);
    this.mediaDir = this.store.mediaDir;
    this.kind = 'json';
    this._queue = Promise.resolve();
  }

  get #d() { return this.store.data; }

  #save() { this.store.save(); }

  #mine(x) { return !!x && (x.tenantId || DEFAULT_TENANT) === this.tenantId; }
  #events() { return this.#d.events.filter((e) => this.#mine(e)); }

  // Führt fn exklusiv aus (eine schreibende Abfolge nach der anderen).
  withLock(fn) {
    const run = this._queue.then(() => fn());
    this._queue = run.catch(() => {});
    return run;
  }

  // ---------------------------------------------------------------- Konfiguration
  async getConfig() { return clone(this.#d.config); }
  async updateConfig(patch) {
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) delete this.#d.config[k]; else this.#d.config[k] = clone(v);
    }
    this.#save();
  }

  // ---------------------------------------------------------------- Sitzungen
  async getSession(token) { const s = this.#d.sessions[token]; return this.#mine(s) ? clone(s) : null; }
  // Eine Sitzung merkt sich ihren Mandanten.
  async putSession(token, session) { this.#d.sessions[token] = { ...clone(session), tenantId: this.tenantId }; this.#save(); }
  async deleteSession(token) { if (this.#d.sessions[token]) { delete this.#d.sessions[token]; this.#save(); } }
  // Löscht Sitzungen nach Kriterien: { role, exceptToken, expired: true, withoutRole: true, all: true }
  async deleteSessions({ role, exceptToken, expired, withoutRole, all } = {}) {
    let n = 0;
    for (const [t, s] of Object.entries(this.#d.sessions)) {
      if (!this.#mine(s) && !(expired && Date.parse(s.expiresAt) < Date.now())) continue;
      const hit = all
        || (role && s.role === role && t !== exceptToken)
        || (expired && Date.parse(s.expiresAt) < Date.now())
        || (withoutRole && !s.role);
      if (hit) { delete this.#d.sessions[t]; n++; }
    }
    if (n) this.#save();
    return n;
  }

  // ---------------------------------------------------------------- Veranstaltungen
  async listEvents() { return clone(this.#events()); }
  async getEvent(id) { return clone(this.#events().find((e) => e.id === id)) || null; }
  async getEventBySlug(slug) { return clone(this.#events().find((e) => e.slug === slug)) || null; }
  async insertEvent(ev) { this.#d.events.push({ ...clone(ev), tenantId: this.tenantId }); this.#save(); }
  async saveEvent(ev) {
    const i = this.#d.events.findIndex((e) => e.id === ev.id && this.#mine(e));
    if (i < 0) throw new Error(`Veranstaltung ${ev.id} nicht gefunden`);
    this.#d.events[i] = { ...clone(ev), tenantId: this.tenantId };
    this.#save();
  }
  async deleteEvent(id) {
    if (!this.#events().some((e) => e.id === id)) return;
    this.#d.events = this.#d.events.filter((e) => e.id !== id);
    this.#d.orders = this.#d.orders.filter((o) => o.eventId !== id);
    delete this.#d.offerClicks[id];
    delete this.#d.donationClicks[id];
    if (this.#d.activeEventId === id) this.#d.activeEventId = null;
    this.#save();
  }
  async getActiveEventId() { return this.#d.activeEventId || null; }
  async setActiveEventId(id) { this.#d.activeEventId = id; this.#save(); }
  async getActiveEvent() { return this.getEvent(this.#d.activeEventId); }

  // Fortlaufende Nummer je Veranstaltung und Zähler (nextOrderSeq, nextMemberSeq, nextTestSeq).
  async nextSequence(eventId, key) {
    const ev = this.#d.events.find((e) => e.id === eventId);
    if (!ev) throw new Error(`Veranstaltung ${eventId} nicht gefunden`);
    ev.counters = ev.counters || {};
    const seq = ev.counters[key] || 1;
    ev.counters[key] = seq + 1;
    this.#save();
    return seq;
  }
  async resetSequence(eventId, key) {
    const ev = this.#d.events.find((e) => e.id === eventId);
    if (ev) { ev.counters = ev.counters || {}; ev.counters[key] = 1; this.#save(); }
  }

  // ---------------------------------------------------------------- Bestellungen
  async getOrder(id) { return clone(this.#d.orders.find((o) => o.id === id)) || null; }
  async findOrderByKey(key, eventId) {
    return clone(this.#d.orders.find((o) => o.idempotencyKey === key && (!eventId || o.eventId === eventId))) || null;
  }
  // Filter: { eventId, memberId, clientId, statuses: [...], test: true|false }
  async listOrders(filter = {}) {
    const mine = new Set(this.#events().map((e) => e.id));
    return clone(this.#d.orders.filter((o) => mine.has(o.eventId) && (!filter.eventId || o.eventId === filter.eventId)
      && (!filter.memberId || o.memberId === filter.memberId)
      && (!filter.clientId || o.clientId === filter.clientId)
      && (!filter.statuses || filter.statuses.includes(o.status))
      && (filter.test === undefined || !!o.test === filter.test)));
  }
  async insertOrder(order) { this.#d.orders.push(clone(order)); this.#save(); }
  async updateOrder(order) {
    const i = this.#d.orders.findIndex((o) => o.id === order.id);
    if (i < 0) throw new Error(`Bestellung ${order.id} nicht gefunden`);
    this.#d.orders[i] = clone(order);
    this.#save();
  }
  // Mehrere Bestellungen auf einmal zurückschreiben (eine Dateischreibung), z. B. beim Löschen personenbezogener Daten.
  async updateOrders(list) {
    const byId = new Map(list.map((o) => [o.id, o]));
    this.#d.orders = this.#d.orders.map((o) => (byId.has(o.id) ? clone(byId.get(o.id)) : o));
    this.#save();
  }
  async deleteOrders({ eventId, test }) {
    const before = this.#d.orders.length;
    this.#d.orders = this.#d.orders.filter((o) => !(o.eventId === eventId && (test === undefined || !!o.test === test)));
    const n = before - this.#d.orders.length;
    if (n) this.#save();
    return n;
  }

  // ---------------------------------------------------------------- Mitglieder
  async listMembers() { return clone(this.#d.members.filter((m) => this.#mine(m))); }
  async getMember(id) { return clone(this.#d.members.find((m) => m.id === id && this.#mine(m))) || null; }
  async insertMembers(list) { for (const m of list) this.#d.members.push({ ...clone(m), tenantId: this.tenantId }); this.#save(); }
  async updateMember(member) {
    const i = this.#d.members.findIndex((m) => m.id === member.id && this.#mine(m));
    if (i < 0) throw new Error(`Mitglied ${member.id} nicht gefunden`);
    this.#d.members[i] = { ...clone(member), tenantId: this.tenantId };
    this.#save();
  }
  // Ersetzt die ganze Liste (Import). Bestehende Einträge behalten ihre id.
  async replaceMembers(list) {
    this.#d.members = [...this.#d.members.filter((m) => !this.#mine(m)), ...clone(list).map((m) => ({ ...m, tenantId: this.tenantId }))];
    this.#save();
  }
  // Löscht Name und Code; Bestellungen behalten nur die Markierung „Mitglied“.
  async deleteMember(id) {
    if (!this.#d.members.some((m) => m.id === id && this.#mine(m))) return;
    this.#d.members = this.#d.members.filter((m) => m.id !== id);
    for (const o of this.#d.orders) if (o.memberId === id) o.memberName = null;
    this.#save();
  }

  // ---------------------------------------------------------------- Medien (Dateien liegen in mediaDir)
  async addMedia(name) { this.#d.media.push({ name, tenantId: this.tenantId, createdAt: new Date().toISOString() }); this.#save(); }
  async listMedia() { return clone(this.#d.media.filter((m) => this.#mine(m))); }

  // ---------------------------------------------------------------- Rückmeldungen (Rückmelde-Knopf, veranstaltungsübergreifend)
  async listFeedback() { return clone(this.#d.feedback.filter((f) => this.#mine(f))); }
  async getFeedback(id) { return clone(this.#d.feedback.find((f) => f.id === id && this.#mine(f))) || null; }
  async insertFeedback(f) { this.#d.feedback.push({ ...clone(f), tenantId: this.tenantId }); this.#save(); }
  async updateFeedback(f) {
    const i = this.#d.feedback.findIndex((x) => x.id === f.id && this.#mine(x));
    if (i < 0) throw new Error(`Rückmeldung ${f.id} nicht gefunden`);
    this.#d.feedback[i] = { ...clone(f), tenantId: this.tenantId };
    this.#save();
  }
  async deleteFeedback(id) {
    const before = this.#d.feedback.length;
    this.#d.feedback = this.#d.feedback.filter((f) => !(f.id === id && this.#mine(f)));
    if (this.#d.feedback.length !== before) this.#save();
  }

  // ---------------------------------------------------------------- Klickzähler
  async countClick(kind, eventId, id) {
    const bucket = kind === 'donation' ? this.#d.donationClicks : this.#d.offerClicks;
    bucket[eventId] = bucket[eventId] || {};
    bucket[eventId][id] = (bucket[eventId][id] || 0) + 1;
    this.#save();
  }
  async getClicks(kind, eventId) {
    const bucket = kind === 'donation' ? this.#d.donationClicks : this.#d.offerClicks;
    return clone(bucket[eventId] || {});
  }
}

// storage: 'auto' (Standard: SQLite, wenn Node es mitbringt, sonst JSON), 'sqlite' oder 'json'.
function createRepository({ storage = 'json', dataDir, tenantId, backupDir2 = '', replikation = null }) {
  const repo = createRepositoryKind({ storage, dataDir, tenantId });
  // Zweite Sicherungskopie (BACKUP_DIR2), für SQLite und JSON gleich
  const { createZweitkopie } = require('./zweitkopie');
  repo.zweitkopie = createZweitkopie(backupDir2);
  if (repo.store) repo.store.zweitkopie = repo.zweitkopie;
  if (!replikation) return repo;
  // Ausfallsicherung: Jede Änderung geht an das Ersatzgerät. Ein Aufruf ist erst fertig, wenn das
  // Ersatzgerät sie bestätigt hat (oder die Ausfallsicherung entschieden hat, allein weiterzumachen).
  if (repo.kind !== 'sqlite') throw new Error('Die Ausfallsicherung braucht SQLite (Node.js 22.13 oder neuer, STORAGE=auto oder sqlite).');
  repo.replikation = replikation;
  return new Proxy(repo, {
    get(target, key) {
      const v = target[key];
      if (typeof v !== 'function') return v;
      return (...args) => {
        const r = v.apply(target, args);
        if (r && typeof r.then === 'function') return r.then(async (x) => { await replikation.barriere(); return x; });
        return r;
      };
    },
  });
}

function createRepositoryKind({ storage, dataDir, tenantId }) {
  const fs = require('node:fs');
  const path = require('node:path');
  const { SqliteRepository, sqliteAvailable } = require('./sqlite-repository');
  const hasSqliteFile = fs.existsSync(path.join(dataDir, 'db.sqlite'));
  const hasJsonFile = fs.existsSync(path.join(dataDir, 'db.json'));
  let kind = storage;
  if (kind === 'auto') {
    if (sqliteAvailable()) kind = 'sqlite';
    else if (hasSqliteFile) throw new Error(`Die Daten liegen in ${path.join(dataDir, 'db.sqlite')}, dafür braucht es Node.js 22.13 oder neuer (installiert: ${process.version}). Bitte Node.js aktualisieren.`);
    else kind = 'json';
  }
  if (kind === 'sqlite') return new SqliteRepository(dataDir, { tenantId });
  if (kind === 'json') {
    if (hasSqliteFile && !hasJsonFile) throw new Error(`Die Daten liegen bereits in ${path.join(dataDir, 'db.sqlite')}. Mit STORAGE=json würde die App leer starten. Bitte STORAGE=auto oder sqlite verwenden.`);
    return new JsonRepository(dataDir, { tenantId });
  }
  throw new Error(`Unbekannte Speicherart „${storage}“. Möglich: auto, sqlite, json.`);
}

module.exports = { JsonRepository, createRepository };
