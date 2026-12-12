'use strict';
// Produktkatalog (veranstaltungsübergreifend): Vorlagen mit Kalkulation, aus denen Veranstaltungen
// Artikel kopieren, und Artikel aus Veranstaltungen, die als Vorlage gespeichert werden.
// Fachlogik ohne I/O. Gespeichert wird über repo.listCatalog/putCatalogEntry/deleteCatalogEntry.
//
// Grundsatz: Eine Veranstaltung hält immer eine Kopie mit Verweis (catalogId, catalogRev), keine
// Live-Verknüpfung. Änderungen am Katalog wirken erst, wenn sie in der Veranstaltung übernommen werden.
// Preis, Pfand, Verkäufer, Sponsoren, Bestand und Sichtbarkeit gehören der Veranstaltung und werden
// beim Abgleich nie überschrieben; im Katalog sind Preis und Pfand nur Vorschläge.

const D = require('./domain');

// Felder, die Vorlage und Artikel gemeinsam haben und beim Abgleich übernommen werden.
const TEMPLATE_FIELDS = ['name', 'shortDescription', 'ingredients', 'allergens', 'allergenCodes', 'alcoholFree', 'alcoholNote', 'imageUrl', 'story', 'recipe', 'viaMachine', 'kind', 'volume', 'vatRate', 'barcode', 'extraCostCents', 'purchaseCents'];
const FIELD_LABELS = {
  name: 'Name', shortDescription: 'Kurzbeschreibung', ingredients: 'Zutaten', allergens: 'Hinweise zu Allergenen', allergenCodes: 'Allergene',
  alcoholFree: 'Alkoholfrei', alcoholNote: 'Alkoholhinweis', imageUrl: 'Bild', story: 'Geschichte', recipe: 'Rezept', viaMachine: 'Maschine',
  kind: 'Art', volume: 'Menge', vatRate: 'Steuersatz', barcode: 'Barcode', extraCostCents: 'Verpackung und Sonstiges', purchaseCents: 'Einkaufspreis je Stück',
};
const DEFAULT_FEE_PERCENT = 1.39; // SumUp-Standardgebühr je Kartenzahlung (Stand 12/2026), änderbar im Katalog

const str = (v, max) => String(v == null ? '' : v).slice(0, max);
const centsOrNull = (v, max = 1000000) => {
  if (v === '' || v == null) return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : null;
};
const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

function emptyProduct() {
  const now = D.nowIso();
  return {
    id: D.newId('prd'),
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
    recipe: { amounts: '', steps: '', garnish: '', glass: '', items: [] },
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
  };
}

function normalizeRecipe(r) {
  const x = r && typeof r === 'object' ? r : {};
  return {
    amounts: str(x.amounts, 2000),
    steps: str(x.steps, 4000),
    garnish: str(x.garnish, 200),
    glass: str(x.glass, 100),
    items: (Array.isArray(x.items) ? x.items : []).slice(0, 30).map((i) => ({
      name: str(i && i.name, 80).trim(),
      amountMl: Math.max(0, Math.min(2000, Number(i && i.amountMl) || 0)),
      alcohol: Math.max(0, Math.min(100, Number(i && i.alcohol) || 0)),
      hand: !!(i && i.hand),
    })).filter((i) => i.name),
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
  set('allergenCodes', (v) => [...new Set((Array.isArray(v) ? v : []).filter((c) => D.ALLERGEN_IDS.includes(c)))]);
  set('alcoholFree', (v) => !!v);
  set('alcoholNote', (v) => str(v, 120));
  set('imageUrl', (v) => str(v, 500));
  set('story', (v) => str(v, 2000));
  set('recipe', normalizeRecipe);
  set('viaMachine', (v) => v !== false);
  set('kind', (v) => (D.ITEM_KINDS.includes(v) ? v : 'drink'));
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

// Einkaufspreise der Zutaten: Gebinde in ml und Preis des Gebindes in Cent.
function normalizeIngredients(list) {
  const seen = new Set();
  const out = [];
  for (const raw of (Array.isArray(list) ? list : []).slice(0, 300)) {
    const name = str(raw && raw.name, 80).trim();
    if (!name || seen.has(norm(name))) continue;
    seen.add(norm(name));
    const pack = Math.round(Number(raw.packSizeMl));
    out.push({
      id: /^ing_[a-z0-9]{4,24}$/i.test((raw && raw.id) || '') ? raw.id : D.newId('ing'),
      type: 'ingredient',
      name,
      packSizeMl: Number.isFinite(pack) && pack > 0 ? Math.min(pack, 100000) : null,
      packPriceCents: centsOrNull(raw && raw.packPriceCents),
    });
  }
  return out;
}

// Wareneinsatz je Stück: Einkaufspreis (Zukaufware) oder Summe der Rezeptzutaten, plus Verpackung.
// Liefert costCents = null, wenn nichts bekannt ist. missing = Rezeptzutaten ohne Preis.
function costOf(entity, ingredients = []) {
  const byName = new Map(ingredients.filter((i) => i.packSizeMl > 0 && i.packPriceCents != null).map((i) => [norm(i.name), i]));
  const extra = Number.isInteger(entity.extraCostCents) ? entity.extraCostCents : null;
  const missing = [];
  let recipeCents = null;
  let source = 'none';
  if (Number.isInteger(entity.purchaseCents)) {
    source = 'purchase';
  } else {
    const items = ((entity.recipe && entity.recipe.items) || []).filter((i) => Number(i.amountMl) > 0);
    for (const it of items) {
      const ing = byName.get(norm(it.name));
      if (!ing) { missing.push(it.name); continue; }
      recipeCents = (recipeCents || 0) + (Number(it.amountMl) * ing.packPriceCents) / ing.packSizeMl;
    }
    if (recipeCents != null) { recipeCents = Math.round(recipeCents); source = 'recipe'; }
  }
  const baseCents = source === 'purchase' ? entity.purchaseCents : recipeCents;
  const costCents = baseCents == null && extra == null ? null : (baseCents || 0) + (extra || 0);
  return { costCents, baseCents, extraCents: extra, recipeCents, source, missing };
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

const pick = (obj, keys) => Object.fromEntries(keys.map((k) => [k, structuredClone(obj[k])]));
const orgFor = (event, sellerName) => (sellerName ? (event.organizations || []).find((o) => norm(o.shortName) === norm(sellerName) || norm(o.name) === norm(sellerName)) : null) || null;
const sellerNameOf = (event, orgId) => { const o = (event.organizations || []).find((x) => x.id === orgId); return o ? (o.shortName || o.name || '') : ''; };

// Vorlage aus einem Artikel der Veranstaltung (neu oder als Aktualisierung einer bestehenden).
// Bei einer Aktualisierung gehen nur die gemeinsamen Felder zurück, nie Preis, Pfand, Verkäufer, Bestand.
function productFromItem(item, event, prev) {
  const fields = pick(item, TEMPLATE_FIELDS);
  if (prev) return normalizeProduct(fields, prev);
  const cat = (event.categories || []).find((c) => c.id === item.categoryId);
  return normalizeProduct({
    ...fields,
    categoryName: cat ? cat.name : '',
    sellerName: sellerNameOf(event, item.sellerOrgId),
    priceCents: item.priceCents,
    depositCents: item.depositCents,
    initialStock: item.initialStock,
    maxPerOrder: item.maxPerOrder,
  });
}

// Neuer Artikel für die Veranstaltung aus einer Vorlage. Kategorie und Verkäufer werden über den
// Namen zugeordnet; fehlt die Kategorie, legt die Veranstaltung sie an (categoriesToAdd).
function itemFromProduct(product, event, categoriesToAdd = []) {
  const item = { ...D.emptyDrink(), ...pick(product, TEMPLATE_FIELDS) };
  const allCats = [...(event.categories || []), ...categoriesToAdd];
  let cat = product.categoryName ? allCats.find((c) => norm(c.name) === norm(product.categoryName)) : null;
  if (!cat && product.categoryName) { cat = { id: D.newId('cat'), name: product.categoryName }; categoriesToAdd.push(cat); }
  item.categoryId = cat ? cat.id : (allCats[0] || {}).id || null;
  const org = orgFor(event, product.sellerName);
  item.sellerOrgId = org ? org.id : null;
  item.priceCents = product.priceCents;
  item.depositCents = product.depositCents;
  item.initialStock = product.initialStock;
  item.stock = typeof product.initialStock === 'number' ? product.initialStock : null;
  item.maxPerOrder = product.maxPerOrder;
  item.status = 'hidden';
  item.catalogId = product.id;
  item.catalogRev = product.rev;
  return item;
}

const same = (a, b) => JSON.stringify(a == null ? null : a) === JSON.stringify(b == null ? null : b);
function diffItemProduct(item, product) {
  return TEMPLATE_FIELDS.filter((k) => !same(k === 'recipe' ? normalizeRecipe(item[k]) : item[k], product[k])).map((k) => ({ field: k, label: FIELD_LABELS[k] }));
}

// Vorlage in einen bestehenden Artikel übernehmen (nur gemeinsame Felder).
function applyProductToItem(item, product) {
  return { ...item, ...pick(product, TEMPLATE_FIELDS), catalogId: product.id, catalogRev: product.rev };
}

// Einmalig: Artikel einer Veranstaltung ohne Vorlage in den Katalog übernehmen. Gleiche Namen
// werden verknüpft statt doppelt angelegt. Liefert neue Vorlagen und die Verknüpfungen.
function importEventItems(event, products) {
  const created = [];
  const links = [];
  const pool = products.filter((p) => p.type === 'product' && !p.archived);
  for (const item of event.drinks || []) {
    if (item.catalogId || !String(item.name || '').trim()) continue;
    let p = [...pool, ...created].find((x) => norm(x.name) === norm(item.name));
    if (!p) { p = productFromItem(item, event); created.push(p); }
    links.push({ itemId: item.id, catalogId: p.id, catalogRev: p.rev });
  }
  return { created, links };
}

module.exports = {
  TEMPLATE_FIELDS, FIELD_LABELS, DEFAULT_FEE_PERCENT,
  emptyProduct, normalizeProduct, validateProduct, normalizeIngredients, normalizeRecipe,
  costOf, calc, productView, productFromItem, itemFromProduct, diffItemProduct, applyProductToItem, importEventItems,
};
