'use strict';
// Zutaten der Planung (Etappe 2, 1.20.0): Grundeinheit, eigene Portionen, Einkaufsquellen,
// Kalkulationspreis und Preisimport aus CSV. Fachlogik ohne Ein-/Ausgabe.
//
// Zutat (type 'ingredient'):
//   art         'zutat' | 'material'   Material = Gläser, Becher, Strohhalme usw. (Max 2026-12-13: Gefäße als Material bei den Zutaten)
//   fuellmengeMl, mehrweg              nur Material: Füllmenge eines Gefäßes; Mehrweg zählt nicht in den Wareneinsatz
//   einheit     'ml' | 'g' | 'stueck'  Grundeinheit, in der Gebinde und Portionen gemessen werden
//   portionen   [{ name, menge }]      eigene Einheiten, z. B. { name: 'Sprühstoß', menge: 0.1 } (menge in Grundeinheit)
//   quellen     [{ id, haendler, gebinde, preisCents, link, datum, notiz }]   gebinde in Grundeinheit
//   kalkulation { quelleId, gebinde, preisCents }   quelleId gesetzt = Preis aus dieser Quelle, sonst von Hand
//   allergene   ['sulphites', …]        14 Hauptallergene (vertrag/paket.js), das Rezept sammelt sie für Gäste
//   zusatzstoffe ['chinin', …]           Zusatzstoff-Hinweise (vertrag/paket.js ZUSATZSTOFFE), ebenso
//   alkoholVol  Zahl oder null          % vol, daraus schätzt das Rezept den Alkoholgehalt
// Ältere Zutaten (packSizeMl, packPriceCents) werden beim Lesen in diese Form gebracht.

const crypto = require('node:crypto');
const V = require('../../vertrag/paket');

const newId = (prefix) => `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
const str = (v, max) => String(v == null ? '' : v).slice(0, max);
const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
const round3 = (n) => Math.round(n * 1000) / 1000;

const GRUNDEINHEITEN = ['ml', 'g', 'stueck'];
const ARTEN = ['zutat', 'material'];
const GRUNDEINHEIT_NAMEN = { ml: 'ml', g: 'g', stueck: 'Stück' };
// Feste Einheiten für Rezeptzeilen und Gebinde: Faktor zur Grundeinheit
const EINHEITEN = {
  ml: { basis: 'ml', faktor: 1, name: 'ml' },
  cl: { basis: 'ml', faktor: 10, name: 'cl' },
  l: { basis: 'ml', faktor: 1000, name: 'l' },
  g: { basis: 'g', faktor: 1, name: 'g' },
  kg: { basis: 'g', faktor: 1000, name: 'kg' },
  stueck: { basis: 'stueck', faktor: 1, name: 'Stück' },
};
// Schreibweisen aus Eingaben und CSV
const EINHEIT_ALIAS = { ml: 'ml', cl: 'cl', l: 'l', liter: 'l', g: 'g', gramm: 'g', kg: 'kg', kilo: 'kg', stueck: 'stueck', 'stück': 'stueck', stk: 'stueck', 'stk.': 'stueck', st: 'stueck', 'st.': 'stueck' };

const positiv = (v, max = 1000000) => {
  const n = zahl(v);
  return n != null && n > 0 ? Math.min(round3(n), max) : null;
};
// „0,7“ → 0.7; leer oder ungültig → null
function zahl(v) {
  if (v === '' || v == null) return null;
  const n = typeof v === 'number' ? v : Number(String(v).trim().replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}
const cents = (v) => {
  if (v === '' || v == null) return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 10000000) : null;
};
// „14,99 €“ → 1499
function euroCents(v) {
  const t = String(v == null ? '' : v).trim().replace(/\s|€|EUR/gi, '');
  if (!t) return null;
  const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : undefined;
}
function datum(v) {
  const t = String(v || '').trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(t);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return '';
}
const linkOk = (v) => { const t = str(v, 500).trim(); return /^https?:\/\//i.test(t) ? t : ''; };

const liste = (v, erlaubt) => [...new Set((Array.isArray(v) ? v : []).filter((c) => erlaubt.includes(c)))];
const prozent = (v) => { const n = zahl(v); return n != null && n >= 0 ? Math.min(Math.round(n * 10) / 10, 100) : null; };

function normalizeQuelle(q) {
  const x = q && typeof q === 'object' ? q : {};
  return {
    id: /^qul_[a-z0-9]{4,24}$/i.test(x.id || '') ? x.id : newId('qul'),
    haendler: str(x.haendler, 80).trim(),
    gebinde: positiv(x.gebinde),
    preisCents: cents(x.preisCents),
    link: linkOk(x.link),
    datum: datum(x.datum),
    notiz: str(x.notiz, 200),
  };
}

// Eine Zutat in saubere Form bringen (auch alte Form mit packSizeMl/packPriceCents).
function normalizeIngredient(raw, prev) {
  const x = raw && typeof raw === 'object' ? raw : {};
  const base = prev || {};
  const einheit = GRUNDEINHEITEN.includes(x.einheit) ? x.einheit : GRUNDEINHEITEN.includes(base.einheit) ? base.einheit : 'ml';
  const portionen = (Array.isArray(x.portionen) ? x.portionen : Array.isArray(base.portionen) ? base.portionen : [])
    .map((p) => ({ name: str(p && p.name, 30).trim(), menge: positiv(p && p.menge, 100000) }))
    .filter((p) => p.name && p.menge && !EINHEIT_ALIAS[norm(p.name)])
    .filter((p, i, all) => all.findIndex((o) => norm(o.name) === norm(p.name)) === i)
    .slice(0, 10);
  const quellen = (Array.isArray(x.quellen) ? x.quellen : Array.isArray(base.quellen) ? base.quellen : []).map(normalizeQuelle).filter((q) => q.haendler || q.preisCents != null).slice(0, 20);
  const k = x.kalkulation && typeof x.kalkulation === 'object' ? x.kalkulation
    : 'packSizeMl' in x || 'packPriceCents' in x ? { quelleId: null, gebinde: x.packSizeMl, preisCents: x.packPriceCents }
      : base.kalkulation || {};
  const quelleId = k.quelleId && quellen.some((q) => q.id === k.quelleId) ? k.quelleId : null;
  return {
    id: /^ing_[a-z0-9]{4,24}$/i.test(x.id || base.id || '') ? (x.id || base.id) : newId('ing'),
    type: 'ingredient',
    name: str(x.name != null ? x.name : base.name, 80).trim(),
    art: ARTEN.includes(x.art) ? x.art : ARTEN.includes(base.art) ? base.art : 'zutat',
    fuellmengeMl: positiv('fuellmengeMl' in x ? x.fuellmengeMl : base.fuellmengeMl, 10000),
    mehrweg: !!('mehrweg' in x ? x.mehrweg : base.mehrweg),
    einheit,
    portionen,
    quellen,
    kalkulation: { quelleId, gebinde: positiv(k.gebinde), preisCents: cents(k.preisCents) },
    allergene: liste('allergene' in x ? x.allergene : base.allergene, V.ALLERGEN_IDS),
    zusatzstoffe: liste('zusatzstoffe' in x ? x.zusatzstoffe : base.zusatzstoffe, V.ZUSATZSTOFF_IDS),
    alkoholVol: prozent('alkoholVol' in x ? x.alkoholVol : base.alkoholVol),
  };
}

// Kalkulationspreis: { gebinde, preisCents, quelle } oder null, wenn keiner bekannt ist
function kalkPreis(ing) {
  const k = (ing && ing.kalkulation) || {};
  const q = k.quelleId ? (ing.quellen || []).find((x) => x.id === k.quelleId) : null;
  const src = q || k;
  if (!(src.gebinde > 0) || src.preisCents == null) return null;
  return { gebinde: src.gebinde, preisCents: src.preisCents, quelle: q ? q.haendler || 'Quelle' : null };
}

// Einheit einer Rezeptzeile auflösen: feste Einheit oder Portion der Zutat
function einheitKey(e) { return EINHEIT_ALIAS[norm(e)] || null; }

// Menge einer Rezeptzeile in der Grundeinheit der Zutat. { menge } oder { fehler }
function inGrundeinheit(menge, einheit, ing) {
  const m = zahl(menge);
  if (!(m > 0)) return { menge: 0 };
  const key = einheitKey(einheit || 'ml');
  if (key) {
    const e = EINHEITEN[key];
    if (!ing) return { menge: m * e.faktor, basis: e.basis };
    if (e.basis !== ing.einheit) return { fehler: `${e.name} passt nicht zu ${GRUNDEINHEIT_NAMEN[ing.einheit]}` };
    return { menge: m * e.faktor };
  }
  const p = ing && (ing.portionen || []).find((x) => norm(x.name) === norm(einheit));
  if (!p) return { fehler: `Einheit „${einheit}“ ist bei der Zutat nicht angelegt` };
  return { menge: m * p.menge };
}

// Menge als Text für die Bar: „4 cl“, „2 Sprühstöße“ bleibt wie eingegeben
function mengenText(menge, einheit) {
  const m = zahl(menge);
  if (!(m > 0)) return '';
  const key = einheitKey(einheit || 'ml');
  const zahlText = String(round3(m)).replace('.', ',');
  if (key === 'ml' && m >= 10 && m % 10 === 0) return `${m / 10} cl`;
  return `${zahlText} ${key ? EINHEITEN[key].name : str(einheit, 30)}`;
}

// --- Preisimport aus CSV ----------------------------------------------------------------------
// Spalten (Kopfzeile, Groß-/Kleinschreibung egal, Trenner ; oder , oder Tab):
//   Zutat; Händler; Gebinde; Einheit; Preis; Link; Datum; Notiz; optional Art (Zutat oder Material, nur für neue)
// Gebinde mit Einheit: „0,7“ + „l“ = 700 ml. Fehlt die Einheit, gilt die Grundeinheit der Zutat.
const SPALTEN = {
  zutat: ['zutat', 'name', 'produkt'],
  haendler: ['händler', 'haendler', 'handler', 'quelle', 'shop', 'laden'],
  gebinde: ['gebinde', 'menge', 'größe', 'groesse', 'inhalt'],
  einheit: ['einheit'],
  art: ['art', 'typ'],
  preis: ['preis', 'preis €', 'preis eur', 'preis (€)', 'preis in €'],
  link: ['link', 'url', 'adresse'],
  datum: ['datum', 'stand', 'recherchiert'],
  notiz: ['notiz', 'hinweis', 'bemerkung'],
};

function csvZeilen(text) {
  const t = String(text || '').replace(/^﻿/, '');
  const first = t.split(/\r?\n/)[0] || '';
  const sep = [';', '\t', ','].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < t.length; i += 1) {
    const c = t[i];
    if (quoted) {
      if (c === '"' && t[i + 1] === '"') { cell += '"'; i += 1; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i += 1;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim()));
}

// CSV lesen und mit den Zutaten abgleichen. Ändert nichts; liefert Vorschau und das Ergebnis zum Speichern.
function quellenImport(text, ingredients, { neueZutatenEinheit = null } = {}) {
  const rows = csvZeilen(text).slice(0, 1001);
  if (rows.length < 2) return { ok: false, fehler: 'Die Datei hat keine Datenzeilen. Erwartet: Kopfzeile mit Zutat; Händler; Gebinde; Einheit; Preis; Link; Datum.' };
  const head = rows[0].map((h) => norm(h));
  const col = {};
  for (const [key, names] of Object.entries(SPALTEN)) col[key] = head.findIndex((h) => names.includes(h));
  if (col.zutat < 0 || col.preis < 0 || col.gebinde < 0) return { ok: false, fehler: 'Es fehlen Spalten. Pflicht sind „Zutat“, „Gebinde“ und „Preis“.' };
  const byName = new Map(ingredients.map((i) => [norm(i.name), structuredClone(i)]));
  const geaendert = new Map();
  const zeilen = [];
  rows.slice(1).forEach((r, idx) => {
    const get = (k) => (col[k] >= 0 ? String(r[col[k]] || '').trim() : '');
    const z = { zeile: idx + 2, zutat: str(get('zutat'), 80), haendler: str(get('haendler'), 80), aktion: 'fehler', fehler: '' };
    zeilen.push(z);
    if (!z.zutat) { z.fehler = 'Zutat fehlt.'; return; }
    const preisCents = euroCents(get('preis'));
    if (preisCents == null || preisCents === undefined) { z.fehler = 'Preis fehlt oder ist keine Zahl.'; return; }
    let ing = byName.get(norm(z.zutat));
    const einheitRoh = get('einheit');
    const key = einheitRoh ? einheitKey(einheitRoh) : null;
    if (einheitRoh && !key) { z.fehler = `Unbekannte Einheit „${einheitRoh}“ (ml, cl, l, g, kg, Stück).`; return; }
    const neu = !ing;
    if (neu) {
      const art = /^mat/i.test(get('art')) ? 'material' : 'zutat';
      const basis = key ? EINHEITEN[key].basis : art === 'material' ? 'stueck' : neueZutatenEinheit || 'ml';
      ing = normalizeIngredient({ name: z.zutat, einheit: basis, art });
    }
    const roh = zahl(get('gebinde'));
    if (!(roh > 0)) { z.fehler = 'Gebinde fehlt oder ist keine Zahl.'; return; }
    if (key && EINHEITEN[key].basis !== ing.einheit) { z.fehler = `${EINHEITEN[key].name} passt nicht zur Zutat (${GRUNDEINHEIT_NAMEN[ing.einheit]}).`; return; }
    const gebinde = round3(roh * (key ? EINHEITEN[key].faktor : 1));
    const q = normalizeQuelle({ haendler: z.haendler, gebinde, preisCents, link: get('link'), datum: get('datum'), notiz: get('notiz') });
    const same = ing.quellen.find((x) => norm(x.haendler) === norm(q.haendler) && x.gebinde === q.gebinde);
    if (same) {
      const vorher = JSON.stringify([same.preisCents, same.link, same.datum, same.notiz]);
      Object.assign(same, { preisCents: q.preisCents, link: q.link || same.link, datum: q.datum || same.datum, notiz: q.notiz || same.notiz });
      z.aktion = vorher === JSON.stringify([same.preisCents, same.link, same.datum, same.notiz]) ? 'gleich' : 'aktualisiert';
      z.kalkulation = ing.kalkulation.quelleId === same.id && z.aktion === 'aktualisiert';
    } else {
      ing.quellen.push(q);
      z.aktion = 'neu';
      // Neue Zutat ohne Preis: die erste Quelle wird Kalkulationspreis
      if (neu || (!kalkPreis(ing) && ing.quellen.length === 1)) { ing.kalkulation = { ...ing.kalkulation, quelleId: q.id }; z.kalkulation = true; }
    }
    z.neueZutat = neu;
    z.gebindeText = `${String(gebinde).replace('.', ',')} ${GRUNDEINHEIT_NAMEN[ing.einheit]}`;
    z.preisCents = preisCents;
    byName.set(norm(ing.name), ing);
    if (z.aktion !== 'gleich') geaendert.set(ing.id, ing);
  });
  const ok = zeilen.filter((z) => z.aktion !== 'fehler');
  return {
    ok: true,
    zeilen,
    zusammenfassung: {
      neueZutaten: new Set(ok.filter((z) => z.neueZutat).map((z) => norm(z.zutat))).size,
      neueQuellen: ok.filter((z) => z.aktion === 'neu').length,
      aktualisiert: ok.filter((z) => z.aktion === 'aktualisiert').length,
      gleich: ok.filter((z) => z.aktion === 'gleich').length,
      fehler: zeilen.length - ok.length,
      kalkulationGeaendert: ok.filter((z) => z.kalkulation).length,
    },
    geaendert: [...geaendert.values()],
  };
}

module.exports = {
  GRUNDEINHEITEN, GRUNDEINHEIT_NAMEN, EINHEITEN, ARTEN,
  zahl, euroCents, normalizeIngredient, normalizeQuelle, kalkPreis, einheitKey, inGrundeinheit, mengenText, csvZeilen, quellenImport,
};
