'use strict';
// HTTP-Server: statische Seiten, JSON-API, Live-Updates per Server-Sent Events.
// Keine externen Abhängigkeiten (nur Node.js >= 20).

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { createRepository } = require('./repository');
const { createRateLimiter } = require('./ratelimit');
const { loadConfig, peerIsTrustedProxy, normalizeIp } = require('./config');
const D = require('./domain');
const U = require('./uebernahme');
const W = require('./warenkorb');
const V = require('../vertrag/paket');
const M = require('./machine');
const { createMachineAdapter } = require('./machine-adapters');
const { createSumUp, sumupAccountsFrom } = require('./sumup');
const CBY = require('../public/js/cocktailberry');
const qrcode = require('./vendor/qrcode-generator');
const RM = require('./rueckmeldungen');
const APP_VERSION = require('../public/js/help-content.js').version;

qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.vtt': 'text/vtt; charset=utf-8',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};
const UPLOAD_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.mp4', '.webm', '.vtt']);
// Seiten. Zusätzlich gibt es jede Gäste-, Monitor- und Bar-Seite unter /e/<kurzname>/…
// für eine bestimmte Veranstaltung (die bisherigen Adressen zeigen die aktive Veranstaltung).
const SCOPED_PAGES = new Set(['/kiosk', '/m', '/monitor', '/bar']);
const PAGES = {
  '/': 'index.html',
  '/kiosk': 'guest.html',
  '/m': 'guest.html',
  '/bar': 'bar.html',
  '/monitor': 'monitor.html',
  '/admin': 'admin.html',
  '/login': 'login.html',
  '/poster': 'poster.html',
  '/hilfe': 'help.html',
};
const STAFF_PAGES = { '/bar': 'bar', '/admin': 'admin', '/poster': 'admin' };
const SESSION_COOKIE = 'cb_staff';
const SESSION_COOKIE_SECURE = '__Host-cb_staff'; // bei HTTPS: nur Secure, nur dieser Host, Path=/
const SESSION_DAYS = 14;

const PASSWORD_MIN = 10;

function passwordProblem(pw) {
  if (pw.length < PASSWORD_MIN) return `Mindestens ${PASSWORD_MIN} Zeichen.`;
  if (pw.length > 200) return 'Höchstens 200 Zeichen.';
  if (/^\d+$/.test(pw)) return 'Bitte nicht nur Ziffern verwenden.';
  return null;
}

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

function verifyPassword(pw, stored) {
  if (!stored || !stored.startsWith('scrypt$')) return false;
  const [, saltB64, hashB64] = stored.split('$');
  const expected = Buffer.from(hashB64, 'base64');
  const actual = crypto.scryptSync(String(pw), Buffer.from(saltB64, 'base64'), expected.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(actual, expected);
}

// Gut lesbares Zufallspasswort ohne verwechselbare Zeichen, z. B. "kmbt-7xqe-r4wh"
function generatePassword() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const groups = [];
  for (let g = 0; g < 3; g++) {
    let part = '';
    for (let i = 0; i < 4; i++) part += alphabet[crypto.randomInt(alphabet.length)];
    groups.push(part);
  }
  return groups.join('-');
}

class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

// createApp ist async, weil die Speicherschicht async ist.
// config: Ergebnis von loadConfig(); einzelne Werte (dataDir, port, Passwörter) können direkt übergeben werden.
async function createApp({ dataDir, port, barPassword, adminPassword, log = console.log, config: givenConfig } = {}) {
  const config = givenConfig || loadConfig({ argv: [], overrides: { ...(dataDir ? { data: dataDir } : {}), ...(port !== undefined ? { port } : {}) } });
  if (dataDir) config.dataDir = dataDir;
  if (port !== undefined) config.port = port;
  if (barPassword !== undefined) config.barPassword = barPassword;
  if (adminPassword !== undefined) config.adminPassword = adminPassword;
  const repo = createRepository({ storage: config.storage, dataDir: config.dataDir, backupDir2: config.backupDir2, replikation: config.replikation || null });
  if (repo.importedFrom) log(`Daten aus ${repo.importedFrom} in die SQLite-Datenbank übernommen (Sicherung in data/backups/db-vor-sqlite-…json).`);

  // Passwörter: getrennt für Bar (Bar & Ausgabe) und Administration (alles). Gespeichert nur als scrypt-Hash.
  const generated = {};
  let cfg = await repo.getConfig();
  if (cfg.staffPin) {
    // Umstieg von der früheren Team-PIN: alte Sitzungen ungültig, neue Passwörter erzeugen.
    await repo.updateConfig({ staffPin: undefined });
    await repo.deleteSessions({ all: true });
  }
  for (const [role, given] of [['bar', config.barPassword], ['admin', config.adminPassword]]) {
    if (given) {
      const problem = passwordProblem(String(given));
      if (problem) throw new Error(`${role === 'admin' ? 'Admin' : 'Bar'}-Passwort: ${problem}`);
      if (!verifyPassword(String(given), cfg[`${role}PasswordHash`])) {
        await repo.updateConfig({ [`${role}PasswordHash`]: hashPassword(String(given)) });
        await repo.deleteSessions({ role });
      }
    } else if (!cfg[`${role}PasswordHash`]) {
      generated[role] = generatePassword();
      await repo.updateConfig({ [`${role}PasswordHash`]: hashPassword(generated[role]) });
    }
  }
  await repo.deleteSessions({ withoutRole: true });
  cfg = await repo.getConfig();
  if (generated.admin || generated.bar) {
    log('Neue Passwörter erzeugt. Bitte notieren, sie werden nur jetzt angezeigt (änderbar in der Administration):');
    if (generated.admin) log(`  Admin-Passwort: ${generated.admin}`);
    if (generated.bar) log(`  Bar-Passwort:   ${generated.bar}`);
  }
  // Ältere Daten: jede Veranstaltung bekommt einen eindeutigen Kurznamen für /e/<kurzname>/…
  {
    const evs = await repo.listEvents();
    const seen = new Set();
    for (const ev of evs) {
      const slug = D.uniqueSlug(ev.slug || D.slugify(ev.name), seen);
      seen.add(slug);
      const migrated = D.migratePriorityGroups(ev) | D.migrateItems(ev) | D.migrateFeatures(ev); // alte Formate umstellen
      if (slug !== ev.slug || migrated) { ev.slug = slug; await repo.saveEvent(ev); }
    }
  }
  const port_ = config.port;

  // ---------------------------------------------------------------- Aufbewahrungsfrist
  async function purgePersonalData(ev, reason) {
    const orders = await repo.listOrders({ eventId: ev.id });
    const changed = orders.filter((o) => D.purgeOrderPersonalData(o));
    if (changed.length) await repo.updateOrders(changed);
    const fresh = await repo.getEvent(ev.id);
    fresh.personalDataPurgedAt = D.nowIso();
    fresh.personalDataPurgeReason = reason;
    await repo.saveEvent(fresh);
    return changed.length;
  }
  // Läuft beim Start und danach stündlich: geschlossene Veranstaltungen nach Ablauf der Frist bereinigen.
  async function runRetention(now = Date.now()) {
    let total = 0;
    for (const ev of await repo.listEvents()) {
      const due = D.purgeDueAt(ev);
      if (!due || Date.parse(due) > now) continue;
      if (ev.personalDataPurgedAt && Date.parse(ev.personalDataPurgedAt) >= Date.parse(ev.closedAt)) continue;
      total += await repo.withLock(() => purgePersonalData(ev, 'retention'));
    }
    return total;
  }
  await runRetention();
  const retentionTimer = setInterval(() => { runRetention().catch((err) => console.error('Aufbewahrungsfrist:', err.message)); }, 3600 * 1000);
  retentionTimer.unref();

  const sseClients = new Set();
  const limits = config.limits || loadConfig({ argv: [], env: {} }).limits;
  const limiter = createRateLimiter({ kind: 'memory' });

  // -------------------------------------------------------------------------
  // Hilfsfunktionen

  function send(res, status, body, headers = {}) {
    const json = JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
    res.end(json);
  }

  function readBody(req, limit = limits.jsonBytes) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      let over = false;
      req.on('data', (c) => {
        if (over) return; // Rest verwerfen, damit die Antwort 413 ankommt
        size += c.length;
        if (size > limit) {
          over = true;
          chunks.length = 0;
          reject(new HttpError(413, `Anfrage zu groß (höchstens ${limit >= 1048576 ? `${Math.round(limit / 1048576)} MB` : `${Math.round(limit / 1024)} KB`}).`, { code: 'too_large' }));
          return;
        }
        chunks.push(c);
      });
      req.on('end', () => { if (!over) resolve(Buffer.concat(chunks)); });
      req.on('error', reject);
    });
  }

  async function readJson(req, limit) {
    const buf = await readBody(req, limit);
    if (!buf.length) return {};
    try {
      return JSON.parse(buf.toString('utf8'));
    } catch {
      throw new HttpError(400, 'Ungültiges JSON');
    }
  }

  function parseCookies(req) {
    const out = {};
    for (const part of String(req.headers.cookie || '').split(';')) {
      const i = part.indexOf('=');
      if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    }
    return out;
  }

  function sessionToken(req) {
    const c = parseCookies(req);
    return c[SESSION_COOKIE_SECURE] || c[SESSION_COOKIE] || null;
  }

  // Wird einmal pro Anfrage ermittelt (siehe handle) und hängt an req.cb.
  async function loadStaffSession(req) {
    const token = sessionToken(req);
    if (!token) return null;
    const s = await repo.getSession(token);
    if (!s) return null;
    if (Date.parse(s.expiresAt) < Date.now()) return null;
    return s;
  }
  const staffSession = (req) => (req.cb ? req.cb.session : null);
  const isPublicHost = (req) => !!(req.cb && req.cb.publicHost);

  function fromTrustedProxy(req) {
    return peerIsTrustedProxy(config.trustProxy, req.socket.remoteAddress);
  }

  // Öffentlich ist eine Anfrage, wenn Host ODER X-Forwarded-Host ein öffentlicher Hostname ist.
  // (Das Ausschließen von Bar/Admin darf ein Header nur verschärfen, nie lockern.)
  // PUBLIC_PEERS: Alles, was direkt von diesen Adressen kommt (z. B. der vServer am anderen Ende
  // des WireGuard-Tunnels), ist öffentlich, egal welcher Host-Header mitkommt.
  async function detectPublicHost(req) {
    if (config.publicPeers && config.publicPeers.includes(normalizeIp(req.socket.remoteAddress))) return true;
    const hosts = new Set(config.publicHosts);
    const ev = await repo.getActiveEvent();
    const pub = ev && ev.settings.guestAccess.publicUrl;
    if (pub) {
      try { hosts.add(new URL(pub).host.toLowerCase()); } catch { /* ignorieren */ }
    }
    const candidates = [req.headers.host, ...String(req.headers['x-forwarded-host'] || '').split(',')].map((h) => String(h || '').trim().toLowerCase()).filter(Boolean);
    return candidates.some((h) => hosts.has(h));
  }

  // Kam die Anfrage per HTTPS? Hinter einem Proxy nur, wenn wir ihm vertrauen.
  function isHttps(req) {
    if (req.socket.encrypted) return true;
    if (fromTrustedProxy(req)) {
      const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
      if (proto === 'https') return true;
      try { if (JSON.parse(String(req.headers['cf-visitor'] || '{}')).scheme === 'https') return true; } catch { /* egal */ }
    }
    return false;
  }

  function cookieIsSecure(req) {
    if (config.cookieSecure === 'true') return true;
    if (config.cookieSecure === 'false') return false;
    return isHttps(req);
  }

  function hasRole(session, role) {
    return !!session && (session.role === 'admin' || session.role === role);
  }

  function requireStaff(req, role = 'bar') {
    if (isPublicHost(req)) throw new HttpError(404, 'Nicht gefunden');
    const s = staffSession(req);
    if (!s) throw new HttpError(401, 'Bitte anmelden.');
    if (!hasRole(s, role)) throw new HttpError(403, 'Dafür ist das Admin-Passwort nötig.', { code: 'admin_required' });
    return s;
  }

  // IP des Gastes für Begrenzungen. Weitergeleitete Adressen zählen nur bei TRUST_PROXY und nur,
  // wenn die Verbindung direkt vom vertrauenswürdigen Proxy kommt. Sonst wäre die Grenze per
  // gefälschtem Header umgehbar.
  function clientIp(req) {
    const peer = normalizeIp(req.socket.remoteAddress) || 'unbekannt';
    if (!fromTrustedProxy(req)) return peer;
    const cf = String(req.headers['cf-connecting-ip'] || '').trim();
    if (cf) return normalizeIp(cf);
    const chain = String(req.headers['x-forwarded-for'] || '').split(',').map((x) => normalizeIp(x)).filter(Boolean);
    // Von rechts: die erste Adresse, die nicht selbst ein vertrauenswürdiger Proxy ist.
    for (let i = chain.length - 1; i >= 0; i--) {
      if (!peerIsTrustedProxy(config.trustProxy, chain[i]) || config.trustProxy.any) return chain[i];
    }
    return chain[0] || peer;
  }

  // Ratenbegrenzung über die Schnittstelle in server/ratelimit.js; RATE_LIMIT_FACTOR skaliert alle Werte.
  function rateLimit(key, max, windowMs) {
    return limiter.hit(key, Math.max(1, Math.round(max * limits.rateFactor)), windowMs);
  }

  // Live-Updates: Ein Abonnent mit Veranstaltung bekommt nur deren Änderungen.
  function broadcast(topic, eventId) {
    const msg = `event: change\ndata: ${JSON.stringify({ topic, eventId, at: Date.now() })}\n\n`;
    for (const c of sseClients) if (!c.cbEventId || !eventId || c.cbEventId === eventId) c.write(msg);
  }

  async function getEventOr404(id) {
    const ev = await repo.getEvent(id);
    if (!ev) throw new HttpError(404, 'Veranstaltung nicht gefunden');
    return ev;
  }

  // Welche Veranstaltung meint die Anfrage? ?event=<kurzname> (aus /e/<kurzname>/…), ?eventId=…,
  // eventId im Body, sonst die aktive Veranstaltung.
  async function resolveEvent({ query, body } = {}) {
    const slug = query && query.get('event');
    if (slug) return repo.getEventBySlug(slug);
    const id = (query && query.get('eventId')) || (body && body.eventId);
    if (id) return repo.getEvent(id);
    return repo.getActiveEvent();
  }
  // Darf ein Gast diese Veranstaltung sehen? Aktive und geöffnete immer, Entwürfe nur das Team (Vorschau).
  async function guestMayAccess(req, ev) {
    if (!ev) return false;
    if (ev.id === await repo.getActiveEventId()) return true;
    if (ev.status === 'open') return true;
    return !!staffSession(req) && !isPublicHost(req);
  }

  // Ausfallsicherung (server/failover/): Zustand für Bar, Administration und /api/health
  function failoverInfo() {
    return config.failoverInfo ? config.failoverInfo() : { an: false };
  }

  function touch(ev) {
    ev.updatedAt = D.nowIso();
    ev.rev = (ev.rev || 0) + 1;
  }

  // -------------------------------------------------------------------------
  // Bestellungen

  function guestOrderView(order) {
    return {
      id: order.id,
      eventId: order.eventId,
      number: order.number,
      status: order.status,
      callName: order.callName,
      channel: order.channel,
      test: !!order.test,
      member: !!order.member,
      priority: !!order.priority,
      payment: order.payment ? { status: order.payment.status, amountCents: order.payment.amountCents || 0, currency: order.payment.currency || 'EUR' } : { status: 'free', amountCents: 0 },
      receiptUrl: order.receiptToken && order.payment && ['paid', 'refunded'].includes(order.payment.status) ? `/beleg/${order.receiptToken}` : '',
      // Offenes Pfand: Das Handy zeigt dafür den Pfand-QR (Beleg-Adresse), den die Bar scannt
      depositOpenUnits: order.payment && order.payment.status === 'paid' ? Math.max(0, D.depositSummary(order).openUnits - heldUnits(order.payment)) : 0,
      depositHeldUnits: heldUnits(order.payment), // Becher zurückgegeben, Erstattung steht noch aus
      depositChecking: heldUnits(order.payment) > 0,
      depositRequestUnits: liveRequest(order.payment) ? Math.min(order.payment.depositRequest.units, Math.max(0, D.depositSummary(order).openUnits - heldUnits(order.payment))) : 0,
      depositDonations: ((order.payment && order.payment.depositDonations) || []).map((r) => ({ at: r.at, units: r.units, cents: r.cents })),
      depositReturns: ((order.payment && order.payment.depositReturns) || []).map((r) => ({ at: r.at, units: r.units, cents: r.cents, external: r.method !== 'sumup_refund' })),
      priorityLabel: order.priorityLabel || '',
      priorityGroup: order.priorityGroupName || order.guestGroupName || '',
      createdAt: order.createdAt,
      readyAt: order.readyAt,
      pickedUpAt: order.pickedUpAt,
      idempotencyKey: order.idempotencyKey,
      lines: order.lines.map((l) => ({ itemId: l.itemId, name: l.name, kind: l.kind, quantity: l.quantity, sponsors: l.sponsors.map((s) => ({ orgId: s.orgId, name: s.name, logoUrl: s.logoUrl })), sponsorText: l.sponsorText, choiceText: l.choiceText || '', machineState: l.machine ? l.machine.state : null })),
    };
  }

  function monitorView(order, showNames) {
    return { number: order.number, status: order.status, readyAt: order.readyAt, createdAt: order.createdAt, callName: showNames ? order.callName : undefined };
  }

  // Legt eine Bestellung an. Läuft immer innerhalb von repo.withLock (siehe handle), damit derselbe
  // Idempotenzschlüssel auch bei gleichzeitigen Anfragen nur eine Bestellung ergibt.
  // prio = { group, person } für bevorzugte Gruppen (person nur bei persönlichem Zugang; an der
  // Theke auch ohne Person möglich).
  async function createOrder(ev, input, { channel, test, clientId, ip, prio = null }) {
    const group = prio ? prio.group : null;
    const member = prio && prio.person ? prio.person : null;
    const key = String(input.idempotencyKey || '').slice(0, 100);
    if (!key) throw new HttpError(400, 'Es fehlt ein Bestellschlüssel.');
    const existing = await repo.findOrderByKey(key, ev.id);
    if (existing) return { order: existing, replay: true };

    if (ev.status === 'closed') throw new HttpError(409, 'Die Veranstaltung ist beendet.', { code: 'closed' });
    if (ev.status === 'draft' && !test) throw new HttpError(409, 'Die Veranstaltung ist noch nicht geöffnet.', { code: 'not_open' });
    const privileged = !!group;
    // Exklusives Zeitfenster: am iPad und Handy nur Mitglieder und Ehrengäste. Die Theke darf immer.
    const excl = channel !== 'counter' && !privileged ? D.activeExclusiveWindow(ev) : null;
    if (excl) throw new HttpError(409, D.exclusiveMessage(ev, excl), { code: 'exclusive', until: new Date(excl.untilMs).toISOString() });
    if (!ev.settings.acceptingOrders && channel !== 'counter' && !(privileged && group.allowWhenPaused)) {
      throw new HttpError(409, D.fillTemplate(ev.settings.texts.pauseMessage || D.DEFAULT_TEXTS.pauseMessage, {}), { code: 'paused' });
    }
    const maxOpen = Number(ev.settings.mobileMaxActiveOrders) || 1;
    if (member && member.id && channel === 'mobile') {
      // Auch Mitglieder bekommen nicht unbegrenzt viele offene Bestellungen, damit ein
      // weitergegebener Code die Theke nicht flutet.
      const active = await repo.listOrders({ eventId: ev.id, memberId: member.id, statuses: D.ACTIVE_ORDER_STATUSES });
      if (active.length >= maxOpen) {
        throw new HttpError(409, `Du hast schon eine offene Bestellung (${active[0].number}). Hol sie zuerst ab, dann kannst du erneut bestellen.`, { code: 'limit', order: guestOrderView(active[0]) });
      }
    }
    if (channel === 'mobile') {
      if (!ev.settings.mobileOrdering && !privileged) throw new HttpError(409, 'Die Handybestellung ist gerade nicht aktiv. Bitte bestell am iPad am Stand.', { code: 'mobile_off' });
      if (!rateLimit(`ip:${ip}`, 20, 10 * 60 * 1000)) throw new HttpError(429, 'Zu viele Bestellungen in kurzer Zeit. Bitte wende dich an die Theke.', { code: 'rate' });
      if (clientId) {
        const active = await repo.listOrders({ eventId: ev.id, clientId, statuses: D.ACTIVE_ORDER_STATUSES });
        if (active.length >= maxOpen) {
          throw new HttpError(409, `Du hast schon eine offene Bestellung (${active[0].number}). Hol sie zuerst ab, dann kannst du erneut bestellen.`, { code: 'limit', order: guestOrderView(active[0]) });
        }
      }
    }
    // Positionen: normal genau ein Drink. Mitglieder dürfen je nach Einstellung mehrere
    // Drinks in einer Bestellung aufgeben (z. B. einen für einen Gast am Stand).
    const itemIds = (Array.isArray(input.itemIds) && input.itemIds.length ? input.itemIds : [input.itemId]).map(String).slice(0, 10);
    // Höchstmengen: Artikel insgesamt (Snacks und Getränke) und davon Getränke. Bevorzugte Gruppen
    // dürfen so viele Getränke wie bei der Gruppe eingestellt, Snacks wie alle anderen.
    // Theke: bis zu 10 Artikel (z. B. Fanartikel per Scanner), die Grenze für Drinks gilt weiter.
    const maxItems = channel === 'counter' ? 10 : Math.max(1, Math.min(10, Number(ev.settings.maxItemsPerOrder) || 1));
    const maxDrinks = group ? Math.max(1, Math.min(4, Number(group.drinksPerOrder) || 1)) : Math.max(1, Math.min(maxItems, Number(ev.settings.maxDrinksPerOrder) || 1));
    const perOrder = Math.max(maxItems, maxDrinks);
    const kindOf = (id) => ((ev.drinks.find((d) => d.id === id) || {}).kind || 'drink');
    if (itemIds.length > perOrder) {
      throw new HttpError(409, perOrder === 1 ? 'Pro Bestellung gibt es einen Drink.' : `Pro Bestellung gibt es höchstens ${perOrder} Artikel.`, { code: 'too_many' });
    }
    const drinksWanted = itemIds.filter((id) => kindOf(id) === 'drink').length;
    if (drinksWanted > maxDrinks) {
      throw new HttpError(409, maxDrinks === 1 ? 'Pro Bestellung gibt es einen Drink.' : `Pro Bestellung gibt es höchstens ${maxDrinks} Drinks.`, { code: 'too_many' });
    }
    for (const id of new Set(itemIds)) {
      const it = ev.drinks.find((d) => d.id === id);
      const n = itemIds.filter((x) => x === id).length;
      if (it && it.maxPerOrder && n > it.maxPerOrder) throw new HttpError(409, `Von ${it.name} gibt es höchstens ${it.maxPerOrder} pro Bestellung.`, { code: 'too_many' });
    }
    // Kontingent der Gruppen zählt nur Getränke (Annahme, siehe ANNAHMEN.md)
    const drinkCount = drinksWanted;
    const quotaKey = group && !test ? (member && member.id ? { memberId: member.id } : group.access === 'link' && clientId ? { clientId, groupId: group.id } : null) : null;
    if (quotaKey) {
      const maxEvent = Number(group.maxDrinksPerEvent) || 0;
      if (maxEvent > 0) {
        const used = await drinksUsed(ev.id, quotaKey);
        if (drinkCount && used + drinkCount > maxEvent) {
          const left = Math.max(0, maxEvent - used);
          throw new HttpError(409, left ? `Bevorzugt kannst du bei dieser Veranstaltung noch ${left} Drink${left === 1 ? '' : 's'} bestellen.` : 'Dein Kontingent für diese Veranstaltung ist aufgebraucht. Du kannst gern ganz normal am iPad am Stand bestellen.', { code: 'member_quota', left });
        }
      }
    }
    const drinks = itemIds.map((id) => {
      const drink = ev.drinks.find((d) => d.id === id);
      if (!drink || drink.status !== 'published') throw new HttpError(409, 'Dieser Drink ist gerade nicht auf der Karte.', { code: 'unavailable' });
      if (drink.soldOut || drink.stock === 0 || M.unavailableDrinkIds(ev).has(drink.id)) throw new HttpError(409, `${drink.name} ist leider gerade ausverkauft.`, { code: 'sold_out' });
      return drink;
    });
    // Wahl am Gast-Gerät (Größe, Stärke, ohne Alkohol), je Position oder eine für alle
    const choiceInputs = Array.isArray(input.choices) ? input.choices : [];
    const choices = drinks.map((drink, i) => M.resolveChoice(ev, drink, choiceInputs[i] || input.choice || {}));
    for (const drink of new Set(drinks)) {
      const want = drinks.filter((d) => d === drink).length;
      if (typeof drink.stock === 'number' && drink.stock < want) throw new HttpError(409, `Von ${drink.name} sind nur noch ${drink.stock} da.`, { code: 'sold_out' });
    }
    const snapshots = drinks.map((drink) => {
      const sponsors = D.sponsorSnapshot(ev, drink);
      if (!sponsors.length && !D.isPaidItem(drink, ev)) throw new HttpError(409, 'Für diesen Drink ist kein Sponsor zugeordnet. Bitte an der Theke melden.', { code: 'no_sponsor' });
      return sponsors;
    });
    let callName = String(input.callName || '').replace(/\s+/g, ' ').trim().slice(0, 30);
    if (!callName && member && member.name) callName = D.firstName(member.name).slice(0, 30);
    const basePrefix = group ? group.numberPrefix : '';
    const seqKey = test ? 'nextTestSeq' : group ? `prio_${basePrefix}` : 'nextOrderSeq';
    const seq = await repo.nextSequence(ev.id, seqKey);
    const prefix = test ? `T${basePrefix}` : basePrefix || ev.settings.orderPrefix;
    const now = D.nowIso();
    const discounts = drinks.map((drink) => D.discountFor(ev, group, drink));
    const order = {
      id: D.newId('ord'),
      eventId: ev.id,
      seq,
      number: D.formatOrderNumber(prefix, seq),
      test: !!test,
      member: !!(group && group.access === 'personal'),
      memberId: member ? member.id : null,
      memberName: member ? member.name || null : null,
      memberOrg: member ? member.organization || '' : '',
      priority: privileged,
      priorityGroupId: group ? group.id : null,
      priorityGroupName: group ? group.name : '',
      priorityLabel: group ? group.label : '',
      idempotencyKey: key,
      channel,
      clientId: clientId || null,
      callName,
      status: 'new',
      createdAt: now,
      startedAt: null,
      readyAt: null,
      pickedUpAt: null,
      cancelledAt: null,
      cancelReason: '',
      claimedBy: '',
      history: [{ status: 'new', at: now, by: channel }],
      payment: newPayment(ev, drinks, discounts),
      receiptToken: drinks.some((d) => D.hasCharge(d, ev)) ? crypto.randomBytes(18).toString('base64url') : null, // Beleg-Adresse /beleg/<token>
      lines: drinks.map((drink, i) => ({
        lineId: D.newId('lin'),
        itemId: drink.id,
        kind: drink.kind || 'drink',
        stationId: D.itemStation(ev, drink),
        status: 'new',
        name: drink.name,
        quantity: 1,
        categoryId: drink.categoryId,
        alcoholFree: !!drink.alcoholFree,
        recipe: { ...drink.recipe },
        ingredients: [...drink.ingredients],
        sponsors: snapshots[i],
        sponsorText: snapshots[i].length ? D.sponsorLine(ev, D.kindOf(drink) !== 'drink' ? 'confirmSponsorLineSnack' : 'confirmSponsorLine', drink.name, snapshots[i].map((s) => s.name), callName) : D.isPaidItem(drink, ev) ? D.fillTemplate(({ ...D.DEFAULT_TEXTS, ...(ev.settings.texts || {}) }).priceLine, { artikel: drink.name, drink: drink.name, preis: D.formatPrice(drink.priceCents, ev.settings.currency || 'EUR') }) : '',
        unitPriceCents: D.isPaidItem(drink, ev) ? drink.priceCents - (discounts[i] ? discounts[i].cents : 0) : 0,
        // Rabatt der bevorzugten Gruppe, beim Bestellen festgeschrieben (D.discountFor)
        ...(discounts[i] ? { listPriceCents: drink.priceCents, discountCents: discounts[i].cents, discountPercent: discounts[i].percent, discountLabel: discounts[i].label, discountGroupId: group.id } : {}),
        vatRate: D.isPaidItem(drink, ev) ? (drink.vatRate == null ? null : Number(drink.vatRate)) : null,
        depositCents: D.depositOf(drink, ev),
        depositVatRate: D.depositOf(drink, ev) ? D.depositVatRate(drink) : null,
        sellerOrgId: D.hasCharge(drink, ev) ? drink.sellerOrgId || null : null,
        unitCostCents: U.costCentsOf(drink.costCents), // Wareneinsatz aus der Planung (Übernahme) oder von Hand
        choice: choices[i],
        choiceText: M.choiceText(choices[i]),
        // Auftrag an die Cocktailmaschine (Warteschlange, siehe pumpMachine)
        machine: M.viaMachine(ev, drink) ? { state: 'queued', jobId: D.newId('job'), progress: 0, error: '', updatedAt: now } : null,
      })),
    };
    const usesIngredients = !test && (ev.ingredientStock || []).length > 0;
    if (!test && (usesIngredients || drinks.some((d) => typeof d.stock === 'number' && d.stock > 0))) {
      const fresh = await repo.getEvent(ev.id);
      drinks.forEach((drink, i) => {
        const fd = fresh.drinks.find((d) => d.id === drink.id);
        if (fd && typeof fd.stock === 'number' && fd.stock > 0) fd.stock -= 1;
        if (usesIngredients) order.lines[i].stockUse = M.consume(fresh, drink, choices[i], { machine: !!order.lines[i].machine });
      });
      await repo.saveEvent(fresh);
      if (usesIngredients) broadcast('event', ev.id);
    }
    await repo.insertOrder(order);
    if (order.lines.some((l) => l.machine)) setImmediate(() => pumpMachine().catch(() => {}));
    return { order, replay: false };
  }

  // Bezahlstatus einer neuen Bestellung (Bezahlung selbst ist vorbereitet, nicht gebaut)
  function newPayment(ev, items, discounts = []) {
    const amountCents = items.reduce((n, d, i) => n + (D.isPaidItem(d, ev) ? d.priceCents - (discounts[i] ? discounts[i].cents : 0) : 0) + D.depositOf(d, ev), 0);
    return {
      status: amountCents > 0 ? 'open' : 'free',
      amountCents,
      currency: ev.settings.currency || 'EUR',
      method: null, // card_external | sumup_cloud | sumup_online (manual = Altbestand)
      clientTransactionId: null,
      transactionCode: null,
      readerId: null,
      paidAt: null,
      paidBy: '',
      attempts: [],
    };
  }

  async function drinksUsed(eventId, { memberId, clientId, groupId }) {
    const orders = (await repo.listOrders(memberId ? { eventId, memberId, test: false } : { eventId, clientId, test: false }))
      .filter((o) => !groupId || o.priorityGroupId === groupId);
    return orders.filter((o) => o.status !== 'cancelled').reduce((n, o) => n + o.lines.filter((l) => (l.kind || 'drink') === 'drink').reduce((m, l) => m + (l.quantity || 1), 0), 0);
  }

  const TRANSITIONS = {
    new: ['in_progress', 'ready', 'picked_up', 'cancelled'], // picked_up direkt: Ablauf „1 Tipp“
    in_progress: ['new', 'ready', 'picked_up', 'cancelled'],
    ready: ['in_progress', 'picked_up', 'cancelled'],
    picked_up: ['ready'],
    cancelled: ['new'],
  };

  function changeStatus(order, next, by, reason, ev = null) {
    if (!D.ORDER_STATUSES.includes(next)) throw new HttpError(400, 'Unbekannter Status');
    if (order.status === next) return false;
    if (!TRANSITIONS[order.status].includes(next)) throw new HttpError(409, `Statuswechsel von ${order.status} nach ${next} ist nicht möglich.`);
    // Offene Zahlung sperrt je nach Einstellung Zubereitung bzw. Ausgabe
    if (ev && order.payment && !D.PAYMENT_SETTLED.includes(order.payment.status)) {
      const pay = D.paymentSettings(ev);
      const blocked = pay.mode !== 'none' && ((pay.timing === 'at_pickup' && next === 'picked_up') || (pay.timing === 'before_preparation' && ['in_progress', 'ready', 'picked_up'].includes(next)));
      if (blocked) throw new HttpError(409, `Die Bestellung ${order.number} ist noch nicht bezahlt.`, { code: 'payment_open' });
    }
    const now = D.nowIso();
    if (next === 'in_progress') { order.startedAt = order.startedAt || now; order.claimedBy = by || order.claimedBy; }
    if (next === 'new') { order.claimedBy = ''; order.cancelledAt = null; }
    if (next === 'ready') order.readyAt = now;
    if (next === 'picked_up') { order.pickedUpAt = now; order.readyAt = order.readyAt || now; }
    if (next === 'cancelled') { order.cancelledAt = now; order.cancelReason = String(reason || '').slice(0, 200); }
    if (order.status === 'picked_up' && next === 'ready') order.pickedUpAt = null;
    order.history.push({ status: next, at: now, by: by || '' });
    order.status = next;
    for (const l of order.lines) l.status = next; // eine Station: Positionen folgen der Bestellung
    return true;
  }

  // -------------------------------------------------------------------------
  // Event-Bearbeitung

  const EDITABLE_EVENT_FIELDS = ['name', 'organizations', 'sponsorRule', 'categories', 'drinks', 'offers'];

  function sanitizeEventInput(current, input) {
    const next = JSON.parse(JSON.stringify(current));
    for (const f of EDITABLE_EVENT_FIELDS) if (f in input) next[f] = input[f];
    if (Array.isArray(input.drinks)) {
      // Felder für Snacks und Bezahlung in sauberer Form ablegen
      for (const d of next.drinks) {
        d.kind = D.ITEM_KINDS.includes(d.kind) ? d.kind : 'drink';
        const cents = d.priceCents === '' || d.priceCents == null ? null : Math.round(Number(d.priceCents));
        d.priceCents = Number.isFinite(cents) && cents > 0 ? cents : null;
        delete d.price;
        d.vatRate = d.vatRate === '' || d.vatRate == null ? null : Number(d.vatRate);
        d.sellerOrgId = d.sellerOrgId || null;
        d.stationId = d.stationId || d.station || 'bar';
        delete d.station;
        d.maxPerOrder = Number(d.maxPerOrder) > 0 ? Math.floor(Number(d.maxPerOrder)) : null;
        d.initialStock = d.initialStock === '' || d.initialStock == null ? null : Math.max(0, Math.floor(Number(d.initialStock))) || 0;
        d.allergenCodes = (Array.isArray(d.allergenCodes) ? d.allergenCodes : []).filter((c) => D.ALLERGEN_IDS.includes(c));
        d.additiveCodes = [...new Set(Array.isArray(d.additiveCodes) ? d.additiveCodes : [])].filter((c) => D.ZUSATZSTOFFE.some((z) => z.id === c));
        const dep = d.depositCents === '' || d.depositCents == null ? null : Math.round(Number(d.depositCents));
        d.depositCents = Number.isFinite(dep) && dep > 0 ? Math.min(dep, 10000) : null;
        d.barcode = String(d.barcode || '').replace(/\s/g, '').slice(0, 40);
        d.discountable = d.discountable !== false;
        d.costCents = U.costCentsOf(d.costCents);
        d.catalogId = /^prd_[a-z0-9]{4,24}$/i.test(d.catalogId || '') ? d.catalogId : null;
        d.catalogRev = d.catalogId && Number.isInteger(d.catalogRev) ? d.catalogRev : null;
        delete d.catalogSave; delete d.purchaseCents; delete d.extraCostCents;
      }
    }
    if (input.settings) {
      const keep = { acceptingOrders: current.settings.acceptingOrders };
      next.settings = { ...current.settings, ...input.settings, ...keep };
      next.settings.texts = { ...D.DEFAULT_TEXTS, ...(input.settings.texts || current.settings.texts) };
      next.settings.intro = { ...current.settings.intro, ...(input.settings.intro || {}) };
      next.settings.guestAccess = { ...current.settings.guestAccess, ...(input.settings.guestAccess || {}) };
      next.settings.monitor = { ...D.DEFAULT_MONITOR, ...(current.settings.monitor || {}), ...(input.settings.monitor || {}) };
      next.settings.donation = { ...D.DEFAULT_DONATION, ...(current.settings.donation || {}), ...(input.settings.donation || {}) };
      next.settings.donation.options = (Array.isArray(next.settings.donation.options) ? next.settings.donation.options : []).slice(0, 10).map((o) => ({
        id: /^don_[a-z0-9]{4,24}$/i.test(o.id || '') ? o.id : D.newId('don'),
        type: D.DONATION_TYPES.includes(o.type) ? o.type : 'paypal',
        active: o.active !== false,
        label: String(o.label || '').slice(0, 80),
        orgId: o.orgId || null,
        url: String(o.url || '').trim().slice(0, 500),
        recipient: String(o.recipient || '').slice(0, 70),
        iban: D.formatIban(o.iban),
        bic: String(o.bic || '').toUpperCase().replace(/\s/g, '').slice(0, 11),
        purpose: String(o.purpose || '').slice(0, 140),
        amount: o.amount === '' || o.amount == null ? null : Number(o.amount),
      }));
      const usedCodes = new Set();
      const localDt = (v) => (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(v || '')) ? String(v) : '');
      const srcGroups = Array.isArray(input.settings.priorityGroups) ? input.settings.priorityGroups : D.priorityGroups(current);
      next.settings.priorityGroups = srcGroups.slice(0, 40).map((raw) => {
        const g = D.normalizeGroup(raw);
        const access = D.GROUP_ACCESS.includes(g.access) ? g.access : 'personal';
        let code = '';
        if (access === 'link') {
          code = D.normalizeMemberCode(g.code).length === 8 ? String(g.code).toUpperCase() : '';
          while (!code || usedCodes.has(D.normalizeMemberCode(code))) code = D.generateMemberCode();
          usedCodes.add(D.normalizeMemberCode(code));
        }
        return {
          id: /^pg_[a-z0-9]{4,24}$/i.test(g.id || '') ? g.id : D.newId('pg'),
          active: g.active !== false,
          name: String(g.name || '').slice(0, 80),
          label: String(g.label || '').slice(0, 24) || 'Mitglied',
          access,
          organizations: access === 'personal' ? [...new Set(g.organizations.map(cleanOrg).filter(Boolean))].slice(0, 20) : [],
          confirmedOnly: access === 'personal' && !!g.confirmedOnly,
          code,
          window: g.window === 'time' ? 'time' : 'event',
          from: localDt(g.from),
          until: localDt(g.until),
          exclusive: g.window === 'time' && !!g.exclusive,
          numberPrefix: String(g.numberPrefix || '').toUpperCase().trim().slice(0, 2),
          drinksPerOrder: Math.max(1, Math.min(4, Math.floor(Number(g.drinksPerOrder) || 1))),
          maxDrinksPerEvent: Number(g.maxDrinksPerEvent) > 0 ? Math.floor(Number(g.maxDrinksPerEvent)) : null,
          allowWhenPaused: !!g.allowWhenPaused,
          discountPercent: Number(g.discountPercent) > 0 ? Math.min(100, Math.round(Number(g.discountPercent) * 10) / 10) : 0,
          discountKinds: (Array.isArray(g.discountKinds) ? g.discountKinds : []).filter((k) => D.ITEM_KINDS.includes(k)),
          discountSellerOrgIds: (Array.isArray(g.discountSellerOrgIds) ? g.discountSellerOrgIds : []).map(String).slice(0, 20),
          welcomeText: String(g.welcomeText || '').slice(0, 300),
        };
      });
      delete next.settings.members;
      delete next.settings.guestGroups;
      next.settings.exclusiveWindows = (Array.isArray(next.settings.exclusiveWindows) ? next.settings.exclusiveWindows : []).slice(0, 20).map((w) => ({
        id: /^exw_[a-z0-9]{4,24}$/i.test(w.id || '') ? w.id : D.newId('exw'),
        from: localDt(w.from),
        until: localDt(w.until),
        label: String(w.label || '').slice(0, 80),
      }));
      next.settings.kioskResetSeconds = Number(next.settings.kioskResetSeconds);
      next.settings.idleResetSeconds = Number(next.settings.idleResetSeconds) || 120;
      next.settings.mobileMaxActiveOrders = Math.max(1, Number(next.settings.mobileMaxActiveOrders) || 1);
      next.settings.orderPrefix = String(next.settings.orderPrefix || '').toUpperCase().trim();
      next.settings.zugangOrt = String(next.settings.zugangOrt || '').trim().slice(0, 60);
      next.settings.workflow = D.WORKFLOWS.includes(next.settings.workflow) ? next.settings.workflow : 'full';
      next.settings.currency = /^[A-Z]{3}$/.test(next.settings.currency || '') ? next.settings.currency : 'EUR';
      next.settings.maxItemsPerOrder = Math.max(1, Math.min(10, Math.floor(Number(next.settings.maxItemsPerOrder) || 1)));
      next.settings.maxDrinksPerOrder = Math.max(1, Math.min(10, Math.floor(Number(next.settings.maxDrinksPerOrder) || 1)));
      const priv = next.settings.privacy || {};
      const days = Math.floor(Number(priv.retentionDays));
      next.settings.privacy = { retentionDays: Number.isFinite(days) ? Math.max(1, Math.min(365, days)) : D.DEFAULT_RETENTION_DAYS, text: String(priv.text || '').slice(0, 3000) };
      const stIds = new Set();
      next.settings.stations = (Array.isArray(next.settings.stations) ? next.settings.stations : []).slice(0, 20).map((st) => {
        let id = String(st.id || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 30) || D.slugify(st.name || '') || D.newId('stn');
        while (stIds.has(id)) id = `${id}-2`;
        stIds.add(id);
        return { id, name: String(st.name || '').slice(0, 40) || id };
      });
      if (!next.settings.stations.length) next.settings.stations = [{ id: 'bar', name: 'Bar' }];
      const pay = D.paymentSettings(next, { raw: true });
      if (!next.settings.features || typeof next.settings.features !== 'object') D.migrateFeatures(next); // ältere Clients/Importe
      next.settings.features = Object.fromEntries(D.FEATURE_KEYS.map((k) => [k, !!next.settings.features[k]]));
      {
        const mm = M.machineSettings({ settings: { machine: next.settings.machine || {} } }, { raw: true });
        next.settings.machine = { mode: mm.mode, url: mm.url.slice(0, 200), autoReady: mm.autoReady, requireGlass: mm.requireGlass, swapWarnDrinks: mm.swapWarnDrinks, lowWarnDrinks: mm.lowWarnDrinks, sizes: mm.sizes, strengths: mm.strengths, allowVirgin: mm.allowVirgin, leaderboard: mm.leaderboard, leaderboardHours: mm.leaderboardHours, paymentAt: mm.paymentAt };
      }
      {
        const dv = D.datevSettings({ settings: { datev: { ...D.DEFAULT_DATEV, ...(next.settings.datev || {}) } } });
        const raw = next.settings.datev || {};
        const accOrEmpty = (k) => (/^\d{4,8}$/.test(String(raw[k] || '').trim()) ? String(raw[k]).trim() : '');
        next.settings.datev = { chart: dv.chart, transit: accOrEmpty('transit'), revenue19: accOrEmpty('revenue19'), revenue7: accOrEmpty('revenue7'), revenue0: accOrEmpty('revenue0'), sellers: dv.sellers };
      }
      next.settings.payment = {
        mode: pay.mode,
        timing: pay.timing,
        readers: pay.readers.slice(0, 20).map((r) => ({ id: String(r.id || '').slice(0, 60), name: String(r.name || '').slice(0, 40), stationId: r.stationId || null, sellerOrgId: r.sellerOrgId || null })),
        depositDonation: pay.depositDonation,
        online: pay.online,
      };
    }
    // Verfügbarkeit wird live an der Bar gesteuert und hier nicht überschrieben.
    const currentDrinks = new Map(current.drinks.map((d) => [d.id, d]));
    next.drinks = (next.drinks || []).map((d) => {
      const base = { ...D.emptyDrink(), ...d };
      const cur = currentDrinks.get(d.id);
      if (cur) { base.soldOut = cur.soldOut; base.stock = cur.stock; }
      base.ingredients = (base.ingredients || []).map((x) => String(x).trim()).filter(Boolean);
      base.volume = String(base.volume || '').trim().slice(0, 20);
      base.viaMachine = base.viaMachine !== false;
      base.sponsorOrgIds = [...new Set(base.sponsorOrgIds || [])];
      base.recipe = { amounts: '', steps: '', garnish: '', glass: '', ...(base.recipe || {}) };
      base.recipe.items = CBY.normalizeItems(base.recipe.items).slice(0, 30);
      if (!base.ingredients.length && base.recipe.items.length) base.ingredients = base.recipe.items.map((x) => x.name);
      return base;
    });
    next.organizations = (next.organizations || []).map((o) => ({ ...D.emptyOrganization(), ...o, name: String(o.name || '').trim(), address: String(o.address || '').trim().slice(0, 300), taxId: String(o.taxId || '').trim().slice(0, 40) }));
    next.offers = (next.offers || []).map((o) => ({ ...D.emptyOffer(), ...o }));
    next.categories = (next.categories || []).filter((c) => c && c.id && String(c.name || '').trim());
    next.sponsorRule = { mode: null, singleOrgId: null, jointOrgIds: [], ...(next.sponsorRule || {}) };
    next.sponsorRule.jointOrgIds = [...new Set(next.sponsorRule.jointOrgIds || [])];
    // Entfernte Organisationen dürfen nirgends mehr verwendet werden.
    const removed = current.organizations.filter((o) => !next.organizations.some((n) => n.id === o.id));
    const blocked = [];
    for (const org of removed) {
      const refs = D.organizationReferences(next, org.id);
      if (refs.length) blocked.push({ orgId: org.id, name: org.name, references: refs });
    }
    if (blocked.length) {
      throw new HttpError(409, 'Mindestens eine entfernte Organisation wird noch verwendet. Bitte die Verweise zuerst umstellen.', { code: 'org_in_use', blocked });
    }
    return next;
  }

  async function adminEventView(ev) {
    D.migratePriorityGroups(ev);
    D.migrateItems(ev);
    D.migrateFeatures(ev);
    const orders = await repo.listOrders({ eventId: ev.id });
    const issues = D.validateEvent(ev);
    return {
      ...ev,
      isActive: (await repo.getActiveEventId()) === ev.id,
      orderCount: orders.filter((o) => !o.test).length,
      testOrderCount: orders.filter((o) => o.test).length,
      issues,
      purgeDueAt: D.purgeDueAt(ev),
      personalOrderCount: orders.filter((o) => o.callName || o.clientId || o.memberId || o.memberName).length,
      privacyDefaultText: D.DEFAULT_PRIVACY_TEXT,
      effectiveSponsors: Object.fromEntries(ev.drinks.map((d) => [d.id, D.resolveSponsors(ev, d).map((o) => o.id)])),
      machineTokenSet: !!(config.machine && config.machine.token),
      stockBlocked: stockBlocked(ev),
      sumup: sumupView(ev),
      depositOverview: depositOverview(orders),
    };
  }

  // Pfand einer Veranstaltung auf einen Blick: verkauft, erstattet, gespendet, noch draußen und
  // vor allem: Becher, die zurück sind, deren Erstattung aber noch aussteht („später prüfen“).
  function depositOverview(orders) {
    const v = { soldUnits: 0, soldCents: 0, returnedUnits: 0, returnedCents: 0, donatedUnits: 0, donatedCents: 0, pendingOrders: 0, pendingUnits: 0, pendingCents: 0, unclearOrders: 0, outUnits: 0, outCents: 0, pending: [] };
    for (const o of orders) {
      if (o.test || !o.payment || o.payment.status !== 'paid') continue;
      const dep = D.depositSummary(o);
      if (!dep.units) continue;
      const unit = dep.units ? Math.round(dep.cents / dep.units) : 0;
      const held = Math.min(heldUnits(o.payment), dep.openUnits);
      v.soldUnits += dep.units; v.soldCents += dep.cents;
      v.returnedUnits += dep.returnedUnits; v.returnedCents += dep.returnedCents;
      v.donatedUnits += dep.donatedUnits; v.donatedCents += dep.donatedUnits * unit;
      v.outUnits += dep.openUnits - held; v.outCents += (dep.openUnits - held) * unit;
      if (held) {
        const pend = o.payment.depositRefundPending;
        const cents = (pend ? pend.cents : 0) + ((o.payment.depositNoted && o.payment.depositNoted.units) || 0) * unit;
        v.pendingOrders += 1; v.pendingUnits += held; v.pendingCents += cents;
        if (pend) v.unclearOrders += 1;
        if (v.pending.length < 30) v.pending.push({ number: o.number, callName: o.callName || '', units: held, cents, unclear: !!pend });
      }
    }
    return v;
  }

  function networkInfo() {
    const addrs = [];
    for (const [name, list] of Object.entries(os.networkInterfaces())) {
      for (const a of list || []) if (a.family === 'IPv4' && !a.internal) addrs.push({ interface: name, address: a.address, url: `http://${a.address}:${port_}` });
    }
    return { port: port_, addresses: addrs, hostname: os.hostname(), failover: failoverInfo(), zweitkopie: repo.zweitkopie ? { aktiv: repo.zweitkopie.status.aktiv, ok: repo.zweitkopie.status.ok, at: repo.zweitkopie.status.at, fehler: repo.zweitkopie.status.fehler } : null };
  }

  function qrSvg(text, { margin = 2 } = {}) {
    const qr = qrcode(0, 'M');
    qr.addData(String(text));
    qr.make();
    const n = qr.getModuleCount();
    const size = n + margin * 2;
    let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + margin} ${r + margin}h1v1h-1z`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
  }

  function csvEscape(v) {
    const s = v == null ? '' : String(v);
    return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  // -------------------------------------------------------------------------
  // Routing

  const routes = [];
  const route = (method, pattern, handler, { lock = true } = {}) => {
    const keys = [];
    const re = new RegExp(`^${pattern.replace(/\./g, '\\.').replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; })}$`);
    routes.push({ method, re, keys, handler, lock });
  };

  // --- Sitzung
  route('POST', '/api/login', async (req, res) => {
    if (isPublicHost(req)) throw new HttpError(404, 'Nicht gefunden');
    if (!rateLimit(`login:${clientIp(req)}`, 10, 5 * 60 * 1000)) throw new HttpError(429, 'Zu viele Versuche. Bitte kurz warten.');
    const body = await readJson(req);
    const pw = String(body.password || '');
    const cfg = await repo.getConfig();
    let role = null;
    if (verifyPassword(pw, cfg.adminPasswordHash)) role = 'admin';
    else if (verifyPassword(pw, cfg.barPasswordHash)) role = 'bar';
    if (!role) throw new HttpError(401, 'Das Passwort ist falsch.');
    if (body.need === 'admin' && role !== 'admin') throw new HttpError(403, 'Das ist das Bar-Passwort. Für die Administration bitte das Admin-Passwort eingeben.', { code: 'admin_required' });
    const token = crypto.randomBytes(24).toString('hex');
    const expiresAt = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
    await repo.putSession(token, { role, createdAt: D.nowIso(), expiresAt, device: String(body.device || '').slice(0, 40) });
    await repo.deleteSessions({ expired: true });
    send(res, 200, { ok: true, role }, { 'Set-Cookie': sessionCookie(req, token, SESSION_DAYS * 86400) });
  });
  route('POST', '/api/logout', async (req, res) => {
    const token = sessionToken(req);
    if (token) await repo.deleteSession(token);
    send(res, 200, { ok: true }, { 'Set-Cookie': [sessionCookie(req, '', 0), `${SESSION_COOKIE}=; Path=/; Max-Age=0`] });
  });
  route('GET', '/api/session', async (req, res) => {
    const sess = isPublicHost(req) ? null : staffSession(req);
    send(res, 200, { staff: !!sess, role: sess ? sess.role : null, publicHost: isPublicHost(req) });
  });

  // Cookie für die Team-Sitzung. Bei HTTPS mit __Host-Präfix und Secure.
  function sessionCookie(req, value, maxAge) {
    const secure = cookieIsSecure(req);
    const name = secure ? SESSION_COOKIE_SECURE : SESSION_COOKIE;
    return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
  }

  // --- Gäste
  route('GET', '/api/guest/event', async (req, res, { query }) => {
    const ev = await resolveEvent({ query });
    if (!ev) return send(res, 200, { event: null });
    const isActive = ev.id === await repo.getActiveEventId();
    if (!isActive && ev.status !== 'open') requireStaff(req); // Entwürfe nur als Vorschau fürs Team
    const view = D.publicEventView(ev);
    view.preview = !isActive && ev.status === 'draft';
    view.serverTime = D.nowIso();
    if (query.get('eventId') && ev.status === 'draft') view.preview = true;
    send(res, 200, { event: view });
  });

  // Persönlicher Code: Person suchen und die passende bevorzugte Gruppe dieser Veranstaltung.
  // state = 'active' heißt: jetzt bevorzugt. Sonst bestellt die Person als normaler Gast.
  async function personForGuest(ev, code) {
    const personal = D.priorityGroups(ev).filter((g) => D.groupOn(ev, g) && g.access === 'personal');
    if (!personal.length) throw new HttpError(409, 'Bei dieser Veranstaltung gibt es keine Bestellung mit persönlichem Code. Du kannst ganz normal bestellen.', { code: 'member_off' });
    const person = D.findMemberByCode(await repo.listMembers(), code);
    if (!person) throw new HttpError(403, 'Dein persönlicher Code ist nicht (mehr) gültig. Du kannst ganz normal bestellen oder an der Theke fragen.', { code: 'member_invalid' });
    const group = D.pickGroup(D.groupsForPerson(ev, person));
    if (!group) {
      const orgFits = personal.some((g) => !g.organizations.length || g.organizations.some((o) => sameOrg(o, person.organization)));
      if (orgFits) throw new HttpError(403, 'Für diese Veranstaltung liegt von dir keine Zusage vor. Du kannst ganz normal bestellen oder an der Theke fragen.', { code: 'member_not_confirmed' });
      throw new HttpError(403, 'Für deine Organisation gibt es bei dieser Veranstaltung keine bevorzugte Bestellung. Du kannst ganz normal bestellen.', { code: 'member_no_group' });
    }
    return { person, group, state: D.groupState(group) };
  }

  function linkGroupForGuest(ev, code) {
    const group = D.findLinkGroup(ev, code);
    if (!group) throw new HttpError(403, 'Dieser Gruppenlink ist nicht (mehr) gültig. Du kannst ganz normal bestellen.', { code: 'group_invalid' });
    return { group, state: D.groupState(group) };
  }

  async function quotaLeft(ev, group, key) {
    const max = Number(group.maxDrinksPerEvent) || 0;
    if (!max || !key) return null;
    return Math.max(0, max - await drinksUsed(ev.id, key));
  }

  route('POST', '/api/guest/group-check', async (req, res, { query }) => {
    const body = await readJson(req);
    const ev = await resolveEvent({ query, body });
    if (!ev || !await guestMayAccess(req, ev)) throw new HttpError(404, 'Veranstaltung nicht gefunden.');
    if (!rateLimit(`member:${clientIp(req)}`, 15, 10 * 60 * 1000)) throw new HttpError(429, 'Zu viele Versuche. Bitte kurz warten.');
    const { group } = linkGroupForGuest(ev, body.code);
    const clientId = String(body.clientId || '').slice(0, 64) || null;
    const info = D.publicGroupInfo(group);
    info.discount = D.groupDiscountInfo(ev, group);
    info.left = await quotaLeft(ev, group, clientId ? { clientId, groupId: group.id } : null);
    send(res, 200, { ok: true, group: info, serverTime: D.nowIso() });
  });

  route('POST', '/api/guest/orders', async (req, res) => {
    const body = await readJson(req);
    const channel = body.channel === 'mobile' ? 'mobile' : 'kiosk';
    const ev = body.eventId ? await repo.getEvent(body.eventId) : null;
    if (!ev) throw new HttpError(404, 'Veranstaltung nicht gefunden.');
    if (!await guestMayAccess(req, ev)) throw new HttpError(409, 'Diese Veranstaltung ist gerade nicht aktiv.', { code: 'not_active' });
    const test = ev.status === 'draft' && !!staffSession(req) && !isPublicHost(req);
    let prio = null;
    if (body.memberCode || body.groupCode) {
      if (!rateLimit(`member:${clientIp(req)}`, 30, 10 * 60 * 1000)) throw new HttpError(429, 'Zu viele Versuche. Bitte kurz warten.');
      const found = body.memberCode ? await personForGuest(ev, body.memberCode) : linkGroupForGuest(ev, body.groupCode);
      // Außerhalb des Zeitfensters: normaler Gast (Rufname bleibt)
      if (found.state === 'active') prio = { group: found.group, person: found.person || null };
      else if (found.person && !body.callName) body.callName = D.firstName(found.person.name);
    }
    const { order, replay } = await createOrder(ev, body, { channel, test, prio, clientId: String(body.clientId || '').slice(0, 64) || null, ip: clientIp(req) });
    if (!replay) broadcast('orders', ev.id);
    send(res, replay ? 200 : 201, { order: guestOrderView(order), replay });
  });

  // Mitgliedscode prüfen (ohne Bestellung). Begrenzte Versuche gegen Ausprobieren.
  route('POST', '/api/guest/member-check', async (req, res, { query }) => {
    const body = await readJson(req);
    const ev = await resolveEvent({ query, body });
    if (!ev || !await guestMayAccess(req, ev)) throw new HttpError(404, 'Veranstaltung nicht gefunden.');
    if (!rateLimit(`member:${clientIp(req)}`, 15, 10 * 60 * 1000)) throw new HttpError(429, 'Zu viele Versuche. Bitte kurz warten.');
    const { person, group } = await personForGuest(ev, body.code);
    person.lastSeenAt = D.nowIso();
    await repo.updateMember(person);
    const info = D.publicGroupInfo(group);
    info.discount = D.groupDiscountInfo(ev, group);
    info.left = await quotaLeft(ev, group, { memberId: person.id });
    send(res, 200, { ok: true, member: { firstName: D.firstName(person.name), organization: person.organization || '', drinksPerOrder: info.drinksPerOrder, left: info.left }, group: info, serverTime: D.nowIso() });
  });

  route('GET', '/api/guest/orders/by-key/:key', async (req, res, { params, query }) => {
    const order = await repo.findOrderByKey(params.key, query.get('eventId') || undefined);
    if (!order) return send(res, 404, { error: 'Keine Bestellung zu diesem Schlüssel.', code: 'not_found' });
    send(res, 200, { order: guestOrderView(order) });
  });

  // „Pfand spenden“ am Gästehandy: Der Gast überlässt das offene Pfand dem Stand (keine Erstattung).
  // Nur mit eingeschalteter Einstellung; der Bestellschlüssel ist der Nachweis des Gastes.
  route('POST', '/api/guest/orders/by-key/:key/deposit-donate', async (req, res, { params }) => {
    const body = await readJson(req);
    const order = await repo.findOrderByKey(params.key, body.eventId || undefined);
    if (!order) return send(res, 404, { error: 'Keine Bestellung zu diesem Schlüssel.', code: 'not_found' });
    const updated = await donateDeposit(order, body.units, 'Gast');
    send(res, 200, { order: guestOrderView(updated) });
    }, { lock: false });

  // Selbstbedienung: Der Gast meldet am Handy die Rückgabe an (units = Becher, 0 = zurücknehmen) und
  // stellt die Becher hin. Erstattet wird erst, wenn die Bar die Becher gesehen und bestätigt hat.
  route('POST', '/api/guest/orders/by-key/:key/deposit-request', async (req, res, { params }) => {
    const body = await readJson(req);
    const order = await repo.findOrderByKey(params.key, body.eventId || undefined);
    if (!order) return send(res, 404, { error: 'Keine Bestellung zu diesem Schlüssel.', code: 'not_found' });
    if (!order.payment || order.payment.status !== 'paid') throw new HttpError(409, 'Pfand gibt es erst nach dem Bezahlen zurück.', { code: 'not_paid' });
    if (order.status !== 'picked_up') throw new HttpError(409, 'Die Rückgabe lässt sich erst anmelden, wenn die Bestellung ausgegeben ist.', { code: 'not_picked_up' });
    const open = D.depositSummary(order).openUnits - heldUnits(order.payment); // schon zurückgegebene Becher zählen nicht
    const units = Math.max(0, Math.floor(Number(body.units) || 0));
    if (units && !open) throw new HttpError(409, 'Für diese Bestellung ist kein Pfand mehr offen.', { code: 'no_deposit' });
    if (units > open) throw new HttpError(409, `Für diese Bestellung ist nur noch Pfand für ${open} Stück offen.`, { code: 'too_many' });
    const updated = await setPayment(order.id, (pp) => {
      if (units) pp.depositRequest = { at: D.nowIso(), units }; else delete pp.depositRequest;
    });
    broadcast('orders', order.eventId);
    send(res, 200, { order: guestOrderView(updated) });
  }, { lock: false });

  // Spendenlink vom Gästehandy: zählen und weiterleiten (Zahlung passiert nur beim Anbieter).
  route('GET', '/go/spende/:optionId', async (req, res, { params }) => {
    for (const ev of await repo.listEvents()) {
      const opt = D.publicDonation(ev).options.find((o) => o.id === params.optionId && o.url);
      if (opt) {
        await repo.countClick('donation', ev.id, opt.id);
        res.writeHead(302, { Location: opt.url, 'Cache-Control': 'no-store' });
        return res.end();
      }
    }
    throw new HttpError(404, 'Spendenmöglichkeit nicht gefunden');
  });

  route('GET', '/go/:offerId', async (req, res, { params }) => {
    for (const ev of await repo.listEvents()) {
      const offer = ev.offers.find((o) => o.id === params.offerId);
      if (offer && D.isHttpUrl(offer.url)) {
        await repo.countClick('offer', ev.id, offer.id);
        res.writeHead(302, { Location: offer.url, 'Cache-Control': 'no-store' });
        return res.end();
      }
    }
    throw new HttpError(404, 'Angebot nicht gefunden');
  });

  // Beleg für Gäste (öffentlich über die zufällige Adresse, auch über den Internetzugang)
  route('GET', '/api/receipt/:token', async (req, res, { params }) => {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(params.token)) throw new HttpError(404, 'Beleg nicht gefunden');
    const ip = clientIp(req);
    if (!rateLimit(`receipt:${ip}`, 60, 10 * 60 * 1000)) throw new HttpError(429, 'Zu viele Anfragen. Bitte später erneut versuchen.');
    let found = null;
    for (const ev of await repo.listEvents()) {
      const o = (await repo.listOrders({ eventId: ev.id })).find((x) => x.receiptToken === params.token);
      if (o) { found = { ev, o }; break; }
    }
    const view = found && D.receiptView(found.ev, found.o);
    if (!view) throw new HttpError(404, 'Beleg nicht gefunden oder noch nicht bezahlt.', { code: 'not_found' });
    res.setHeader('Cache-Control', 'no-store');
    send(res, 200, { receipt: view });
  });

  route('GET', '/api/qr.svg', async (req, res, { query }) => {
    const data = String(query.get('data') || '').slice(0, 1000);
    if (!data) throw new HttpError(400, 'data fehlt');
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=3600' });
    res.end(qrSvg(data));
  });

  // --- Monitor (öffentlich, nur Nummern und Status)
  route('GET', '/api/monitor', async (req, res, { query }) => {
    const ev = await resolveEvent({ query });
    if (!ev) return send(res, 200, { event: null, orders: [] });
    if (ev.id !== await repo.getActiveEventId() && ev.status !== 'open') requireStaff(req);
    const includeTest = ev.status === 'draft';
    const since = Date.now() - 3 * 60 * 1000;
    const orders = (await repo.listOrders({ eventId: ev.id }))
      .filter((o) => (includeTest || !o.test) && (D.ACTIVE_ORDER_STATUSES.includes(o.status) || (o.status === 'picked_up' && Date.parse(o.pickedUpAt) > since)))
      .map((o) => monitorView(o, ev.settings.monitorShowNames));
    send(res, 200, {
      event: { id: ev.id, slug: ev.slug, name: ev.name, status: ev.status, acceptingOrders: ev.settings.acceptingOrders, hostLabel: ev.settings.hostLabel, pauseMessage: ev.settings.texts.pauseMessage, readyMinutes: ev.settings.monitorReadyMinutes, monitor: D.monitorSettings(ev), donation: D.monitorDonation(ev), exclusiveWindows: D.publicExclusiveWindows(ev), organizations: ev.organizations.map((o) => ({ name: o.name, logoUrl: o.logoUrl })) },
      orders,
      leaderboard: M.machineOn(ev) && M.machineSettings(ev).leaderboard ? M.leaderboard(ev, await repo.listOrders({ eventId: ev.id }), { hours: M.machineSettings(ev).leaderboardHours }).slice(0, 6) : null,
      serverTime: D.nowIso(),
    });
  });

  // --- Live-Updates (?event=<kurzname> bzw. ?eventId=… : nur Änderungen dieser Veranstaltung)
  route('GET', '/api/stream', async (req, res, { query }) => {
    let scope = null;
    if (query.get('event') || query.get('eventId')) {
      const ev = await resolveEvent({ query });
      if (ev) scope = ev.id;
    }
    const ip = clientIp(req);
    let fromIp = 0;
    for (const c of sseClients) if (c.cbIp === ip) fromIp++;
    if (fromIp >= limits.ssePerIp || sseClients.size >= limits.sseTotal) {
      // retry-Hinweis: der Browser versucht es später erneut, die Seite lädt per Abfrage weiter.
      throw new HttpError(429, 'Zu viele Live-Verbindungen. Bitte später erneut versuchen.', { code: 'sse_limit' });
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write(`retry: 2000\nevent: hello\ndata: ${JSON.stringify({ at: Date.now() })}\n\n`);
    res.cbEventId = scope;
    res.cbIp = ip;
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
  });

  route('GET', '/api/health', async (req, res) => {
    // Liest einmal aus der Datenbank, damit der Wächter auch eine hängende Datenbank bemerkt
    await repo.getActiveEventId();
    const z = repo.zweitkopie && repo.zweitkopie.status;
    send(res, 200, { ok: true, time: D.nowIso(), storage: repo.kind, zweitkopie: !z || !z.aktiv ? 'aus' : z.ok === false ? 'fehler' : 'ok', failover: failoverInfo() });
  });

  // --- Bar / Ausgabe
  route('GET', '/api/bar/state', async (req, res, { query }) => {
    requireStaff(req);
    const ev = await resolveEvent({ query });
    if (!ev) return send(res, 200, { event: null, orders: [] });
    const since = Date.now() - 6 * 3600 * 1000;
    const allOrders = await repo.listOrders({ eventId: ev.id });
    const depositRequests = allOrders.filter((o) => o.payment && o.payment.status === 'paid' && liveRequest(o.payment) && D.depositSummary(o).openUnits - heldUnits(o.payment) > 0).length;
    const orders = allOrders.filter((o) => D.ACTIVE_ORDER_STATUSES.includes(o.status) || Date.parse(o.pickedUpAt || o.cancelledAt || o.createdAt) > since);
    const noStock = M.unavailableDrinkIds(ev);
    send(res, 200, {
      failover: failoverInfo(),
      depositRequests,
      // Schlange der am Handy angemeldeten Rückgaben, die neueste zuerst (der Gast steht meist noch da); nach 15 Minuten läuft eine Anmeldung ab
      depositQueue: allOrders.filter((o) => o.payment && o.payment.status === 'paid' && liveRequest(o.payment) && D.depositSummary(o).openUnits - heldUnits(o.payment) > 0)
        .sort((a, b) => String(b.payment.depositRequest.at).localeCompare(String(a.payment.depositRequest.at)))
        .slice(0, 30)
        .map((o) => { const u = Math.min(o.payment.depositRequest.units, D.depositSummary(o).openUnits - heldUnits(o.payment)); const first = D.depositSummary(o).lines.find((l) => l.openUnits > 0) || { unitCents: 0 }; return { id: o.id, number: o.number, callName: o.callName || '', units: u, at: o.payment.depositRequest.at, sumup: D.SUMUP_METHODS.includes(o.payment.method) && !!o.payment.transactionId && !o.payment.depositRefundPending, unitCents: first.unitCents, currency: o.payment.currency }; }),
      depositChecks: allOrders.filter((o) => heldUnits(o.payment) > 0).length, // Becher zurück, Erstattung noch zu prüfen
      event: {
        id: ev.id,
        slug: ev.slug,
        name: ev.name,
        status: ev.status,
        acceptingOrders: ev.settings.acceptingOrders,
        mobileOrdering: ev.settings.mobileOrdering,
        workflow: D.WORKFLOWS.includes(ev.settings.workflow) ? ev.settings.workflow : 'full',
        stations: D.stations(ev),
        payment: { depositDonation: D.paymentSettings(ev).depositDonation, mode: D.paymentSettings(ev).mode, timing: D.paymentSettings(ev).timing, readers: D.paymentSettings(ev).readers.map((r) => ({ id: r.id, name: r.name, stationId: r.stationId, sellerOrgId: r.sellerOrgId })), sumupReady: sumup.configured(), sharedAccount: sharedSumUpAccount(ev) },
        priorityGroups: D.priorityGroups(ev).filter((g) => D.groupOn(ev, g)).map((g) => ({ id: g.id, name: g.name, label: g.label, access: g.access, state: D.groupState(g), window: g.window, from: g.from, until: g.until })),
        drinks: ev.drinks.map((d) => ({ id: d.id, name: d.name, status: d.status, soldOut: d.soldOut, noStock: noStock.has(d.id), stock: d.stock, stationId: D.itemStation(ev, d), priceCents: D.isPaidItem(d, ev) ? d.priceCents : null, depositCents: D.depositOf(d, ev) || null, kind: d.kind, recipe: d.recipe, allergens: D.allergenText(d), sponsors: D.resolveSponsors(ev, d).map((o) => o.name) })),
        categories: ev.categories,
        guestBase: (() => { try { const ga = ev.settings.guestAccess || {}; return new URL(ga.publicUrl || ga.localUrl).origin; } catch { return ''; } })(),
        machine: machineView(ev),
      },
      orders,
      serverTime: D.nowIso(),
    });
  });

  route('POST', '/api/bar/orders/:id/status', async (req, res, { params }) => {
    requireStaff(req);
    const body = await readJson(req);
    const order = await repo.getOrder(params.id);
    if (!order) throw new HttpError(404, 'Bestellung nicht gefunden');
    if (body.expectedStatus && body.expectedStatus !== order.status) {
      throw new HttpError(409, `Die Bestellung ${order.number} wurde inzwischen an einem anderen Gerät geändert.`, { code: 'stale', order });
    }
    const ev = await repo.getEvent(order.eventId);
    const before = order.status;
    if (body.status === 'cancelled' && order.status !== 'cancelled' && order.payment && order.payment.status === 'paid' && String(body.reason || '').trim().length < 3) {
      throw new HttpError(400, `Die Bestellung ${order.number} ist bezahlt. Bitte einen Grund für das Storno angeben.`, { code: 'reason_required' });
    }
    if (changeStatus(order, body.status, String(body.station || '').slice(0, 30), body.reason, ev)) {
      await repo.updateOrder(order);
      if (!order.test && ev && (order.status === 'cancelled' || before === 'cancelled')) await adjustStock(ev, order, order.status === 'cancelled' ? +1 : -1);
      const running = machineRt.adapter && machineRt.adapter.state().jobId;
      if (order.status === 'cancelled' && running && order.lines.some((l) => l.machine && l.machine.jobId === running)) await machineRt.adapter.stop();
      if (order.status === 'cancelled' && ev && onlineOpen(order.payment) && order.payment.status !== 'paid') closeOnline(ev, order, 'storniert').catch(() => {});
    }
    broadcast('orders', order.eventId);
    send(res, 200, { order });
  });

  // Artikel einer Bestellposition mit dem beim Bestellen eingefrorenen Rezept (line.recipe).
  // Ein später geändertes Rezept des Artikels gilt nur für neue Bestellungen.
  function lineDrink(ev, line) {
    const current = ev.drinks.find((d) => d.id === line.itemId) || null;
    const frozen = line.recipe && Array.isArray(line.recipe.items) && line.recipe.items.length ? line.recipe : null;
    if (!current) return { name: line.name, recipe: line.recipe || {} };
    return frozen ? { ...current, name: line.name, recipe: frozen } : current;
  }

  // Bestand bei Storno zurückgeben bzw. bei Rücknahme der Stornierung wieder abziehen
  async function adjustStock(ev, order, dir) {
    let changed = false;
    for (const l of order.lines) {
      const d = ev.drinks.find((x) => x.id === l.itemId);
      if (d && typeof d.stock === 'number') {
        d.stock = Math.max(0, d.stock + dir * (l.quantity || 1));
        changed = true;
      }
      if (l.stockUse && dir > 0) { M.restore(ev, l.stockUse); changed = true; }
      if (l.stockUse && dir < 0 && d) { l.stockUse = M.consume(ev, lineDrink(ev, l), l.choice, { machine: !!l.machine }); changed = true; }
    }
    if (dir < 0 && order.lines.some((l) => l.stockUse)) await repo.updateOrder(order);
    if (changed) { await repo.saveEvent(ev); broadcast('event', ev.id); }
  }


  // -------------------------------------------------------------------------
  // Cocktailmaschine: Warteschlange und Live-Status
  //
  // Jede Position eines Maschinen-Drinks ist ein Auftrag (line.machine). Es läuft immer genau einer.
  // Simulator und direkte API werden von hier aus angestoßen (pumpMachine), ein Addon auf der
  // Maschine holt Aufträge selbst über /api/machine/next ab. Beides nutzt dieselbe Auswahl und
  // dieselbe Statusverarbeitung (updateJob).

  const machineRt = { adapter: null, key: '', pumping: false, lastDone: [] };
  const JOB_TIMEOUT_MS = 10 * 60 * 1000;

  async function machineEvent() {
    const ev = await repo.getActiveEvent();
    return ev && M.machineSettings(ev).mode !== 'off' ? ev : null;
  }

  function ensureAdapter(ev) {
    const m = ev ? M.machineSettings(ev) : { mode: 'off', url: '' };
    const key = ['simulator', 'api'].includes(m.mode) ? `${m.mode}|${m.url}` : '';
    if (key === machineRt.key) return machineRt.adapter;
    if (machineRt.adapter) machineRt.adapter.close();
    machineRt.key = key;
    machineRt.adapter = key ? createMachineAdapter(m.mode, { simMs: config.machine.simMs, url: m.url, password: config.machine.password, authHeader: config.machine.authHeader }) : null;
    const a = machineRt.adapter;
    if (a) {
      a.on('progress', (e) => updateJob(e.jobId, { state: 'preparing', progress: e.progress }).catch(() => {}));
      a.on('done', (e) => updateJob(e.jobId, { state: 'done', progress: 100 }).catch(() => {}));
      a.on('error', (e) => updateJob(e.jobId, { state: 'error', error: e.message, code: e.code }).catch(() => {}));
      a.on('levels', (levels) => applyLevels(levels).catch(() => {}));
    }
    return a;
  }

  async function applyLevels(levels) {
    const ev = await machineEvent();
    if (!ev) return;
    M.applyMachineLevels(ev, levels);
    await repo.saveEvent(ev);
    broadcast('event', ev.id);
  }

  const isRunning = (l) => l.machine && ['sent', 'preparing'].includes(l.machine.state);

  async function machineOrders(ev) {
    return (await repo.listOrders({ eventId: ev.id, statuses: ['new', 'in_progress'] })).filter((o) => o.lines.some((l) => l.machine));
  }

  // Nächster Auftrag: bevorzugte Gruppen zuerst, dann nach Eingang. Offene Zahlung vor der Zubereitung sperrt.
  function nextJob(ev, orders) {
    const pay = D.paymentSettings(ev);
    const sorted = [...orders].sort((a, b) => (b.priorityGroupId ? 1 : 0) - (a.priorityGroupId ? 1 : 0) || Date.parse(a.createdAt) - Date.parse(b.createdAt));
    for (const o of sorted) {
      if (pay.mode !== 'none' && pay.timing === 'before_preparation' && o.payment && !D.PAYMENT_SETTLED.includes(o.payment.status)) continue;
      const line = o.lines.find((l) => l.machine && l.machine.state === 'queued');
      if (line) return { order: o, line };
    }
    return null;
  }

  function jobFor(ev, order, line) {
    const drink = lineDrink(ev, line);
    const m = M.machineSettings(ev);
    const choice = line.choice || M.resolveChoice(ev, drink, {}) || { volumeMl: M.recipeVolume(drink), alcoholFactor: 1, virgin: false };
    return {
      jobId: line.machine.jobId,
      orderNumber: order.number,
      cocktailName: line.name,
      volumeMl: choice.volumeMl,
      alcoholFactor: choice.alcoholFactor,
      virgin: !!choice.virgin,
      requireGlass: m.requireGlass,
      team: (line.sponsors || []).map((sp) => sp.shortName || sp.name).join(' & ') || null,
      ingredients: M.recipeUse(drink, choice).map((u) => ({ name: u.name, ml: u.ml, hand: u.hand })),
    };
  }

  // Auftrag als „gesendet“ markieren; Bestellung wechselt dabei auf „in Zubereitung“.
  async function claimJob(ev) {
    return repo.withLock(async () => {
      const orders = await machineOrders(ev);
      if (orders.some((o) => o.lines.some(isRunning))) return null; // es läuft schon einer
      const next = nextJob(ev, orders);
      if (!next) return null;
      const { order, line } = next;
      line.machine = { ...line.machine, state: 'sent', progress: 0, error: '', updatedAt: D.nowIso() };
      if (order.status === 'new') changeStatus(order, 'in_progress', 'Maschine', '', ev);
      line.status = 'in_progress';
      await repo.updateOrder(order);
      broadcast('orders', ev.id);
      return jobFor(ev, order, line);
    });
  }

  async function findJob(jobId) {
    const ev = await repo.getActiveEvent();
    if (!ev) return null;
    for (const o of await repo.listOrders({ eventId: ev.id })) {
      const line = o.lines.find((l) => l.machine && l.machine.jobId === jobId);
      if (line) return { ev, order: o, line };
    }
    return null;
  }

  async function updateJob(jobId, patch) {
    const result = await repo.withLock(async () => {
      const hit = await findJob(jobId);
      if (!hit) return null;
      const { ev, order, line } = hit;
      if (['done', 'manual'].includes(line.machine.state) && patch.state !== 'queued') return order; // schon erledigt
      const state = M.JOB_STATES.includes(patch.state) ? patch.state : line.machine.state;
      line.machine = {
        ...line.machine,
        state,
        progress: Number.isFinite(Number(patch.progress)) ? Math.max(0, Math.min(100, Math.round(Number(patch.progress)))) : line.machine.progress,
        error: state === 'error' ? String(patch.error || 'Fehler an der Maschine').slice(0, 200) : '',
        code: state === 'error' ? String(patch.code || '') : '',
        updatedAt: D.nowIso(),
      };
      if (state === 'done') machineRt.lastDone.push({ name: M.normName(line.name), at: Date.now() });
      const m = M.machineSettings(ev);
      const machineLinesDone = order.lines.filter((l) => l.machine).every((l) => ['done', 'manual'].includes(l.machine.state));
      const handLinesOpen = order.lines.some((l) => !l.machine && !['ready', 'picked_up', 'cancelled'].includes(l.status));
      if (state === 'done' && machineLinesDone && !handLinesOpen && m.autoReady && ['new', 'in_progress'].includes(order.status)) {
        const wf = D.WORKFLOWS.includes(ev.settings.workflow) ? ev.settings.workflow : 'full';
        if (wf !== 'direct') { try { changeStatus(order, 'ready', 'Maschine', '', ev); } catch { /* z. B. Zahlung offen */ } }
      }
      await repo.updateOrder(order);
      broadcast('orders', ev.id);
      return order;
    });
    if (patch.state === 'done' || patch.state === 'error') setImmediate(() => pumpMachine().catch(() => {}));
    return result;
  }

  // Simulator/API: nächsten Auftrag senden, sobald die Maschine frei ist. Hängende Aufträge laufen ab.
  async function pumpMachine() {
    if (machineRt.pumping) return;
    machineRt.pumping = true;
    try {
      const ev = await machineEvent();
      const adapter = ensureAdapter(ev);
      if (!ev) return;
      for (const o of await machineOrders(ev)) {
        for (const l of o.lines) {
          if (isRunning(l) && Date.now() - Date.parse(l.machine.updatedAt) > JOB_TIMEOUT_MS) await updateJob(l.machine.jobId, { state: 'error', error: 'Keine Rückmeldung der Maschine.', code: 'timeout' });
        }
      }
      if (!adapter || adapter.state().busy || !adapter.state().online) return;
      const job = await claimJob(ev);
      if (!job) return;
      try {
        await adapter.prepare(job);
      } catch (err) {
        if (err.code === 'busy') await updateJob(job.jobId, { state: 'queued', progress: 0 });
        else await updateJob(job.jobId, { state: 'error', error: err.message, code: err.code });
      }
    } finally {
      machineRt.pumping = false;
    }
  }
  const machineTimer = setInterval(() => pumpMachine().catch(() => {}), 1000);
  machineTimer.unref();

  // Zugang für Addon und Webhook: Authorization: Bearer <MACHINE_TOKEN>
  function requireMachineToken(req) {
    const token = config.machine.token;
    if (!token) throw new HttpError(503, 'Für die Maschine ist kein Schlüssel eingerichtet (MACHINE_TOKEN).', { code: 'no_token' });
    const given = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const a = Buffer.from(given);
    const b = Buffer.from(token);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new HttpError(401, 'Falscher Maschinen-Schlüssel.');
    if (isPublicHost(req)) throw new HttpError(404, 'Nicht gefunden');
  }

  // Drinks, die wegen des Zutatenbestands nicht bestellbar sind, mit der fehlenden Zutat
  function stockBlocked(ev) {
    const ids = M.unavailableDrinkIds(ev);
    return ev.drinks.filter((d) => ids.has(d.id)).map((d) => ({ name: d.name, missing: M.missingFor(ev, d) }));
  }

  function machineView(ev) {
    const m = M.machineSettings(ev);
    const a = m.mode === 'addon' ? null : machineRt.adapter;
    const st = a ? a.state() : null;
    return {
      on: M.machineOn(ev),
      mode: m.mode,
      online: m.mode === 'addon' ? (machineRt.addonSeen ? Date.now() - machineRt.addonSeen < 30000 : false) : !!(st && st.online),
      busy: !!(st && st.busy),
      glass: st ? st.glass : null,
      tokenSet: !!config.machine.token,
      alerts: M.stockAlerts(ev),
      stock: ev.ingredientStock || [],
      missingStock: M.missingStockEntries(ev).map((x) => x.name),
      unavailable: stockBlocked(ev),
    };
  }

  // --- Addon auf der Maschine (Weg B)
  route('GET', '/api/machine/next', async (req, res) => {
    requireMachineToken(req);
    machineRt.addonSeen = Date.now();
    const ev = await machineEvent();
    if (!ev || M.machineSettings(ev).mode !== 'addon') return send(res, 200, { job: null, reason: 'off' });
    send(res, 200, { job: await claimJob(ev) });
  });

  route('POST', '/api/machine/jobs/:jobId', async (req, res, { params }) => {
    requireMachineToken(req);
    machineRt.addonSeen = Date.now();
    const body = await readJson(req);
    if (!['preparing', 'done', 'error'].includes(body.state)) throw new HttpError(400, 'state muss preparing, done oder error sein.');
    const order = await updateJob(String(params.jobId), { state: body.state, progress: body.progress, error: body.message, code: body.code });
    if (!order) throw new HttpError(404, 'Auftrag nicht gefunden');
    send(res, 200, { ok: true, orderStatus: order.status });
  }, { lock: false });

  route('POST', '/api/machine/levels', async (req, res) => {
    requireMachineToken(req);
    machineRt.addonSeen = Date.now();
    const body = await readJson(req);
    await applyLevels(body.bottles);
    send(res, 200, { ok: true });
  });

  // --- Webhook (Weg C): Cocktails, die direkt an der Maschine gewählt wurden, zählen mit
  route('POST', '/api/machine/cocktails', async (req, res) => {
    requireMachineToken(req);
    const body = await readJson(req);
    const name = String(body.name || body.cocktail || '').trim().slice(0, 80);
    if (!name) throw new HttpError(400, 'Name des Cocktails fehlt.');
    // Selbst ausgelöste Aufträge meldet die Maschine auch: die zählen schon, nicht doppelt buchen.
    machineRt.lastDone = machineRt.lastDone.filter((x) => Date.now() - x.at < 5 * 60 * 1000);
    const own = machineRt.lastDone.findIndex((x) => x.name === M.normName(name));
    if (own >= 0) { machineRt.lastDone.splice(own, 1); return send(res, 200, { ok: true, counted: false, reason: 'own_job' }); }
    const ev = await repo.getActiveEvent();
    if (!ev || !M.machineOn(ev)) return send(res, 200, { ok: true, counted: false, reason: 'off' });
    const order = await repo.withLock(async () => {
      const fresh = await repo.getEvent(ev.id);
      const drink = fresh.drinks.find((d) => M.normName(d.name) === M.normName(name)) || null;
      const volume = Number(body.volume || body.volumeMl) || 0;
      const choice = drink && M.recipeVolume(drink) > 0 ? { ...M.resolveChoice(fresh, drink, {}), volumeMl: volume || M.recipeVolume(drink) } : null;
      const seq = await repo.nextSequence(fresh.id, 'nextMachineSeq');
      const now = D.nowIso();
      const o = {
        id: D.newId('ord'), eventId: fresh.id, number: D.formatOrderNumber('MA', seq), test: false, priorityGroupId: null, priorityGroupName: '', priorityLabel: '',
        idempotencyKey: `machine-${D.newId('k')}`, channel: 'machine', clientId: null, callName: '', status: 'picked_up', createdAt: now,
        startedAt: now, readyAt: now, pickedUpAt: now, cancelledAt: null, cancelReason: '', claimedBy: 'Maschine', history: [{ status: 'picked_up', at: now, by: 'Maschine' }],
        payment: { status: 'free', amountCents: 0, currency: fresh.settings.currency || 'EUR', method: null, clientTransactionId: null, transactionCode: null, readerId: null, paidAt: null, paidBy: '', attempts: [] },
        lines: [{ lineId: D.newId('lin'), itemId: drink ? drink.id : null, kind: 'drink', stationId: 'bar', status: 'picked_up', name: drink ? drink.name : name, quantity: 1, categoryId: drink ? drink.categoryId : null, alcoholFree: drink ? !!drink.alcoholFree : false, recipe: drink ? { ...drink.recipe } : {}, ingredients: drink ? [...drink.ingredients] : [], sponsors: drink ? D.sponsorSnapshot(fresh, drink) : [], sponsorText: '', unitPriceCents: 0, unitCostCents: drink ? U.costCentsOf(drink.costCents) : null, vatRate: null, sellerOrgId: null, choice, choiceText: '', machine: { state: 'done', jobId: D.newId('job'), progress: 100, error: '', updatedAt: now } }],
      };
      if (drink && (fresh.ingredientStock || []).length) { o.lines[0].stockUse = M.consume(fresh, drink, choice, { machine: true }); await repo.saveEvent(fresh); }
      await repo.insertOrder(o);
      return o;
    });
    broadcast('orders', ev.id);
    broadcast('event', ev.id);
    send(res, 201, { ok: true, counted: true, number: order.number });
  }, { lock: false });

  // --- Bar: Maschine und Zutatenbestand
  route('POST', '/api/bar/machine/jobs/:orderId/:lineId', async (req, res, { params }) => {
    requireStaff(req);
    const body = await readJson(req);
    const order = await repo.getOrder(params.orderId);
    const line = order && order.lines.find((l) => l.lineId === params.lineId);
    if (!line || !line.machine) throw new HttpError(404, 'Auftrag nicht gefunden');
    if (body.action === 'retry') await updateJob(line.machine.jobId, { state: 'queued', progress: 0 });
    else if (body.action === 'manual') await updateJob(line.machine.jobId, { state: 'manual', progress: 0 });
    else if (body.action === 'stop' && machineRt.adapter) await machineRt.adapter.stop();
    else throw new HttpError(400, 'Unbekannte Aktion');
    setImmediate(() => pumpMachine().catch(() => {}));
    send(res, 200, { order: await repo.getOrder(params.orderId) });
  }, { lock: false });

  route('POST', '/api/bar/machine/simulator', async (req, res) => {
    requireStaff(req);
    const body = await readJson(req);
    const a = machineRt.adapter;
    if (!a || a.kind !== 'simulator') throw new HttpError(409, 'Die nachgebaute Maschine ist nicht eingeschaltet.');
    if ('glass' in body) a.glass = !!body.glass;
    if ('online' in body) a.online = !!body.online;
    if (body.failNext) a.failNext = String(body.failNext).slice(0, 120);
    broadcast('orders', null);
    send(res, 200, { state: a.state() });
  });

  // Zutatenbestand bearbeiten (Administration: ganze Liste; Bar: einzelne Werte). Mengen, die nicht
  // mitgeschickt werden, bleiben, damit gleichzeitige Bestellungen nichts verlieren.
  route('POST', '/api/bar/stock', async (req, res, { query }) => {
    requireStaff(req);
    const body = await readJson(req);
    const ev = await resolveEvent({ query, body });
    if (!ev) throw new HttpError(404, 'Veranstaltung nicht gefunden');
    const out = await repo.withLock(async () => {
      const fresh = await repo.getEvent(ev.id);
      const cur = fresh.ingredientStock || [];
      if (Array.isArray(body.replace)) {
        requireStaff(req, 'admin');
        const byName = new Map(cur.map((x) => [M.normName(x.name), x]));
        fresh.ingredientStock = M.normalizeStock(body.replace.map((x) => ({ ...(byName.get(M.normName(x.name)) || {}), ...x })));
      }
      if (body.addMissing) fresh.ingredientStock = [...(fresh.ingredientStock || []), ...M.missingStockEntries(fresh)];
      for (const p of Array.isArray(body.patch) ? body.patch : []) {
        const s = M.findStock(fresh, p.name);
        if (!s) continue;
        for (const k of ['fullBottles', 'openMl', 'machineMl']) if (k in p) s[k] = Math.max(0, Number(p[k]) || 0);
        if ('addBottles' in p) s.fullBottles = Math.max(0, s.fullBottles + Math.round(Number(p.addBottles) || 0));
      }
      let swapped = null;
      if (body.swap) {
        const r = M.swapBottle(fresh, body.swap);
        if (!r.ok) throw new HttpError(409, { unknown: 'Diese Zutat gibt es nicht im Bestand.', not_in_machine: 'Diese Zutat steckt nicht in der Maschine.', no_bottle: 'Im Lager ist keine volle Flasche mehr. Erst Flaschen nachtragen.' }[r.reason], { code: r.reason });
        swapped = r.stock.name;
      }
      fresh.ingredientStock = M.normalizeStock(fresh.ingredientStock);
      await repo.saveEvent(fresh);
      return { ev: fresh, swapped };
    });
    // Nach dem Wechsel: Maschine meldet ihre Flasche wieder voll (API: Nachfüllen)
    if (out.swapped && machineRt.adapter && machineRt.adapter.kind === 'api') {
      machineRt.adapter.call('POST', '/api/bottles/refill', [out.swapped]).catch(() => {});
    }
    broadcast('event', ev.id);
    send(res, 200, { machine: machineView(out.ev) });
  }, { lock: false });

  // -------------------------------------------------------------------------
  // SumUp-Kartenterminals (Bezahlart „sumup_cloud“). Zugangsdaten nur aus der Umgebung.

  let sumupAccounts = {};
  let sumupConfigError = '';
  try { sumupAccounts = sumupAccountsFrom({ json: config.sumup.accountsJson, file: config.sumup.accountsFile }); } catch (err) { sumupConfigError = `SUMUP_ACCOUNTS ist kein gültiges JSON: ${err.message}`; log(sumupConfigError); }
  const sumup = createSumUp({ ...config.sumup, accounts: sumupAccounts });
  const PAY_WAIT_MS = 150 * 1000; // so lange wartet die Bar auf die Karte
  const PAY_LATE_MS = 10 * 60 * 1000; // so lange wird nach einem Ergebnis gesucht (auch nach Abbruch)

  // Verkäufer einer Bestellung und das SumUp-Konto, das kassiert. Mehrere Verkäufer gehen nur,
  // wenn alle über dasselbe Konto kassieren (SUMUP_API_KEY für alle); dann kassieren nur Terminals
  // ohne festen Verkäufer.
  function orderSeller(ev, order) {
    const ids = [...new Set(order.lines.filter((l) => (l.unitPriceCents || 0) > 0 || (l.depositCents || 0) > 0).map((l) => l.sellerOrgId || null))];
    if (!ids.length) return { error: 'Nichts zu bezahlen.' };
    const orgs = ids.map((id) => ev.organizations.find((o) => o.id === id) || null);
    if (ids.length === 1) return { org: orgs[0], orgId: ids[0], acc: sumup.accountFor(orgs[0]) };
    const accs = orgs.map((o) => sumup.accountFor(o));
    if (accs[0] && accs.every((a) => a === accs[0])) return { org: orgs[0], orgId: null, acc: accs[0], mixed: true };
    return { error: 'Diese Bestellung hat Artikel von Verkäufern mit eigenen SumUp-Konten. Ein Terminal kassiert nur für ein Konto: bitte je Verkäufer am eigenen Kartengerät kassieren und dann „Karte anderes Gerät“ tippen.', orgId: null };
  }
  // Kassieren alle Verkäufer der Veranstaltung über ein gemeinsames SumUp-Konto?
  function sharedSumUpAccount(ev) {
    const ids = [...new Set(ev.drinks.filter((d) => D.isPaidItem(d, ev) || (d.depositCents || 0) > 0).map((d) => d.sellerOrgId).filter(Boolean))];
    const accs = ids.map((id) => sumup.accountFor(ev.organizations.find((o) => o.id === id) || null));
    return !!accs.length && !!accs[0] && accs.every((a) => a === accs[0]);
  }
  function readersFor(ev, order, sellerOrgId) {
    const all = D.paymentSettings(ev).readers;
    const stationIds = new Set(order.lines.map((l) => l.stationId || 'bar'));
    const bySeller = all.filter((r) => !r.sellerOrgId || r.sellerOrgId === sellerOrgId);
    const atStation = bySeller.filter((r) => !r.stationId || stationIds.has(r.stationId));
    return atStation.length ? atStation : bySeller;
  }

  async function setPayment(orderId, mutate) {
    return repo.withLock(async () => {
      const order = await repo.getOrder(orderId);
      if (!order) return null;
      const changedIt = mutate(order.payment || {}, order);
      if (changedIt === false) return order;
      await repo.updateOrder(order);
      return order;
    });
  }

  // Zahlung am Terminal starten
  route('POST', '/api/bar/orders/:id/terminal', async (req, res, { params }) => {
    requireStaff(req);
    const body = await readJson(req);
    const order = await repo.getOrder(params.id);
    if (!order) throw new HttpError(404, 'Bestellung nicht gefunden');
    const ev = await repo.getEvent(order.eventId);
    if (D.paymentSettings(ev).mode !== 'sumup_cloud') throw new HttpError(409, 'Kartenzahlung per SumUp ist für diese Veranstaltung nicht eingeschaltet.');
    const p = order.payment || {};
    if (!p.amountCents) throw new HttpError(409, 'Diese Bestellung ist kostenlos.', { code: 'free' });
    if (D.PAYMENT_DONE.includes(p.status)) throw new HttpError(409, p.status === 'refunded' ? 'Diese Bestellung ist schon erstattet.' : 'Diese Bestellung ist schon bezahlt.', { code: 'settled' });
    if (p.status === 'pending') throw new HttpError(409, 'Am Terminal läuft schon eine Zahlung für diese Bestellung.', { code: 'pending' });
    const seller = orderSeller(ev, order);
    if (seller.error) throw new HttpError(409, seller.error, { code: 'mixed_sellers' });
    const readers = readersFor(ev, order, seller.orgId);
    const reader = body.readerId ? readers.find((r) => r.id === body.readerId) : readers[0];
    if (!reader) throw new HttpError(409, seller.mixed ? 'Für Bestellungen mehrerer Verkäufer braucht es ein Terminal ohne festen Verkäufer („alle Verkäufer“).' : 'Für diesen Verkäufer ist kein Terminal gekoppelt (Administration, „Drinks & Kategorien“, Bezahlung).', { code: 'no_reader' });
    const acc = seller.acc;
    // Hat der Gast schon am Handy bezahlt? Sonst die Bezahlseite schließen, damit niemand doppelt zahlt
    if (onlineOpen(p)) {
      let viaPhone = null;
      try { viaPhone = await checkOnline(ev, order); } catch { /* nicht erreichbar: unten schließen versuchen */ }
      if (viaPhone && viaPhone.payment.status === 'paid') { broadcast('orders', order.eventId); return send(res, 200, { order: viaPhone, abgeglichen: true }); }
      const now2 = await repo.getOrder(order.id);
      if (onlineOpen(now2.payment)) await closeOnline(ev, now2, 'Terminal');
    }
    // Ein früherer Aufruf ist unklar ausgegangen (Ausfall mitten im Aufruf): erst bei SumUp nachsehen
    if (p.terminalStart) {
      const geklaert = await terminalKlaeren(ev, order, { sofort: true });
      if (geklaert && D.PAYMENT_DONE.includes(geklaert.payment.status)) { broadcast('orders', order.eventId); return send(res, 200, { order: geklaert, abgeglichen: true }); }
    }
    let clientTransactionId;
    terminalBusy.add(order.id); // solange darf der Becher-Tausch den Betrag nicht ändern
    // Vorher festhalten: Fällt der Server mitten im Aufruf aus, sucht er die Zahlung später bei SumUp
    await setPayment(order.id, (pp) => { pp.terminalStart = { at: D.nowIso(), readerId: reader.id, amountCents: p.amountCents }; });
    try {
      clientTransactionId = await sumup.checkout(acc, reader.id, { amountCents: p.amountCents, currency: p.currency || 'EUR', description: D.checkoutDescription(order) });
    } catch (err) {
      const unklar = err.code === 'NETWORK' || !(err.status > 0) || err.status >= 500;
      await setPayment(order.id, (pp) => {
        pp.attempts = [...(pp.attempts || []), { at: D.nowIso(), status: 'failed', method: 'sumup_cloud', readerId: reader.id, error: err.message }];
        if (unklar && pp.terminalStart) pp.terminalStart = { ...pp.terminalStart, unclear: true }; else delete pp.terminalStart;
      });
      terminalBusy.delete(order.id);
      broadcast('orders', order.eventId);
      throw new HttpError(409, err.message, { code: err.code || 'sumup' });
    }
    const updated = await setPayment(order.id, (pp) => {
      pp.status = 'pending';
      pp.method = 'sumup_cloud';
      pp.readerId = reader.id;
      pp.clientTransactionId = clientTransactionId;
      pp.error = '';
      delete pp.terminalStart;
      pp.paidBy = String(body.station || '').slice(0, 30);
      pp.attempts = [...(pp.attempts || []), { at: D.nowIso(), status: 'pending', method: 'sumup_cloud', readerId: reader.id, clientTransactionId }];
    });
    terminalBusy.delete(order.id);
    broadcast('orders', order.eventId);
    send(res, 200, { order: updated });
  }, { lock: false });

  // Laufende Zahlung am Terminal abbrechen. Kommt danach doch noch ein Ergebnis, zählt es.
  route('POST', '/api/bar/orders/:id/terminal/cancel', async (req, res, { params }) => {
    requireStaff(req);
    const order = await repo.getOrder(params.id);
    if (!order) throw new HttpError(404, 'Bestellung nicht gefunden');
    const ev = await repo.getEvent(order.eventId);
    const p = order.payment || {};
    if (p.status !== 'pending') throw new HttpError(409, 'Am Terminal läuft gerade keine Zahlung.');
    const seller = orderSeller(ev, order);
    try { await sumup.terminate(seller.acc || sumup.accountFor(null), p.readerId); } catch { /* Terminal evtl. schon fertig, das Ergebnis kommt über die Abfrage */ }
    const updated = await setPayment(order.id, (pp) => {
      if (pp.status !== 'pending') return false;
      pp.status = 'open';
      pp.error = 'Am Terminal abgebrochen.';
      pp.attempts = [...(pp.attempts || []), { at: D.nowIso(), status: 'cancelled', method: 'sumup_cloud', readerId: pp.readerId, clientTransactionId: pp.clientTransactionId }];
    });
    broadcast('orders', order.eventId);
    send(res, 200, { order: updated });
  }, { lock: false });

  // --- Bezahlen am Handy (SumUp-Bezahlseite, seit 1.25.0) -------------------------------------------
  // Der Gast bezahlt auf einer Seite von SumUp (https), die das Handy über sein eigenes Netz erreicht.
  // Der Stand braucht dafür nur ausgehendes Internet: Er legt die Zahlung an (payment.online) und fragt
  // das Ergebnis selbst ab. Die Theke (Terminal) bleibt immer möglich; zahlt der Gast dort, wird die
  // Bezahlseite geschlossen.
  const ONLINE_VALID_MS = 25 * 60 * 1000; // SumUp: Bezahlseite gilt 30 Minuten, danach neu anlegen
  const ONLINE_LATE_MS = 40 * 60 * 1000; // so lange wird nach dem Ergebnis gesucht
  const onlineOpen = (p) => !!(p && p.online && p.online.checkoutId && !p.online.closed);
  const onlineCreating = new Map(); // Bestell-ID → laufendes Anlegen (iPad und Handy fragen evtl. gleichzeitig)
  const onlineChecked = new Map(); // Checkout-ID → letzte Abfrage (ms)

  // Rücksprung von der SumUp-Erfolgsseite: öffentliche Adresse, sonst die Adresse, über die das Handy im
  // Stand-WLAN bestellt hat (nur wenn sie zum Server passt). Ohne passende Adresse kein Rücksprung.
  function onlineRedirect(req, ev, order, wanted) {
    const key = encodeURIComponent(order.idempotencyKey || '');
    const ga = (ev.settings && ev.settings.guestAccess) || {};
    if (ga.publicUrl && /^https:\/\//.test(ga.publicUrl)) return `${ga.publicUrl}${ga.publicUrl.includes('?') ? '&' : '?'}bestellung=${key}`;
    if (config.publicBaseUrl) return `${config.publicBaseUrl}/m?bestellung=${key}`;
    try {
      const u = new URL(String(wanted || ''));
      if (/^https?:$/.test(u.protocol) && u.host === String(req.headers.host || '')) return u.toString().slice(0, 300);
    } catch { /* kein Rücksprung */ }
    return '';
  }

  async function closeOnline(ev, order, why) {
    const p = order.payment || {};
    if (!onlineOpen(p)) return;
    const seller = orderSeller(ev, order);
    const acc = seller.acc || sumup.accountFor(null);
    let ok = true;
    try { await sumup.closeOnlineCheckout(acc, p.online.checkoutId); } catch { ok = false; }
    const id = p.online.checkoutId;
    await setPayment(order.id, (pp) => {
      if (!pp.online || pp.online.checkoutId !== id || pp.online.closed) return false;
      // Nicht schließbar (z. B. kein Internet): weiter abfragen, damit eine späte Zahlung auffällt
      if (!ok) { pp.online.closeFailed = true; return true; }
      pp.online.closed = true;
      pp.online.closedAt = D.nowIso();
      pp.attempts = [...(pp.attempts || []), { at: D.nowIso(), status: 'online_closed', method: 'sumup_online', checkoutId: id, reason: why }];
    });
  }

  // Ergebnis einer Bezahlseite übernehmen. Liefert die geänderte Bestellung oder null.
  async function applyOnline(ev, order, r) {
    const id = order.payment.online.checkoutId;
    return setPayment(order.id, (pp) => {
      if (!pp.online || pp.online.checkoutId !== id) return false;
      pp.online.status = r.status;
      if (r.status === 'PAID') {
        if (pp.online.paid) return false;
        pp.online.paid = true;
        pp.online.closed = true;
        const fits = (r.amountCents || pp.online.amountCents) === pp.amountCents;
        if (!D.PAYMENT_DONE.includes(pp.status) && pp.status !== 'pending' && fits) {
          Object.assign(pp, { status: 'paid', method: 'sumup_online', paidAt: D.nowIso(), transactionId: r.transactionId, transactionCode: r.transactionCode, error: '' });
          pp.paidBy = 'Handy';
          pp.attempts = [...(pp.attempts || []), { at: D.nowIso(), status: 'paid', method: 'sumup_online', checkoutId: id, transactionCode: r.transactionCode }];
        } else {
          // Schon anders bezahlt (oder Betrag inzwischen geändert): Das Team muss das Geld zurückgeben
          pp.onlineIssue = { at: D.nowIso(), kind: fits ? 'duplicate' : 'amount', checkoutId: id, transactionId: r.transactionId, transactionCode: r.transactionCode, amountCents: r.amountCents || pp.online.amountCents };
          pp.attempts = [...(pp.attempts || []), { at: D.nowIso(), status: 'online_duplicate', method: 'sumup_online', checkoutId: id, transactionCode: r.transactionCode, cents: pp.onlineIssue.amountCents }];
        }
        return true;
      }
      if (r.status === 'EXPIRED') {
        pp.online.closed = true;
        pp.online.closedAt = D.nowIso();
        pp.attempts = [...(pp.attempts || []), { at: D.nowIso(), status: 'online_expired', method: 'sumup_online', checkoutId: id }];
        return true;
      }
      return false;
    });
  }

  async function checkOnline(ev, order) {
    const seller = orderSeller(ev, order);
    const acc = seller.acc || sumup.accountFor(null);
    onlineChecked.set(order.payment.online.checkoutId, Date.now());
    const r = await sumup.onlineCheckout(acc, order.payment.online.checkoutId);
    return applyOnline(ev, order, r);
  }

  route('POST', '/api/guest/orders/by-key/:key/pay-online', async (req, res, { params }) => {
    const body = await readJson(req);
    const order = await repo.findOrderByKey(params.key, body.eventId || undefined);
    if (!order) return send(res, 404, { error: 'Keine Bestellung zu diesem Schlüssel.', code: 'not_found' });
    const ev = await repo.getEvent(order.eventId);
    if (!ev || !D.paymentSettings(ev).online || !sumup.configured()) throw new HttpError(409, 'Bezahlen am Handy ist hier nicht eingeschaltet. Bitte an der Theke bezahlen.', { code: 'online_off' });
    const p = order.payment || {};
    if (!p.amountCents) throw new HttpError(409, 'Diese Bestellung ist kostenlos.', { code: 'free' });
    if (D.PAYMENT_DONE.includes(p.status)) return send(res, 200, { order: guestOrderView(order), done: true });
    if (order.status === 'cancelled') throw new HttpError(409, 'Diese Bestellung ist storniert.', { code: 'cancelled' });
    if (p.status === 'pending' || terminalBusy.has(order.id)) throw new HttpError(409, 'An der Theke läuft gerade die Kartenzahlung für diese Bestellung.', { code: 'pending' });
    const seller = orderSeller(ev, order);
    if (seller.error || !seller.acc) throw new HttpError(409, 'Diese Bestellung bitte an der Theke bezahlen.', { code: 'mixed_sellers' });
    const fresh = (q) => onlineOpen(q) && q.online.amountCents === q.amountCents && Date.now() - Date.parse(q.online.at) < ONLINE_VALID_MS;
    if (fresh(p)) return send(res, 200, { url: p.online.url, order: guestOrderView(order) });
    if (!rateLimit(`online:${clientIp(req)}`, 30, 10 * 60 * 1000)) throw new HttpError(429, 'Zu viele Versuche. Bitte kurz warten oder an der Theke bezahlen.');
    if (!onlineCreating.has(order.id)) {
      onlineCreating.set(order.id, (async () => {
        if (onlineOpen(p)) await closeOnline(ev, order, 'neu angelegt');
        const created = await sumup.createOnlineCheckout(seller.acc, {
          amountCents: p.amountCents, currency: p.currency || 'EUR', description: D.checkoutDescription(order),
          reference: `${order.number}-${order.id.slice(-8)}-${Date.now().toString(36)}`,
          redirectUrl: onlineRedirect(req, ev, order, body.returnUrl),
        });
        return setPayment(order.id, (pp) => {
          pp.online = { checkoutId: created.checkoutId, url: created.url, at: D.nowIso(), amountCents: pp.amountCents, status: 'PENDING' };
          pp.attempts = [...(pp.attempts || []), { at: D.nowIso(), status: 'online_created', method: 'sumup_online', checkoutId: created.checkoutId }];
        });
      })().finally(() => onlineCreating.delete(order.id)));
    }
    let updated;
    try { updated = await onlineCreating.get(order.id) || await repo.getOrder(order.id); } catch (err) {
      throw new HttpError(409, `${err.message} Bitte an der Theke bezahlen.`, { code: err.code || 'sumup' });
    }
    if (!updated) updated = await repo.getOrder(order.id);
    broadcast('orders', order.eventId);
    send(res, 200, { url: updated.payment.online.url, order: guestOrderView(updated) });
  }, { lock: false });

  // Ergebnisse der Bezahlseiten abfragen: die ersten 5 Minuten alle 4 Sekunden, danach alle 20 Sekunden
  let onlinePolling = false;
  async function pollOnline() {
    if (onlinePolling || !sumup.configured()) return;
    onlinePolling = true;
    try {
      const ev = await repo.getActiveEvent();
      if (!ev) return;
      const now = Date.now();
      const orders = (await repo.listOrders({ eventId: ev.id })).filter((o) => onlineOpen(o.payment) && now - Date.parse(o.payment.online.at) < ONLINE_LATE_MS);
      let any = false;
      for (const o of orders) {
        const age = now - Date.parse(o.payment.online.at);
        if (now - (onlineChecked.get(o.payment.online.checkoutId) || 0) < (age < 5 * 60 * 1000 ? 3500 : 19500)) continue;
        try { if (await checkOnline(ev, o)) any = true; } catch { /* kein Internet: beim nächsten Mal */ }
      }
      if (any) broadcast('orders', ev.id);
    } catch (err) {
      log(`SumUp-Bezahlseiten: ${err.message}`);
    } finally {
      onlinePolling = false;
    }
  }
  const onlineTimer = setInterval(() => { pollOnline().catch(() => {}); }, 4000);
  onlineTimer.unref();

  // Ergebnisse abfragen: laufende Zahlungen und kürzlich abgebrochene (falls doch bezahlt wurde)
  let sumupPolling = false;
  async function pollSumUp() {
    if (sumupPolling || !sumup.configured()) return;
    sumupPolling = true;
    try {
      const ev = await repo.getActiveEvent();
      if (!ev || D.paymentSettings(ev).mode !== 'sumup_cloud') return;
      const now = Date.now();
      const orders = (await repo.listOrders({ eventId: ev.id })).filter((o) => o.payment && o.payment.clientTransactionId && !D.PAYMENT_DONE.includes(o.payment.status)
        && (o.payment.attempts || []).some((a) => a.clientTransactionId === o.payment.clientTransactionId && now - Date.parse(a.at) < PAY_LATE_MS));
      let any = false;
      for (const o of orders) {
        const seller = orderSeller(ev, o);
        const acc = seller.acc || sumup.accountFor(null);
        let t = null;
        try { t = await sumup.transaction(acc, o.payment.clientTransactionId); } catch { continue; }
        const started = Date.parse(((o.payment.attempts || []).find((a) => a.clientTransactionId === o.payment.clientTransactionId) || {}).at || 0);
        const updated = await setPayment(o.id, (pp) => {
          if (pp.clientTransactionId !== o.payment.clientTransactionId || D.PAYMENT_DONE.includes(pp.status)) return false;
          if (t && t.status === 'SUCCESSFUL') {
            pp.status = 'paid';
            pp.paidAt = D.nowIso();
            pp.transactionCode = t.transactionCode;
            pp.transactionId = t.transactionId || '';
            pp.error = '';
            pp.attempts = [...(pp.attempts || []), { at: D.nowIso(), status: 'paid', method: 'sumup_cloud', clientTransactionId: pp.clientTransactionId, transactionCode: t.transactionCode }];
            return true;
          }
          if (pp.status !== 'pending') return false;
          if (t && (t.status === 'FAILED' || t.status === 'CANCELLED')) {
            pp.status = 'failed';
            pp.error = t.status === 'CANCELLED' ? 'Am Terminal abgebrochen.' : 'Karte abgelehnt oder Zahlung fehlgeschlagen.';
          } else if (now - started > PAY_WAIT_MS) {
            pp.status = 'failed';
            pp.error = 'Keine Karte innerhalb von 2,5 Minuten.';
          } else return false;
          pp.attempts = [...(pp.attempts || []), { at: D.nowIso(), status: 'failed', method: 'sumup_cloud', clientTransactionId: pp.clientTransactionId, error: pp.error }];
          return true;
        });
        if (updated) any = true;
      }
      if (any) broadcast('orders', ev.id);
    } catch (err) {
      log(`SumUp-Abfrage: ${err.message}`);
    } finally {
      sumupPolling = false;
    }
  }
  const sumupTimer = setInterval(() => { pollSumUp().catch(() => {}); }, 3000);
  sumupTimer.unref();

  // Administration: Konten prüfen, Terminals koppeln oder von SumUp übernehmen
  function sumupView(ev) {
    const sellers = [...new Set(ev.drinks.filter((d) => D.isPaidItem(d, ev)).map((d) => d.sellerOrgId).filter(Boolean))];
    return {
      configured: sumup.configured(),
      configError: sumupConfigError,
      sellers: ev.organizations.map((o) => ({ orgId: o.id, name: o.name, sells: sellers.includes(o.id), account: !!sumup.accountFor(o) })),
    };
  }
  route('GET', '/api/admin/sumup', async (req, res, { query }) => {
    requireStaff(req, 'admin');
    const ev = await resolveEvent({ query });
    if (!ev) throw new HttpError(404, 'Veranstaltung nicht gefunden');
    const view = sumupView(ev);
    const readers = [];
    for (const r of D.paymentSettings(ev, { raw: true }).readers) {
      const org = ev.organizations.find((o) => o.id === r.sellerOrgId);
      let status = null;
      try { status = await sumup.readerStatus(sumup.accountFor(org), r.id); } catch (err) { status = { online: false, error: err.message }; }
      readers.push({ id: r.id, ...status });
    }
    send(res, 200, { ...view, readers });
  });
  route('POST', '/api/admin/sumup/readers', async (req, res) => {
    requireStaff(req, 'admin');
    const body = await readJson(req);
    const ev = await getEventOr404(String(body.eventId || ''));
    const org = ev.organizations.find((o) => o.id === body.sellerOrgId) || null;
    const acc = sumup.accountFor(org);
    let found = [];
    try {
      if (body.pairingCode) found = [await sumup.pairReader(acc, body.pairingCode, body.name || 'Terminal')];
      else found = await sumup.listReaders(acc);
    } catch (err) { throw new HttpError(409, err.message, { code: err.code || 'sumup' }); }
    const out = await repo.withLock(async () => {
      const fresh = await repo.getEvent(ev.id);
      const pay = D.paymentSettings(fresh, { raw: true });
      const known = new Set(pay.readers.map((r) => r.id));
      const added = found.filter((r) => r.id && !known.has(r.id)).map((r) => ({ id: r.id, name: String(body.name || r.name || 'Terminal').slice(0, 40), stationId: body.stationId || null, sellerOrgId: org ? org.id : null }));
      fresh.settings.payment = { ...pay, readers: [...pay.readers, ...added].slice(0, 20) };
      touch(fresh);
      await repo.saveEvent(fresh);
      return { ev: fresh, added };
    });
    broadcast('event', ev.id);
    send(res, 200, { added: out.added, event: await adminEventView(out.ev) });
  }, { lock: false });

  // -------------------------------------------------------------------------
  // Geführte Terminal-Hilfe (1.26.0): Zugangsdaten für Geräte am Stand (WLAN, SumUp-Anmeldung, PINs)
  // und Kopplung auch von der Bar aus. Die Zugangsdaten gehören zum Gerätepark, nicht zur
  // Veranstaltung, und stehen deshalb in der Konfiguration. Sie müssen lesbar bleiben (zum
  // Abtippen am Terminal), also nicht gehasht. Die Bar sieht nur Einträge mit „an der Bar zeigen“.
  const ZUGANG_KINDS = ['wlan', 'sumup', 'pin', 'sonstiges'];
  const zugangKey = () => (repo.tenantId && repo.tenantId !== 'local' ? `zugaenge:${repo.tenantId}` : 'zugaenge');
  async function loadZugaenge() {
    const cfg = await repo.getConfig();
    return Array.isArray(cfg[zugangKey()]) ? cfg[zugangKey()] : [];
  }
  function cleanZugang(z) {
    const s = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
    return {
      id: /^[a-z0-9_-]{1,40}$/i.test(String(z.id || '')) ? String(z.id) : `zg_${crypto.randomBytes(6).toString('hex')}`,
      kind: ZUGANG_KINDS.includes(z.kind) ? z.kind : 'sonstiges',
      label: s(z.label, 60),
      user: s(z.user, 120),
      secret: s(z.secret, 200),
      note: s(z.note, 500),
      ort: s(z.ort, 60), // leer = überall
      bar: z.bar !== false,
    };
  }
  // Was eine Veranstaltung zeigt: Einträge „überall“ und die ihres Orts. Ohne Ort alle.
  const zugaengeFuer = (list, ev) => {
    const ort = ((ev && ev.settings && ev.settings.zugangOrt) || '').trim().toLowerCase();
    return ort ? list.filter((z) => !z.ort || z.ort.trim().toLowerCase() === ort) : list;
  };
  route('GET', '/api/admin/zugaenge', async (req, res) => {
    requireStaff(req, 'admin');
    send(res, 200, { items: await loadZugaenge() }, { 'Cache-Control': 'no-store' });
  });
  route('PUT', '/api/admin/zugaenge', async (req, res) => {
    requireStaff(req, 'admin');
    const body = await readJson(req);
    if (!Array.isArray(body.items)) throw new HttpError(400, 'Liste fehlt.');
    if (body.items.length > 50) throw new HttpError(400, 'Höchstens 50 Einträge.');
    const items = body.items.map(cleanZugang).filter((z) => z.label || z.user || z.secret);
    await repo.updateConfig({ [zugangKey()]: items });
    send(res, 200, { items }, { 'Cache-Control': 'no-store' });
  });

  // Alles, was die geführte Hilfe braucht: Terminals der Veranstaltung mit Zustand bei SumUp,
  // ob der Server SumUp erreicht, und die Zugangsdaten (Bar: nur freigegebene).
  route('GET', '/api/bar/terminal-hilfe', async (req, res, { query }) => {
    const s = requireStaff(req);
    const ev = await resolveEvent({ query });
    if (!ev) throw new HttpError(404, 'Veranstaltung nicht gefunden');
    const admin = hasRole(s, 'admin');
    const pay = D.paymentSettings(ev, { raw: true });
    const readers = [];
    let serverOk = null; // null = nicht geprüft (kein Konto/Terminal), true/false = SumUp erreichbar
    for (const r of pay.readers) {
      const org = ev.organizations.find((o) => o.id === r.sellerOrgId) || null;
      const row = { id: r.id, name: r.name, seller: org ? org.name : '' };
      try {
        Object.assign(row, await sumup.readerStatus(sumup.accountFor(org), r.id));
        serverOk = true;
      } catch (err) {
        row.online = false;
        row.error = err.message;
        row.code = err.code || '';
        if (err.code === 'NETWORK') serverOk = serverOk || false;
        else if (err.code !== 'NO_ACCOUNT') serverOk = true;
      }
      readers.push(row);
    }
    if (serverOk === null && sumup.configured()) {
      // Ohne gekoppeltes Terminal trotzdem prüfen, ob SumUp erreichbar ist und der Schlüssel gilt
      try { await sumup.listReaders(sumup.accountFor(null)); serverOk = true; } catch (err) { serverOk = err.code === 'NETWORK' ? false : true; }
    }
    const zugaenge = zugaengeFuer(await loadZugaenge(), ev).filter((z) => admin || z.bar);
    send(res, 200, {
      mode: pay.mode,
      configured: sumup.configured(),
      serverOk,
      admin,
      readers,
      orgs: ev.organizations.map((o) => ({ id: o.id, name: o.name, account: !!sumup.accountFor(o) })),
      ort: ev.settings.zugangOrt || '',
      zugaenge,
    }, { 'Cache-Control': 'no-store' });
  });

  // Terminal koppeln, auch von der Bar: neu (name, sellerOrgId) oder als Ersatz für ein
  // vorhandenes Terminal (replaceId: Name, Verkäufer und Station bleiben, nur die Kennung wechselt).
  route('POST', '/api/bar/terminal-hilfe/koppeln', async (req, res) => {
    requireStaff(req);
    if (!rateLimit(`koppeln:${clientIp(req)}`, 10, 5 * 60 * 1000)) throw new HttpError(429, 'Zu viele Versuche. Bitte kurz warten.');
    const body = await readJson(req);
    const ev = await resolveEvent({ body });
    if (!ev) throw new HttpError(404, 'Veranstaltung nicht gefunden');
    const code = String(body.pairingCode || '').trim().toUpperCase().replace(/\s+/g, '');
    if (!/^[A-Z0-9]{4,20}$/.test(code)) throw new HttpError(400, 'Bitte den Kopplungscode vom Terminal eintippen (Buchstaben und Ziffern).');
    const pay0 = D.paymentSettings(ev, { raw: true });
    const old = body.replaceId ? pay0.readers.find((r) => r.id === body.replaceId) : null;
    if (body.replaceId && !old) throw new HttpError(404, 'Dieses Terminal gibt es in der Veranstaltung nicht mehr.');
    const sellerOrgId = old ? old.sellerOrgId : (ev.organizations.find((o) => o.id === body.sellerOrgId) || {}).id || null;
    const org = ev.organizations.find((o) => o.id === sellerOrgId) || null;
    const name = String((old && old.name) || body.name || 'Terminal').trim().slice(0, 40) || 'Terminal';
    let paired;
    try { paired = await sumup.pairReader(sumup.accountFor(org), code, name); } catch (err) { throw new HttpError(409, err.message, { code: err.code || 'sumup' }); }
    if (!paired || !paired.id) throw new HttpError(409, 'SumUp hat das Terminal ohne Kennung gemeldet. Bitte noch einmal versuchen.');
    const out = await repo.withLock(async () => {
      const fresh = await repo.getEvent(ev.id);
      const pay = D.paymentSettings(fresh, { raw: true });
      let readers = pay.readers.filter((r) => r.id !== paired.id);
      if (old) readers = readers.map((r) => (r.id === old.id ? { ...r, id: paired.id } : r));
      else readers.push({ id: paired.id, name, stationId: null, sellerOrgId });
      fresh.settings.payment = { ...pay, readers: readers.slice(0, 20) };
      touch(fresh);
      await repo.saveEvent(fresh);
      return fresh;
    });
    log(`Terminal ${old ? `„${name}“ neu gekoppelt` : `„${name}“ gekoppelt`} (${paired.id})`);
    broadcast('event', ev.id);
    send(res, 200, { reader: { id: paired.id, name, replaced: !!old }, eventId: out.id });
  }, { lock: false });

  // Status einer Position (Bestellungen über mehrere Stationen); Bestellstatus wird abgeleitet
  route('POST', '/api/bar/orders/:id/lines/:lineId/status', async (req, res, { params }) => {
    requireStaff(req);
    const body = await readJson(req);
    const order = await repo.getOrder(params.id);
    if (!order) throw new HttpError(404, 'Bestellung nicht gefunden');
    const line = order.lines.find((l) => l.lineId === params.lineId);
    if (!line) throw new HttpError(404, 'Position nicht gefunden');
    if (!D.ORDER_STATUSES.includes(body.status)) throw new HttpError(400, 'Unbekannter Status');
    for (const l of order.lines) if (!l.status) l.status = order.status;
    line.status = body.status;
    const derived = D.deriveOrderStatus(order.lines);
    if (derived !== order.status) {
      const ev = await repo.getEvent(order.eventId);
      const keep = order.lines.map((l) => l.status);
      if (TRANSITIONS[order.status].includes(derived)) changeStatus(order, derived, String(body.station || '').slice(0, 30), '', ev);
      order.lines.forEach((l, i) => { l.status = keep[i]; });
    }
    await repo.updateOrder(order);
    broadcast('orders', order.eventId);
    send(res, 200, { order });
  });

  // Bezahlstatus von Hand setzen. Die App nimmt kein Bargeld an: „Bezahlt“ heißt hier immer
  // „Karte an einem anderen Gerät“ (card_external). Erstattungen brauchen einen Grund, jede
  // Änderung bleibt in payment.attempts mit Zeitstempel erhalten (GoBD: nachvollziehbar).
  route('POST', '/api/bar/orders/:id/payment', async (req, res, { params }) => {
    requireStaff(req);
    const body = await readJson(req);
    const order = await repo.getOrder(params.id);
    if (!order) throw new HttpError(404, 'Bestellung nicht gefunden');
    if (!['paid', 'waived', 'open', 'refunded'].includes(body.status)) throw new HttpError(400, 'Unbekannter Bezahlstatus');
    const p = order.payment || {};
    if (!p.amountCents) throw new HttpError(409, 'Diese Bestellung ist kostenlos.', { code: 'free' });
    const reason = String(body.reason || '').trim().slice(0, 200);
    const from = p.status;
    if (from === body.status) { send(res, 200, { order }); return; }
    if (from === 'pending') throw new HttpError(409, 'Am Terminal läuft gerade eine Zahlung. Bitte erst abbrechen.', { code: 'pending' });
    if (body.status === 'paid' && !['open', 'failed'].includes(from)) throw new HttpError(409, 'Nur offene Bestellungen können als bezahlt markiert werden.');
    if (body.status === 'waived' && !['open', 'failed'].includes(from)) throw new HttpError(409, 'Nur offene Bestellungen können erlassen werden. Bezahlte bitte erst erstatten.');
    if (body.status === 'refunded') {
      if (from !== 'paid') throw new HttpError(409, 'Nur bezahlte Bestellungen können erstattet werden.');
      if (reason.length < 3) throw new HttpError(400, 'Bitte einen Grund für die Erstattung angeben.', { code: 'reason_required' });
      if ((p.depositReturns || []).length) throw new HttpError(409, 'Für diese Bestellung wurde schon Pfand erstattet. Den Rest bitte im SumUp-Konto erstatten und die Buchhaltung informieren.', { code: 'deposit_returned' });
    }
    if (body.status === 'open' && from === 'paid' && D.SUMUP_METHODS.includes(p.method)) {
      throw new HttpError(409, 'Mit SumUp bezahlt. Geld zurück bitte im SumUp-Konto erstatten und hier „Erstattet“ wählen.', { code: 'sumup_paid' });
    }
    if (body.status === 'open' && from === 'refunded') throw new HttpError(409, 'Erstattete Bestellungen bleiben erstattet.');
    p.status = body.status;
    if (body.status === 'paid') { p.method = 'card_external'; p.paidAt = D.nowIso(); }
    if (body.status === 'open' || body.status === 'waived') { p.method = from === 'paid' ? null : p.method || null; p.paidAt = null; }
    if (body.status === 'refunded') { p.refundedAt = D.nowIso(); p.refundReason = reason; }
    p.paidBy = String(body.station || '').slice(0, 30);
    p.attempts = [...(p.attempts || []), { at: D.nowIso(), status: body.status, from, method: body.status === 'paid' ? 'card_external' : 'manual', by: p.paidBy, ...(reason ? { reason } : {}) }];
    order.payment = p;
    await repo.updateOrder(order);
    broadcast('orders', order.eventId);
    send(res, 200, { order });
    // An der Theke bezahlt oder erlassen: Bezahlseite am Handy schließen (läuft nach der Antwort)
    if (['paid', 'waived'].includes(body.status) && onlineOpen(p)) {
      repo.getEvent(order.eventId).then((ev) => ev && closeOnline(ev, order, body.status)).then(() => broadcast('orders', order.eventId)).catch(() => {});
    }
  });

  // Eine Erstattung bei SumUp, deren Ausgang (noch) nicht feststeht, steht dauerhaft in
  // payment.depositRefundPending = { at, units, cents, by, lines, unclear? }. Sie wird VOR dem Aufruf bei
  // SumUp gespeichert: So bleibt die Rückgabe auch nach Verbindungsabbruch oder Neustart erkennbar, und
  // niemand erstattet ein zweites Mal, solange sie nicht geklärt ist.
  const REFUND_STALE_MS = 30 * 1000; // älter und nicht abgeschlossen: gilt als unklar (z. B. Neustart mitten im Aufruf)
  const refundUnclear = (p) => !!p.depositRefundPending && (p.depositRefundPending.unclear || Date.now() - Date.parse(p.depositRefundPending.at) > REFUND_STALE_MS);
  // Becher, die schon zurück sind, deren Erstattung aber noch aussteht: vermerkt (depositNoted) oder bei SumUp ungeklärt
  const heldUnits = (p) => ((p && p.depositNoted && p.depositNoted.units) || 0) + ((p && p.depositRefundPending && p.depositRefundPending.units) || 0);
  const noteDeposit = (pp, units, by, reason) => {
    pp.depositNoted = { at: (pp.depositNoted && pp.depositNoted.at) || D.nowIso(), units: ((pp.depositNoted && pp.depositNoted.units) || 0) + units, by };
    if (pp.depositRequest) { const left = pp.depositRequest.units - units; if (left > 0) pp.depositRequest = { ...pp.depositRequest, units: left }; else delete pp.depositRequest; }
    pp.attempts = [...(pp.attempts || []), { at: D.nowIso(), status: 'deposit_noted', method: 'manual', by, units, ...(reason ? { error: reason } : {}) }];
  };
  const unnote = (pp, units) => { const left = ((pp.depositNoted && pp.depositNoted.units) || 0) - units; if (left > 0) pp.depositNoted = { ...pp.depositNoted, units: left }; else delete pp.depositNoted; };
  // Anmeldungen vom Handy laufen ab, damit falsch getippte nicht ewig in der Schlange stehen. Das Pfand bleibt offen.
  const REQUEST_TTL_MS = 15 * 60 * 1000;
  const liveRequest = (p) => (p && p.depositRequest && Date.now() - Date.parse(p.depositRequest.at) < REQUEST_TTL_MS ? p.depositRequest : null);
  const PENDING_MSG = 'Für diese Bestellung ist eine Erstattung bei SumUp ungeklärt. Bitte erst im Fenster der Bestellung klären, ob sie angekommen ist.';

  // Pfand dem Stand überlassen: keine Erstattung, das Pfand bleibt Umsatz und ist nicht mehr offen.
  async function donateDeposit(order, wanted, by) {
    const ev = await repo.getEvent(order.eventId);
    if (!D.paymentSettings(ev).depositDonation) throw new HttpError(409, '„Pfand spenden“ ist für diese Veranstaltung nicht eingeschaltet.', { code: 'donation_off' });
    let problem = null;
    let done = false;
    const updated = await setPayment(order.id, (pp, o) => {
      // Alles unter derselben Sperre prüfen und buchen
      if (pp.status !== 'paid') { problem = new HttpError(409, 'Pfand lässt sich erst nach dem Bezahlen spenden.', { code: 'not_paid' }); return false; }
      if (by === 'Gast' && o.status !== 'picked_up') { problem = new HttpError(409, 'Pfand lässt sich erst spenden, wenn die Bestellung ausgegeben ist.', { code: 'not_picked_up' }); return false; }
      if (by === 'Gast' && heldUnits(pp)) { problem = new HttpError(409, 'Für diese Bestellung wird gerade eine Erstattung geprüft. Bitte an der Bar nachfragen.', { code: 'refund_pending' }); return false; }
      const open = D.depositSummary(o).openUnits - heldUnits(pp); // zurückgegebene Becher mit offener Erstattung zählen nicht
      if (!open) { problem = new HttpError(409, 'Für diese Bestellung ist kein Pfand mehr offen.', { code: 'no_deposit' }); return false; }
      const units = wanted == null ? open : Math.max(1, Math.floor(Number(wanted) || 1));
      if (units > open) { problem = new HttpError(409, `Für diese Bestellung ist nur noch Pfand für ${open} Stück offen.`, { code: 'too_many' }); return false; }
      const lines = D.allocateDepositReturn(o, units);
      const cents = lines.reduce((n, x) => n + x.cents, 0);
      delete pp.depositRequest;
      pp.depositDonations = [...(pp.depositDonations || []), { at: D.nowIso(), units, cents, by, lines }];
      pp.attempts = [...(pp.attempts || []), { at: D.nowIso(), status: 'deposit_donated', method: 'manual', by, cents, units }];
      done = true;
    });
    if (problem) throw problem;
    if (!done || !updated) throw new HttpError(409, 'Das Pfand konnte nicht gespendet werden. Bitte noch einmal versuchen.', { code: 'conflict' });
    broadcast('orders', order.eventId);
    return updated;
  }

  // Bucht eine Rückgabe (unter der Sperre von setPayment). Kürzt eine Anmeldung des Gastes um die Stückzahl.
  function bookDepositReturn(pp, o, units, method, by) {
    const lines = D.allocateDepositReturn(o, units);
    if (!lines) return null;
    const cents = lines.reduce((n, x) => n + x.cents, 0);
    if (pp.depositRequest) {
      const left = pp.depositRequest.units - units;
      if (left > 0) pp.depositRequest = { ...pp.depositRequest, units: left }; else delete pp.depositRequest;
    }
    pp.depositReturns = [...(pp.depositReturns || []), { at: D.nowIso(), units, cents, method, by, lines }];
    pp.attempts = [...(pp.attempts || []), { at: D.nowIso(), status: 'deposit_returned', method, by, cents, units }];
    return cents;
  }

  // Prüfung vor jeder SumUp-Erstattung: Was SumUp für diese Zahlung schon als erstattet führt, darf nicht
  // mehr sein als die hier gebuchten Kartenerstattungen. Liefert ein Fehlerobjekt (precheck: true) oder null.
  async function refundPrecheck(acc, transactionId, pp) {
    let seen;
    try {
      seen = await sumup.refundedCents(acc, transactionId);
    } catch (err) {
      return Object.assign(new Error(`SumUp konnte vor der Erstattung nicht geprüft werden: ${err.message}`), { precheck: true, code: err.code || 'PRECHECK' });
    }
    if (seen == null) return null; // SumUp liefert keine Ereignisse: wie bisher erstatten
    const booked = ((pp && pp.depositReturns) || []).filter((r) => r.method === 'sumup_refund' || r.method === 'card_external').reduce((n, r) => n + (r.cents || 0), 0);
    if (seen <= booked) return null;
    const eur = (c) => `${(c / 100).toFixed(2).replace('.', ',')} €`;
    log(`Pfand: SumUp führt für Transaktion ${transactionId} ${eur(seen)} Erstattung, gebucht sind ${eur(booked)}. Nicht erneut erstattet.`);
    return Object.assign(new Error(`SumUp führt für diese Zahlung schon ${eur(seen)} als erstattet, hier gebucht sind ${eur(booked)}. Es wurde nichts erneut erstattet. Bitte im SumUp-Konto prüfen und dann „Am Kartengerät erstattet“ festhalten.`), { precheck: true, code: 'ALREADY_REFUNDED' });
  }

  // ------------------------------------------------------------------------- Abgleich mit SumUp
  // Nach einem Ausfall (Absturz, Übernahme durch den Ersatzserver) oder einer verlorenen Antwort ist offen,
  // ob ein Auftrag bei SumUp angekommen ist. Statt ihn zu wiederholen, sieht der Server bei SumUp nach.
  const prozessStart = Date.now();
  const sumAcc = (ev, o) => { const sel = orderSeller(ev, o); return sel.acc || sumup.accountFor(sel.org || null); };

  // Terminal-Zahlung, deren Start unklar ist: passende erfolgreiche Zahlung bei SumUp suchen
  async function terminalKlaeren(ev, order, { sofort = false } = {}) {
    const ts = order.payment && order.payment.terminalStart;
    if (!ts) return null;
    const at = Date.parse(ts.at);
    const jung = Date.now() - at < PAY_WAIT_MS; // der Gast kann noch zahlen
    if (!sofort && jung) return null;
    let liste;
    try { liste = await sumup.recentTransactions(sumAcc(ev, order), new Date(at - 5000).toISOString()); } catch { return null; }
    // Zahlungen, die schon einer anderen Bestellung gehören (auch über deren Terminal-Vorgänge), kommen nicht in Frage
    const andere = (await repo.listOrders({ eventId: ev.id })).filter((o) => o.id !== order.id && o.payment);
    const benutzt = new Set(andere.flatMap((o) => [o.payment.transactionId, o.payment.transactionCode, o.payment.clientTransactionId, ...(o.payment.attempts || []).map((a) => a.clientTransactionId)]).filter(Boolean));
    const passend = liste.filter((t) => t.status === 'SUCCESSFUL' && t.amountCents === ts.amountCents && Date.parse(t.timestamp) >= at - 5000 && Date.parse(t.timestamp) <= at + PAY_LATE_MS
      && !benutzt.has(t.transactionId) && !benutzt.has(t.transactionCode) && !benutzt.has(t.clientTransactionId));
    return setPayment(order.id, (pp) => {
      if (!pp.terminalStart || pp.terminalStart.at !== ts.at || D.PAYMENT_DONE.includes(pp.status)) return false;
      if (passend.length === 1) {
        const t = passend[0];
        Object.assign(pp, { status: 'paid', method: 'sumup_cloud', paidAt: D.nowIso(), transactionCode: t.transactionCode, transactionId: t.transactionId, readerId: ts.readerId, error: '' });
        delete pp.terminalStart;
        pp.attempts = [...(pp.attempts || []), { at: D.nowIso(), status: 'paid', method: 'sumup_abgleich', transactionCode: t.transactionCode }];
        log(`SumUp-Abgleich: Zahlung ${t.transactionCode} der Bestellung ${order.number} zugeordnet.`);
        return true;
      }
      if (passend.length > 1) {
        delete pp.terminalStart;
        pp.error = 'Mehrere passende Zahlungen bei SumUp. Bitte im SumUp-Konto prüfen, bevor erneut kassiert wird.';
        pp.attempts = [...(pp.attempts || []), { at: D.nowIso(), status: 'terminal_unclear', method: 'sumup_abgleich', error: pp.error }];
        return true;
      }
      if (jung) return false;
      delete pp.terminalStart;
      pp.attempts = [...(pp.attempts || []), { at: D.nowIso(), status: 'terminal_no_payment', method: 'sumup_abgleich' }];
      return true;
    });
  }

  // Pfanderstattung mit unklarem Ausgang: bei SumUp nachsehen, ob sie angekommen ist
  async function erstattungKlaeren(ev, order) {
    const pend = order.payment && order.payment.depositRefundPending;
    if (!pend || !order.payment.transactionId || Date.now() - Date.parse(pend.at) < 60 * 1000) return null;
    let seen;
    try { seen = await sumup.refundedCents(sumAcc(ev, order), order.payment.transactionId); } catch { return null; }
    if (seen == null) return null;
    return setPayment(order.id, (pp, o) => {
      const p2 = pp.depositRefundPending;
      if (!p2 || p2.at !== pend.at || !refundUnclear(pp)) return false;
      const booked = (pp.depositReturns || []).filter((r) => r.method === 'sumup_refund' || r.method === 'card_external').reduce((n, r) => n + (r.cents || 0), 0);
      if (seen >= booked + p2.cents) {
        delete pp.depositRefundPending;
        bookDepositReturn(pp, o, Math.min(p2.units, D.depositSummary(o).openUnits), 'sumup_refund', 'SumUp-Abgleich');
        pp.attempts = [...pp.attempts, { at: D.nowIso(), status: 'deposit_refund_confirmed', method: 'sumup_abgleich', cents: p2.cents, units: p2.units }];
        return true;
      }
      if (seen <= booked) {
        delete pp.depositRefundPending;
        noteDeposit(pp, p2.units, 'SumUp-Abgleich', 'Erstattung ist nicht bei SumUp angekommen');
        pp.attempts = [...pp.attempts, { at: D.nowIso(), status: 'deposit_refund_not_sent', method: 'sumup_abgleich', cents: p2.cents, units: p2.units }];
        return true;
      }
      return false;
    });
  }

  let abgleichLaeuft = false;
  async function sumupAbgleich() {
    if (abgleichLaeuft || !sumup.configured()) return;
    abgleichLaeuft = true;
    try {
      const ev = await repo.getActiveEvent();
      if (!ev || D.paymentSettings(ev).mode !== 'sumup_cloud') return;
      let any = false;
      for (const o of await repo.listOrders({ eventId: ev.id })) {
        const pp = o.payment || {};
        if (pp.terminalStart && (pp.terminalStart.unclear || Date.parse(pp.terminalStart.at) < prozessStart) && await terminalKlaeren(ev, o)) any = true;
        if (pp.depositRefundPending && refundUnclear(pp) && await erstattungKlaeren(ev, o)) any = true;
      }
      if (any) broadcast('orders', ev.id);
    } catch (err) {
      log(`SumUp-Abgleich: ${err.message}`);
    } finally {
      abgleichLaeuft = false;
    }
  }
  const abgleichTimer = setInterval(() => { sumupAbgleich().catch(() => {}); }, 20 * 1000);
  abgleichTimer.unref();

  // Pfandrückgabe: Erstattung auf die Karte der Bestellung, nie bar (sonst wäre die App eine Kasse
  // mit TSE-Pflicht). Mit SumUp-Terminal bezahlt: Teil-Erstattung über die SumUp-Schnittstelle.
  // Sonst (oder wenn SumUp ablehnt) erstattet das Team am Kartengerät und bestätigt hier (external).
  // body.resolve klärt eine ungeklärte Erstattung: 'refunded' (bei SumUp angekommen) oder 'not_refunded'.
  route('POST', '/api/bar/orders/:id/deposit-return', async (req, res, { params }) => {
    requireStaff(req);
    const body = await readJson(req);
    const order = await repo.getOrder(params.id);
    if (!order) throw new HttpError(404, 'Bestellung nicht gefunden');
    const ev = await repo.getEvent(order.eventId);
    const by = String(body.station || '').slice(0, 30);

    if (body.resolve) {
      if (!['refunded', 'not_refunded'].includes(body.resolve)) throw new HttpError(400, 'Unbekannte Auswahl.');
      let problem = null;
      let cents = 0;
      const updated = await setPayment(order.id, (pp, o) => {
        const pend = pp.depositRefundPending;
        if (!pend) { problem = new HttpError(409, 'Für diese Bestellung ist keine Erstattung ungeklärt.', { code: 'nothing_pending' }); return false; }
        if (!refundUnclear(pp)) { problem = new HttpError(409, 'Die Erstattung läuft gerade noch. Bitte kurz warten.', { code: 'busy' }); return false; }
        delete pp.depositRefundPending;
        if (body.resolve === 'refunded') cents = bookDepositReturn(pp, o, Math.min(pend.units, D.depositSummary(o).openUnits), 'sumup_refund', by) || 0;
        else noteDeposit(pp, pend.units, by, 'Erstattung steht nicht bei SumUp'); // Becher sind zurück, Erstattung steht noch aus
        pp.attempts = [...(pp.attempts || []), { at: D.nowIso(), status: body.resolve === 'refunded' ? 'deposit_refund_confirmed' : 'deposit_refund_not_sent', method: 'manual', by, cents: pend.cents, units: pend.units }];
      });
      if (problem) throw problem;
      broadcast('orders', order.eventId);
      send(res, 200, { order: updated, returnedCents: cents, resolved: body.resolve });
      return;
    }

    const units = Math.max(1, Math.floor(Number(body.units) || 1));
    if (body.donate) { // Gast überlässt das Pfand dem Stand: nichts erstatten
      const given = await donateDeposit(order, units, by || 'Bar');
      send(res, 200, { order: given, returnedCents: 0, donatedUnits: units });
      return;
    }
    const external = !!body.external;
    const settle = !!body.settle; // vermerkte Becher jetzt erstatten
    let viaSumUp = !external && !body.note;
    // Unter einer Sperre prüfen und vormerken (SumUp), vermerken oder gleich buchen (anderes Gerät)
    let problem = null;
    let cents = 0;
    let transactionId = '';
    let noted = '';
    const reserved = await setPayment(order.id, (pp, o) => {
      if (pp.status !== 'paid') { problem = new HttpError(409, 'Pfand gibt es nur für bezahlte Bestellungen zurück.', { code: 'not_paid' }); return false; }
      const pend = pp.depositRefundPending;
      if (pend && !refundUnclear(pp)) { problem = new HttpError(409, 'Für diese Bestellung läuft gerade eine Pfandrückgabe an einem anderen Gerät. Bitte kurz warten.', { code: 'busy' }); return false; }
      const dep = D.depositSummary(o);
      const free = dep.openUnits - heldUnits(pp);
      if (settle) {
        if (pend) { problem = new HttpError(409, PENDING_MSG, { code: 'refund_unclear' }); return false; }
        const have = (pp.depositNoted && pp.depositNoted.units) || 0;
        if (!have) { problem = new HttpError(409, 'Für diese Bestellung ist keine Rückgabe vermerkt.', { code: 'nothing_noted' }); return false; }
        if (units > have) { problem = new HttpError(409, `Vermerkt sind nur ${have} Becher.`, { code: 'too_many' }); return false; }
      } else {
        if (free <= 0) { problem = new HttpError(409, dep.openUnits ? 'Alle Becher dieser Bestellung sind schon zurück. Die Erstattung steht noch aus (♻️ Pfand, „später prüfen“).' : dep.units ? 'Das Pfand dieser Bestellung ist schon vollständig zurückgegeben.' : 'Diese Bestellung hat kein Pfand.', { code: 'no_deposit' }); return false; }
        if (units > free) { problem = new HttpError(409, `Für diese Bestellung ist nur noch Pfand für ${free} Stück offen.`, { code: 'too_many' }); return false; }
        // Solange eine Erstattung ungeklärt ist, geht nichts Neues an SumUp: Rückgabe nur vermerken
        if (pend && !external) { viaSumUp = false; noteDeposit(pp, units, by, 'frühere Erstattung ungeklärt'); noted = 'pending'; return true; }
        if (body.note) { noteDeposit(pp, units, by, ''); noted = 'asked'; return true; }
      }
      if (viaSumUp) {
        if (!D.SUMUP_METHODS.includes(pp.method) || !pp.transactionId) { problem = new HttpError(409, 'Diese Bestellung wurde nicht über SumUp bezahlt. Pfand am Kartengerät erstatten und hier bestätigen, oder die Rückgabe nur vermerken.', { code: 'external_needed' }); return false; }
        const lines = D.allocateDepositReturn(o, units);
        cents = lines.reduce((n, x) => n + x.cents, 0);
        transactionId = pp.transactionId;
        if (settle) unnote(pp, units);
        pp.depositRefundPending = { at: D.nowIso(), units, cents, by };
      } else {
        if (settle) unnote(pp, units);
        cents = bookDepositReturn(pp, o, units, 'card_external', by);
      }
      return true;
    });
    if (problem) throw problem;
    if (!viaSumUp) {
      broadcast('orders', order.eventId);
      send(res, 200, noted ? { order: reserved, returnedCents: 0, noted, notedUnits: units } : { order: reserved, returnedCents: cents });
      return;
    }
    const seller = orderSeller(ev, order);
    const acc = seller.acc || sumup.accountFor(seller.org);
    let failure = null;
    // Vorher bei SumUp nachsehen: Ist auf diese Zahlung mehr erstattet, als hier gebucht ist (z. B. nach
    // einem Ausfall fehlt die letzte Buchung), wird nichts erstattet, sondern nur vermerkt.
    failure = await refundPrecheck(acc, transactionId, reserved.payment);
    if (!failure) {
      try {
        await sumup.refund(acc, transactionId, cents);
      } catch (err) {
        failure = err;
      }
    }
    // Keine Antwort oder Serverfehler: SumUp kann die Erstattung trotzdem ausgeführt haben.
    const unclear = failure && !failure.precheck && (failure.code === 'NETWORK' || !(failure.status > 0) || failure.status >= 500) && failure.code !== 'NO_ACCOUNT' && failure.code !== 'NO_ID';
    const updated = await setPayment(order.id, (pp, o) => {
      if (!pp.depositRefundPending) return false;
      if (unclear) {
        pp.depositRefundPending = { ...pp.depositRefundPending, unclear: true, error: failure.message };
        pp.attempts = [...(pp.attempts || []), { at: D.nowIso(), status: 'deposit_refund_unclear', method: 'sumup_refund', by, cents, units, error: failure.message }];
        return true;
      }
      delete pp.depositRefundPending;
      if (failure) {
        // Klare Ablehnung: nichts erstattet. Der Becher ist trotzdem zurück, also vermerken und später erstatten.
        pp.attempts = [...(pp.attempts || []), { at: D.nowIso(), status: 'deposit_refund_failed', method: 'sumup_refund', by, cents, units, error: failure.message }];
        noteDeposit(pp, units, by, failure.message);
        return true;
      }
      bookDepositReturn(pp, o, units, 'sumup_refund', by);
      return true;
    });
    broadcast('orders', order.eventId);
    // Der Barbetrieb läuft weiter: Die Rückgabe ist vermerkt, die Erstattung wird später geprüft.
    if (failure) { send(res, 200, { order: updated, returnedCents: 0, noted: unclear ? 'unclear' : 'failed', notedUnits: units, reason: failure.message }); return; }
    send(res, 200, { order: updated, returnedCents: cents });
  }, { lock: false });

  // Schlange: Anmeldung des Gastes verwerfen (keine Becher an der Rückgabe gefunden). Das Pfand bleibt offen.
  route('POST', '/api/bar/orders/:id/deposit-request-dismiss', async (req, res, { params }) => {
    requireStaff(req);
    const body = await readJson(req);
    const order = await repo.getOrder(params.id);
    if (!order) throw new HttpError(404, 'Bestellung nicht gefunden');
    const updated = await setPayment(order.id, (pp) => {
      if (!pp.depositRequest) return false;
      pp.attempts = [...(pp.attempts || []), { at: D.nowIso(), status: 'deposit_request_dismissed', method: 'manual', by: String(body.station || '').slice(0, 30), units: pp.depositRequest.units }];
      delete pp.depositRequest;
    });
    broadcast('orders', order.eventId);
    send(res, 200, { order: updated || order });
  }, { lock: false });

  // Becher-Tausch: Der Gast bringt einen Becher zurück und bestellt neu. Für so viele Stück entfällt
  // das neue Pfand; das Pfand der früheren Bestellung bleibt offen und gilt für den neuen Becher.
  // Nur vor dem Bezahlen und vor der Ausgabe. units ist die Gesamtzahl getauschter Becher (0 = rückgängig).
  const terminalBusy = new Set(); // Bestellungen, für die gerade eine Zahlung am Terminal angefordert wird
  route('POST', '/api/bar/orders/:id/deposit-swap', async (req, res, { params }) => {
    requireStaff(req);
    const body = await readJson(req);
    const units = Math.floor(Number(body.units));
    if (!Number.isInteger(units) || units < 0) throw new HttpError(400, 'Bitte die Zahl der getauschten Becher angeben.');
    const first = await repo.getOrder(params.id);
    if (!first) throw new HttpError(404, 'Bestellung nicht gefunden');
    // Wurde gerade eine Zahlung am Terminal gestartet oder abgebrochen, kann sie noch eintreffen. Der
    // Betrag darf sich erst ändern, wenn SumUp sie als abgebrochen oder fehlgeschlagen meldet.
    const fp = first.payment || {};
    if (terminalBusy.has(first.id)) throw new HttpError(409, 'Am Terminal wird gerade eine Zahlung angefordert. Bitte erst abbrechen.', { code: 'pending' });
    const recent = fp.clientTransactionId && (fp.attempts || []).some((a) => a.clientTransactionId === fp.clientTransactionId && Date.now() - Date.parse(a.at) < PAY_LATE_MS);
    if (recent && ['open', 'failed'].includes(fp.status)) {
      const ev = await repo.getEvent(first.eventId);
      const seller = orderSeller(ev, first);
      let t = null;
      try { t = await sumup.transaction(seller.acc || sumup.accountFor(null), fp.clientTransactionId); } catch { t = null; }
      if (!t || !['FAILED', 'CANCELLED'].includes(t.status)) throw new HttpError(409, 'Am Terminal wurde gerade eine Zahlung für diese Bestellung gestartet, und SumUp hat sie noch nicht als abgebrochen gemeldet. Bitte einen Moment warten und noch einmal tippen, sonst stimmt der Betrag nicht.', { code: 'payment_unclear' });
    }
    let problem = null;
    let changed = false;
    const updated = await setPayment(first.id, (p, order) => {
      const swapped = D.depositSwapUnits(order);
      if (p.status === 'pending' || terminalBusy.has(order.id)) { problem = new HttpError(409, 'Am Terminal läuft gerade eine Zahlung. Bitte erst abbrechen.', { code: 'pending' }); return false; }
      if (!(['open', 'failed'].includes(p.status) || (p.status === 'free' && swapped))) { problem = new HttpError(409, 'Becher tauschen geht nur, solange die Bestellung noch nicht bezahlt ist. Danach das Pfand zurückgeben.', { code: 'settled' }); return false; }
      if (['picked_up', 'cancelled'].includes(order.status)) { problem = new HttpError(409, order.status === 'cancelled' ? 'Diese Bestellung ist storniert.' : 'Diese Bestellung ist schon ausgegeben. Der Tausch lässt sich nicht mehr ändern.', { code: 'closed' }); return false; }
      const from = p.status;
      const done = D.applyDepositSwap(order, units);
      if (!done) { problem = new HttpError(409, 'So viele Becher mit Pfand hat diese Bestellung nicht.', { code: 'too_many' }); return false; }
      if (units === swapped) return false;
      p.attempts = [...(p.attempts || []), { at: D.nowIso(), status: 'deposit_swapped', from, method: 'manual', by: String(body.station || '').slice(0, 30), units, cents: done.cents }];
      changed = true;
    });
    if (problem) throw problem;
    if (changed) broadcast('orders', first.eventId);
    send(res, 200, { order: updated });
  }, { lock: false });

  // Offenes Pfand: bezahlte Bestellungen der Veranstaltung, für die noch Becher fehlen (neueste oben).
  // Für Gäste ohne Handy und ohne Nummer: Suche nach Rufname oder Bestellnummer.
  // Bezahlte Bestellungen mit offenem Pfand aus beendeten Veranstaltungen, mit Namen der Veranstaltung
  async function lateDepositOrders(exceptEventId) {
    const out = [];
    for (const e of await repo.listEvents()) {
      if (e.id === exceptEventId || e.status !== 'closed') continue;
      for (const o of await repo.listOrders({ eventId: e.id })) {
        if (o.test || !o.payment || o.payment.status !== 'paid' || !(D.depositSummary(o).openUnits > 0)) continue;
        out.push({ ...o, otherEvent: { id: e.id, name: e.name, closedAt: e.closedAt || null } });
      }
    }
    return out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  route('GET', '/api/bar/deposits', async (req, res, { query }) => {
    requireStaff(req);
    const ev = await resolveEvent({ query });
    if (!ev) throw new HttpError(404, 'Keine aktive Veranstaltung');
    const q = String(query.get('q') || '').trim().toLowerCase().slice(0, 60);
    const all = (await repo.listOrders({ eventId: ev.id }))
      .filter((o) => o.payment && o.payment.status === 'paid' && D.depositSummary(o).openUnits > 0)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      // Vom Gast angemeldete Rückgaben zuerst, die neueste Anmeldung oben
      .sort((a, b) => (heldUnits(b.payment) ? 1 : 0) - (heldUnits(a.payment) ? 1 : 0) || (liveRequest(a.payment) ? 0 : 1) - (liveRequest(b.payment) ? 0 : 1) || String((liveRequest(b.payment) || {}).at || '').localeCompare(String((liveRequest(a.payment) || {}).at || '')));
    const matches = (o) => String(o.callName || '').toLowerCase().includes(q) || o.number.toLowerCase().replace('-', '').includes(q.replace(/[\s-]/g, ''));
    const hits = q ? all.filter(matches) : all;
    // Späte Rückgaben: Mit Suchbegriff auch in beendeten Veranstaltungen suchen (Becher kommt nach dem Ende zurück)
    let late = [];
    if (q.length >= 2) late = (await lateDepositOrders(ev.id)).filter(matches).slice(0, 20);
    send(res, 200, { checks: all.filter((o) => heldUnits(o.payment) > 0).length, requests: all.filter((o) => liveRequest(o.payment)).length, total: all.length, openUnits: all.reduce((n, o) => n + D.depositSummary(o).openUnits, 0), orders: [...hits.slice(0, 60), ...late], late: late.length });
  });

  // Scanner und Suche an der Bar: Artikel-Barcode, Bestellnummer oder Beleg-QR (…/beleg/<token>)
  route('GET', '/api/bar/lookup', async (req, res, { query }) => {
    requireStaff(req);
    const ev = await resolveEvent({ query });
    if (!ev) throw new HttpError(404, 'Keine aktive Veranstaltung');
    const q = String(query.get('q') || '').trim().slice(0, 300);
    if (!q) throw new HttpError(400, 'Bitte etwas eingeben oder scannen.');
    const item = ev.drinks.find((d) => d.barcode && d.barcode === q.replace(/\s/g, ''));
    if (item) return send(res, 200, { item: { id: item.id, name: item.name, published: item.status === 'published', soldOut: !!item.soldOut || item.stock === 0 } });
    const token = (q.match(/beleg\/([A-Za-z0-9_-]{16,64})/) || [])[1];
    const orders = await repo.listOrders({ eventId: ev.id });
    const number = q.toUpperCase().replace(/\s/g, '');
    // Auch der QR „Bestellung am Handy verfolgen“ vom iPad (…/m?bestellung=<Schlüssel>) gilt als Pfand-Nachweis, z. B. als Foto
    let trackKey = (q.match(/[?&]bestellung=([^&#\s]{8,100})/) || [])[1];
    if (trackKey) { try { trackKey = decodeURIComponent(trackKey); } catch { /* bleibt roh */ } }
    const order = token ? orders.find((o) => o.receiptToken === token) : trackKey ? orders.find((o) => o.idempotencyKey === trackKey) : orders.find((o) => o.number.toUpperCase() === number || o.number.toUpperCase().replace('-', '') === number);
    if (!order && (token || trackKey)) {
      // Beleg einer beendeten Veranstaltung: Pfand lässt sich auch später noch zurückgeben
      const old = (await lateDepositOrders(ev.id)).find((o) => (token ? o.receiptToken === token : o.idempotencyKey === trackKey));
      if (old) return send(res, 200, { order: old, deposit: D.depositSummary(old) });
    }
    if (!order) throw new HttpError(404, token || trackKey ? 'Diesen Beleg gibt es bei dieser Veranstaltung nicht, und bei beendeten Veranstaltungen ist dafür kein Pfand mehr offen.' : `Keine Bestellung und kein Artikel zu „${q}“.`, { code: 'not_found' });
    send(res, 200, { order, deposit: D.depositSummary(order) });
  });

  route('POST', '/api/bar/orders', async (req, res, { query }) => {
    requireStaff(req);
    const body = await readJson(req);
    const ev = await resolveEvent({ query, body });
    if (!ev) throw new HttpError(404, 'Keine aktive Veranstaltung');
    const test = ev.status === 'draft';
    // Theke: bevorzugte Gruppe wählen und/oder persönlichen Code eingeben. Das Team darf auch
    // außerhalb eines Zeitfensters bevorzugt bestellen (Entscheidung vor Ort).
    let prio = null;
    const groups = D.priorityGroups(ev).filter((g) => D.groupOn(ev, g));
    if (body.memberCode) {
      const person = D.findMemberByCode(await repo.listMembers(), body.memberCode);
      if (!person) throw new HttpError(403, 'Unbekannter oder gesperrter Code.', { code: 'member_invalid' });
      const fits = D.groupsForPerson(ev, person);
      const group = fits.find((g) => g.id === body.priorityGroupId) || D.pickGroup(fits);
      if (!group) throw new HttpError(403, `${person.name} gehört zu keiner bevorzugten Gruppe dieser Veranstaltung (Organisation oder Zusage).`, { code: 'member_not_confirmed' });
      prio = { group, person };
    } else if (body.priorityGroupId || body.member) {
      const group = body.priorityGroupId ? groups.find((g) => g.id === body.priorityGroupId) : groups.find((g) => g.access === 'personal');
      if (!group) throw new HttpError(404, 'Bevorzugte Gruppe nicht gefunden.');
      prio = { group, person: null };
    }
    const { order, replay } = await createOrder(ev, body, { channel: 'counter', test, prio, clientId: null, ip: clientIp(req) });
    if (!replay) broadcast('orders', ev.id);
    send(res, replay ? 200 : 201, { order });
  });

  route('PATCH', '/api/bar/drinks/:id', async (req, res, { params }) => {
    requireStaff(req);
    const body = await readJson(req);
    const ev = (await repo.listEvents()).find((e) => e.drinks.some((d) => d.id === params.id));
    if (!ev) throw new HttpError(404, 'Drink nicht gefunden');
    const drink = ev.drinks.find((d) => d.id === params.id);
    if ('soldOut' in body) drink.soldOut = !!body.soldOut;
    if ('stock' in body) {
      drink.stock = body.stock === null || body.stock === '' ? null : Math.max(0, Math.floor(Number(body.stock)));
      if (Number.isNaN(drink.stock)) drink.stock = null;
      if (drink.stock > 0 && drink.soldOut && body.soldOut === undefined) drink.soldOut = false;
    }
    touch(ev);
    await repo.saveEvent(ev);
    broadcast('event', ev.id);
    send(res, 200, { drink });
  });

  route('POST', '/api/bar/accepting', async (req, res, { query }) => {
    requireStaff(req);
    const body = await readJson(req);
    const ev = await resolveEvent({ query, body });
    if (!ev) throw new HttpError(404, 'Keine aktive Veranstaltung');
    ev.settings.acceptingOrders = !!body.acceptingOrders;
    if (typeof body.mobileOrdering === 'boolean') ev.settings.mobileOrdering = body.mobileOrdering;
    touch(ev);
    await repo.saveEvent(ev);
    broadcast('event', ev.id);
    send(res, 200, { acceptingOrders: ev.settings.acceptingOrders, mobileOrdering: ev.settings.mobileOrdering });
  });

  // --- Administration
  async function takenSlugs(exceptId) {
    return new Set((await repo.listEvents()).filter((e) => e.id !== exceptId).map((e) => e.slug));
  }

  route('GET', '/api/admin/events', async (req, res) => {
    requireStaff(req, 'admin');
    const activeEventId = await repo.getActiveEventId();
    const events = [];
    for (const e of await repo.listEvents()) {
      const orderCount = (await repo.listOrders({ eventId: e.id, test: false })).length;
      events.push({ id: e.id, slug: e.slug, name: e.name, status: e.status, createdAt: e.createdAt, updatedAt: e.updatedAt, openedAt: e.openedAt, closedAt: e.closedAt, isActive: e.id === activeEventId, orderCount, duplicatedFrom: e.duplicatedFrom, feedback: D.features(e).feedback });
    }
    const feedbackOpen = (await repo.listFeedback()).filter((f) => !f.done).length;
    send(res, 200, { activeEventId, events, feedbackOpen });
  });

  route('POST', '/api/admin/events', async (req, res) => {
    requireStaff(req, 'admin');
    const body = await readJson(req);
    const ev = D.emptyEvent(String(body.name || '').trim() || 'Neue Veranstaltung');
    ev.rev = 1;
    ev.slug = D.uniqueSlug(ev.name, await takenSlugs());
    await repo.insertEvent(ev);
    if (!await repo.getActiveEventId()) await repo.setActiveEventId(ev.id);
    send(res, 201, { event: await adminEventView(ev) });
  });

  route('POST', '/api/admin/events/import', async (req, res) => {
    requireStaff(req, 'admin');
    const body = await readJson(req, limits.importBytes);
    if (!body || !body.event || !Array.isArray(body.event.drinks)) throw new HttpError(400, 'Keine gültige Exportdatei.');
    const settings = { ...D.emptyEvent().settings, ...body.event.settings };
    // Ältere Exportdateien ohne Ablauf behalten den damaligen Standard (ausführlich)
    if (!body.event.settings || !body.event.settings.workflow) settings.workflow = 'full';
    if (!Array.isArray((body.event.settings || {}).priorityGroups)) delete settings.priorityGroups; // altes Format → umwandeln
    if (!(body.event.settings || {}).features) delete settings.features; // aus dem Inhalt ableiten
    const ev = D.duplicateEvent({ ...D.emptyEvent(), ...body.event, settings }, body.name || `${body.event.name} (Import)`);
    ev.rev = 1;
    ev.slug = D.uniqueSlug(ev.name, await takenSlugs());
    await repo.insertEvent(ev);
    send(res, 201, { event: await adminEventView(ev) });
  });

  route('GET', '/api/admin/events/:id', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    send(res, 200, { event: await adminEventView(await getEventOr404(params.id)) });
  });

  route('PUT', '/api/admin/events/:id', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    const ev = await getEventOr404(params.id);
    const body = await readJson(req);
    if (body.rev != null && body.rev !== ev.rev) {
      throw new HttpError(409, 'Die Veranstaltung wurde inzwischen an einem anderen Gerät geändert. Bitte neu laden.', { code: 'rev_conflict' });
    }
    const next = sanitizeEventInput(ev, body);
    // Kurzname für /e/<kurzname>/…: frei wählbar, sonst aus dem Namen; immer eindeutig.
    let wanted = body.slug !== undefined ? String(body.slug || '').trim() : (ev.slug || '');
    // Umbenannt, Kurzname unverändert und noch automatisch aus dem alten Namen (z. B. nach dem Duplizieren „…-kopie-3“),
    // Veranstaltung noch nie geöffnet: Kurzname folgt dem neuen Namen. Geöffnete behalten ihre Adresse (QR-Codes).
    if (!ev.openedAt && next.name !== ev.name && wanted === ev.slug && D.slugFromName(ev.slug, ev.name)) wanted = '';
    next.slug = D.uniqueSlug(wanted || next.name, await takenSlugs(ev.id));
    if (ev.status === 'open') {
      const blocking = D.blockingIssues(D.validateEvent(next));
      if (blocking.length) throw new HttpError(422, 'Die Veranstaltung ist geöffnet. Diese Änderung würde sie ungültig machen und wurde nicht gespeichert.', { code: 'invalid', issues: blocking });
    }
    Object.assign(ev, next);
    touch(ev);
    await repo.saveEvent(ev);
    broadcast('event', ev.id);
    send(res, 200, { event: await adminEventView(ev) });
  });

  route('DELETE', '/api/admin/events/:id', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    const ev = await getEventOr404(params.id);
    if (ev.status === 'open') throw new HttpError(409, 'Eine geöffnete Veranstaltung kann nicht gelöscht werden. Bitte zuerst beenden.');
    if (D.hasRecordedSales(await repo.listOrders({ eventId: ev.id }))) {
      throw new HttpError(409, 'Diese Veranstaltung hat bezahlte Verkäufe. Sie bleibt wegen der Aufbewahrungspflicht erhalten (bis zu 10 Jahre). Den Umsatz-Export findest du unter „Auswertung & Export“.', { code: 'has_sales' });
    }
    await repo.deleteEvent(ev.id);
    send(res, 200, { ok: true });
  });

  route('GET', '/api/admin/events/:id/validate', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    send(res, 200, { issues: D.validateEvent(await getEventOr404(params.id)) });
  });

  route('POST', '/api/admin/events/:id/sponsor-preview', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    const ev = await getEventOr404(params.id);
    const body = await readJson(req);
    const base = body.draft ? { ...ev, ...body.draft } : ev;
    send(res, 200, D.previewSponsorRule(base, body.rule || {}));
  });

  route('GET', '/api/admin/events/:id/orgs/:orgId/references', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    send(res, 200, { references: D.organizationReferences(await getEventOr404(params.id), params.orgId) });
  });

  route('POST', '/api/admin/events/:id/orgs/:orgId/reassign', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    const ev = await getEventOr404(params.id);
    const body = await readJson(req);
    const replacement = body.replacementId || null;
    if (replacement && !ev.organizations.some((o) => o.id === replacement)) throw new HttpError(400, 'Die Ersatzorganisation gehört nicht zur Veranstaltung.');
    const next = D.reassignOrganization(JSON.parse(JSON.stringify(ev)), params.orgId, replacement);
    if (ev.status === 'open') {
      const blocking = D.blockingIssues(D.validateEvent(next));
      if (blocking.length) throw new HttpError(422, 'Nach dem Umstellen wäre die geöffnete Veranstaltung ungültig.', { code: 'invalid', issues: blocking });
    }
    Object.assign(ev, next);
    touch(ev);
    await repo.saveEvent(ev);
    broadcast('event', ev.id);
    send(res, 200, { event: await adminEventView(ev) });
  });

  route('POST', '/api/admin/events/:id/activate', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    const ev = await getEventOr404(params.id);
    await repo.setActiveEventId(ev.id);
    broadcast('event', null);
    send(res, 200, { event: await adminEventView(ev) });
  });

  route('POST', '/api/admin/events/:id/open', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    const ev = await getEventOr404(params.id);
    const issues = D.validateEvent(ev);
    const blocking = D.blockingIssues(issues);
    if (blocking.length) throw new HttpError(422, 'Die Veranstaltung kann noch nicht geöffnet werden.', { code: 'invalid', issues: blocking });
    const body = await readJson(req);
    if (body.deleteTestOrders !== false) await repo.deleteOrders({ eventId: ev.id, test: true });
    ev.status = 'open';
    ev.openedAt = ev.openedAt || D.nowIso();
    ev.closedAt = null;
    ev.settings.acceptingOrders = true;
    touch(ev);
    await repo.saveEvent(ev);
    await repo.setActiveEventId(ev.id);
    broadcast('event', null);
    broadcast('orders', ev.id);
    send(res, 200, { event: await adminEventView(ev), warnings: issues.filter((i) => i.severity === 'warning') });
  });

  route('POST', '/api/admin/events/:id/close', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    const ev = await getEventOr404(params.id);
    const body = await readJson(req).catch(() => ({}));
    // Vermerkte Rückgaben nicht vergessen: Vor dem Beenden auf offene Erstattungen hinweisen
    const dep = depositOverview(await repo.listOrders({ eventId: ev.id }));
    if (dep.pendingOrders && !(body && body.force)) {
      throw new HttpError(409, `Bei ${dep.pendingOrders} Bestellung${dep.pendingOrders === 1 ? ' ist' : 'en sind'} Becher zurück, aber das Pfand noch nicht erstattet (${dep.pendingUnits} Becher). Bitte zuerst an der Bar unter „♻️ Pfand“ erledigen.`, { code: 'deposit_pending', depositOverview: dep });
    }
    ev.status = 'closed';
    ev.closedAt = D.nowIso();
    touch(ev);
    await repo.saveEvent(ev);
    broadcast('event', ev.id);
    send(res, 200, { event: await adminEventView(ev) });
  });

  // Personenbezogene Daten einer Veranstaltung sofort löschen (Rufnamen, Browser-Kennungen, Mitgliederbezug).
  route('POST', '/api/admin/events/:id/purge-personal', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    const ev = await getEventOr404(params.id);
    if (ev.status === 'open') throw new HttpError(409, 'Die Veranstaltung ist noch geöffnet. Bitte zuerst schließen, sonst fehlen der Bar die Rufnamen.', { code: 'event_open' });
    const n = await purgePersonalData(ev, 'manual');
    broadcast('orders', ev.id);
    send(res, 200, { purged: n, event: await adminEventView(await repo.getEvent(ev.id)) });
  });

  route('POST', '/api/admin/events/:id/reopen-draft', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    const ev = await getEventOr404(params.id);
    if (ev.status === 'open') throw new HttpError(409, 'Bitte die Veranstaltung zuerst beenden.');
    ev.status = 'draft';
    touch(ev);
    await repo.saveEvent(ev);
    broadcast('event', ev.id);
    send(res, 200, { event: await adminEventView(ev) });
  });

  route('POST', '/api/admin/events/:id/duplicate', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    const ev = await getEventOr404(params.id);
    const body = await readJson(req);
    const copy = D.duplicateEvent(ev, String(body.name || '').trim() || undefined);
    copy.rev = 1;
    copy.slug = D.uniqueSlug(copy.name, await takenSlugs());
    await repo.insertEvent(copy);
    send(res, 201, { event: await adminEventView(copy) });
  });

  route('DELETE', '/api/admin/events/:id/test-orders', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    const ev = await getEventOr404(params.id);
    const deleted = await repo.deleteOrders({ eventId: ev.id, test: true });
    await repo.resetSequence(ev.id, 'nextTestSeq');
    broadcast('orders', ev.id);
    send(res, 200, { deleted });
  });

  route('GET', '/api/admin/events/:id/stats', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    const ev = await getEventOr404(params.id);
    send(res, 200, { stats: D.computeStats(ev, await repo.listOrders({ eventId: ev.id }), await repo.getClicks('offer', ev.id), await repo.getClicks('donation', ev.id)) });
  });

  route('GET', '/api/admin/events/:id/export.json', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    const ev = await getEventOr404(params.id);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="veranstaltung-${ev.slug}.json"` });
    res.end(JSON.stringify({ exportedAt: D.nowIso(), event: ev }, null, 2));
  });

  // Rezepte im Format der CocktailBerry-API (Austausch mit Cocktailmaschinen)
  route('GET', '/api/admin/events/:id/cocktailberry.json', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    const ev = await getEventOr404(params.id);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="cocktailberry-${ev.slug}.json"` });
    res.end(JSON.stringify(CBY.exportData(ev.drinks, { source: `Thekenwerk: ${ev.name}` }), null, 2));
  });

  // Umsätze für die Buchhaltung: eine Zeile je Position (Einzelaufzeichnung) bzw. Summen je
  // Verkäufer und Steuersatz. Ohne Rufnamen und Mitgliederbezug, ohne Testbestellungen.
  const centsDe = (c) => (c == null ? '' : (c / 100).toFixed(2).replace('.', ','));
  const localStamp = (iso) => {
    if (!iso) return ['', ''];
    const d = new Date(iso);
    const two = (n) => String(n).padStart(2, '0');
    return [`${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`, `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`];
  };
  function sendCsv(res, filename, header, rows) {
    const csv = '\ufeff' + [header, ...rows].map((r) => r.map(csvEscape).join(';')).join('\r\n');
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${filename}"` });
    res.end(csv);
  }
  route('GET', '/api/admin/events/:id/umsaetze.csv', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    const ev = await getEventOr404(params.id);
    const rows = D.salesRows(ev, await repo.listOrders({ eventId: ev.id }));
    const header = ['Datum', 'Uhrzeit', 'Bestellnummer', 'Verkäufer', 'Artikel', 'Art', 'Menge', 'Einzelpreis brutto', 'Steuersatz %', 'Brutto', 'Netto', 'Umsatzsteuer', 'Zahlstatus', 'Zahlart', 'SumUp-Transaktionscode', 'SumUp-Transaktions-ID', 'SumUp-Client-Transaktions-ID', 'Erstattet am', 'Erstattungsgrund', 'Bestellung storniert', 'Stornogrund', 'Listenpreis brutto', 'Rabatt brutto', 'Rabattgrund'];
    sendCsv(res, `umsaetze-${ev.slug}.csv`, header, rows.map((r) => [...localStamp(r.paidAt), r.number, r.seller, r.item, (D.ITEM_KIND_INFO[r.kind] || D.ITEM_KIND_INFO.drink).label, r.quantity, centsDe(r.unitPriceCents), r.vatRate == null ? '' : r.vatRate, centsDe(r.grossCents), centsDe(r.netCents), centsDe(r.vatCents), r.paymentStatus === 'refunded' ? 'erstattet' : 'bezahlt', r.method, r.transactionCode, r.transactionId, r.clientTransactionId, localStamp(r.refundedAt).join(' ').trim(), r.refundReason, r.cancelled ? 'ja' : 'nein', r.cancelReason, r.discountCents ? centsDe(r.listPriceCents) : '', r.discountCents ? centsDe(r.discountCents) : '', r.discountLabel || '']));
  });
  route('GET', '/api/admin/events/:id/umsaetze-summen.csv', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    const ev = await getEventOr404(params.id);
    const totals = D.salesTotals(D.salesRows(ev, await repo.listOrders({ eventId: ev.id })));
    const header = ['Verkäufer', 'Steuersatz %', 'Menge', 'Brutto', 'Netto', 'Umsatzsteuer', 'Erstattet brutto (nicht im Umsatz)', 'Gewährte Rabatte brutto'];
    sendCsv(res, `umsaetze-summen-${ev.slug}.csv`, header, totals.map((t) => [t.seller, t.vatRate == null ? 'nicht angegeben' : t.vatRate, t.quantity, centsDe(t.grossCents), t.vatRate == null ? '' : centsDe(t.netCents), t.vatRate == null ? '' : centsDe(t.vatCents), centsDe(t.refundedCents), centsDe(t.discountCents)]));
  });

  // DATEV-Buchungsstapel je Verkäufer (eigener Mandant)
  route('GET', '/api/admin/events/:id/datev.csv', async (req, res, { params, query }) => {
    requireStaff(req, 'admin');
    const ev = await getEventOr404(params.id);
    const sellerId = String(query.get('seller') || '');
    const org = ev.organizations.find((o) => o.id === sellerId);
    if (!org) throw new HttpError(400, 'Bitte einen Verkäufer wählen.');
    let out;
    try { out = D.datevCsv(ev, await repo.listOrders({ eventId: ev.id }), sellerId); } catch (err) {
      if (err.code === 'datev_numbers') throw new HttpError(409, err.message, { code: err.code });
      throw err;
    }
    const name = `EXTF_Buchungsstapel_${D.slugify(org.shortName || org.name) || 'verkaeufer'}_${ev.slug || ev.id}.csv`;
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=windows-1252', 'Content-Disposition': `attachment; filename="${name}"` });
    res.end(D.toWindows1252(out.text));
  });

  route('GET', '/api/admin/events/:id/orders.csv', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    const ev = await getEventOr404(params.id);
    const header = ['Nummer', 'Status', 'Test', 'Mitglied', 'Organisation des Mitglieds', 'Bevorzugte Gruppe', 'Kanal', 'Rufname', 'Artikel', 'Sponsoren', 'Sponsortext', 'Bestellt', 'Abholbereit', 'Ausgegeben', 'Storniert', 'Stornogrund', 'Summe', 'Zahlstatus', 'Zahlart', 'Verkäufer'];
    const orgName = (id) => ((ev.organizations.find((o) => o.id === id) || {}).name || '');
    // Ortszeit und deutsche Begriffe wie in der Umsatz-Datei
    const stamp = (iso) => (iso ? localStamp(iso).join(' ') : '');
    const STATUS_DE = { new: 'neu', in_progress: 'in Zubereitung', ready: 'abholbereit', picked_up: 'ausgegeben', cancelled: 'storniert' };
    const PAY_STATUS_DE = { open: 'offen', pending: 'läuft', paid: 'bezahlt', waived: 'erlassen', free: 'kostenlos', refunded: 'erstattet', failed: 'fehlgeschlagen' };
    const rows = (await repo.listOrders({ eventId: ev.id })).map((o) => [o.number, STATUS_DE[o.status] || o.status, o.test ? 'ja' : 'nein', o.member ? 'ja' : 'nein', o.memberOrg || '', o.priorityGroupName || o.guestGroupName || '', o.channel, o.callName, o.lines.map((l) => l.name).join(' + '), o.lines.map((l) => l.sponsors.map((s) => s.name).join(' & ')).join(' | '), o.lines.map((l) => l.sponsorText).join(' | '), stamp(o.createdAt), stamp(o.readyAt), stamp(o.pickedUpAt), stamp(o.cancelledAt), o.cancelReason, o.payment && o.payment.amountCents ? (o.payment.amountCents / 100).toFixed(2).replace('.', ',') : '0,00', PAY_STATUS_DE[(o.payment && o.payment.status) || 'free'] || o.payment.status, (o.payment && (D.PAYMENT_METHOD_LABELS[o.payment.method] || o.payment.method)) || '', [...new Set(o.lines.map((l) => orgName(l.sellerOrgId)).filter(Boolean))].join(' & ')]);
    const csv = '﻿' + [header, ...rows].map((r) => r.map(csvEscape).join(';')).join('\r\n');
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="bestellungen-${ev.slug}.csv"` });
    res.end(csv);
  });

  // -------------------------------------------------------------------------
  // Mitglieder (veranstaltungsübergreifend, persönliche Codes).
  // Jedes Mitglied gehört zu einer Organisation (Freitext, z. B. „netzbegrünung e.V.“).
  // Schlüssel für den Abgleich mit der Mitgliederverwaltung: Organisation + Mitgliedsnummer.

  function memberView(m, eventId, orders) {
    const mine = orders.filter((o) => o.memberId === m.id && !o.test && o.status !== 'cancelled');
    const rsvp = (m.rsvp && eventId && m.rsvp[eventId]) || '';
    return { ...m, rsvp: undefined, eventRsvp: rsvp, orderCount: mine.length, drinkCount: mine.reduce((n, o) => n + o.lines.length, 0), lastOrderAt: mine.length ? mine[mine.length - 1].createdAt : null };
  }
  async function memberViews(list, eventId) {
    const orders = await repo.listOrders({ test: false });
    return list.map((m) => memberView(m, eventId, orders));
  }
  const RSVP_LABEL = { confirmed: 'zugesagt', declined: 'abgesagt', invited: 'eingeladen' };
  function parseRsvp(v) {
    const s = String(v || '').trim().toLowerCase();
    if (!s) return undefined;
    if (/^(ja|j|yes|y|x|1|zugesagt|zusage|true|wahr)$/.test(s)) return 'confirmed';
    if (/^(nein|n|no|0|abgesagt|absage|false|falsch)$/.test(s)) return 'declined';
    if (/^(eingeladen|offen|invited)$/.test(s)) return 'invited';
    return null;
  }
  function parseBool(v, def) {
    const s = String(v == null ? '' : v).trim().toLowerCase();
    if (!s) return def;
    if (/^(ja|j|yes|y|x|1|aktiv|true|wahr)$/.test(s)) return true;
    if (/^(nein|n|no|0|gesperrt|inaktiv|false|falsch)$/.test(s)) return false;
    return def;
  }
  const cleanOrg = (v) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const sameOrg = (a, b) => cleanOrg(a).toLowerCase() === cleanOrg(b).toLowerCase();
  function newMemberCode(used) {
    for (;;) {
      const c = D.generateMemberCode();
      if (!used.has(D.normalizeMemberCode(c))) { used.add(D.normalizeMemberCode(c)); return c; }
    }
  }
  async function getMemberOr404(id) {
    const m = await repo.getMember(id);
    if (!m) throw new HttpError(404, 'Mitglied nicht gefunden.');
    return m;
  }

  route('GET', '/api/admin/members', async (req, res, { query }) => {
    requireStaff(req, 'admin');
    const eventId = query.get('eventId') || await repo.getActiveEventId();
    const members = await repo.listMembers();
    const organizations = [...new Set(members.map((m) => cleanOrg(m.organization)).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de'));
    send(res, 200, { members: await memberViews(members, eventId), eventId, organizations });
  });

  // Zusage zu einer Veranstaltung setzen: { eventId, rsvp: 'confirmed'|'declined'|'invited'|'' }
  route('POST', '/api/admin/members/:id/rsvp', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    const m = await getMemberOr404(params.id);
    const body = await readJson(req);
    const ev = await getEventOr404(body.eventId);
    m.rsvp = m.rsvp || {};
    if (body.rsvp && RSVP_LABEL[body.rsvp]) m.rsvp[ev.id] = body.rsvp; else delete m.rsvp[ev.id];
    await repo.updateMember(m);
    send(res, 200, { member: (await memberViews([m], ev.id))[0] });
  });

  // CSV-Import. Spalten (Kopfzeile, Reihenfolge egal, ; oder ,): Name (oder Vorname + Nachname),
  // Organisation, Mitgliedsnummer, Notiz, Code, Aktiv, Zusage. body.organization gilt für Zeilen ohne
  // eigene Organisation. Abgleich: Code, dann Organisation + Mitgliedsnummer, dann eindeutiger Name
  // innerhalb der Organisation; sonst neu. dryRun: true zeigt nur, was passieren würde.
  route('POST', '/api/admin/members/import', async (req, res) => {
    requireStaff(req, 'admin');
    const body = await readJson(req, limits.importBytes);
    const ev = body.eventId ? await getEventOr404(body.eventId) : null;
    const rows = D.parseCsv(String(body.csv || ''));
    if (rows.length < 2) throw new HttpError(400, 'Die Datei enthält keine Mitglieder (erste Zeile muss die Spaltenüberschriften enthalten).');
    const head = rows[0].map((h) => h.trim().toLowerCase().replace(/[^a-zäöüß]/g, ''));
    const col = (...names) => head.findIndex((h) => names.includes(h));
    const ci = {
      name: col('name', 'vollername', 'mitglied'),
      vorname: col('vorname', 'firstname'),
      nachname: col('nachname', 'familienname', 'lastname'),
      org: col('organisation', 'organization', 'org', 'verein', 'genossenschaft'),
      ext: col('mitgliedsnummer', 'mitgliednr', 'nummer', 'nr', 'id', 'externeid', 'externalid'),
      note: col('notiz', 'bemerkung', 'note'),
      code: col('code', 'mitgliedscode'),
      active: col('aktiv', 'status', 'active'),
      rsvp: col('zusage', 'rsvp', 'teilnahme', 'anmeldung'),
    };
    if (ci.name < 0 && ci.vorname < 0) throw new HttpError(400, 'Es fehlt eine Spalte „Name“ (oder „Vorname“ und „Nachname“).');
    if (ci.rsvp >= 0 && !ev) throw new HttpError(400, 'Für die Spalte „Zusage“ bitte eine Veranstaltung auswählen.');
    const defaultOrg = cleanOrg(body.organization);
    const get = (r, i) => (i >= 0 ? String(r[i] == null ? '' : r[i]).trim() : '');
    const result = { created: 0, updated: 0, unchanged: 0, rsvpSet: 0, problems: [] };
    const work = await repo.listMembers();
    const usedCodes = new Set(work.map((m) => D.normalizeMemberCode(m.code)));
    rows.slice(1).forEach((r, idx) => {
      const line = idx + 2;
      if (r.every((c) => !String(c || '').trim())) return;
      const name = (get(r, ci.name) || `${get(r, ci.vorname)} ${get(r, ci.nachname)}`).replace(/\s+/g, ' ').trim().slice(0, 80);
      const org = cleanOrg(get(r, ci.org)) || defaultOrg;
      const ext = get(r, ci.ext).slice(0, 40);
      const code = get(r, ci.code);
      const rsvp = parseRsvp(get(r, ci.rsvp));
      if (rsvp === null) result.problems.push({ line, message: `Zusage „${get(r, ci.rsvp)}“ nicht erkannt (ja/nein/eingeladen). Zeile übernommen, Zusage nicht.` });
      if (ext && !org) { result.problems.push({ line, message: 'Mitgliedsnummer ohne Organisation. Bitte eine Organisation wählen oder eine Spalte „Organisation“ mitliefern. Zeile übersprungen.' }); return; }
      let m = code ? work.find((x) => D.normalizeMemberCode(x.code) === D.normalizeMemberCode(code)) : null;
      if (!m && ext) m = work.find((x) => x.externalId && x.externalId === ext && sameOrg(x.organization, org));
      if (!m && name) {
        // Ohne Code/Nummer: nur bei eindeutig gleichem Namen in derselben Organisation und ohne abweichende Nummer.
        const same = work.filter((x) => x.name.toLowerCase() === name.toLowerCase() && sameOrg(x.organization, org) && (!x.externalId || !ext));
        if (same.length === 1) m = same[0];
        else if (same.length > 1) { result.problems.push({ line, message: `„${name}“ gibt es mehrfach. Bitte Code oder Mitgliedsnummer angeben. Zeile übersprungen.` }); return; }
      }
      if (!m && !name) { result.problems.push({ line, message: 'Kein Name und kein bekannter Code/Mitgliedsnummer. Zeile übersprungen.' }); return; }
      if (m) {
        const before = JSON.stringify(m);
        if (name) m.name = name;
        if (org) m.organization = org;
        if (ext) m.externalId = ext;
        if (ci.note >= 0) m.note = get(r, ci.note).slice(0, 200);
        if (ci.active >= 0) m.active = parseBool(get(r, ci.active), m.active !== false);
        if (rsvp && ev) { m.rsvp = m.rsvp || {}; if (m.rsvp[ev.id] !== rsvp) result.rsvpSet++; m.rsvp[ev.id] = rsvp; }
        if (JSON.stringify(m) === before) result.unchanged++; else result.updated++;
        return;
      }
      let newCode = '';
      const norm = D.normalizeMemberCode(code);
      if (code && norm.length >= 6 && norm.length <= 16 && !usedCodes.has(norm)) { newCode = code.toUpperCase().trim(); usedCodes.add(norm); }
      else {
        if (code) result.problems.push({ line, message: `Code „${code}“ ist zu kurz oder schon vergeben. Es wurde ein neuer Code erzeugt.` });
        newCode = newMemberCode(usedCodes);
      }
      const nm = { id: D.newId('mem'), name, organization: org, externalId: ext || '', note: get(r, ci.note).slice(0, 200), code: newCode, active: parseBool(get(r, ci.active), true), createdAt: D.nowIso() };
      if (rsvp && ev) { nm.rsvp = { [ev.id]: rsvp }; result.rsvpSet++; }
      work.push(nm);
      result.created++;
    });
    if (!body.dryRun) await repo.replaceMembers(work);
    send(res, 200, { ...result, dryRun: !!body.dryRun });
  });

  // Ein oder mehrere Mitglieder anlegen: { name, note, organization } oder { names: ["…", "…"], organization }
  route('POST', '/api/admin/members', async (req, res) => {
    requireStaff(req, 'admin');
    const body = await readJson(req);
    const raw = Array.isArray(body.names) ? body.names : [body.name];
    const names = raw.map((n) => String(n || '').replace(/\s+/g, ' ').trim().slice(0, 80)).filter(Boolean);
    if (!names.length) throw new HttpError(400, 'Bitte einen Namen eingeben.');
    if (names.length > 2000) throw new HttpError(400, 'Bitte höchstens 2000 Mitglieder auf einmal anlegen.');
    const used = new Set((await repo.listMembers()).map((m) => D.normalizeMemberCode(m.code)));
    const organization = cleanOrg(body.organization);
    const created = names.map((name) => ({ id: D.newId('mem'), name, organization, externalId: '', note: Array.isArray(body.names) ? '' : String(body.note || '').slice(0, 200), code: newMemberCode(used), active: true, createdAt: D.nowIso() }));
    await repo.insertMembers(created);
    send(res, 201, { members: await memberViews(created) });
  });

  route('PATCH', '/api/admin/members/:id', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    const m = await getMemberOr404(params.id);
    const body = await readJson(req);
    if (body.name !== undefined) {
      const name = String(body.name).replace(/\s+/g, ' ').trim().slice(0, 80);
      if (!name) throw new HttpError(400, 'Der Name darf nicht leer sein.');
      m.name = name;
    }
    if (body.note !== undefined) m.note = String(body.note).slice(0, 200);
    if (body.organization !== undefined) m.organization = cleanOrg(body.organization);
    if (body.externalId !== undefined) m.externalId = String(body.externalId).trim().slice(0, 40);
    if (m.externalId) {
      const clash = (await repo.listMembers()).find((x) => x.id !== m.id && x.externalId === m.externalId && sameOrg(x.organization, m.organization));
      if (clash) throw new HttpError(409, `Die Mitgliedsnummer ${m.externalId} gibt es bei ${m.organization || 'dieser Organisation'} schon (${clash.name}).`);
    }
    if (body.active !== undefined) m.active = !!body.active;
    await repo.updateMember(m);
    send(res, 200, { member: (await memberViews([m]))[0] });
  });

  // Neuer Code, z. B. wenn ein Link weitergegeben wurde. Der alte Code gilt sofort nicht mehr.
  route('POST', '/api/admin/members/:id/new-code', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    const m = await getMemberOr404(params.id);
    m.code = newMemberCode(new Set((await repo.listMembers()).map((x) => D.normalizeMemberCode(x.code))));
    m.codeChangedAt = D.nowIso();
    await repo.updateMember(m);
    send(res, 200, { member: (await memberViews([m]))[0] });
  });

  // Löschen entfernt Name und Code. Bisherige Bestellungen behalten nur die Markierung „Mitglied“.
  route('DELETE', '/api/admin/members/:id', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    const m = await getMemberOr404(params.id);
    await repo.deleteMember(m.id);
    send(res, 200, { ok: true });
  });

  // Liste mit persönlichen Links, z. B. für einen Serienbrief/Serienmail. ?org=… filtert nach Organisation.
  route('GET', '/api/admin/members.csv', async (req, res, { query }) => {
    requireStaff(req, 'admin');
    const base = String(query.get('base') || '').trim();
    const link = (code) => (base ? `${base}${base.includes('?') ? '&' : '?'}mitglied=${encodeURIComponent(code)}` : '');
    const ev = query.get('eventId') ? await getEventOr404(query.get('eventId')) : await repo.getActiveEvent();
    const only = query.get('only'); // 'confirmed' = nur Zusagen
    const org = query.get('org');
    const header = ['Name', 'Vorname', 'Organisation', 'Mitgliedsnummer', 'Notiz', 'Code', 'Aktiv', 'Zusage', 'Persönlicher Link', 'Bestellungen', 'Drinks'];
    const rows = (await memberViews(await repo.listMembers(), ev && ev.id))
      .filter((m) => only !== 'confirmed' || m.eventRsvp === 'confirmed')
      .filter((m) => !org || sameOrg(m.organization, org))
      .map((m) => [m.name, D.firstName(m.name), m.organization || '', m.externalId || '', m.note, m.code, m.active ? 'ja' : 'nein', RSVP_LABEL[m.eventRsvp] || '', link(m.code), m.orderCount, m.drinkCount]);
    const csv = '﻿' + [header, ...rows].map((r) => r.map(csvEscape).join(';')).join('\r\n');
    const orgPart = org ? `-${D.slugify(org)}` : '';
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="mitglieder${orgPart}${only === 'confirmed' ? '-zusagen' : ''}${ev ? `-${ev.slug}` : ''}.csv"` });
    res.end(csv);
  });

  // -------------------------------------------------------------------------
  // Veranstaltungspaket aus der Planung (Datei, vertrag/paket.js). Die Planung ist ein eigenes Programm;
  // hier wird nur die Datei geprüft und, solange die Veranstaltung ein Entwurf ist, importiert.

  function paketOder400(body) {
    const g = V.pruefePaket(body && body.paket);
    if (!g.ok) throw new HttpError(400, g.fehler.join(' '), { code: 'invalid_package', fehler: g.fehler });
    return g;
  }

  route('POST', '/api/admin/events/:id/plan-paket/vorschau', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    const ev = await getEventOr404(params.id);
    const body = await readJson(req, 4 * 1024 * 1024);
    send(res, 200, { vorschau: U.vorschau(ev, paketOder400(body)) });
  });

  route('POST', '/api/admin/events/:id/plan-paket', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    const ev = await getEventOr404(params.id);
    const body = await readJson(req, 4 * 1024 * 1024);
    const g = paketOder400(body);
    if (body.rev != null && body.rev !== ev.rev) throw new HttpError(409, 'Die Veranstaltung wurde inzwischen geändert. Bitte neu laden und die Vorschau erneut ansehen.', { code: 'rev_conflict' });
    const v = U.importieren(ev, g);
    if (v.gesperrt) throw new HttpError(409, v.gesperrt, { code: 'import_blocked' });
    if (!v.schonImportiert) { touch(ev); await repo.saveEvent(ev); broadcast('event', ev.id); }
    send(res, 200, { vorschau: v, event: await adminEventView(ev) });
  });

  // Warenkorb und Restbestand (server/warenkorb.js): zählen geht in jedem Zustand, auch nach dem Beenden
  route('PUT', '/api/admin/events/:id/restbestand', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    const ev = await getEventOr404(params.id);
    const body = await readJson(req);
    const fehler = W.zaehlungSpeichern(ev, body && body.rest, D.nowIso());
    if (fehler.length) throw new HttpError(400, fehler.join(' '));
    touch(ev);
    await repo.saveEvent(ev);
    broadcast('event', ev.id);
    send(res, 200, { event: await adminEventView(ev) });
  });
  route('GET', '/api/admin/events/:id/verbrauch.json', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    const ev = await getEventOr404(params.id);
    const datei = W.verbrauchsdatei(ev, await repo.listOrders({ eventId: ev.id }), D.nowIso());
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="verbrauch-${ev.slug}.json"` });
    res.end(JSON.stringify(datei, null, 2));
  });

  // -------------------------------------------------------------------------
  // Rückmelde-Knopf (Grundentscheidung settings.features.feedback, server/rueckmeldungen.js).
  // Die Ansicht fragt, ob der Knopf an ist: Veranstaltung aus ?event=<kurzname>, sonst die aktive.
  // Nicht über die öffentliche Internetadresse, nur im Stand-WLAN.

  const feedbackFile = () => path.join(config.dataDir, repo.tenantId && repo.tenantId !== 'local' ? `rueckmeldungen-${repo.tenantId}.md` : 'rueckmeldungen.md');
  // Markdown-Kopie aller Rückmeldungen neben der Datenbank (zum Einsammeln ohne Anmeldung)
  async function writeFeedbackFile() {
    try {
      const items = await repo.listFeedback();
      const file = feedbackFile();
      if (!items.length) { fs.rmSync(file, { force: true }); return; }
      fs.writeFileSync(file, RM.toMarkdown(items, { title: 'Rückmeldungen aus Thekenwerk' }));
    } catch (err) {
      log(`Rückmeldungen: Datei konnte nicht geschrieben werden (${err.message})`);
    }
  }
  async function feedbackEvent(req, query, body) {
    if (isPublicHost(req)) return null;
    const ev = await resolveEvent({ query, body });
    return ev && D.features(ev).feedback ? ev : null;
  }
  route('GET', '/api/feedback/status', async (req, res, { query }) => {
    const ev = await feedbackEvent(req, query);
    send(res, 200, { enabled: !!ev });
  });
  route('POST', '/api/feedback', async (req, res, { query }) => {
    const body = await readJson(req, 64 * 1024);
    const ev = await feedbackEvent(req, query, body);
    if (!ev) throw new HttpError(409, 'Der Rückmelde-Knopf ist ausgeschaltet.', { code: 'feedback_off' });
    if (!rateLimit(`feedback:${clientIp(req)}`, 30, 10 * 60 * 1000)) throw new HttpError(429, 'Zu viele Rückmeldungen in kurzer Zeit. Bitte kurz warten.');
    const sess = staffSession(req);
    const item = RM.create({ text: body.text, context: body.context, event: ev, role: sess ? sess.role : null, appVersion: APP_VERSION, now: D.nowIso() });
    if (!item) throw new HttpError(400, 'Die Rückmeldung ist leer.');
    await repo.insertFeedback(item);
    await writeFeedbackFile();
    log(`Rückmeldung ${item.id}: ${RM.whereLine(item)}`);
    send(res, 201, { ok: true, id: item.id });
  });
  route('GET', '/api/admin/feedback', async (req, res) => {
    requireStaff(req, 'admin');
    const items = (await repo.listFeedback()).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    send(res, 200, { items, file: feedbackFile() });
  });
  route('PATCH', '/api/admin/feedback/:id', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    const f = await repo.getFeedback(params.id);
    if (!f) throw new HttpError(404, 'Rückmeldung nicht gefunden.');
    const body = await readJson(req);
    if (body.done !== undefined) { f.done = !!body.done; f.doneAt = f.done ? D.nowIso() : null; }
    if (body.note !== undefined) f.note = String(body.note || '').trim().slice(0, 1000);
    await repo.updateFeedback(f);
    await writeFeedbackFile();
    send(res, 200, { item: f });
  });
  route('DELETE', '/api/admin/feedback/:id', async (req, res, { params }) => {
    requireStaff(req, 'admin');
    await repo.deleteFeedback(params.id);
    await writeFeedbackFile();
    send(res, 200, { ok: true });
  });
  route('POST', '/api/admin/feedback/delete-done', async (req, res) => {
    requireStaff(req, 'admin');
    let n = 0;
    for (const f of await repo.listFeedback()) if (f.done) { await repo.deleteFeedback(f.id); n++; }
    await writeFeedbackFile();
    send(res, 200, { ok: true, deleted: n });
  });
  route('GET', '/api/admin/feedback.md', async (req, res) => {
    requireStaff(req, 'admin');
    res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8', 'Content-Disposition': 'attachment; filename="rueckmeldungen.md"' });
    res.end(RM.toMarkdown(await repo.listFeedback(), { title: 'Rückmeldungen aus Thekenwerk' }));
  });
  route('GET', '/api/admin/feedback.csv', async (req, res) => {
    requireStaff(req, 'admin');
    const { header, rows } = RM.toCsvRows(await repo.listFeedback());
    sendCsv(res, 'rueckmeldungen.csv', header, rows);
  });

  route('GET', '/api/admin/network', async (req, res) => {
    requireStaff(req);
    send(res, 200, networkInfo());
  });

  route('POST', '/api/admin/password', async (req, res) => {
    requireStaff(req, 'admin');
    const body = await readJson(req);
    const role = body.role === 'admin' ? 'admin' : body.role === 'bar' ? 'bar' : null;
    if (!role) throw new HttpError(400, 'Unbekannte Rolle.');
    const cfg = await repo.getConfig();
    if (!verifyPassword(String(body.currentPassword || ''), cfg.adminPasswordHash)) throw new HttpError(403, 'Das aktuelle Admin-Passwort stimmt nicht.');
    const pw = String(body.password || '');
    const problem = passwordProblem(pw);
    if (problem) throw new HttpError(400, problem);
    if (verifyPassword(pw, cfg[role === 'admin' ? 'barPasswordHash' : 'adminPasswordHash'])) throw new HttpError(400, 'Bar- und Admin-Passwort müssen sich unterscheiden.');
    await repo.updateConfig({ [`${role}PasswordHash`]: hashPassword(pw) });
    // Andere Geräte dieser Rolle müssen sich neu anmelden, das eigene bleibt angemeldet.
    await repo.deleteSessions({ role, exceptToken: sessionToken(req) });
    send(res, 200, { ok: true });
  });

  route('POST', '/api/admin/media', async (req, res, { query }) => {
    requireStaff(req, 'admin');
    const original = path.basename(String(query.get('name') || 'datei'));
    const ext = path.extname(original).toLowerCase();
    if (!UPLOAD_EXT.has(ext)) throw new HttpError(400, `Dateityp ${ext || '(ohne Endung)'} wird nicht unterstützt.`);
    if (Number(req.headers['content-length']) > limits.uploadBytes) throw new HttpError(413, `Datei zu groß (höchstens ${Math.round(limits.uploadBytes / 1048576)} MB).`, { code: 'too_large' });
    const buf = await readBody(req, limits.uploadBytes);
    if (!buf.length) throw new HttpError(400, 'Leere Datei');
    const name = `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}-${D.slugify(path.basename(original, ext))}${ext}`;
    fs.writeFileSync(path.join(repo.mediaDir, name), buf);
    await repo.addMedia(name);
    send(res, 201, { url: `/media/${name}` });
  }, { lock: false });

  // -------------------------------------------------------------------------
  // Statische Dateien

  function serveFile(req, res, file, extraHeaders = {}) {
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Nicht gefunden');
      }
      const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
      const headers = { 'Content-Type': type, 'Last-Modified': st.mtime.toUTCString(), 'X-Content-Type-Options': 'nosniff', ...extraHeaders };
      const range = req.headers.range;
      if (range && /^bytes=\d*-\d*$/.test(range)) {
        let [start, end] = range.slice(6).split('-').map((x) => (x === '' ? undefined : Number(x)));
        if (start === undefined) { start = st.size - end; end = st.size - 1; }
        if (end === undefined || end >= st.size) end = st.size - 1;
        if (start > end || start < 0) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
        res.writeHead(206, { ...headers, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
        return fs.createReadStream(file, { start, end }).pipe(res);
      }
      res.writeHead(200, { ...headers, 'Accept-Ranges': 'bytes', 'Content-Length': st.size });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    });
  }

  const PAGE_CSP = "default-src 'self'; img-src 'self' data: https: http:; media-src 'self' https: http:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'self'";

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    let pathname;
    try { pathname = decodeURIComponent(url.pathname); } catch { pathname = url.pathname; }
    try {
      req.cb = { publicHost: await detectPublicHost(req), session: null };
      if (!req.cb.publicHost) req.cb.session = await loadStaffSession(req);
      // HTTPS: Browser sollen künftig nur noch HTTPS verwenden (nur wenn die Anfrage per HTTPS kam).
      if (isHttps(req)) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
      if (pathname.startsWith('/api/') || pathname.startsWith('/go/')) {
        for (const r of routes) {
          if (r.method !== req.method) continue;
          const m = pathname.match(r.re);
          if (!m) continue;
          const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
          const run = () => r.handler(req, res, { params, query: url.searchParams });
          // Schreibende Anfragen laufen nacheinander (Lesen-dann-Schreiben ohne Überschneidung).
          if (req.method !== 'GET' && r.lock !== false) await repo.withLock(run);
          else if (req.method === 'GET' && pathname.startsWith('/go/')) await repo.withLock(run);
          else await run();
          return;
        }
        throw new HttpError(404, 'Unbekannte Schnittstelle');
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Methode nicht erlaubt');
      // /e/<kurzname>/<seite> → dieselbe Seite, die Veranstaltung ergibt sich im Browser aus der Adresse.
      let pagePath = pathname.replace(/\/+$/, '') || '/';
      let scopedSlug = null;
      const scoped = pagePath.match(/^\/e\/([a-z0-9-]{1,60})(\/[a-z]+)?$/);
      if (scoped) {
        scopedSlug = scoped[1];
        pagePath = scoped[2] || '/m';
        if (!SCOPED_PAGES.has(pagePath)) throw new HttpError(404, 'Nicht gefunden');
        const ev = await repo.getEventBySlug(scopedSlug);
        if (!ev) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          return res.end('Diese Veranstaltung gibt es nicht (mehr).');
        }
        if (!scoped[2]) { res.writeHead(302, { Location: `/e/${scopedSlug}/m` }); return res.end(); }
      }
      if (/^\/beleg\/[A-Za-z0-9_-]{16,64}$/.test(pagePath)) {
        return serveFile(req, res, path.join(PUBLIC_DIR, 'beleg.html'), { 'Cache-Control': 'no-store', 'Content-Security-Policy': PAGE_CSP, 'Referrer-Policy': 'no-referrer' });
      }
      const page = PAGES[pagePath];
      if (page) {
        const publicHost = isPublicHost(req);
        if (publicHost && pagePath !== '/m') {
          res.writeHead(302, { Location: scopedSlug ? `/e/${scopedSlug}/m` : '/m' });
          return res.end();
        }
        const needRole = STAFF_PAGES[pagePath];
        if (needRole && !hasRole(staffSession(req), needRole)) {
          res.writeHead(302, { Location: `/login?next=${encodeURIComponent(pathname)}${needRole === 'admin' ? '&need=admin' : ''}` });
          return res.end();
        }
        return serveFile(req, res, path.join(PUBLIC_DIR, page), { 'Cache-Control': 'no-store', 'Content-Security-Policy': PAGE_CSP });
      }
      if (pathname.startsWith('/media/')) {
        const file = path.join(repo.mediaDir, path.basename(pathname));
        return serveFile(req, res, file, { 'Cache-Control': 'public, max-age=86400', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:" });
      }
      const file = path.normalize(path.join(PUBLIC_DIR, pathname));
      if (!file.startsWith(PUBLIC_DIR + path.sep)) throw new HttpError(404, 'Nicht gefunden');
      return serveFile(req, res, file, { 'Cache-Control': 'no-cache' });
    } catch (err) {
      if (err instanceof HttpError) {
        return send(res, err.status, { error: err.message, ...(err.extra || {}) });
      }
      console.error(err);
      return send(res, 500, { error: 'Interner Fehler. Bitte erneut versuchen.' });
    }
  }

  const server = http.createServer((req, res) => { handle(req, res); });
  server.keepAliveTimeout = 65_000;
  const heartbeat = setInterval(() => {
    for (const c of sseClients) c.write(`: ping ${Date.now()}\n\n`);
  }, 15_000);
  heartbeat.unref();
  server.on('close', () => {
    clearInterval(heartbeat);
    clearInterval(retentionTimer);
    clearInterval(machineTimer);
    clearInterval(sumupTimer);
    clearInterval(onlineTimer);
    clearInterval(abgleichTimer);
    if (machineRt.adapter) machineRt.adapter.close();
    limiter.close();
    for (const c of sseClients) c.end();
    if (repo.close) repo.close();
  });
  return { server, repo, config, networkInfo, runRetention, sumupAbgleich, closeStreams: () => { for (const c of sseClients) c.end(); sseClients.clear(); } };
}

module.exports = { createApp };
