'use strict';
// Planung: Rezepte mit Kalkulation und Einkaufspreise der Zutaten, für alle Veranstaltungen.
// Eigenes Programm (planung/server), läuft nie zusammen mit dem Veranstaltungsserver.
// Zur Veranstaltung gehen Rezepte nur als Datei: „Veranstaltungspaket“ (vertrag/paket.js).
// Aus einer Veranstaltung liest die Planung nur deren Exportdatei.

(() => {
  const { html, raw, api, toast } = PL;
  const main = document.getElementById('main');

  // Gleiche Listen wie in admin.js und server/domain.js
  const KINDS = [{ id: 'drink', label: 'Getränk', vatRate: 19 }, { id: 'snack', label: 'Snack', vatRate: 7 }, { id: 'food', label: 'Speise', vatRate: 7 }, { id: 'merch', label: 'Fanartikel', vatRate: 19 }];
  const ALLERGENS = [['gluten', 'Gluten'], ['crustaceans', 'Krebstiere'], ['eggs', 'Eier'], ['fish', 'Fisch'], ['peanuts', 'Erdnüsse'], ['soy', 'Soja'], ['milk', 'Milch'], ['nuts', 'Schalenfrüchte'], ['celery', 'Sellerie'], ['mustard', 'Senf'], ['sesame', 'Sesam'], ['sulphites', 'Sulfite'], ['lupin', 'Lupinen'], ['molluscs', 'Weichtiere']].map(([id, name]) => ({ id, name }));

  // Zusatzstoff-Hinweise (gleiche Kennungen wie vertrag/paket.js ZUSATZSTOFFE) und Zubereitungsarten (katalog.js)
  const ZUSATZSTOFFE = [['farbstoff', 'Farbstoff'], ['azofarbstoff', 'Azofarbstoff'], ['konservierung', 'Konservierungsstoff'], ['antioxidation', 'Antioxidationsmittel'], ['suessungsmittel', 'Süßungsmittel'], ['phenylalanin', 'Aspartam'], ['chinin', 'Chinin'], ['koffein', 'Koffein'], ['koffeinHoch', 'Koffein über 150 mg/l']].map(([id, name]) => ({ id, name }));
  const ZUBEREITUNGEN = [['', '– nicht angegeben –'], ['bauen', 'Im Glas bauen'], ['shaken', 'Shaken'], ['ruehren', 'Rühren'], ['blenden', 'Blenden'], ['maschine', 'Cocktailmaschine']];
  const checks = (name, list, chosen) => html`<div class="row" style="flex-wrap:wrap;gap:.2rem .9rem">${list.map((a) => html`<label class="check"><input type="checkbox" name="${name}" value="${a.id}" ${(chosen || []).includes(a.id) ? 'checked' : ''}> ${a.name}</label>`)}</div>`;

  const state = {
    picked: new Set(), // Rezepte für das nächste Veranstaltungspaket
    eventName: '',
    catalog: null, // { products, ingredients, feePercent, sellers, categories } aus /api/planung
    catalogOpen: null, // id des geöffneten Rezepts oder 'new'
    catalogShowArchived: false,
    ingOpen: null, // id der geöffneten Zutat oder 'new'
    csv: null, // { name, text, einheit, vorschau } beim Preisimport
    stueck: {}, // geplante Stückzahl je Rezept fürs Paket (Vorschlag: zuletzt verkauft, sonst Startbestand)
    reserve: null, // Reserve in % (null = Einstellung)
    eisZuschlag: null,
    warenkorb: null, // Ergebnis von /api/warenkorb
    offenAbschluss: null,
  };

  const f = (label, input, help = '', wide = false) => html`<label class="f ${wide ? 'wide' : ''}"><span>${label}</span>${input}${help ? html`<small>${help}</small>` : ''}</label>`;
  const kindLabel = (k) => (KINDS.find((x) => x.id === k) || KINDS[0]).label;
  const productOf = (id) => (state.catalog ? state.catalog.products.find((p) => p.id === id) : null) || null;

  async function load() { state.catalog = await api('/api/planung'); }

  const eur = (cents) => (cents == null ? '–' : new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(cents / 100));
  const euroIn = (cents) => (cents == null || cents === '' ? '' : (Number(cents) / 100).toFixed(2).replace('.', ','));
  // „3,50“ → 350; leer → null; ungültig → undefined
  const parseEuro = (v) => {
    const t = String(v == null ? '' : v).trim().replace(/\s|€/g, '').replace(',', '.');
    if (t === '') return null;
    const n = Number(t);
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : undefined;
  };
  const normName = (x) => String(x || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const pct = (v) => (v == null ? '–' : `${String(v).replace('.', ',')} %`);
  function calcPanel(cost, k, { priceCents, vatRate, feePercent }) {
    const src = { purchase: 'Einkaufspreis', recipe: 'Rezept', none: '' }[cost.source];
    const rows = [
      ['Wareneinsatz je Stück', cost.costCents == null ? 'noch nicht bekannt' : `${eur(cost.costCents)}${src || cost.gefaessCents ? ` (${[src, cost.gefaessCents ? `${eur(cost.gefaessCents)} Gefäß` : '', cost.extraCents ? `${eur(cost.extraCents)} Verpackung` : ''].filter(Boolean).join(' + ')}${cost.eisCents ? `; darin ${eur(cost.eisCents)} Eis` : ''})` : ''}`],
    ];
    if (priceCents) {
      rows.push(['Preis brutto', eur(priceCents)]);
      if (vatRate == null || vatRate === '') rows.push(['Netto', 'Steuersatz fehlt']);
      else {
        rows.push([`Netto (ohne ${vatRate} % USt)`, eur(k.netCents)]);
        rows.push([`Kartengebühr ${String(feePercent).replace('.', ',')} %`, eur(k.feeCents)]);
        if (k.marginCents != null) rows.push(['Deckungsbeitrag je Stück', eur(k.marginCents)], ['Wareneinsatzquote (vom Netto)', pct(k.costPercent)]);
      }
    } else rows.push(['Preis', 'kostenlos bzw. gesponsert']);
    if (k.suggestedPriceCents) rows.push(['Preisvorschlag aus Zielquote', eur(k.suggestedPriceCents)]);
    return html`<table class="t calc-table"><tbody>${rows.map(([a, b]) => html`<tr><td>${a}</td><td><strong>${b}</strong></td></tr>`)}</tbody></table>
      ${(cost.hinweise || []).length ? html`<p class="small muted" style="margin:.3rem 0 0">${cost.hinweise.join(' ')}</p>` : ''}
      ${(cost.einheitFehler || []).length ? html`<p class="small" style="color:var(--danger);margin:.3rem 0 0">Einheit passt nicht: ${cost.einheitFehler.join('; ')}.</p>` : ''}
      ${cost.missing.length ? html`<p class="small" style="color:var(--danger);margin:.3rem 0 0">Ohne Preis: ${[...new Set(cost.missing)].join(', ')}. Preise unten unter „Zutaten und Einkaufspreise“ eintragen.</p>` : ''}`;
  }

  // Seite
  function viewPage() {
    const c = state.catalog;
    if (!c) return html`<h2>📦 Planung</h2><p class="muted">Wird geladen …</p>`;
    const list = c.products.filter((p) => state.catalogShowArchived || !p.archived);
    const archived = c.products.filter((p) => p.archived).length;
    return html`<h2>📦 Planung</h2>
      <p class="muted">Rezepte und Zukaufware für alle Veranstaltungen, mit Kalkulation. Rezepte auswählen und als Veranstaltungspaket herunterladen; die Datei in der Administration der Veranstaltung unter „Drinks & Kategorien“ importieren, solange die Veranstaltung noch nicht eröffnet ist. Die Veranstaltung bekommt eine Kopie mit festem Wareneinsatz.</p>
      ${paketSection(c)}
      <section class="card stack">
        <div class="row"><h3 style="margin:0">Rezepte (${c.products.length - archived})</h3><span class="spacer"></span>
          ${archived ? html`<label class="check"><input type="checkbox" id="catalogArchived" ${state.catalogShowArchived ? 'checked' : ''}> ${archived} archivierte zeigen</label>` : ''}
          <button class="btn btn-sm btn-primary" data-act="catalog-new">+ Neues Rezept</button></div>
        ${state.catalogOpen === 'new' ? productForm(null) : ''}
        ${list.length ? list.map((p) => html`<div class="list-item">
          <div class="list-head"><label class="check" title="Ins Veranstaltungspaket"><input type="checkbox" data-pick="${p.id}" ${state.picked.has(p.id) ? 'checked' : ''} aria-label="${p.name} ins Paket"></label><h3>${p.name}</h3>${p.archived ? html`<span class="pill pill-muted">archiviert</span>` : ''}
            <span class="small muted">${kindLabel(p.kind)}${p.vatRate != null ? ` · ${p.vatRate} %` : ''}${p.priceCents ? ` · Vorschlag ${eur(p.priceCents)}` : ''} · Wareneinsatz ${eur(p.cost.costCents)}${p.calc.costPercent != null ? ` (${pct(p.calc.costPercent)})` : ''}${p.calc.marginCents != null ? ` · DB ${eur(p.calc.marginCents)}` : ''}${p.cost.missing.length ? ' · Zutatenpreis fehlt' : ''}</span>
            <span class="spacer"></span>
            <button class="btn btn-sm" data-catalogedit="${p.id}">${state.catalogOpen === p.id ? 'Zuklappen' : 'Bearbeiten'}</button></div>
          ${state.catalogOpen === p.id ? productForm(p) : ''}
        </div>`) : state.catalogOpen === 'new' ? '' : html`<p class="muted">Noch keine Rezepte. Neues Rezept anlegen oder unten die Exportdatei einer Veranstaltung einlesen.</p>`}
      </section>
      ${ingredientSection(c)}
      ${verbrauchSection(c)}
      ${eventImportSection()}`;
  }

  // Mengen lesbar: 4900 ml → „4,9 l“, 20000 g → „20 kg“, „200 Stück“
  const zahlDe = (n, d = 2) => (n == null ? '–' : new Intl.NumberFormat('de-DE', { maximumFractionDigits: d }).format(n));
  const mengeText = (m, einheit) => {
    if (m == null) return '–';
    if (einheit === 'ml') return Math.abs(m) >= 1000 ? `${zahlDe(m / 1000)} l` : `${zahlDe(m, 1)} ml`;
    if (einheit === 'g') return Math.abs(m) >= 1000 ? `${zahlDe(m / 1000)} kg` : `${zahlDe(m, 1)} g`;
    return `${zahlDe(m, 1)} Stück`;
  };
  const gebindeText = (z) => (z.gebinde ? `${z.gebindeAnzahl} × ${mengeText(z.gebinde, z.einheit)}` : mengeText(z.menge, z.einheit));
  const stueckVon = (p) => (p.id in state.stueck ? state.stueck[p.id] : p.zuletztVerkauft ? p.zuletztVerkauft.anzahl : p.initialStock != null ? p.initialStock : '');
  const warenkorbBody = (c) => {
    const picked = c.products.filter((p) => state.picked.has(p.id));
    const e = c.warenkorbEinstellungen || {};
    return {
      productIds: picked.map((p) => p.id),
      stueck: Object.fromEntries(picked.map((p) => [p.id, Number(stueckVon(p)) || 0])),
      reserveProzent: state.reserve != null ? state.reserve : e.reserveProzent,
      eisZuschlagProzent: state.eisZuschlag != null ? state.eisZuschlag : e.eisZuschlagProzent,
    };
  };
  let wkTimer = null;
  function refreshWarenkorb() {
    clearTimeout(wkTimer);
    wkTimer = setTimeout(async () => {
      const body = warenkorbBody(state.catalog);
      if (!body.productIds.length) { state.warenkorb = null; return; }
      try {
        state.warenkorb = await api('/api/warenkorb', { method: 'POST', body });
        const box = main.querySelector('[data-warenkorb]');
        if (box) box.innerHTML = String(warenkorbTabelle(state.warenkorb));
      } catch { /* nächste Eingabe versucht es erneut */ }
    }, 200);
  }
  function warenkorbTabelle(w) {
    if (!w) return html`<p class="small muted" style="margin:0">Der Warenkorb erscheint, sobald Rezepte ausgewählt sind.</p>`;
    const ART = { zutat: 'Zutat', material: 'Material', artikel: 'Zukaufware' };
    return html`${w.zeilen.length ? html`<table class="t"><thead><tr><th>Ware</th><th>Art</th><th>laut Rezepten</th><th>mitnehmen</th><th>Kosten</th></tr></thead><tbody>
        ${w.zeilen.map((z) => html`<tr><td>${z.name}${z.mehrweg ? html` <span class="pill pill-muted">Mehrweg</span>` : ''}</td><td>${ART[z.art]}</td><td>${mengeText(z.bedarf, z.einheit)}</td><td><strong>${gebindeText(z)}</strong>${z.gebinde ? html` <span class="small muted">(${mengeText(z.menge, z.einheit)})</span>` : ''}</td><td>${z.preisFehlt ? html`<span class="small" style="color:var(--danger)">Preis fehlt</span>` : z.mehrweg ? html`<span class="small muted">${eur(z.kostenCents)} (Mehrweg, zählt nicht)</span>` : eur(z.kostenCents)}</td></tr>`)}
        <tr><td colspan="4"><strong>Einkauf gesamt (ohne Mehrweg)</strong></td><td><strong>${eur(w.summeCents)}</strong></td></tr>
      </tbody></table>` : html`<p class="small muted" style="margin:0">Noch nichts im Warenkorb: Stückzahlen eintragen.</p>`}
      ${w.warnungen.length ? html`<ul class="small" style="color:var(--danger);margin:.3rem 0 0">${w.warnungen.map((x) => html`<li>${x}</li>`)}</ul>` : ''}`;
  }
  function paketSection(c) {
    const picked = c.products.filter((p) => state.picked.has(p.id));
    const missing = picked.filter((p) => p.cost.costCents == null || p.cost.missing.length);
    const e = c.warenkorbEinstellungen || {};
    return html`<section class="card stack"><h3 style="margin:0">Veranstaltungspaket und Warenkorb</h3>
      <p class="small muted" style="margin:0">Haken links an den Rezepten setzen. Das Paket enthält Rezept, Zutaten, Allergene, Steuersatz und Wareneinsatz; Preis, Pfand, Verkäufer und Bestand sind nur Vorschläge für neue Artikel. Mit Stückzahlen rechnet die Planung den <strong>Warenkorb</strong>: was mitgeht, auf ganze Gebinde aufgerundet. Er kommt mit ins Paket; nach der Veranstaltung werden dort die Reste gezählt.</p>
      <div class="form-grid">${f('Für Veranstaltung (Name, nur zur Kontrolle)', html`<input type="text" id="paketEvent" maxlength="120" value="${state.eventName}" placeholder="z. B. Messe Mai">`)}
        ${f('Reserve in %', html`<input type="text" inputmode="decimal" id="wkReserve" value="${zahlText(state.reserve != null ? state.reserve : e.reserveProzent)}" style="width:6rem">`, 'Aufschlag auf den Bedarf, bevor auf Gebinde aufgerundet wird.')}
        ${f('Eis-Zuschlag in %', html`<input type="text" inputmode="decimal" id="wkEis" value="${zahlText(state.eisZuschlag != null ? state.eisZuschlag : e.eisZuschlagProzent)}" style="width:6rem">`, 'Für Schmelzen in der Kühlbox, zusätzlich zur Reserve.')}</div>
      ${picked.length ? html`<table class="t"><thead><tr><th>Rezept</th><th>Stückzahl</th><th>Vorschlag aus</th></tr></thead><tbody>
        ${picked.map((p) => html`<tr><td>${p.name}</td><td><input type="number" min="0" max="100000" data-stueck="${p.id}" value="${stueckVon(p)}" style="width:7rem" aria-label="Stückzahl ${p.name}"></td><td class="small muted">${p.zuletztVerkauft ? `verkauft bei „${p.zuletztVerkauft.veranstaltung}“: ${p.zuletztVerkauft.anzahl}` : p.initialStock != null ? `Startbestand ${p.initialStock}` : 'von Hand'}</td></tr>`)}
      </tbody></table>
      <div data-warenkorb>${warenkorbTabelle(state.warenkorb)}</div>` : ''}
      <div class="row"><button class="btn btn-primary" data-act="paket-download" ${picked.length ? '' : 'disabled'}>Paket mit ${picked.length} Rezept${picked.length === 1 ? '' : 'en'} herunterladen</button>
        <button class="btn btn-sm btn-ghost" data-act="paket-all">Alle auswählen</button>${picked.length ? html`<button class="btn btn-sm btn-ghost" data-act="paket-none">Auswahl leeren</button>` : ''}
        ${picked.length ? html`<button class="btn btn-sm" data-act="wk-einstellungen">Prozente als Standard speichern</button>` : ''}</div>
      ${missing.length ? html`<p class="small" style="color:var(--danger);margin:0">Wareneinsatz unvollständig bei: ${missing.map((p) => p.name).join(', ')}. Das Paket geht trotzdem, die Veranstaltung zeigt den Hinweis.</p>` : ''}
    </section>`;
  }
  // Verbrauch aus Veranstaltungen: gezählter Verbrauch gegen Soll aus den Verkäufen
  function verbrauchSection(c) {
    const list = c.abschluesse || [];
    const vz = (n, einheit) => (n == null ? '–' : `${n > 0 ? '+' : ''}${mengeText(n, einheit)}`);
    return html`<section class="card stack"><h3 style="margin:0">Verbrauch aus Veranstaltungen</h3>
      <p class="small muted" style="margin:0">Nach der Veranstaltung in deren Administration unter „Auswertung & Export“ → „Warenkorb und Restbestand“ die Reste zählen und <strong>Verbrauch für die Planung</strong> herunterladen. Hier einlesen: Die Planung vergleicht den gezählten Verbrauch mit dem, was laut Rezepten für die verkauften Artikel nötig war. Die Verkaufszahlen werden Vorschlag für die nächste Stückzahl.</p>
      <div><label class="btn btn-sm">Verbrauchsdatei einlesen <input type="file" id="verbrauchFile" accept=".json,application/json" hidden></label></div>
      ${list.map((a) => html`<div class="list-item">
        <div class="list-head"><h3>${a.veranstaltung.name || 'Veranstaltung'}</h3><span class="small muted">${a.verkauftGesamt} Artikel verkauft${a.gezaehltAm ? ` · gezählt ${new Date(a.gezaehltAm).toLocaleDateString('de-DE')}` : ' · noch nicht gezählt'}</span><span class="spacer"></span>
          <button class="btn btn-sm" data-abschluss="${a.abschlussId}">${state.offenAbschluss === a.abschlussId ? 'Zuklappen' : 'Ansehen'}</button><button class="btn btn-sm btn-ghost" data-abschlussdelete="${a.abschlussId}">Entfernen</button></div>
        ${state.offenAbschluss === a.abschlussId ? html`<table class="t"><thead><tr><th>Ware</th><th>mitgenommen</th><th>Rest</th><th>Verbrauch</th><th>laut Verkäufen</th><th>Abweichung</th></tr></thead><tbody>
          ${a.zeilen.map((z) => html`<tr><td>${z.name}</td><td>${mengeText(z.menge, z.einheit)}</td><td>${z.rest == null ? html`<span class="muted">nicht gezählt</span>` : mengeText(z.rest, z.einheit)}</td><td>${mengeText(z.verbrauch, z.einheit)}</td><td>${mengeText(z.soll, z.einheit)}</td><td>${z.differenz == null ? '–' : html`<span style="${Math.abs(z.differenzProzent || 0) > 10 ? 'color:var(--danger)' : ''}">${vz(z.differenz, z.einheit)}${z.differenzProzent != null ? ` (${z.differenzProzent > 0 ? '+' : ''}${zahlDe(z.differenzProzent, 1)} %)` : ''}</span>`}</td></tr>`)}
        </tbody></table>
        <p class="small muted" style="margin:0">Abweichung = Verbrauch minus Bedarf laut Rezepten (ohne Eis-Zuschlag und Reserve). Mehr als 10 % ist rot: Rezeptmengen, Schwund oder Zählung prüfen.${a.unbekannt.length ? ` Ohne Rezept in der Planung: ${a.unbekannt.join(', ')}.` : ''}</p>` : ''}
      </div>`)}
    </section>`;
  }
  async function readVerbrauchFile(file) {
    try {
      let datei;
      try { datei = JSON.parse(await file.text()); } catch { throw new Error('Die Datei ist kein gültiges JSON.'); }
      const r = await api('/api/verbrauch', { method: 'POST', body: { datei } });
      state.catalog = r.planung; state.offenAbschluss = datei.abschlussId; state.stueck = {}; render(); refreshWarenkorb(); // neue Vorschläge aus den Verkaufszahlen
      toast(`Verbrauch von „${r.name}“ ${r.ersetzt ? 'aktualisiert' : 'eingelesen'}.`, 'ok', 6000);
    } catch (err) { toast(err.message, 'error', 7000); }
  }
  function eventImportSection() {
    return html`<section class="card stack"><h3 style="margin:0">Aus einer Veranstaltung übernehmen</h3>
      <p class="small muted" style="margin:0">In der Administration der Veranstaltung „Veranstaltung exportieren“ wählen und die Datei hier einlesen. Für Artikel ohne Rezept in der Planung werden Rezepte angelegt; die Veranstaltung selbst bleibt unverändert.</p>
      <div><label class="btn btn-sm">Exportdatei einlesen <input type="file" id="eventFile" accept=".json,application/json" hidden></label></div>
    </section>`;
  }

  function productForm(p) {
    const v = p || { kind: 'drink', vatRate: 19, recipe: { items: [] }, ingredients: [], allergenCodes: [] };
    const r = v.recipe || {};
    const sellers = state.catalog.sellers || [];
    const cats = [...new Set([...(state.catalog.categories || []), ...state.catalog.products.map((x) => x.categoryName)].filter(Boolean))];
    const inp = (name, value, attrs = '') => html`<input type="text" name="${name}" value="${value == null ? '' : value}" ${raw(attrs)}>`;
    const money = (name, cents, ph = '') => html`<input type="text" inputmode="decimal" name="${name}" value="${euroIn(cents)}" placeholder="${ph}">`;
    const ta = (name, value, rows = 2) => html`<textarea name="${name}" rows="${rows}">${value || ''}</textarea>`;
    const sel = (name, options, value) => html`<select name="${name}">${options.map((o) => html`<option value="${o.value}" ${String(o.value) === String(value == null ? '' : value) ? 'selected' : ''}>${o.label}</option>`)}</select>`;
    return html`<form class="stack catalog-form" data-productform="${p ? p.id : 'new'}" data-rev="${p ? p.rev : ''}" style="margin-top:.75rem">
      <datalist id="catalogCats">${cats.map((x) => html`<option value="${x}"></option>`)}</datalist>
      <datalist id="catalogSellers">${sellers.map((x) => html`<option value="${x}"></option>`)}</datalist>
      <div class="form-grid">
        ${f('Name', inp('name', v.name, 'required maxlength="80"'))}
        ${f('Art', sel('kind', KINDS.map((k) => ({ value: k.id, label: k.label })), v.kind))}
        ${f('Mehrwertsteuer', sel('vatRate', [{ value: '', label: '– nicht angegeben –' }, { value: '19', label: '19 %' }, { value: '7', label: '7 %' }, { value: '0', label: '0 %' }], v.vatRate), 'Vorschlag nach Art (Getränke und Fanartikel 19 %, Snacks und Speisen 7 %), je Produkt änderbar, z. B. Milchmischgetränk zum Mitnehmen 7 %.')}
        ${f('Kategorie', inp('categoryName', v.categoryName, 'list="catalogCats" maxlength="60"'), 'Beim Übernehmen der gleichnamigen Kategorie der Veranstaltung zugeordnet oder dort angelegt.')}
        ${f('Kurzbeschreibung', ta('shortDescription', v.shortDescription), '', true)}
        ${f(v.kind === 'merch' ? 'Details (eine pro Zeile)' : 'Zutaten für Gäste (eine pro Zeile)', ta('ingredients', (v.ingredients || []).join('\n'), 3), '', true)}
        ${f('Hinweise zu Allergenen', inp('allergens', v.allergens, 'maxlength="300"'))}
        ${f('Menge für die Preisangabe', inp('volume', v.volume, 'maxlength="20" placeholder="z. B. 0,3 l"'))}
        <div class="f"><span>Alkohol</span><label class="check"><input type="checkbox" name="alcoholFree" ${v.alcoholFree ? 'checked' : ''}> Alkoholfrei</label>${inp('alcoholNote', v.alcoholNote, 'placeholder="Hinweis, z. B. „Garantiert ohne Alkohol“"')}</div>
        ${f('Barcode', inp('barcode', v.barcode, 'maxlength="40" inputmode="numeric"'))}
        <div class="f wide"><span>Allergene (LMIV) von Hand</span>${checks('allergenCodes', ALLERGENS, v.allergenCodes)}<small>Die Allergene der Rezeptzutaten kommen beim Paket automatisch dazu (siehe „Für Gäste“ unten).</small></div>
        <div class="f wide"><span>Zusatzstoff-Hinweise von Hand</span>${checks('additiveCodes', ZUSATZSTOFFE, v.additiveCodes)}<small>Für Gäste z. B. „chininhaltig“ oder „mit Farbstoff“. Die Hinweise der Zutaten kommen automatisch dazu.</small></div>
        ${f('Bild (Adresse)', inp('imageUrl', v.imageUrl, 'placeholder="/media/… oder https://…"'))}
        ${f('Geschichte (optional)', ta('story', v.story), '', true)}
        <div class="f wide"><span>Für das Barteam</span></div>
        ${f('Glas oder Becher', html`<select name="gefaess"><option value="">– aus dem Material wählen –</option>${state.catalog.ingredients.filter((i) => i.art === 'material' || i.name === r.gefaess).map((i) => html`<option value="${i.name}" ${i.name === r.gefaess ? 'selected' : ''}>${i.name}${i.fuellmengeMl ? ` (${zahlText(i.fuellmengeMl)} ml)` : ''}${i.mehrweg ? ' · Mehrweg' : ''}</option>`)}</select>`, 'Zählt mit 1 Stück in den Wareneinsatz (Mehrweg nicht). Neue Gläser und Becher unter „Zutaten und Material“ als Material anlegen.')}
        ${f('Glas als Text (falls nicht in der Liste)', inp('glass', r.glass))}
        ${f('Garnitur', inp('garnish', r.garnish))}
        ${f('Zubereitung', sel('zubereitung', ZUBEREITUNGEN.map(([value, label]) => ({ value, label })), r.zubereitung), 'Shaken, Rühren und Blenden verdünnen durch Schmelzwasser; das geht in den geschätzten Alkoholgehalt ein.')}
        ${f('Werkzeug', inp('werkzeug', r.werkzeug, 'maxlength="200" placeholder="z. B. Shaker, Barlöffel, Stampfer"'))}
        ${f('Zubereitungszeit in Sekunden', html`<input type="number" name="zeitSekunden" min="1" max="3600" value="${r.zeitSekunden || ''}" placeholder="z. B. 60">`, 'Für die Planung von Durchsatz und Personal.')}
        <div class="f wide"><span>Eis (nur Bar und Planung, nie für Gäste)</span>
          <table class="t"><thead><tr><th></th><th>Eis (aus Zutaten und Material)</th><th>Menge</th><th>Einheit</th></tr></thead><tbody>
            ${[['eisGlas', 'Im Glas'], ['eisMixen', 'Zum Shaken oder Rühren']].map(([k, label]) => html`<tr><td>${label}</td><td><input type="text" name="${k}_name" value="${(r[k] && r[k].name) || ''}" list="zutatNamen" maxlength="80" placeholder="z. B. Crushed Ice"></td><td><input type="text" inputmode="decimal" name="${k}_menge" value="${mengeIn(r[k] && r[k].menge)}" style="width:5rem" placeholder="180"></td><td><input type="text" name="${k}_einheit" value="${(r[k] && r[k].einheit) || 'g'}" list="einheiten" maxlength="30" style="width:7rem"></td></tr>`)}
          </tbody></table>
          <small>Eis als Material mit Grundeinheit g anlegen, mit Einkaufspreis (z. B. Sack 2 kg). Einmal wiegen, wie viel in Glas oder Shaker passt; als Portion („Schaufel“, „Glas voll“) eintragen. Eis im Glas zählt bei der Füllmenge des Bechers mit.</small></div>
        ${f('Rezeptmengen (Text)', ta('amounts', r.amounts), 'Wird beim Speichern aus den Rezeptzeilen erzeugt, wenn welche da sind.', true)}
        ${f('Arbeitsschritte', ta('steps', r.steps, 3), '', true)}
        <div class="f wide"><span>Rezept mit Mengen (Grundlage der Kalkulation und der Cocktailmaschine)</span>
          <datalist id="zutatNamen">${state.catalog.ingredients.map((i) => html`<option value="${i.name}"></option>`)}</datalist>
          <datalist id="einheiten">${einheitenListe().map((x) => html`<option value="${x}"></option>`)}</datalist>
          <table class="t"><thead><tr><th>Zutat</th><th>Menge</th><th>Einheit</th><th>Alkohol %</th><th>Gästen zeigen</th><th></th></tr></thead><tbody data-ritems>${(r.items || []).map((it) => ritemRow(it))}</tbody></table>
          <small>Einheit: ml, cl, l, g, kg, Stück oder eine Portion der Zutat (z. B. Sprühstoß), siehe „Zutaten und Einkaufspreise“. Alkohol %: leer lassen, wenn bei der Zutat eingetragen. „Gästen zeigen“: nein z. B. für Zuckersirup, der nicht in der Zutatenliste für Gäste stehen soll.</small>
          <div><button type="button" class="btn btn-sm" data-act="catalog-add-ritem">+ Zutat</button></div></div>
        <div class="f wide"><span>Kalkulation (intern)</span></div>
        ${f('Einkaufspreis je Stück in € (Zukaufware)', money('purchaseCents', v.purchaseCents, 'z. B. 0,80'), 'Ersetzt die Rezeptkosten.')}
        ${f('Verpackung und Sonstiges je Stück in €', money('extraCostCents', v.extraCostCents, 'z. B. 0,20'), 'Becher, Strohhalm, Garnitur.')}
        ${f('Ziel-Wareneinsatzquote in %', html`<input type="number" name="targetCostPercent" min="1" max="100" step="0.5" value="${v.targetCostPercent == null ? '' : v.targetCostPercent}" placeholder="z. B. 25">`, 'Wareneinsatz geteilt durch Netto-Preis. Daraus der Preisvorschlag.')}
        ${f('Notiz zur Kalkulation', inp('note', v.note, 'maxlength="1000"'))}
        <div class="f wide"><span>Vorschläge für neue Veranstaltungen</span><small>Werden beim Übernehmen in die Veranstaltung kopiert und gelten dann nur dort.</small></div>
        ${f('Preis in € (leer = kostenlos)', money('priceCents', v.priceCents, 'z. B. 6,00'))}
        ${f('Pfand in € je Stück', money('depositCents', v.depositCents, 'z. B. 2,00'))}
        ${f('Verkäufer (Kurzname)', inp('sellerName', v.sellerName, 'list="catalogSellers" maxlength="80"'), 'Wird der gleichnamigen Organisation der Veranstaltung zugeordnet.')}
        ${f('Startbestand', html`<input type="number" name="initialStock" min="0" value="${v.initialStock == null ? '' : v.initialStock}" placeholder="unbegrenzt">`)}
        ${f('Höchstens pro Bestellung', html`<input type="number" name="maxPerOrder" min="1" value="${v.maxPerOrder == null ? '' : v.maxPerOrder}" placeholder="ohne Grenze">`)}
      </div>
      <div data-calcbox>${productCalc(p ? { ...p, cost: p.cost, calc: p.calc } : null)}</div>
      <div class="row"><button class="btn btn-primary">Rezept speichern</button><button type="button" class="btn btn-ghost" data-act="catalog-cancel">Abbrechen</button><span class="spacer"></span>
        ${p ? html`<button type="button" class="btn btn-sm" data-catalogarchive="${p.id}">${p.archived ? 'Wiederherstellen' : 'Archivieren'}</button><button type="button" class="btn btn-sm btn-ghost" data-catalogdelete="${p.id}">Löschen</button>` : ''}</div>
    </form>`;
  }
  const einheitenListe = () => [...new Set(['ml', 'cl', 'l', 'g', 'kg', 'Stück', ...state.catalog.ingredients.flatMap((i) => (i.portionen || []).map((p) => p.name))])];
  const mengeIn = (v) => (v == null || v === '' || v === 0 ? '' : String(v).replace('.', ','));
  const ritemRow = (it = {}) => html`<tr><td><input type="text" name="ri_name" value="${it.name || ''}" maxlength="80" placeholder="z. B. Weißer Rum" list="zutatNamen"></td><td><input type="text" inputmode="decimal" name="ri_menge" value="${mengeIn(it.menge)}" style="width:5rem" placeholder="4"></td><td><input type="text" name="ri_einheit" value="${it.einheit === 'stueck' ? 'Stück' : it.einheit || 'cl'}" list="einheiten" maxlength="30" style="width:7rem"></td><td><input type="number" name="ri_alc" min="0" max="100" value="${it.alcohol || ''}" style="width:5rem"><input type="hidden" name="ri_hand" value="${it.hand ? '1' : ''}"></td><td><select name="ri_gast"><option value="1">ja</option><option value="0" ${it.gast === false ? 'selected' : ''}>nein</option></select></td><td><button type="button" class="btn btn-sm btn-ghost" data-act="catalog-del-ritem" aria-label="Zeile entfernen">✕</button></td></tr>`;
  // Kalkulation kommt vom Planungsprogramm (eine Rechnung, katalog.js); view = { cost, calc, priceCents, vatRate }
  function productCalc(view) {
    if (!view || !view.cost) return html`<p class="small muted">Die Kalkulation erscheint beim Ausfüllen.</p>`;
    return html`${calcPanel(view.cost, view.calc, { priceCents: view.priceCents, vatRate: view.vatRate, feePercent: state.catalog.feePercent })}${gastPanel(view)}`;
  }
  // Was Gäste aus dem Rezept erfahren (berechnet aus den Zutaten, katalog.js gastInfo)
  function gastPanel(view) {
    const g = view.gast;
    if (!g) return '';
    const allergene = [...new Set([...(view.allergenCodes || []), ...g.allergenCodes])].map((c) => (ALLERGENS.find((a) => a.id === c) || {}).name).filter(Boolean);
    const hinweise = g.additiveTexts;
    const zutaten = (view.ingredients || []).length ? view.ingredients : g.zutatenVorschlag;
    return html`<div class="stack" style="border-top:1px solid var(--line);margin-top:.6rem;padding-top:.5rem" data-gastbox>
      <strong>Für Gäste (geht so ins Paket)</strong>
      <table class="t calc-table"><tbody>
        <tr><td>Zutaten</td><td>${zutaten.join(', ') || '–'}${(view.ingredients || []).length ? ' (von Hand)' : g.zutatenVorschlag.length ? ' (Vorschlag aus dem Rezept)' : ''}</td></tr>
        <tr><td>Allergene</td><td>${allergene.join(', ') || 'keine angegeben'}</td></tr>
        <tr><td>Hinweise</td><td>${hinweise.join(', ') || 'keine'}</td></tr>
        <tr><td>Alkohol</td><td>${view.alcoholFree ? 'alkoholfrei' : g.alkoholVol > 0 ? `ca. ${String(g.alkoholVol).replace('.', ',')} % vol (geschätzt, mit Schmelzwasser)${String(view.alcoholNote || '').trim() ? ' · Hinweis von Hand hat Vorrang' : ''}` : '–'}</td></tr>
      </tbody></table>
      ${g.ohneAlkoholAngabe.length ? html`<p class="small muted" style="margin:0">Ohne Alkoholangabe: ${g.ohneAlkoholAngabe.join(', ')}. Bei der Zutat „% vol“ eintragen (0 für alkoholfrei).</p>` : ''}
      ${g.warnungen.length ? html`<p class="small" style="color:var(--danger);margin:0">${g.warnungen.join(' ')}</p>` : ''}
      ${!(view.ingredients || []).length && g.zutatenVorschlag.length ? html`<div><button type="button" class="btn btn-sm" data-act="gast-zutaten" data-names="${g.zutatenVorschlag.join('\n')}">Vorschlag in „Zutaten für Gäste“ übernehmen</button></div>` : ''}
    </div>`;
  }
  let calcTimer = null;
  function refreshCalc(form) {
    clearTimeout(calcTimer);
    calcTimer = setTimeout(async () => {
      const { product } = readProductForm(form);
      try {
        const view = await api('/api/kalkulation', { method: 'POST', body: { product } });
        const box = form.querySelector('[data-calcbox]');
        if (box) box.innerHTML = String(productCalc(view));
      } catch { /* nächste Eingabe versucht es erneut */ }
    }, 250);
  }
  function readProductForm(form) {
    const fd = new FormData(form);
    const get = (k) => String(fd.get(k) || '');
    const names = fd.getAll('ri_name'); const mengen = fd.getAll('ri_menge'); const einheiten = fd.getAll('ri_einheit'); const alcs = fd.getAll('ri_alc'); const hands = fd.getAll('ri_hand'); const gaeste = fd.getAll('ri_gast');
    const items = names.map((n, i) => ({ name: String(n).trim(), menge: Number(String(mengen[i]).replace(',', '.')) || 0, einheit: String(einheiten[i] || 'ml').trim() || 'ml', alcohol: Math.max(0, Number(alcs[i]) || 0), hand: !!hands[i], gast: gaeste[i] !== '0' })).filter((x) => x.name);
    const num = (k) => (get(k) === '' ? null : Number(get(k)));
    const eis = (k) => (get(`${k}_name`).trim() ? { name: get(`${k}_name`).trim(), menge: Number(get(`${k}_menge`).replace(',', '.')) || 0, einheit: get(`${k}_einheit`).trim() || 'g' } : null);
    const p = {
      name: get('name').trim(), kind: get('kind'), vatRate: get('vatRate') === '' ? null : Number(get('vatRate')), categoryName: get('categoryName'),
      shortDescription: get('shortDescription'), ingredients: get('ingredients').split(/\n|,/).map((x) => x.trim()).filter(Boolean), allergens: get('allergens'),
      volume: get('volume'), alcoholFree: fd.get('alcoholFree') === 'on', alcoholNote: get('alcoholNote'), barcode: get('barcode'), allergenCodes: fd.getAll('allergenCodes'), additiveCodes: fd.getAll('additiveCodes'),
      imageUrl: get('imageUrl'), story: get('story'),
      recipe: {
        gefaess: get('gefaess'), glass: get('glass'), garnish: get('garnish'), amounts: get('amounts'), steps: get('steps'), items,
        zubereitung: get('zubereitung'), werkzeug: get('werkzeug'), zeitSekunden: num('zeitSekunden'),
        eisGlas: eis('eisGlas'), eisMixen: eis('eisMixen'),
      },
      purchaseCents: parseEuro(get('purchaseCents')), extraCostCents: parseEuro(get('extraCostCents')), targetCostPercent: num('targetCostPercent'), note: get('note'),
      priceCents: parseEuro(get('priceCents')), depositCents: parseEuro(get('depositCents')), sellerName: get('sellerName'), initialStock: num('initialStock'), maxPerOrder: num('maxPerOrder'),
    };
    const bad = ['purchaseCents', 'extraCostCents', 'priceCents', 'depositCents'].filter((k) => p[k] === undefined);
    return { product: p, bad };
  }

  // Zutaten und Einkaufspreise (Etappe 2): Grundeinheit, Portionen, Quellen, Kalkulationspreis, CSV-Import
  const EINHEIT_NAME = { ml: 'ml', g: 'g', stueck: 'Stück' };
  const zahlText = (n) => (n == null ? '' : String(n).replace('.', ','));
  const preisText = (i) => {
    if (!i.preis) return 'kein Preis';
    const je = i.einheit === 'stueck' ? i.preis.preisCents / i.preis.gebinde : (i.preis.preisCents * (i.einheit === 'ml' ? 10 : 100)) / i.preis.gebinde;
    return `${eur(i.preis.preisCents)} je ${zahlText(i.preis.gebinde)} ${EINHEIT_NAME[i.einheit]}${i.preis.quelle ? ` (${i.preis.quelle})` : ' (von Hand)'} · ${eur(Math.round(je))} je ${i.einheit === 'stueck' ? 'Stück' : i.einheit === 'ml' ? '10 ml' : '100 g'}`;
  };
  function ingredientSection(c) {
    const known = new Set(c.ingredients.map((i) => normName(i.name)));
    const missing = [...new Set(c.products.filter((p) => !p.archived).flatMap((p) => p.cost.missing))].filter((n) => !known.has(normName(n)));
    const zutaten = c.ingredients.filter((i) => i.art !== 'material');
    const material = c.ingredients.filter((i) => i.art === 'material');
    const ingItem = (i) => html`<div class="list-item">
        <div class="list-head"><h3>${i.name}</h3>${i.art === 'material' ? html`<span class="pill pill-muted">Material${i.mehrweg ? ' · Mehrweg' : ''}</span>` : ''}<span class="small muted">${EINHEIT_NAME[i.einheit]}${i.fuellmengeMl ? ` · fasst ${zahlText(i.fuellmengeMl)} ml` : ''}${(i.portionen || []).length ? ` · ${i.portionen.map((p) => `${p.name} = ${zahlText(p.menge)} ${EINHEIT_NAME[i.einheit]}`).join(', ')}` : ''} · ${i.alkoholVol != null ? `${zahlText(i.alkoholVol)} % vol · ` : ''}${(i.zusatzstoffe || []).length ? `${i.zusatzstoffe.map((z) => (ZUSATZSTOFFE.find((a) => a.id === z) || {}).name).join(', ')} · ` : ''}${(i.quellen || []).length} Quelle${(i.quellen || []).length === 1 ? '' : 'n'} · ${preisText(i)}</span>
          <span class="spacer"></span><button class="btn btn-sm" data-ingedit="${i.id}">${state.ingOpen === i.id ? 'Zuklappen' : 'Bearbeiten'}</button></div>
        ${state.ingOpen === i.id ? ingredientForm(i) : ''}</div>`;
    return html`<section class="card stack"><div class="row"><h3 style="margin:0">Zutaten und Material (${c.ingredients.length})</h3><span class="spacer"></span>
        <button class="btn btn-sm btn-primary" data-act="ingredient-new">+ Neue Zutat</button><button class="btn btn-sm" data-act="material-new">+ Neues Material</button></div>
      <p class="small muted" style="margin:0">Material (Gläser, Becher, Strohhalme) wird wie eine Zutat gepflegt, mit Quellen und Preis; Gefäße haben dazu Füllmenge und Mehrweg. Jede Zutat hat eine Grundeinheit (ml, g oder Stück), beliebig viele Einkaufsquellen und einen Kalkulationspreis: aus einer gewählten Quelle oder von Hand. Eigene Portionen wie „Sprühstoß“ oder „Dash“ einmal ausmessen und in ml eintragen. Rezeptzeilen werden über den Namen verbunden.</p>
      ${missing.length ? html`<div class="row"><span class="small">Ohne Zutat in der Liste: ${missing.join(', ')}</span><button class="btn btn-sm" data-act="ingredient-missing" data-names="${missing.join('\n')}">${missing.length} anlegen</button></div>` : ''}
      ${state.ingOpen === 'new' || state.ingOpen === 'new-material' ? ingredientForm(null, state.ingOpen === 'new-material') : ''}
      ${zutaten.map(ingItem)}
      <h4 style="margin:.6rem 0 0">Material: Gläser, Becher, Strohhalme …</h4>
      ${material.length ? material.map(ingItem) : html`<p class="small muted" style="margin:0">Noch kein Material. Gläser und Becher hier anlegen; das Rezept wählt sein Gefäß daraus.</p>`}
      <form id="feeForm" class="row" style="border-top:1px solid var(--line);padding-top:.6rem">${f('Kartengebühr je Zahlung in %', html`<input type="text" inputmode="decimal" name="feePercent" value="${String(c.feePercent).replace('.', ',')}" style="width:6rem">`, 'SumUp-Standard 1,39 %. Geht in den Deckungsbeitrag ein.')}<button class="btn btn-sm">Speichern</button></form>
    </section>
    ${csvSection()}`;
  }
  function ingredientForm(i, material = false) {
    const v = i || { art: material ? 'material' : 'zutat', einheit: material ? 'stueck' : 'ml', portionen: [], quellen: [], kalkulation: {} };
    const k = v.kalkulation || {};
    const eh = EINHEIT_NAME[v.einheit];
    return html`<form class="stack" data-ingform="${i ? i.id : material ? 'new-material' : 'new'}" style="margin-top:.75rem">
      <div class="form-grid">
        ${f('Name', html`<input type="text" name="name" value="${v.name || ''}" maxlength="80" required>`)}
        ${f('Art', html`<select name="art"><option value="zutat" ${v.art !== 'material' ? 'selected' : ''}>Zutat</option><option value="material" ${v.art === 'material' ? 'selected' : ''}>Material (Glas, Becher, Strohhalm …)</option></select>`)}
        ${f('Füllmenge in ml (nur Gefäße)', html`<input type="text" inputmode="decimal" name="fuellmengeMl" value="${zahlText(v.fuellmengeMl)}" placeholder="z. B. 300">`, 'Die Kalkulation warnt, wenn ein Rezept mehr enthält.')}
        <div class="f"><span>Mehrweg</span><label class="check"><input type="checkbox" name="mehrweg" ${v.mehrweg ? 'checked' : ''}> Mehrweg (Glas, Pfandbecher): zählt nicht in den Wareneinsatz</label></div>
        ${f('Alkohol in % vol', html`<input type="text" inputmode="decimal" name="alkoholVol" value="${zahlText(v.alkoholVol)}" placeholder="z. B. 40, alkoholfrei 0">`, 'Daraus schätzt das Rezept den Alkoholgehalt für Gäste.')}
        ${f('Grundeinheit', html`<select name="einheit">${['ml', 'g', 'stueck'].map((x) => html`<option value="${x}" ${v.einheit === x ? 'selected' : ''}>${EINHEIT_NAME[x]}</option>`)}</select>`, 'Gebinde, Portionen und Rezeptzeilen werden darin gerechnet. cl und l passen zu ml, kg zu g.')}
      </div>
      ${v.art === 'material' ? '' : html`<div class="f wide"><span>Allergene der Zutat</span>${checks('ing_allergene', ALLERGENS, v.allergene)}</div>
      <div class="f wide"><span>Zusatzstoff-Hinweise der Zutat</span>${checks('ing_zusatz', ZUSATZSTOFFE, v.zusatzstoffe)}<small>Vom Etikett übernehmen, z. B. Tonic: Chinin; Blue Curaçao: Farbstoff. Rezepte mit dieser Zutat zeigen den Hinweis den Gästen.</small></div>`}
      <div class="f wide"><span>Eigene Portionen</span>
        <table class="t"><thead><tr><th>Name</th><th>entspricht (${eh})</th><th></th></tr></thead><tbody data-portionen>${(v.portionen || []).map((p) => portionRow(p))}</tbody></table>
        <div><button type="button" class="btn btn-sm" data-act="portion-add">+ Portion</button></div>
        <small>Beispiel: Sprühstoß = 0,1 ml. So messen: Zerstäuber wiegen, 20 Mal sprühen, wieder wiegen, Differenz durch 20 (1 g ≈ 1 ml).</small></div>
      <div class="f wide"><span>Einkaufsquellen und Kalkulationspreis</span>
        <table class="t"><thead><tr><th>Kalk.</th><th>Händler</th><th>Gebinde (${eh})</th><th>Preis €</th><th>Link</th><th>Stand</th><th>Notiz</th><th></th></tr></thead>
          <tbody data-quellen>${(v.quellen || []).map((q) => quelleRow(q, k.quelleId === q.id))}</tbody></table>
        <div><button type="button" class="btn btn-sm" data-act="quelle-add">+ Quelle</button></div>
        <label class="check"><input type="radio" name="kalk" value="" ${k.quelleId ? '' : 'checked'}> Preis von Hand:</label>
        <div class="row"><input type="text" inputmode="decimal" name="handGebinde" value="${zahlText(k.gebinde)}" placeholder="Gebinde in ${eh}, z. B. 700" style="width:12rem"><input type="text" inputmode="decimal" name="handPreis" value="${euroIn(k.preisCents)}" placeholder="Preis €, z. B. 14,00" style="width:10rem"></div>
        <small>Mit „Kalk.“ eine Quelle als Kalkulationspreis wählen: Ändert sich ihr Preis (z. B. durch einen Import), ändert sich die Kalkulation mit.</small></div>
      <div class="row"><button class="btn btn-primary">Zutat speichern</button><button type="button" class="btn btn-ghost" data-act="ingredient-cancel">Abbrechen</button><span class="spacer"></span>
        ${i ? html`<button type="button" class="btn btn-sm btn-ghost" data-ingdelete="${i.id}">Löschen</button>` : ''}</div>
    </form>`;
  }
  const portionRow = (p = {}) => html`<tr><td><input type="text" name="p_name" value="${p.name || ''}" maxlength="30" placeholder="z. B. Sprühstoß"></td><td><input type="text" inputmode="decimal" name="p_menge" value="${zahlText(p.menge)}" placeholder="0,1" style="width:6rem"></td><td><button type="button" class="btn btn-sm btn-ghost" data-act="row-remove" aria-label="Zeile entfernen">✕</button></td></tr>`;
  let quelleSeq = 0;
  const quelleRow = (q = {}, kalk = false) => {
    const key = q.id || `neu${(quelleSeq += 1)}`;
    return html`<tr><td><input type="radio" name="kalk" value="${key}" ${kalk ? 'checked' : ''} aria-label="Als Kalkulationspreis"><input type="hidden" name="q_id" value="${key}"></td>
      <td><input type="text" name="q_haendler" value="${q.haendler || ''}" maxlength="80" placeholder="z. B. Metro" style="width:8rem"></td>
      <td><input type="text" inputmode="decimal" name="q_gebinde" value="${zahlText(q.gebinde)}" style="width:5rem"></td>
      <td><input type="text" inputmode="decimal" name="q_preis" value="${euroIn(q.preisCents)}" style="width:5rem"></td>
      <td>${q.link ? html`<a href="${q.link}" target="_blank" rel="noopener noreferrer" title="${q.link}">↗</a> ` : ''}<input type="url" name="q_link" value="${q.link || ''}" placeholder="https://…" style="width:8rem"></td>
      <td><input type="date" name="q_datum" value="${q.datum || ''}"></td>
      <td><input type="text" name="q_notiz" value="${q.notiz || ''}" maxlength="200" style="width:8rem"></td>
      <td><button type="button" class="btn btn-sm btn-ghost" data-act="row-remove" aria-label="Quelle entfernen">✕</button></td></tr>`;
  };
  function readIngredientForm(form) {
    const fd = new FormData(form);
    const num = (x) => { const t = String(x || '').trim().replace(',', '.'); return t === '' ? null : Number(t); };
    const pn = fd.getAll('p_name'); const pm = fd.getAll('p_menge');
    const ids = fd.getAll('q_id'); const h = fd.getAll('q_haendler'); const g = fd.getAll('q_gebinde'); const pr = fd.getAll('q_preis'); const l = fd.getAll('q_link'); const d = fd.getAll('q_datum'); const n = fd.getAll('q_notiz');
    const quellen = ids.map((id, x) => ({ id: /^qul_/.test(id) ? id : undefined, key: id, haendler: String(h[x] || '').trim(), gebinde: num(g[x]), preisCents: parseEuro(pr[x]), link: l[x], datum: d[x], notiz: n[x] }))
      .filter((q) => q.haendler || q.preisCents != null); // leere Zeilen verwirft auch das Planungsprogramm
    const bad = quellen.some((q) => q.preisCents === undefined) || parseEuro(fd.get('handPreis')) === undefined;
    const kalk = String(fd.get('kalk') || '');
    return {
      bad,
      kalkKey: kalk,
      zutat: {
        name: String(fd.get('name') || '').trim(), einheit: fd.get('einheit'), art: fd.get('art'), fuellmengeMl: num(fd.get('fuellmengeMl')), mehrweg: fd.get('mehrweg') === 'on',
        alkoholVol: num(fd.get('alkoholVol')), allergene: fd.getAll('ing_allergene'), zusatzstoffe: fd.getAll('ing_zusatz'),
        portionen: pn.map((name, x) => ({ name, menge: num(pm[x]) })).filter((p) => String(p.name).trim()),
        quellen,
        kalkulation: { quelleId: null, gebinde: num(fd.get('handGebinde')), preisCents: parseEuro(fd.get('handPreis')) },
      },
    };
  }
  function csvSection() {
    const v = state.csv;
    const zs = v && v.vorschau && v.vorschau.zusammenfassung;
    const AKTION = { neu: 'neue Quelle', aktualisiert: 'Preis aktualisiert', gleich: 'unverändert', fehler: 'Fehler' };
    return html`<section class="card stack"><h3 style="margin:0">Preise aus CSV importieren</h3>
      <p class="small muted" style="margin:0">Für recherchierte Preise (z. B. von Claude): Kopfzeile <code>Zutat;Händler;Gebinde;Einheit;Preis;Link;Datum;Notiz</code>, optional <code>Art</code> (Zutat oder Material), eine Zeile je Angebot. Gleicher Händler mit gleichem Gebinde aktualisiert die Quelle, sonst kommt eine neue dazu. Unbekannte Zutaten werden angelegt; ihre erste Quelle wird Kalkulationspreis. Erst Vorschau, dann übernehmen.</p>
      <div class="row"><label class="btn btn-sm">CSV-Datei wählen <input type="file" id="csvFile" accept=".csv,text/csv,text/plain" hidden></label>
        <label class="small">Grundeinheit neuer Zutaten ohne Einheit: <select id="csvEinheit">${['ml', 'g', 'stueck'].map((x) => html`<option value="${x}" ${(state.csvEinheit || 'ml') === x ? 'selected' : ''}>${EINHEIT_NAME[x]}</option>`)}</select></label></div>
      ${zs ? html`<div class="stack" style="border-top:1px solid var(--line);padding-top:.6rem">
        <strong>Vorschau: ${v.name}</strong>
        <p class="small" style="margin:0">${zs.neueZutaten} neue Zutaten, ${zs.neueQuellen} neue Quellen, ${zs.aktualisiert} Preise aktualisiert, ${zs.gleich} unverändert${zs.fehler ? `, ${zs.fehler} Zeilen mit Fehler (werden übersprungen)` : ''}. ${zs.kalkulationGeaendert ? `${zs.kalkulationGeaendert} Kalkulationspreise ändern sich.` : ''}</p>
        <table class="t"><thead><tr><th>Zeile</th><th>Zutat</th><th>Händler</th><th>Gebinde</th><th>Preis</th><th>Ergebnis</th></tr></thead><tbody>
          ${v.vorschau.zeilen.map((z) => html`<tr><td>${z.zeile}</td><td>${z.zutat}${z.neueZutat ? html` <span class="pill">neu</span>` : ''}</td><td>${z.haendler}</td><td>${z.gebindeText || ''}</td><td>${z.preisCents != null ? eur(z.preisCents) : ''}</td><td>${z.aktion === 'fehler' ? html`<span style="color:var(--danger)">${z.fehler}</span>` : AKTION[z.aktion]}${z.kalkulation ? ' · Kalkulation' : ''}</td></tr>`)}
        </tbody></table>
        <div class="row">${zs.neueQuellen + zs.aktualisiert ? html`<button class="btn btn-primary btn-sm" data-act="csv-apply">Übernehmen</button>` : ''}<button class="btn btn-sm btn-ghost" data-act="csv-cancel">Schließen</button></div>
      </div>` : ''}
    </section>`;
  }
  async function csvVorschau() {
    const v = state.csv;
    v.vorschau = await api('/api/quellen/vorschau', { method: 'POST', body: { csv: v.text, einheit: v.einheit } });
    render();
  }

  function render() {
    main.innerHTML = String(viewPage());
  }
  const today = () => new Date().toISOString().slice(0, 10);
  const slug = (t) => String(t || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

  // Klicks
  main.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const ds = b.dataset;
    try {
      if (ds.act === 'paket-all') { state.catalog.products.filter((p) => !p.archived).forEach((p) => state.picked.add(p.id)); render(); refreshWarenkorb(); return; }
      if (ds.act === 'paket-none') { state.picked.clear(); state.warenkorb = null; render(); return; }
      if (ds.act === 'wk-einstellungen') {
        const b = warenkorbBody(state.catalog);
        state.catalog = await api('/api/einstellungen', { method: 'PUT', body: { reserveProzent: b.reserveProzent, eisZuschlagProzent: b.eisZuschlagProzent } });
        state.reserve = null; state.eisZuschlag = null; render(); toast('Reserve und Eis-Zuschlag gespeichert.', 'ok'); return;
      }
      if (ds.abschluss) { state.offenAbschluss = state.offenAbschluss === ds.abschluss ? null : ds.abschluss; render(); return; }
      if (ds.abschlussdelete) { const r = await api(`/api/verbrauch/${ds.abschlussdelete}`, { method: 'DELETE' }); state.catalog = r.planung; render(); toast('Abschluss entfernt.', 'ok'); return; }
      if (ds.act === 'paket-download') {
        const { paket } = await api('/api/paket', { method: 'POST', body: { ...warenkorbBody(state.catalog), veranstaltung: state.eventName } });
        PL.download(`veranstaltungspaket-${slug(state.eventName) || 'planung'}-${today()}.json`, paket);
        toast(`Paket mit ${paket.artikel.length} Rezept${paket.artikel.length === 1 ? '' : 'en'} heruntergeladen.`, 'ok');
        return;
      }
      if (ds.act === 'catalog-new') { state.catalogOpen = 'new'; render(); return; }
      if (ds.act === 'catalog-cancel') { state.catalogOpen = null; render(); return; }
      if (ds.catalogedit) { state.catalogOpen = state.catalogOpen === ds.catalogedit ? null : ds.catalogedit; render(); return; }
      if (ds.act === 'gast-zutaten') { const form = b.closest('form'); form.querySelector('[name=ingredients]').value = ds.names; form.dispatchEvent(new Event('input', { bubbles: true })); return; }
      if (ds.act === 'catalog-add-ritem') { b.closest('form').querySelector('[data-ritems]').insertAdjacentHTML('beforeend', String(ritemRow())); return; }
      if (ds.act === 'catalog-del-ritem') { const form = b.closest('form'); b.closest('tr').remove(); form.dispatchEvent(new Event('input', { bubbles: true })); return; }
      if (ds.act === 'ingredient-new') { state.ingOpen = 'new'; render(); return; }
      if (ds.act === 'material-new') { state.ingOpen = 'new-material'; render(); return; }
      if (ds.act === 'ingredient-cancel') { state.ingOpen = null; render(); return; }
      if (ds.ingedit) { state.ingOpen = state.ingOpen === ds.ingedit ? null : ds.ingedit; render(); return; }
      if (ds.act === 'portion-add') { b.closest('form').querySelector('[data-portionen]').insertAdjacentHTML('beforeend', String(portionRow())); return; }
      if (ds.act === 'quelle-add') { b.closest('form').querySelector('[data-quellen]').insertAdjacentHTML('beforeend', String(quelleRow())); return; }
      if (ds.act === 'row-remove') { b.closest('tr').remove(); return; }
      if (ds.act === 'ingredient-missing') {
        const r = await api('/api/zutaten', { method: 'POST', body: { namen: ds.names.split('\n') } });
        state.catalog = r.planung; render(); toast(`${r.angelegt} Zutaten angelegt. Preise bei den Zutaten eintragen.`, 'ok'); return;
      }
      if (ds.ingdelete) {
        const z = state.catalog.ingredients.find((x) => x.id === ds.ingdelete);
        if (!window.confirm(`Zutat „${z.name}“ mit allen Quellen löschen?`)) return;
        const r = await api(`/api/zutaten/${z.id}`, { method: 'DELETE' });
        state.ingOpen = null; state.catalog = r.planung; render(); toast('Zutat gelöscht.', 'ok'); return;
      }
      if (ds.act === 'csv-cancel') { state.csv = null; render(); return; }
      if (ds.act === 'csv-apply') {
        const r = await api('/api/quellen/import', { method: 'POST', body: { csv: state.csv.text, einheit: state.csv.einheit } });
        state.csv = null; state.catalog = r.planung; render();
        toast(`Übernommen: ${r.zusammenfassung.neueQuellen} neue Quellen, ${r.zusammenfassung.aktualisiert} Preise aktualisiert.`, 'ok', 6000); return;
      }
      if (ds.catalogarchive) {
        const p = productOf(ds.catalogarchive);
        await api(`/api/rezepte/${p.id}`, { method: 'PUT', body: { rev: p.rev, product: { archived: !p.archived } } });
        await load(); render(); toast(p.archived ? 'Rezept wiederhergestellt.' : 'Rezept archiviert.', 'ok'); return;
      }
      if (ds.catalogdelete) {
        const p = productOf(ds.catalogdelete);
        if (!window.confirm(`Rezept „${p.name}“ endgültig löschen? Veranstaltungen, die es schon importiert haben, behalten ihre Kopie.`)) return;
        state.picked.delete(p.id);
        await api(`/api/rezepte/${p.id}`, { method: 'DELETE' });
        state.catalogOpen = null; await load(); render(); toast('Rezept gelöscht.', 'ok');
      }
    } catch (err) { toast(err.message, 'error', 7000); }
  });

  // Formulare
  main.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    try {
      if (form.dataset.productform) {
        const { product, bad } = readProductForm(form);
        if (bad.length) { toast('Bitte Beträge in Euro angeben, z. B. 3,50.', 'error'); return; }
        const id = form.dataset.productform;
        if (id === 'new') await api('/api/rezepte', { method: 'POST', body: { product } });
        else await api(`/api/rezepte/${id}`, { method: 'PUT', body: { rev: Number(form.dataset.rev), product } });
        state.catalogOpen = null; await load(); render(); toast('Rezept gespeichert.', 'ok');
        return;
      }
      if (form.dataset.ingform) {
        const { zutat, bad, kalkKey } = readIngredientForm(form);
        if (bad) { toast('Bitte Preise in Euro angeben, z. B. 14,00.', 'error'); return; }
        const id = form.dataset.ingform.startsWith('new') ? 'new' : form.dataset.ingform;
        // Neue Quellen bekommen ihre Kennung erst beim Speichern: Auswahl „Kalk.“ danach zuordnen
        const idx = /^qul_/.test(kalkKey) ? -1 : zutat.quellen.findIndex((q) => q.key === kalkKey);
        if (/^qul_/.test(kalkKey)) zutat.kalkulation.quelleId = kalkKey;
        zutat.quellen.forEach((q) => { delete q.key; });
        let r = id === 'new' ? await api('/api/zutaten', { method: 'POST', body: { zutat } }) : await api(`/api/zutaten/${id}`, { method: 'PUT', body: { zutat } });
        if (idx >= 0 && r.zutat.quellen[idx]) {
          r = await api(`/api/zutaten/${r.zutat.id}`, { method: 'PUT', body: { zutat: { ...r.zutat, kalkulation: { ...r.zutat.kalkulation, quelleId: r.zutat.quellen[idx].id } } } });
        }
        state.ingOpen = null; state.catalog = r.planung; render(); toast('Zutat gespeichert.', 'ok');
        return;
      }
      if (form.id === 'feeForm') {
        state.catalog = await api('/api/einstellungen', { method: 'PUT', body: { feePercent: new FormData(form).get('feePercent') } });
        render(); toast('Kartengebühr gespeichert.', 'ok');
      }
    } catch (err) { toast(err.message, 'error', 7000); }
  });

  // Kalkulation im Formular live mitrechnen
  main.addEventListener('input', (e) => {
    const el = e.target;
    if (el.dataset && el.dataset.stueck) { state.stueck[el.dataset.stueck] = el.value; refreshWarenkorb(); return; }
    if (el.id === 'wkReserve' || el.id === 'wkEis') {
      const n = el.value.trim() === '' ? null : Number(el.value.replace(',', '.'));
      if (n == null || (n >= 0 && n <= 200)) { if (el.id === 'wkReserve') state.reserve = n; else state.eisZuschlag = n; refreshWarenkorb(); }
      return;
    }
    const pform = el.closest && el.closest('form[data-productform]');
    if (!pform) return;
    if (el.name === 'kind' && pform.elements.vatRate.value === '') pform.elements.vatRate.value = String((KINDS.find((k) => k.id === el.value) || KINDS[0]).vatRate);
    refreshCalc(pform);
  });
  main.addEventListener('change', (e) => {
    const el = e.target;
    if (el.closest && el.closest('form[data-productform]')) { if (el.tagName === 'SELECT' || el.type === 'checkbox') el.dispatchEvent(new Event('input', { bubbles: true })); return; }
    if (el.id === 'catalogArchived') { state.catalogShowArchived = el.checked; render(); return; }
    if (el.dataset && el.dataset.pick) { if (el.checked) state.picked.add(el.dataset.pick); else state.picked.delete(el.dataset.pick); render(); refreshWarenkorb(); return; }
    if (el.id === 'verbrauchFile' && el.files && el.files[0]) { readVerbrauchFile(el.files[0]); return; }
    if (el.id === 'paketEvent') { state.eventName = el.value.trim(); return; }
    if (el.id === 'eventFile' && el.files && el.files[0]) readEventFile(el.files[0]);
    if (el.id === 'csvFile' && el.files && el.files[0]) {
      const file = el.files[0];
      file.text().then((text) => { state.csv = { name: file.name, text, einheit: state.csvEinheit || 'ml' }; return csvVorschau(); }).catch((err) => toast(err.message, 'error', 7000));
    }
    if (el.id === 'csvEinheit') { state.csvEinheit = el.value; if (state.csv) { state.csv.einheit = el.value; csvVorschau().catch((err) => toast(err.message, 'error', 7000)); } }
  });
  async function readEventFile(file) {
    try {
      let datei;
      try { datei = JSON.parse(await file.text()); } catch { throw new Error('Die Datei ist kein gültiges JSON.'); }
      const r = await api('/api/aus-veranstaltung', { method: 'POST', body: { datei } });
      state.catalog = r.planung; render();
      toast(`Aus „${r.eventName}“: ${r.created} Rezept${r.created === 1 ? '' : 'e'} angelegt, ${r.linked} verknüpft, ${r.skipped} übersprungen.`, 'ok', 7000);
    } catch (err) { toast(err.message, 'error', 7000); }
  }
  load().then(render).catch((err) => { main.innerHTML = String(html`<p class="banner banner-danger">${err.message}</p>`); });
})();
