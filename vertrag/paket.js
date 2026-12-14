'use strict';
// Vertrag zwischen Planung und Veranstaltung: das Veranstaltungspaket (Datei, JSON).
//
// Planung (planung/) und Veranstaltungsserver (server/) sind zwei getrennte Programme mit eigener
// Datenbank. Sie teilen keinen Laufzeitcode außer diesem Ordner. Hier stehen nur die Form der Dateien,
// ihre Prüfung und feste Listen (Allergene, Arten, Steuersätze). Keine Abhängigkeit zu server/ oder planung/.
//
// Format 1 („veranstaltungspaket“), von der Planung erzeugt, in der Veranstaltung importiert:
// {
//   typ: 'veranstaltungspaket', formatVersion: 1, paketId: 'pkt_…', erstelltAm: ISO-Zeit,
//   veranstaltung: { name },                     // Hinweis, für welche Veranstaltung das Paket gedacht ist
//   kalkulation: { kartengebuehrProzent },        // für die Anzeige der Kalkulation am Artikel
//   artikel: [{
//     exportId: 'prd_…', rezeptRev: 3,           // Rezept in der Planung und sein Stand
//     artikelIds: ['drk_…'],                     // optional: Artikel, aus denen das Rezept stammt (Verknüpfung, nie über Namen)
//     kostenStatus: 'vollstaendig' | 'teilweise' | 'unbekannt', fehlendePreise: ['Limettensaft'],
//     felder: { name, shortDescription, ingredients, allergens, allergenCodes, additiveCodes, alcoholFree, alcoholNote, imageUrl,
//               story, recipe, viaMachine, kind, volume, vatRate, barcode, costCents },
//     (additiveCodes seit 1.20.0, Zusatzstoff-Hinweise für Gäste; ältere Pakete ohne das Feld gelten als [])
//     vorschlaege: { categoryName, sellerName, priceCents, depositCents, initialStock, maxPerOrder }  // nur für neue Artikel
//   }],
//   warenkorb: [{                                // seit 1.21.0: Ware, die zur Veranstaltung mitgeht (leer = keiner)
//     id: 'ing_…' | 'prd_…',                     // Zutat oder Material der Planung, bei Zukaufware das Rezept
//     name, art: 'zutat' | 'material' | 'artikel', einheit: 'ml' | 'g' | 'stueck',
//     gebinde: 700 | null, gebindeAnzahl: 3 | null,   // Gebindegröße in der Einheit, Zahl der Gebinde
//     menge: 2100, bedarf: 1840                  // mitzunehmen und laut Rezepten gebraucht, in der Einheit
//   }]
// }
// Eine inkompatible Änderung erhöht formatVersion; ältere Leser lehnen unbekannte Versionen ab.

const crypto = require('node:crypto');

const TYP = 'veranstaltungspaket';
const FORMAT_VERSION = 1;
const ALLERGEN_IDS = ['gluten', 'crustaceans', 'eggs', 'fish', 'peanuts', 'soy', 'milk', 'nuts', 'celery', 'mustard', 'sesame', 'sulphites', 'lupin', 'molluscs'];
// Hinweise für Gäste bei offen abgegebenen Getränken und Speisen (§ 5 LMZDV, Merkblätter der
// Lebensmittelüberwachung): Kennung, Name im Formular, Text für Gäste.
const ZUSATZSTOFFE = [
  ['farbstoff', 'Farbstoff', 'mit Farbstoff'],
  ['azofarbstoff', 'Azofarbstoff (E 102, E 104, E 110, E 122, E 124, E 129)', 'mit Farbstoff; kann Aktivität und Aufmerksamkeit bei Kindern beeinträchtigen'],
  ['konservierung', 'Konservierungsstoff', 'mit Konservierungsstoff'],
  ['antioxidation', 'Antioxidationsmittel', 'mit Antioxidationsmittel'],
  ['suessungsmittel', 'Süßungsmittel', 'mit Süßungsmittel'],
  ['phenylalanin', 'Aspartam (Phenylalaninquelle)', 'enthält eine Phenylalaninquelle'],
  ['chinin', 'Chinin', 'chininhaltig'],
  ['koffein', 'Koffein', 'koffeinhaltig'],
  ['koffeinHoch', 'Koffein über 150 mg/l', 'erhöhter Koffeingehalt, für Kinder und schwangere oder stillende Frauen nicht empfohlen'],
].map(([id, name, text]) => ({ id, name, text }));
const ZUSATZSTOFF_IDS = ZUSATZSTOFFE.map((z) => z.id);
const ITEM_KINDS = ['drink', 'snack', 'food', 'merch'];
const VAT_RATES = [0, 7, 19];
const KOSTEN_STATUS = ['vollstaendig', 'teilweise', 'unbekannt'];
const MAX_ARTIKEL = 200;
const MAX_WARENKORB = 500;
const WARENKORB_ARTEN = ['zutat', 'material', 'artikel'];
const WARENKORB_EINHEITEN = ['ml', 'g', 'stueck'];
const EINHEIT_NAMEN = { ml: 'ml', g: 'g', stueck: 'Stück' };

// Felder, die die Planung am Artikel setzt. Alles andere (Preis, Pfand, Sponsoren, Verkäufer, Station,
// Sichtbarkeit, Bestand) gehört der Veranstaltung.
const PAKET_FELDER = ['name', 'shortDescription', 'ingredients', 'allergens', 'allergenCodes', 'additiveCodes', 'alcoholFree', 'alcoholNote', 'imageUrl', 'story', 'recipe', 'viaMachine', 'kind', 'volume', 'vatRate', 'barcode', 'costCents'];
const FELD_NAMEN = {
  name: 'Name', shortDescription: 'Kurzbeschreibung', ingredients: 'Zutaten', allergens: 'Hinweise zu Allergenen', allergenCodes: 'Allergene', additiveCodes: 'Zusatzstoff-Hinweise',
  alcoholFree: 'Alkoholfrei', alcoholNote: 'Alkoholhinweis', imageUrl: 'Bild', story: 'Geschichte', recipe: 'Rezept', viaMachine: 'Maschine',
  kind: 'Art', volume: 'Menge', vatRate: 'Steuersatz', barcode: 'Barcode', costCents: 'Wareneinsatz',
};
const VORSCHLAG_FELDER = ['categoryName', 'sellerName', 'priceCents', 'depositCents', 'initialStock', 'maxPerOrder'];

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const str = (v, max) => String(v == null ? '' : v).slice(0, max);
const intOrNull = (v, min, max) => (v == null || v === '' ? null : Number.isInteger(v) && v >= min && v <= max ? v : undefined);

function normalizeRecipe(r) {
  const x = isObj(r) ? r : {};
  return {
    amounts: str(x.amounts, 2000),
    steps: str(x.steps, 4000),
    garnish: str(x.garnish, 200),
    glass: str(x.glass, 100),
    items: (Array.isArray(x.items) ? x.items : []).slice(0, 30).map((i) => ({
      name: str(i && i.name, 80).trim(),
      amountMl: Math.max(0, Math.min(2000, Math.round(Number(i && i.amountMl) || 0))),
      alcohol: Math.max(0, Math.min(100, Number(i && i.alcohol) || 0)),
      hand: !!(i && i.hand),
    })).filter((i) => i.name),
  };
}

// Felder eines Artikels in saubere Form bringen; fehler bekommt Meldungen für ungültige Werte.
function normalizeFelder(f, fehler, wo) {
  const out = {
    name: str(f.name, 80).trim(),
    shortDescription: str(f.shortDescription, 300),
    ingredients: (Array.isArray(f.ingredients) ? f.ingredients : []).map((s) => str(s, 80).trim()).filter(Boolean).slice(0, 40),
    allergens: str(f.allergens, 300),
    allergenCodes: [...new Set(Array.isArray(f.allergenCodes) ? f.allergenCodes : [])],
    additiveCodes: [...new Set(Array.isArray(f.additiveCodes) ? f.additiveCodes : [])],
    alcoholFree: !!f.alcoholFree,
    alcoholNote: str(f.alcoholNote, 120),
    imageUrl: str(f.imageUrl, 500),
    story: str(f.story, 2000),
    recipe: normalizeRecipe(f.recipe),
    viaMachine: f.viaMachine !== false,
    kind: f.kind,
    volume: str(f.volume, 20),
    vatRate: f.vatRate == null || f.vatRate === '' ? null : Number(f.vatRate),
    barcode: str(f.barcode, 40).replace(/\s/g, ''),
    costCents: intOrNull(f.costCents, 0, 1000000),
  };
  if (!out.name) fehler.push(`${wo}: Name fehlt.`);
  if (!ITEM_KINDS.includes(out.kind)) fehler.push(`${wo}: unbekannte Art „${str(f.kind, 20)}“.`);
  if (out.vatRate != null && !VAT_RATES.includes(out.vatRate)) fehler.push(`${wo}: Steuersatz ${str(f.vatRate, 10)} ist nicht erlaubt (0, 7 oder 19).`);
  const badAllergen = out.allergenCodes.filter((c) => !ALLERGEN_IDS.includes(c));
  if (badAllergen.length) fehler.push(`${wo}: unbekannte Allergene ${badAllergen.join(', ')}.`);
  const badZusatz = out.additiveCodes.filter((c) => !ZUSATZSTOFF_IDS.includes(c));
  if (badZusatz.length) fehler.push(`${wo}: unbekannte Zusatzstoff-Hinweise ${badZusatz.join(', ')}.`);
  if (out.costCents === undefined) fehler.push(`${wo}: Wareneinsatz muss eine ganze Zahl in Cent sein.`);
  return out;
}

function normalizeVorschlaege(v, fehler, wo) {
  const x = isObj(v) ? v : {};
  const out = {
    categoryName: str(x.categoryName, 60).trim(),
    sellerName: str(x.sellerName, 80).trim(),
    priceCents: intOrNull(x.priceCents, 0, 1000000),
    depositCents: intOrNull(x.depositCents, 0, 10000),
    initialStock: intOrNull(x.initialStock, 0, 1000000),
    maxPerOrder: intOrNull(x.maxPerOrder, 1, 1000),
  };
  for (const k of ['priceCents', 'depositCents', 'initialStock', 'maxPerOrder']) if (out[k] === undefined) { fehler.push(`${wo}: Vorschlag ${k} ist ungültig.`); out[k] = null; }
  return out;
}

const menge = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e9 ? Math.round(v * 1000) / 1000 : undefined);

// Eine Zeile des Warenkorbs prüfen (auch für die Verbrauchsdatei, vertrag/verbrauch.js)
function normalizeWarenkorbZeile(z, fehler, wo) {
  if (!isObj(z)) { fehler.push(`${wo}: Angaben fehlen.`); return null; }
  const out = {
    id: str(z.id, 40),
    name: str(z.name, 80).trim(),
    art: WARENKORB_ARTEN.includes(z.art) ? z.art : 'zutat',
    einheit: z.einheit,
    gebinde: z.gebinde == null ? null : menge(z.gebinde),
    gebindeAnzahl: z.gebindeAnzahl == null ? null : Number.isInteger(z.gebindeAnzahl) && z.gebindeAnzahl >= 0 ? z.gebindeAnzahl : undefined,
    menge: menge(z.menge),
    bedarf: z.bedarf == null ? null : menge(z.bedarf),
  };
  if (!/^(ing|prd)_[a-z0-9]{4,24}$/i.test(out.id)) fehler.push(`${wo}: Kennung fehlt oder ist ungültig.`);
  if (!out.name) fehler.push(`${wo}: Name fehlt.`);
  if (!WARENKORB_EINHEITEN.includes(out.einheit)) fehler.push(`${wo}: unbekannte Einheit „${str(z.einheit, 20)}“.`);
  for (const k of ['gebinde', 'gebindeAnzahl', 'menge', 'bedarf']) if (out[k] === undefined) { fehler.push(`${wo}: ${k} ist ungültig.`); out[k] = null; }
  if (out.gebinde === 0) out.gebinde = null;
  return out;
}

function normalizeWarenkorb(list, fehler) {
  if (list == null) return [];
  if (!Array.isArray(list)) { fehler.push('Warenkorb muss eine Liste sein.'); return []; }
  if (list.length > MAX_WARENKORB) fehler.push(`Höchstens ${MAX_WARENKORB} Posten im Warenkorb.`);
  const seen = new Set();
  return list.slice(0, MAX_WARENKORB).map((z, i) => {
    const out = normalizeWarenkorbZeile(z, fehler, `Warenkorb Zeile ${i + 1}`);
    if (out && seen.has(out.id)) fehler.push(`Warenkorb Zeile ${i + 1}: „${out.name}“ kommt doppelt vor.`);
    if (out) seen.add(out.id);
    return out;
  }).filter(Boolean);
}

// Prüft eine eingelesene Datei. Liefert { ok, fehler: [...], paket } (paket nur bei ok, in sauberer Form).
function pruefePaket(input) {
  const fehler = [];
  if (!isObj(input)) return { ok: false, fehler: ['Die Datei enthält kein Veranstaltungspaket.'] };
  if (input.typ !== TYP) return { ok: false, fehler: [`Falscher Dateityp „${str(input.typ, 40)}“. Erwartet: Veranstaltungspaket aus der Planung.`] };
  if (input.formatVersion !== FORMAT_VERSION) {
    return { ok: false, fehler: [Number(input.formatVersion) > FORMAT_VERSION
      ? `Das Paket hat Format ${str(input.formatVersion, 10)} und stammt aus einer neueren Planung. Bitte den Veranstaltungsserver aktualisieren.`
      : `Unbekanntes Paketformat ${str(input.formatVersion, 10)}.`] };
  }
  if (!/^pkt_[a-z0-9]{6,40}$/i.test(input.paketId || '')) fehler.push('Paket-ID fehlt oder ist ungültig.');
  if (!Array.isArray(input.artikel)) fehler.push('Artikelliste fehlt.');
  const artikelIn = Array.isArray(input.artikel) ? input.artikel : [];
  if (artikelIn.length > MAX_ARTIKEL) fehler.push(`Höchstens ${MAX_ARTIKEL} Artikel je Paket.`);
  const seen = new Set();
  const artikel = artikelIn.slice(0, MAX_ARTIKEL).map((a, i) => {
    const wo = `Artikel ${i + 1}${a && a.felder && a.felder.name ? ` („${str(a.felder.name, 40)}“)` : ''}`;
    if (!isObj(a) || !isObj(a.felder)) { fehler.push(`${wo}: Angaben fehlen.`); return null; }
    if (!/^prd_[a-z0-9]{4,24}$/i.test(a.exportId || '')) fehler.push(`${wo}: Rezept-ID fehlt oder ist ungültig.`);
    else if (seen.has(a.exportId)) fehler.push(`${wo}: Rezept-ID kommt doppelt vor.`);
    seen.add(a.exportId);
    if (!Number.isInteger(a.rezeptRev) || a.rezeptRev < 1) fehler.push(`${wo}: Stand des Rezepts fehlt.`);
    return {
      exportId: a.exportId,
      rezeptRev: a.rezeptRev,
      artikelIds: (Array.isArray(a.artikelIds) ? a.artikelIds : []).map(String).filter((x) => /^[a-z]{2,5}_[A-Za-z0-9]{4,40}$/.test(x)).slice(0, 50),
      kostenStatus: KOSTEN_STATUS.includes(a.kostenStatus) ? a.kostenStatus : 'unbekannt',
      fehlendePreise: (Array.isArray(a.fehlendePreise) ? a.fehlendePreise : []).map((s) => str(s, 80)).slice(0, 30),
      felder: normalizeFelder(a.felder, fehler, wo),
      vorschlaege: normalizeVorschlaege(a.vorschlaege, fehler, wo),
    };
  });
  const fee = isObj(input.kalkulation) ? Number(input.kalkulation.kartengebuehrProzent) : NaN;
  const warenkorb = normalizeWarenkorb(input.warenkorb, fehler);
  if (fehler.length) return { ok: false, fehler: fehler.slice(0, 30) };
  return {
    ok: true,
    fehler: [],
    paket: {
      typ: TYP,
      formatVersion: FORMAT_VERSION,
      paketId: input.paketId,
      erstelltAm: str(input.erstelltAm, 40),
      veranstaltung: { name: str(isObj(input.veranstaltung) ? input.veranstaltung.name : '', 120) },
      kalkulation: { kartengebuehrProzent: fee >= 0 && fee <= 20 ? Math.round(fee * 100) / 100 : null },
      artikel,
      warenkorb,
    },
    hash: inhaltsHash(input),
  };
}

// Fingerabdruck des Inhalts: gleiche Paket-ID mit anderem Inhalt wird so erkannt.
function inhaltsHash(obj) {
  return crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex');
}

module.exports = { EINHEIT_NAMEN, WARENKORB_EINHEITEN, normalizeWarenkorbZeile, normalizeWarenkorb, TYP, FORMAT_VERSION, ALLERGEN_IDS, ZUSATZSTOFFE, ZUSATZSTOFF_IDS, ITEM_KINDS, VAT_RATES, KOSTEN_STATUS, PAKET_FELDER, FELD_NAMEN, VORSCHLAG_FELDER, normalizeRecipe, pruefePaket, inhaltsHash };
