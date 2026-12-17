'use strict';
// Fachlogik ohne I/O: Sponsorauflösung, Validierung, Texte, Bestellnummern, Duplizieren.
// Alles hier ist rein funktional und wird in test/domain.test.js geprüft.

const crypto = require('node:crypto');

const SPONSOR_MODES = ['single', 'joint', 'perDrink'];
const INTRO_TYPES = ['none', 'text', 'image', 'video'];
const DRINK_STATUSES = ['published', 'hidden'];
const ORDER_STATUSES = ['new', 'in_progress', 'ready', 'picked_up', 'cancelled'];
const ACTIVE_ORDER_STATUSES = ['new', 'in_progress', 'ready'];

const OLD_PICKUP_HINT = 'Wir rufen deine Nummer an der Theke auf. Auf dem Monitor siehst du, wann dein Drink bereit ist.';
const OLD_CONFIRM_SPONSOR_LINE = 'Dein {drink} geht aufs Haus. Gesponsert von {sponsoren}.';
const DEFAULT_TEXTS = {
  // {drink} = Drinkname, {sponsoren} = Sponsornamen ("A", "A und B", "A, B und C"), {name} = Rufname
  menuSponsorLine: 'Ein Drink von {sponsoren}',
  confirmSponsorLine: '{drink} geht aufs Haus. Gesponsert von {sponsoren}.',
  // Dasselbe für Snacks ({artikel} = Name des Snacks)
  menuSponsorLineSnack: 'Spendiert von {sponsoren}',
  confirmSponsorLineSnack: '{artikel} geht aufs Haus. Gesponsert von {sponsoren}.',
  pickupHint: 'Wir rufen deine Nummer an der Theke auf. Auf dem Monitor siehst du, wann deine Bestellung bereit ist.',
  confirmGreeting: 'Danke, {name}!',
  pauseMessage: 'Die Bar macht gerade eine kurze Pause. Bitte versuch es gleich noch einmal.',
  // Bezahlte Artikel (vorbereitet): {artikel} = Name, {preis} = Preis mit Währung
  priceLine: '{artikel} · {preis}',
  // {von}, {bis} = Uhrzeiten des Zeitfensters
  exclusiveMessage: 'Von {von} bis {bis} Uhr bestellen nur Mitglieder und Ehrengäste. Ab {bis} Uhr wieder für alle!',
};

// Gestaltung des öffentlichen Abholmonitors (pro Veranstaltung)
const DEFAULT_MONITOR = {
  title: '', // leer = Name der Veranstaltung
  headerImageUrl: '',
  headerImageHeight: 14, // Prozent der Bildschirmhöhe
  footerText: '',
  footerImageUrl: '',
  bgColor: '#0f1512',
  textColor: '#ffffff',
  readyColor: '#1b8a3c',
  highlightColor: '#f2b705',
  prepLabel: 'In Zubereitung',
  readyLabel: 'Abholbereit',
  showClock: true,
  showPrep: true,
};

const HEX = /^#[0-9a-f]{6}$/i;
const M = require('./machine');
// Liste der Zusatzstoff-Hinweise steht im Vertrag mit der Planung (gleiche Kennungen in beiden Programmen)
const { ZUSATZSTOFFE, ZUSATZSTOFF_IDS } = require('../vertrag/paket');

// Bevorzugte Gruppen (Mitglieder, Ehrengäste, …). Eine Veranstaltung hat beliebig viele
// Gruppen mit denselben Einstellungen. Zugang entweder
//  - „personal“: persönliche Codes aus der veranstaltungsübergreifenden Personenliste
//    (db.members), eingeschränkt auf bestimmte Organisationen, optional nur mit Zusage, oder
//  - „link“: ein Gruppenlink (…/m?gruppe=CODE) für alle Personen der Gruppe.
// Vorzug gilt für die ganze Veranstaltung oder nur in einem Zeitfenster; außerhalb sind die
// Personen normale Gäste.
const GROUP_DEFAULTS = {
  active: true,
  name: '',
  label: 'Mitglied', // Markierung an der Bar und am Handy
  access: 'personal', // personal | link
  organizations: [], // personal: Organisationen der Personenliste, leer = alle
  confirmedOnly: false, // personal: nur Personen mit Zusage zu dieser Veranstaltung
  code: '', // link: Gruppencode
  window: 'event', // event | time
  from: '', // 'YYYY-MM-DDTHH:MM' (Ortszeit)
  until: '',
  exclusive: false, // im Zeitfenster bestellen nur bevorzugte Gruppen
  numberPrefix: 'M',
  drinksPerOrder: 1, // z. B. 2: ein Drink für einen Gast am Stand
  maxDrinksPerEvent: null, // pro Person (personal) bzw. pro Handy (link), null = unbegrenzt
  allowWhenPaused: false,
  // Rabatt (nur mit Grundentscheidung „Rabatte für bevorzugte Gruppen“ und kostenpflichtigen Artikeln)
  discountPercent: 0, // z. B. 25; 0 = kein Rabatt
  discountKinds: [], // Artikelarten, leer = alle
  discountSellerOrgIds: [], // nur Artikel dieser Verkäufer, leer = alle (der Verkäufer trägt den Rabatt)
  welcomeText: 'Schön, dass du da bist! Du bestellst bequem am Handy und wirst an der Bar bevorzugt.',
};
const GROUP_ACCESS = ['personal', 'link'];
// --- Snacks und Bezahlung (Datenmodell vorbereitet, Bezahlung selbst noch nicht gebaut) ---
const ITEM_KINDS = ['drink', 'snack', 'food', 'merch'];
// Artikelarten mit üblichem Steuersatz (Vorschlag beim Anlegen, nicht verbindlich; seit 2026 Speisen 7 %, Getränke 19 %).
const ITEM_KIND_INFO = {
  drink: { label: 'Getränk', vatRate: 19, food: false },
  snack: { label: 'Snack', vatRate: 7, food: true },
  food: { label: 'Speise', vatRate: 7, food: true },
  merch: { label: 'Fanartikel', vatRate: 19, food: false },
};
const kindOf = (item) => (ITEM_KINDS.includes(item && item.kind) ? item.kind : 'drink');
const PAYMENT_MODES = ['none', 'manual', 'sumup_cloud'];
const PAYMENT_TIMINGS = ['at_pickup', 'before_preparation'];
const PAYMENT_STATUSES = ['free', 'open', 'pending', 'paid', 'failed', 'waived', 'refunded'];
const PAYMENT_SETTLED = ['free', 'paid', 'waived'];
// Abgeschlossen für den SumUp-Abgleich: bezahlt, erlassen oder schon erstattet. Eine Erstattung
// darf nie von einem späten Terminal-Ergebnis überschrieben werden.
const PAYMENT_DONE = [...PAYMENT_SETTLED, 'refunded'];
// Zahlungsarten. Die App nimmt kein Bargeld an (sonst wäre sie eine Kasse mit TSE-Pflicht nach § 146a AO):
// sumup_cloud = Karte am gekoppelten SumUp-Terminal, card_external = Karte an einem anderen Gerät,
// von Hand bestätigt. manual = Altbestand vor 1.15.0 (Zahlungsart unbekannt).
// sumup_online = Gast hat am eigenen Handy auf der Bezahlseite von SumUp bezahlt (seit 1.25.0).
const PAYMENT_METHOD_LABELS = { sumup_cloud: 'Karte (SumUp-Terminal)', sumup_online: 'Karte online (SumUp, Handy)', card_external: 'Karte (anderes Gerät)', manual: 'von Hand bestätigt' };
// Über SumUp bezahlt: Transaktions-ID bekannt, Pfand und Abgleich laufen über die Schnittstelle
const SUMUP_METHODS = ['sumup_cloud', 'sumup_online'];
// depositDonation: Gäste dürfen ihr Pfand dem Stand überlassen („Pfand spenden“) statt es zurückzubekommen
// online: Gäste dürfen zusätzlich am eigenen Handy bezahlen (SumUp-Bezahlseite), nur mit SumUp-Terminal-Modus
const DEFAULT_PAYMENT = { mode: 'none', timing: 'at_pickup', readers: [], depositDonation: false, online: false };
const DEFAULT_STATIONS = [{ id: 'bar', name: 'Bar' }];
// DATEV-Export (Buchungsstapel). Leere Konten = Standardkonten des Kontenrahmens.
const DATEV_CHARTS = {
  SKR03: { transit: '1360', revenue19: '8400', revenue7: '8300', revenue0: '8200' },
  SKR04: { transit: '1460', revenue19: '4400', revenue7: '4300', revenue0: '4200' },
};
const DEFAULT_DATEV = { chart: 'SKR03', transit: '', revenue19: '', revenue7: '', revenue0: '', sellers: {} };
// Die 14 Hauptallergene nach LMIV (Anhang II)
const ALLERGENS = [
  ['gluten', 'Glutenhaltiges Getreide'], ['crustaceans', 'Krebstiere'], ['eggs', 'Eier'], ['fish', 'Fisch'],
  ['peanuts', 'Erdnüsse'], ['soy', 'Soja'], ['milk', 'Milch (Laktose)'], ['nuts', 'Schalenfrüchte'],
  ['celery', 'Sellerie'], ['mustard', 'Senf'], ['sesame', 'Sesam'], ['sulphites', 'Schwefeldioxid/Sulfite'],
  ['lupin', 'Lupinen'], ['molluscs', 'Weichtiere'],
].map(([id, name]) => ({ id, name }));
const ALLERGEN_IDS = ALLERGENS.map((a) => a.id);

// Datenschutz: Aufbewahrungsfrist und Hinweis für Gäste. Nach Ablauf der Frist (ab Schließen der
// Veranstaltung) entfernt der Server Rufnamen, Browser-Kennung und Mitgliederbezug; Zählungen bleiben.
const DEFAULT_RETENTION_DAYS = 30;
const DEFAULT_PRIVACY_TEXT = 'Für deine Bestellung speichern wir die Bestellnummer, den gewählten Drink, die Uhrzeit und, wenn du ihn angibst, deinen Rufnamen. Am Handy merkt sich dein Browser eine zufällige Kennung, damit du den Status deiner Bestellung siehst. Mit einem persönlichen Code verknüpfen wir die Bestellung mit deinem Eintrag in der Mitgliederliste. Rufnamen, Kennungen und diese Verknüpfung löschen wir spätestens {tage} Tage nach Ende der Veranstaltung. Für die Auswertung bleiben nur Zählungen ohne Personenbezug. Es gibt keine Cookies für Gäste und keine Weitergabe an Dritte. Verantwortlich: {gastgeber}.';

function privacySettings(event) {
  const p = (event.settings && event.settings.privacy) || {};
  const days = Math.floor(Number(p.retentionDays));
  return { retentionDays: Number.isFinite(days) && days >= 1 ? Math.min(days, 365) : DEFAULT_RETENTION_DAYS, text: String(p.text || '') };
}

function privacyText(event) {
  const p = privacySettings(event);
  const host = (event.settings && event.settings.hostLabel) || (event.organizations || []).map((o) => o.name).filter(Boolean).join(' & ') || 'die Gastgeber am Stand';
  return fillTemplate(p.text.trim() || DEFAULT_PRIVACY_TEXT, { tage: String(p.retentionDays), gastgeber: host }).replace(/\.\.(\s|$)/g, '.$1'); // „e.V..“ vermeiden
}

// Zeitpunkt, ab dem personenbezogene Daten gelöscht werden (null = Veranstaltung noch nicht geschlossen).
function purgeDueAt(event) {
  if (event.status !== 'closed' || !event.closedAt) return null;
  return new Date(Date.parse(event.closedAt) + privacySettings(event).retentionDays * 86400000).toISOString();
}

// Entfernt Personenbezug aus einer Bestellung. Liefert true, wenn sich etwas geändert hat.
function purgeOrderPersonalData(order) {
  let changed = false;
  const set = (k, v) => { if (order[k] !== undefined && order[k] !== v && !(order[k] == null && v == null)) { order[k] = v; changed = true; } };
  set('callName', '');
  set('clientId', null);
  set('memberId', null);
  set('memberName', null);
  set('idempotencyKey', null);
  if (changed) order.personalDataPurgedAt = nowIso();
  return changed;
}

// Grundentscheidungen pro Veranstaltung (Admin → Grunddaten, ganz oben). Ausgeschaltete Bereiche
// behalten ihre Daten, wirken aber nicht und sind in der Oberfläche ausgeblendet.
// donation nutzt den vorhandenen Schalter settings.donation.enabled.
const FEATURE_KEYS = ['paid', 'groups', 'stations', 'cocktailberry', 'machine', 'discounts', 'feedback'];
function features(event) {
  const s = (event && event.settings) || {};
  const f = s.features || {};
  return { paid: !!f.paid, groups: !!f.groups, stations: !!f.stations, cocktailberry: !!f.cocktailberry, machine: !!f.machine, discounts: !!f.discounts && !!f.paid && !!f.groups, feedback: !!f.feedback, donation: !!(s.donation && s.donation.enabled) };
}

// Ältere Veranstaltungen ohne settings.features: aus dem bisherigen Stand ableiten, damit nichts verschwindet.
function migrateFeatures(event) {
  const s = event.settings || (event.settings = {});
  if (s.features && typeof s.features === 'object') return false;
  const items = event.drinks || [];
  s.features = {
    paid: items.some((d) => Number.isInteger(d.priceCents) && d.priceCents > 0) || !!(s.payment && s.payment.mode && s.payment.mode !== 'none'),
    groups: Array.isArray(s.priorityGroups) && s.priorityGroups.length > 0,
    stations: Array.isArray(s.stations) && s.stations.length > 1,
    cocktailberry: (event.drinks || []).some((d) => d.recipe && Array.isArray(d.recipe.items) && d.recipe.items.length > 0),
    machine: false,
    discounts: false,
    feedback: false,
  };
  return true;
}

// Ein Artikel ist nur kostenpflichtig, wenn er einen Preis hat und die Veranstaltung bezahlte Artikel erlaubt.
const isPaidItem = (item, event) => Number.isInteger(item && item.priceCents) && item.priceCents > 0 && (!event || features(event).paid);

// Pfand je Stück (Cent), nur mit eingeschalteten kostenpflichtigen Artikeln. Pfand gibt es auch auf
// gesponserte Drinks (Becherpfand); die Bestellung ist dann kostenpflichtig, der Drink bleibt kostenlos.
const depositOf = (item, event) => (Number.isInteger(item && item.depositCents) && item.depositCents > 0 && (!event || features(event).paid) ? item.depositCents : 0);
// Kostet der Artikel etwas (Preis oder Pfand)? Dann braucht er einen Verkäufer.
const hasCharge = (item, event) => isPaidItem(item, event) || depositOf(item, event) > 0;
// Steuersatz für Pfand: wie der Artikel (Pfand teilt das Schicksal der Hauptleistung), sonst der übliche Satz der Art.
const depositVatRate = (item) => (item.vatRate == null || item.vatRate === '' ? ITEM_KIND_INFO[kindOf(item)].vatRate : Number(item.vatRate));

// Gruppe wirkt nur, wenn sie aktiv ist und bevorzugte Gruppen eingeschaltet sind.
const groupOn = (event, g) => !!(g && g.active) && features(event).groups;

function paymentSettings(event, { raw = false } = {}) {
  const p = { ...DEFAULT_PAYMENT, ...((event.settings && event.settings.payment) || {}) };
  if (!PAYMENT_MODES.includes(p.mode)) p.mode = 'none';
  if (!raw && !features(event).paid) p.mode = 'none';
  if (!PAYMENT_TIMINGS.includes(p.timing)) p.timing = 'at_pickup';
  p.readers = Array.isArray(p.readers) ? p.readers : [];
  p.depositDonation = !!p.depositDonation;
  p.online = !!p.online && p.mode === 'sumup_cloud';
  return p;
}

function stations(event, { raw = false } = {}) {
  const list = event.settings && Array.isArray(event.settings.stations) && event.settings.stations.length ? event.settings.stations : DEFAULT_STATIONS;
  // Ohne „mehrere Stationen“ läuft alles über die erste Station.
  return (raw || features(event).stations ? list : list.slice(0, 1)).map((st) => ({ id: st.id, name: st.name }));
}

// Station eines Artikels; ohne mehrere Stationen immer die erste.
function itemStation(event, item) {
  const list = stations(event);
  return list.some((x) => x.id === item.stationId) ? item.stationId : list[0].id;
}

function formatPrice(cents, currency = 'EUR') {
  return new Intl.NumberFormat('de-DE', { style: 'currency', currency }).format((cents || 0) / 100);
}

// Altes Format (price in Euro, station als Freitext) auf priceCents/stationId umstellen.
function migrateItems(event) {
  let changed = false;
  const s = event.settings || (event.settings = {});
  if (!Array.isArray(s.stations) || !s.stations.length) {
    const names = [...new Set((event.drinks || []).map((d) => d.stationId || d.station || 'bar'))];
    s.stations = names.map((n) => (n === 'bar' ? { id: 'bar', name: 'Bar' } : { id: slugify(n) || newId('stn'), name: n }));
    changed = true;
  }
  if (!s.payment) { s.payment = { ...DEFAULT_PAYMENT }; changed = true; }
  if (!s.currency) { s.currency = 'EUR'; changed = true; }
  if (s.maxItemsPerOrder == null) { s.maxItemsPerOrder = 1; changed = true; }
  if (s.maxDrinksPerOrder == null) { s.maxDrinksPerOrder = 1; changed = true; }
  // Alter Standard-Abholhinweis sprach nur vom Drink; unverändert übernommene Texte auf den neutralen umstellen.
  if (s.texts && s.texts.pickupHint === OLD_PICKUP_HINT) { s.texts.pickupHint = DEFAULT_TEXTS.pickupHint; changed = true; }
  // „Dein {drink}“ passt nicht zu jedem Namen („Dein Grüne Brause“): alten Standard ohne Artikel übernehmen
  if (s.texts && s.texts.confirmSponsorLine === OLD_CONFIRM_SPONSOR_LINE) { s.texts.confirmSponsorLine = DEFAULT_TEXTS.confirmSponsorLine; changed = true; }
  if (s.texts) for (const k of ['menuSponsorLineSnack', 'confirmSponsorLineSnack']) if (s.texts[k] == null) { s.texts[k] = DEFAULT_TEXTS[k]; changed = true; }
  for (const d of event.drinks || []) {
    if (!('priceCents' in d)) {
      d.priceCents = typeof d.price === 'number' && d.price > 0 ? Math.round(d.price * 100) : null;
      delete d.price;
      changed = true;
    }
    if (!('stationId' in d)) {
      const n = d.station || 'bar';
      d.stationId = (s.stations.find((x) => x.id === n || x.name === n) || s.stations[0]).id;
      delete d.station;
      changed = true;
    }
    for (const [k, v] of [['vatRate', null], ['sellerOrgId', null], ['maxPerOrder', null], ['initialStock', null], ['allergenCodes', []], ['additiveCodes', []], ['depositCents', null], ['barcode', ''], ['catalogId', null], ['catalogRev', null], ['costCents', null], ['discountable', true]]) {
      if (!(k in d)) { d[k] = v; changed = true; }
    }
  }
  return changed;
}

// Bestellstatus aus den Positionen ableiten (für Bestellungen über mehrere Stationen):
// erst abgeholt, wenn alles abgeholt ist; abholbereit, wenn alles mindestens bereit ist.
function deriveOrderStatus(lines) {
  const st = lines.map((l) => l.status).filter((x) => x && x !== 'cancelled');
  if (!st.length) return 'cancelled';
  if (st.every((x) => x === 'picked_up')) return 'picked_up';
  if (st.every((x) => x === 'ready' || x === 'picked_up')) return 'ready';
  if (st.some((x) => x !== 'new')) return 'in_progress';
  return 'new';
}

// Ablauf an der Bar: Anzahl der Tipps pro Bestellung
const WORKFLOWS = ['full', 'simple', 'direct'];

// Alte Einstellungen (settings.members, settings.guestGroups) in Gruppen umwandeln.
function legacyGroups(settings) {
  const out = [];
  const m = settings.members;
  if (m) {
    out.push({
      ...GROUP_DEFAULTS,
      id: newId('pg'),
      active: !!m.enabled,
      name: m.label && m.label !== 'Mitglied' ? m.label : 'Mitglieder',
      label: m.label || 'Mitglied',
      numberPrefix: m.numberPrefix || 'M',
      drinksPerOrder: m.drinksPerOrder || 1,
      maxDrinksPerEvent: m.maxDrinksPerEvent || null,
      allowWhenPaused: !!m.allowWhenPaused,
      confirmedOnly: !!m.confirmedOnly,
      welcomeText: m.welcomeText || GROUP_DEFAULTS.welcomeText,
      legacy: 'members',
    });
  }
  const gg = settings.guestGroups;
  for (const g of (gg && Array.isArray(gg.groups) ? gg.groups : [])) {
    out.push({
      ...GROUP_DEFAULTS,
      id: g.id && /^grp_/.test(g.id) ? g.id.replace(/^grp_/, 'pg_') : newId('pg'),
      active: g.active !== false,
      name: g.name || '',
      label: gg.label || 'Ehrengast',
      access: 'link',
      code: g.code || '',
      window: 'time',
      from: g.from || '',
      until: g.until || '',
      exclusive: !!g.exclusive,
      numberPrefix: gg.numberPrefix || 'E',
      allowWhenPaused: !!(m && m.allowWhenPaused),
      welcomeText: gg.welcomeText || GROUP_LINK_WELCOME,
    });
  }
  return out;
}

// Wandelt eine Veranstaltung im alten Format um (einmalig beim Start und beim Import).
// Gibt true zurück, wenn sich etwas geändert hat.
function migratePriorityGroups(event) {
  const s = event.settings || (event.settings = {});
  if (Array.isArray(s.priorityGroups)) return false;
  s.priorityGroups = legacyGroups(s);
  const c = event.counters || (event.counters = {});
  for (const g of s.priorityGroups) {
    const key = `prio_${g.numberPrefix}`;
    const old = g.legacy === 'members' ? c.nextMemberSeq : g.access === 'link' ? c.nextGroupSeq : null;
    if (old && !c[key]) c[key] = old;
    delete g.legacy;
  }
  delete s.members;
  delete s.guestGroups;
  return true;
}

function normalizeGroup(g) {
  const out = { ...GROUP_DEFAULTS, ...(g || {}) };
  out.organizations = Array.isArray(out.organizations) ? out.organizations : [];
  return out;
}

function priorityGroups(event) {
  const list = event.settings && Array.isArray(event.settings.priorityGroups) ? event.settings.priorityGroups : legacyGroups((event.settings) || {});
  return list.map(normalizeGroup);
}

// Zeitangaben sind Ortszeit des Laptops ('YYYY-MM-DDTHH:MM', wie <input type="datetime-local">).
function parseLocalDateTime(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(String(v || ''));
  if (!m) return NaN;
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime();
}

function windowState(from, until, now = Date.now()) {
  const a = parseLocalDateTime(from);
  const b = parseLocalDateTime(until);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return 'invalid';
  if (now < a) return 'before';
  if (now >= b) return 'after';
  return 'active';
}

function groupState(g, now = Date.now()) {
  return g.window === 'time' ? windowState(g.from, g.until, now) : 'active';
}

const sameOrgName = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

// Gruppen mit persönlichem Zugang, zu denen eine Person passt (Organisation, Zusage).
function groupsForPerson(event, person) {
  return priorityGroups(event).filter((g) => groupOn(event, g) && g.access === 'personal'
    && (!g.organizations.length || g.organizations.some((o) => sameOrgName(o, person.organization)))
    && (!g.confirmedOnly || !person.id || !!(person.rsvp && person.rsvp[event.id] === 'confirmed')));
}

// Aus mehreren passenden Gruppen die gerade gültige wählen, sonst die nächste.
function pickGroup(groups, now = Date.now()) {
  const rank = { active: 0, before: 1, after: 2, invalid: 3 };
  return [...groups].sort((a, b) => rank[groupState(a, now)] - rank[groupState(b, now)] || (parseLocalDateTime(a.from) || 0) - (parseLocalDateTime(b.from) || 0))[0] || null;
}

function findLinkGroup(event, code) {
  const a = Buffer.from(normalizeMemberCode(code));
  if (a.length < 6) return null;
  let hit = null;
  for (const g of priorityGroups(event)) {
    if (g.access !== 'link' || !g.code) continue;
    const b = Buffer.from(normalizeMemberCode(g.code));
    if (b.length === a.length && crypto.timingSafeEqual(a, b) && groupOn(event, g)) hit = g;
  }
  return hit;
}

const GROUP_LINK_WELCOME = 'Während eures Treffens bestellt ihr bequem am Handy und werdet an der Bar bevorzugt.';
const GROUP_LINK_WELCOME_EVENT = 'Schön, dass ihr da seid! Ihr bestellt bequem am Handy und werdet an der Bar bevorzugt.';

// Für Gäste sichtbare Angaben einer Gruppe (ohne Code).
// ---------------------------------------------------------------------------
// Rabatte für bevorzugte Gruppen (Etappe 2 des Katalog-Konzepts). Der Server rechnet beim Anlegen der
// Bestellung je Position und vor der Steuer; der rabattierte Preis wird als unitPriceCents eingefroren,
// listPriceCents und discountCents stehen daneben. Nie auf Pfand, nie auf kostenlose Artikel.
const discountPercentOf = (g) => { const n = Number(g && g.discountPercent); return Number.isFinite(n) && n > 0 ? Math.min(100, Math.round(n * 10) / 10) : 0; };

function discountFor(event, group, item) {
  if (!group || !item || !features(event).discounts || !groupOn(event, group)) return null;
  const percent = discountPercentOf(group);
  if (!percent || !isPaidItem(item, event) || item.discountable === false) return null;
  const kinds = Array.isArray(group.discountKinds) ? group.discountKinds : [];
  const sellers = Array.isArray(group.discountSellerOrgIds) ? group.discountSellerOrgIds : [];
  if (kinds.length && !kinds.includes(kindOf(item))) return null;
  if (sellers.length && !sellers.includes(item.sellerOrgId)) return null;
  const cents = Math.min(item.priceCents, Math.round((item.priceCents * percent) / 100));
  return { percent, cents, label: `−${String(percent).replace('.', ',')} % ${group.label || group.name || 'Rabatt'}`.trim() };
}

// Für Gäste: Rabatt der Gruppe mit den Artikeln, für die er gilt (Anzeige am Handy).
function groupDiscountInfo(event, group) {
  if (!group || !features(event).discounts || !discountPercentOf(group)) return null;
  const items = {};
  for (const d of event.drinks || []) {
    const x = discountFor(event, group, d);
    if (x) items[d.id] = d.priceCents - x.cents;
  }
  return Object.keys(items).length ? { percent: discountPercentOf(group), label: `−${String(discountPercentOf(group)).replace('.', ',')} % ${group.label || ''}`.trim(), prices: items } : null;
}

function publicGroupInfo(g, now = Date.now()) {
  const iso = (v) => (Number.isFinite(parseLocalDateTime(v)) ? new Date(parseLocalDateTime(v)).toISOString() : null);
  return {
    id: g.id,
    name: g.name,
    label: g.label,
    access: g.access,
    // Vorlage „Während eures Treffens …“ passt nur zu einem Zeitfenster
    welcomeText: g.welcomeText === GROUP_LINK_WELCOME && g.window !== 'time' ? GROUP_LINK_WELCOME_EVENT : g.welcomeText,
    state: groupState(g, now),
    from: g.window === 'time' ? iso(g.from) : null,
    until: g.window === 'time' ? iso(g.until) : null,
    drinksPerOrder: Math.max(1, Math.min(4, Number(g.drinksPerOrder) || 1)),
    allowWhenPaused: !!g.allowWhenPaused,
  };
}

// Exklusive Zeitfenster: eigene Fenster plus Gruppen mit „exclusive“. In diesen Fenstern
// bestellen am iPad und am Handy nur Mitglieder und Ehrengäste mit gültigem Fenster.
function exclusiveWindows(event) {
  const s = event.settings || {};
  const own = (Array.isArray(s.exclusiveWindows) ? s.exclusiveWindows : []).map((w) => ({ id: w.id, from: w.from, until: w.until, label: w.label || '' }));
  const fromGroups = priorityGroups(event).filter((g) => groupOn(event, g) && g.window === 'time' && g.exclusive).map((g) => ({ id: g.id, from: g.from, until: g.until, label: g.name }));
  return [...own, ...fromGroups]
    .map((w) => ({ ...w, fromMs: parseLocalDateTime(w.from), untilMs: parseLocalDateTime(w.until) }))
    .filter((w) => Number.isFinite(w.fromMs) && Number.isFinite(w.untilMs) && w.untilMs > w.fromMs)
    .sort((a, b) => a.fromMs - b.fromMs);
}

// Liefert das gerade laufende exklusive Fenster. Überlappende Fenster werden zusammengefasst,
// damit „bis“ die Zeit ist, ab der wieder alle bestellen dürfen.
function activeExclusiveWindow(event, now = Date.now()) {
  const list = exclusiveWindows(event);
  const cur = list.find((w) => now >= w.fromMs && now < w.untilMs);
  if (!cur) return null;
  let until = cur.untilMs;
  for (let changed = true; changed;) {
    changed = false;
    for (const w of list) if (w.fromMs <= until && w.untilMs > until) { until = w.untilMs; changed = true; }
  }
  return { fromMs: cur.fromMs, untilMs: until, label: cur.label };
}

function hhmm(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function exclusiveMessage(event, win) {
  const texts = { ...DEFAULT_TEXTS, ...((event.settings && event.settings.texts) || {}) };
  return fillTemplate(texts.exclusiveMessage || DEFAULT_TEXTS.exclusiveMessage, { von: hhmm(win.fromMs), bis: hhmm(win.untilMs) });
}

// Öffentliche Sicht auf die Fenster (für iPad, Handy und Monitor). Die Geräte rechnen mit
// der Serverzeit, damit eine falsch gestellte iPad-Uhr nichts verschiebt.
function publicExclusiveWindows(event) {
  const merged = [];
  for (const w of exclusiveWindows(event)) {
    const last = merged[merged.length - 1];
    if (last && w.fromMs <= last.untilMs) last.untilMs = Math.max(last.untilMs, w.untilMs);
    else merged.push({ fromMs: w.fromMs, untilMs: w.untilMs });
  }
  return merged.map((w) => ({ from: new Date(w.fromMs).toISOString(), until: new Date(w.untilMs).toISOString(), message: exclusiveMessage(event, w) }));
}

// Einfacher CSV-Leser (RFC 4180, Trennzeichen ; oder , automatisch, BOM wird ignoriert).
function parseCsv(text) {
  const src = String(text || '').replace(/^\ufeff/, '');
  const firstLine = src.split(/\r?\n/)[0] || '';
  const sep = (firstLine.match(/;/g) || []).length >= (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

function generateMemberCode() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 8; i++) out += alphabet[crypto.randomInt(alphabet.length)];
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}

function normalizeMemberCode(c) {
  return String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

// Sucht das aktive Mitglied zu einem Code (Vergleich in konstanter Zeit je Eintrag).
function findMemberByCode(members, code) {
  const a = Buffer.from(normalizeMemberCode(code));
  if (a.length < 6) return null;
  let hit = null;
  for (const m of members || []) {
    const b = Buffer.from(normalizeMemberCode(m.code));
    if (b.length === a.length && crypto.timingSafeEqual(a, b) && m.active !== false) hit = m;
  }
  return hit;
}

function firstName(name) {
  return String(name || '').trim().split(/\s+/)[0] || '';
}

// Freiwillige Spende nach der Bestellung. Die App wickelt keine Zahlung ab: Sie zeigt nur
// GiroCode (EPC-QR für eine SEPA-Überweisung), PayPal- oder SumUp-Links an.
const DONATION_TYPES = ['girocode', 'paypal', 'sumup'];
const DEFAULT_DONATION = {
  enabled: false,
  headline: 'Magst du die Vereinsarbeit unterstützen?',
  text: 'Dein Drink ist und bleibt kostenlos. Wenn du magst, freuen wir uns über eine Spende, ganz freiwillig.',
  options: [],
  monitorOptionId: null,
  monitorText: 'Unterstütze die Vereinsarbeit: QR-Code scannen und spenden. Ganz freiwillig, der Drink bleibt kostenlos.',
  // Text nach einer Bestellung mit Preis oder Pfand: dort stimmt „bleibt kostenlos“ nicht.
  paidText: 'Danke für deinen Einkauf! Wenn du magst, freuen wir uns zusätzlich über eine Spende für die Vereinsarbeit, ganz freiwillig.',
};
// Abholmonitor, wenn es auch Artikel mit Preis gibt und der Standardtext (mit „kostenlos“) eingestellt ist
const MONITOR_DONATION_TEXT_PAID = 'Unterstütze die Vereinsarbeit: QR-Code scannen und spenden. Ganz freiwillig.';

// Adresse der Gäste-Bestellseite: http(s)://host[:port]/m oder …/e/<kurzname>/m (Schrägstrich am Ende erlaubt)
function guestPageUrlOk(value) {
  try {
    const u = new URL(String(value));
    return /^https?:$/.test(u.protocol) && /^(\/e\/[a-z0-9-]{1,60})?\/m\/?$/.test(u.pathname);
  } catch { return false; }
}

function donationSettings(event) {
  const d = { ...DEFAULT_DONATION, ...((event.settings && event.settings.donation) || {}) };
  d.options = Array.isArray(d.options) ? d.options : [];
  return d;
}

function normalizeIban(s) {
  return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function isValidIban(s) {
  const iban = normalizeIban(s);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return false;
  if (iban.startsWith('DE') && iban.length !== 22) return false;
  const moved = iban.slice(4) + iban.slice(0, 4);
  let rest = 0;
  for (const ch of moved) {
    const v = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const digit of v) rest = (rest * 10 + Number(digit)) % 97;
  }
  return rest === 1;
}

function formatIban(s) {
  return normalizeIban(s).replace(/(.{4})/g, '$1 ').trim();
}

const BIC_RE = /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/;

// EPC069-12 „Quick Response Code“, Version 002 (BIC optional), Zeichensatz UTF-8.
function epcPayload(opt) {
  const amount = Number(opt.amount);
  const lines = [
    'BCD', '002', '1', 'SCT',
    String(opt.bic || '').toUpperCase().replace(/\s/g, ''),
    String(opt.recipient || '').trim().slice(0, 70),
    normalizeIban(opt.iban),
    amount > 0 ? `EUR${amount.toFixed(2)}` : '',
    '', // Purpose-Code
    '', // strukturierte Referenz
    String(opt.purpose || '').replace(/\s+/g, ' ').trim().slice(0, 140),
  ];
  return lines.join('\n');
}

function donationOptionIssues(o, i) {
  const out = [];
  const where = `Spende, Möglichkeit ${i + 1}${o.label ? ` „${o.label}“` : ''}`;
  const p = `settings.donation.options.#${o.id}`;
  if (!DONATION_TYPES.includes(o.type)) { out.push(issue(`${p}.type`, `${where}: unbekannte Art.`)); return out; }
  if (!String(o.label || '').trim()) out.push(issue(`${p}.label`, `${where}: Bitte eine Beschriftung eingeben.`));
  if (o.type === 'girocode') {
    if (!String(o.recipient || '').trim()) out.push(issue(`${p}.recipient`, `${where}: Empfänger fehlt.`));
    else if (String(o.recipient).trim().length > 70) out.push(issue(`${p}.recipient`, `${where}: Empfänger darf höchstens 70 Zeichen haben.`));
    if (!isValidIban(o.iban)) out.push(issue(`${p}.iban`, `${where}: Die IBAN ist ungültig (Prüfziffer oder Länge).`));
    if (o.bic && !BIC_RE.test(String(o.bic).toUpperCase().replace(/\s/g, ''))) out.push(issue(`${p}.bic`, `${where}: Die BIC ist ungültig. Sie kann auch leer bleiben.`));
    if (String(o.purpose || '').length > 140) out.push(issue(`${p}.purpose`, `${where}: Verwendungszweck höchstens 140 Zeichen.`));
    if (o.amount != null && o.amount !== '' && !(Number(o.amount) >= 0.01 && Number(o.amount) <= 999999999.99)) out.push(issue(`${p}.amount`, `${where}: Betrag muss leer oder größer als 0 sein.`));
  } else {
    let u = null;
    try { u = new URL(o.url); } catch { /* unten */ }
    if (!u || u.protocol !== 'https:') out.push(issue(`${p}.url`, `${where}: Bitte einen vollständigen https-Link eintragen.`));
    else if (o.type === 'paypal' && !/(^|\.)paypal\.(com|me)$/i.test(u.hostname)) out.push(issue(`${p}.url`, `${where}: Der Link zeigt nicht auf paypal.com oder paypal.me. Bitte prüfen.`, 'warning'));
    else if (o.type === 'sumup' && !/(^|\.)sumup\.[a-z.]+$/i.test(u.hostname)) out.push(issue(`${p}.url`, `${where}: Der Link zeigt nicht auf eine SumUp-Adresse. Bitte prüfen.`, 'warning'));
  }
  return out;
}

function usableDonationOptions(event) {
  const d = donationSettings(event);
  return d.options.filter((o, i) => o.active !== false && !donationOptionIssues(o, i).some((x) => x.severity === 'error'));
}

function publicDonation(event) {
  const d = donationSettings(event);
  if (!d.enabled) return { enabled: false, options: [] };
  const orgName = (id) => ((event.organizations || []).find((o) => o.id === id) || {}).name || '';
  const options = usableDonationOptions(event).map((o) => (o.type === 'girocode'
    ? { id: o.id, type: o.type, label: o.label, orgName: orgName(o.orgId), qrData: epcPayload(o), recipient: String(o.recipient).trim(), iban: formatIban(o.iban), bic: String(o.bic || '').toUpperCase().replace(/\s/g, ''), purpose: o.purpose || '', amount: Number(o.amount) > 0 ? Number(o.amount) : null }
    : { id: o.id, type: o.type, label: o.label, orgName: orgName(o.orgId), url: o.url, qrData: o.url }));
  return { enabled: options.length > 0, headline: d.headline, text: d.text, paidText: d.paidText || d.text, options };
}

function monitorDonation(event) {
  const pub = publicDonation(event);
  const d = donationSettings(event);
  if (!pub.enabled || !d.monitorOptionId) return null;
  const o = pub.options.find((x) => x.id === d.monitorOptionId);
  const anyPaid = (event.drinks || []).some((x) => x.status === 'published' && (isPaidItem(x, event) || depositOf(x, event) > 0));
  const text = anyPaid && d.monitorText === DEFAULT_DONATION.monitorText ? MONITOR_DONATION_TEXT_PAID : d.monitorText;
  return o ? { label: o.label, qrData: o.qrData, text } : null;
}

function luminance(hex) {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
}

function contrast(a, b) {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

/** Lesbare Schriftfarbe (schwarz/weiß) auf einer Hintergrundfarbe. */
function readableOn(hex) {
  // Sehr große Ziffern: Kontrast 3:1 reicht (WCAG für große Schrift); Weiß bevorzugt.
  return contrast(hex, '#ffffff') >= 3 ? '#ffffff' : '#000000';
}

function monitorSettings(event) {
  const m = { ...DEFAULT_MONITOR, ...((event.settings && event.settings.monitor) || {}) };
  for (const k of ['bgColor', 'textColor', 'readyColor', 'highlightColor']) if (!HEX.test(m[k] || '')) m[k] = DEFAULT_MONITOR[k];
  m.headerImageHeight = Math.min(40, Math.max(5, Number(m.headerImageHeight) || DEFAULT_MONITOR.headerImageHeight));
  m.readyTextColor = readableOn(m.readyColor);
  return m;
}

function newId(prefix) {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function nowIso() {
  return new Date().toISOString();
}

function slugify(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'event';
}

// Eindeutiger Kurzname: „messe“, „messe-2“, „messe-3“ …
// Kurzname wurde automatisch aus diesem Namen gebildet (ggf. mit Zähler „-2“, „-3“ …)?
function slugFromName(slug, name) {
  const base = slugify(name);
  if (!base || !slug) return false;
  return slug === base || (slug.startsWith(`${base}-`) && /^\d+$/.test(slug.slice(base.length + 1)));
}

function uniqueSlug(base, taken) {
  const b = slugify(base);
  const set = taken instanceof Set ? taken : new Set(taken || []);
  if (!set.has(b)) return b;
  for (let n = 2; ; n++) if (!set.has(`${b}-${n}`)) return `${b}-${n}`;
}

function emptyEvent(name) {
  const createdAt = nowIso();
  return {
    id: newId('evt'),
    name: name || 'Neue Veranstaltung',
    slug: slugify(name),
    status: 'draft', // draft | open | closed
    createdAt,
    updatedAt: createdAt,
    openedAt: null,
    closedAt: null,
    duplicatedFrom: null,
    settings: {
      orderPrefix: 'A',
      acceptingOrders: true,
      kioskResetSeconds: 45,
      idleResetSeconds: 120,
      mobileOrdering: false,
      mobileMaxActiveOrders: 1,
      trackOnPhone: true, // iPad-Bestätigung zeigt QR-Code „Bestellung am Handy verfolgen“
      workflow: 'simple', // Standard seit 1.24.1 (Max 2026-12-16). full = Übernehmen, Abholbereit, Ausgegeben | simple = Fertig, Ausgegeben | direct = nur Ausgegeben
      monitorShowNames: false,
      monitorReadyMinutes: 10,
      monitor: { ...DEFAULT_MONITOR },
      priorityGroups: [],
      features: { paid: false, groups: false, stations: false, cocktailberry: false, machine: false, discounts: false, feedback: false }, // Grundentscheidungen, siehe features()
      machine: { ...M.DEFAULT_MACHINE, sizes: M.DEFAULT_MACHINE.sizes.map((x) => ({ ...x })), strengths: M.DEFAULT_MACHINE.strengths.map((x) => ({ ...x })) }, // Cocktailmaschine, siehe server/machine.js
      stations: DEFAULT_STATIONS.map((x) => ({ ...x })),
      currency: 'EUR',
      maxItemsPerOrder: 1, // Artikel je normaler Bestellung (Gruppen: drinksPerOrder)
      maxDrinksPerOrder: 1, // davon Getränke je normaler Bestellung (Rest: Snacks)
      payment: { ...DEFAULT_PAYMENT, readers: [] },
      datev: { ...DEFAULT_DATEV, sellers: {} }, // DATEV-Export, siehe datevSettings()
      privacy: { retentionDays: DEFAULT_RETENTION_DAYS, text: '' }, // leer = Standardtext DEFAULT_PRIVACY_TEXT
      exclusiveWindows: [],
      donation: { ...DEFAULT_DONATION, options: [] },
      hostLabel: '',
      zugangOrt: '', // Ort für die Zugangsdaten der Terminal-Hilfe (leer = alle zeigen), siehe /api/admin/zugaenge
      texts: { ...DEFAULT_TEXTS },
      intro: { type: 'none', title: '', text: '', mediaUrl: '', posterUrl: '', captionsUrl: '', orgIds: [] },
      guestAccess: { localUrl: '', publicUrl: '', wifiSsid: '', wifiPassword: '', wifiSecurity: 'WPA' },
    },
    organizations: [],
    sponsorRule: { mode: null, singleOrgId: null, jointOrgIds: [] },
    categories: [
      { id: newId('cat'), name: 'Cocktail' },
      { id: newId('cat'), name: 'Longdrink' },
      { id: newId('cat'), name: 'Alkoholfrei' },
    ],
    drinks: [],
    offers: [],
    ingredientStock: [], // Bestand pro Zutat (Lager, angebrochen, Maschine), siehe server/machine.js
    warenkorb: null, // Warenkorb aus dem Paket der Planung mit gezählten Resten (server/warenkorb.js)
    planImports: [], // importierte Veranstaltungspakete der Planung (server/uebernahme.js), nur im Entwurf
    counters: { nextOrderSeq: 1 },
  };
}

function emptyDrink() {
  return {
    id: newId('drk'),
    name: '',
    categoryId: null,
    shortDescription: '',
    ingredients: [],
    allergens: '',
    alcoholFree: false,
    alcoholNote: '',
    imageUrl: '',
    story: '',
    recipe: { amounts: '', steps: '', garnish: '', glass: '', items: [] }, // items: [{ name, amountMl, alcohol, hand }] (CocktailBerry)
    viaMachine: true, // bei eingeschalteter Maschine von der Maschine gemixt (wenn Zutaten mit Mengen da sind)
    status: 'hidden',
    soldOut: false,
    sponsorOrgIds: [],
    // Erweiterbarkeit (Snacks, Stationen, Bestand, spätere Bezahlung):
    kind: 'drink', // drink | snack | food (Speise) | merch (Fanartikel), siehe ITEM_KIND_INFO
    stationId: 'bar', // welche Station bereitet den Artikel zu (settings.stations)
    stock: null, // null = unbegrenzt, Zahl = Restbestand; bei 0 automatisch ausverkauft
    initialStock: null, // Startbestand für neue Veranstaltungen (Duplizieren)
    priceCents: null, // null = kostenlos; Ganzzahl in Cent = kostenpflichtig (Bezahlung vorbereitet)
    volume: '', // Menge für die Preisangabe, z. B. „0,3 l“ oder „1 Stück“
    vatRate: null, // z. B. 19 oder 7
    sellerOrgId: null, // Verkäufer (ein SumUp-Konto gehört genau einem Händler), Pflicht bei Preis
    maxPerOrder: null, // höchstens so viele je Bestellung
    allergenCodes: [], // 14 Hauptallergene nach LMIV, zusätzlich zum Freitext
    additiveCodes: [], // Zusatzstoff-Hinweise für Gäste (z. B. chininhaltig, mit Farbstoff), vertrag/paket.js ZUSATZSTOFFE
    depositCents: null, // Pfand je Stück in Cent (z. B. Becher), null = kein Pfand
    barcode: '', // Artikelcode für den Barcode-Scanner an der Theke (z. B. EAN)
    // Aus der Planung (Veranstaltungspaket, server/uebernahme.js): Herkunft und Wareneinsatz, nie für Gäste sichtbar
    catalogId: null, // Rezept in der Planung, aus dem der Artikel stammt
    catalogRev: null, // Stand des Rezepts bei der letzten Übernahme
    costCents: null, // Wareneinsatz je Stück in Cent (aus der Übernahme oder von Hand), null = unbekannt
    discountable: true, // Gruppenrabatte gelten für diesen Artikel (nur mit Grundentscheidung „Rabatte“)
  };
}

function emptyOrganization() {
  return { id: newId('org'), name: '', shortName: '', logoUrl: '', description: '', website: '', address: '', taxId: '' };
}

function emptyOffer() {
  return { id: newId('off'), orgId: null, label: '', description: '', url: '', active: true };
}

// ---------------------------------------------------------------------------
// Sponsoring

/**
 * Zentrale Funktion: effektive Sponsoren eines Drinks aus der gewählten Regel.
 * Gibt immer eine (evtl. leere) Liste von Organisationsobjekten in Anzeigereihenfolge zurück.
 * Kein stiller Standardwert: unvollständige Regeln führen zu einer leeren Liste.
 */
function resolveSponsors(event, drink) {
  const rule = event.sponsorRule || {};
  const orgsById = new Map((event.organizations || []).map((o) => [o.id, o]));
  let ids = [];
  if (rule.mode === 'single') ids = rule.singleOrgId ? [rule.singleOrgId] : [];
  else if (rule.mode === 'joint') ids = rule.jointOrgIds || [];
  else if (rule.mode === 'perDrink') ids = (drink && drink.sponsorOrgIds) || [];
  // Bezahlte Artikel sind nur gesponsert, wenn ihnen im Modus „pro Drink“ ausdrücklich Sponsoren zugeordnet sind.
  if (isPaidItem(drink, event) && rule.mode !== 'perDrink') ids = [];
  const seen = new Set();
  const out = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    const org = orgsById.get(id);
    if (org) out.push(org);
  }
  return out;
}

function joinNames(names) {
  if (names.length === 0) return '';
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(', ')} und ${names[names.length - 1]}`;
}

function fillTemplate(template, vars) {
  // „e.V.“ am Satzende ergibt sonst „e.V..“
  return String(template || '').replace(/\{(\w+)\}/g, (m, key) => (key in vars ? vars[key] : m)).replace(/([A-Za-zäöüÄÖÜ]\.)\.(?!\.)/g, '$1');
}

function sponsorLine(event, kind, drinkName, sponsorNames, callName) {
  const texts = { ...DEFAULT_TEXTS, ...((event.settings && event.settings.texts) || {}) };
  const tpl = texts[kind] || DEFAULT_TEXTS[kind];
  return fillTemplate(tpl, { drink: drinkName, artikel: drinkName, sponsoren: joinNames(sponsorNames), name: callName || '' });
}

/** Snapshot, der bei Annahme einer Bestellung dauerhaft in der Bestellung gespeichert wird. */
function sponsorSnapshot(event, drink) {
  return resolveSponsors(event, drink).map((o, idx) => ({
    orgId: o.id,
    name: o.name,
    shortName: o.shortName || '',
    logoUrl: o.logoUrl || '',
    position: idx + 1,
  }));
}

/** Vorschau eines Moduswechsels: was würde je Drink angezeigt? */
function previewSponsorRule(event, newRule) {
  const simulated = { ...event, sponsorRule: { ...event.sponsorRule, ...newRule } };
  const issues = validateSponsorRule(simulated);
  const drinks = (event.drinks || []).map((d) => ({
    drinkId: d.id,
    name: d.name,
    status: d.status,
    before: resolveSponsors(event, d).map((o) => o.name),
    after: resolveSponsors(simulated, d).map((o) => o.name),
  }));
  return { drinks, issues };
}

/** Wo wird eine Organisation verwendet? */
function organizationReferences(event, orgId) {
  const refs = [];
  const rule = event.sponsorRule || {};
  if (rule.singleOrgId === orgId) refs.push({ type: 'rule', field: 'singleOrgId', label: 'Sponsorregel: Alle Drinks von einer Organisation', active: rule.mode === 'single' });
  if ((rule.jointOrgIds || []).includes(orgId)) refs.push({ type: 'rule', field: 'jointOrgIds', label: 'Sponsorregel: Alle Drinks gemeinsam', active: rule.mode === 'joint' });
  for (const d of event.drinks || []) {
    if ((d.sponsorOrgIds || []).includes(orgId)) refs.push({ type: 'drink', id: d.id, label: `Drink „${d.name || 'ohne Namen'}“`, active: rule.mode === 'perDrink' });
  }
  for (const o of event.offers || []) {
    if (o.orgId === orgId) refs.push({ type: 'offer', id: o.id, label: `Angebot „${o.label || 'ohne Titel'}“`, active: true });
  }
  for (const d of event.drinks || []) {
    if (d.sellerOrgId === orgId) refs.push({ type: 'seller', id: d.id, label: `Verkäufer von „${d.name || 'ohne Namen'}“`, active: d.status === 'published' });
  }
  for (const o of ((event.settings && event.settings.donation && event.settings.donation.options) || [])) {
    if (o.orgId === orgId) refs.push({ type: 'donation', id: o.id, label: `Spende „${o.label || 'ohne Titel'}“`, active: o.active !== false });
  }
  if (((event.settings && event.settings.intro && event.settings.intro.orgIds) || []).includes(orgId)) {
    refs.push({ type: 'intro', label: 'Einstieg: vorgestellte Organisation', active: true });
  }
  return refs;
}

/**
 * Ersetzt bzw. entfernt alle Verweise auf eine Organisation.
 * replacementId = null entfernt den Verweis (Angebot wird dann ohne Organisation zurückgelassen und muss neu zugeordnet werden).
 */
function reassignOrganization(event, orgId, replacementId) {
  const swap = (list) => {
    const out = [];
    for (const id of list || []) {
      const next = id === orgId ? replacementId : id;
      if (next && !out.includes(next)) out.push(next);
    }
    return out;
  };
  const rule = event.sponsorRule;
  if (rule.singleOrgId === orgId) rule.singleOrgId = replacementId || null;
  rule.jointOrgIds = swap(rule.jointOrgIds);
  for (const d of event.drinks) d.sponsorOrgIds = swap(d.sponsorOrgIds);
  for (const d of event.drinks) if (d.sellerOrgId === orgId) d.sellerOrgId = replacementId || null;
  for (const r of ((event.settings.payment && event.settings.payment.readers) || [])) if (r.sellerOrgId === orgId) r.sellerOrgId = replacementId || null;
  for (const o of event.offers) if (o.orgId === orgId) o.orgId = replacementId || null;
  if (event.settings.intro) event.settings.intro.orgIds = swap(event.settings.intro.orgIds);
  for (const o of ((event.settings.donation && event.settings.donation.options) || [])) if (o.orgId === orgId) o.orgId = replacementId || null;
  return event;
}

// ---------------------------------------------------------------------------
// Validierung

function issue(path, message, severity = 'error') {
  return { path, message, severity };
}

function validateSponsorRule(event) {
  const issues = [];
  const rule = event.sponsorRule || {};
  const orgIds = new Set((event.organizations || []).map((o) => o.id));
  const orgName = (id) => ((event.organizations || []).find((o) => o.id === id) || {}).name;
  if (!SPONSOR_MODES.includes(rule.mode)) {
    issues.push(issue('sponsorRule.mode', 'Es ist keine Sponsorregel gewählt. Bitte einen der drei Modi auswählen.'));
    return issues;
  }
  if (rule.mode === 'single') {
    if (!rule.singleOrgId) issues.push(issue('sponsorRule.singleOrgId', 'Modus „Alle Drinks von einer Organisation“: Es ist keine Organisation ausgewählt.'));
    else if (!orgIds.has(rule.singleOrgId)) issues.push(issue('sponsorRule.singleOrgId', 'Die gewählte Sponsororganisation gehört nicht mehr zur Veranstaltung.'));
  }
  if (rule.mode === 'joint') {
    const ids = rule.jointOrgIds || [];
    const valid = [...new Set(ids)].filter((id) => orgIds.has(id));
    if (ids.some((id) => !orgIds.has(id))) issues.push(issue('sponsorRule.jointOrgIds', 'Mindestens eine gewählte Sponsororganisation gehört nicht mehr zur Veranstaltung.'));
    if (valid.length < 2) issues.push(issue('sponsorRule.jointOrgIds', 'Modus „Alle Drinks gemeinsam gesponsert“: Bitte mindestens zwei Organisationen auswählen.'));
  }
  if (rule.mode === 'perDrink') {
    for (const d of event.drinks || []) {
      if (d.status !== 'published') continue;
      const ids = d.sponsorOrgIds || [];
      const label = d.name ? `„${d.name}“` : 'ohne Namen';
      if (ids.length === 0 && !isPaidItem(d, event)) issues.push(issue(`drinks.${d.id}.sponsorOrgIds`, `Drink ${label}: Es ist kein Sponsor zugeordnet (oder ein Preis, dann ist der Artikel kostenpflichtig).`));
      const missing = ids.filter((id) => !orgIds.has(id));
      if (missing.length) issues.push(issue(`drinks.${d.id}.sponsorOrgIds`, `Drink ${label}: Eine zugeordnete Organisation gehört nicht mehr zur Veranstaltung.`));
    }
  }
  void orgName;
  return issues;
}

function isHttpUrl(s) {
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function validateEvent(event) {
  const issues = [];
  if (!String(event.name || '').trim()) issues.push(issue('name', 'Die Veranstaltung braucht einen Namen.'));
  const s = event.settings || {};
  if (!/^[A-Z]{0,2}$/.test(s.orderPrefix || '')) issues.push(issue('settings.orderPrefix', 'Das Nummernpräfix darf höchstens zwei Großbuchstaben haben.'));
  const orgs = event.organizations || [];
  if (orgs.length === 0) issues.push(issue('organizations', 'Es ist noch keine Organisation angelegt.'));
  orgs.forEach((o, i) => {
    if (!String(o.name || '').trim()) issues.push(issue(`organizations.${o.id}.name`, `Organisation ${i + 1}: Der Anzeigename fehlt.`));
    if (o.website && !isHttpUrl(o.website)) issues.push(issue(`organizations.${o.id}.website`, `Organisation „${o.name}“: Die Website ist keine gültige http(s)-Adresse.`));
  });
  issues.push(...validateSponsorRule(event));
  const catIds = new Set((event.categories || []).map((c) => c.id));
  const published = (event.drinks || []).filter((d) => d.status === 'published');
  if (published.length === 0) issues.push(issue('drinks', 'Es ist noch kein Drink veröffentlicht.'));
  for (const d of published) {
    const label = d.name ? `„${d.name}“` : 'ohne Namen';
    if (!String(d.name || '').trim()) issues.push(issue(`drinks.${d.id}.name`, 'Ein veröffentlichter Drink hat keinen Namen.'));
    if (!String(d.shortDescription || '').trim()) issues.push(issue(`drinks.${d.id}.shortDescription`, `Drink ${label}: Die Kurzbeschreibung fehlt.`));
    if (kindOf(d) === 'drink' || ITEM_KIND_INFO[kindOf(d)].food) {
      if (ITEM_KIND_INFO[kindOf(d)].food && !(d.allergenCodes || []).length && !String(d.allergens || '').trim()) issues.push(issue(`drinks.${d.id}.allergenCodes`, `Artikel ${label}: Allergene ankreuzen oder bei „Hinweise zu Allergenen“ „keine“ eintragen. Bei Speisen ist die Angabe Pflicht (LMIV).`, 'warning'));
    }
    if (kindOf(d) !== 'merch' && !(d.ingredients || []).filter((x) => String(x).trim()).length) issues.push(issue(`drinks.${d.id}.ingredients`, `Drink ${label}: Es sind keine Zutaten eingetragen.`));
    if (!d.categoryId || !catIds.has(d.categoryId)) issues.push(issue(`drinks.${d.id}.categoryId`, `Drink ${label}: Keine gültige Kategorie gewählt.`));
  }
  const orgIdSet = new Set(orgs.map((o) => o.id));
  for (const o of event.offers || []) {
    if (!o.active) continue;
    const label = o.label ? `„${o.label}“` : 'ohne Titel';
    if (!String(o.label || '').trim()) issues.push(issue(`offers.${o.id}.label`, 'Ein aktives Angebot hat keinen Titel.'));
    if (!isHttpUrl(o.url)) issues.push(issue(`offers.${o.id}.url`, `Angebot ${label}: Die Zieladresse fehlt oder ist keine http(s)-Adresse.`));
    if (!o.orgId || !orgIdSet.has(o.orgId)) issues.push(issue(`offers.${o.id}.orgId`, `Angebot ${label}: Keine zuständige Organisation gewählt.`));
  }
  const intro = s.intro || {};
  if (!INTRO_TYPES.includes(intro.type)) issues.push(issue('settings.intro.type', 'Unbekannte Art des Einstiegs.'));
  if ((intro.type === 'image' || intro.type === 'video') && !intro.mediaUrl) issues.push(issue('settings.intro.mediaUrl', 'Für den Einstieg mit Bild oder Video fehlt die Mediendatei.'));
  if (intro.type === 'video' && !String(intro.text || '').trim() && !intro.captionsUrl) {
    issues.push(issue('settings.intro.text', 'Das Einstiegsvideo muss ohne Ton verständlich sein: Bitte Begleittext oder Untertiteldatei hinterlegen.'));
  }
  if (intro.type === 'text' && !String(intro.title || intro.text || '').trim() && !(intro.orgIds || []).length) {
    issues.push(issue('settings.intro.text', 'Für den Text-Einstieg fehlt Titel, Text oder eine vorgestellte Organisation.'));
  }
  const pay = paymentSettings(event);
  const stationIds = new Set(stations(event).map((x) => x.id));
  for (const d of published) {
    const label = d.name ? `„${d.name}“` : 'ohne Namen';
    if (features(event).stations && d.stationId && !stationIds.has(d.stationId)) issues.push(issue(`drinks.${d.id}.stationId`, `Artikel ${label}: Die Station gibt es nicht mehr.`));
    if (d.priceCents != null && !(Number.isInteger(d.priceCents) && d.priceCents >= 0)) issues.push(issue(`drinks.${d.id}.priceCents`, `Artikel ${label}: Der Preis ist ungültig.`));
    if (d.depositCents != null && !(Number.isInteger(d.depositCents) && d.depositCents >= 0)) issues.push(issue(`drinks.${d.id}.depositCents`, `Artikel ${label}: Das Pfand ist ungültig.`));
    if (!isPaidItem(d, event) && depositOf(d, event)) {
      if (!d.sellerOrgId) issues.push(issue(`drinks.${d.id}.sellerOrgId`, `Artikel ${label}: Beim Pfand muss ein Verkäufer (Organisation) gewählt sein. Er bekommt das Pfand und erstattet es.`));
      if (pay.mode === 'none') issues.push(issue(`settings.payment.mode`, `Artikel ${label} hat Pfand, aber die Bezahlung ist aus. Bitte Bezahlart wählen oder das Pfand entfernen.`));
    }
    if (isPaidItem(d, event)) {
      if (!d.sellerOrgId) issues.push(issue(`drinks.${d.id}.sellerOrgId`, `Artikel ${label}: Bei einem Preis muss ein Verkäufer (Organisation) gewählt sein.`));
      else if (!orgs.some((o) => o.id === d.sellerOrgId)) issues.push(issue(`drinks.${d.id}.sellerOrgId`, `Artikel ${label}: Der Verkäufer gehört nicht mehr zur Veranstaltung.`));
      if (d.vatRate != null && ![0, 7, 19].includes(Number(d.vatRate))) issues.push(issue(`drinks.${d.id}.vatRate`, `Artikel ${label}: Mehrwertsteuersatz 0, 7 oder 19 %.`, 'warning'));
      if (d.vatRate == null) issues.push(issue(`drinks.${d.id}.vatRate`, `Artikel ${label}: Steuersatz fehlt. Er wird für den Umsatz-Export gebraucht.`, 'warning'));
      if ((d.kind || 'drink') === 'drink' && !String(d.volume || '').trim()) issues.push(issue(`drinks.${d.id}.volume`, `Artikel ${label}: Menge fehlt (z. B. 0,3 l). Bei Getränken mit Preis gehört sie zur Preisangabe.`, 'warning'));
      if (pay.mode === 'none') issues.push(issue(`settings.payment.mode`, `Artikel ${label} hat einen Preis, aber die Bezahlung ist aus. Bitte Bezahlart wählen oder den Preis entfernen.`));
    }
    if ((d.allergenCodes || []).some((c) => !ALLERGEN_IDS.includes(c))) issues.push(issue(`drinks.${d.id}.allergenCodes`, `Artikel ${label}: Unbekanntes Allergen.`));
    if ((d.additiveCodes || []).some((c) => !ZUSATZSTOFF_IDS.includes(c))) issues.push(issue(`drinks.${d.id}.additiveCodes`, `Artikel ${label}: Unbekannter Zusatzstoff-Hinweis.`));
  }
  // Barcodes müssen eindeutig sein, sonst weiß der Scanner nicht, welcher Artikel gemeint ist.
  const codes = new Map();
  for (const d of event.drinks || []) {
    const c = String(d.barcode || '').trim();
    if (!c) continue;
    if (codes.has(c)) issues.push(issue(`drinks.${d.id}.barcode`, `Artikel „${d.name}“: Den Barcode ${c} hat schon „${codes.get(c)}“.`));
    else codes.set(c, d.name);
  }
  // Belege: Name und Anschrift des Verkäufers gehören auf jeden Beleg (Kleinbetragsrechnung, § 33 UStDV).
  if (pay.mode !== 'none') {
    for (const id of new Set(published.filter((d) => hasCharge(d, event) && d.sellerOrgId).map((d) => d.sellerOrgId))) {
      const o = orgs.find((x) => x.id === id);
      if (o && !String(o.address || '').trim()) issues.push(issue(`organizations.${o.id}.address`, `Organisation „${o.name}“ verkauft, aber die Anschrift fehlt. Sie steht auf dem Beleg für Gäste.`, 'warning'));
    }
  }
  if (pay.mode === 'sumup_cloud') {
    const paidSellers = new Set(published.filter((d) => hasCharge(d, event) && d.sellerOrgId).map((d) => d.sellerOrgId));
    if (paidSellers.size && !pay.readers.length) issues.push(issue('settings.payment.readers', 'Kartenzahlung per SumUp: Es ist noch kein Terminal gekoppelt. Bis dahin kassiert die Bar von Hand.', 'warning'));
    for (const id of paidSellers) if (pay.readers.length && !pay.readers.some((r) => !r.sellerOrgId || r.sellerOrgId === id)) issues.push(issue('settings.payment.readers', `Kartenzahlung: Für ${(orgs.find((o) => o.id === id) || {}).name || 'einen Verkäufer'} ist kein Terminal gekoppelt.`, 'warning'));
    if (paidSellers.size > 1 && Number(s.maxItemsPerOrder || 1) > 1) issues.push(issue('settings.payment.readers', 'Mehrere Verkäufer und Warenkorb: Bestellungen mit Artikeln verschiedener Verkäufer kassiert die Bar von Hand, weil ein Terminal nur für ein Konto kassiert.', 'warning'));
    if (pay.online && paidSellers.size > 1) issues.push(issue('settings.payment.online', 'Bezahlen am Handy: Haben die Verkäufer eigene SumUp-Konten, bezahlen Gäste Bestellungen mit Artikeln mehrerer Verkäufer an der Theke. Mit einem gemeinsamen Konto geht alles am Handy.', 'warning'));
  }
  if (s.privacy && s.privacy.retentionDays != null && !(Number.isInteger(Number(s.privacy.retentionDays)) && Number(s.privacy.retentionDays) >= 1 && Number(s.privacy.retentionDays) <= 365)) issues.push(issue('settings.privacy.retentionDays', 'Aufbewahrungsfrist: 1 bis 365 Tage.'));
  if (!(Number(s.maxItemsPerOrder || 1) >= 1 && Number(s.maxItemsPerOrder || 1) <= 10)) issues.push(issue('settings.maxItemsPerOrder', 'Artikel pro Bestellung: 1 bis 10.'));
  if (!(Number(s.maxDrinksPerOrder || 1) >= 1 && Number(s.maxDrinksPerOrder || 1) <= 10)) issues.push(issue('settings.maxDrinksPerOrder', 'Getränke pro Bestellung: 1 bis 10.'));
  if (s.workflow && !WORKFLOWS.includes(s.workflow)) issues.push(issue('settings.workflow', 'Unbekannter Ablauf an der Bar.'));
  const groups = priorityGroups(event).filter((g) => groupOn(event, g));
  const noUrl = !s.guestAccess || (!s.guestAccess.localUrl && !s.guestAccess.publicUrl);
  if (groups.length && noUrl) issues.push(issue('settings.guestAccess.localUrl', 'Es gibt bevorzugte Gruppen, aber keine Adresse für die Handybestellung (Gästezugang). Ohne sie funktionieren persönliche Links und Gruppenlinks nicht.', 'warning'));
  for (const g of groups) {
    const p = `settings.priorityGroups.#${g.id}`;
    const label = g.name ? `„${g.name}“` : 'ohne Namen';
    if (!String(g.name || '').trim()) issues.push(issue(`${p}.name`, 'Eine bevorzugte Gruppe hat keinen Namen.'));
    if (!/^[A-Z]{1,2}$/.test(g.numberPrefix || '')) issues.push(issue(`${p}.numberPrefix`, `Gruppe ${label}: Das Nummernpräfix muss aus 1 bis 2 Großbuchstaben bestehen.`));
    else if (g.numberPrefix === (s.orderPrefix || '') || g.numberPrefix === 'T') issues.push(issue(`${p}.numberPrefix`, `Gruppe ${label}: Das Präfix muss sich von dem der normalen Bestellungen und von „T“ (Test) unterscheiden.`));
    if (g.discountPercent != null && g.discountPercent !== '' && !(Number(g.discountPercent) >= 0 && Number(g.discountPercent) <= 100)) issues.push(issue(`${p}.discountPercent`, `Gruppe ${label}: Der Rabatt muss zwischen 0 und 100 % liegen.`));
    if (features(event).discounts && discountPercentOf(g) > 0) {
      const hit = (event.drinks || []).filter((d) => d.status === 'published' && discountFor(event, g, d));
      if (!hit.length) issues.push(issue(`${p}.discountPercent`, `Gruppe ${label}: Der Rabatt gilt für keinen veröffentlichten Artikel mit Preis (Artikelarten, Verkäufer und „rabattfähig“ prüfen).`, 'warning'));
      for (const d of hit) {
        const x = discountFor(event, g, d);
        if (d.costCents == null || d.vatRate == null) continue;
        const net = Math.round(((d.priceCents - x.cents) * 100) / (100 + Number(d.vatRate)));
        if (net < d.costCents) issues.push(issue(`drinks.${d.id}.priceCents`, `Artikel „${d.name}“: Mit ${x.label} liegt der Netto-Preis (${formatPrice(net)}) unter dem Wareneinsatz (${formatPrice(d.costCents)}). Bei Rabatten für Mitglieder kann das Finanzamt dann den Wareneinsatz als Bemessungsgrundlage ansetzen (§ 10 Abs. 5 UStG). Bitte mit der Steuerberatung klären.`, 'warning'));
      }
    }
    if (!(Number(g.drinksPerOrder) >= 1 && Number(g.drinksPerOrder) <= 4)) issues.push(issue(`${p}.drinksPerOrder`, `Gruppe ${label}: Drinks pro Bestellung muss zwischen 1 und 4 liegen.`));
    if (g.maxDrinksPerEvent != null && g.maxDrinksPerEvent !== '' && !(Number(g.maxDrinksPerEvent) >= 1)) issues.push(issue(`${p}.maxDrinksPerEvent`, `Gruppe ${label}: Die Höchstzahl muss leer (unbegrenzt) oder mindestens 1 sein.`));
    if (g.window === 'time') {
      const st = windowState(g.from, g.until);
      if (st === 'invalid') issues.push(issue(`${p}.from`, `Gruppe ${label}: Das Zeitfenster fehlt oder endet vor dem Beginn.`));
      else if (st === 'after') issues.push(issue(`${p}.until`, `Gruppe ${label}: Das Zeitfenster liegt in der Vergangenheit.`, 'warning'));
    }
  }
  for (const w of Array.isArray(s.exclusiveWindows) ? s.exclusiveWindows : []) {
    const st = windowState(w.from, w.until);
    if (st === 'invalid') issues.push(issue(`settings.exclusiveWindows.#${w.id}.from`, 'Exklusives Zeitfenster: Beginn oder Ende fehlt, oder es endet vor dem Beginn.'));
    else if (st === 'after') issues.push(issue(`settings.exclusiveWindows.#${w.id}.until`, 'Ein exklusives Zeitfenster liegt in der Vergangenheit.', 'warning'));
  }
  if (exclusiveWindows(event).length && !groups.length) issues.push(issue('settings.exclusiveWindows', 'Es gibt exklusive Zeitfenster, aber keine aktive bevorzugte Gruppe. In diesen Fenstern könnte niemand bestellen.', 'warning'));
  if (features(event).feedback) issues.push(issue('settings.features.feedback', 'Der Rückmelde-Knopf ist eingeschaltet. Gäste sehen ihn auch auf iPad und Handy. Für den Betrieb mit Gästen unter „Grunddaten“ ausschalten.', 'warning'));
  const don = donationSettings(event);
  don.options.forEach((o, i) => {
    if (o.active === false) return;
    for (const x of donationOptionIssues(o, i)) issues.push(x);
    if (o.orgId && !orgs.some((g) => g.id === o.orgId)) issues.push(issue(`settings.donation.options.#${o.id}.orgId`, `Spende „${o.label || i + 1}“: Die Organisation gehört nicht mehr zur Veranstaltung.`));
  });
  if (don.enabled && !don.options.some((o) => o.active !== false)) issues.push(issue('settings.donation', 'Spenden sind eingeschaltet, aber es ist keine Spendenmöglichkeit aktiv.', 'warning'));
  if (don.monitorOptionId && !don.options.some((o) => o.id === don.monitorOptionId && o.active !== false)) issues.push(issue('settings.donation.monitorOptionId', 'Spende auf dem Abholmonitor: Die gewählte Möglichkeit ist nicht (mehr) aktiv.', 'warning'));
  const mon = { ...DEFAULT_MONITOR, ...(s.monitor || {}) };
  for (const [k, label] of [['bgColor', 'Hintergrundfarbe'], ['textColor', 'Schriftfarbe'], ['readyColor', 'Farbe „Abholbereit“'], ['highlightColor', 'Hervorhebungsfarbe']]) {
    if (!HEX.test(mon[k] || '')) issues.push(issue(`settings.monitor.${k}`, `Abholmonitor: ${label} ist keine gültige Farbe (Format #rrggbb).`));
  }
  if (HEX.test(mon.bgColor || '') && HEX.test(mon.textColor || '') && contrast(mon.bgColor, mon.textColor) < 4.5) {
    issues.push(issue('settings.monitor.textColor', 'Abholmonitor: Schrift- und Hintergrundfarbe haben wenig Kontrast und sind aus der Entfernung schwer lesbar.', 'warning'));
  }
  const external = [];
  const checkMedia = (url, label) => { if (url && /^https?:\/\//.test(url)) external.push(label); };
  checkMedia(intro.mediaUrl, 'Einstiegsmedium');
  checkMedia(intro.posterUrl, 'Standbild des Einstiegs');
  checkMedia(mon.headerImageUrl, 'Headergrafik des Monitors');
  checkMedia(mon.footerImageUrl, 'Footergrafik des Monitors');
  orgs.forEach((o) => checkMedia(o.logoUrl, `Logo von „${o.name}“`));
  (event.drinks || []).forEach((d) => checkMedia(d.imageUrl, `Bild von „${d.name}“`));
  if (external.length) issues.push(issue('media', `Extern geladene Medien funktionieren ohne Internet nicht: ${external.join(', ')}. Besser hochladen.`, 'warning'));
  const texts = { ...DEFAULT_TEXTS, ...(s.texts || {}) };
  for (const key of ['menuSponsorLine', 'confirmSponsorLine', 'menuSponsorLineSnack', 'confirmSponsorLineSnack']) {
    if (!String(texts[key]).includes('{sponsoren}')) issues.push(issue(`settings.texts.${key}`, `Der Sponsortext „${key}“ muss den Platzhalter {sponsoren} enthalten, damit der Sponsor genannt wird.`));
  }
  if (s.mobileOrdering && !s.guestAccess.localUrl && !s.guestAccess.publicUrl) {
    issues.push(issue('settings.guestAccess', 'Handybestellung ist aktiv, aber es ist weder eine WLAN- noch eine öffentliche Adresse eingetragen.', 'warning'));
  }
  // Bestellseite heißt …/m (oder …/e/<kurzname>/m). Ohne /m führen Verfolgen-QR, persönliche
  // Links und Gruppenlinks auf die Geräteauswahl, und die Codes in der Adresse gehen verloren.
  for (const key of ['localUrl', 'publicUrl']) {
    const v = s.guestAccess && s.guestAccess[key];
    if (v && !guestPageUrlOk(v)) {
      issues.push(issue(`settings.guestAccess.${key}`, `${key === 'localUrl' ? 'WLAN-Adresse' : 'Öffentliche Adresse'} der Bestellseite muss auf „/m“ enden, z. B. ${key === 'localUrl' ? 'http://192.168.1.10:8080/m' : 'https://drinks.example.org/m'}. Sonst öffnen QR-Codes und Mitglieder- oder Gruppenlinks nicht die Bestellseite.`, 'warning'));
    }
  }
  if (s.guestAccess && s.guestAccess.publicUrl && !/^https:\/\//.test(s.guestAccess.publicUrl)) {
    issues.push(issue('settings.guestAccess.publicUrl', 'Der öffentliche Zugang muss eine https-Adresse sein.'));
  }
  issues.push(...M.validateMachine(event, issue, paymentSettings(event).mode));
  const kr = Number(s.kioskResetSeconds);
  if (!(kr >= 20 && kr <= 600)) issues.push(issue('settings.kioskResetSeconds', 'Der automatische Rücksprung muss zwischen 20 und 600 Sekunden liegen (genug Zeit zum Lesen und Scannen).'));
  return issues;
}

function blockingIssues(issues) {
  return issues.filter((i) => i.severity !== 'warning');
}

// ---------------------------------------------------------------------------
// Bestellnummern

function formatOrderNumber(prefix, seq) {
  const n = String(seq).padStart(3, '0');
  return prefix ? `${prefix}-${n}` : n;
}

// ---------------------------------------------------------------------------
// Öffentliche Sicht für Gäste (ohne interne Rezepte)

function publicEventView(event) {
  const s = event.settings;
  const sponsorsFor = (d) => resolveSponsors(event, d);
  const unavailable = M.unavailableDrinkIds(event);
  const mach = M.machineOn(event) ? M.machineSettings(event, { raw: true }) : null;
  return {
    id: event.id,
    name: event.name,
    status: event.status,
    acceptingOrders: event.status !== 'closed' && s.acceptingOrders,
    mobileOrdering: s.mobileOrdering,
    trackOnPhone: s.trackOnPhone !== false,
    depositDonation: paymentSettings(event).mode !== 'none' && paymentSettings(event).depositDonation,
    payOnline: paymentSettings(event).online,
    phoneUrl: (s.guestAccess && (s.guestAccess.publicUrl || s.guestAccess.localUrl)) || '',
    priority: (() => {
      const groups = priorityGroups(event).filter((g) => groupOn(event, g));
      const personal = groups.filter((g) => g.access === 'personal');
      const orgNames = personal.some((g) => !g.organizations.length) ? [] : [...new Set(personal.flatMap((g) => g.organizations))];
      return { personal: personal.length > 0, personalLabel: personal[0] ? personal[0].label : 'Mitglied', orgNames, link: groups.some((g) => g.access === 'link') };
    })(),
    exclusiveWindows: publicExclusiveWindows(event),
    machine: mach ? { sizes: mach.sizes, strengths: mach.strengths, allowVirgin: mach.allowVirgin } : null,
    privacyText: privacyText(event),
    maxItemsPerOrder: Math.max(1, Number(s.maxItemsPerOrder) || 1),
    maxDrinksPerOrder: Math.max(1, Math.min(Number(s.maxItemsPerOrder) || 1, Number(s.maxDrinksPerOrder) || 1)),
    currency: s.currency || 'EUR',
    kioskResetSeconds: s.kioskResetSeconds,
    idleResetSeconds: s.idleResetSeconds,
    hostLabel: s.hostLabel,
    texts: { ...DEFAULT_TEXTS, ...s.texts },
    intro: s.intro,
    organizations: event.organizations.map((o) => ({ id: o.id, name: o.name, shortName: o.shortName, logoUrl: o.logoUrl, description: o.description, website: o.website })),
    categories: event.categories,
    drinks: event.drinks
      .filter((d) => d.status === 'published')
      .map((d) => {
        const sp = sponsorsFor(d);
        return {
          id: d.id,
          name: d.name,
          categoryId: d.categoryId,
          shortDescription: d.shortDescription,
          ingredients: d.ingredients,
          allergens: d.allergens,
          alcoholFree: !!d.alcoholFree,
          alcoholNote: d.alcoholNote,
          imageUrl: d.imageUrl,
          story: d.story,
          soldOut: !!d.soldOut || d.stock === 0 || unavailable.has(d.id),
          kind: d.kind || 'drink',
          choices: mach && M.recipeVolume(d) > 0 ? { virgin: mach.allowVirgin && M.virginPossible(d) } : null,
          priceCents: isPaidItem(d, event) ? d.priceCents : null,
          priceText: isPaidItem(d, event) ? formatPrice(d.priceCents, s.currency || 'EUR') : '',
          depositCents: depositOf(d, event) || null,
          depositText: depositOf(d, event) ? `${isPaidItem(d, event) ? 'zzgl. ' : ''}${formatPrice(depositOf(d, event), s.currency || 'EUR')} Pfand` : '',
          volume: d.volume || '',
          allergenCodes: d.allergenCodes || [],
          allergenNames: (d.allergenCodes || []).map((c) => (ALLERGENS.find((a) => a.id === c) || {}).name).filter(Boolean),
          additiveTexts: additiveTexts(d),
          maxPerOrder: d.maxPerOrder || null,
          sponsors: sp.map((o) => ({ id: o.id, name: o.name, logoUrl: o.logoUrl })),
          sponsorLine: sp.length ? sponsorLine(event, kindOf(d) !== 'drink' ? 'menuSponsorLineSnack' : 'menuSponsorLine', d.name, sp.map((o) => o.name)) : !isPaidItem(d, event) ? '' : fillTemplate(({ ...DEFAULT_TEXTS, ...(s.texts || {}) }).priceLine, { artikel: d.name, drink: d.name, preis: formatPrice(d.priceCents, s.currency || 'EUR') }),
        };
      }),
    donation: publicDonation(event),
    offers: event.offers
      .filter((o) => o.active)
      .map((o) => ({ id: o.id, label: o.label, description: o.description, url: o.url, orgId: o.orgId })),
  };
}

// ---------------------------------------------------------------------------
// Duplizieren für Folgeveranstaltung

function duplicateEvent(event, newName) {
  const copy = JSON.parse(JSON.stringify(event));
  const map = new Map();
  const remap = (old, prefix) => {
    if (!map.has(old)) map.set(old, newId(prefix));
    return map.get(old);
  };
  copy.id = newId('evt');
  copy.name = newName || `${event.name} (Kopie)`;
  copy.slug = slugify(copy.name);
  copy.status = 'draft';
  copy.createdAt = nowIso();
  copy.updatedAt = copy.createdAt;
  copy.openedAt = null;
  copy.closedAt = null;
  copy.duplicatedFrom = event.id;
  copy.planImports = []; // Pakete der Planung lassen sich in die Kopie neu importieren
  copy.warenkorb = null; // Warenkorb und Zählung gehören zu einer Veranstaltung
  copy.counters = { nextOrderSeq: 1 };
  copy.settings.acceptingOrders = true;
  // Zutaten bleiben mit Flaschengröße und Maschinenplatz, die Mengen werden neu gezählt
  copy.ingredientStock = M.normalizeStock(copy.ingredientStock).map((x) => ({ ...x, fullBottles: 0, openMl: 0, machineMl: 0 }));
  copy.settings.donation = donationSettings(copy);
  // Gruppenlinks gelten nur für eine Veranstaltung: neue Codes, Zeiten bleiben zum Anpassen.
  migratePriorityGroups(copy);
  migrateItems(copy);
  migrateFeatures(copy);
  copy.settings.priorityGroups = priorityGroups(copy).map((g) => ({ ...g, id: newId('pg'), code: g.access === 'link' ? generateMemberCode() : '' }));
  copy.organizations.forEach((o) => { o.id = remap(o.id, 'org'); });
  // Unbenutzte, nie benannte Kategorien („Neue Kategorie“) nicht mitkopieren
  copy.categories = copy.categories.filter((c) => !(String(c.name || '').trim() === 'Neue Kategorie' && !copy.drinks.some((d) => d.categoryId === c.id)));
  copy.categories.forEach((c) => { c.id = remap(c.id, 'cat'); });
  const m = (id) => (id && map.has(id) ? map.get(id) : id);
  copy.sponsorRule.singleOrgId = m(copy.sponsorRule.singleOrgId);
  copy.sponsorRule.jointOrgIds = (copy.sponsorRule.jointOrgIds || []).map(m);
  copy.drinks.forEach((d) => {
    d.id = newId('drk');
    d.categoryId = m(d.categoryId);
    d.sponsorOrgIds = (d.sponsorOrgIds || []).map(m);
    d.soldOut = false;
    d.stock = typeof d.initialStock === 'number' ? d.initialStock : null; // Bestand beginnt neu
    d.sellerOrgId = m(d.sellerOrgId);
  });
  copy.offers.forEach((o) => { o.id = newId('off'); o.orgId = m(o.orgId); });
  copy.settings.intro.orgIds = (copy.settings.intro.orgIds || []).map(m);
  copy.settings.payment.readers = (copy.settings.payment.readers || []).map((r) => ({ ...r, sellerOrgId: m(r.sellerOrgId) }));
  copy.settings.donation.options.forEach((o) => {
    const nid = newId('don');
    if (copy.settings.donation.monitorOptionId === o.id) copy.settings.donation.monitorOptionId = nid;
    o.id = nid;
    o.orgId = m(o.orgId);
  });
  return copy;
}

// ---------------------------------------------------------------------------
// Kennzahlen

function median(nums) {
  if (!nums.length) return null;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function computeStats(event, orders, offerClicks, donationClicks) {
  const real = orders.filter((o) => !o.test);
  const byStatus = Object.fromEntries(ORDER_STATUSES.map((s) => [s, 0]));
  const byDrink = new Map();
  const bySponsor = new Map();
  const byChannel = {};
  const byHour = new Map();
  const waitToReady = [];
  const waitToPickup = [];
  const named = { withName: 0, withoutName: 0 };
  let memberOrders = 0;
  const memberWait = [];
  const memberIds = new Set();
  const byGroup = new Map();
  const byKind = {};
  const revenueBySeller = new Map();
  const costs = { costCents: 0, lines: 0, soldNetCents: 0, soldCostCents: 0, freeCostCents: 0 };
  for (const o of real) {
    byStatus[o.status] = (byStatus[o.status] || 0) + 1;
    if (o.status === 'cancelled') continue;
    for (const line of o.lines) {
      const dk = line.itemId;
      if (!byDrink.has(dk)) byDrink.set(dk, { drinkId: dk, name: line.name, kind: line.kind, count: 0, pickedUp: 0 });
      byKind[line.kind || 'drink'] = (byKind[line.kind || 'drink'] || 0) + (line.quantity || 1);
      if (line.unitPriceCents && line.sellerOrgId) {
        const settled = o.payment && ['paid', 'waived'].includes(o.payment.status);
        if (!revenueBySeller.has(line.sellerOrgId)) revenueBySeller.set(line.sellerOrgId, { orgId: line.sellerOrgId, name: ((event.organizations || []).find((x) => x.id === line.sellerOrgId) || {}).name || '', paidCents: 0, openCents: 0 });
        const r = revenueBySeller.get(line.sellerOrgId);
        const amount = line.unitPriceCents * (line.quantity || 1);
        if (settled && o.payment.status === 'paid') r.paidCents += amount; else if (!settled) r.openCents += amount;
      }
      // Wareneinsatz und Rohertrag laut Kalkulation (Positionen mit bekanntem Wareneinsatz)
      if (line.unitCostCents != null) {
        const q = line.quantity || 1;
        costs.costCents += line.unitCostCents * q;
        costs.lines += q;
        if (line.unitPriceCents && o.payment && o.payment.status === 'paid') {
          const net = Math.round((line.unitPriceCents * 100) / (100 + (Number(line.vatRate) || 0)));
          costs.soldNetCents += net * q;
          costs.soldCostCents += line.unitCostCents * q;
        } else if (!line.unitPriceCents) costs.freeCostCents += line.unitCostCents * q;
      }
      const db = byDrink.get(dk);
      db.count += line.quantity || 1;
      if (o.status === 'picked_up') db.pickedUp += line.quantity || 1;
      for (const sp of line.sponsors) {
        if (!bySponsor.has(sp.orgId)) bySponsor.set(sp.orgId, { orgId: sp.orgId, name: sp.name, drinks: 0, sharedDrinks: 0 });
        const b = bySponsor.get(sp.orgId);
        b.drinks += line.quantity || 1;
        if (line.sponsors.length > 1) b.sharedDrinks += line.quantity || 1;
      }
    }
    byChannel[o.channel] = (byChannel[o.channel] || 0) + 1;
    const hour = new Date(o.createdAt);
    hour.setMinutes(0, 0, 0);
    const hk = hour.toISOString();
    byHour.set(hk, (byHour.get(hk) || 0) + 1);
    if (o.readyAt) waitToReady.push((Date.parse(o.readyAt) - Date.parse(o.createdAt)) / 1000);
    if (o.pickedUpAt && o.readyAt) waitToPickup.push((Date.parse(o.pickedUpAt) - Date.parse(o.readyAt)) / 1000);
    if (o.callName) named.withName++; else named.withoutName++;
    const gid = o.priorityGroupId || o.guestGroupId || (o.member ? 'members' : null);
    if (gid) {
      if (!byGroup.has(gid)) byGroup.set(gid, { groupId: gid, name: o.priorityGroupName || o.guestGroupName || 'Mitglieder', orders: 0, drinks: 0, discountCents: 0 });
      const g = byGroup.get(gid);
      g.orders++;
      g.drinks += o.lines.length;
      // Gewährte Rabatte nur aus bezahlten Bestellungen (offene und erlassene sind kein Umsatz)
      if (o.payment && o.payment.status === 'paid') g.discountCents += o.lines.reduce((n, l) => n + (l.discountCents || 0) * (l.quantity || 1), 0);
    }
    if (o.member) {
      memberOrders++;
      if (o.memberId) memberIds.add(o.memberId);
      if (o.readyAt) memberWait.push((Date.parse(o.readyAt) - Date.parse(o.createdAt)) / 1000);
    }
  }
  return {
    totalOrders: real.length - byStatus.cancelled,
    testOrders: orders.length - real.length,
    byStatus,
    byDrink: [...byDrink.values()].sort((a, b) => b.count - a.count),
    bySponsor: [...bySponsor.values()].sort((a, b) => b.drinks - a.drinks),
    byChannel,
    byHour: [...byHour.entries()].sort().map(([hour, count]) => ({ hour, count })),
    medianSecondsToReady: median(waitToReady),
    medianSecondsReadyToPickup: median(waitToPickup),
    named,
    memberOrders,
    distinctMembers: memberIds.size,
    byPriorityGroup: [...byGroup.values()],
    byKind,
    revenueBySeller: [...revenueBySeller.values()],
    costs: costs.lines ? { ...costs, grossProfitCents: costs.soldNetCents - costs.soldCostCents } : null,
    medianSecondsToReadyMembers: median(memberWait),
    donationClicks: donationSettings(event).options.map((o) => ({ optionId: o.id, label: o.label, type: o.type, clicks: (donationClicks && donationClicks[o.id]) || 0 })),
    offerClicks: (event.offers || []).map((o) => ({ offerId: o.id, label: o.label, clicks: (offerClicks && offerClicks[o.id]) || 0 })),
  };
}

// ---------------------------------------------------------------------------
// Umsätze für die Buchhaltung (Einzelaufzeichnung je Position, ohne Personenbezug)

// Brutto in Netto und Steuer zerlegen, auf Cent gerundet. rate null = nicht angegeben.
function splitVat(grossCents, rate) {
  if (!Number.isFinite(Number(rate)) || rate === null) return { netCents: null, vatCents: null };
  const r = Number(rate);
  const netCents = Math.round(grossCents / (1 + r / 100));
  return { netCents, vatCents: grossCents - netCents };
}

// Pfand einer Bestellung: je Position Stückzahl, Betrag und schon zurückgegebene Stück.
// payment.depositReturns = [{ at, units, cents, method, by, lines: [{ lineId, units, cents, vatRate }] }]
// payment.depositDonations hat dieselbe Form: Pfand, das der Gast dem Stand überlassen hat („gespendet“).
// Es wird nicht erstattet, bleibt Umsatz und ist danach nicht mehr offen.
function depositSummary(order) {
  const returned = new Map();
  const donated = new Map();
  for (const r of (order.payment && order.payment.depositReturns) || []) for (const x of r.lines || []) returned.set(x.lineId, (returned.get(x.lineId) || 0) + x.units);
  for (const r of (order.payment && order.payment.depositDonations) || []) for (const x of r.lines || []) donated.set(x.lineId, (donated.get(x.lineId) || 0) + x.units);
  const lines = [];
  for (const l of order.lines || []) {
    if (!(l.depositCents > 0)) continue;
    const units = l.quantity || 1;
    const back = Math.min(units, returned.get(l.lineId) || 0);
    const given = Math.min(units - back, donated.get(l.lineId) || 0);
    lines.push({ lineId: l.lineId, name: l.name, unitCents: l.depositCents, vatRate: l.depositVatRate == null ? null : Number(l.depositVatRate), units, returnedUnits: back, donatedUnits: given, openUnits: units - back - given });
  }
  const sum = (f) => lines.reduce((n, x) => n + f(x), 0);
  return { lines, units: sum((x) => x.units), cents: sum((x) => x.units * x.unitCents), returnedUnits: sum((x) => x.returnedUnits), returnedCents: sum((x) => x.returnedUnits * x.unitCents), donatedUnits: sum((x) => x.donatedUnits), donatedCents: sum((x) => x.donatedUnits * x.unitCents), openUnits: sum((x) => x.openUnits) };
}

// Verteilt eine Pfandrückgabe von n Stück auf die Positionen (in Bestellreihenfolge).
function allocateDepositReturn(order, units) {
  const out = [];
  let left = units;
  for (const x of depositSummary(order).lines) {
    if (left <= 0) break;
    const n = Math.min(left, x.openUnits);
    if (n > 0) { out.push({ lineId: x.lineId, units: n, cents: n * x.unitCents, vatRate: x.vatRate }); left -= n; }
  }
  return left > 0 ? null : out;
}

// Becher-Tausch: Wer einen Becher zurückbringt und neu bestellt, zahlt für so viele Stück kein neues
// Pfand. Das Pfand der früheren Bestellung bleibt offen und gilt für den neuen Becher. Setzt die
// Zahl getauschter Becher einer noch unbezahlten Bestellung (0 = rückgängig) und passt den Betrag an.
// line.depositSwapCents merkt sich das entfallene Pfand. Rückgabe null: so viel Pfand gibt es nicht.
const depositSwapUnits = (order) => (order.lines || []).reduce((n, l) => n + (l.depositSwapCents > 0 ? l.quantity || 1 : 0), 0);
function applyDepositSwap(order, units) {
  const lines = order.lines || [];
  const before = lines.map((l) => ({ depositCents: l.depositCents, depositSwapCents: l.depositSwapCents }));
  for (const l of lines) if (l.depositSwapCents > 0) { l.depositCents = l.depositSwapCents; delete l.depositSwapCents; }
  let left = units;
  let cents = 0;
  for (const l of lines) {
    const q = l.quantity || 1;
    if (left < q || !(l.depositCents > 0)) continue;
    l.depositSwapCents = l.depositCents;
    cents += q * l.depositCents;
    l.depositCents = 0;
    left -= q;
  }
  if (left > 0) { lines.forEach((l, i) => { l.depositCents = before[i].depositCents; if (before[i].depositSwapCents > 0) l.depositSwapCents = before[i].depositSwapCents; else delete l.depositSwapCents; }); return null; }
  const p = order.payment;
  p.amountCents = lines.reduce((n, l) => n + (l.quantity || 1) * ((l.unitPriceCents || 0) + (l.depositCents || 0)), 0);
  if (!p.amountCents) p.status = 'free';
  else if (p.status === 'free') p.status = 'open';
  return { units, cents };
}

const RETURN_METHOD_LABELS = { sumup_refund: 'Erstattung SumUp', card_external: 'Erstattung anderes Gerät' };

// Eine Zeile je kostenpflichtiger Position echter Bestellungen (ohne Test), die bezahlt, erstattet
// oder storniert-und-bezahlt ist. Erlassene und offene Bestellungen sind kein Umsatz und fehlen.
// Pfand steht als eigene Zeile („Pfand …“), Pfandrückgaben als negative Zeile am Tag der Rückgabe.
function salesRows(event, orders) {
  const orgName = (id) => (((event.organizations || []).find((o) => o.id === id)) || {}).name || '';
  const rows = [];
  for (const o of orders) {
    const p = o.payment || {};
    if (o.test || !p.amountCents || !['paid', 'refunded'].includes(p.status)) continue;
    const base = (l) => ({
      number: o.number,
      paidAt: p.paidAt || o.createdAt,
      seller: orgName(l.sellerOrgId),
      sellerOrgId: l.sellerOrgId || null,
      paymentStatus: p.status,
      method: PAYMENT_METHOD_LABELS[p.method] || p.method || '',
      transactionCode: p.transactionCode || '',
      transactionId: p.transactionId || '',
      clientTransactionId: p.method === 'sumup_cloud' ? p.clientTransactionId || '' : p.method === 'sumup_online' ? (p.online && p.online.checkoutId) || '' : '',
      cancelled: o.status === 'cancelled',
      cancelReason: o.cancelReason || '',
      refundReason: p.refundReason || '',
      refundedAt: p.refundedAt || null,
    });
    const row = (l, item, kind, qty, unit, rate, extra = {}) => {
      const gross = unit * qty;
      const { netCents, vatCents } = splitVat(gross, rate);
      rows.push({ ...base(l), item, kind, quantity: qty, unitPriceCents: unit, vatRate: rate == null ? null : Number(rate), grossCents: gross, netCents, vatCents, ...extra });
    };
    for (const l of o.lines) {
      const qty = l.quantity || 1;
      if (l.unitPriceCents > 0) row(l, l.name, l.kind || 'drink', qty, l.unitPriceCents, l.vatRate, l.discountCents > 0 ? { listPriceCents: l.listPriceCents, discountCents: l.discountCents * qty, discountLabel: l.discountLabel || '' } : {});
      if (l.depositCents > 0) row(l, `Pfand ${l.name}`, 'deposit', qty, l.depositCents, l.depositVatRate);
    }
    const lineById = new Map(o.lines.map((l) => [l.lineId, l]));
    for (const r of p.depositReturns || []) {
      for (const x of r.lines || []) {
        const l = lineById.get(x.lineId) || {};
        row(l, `Pfandrückgabe ${l.name || ''}`.trim(), 'deposit_return', -x.units, l.depositCents || Math.round(x.cents / x.units), x.vatRate, { paidAt: r.at, method: RETURN_METHOD_LABELS[r.method] || r.method || '' });
      }
    }
  }
  return rows.sort((a, b) => String(a.paidAt).localeCompare(String(b.paidAt)) || String(a.number).localeCompare(String(b.number)));
}

// Summen je Verkäufer und Steuersatz. Erstattete Positionen zählen nicht zum Umsatz und stehen
// in einer eigenen Spalte.
function salesTotals(rows) {
  const m = new Map();
  for (const r of rows) {
    const k = `${r.sellerOrgId || ''}|${r.vatRate == null ? '' : r.vatRate}`;
    if (!m.has(k)) m.set(k, { seller: r.seller, vatRate: r.vatRate, quantity: 0, grossCents: 0, netCents: 0, vatCents: 0, refundedCents: 0, discountCents: 0 });
    const t = m.get(k);
    if (r.paymentStatus === 'refunded') { t.refundedCents += r.grossCents; continue; }
    t.quantity += r.quantity;
    t.discountCents += r.discountCents || 0;
    t.grossCents += r.grossCents;
    if (r.netCents != null) { t.netCents += r.netCents; t.vatCents += r.vatCents; }
  }
  return [...m.values()].sort((a, b) => a.seller.localeCompare(b.seller) || (b.vatRate || 0) - (a.vatRate || 0));
}

// Beschreibung für die Kartenzahlung bei SumUp (dort unter „Umsätze“ sichtbar, höchstens 100 Zeichen):
// Bestellnummer und kostenpflichtige Artikel, gleiche Artikel zusammengefasst, z. B.
// „A-001: 2× Mule 4,50; 1× Brezel 2,50“. Passt nicht alles hinein, endet sie mit „…“.
function checkoutDescription(order, max = 100) {
  const groups = new Map();
  for (const l of order.lines || []) {
    if (!(l.unitPriceCents > 0)) continue;
    const k = `${l.name}|${l.unitPriceCents}`;
    if (!groups.has(k)) groups.set(k, { name: l.name, cents: l.unitPriceCents, qty: 0 });
    groups.get(k).qty += l.quantity || 1;
  }
  for (const l of order.lines || []) {
    if (!(l.depositCents > 0)) continue;
    const k = `Pfand|${l.depositCents}`;
    if (!groups.has(k)) groups.set(k, { name: 'Pfand', cents: l.depositCents, qty: 0 });
    groups.get(k).qty += l.quantity || 1;
  }
  const disc = (order.lines || []).find((l) => l.discountCents > 0);
  let out = disc ? `${order.number} (${disc.discountLabel || 'Rabatt'}):` : `${order.number}:`;
  let first = true;
  for (const g of groups.values()) {
    const part = `${first ? ' ' : '; '}${g.qty}× ${g.name} ${(g.cents / 100).toFixed(2).replace('.', ',')}`;
    if ((out + part).length > max) return out.length + 2 <= max ? `${out}${first ? ' ' : '; '}…`.slice(0, max) : `${out.slice(0, max - 1)}…`;
    out += part;
    first = false;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Beleg für Gäste (freiwillig, ohne TSE; die App ist keine Kasse, weil sie kein Bargeld annimmt)

// Nur für bezahlte oder erstattete Bestellungen. Enthält, was auf eine Kleinbetragsrechnung gehört:
// Name und Anschrift des Verkäufers, Datum, Menge und Bezeichnung, Endbetrag und Steuersatz.
// Allergene als kurzer Text für die Bar (Häkchen nach LMIV plus Freitext)
function allergenText(d) {
  const names = (d.allergenCodes || []).map((c) => (ALLERGENS.find((a) => a.id === c) || {}).name).filter(Boolean);
  const free = String(d.allergens || '').trim();
  return [...names, free].filter(Boolean).join(', ');
}

// Zusatzstoff-Hinweise als Texte für Gäste („chininhaltig“, „mit Farbstoff“)
function additiveTexts(d) {
  return (d.additiveCodes || []).map((c) => (ZUSATZSTOFFE.find((z) => z.id === c) || {}).text).filter(Boolean);
}

function receiptView(event, order) {
  const p = order.payment || {};
  if (!p.amountCents || !['paid', 'refunded'].includes(p.status)) return null;
  const cur = p.currency || (event.settings && event.settings.currency) || 'EUR';
  const orgs = event.organizations || [];
  const bySeller = new Map();
  const seller = (id) => {
    if (!bySeller.has(id)) {
      const o = orgs.find((x) => x.id === id) || {};
      bySeller.set(id, { name: o.name || '', address: o.address || '', taxId: o.taxId || '', lines: [], vat: new Map(), totalCents: 0 });
    }
    return bySeller.get(id);
  };
  const add = (sl, name, qty, unit, rate, extra = {}) => {
    const total = unit * qty;
    sl.lines.push({ name, quantity: qty, unitCents: unit, totalCents: total, vatRate: rate == null ? null : Number(rate), ...extra });
    sl.totalCents += total;
    if (total) {
      const k = rate == null ? '' : String(Number(rate));
      const v = sl.vat.get(k) || { vatRate: rate == null ? null : Number(rate), grossCents: 0 };
      v.grossCents += total;
      sl.vat.set(k, v);
    }
  };
  const free = [];
  for (const l of order.lines || []) {
    const qty = l.quantity || 1;
    if (l.unitPriceCents > 0) add(seller(l.sellerOrgId || ''), l.name, qty, l.unitPriceCents, l.vatRate, l.discountCents > 0 ? { listPriceCents: l.listPriceCents, discountCents: l.discountCents, discountLabel: l.discountLabel || '' } : {});
    else free.push({ name: l.name, quantity: qty, sponsors: (l.sponsors || []).map((x) => x.name).filter(Boolean) });
    if (l.depositCents > 0) add(seller(l.sellerOrgId || ''), `Pfand ${l.name}`, qty, l.depositCents, l.depositVatRate);
  }
  const sellers = [...bySeller.values()].map((sl) => ({
    ...sl,
    vat: [...sl.vat.values()].map((v) => ({ ...v, ...splitVat(v.grossCents, v.vatRate) })).sort((a, b) => (b.vatRate || 0) - (a.vatRate || 0)),
  }));
  const dep = depositSummary(order);
  return {
    number: order.number,
    eventName: event.name || '',
    test: !!order.test,
    paidAt: p.paidAt || order.createdAt,
    currency: cur,
    status: p.status,
    method: PAYMENT_METHOD_LABELS[p.method] || '',
    transactionCode: p.transactionCode || '',
    sellers,
    free,
    totalCents: p.amountCents,
    depositReturns: (p.depositReturns || []).map((r) => ({ at: r.at, units: r.units, cents: r.cents, method: RETURN_METHOD_LABELS[r.method] || '' })),
    depositDonations: (p.depositDonations || []).map((r) => ({ at: r.at, units: r.units, cents: r.cents })),
    depositOpenUnits: dep.openUnits,
    refundedAt: p.status === 'refunded' ? p.refundedAt || null : null,
    refundReason: p.status === 'refunded' ? p.refundReason || '' : '',
  };
}

// ---------------------------------------------------------------------------
// DATEV-Export (Buchungsstapel im DATEV-Format, Formatversion 700, Kategorie 21)

function datevSettings(event) {
  const raw = (event.settings && event.settings.datev) || {};
  const chart = DATEV_CHARTS[raw.chart] ? raw.chart : 'SKR03';
  const def = DATEV_CHARTS[chart];
  const acc = (k) => (/^\d{4,8}$/.test(String(raw[k] || '').trim()) ? String(raw[k]).trim() : def[k]);
  const sellers = {};
  for (const [id, v] of Object.entries(raw.sellers || {})) {
    sellers[id] = { advisorNumber: String((v && v.advisorNumber) || '').replace(/\D/g, '').slice(0, 7), clientNumber: String((v && v.clientNumber) || '').replace(/\D/g, '').slice(0, 5) };
  }
  return { chart, transit: acc('transit'), revenue19: acc('revenue19'), revenue7: acc('revenue7'), revenue0: acc('revenue0'), sellers };
}

const berlinParts = (iso) => {
  const parts = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' }).formatToParts(new Date(iso));
  const get = (t) => (parts.find((x) => x.type === t) || {}).value;
  return { d: get('day'), m: get('month'), y: get('year') };
};

// Buchungen eines Verkäufers: je Bestellung, Steuersatz und Tag eine Buchung Geldtransit an Erlöse
// (Soll), Erstattungen und Pfandrückgaben als Gegenbuchung (Haben) am Tag der Erstattung.
function datevBookings(event, orders, sellerOrgId) {
  const cfg = datevSettings(event);
  const account = (rate) => (Number(rate) === 19 ? cfg.revenue19 : Number(rate) === 7 ? cfg.revenue7 : cfg.revenue0);
  const rows = salesRows(event, orders).filter((r) => (r.sellerOrgId || '') === (sellerOrgId || ''));
  const m = new Map();
  const put = (at, sign, r, cents, text) => {
    const date = berlinParts(at);
    const k = `${r.number}|${r.vatRate}|${sign}|${date.y}${date.m}${date.d}`;
    if (!m.has(k)) m.set(k, { at, date, sign, number: r.number, vatRate: r.vatRate, account: account(r.vatRate), cents: 0, text: '' });
    const b = m.get(k);
    b.cents += cents;
    b.text = text;
  };
  for (const r of rows) {
    const code = r.transactionCode ? ` SumUp ${r.transactionCode}` : '';
    if (r.kind === 'deposit_return') { put(r.paidAt, 'H', r, -r.grossCents, `Pfandrückgabe ${r.number}${code}`); continue; }
    put(r.paidAt, 'S', r, r.grossCents, `Verkauf ${r.number}${code}`);
    if (r.paymentStatus === 'refunded') put(r.refundedAt || r.paidAt, 'H', r, r.grossCents, `Erstattung ${r.number}${code}`);
  }
  return [...m.values()].filter((b) => b.cents > 0).sort((a, b) => String(a.at).localeCompare(String(b.at)) || a.number.localeCompare(b.number));
}

// Liefert den Dateiinhalt (Text) oder wirft { code, message }, wenn Berater- oder Mandantennummer fehlen.
function datevCsv(event, orders, sellerOrgId, { now = new Date() } = {}) {
  const cfg = datevSettings(event);
  const sel = cfg.sellers[sellerOrgId] || {};
  if (!sel.advisorNumber || !sel.clientNumber) {
    const err = new Error('Für diesen Verkäufer fehlen Berater- und Mandantennummer (Auswertung & Export, DATEV).');
    err.code = 'datev_numbers';
    throw err;
  }
  const bookings = datevBookings(event, orders, sellerOrgId);
  const q = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const pad = (n, l = 2) => String(n).padStart(l, '0');
  const created = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}${pad(now.getMilliseconds(), 3)}`;
  const ymd = (d) => `${d.y}${d.m}${d.d}`;
  const first = bookings.length ? bookings[0].date : berlinParts(now.toISOString());
  const last = bookings.length ? bookings[bookings.length - 1].date : first;
  const orgName = ((event.organizations || []).find((o) => o.id === sellerOrgId) || {}).name || '';
  const header = ['"EXTF"', 700, 21, q('Buchungsstapel'), 13, created, '', q('RE'), q(''), q(''), sel.advisorNumber, sel.clientNumber, `${first.y}0101`, cfg.transit.length, ymd(first), ymd(last), q(`${event.name || 'Veranstaltung'} ${orgName}`.slice(0, 30)), q(''), 1, 0, 0, q('EUR'), '', q(''), '', '', q(cfg.chart === 'SKR04' ? '04' : '03'), '', '', q(''), q('')];
  const cols = ['Umsatz (ohne Soll/Haben-Kz)', 'Soll/Haben-Kennzeichen', 'WKZ Umsatz', 'Kurs', 'Basis-Umsatz', 'WKZ Basis-Umsatz', 'Konto', 'Gegenkonto (ohne BU-Schlüssel)', 'BU-Schlüssel', 'Belegdatum', 'Belegfeld 1', 'Belegfeld 2', 'Skonto', 'Buchungstext'];
  const lines = [header.join(';'), cols.join(';')];
  for (const b of bookings) {
    lines.push([(b.cents / 100).toFixed(2).replace('.', ','), q(b.sign), q('EUR'), '', '', q(''), cfg.transit, b.account, q(''), `${b.date.d}${b.date.m}`, q(b.number.slice(0, 36)), q(''), '', q(b.text.slice(0, 60))].join(';'));
  }
  return { text: `${lines.join('\r\n')}\r\n`, bookings: bookings.length, from: ymd(first), until: ymd(last) };
}

// DATEV erwartet Windows-1252 (ANSI). Zeichen außerhalb werden zu „?“.
function toWindows1252(str) {
  const special = { 0x20ac: 0x80, 0x201a: 0x82, 0x201e: 0x84, 0x2026: 0x85, 0x2013: 0x96, 0x2014: 0x97, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95 };
  const out = Buffer.alloc(str.length * 2);
  let n = 0;
  for (const ch of str) {
    const c = ch.codePointAt(0);
    out[n++] = c < 0x80 || (c >= 0xa0 && c <= 0xff) ? c : special[c] || 0x3f;
  }
  return out.subarray(0, n);
}

// Hat die Veranstaltung echte Verkäufe? Dann darf sie wegen der Aufbewahrungspflicht nicht gelöscht werden.
function hasRecordedSales(orders) {
  return orders.some((o) => !o.test && o.payment && o.payment.amountCents > 0 && (['paid', 'refunded'].includes(o.payment.status) || (o.payment.attempts || []).some((a) => a.status === 'paid')));
}

module.exports = {
  discountFor,
  groupDiscountInfo,
  discountPercentOf,
  uniqueSlug,
  slugFromName,
  DEFAULT_DONATION,
  DONATION_TYPES,
  donationSettings,
  isValidIban,
  formatIban,
  epcPayload,
  publicDonation,
  monitorDonation,
  GROUP_DEFAULTS,
  GROUP_ACCESS,
  WORKFLOWS,
  ITEM_KINDS,
  ITEM_KIND_INFO,
  kindOf,
  PAYMENT_MODES,
  PAYMENT_TIMINGS,
  PAYMENT_STATUSES,
  PAYMENT_SETTLED,
  PAYMENT_DONE,
  guestPageUrlOk,
  PAYMENT_METHOD_LABELS,
  SUMUP_METHODS,
  splitVat,
  salesRows,
  depositSummary,
  allocateDepositReturn,
  depositSwapUnits,
  applyDepositSwap,
  receiptView,
  allergenText,
  additiveTexts,
  ZUSATZSTOFFE,
  datevSettings,
  datevBookings,
  datevCsv,
  toWindows1252,
  DATEV_CHARTS,
  DEFAULT_DATEV,
  salesTotals,
  hasRecordedSales,
  checkoutDescription,
  DEFAULT_PAYMENT,
  ALLERGENS,
  ALLERGEN_IDS,
  isPaidItem,
  depositOf,
  hasCharge,
  depositVatRate,
  DEFAULT_RETENTION_DAYS,
  DEFAULT_PRIVACY_TEXT,
  privacySettings,
  privacyText,
  purgeDueAt,
  purgeOrderPersonalData,
  features,
  FEATURE_KEYS,
  migrateFeatures,
  groupOn,
  itemStation,
  paymentSettings,
  stations,
  formatPrice,
  migrateItems,
  deriveOrderStatus,
  migratePriorityGroups,
  priorityGroups,
  normalizeGroup,
  groupState,
  groupsForPerson,
  pickGroup,
  findLinkGroup,
  publicGroupInfo,
  parseLocalDateTime,
  windowState,
  exclusiveWindows,
  activeExclusiveWindow,
  exclusiveMessage,
  publicExclusiveWindows,
  hhmm,
  generateMemberCode,
  normalizeMemberCode,
  findMemberByCode,
  parseCsv,
  firstName,
  DEFAULT_MONITOR,
  monitorSettings,
  contrast,
  SPONSOR_MODES,
  INTRO_TYPES,
  DRINK_STATUSES,
  ORDER_STATUSES,
  ACTIVE_ORDER_STATUSES,
  DEFAULT_TEXTS,
  newId,
  nowIso,
  slugify,
  emptyEvent,
  emptyDrink,
  emptyOrganization,
  emptyOffer,
  resolveSponsors,
  joinNames,
  fillTemplate,
  sponsorLine,
  sponsorSnapshot,
  previewSponsorRule,
  organizationReferences,
  reassignOrganization,
  validateSponsorRule,
  validateEvent,
  blockingIssues,
  formatOrderNumber,
  publicEventView,
  duplicateEvent,
  computeStats,
  isHttpUrl,
};
