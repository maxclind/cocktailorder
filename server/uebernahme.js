'use strict';
// Import eines Veranstaltungspakets aus der Planung (Datei, Form siehe vertrag/paket.js).
//
// Die Planung ist ein eigenes Programm mit eigener Datenbank. Die Veranstaltung kennt von ihr nur
// diese Datei. Dieser Code importiert nichts aus planung/ (test/planung-trennung.test.js prüft das).
//
// Regeln (Max 2026-12-13):
// - Import nur, solange die Veranstaltung ein Entwurf ist: Rezepte, Allergene, Steuersatz und
//   Kalkulation stehen ab der Eröffnung fest.
// - Felder der Planung (PAKET_FELDER) werden gesetzt. Preis, Pfand, Verkäufer, Sponsoren, Station,
//   Sichtbarkeit und Bestand gehören der Veranstaltung; die Vorschläge der Planung gelten nur für neue Artikel.
// - Zuordnung über die Rezept-ID (catalogId) oder, für Artikel ohne Rezept, über die Artikel-ID, aus der
//   das Rezept in der Planung entstand (artikelIds). Nie über den Namen.
// - Dieselbe Paket-ID mit gleichem Inhalt ändert nichts ein zweites Mal; mit anderem Inhalt wird abgelehnt.

const D = require('./domain');
const V = require('../vertrag/paket');
const W = require('./warenkorb');

const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
const kopie = (x) => (x === undefined ? null : structuredClone(x));
const same = (a, b) => JSON.stringify(a == null ? null : a) === JSON.stringify(b == null ? null : b);

// Wareneinsatz je Stück in Cent (null = unbekannt)
function costCentsOf(v) {
  if (v === '' || v == null) return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 1000000) : null;
}

function felderAus(a) {
  const out = {};
  for (const k of V.PAKET_FELDER) out[k] = kopie(a.felder[k]);
  out.costCents = costCentsOf(out.costCents);
  return out;
}

// Neuer Artikel aus einem Paket-Artikel. Kategorie und Verkäufer werden über den Namen zugeordnet;
// fehlt die Kategorie, kommt sie in categoriesToAdd.
function artikelAusPaket(event, a, categoriesToAdd = []) {
  const v = a.vorschlaege || {};
  const item = { ...D.emptyDrink(), ...felderAus(a) };
  const allCats = [...(event.categories || []), ...categoriesToAdd];
  let cat = v.categoryName ? allCats.find((c) => norm(c.name) === norm(v.categoryName)) : null;
  if (!cat && v.categoryName) { cat = { id: D.newId('cat'), name: v.categoryName }; categoriesToAdd.push(cat); }
  item.categoryId = cat ? cat.id : (allCats[0] || {}).id || null;
  const org = v.sellerName ? (event.organizations || []).find((o) => norm(o.shortName) === norm(v.sellerName) || norm(o.name) === norm(v.sellerName)) : null;
  item.sellerOrgId = org ? org.id : null;
  item.priceCents = v.priceCents > 0 ? v.priceCents : null;
  item.depositCents = v.depositCents > 0 ? v.depositCents : null;
  item.initialStock = Number.isInteger(v.initialStock) ? v.initialStock : null;
  item.stock = item.initialStock;
  item.maxPerOrder = v.maxPerOrder || null;
  item.status = 'hidden';
  item.catalogId = a.exportId;
  item.catalogRev = a.rezeptRev;
  return item;
}

// Erneute Übernahme in einen bestehenden Artikel: nur Felder der Planung.
function paketAnwenden(item, a) {
  return { ...item, ...felderAus(a), catalogId: a.exportId, catalogRev: a.rezeptRev };
}

// Passender Artikel der Veranstaltung: zuerst über die Rezept-ID, sonst über die Herkunft (nur ohne Rezept)
function zielArtikel(event, a) {
  const list = event.drinks || [];
  return list.find((d) => d.catalogId === a.exportId) || list.find((d) => !d.catalogId && a.artikelIds.includes(d.id)) || null;
}

function geaenderteFelder(item, a) {
  return V.PAKET_FELDER.filter((k) => !same(k === 'recipe' ? V.normalizeRecipe(item[k]) : item[k], a.felder[k]));
}

// Was würde der Import ändern? geprueft = Ergebnis von V.pruefePaket.
function vorschau(event, geprueft) {
  const { paket, hash } = geprueft;
  const out = { paketId: paket.paketId, fuer: paket.veranstaltung.name, neu: [], aenderungen: [], gleich: 0, warnungen: [], schonImportiert: false, gesperrt: null, warenkorb: null };
  // Ein Paket mit Warenkorb ersetzt den bisherigen Warenkorb der Veranstaltung (ohne Warenkorb bleibt er)
  if (paket.warenkorb.length) out.warenkorb = { zeilen: paket.warenkorb.length, ersetzt: !!(event.warenkorb && (event.warenkorb.zeilen || []).length) };
  if (event.status !== 'draft') out.gesperrt = 'Die Veranstaltung ist geöffnet oder beendet. Rezepte und Kalkulation werden vor der Eröffnung festgelegt; ein Import ist nur im Entwurf möglich (z. B. in einer Kopie der Veranstaltung).';
  const frueher = (event.planImports || []).find((x) => x.paketId === paket.paketId);
  if (frueher && frueher.hash === hash) out.schonImportiert = true;
  else if (frueher) out.gesperrt = 'Ein Paket mit dieser Kennung wurde schon mit anderem Inhalt importiert. Bitte in der Planung ein neues Paket erzeugen.';
  for (const a of paket.artikel) {
    const item = zielArtikel(event, a);
    if (!item) {
      out.neu.push({ exportId: a.exportId, name: a.felder.name });
      if ((event.drinks || []).some((d) => !d.catalogId && norm(d.name) === norm(a.felder.name))) out.warnungen.push(`„${a.felder.name}“ gibt es schon als Artikel ohne Planung. Der Import legt einen zweiten Artikel an; den alten bei Bedarf löschen.`);
    } else {
      const felder = geaenderteFelder(item, a);
      if (!item.catalogId) felder.unshift('verknuepfung');
      if (felder.length) out.aenderungen.push({ itemId: item.id, name: item.name, felder: felder.map((k) => (k === 'verknuepfung' ? 'wird mit der Planung verknüpft' : V.FELD_NAMEN[k])), allergene: felder.includes('allergenCodes') || felder.includes('allergens') });
      else out.gleich += 1;
    }
    if (a.kostenStatus !== 'vollstaendig') out.warnungen.push(`„${a.felder.name}“: Wareneinsatz ${a.kostenStatus === 'teilweise' ? `unvollständig, es fehlen Preise für ${a.fehlendePreise.join(', ')}` : 'unbekannt'}.`);
  }
  return out;
}

// Import ausführen (verändert event). Liefert die Vorschau zum Zeitpunkt des Imports.
function importieren(event, geprueft, now = D.nowIso()) {
  const v = vorschau(event, geprueft);
  if (v.gesperrt || v.schonImportiert) return v;
  const cats = [];
  for (const a of geprueft.paket.artikel) {
    const i = event.drinks.indexOf(zielArtikel(event, a));
    if (i < 0) event.drinks.push(artikelAusPaket(event, a, cats));
    else event.drinks[i] = paketAnwenden(event.drinks[i], a);
  }
  event.categories.push(...cats);
  if (geprueft.paket.warenkorb.length) event.warenkorb = W.ausPaket(geprueft.paket, now);
  event.planImports = [...(event.planImports || []), {
    paketId: geprueft.paket.paketId, hash: geprueft.hash, at: now, neu: v.neu.length, geaendert: v.aenderungen.length,
    kartengebuehrProzent: geprueft.paket.kalkulation.kartengebuehrProzent,
  }].slice(-50);
  return v;
}

module.exports = { costCentsOf, artikelAusPaket, paketAnwenden, vorschau, importieren };
