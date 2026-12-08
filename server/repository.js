'use strict';
// Speicherschicht. Der Rest des Servers spricht nur mit dieser Schnittstelle, nie direkt mit
// store.data. Alle Methoden sind async und liefern Kopien: Wer etwas ändert, muss es mit der
// passenden save-/update-Methode zurückschreiben. So lässt sich die JSON-Datei später durch eine
// Datenbank (z. B. SQLite) ersetzen, ohne die Fachlogik anzufassen.
//
// Schreibende Abläufe, die erst lesen und dann schreiben (z. B. Bestellung mit Idempotenzschlüssel),
// laufen in withLock(), damit sich zwei gleichzeitige Anfragen nicht in die Quere kommen.

const { Store } = require('./store');

const clone = (x) => (x === undefined ? undefined : structuredClone(x));

class JsonRepository {
  constructor(dataDir) {
    this.store = new Store(dataDir);
    this.mediaDir = this.store.mediaDir;
    this.kind = 'json';
    this._queue = Promise.resolve();
  }

  get #d() { return this.store.data; }

  #save() { this.store.save(); }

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
  async getSession(token) { return clone(this.#d.sessions[token]) || null; }
  async putSession(token, session) { this.#d.sessions[token] = clone(session); this.#save(); }
  async deleteSession(token) { if (this.#d.sessions[token]) { delete this.#d.sessions[token]; this.#save(); } }
  // Löscht Sitzungen nach Kriterien: { role, exceptToken, expired: true, withoutRole: true, all: true }
  async deleteSessions({ role, exceptToken, expired, withoutRole, all } = {}) {
    let n = 0;
    for (const [t, s] of Object.entries(this.#d.sessions)) {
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
  async listEvents() { return clone(this.#d.events); }
  async getEvent(id) { return clone(this.#d.events.find((e) => e.id === id)) || null; }
  async getEventBySlug(slug) { return clone(this.#d.events.find((e) => e.slug === slug)) || null; }
  async insertEvent(ev) { this.#d.events.push(clone(ev)); this.#save(); }
  async saveEvent(ev) {
    const i = this.#d.events.findIndex((e) => e.id === ev.id);
    if (i < 0) throw new Error(`Veranstaltung ${ev.id} nicht gefunden`);
    this.#d.events[i] = clone(ev);
    this.#save();
  }
  async deleteEvent(id) {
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
    return clone(this.#d.orders.filter((o) => (!filter.eventId || o.eventId === filter.eventId)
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
  async deleteOrders({ eventId, test }) {
    const before = this.#d.orders.length;
    this.#d.orders = this.#d.orders.filter((o) => !(o.eventId === eventId && (test === undefined || !!o.test === test)));
    const n = before - this.#d.orders.length;
    if (n) this.#save();
    return n;
  }

  // ---------------------------------------------------------------- Mitglieder
  async listMembers() { return clone(this.#d.members); }
  async getMember(id) { return clone(this.#d.members.find((m) => m.id === id)) || null; }
  async insertMembers(list) { for (const m of list) this.#d.members.push(clone(m)); this.#save(); }
  async updateMember(member) {
    const i = this.#d.members.findIndex((m) => m.id === member.id);
    if (i < 0) throw new Error(`Mitglied ${member.id} nicht gefunden`);
    this.#d.members[i] = clone(member);
    this.#save();
  }
  // Ersetzt die ganze Liste (Import). Bestehende Einträge behalten ihre id.
  async replaceMembers(list) { this.#d.members = clone(list); this.#save(); }
  // Löscht Name und Code; Bestellungen behalten nur die Markierung „Mitglied“.
  async deleteMember(id) {
    this.#d.members = this.#d.members.filter((m) => m.id !== id);
    for (const o of this.#d.orders) if (o.memberId === id) o.memberName = null;
    this.#save();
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

function createRepository({ storage = 'json', dataDir }) {
  if (storage === 'json') return new JsonRepository(dataDir);
  throw new Error(`Unbekannte Speicherart „${storage}“. Möglich ist derzeit: json.`);
}

module.exports = { JsonRepository, createRepository };
