'use strict';
// Vertrag zwischen Veranstaltung und Planung, Rückweg: die Verbrauchsdatei (JSON).
//
// Nach der Veranstaltung zählt das Team in der Administration, was vom Warenkorb übrig ist
// („Warenkorb und Restbestand“). Der Veranstaltungsserver schreibt daraus diese Datei; die Planung liest sie
// und vergleicht den gezählten Verbrauch mit dem Soll aus den Verkäufen. Keine Abhängigkeit zu server/ oder planung/.
//
// Format 1 („verbrauchsabschluss“):
// {
//   typ: 'verbrauchsabschluss', formatVersion: 1, abschlussId: 'vbr_…', erstelltAm: ISO-Zeit, gezaehltAm: ISO-Zeit | '',
//   veranstaltung: { id, name, status },
//   paketId: 'pkt_…' | '',                      // Paket, aus dem der Warenkorb stammt
//   warenkorb: [{ ...Zeile wie im Paket, rest: 1200 | null, verbrauch: 900 | null }],   // in der Einheit der Zeile
//   verkauft: [{ artikelId, catalogId: 'prd_…' | null, name, anzahl, ohneAlkohol }]       // ohne Storno und Testbestellungen
// }
// abschlussId ist je Veranstaltung fest: Ein späterer Export derselben Veranstaltung ersetzt den früheren.

const V = require('./paket');

const TYP = 'verbrauchsabschluss';
const FORMAT_VERSION = 1;

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const str = (v, max) => String(v == null ? '' : v).slice(0, max);
const nichtNegativ = (v) => (v == null || v === '' ? null : typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e9 ? Math.round(v * 1000) / 1000 : undefined);

function pruefeVerbrauch(input) {
  const fehler = [];
  if (!isObj(input)) return { ok: false, fehler: ['Die Datei enthält keinen Verbrauch.'] };
  if (input.typ !== TYP) return { ok: false, fehler: [`Falscher Dateityp „${str(input.typ, 40)}“. Erwartet: Verbrauch einer Veranstaltung („Warenkorb und Restbestand“ → „Verbrauch für die Planung“).`] };
  if (input.formatVersion !== FORMAT_VERSION) return { ok: false, fehler: [`Unbekanntes Format ${str(input.formatVersion, 10)} der Verbrauchsdatei. Bitte die Planung aktualisieren.`] };
  if (!/^vbr_[a-z0-9]{4,40}$/i.test(input.abschlussId || '')) fehler.push('Kennung des Abschlusses fehlt oder ist ungültig.');
  const ev = isObj(input.veranstaltung) ? input.veranstaltung : {};
  const warenkorb = V.normalizeWarenkorb(input.warenkorb, fehler).map((z, i) => {
    const roh = input.warenkorb[i] || {};
    const rest = nichtNegativ(roh.rest);
    const verbrauch = nichtNegativ(roh.verbrauch);
    if (rest === undefined || verbrauch === undefined) fehler.push(`Warenkorb Zeile ${i + 1}: Rest oder Verbrauch ist ungültig.`);
    return { ...z, rest: rest === undefined ? null : rest, verbrauch: verbrauch === undefined ? null : verbrauch };
  });
  const verkauft = (Array.isArray(input.verkauft) ? input.verkauft : []).slice(0, 1000).map((v, i) => {
    const x = isObj(v) ? v : {};
    const anzahl = Number.isInteger(x.anzahl) && x.anzahl >= 0 ? x.anzahl : null;
    const ohne = Number.isInteger(x.ohneAlkohol) && x.ohneAlkohol >= 0 ? x.ohneAlkohol : 0;
    if (anzahl == null) fehler.push(`Verkauf Zeile ${i + 1}: Anzahl ist ungültig.`);
    return { artikelId: str(x.artikelId, 40), catalogId: /^prd_[a-z0-9]{4,24}$/i.test(x.catalogId || '') ? x.catalogId : null, name: str(x.name, 80), anzahl: anzahl || 0, ohneAlkohol: Math.min(ohne, anzahl || 0) };
  });
  if (fehler.length) return { ok: false, fehler: fehler.slice(0, 30) };
  return {
    ok: true,
    fehler: [],
    abschluss: {
      typ: TYP,
      formatVersion: FORMAT_VERSION,
      abschlussId: input.abschlussId,
      erstelltAm: str(input.erstelltAm, 40),
      gezaehltAm: str(input.gezaehltAm, 40),
      veranstaltung: { id: str(ev.id, 40), name: str(ev.name, 120), status: str(ev.status, 20) },
      paketId: /^pkt_[a-z0-9]{6,40}$/i.test(input.paketId || '') ? input.paketId : '',
      warenkorb,
      verkauft,
    },
  };
}

module.exports = { TYP, FORMAT_VERSION, pruefeVerbrauch };
