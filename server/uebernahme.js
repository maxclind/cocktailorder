'use strict';
// Übernahme aus der Planung in eine Veranstaltung: die einzige Schnittstelle zwischen beiden Teilen.
//
// Die Planung (server/planung/) baut ein Übernahme-Paket, eine reine Datenliste:
//   { catalogId, catalogRev, felder: { name, rezept, allergene, …, costCents }, vorschlaege: { priceCents, … } }
// Die Veranstaltung kennt nur dieses Paket. Sie liest nie Tabellen der Planung, und dieser Code
// importiert nichts aus server/planung/ (test/planung-trennung.test.js prüft das).
//
// Felder der Planung (PAKET_FELDER) werden bei jeder Übernahme gesetzt. Felder der Veranstaltung
// (Preis, Pfand, Verkäufer, Sponsoren, Station, Sichtbarkeit, Bestand) setzt nur die erste Übernahme
// aus den Vorschlägen; danach gehören sie der Veranstaltung und bleiben unverändert.
// Der Wareneinsatz steht fertig als costCents am Artikel; die Bestellung friert ihn je Position ein.

const D = require('./domain');

const PAKET_FELDER = ['name', 'shortDescription', 'ingredients', 'allergens', 'allergenCodes', 'alcoholFree', 'alcoholNote', 'imageUrl', 'story', 'recipe', 'viaMachine', 'kind', 'volume', 'vatRate', 'barcode', 'costCents'];
const FELD_NAMEN = {
  name: 'Name', shortDescription: 'Kurzbeschreibung', ingredients: 'Zutaten', allergens: 'Hinweise zu Allergenen', allergenCodes: 'Allergene',
  alcoholFree: 'Alkoholfrei', alcoholNote: 'Alkoholhinweis', imageUrl: 'Bild', story: 'Geschichte', recipe: 'Rezept', viaMachine: 'Maschine',
  kind: 'Art', volume: 'Menge', vatRate: 'Steuersatz', barcode: 'Barcode', costCents: 'Wareneinsatz',
};

const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
const kopie = (x) => (x === undefined ? null : structuredClone(x));

// Wareneinsatz je Stück in Cent (null = unbekannt)
function costCentsOf(v) {
  if (v === '' || v == null) return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 1000000) : null;
}

function paketGueltig(p) {
  return !!(p && typeof p === 'object' && /^prd_[a-z0-9]{4,24}$/i.test(p.catalogId || '') && Number.isInteger(p.catalogRev) && p.felder && typeof p.felder === 'object');
}

function felderAus(paket) {
  const out = {};
  for (const k of PAKET_FELDER) if (k in paket.felder) out[k] = kopie(paket.felder[k]);
  out.costCents = costCentsOf(out.costCents);
  return out;
}

// Neuer Artikel aus einem Paket. Kategorie und Verkäufer werden über den Namen zugeordnet; fehlt die
// Kategorie, kommt sie in categoriesToAdd (die Veranstaltung legt sie an).
function artikelAusPaket(event, paket, categoriesToAdd = []) {
  if (!paketGueltig(paket)) throw new Error('Ungültiges Übernahme-Paket.');
  const v = paket.vorschlaege || {};
  const item = { ...D.emptyDrink(), ...felderAus(paket) };
  const allCats = [...(event.categories || []), ...categoriesToAdd];
  let cat = v.categoryName ? allCats.find((c) => norm(c.name) === norm(v.categoryName)) : null;
  if (!cat && v.categoryName) { cat = { id: D.newId('cat'), name: String(v.categoryName).slice(0, 60) }; categoriesToAdd.push(cat); }
  item.categoryId = cat ? cat.id : (allCats[0] || {}).id || null;
  const org = v.sellerName ? (event.organizations || []).find((o) => norm(o.shortName) === norm(v.sellerName) || norm(o.name) === norm(v.sellerName)) : null;
  item.sellerOrgId = org ? org.id : null;
  item.priceCents = Number.isInteger(v.priceCents) && v.priceCents > 0 ? v.priceCents : null;
  item.depositCents = Number.isInteger(v.depositCents) && v.depositCents > 0 ? v.depositCents : null;
  item.initialStock = Number.isInteger(v.initialStock) && v.initialStock >= 0 ? v.initialStock : null;
  item.stock = item.initialStock;
  item.maxPerOrder = Number.isInteger(v.maxPerOrder) && v.maxPerOrder > 0 ? v.maxPerOrder : null;
  item.status = 'hidden';
  item.catalogId = paket.catalogId;
  item.catalogRev = paket.catalogRev;
  return item;
}

// Erneute Übernahme in einen bestehenden Artikel: nur Felder der Planung.
function paketAnwenden(item, paket) {
  if (!paketGueltig(paket)) throw new Error('Ungültiges Übernahme-Paket.');
  return { ...item, ...felderAus(paket), catalogId: paket.catalogId, catalogRev: paket.catalogRev };
}

module.exports = { PAKET_FELDER, FELD_NAMEN, costCentsOf, paketGueltig, artikelAusPaket, paketAnwenden };
