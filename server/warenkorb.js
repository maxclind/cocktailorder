'use strict';
// Warenkorb einer Veranstaltung und Verbrauch für die Planung (Etappe 3, 1.21.0).
//
// Hin: Das Veranstaltungspaket der Planung bringt einen Warenkorb mit (vertrag/paket.js), was zur
// Veranstaltung mitgeht. server/uebernahme.js legt ihn beim Import als event.warenkorb ab.
// Zurück: Nach der Veranstaltung zählt das Team in der Administration die Reste. Daraus entsteht die
// Verbrauchsdatei (vertrag/verbrauch.js), die die Planung einliest. Kein Code aus planung/.
//
// event.warenkorb = { paketId, at, gezaehltAm, zeilen: [{ id, name, art, einheit, gebinde, gebindeAnzahl, menge, bedarf, rest }] }
// Zählen geht in jedem Zustand (auch nach dem Beenden); es ändert nur rest und gezaehltAm.

const VB = require('../vertrag/verbrauch');

// Warenkorb aus einem geprüften Paket (Zeilen wie im Vertrag, Rest noch nicht gezählt)
function ausPaket(paket, now) {
  return { paketId: paket.paketId, at: now, gezaehltAm: null, zeilen: paket.warenkorb.map((z) => ({ ...z, rest: null })) };
}

// Gezählte Reste übernehmen. rest = { <id>: Zahl in der Einheit der Zeile | null }. Liefert Fehlertexte.
function zaehlungSpeichern(event, rest, now) {
  const wk = event.warenkorb;
  if (!wk || !Array.isArray(wk.zeilen) || !wk.zeilen.length) return ['Diese Veranstaltung hat keinen Warenkorb aus der Planung.'];
  const fehler = [];
  const neu = wk.zeilen.map((z) => {
    if (!rest || !(z.id in rest)) return z;
    const v = rest[z.id];
    if (v === null || v === '') return { ...z, rest: null };
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 1e9) { fehler.push(`${z.name}: Rest muss eine Zahl ab 0 sein.`); return z; }
    return { ...z, rest: Math.round(n * 1000) / 1000 };
  });
  if (fehler.length) return fehler;
  event.warenkorb = { ...wk, zeilen: neu, gezaehltAm: neu.some((z) => z.rest != null) ? now : null };
  return [];
}

// Verkaufte Artikel (ohne Storno und Testbestellungen), mit Rezept-Kennung der Planung
function verkauft(event, orders) {
  const map = new Map();
  for (const o of orders || []) {
    if (o.test || o.status === 'cancelled') continue;
    for (const l of o.lines || []) {
      const d = (event.drinks || []).find((x) => x.id === l.itemId) || {};
      const cur = map.get(l.itemId) || { artikelId: String(l.itemId || ''), catalogId: d.catalogId || null, name: l.name || d.name || '', anzahl: 0, ohneAlkohol: 0 };
      const q = l.quantity || 1;
      cur.anzahl += q;
      if (l.choice && l.choice.virgin) cur.ohneAlkohol += q;
      map.set(l.itemId, cur);
    }
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

// Verbrauchsdatei für die Planung. Verbrauch = mitgenommen − Rest (nur gezählte Zeilen).
function verbrauchsdatei(event, orders, now) {
  const wk = event.warenkorb || { zeilen: [] };
  const datei = {
    typ: VB.TYP,
    formatVersion: VB.FORMAT_VERSION,
    abschlussId: `vbr_${String(event.id || '').replace(/^evt_/, '').replace(/[^a-z0-9]/gi, '').slice(0, 40) || 'x000'}`,
    erstelltAm: now,
    gezaehltAm: wk.gezaehltAm || '',
    veranstaltung: { id: event.id, name: event.name, status: event.status },
    paketId: wk.paketId || '',
    warenkorb: (wk.zeilen || []).map((z) => ({
      id: z.id, name: z.name, art: z.art, einheit: z.einheit, gebinde: z.gebinde, gebindeAnzahl: z.gebindeAnzahl, menge: z.menge, bedarf: z.bedarf,
      rest: z.rest == null ? null : z.rest,
      verbrauch: z.rest == null ? null : Math.max(0, Math.round((z.menge - z.rest) * 1000) / 1000),
    })),
    verkauft: verkauft(event, orders),
  };
  return datei;
}

module.exports = { ausPaket, zaehlungSpeichern, verkauft, verbrauchsdatei };
