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
    additiveCodes: [], // Zusatzstoff-Hinweise von Hand; die der Zutaten kommen beim Paket dazu
    alcoholFree: false,
    alcoholNote: '',
    imageUrl: '',
    story: '',
    recipe: { amounts: '', steps: '', garnish: '', glass: '', gefaess: '', items: [], zubereitung: '', eisGlas: null, eisMixen: null, werkzeug: '', zeitSekunden: null },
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

// Zubereitungsart: Name für die Bar und geschätzte Verdünnung durch Schmelzwasser (Anteil der
// Flüssigkeit), daraus der Alkoholgehalt im Glas. Richtwerte, Bauen und Maschine ohne Verdünnung.
const ZUBEREITUNGEN = {
  bauen: { name: 'Im Glas bauen', verduennung: 0 },
  shaken: { name: 'Shaken', verduennung: 0.25 },
  ruehren: { name: 'Rühren', verduennung: 0.2 },
  blenden: { name: 'Blenden', verduennung: 0.3 },
  maschine: { name: 'Cocktailmaschine', verduennung: 0 },
};
const EIS_ML_JE_G = 1.1; // Eis im Glas verdrängt etwa 1,1 ml je g (Füllmengen-Prüfung)

// Eiszeile: Eis aus den Zutaten (meist Material in g), Menge mit Einheit oder Portion („Schaufel“)
function normalizeEis(e) {
  if (!e || typeof e !== 'object') return null;
  const name = str(e.name, 80).trim();
  const menge = Z.zahl(e.menge);
  if (!name || !(menge > 0)) return null;
  return { name, menge: Math.min(Math.round(menge * 1000) / 1000, 100000), einheit: str(e.einheit || 'g', 30).trim() || 'g' };
}

// Rezeptzeilen der Planung: Menge mit Einheit (ml, cl, l, g, kg, Stück oder eine Portion der Zutat,
// z. B. „Sprühstoß“). Ältere Zeilen mit amountMl werden zu Menge in ml. gast = Zeile erscheint im
// Vorschlag „Zutaten für Gäste“ (Standard ja). Eis steht nie in den Zeilen, sondern in eisGlas/eisMixen.
function normalizeRecipe(r) {
  const x = r && typeof r === 'object' ? r : {};
  const zeit = Math.floor(Number(x.zeitSekunden));
  return {
    amounts: str(x.amounts, 2000),
    steps: str(x.steps, 4000),
    garnish: str(x.garnish, 200),
    glass: str(x.glass, 100),
    gefaess: str(x.gefaess, 80).trim(), // Glas oder Becher aus dem Material (Name), zählt mit 1 Stück in den Wareneinsatz
    zubereitung: ZUBEREITUNGEN[x.zubereitung] ? x.zubereitung : '',
    eisGlas: normalizeEis(x.eisGlas), // bleibt im Getränk: Kosten, Einkauf, Füllmenge
    eisMixen: normalizeEis(x.eisMixen), // zum Shaken oder Rühren, danach weg: Kosten und Einkauf
    werkzeug: str(x.werkzeug, 200).trim(),
    zeitSekunden: x.zeitSekunden !== '' && x.zeitSekunden != null && zeit > 0 ? Math.min(zeit, 3600) : null,
    items: (Array.isArray(x.items) ? x.items : []).slice(0, 30).map((i) => {
      const legacy = i && i.menge == null && i.amountMl != null;
      const menge = Z.zahl(legacy ? i.amountMl : i && i.menge);
      return {
        name: str(i && i.name, 80).trim(),
        menge: menge > 0 ? Math.min(Math.round(menge * 1000) / 1000, 100000) : 0,
        einheit: str(legacy ? 'ml' : (i && i.einheit) || 'ml', 30).trim() || 'ml',
        alcohol: Math.max(0, Math.min(100, Number(i && i.alcohol) || 0)),
        hand: !!(i && i.hand),
        gast: !(i && i.gast === false),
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
  set('additiveCodes', (v) => [...new Set((Array.isArray(v) ? v : []).filter((c) => V.ZUSATZSTOFF_IDS.includes(c)))]);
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
  const rezept = normalizeRecipe(entity.recipe);
  const missing = [];
  const einheitFehler = [];
  const hinweise = [];
  let recipeCents = null;
  let eisCents = null;
  let source = 'none';
  if (Number.isInteger(entity.purchaseCents)) {
    source = 'purchase';
  } else {
    const zeilen = [...rezept.items.filter((i) => i.menge > 0), ...[rezept.eisGlas, rezept.eisMixen].filter(Boolean).map((e) => ({ ...e, eis: true }))];
    for (const it of zeilen) {
      const ing = byName.get(norm(it.name));
      const preis = ing && Z.kalkPreis(ing);
      if (!preis) { missing.push(it.name); continue; }
      const m = Z.inGrundeinheit(it.menge, it.einheit, ing);
      if (m.fehler) { einheitFehler.push(`${it.name}: ${m.fehler}`); missing.push(it.name); continue; }
      const c = (m.menge * preis.preisCents) / preis.gebinde;
      recipeCents = (recipeCents || 0) + c;
      if (it.eis) eisCents = (eisCents || 0) + c;
    }
    if (recipeCents != null) { recipeCents = Math.round(recipeCents); source = 'recipe'; }
    if (eisCents != null) eisCents = Math.round(eisCents);
  }
  // Gefäß: 1 Stück aus dem Material, Mehrweg zählt nicht
  let gefaessCents = null;
  if (rezept.gefaess) {
    const g = byName.get(norm(rezept.gefaess));
    const preis = g && Z.kalkPreis(g);
    if (g && g.mehrweg) hinweise.push(`${g.name} ist Mehrweg und zählt nicht in den Wareneinsatz.`);
    else if (!preis) missing.push(rezept.gefaess);
    else if (g.einheit !== 'stueck') einheitFehler.push(`${g.name}: Gefäß braucht die Grundeinheit Stück`);
    else gefaessCents = Math.round(preis.preisCents / preis.gebinde);
    const ml = fluessigMl(rezept, byName);
    const eisG = eisGramm(rezept.eisGlas, byName);
    const belegt = ml + eisG * EIS_ML_JE_G;
    if (g && g.fuellmengeMl && belegt > g.fuellmengeMl) {
      hinweise.push(eisG
        ? `Rezept hat ${Math.round(ml)} ml und ${Math.round(eisG)} g Eis (zusammen etwa ${Math.round(belegt)} ml), ${g.name} fasst ${g.fuellmengeMl} ml.`
        : `Rezept hat ${Math.round(ml)} ml, ${g.name} fasst ${g.fuellmengeMl} ml.`);
    }
  }
  const baseCents = source === 'purchase' ? entity.purchaseCents : recipeCents;
  const parts = [baseCents, extra, gefaessCents];
  const costCents = parts.every((x) => x == null) ? null : parts.reduce((a, x) => a + (x || 0), 0);
  return { costCents, baseCents, extraCents: extra, gefaessCents, eisCents, recipeCents, source, missing, einheitFehler, hinweise };
}

// Flüssigkeit eines Rezepts in ml (Zeilen, deren Zutat in ml gemessen wird)
function fluessigMl(rezept, byName) {
  return rezept.items.reduce((sum, it) => {
    const ing = byName.get(norm(it.name));
    const m = Z.inGrundeinheit(it.menge, it.einheit, ing);
    const istMl = !m.fehler && (ing ? ing.einheit === 'ml' : m.basis === 'ml');
    return sum + (istMl ? m.menge : 0);
  }, 0);
}
// Eis einer Eiszeile in g (0, wenn die Eiszutat nicht in g gemessen wird, z. B. Eiskugel in Stück)
function eisGramm(eis, byName) {
  if (!eis) return 0;
  const ing = byName.get(norm(eis.name));
  const m = Z.inGrundeinheit(eis.menge, eis.einheit, ing);
  const istG = !m.fehler && (ing ? ing.einheit === 'g' : m.basis === 'g');
  return istG ? m.menge : 0;
}

// Was Gäste aus dem Rezept erfahren, berechnet aus den Zutaten: Allergene, Zusatzstoff-Hinweise,
// geschätzter Alkoholgehalt und ein Vorschlag für „Zutaten für Gäste“. Eis, Gefäß und Material
// erscheinen dort nie. Nur Vorschläge: Beim Paket werden Allergene und Hinweise mit denen von Hand
// vereint, die Zutatenliste nur genommen, wenn keine von Hand eingetragen ist.
function gastInfo(entity, ingredients = []) {
  const byName = new Map(ingredients.map((i) => [norm(i.name), Z.normalizeIngredient(i)]));
  const rezept = normalizeRecipe(entity.recipe);
  const allergene = new Set();
  const zusatzstoffe = new Set();
  const zutaten = [];
  const ohneAlkoholAngabe = [];
  let ml = 0;
  let alkMl = 0;
  for (const it of rezept.items) {
    const ing = byName.get(norm(it.name));
    if (ing) {
      ing.allergene.forEach((a) => allergene.add(a));
      ing.zusatzstoffe.forEach((z) => zusatzstoffe.add(z));
    }
    if (it.gast && !(ing && ing.art === 'material') && !zutaten.some((n) => norm(n) === norm(it.name))) zutaten.push(it.name);
    const m = Z.inGrundeinheit(it.menge, it.einheit, ing);
    const istMl = !m.fehler && (ing ? ing.einheit === 'ml' : m.basis === 'ml');
    if (!istMl || !(m.menge > 0)) continue;
    ml += m.menge;
    const vol = ing && ing.alkoholVol != null ? ing.alkoholVol : it.alcohol;
    if ((!ing || ing.alkoholVol == null) && !it.alcohol) ohneAlkoholAngabe.push(it.name);
    alkMl += (m.menge * (vol || 0)) / 100;
  }
  const verduennung = (ZUBEREITUNGEN[rezept.zubereitung] || { verduennung: 0 }).verduennung;
  const alkoholVol = ml > 0 ? Math.round(((alkMl / (ml * (1 + verduennung))) * 100) * 2) / 2 : null;
  const warnungen = [];
  if (entity.alcoholFree && alkMl > 0) warnungen.push('Als alkoholfrei markiert, aber Zutaten enthalten Alkohol.');
  if (!entity.alcoholFree && ml > 0 && alkMl === 0 && !ohneAlkoholAngabe.length) warnungen.push('Keine Zutat enthält Alkohol. Als alkoholfrei markieren?');
  return {
    allergenCodes: V.ALLERGEN_IDS.filter((a) => allergene.has(a)),
    additiveCodes: V.ZUSATZSTOFF_IDS.filter((z) => zusatzstoffe.has(z)),
    additiveTexts: V.ZUSATZSTOFFE.filter((z) => zusatzstoffe.has(z.id) || (entity.additiveCodes || []).includes(z.id)).map((z) => z.text), // mit denen von Hand, so sehen es Gäste
    alkoholVol: alkMl > 0 ? alkoholVol : ml > 0 ? 0 : null,
    ohneAlkoholAngabe,
    zutatenVorschlag: zutaten,
    warnungen,
  };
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
  return { ...p, cost, gast: gastInfo(p, ingredients), calc: calc({ priceCents: p.priceCents, vatRate: p.vatRate, costCents: cost.costCents, feePercent, targetCostPercent: p.targetCostPercent }) };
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

// Eiszeile als Text für die Bar: „Eis im Glas: 1 Schaufel Crushed Ice (ca. 180 g)“
function eisText(label, eis, byName) {
  if (!eis) return '';
  const g = eisGramm(eis, byName);
  const portion = !Z.einheitKey(eis.einheit);
  return `${label}: ${Z.mengenText(eis.menge, eis.einheit)} ${eis.name}${portion && g ? ` (ca. ${Math.round(g)} g)` : ''}`;
}

// Rezept in der Form der Veranstaltung (vertrag/paket.js: Zeilen in ganzen ml für Kalkulation am
// Stand und Cocktailmaschine). Zeilen in g, Stück oder unter 1 ml werden „von Hand“ mit 0 ml.
// Eis, Zubereitungsart und Werkzeug kommen als Text dazu, damit die Bar sie ohne neue Felder sieht.
function rezeptFuerVeranstaltung(recipe, ingredients) {
  const r = normalizeRecipe(recipe);
  const byName = new Map((ingredients || []).map((i) => [norm(i.name), Z.normalizeIngredient(i)]));
  const items = r.items.map((it) => {
    const ing = byName.get(norm(it.name));
    const m = Z.inGrundeinheit(it.menge, it.einheit, ing);
    const istMl = !m.fehler && (ing ? ing.einheit === 'ml' : m.basis === 'ml');
    const ml = istMl ? Math.round(m.menge) : 0;
    const alcohol = ing && ing.alkoholVol != null ? ing.alkoholVol : it.alcohol;
    return { name: it.name, amountMl: ml, alcohol, hand: it.hand || ml < 1 };
  });
  const amounts = [r.items.length ? mengenTextAus(r.items) : r.amounts, eisText('Eis im Glas', r.eisGlas, byName), eisText('Eis zum Mixen', r.eisMixen, byName)].filter(Boolean).join(' · ');
  const kopf = [r.zubereitung ? ZUBEREITUNGEN[r.zubereitung].name : '', r.werkzeug ? `Werkzeug: ${r.werkzeug}` : ''].filter(Boolean).join(' · ');
  const steps = [kopf ? `${kopf}.` : '', r.steps].filter(Boolean).join(' ');
  return { amounts, steps, garnish: r.garnish, glass: r.gefaess || r.glass, items };
}

// Bedarf je Stück eines Rezepts: Map id → { id, name, art, einheit, menge, ing } in der Grundeinheit.
// Rezeptzeilen, Eis (mit Zuschlag für Schmelzen in der Kühlbox), Gefäß (1 Stück, auch Mehrweg: es muss mit);
// Zukaufware ohne Rezeptzeilen ist selbst 1 Stück. ohneAlkohol = Zeilen mit Alkohol weglassen (Variante ohne Alkohol).
function bedarfJeStueck(p, byName, { eisZuschlagProzent = 0, ohneAlkohol = false } = {}, warnungen = []) {
  const r = normalizeRecipe(p.recipe);
  const out = new Map();
  const add = (ing, m, art) => {
    const cur = out.get(ing.id) || { id: ing.id, name: ing.name, art: art || ing.art, einheit: ing.einheit, menge: 0, ing };
    cur.menge += m;
    out.set(ing.id, cur);
  };
  const zeile = (it, faktor = 1) => {
    const ing = byName.get(norm(it.name));
    if (!ing) { warnungen.push(`${p.name}: „${it.name}“ steht nicht in der Zutatenliste und fehlt im Warenkorb.`); return; }
    const m = Z.inGrundeinheit(it.menge, it.einheit, ing);
    if (m.fehler) { warnungen.push(`${p.name}: ${it.name}: ${m.fehler}.`); return; }
    if (m.menge > 0) add(ing, m.menge * faktor);
  };
  const items = r.items.filter((it) => it.menge > 0);
  if (!items.length && !r.eisGlas && !r.eisMixen) {
    out.set(p.id, { id: p.id, name: p.name, art: 'artikel', einheit: 'stueck', menge: 1, ing: null });
  } else {
    for (const it of items) {
      const ing = byName.get(norm(it.name));
      const vol = ing && ing.alkoholVol != null ? ing.alkoholVol : it.alcohol;
      if (ohneAlkohol && vol > 0) continue;
      zeile(it);
    }
    for (const e of [r.eisGlas, r.eisMixen].filter(Boolean)) zeile(e, 1 + (Number(eisZuschlagProzent) || 0) / 100);
  }
  if (r.gefaess) {
    const g = byName.get(norm(r.gefaess));
    if (!g) warnungen.push(`${p.name}: Gefäß „${r.gefaess}“ steht nicht in der Materialliste.`);
    else if (g.einheit === 'stueck') add(g, 1);
  }
  return out;
}

// Warenkorb für eine Veranstaltung: geplante Stückzahl je Rezept → Bedarf je Zutat, mit Reserve, auf ganze
// Gebinde aufgerundet (Gebinde aus dem Kalkulationspreis). Liefert { zeilen, warnungen, summeCents }.
// zeilen in der Form des Vertrags (vertrag/paket.js) plus kostenCents, preisFehlt (nur für die Anzeige).
function warenkorbAus(products, ingredients, { stueck = {}, reserveProzent = 0, eisZuschlagProzent = 0 } = {}) {
  const byName = new Map((ingredients || []).map((i) => { const n = Z.normalizeIngredient(i); return [norm(n.name), n]; }));
  const warnungen = [];
  const summe = new Map();
  for (const p of products) {
    const n = Math.max(0, Math.floor(Number(stueck[p.id]) || 0));
    if (!n) { warnungen.push(`${p.name}: keine Stückzahl, nicht im Warenkorb.`); continue; }
    for (const b of bedarfJeStueck(p, byName, { eisZuschlagProzent }, warnungen).values()) {
      const cur = summe.get(b.id) || { ...b, menge: 0, preis: b.ing ? Z.kalkPreis(b.ing) : p.purchaseCents != null ? { gebinde: 1, preisCents: p.purchaseCents } : null };
      cur.menge += b.menge * n;
      summe.set(b.id, cur);
    }
  }
  let summeCents = 0;
  const zeilen = [...summe.values()].sort((a, b) => (a.art === b.art ? a.name.localeCompare(b.name, 'de') : ['zutat', 'material', 'artikel'].indexOf(a.art) - ['zutat', 'material', 'artikel'].indexOf(b.art))).map((z) => {
    const bedarf = Math.round(z.menge * 1000) / 1000;
    const ziel = bedarf * (1 + (Number(reserveProzent) || 0) / 100);
    const gebinde = z.art === 'artikel' ? null : z.preis && z.preis.gebinde > 0 ? z.preis.gebinde : null;
    const gebindeAnzahl = gebinde ? Math.ceil(ziel / gebinde - 1e-9) : null;
    const menge = gebinde ? Math.round(gebindeAnzahl * gebinde * 1000) / 1000 : Math.ceil(ziel - 1e-9);
    const kostenCents = z.preis ? Math.round((menge * z.preis.preisCents) / z.preis.gebinde) : null;
    if (kostenCents != null && !(z.ing && z.ing.mehrweg)) summeCents += kostenCents;
    return { id: z.id, name: z.name, art: z.art, einheit: z.einheit, gebinde, gebindeAnzahl, menge, bedarf, kostenCents, mehrweg: !!(z.ing && z.ing.mehrweg), preisFehlt: !z.preis };
  });
  return { zeilen, warnungen, summeCents };
}

// Soll-Verbrauch aus den Verkäufen einer Verbrauchsdatei mit den heutigen Rezepten, verglichen mit dem
// gezählten Verbrauch je Warenkorb-Zeile. Ohne Eis-Zuschlag (der ist Schmelzen, kein Verbrauch im Glas).
function verbrauchAuswerten(abschluss, products, ingredients) {
  const byName = new Map((ingredients || []).map((i) => { const n = Z.normalizeIngredient(i); return [norm(n.name), n]; }));
  const soll = new Map();
  const unbekannt = [];
  for (const v of abschluss.verkauft || []) {
    const p = v.catalogId ? products.find((x) => x.id === v.catalogId) : null;
    if (!p) { if (v.anzahl) unbekannt.push(v.name); continue; }
    const mit = bedarfJeStueck(p, byName, {});
    const ohne = v.ohneAlkohol ? bedarfJeStueck(p, byName, { ohneAlkohol: true }) : null;
    for (const b of mit.values()) soll.set(b.id, (soll.get(b.id) || 0) + b.menge * (v.anzahl - v.ohneAlkohol));
    if (ohne) for (const b of ohne.values()) soll.set(b.id, (soll.get(b.id) || 0) + b.menge * v.ohneAlkohol);
  }
  const zeilen = (abschluss.warenkorb || []).map((z) => {
    const s = soll.has(z.id) ? Math.round(soll.get(z.id) * 1000) / 1000 : null;
    const ist = z.verbrauch;
    const differenz = s != null && ist != null ? Math.round((ist - s) * 1000) / 1000 : null;
    return { ...z, soll: s, differenz, differenzProzent: differenz != null && s > 0 ? Math.round((differenz / s) * 1000) / 10 : null };
  });
  return { zeilen, unbekannt, verkauftGesamt: (abschluss.verkauft || []).reduce((a, v) => a + v.anzahl, 0) };
}

function paketAus(products, ingredients, { feePercent, veranstaltung = '', warenkorb = null } = {}) {
  return {
    typ: V.TYP,
    formatVersion: V.FORMAT_VERSION,
    paketId: newId('pkt'),
    erstelltAm: nowIso(),
    veranstaltung: { name: String(veranstaltung || '').slice(0, 120) },
    kalkulation: { kartengebuehrProzent: feePercent },
    artikel: products.map((p) => {
      const cost = costOf(p, ingredients);
      const gast = gastInfo(p, ingredients);
      const felder = pick(p, TEMPLATE_FIELDS);
      felder.allergenCodes = V.ALLERGEN_IDS.filter((a) => (p.allergenCodes || []).includes(a) || gast.allergenCodes.includes(a));
      felder.additiveCodes = V.ZUSATZSTOFF_IDS.filter((z) => (p.additiveCodes || []).includes(z) || gast.additiveCodes.includes(z));
      if (!(p.ingredients || []).length && p.kind !== 'merch') felder.ingredients = gast.zutatenVorschlag;
      if (!p.alcoholFree && !String(p.alcoholNote || '').trim() && gast.alkoholVol > 0) felder.alcoholNote = `ca. ${String(gast.alkoholVol).replace('.', ',')} % vol`;
      return {
        exportId: p.id,
        rezeptRev: p.rev,
        artikelIds: (p.herkunftArtikelIds || []).slice(-50),
        kostenStatus: cost.costCents == null ? 'unbekannt' : cost.missing.length ? 'teilweise' : 'vollstaendig',
        fehlendePreise: cost.missing,
        felder: { ...felder, recipe: rezeptFuerVeranstaltung(p.recipe, ingredients), costCents: cost.costCents },
        vorschlaege: pick(p, V.VORSCHLAG_FELDER),
      };
    }),
    // Warenkorb in der Form des Vertrags (ohne Kosten, die bleiben in der Planung)
    warenkorb: (warenkorb ? warenkorb.zeilen : []).map((z) => ({ id: z.id, name: z.name, art: z.art, einheit: z.einheit, gebinde: z.gebinde, gebindeAnzahl: z.gebindeAnzahl, menge: z.menge, bedarf: z.bedarf })),
  };
}

module.exports = {
  TEMPLATE_FIELDS, FIELD_LABELS, DEFAULT_FEE_PERCENT, ZUBEREITUNGEN,
  emptyProduct, normalizeProduct, validateProduct, normalizeIngredients, normalizeRecipe,
  costOf, gastInfo, warenkorbAus, verbrauchAuswerten, calc, productView, productFromItem, importEventExport, paketAus, rezeptFuerVeranstaltung, mengenTextAus,
};
