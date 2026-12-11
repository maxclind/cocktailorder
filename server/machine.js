'use strict';
// Cocktailmaschine (CocktailBerry) und Zutatenbestand: reine Fachlogik ohne Ein-/Ausgabe.
//
// - settings.machine: Betriebsart, Größen, Stärken, Schwellen für Hinweise, Rangliste, Bezahlort
// - event.ingredientStock: Bestand pro Zutat (Lager + angebrochen an der Bar + Flasche in der Maschine)
// - Bestellpositionen bekommen line.choice (Größe, Stärke, alkoholfrei) und line.machine (Auftragsstatus)
//
// Verfügbarkeit hängt am Gesamtbestand. Die Flasche in der Maschine löst nur den Hinweis
// „Flasche wechseln“ aus (Max' Vorgabe 2026-12-11).

const MACHINE_MODES = ['off', 'simulator', 'addon', 'api'];
const PAYMENT_AT = ['app', 'machine'];
const STOCK_UNITS = ['ml', 'portion'];
const JOB_STATES = ['queued', 'sent', 'preparing', 'done', 'error', 'manual'];

const DEFAULT_MACHINE = {
  mode: 'off', // off | simulator | addon (Addon auf der Maschine holt ab) | api (App spricht die CocktailBerry-API an)
  url: '', // Adresse der Maschine für mode=api, z. B. http://cocktailberry.local
  autoReady: true, // Bestellung wird abholbereit, sobald die Maschine fertig meldet
  requireGlass: true, // nur auslösen, wenn die Maschine ein Glas erkennt (Glaserkennung/Waage)
  swapWarnDrinks: 3, // Hinweis „Flasche wechseln“, wenn die Maschinenflasche für weniger Drinks reicht
  lowWarnDrinks: 10, // Hinweis „wird knapp“, wenn der Gesamtbestand für weniger Drinks reicht
  sizes: [{ id: 'normal', label: 'Normal', volumeMl: 0 }], // 0 = Rezeptmenge
  strengths: [{ id: 'normal', label: 'Normal', factor: 1 }],
  allowVirgin: true, // Gäste dürfen „ohne Alkohol“ wählen (nur bei Drinks mit alkoholfreier Variante)
  leaderboard: false, // Rangliste der Sponsoren auf dem Abholmonitor
  leaderboardHours: 24,
  paymentAt: 'app', // app = nur die Bestell-App kassiert, Bezahlung an der Maschine muss aus sein
};

const clampInt = (v, lo, hi, dflt) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};
const normName = (s) => String(s || '').trim().toLowerCase();
const slugId = (s, prefix) => `${prefix}_${normName(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || Math.random().toString(36).slice(2, 8)}`;

function machineOn(event) {
  const f = (event && event.settings && event.settings.features) || {};
  return !!f.machine;
}

function machineSettings(event, { raw = false } = {}) {
  const m = { ...DEFAULT_MACHINE, ...((event && event.settings && event.settings.machine) || {}) };
  if (!MACHINE_MODES.includes(m.mode)) m.mode = 'off';
  if (!raw && !machineOn(event)) m.mode = 'off';
  if (!PAYMENT_AT.includes(m.paymentAt)) m.paymentAt = 'app';
  m.autoReady = m.autoReady !== false;
  m.requireGlass = m.requireGlass !== false;
  m.allowVirgin = m.allowVirgin !== false;
  m.leaderboard = !!m.leaderboard;
  m.swapWarnDrinks = clampInt(m.swapWarnDrinks, 0, 100, 3);
  m.lowWarnDrinks = clampInt(m.lowWarnDrinks, 0, 1000, 10);
  m.leaderboardHours = clampInt(m.leaderboardHours, 0, 24 * 14, 24);
  m.url = String(m.url || '').trim();
  m.sizes = normalizeChoices(m.sizes, 'size');
  m.strengths = normalizeChoices(m.strengths, 'strength');
  return m;
}

function normalizeChoices(list, kind) {
  const out = (Array.isArray(list) ? list : [])
    .map((x) => ({
      id: String(x.id || slugId(x.label, kind)).slice(0, 40),
      label: String(x.label || '').trim().slice(0, 30),
      ...(kind === 'size' ? { volumeMl: clampInt(x.volumeMl, 0, 1000, 0) } : { factor: Math.min(3, Math.max(0, Number(x.factor) || 0)) }),
    }))
    .filter((x) => x.label)
    .slice(0, 6);
  if (!out.length) return kind === 'size' ? [{ id: 'normal', label: 'Normal', volumeMl: 0 }] : [{ id: 'normal', label: 'Normal', factor: 1 }];
  return out;
}

// ---------------------------------------------------------------- Bestand pro Zutat

function emptyIngredient(name, { hand = false } = {}) {
  return {
    id: slugId(name, 'ing'),
    name: String(name || '').trim().slice(0, 60),
    unit: hand ? 'portion' : 'ml', // ml (Flaschen) oder portion (z. B. Basilikum, Eis)
    bottleMl: hand ? 0 : 700, // Inhalt einer vollen Flasche
    fullBottles: 0, // geschlossene Flaschen im Lager
    openMl: 0, // angebrochen an der Bar (ml bzw. Portionen)
    inMachine: false, // steckt eine Flasche dieser Zutat in der Maschine?
    machineMl: 0, // Füllstand der Maschinenflasche (meldet die Maschine, sonst gerechnet)
  };
}

function normalizeStock(list) {
  const seen = new Set();
  const out = [];
  for (const x of Array.isArray(list) ? list : []) {
    const name = String(x.name || '').trim().slice(0, 60);
    if (!name || seen.has(normName(name))) continue;
    seen.add(normName(name));
    const unit = STOCK_UNITS.includes(x.unit) ? x.unit : 'ml';
    out.push({
      id: String(x.id || slugId(name, 'ing')).slice(0, 40),
      name,
      unit,
      bottleMl: unit === 'ml' ? clampInt(x.bottleMl, 0, 5000, 700) : 0,
      fullBottles: clampInt(x.fullBottles, 0, 10000, 0),
      openMl: Math.max(0, Number(x.openMl) || 0),
      inMachine: unit === 'ml' && !!x.inMachine,
      machineMl: unit === 'ml' && x.inMachine ? Math.max(0, Number(x.machineMl) || 0) : 0,
    });
  }
  return out.slice(0, 200);
}

function stockOf(event) { return Array.isArray(event.ingredientStock) ? event.ingredientStock : (event.ingredientStock = []); }
function findStock(event, name) { return stockOf(event).find((s) => normName(s.name) === normName(name)) || null; }
function totalOf(s) { return (s.unit === 'ml' ? s.fullBottles * s.bottleMl : s.fullBottles) + s.openMl + (s.inMachine ? s.machineMl : 0); }

// Zutaten aus allen Rezepten, die noch keinen Bestandseintrag haben
function missingStockEntries(event) {
  const out = [];
  for (const d of event.drinks || []) {
    for (const it of (d.recipe && d.recipe.items) || []) {
      if (!it.name || findStock(event, it.name) || out.some((x) => normName(x.name) === normName(it.name))) continue;
      out.push(emptyIngredient(it.name, { hand: !!it.hand && !it.amountMl }));
    }
  }
  return out;
}

// ---------------------------------------------------------------- Wahl am Gast-Gerät

const recipeItems = (drink) => ((drink && drink.recipe && Array.isArray(drink.recipe.items)) ? drink.recipe.items : []);
const recipeVolume = (drink) => recipeItems(drink).reduce((n, x) => n + (Number(x.amountMl) || 0), 0);
const hasAlcohol = (drink) => recipeItems(drink).some((x) => (Number(x.alcohol) || 0) > 0);
// Alkoholfreie Variante möglich: Drink enthält Alkohol und hat dazu alkoholfreie Zutaten
const virginPossible = (drink) => hasAlcohol(drink) && recipeItems(drink).some((x) => !(Number(x.alcohol) > 0) && Number(x.amountMl) > 0);

function viaMachine(event, drink) {
  return machineSettings(event).mode !== 'off' && (drink.kind || 'drink') === 'drink' && drink.viaMachine !== false && recipeVolume(drink) > 0;
}

// Prüft die Wahl des Gastes und liefert die Werte für Maschine und Bestand.
function resolveChoice(event, drink, input = {}) {
  const m = machineSettings(event);
  if (!machineOn(event) || recipeVolume(drink) <= 0) return null;
  const size = m.sizes.find((x) => x.id === input.sizeId) || m.sizes[0];
  const strength = m.strengths.find((x) => x.id === input.strengthId) || m.strengths[0];
  const virgin = !!input.virgin && m.allowVirgin && virginPossible(drink);
  const base = recipeVolume(drink);
  return {
    sizeId: size.id,
    sizeLabel: size.label,
    strengthId: strength.id,
    strengthLabel: strength.label,
    virgin,
    volumeMl: size.volumeMl || base,
    alcoholFactor: virgin ? 0 : strength.factor,
  };
}

function choiceText(choice) {
  if (!choice) return '';
  const parts = [];
  if (choice.sizeLabel && choice.sizeId !== 'normal') parts.push(choice.sizeLabel);
  if (choice.virgin) parts.push('ohne Alkohol');
  else if (choice.strengthLabel && choice.strengthId !== 'normal') parts.push(choice.strengthLabel);
  return parts.join(', ');
}

// Verbrauch je Zutat für eine Position. Wie CocktailBerry: Alkoholische Zutaten mit dem Faktor,
// danach alles auf die gewünschte Menge skalieren. Handzutaten ohne Menge zählen als 1 Portion.
function recipeUse(drink, choice) {
  const items = recipeItems(drink);
  const base = recipeVolume(drink);
  const factor = choice ? choice.alcoholFactor : 1;
  const raw = items.map((x) => {
    const ml = Number(x.amountMl) || 0;
    const alcoholic = (Number(x.alcohol) || 0) > 0;
    return { name: x.name, hand: !!x.hand, alcoholic, ml: alcoholic ? ml * factor : ml };
  });
  const rawSum = raw.reduce((n, x) => n + x.ml, 0);
  const target = choice && choice.volumeMl ? choice.volumeMl : base;
  const scale = rawSum > 0 ? target / rawSum : 1;
  return raw.map((x) => ({ name: x.name, hand: x.hand, alcoholic: x.alcoholic, ml: Math.round(x.ml * scale * 10) / 10, portions: x.ml > 0 ? 0 : 1 }));
}

const needOf = (s, use) => (s.unit === 'portion' ? (use.portions || (use.ml > 0 ? 1 : 0)) : use.ml);

// Wie viele Drinks gehen mit dem Gesamtbestand noch (Standardwahl)? Infinity = nicht begrenzt.
function drinksLeft(event, drink) {
  let left = Infinity;
  for (const u of recipeUse(drink, null)) {
    const s = findStock(event, u.name);
    if (!s) continue;
    const need = needOf(s, u);
    if (need > 0) left = Math.min(left, Math.floor(totalOf(s) / need + 1e-9));
  }
  return left;
}

// Zutaten, die für einen Drink (Standardwahl) nicht mehr reichen
function missingFor(event, drink) {
  return recipeUse(drink, null).filter((u) => {
    const s = findStock(event, u.name);
    const need = s ? needOf(s, u) : 0;
    return s && need > 0 && totalOf(s) + 1e-9 < need;
  }).map((u) => u.name);
}

// Nicht machbar = eine Zutat reicht im Gesamtbestand nicht mehr für einen Drink
function unavailableDrinkIds(event) {
  if (!stockOf(event).length) return new Set();
  return new Set((event.drinks || []).filter((d) => recipeVolume(d) > 0 && drinksLeft(event, d) < 1).map((d) => d.id));
}

// Bestand abbuchen. Bei Maschinen-Drinks zuerst aus der Maschinenflasche, sonst aus der angebrochenen
// Flasche an der Bar; reicht die nicht, wird eine volle Flasche aus dem Lager angebrochen.
// Liefert einen Beleg, damit ein Storno genau das zurückgeben kann.
function consume(event, drink, choice, { machine = false } = {}) {
  const record = [];
  for (const u of recipeUse(drink, choice)) {
    const s = findStock(event, u.name);
    if (!s) continue;
    let need = needOf(s, u);
    if (!(need > 0)) continue;
    const r = { name: s.name, machine: 0, open: 0, opened: 0, short: 0 };
    if (machine && s.inMachine && !u.hand) {
      const take = Math.min(need, s.machineMl);
      s.machineMl = round1(s.machineMl - take); r.machine = take; need -= take;
    }
    while (need > 0) {
      if (s.openMl <= 0 && s.fullBottles > 0) {
        s.fullBottles -= 1; s.openMl = round1(s.openMl + (s.unit === 'ml' ? s.bottleMl : 1)); r.opened += 1;
      }
      const take = Math.min(need, s.openMl);
      if (take <= 0) { r.short = round1(need); break; }
      s.openMl = round1(s.openMl - take); r.open = round1(r.open + take); need -= take;
    }
    record.push(r);
  }
  return record;
}

function restore(event, record) {
  for (const r of record || []) {
    const s = findStock(event, r.name);
    if (!s) continue;
    if (r.machine && s.inMachine) s.machineMl = round1(s.machineMl + r.machine);
    else if (r.machine) s.openMl = round1(s.openMl + r.machine);
    if (r.open) s.openMl = round1(s.openMl + r.open);
  }
}
const round1 = (n) => Math.round(n * 10) / 10;

// Flaschenwechsel an der Maschine: Rest kommt zu den angebrochenen Flaschen, eine volle aus dem Lager rein.
function swapBottle(event, name) {
  const s = findStock(event, name);
  if (!s) return { ok: false, reason: 'unknown' };
  if (!s.inMachine) return { ok: false, reason: 'not_in_machine' };
  if (s.fullBottles < 1) return { ok: false, reason: 'no_bottle' };
  s.openMl = round1(s.openMl + s.machineMl);
  s.fullBottles -= 1;
  s.machineMl = s.bottleMl;
  return { ok: true, stock: s };
}

// Hinweise für die Bar. Bedarf = größte Menge, die ein Drink dieser Veranstaltung von der Zutat braucht.
function stockAlerts(event) {
  const m = machineSettings(event, { raw: true });
  const alerts = [];
  for (const s of stockOf(event)) {
    let need = 0;
    for (const d of event.drinks || []) {
      if (d.status !== 'published') continue;
      for (const u of recipeUse(d, null)) if (normName(u.name) === normName(s.name)) need = Math.max(need, needOf(s, u));
    }
    if (!(need > 0)) continue;
    const total = totalOf(s);
    const left = Math.floor(total / need + 1e-9);
    if (left < 1) alerts.push({ kind: 'out', name: s.name, drinksLeft: 0, text: `${s.name} ist aufgebraucht.` });
    else if (left < m.lowWarnDrinks) alerts.push({ kind: 'low', name: s.name, drinksLeft: left, text: `${s.name} wird knapp: noch ca. ${left} Drinks.` });
    if (machineOn(event) && s.inMachine && s.machineMl < need * Math.max(1, m.swapWarnDrinks)) {
      const inBottle = Math.floor(s.machineMl / need + 1e-9);
      alerts.push({ kind: 'swap', name: s.name, drinksLeft: inBottle, canSwap: s.fullBottles > 0, text: `Flasche ${s.name} in der Maschine wechseln (reicht noch für ${inBottle} ${inBottle === 1 ? 'Drink' : 'Drinks'}).` });
    }
  }
  const order = { out: 0, swap: 1, low: 2 };
  return alerts.sort((a, b) => order[a.kind] - order[b.kind]);
}

// Füllstände, die die Maschine meldet, übernehmen (Name passt, sonst neue Zutat anlegen)
function applyMachineLevels(event, bottles) {
  const reported = new Set();
  for (const b of Array.isArray(bottles) ? bottles : []) {
    const name = String(b.name || b.ingredient || '').trim();
    if (!name) continue;
    let s = findStock(event, name);
    if (!s) { s = emptyIngredient(name); stockOf(event).push(s); }
    s.unit = 'ml';
    s.inMachine = true;
    s.machineMl = Math.max(0, Number(b.levelMl ?? b.fill_level ?? b.level) || 0);
    if (Number(b.capacityMl ?? b.bottle_volume) > 0) s.bottleMl = Math.round(Number(b.capacityMl ?? b.bottle_volume));
    reported.add(normName(name));
  }
  // Was die Maschine nicht mehr meldet, steckt nicht mehr drin
  if (reported.size) for (const s of stockOf(event)) if (s.inMachine && !reported.has(normName(s.name))) { s.openMl = round1(s.openMl + s.machineMl); s.inMachine = false; s.machineMl = 0; }
}

// ---------------------------------------------------------------- Rangliste (Team-Gag)

function leaderboard(event, orders, { hours = 24, now = Date.now() } = {}) {
  const since = hours > 0 ? now - hours * 3600 * 1000 : 0;
  const counts = new Map();
  for (const o of orders) {
    if (o.test || o.status === 'cancelled' || Date.parse(o.createdAt) < since) continue;
    for (const l of o.lines || []) {
      if ((l.kind || 'drink') !== 'drink') continue;
      for (const sp of l.sponsors || []) {
        const key = sp.orgId || sp.name;
        const cur = counts.get(key) || { orgId: sp.orgId || null, name: sp.shortName || sp.name, count: 0 };
        cur.count += l.quantity || 1;
        counts.set(key, cur);
      }
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------- Prüfung

function validateMachine(event, issue, paymentMode) {
  if (!machineOn(event)) return [];
  const out = [];
  const m = machineSettings(event, { raw: true });
  if (m.mode === 'api' && !/^https?:\/\//.test(m.url)) out.push(issue('settings.machine.url', 'Für die direkte Anbindung fehlt die Adresse der Maschine (http://…).'));
  if (m.paymentAt === 'machine' && paymentMode !== 'none') out.push(issue('settings.machine.paymentAt', 'Bezahlung an der Maschine und in der Bestell-App gleichzeitig: Gäste würden doppelt zahlen. Eine der beiden ausschalten.'));
  if (m.mode !== 'off' && !(event.drinks || []).some((d) => d.status === 'published' && viaMachine(event, d))) {
    out.push(issue('settings.machine.mode', 'Die Maschine ist eingeschaltet, aber kein veröffentlichter Drink hat Zutaten mit Mengen. Rezepte unter „Drinks & Kategorien“ ergänzen.', 'warning'));
  }
  return out;
}

module.exports = {
  MACHINE_MODES, PAYMENT_AT, STOCK_UNITS, JOB_STATES, DEFAULT_MACHINE,
  machineOn, machineSettings, normalizeChoices, emptyIngredient, normalizeStock, findStock, totalOf, missingStockEntries,
  recipeVolume, hasAlcohol, virginPossible, viaMachine, resolveChoice, choiceText, recipeUse, drinksLeft, unavailableDrinkIds, missingFor,
  consume, restore, swapBottle, stockAlerts, applyMachineLevels, leaderboard, validateMachine, normName,
};
