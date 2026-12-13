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

  const state = {
    picked: new Set(), // Rezepte für das nächste Veranstaltungspaket
    eventName: '',
    catalog: null, // { products, ingredients, feePercent, sellers, categories } aus /api/planung
    catalogOpen: null, // id des geöffneten Rezepts oder 'new'
    catalogShowArchived: false,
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
  // Gleiche Rechnung wie costOf/calc in server/planung/katalog.js
  function costOf(x, ingredients) {
    const byName = new Map((ingredients || []).filter((i) => i.packSizeMl > 0 && i.packPriceCents != null).map((i) => [normName(i.name), i]));
    const extra = Number.isInteger(x.extraCostCents) ? x.extraCostCents : null;
    const missing = [];
    let recipeCents = null;
    let source = 'none';
    if (Number.isInteger(x.purchaseCents)) source = 'purchase';
    else {
      for (const it of ((x.recipe && x.recipe.items) || []).filter((i) => Number(i.amountMl) > 0)) {
        const ing = byName.get(normName(it.name));
        if (!ing) { missing.push(it.name); continue; }
        recipeCents = (recipeCents || 0) + (Number(it.amountMl) * ing.packPriceCents) / ing.packSizeMl;
      }
      if (recipeCents != null) { recipeCents = Math.round(recipeCents); source = 'recipe'; }
    }
    const baseCents = source === 'purchase' ? x.purchaseCents : recipeCents;
    return { costCents: baseCents == null && extra == null ? null : (baseCents || 0) + (extra || 0), baseCents, extraCents: extra, source, missing };
  }
  function calcOf({ priceCents, vatRate, costCents, feePercent, targetCostPercent }) {
    const out = { netCents: null, vatCents: null, feeCents: null, marginCents: null, costPercent: null, suggestedPriceCents: null };
    const vat = vatRate == null || vatRate === '' ? null : Number(vatRate);
    if (targetCostPercent && costCents != null && vat != null) out.suggestedPriceCents = Math.ceil(Math.round((costCents / (targetCostPercent / 100)) * (1 + vat / 100)) / 10) * 10;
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
  const pct = (v) => (v == null ? '–' : `${String(v).replace('.', ',')} %`);
  function calcPanel(cost, k, { priceCents, vatRate, feePercent }) {
    const src = { purchase: 'Einkaufspreis', recipe: 'Rezept', none: '' }[cost.source];
    const rows = [
      ['Wareneinsatz je Stück', cost.costCents == null ? 'noch nicht bekannt' : `${eur(cost.costCents)}${src ? ` (${src}${cost.extraCents ? ` + ${eur(cost.extraCents)} Verpackung` : ''})` : ''}`],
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
      ${cost.missing.length ? html`<p class="small" style="color:var(--danger);margin:.3rem 0 0">Ohne Einkaufspreis: ${cost.missing.join(', ')}. Preise unten unter „Einkaufspreise der Zutaten“ eintragen.</p>` : ''}`;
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
      ${eventImportSection()}`;
  }

  function paketSection(c) {
    const picked = c.products.filter((p) => state.picked.has(p.id));
    const missing = picked.filter((p) => p.cost.costCents == null || p.cost.missing.length);
    return html`<section class="card stack"><h3 style="margin:0">Veranstaltungspaket</h3>
      <p class="small muted" style="margin:0">Haken links an den Rezepten setzen. Das Paket enthält Rezept, Zutaten, Allergene, Steuersatz und Wareneinsatz; Preis, Pfand, Verkäufer und Bestand sind nur Vorschläge für neue Artikel.</p>
      <div class="form-grid">${f('Für Veranstaltung (Name, nur zur Kontrolle)', html`<input type="text" id="paketEvent" maxlength="120" value="${state.eventName}" placeholder="z. B. Messe Mai">`)}</div>
      <div class="row"><button class="btn btn-primary" data-act="paket-download" ${picked.length ? '' : 'disabled'}>Paket mit ${picked.length} Rezept${picked.length === 1 ? '' : 'en'} herunterladen</button>
        <button class="btn btn-sm btn-ghost" data-act="paket-all">Alle auswählen</button>${picked.length ? html`<button class="btn btn-sm btn-ghost" data-act="paket-none">Auswahl leeren</button>` : ''}</div>
      ${missing.length ? html`<p class="small" style="color:var(--danger);margin:0">Wareneinsatz unvollständig bei: ${missing.map((p) => p.name).join(', ')}. Das Paket geht trotzdem, die Veranstaltung zeigt den Hinweis.</p>` : ''}
    </section>`;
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
        <div class="f wide"><span>Allergene (LMIV)</span><div class="row" style="flex-wrap:wrap;gap:.2rem .9rem">${ALLERGENS.map((a) => html`<label class="check"><input type="checkbox" name="allergenCodes" value="${a.id}" ${(v.allergenCodes || []).includes(a.id) ? 'checked' : ''}> ${a.name}</label>`)}</div></div>
        ${f('Bild (Adresse)', inp('imageUrl', v.imageUrl, 'placeholder="/media/… oder https://…"'))}
        ${f('Geschichte (optional)', ta('story', v.story), '', true)}
        <div class="f wide"><span>Für das Barteam</span></div>
        ${f('Glas', inp('glass', r.glass))}
        ${f('Garnitur', inp('garnish', r.garnish))}
        ${f('Rezeptmengen (Text)', ta('amounts', r.amounts), 'Wird aus den Rezeptzeilen erzeugt, wenn welche da sind.', true)}
        ${f('Arbeitsschritte', ta('steps', r.steps, 3), '', true)}
        <div class="f wide"><span>Rezept mit Mengen (Grundlage der Kalkulation und der Cocktailmaschine)</span>
          <table class="t"><thead><tr><th>Zutat</th><th>ml</th><th>Alkohol %</th><th></th></tr></thead><tbody data-ritems>${(r.items || []).map((it) => ritemRow(it))}</tbody></table>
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
      <div data-calcbox>${productCalc(v)}</div>
      <div class="row"><button class="btn btn-primary">Rezept speichern</button><button type="button" class="btn btn-ghost" data-act="catalog-cancel">Abbrechen</button><span class="spacer"></span>
        ${p ? html`<button type="button" class="btn btn-sm" data-catalogarchive="${p.id}">${p.archived ? 'Wiederherstellen' : 'Archivieren'}</button><button type="button" class="btn btn-sm btn-ghost" data-catalogdelete="${p.id}">Löschen</button>` : ''}</div>
    </form>`;
  }
  const ritemRow = (it = {}) => html`<tr><td><input type="text" name="ri_name" value="${it.name || ''}" maxlength="80" placeholder="z. B. Weißer Rum"></td><td><input type="number" name="ri_ml" min="0" value="${it.amountMl || ''}" style="width:5rem"></td><td><input type="number" name="ri_alc" min="0" max="100" value="${it.alcohol || ''}" style="width:5rem"><input type="hidden" name="ri_hand" value="${it.hand ? '1' : ''}"></td><td><button type="button" class="btn btn-sm btn-ghost" data-act="catalog-del-ritem" aria-label="Zeile entfernen">✕</button></td></tr>`;
  function productCalc(v) {
    const c = state.catalog || { ingredients: [], feePercent: 1.39 };
    const cost = costOf(v, c.ingredients);
    const args = { priceCents: v.priceCents, vatRate: v.vatRate, feePercent: c.feePercent };
    return calcPanel(cost, calcOf({ ...args, costCents: cost.costCents, targetCostPercent: v.targetCostPercent }), args);
  }
  function readProductForm(form) {
    const fd = new FormData(form);
    const get = (k) => String(fd.get(k) || '');
    const names = fd.getAll('ri_name'); const mls = fd.getAll('ri_ml'); const alcs = fd.getAll('ri_alc'); const hands = fd.getAll('ri_hand');
    const items = names.map((n, i) => ({ name: String(n).trim(), amountMl: Math.max(0, Math.round(Number(mls[i]) || 0)), alcohol: Math.max(0, Number(alcs[i]) || 0), hand: !!hands[i] })).filter((x) => x.name);
    const num = (k) => (get(k) === '' ? null : Number(get(k)));
    const p = {
      name: get('name').trim(), kind: get('kind'), vatRate: get('vatRate') === '' ? null : Number(get('vatRate')), categoryName: get('categoryName'),
      shortDescription: get('shortDescription'), ingredients: get('ingredients').split(/\n|,/).map((x) => x.trim()).filter(Boolean), allergens: get('allergens'),
      volume: get('volume'), alcoholFree: fd.get('alcoholFree') === 'on', alcoholNote: get('alcoholNote'), barcode: get('barcode'), allergenCodes: fd.getAll('allergenCodes'),
      imageUrl: get('imageUrl'), story: get('story'),
      recipe: { glass: get('glass'), garnish: get('garnish'), amounts: items.length ? PL.amountsText(items) : get('amounts'), steps: get('steps'), items },
      purchaseCents: parseEuro(get('purchaseCents')), extraCostCents: parseEuro(get('extraCostCents')), targetCostPercent: num('targetCostPercent'), note: get('note'),
      priceCents: parseEuro(get('priceCents')), depositCents: parseEuro(get('depositCents')), sellerName: get('sellerName'), initialStock: num('initialStock'), maxPerOrder: num('maxPerOrder'),
    };
    const bad = ['purchaseCents', 'extraCostCents', 'priceCents', 'depositCents'].filter((k) => p[k] === undefined);
    return { product: p, bad };
  }

  function ingredientSection(c) {
    const known = new Set(c.ingredients.map((i) => normName(i.name)));
    const missing = [...new Set(c.products.filter((p) => !p.archived).flatMap((p) => p.cost.missing))].filter((n) => !known.has(normName(n)));
    return html`<section class="card stack"><h3 style="margin:0">Einkaufspreise der Zutaten</h3>
      <p class="small muted" style="margin:0">Preis je Gebinde (z. B. 0,7-l-Flasche = 700 ml). Die Kalkulation verbindet Zutaten über den Namen mit den Rezeptzeilen.</p>
      <form id="ingredientForm" class="stack">
        <table class="t"><thead><tr><th>Zutat</th><th>Gebinde in ml</th><th>Preis je Gebinde in €</th><th>je 10 ml</th><th></th></tr></thead>
          <tbody data-ingrows>${c.ingredients.map((i) => ingRow(i))}</tbody></table>
        <div class="row"><button type="button" class="btn btn-sm" data-act="ingredient-add">+ Zutat</button>
          ${missing.length ? html`<button type="button" class="btn btn-sm" data-act="ingredient-missing" data-names="${missing.join('\n')}">${missing.length} fehlende aus den Rezepten ergänzen</button>` : ''}</div>
        <div class="form-grid">${f('Kartengebühr je Zahlung in %', html`<input type="text" inputmode="decimal" name="feePercent" value="${String(c.feePercent).replace('.', ',')}">`, 'SumUp-Standard 1,39 %. Geht in den Deckungsbeitrag ein.')}</div>
        <div><button class="btn btn-primary">Zutatenpreise speichern</button></div>
      </form></section>`;
  }
  const ingRow = (i = {}) => html`<tr><td><input type="hidden" name="i_id" value="${i.id || ''}"><input type="text" name="i_name" value="${i.name || ''}" maxlength="80"></td>
    <td><input type="number" name="i_pack" min="1" value="${i.packSizeMl || ''}" placeholder="700" style="width:6rem"></td>
    <td><input type="text" inputmode="decimal" name="i_price" value="${euroIn(i.packPriceCents)}" placeholder="14,00" style="width:6rem"></td>
    <td class="small muted">${i.packSizeMl && i.packPriceCents != null ? eur(Math.round((i.packPriceCents * 10) / i.packSizeMl)) : ''}</td>
    <td><button type="button" class="btn btn-sm btn-ghost" data-act="ingredient-remove" aria-label="Zutat entfernen">✕</button></td></tr>`;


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
      if (ds.act === 'paket-all') { state.catalog.products.filter((p) => !p.archived).forEach((p) => state.picked.add(p.id)); render(); return; }
      if (ds.act === 'paket-none') { state.picked.clear(); render(); return; }
      if (ds.act === 'paket-download') {
        const { paket } = await api('/api/paket', { method: 'POST', body: { productIds: [...state.picked], veranstaltung: state.eventName } });
        PL.download(`veranstaltungspaket-${slug(state.eventName) || 'planung'}-${today()}.json`, paket);
        toast(`Paket mit ${paket.artikel.length} Rezept${paket.artikel.length === 1 ? '' : 'en'} heruntergeladen.`, 'ok');
        return;
      }
      if (ds.act === 'catalog-new') { state.catalogOpen = 'new'; render(); return; }
      if (ds.act === 'catalog-cancel') { state.catalogOpen = null; render(); return; }
      if (ds.catalogedit) { state.catalogOpen = state.catalogOpen === ds.catalogedit ? null : ds.catalogedit; render(); return; }
      if (ds.act === 'catalog-add-ritem') { b.closest('form').querySelector('[data-ritems]').insertAdjacentHTML('beforeend', String(ritemRow())); return; }
      if (ds.act === 'catalog-del-ritem') { const form = b.closest('form'); b.closest('tr').remove(); form.dispatchEvent(new Event('input', { bubbles: true })); return; }
      if (ds.act === 'ingredient-add') { b.closest('form').querySelector('[data-ingrows]').insertAdjacentHTML('beforeend', String(ingRow())); return; }
      if (ds.act === 'ingredient-remove') { b.closest('tr').remove(); return; }
      if (ds.act === 'ingredient-missing') {
        const body = b.closest('form').querySelector('[data-ingrows]');
        for (const name of ds.names.split('\n')) body.insertAdjacentHTML('beforeend', String(ingRow({ name })));
        b.remove();
        return;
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
      if (form.id === 'ingredientForm') {
        const fd = new FormData(form);
        const ids = fd.getAll('i_id'); const packs = fd.getAll('i_pack'); const prices = fd.getAll('i_price');
        const ingredients = fd.getAll('i_name').map((name, i) => ({ id: ids[i] || undefined, name: String(name).trim(), packSizeMl: Number(packs[i]) || null, packPriceCents: parseEuro(prices[i]) })).filter((x) => x.name);
        if (ingredients.some((x) => x.packPriceCents === undefined)) { toast('Bitte Preise in Euro angeben, z. B. 14,00.', 'error'); return; }
        await api('/api/zutaten', { method: 'PUT', body: { ingredients, feePercent: fd.get('feePercent') } });
        await load(); render(); toast('Zutatenpreise gespeichert.', 'ok');
      }
    } catch (err) { toast(err.message, 'error', 7000); }
  });

  // Kalkulation im Formular live mitrechnen
  main.addEventListener('input', (e) => {
    const el = e.target;
    const pform = el.closest && el.closest('form[data-productform]');
    if (!pform) return;
    const { product } = readProductForm(pform);
    if (el.name === 'kind' && pform.elements.vatRate.value === '') pform.elements.vatRate.value = String((KINDS.find((k) => k.id === el.value) || KINDS[0]).vatRate);
    const box = pform.querySelector('[data-calcbox]');
    if (box) box.innerHTML = String(productCalc({ ...product, vatRate: pform.elements.vatRate.value === '' ? null : Number(pform.elements.vatRate.value) }));
  });
  main.addEventListener('change', (e) => {
    const el = e.target;
    if (el.closest && el.closest('form[data-productform]')) { if (el.tagName === 'SELECT' || el.type === 'checkbox') el.dispatchEvent(new Event('input', { bubbles: true })); return; }
    if (el.id === 'catalogArchived') { state.catalogShowArchived = el.checked; render(); return; }
    if (el.dataset && el.dataset.pick) { if (el.checked) state.picked.add(el.dataset.pick); else state.picked.delete(el.dataset.pick); render(); return; }
    if (el.id === 'paketEvent') { state.eventName = el.value.trim(); return; }
    if (el.id === 'eventFile' && el.files && el.files[0]) readEventFile(el.files[0]);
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
