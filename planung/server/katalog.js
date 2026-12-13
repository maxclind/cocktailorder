'use strict';
// Planung: Rezepte (mit Kalkulation) und Zutatenpreise. Fachlogik ohne Ein-/Ausgabe.
//
// Die Planung ist ein eigenes Programm mit eigener Datenbank (planung/server/). Mit der Veranstaltung
// verbindet sie nur der Dateivertrag in vertrag/paket.js: Sie erzeugt Veranstaltungspakete und liest
// Exportdateien von Veranstaltungen. Kein Import aus server/ (test/planung-trennung.test.js prüft das).

const crypto = require('node:crypto');
const V = require('../../vertrag/paket');
const Z = require('./zutaten');

const newId = (prefix) => `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
const nowIso = () => new Date().toISOString();

// Felder, die Rezept und Artikel gemeinsam haben (ohne Wareneinsatz, den rechnet die Planung).
const TEMPLATE_FIELDS = V.PAKET_FELDER.filter((k) => k !== 'costCents');
const FIELD_LABELS = V.FELD_NAMEN;
const DEFAULT_FEE_PERCENT = 1.39; // SumUp-Standardgebühr je Kartenzahlung (Stand 12/2026), änderbar im Katalog

const str = (v, max) => String(v == null ? '' : v).slice(0, max);
const centsOrNull = (v, max = 1000000) => {
  if (v === '' || v == null) return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : null;
};
const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

function emptyProduct() {
  const now = nowIso();
  return {
    id: newId('prd'),
    type: 'product',
    rev: 1,
    archived: false,
    createdAt: now,
    updatedAt: now,
    name: '',
    shortDescription: '',
    ingredients: [],
    allergens: '',
    allergenCodes: [],
    alcoholFree: false,
    alcoholNote: '',
    imageUrl: '',
    story: '',
    recipe: { amounts: '', steps: '', garnish: '', glass: '', gefaess: '', items: [] },
    viaMachine: true,
    kind: 'drink',
    volume: '',
    vatRate: null,
    barcode: '',
    categoryName: '', // Kategorie über den Namen, weil Kategorien je Veranstaltung angelegt sind
    sellerName: '', // Standard-Verkäufer über Kurzname oder Name der Organisation
    priceCents: null, // Vorschlag für neue Veranstaltungen
    depositCents: null, // Vorschlag
    initialStock: null,
    maxPerOrder: null,
    extraCostCents: null, // Verpackung, Garnitur, Sonstiges je Stück
    purchaseCents: null, // Einkaufspreis je Stück (Zukaufware); ersetzt die Rezeptkosten
    targetCostPercent: null, // Ziel-Wareneinsatzquote in % vom Netto-Preis, daraus der Preisvorschlag
    note: '', // interne Notiz zur Kalkulation
    herkunftArtikelIds: [], // Artikel-IDs aus Veranstaltungs-Exporten, aus denen das Rezept stammt (Verknüpfung beim Import)
  };
}

// Rezeptzeilen der Planung: Menge mit Einheit (ml, cl, l, g, kg, Stück oder eine Portion der Zutat,
// z. B. „Sprühstoß“). Ältere Zeilen mit amountMl werden zu Menge in ml.
function normalizeRecipe(r) {
  const x = r && typeof r === 'object' ? r : {};
  return {
    amounts: str(x.amounts, 2000),
    steps: str(x.steps, 4000),
    garnish: str(x.garnish, 200),
    glass: str(x.glass, 100),
    gefaess: str(x.gefaess, 80).trim(), // Glas oder Becher aus dem Material (Name), zählt mit 1 Stück in den Wareneinsatz
    items: (Array.isArray(x.items) ? x.items : []).slice(0, 30).map((i) => {
      const legacy = i && i.menge == null && i.amountMl != null;
      const menge = Z.zahl(legacy ? i.amountMl : i && i.menge);
      return {
        name: str(i && i.name, 80).trim(),
        menge: menge > 0 ? Math.min(Math.round(menge * 1000) / 1000, 100000) : 0,
        einheit: str(legacy ? 'ml' : (i && i.einheit) || 'ml', 30).trim() || 'ml',
        alcohol: Math.max(0, Math.min(100, Number(i && i.alcohol) || 0)),
        hand: !!(i && i.hand),
      };
    }).filter((i) => i.name),
  };
}

// Eingabe aus der Administration in saubere Form bringen. prev = bisheriger Stand (für id, rev, Zeiten).
function normalizeProduct(input, prev) {
  const base = prev ? { ...prev } : emptyProduct();
  const x = input && typeof input === 'object' ? input : {};
  const out = { ...base };
  const set = (k, fn) => { if (k in x) out[k] = fn(x[k]); };
  set('name', (v) => str(v, 80).trim());
  set('shortDescription', (v) => str(v, 300));
  set('ingredients', (v) => (Array.isArray(v) ? v : String(v || '').split(/\n|,/)).map((s) => str(s, 80).trim()).filter(Boolean).slice(0, 40));
  set('allergens', (v) => str(v, 300));
  set('allergenCodes', (v) => [...new Set((Array.isArray(v) ? v : []).filter((c) => V.ALLERGEN_IDS.includes(c)))]);
  set('alcoholFree', (v) => !!v);
  set('alcoholNote', (v) => str(v, 120));
  set('imageUrl', (v) => str(v, 500));
  set('story', (v) => str(v, 2000));
  set('recipe', (v) => {
    const r = normalizeRecipe(v);
    if (r.items.length) r.amounts = mengenTextAus(r.items); // Text für die Bar aus den Zeilen
    return r;
  });
  set('viaMachine', (v) => v !== false);
  set('kind', (v) => (V.ITEM_KINDS.includes(v) ? v : 'drink'));
  set('volume', (v) => str(v, 20));
  set('vatRate', (v) => (v === '' || v == null || ![0, 7, 19].includes(Number(v)) ? null : Number(v)));
  set('barcode', (v) => String(v || '').replace(/\s/g, '').slice(0, 40));
  set('categoryName', (v) => str(v, 60).trim());
  set('sellerName', (v) => str(v, 80).trim());
  set('priceCents', (v) => { const c = centsOrNull(v); return c ? c : null; });
  set('depositCents', (v) => { const c = centsOrNull(v, 10000); return c ? c : null; });
  set('initialStock', (v) => (v === '' || v == null ? null : Math.max(0, Math.floor(Number(v))) || 0));
  set('maxPerOrder', (v) => (Number(v) > 0 ? Math.floor(Number(v)) : null));
  set('extraCostCents', (v) => centsOrNull(v));
  set('purchaseCents', (v) => centsOrNull(v));
  set('targetCostPercent', (v) => (v === '' || v == null || !(Number(v) > 0 && Number(v) <= 100) ? null : Math.round(Number(v) * 10) / 10));
  set('note', (v) => str(v, 1000));
  set('archived', (v) => !!v);
  out.type = 'product';
  return out;
}

function validateProduct(p, others = []) {
  const issues = [];
  if (!p.name) issues.push('Bitte einen Namen eingeben.');
  const clash = others.find((o) => o.id !== p.id && o.type === 'product' && !o.archived && norm(o.name) === norm(p.name));
  if (p.name && clash) issues.push(`Im Katalog gibt es schon „${clash.name}“.`);
  return issues;
}

// Zutaten (Liste) in saubere Form bringen; gleiche Namen nur einmal. Details in zutaten.js.
function normalizeIngredients(list) {
  const seen = new Set();
  const out = [];
  for (const raw of (Array.isArray(list) ? list : []).slice(0, 500)) {
    const ing = Z.normalizeIngredient(raw);
    if (!ing.name || seen.has(norm(ing.name))) continue;
    seen.add(norm(ing.name));
    out.push(ing);
  }
  return out;
}

// Wareneinsatz je Stück: Einkaufspreis (Zukaufware) oder Summe der Rezeptzutaten, plus Verpackung.
// Liefert costCents = null, wenn nichts bekannt ist. missing = Rezeptzutaten ohne Preis,
// einheitFehler = Zeilen, deren Einheit nicht zur Zutat passt (z. B. g bei einer Zutat in ml).
function costOf(entity, ingredients = []) {
  const byName = new Map(ingredients.map((i) => [norm(i.name), Z.normalizeIngredient(i)]));
  const extra = Number.isInteger(entity.extraCostCents) ? entity.extraCostCents : null;
  const missing = [];
  const einheitFehler = [];
  const hinweise = [];
  let recipeCents = null;
  let source = 'none';
  if (Number.isInteger(entity.purchaseCents)) {
    source = 'purchase';
  } else {
    const items = normalizeRecipe(entity.recipe).items.filter((i) => i.menge > 0);
    for (const it of items) {
      const ing = byName.get(norm(it.name));
      const preis = ing && Z.kalkPreis(ing);
      if (!preis) { missing.push(it.name); continue; }
      const m = Z.inGrundeinheit(it.menge, it.einheit, ing);
      if (m.fehler) { einheitFehler.push(`${it.name}: ${m.fehler}`); missing.push(it.name); continue; }
      recipeCents = (recipeCents || 0) + (m.menge * preis.preisCents) / preis.gebinde;
    }
    if (recipeCents != null) { recipeCents = Math.round(recipeCents); source = 'recipe'; }
  }
  // Gefäß: 1 Stück aus dem Material, Mehrweg zählt nicht
  const rezept = normalizeRecipe(entity.recipe);
  let gefaessCents = null;
  if (rezept.gefaess) {
    const g = byName.get(norm(rezept.gefaess));
    const preis = g && Z.kalkPreis(g);
    if (g && g.mehrweg) hinweise.push(`${g.name} ist Mehrweg und zählt nicht in den Wareneinsatz.`);
    else if (!preis) missing.push(rezept.gefaess);
    else if (g.einheit !== 'stueck') einheitFehler.push(`${g.name}: Gefäß braucht die Grundeinheit Stück`);
    else gefaessCents = Math.round(preis.preisCents / preis.gebinde);
    const ml = rezept.items.reduce((sum, it) => {
      const m = Z.inGrundeinheit(it.menge, it.einheit, byName.get(norm(it.name)));
      const istMl = !m.fehler && (byName.get(norm(it.name)) ? byName.get(norm(it.name)).einheit === 'ml' : m.basis === 'ml');
      return sum + (istMl ? m.menge : 0);
    }, 0);
    if (g && g.fuellmengeMl && ml > g.fuellmengeMl) hinweise.push(`Rezept hat ${Math.round(ml)} ml, ${g.name} fasst ${g.fuellmengeMl} ml.`);
  }
  const baseCents = source === 'purchase' ? entity.purchaseCents : recipeCents;
  const parts = [baseCents, extra, gefaessCents];
  const costCents = parts.every((x) => x == null) ? null : parts.reduce((a, x) => a + (x || 0), 0);
  return { costCents, baseCents, extraCents: extra, gefaessCents, recipeCents, source, missing, einheitFehler, hinweise };
}

// Kalkulation für einen Brutto-Preis. Rundung auf Cent; Quote mit einer Nachkommastelle.
function calc({ priceCents, vatRate, costCents, feePercent = DEFAULT_FEE_PERCENT, targetCostPercent = null }) {
  const out = { priceCents: priceCents || null, netCents: null, vatCents: null, feeCents: null, marginCents: null, costPercent: null, suggestedPriceCents: null };
  const vat = vatRate == null ? null : Number(vatRate);
  if (targetCostPercent && costCents != null && vat != null) {
    const gross = (costCents / (targetCostPercent / 100)) * (1 + vat / 100);
    out.suggestedPriceCents = Math.ceil(Math.round(gross) / 10) * 10; // auf 10 Cent aufrunden
  }
  if (!priceCents || vat == null) return out;
  out.netCents = Math.round((priceCents * 100) / (100 + vat));
  out.vatCents = priceCents - out.netCents;
  out.feeCents = Math.round((priceCents * (Number(feePercent) || 0)) / 100);
  if (costCents != null) {
    out.marginCents = out.netCents - costCents - out.feeCents;
    out.costPercent = out.netCents > 0 ? Math.round((costCents / out.netCents) * 1000) / 10 : null;
  }
  return out;
}

function productView(p, ingredients, feePercent) {
  const cost = costOf(p, ingredients);
  return { ...p, cost, calc: calc({ priceCents: p.priceCents, vatRate: p.vatRate, costCents: cost.costCents, feePercent, targetCostPercent: p.targetCostPercent }) };
}

const pick = (obj, keys) => Object.fromEntries(keys.map((k) => [k, structuredClone(obj[k] === undefined ? null : obj[k])]));
const sellerNameOf = (event, orgId) => { const o = (event.organizations || []).find((x) => x.id === orgId); return o ? (o.shortName || o.name || '') : ''; };

// Rezept aus einem Artikel einer exportierten Veranstaltung („Veranstaltung exportieren“).
// Ein von Hand eingetragener Wareneinsatz wird zum Einkaufspreis je Stück.
function productFromItem(item, event) {
  const fields = pick(item, TEMPLATE_FIELDS);
  if (Number.isInteger(item.costCents)) fields.purchaseCents = item.costCents;
  const cat = (event.categories || []).find((c) => c.id === item.categoryId);
  const p = normalizeProduct({
    ...fields,
    categoryName: cat ? cat.name : '',
    sellerName: sellerNameOf(event, item.sellerOrgId),
    priceCents: item.priceCents,
    depositCents: item.depositCents,
    initialStock: item.initialStock,
    maxPerOrder: item.maxPerOrder,
  });
  p.herkunftArtikelIds = [String(item.id || '')].filter((x) => /^[a-z]{2,5}_[A-Za-z0-9]{4,40}$/.test(x));
  return p;
}

// Exportdatei einer Veranstaltung lesen ({ exportedAt, event }) und Rezepte vorschlagen.
// Artikel mit Rezept-ID, die es hier schon gibt, werden übersprungen. Gleiche Namen werden nicht
// doppelt angelegt; die Artikel-ID kommt dann als Herkunft zum vorhandenen Rezept.
function importEventExport(datei, products) {
  const event = datei && typeof datei === 'object' && datei.event && typeof datei.event === 'object' ? datei.event : null;
  if (!event || !Array.isArray(event.drinks)) return { ok: false, fehler: 'Das ist keine Exportdatei einer Veranstaltung („Auswertung & Export“ → „Veranstaltung exportieren“).' };
  const created = [];
  const updated = new Map();
  const pool = products.filter((p) => p.type === 'product');
  let skipped = 0;
  for (const item of event.drinks.slice(0, 500)) {
    if (!String(item.name || '').trim()) continue;
    if (item.catalogId && pool.some((p) => p.id === item.catalogId)) { skipped += 1; continue; }
    const same = [...pool.filter((p) => !p.archived), ...created].find((x) => norm(x.name) === norm(item.name));
    if (!same) { created.push(productFromItem(item, event)); continue; }
    const target = created.includes(same) ? same : (updated.get(same.id) || structuredClone(same));
    target.herkunftArtikelIds = [...new Set([...(target.herkunftArtikelIds || []), String(item.id || '')])].filter((x) => /^[a-z]{2,5}_[A-Za-z0-9]{4,40}$/.test(x)).slice(-50);
    if (!created.includes(same)) updated.set(same.id, target);
  }
  return { ok: true, eventName: String(event.name || ''), created, updated: [...updated.values()], skipped };
}

// Veranstaltungspaket (vertrag/paket.js) aus ausgewählten Rezepten.
// Rezeptzeilen als Mengentext für die Bar: „4 cl Weißer Rum, 2 Sprühstoß Angostura“
function mengenTextAus(items) {
  return (items || []).filter((x) => x && x.name).map((x) => {
    const m = Z.mengenText(x.menge, x.einheit);
    return `${m ? `${m} ` : ''}${x.name}${x.hand ? ' (von Hand)' : ''}`;
  }).join(', ');
}

// Rezept in der Form der Veranstaltung (vertrag/paket.js: Zeilen in ganzen ml für Kalkulation am
// Stand und Cocktailmaschine). Zeilen in g, Stück oder unter 1 ml werden „von Hand“ mit 0 ml.
function rezeptFuerVeranstaltung(recipe, ingredients) {
  const r = normalizeRecipe(recipe);
  const byName = new Map((ingredients || []).map((i) => [norm(i.name), Z.normalizeIngredient(i)]));
  const items = r.items.map((it) => {
    const ing = byName.get(norm(it.name));
    const m = Z.inGrundeinheit(it.menge, it.einheit, ing);
    const istMl = !m.fehler && (ing ? ing.einheit === 'ml' : m.basis === 'ml');
    const ml = istMl ? Math.round(m.menge) : 0;
    return { name: it.name, amountMl: ml, alcohol: it.alcohol, hand: it.hand || ml < 1 };
  });
  return { amounts: r.amounts || mengenTextAus(r.items), steps: r.steps, garnish: r.garnish, glass: r.gefaess || r.glass, items };
}

function paketAus(products, ingredients, { feePercent, veranstaltung = '' } = {}) {
  return {
    typ: V.TYP,
    formatVersion: V.FORMAT_VERSION,
    paketId: newId('pkt'),
    erstelltAm: nowIso(),
    veranstaltung: { name: String(veranstaltung || '').slice(0, 120) },
    kalkulation: { kartengebuehrProzent: feePercent },
    artikel: products.map((p) => {
      const cost = costOf(p, ingredients);
      return {
        exportId: p.id,
        rezeptRev: p.rev,
        artikelIds: (p.herkunftArtikelIds || []).slice(-50),
        kostenStatus: cost.costCents == null ? 'unbekannt' : cost.missing.length ? 'teilweise' : 'vollstaendig',
        fehlendePreise: cost.missing,
        felder: { ...pick(p, TEMPLATE_FIELDS), recipe: rezeptFuerVeranstaltung(p.recipe, ingredients), costCents: cost.costCents },
        vorschlaege: pick(p, V.VORSCHLAG_FELDER),
      };
    }),
    warenkorb: [],
  };
}

module.exports = {
  TEMPLATE_FIELDS, FIELD_LABELS, DEFAULT_FEE_PERCENT,
  emptyProduct, normalizeProduct, validateProduct, normalizeIngredients, normalizeRecipe,
  costOf, calc, productView, productFromItem, importEventExport, paketAus, rezeptFuerVeranstaltung, mengenTextAus,
};
