'use strict';
// Administration: Veranstaltungen einrichten, testen, öffnen, betreiben, auswerten, duplizieren.

(() => {
  const { html, raw, api, esc } = CB;
  const main = document.getElementById('main');
  const nav = document.getElementById('nav');
  const savebar = document.getElementById('savebar');

  const MODES = [
    { id: 'single', title: 'Alle Drinks von einer Organisation', help: 'Genau eine Organisation gibt jeden Drink aus.' },
    { id: 'joint', title: 'Alle Drinks gemeinsam gesponsert', help: 'Mindestens zwei Organisationen, in der gewünschten Anzeigereihenfolge.' },
    { id: 'perDrink', title: 'Sponsoren pro Drink festlegen', help: 'Jeder Drink bekommt eine oder mehrere Organisationen.' },
  ];
  // Leerer Drink (gleiche Felder wie emptyDrink im Server)
  const newDrink = () => ({ id: `drk_${CB.uuid().replace(/-/g, '').slice(0, 12)}`, name: '', categoryId: state.draft && state.draft.categories[0] ? state.draft.categories[0].id : null, shortDescription: '', ingredients: [], allergens: '', alcoholFree: false, alcoholNote: '', imageUrl: '', story: '', recipe: { amounts: '', steps: '', garnish: '', glass: '', items: [] }, status: 'hidden', soldOut: false, sponsorOrgIds: [], kind: 'drink', stationId: 'bar', stock: null, initialStock: null, priceCents: null, vatRate: null, sellerOrgId: null, maxPerOrder: null, allergenCodes: [], depositCents: null, barcode: '', catalogId: null, catalogRev: null, extraCostCents: null, purchaseCents: null, catalogSave: true });
  const CBY = window.CB_COCKTAILBERRY;
  // Rezeptzeilen geändert → Mengentext für die Bar neu erzeugen
  const syncRecipeText = (dr) => { if (dr.recipe && (dr.recipe.items || []).length) dr.recipe.amounts = CBY.amountsText(dr.recipe.items); };

  // 14 Hauptallergene nach LMIV (gleiche Liste wie server/domain.js)
  const KINDS = [{ id: 'drink', label: 'Getränk', vatRate: 19 }, { id: 'snack', label: 'Snack', vatRate: 7 }, { id: 'food', label: 'Speise', vatRate: 7 }, { id: 'merch', label: 'Fanartikel', vatRate: 19 }];
  const ALLERGENS = [['gluten', 'Gluten'], ['crustaceans', 'Krebstiere'], ['eggs', 'Eier'], ['fish', 'Fisch'], ['peanuts', 'Erdnüsse'], ['soy', 'Soja'], ['milk', 'Milch'], ['nuts', 'Schalenfrüchte'], ['celery', 'Sellerie'], ['mustard', 'Senf'], ['sesame', 'Sesam'], ['sulphites', 'Sulfite'], ['lupin', 'Lupinen'], ['molluscs', 'Weichtiere']].map(([id, name]) => ({ id, name }));
  // Grundentscheidungen der Veranstaltung (Grunddaten, ganz oben). Spende nutzt settings.donation.enabled.
  const feat = (d = state.draft) => {
    const f0 = (d && d.settings && d.settings.features) || {};
    return { paid: !!f0.paid, groups: !!f0.groups, stations: !!f0.stations, cocktailberry: !!f0.cocktailberry, machine: !!f0.machine, donation: !!(d && d.settings && d.settings.donation && d.settings.donation.enabled) };
  };
  // Bereiche, die nur bei eingeschalteter Grundentscheidung in der Navigation stehen
  const SECTION_FEATURE = { groups: 'groups', donation: 'donation', machine: 'machine' };

  const SECTIONS = [
    { id: 'overview', label: 'Übersicht & Öffnen' },
    { id: 'basics', label: 'Grunddaten & Einstieg' },
    { id: 'orgs', label: '1. Organisationen' },
    { id: 'sponsor', label: '2. Sponsorregel' },
    { id: 'drinks', label: 'Drinks & Kategorien' },
    { id: 'machine', label: 'Maschine & Zutaten' },
    { id: 'offers', label: 'Anschlussangebote' },
    { id: 'donation', label: 'Freiwillige Spende' },
    { id: 'access', label: 'Gästezugang & QR-Codes' },
    { id: 'groups', label: '★ Bevorzugte Gruppen' },
    { id: 'monitor', label: 'Abholmonitor gestalten' },
    { id: 'texts', label: 'Texte' },
    { id: 'privacy', label: 'Datenschutz & Löschfrist' },
    { id: 'stats', label: 'Auswertung & Export' },
  ];

  const state = {
    events: [],
    activeEventId: null,
    saved: null, // Server-Stand der gewählten Veranstaltung
    draft: null, // lokale Bearbeitung
    dirty: false,
    section: 'events',
    selectedId: localStorage.getItem('cb.admin.event') || null,
    openDrink: null,
    orgRemoval: null,
    sponsorPreview: null,
    stats: null,
    network: null,
    lastIssues: null,
    previewOrientation: 'landscape',
    members: null,
    memberFilter: '',
    memberOrgs: [], // bekannte Organisationen der Mitglieder
    memberOrg: localStorage.getItem('cb.admin.memberOrg') || '', // für Anlegen und Import
    memberOrgFilter: '',
    memberBase: localStorage.getItem('cb.admin.memberBase') || '',
    memberQr: null,
    memberEventId: null,
    memberImport: null, // { csv, fileName, preview }
    catalog: null, // { products, ingredients, feePercent } aus /api/admin/catalog
    catalogOpen: null, // id der geöffneten Vorlage oder 'new'
    catalogShowArchived: false,
    catalogPick: null, // Set der ausgewählten Vorlagen beim Hinzufügen zu einer Veranstaltung
    catalogCompare: null, // { itemId, diff, applied }
  };

  const clone = (x) => JSON.parse(JSON.stringify(x));
  const orgName = (id) => ((state.draft.organizations.find((o) => o.id === id) || {}).name || '(entfernte Organisation)');

  // -------------------------------------------------------------------------
  // Pfad-Bindung: data-bind="settings.intro.title" oder "drinks.#drk_x.name"

  function walk(obj, path, create) {
    const parts = path.split('.');
    let cur = obj;
    for (let i = 0; i < parts.length - 1; i++) {
      const p = parts[i];
      if (p.startsWith('#')) cur = cur.find((x) => x.id === p.slice(1));
      else { if (cur[p] == null && create) cur[p] = {}; cur = cur[p]; }
      if (cur == null) return [null, null];
    }
    return [cur, parts[parts.length - 1]];
  }
  function getPath(obj, path) { const [o, k] = walk(obj, path); return o ? o[k] : undefined; }
  function setPath(obj, path, value) { const [o, k] = walk(obj, path, true); if (o) o[k] = value; }

  function readInput(el) {
    const t = el.dataset.type || el.type;
    if (t === 'checkbox') return el.checked;
    if (t === 'number') return el.value === '' ? null : Number(el.value);
    if (t === 'lines') return el.value.split(/\n|,/).map((s) => s.trim()).filter(Boolean);
    if (t === 'nullable') return el.value || null;
    return el.value;
  }

  function markDirty() {
    state.dirty = true;
    savebar.classList.remove('hidden');
  }

  // -------------------------------------------------------------------------
  // Laden & Speichern

  async function loadEvents() {
    const data = await api('/api/admin/events');
    state.events = data.events;
    state.activeEventId = data.activeEventId;
    if (state.selectedId && !state.events.some((e) => e.id === state.selectedId)) state.selectedId = null;
    if (!state.selectedId) state.selectedId = data.activeEventId || (state.events[0] && state.events[0].id) || null;
  }

  async function loadEvent(id) {
    if (!id) { state.saved = null; state.draft = null; return; }
    const { event } = await api(`/api/admin/events/${id}`);
    state.saved = event;
    state.draft = clone(event);
    state.stock = null;
    state.stockBlocked = null;
    state.dirty = false;
    state.sponsorPreview = null;
    state.orgRemoval = null;
    savebar.classList.add('hidden');
    localStorage.setItem('cb.admin.event', id);
  }

  async function save() {
    const d = state.draft;
    try {
      const { event } = await api(`/api/admin/events/${d.id}`, {
        method: 'PUT',
        body: { rev: state.saved.rev, name: d.name, slug: d.slug, settings: d.settings, organizations: d.organizations, sponsorRule: d.sponsorRule, categories: d.categories, drinks: d.drinks, offers: d.offers },
      });
      state.saved = event;
      state.draft = clone(event);
      state.dirty = false;
      state.sponsorPreview = null;
      savebar.classList.add('hidden');
      CB.toast('Gespeichert.', 'ok');
      await loadEvents();
      render();
    } catch (err) {
      if (err.data && err.data.issues) { state.lastIssues = err.data.issues; state.section = 'overview'; render(); }
      if (err.data && err.data.blocked) { CB.toast(`${err.message} (${err.data.blocked.map((b) => b.name).join(', ')})`, 'error', 7000); return; }
      CB.toast(err.message, 'error', 7000);
    }
  }

  document.getElementById('save').addEventListener('click', save);
  document.getElementById('discard').addEventListener('click', () => { state.draft = clone(state.saved); state.dirty = false; state.sponsorPreview = null; state.orgRemoval = null; savebar.classList.add('hidden'); render(); });
  CB.staffNav(document.getElementById('viewNav'), '/admin');
  window.addEventListener('beforeunload', (e) => { if (state.dirty) { e.preventDefault(); e.returnValue = ''; } });

  // -------------------------------------------------------------------------
  // Navigation

  function renderNav() {
    const d = state.draft;
    nav.innerHTML = String(html`
      <button data-section="events" aria-current="${state.section === 'events'}">Veranstaltungen</button>
      ${d ? html`<div class="navsep">${d.name}</div>${SECTIONS.filter((s) => !SECTION_FEATURE[s.id] || feat(d)[SECTION_FEATURE[s.id]] || state.section === s.id).map((s) => html`<button data-section="${s.id}" aria-current="${state.section === s.id}">${s.label}</button>`)}` : ''}
      <div class="navsep">Alle Veranstaltungen</div>
      <button data-section="members" aria-current="${state.section === 'members'}">★ Mitgliederlisten</button>
      <button data-section="catalog" aria-current="${state.section === 'catalog'}">📦 Produktkatalog</button>
      <div class="navsep">System</div>
      <button data-section="system" aria-current="${state.section === 'system'}">Passwörter & Netzwerk</button>
      <a class="help-link" href="/hilfe#${helpTopic(state.section)}" target="_blank" rel="noopener">? Hilfe zu diesem Bereich</a>`);
    document.getElementById('evTitle').textContent = d ? `${d.name} · ${statusText(d.status)}${state.saved.isActive ? ' · aktiv' : ''}` : '';
  }
  nav.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-section]');
    if (!b) return;
    state.section = b.dataset.section;
    if (state.section === 'stats') await loadStats();
    if (state.section === 'access' || state.section === 'system') await loadNetwork();
    if (state.section === 'members' || state.section === 'groups') await loadMembers();
    if (state.section === 'catalog' || state.section === 'drinks') await loadCatalog();
    render();
    window.scrollTo(0, 0);
  });

  // Hilfethema zum aktuellen Bereich (Zuordnung steht in help-content.js)
  function helpTopic(section) {
    const t = (window.CB_HELP ? window.CB_HELP.topics : []).find((x) => x.sections.includes(section));
    return t ? t.id : 'start';
  }

  function statusText(s) { return { draft: 'Entwurf', open: 'geöffnet', closed: 'beendet' }[s] || s; }

  // -------------------------------------------------------------------------
  // Bausteine

  const f = (label, input, help = '', wide = false) => html`<label class="f ${wide ? 'wide' : ''}"><span>${label}</span>${input}${help ? html`<small>${help}</small>` : ''}</label>`;
  const text = (path, attrs = '') => html`<input type="text" data-bind="${path}" value="${getPath(state.draft, path) || ''}" ${raw(attrs)}>`;
  const url = (path, attrs = '') => html`<input type="url" data-bind="${path}" value="${getPath(state.draft, path) || ''}" placeholder="https://…" ${raw(attrs)}>`;
  const num = (path, attrs = '') => html`<input type="number" data-bind="${path}" data-type="number" value="${getPath(state.draft, path) == null ? '' : getPath(state.draft, path)}" ${raw(attrs)}>`;
  const dtl = (path) => html`<input type="datetime-local" data-bind="${path}" value="${getPath(state.draft, path) || ''}" step="300">`;
  const area = (path, attrs = '') => html`<textarea data-bind="${path}" ${raw(attrs)}>${getPath(state.draft, path) || ''}</textarea>`;
  const check = (path, label, attrs = '') => html`<label class="check"><input type="checkbox" data-bind="${path}" ${getPath(state.draft, path) ? 'checked' : ''} ${raw(attrs)}> ${label}</label>`;
  const select = (path, options, { empty = '', rerender = false } = {}) => {
    const v = getPath(state.draft, path);
    return html`<select data-bind="${path}" data-type="nullable" ${rerender ? raw('data-rerender') : ''}>${empty !== false ? html`<option value="">${empty || '– bitte wählen –'}</option>` : ''}${options.map((o) => html`<option value="${o.value}" ${v != null && String(o.value) === String(v) ? 'selected' : ''}>${o.label}</option>`)}</select>`;
  };
  const media = (path, accept) => {
    const v = getPath(state.draft, path) || '';
    return html`<div class="row">${v && /\.(png|jpe?g|webp|gif|svg)$/i.test(v) ? html`<img class="thumb" src="${v}" alt="">` : ''}
      <input type="text" data-bind="${path}" value="${v}" placeholder="/media/… oder https://…" style="flex:1;min-width:12rem;padding:.55rem .7rem;border:1px solid #cfd6cf;border-radius:10px">
      <label class="btn btn-sm">Hochladen<input type="file" accept="${accept}" data-upload="${path}" class="hidden"></label>
      ${v ? html`<button class="btn btn-sm btn-ghost" data-clear="${path}">Entfernen</button>` : ''}</div>`;
  };
  // Prüfmeldungen verlinken auf die betroffene Stelle (Bereich, Eintrag, Feld).
  const ISSUE_SECTIONS = [
    [/^(name|slug|settings\.(orderPrefix|workflow|intro|kioskResetSeconds|idleResetSeconds|hostLabel))/, 'basics'],
    [/^organizations/, 'orgs'], [/^sponsorRule/, 'sponsor'], [/^(drinks|categories|media|settings\.(stations|payment|maxItemsPerOrder|maxDrinksPerOrder|currency))/, 'drinks'], [/^offers/, 'offers'],
    [/^settings\.donation/, 'donation'], [/^settings\.(priorityGroups|exclusiveWindows)/, 'groups'],
    [/^settings\.(guestAccess|mobileOrdering|mobileMaxActiveOrders|trackOnPhone)/, 'access'],
    [/^(settings\.machine|ingredientStock)/, 'machine'], [/^settings\.monitor/, 'monitor'], [/^settings\.texts/, 'texts'], [/^settings\.privacy/, 'privacy'],
  ];
  const issueSection = (path) => (ISSUE_SECTIONS.find(([re]) => re.test(path || '')) || [])[1] || null;
  const issueLink = (i) => (issueSection(i.path) ? html` <button type="button" class="issue-go" data-issuego="${i.path}">Zur Stelle →</button>` : '');
  const issueItems = (issues) => issues.map((i) => html`<li class="${i.severity === 'warning' ? 'warning' : ''}">${i.severity === 'warning' ? 'Hinweis: ' : ''}${i.message}${issueLink(i)}</li>`);

  async function goToIssue(path) {
    const section = issueSection(path);
    if (!section) return;
    // Einträge in Listen: „drinks.<id>.feld“ entspricht data-bind „drinks.#<id>.feld“
    const m = /^(drinks|offers|organizations|categories)\.([^.#]+)(?:\.(.+))?$/.exec(path);
    const bind = m ? `${m[1]}.#${m[2]}${m[3] ? `.${m[3]}` : ''}` : path;
    if (m && m[1] === 'drinks') state.openDrink = m[2];
    state.section = section;
    render();
    window.scrollTo(0, 0);
    await new Promise((r) => requestAnimationFrame(r));
    const esc = (v) => (window.CSS && CSS.escape ? CSS.escape(v) : v.replace(/"/g, '\\"'));
    let target = main.querySelector(`[data-bind="${esc(bind)}"]`);
    // Kein genaues Feld (z. B. „drinks“ oder „offers.<id>“): erstes Feld darunter bzw. der Eintrag
    if (!target) target = main.querySelector(`[data-bind^="${esc(bind)}."]`);
    if (!target && m) target = main.querySelector(`[data-bind^="${esc(`${m[1]}.#${m[2]}`)}"]`);
    if (!target) return;
    const box = target.closest('.list-item, .card, label, .f') || target;
    box.scrollIntoView({ behavior: 'smooth', block: 'center' });
    box.classList.add('issue-target');
    setTimeout(() => box.classList.remove('issue-target'), 2600);
    if (target.type !== 'checkbox' && target.type !== 'radio' && target.type !== 'hidden' && !target.classList.contains('hidden')) {
      try { target.focus({ preventScroll: true }); } catch { /* egal */ }
    }
  }

  const issuesList = (issues) => (issues.length
    ? html`<ul class="issues">${issueItems(issues)}</ul>`
    : html`<ul class="issues"><li class="ok">Alles vollständig. Die Veranstaltung kann geöffnet werden.</li></ul>`);
  const orgOptions = () => state.draft.organizations.map((o) => ({ value: o.id, label: o.name || '(ohne Namen)' }));

  // Einheitliche Sponsorauflösung im Editor (spiegelt server/domain.js resolveSponsors)
  function effectiveSponsorIds(ev, drink) {
    const r = ev.sponsorRule || {};
    const ids = r.mode === 'single' ? (r.singleOrgId ? [r.singleOrgId] : []) : r.mode === 'joint' ? r.jointOrgIds || [] : r.mode === 'perDrink' ? drink.sponsorOrgIds || [] : [];
    return [...new Set(ids)].filter((id) => ev.organizations.some((o) => o.id === id));
  }

  // -------------------------------------------------------------------------
  // Bereiche

  function viewEvents() {
    return html`<h2>Veranstaltungen</h2>
      <section class="card stack">
        <form id="newEvent" class="row"><input type="text" name="name" placeholder="Name der neuen Veranstaltung" required style="flex:1;padding:.55rem .7rem;border:1px solid #cfd6cf;border-radius:10px"><button class="btn btn-primary">Neue Veranstaltung anlegen</button></form>
        <div class="row small"><label class="btn btn-sm">Exportdatei importieren<input type="file" accept="application/json,.json" id="importFile" class="hidden"></label><span class="muted">Übernimmt eine Veranstaltung von einem anderen Rechner (ohne Bestellungen).</span></div>
      </section>
      <section>
        <table class="t"><thead><tr><th>Name</th><th>Status</th><th>Bestellungen</th><th>Geändert</th><th></th></tr></thead><tbody>
        ${state.events.map((e) => html`<tr>
          <td><strong>${e.name}</strong>${e.isActive ? html` <span class="pill">aktiv auf den Geräten</span>` : ''}</td>
          <td>${statusText(e.status)}</td><td>${e.orderCount}</td><td class="small">${new Date(e.updatedAt).toLocaleString('de-DE')}</td>
          <td><div class="row">
            <button class="btn btn-sm ${e.id === state.selectedId ? 'btn-primary' : ''}" data-select="${e.id}">Bearbeiten</button>
            ${!e.isActive ? html`<button class="btn btn-sm" data-activate="${e.id}">Auf Geräten aktivieren</button>` : ''}
            <button class="btn btn-sm" data-duplicate="${e.id}">Duplizieren</button>
            ${e.status !== 'open' ? html`<button class="btn btn-sm btn-ghost" data-delete="${e.id}">Löschen</button>` : ''}
          </div></td></tr>`)}
        </tbody></table>
        ${state.events.length === 0 ? html`<p class="empty">Noch keine Veranstaltung. Lege oben die erste an.</p>` : ''}
        <p class="small muted">Gäste-iPads, Bar und Monitor zeigen immer die „aktive“ Veranstaltung. „Duplizieren“ übernimmt Organisationen, Drinks, Sponsorregel, Angebote und Texte ohne Bestellungen für eine Folgeveranstaltung.</p>
      </section>`;
  }

  function viewOverview() {
    const s = state.saved;
    const issues = state.lastIssues || s.issues;
    state.lastIssues = null;
    const blocking = issues.filter((i) => i.severity !== 'warning');
    return html`<h2>Übersicht & Öffnen</h2>
      <section class="card stack">
        <div class="row"><span class="pill ${s.status === 'open' ? '' : 'pill-warn'}">${statusText(s.status)}</span>${s.isActive ? html`<span class="pill">aktiv auf den Geräten</span>` : html`<button class="btn btn-sm" data-activate="${s.id}">Auf Geräten aktivieren</button>`}
          <span class="muted small">${s.orderCount} Bestellungen · ${s.testOrderCount} Testbestellungen</span></div>
        ${state.dirty ? html`<p class="banner banner-warn">Es gibt ungespeicherte Änderungen. Die Prüfung bezieht sich auf den gespeicherten Stand.</p>` : ''}
        <h3>Prüfung vor dem Öffnen</h3>
        ${issuesList(issues)}
      </section>
      <section class="card stack">
        <h3>Ablauf</h3>
        <ol class="stack" style="padding-left:1.2rem">
          <li><strong>Einrichten:</strong> Organisationen, Sponsorregel, Drinks und Angebote pflegen.</li>
          <li><strong>Testen:</strong> Im Entwurf kannst du über die Vorschau Testbestellungen (T-Nummern) aufgeben und an der Bar durchspielen.
            <div class="row" style="margin-top:.5rem"><a class="btn btn-sm" href="/kiosk?eventId=${s.id}" target="_blank">Gäste-Vorschau öffnen</a><a class="btn btn-sm" href="/bar" target="_blank">Bar öffnen</a><a class="btn btn-sm" href="/monitor" target="_blank">Monitor öffnen</a>
            ${s.testOrderCount ? html`<button class="btn btn-sm btn-ghost" data-act="delete-tests">${s.testOrderCount} Testbestellungen löschen</button>` : ''}</div>
            ${!s.isActive ? html`<p class="small muted">Bar und Monitor zeigen Testbestellungen nur, wenn diese Veranstaltung aktiv ist.</p>` : ''}</li>
          <li><strong>Öffnen:</strong> Der Server prüft alles. Testbestellungen werden dabei gelöscht, die Nummern beginnen bei ${s.settings.orderPrefix ? `${s.settings.orderPrefix}-001` : '001'}.</li>
        </ol>
        <div class="row">
          ${s.status !== 'open' ? html`<button class="btn btn-primary btn-lg" data-act="open" ${blocking.length || state.dirty ? 'disabled' : ''}>Veranstaltung öffnen</button>` : ''}
          ${s.status === 'open' ? html`<button class="btn btn-danger" data-act="close">Veranstaltung beenden</button>` : ''}
          ${s.status === 'closed' ? html`<button class="btn" data-act="reopen-draft">Zurück in den Entwurf</button>` : ''}
          <button class="btn" data-duplicate="${s.id}">Für Folgeveranstaltung duplizieren</button>
        </div>
        ${s.status === 'open' ? html`<p class="small muted">Während der Veranstaltung werden Änderungen sofort live übernommen, aber nur gespeichert, wenn sie gültig bleiben. Bereits angenommene Bestellungen behalten ihren Sponsor.</p>` : ''}
      </section>`;
  }

  function viewBasics() {
    const d = state.draft;
    const intro = d.settings.intro;
    const w = state.previewOrientation === 'landscape' ? 1024 : 768;
    const h = state.previewOrientation === 'landscape' ? 768 : 1024;
    const scale = 0.55;
    d.settings.features = { paid: false, groups: false, stations: false, cocktailberry: false, machine: false, ...(d.settings.features || {}) };
    if (!d.settings.donation) d.settings.donation = { enabled: false, options: [] };
    if (d.settings.features.paid && d.settings.payment && d.settings.payment.mode === 'none') d.settings.payment.mode = 'manual';
    return html`<h2>Grunddaten & Einstieg</h2>
      <section class="card stack features-card"><h3 style="margin:0">Was gibt es bei dieser Veranstaltung?</h3>
        <p class="small muted" style="margin:0">Was hier aus ist, verschwindet aus Administration, Bar und Auswertung. Eingetragene Daten bleiben erhalten und sind beim Wiedereinschalten wieder da.</p>
        <div class="feature-list">
          <label class="check"><input type="checkbox" data-bind="settings.features.paid" data-rerender ${d.settings.features.paid ? 'checked' : ''}> <span><strong>Auch kostenpflichtige Artikel</strong> (z. B. Snacks) <small class="muted">Aus: alles ist kostenlos und gesponsert, keine Preis- und Bezahlfelder.</small></span></label>
          <label class="check"><input type="checkbox" data-bind="settings.features.groups" data-rerender ${d.settings.features.groups ? 'checked' : ''}> <span><strong>★ Bevorzugte Gruppen</strong> <small class="muted">Mitglieder mit persönlichem Code, Ehrengäste mit Gruppenlink, Zeitfenster.</small></span></label>
          <label class="check"><input type="checkbox" data-bind="settings.donation.enabled" data-rerender ${d.settings.donation.enabled ? 'checked' : ''}> <span><strong>Freiwillige Spende</strong> <small class="muted">Spendenmöglichkeiten nach der Bestellung.</small></span></label>
          <label class="check"><input type="checkbox" data-bind="settings.features.cocktailberry" data-rerender ${d.settings.features.cocktailberry ? 'checked' : ''}> <span><strong>Rezepte mit CocktailBerry austauschen</strong> <small class="muted">Zutaten mit Mengen in ml, Import und Export für Cocktailmaschinen mit CocktailBerry.</small></span></label>
          <label class="check"><input type="checkbox" data-bind="settings.features.machine" data-rerender ${d.settings.features.machine ? 'checked' : ''}> <span><strong>Cocktailmaschine und Zutatenbestand</strong> <small class="muted">Warteschlange für eine CocktailBerry-Maschine (oder eine nachgebaute zum Testen), Größe und Stärke für Gäste, Bestand pro Zutat mit Hinweis „Flasche wechseln“.</small></span></label>
          <label class="check"><input type="checkbox" data-bind="settings.features.stations" data-rerender ${d.settings.features.stations ? 'checked' : ''}> <span><strong>Mehrere Ausgabestationen</strong> <small class="muted">z. B. Bar und Snacktheke, mit Stationsfilter an der Bar.</small></span></label>
        </div>
      </section>
      <section class="card"><div class="form-grid">
        ${f('Name der Veranstaltung', text('name'))}
        ${f('Gastgeberzeile (Monitor, Poster)', text('settings.hostLabel'), 'z. B. „verdigado eG & netzbegrünung e.V.“ – ersetzt nicht den Sponsor am Drink.')}
        ${f('Präfix der Bestellnummer', text('settings.orderPrefix', 'maxlength="2"'), 'Ergibt z. B. A-042. Leer lassen für 042.')}
        ${f('Ablauf an der Bar', select('settings.workflow', [
          { value: 'full', label: 'Ausführlich: Übernehmen, Abholbereit, Ausgegeben (3 Tipps)' },
          { value: 'simple', label: 'Einfacher Ablauf: Fertig, Ausgegeben (2 Tipps)' },
          { value: 'direct', label: 'Sehr einfach: nur Ausgegeben (1 Tipp, ohne Monitor-Aufruf)' },
        ], { empty: false }), html`<strong>Ausführlich</strong> lohnt sich, wenn viel los ist und eine Person mixt, während eine andere ausgibt: „Übernehmen“ zeigt den anderen, wer gerade dran ist. <strong>Einfacher Ablauf</strong> (empfohlen bei wenig Andrang): „Fertig“ ruft die Nummer auf dem Monitor auf, „Ausgegeben“ schließt ab. <strong>Sehr einfach</strong> passt, wenn der Gast an der Theke wartet; der Monitor zeigt dann keine Abholnummern. Umstellen geht jederzeit, auch während der Veranstaltung.`, true)}
        ${f('Automatischer Rücksprung nach Bestätigung (Sekunden)', num('settings.kioskResetSeconds', 'min="20" max="600"'), 'Lang genug zum Lesen der Nummer und Scannen eines QR-Codes.')}
        ${f('Rücksprung bei Inaktivität auf der Karte (Sekunden)', num('settings.idleResetSeconds', 'min="30" max="900"'))}
      </div></section>
      <section class="card stack">
        <h3>Einstieg vor der Getränkekarte</h3>
        <div class="form-grid">
          ${f('Art des Einstiegs', select('settings.intro.type', [{ value: 'none', label: 'Direkt zur Getränkekarte' }, { value: 'text', label: 'Kurzer Text / Organisationskarte' }, { value: 'image', label: 'Bild mit Text' }, { value: 'video', label: 'Video (stumm, mit Text/Untertiteln)' }], { empty: false, rerender: true }))}
          ${intro.type !== 'none' ? f('Überschrift', text('settings.intro.title')) : ''}
          ${intro.type !== 'none' ? f(intro.type === 'video' ? 'Begleittext (sichtbar unter dem Video, Pflicht ohne Untertitel)' : 'Text', area('settings.intro.text'), '', true) : ''}
          ${intro.type === 'image' || intro.type === 'video' ? f(intro.type === 'video' ? 'Videodatei (MP4/WebM)' : 'Bild', media('settings.intro.mediaUrl', intro.type === 'video' ? 'video/mp4,video/webm' : 'image/*'), 'Am besten hochladen, dann kommt es vom lokalen Server.', true) : ''}
          ${intro.type === 'video' ? f('Standbild (wird gezeigt, wenn der Browser Autoplay blockiert)', media('settings.intro.posterUrl', 'image/*'), '', true) : ''}
          ${intro.type === 'video' ? f('Untertitel (WebVTT, optional)', media('settings.intro.captionsUrl', '.vtt,text/vtt'), '', true) : ''}
        </div>
        ${intro.type !== 'none' ? html`<div><strong>Vorgestellte Organisationen</strong> <span class="small muted">(unabhängig vom Sponsoring der Drinks)</span>
          <div class="org-chips" style="margin-top:.4rem">${d.organizations.map((o) => html`<label class="org-chip"><input type="checkbox" data-introorg="${o.id}" ${(intro.orgIds || []).includes(o.id) ? 'checked' : ''}> ${o.name || '(ohne Namen)'}</label>`)}</div></div>` : ''}
      </section>
      <section class="card stack">
        <div class="row"><h3 style="margin:0">Vorschau im Format des Gäste-iPads</h3><span class="spacer"></span>
          <button class="btn btn-sm" data-orient="landscape" ${state.previewOrientation === 'landscape' ? 'disabled' : ''}>Quer</button>
          <button class="btn btn-sm" data-orient="portrait" ${state.previewOrientation === 'portrait' ? 'disabled' : ''}>Hoch</button>
          <a class="btn btn-sm" href="/kiosk?eventId=${d.id}" target="_blank">In neuem Fenster</a></div>
        <p class="small muted">Zeigt den gespeicherten Stand. Bestellungen aus der Vorschau sind Testbestellungen.</p>
        <div style="width:${w * scale + 28}px;height:${h * scale + 28}px" class="ipad-frame"><iframe title="iPad-Vorschau" src="/kiosk?eventId=${d.id}" style="width:${w}px;height:${h}px;transform:scale(${scale});transform-origin:0 0"></iframe></div>
      </section>`;
  }

  function viewOrgs() {
    const d = state.draft;
    const rem = state.orgRemoval;
    return html`<h2>Schritt 1: Organisationen</h2>
      <p class="muted">Hier stehen alle Organisationen dieser Veranstaltung: Sponsoren und Organisationen mit Anschlussangebot. Wer welchen Drink ausgibt, legst du in Schritt 2 fest.</p>
      ${d.organizations.map((o, i) => html`<div class="list-item">
        <div class="list-head">${o.logoUrl ? html`<img class="thumb" src="${o.logoUrl}" alt="">` : ''}<h3>${o.name || `Organisation ${i + 1}`}</h3><span class="spacer"></span>
          <button class="btn btn-sm" data-orgmove="${o.id}" data-dir="-1" ${i === 0 ? 'disabled' : ''}>↑</button>
          <button class="btn btn-sm" data-orgmove="${o.id}" data-dir="1" ${i === d.organizations.length - 1 ? 'disabled' : ''}>↓</button>
          <button class="btn btn-sm btn-ghost" data-orgremove="${o.id}">Entfernen</button></div>
        ${rem && rem.orgId === o.id ? orgRemovalPanel(o) : ''}
        <div class="form-grid" style="margin-top:.75rem">
          ${f('Anzeigename (Pflicht)', text(`organizations.#${o.id}.name`, 'required'), 'So erscheint die Organisation beim Drink, z. B. „verdigado eG“.')}
          ${f('Kurzname (optional)', text(`organizations.#${o.id}.shortName`))}
          ${f('Website', url(`organizations.#${o.id}.website`))}
          ${feat(d).paid ? f('Anschrift (für Belege)', area(`organizations.#${o.id}.address`, 'rows="3" maxlength="300" placeholder="Straße Nr.\nPLZ Ort"'), 'Pflichtangabe auf dem Beleg, wenn die Organisation verkauft.') : ''}
          ${feat(d).paid ? f('Steuernummer oder USt-IdNr. (freiwillig)', text(`organizations.#${o.id}.taxId`, 'maxlength="40"'), 'Erscheint auf dem Beleg, wenn eingetragen.') : ''}
          ${f('Logo', media(`organizations.#${o.id}.logoUrl`, 'image/*'), 'Ergänzt den Namen, ersetzt ihn aber nicht.', true)}
          ${f('Kurzvorstellung', area(`organizations.#${o.id}.description`), '', true)}
        </div></div>`)}
      <p style="margin-top:1rem"><button class="btn btn-primary" data-act="add-org">+ Organisation hinzufügen</button></p>`;
  }

  function orgReferences(ev, orgId) {
    const refs = [];
    const r = ev.sponsorRule;
    if (r.singleOrgId === orgId) refs.push(`Sponsorregel „Alle Drinks von einer Organisation“${r.mode === 'single' ? ' (aktiv)' : ' (gespeicherte frühere Auswahl)'}`);
    if ((r.jointOrgIds || []).includes(orgId)) refs.push(`Sponsorregel „Alle Drinks gemeinsam“${r.mode === 'joint' ? ' (aktiv)' : ' (gespeicherte frühere Auswahl)'}`);
    ev.drinks.forEach((dr) => { if ((dr.sponsorOrgIds || []).includes(orgId)) refs.push(`Drink „${dr.name || 'ohne Namen'}“${r.mode === 'perDrink' ? '' : ' (Zuordnung pro Drink, derzeit nicht aktiv)'}`); });
    ev.offers.forEach((of) => { if (of.orgId === orgId) refs.push(`Angebot „${of.label || 'ohne Titel'}“`); });
    if ((ev.settings.intro.orgIds || []).includes(orgId)) refs.push('Einstieg: vorgestellte Organisation');
    if (ev.settings.members && ev.settings.members.orgId === orgId) refs.push('Mitgliederbestellung: „Mitglieder von“');
    ((ev.settings.donation && ev.settings.donation.options) || []).forEach((o) => { if (o.orgId === orgId) refs.push(`Spende „${o.label || 'ohne Titel'}“`); });
    return refs;
  }

  function orgRemovalPanel(o) {
    const refs = orgReferences(state.draft, o.id);
    const others = state.draft.organizations.filter((x) => x.id !== o.id);
    return html`<div class="banner banner-warn stack" style="margin-top:.75rem">
      <div>„${o.name}“ wird noch verwendet:</div>
      <ul style="margin:0;padding-left:1.2rem;font-weight:400">${refs.map((r) => html`<li>${r}</li>`)}</ul>
      <div class="row" style="font-weight:400">
        ${others.length ? html`<label>Verweise umstellen auf <select id="orgReplacement">${others.map((x) => html`<option value="${x.id}">${x.name}</option>`)}</select></label><button class="btn btn-sm" data-orgreassign="${o.id}">Umstellen und entfernen</button>` : ''}
        <button class="btn btn-sm" data-orgstrip="${o.id}">Verweise löschen und entfernen</button>
        <button class="btn btn-sm btn-ghost" data-act="cancel-orgremove">Abbrechen</button>
      </div>
      <div class="small" style="font-weight:400">Nach „Verweise löschen“ fehlen ggf. Sponsoren oder Angebotszuständigkeiten. Die Prüfung vor dem Öffnen zeigt dann genau, was noch fehlt.</div>
    </div>`;
  }

  function viewSponsor() {
    const d = state.draft;
    const r = d.sponsorRule;
    const s = state.saved;
    const changed = JSON.stringify(r) !== JSON.stringify(s.sponsorRule) || JSON.stringify(d.drinks.map((x) => x.sponsorOrgIds)) !== JSON.stringify(s.drinks.map((x) => x.sponsorOrgIds));
    let body = '';
    if (r.mode === 'single') {
      body = html`${f('Organisation, die alle Drinks ausgibt', select('sponsorRule.singleOrgId', orgOptions(), { rerender: true }))}`;
    } else if (r.mode === 'joint') {
      const chosen = r.jointOrgIds || [];
      const rest = d.organizations.filter((o) => !chosen.includes(o.id));
      body = html`<div class="stack"><strong>Gemeinsame Sponsorengruppe in Anzeigereihenfolge</strong>
        <div class="order-list">${chosen.map((id, i) => html`<div class="ol"><span>${i + 1}.</span><strong>${orgName(id)}</strong><span class="spacer"></span>
          <button class="btn btn-sm" data-jmove="${id}" data-dir="-1" ${i === 0 ? 'disabled' : ''}>↑</button><button class="btn btn-sm" data-jmove="${id}" data-dir="1" ${i === chosen.length - 1 ? 'disabled' : ''}>↓</button><button class="btn btn-sm btn-ghost" data-jremove="${id}">Entfernen</button></div>`)}</div>
        ${chosen.length < 2 ? html`<p class="banner banner-warn">Bitte mindestens zwei Organisationen auswählen.</p>` : ''}
        ${rest.length ? html`<div class="row">${rest.map((o) => html`<button class="btn btn-sm" data-jadd="${o.id}">+ ${o.name || '(ohne Namen)'}</button>`)}</div>` : ''}</div>`;
    } else if (r.mode === 'perDrink') {
      body = html`<table class="t"><thead><tr><th>Drink</th><th>Status</th><th>Sponsoren (Reihenfolge = Anzeigereihenfolge)</th></tr></thead><tbody>
        ${d.drinks.map((dr) => html`<tr><td><strong>${dr.name || '(ohne Namen)'}</strong></td><td>${dr.status === 'published' ? 'veröffentlicht' : 'ausgeblendet'}</td><td>${drinkSponsorEditor(dr)}</td></tr>`)}
      </tbody></table>${d.drinks.length === 0 ? html`<p class="muted">Noch keine Drinks angelegt.</p>` : ''}`;
    }
    const preview = state.sponsorPreview;
    return html`<h2>Schritt 2: Sponsorregel</h2>
      <p class="muted">Wähle ausdrücklich, wer die Drinks ausgibt. Die Auswahl erscheint auf Karte, Bestätigung und Barkarte.</p>
      ${d.organizations.length === 0 ? html`<p class="banner banner-warn">Lege zuerst in Schritt 1 Organisationen an.</p>` : ''}
      <div class="mode-cards">${MODES.map((m) => html`<label class="mode-card ${r.mode === m.id ? 'sel' : ''}"><input type="radio" name="mode" data-mode="${m.id}" ${r.mode === m.id ? 'checked' : ''}><strong>${m.title}</strong><div class="small muted">${m.help}</div></label>`)}</div>
      <section class="card" style="margin-top:1rem">${r.mode ? body : html`<p class="muted">Noch kein Modus gewählt.</p>`}</section>
      ${changed ? html`<section class="card stack"><div class="row"><h3 style="margin:0">Vorschau der Änderung</h3><span class="spacer"></span><button class="btn btn-sm" data-act="sponsor-preview">Vorschau aktualisieren</button></div>
        ${preview ? html`<table class="t"><thead><tr><th>Drink</th><th>Bisher (gespeichert)</th><th>Neu</th></tr></thead><tbody>
          ${preview.drinks.map((p) => html`<tr><td>${p.name || '(ohne Namen)'}${p.status !== 'published' ? html` <span class="pill pill-muted">ausgeblendet</span>` : ''}</td><td>${p.before.join(', ') || '–'}</td><td><strong>${p.after.join(', ') || html`<span style="color:var(--danger)">kein Sponsor</span>`}</strong></td></tr>`)}
        </tbody></table>${preview.issues.length ? issuesList(preview.issues) : html`<p class="pill">Regel vollständig</p>`}` : html`<p class="muted">Lade Vorschau …</p>`}
        <p class="small muted">Frühere Zuordnungen pro Drink bleiben erhalten und stehen beim Zurückwechseln wieder zur Verfügung. Bereits angenommene Bestellungen ändern sich nicht.</p></section>` : ''}`;
  }

  function drinkSponsorEditor(dr) {
    const ids = dr.sponsorOrgIds || [];
    const rest = state.draft.organizations.filter((o) => !ids.includes(o.id));
    return html`<div class="row">${ids.map((id, i) => html`<span class="org-chip">${i + 1}. ${orgName(id)} ${i > 0 ? html`<button class="btn btn-sm btn-ghost" data-dsmove="${dr.id}" data-org="${id}" title="nach vorne">↑</button>` : ''}<button class="btn btn-sm btn-ghost" data-dsremove="${dr.id}" data-org="${id}" aria-label="entfernen">✕</button></span>`)}
      ${rest.map((o) => html`<button class="btn btn-sm" data-dsadd="${dr.id}" data-org="${o.id}">+ ${o.name || '(ohne Namen)'}</button>`)}
      ${ids.length === 0 ? (feat().paid && dr.priceCents > 0 ? html`<span class="pill pill-muted">kostenpflichtig, ohne Sponsor</span>` : html`<span class="pill pill-danger">kein Sponsor</span>`) : ''}</div>`;
  }

  // Zutaten mit Mengen (CocktailBerry): Name, ml, Vol.-%, von Hand
  function recipeItemsEditor(dr) {
    const items = (dr.recipe && dr.recipe.items) || [];
    return html`<div class="f wide"><span>Zutaten mit Mengen (für CocktailBerry)</span>
      <table class="ritems"><thead><tr><th>Zutat</th><th>ml</th><th>Vol.-%</th><th>von Hand</th><th></th></tr></thead><tbody>
      ${items.map((x, i) => html`<tr>
        <td><input type="text" data-ritem="${dr.id}" data-index="${i}" data-field="name" value="${x.name}" maxlength="60" placeholder="z. B. Gin"></td>
        <td><input type="number" data-ritem="${dr.id}" data-index="${i}" data-field="amountMl" value="${x.amountMl || ''}" min="0" max="2000" style="width:5rem"></td>
        <td><input type="number" data-ritem="${dr.id}" data-index="${i}" data-field="alcohol" value="${x.alcohol || 0}" min="0" max="100" style="width:4.5rem"></td>
        <td><input type="checkbox" data-ritem="${dr.id}" data-index="${i}" data-field="hand" ${x.hand ? 'checked' : ''} title="Wird von Hand zugegeben (z. B. Eis, Minze)"></td>
        <td><button class="btn btn-sm btn-ghost" data-act="remove-ritem" data-drink="${dr.id}" data-index="${i}" aria-label="Zutat entfernen">✕</button></td></tr>`)}
      </tbody></table>
      <div class="row"><button class="btn btn-sm" data-act="add-ritem" data-drink="${dr.id}">+ Zutat</button><small class="muted">Mengen in ml (4 cl = 40 ml). Ändert den Mengentext für die Bar automatisch.</small></div></div>`;
  }

  function viewDrinks() {
    const d = state.draft;
    const catOpts = d.categories.map((c) => ({ value: c.id, label: c.name }));
    d.settings.stations = d.settings.stations && d.settings.stations.length ? d.settings.stations : [{ id: 'bar', name: 'Bar' }];
    d.settings.payment = { mode: 'none', timing: 'at_pickup', readers: [], ...(d.settings.payment || {}) };
    const fe = feat(d);
    if (fe.paid && d.settings.payment.mode === 'none') d.settings.payment.mode = 'manual';
    const stationOpts = d.settings.stations.map((st) => ({ value: st.id, label: st.name || st.id }));
    const euro = (cents) => (cents == null || cents === '' ? '' : (Number(cents) / 100).toFixed(2).replace('.', ','));
    return html`<h2>Drinks & Kategorien</h2>
      <section class="card stack"><h3 style="margin:0">Kategorien</h3>
        <div class="row">${d.categories.map((c) => html`<span class="org-chip"><input type="text" data-bind="categories.#${c.id}.name" value="${c.name}" style="border:0;width:9rem;font-weight:600"><button class="btn btn-sm btn-ghost" data-catremove="${c.id}" aria-label="Kategorie entfernen">✕</button></span>`)}
        <button class="btn btn-sm" data-act="add-cat">+ Kategorie</button></div></section>
      <section style="margin-top:1rem">
      ${catalogBar(d)}
      ${d.drinks.map((dr, i) => {
        const open = state.openDrink === dr.id;
        const eff = effectiveSponsorIds(d, dr).map(orgName);
        return html`<div class="list-item">
          <div class="list-head">${dr.imageUrl ? html`<img class="thumb" src="${dr.imageUrl}" alt="">` : ''}<h3>${dr.name || ((dr.kind || 'drink') === 'drink' ? '(neuer Drink)' : '(neuer Artikel)')}</h3>
            <span class="pill ${dr.status === 'published' ? '' : 'pill-muted'}">${dr.status === 'published' ? 'veröffentlicht' : 'ausgeblendet'}</span>
            ${dr.soldOut ? html`<span class="pill pill-danger">ausverkauft</span>` : ''}
            ${dr.catalogId ? html`<span class="pill pill-muted" title="Stammt aus dem Produktkatalog">📦</span>${templateChanged(dr) ? html`<span class="pill pill-warn">Vorlage geändert</span>` : ''}` : ''}
            <span class="small muted">${!eff.length && fe.paid && dr.priceCents > 0 ? html`Preis ${euro(dr.priceCents)} €` : html`Sponsor: ${eff.length ? eff.join(', ') : html`<span style="color:var(--danger)">fehlt</span>`}`}</span>
            <span class="spacer"></span>
            <button class="btn btn-sm" data-drinkmove="${dr.id}" data-dir="-1" ${i === 0 ? 'disabled' : ''}>↑</button>
            <button class="btn btn-sm" data-drinkmove="${dr.id}" data-dir="1" ${i === d.drinks.length - 1 ? 'disabled' : ''}>↓</button>
            <button class="btn btn-sm" data-drinkopen="${dr.id}">${open ? 'Zuklappen' : 'Bearbeiten'}</button></div>
          ${open ? html`<div class="form-grid" style="margin-top:.75rem">
            ${f('Name', text(`drinks.#${dr.id}.name`))}
            ${f('Kategorie', select(`drinks.#${dr.id}.categoryId`, catOpts))}
            ${f('Sichtbarkeit', select(`drinks.#${dr.id}.status`, [{ value: 'published', label: 'Veröffentlicht (auf der Karte)' }, { value: 'hidden', label: 'Ausgeblendet' }], { empty: false, rerender: true }))}
            ${f('Art', select(`drinks.#${dr.id}.kind`, KINDS.map((k) => ({ value: k.id, label: k.label })), { empty: false, rerender: true }), fe.paid ? 'Setzt den üblichen Steuersatz, wenn noch keiner gewählt ist: Getränke und Fanartikel 19 %, Snacks und Speisen 7 %.' : '')}
            ${f('Kurzbeschreibung (Pflicht)', area(`drinks.#${dr.id}.shortDescription`, 'rows="2"'), '', true)}
            ${dr.kind === 'merch' ? f('Details (optional, eine pro Zeile)', html`<textarea data-bind="drinks.#${dr.id}.ingredients" data-type="lines" rows="2">${(dr.ingredients || []).join('\n')}</textarea>`, 'Z. B. Material, Größen. Für Gäste sichtbar.', true) : f('Zutaten (Pflicht, eine pro Zeile oder mit Komma)', html`<textarea data-bind="drinks.#${dr.id}.ingredients" data-type="lines" rows="3">${(dr.ingredients || []).join('\n')}</textarea>`, 'Für Gäste sichtbar.', true)}
            ${dr.kind === 'merch' ? '' : f('Hinweise zu Allergenen', text(`drinks.#${dr.id}.allergens`), ['snack', 'food'].includes(dr.kind) ? 'Für Gäste sichtbar. Ohne Allergene hier „keine“ eintragen.' : 'Redaktionell gepflegt, für Gäste sichtbar.')}
            ${dr.kind === 'merch' ? '' : html`<div class="f"><span>Alkohol</span>${check(`drinks.#${dr.id}.alcoholFree`, 'Alkoholfrei')}${text(`drinks.#${dr.id}.alcoholNote`, 'placeholder="Hinweis, z. B. „Garantiert ohne Alkohol“"')}</div>`}
            ${f('Bild (optional)', media(`drinks.#${dr.id}.imageUrl`, 'image/*'), '', true)}
            ${f(`Geschichte: Warum gibt es ${(dr.kind || 'drink') === 'drink' ? 'diesen Drink' : 'diesen Artikel'} bei uns? (optional)`, area(`drinks.#${dr.id}.story`), `Steht direkt am ${(dr.kind || 'drink') === 'drink' ? 'Drink' : 'Artikel'}, kein Pflichtschritt beim Bestellen.`, true)}
            <div class="f wide"><span>Sponsoren dieses Drinks (gilt im Modus „pro Drink“)</span>${drinkSponsorEditor(dr)}
              ${d.sponsorRule.mode !== 'perDrink' ? html`<small>Aktuell gilt die Regel „${(MODES.find((m) => m.id === d.sponsorRule.mode) || { title: 'keine' }).title}“. Diese Zuordnung bleibt gespeichert.</small>` : ''}</div>
            <div class="f wide"><span>Für das Barteam (nicht für Gäste sichtbar)</span></div>
            ${(dr.kind || 'drink') === 'drink' ? html`${f('Glas', text(`drinks.#${dr.id}.recipe.glass`))}
            ${f('Garnitur', text(`drinks.#${dr.id}.recipe.garnish`))}
            ${fe.cocktailberry ? recipeItemsEditor(dr) : ''}
            ${f('Rezeptmengen', area(`drinks.#${dr.id}.recipe.amounts`, 'rows="2"'), fe.cocktailberry && ((dr.recipe && dr.recipe.items) || []).length ? 'Wird aus den Zutaten oben erzeugt.' : '', true)}` : ''}
            ${f((dr.kind || 'drink') === 'drink' ? 'Arbeitsschritte' : 'Hinweise zur Ausgabe', area(`drinks.#${dr.id}.recipe.steps`, 'rows="3"'), '', true)}
            <div class="f wide"><span>${fe.paid ? 'Verkauf, Menge und Bestand' : 'Menge und Bestand'}</span>${fe.paid ? html`<small>Ohne Preis ist der Artikel kostenlos und braucht einen Sponsor. Mit Preis ist er kostenpflichtig; Sponsor nur, wenn im Modus „pro Drink“ ausdrücklich zugeordnet.</small>` : ''}</div>
            ${fe.paid ? f('Preis in € (leer = kostenlos)', html`<input type="text" inputmode="decimal" data-priceeuro="${dr.id}" value="${euro(dr.priceCents)}" placeholder="z. B. 3,50">`) : ''}
            ${f('Menge für die Preisangabe', text(`drinks.#${dr.id}.volume`, 'maxlength="20" placeholder="z. B. 0,3 l"'), fe.paid ? 'Wird neben dem Preis gezeigt. Bei Getränken mit Preis Pflicht (Preisangabenverordnung).' : 'Freiwillig, z. B. 0,3 l.')}
            ${fe.paid ? f('Mehrwertsteuer', select(`drinks.#${dr.id}.vatRate`, [{ value: '19', label: '19 %' }, { value: '7', label: '7 %' }, { value: '0', label: '0 %' }], { empty: '– nicht angegeben –' })) : ''}
            ${fe.paid ? f('Pfand in € je Stück (leer = kein Pfand)', html`<input type="text" inputmode="decimal" data-depositeuro="${dr.id}" value="${euro(dr.depositCents)}" placeholder="z. B. 2,00">`, 'Z. B. Becherpfand. Geht auch bei gesponserten Drinks. Zurück gibt es das Pfand nur auf die Karte der Bestellung, nie bar.') : ''}
            ${fe.paid ? f('Verkäufer (bei Preis oder Pfand Pflicht)', select(`drinks.#${dr.id}.sellerOrgId`, orgOptions(), { empty: '– keiner –' })) : ''}
            ${fe.paid ? f('Barcode (freiwillig)', text(`drinks.#${dr.id}.barcode`, 'maxlength="40" inputmode="numeric" placeholder="z. B. EAN vom Etikett"'), 'Für den Barcode-Scanner an der Theke: Scannen legt den Artikel in die Thekenbestellung.') : ''}
            ${fe.stations ? f('Station', select(`drinks.#${dr.id}.stationId`, stationOpts, { empty: false }), 'Wo der Artikel zubereitet bzw. ausgegeben wird.') : ''}
            ${fe.machine && (dr.kind || 'drink') === 'drink' ? html`<div class="f"><label class="check"><input type="checkbox" data-bind="drinks.#${dr.id}.viaMachine" ${dr.viaMachine !== false ? 'checked' : ''}> Mixt die Maschine</label><small>Nur mit Zutaten und Mengen. Aus: die Bar mixt von Hand.</small></div>` : ''}
            ${f('Höchstens pro Bestellung', num(`drinks.#${dr.id}.maxPerOrder`, 'min="1" placeholder="ohne Grenze"'))}
            ${f('Startbestand für neue Veranstaltungen', num(`drinks.#${dr.id}.initialStock`, 'min="0" placeholder="unbegrenzt"'), 'Wird beim Duplizieren als Bestand gesetzt.')}
            ${dr.kind === 'merch' ? '' : html`<div class="f wide"><span>Allergene (LMIV, zusätzlich zum Freitext)${['snack', 'food'].includes(dr.kind) ? ' · Pflicht bei Speisen' : ''}</span><div class="row" style="flex-wrap:wrap;gap:.2rem .9rem">${ALLERGENS.map((a) => html`<label class="check"><input type="checkbox" data-allergen="${dr.id}" value="${a.id}" ${(dr.allergenCodes || []).includes(a.id) ? 'checked' : ''}> ${a.name}</label>`)}</div></div>`}
            ${drinkCalcBlock(dr, fe)}
            ${drinkCatalogBlock(dr)}
            <div class="f wide"><div class="row"><span class="muted small">Ausverkauft und Bestand steuert die Bar live unter „Verfügbarkeit“.</span><span class="spacer"></span><button class="btn btn-sm btn-ghost" data-drinkremove="${dr.id}">${(dr.kind || 'drink') === 'drink' ? 'Drink' : 'Artikel'} löschen</button></div></div>
          </div>` : ''}
        </div>`;
      })}
      <p style="margin-top:1rem"><button class="btn btn-primary" data-act="add-drink">${fe.paid ? '+ Artikel hinzufügen' : '+ Drink hinzufügen'}</button></p></section>
      ${fe.cocktailberry ? html`<section class="card stack" style="margin-top:1.5rem"><h3 style="margin:0">CocktailBerry</h3>
        <p class="small muted" style="margin:0">Rezepte im Format der <a href="https://github.com/AndreWohnsland/CocktailBerry" target="_blank" rel="noopener">CocktailBerry</a>-API austauschen. Der Export enthält alle Drinks mit Zutaten in ml. Beim Import werden Drinks mit gleichem Namen ergänzt (Zutaten, Mengen, alkoholfrei), neue kommen ausgeblendet dazu. Beschreibung, Sponsor, Bild, Garnitur und Arbeitsschritte bleiben unverändert. Danach wie gewohnt speichern.</p>
        <div class="row"><a class="btn btn-sm" href="/api/admin/events/${d.id}/cocktailberry.json">Rezepte exportieren (CocktailBerry-JSON)</a>
          <label class="btn btn-sm">Rezepte importieren …<input type="file" id="cbyImport" accept=".json,application/json" hidden></label>
          ${state.dirty ? html`<span class="small muted">Der Export enthält den gespeicherten Stand.</span>` : ''}</div>
      </section>` : ''}
      <section class="card stack" style="margin-top:1.5rem"><h3 style="margin:0">${[fe.stations ? 'Stationen' : '', 'Mengen', fe.paid ? 'Bezahlung' : ''].filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' und $1')}</h3>
        <p class="small muted" style="margin:0">Weitere Möglichkeiten (kostenpflichtige Artikel, mehrere Stationen) schaltest du unter <a href="#" data-section-jump="basics">Grunddaten</a> ein.</p>
        ${fe.stations ? html`<div class="f wide"><span>Stationen</span><div class="row">${d.settings.stations.map((st) => html`<span class="org-chip"><input type="text" data-bind="settings.stations.#${st.id}.name" value="${st.name}" style="border:0;width:9rem;font-weight:600">${d.settings.stations.length > 1 ? html`<button class="btn btn-sm btn-ghost" data-stationremove="${st.id}" aria-label="Station entfernen">✕</button>` : ''}</span>`)}
          <button class="btn btn-sm" data-act="add-station">+ Station</button></div></div>` : ''}
        <div class="form-grid">
          ${f('Artikel pro Bestellung', num('settings.maxItemsPerOrder', 'min="1" max="10" data-rerender'), 'Standard 1. Ab 2 sammeln Gäste ihre Auswahl in einem Warenkorb, z. B. ein Drink und ein Snack.')}
          ${(d.settings.maxItemsPerOrder || 1) > 1 ? f('davon höchstens Drinks', num('settings.maxDrinksPerOrder', `min="1" max="${d.settings.maxItemsPerOrder}"`), fe.groups ? 'Standard 1. Bevorzugte Gruppen haben ihre eigene Drink-Zahl, Snacks wie alle.' : 'Standard 1. Der Rest sind Snacks.') : ''}
          ${fe.paid ? f('Bezahlung', select('settings.payment.mode', [{ value: 'manual', label: 'Karte an eigenem Gerät, an der Bar bestätigen' }, { value: 'sumup_cloud', label: 'SumUp-Kartenterminal (Solo)' }], { empty: false, rerender: true }), 'Nur Kartenzahlung. Die App nimmt kein Bargeld an, sonst bräuchte sie eine TSE (Kassensicherungsverordnung).') : ''}
          ${fe.paid ? f('Pfand spenden', check('settings.payment.depositDonation', 'Gäste dürfen ihr Pfand dem Stand überlassen'), 'Am Handy und an der Bar erscheint „Pfand spenden“. Der Gast gibt den Becher ab (auch in eine Sammelbox) und bekommt nichts erstattet. Das Pfand bleibt Umsatz des Verkäufers; eine Spendenquittung gibt es dafür nicht.') : ''}
          ${fe.paid ? f('Wann bezahlen?', select('settings.payment.timing', [{ value: 'at_pickup', label: 'Bei der Ausgabe' }, { value: 'before_preparation', label: 'Vor der Zubereitung' }], { empty: false }), 'Offene Zahlungen sperren den entsprechenden Schritt an der Bar.') : ''}
        </div>
      </section>
      ${fe.paid && d.settings.payment.mode === 'sumup_cloud' ? viewTerminals() : ''}`;
  }

  function viewOffers() {
    const d = state.draft;
    return html`<h2>Anschlussangebote</h2>
      <p class="muted">Erscheinen nach der Bestätigung: auf dem iPad als QR-Code, auf dem Handy als Link. Freiwillig und unabhängig von der Bestellung.</p>
      ${d.offers.map((o) => html`<div class="list-item">
        <div class="list-head"><h3>${o.label || '(neues Angebot)'}</h3>${o.url ? html`<img class="qr thumb" src="${CB.qrUrl(o.url)}" alt="">` : ''}<span class="spacer"></span>${check(`offers.#${o.id}.active`, 'aktiv')}<button class="btn btn-sm btn-ghost" data-offerremove="${o.id}">Löschen</button></div>
        <div class="form-grid" style="margin-top:.75rem">
          ${f('Angezeigte Aktion', text(`offers.#${o.id}.label`), 'z. B. „Mitglied bei netzbegrünung e.V. werden“')}
          ${f('Zuständige Organisation', select(`offers.#${o.id}.orgId`, orgOptions()))}
          ${f('Ziel-Adresse', url(`offers.#${o.id}.url`), 'Bestehende Mitgliedschafts- oder Anmeldeseite.', true)}
          ${f('Kurztext', text(`offers.#${o.id}.description`), '', true)}
        </div></div>`)}
      <p style="margin-top:1rem"><button class="btn btn-primary" data-act="add-offer">+ Angebot hinzufügen</button></p>`;
  }

  const DONATION_DEFAULTS = { enabled: false, headline: 'Magst du die Vereinsarbeit unterstützen?', text: 'Dein Drink ist und bleibt kostenlos. Wenn du magst, freuen wir uns über eine Spende, ganz freiwillig.', options: [], monitorOptionId: null, monitorText: 'Unterstütze die Vereinsarbeit: QR-Code scannen und spenden. Ganz freiwillig, der Drink bleibt kostenlos.', paidText: 'Danke für deinen Einkauf! Wenn du magst, freuen wir uns zusätzlich über eine Spende für die Vereinsarbeit, ganz freiwillig.' };
  const DONATION_TYPES = {
    girocode: { title: 'GiroCode (SEPA-Überweisung)', help: 'QR-Code für die Banking-App. Kostenlos, kein Anbieterkonto nötig. Das Geld kommt direkt aufs Vereinskonto.' },
    paypal: { title: 'PayPal-Spendenlink', help: 'Link aus dem PayPal-Spenden-Button (paypal.com/donate/?hosted_button_id=…) oder ein paypal.me-Link.' },
    sumup: { title: 'SumUp-Zahlungslink', help: 'Zahlungslink aus dem SumUp-Konto (Karte, Apple Pay, Google Pay). Anlegen unter me.sumup.com → Zahlungslinks → Zahlungslink erstellen → „Offener Betrag“ (Spender wählen den Betrag, Link ist wiederverwendbar).' },
  };

  function viewDonation() {
    const d = state.draft;
    d.settings.donation = { ...DONATION_DEFAULTS, ...(d.settings.donation || {}) };
    const dn = d.settings.donation;
    dn.options = dn.options || [];
    const issues = (state.saved && state.saved.issues ? state.saved.issues : []).filter((i) => i.path.startsWith('settings.donation'));
    return html`<h2>Freiwillige Spende</h2>
      <p class="muted">Nach der Bestellung sehen Gäste unter der Bestätigung, wie sie die Vereinsarbeit unterstützen können: auf dem iPad als QR-Code, auf dem Handy als Link bzw. Bankdaten. Die Spende ist immer freiwillig, die App erfährt nichts über Spendenzahlungen. Bezahlt wird direkt bei der Bank, bei PayPal oder bei SumUp.</p>
      <section class="card stack">
        ${check('settings.donation.enabled', 'Spendenmöglichkeiten nach der Bestellung anzeigen', 'data-rerender')}
        <div class="form-grid">
          ${f('Überschrift', text('settings.donation.headline', 'maxlength="100"'), '', true)}
          ${f('Text', area('settings.donation.text', 'rows="2" maxlength="300"'), 'Bitte deutlich machen, dass es freiwillig ist.', true)}
          ${d.settings.features && d.settings.features.paid ? f('Text nach einem Kauf', area('settings.donation.paidText', 'rows="2" maxlength="300"'), 'Erscheint statt „Text“, wenn die Bestellung etwas kostet (Preis oder Pfand). Dort also nicht „kostenlos“ schreiben.', true) : ''}
        </div>
      </section>
      ${issues.length ? html`<ul class="issues">${issueItems(issues)}</ul>` : ''}
      ${dn.options.map((o) => {
        const p = `settings.donation.options.#${o.id}`;
        const t = DONATION_TYPES[o.type] || DONATION_TYPES.paypal;
        return html`<div class="list-item">
          <div class="list-head"><h3>${o.label || t.title}</h3><span class="pill pill-muted">${t.title}</span><span class="spacer"></span>${check(`${p}.active`, 'aktiv')}<button class="btn btn-sm btn-ghost" data-donationremove="${o.id}">Löschen</button></div>
          <p class="small muted" style="margin:.4rem 0 0">${t.help}</p>
          <div class="form-grid" style="margin-top:.75rem">
            ${f('Beschriftung für Gäste', text(`${p}.label`, 'maxlength="80"'), ({ girocode: 'z. B. „Per Überweisung spenden“', paypal: 'z. B. „Mit PayPal spenden“', sumup: 'z. B. „Mit Karte spenden“' })[o.type])}
            ${f('Für Organisation', select(`${p}.orgId`, orgOptions(), { empty: '– keine Angabe –' }))}
            ${o.type === 'girocode' ? html`
              ${f('Empfänger (Kontoinhaber)', text(`${p}.recipient`, 'maxlength="70"'))}
              ${f('IBAN', text(`${p}.iban`, 'placeholder="DE.. .... .... .... .... .."'))}
              ${f('BIC (freiwillig)', text(`${p}.bic`, 'maxlength="11"'))}
              ${f('Verwendungszweck', text(`${p}.purpose`, 'maxlength="140" placeholder="Spende Vereinsarbeit"'), 'Für Zuwendungsbestätigungen ggf. „Spende“ und Hinweis auf Name/Adresse ergänzen.')}
              ${f('Vorgeschlagener Betrag in € (freiwillig)', num(`${p}.amount`, 'min="0" step="0.5"'), 'Leer = Gast gibt den Betrag selbst ein. Ein Vorschlag bleibt in der Banking-App änderbar.')}
            ` : f('Link', url(`${p}.url`), '', true)}
          </div></div>`;
      })}
      <p class="row" style="margin-top:1rem">
        <button class="btn btn-primary" data-act="add-donation" data-type="girocode">+ GiroCode</button>
        <button class="btn btn-primary" data-act="add-donation" data-type="paypal">+ PayPal-Link</button>
        <button class="btn btn-primary" data-act="add-donation" data-type="sumup">+ SumUp-Link</button>
      </p>
      <section class="card stack"><h3 style="margin:0">Auf dem Abholmonitor</h3>
        <div class="form-grid">
          ${f('Spenden-QR-Code in der Fußzeile', select('settings.donation.monitorOptionId', dn.options.filter((o) => o.active !== false).map((o) => ({ value: o.id, label: o.label || DONATION_TYPES[o.type].title })), { empty: '– nicht anzeigen –' }))}
          ${f('Text daneben', text('settings.donation.monitorText', 'maxlength="160"'), '', true)}
        </div>
        <p class="small muted">Gezählt werden nur Aufrufe der PayPal-/SumUp-Links vom Gästehandy (Auswertung). Gescannte QR-Codes und Überweisungen sieht die App nicht.</p>
      </section>`;
  }

  function viewAccess() {
    const d = state.draft;
    const net = state.network;
    const suggestions = net ? net.addresses.map((a) => `${a.url}/m`) : [];
    const origin = location.origin;
    const savedSlug = state.saved.slug;
    return html`<h2>Gästezugang & QR-Codes</h2>
      <section class="card stack"><h3 style="margin:0">Eigene Adressen dieser Veranstaltung</h3>
        <p class="small muted">Die bisherigen Adressen (/kiosk, /m, /monitor, /bar) zeigen immer die aktive Veranstaltung. Über diese Adressen erreicht ihr gezielt diese Veranstaltung, auch wenn eine andere aktiv ist. Gäste sehen sie nur, solange sie geöffnet ist.</p>
        <div class="form-grid">${f('Kurzname in der Adresse', text('slug', 'maxlength="40" pattern="[a-z0-9-]+"'), 'Nur Kleinbuchstaben, Ziffern und Bindestrich. Wird beim Speichern eindeutig gemacht. Solange die Veranstaltung nie geöffnet war und der Kurzname aus dem Namen stammt, folgt er beim Umbenennen dem neuen Namen.')}</div>
        <table class="t"><tbody>${[['Gäste-iPad', 'kiosk'], ['Gästehandy', 'm'], ['Abholmonitor', 'monitor'], ['Bar', 'bar']].map(([l, pg]) => html`<tr><td>${l}</td><td><code>${origin}/e/${savedSlug}/${pg}</code></td></tr>`)}</tbody></table>
        ${d.slug !== savedSlug ? html`<p class="small muted">Neuer Kurzname gilt nach dem Speichern.</p>` : ''}
      </section>
      <section class="card stack">
        ${check('settings.mobileOrdering', 'Handybestellung per Bestell-QR-Code erlauben')}
        <div class="form-grid">
          ${f('Offene Bestellungen pro Handy', num('settings.mobileMaxActiveOrders', 'min="1" max="5"'), 'Schutz gegen Mehrfachbestellungen. Neue Bestellung erst nach Abholung.')}
        </div>
      </section>
      <section class="card stack">
        ${check('settings.trackOnPhone', 'Auf der iPad-Bestätigung QR-Code „Bestellung am Handy verfolgen“ zeigen')}
        <p class="small muted">Gäste scannen den Code und sehen den Status ihrer iPad-Bestellung am eigenen Handy. Ist der Drink abholbereit, spielt das Handy einen Signalton (und vibriert auf Android), solange die Seite offen ist. Funktioniert auch, wenn die Handybestellung aus ist. Der Code führt zur öffentlichen Adresse, sonst zur WLAN-Adresse unten, sonst zur Adresse dieses Geräts.</p>
      </section>
      <p class="small muted">Mitglieder, Ehrengäste und andere bevorzugte Gruppen: Bereich <button class="btn btn-sm btn-ghost" data-section-jump="groups">★ Bevorzugte Gruppen</button>.</p>
      <section class="card stack"><h3 style="margin:0">Variante A: lokales Gäste-WLAN</h3>
        <p class="small muted">Gäste verbinden sich mit dem Stand-WLAN und öffnen die Bestellseite direkt auf diesem Rechner.</p>
        <div class="form-grid">
          ${f('Adresse der Bestellseite im WLAN', text('settings.guestAccess.localUrl', 'placeholder="http://192.168.1.10:8080/m"'), suggestions.length ? html`Vorschläge: ${suggestions.map((s) => html`<button class="btn btn-sm btn-ghost" data-suggest="${s}">${s}</button>`)}` : '')}
          ${f('WLAN-Name (SSID)', text('settings.guestAccess.wifiSsid'))}
          ${f('WLAN-Passwort', text('settings.guestAccess.wifiPassword'), 'Leer = offenes WLAN.')}
        </div></section>
      <section class="card stack"><h3 style="margin:0">Variante B: öffentlicher HTTPS-Zugang (Mobilfunk/Internet)</h3>
        <p class="small muted">Separat einzurichten, z. B. über einen Tunnel oder Reverse-Proxy, der auf diesen Rechner zeigt (siehe docs/BETRIEB.md). Über diese Adresse sind nur die Gästeseiten erreichbar, nie Bar oder Administration.</p>
        <div class="form-grid">${f('Öffentliche Adresse der Bestellseite', url('settings.guestAccess.publicUrl', 'placeholder="https://drinks.example.org/m"'))}</div></section>
      <section class="card stack"><h3 style="margin:0">Stand-Poster</h3>
        <p class="small muted">Druckbare Seite mit WLAN-QR-Code und Bestell-QR-Codes (gespeicherter Stand).</p>
        <div><a class="btn" href="/poster?eventId=${d.id}" target="_blank">Poster öffnen</a></div></section>
      <p class="small muted">Gestaltung und Rufnamen des Abholmonitors: Bereich „Abholmonitor gestalten“.</p>`;
  }

  const GROUP_TEMPLATES = {
    personal: { name: 'Mitglieder', label: 'Mitglied', access: 'personal', numberPrefix: 'M', welcomeText: 'Schön, dass du da bist! Als Mitglied bestellst du bequem am Handy und wirst an der Bar bevorzugt.' },
    link: { name: '', label: 'Ehrengast', access: 'link', numberPrefix: 'E', window: 'time', welcomeText: 'Während eures Treffens bestellt ihr bequem am Handy und werdet an der Bar bevorzugt.' },
  };
  const GROUP_BASE = { active: true, organizations: [], confirmedOnly: false, code: '', window: 'event', from: '', until: '', exclusive: false, drinksPerOrder: 1, maxDrinksPerEvent: null, allowWhenPaused: false };

  function groupLink(code) {
    const ga = state.draft.settings.guestAccess || {};
    const base = ga.publicUrl || ga.localUrl || `${location.origin}/m`;
    return `${base}${base.includes('?') ? '&' : '?'}gruppe=${encodeURIComponent(code)}`;
  }

  function fmtWindow(g) {
    if (g.window !== 'time') return 'ganze Veranstaltung';
    if (!g.from || !g.until) return 'Zeitfenster fehlt';
    const day = (v) => new Date(v).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' });
    return `${day(g.from)} ${g.from.slice(11)}–${g.from.slice(0, 10) === g.until.slice(0, 10) ? '' : `${day(g.until)} `}${g.until.slice(11)} Uhr`;
  }

  // Wie viele Personen der Liste passen zu einer Gruppe mit persönlichem Zugang?
  function groupPeople(g) {
    const orgs = (g.organizations || []).map((o) => o.toLowerCase());
    const list = (state.members || []).filter((m) => m.active !== false && (!orgs.length || orgs.includes((m.organization || '').toLowerCase())));
    return { total: list.length, confirmed: list.filter((m) => m.eventRsvp === 'confirmed').length };
  }

  function viewGroups() {
    const d = state.draft;
    d.settings.priorityGroups = d.settings.priorityGroups || [];
    d.settings.exclusiveWindows = d.settings.exclusiveWindows || [];
    const saved = state.saved.settings.priorityGroups || [];
    const issues = (state.saved && state.saved.issues ? state.saved.issues : []).filter((i) => i.path.startsWith('settings.priorityGroups') || i.path.startsWith('settings.exclusiveWindows'));
    const knownOrgs = [...new Set([...(state.memberOrgs || []), ...d.settings.priorityGroups.flatMap((g) => g.organizations || [])])];
    const sameEvent = state.memberEventId === d.id;
    return html`<h2>★ Bevorzugte Gruppen</h2>
      <p class="muted">Mitglieder, Ehrengäste anderer Organisationen und alle anderen, die bevorzugt bestellen sollen. Jede Gruppe funktioniert gleich: Sie bestellt am Handy, auch wenn die Handybestellung für andere aus ist, bekommt eigene Nummern, steht an der Bar oben und ist dort markiert. Unterschiedlich ist nur, <strong>wie</strong> man sich ausweist und <strong>wann</strong> der Vorzug gilt.</p>
      <div class="banner banner-info small"><strong>Persönliche Codes:</strong> jede Person hat einen eigenen Link aus der Mitgliederliste (<button class="btn btn-sm btn-ghost" data-section-go="members">★ Mitgliederlisten</button>, gilt für alle Veranstaltungen, mit Import, Zusagen und Serienmail). Einzeln sperrbar, Höchstzahl pro Person.<br>
        <strong>Gruppenlink:</strong> ein Link bzw. QR-Code für alle, z. B. für eine BAG, die sich am Stand trifft. Keine Namensliste nötig, Höchstzahl pro Handy.</div>
      ${issues.length ? html`<ul class="issues">${issueItems(issues)}</ul>` : ''}
      ${d.settings.priorityGroups.map((g) => {
        const p = `settings.priorityGroups.#${g.id}`;
        const sv = saved.find((x) => x.id === g.id);
        const link = g.access === 'link' && sv && sv.code && sv.code === g.code && sv.access === 'link' ? groupLink(g.code) : '';
        const people = g.access === 'personal' ? groupPeople(g) : null;
        return html`<div class="list-item" id="grp-${g.id}">
          <div class="list-head"><h3>${g.name || 'Neue Gruppe'}</h3><span class="pill pill-muted">${g.access === 'link' ? 'Gruppenlink' : 'persönliche Codes'}</span><span class="pill pill-muted">${fmtWindow(g)}</span><span class="spacer"></span>${check(`${p}.active`, 'aktiv')}<button class="btn btn-sm btn-ghost" data-groupremove="${g.id}">Löschen</button></div>
          <div class="form-grid" style="margin-top:.75rem">
            ${f('Name der Gruppe', text(`${p}.name`, 'maxlength="80" placeholder="z. B. netzbegrünung-Mitglieder oder BAG Digitales und Medien"'))}
            ${f('Markierung', text(`${p}.label`, 'maxlength="24"'), 'An der Bar und am Handy, z. B. „Mitglied“ oder „Ehrengast“.')}
            ${f('Zugang', select(`${p}.access`, [{ value: 'personal', label: 'Persönliche Codes (Mitgliederliste)' }, { value: 'link', label: 'Ein Gruppenlink für alle' }], { empty: false, rerender: true }))}
            ${f('Nummernpräfix', text(`${p}.numberPrefix`, 'maxlength="2" style="width:5rem"'), `Normale Bestellungen: ${d.settings.orderPrefix || 'A'}-…`)}
          </div>
          ${g.access === 'personal' ? html`<div class="stack" style="margin-top:.75rem">
              <div class="f wide"><span>Personen aus diesen Organisationen</span>
                <div class="row" style="flex-wrap:wrap;gap:.25rem 1rem">${knownOrgs.length ? knownOrgs.map((o) => html`<label class="check"><input type="checkbox" data-grouporg="${g.id}" value="${o}" ${(g.organizations || []).includes(o) ? 'checked' : ''}> ${o}</label>`) : html`<span class="small muted">Noch keine Organisationen in der Mitgliederliste.</span>`}</div>
                <small>Nichts angehakt = alle Personen der Liste. ${people.total} Personen passen${sameEvent ? `, davon ${people.confirmed} mit Zusage` : ''}.</small></div>
              <div class="f wide">${check(`${p}.confirmedOnly`, 'Nur Personen mit Zusage zu dieser Veranstaltung')}<small>Zusagen trägst du unter „★ Mitgliederlisten“ ein oder importierst sie als CSV.</small></div>
            </div>` : link ? html`<div class="row" style="margin-top:.75rem;align-items:flex-start;gap:1rem">
              <img src="${CB.qrUrl(link)}" alt="QR-Code Gruppenlink" style="width:120px;height:120px;background:#fff;padding:4px;border-radius:8px">
              <div style="display:flex;flex-direction:column;gap:.4rem;min-width:0"><strong>Gruppenlink</strong><code style="word-break:break-all">${link}</code>
                <div class="row"><button class="btn btn-sm" data-copy="${link}">Link kopieren</button><button class="btn btn-sm btn-ghost" data-groupnewcode="${g.id}">Neuer Code</button></div>
                <small class="muted">„Neuer Code“ macht den alten Link nach dem Speichern ungültig. Für Links per E-Mail im Gästezugang die öffentliche Adresse eintragen.</small></div>
            </div>` : html`<p class="small muted">Link und QR-Code erscheinen nach dem Speichern.</p>`}
          <div class="form-grid" style="margin-top:.75rem">
            ${f('Wann gilt der Vorzug?', select(`${p}.window`, [{ value: 'event', label: 'Während der ganzen Veranstaltung' }, { value: 'time', label: 'Nur in einem Zeitfenster' }], { empty: false, rerender: true }), 'Außerhalb des Fensters bestellt man wie alle Gäste.')}
            ${g.window === 'time' ? html`${f('ab', dtl(`${p}.from`))}${f('bis', dtl(`${p}.until`))}
              <div class="f wide">${check(`${p}.exclusive`, 'In diesem Zeitfenster bestellen nur bevorzugte Gruppen')}<small>Andere Gäste sehen am iPad, am Handy und auf dem Monitor einen Hinweis. Die Theke kann weiter für alle bestellen.</small></div>` : ''}
            ${f('Drinks pro Bestellung', num(`${p}.drinksPerOrder`, 'min="1" max="4"'), '2 = man kann einen Gast zum Gespräch auf einen Drink einladen.')}
            ${f(g.access === 'link' ? 'Höchstzahl pro Handy' : 'Höchstzahl pro Person', num(`${p}.maxDrinksPerEvent`, 'min="1" placeholder="unbegrenzt"'), 'Für die ganze Veranstaltung. Leer = unbegrenzt, Stornos zählen nicht.')}
            <div class="f wide">${check(`${p}.allowWhenPaused`, 'Auch während einer Annahmepause bestellen')}</div>
            ${f('Begrüßung am Handy', area(`${p}.welcomeText`, 'rows="2" maxlength="300"'), '', true)}
          </div>
        </div>`;
      })}
      <p class="row" style="margin-top:1rem">
        <button class="btn btn-primary" data-act="add-group" data-access="personal">+ Gruppe mit persönlichen Codes</button>
        <button class="btn btn-primary" data-act="add-group" data-access="link">+ Gruppe mit Gruppenlink</button>
      </p>

      <h2 style="margin-top:2rem">Exklusive Zeitfenster</h2>
      <p class="muted">Zusätzlich zu den Zeitfenstern der Gruppen: In diesen Zeiten bestellen am iPad und am Handy nur bevorzugte Gruppen, deren Vorzug gerade gilt. Alle anderen sehen den Hinweis aus „Texte“, der Monitor kündigt das Fenster eine Stunde vorher an. Die Theke kann immer bestellen.</p>
      ${d.settings.exclusiveWindows.map((w) => {
        const p = `settings.exclusiveWindows.#${w.id}`;
        return html`<div class="list-item"><div class="form-grid">
          ${f('Nur bevorzugte Gruppen ab', dtl(`${p}.from`))}
          ${f('bis', dtl(`${p}.until`))}
          ${f('Notiz (nur intern)', text(`${p}.label`, 'maxlength="80" placeholder="z. B. Mitgliederstunde"'))}
          <div class="f"><span>&nbsp;</span><button class="btn btn-sm btn-ghost" data-windowremove="${w.id}">Löschen</button></div>
        </div></div>`;
      })}
      <p class="row" style="margin-top:1rem"><button class="btn" data-act="add-window">+ Exklusives Zeitfenster</button></p>`;
  }

  // -------------------------------------------------------------------------
  // Produktkatalog (veranstaltungsübergreifend, server/catalog.js). Vorlagen mit Kalkulation; jede
  // Veranstaltung hält Kopien mit Verweis (catalogId, catalogRev), keine Live-Verknüpfung.

  async function loadCatalog() {
    try { state.catalog = await api('/api/admin/catalog'); } catch (err) { CB.toast(err.message, 'error'); }
  }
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
  // Gleiche Rechnung wie costOf/calc in server/catalog.js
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
      ${cost.missing.length ? html`<p class="small" style="color:var(--danger);margin:.3rem 0 0">Ohne Einkaufspreis: ${cost.missing.join(', ')}. Preise im <button type="button" class="btn btn-sm btn-ghost" data-section-go="catalog">Produktkatalog</button> unter „Einkaufspreise der Zutaten“ eintragen.</p>` : ''}`;
  }
  const kindLabel = (k) => (KINDS.find((x) => x.id === k) || KINDS[0]).label;
  const productOf = (id) => (state.catalog ? state.catalog.products.find((p) => p.id === id) : null) || null;
  const templateChanged = (dr) => { const p = productOf(dr.catalogId); return !!(p && p.rev > (dr.catalogRev || 0)); };

  // Kalkulation im Artikel einer Veranstaltung
  function drinkCalc(dr) {
    const c = state.catalog || { ingredients: [], feePercent: 1.39 };
    const paid = feat().paid;
    const cost = costOf(dr, c.ingredients);
    const p = productOf(dr.catalogId);
    const args = { priceCents: paid ? dr.priceCents : null, vatRate: dr.vatRate, feePercent: c.feePercent };
    return calcPanel(cost, calcOf({ ...args, costCents: cost.costCents, targetCostPercent: p ? p.targetCostPercent : null }), args);
  }
  function drinkCalcBlock(dr) {
    return html`<div class="f wide"><span>Kalkulation (intern, nie für Gäste sichtbar)</span><small>Wareneinsatz aus den Rezeptzutaten mit ml und den Einkaufspreisen im Produktkatalog, oder aus dem Einkaufspreis je Stück.</small></div>
      ${f('Einkaufspreis je Stück in € (Zukaufware)', html`<input type="text" inputmode="decimal" data-centsbind="drinks.#${dr.id}.purchaseCents" value="${euroIn(dr.purchaseCents)}" placeholder="z. B. 0,80">`, 'Ersetzt die Rezeptkosten, z. B. für Brezeln oder Fanartikel.')}
      ${f('Verpackung und Sonstiges je Stück in €', html`<input type="text" inputmode="decimal" data-centsbind="drinks.#${dr.id}.extraCostCents" value="${euroIn(dr.extraCostCents)}" placeholder="z. B. 0,20">`, 'Becher, Strohhalm, Serviette, Garnitur.')}
      <div class="f wide" data-drinkcalc="${dr.id}">${drinkCalc(dr)}</div>`;
  }
  function refreshDrinkCalc(id) {
    const box = main.querySelector(`[data-drinkcalc="${id}"]`);
    const dr = state.draft && state.draft.drinks.find((x) => x.id === id);
    if (box && dr) box.innerHTML = String(drinkCalc(dr));
  }

  // Verbindung eines Artikels zum Katalog
  function drinkCatalogBlock(dr) {
    if (!dr.catalogId) {
      return html`<div class="f wide"><span>Produktkatalog</span>${check(`drinks.#${dr.id}.catalogSave`, 'Beim Speichern auch als Vorlage im Katalog anlegen')}
        <small>Dann steht der Artikel allen Veranstaltungen zur Verfügung. Gibt es schon eine Vorlage mit gleichem Namen, wird der Artikel mit ihr verknüpft.</small></div>`;
    }
    const p = productOf(dr.catalogId);
    const cmp = state.catalogCompare && state.catalogCompare.itemId === dr.id ? state.catalogCompare : null;
    return html`<div class="f wide"><span>Produktkatalog</span>
      <div class="row">📦 ${p ? html`Vorlage „${p.name}“${templateChanged(dr) ? html` <span class="pill pill-warn">Vorlage geändert</span>` : ''}` : html`Die Vorlage gibt es im Katalog nicht mehr.`}<span class="spacer"></span>
        ${p ? html`<button type="button" class="btn btn-sm" data-catalogcompare="${dr.id}">Mit Vorlage vergleichen</button>
        <button type="button" class="btn btn-sm" data-catalogpush="${dr.id}">Änderungen in die Vorlage übernehmen</button>` : ''}
        <button type="button" class="btn btn-sm btn-ghost" data-catalogunlink="${dr.id}">Verknüpfung lösen</button></div>
      ${cmp ? (cmp.diff.length
        ? html`<div class="banner banner-info small">Unterschiede zur Vorlage: ${cmp.diff.map((x) => x.label).join(', ')}. <button type="button" class="btn btn-sm" data-catalogapply="${dr.id}">Vorlage übernehmen</button></div>`
        : html`<p class="small muted" style="margin:.3rem 0">Artikel und Vorlage stimmen überein.</p>`) : ''}
      <small>Preis, Pfand, Verkäufer, Sponsoren, Station und Bestand gelten nur in dieser Veranstaltung und werden beim Abgleich nie überschrieben.</small></div>`;
  }

  // Leiste über der Artikelliste einer Veranstaltung
  function catalogBar(d) {
    const products = state.catalog ? state.catalog.products.filter((p) => !p.archived) : [];
    const unlinked = d.drinks.filter((x) => !x.catalogId && String(x.name || '').trim()).length;
    const pick = state.catalogPick;
    const inEvent = new Set(d.drinks.map((x) => x.catalogId).filter(Boolean));
    return html`<section class="card stack" style="margin-bottom:1rem"><div class="row"><h3 style="margin:0">📦 Produktkatalog</h3><span class="spacer"></span>
      ${products.length ? html`<button class="btn btn-sm ${pick ? '' : 'btn-primary'}" data-act="catalog-pick">${pick ? 'Auswahl schließen' : 'Aus Katalog hinzufügen'}</button>` : ''}
      ${unlinked ? html`<button class="btn btn-sm" data-act="catalog-import-event">${unlinked} ${unlinked === 1 ? 'Artikel' : 'Artikel'} ohne Vorlage in den Katalog übernehmen</button>` : ''}
      <button class="btn btn-sm btn-ghost" data-section-go="catalog">Katalog öffnen</button></div>
      ${!products.length ? html`<p class="small muted" style="margin:0">Noch keine Vorlagen. Neue Artikel kommen beim Speichern in den Katalog, wenn „Auch als Vorlage im Katalog anlegen“ angehakt ist.</p>` : ''}
      ${pick ? html`<div class="stack">${products.map((p) => html`<label class="check"><input type="checkbox" data-catalogpick="${p.id}" ${pick.has(p.id) ? 'checked' : ''}> <span><strong>${p.name}</strong> <small class="muted">${kindLabel(p.kind)}${p.priceCents ? ` · ${eur(p.priceCents)}` : ''}${p.categoryName ? ` · ${p.categoryName}` : ''}${inEvent.has(p.id) ? ' · schon in dieser Veranstaltung' : ''}</small></span></label>`)}
        <div class="row"><button class="btn btn-primary btn-sm" data-act="catalog-pick-apply" ${pick.size ? '' : 'disabled'}>${pick.size || ''} übernehmen</button><span class="small muted">Kommt ausgeblendet dazu; Preis, Pfand und Verkäufer sind Vorschläge der Vorlage.</span></div></div>` : ''}
    </section>`;
  }

  // Katalog-Seite
  function viewCatalog() {
    const c = state.catalog;
    if (!c) return html`<h2>📦 Produktkatalog</h2><p class="muted">Wird geladen …</p>`;
    const list = c.products.filter((p) => state.catalogShowArchived || !p.archived);
    const archived = c.products.filter((p) => p.archived).length;
    return html`<h2>📦 Produktkatalog</h2>
      <p class="muted">Vorlagen für alle Veranstaltungen, mit Kalkulation. In einer Veranstaltung unter „Drinks & Kategorien“ mit „Aus Katalog hinzufügen“ übernehmen. Die Veranstaltung bekommt eine Kopie; Änderungen hier wirken dort erst, wenn sie übernommen werden.</p>
      <section class="card stack">
        <div class="row"><h3 style="margin:0">Vorlagen (${c.products.length - archived})</h3><span class="spacer"></span>
          ${archived ? html`<label class="check"><input type="checkbox" id="catalogArchived" ${state.catalogShowArchived ? 'checked' : ''}> ${archived} archivierte zeigen</label>` : ''}
          <button class="btn btn-sm btn-primary" data-act="catalog-new">+ Neue Vorlage</button></div>
        ${state.catalogOpen === 'new' ? productForm(null) : ''}
        ${list.length ? list.map((p) => html`<div class="list-item">
          <div class="list-head"><h3>${p.name}</h3>${p.archived ? html`<span class="pill pill-muted">archiviert</span>` : ''}
            <span class="small muted">${kindLabel(p.kind)}${p.vatRate != null ? ` · ${p.vatRate} %` : ''}${p.priceCents ? ` · Vorschlag ${eur(p.priceCents)}` : ''} · Wareneinsatz ${eur(p.cost.costCents)}${p.calc.costPercent != null ? ` (${pct(p.calc.costPercent)})` : ''}${p.calc.marginCents != null ? ` · DB ${eur(p.calc.marginCents)}` : ''}${p.cost.missing.length ? ' · Zutatenpreis fehlt' : ''}</span>
            <span class="spacer"></span>
            <span class="small muted">${p.usedIn.length ? `in ${new Set(p.usedIn.map((u) => u.eventId)).size} Veranstaltung${new Set(p.usedIn.map((u) => u.eventId)).size === 1 ? '' : 'en'}` : 'nicht benutzt'}</span>
            <button class="btn btn-sm" data-catalogedit="${p.id}">${state.catalogOpen === p.id ? 'Zuklappen' : 'Bearbeiten'}</button></div>
          ${state.catalogOpen === p.id ? productForm(p) : ''}
        </div>`) : state.catalogOpen === 'new' ? '' : html`<p class="muted">Noch keine Vorlagen. Neue Vorlage anlegen oder in einer Veranstaltung die Artikel in den Katalog übernehmen.</p>`}
      </section>
      ${ingredientSection(c)}`;
  }

  function productForm(p) {
    const v = p || { kind: 'drink', vatRate: 19, recipe: { items: [] }, ingredients: [], allergenCodes: [] };
    const r = v.recipe || {};
    const sellers = [...new Set([state.draft, ...(state.events || [])].filter(Boolean).flatMap((e) => (e.organizations || []).map((o) => o.shortName || o.name)).filter(Boolean))];
    const cats = [...new Set([...(state.draft ? state.draft.categories.map((x) => x.name) : []), ...(state.catalog ? state.catalog.products.map((x) => x.categoryName) : [])].filter(Boolean))];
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
      <div class="row"><button class="btn btn-primary">Vorlage speichern</button><button type="button" class="btn btn-ghost" data-act="catalog-cancel">Abbrechen</button><span class="spacer"></span>
        ${p ? html`<button type="button" class="btn btn-sm" data-catalogarchive="${p.id}">${p.archived ? 'Wiederherstellen' : 'Archivieren'}</button>${p.usedIn.length ? '' : html`<button type="button" class="btn btn-sm btn-ghost" data-catalogdelete="${p.id}">Löschen</button>`}` : ''}</div>
      ${p && p.usedIn.length ? html`<p class="small muted">Benutzt in: ${[...new Set(p.usedIn.map((u) => u.eventName))].join(', ')}. Benutzte Vorlagen lassen sich nur archivieren.</p>` : ''}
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
      recipe: { glass: get('glass'), garnish: get('garnish'), amounts: items.length ? CBY.amountsText(items) : get('amounts'), steps: get('steps'), items },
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
      <p class="small muted" style="margin:0">Preis je Gebinde (z. B. 0,7-l-Flasche = 700 ml). Die Kalkulation verbindet Zutaten über den Namen mit den Rezeptzeilen der Vorlagen und Artikel.</p>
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

  // Klicks und Formulare des Katalogs. Gibt true zurück, wenn der Klick behandelt wurde.
  async function catalogClick(b) {
    const ds = b.dataset;
    const d = state.draft;
    const evBody = () => ({ organizations: d.organizations, categories: d.categories });
    if (ds.act === 'catalog-new') { state.catalogOpen = 'new'; render(); return true; }
    if (ds.act === 'catalog-cancel') { state.catalogOpen = null; render(); return true; }
    if (ds.catalogedit) { state.catalogOpen = state.catalogOpen === ds.catalogedit ? null : ds.catalogedit; render(); return true; }
    if (ds.act === 'catalog-add-ritem') { b.closest('form').querySelector('[data-ritems]').insertAdjacentHTML('beforeend', String(ritemRow())); return true; }
    if (ds.act === 'catalog-del-ritem') { const form = b.closest('form'); b.closest('tr').remove(); form.dispatchEvent(new Event('input', { bubbles: true })); return true; }
    if (ds.act === 'ingredient-add') { b.closest('form').querySelector('[data-ingrows]').insertAdjacentHTML('beforeend', String(ingRow())); return true; }
    if (ds.act === 'ingredient-remove') { b.closest('tr').remove(); return true; }
    if (ds.act === 'ingredient-missing') {
      const body = b.closest('form').querySelector('[data-ingrows]');
      for (const name of ds.names.split('\n')) body.insertAdjacentHTML('beforeend', String(ingRow({ name })));
      b.remove();
      return true;
    }
    if (ds.catalogarchive) {
      const p = productOf(ds.catalogarchive);
      await api(`/api/admin/catalog/products/${p.id}`, { method: 'PUT', body: { rev: p.rev, product: { archived: !p.archived } } });
      await loadCatalog(); render(); CB.toast(p.archived ? 'Vorlage wiederhergestellt.' : 'Vorlage archiviert.', 'ok'); return true;
    }
    if (ds.catalogdelete) {
      const p = productOf(ds.catalogdelete);
      if (!window.confirm(`Vorlage „${p.name}“ endgültig löschen?`)) return true;
      await api(`/api/admin/catalog/products/${p.id}`, { method: 'DELETE' });
      state.catalogOpen = null; await loadCatalog(); render(); CB.toast('Vorlage gelöscht.', 'ok'); return true;
    }
    if (ds.act === 'catalog-pick') { state.catalogPick = state.catalogPick ? null : new Set(); render(); return true; }
    if (ds.act === 'catalog-pick-apply') {
      const r = await api('/api/admin/catalog/to-items', { method: 'POST', body: { productIds: [...state.catalogPick], ...evBody() } });
      d.categories.push(...r.categories);
      d.drinks.push(...r.items);
      state.catalogPick = null;
      changed({ rerender: true });
      CB.toast(`${r.items.length} Artikel übernommen (ausgeblendet). Bitte prüfen und speichern.`, 'ok', 6000);
      return true;
    }
    if (ds.act === 'catalog-import-event') {
      if (state.dirty) { CB.toast('Bitte zuerst speichern oder verwerfen.', 'error'); return true; }
      const r = await api(`/api/admin/events/${d.id}/catalog-import`, { method: 'POST', body: {} });
      state.saved = r.event; state.draft = clone(r.event);
      await loadCatalog(); render();
      CB.toast(`${r.created} neue Vorlagen${r.linked ? `, ${r.linked} mit gleichnamigen verknüpft` : ''}.`, 'ok', 6000);
      return true;
    }
    if (ds.catalogcompare) {
      const dr = d.drinks.find((x) => x.id === ds.catalogcompare);
      const r = await api('/api/admin/catalog/compare', { method: 'POST', body: { item: dr } });
      state.catalogCompare = { itemId: dr.id, diff: r.diff, applied: r.applied };
      render(); return true;
    }
    if (ds.catalogapply) {
      const i = d.drinks.findIndex((x) => x.id === ds.catalogapply);
      if (i >= 0 && state.catalogCompare && state.catalogCompare.itemId === ds.catalogapply) { d.drinks[i] = state.catalogCompare.applied; state.catalogCompare = null; changed({ rerender: true }); CB.toast('Vorlage übernommen. Bitte speichern.', 'ok'); }
      return true;
    }
    if (ds.catalogpush) {
      const dr = d.drinks.find((x) => x.id === ds.catalogpush);
      const r = await api('/api/admin/catalog/from-item', { method: 'POST', body: { item: dr, ...evBody() } });
      dr.catalogRev = r.product.rev;
      state.catalogCompare = null;
      await loadCatalog(); changed({ rerender: true });
      CB.toast('Vorlage aktualisiert. Andere Veranstaltungen sehen „Vorlage geändert“. Bitte diese Veranstaltung speichern.', 'ok', 7000);
      return true;
    }
    if (ds.catalogunlink) {
      const dr = d.drinks.find((x) => x.id === ds.catalogunlink);
      dr.catalogId = null; dr.catalogRev = null; dr.catalogSave = false;
      changed({ rerender: true }); return true;
    }
    return false;
  }

  async function catalogSubmit(form) {
    if (form.dataset.productform) {
      const { product, bad } = readProductForm(form);
      if (bad.length) { CB.toast('Bitte Beträge in Euro angeben, z. B. 3,50.', 'error'); return true; }
      const id = form.dataset.productform;
      if (id === 'new') await api('/api/admin/catalog/products', { method: 'POST', body: { product } });
      else await api(`/api/admin/catalog/products/${id}`, { method: 'PUT', body: { rev: Number(form.dataset.rev), product } });
      state.catalogOpen = null; await loadCatalog(); render(); CB.toast('Vorlage gespeichert.', 'ok');
      return true;
    }
    if (form.id === 'ingredientForm') {
      const fd = new FormData(form);
      const ids = fd.getAll('i_id'); const packs = fd.getAll('i_pack'); const prices = fd.getAll('i_price');
      const ingredients = fd.getAll('i_name').map((name, i) => ({ id: ids[i] || undefined, name: String(name).trim(), packSizeMl: Number(packs[i]) || null, packPriceCents: parseEuro(prices[i]) })).filter((x) => x.name);
      if (ingredients.some((x) => x.packPriceCents === undefined)) { CB.toast('Bitte Preise in Euro angeben, z. B. 14,00.', 'error'); return true; }
      state.catalog = await api('/api/admin/catalog/ingredients', { method: 'PUT', body: { ingredients, feePercent: fd.get('feePercent') } });
      render(); CB.toast('Zutatenpreise gespeichert.', 'ok');
      return true;
    }
    return false;
  }

  // -------------------------------------------------------------------------
  // Mitglieder (veranstaltungsübergreifend)

  async function loadMembers() {
    if (!state.memberEventId) state.memberEventId = state.selectedId || state.activeEventId || null;
    const data = await api(`/api/admin/members${state.memberEventId ? `?eventId=${encodeURIComponent(state.memberEventId)}` : ''}`);
    state.members = data.members;
    state.memberOrgs = data.organizations || [];
    if (!state.network) { try { await loadNetwork(); } catch { /* egal */ } }
  }

  function memberBaseOptions() {
    const opts = [];
    const add = (value, label) => { if (value && !opts.some((o) => o.value === value)) opts.push({ value, label }); };
    const evs = [state.draft, ...(state.events || [])].filter(Boolean);
    for (const e of evs) {
      const ga = (e.settings && e.settings.guestAccess) || {};
      add(ga.publicUrl, `${ga.publicUrl} (öffentlich, empfohlen für Einladungen)`);
      add(ga.localUrl, `${ga.localUrl} (nur im Stand-WLAN)`);
    }
    if (state.network) for (const a of state.network.addresses) add(`${a.url}/m`, `${a.url}/m (dieser Rechner)`);
    return opts;
  }

  function memberLink(code) {
    const base = state.memberBase || (memberBaseOptions()[0] || {}).value || `${location.origin}/m`;
    return `${base}${base.includes('?') ? '&' : '?'}mitglied=${encodeURIComponent(code)}`;
  }

  function memberCsvUrl(onlyConfirmed) {
    const q = new URLSearchParams({ base: state.memberBase || '' });
    if (state.memberOrgFilter) q.set('org', state.memberOrgFilter);
    if (state.memberEventId) q.set('eventId', state.memberEventId);
    if (onlyConfirmed) q.set('only', 'confirmed');
    return `/api/admin/members.csv?${q}`;
  }

  function viewMemberImport() {
    const imp = state.memberImport;
    const p = imp.preview;
    if (!p) return html`<p class="muted">Prüfe ${imp.fileName} …</p>`;
    return html`<div class="banner banner-info stack" id="memberImportBox">
      <strong>Import „${imp.fileName}“: Vorschau</strong>
      <div>Organisation für Zeilen ohne eigene Angabe: <strong>${state.memberOrg || '– keine –'}</strong> (oben änderbar)</div>
      <div>${p.created} neu · ${p.updated} geändert · ${p.unchanged} unverändert${p.rsvpSet ? ` · ${p.rsvpSet} Zusagen gesetzt` : ''}</div>
      ${p.problems.length ? html`<ul style="margin:0;padding-left:1.2rem;font-weight:400">${p.problems.slice(0, 20).map((x) => html`<li>Zeile ${x.line}: ${x.message}</li>`)}${p.problems.length > 20 ? html`<li>… und ${p.problems.length - 20} weitere</li>` : ''}</ul>` : ''}
      <div class="row"><button class="btn btn-primary btn-sm" data-act="member-import-apply" ${p.created + p.updated === 0 ? 'disabled' : ''}>Übernehmen</button><button class="btn btn-sm" data-act="member-import-cancel">Abbrechen</button></div>
      <p class="small" style="margin:0;font-weight:400">Abgleich zuerst über den Code, dann über die Mitgliedsnummer, sonst wird ein neues Mitglied angelegt. Spalten: Name (oder Vorname + Nachname), Organisation, Mitgliedsnummer, Notiz, Code, Aktiv, Zusage (ja/nein/eingeladen). Ohne Spalte „Organisation“ gilt die oben gewählte (${state.memberOrg || 'keine gewählt'}). Die Zusage gilt für die oben gewählte Veranstaltung.</p>
    </div>`;
  }

  function viewMemberMailHelp() {
    const evName = ((state.events || []).find((e) => e.id === state.memberEventId) || {}).name || 'unserer Veranstaltung';
    const invite = `Betreff: Einladung: Drinks am Stand bei ${evName}

Hallo {Vorname},

wir sind bei ${evName} mit einem Stand dabei und laden dich herzlich ein! Als Mitglied bekommst du dort einen besonderen Service: Du bestellst deinen Drink bequem am Handy und musst dich nicht anstellen.

Kommst du vorbei? Sag uns bitte bis [Datum] Bescheid: [Link zu eurem Zusage-Formular]

Viele Grüße`;
    const link = `Betreff: Dein persönlicher Bestelllink für ${evName}

Hallo {Vorname},

schön, dass du dabei bist! Mit deinem persönlichen Link bestellst du am Stand deinen Drink am Handy und wir bereiten ihn bevorzugt zu:

{Persönlicher Link}

Falls der Link nicht direkt öffnet: Am Stand die Bestellseite aufrufen, „Mitglied? Code eingeben“ antippen und deinen Code {Code} eingeben.

Bitte beachte: Der Link ist persönlich und nicht übertragbar. Gib ihn bitte nicht weiter. Bei Missbrauch können wir ihn sperren. Wenn du jemanden zum Gespräch mitbringst, kannst du für deinen Gast einen Drink mitbestellen.

Bis bald am Stand!`;
    return html`<section class="card stack"><h3 style="margin:0">Einladung und Link-Mail</h3>
      <ol class="small" style="margin:0;padding-left:1.2rem">
        <li>Mitglieder importieren (CSV aus eurer Mitgliederverwaltung, mit Mitgliedsnummer).</li>
        <li>Einladung mit eurem Mail-Tool verschicken, Zusagen dort sammeln.</li>
        <li>Zusagen als CSV mit Spalte „Zusage“ importieren (oder hier in der Liste setzen).</li>
        <li>„Nur Zusagen mit Links“ exportieren und als Serienmail mit der Vorlage unten verschicken. Platzhalter = Spaltennamen der CSV.</li>
      </ol>
      <p class="small muted" style="margin:0">Für Links, die per E-Mail rausgehen, oben die öffentliche HTTPS-Adresse wählen. Die App speichert keine E-Mail-Adressen; der Abgleich mit eurem Mail-Tool läuft über die Mitgliedsnummer.</p>
      <details><summary>Vorlage Einladung</summary><textarea readonly rows="11" style="width:100%">${invite}</textarea><button class="btn btn-sm" data-copy="${invite}">Kopieren</button></details>
      <details><summary>Vorlage Link-Mail (mit Hinweis „nicht übertragbar“)</summary><textarea readonly rows="14" style="width:100%">${link}</textarea><button class="btn btn-sm" data-copy="${link}">Kopieren</button></details>
    </section>`;
  }

  function viewMembers() {
    const list = state.members || [];
    const q = state.memberFilter.trim().toLowerCase();
    const byOrg = state.memberOrgFilter ? list.filter((m) => (m.organization || '').toLowerCase() === state.memberOrgFilter.toLowerCase()) : list;
    const shown = q ? byOrg.filter((m) => `${m.name} ${m.organization || ''} ${m.externalId || ''} ${m.note || ''} ${m.code}`.toLowerCase().includes(q)) : byOrg;
    const orgSuggestions = [...new Set([...state.memberOrgs, ...(state.events || []).flatMap(() => []), ...((state.draft && state.draft.organizations) || []).map((o) => o.name)].filter(Boolean))];
    const bases = memberBaseOptions();
    if (!state.memberBase && bases[0]) state.memberBase = bases[0].value;
    const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString('de-DE') : '–');
    return html`<h2>★ Mitglieder</h2>
      <p class="muted">Jedes Mitglied bekommt einen persönlichen Code und Link. Wer den Link am Handy öffnet, bestellt als Mitglied: eigene Nummer, an der Bar oben und markiert. Gilt bei allen Veranstaltungen, bei denen die Mitgliederbestellung eingeschaltet ist (Gästezugang & QR-Codes). Ein gesperrter Code oder ein neuer Code wirkt sofort.</p>
      <datalist id="memberOrgList">${orgSuggestions.map((o) => html`<option value="${o}">`)}</datalist>
      <section class="card stack"><h3 style="margin:0">Mitglieder anlegen oder importieren</h3>
        <label class="f wide"><span>Organisation</span><input type="text" id="memberOrg" list="memberOrgList" value="${state.memberOrg}" maxlength="80" placeholder="z. B. netzbegrünung e.V.">
          <small>Gilt für neu angelegte Mitglieder und für Import-Zeilen ohne eigene Spalte „Organisation“. Mitgliedsnummern sind nur innerhalb einer Organisation eindeutig.</small></label>
        <form id="memberAdd" class="stack">
          <label class="f wide"><span>Namen, eine Zeile pro Mitglied</span><textarea name="names" rows="4" placeholder="Anna Beispiel&#10;Ben Muster"></textarea><small>Der Vorname wird als Rufname vorgeschlagen. Weitere Daten (E-Mail usw.) speichert die App bewusst nicht.</small></label>
          <div><button class="btn btn-primary">Anlegen und Codes erzeugen</button></div>
        </form></section>
      <section class="card stack">
        <div class="row" style="flex-wrap:wrap">
          <h3 style="margin:0">${list.length} Mitglieder</h3><span class="spacer"></span>
          <input type="search" id="memberFilter" placeholder="Suchen …" value="${state.memberFilter}" style="padding:.45rem .7rem;border:1px solid #cfd6cf;border-radius:10px">
        </div>
        <label class="f wide"><span>Adresse für die persönlichen Links</span>
          <select id="memberBase">${bases.map((o) => html`<option value="${o.value}" ${o.value === state.memberBase ? 'selected' : ''}>${o.label}</option>`)}${bases.length ? '' : html`<option value="">${location.origin}/m</option>`}</select>
          <small>Für Einladungen per E-Mail die öffentliche HTTPS-Adresse wählen (Gästezugang, Variante B). Die WLAN-Adresse funktioniert nur am Stand.</small></label>
        <label class="f wide"><span>Zusagen gelten für die Veranstaltung</span>
          <select id="memberEvent">${(state.events || []).map((e) => html`<option value="${e.id}" ${e.id === state.memberEventId ? 'selected' : ''}>${e.name}</option>`)}</select></label>
        <div class="row" style="flex-wrap:wrap">
          <a class="btn btn-sm" href="${memberCsvUrl(false)}">Alle Mitglieder als CSV</a>
          <a class="btn btn-sm btn-primary" href="${memberCsvUrl(true)}">Nur Zusagen mit Links (für die Link-Mail)</a>
          <select id="memberOrgFilter"><option value="">Alle Organisationen</option>${state.memberOrgs.map((o) => html`<option value="${o}" ${o === state.memberOrgFilter ? 'selected' : ''}>${o}</option>`)}</select>
          <label class="btn btn-sm">CSV importieren …<input type="file" accept=".csv,text/csv,text/plain" id="memberImportFile" class="hidden"></label>
          <span class="small muted">${list.filter((m) => m.eventRsvp === 'confirmed').length} Zusagen</span>
        </div>
        ${state.memberImport ? viewMemberImport() : ''}
        ${shown.length ? html`<table class="t members-table"><thead><tr><th>Name</th><th>Code</th><th>Zusage</th><th>Status</th><th>Drinks</th><th></th></tr></thead><tbody>
          ${shown.map((m) => html`<tr class="${m.active ? '' : 'muted'}">
            <td><input type="text" value="${m.name}" data-membername="${m.id}" maxlength="80" style="min-width:10rem"><div class="small muted">${m.organization ? html`<strong>${m.organization}</strong> · ` : html`<span class="pill pill-warn">ohne Organisation</span> `}${m.externalId ? `Nr. ${m.externalId} · ` : ''}seit ${fmtDate(m.createdAt)}</div></td>
            <td><code>${m.code}</code></td>
            <td><select data-memberrsvp="${m.id}" class="${m.eventRsvp ? `rsvp-${m.eventRsvp}` : ''}">${[['', '–'], ['invited', 'eingeladen'], ['confirmed', 'zugesagt'], ['declined', 'abgesagt']].map(([v, l]) => html`<option value="${v}" ${m.eventRsvp === v ? 'selected' : ''}>${l}</option>`)}</select></td>
            <td>${m.active ? html`<span class="pill">aktiv</span>` : html`<span class="pill pill-danger">gesperrt</span>`}</td>
            <td>${m.drinkCount}${m.lastOrderAt ? html`<div class="small muted">zuletzt ${fmtDate(m.lastOrderAt)}</div>` : ''}</td>
            <td class="row" style="flex-wrap:wrap;gap:.3rem">
              <button class="btn btn-sm" data-memberqr="${m.id}">Link & QR</button>
              <button class="btn btn-sm" data-memberactive="${m.id}" data-value="${m.active ? '0' : '1'}">${m.active ? 'Sperren' : 'Entsperren'}</button>
              <button class="btn btn-sm btn-ghost" data-membercode="${m.id}">Neuer Code</button>
              <button class="btn btn-sm btn-ghost" data-memberdelete="${m.id}">Löschen</button>
            </td></tr>`)}
        </tbody></table>` : html`<p class="empty">${list.length ? 'Keine Treffer.' : 'Noch keine Mitglieder angelegt.'}</p>`}
      </section>
      ${viewMemberMailHelp()}
      ${state.memberQr ? (() => {
        const m = list.find((x) => x.id === state.memberQr);
        if (!m) return '';
        const link = memberLink(m.code);
        return html`<div class="sheet-backdrop" data-act="member-qr-close"><div class="sheet stack member-card" role="dialog" aria-modal="true" style="text-align:center">
          <h2 style="margin:0">★ ${m.name}</h2>
          <img class="qr" src="${CB.qrUrl(link)}" alt="QR-Code mit persönlichem Mitgliederlink" style="width:240px;height:240px;margin:0 auto">
          <p class="small" style="word-break:break-all"><code>${link}</code></p>
          <p class="small muted">Code zum Eintippen: <strong>${m.code}</strong>. Bitte nur an dieses Mitglied weitergeben.</p>
          <div class="sheet-actions"><button class="btn" data-act="member-qr-close">Schließen</button><button class="btn" data-copy="${link}">Link kopieren</button><button class="btn btn-primary" data-act="member-print">Drucken</button></div>
        </div></div>`;
      })() : ''}`;
  }

  const MONITOR_DEFAULTS = { title: '', headerImageUrl: '', headerImageHeight: 14, footerText: '', footerImageUrl: '', bgColor: '#0f1512', textColor: '#ffffff', readyColor: '#1b8a3c', highlightColor: '#f2b705', prepLabel: 'In Zubereitung', readyLabel: 'Abholbereit', showClock: true, showPrep: true };

  function color(path, label) {
    const v = getPath(state.draft, path) || '#000000';
    return html`<label class="f"><span>${label}</span><span class="color-row"><input type="color" data-bind="${path}" value="${v}"><input type="text" data-bind="${path}" value="${v}" pattern="#[0-9a-fA-F]{6}" style="width:7rem"></span></label>`;
  }

  function viewMonitor() {
    const d = state.draft;
    d.settings.monitor = { ...MONITOR_DEFAULTS, ...(d.settings.monitor || {}) };
    return html`<h2>Abholmonitor gestalten</h2>
      <p class="muted">Gilt für diese Veranstaltung und wird beim Duplizieren übernommen. Die Vorschau zeigt Änderungen sofort, auf dem echten Monitor erscheinen sie nach dem Speichern.</p>
      <section class="card stack"><h3 style="margin:0">Kopfbereich</h3>
        <div class="form-grid">
          ${f('Headergrafik (Banner oder Logos)', media('settings.monitor.headerImageUrl', 'image/*'), 'Breites Bild, z. B. 1920 × 250 px. PNG mit transparentem Hintergrund passt zu jeder Farbe.', true)}
          ${f('Höhe der Headergrafik (% der Bildschirmhöhe)', num('settings.monitor.headerImageHeight', 'min="5" max="40"'))}
          ${f('Überschrift', text('settings.monitor.title', `placeholder="${esc(d.name)} · Abholung"`), 'Leer = Name der Veranstaltung.')}
          <div class="f"><span>Anzeige</span>${check('settings.monitor.showClock', 'Uhrzeit zeigen')}${check('settings.monitor.showPrep', 'Spalte „In Zubereitung“ zeigen')}${check('settings.monitorShowNames', 'Rufnamen zeigen (Standard: aus)')}</div>
          ${f('Überschrift linke Spalte', text('settings.monitor.prepLabel'))}
          ${f('Überschrift rechte Spalte', text('settings.monitor.readyLabel'))}
        </div></section>
      <section class="card stack"><h3 style="margin:0">Farben</h3>
        <div class="form-grid">
          ${color('settings.monitor.bgColor', 'Hintergrund')}
          ${color('settings.monitor.textColor', 'Schrift')}
          ${color('settings.monitor.readyColor', 'Abholbereit (Nummernfelder)')}
          ${color('settings.monitor.highlightColor', 'Hervorhebung neuer Nummern und Pause')}
        </div>
        <div class="row"><button class="btn btn-sm" data-act="monitor-reset-colors">Standardfarben</button><span class="small muted">Die Schrift auf den grünen Feldern wählt sich automatisch hell oder dunkel.</span></div>
      </section>
      <section class="card stack"><h3 style="margin:0">Fußzeile</h3>
        <div class="form-grid">
          ${f('Text', area('settings.monitor.footerText', 'rows="2"'), 'Leer = „Gastgeber: … · Deine Nummer steht auf deiner Bestellbestätigung.“', true)}
          ${f('Grafik in der Fußzeile (z. B. Logoleiste)', media('settings.monitor.footerImageUrl', 'image/*'), '', true)}
        </div></section>
      <section class="card stack"><div class="row"><h3 style="margin:0">Vorschau (16:9)</h3><span class="spacer"></span><a class="btn btn-sm" href="/monitor?eventId=${d.id}&demo=1" target="_blank">In neuem Fenster</a></div>
        <div class="monitor-frame" style="width:${1920 * 0.42 + 20}px;height:${1080 * 0.42 + 20}px"><iframe id="monitorPreview" title="Monitor-Vorschau" src="/monitor?eventId=${d.id}&demo=1" style="width:1920px;height:1080px;transform:scale(.42);transform-origin:0 0"></iframe></div>
      </section>`;
  }

  function pushMonitorPreview() {
    const fr = document.getElementById('monitorPreview');
    if (fr && fr.contentWindow) fr.contentWindow.postMessage({ type: 'cb-monitor-preview', monitor: { ...state.draft.settings.monitor } }, location.origin);
  }

  // Cocktailmaschine und Zutatenbestand (Grundentscheidung „Cocktailmaschine“)
  function viewMachine() {
    const d = state.draft;
    const m = d.settings.machine = { mode: 'off', url: '', autoReady: true, requireGlass: true, swapWarnDrinks: 3, lowWarnDrinks: 10, allowVirgin: true, leaderboard: false, leaderboardHours: 24, paymentAt: 'app', ...(d.settings.machine || {}) };
    m.sizes = m.sizes && m.sizes.length ? m.sizes : [{ id: 'normal', label: 'Normal', volumeMl: 0 }];
    m.strengths = m.strengths && m.strengths.length ? m.strengths : [{ id: 'normal', label: 'Normal', factor: 1 }];
    const stock = state.stock || (state.saved && state.saved.ingredientStock) || [];
    const blocked = state.stockBlocked || (state.saved && state.saved.stockBlocked) || [];
    const recipeNames = new Set(d.drinks.flatMap((dr) => ((dr.recipe && dr.recipe.items) || []).map((x) => String(x.name || '').trim().toLowerCase())).filter(Boolean));
    const missing = [...recipeNames].filter((n) => !stock.some((s) => s.name.toLowerCase() === n));
    const modeHelp = {
      off: 'Die Bar mixt von Hand. Größen, Stärken, Bestand und Rangliste funktionieren trotzdem.',
      simulator: 'Eine nachgebaute Maschine im Server mixt jeden Auftrag in wenigen Sekunden. Zum Ausprobieren der Abläufe ohne echte Maschine; an der Bar lassen sich Glas und Ausfall simulieren.',
      addon: 'Ein kleines Addon auf der CocktailBerry-Maschine holt Aufträge hier ab und meldet den Fortschritt. Die Maschine braucht dafür den Schlüssel MACHINE_TOKEN (siehe docs/MASCHINE.md).',
      api: 'Die App spricht die CocktailBerry-API direkt an. Noch nicht mit einer echten Maschine geprüft, siehe docs/MASCHINE.md.',
    };
    const choiceRow = (kind, x) => html`<span class="org-chip"><input type="text" data-bind="settings.machine.${kind}.#${x.id}.label" value="${x.label}" style="border:0;width:7rem;font-weight:600" aria-label="Bezeichnung">
      ${kind === 'sizes' ? html`<input type="number" data-bind="settings.machine.sizes.#${x.id}.volumeMl" data-type="number" value="${x.volumeMl || 0}" min="0" max="1000" style="width:5rem" aria-label="Menge in ml"> ml` : html`× <input type="number" data-bind="settings.machine.strengths.#${x.id}.factor" data-type="number" value="${x.factor}" min="0" max="3" step="0.25" style="width:4.5rem" aria-label="Alkoholfaktor">`}
      ${m[kind].length > 1 ? html`<button class="btn btn-sm btn-ghost" data-choiceremove="${kind}:${x.id}" aria-label="Entfernen">✕</button>` : ''}</span>`;
    const stockRow = (s) => html`<tr>
      <td><strong>${s.name}</strong></td>
      <td><select data-stock="${s.name}" data-field="unit"><option value="ml" ${s.unit === 'ml' ? 'selected' : ''}>Flaschen (ml)</option><option value="portion" ${s.unit === 'portion' ? 'selected' : ''}>Portionen</option></select></td>
      <td>${s.unit === 'ml' ? html`<input type="number" data-stock="${s.name}" data-field="bottleMl" value="${s.bottleMl}" min="0" style="width:5.5rem"> ml` : '–'}</td>
      <td><input type="number" data-stock="${s.name}" data-field="fullBottles" value="${s.fullBottles}" min="0" style="width:4.5rem"></td>
      <td><input type="number" data-stock="${s.name}" data-field="openMl" value="${s.openMl}" min="0" style="width:5.5rem"> ${s.unit === 'ml' ? 'ml' : ''}</td>
      <td>${s.unit === 'ml' ? html`<label class="check"><input type="checkbox" data-stock="${s.name}" data-field="inMachine" ${s.inMachine ? 'checked' : ''}> ja</label>${s.inMachine ? html` <input type="number" data-stock="${s.name}" data-field="machineMl" value="${s.machineMl}" min="0" style="width:5.5rem"> ml` : ''}` : '–'}</td>
      <td><button class="btn btn-sm btn-ghost" data-stockremove="${s.name}" aria-label="Zutat entfernen">✕</button></td></tr>`;
    return html`<h2>Maschine & Zutaten</h2>
      <section class="card stack"><h3 style="margin:0">Cocktailmaschine</h3>
        <div class="form-grid">
          ${f('Anbindung', select('settings.machine.mode', [
            { value: 'off', label: 'Keine Maschine (von Hand)' },
            { value: 'simulator', label: 'Nachgebaute Maschine (zum Testen)' },
            { value: 'addon', label: 'CocktailBerry-Addon holt Aufträge ab' },
            { value: 'api', label: 'App spricht CocktailBerry direkt an' },
          ], { empty: false, rerender: true }), modeHelp[m.mode] || '', true)}
          ${m.mode === 'api' ? f('Adresse der Maschine', text('settings.machine.url', 'placeholder="http://cocktailberry.local"'), 'Passwort der Maschine als Umgebungsvariable COCKTAILBERRY_PASSWORD, nicht hier.') : ''}
          ${m.mode === 'addon' ? html`<p class="small ${state.saved && state.saved.machineTokenSet ? 'muted' : ''}" style="margin:0">${state.saved && state.saved.machineTokenSet ? 'Maschinen-Schlüssel ist eingerichtet.' : html`<strong>Maschinen-Schlüssel fehlt:</strong> Server mit MACHINE_TOKEN=… starten.`}</p>` : ''}
          <div class="f wide">${check('settings.machine.autoReady', 'Bestellung automatisch „abholbereit“, sobald die Maschine fertig meldet')}
            ${check('settings.machine.requireGlass', 'Nur auslösen, wenn die Maschine ein Glas erkennt (Glaserkennung/Waage an der Maschine)')}</div>
        </div>
      </section>
      <section class="card stack"><h3 style="margin:0">Auswahl für Gäste</h3>
        <p class="small muted" style="margin:0">Gilt für Drinks mit Zutaten und Mengen. Menge 0 = wie im Rezept. Der Alkoholfaktor wirkt nur auf alkoholische Zutaten, danach wird auf die Menge aufgefüllt. Mit nur einem Eintrag erscheint keine Auswahl.</p>
        <div class="f wide"><span>Größen</span><div class="row" style="flex-wrap:wrap">${m.sizes.map((x) => choiceRow('sizes', x))}<button class="btn btn-sm" data-act="add-size">+ Größe</button></div></div>
        <div class="f wide"><span>Stärken</span><div class="row" style="flex-wrap:wrap">${m.strengths.map((x) => choiceRow('strengths', x))}<button class="btn btn-sm" data-act="add-strength">+ Stärke</button></div></div>
        ${check('settings.machine.allowVirgin', 'Gäste dürfen „ohne Alkohol“ wählen (nur bei Drinks, die auch alkoholfreie Zutaten haben)')}
      </section>
      <section class="card stack"><h3 style="margin:0">Zutatenbestand</h3>
        <p class="small muted" style="margin:0">Verfügbar ist ein Drink, solange der <strong>Gesamtbestand</strong> reicht: volle Flaschen im Lager, angebrochene an der Bar und die Flasche in der Maschine. Jede Bestellung bucht ab, ein Storno gibt zurück. Änderungen hier gelten sofort. Während der Messe trägt die Bar Flaschenwechsel und Nachschub selbst ein.</p>
        ${stock.length ? html`<div style="overflow-x:auto"><table class="table stock-table"><thead><tr><th>Zutat</th><th>Einheit</th><th>Flasche</th><th>Volle Flaschen</th><th>Angebrochen bzw. Portionen</th><th>In der Maschine</th><th></th></tr></thead><tbody>${stock.map(stockRow)}</tbody></table></div>` : html`<p class="muted" style="margin:0">Noch kein Bestand. Ohne Einträge sind alle Drinks unbegrenzt verfügbar.</p>`}
        ${blocked.length ? html`<div class="banner banner-warn" style="margin:0"><strong>Gerade nicht bestellbar, weil der Bestand nicht reicht:</strong> ${blocked.map((b) => `${b.name} (${b.missing.join(', ')})`).join('; ')}. Mengen eintragen oder die Zutat entfernen.</div>` : ''}
        <div class="row">${missing.length ? html`<button class="btn" data-act="stock-add-missing">Zutaten aus Rezepten übernehmen (${missing.length})</button>` : html`<span class="small muted">Alle Zutaten aus den Rezepten sind erfasst.</span>`}</div>
        <div class="form-grid">
          ${f('Hinweis „Flasche wechseln“ ab', num('settings.machine.swapWarnDrinks', 'min="0" max="100"'), 'Drinks, für die die Flasche in der Maschine noch reicht.')}
          ${f('Hinweis „wird knapp“ ab', num('settings.machine.lowWarnDrinks', 'min="0" max="1000"'), 'Drinks, für die der Gesamtbestand noch reicht.')}
        </div>
      </section>
      <section class="card stack"><h3 style="margin:0">Rangliste und Bezahlung</h3>
        ${check('settings.machine.leaderboard', 'Rangliste der Sponsoren auf dem Abholmonitor (wessen Drinks gehen am besten?)')}
        ${m.leaderboard ? html`<div class="form-grid">${f('Zeitraum in Stunden (0 = ganze Veranstaltung)', num('settings.machine.leaderboardHours', 'min="0" max="336"'))}</div>` : ''}
        ${f('Wer kassiert?', select('settings.machine.paymentAt', [
          { value: 'app', label: 'Nur die Bestell-App (Bezahlung an der Maschine ausschalten)' },
          { value: 'machine', label: 'Nur die Maschine (Bezahlung in der App bleibt aus)' },
        ], { empty: false }), 'CocktailBerry kann selbst kassieren (NFC-Guthaben, SumUp). Damit niemand doppelt zahlt, darf nur eine Stelle kassieren. Die Prüfung vor dem Öffnen meldet einen Widerspruch.', true)}
      </section>`;
  }

  // SumUp-Kartenterminals: Konten (nur aus der Umgebung), gekoppelte Terminals, Kopplung
  function viewTerminals() {
    const d = state.draft;
    const info = (state.sumupInfo && state.sumupInfo.eventId === d.id ? state.sumupInfo : null) || (state.saved && state.saved.sumup) || { sellers: [], configured: false };
    const live = (state.sumupInfo && state.sumupInfo.readers) || [];
    const readers = d.settings.payment.readers || [];
    const orgOpts = d.organizations.map((o) => ({ value: o.id, label: o.name }));
    const stationOpts = (d.settings.stations || []).map((st) => ({ value: st.id, label: st.name }));
    const sellers = info.sellers.filter((x) => x.sells);
    const pf = state.pairForm || {};
    return html`<section class="card stack" style="margin-top:1.5rem"><h3 style="margin:0">Kartenterminals (SumUp Solo)</h3>
      <p class="small muted" style="margin:0">Die Bar tippt „Karte am Terminal“, der Betrag erscheint auf dem Solo, der Gast zahlt, die Bestellung steht danach auf „bezahlt“. Server und Terminal brauchen dafür Internet. Fällt das aus, kassiert die Bar wie bisher von Hand („Bar bezahlt“).</p>
      ${info.configError ? html`<div class="banner banner-danger" style="margin:0">${info.configError}</div>` : ''}
      ${!info.configured ? html`<div class="banner banner-warn" style="margin:0"><strong>Noch kein SumUp-Zugang eingerichtet.</strong> Den Schlüssel trägt man nicht hier ein, sondern beim Start des Servers: <code>SUMUP_API_KEY</code> und <code>SUMUP_MERCHANT_CODE</code> (ein Konto) oder <code>SUMUP_ACCOUNTS</code> (je Verkäufer). Anleitung in docs/SUMUP.md.</div>`
        : html`<div class="row" style="flex-wrap:wrap">${(sellers.length ? sellers : info.sellers).map((x) => html`<span class="pill ${x.account ? '' : 'pill-danger'}">${x.name}: ${x.account ? 'SumUp-Konto eingerichtet' : 'kein SumUp-Konto'}</span>`)}</div>`}
      ${readers.length ? html`<div style="overflow-x:auto"><table class="table"><thead><tr><th>Terminal</th><th>Kassiert für</th>${stationOpts.length > 1 ? html`<th>Station</th>` : ''}<th>Zustand</th><th></th></tr></thead><tbody>
        ${readers.map((r) => { const st = live.find((x) => x.id === r.id); return html`<tr>
          <td><input type="text" data-bind="settings.payment.readers.#${r.id}.name" value="${r.name}" style="width:10rem"></td>
          <td>${select(`settings.payment.readers.#${r.id}.sellerOrgId`, orgOpts, { empty: 'alle Verkäufer' })}</td>
          ${stationOpts.length > 1 ? html`<td>${select(`settings.payment.readers.#${r.id}.stationId`, stationOpts, { empty: 'alle Stationen' })}</td>` : ''}
          <td class="small">${st ? (st.error ? html`<span style="color:var(--danger)">${st.error}</span>` : st.online ? `online${st.battery != null ? ` · Akku ${st.battery} %` : ''}` : 'offline') : html`<span class="muted">–</span>`}</td>
          <td><button class="btn btn-sm btn-ghost" data-readerremove="${r.id}" aria-label="Terminal entfernen">✕</button></td></tr>`; })}
      </tbody></table></div>` : html`<p class="muted" style="margin:0">Noch kein Terminal gekoppelt.</p>`}
      <div class="row" style="flex-wrap:wrap">${readers.length ? html`<button class="btn btn-sm" data-act="sumup-status">Zustand prüfen</button>` : ''}${info.configured ? html`<button class="btn btn-sm" data-act="sumup-import">Bei SumUp gekoppelte Terminals übernehmen</button>` : ''}</div>
      ${info.configured ? html`<form class="form-grid" id="pairForm" style="margin-top:.5rem">
        <div class="f wide"><span><strong>Neues Terminal koppeln</strong></span><small>Am Solo: Menü → Verbindungen → API → Verbinden. Der angezeigte Code gilt 5 Minuten.</small></div>
        <label class="f"><span>Kopplungscode</span><input name="pairingCode" required maxlength="20" autocapitalize="characters" spellcheck="false" value="${pf.pairingCode || ''}"></label>
        <label class="f"><span>Name</span><input name="name" maxlength="40" placeholder="z. B. Solo Bar" value="${pf.name || ''}"></label>
        <label class="f"><span>Kassiert für</span><select name="sellerOrgId"><option value="">alle Verkäufer (ein Konto)</option>${d.organizations.map((o) => html`<option value="${o.id}" ${pf.sellerOrgId === o.id ? 'selected' : ''}>${o.name}</option>`)}</select></label>
        <div class="f" style="align-self:end"><button class="btn btn-primary">Koppeln</button></div>
      </form>` : ''}
    </section>`;
  }

  async function loadSumupInfo() {
    try { state.sumupInfo = { ...(await api(`/api/admin/sumup?eventId=${encodeURIComponent(state.draft.id)}`)), eventId: state.draft.id }; } catch (err) { CB.toast(err.message, 'error', 6000); }
  }

  function viewPrivacy() {
    const d = state.draft;
    const saved = state.saved || d;
    d.settings.privacy = { retentionDays: 30, text: '', ...(d.settings.privacy || {}) };
    const days = d.settings.privacy.retentionDays || 30;
    const dt = (iso) => (iso ? new Date(iso).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' }) : '');
    const host = d.settings.hostLabel || d.organizations.map((o) => o.name).filter(Boolean).join(' & ') || 'die Gastgeber am Stand';
    const preview = (d.settings.privacy.text.trim() || saved.privacyDefaultText || '').replaceAll('{tage}', String(days)).replaceAll('{gastgeber}', host).replace(/\.\.(\s|$)/g, '.$1');
    const status = saved.status === 'open'
      ? html`Die Veranstaltung ist geöffnet. Die Frist beginnt, wenn du sie beendest.`
      : saved.purgeDueAt
        ? html`Beendet am ${dt(saved.closedAt)}. Rufnamen und Kennungen werden am <strong>${dt(saved.purgeDueAt)}</strong> automatisch gelöscht.`
        : html`Entwurf: Die Frist beginnt erst, wenn die Veranstaltung geöffnet und wieder beendet wurde.`;
    return html`<h2>Datenschutz & Löschfrist</h2>
      <section class="card stack"><h3 style="margin:0">Aufbewahrung</h3>
        <p class="small muted" style="margin:0">Nach Ablauf der Frist entfernt der Server automatisch Rufnamen, die Browser-Kennung der Handys und die Verknüpfung zur Mitgliederliste. Für die Auswertung bleiben Zählungen ohne Personenbezug (Drinks, Sponsoren, Zeiten, Gruppen).</p>
        <div class="form-grid">${f('Löschfrist in Tagen nach dem Ende', num('settings.privacy.retentionDays', 'min="1" max="365"'), 'Standard 30 Tage, höchstens 365.')}</div>
        <p style="margin:0">${status}</p>
        <p style="margin:0">${saved.personalOrderCount ? html`Zurzeit haben <strong>${saved.personalOrderCount}</strong> Bestellungen noch Rufnamen oder Kennungen.` : 'Zurzeit sind keine personenbezogenen Daten in Bestellungen gespeichert.'}${saved.personalDataPurgedAt ? html` Zuletzt gelöscht am ${dt(saved.personalDataPurgedAt)} (${saved.personalDataPurgeReason === 'manual' ? 'von Hand' : 'automatisch'}).` : ''}</p>
        <div class="row"><button class="btn btn-danger" data-act="purge-personal" ${saved.status === 'open' || state.dirty ? 'disabled' : ''}>Personenbezogene Daten jetzt löschen</button>
          ${saved.status === 'open' ? html`<span class="small muted">Erst nach dem Beenden möglich, die Bar braucht die Rufnamen.</span>` : state.dirty ? html`<span class="small muted">Bitte zuerst speichern.</span>` : ''}</div>
      </section>
      <section class="card stack"><h3 style="margin:0">Datenschutzhinweis für Gäste</h3>
        <p class="small muted" style="margin:0">Erscheint auf iPad und Handy über den Link „Datenschutz“ unten auf der Getränkekarte und beim Bestellen. Leer lassen für den Standardtext. Platzhalter: {tage} (Löschfrist), {gastgeber} (Gastgeberzeile bzw. Organisationen). Bitte mit euren Datenschutzverantwortlichen abstimmen.</p>
        ${f('Eigener Text (optional)', area('settings.privacy.text', 'rows="6" maxlength="3000" data-rerender'), '', true)}
        <div class="privacy-preview"><strong>So sehen es die Gäste</strong><p>${preview}</p></div>
      </section>`;
  }

  function viewTexts() {
    return html`<h2>Texte</h2>
      <p class="muted">Platzhalter: <code>{drink}</code> = Drinkname, <code>{sponsoren}</code> = Sponsornamen (z. B. „verdigado eG und netzbegrünung e.V.“), <code>{name}</code> = Rufname. <code>{sponsoren}</code> ist in den Sponsortexten Pflicht.</p>
      <section class="card"><div class="form-grid">
        ${f('Sponsorzeile auf der Getränkekarte', text('settings.texts.menuSponsorLine'), 'Vorschlag: „Ein Drink von {sponsoren}“', true)}
        ${f('Sponsortext auf Bestätigung und Barkarte (identisch)', text('settings.texts.confirmSponsorLine'), 'Vorschlag: „{drink} geht aufs Haus. Gesponsert von {sponsoren}.“', true)}
        ${state.draft.drinks.some((x) => x.kind && x.kind !== 'drink') ? html`${f('Sponsorzeile für Snacks, Speisen und Fanartikel auf der Karte', text('settings.texts.menuSponsorLineSnack'), 'Vorschlag: „Spendiert von {sponsoren}“', true)}
        ${f('Sponsortext für Snacks, Speisen und Fanartikel auf Bestätigung und Barkarte', text('settings.texts.confirmSponsorLineSnack'), 'Platzhalter {artikel} = Name des Snacks. Vorschlag: „{artikel} geht aufs Haus. Gesponsert von {sponsoren}.“', true)}` : ''}
        ${f('Begrüßung auf der Bestätigung (mit Rufnamen)', text('settings.texts.confirmGreeting'), '', true)}
        ${f('Abholhinweis', area('settings.texts.pickupHint'), '', true)}
        ${f('Hinweis während der Annahmepause', area('settings.texts.pauseMessage'), '', true)}
        ${f('Hinweis im exklusiven Zeitfenster', area('settings.texts.exclusiveMessage'), 'Platzhalter: {von}, {bis} (Uhrzeiten). Erscheint am iPad, am Handy und auf dem Monitor.', true)}
      </div></section>
      <section class="card stack"><h3 style="margin:0">So sieht es aus</h3>${textPreview()}</section>`;
  }

  function textPreview() {
    const d = state.draft;
    const dr = d.drinks.find((x) => x.status === 'published') || d.drinks[0];
    if (!dr) return html`<p class="muted">Lege einen Drink an, um eine Vorschau zu sehen.</p>`;
    const names = effectiveSponsorIds(d, dr).map(orgName);
    const vars = { drink: dr.name, sponsoren: CB.joinNames(names), name: 'Alex' };
    return html`<p><strong>Karte:</strong> ${CB.fill(d.settings.texts.menuSponsorLine, vars)}</p><p><strong>Bestätigung & Bar:</strong> ${CB.fill(d.settings.texts.confirmSponsorLine, vars)}</p>`;
  }

  async function loadStats() {
    if (!state.draft) return;
    try { state.stats = (await api(`/api/admin/events/${state.draft.id}/stats`)).stats; } catch (err) { CB.toast(err.message, 'error'); }
  }
  async function loadNetwork() {
    try { state.network = await api('/api/admin/network'); } catch { state.network = null; }
  }

  const fmtDur = (s) => (s == null ? '–' : s < 90 ? `${Math.round(s)} s` : `${(s / 60).toFixed(1).replace('.', ',')} min`);

  function bars(rows, labelKey, valueKey) {
    const max = Math.max(1, ...rows.map((r) => r[valueKey]));
    return html`<div class="bars">${rows.map((r) => html`<div class="barrow"><span>${r[labelKey]}</span><div class="barfill" style="width:${(r[valueKey] / max) * 100}%"></div><strong>${r[valueKey]}</strong></div>`)}</div>`;
  }

  // DATEV-Export: Kontenrahmen, Konten und je Verkäufer Berater- und Mandantennummer
  function datevPanel(d) {
    const dv = (d.settings && d.settings.datev) || {};
    const def = dv.chart === 'SKR04' ? { transit: '1460', revenue19: '4400', revenue7: '4300', revenue0: '4200' } : { transit: '1360', revenue19: '8400', revenue7: '8300', revenue0: '8200' };
    const sellerIds = [...new Set(d.drinks.filter((x) => x.sellerOrgId && ((x.priceCents || 0) > 0 || (x.depositCents || 0) > 0)).map((x) => x.sellerOrgId))];
    const sellers = d.organizations.filter((o) => sellerIds.includes(o.id));
    const acc = (k, label) => f(label, text(`settings.datev.${k}`, `inputmode="numeric" maxlength="8" placeholder="${def[k]}"`));
    return html`<details class="card" style="margin:0 0 1rem"><summary><strong>DATEV-Export für die Steuerberatung</strong></summary>
      <p class="small muted">Buchungsstapel im DATEV-Format, je Verkäufer eine Datei: je Bestellung und Steuersatz eine Buchung Geldtransit an Erlöse, Erstattungen und Pfandrückgaben als Gegenbuchung. Leere Konten = Standardkonten. Vor dem ersten Einsatz einmal mit der Steuerberatung testweise importieren und die Konten abstimmen.</p>
      <div class="form-grid">
        ${f('Kontenrahmen', select('settings.datev.chart', [{ value: 'SKR03', label: 'SKR 03' }, { value: 'SKR04', label: 'SKR 04' }], { empty: false, rerender: true }))}
        ${acc('transit', 'Geldtransit (SumUp-Auszahlungen)')}
        ${acc('revenue19', 'Erlöse 19 %')}
        ${acc('revenue7', 'Erlöse 7 %')}
        ${acc('revenue0', 'Erlöse ohne Steuer')}
      </div>
      ${sellers.length ? sellers.map((o) => html`<div class="row" style="margin-top:.75rem;align-items:flex-end;flex-wrap:wrap">
        <strong style="min-width:10rem">${o.name}</strong>
        ${f('Beraternummer', text(`settings.datev.sellers.${o.id}.advisorNumber`, 'inputmode="numeric" maxlength="7"'))}
        ${f('Mandantennummer', text(`settings.datev.sellers.${o.id}.clientNumber`, 'inputmode="numeric" maxlength="5"'))}
        <a class="btn btn-sm" data-datev="1" href="/api/admin/events/${d.id}/datev.csv?seller=${encodeURIComponent(o.id)}">DATEV-Datei herunterladen</a></div>`) : html`<p class="small muted">Noch kein Artikel mit Preis oder Pfand und Verkäufer.</p>`}
      <p class="small muted">Erst speichern, dann herunterladen.</p>
    </details>`;
  }

  function viewStats() {
    const st = state.stats;
    const d = state.draft;
    if (!st) return html`<h2>Auswertung</h2><p>Lade …</p>`;
    return html`<h2>Auswertung & Export</h2>
      <div class="row" style="margin-bottom:1rem"><button class="btn btn-sm" data-act="reload-stats">Aktualisieren</button>
        <a class="btn btn-sm" href="/api/admin/events/${d.id}/orders.csv">Bestellungen als CSV</a>
        ${feat(d).paid ? html`<a class="btn btn-sm" href="/api/admin/events/${d.id}/umsaetze.csv">Umsätze je Position (Buchhaltung)</a><a class="btn btn-sm" href="/api/admin/events/${d.id}/umsaetze-summen.csv">Umsatzsummen je Verkäufer</a>` : ''}</div>
      ${feat(d).paid ? html`<p class="small muted" style="margin:-.5rem 0 1rem">Nach jeder Veranstaltung mit Verkauf beide Umsatz-Dateien an die Buchhaltung beider Verkäufer geben. Sie werden dort 10 Jahre aufbewahrt. Veranstaltungen mit bezahlten Verkäufen lassen sich nicht löschen.</p>${datevPanel(d)}` : ''}
      <div>
        <a class="btn btn-sm" href="/api/admin/events/${d.id}/export.json">Veranstaltung exportieren (JSON)</a></div>
      <div class="kpis">
        <div class="card kpi"><div class="v">${st.totalOrders}</div><div class="l">Bestellungen (ohne Storno/Test)</div></div>
        <div class="card kpi"><div class="v">${st.byStatus.picked_up}</div><div class="l">ausgegeben</div></div>
        <div class="card kpi"><div class="v">${st.byStatus.new + st.byStatus.in_progress + st.byStatus.ready}</div><div class="l">gerade offen</div></div>
        <div class="card kpi"><div class="v">${st.byStatus.cancelled}</div><div class="l">storniert</div></div>
        <div class="card kpi"><div class="v">${fmtDur(st.medianSecondsToReady)}</div><div class="l">Median Bestellung → abholbereit</div></div>
        <div class="card kpi"><div class="v">${fmtDur(st.medianSecondsReadyToPickup)}</div><div class="l">Median abholbereit → ausgegeben</div></div>
        ${(st.byPriorityGroup || []).map((g) => html`<div class="card kpi"><div class="v">${g.orders}</div><div class="l">★ ${g.name} (${g.drinks} Drinks)</div></div>`)}
        ${Object.keys(st.byKind || {}).filter((k) => k !== 'drink').map((k) => html`<div class="card kpi"><div class="v">${st.byKind[k]}</div><div class="l">${({ snack: 'Snacks', food: 'Speisen', merch: 'Fanartikel' })[k] || k}</div></div>`)}
        ${(feat(d).paid ? st.revenueBySeller || [] : []).map((r) => html`<div class="card kpi"><div class="v">${new Intl.NumberFormat('de-DE', { style: 'currency', currency: (d.settings && d.settings.currency) || 'EUR' }).format(r.paidCents / 100)}</div><div class="l">Einnahmen ${r.name || 'ohne Verkäufer'}${r.openCents ? ` · offen ${new Intl.NumberFormat('de-DE', { style: 'currency', currency: (d.settings && d.settings.currency) || 'EUR' }).format(r.openCents / 100)}` : ''}</div></div>`)}
        ${st.costs ? html`<div class="card kpi"><div class="v">${eur(st.costs.costCents)}</div><div class="l">Wareneinsatz laut Kalkulation${st.costs.freeCostCents ? `, davon kostenlos/gesponsert ${eur(st.costs.freeCostCents)}` : ''}</div></div>` : ''}
        ${st.costs && st.costs.soldNetCents ? html`<div class="card kpi"><div class="v">${eur(st.costs.grossProfitCents)}</div><div class="l">Rohertrag verkaufte Artikel (Netto ${eur(st.costs.soldNetCents)} minus Wareneinsatz, ohne Kartengebühren)</div></div>` : ''}
        ${st.memberOrders ? html`<div class="card kpi"><div class="v">${fmtDur(st.medianSecondsToReadyMembers)}</div><div class="l">★ Median persönliche Codes → abholbereit</div></div>` : ''}
      </div>
      <section class="card stack"><h3 style="margin:0">Drinks je Sponsor</h3><p class="small muted">Gemeinsam gesponserte Drinks zählen bei jeder beteiligten Organisation.</p>
        ${bars(st.bySponsor, 'name', 'drinks')}
        ${st.bySponsor.some((s) => s.sharedDrinks) ? html`<p class="small muted">${st.bySponsor.map((s) => `${s.name}: davon ${s.sharedDrinks} gemeinsam`).join(' · ')}</p>` : ''}</section>
      <section class="card stack"><h3 style="margin:0">Beliebteste Drinks</h3>${bars(st.byDrink, 'name', 'count')}</section>
      <section class="card stack"><h3 style="margin:0">Bestellwege</h3>${bars(Object.entries(st.byChannel).map(([k, v]) => ({ label: CB.channelLabel(k), v })), 'label', 'v')}
        <p class="small muted">Mit Rufnamen: ${st.named.withName} · ohne: ${st.named.withoutName}</p></section>
      <section class="card stack"><h3 style="margin:0">Bestellungen pro Stunde</h3>${bars(st.byHour.map((h) => ({ label: new Date(h.hour).toLocaleString('de-DE', { weekday: 'short', hour: '2-digit', minute: '2-digit' }), v: h.count })), 'label', 'v')}</section>
      ${(st.donationClicks || []).length ? html`<section class="card stack"><h3 style="margin:0">Spendenlinks</h3>${bars(st.donationClicks.filter((x) => x.type !== 'girocode'), 'label', 'clicks')}
        <p class="small muted">Aufrufe der PayPal-/SumUp-Links vom Gästehandy. Ob und wie viel gespendet wurde, steht nur bei PayPal, SumUp bzw. auf dem Vereinskonto.</p></section>` : ''}
      <section class="card stack"><h3 style="margin:0">Anschlussangebote</h3>${bars(st.offerClicks, 'label', 'clicks')}
        <p class="small muted">Gezählt werden Link-Aufrufe vom Gästehandy. Scans der QR-Codes auf dem iPad führen direkt zum Ziel und sind hier nicht zählbar.</p></section>
      ${st.testOrders ? html`<p class="small muted">${st.testOrders} Testbestellungen sind nicht enthalten.</p>` : ''}`;
  }

  function viewSystem() {
    const net = state.network;
    const pwInput = (name, ph) => html`<input type="password" name="${name}" placeholder="${ph}" autocomplete="new-password" required minlength="10" style="padding:.55rem .7rem;border:1px solid #cfd6cf;border-radius:10px;min-width:16rem">`;
    return html`<h2>Passwörter & Netzwerk</h2>
      <section class="card stack"><h3 style="margin:0">Passwörter</h3>
        <p class="small muted"><strong>Bar-Passwort</strong>: für die iPads hinter der Theke (Zubereitung, Ausgabe, Verfügbarkeit, Annahmepause). <strong>Admin-Passwort</strong>: für die Administration, gilt auch für die Bar. Mindestens 10 Zeichen, Bar und Admin verschieden. Nach einer Änderung müssen sich andere Geräte dieser Rolle neu anmelden.</p>
        ${['bar', 'admin'].map((role) => html`<form class="pwForm stack" data-role="${role}" style="border-top:1px solid var(--line);padding-top:.75rem">
          <strong>${role === 'admin' ? 'Admin-Passwort ändern' : 'Bar-Passwort ändern'}</strong>
          <div class="row">${pwInput('password', 'Neues Passwort')}${pwInput('repeat', 'Neues Passwort wiederholen')}</div>
          <div class="row"><input type="password" name="currentPassword" placeholder="Aktuelles Admin-Passwort zur Bestätigung" autocomplete="current-password" required style="padding:.55rem .7rem;border:1px solid #cfd6cf;border-radius:10px;min-width:16rem"><button class="btn">Speichern</button></div>
        </form>`)}
      </section>
      <section class="card stack"><h3 style="margin:0">Adressen dieses Rechners</h3>
        ${net ? html`<table class="t"><thead><tr><th>Netzwerk</th><th>Adresse</th></tr></thead><tbody>${net.addresses.map((a) => html`<tr><td>${a.interface}</td><td><code>${a.url}</code></td></tr>`)}</tbody></table>` : html`<p class="muted">Nicht verfügbar.</p>`}
        <p class="small muted">Diese Adressen in die Gäste-iPads, die Bar-iPads und den Monitor-Browser eintragen.</p></section>`;
  }

  // -------------------------------------------------------------------------

  function render() {
    renderNav();
    const d = state.draft;
    let out;
    if (state.section === 'members') out = viewMembers();
    else if (state.section === 'catalog') out = viewCatalog();
    else if (state.section === 'events' || !d) out = state.section === 'system' ? viewSystem() : viewEvents();
    else {
      out = {
        overview: viewOverview, basics: viewBasics, orgs: viewOrgs, sponsor: viewSponsor, drinks: viewDrinks,
        machine: viewMachine, offers: viewOffers, donation: viewDonation, access: viewAccess, groups: viewGroups, monitor: viewMonitor, texts: viewTexts, privacy: viewPrivacy, stats: viewStats, system: viewSystem,
      }[state.section]();
    }
    main.innerHTML = String(out);
    const mp = document.getElementById('monitorPreview');
    if (mp) mp.addEventListener('load', () => setTimeout(pushMonitorPreview, 300));
    if (state.section === 'sponsor' && d && !state.sponsorPreview && main.querySelector('[data-act="sponsor-preview"]')) refreshSponsorPreview();
  }

  async function refreshSponsorPreview() {
    const d = state.draft;
    try {
      state.sponsorPreview = await api(`/api/admin/events/${d.id}/sponsor-preview`, {
        method: 'POST',
        body: { draft: { organizations: d.organizations, drinks: d.drinks, sponsorRule: state.saved.sponsorRule }, rule: d.sponsorRule },
      });
      if (state.section === 'sponsor') render();
    } catch (err) { CB.toast(err.message, 'error'); }
  }

  function changed({ rerender = false, sponsor = false } = {}) {
    markDirty();
    if (sponsor) state.sponsorPreview = null;
    if (rerender) render();
  }

  // Eingaben in gebundene Felder
  main.addEventListener('input', (e) => {
    const el = e.target;
    const pform = el.closest && el.closest('form[data-productform]');
    if (pform) {
      const { product } = readProductForm(pform);
      if (el.name === 'kind' && pform.elements.vatRate.value === '') pform.elements.vatRate.value = String((KINDS.find((k) => k.id === el.value) || KINDS[0]).vatRate);
      const box = pform.querySelector('[data-calcbox]');
      if (box) box.innerHTML = String(productCalc({ ...product, vatRate: pform.elements.vatRate.value === '' ? null : Number(pform.elements.vatRate.value) }));
      return;
    }
    if (el.dataset.centsbind) {
      const cents = parseEuro(el.value);
      if (cents !== undefined) { setPath(state.draft, el.dataset.centsbind, cents); changed(); refreshDrinkCalc(el.dataset.centsbind.split('.')[1].slice(1)); }
      return;
    }
    if (el.dataset.depositeuro) {
      const dr = state.draft.drinks.find((x) => x.id === el.dataset.depositeuro);
      const v = el.value.trim().replace(/\s|€/g, '').replace(',', '.');
      if (dr) { dr.depositCents = v === '' ? null : Number.isFinite(Number(v)) ? Math.round(Number(v) * 100) : dr.depositCents; changed(); }
      return;
    }
    if (el.dataset.priceeuro) {
      const dr = state.draft.drinks.find((x) => x.id === el.dataset.priceeuro);
      const v = el.value.trim().replace(/\s|€/g, '').replace(',', '.');
      if (dr) { dr.priceCents = v === '' ? null : Number.isFinite(Number(v)) ? Math.round(Number(v) * 100) : dr.priceCents; changed(); refreshDrinkCalc(dr.id); }
      return;
    }
    if (el.id === 'memberFilter') {
      state.memberFilter = el.value;
      render();
      const i = document.getElementById('memberFilter');
      if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
      return;
    }
    if (!el.dataset.bind || el.type === 'checkbox' || el.tagName === 'SELECT') return;
    setPath(state.draft, el.dataset.bind, readInput(el));
    markDirty();
    if (state.section === 'monitor') {
      if (el.type === 'color' || /^#[0-9a-f]{6}$/i.test(el.value)) main.querySelectorAll(`[data-bind="${el.dataset.bind}"]`).forEach((x) => { if (x !== el) x.value = el.value; });
      pushMonitorPreview();
    }
    if (state.section === 'texts') { const p = main.querySelector('section.card.stack:last-child'); if (p) p.innerHTML = `<h3 style="margin:0">So sieht es aus</h3>${textPreview()}`; }
  });
  // Zutatenbestand wird sofort gespeichert (nicht über „Speichern“), weil die Bar ihn parallel ändert.
  async function stockCall(body) {
    try {
      const r = await api('/api/bar/stock', { method: 'POST', body: { eventId: state.draft.id, ...body } });
      state.stock = r.machine.stock;
      state.stockBlocked = r.machine.unavailable;
      render();
      return true;
    } catch (err) { CB.toast(err.message, 'error', 6000); return false; }
  }
  function stockReplace(mutate) {
    const list = clone(state.stock || state.saved.ingredientStock || []);
    mutate(list);
    return stockCall({ replace: list });
  }

  main.addEventListener('change', async (e) => {
    const el = e.target;
    if (el.closest && el.closest('form[data-productform]')) { if (el.tagName === 'SELECT' || el.type === 'checkbox') el.dispatchEvent(new Event('input', { bubbles: true })); return; }
    if (el.id === 'catalogArchived') { state.catalogShowArchived = el.checked; render(); return; }
    if (el.dataset.catalogpick) { if (el.checked) state.catalogPick.add(el.dataset.catalogpick); else state.catalogPick.delete(el.dataset.catalogpick); render(); return; }
    if (el.dataset.stock) {
      const name = el.dataset.stock; const field = el.dataset.field;
      const value = el.type === 'checkbox' ? el.checked : field === 'unit' ? el.value : Math.max(0, Number(el.value) || 0);
      await stockReplace((list) => { const s = list.find((x) => x.name === name); if (s) s[field] = value; });
      if (state.stock) CB.toast('Bestand gespeichert.', 'ok', 1500);
      return;
    }
    if (el.id === 'memberOrg') {
      state.memberOrg = el.value.trim();
      localStorage.setItem('cb.admin.memberOrg', state.memberOrg);
      if (state.memberImport) {
        try { state.memberImport.preview = await api('/api/admin/members/import', { method: 'POST', body: { csv: state.memberImport.csv, eventId: state.memberEventId, organization: state.memberOrg, dryRun: true } }); } catch (err) { CB.toast(err.message, 'error'); }
        render();
      }
      return;
    }
    if (el.dataset.ritem) {
      const dr = state.draft.drinks.find((x) => x.id === el.dataset.ritem);
      const it = dr && dr.recipe && dr.recipe.items[Number(el.dataset.index)];
      if (it) {
        const fld = el.dataset.field;
        it[fld] = fld === 'hand' ? el.checked : fld === 'name' ? el.value.trim() : Math.max(0, Math.round(Number(el.value) || 0));
        syncRecipeText(dr);
        changed();
        // Mengentext direkt aktualisieren, ohne neu zu zeichnen (Fokus bleibt im Feld)
        const ta = main.querySelector(`[data-bind="drinks.#${dr.id}.recipe.amounts"]`);
        if (ta) ta.value = dr.recipe.amounts;
      }
      return;
    }
    if (el.id === 'cbyImport' && el.files && el.files[0]) {
      try {
        const imported = CBY.parseImport(await el.files[0].text());
        const d = state.draft;
        const r = CBY.applyImport(d.drinks, imported, { newDrink, categoryId: d.categories[0] ? d.categories[0].id : null });
        changed({ rerender: true });
        CB.toast(`CocktailBerry: ${r.updated.length} Drinks ergänzt, ${r.added.length} neu (ausgeblendet). Bitte prüfen und speichern.`, 'ok', 7000);
      } catch (err) { CB.toast(`Import nicht möglich: ${err.message}`, 'error', 7000); }
      el.value = '';
      return;
    }
    if (el.dataset.allergen) {
      const dr = state.draft.drinks.find((x) => x.id === el.dataset.allergen);
      if (dr) {
        const set = new Set(dr.allergenCodes || []);
        if (el.checked) set.add(el.value); else set.delete(el.value);
        dr.allergenCodes = [...set];
        changed();
      }
      return;
    }
    if (el.dataset.grouporg) {
      const g = state.draft.settings.priorityGroups.find((x) => x.id === el.dataset.grouporg);
      if (g) {
        const set = new Set(g.organizations || []);
        if (el.checked) set.add(el.value); else set.delete(el.value);
        g.organizations = [...set];
        changed({ rerender: true });
      }
      return;
    }
    if (el.id === 'memberOrgFilter') { state.memberOrgFilter = el.value; render(); return; }
    if (el.id === 'memberEvent') { state.memberEventId = el.value; await loadMembers(); render(); return; }
    if (el.dataset.memberrsvp) {
      try { await api(`/api/admin/members/${el.dataset.memberrsvp}/rsvp`, { method: 'POST', body: { eventId: state.memberEventId, rsvp: el.value } }); await loadMembers(); } catch (err) { CB.toast(err.message, 'error'); }
      render();
      return;
    }
    if (el.id === 'memberImportFile') {
      const file = el.files[0];
      if (!file) return;
      const csv = await file.text();
      state.memberImport = { csv, fileName: file.name, preview: null };
      render();
      try {
        state.memberImport.preview = await api('/api/admin/members/import', { method: 'POST', body: { csv, eventId: state.memberEventId, organization: state.memberOrg, dryRun: true } });
      } catch (err) { state.memberImport = null; CB.toast(err.message, 'error', 7000); }
      render();
      return;
    }
    if (el.id === 'memberBase') { state.memberBase = el.value; localStorage.setItem('cb.admin.memberBase', el.value); render(); return; }
    if (el.dataset.membername) {
      try { await api(`/api/admin/members/${el.dataset.membername}`, { method: 'PATCH', body: { name: el.value } }); await loadMembers(); CB.toast('Name gespeichert.', 'ok'); } catch (err) { CB.toast(err.message, 'error'); }
      render();
      return;
    }
    if (el.dataset.bind && (el.type === 'checkbox' || el.tagName === 'SELECT')) {
      setPath(state.draft, el.dataset.bind, readInput(el));
      const km = /^drinks\.#([\w-]+)\.kind$/.exec(el.dataset.bind);
      if (km) { const dr = state.draft.drinks.find((x) => x.id === km[1]); const k = KINDS.find((x) => x.id === el.value); if (dr && k && dr.vatRate == null) dr.vatRate = k.vatRate; }
      changed({ rerender: el.hasAttribute('data-rerender') || el.dataset.bind.startsWith('sponsorRule'), sponsor: el.dataset.bind.startsWith('sponsorRule') });
      if (state.section === 'monitor') pushMonitorPreview();
      return;
    }
    // Zahlenfelder, von denen weitere Felder abhängen: nach dem Verlassen neu zeichnen
    if (el.dataset.bind && el.hasAttribute('data-rerender')) { render(); return; }
    if (el.dataset.mode) {
      state.draft.sponsorRule.mode = el.dataset.mode;
      changed({ rerender: true, sponsor: true });
      return;
    }
    if (el.dataset.introorg) {
      const ids = new Set(state.draft.settings.intro.orgIds || []);
      if (el.checked) ids.add(el.dataset.introorg); else ids.delete(el.dataset.introorg);
      state.draft.settings.intro.orgIds = state.draft.organizations.map((o) => o.id).filter((id) => ids.has(id));
      changed();
      return;
    }
    if (el.dataset.upload) {
      const file = el.files[0];
      if (!file) return;
      CB.toast('Lade hoch …');
      try {
        const res = await fetch(`/api/admin/media?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file, credentials: 'same-origin' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Upload fehlgeschlagen');
        setPath(state.draft, el.dataset.upload, data.url);
        changed({ rerender: true });
        CB.toast('Hochgeladen. Speichern nicht vergessen.', 'ok');
      } catch (err) { CB.toast(err.message, 'error'); }
      return;
    }
    if (el.id === 'importFile') {
      const file = el.files[0];
      if (!file) return;
      try {
        const json = JSON.parse(await file.text());
        const { event } = await api('/api/admin/events/import', { method: 'POST', body: json });
        await loadEvents();
        state.selectedId = event.id;
        await loadEvent(event.id);
        state.section = 'overview';
        render();
        CB.toast('Importiert als Entwurf.', 'ok');
      } catch (err) { CB.toast(err.message || 'Import fehlgeschlagen', 'error'); }
    }
  });

  const move = (arr, idx, dir) => { const j = idx + dir; if (j < 0 || j >= arr.length) return; [arr[idx], arr[j]] = [arr[j], arr[idx]]; };

  main.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { if (await catalogSubmit(e.target)) return; } catch (err) { CB.toast(err.message, 'error', 7000); return; }
    if (e.target.id === 'pairForm') {
      if (state.dirty) { CB.toast('Bitte zuerst speichern oder verwerfen.', 'error'); return; }
      const fd = new FormData(e.target);
      state.pairForm = { pairingCode: fd.get('pairingCode'), name: fd.get('name'), sellerOrgId: fd.get('sellerOrgId') };
      try {
        const r = await api('/api/admin/sumup/readers', { method: 'POST', body: { eventId: state.draft.id, ...state.pairForm, sellerOrgId: state.pairForm.sellerOrgId || null } });
        state.saved = r.event; state.draft = clone(r.event); state.pairForm = null;
        CB.toast('Terminal gekoppelt.', 'ok');
        await loadSumupInfo();
      } catch (err) { CB.toast(err.message, 'error', 7000); }
      render();
      return;
    }
    if (e.target.id === 'newEvent') {
      if (state.dirty) { CB.toast('Bitte zuerst speichern oder verwerfen.', 'error'); return; }
      const name = new FormData(e.target).get('name');
      const { event } = await api('/api/admin/events', { method: 'POST', body: { name } });
      await loadEvents();
      state.selectedId = event.id;
      await loadEvent(event.id);
      state.section = 'orgs';
      render();
    }
    if (e.target.id === 'memberAdd') {
      const names = String(new FormData(e.target).get('names') || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      if (!names.length) { CB.toast('Bitte mindestens einen Namen eingeben.', 'error'); return; }
      try {
        const { members } = await api('/api/admin/members', { method: 'POST', body: { names, organization: state.memberOrg } });
        await loadMembers();
        render();
        CB.toast(`${members.length} Mitglied${members.length === 1 ? '' : 'er'} angelegt.`, 'ok');
      } catch (err) { CB.toast(err.message, 'error'); }
      return;
    }
    if (e.target.classList.contains('pwForm')) {
      const fd = new FormData(e.target);
      if (fd.get('password') !== fd.get('repeat')) { CB.toast('Die beiden neuen Passwörter stimmen nicht überein.', 'error'); return; }
      try {
        await api('/api/admin/password', { method: 'POST', body: { role: e.target.dataset.role, password: fd.get('password'), currentPassword: fd.get('currentPassword') } });
        CB.toast(e.target.dataset.role === 'admin' ? 'Admin-Passwort geändert.' : 'Bar-Passwort geändert. Bar-Geräte melden sich neu an.', 'ok', 5000);
        e.target.reset();
      } catch (err) { CB.toast(err.message, 'error', 6000); }
    }
  });

  // DATEV-Datei: Fehler (z. B. fehlende Berater-/Mandantennummer) als Hinweis statt roher Fehlerseite
  main.addEventListener('click', async (e) => {
    const a = e.target.closest && e.target.closest('a[data-datev]');
    if (!a) return;
    e.preventDefault();
    if (state.dirty) { CB.toast('Bitte zuerst speichern, dann die DATEV-Datei herunterladen.', 'error', 5000); return; }
    try {
      const r = await fetch(a.href, { credentials: 'same-origin' });
      if (!r.ok) {
        const body = await r.json().catch(() => ({}));
        CB.toast(body.error || 'Die DATEV-Datei ließ sich nicht erzeugen.', 'error', 7000);
        return;
      }
      location.href = a.href;
    } catch { CB.toast('Keine Verbindung zum Server.', 'error'); }
  });
  main.addEventListener('click', async (e) => {
    if (e.target.matches && e.target.matches('.sheet-backdrop[data-act="member-qr-close"]')) { state.memberQr = null; render(); return; }
    const b = e.target.closest('button, [data-suggest]');
    if (!b || b.tagName === 'LABEL') return;
    const d = state.draft;
    const ds = b.dataset;
    try {
      if (await catalogClick(b)) return;
      if (ds.issuego) { await goToIssue(ds.issuego); return; }
      if (ds.sectionGo) { if (state.dirty) { CB.toast('Bitte zuerst speichern oder verwerfen.', 'error'); return; } state.section = ds.sectionGo; if (ds.sectionGo === 'members') await loadMembers(); if (ds.sectionGo === 'catalog' || ds.sectionGo === 'drinks') await loadCatalog(); render(); window.scrollTo(0, 0); return; }
      if (ds.memberqr) { state.memberQr = ds.memberqr; render(); return; }
      if (ds.act === 'member-import-cancel') { state.memberImport = null; render(); return; }
      if (ds.act === 'member-import-apply') {
        const r = await api('/api/admin/members/import', { method: 'POST', body: { csv: state.memberImport.csv, eventId: state.memberEventId, organization: state.memberOrg } });
        state.memberImport = null; await loadMembers(); render();
        CB.toast(`Import: ${r.created} neu, ${r.updated} geändert${r.rsvpSet ? `, ${r.rsvpSet} Zusagen` : ''}.`, 'ok', 6000);
        return;
      }
      if (ds.act === 'member-qr-close') { state.memberQr = null; render(); return; }
      if (ds.act === 'member-print') { window.print(); return; }
      if (ds.choiceremove) { const [kind, id] = ds.choiceremove.split(':'); const m = state.draft.settings.machine; m[kind] = m[kind].filter((x) => x.id !== id); changed({ rerender: true }); return; }
      if (ds.readerremove) { state.draft.settings.payment.readers = state.draft.settings.payment.readers.filter((r) => r.id !== ds.readerremove); changed({ rerender: true }); return; }
      if (ds.stockremove) { await stockReplace((list) => { const i = list.findIndex((x) => x.name === ds.stockremove); if (i >= 0) list.splice(i, 1); }); return; }
      if (ds.copy) { try { await navigator.clipboard.writeText(ds.copy); CB.toast('Link kopiert.', 'ok'); } catch { CB.toast('Kopieren nicht möglich. Bitte den Link markieren und kopieren.', 'error'); } return; }
      if (ds.memberactive) { await api(`/api/admin/members/${ds.memberactive}`, { method: 'PATCH', body: { active: ds.value === '1' } }); await loadMembers(); render(); CB.toast(ds.value === '1' ? 'Code wieder aktiv.' : 'Code gesperrt. Er funktioniert ab sofort nicht mehr.', 'ok'); return; }
      if (ds.membercode) {
        if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Alter Code wird ungültig. Sicher?'; b.classList.add('btn-danger'); return; }
        await api(`/api/admin/members/${ds.membercode}/new-code`, { method: 'POST' }); await loadMembers(); state.memberQr = ds.membercode; render(); CB.toast('Neuer Code erzeugt. Bitte den neuen Link weitergeben.', 'ok'); return;
      }
      if (ds.memberdelete) {
        if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Wirklich löschen?'; b.classList.add('btn-danger'); return; }
        await api(`/api/admin/members/${ds.memberdelete}`, { method: 'DELETE' }); await loadMembers(); render(); CB.toast('Mitglied gelöscht.', 'ok'); return;
      }
      if (ds.select) {
        if (state.dirty) { CB.toast('Bitte zuerst speichern oder verwerfen.', 'error'); return; }
        state.selectedId = ds.select; await loadEvent(ds.select); state.section = 'overview'; render(); return;
      }
      if (ds.activate) { await api(`/api/admin/events/${ds.activate}/activate`, { method: 'POST' }); await loadEvents(); if (state.saved && state.saved.id === ds.activate) { const { event } = await api(`/api/admin/events/${ds.activate}`); state.saved = event; } render(); CB.toast('Ist jetzt auf allen Geräten aktiv.', 'ok'); return; }
      if (ds.duplicate) {
        if (state.dirty) { CB.toast('Bitte zuerst speichern oder verwerfen.', 'error'); return; }
        const src = state.events.find((x) => x.id === ds.duplicate);
        const { event } = await api(`/api/admin/events/${ds.duplicate}/duplicate`, { method: 'POST', body: { name: `${src ? src.name : 'Veranstaltung'} (Kopie)` } });
        await loadEvents(); state.selectedId = event.id; await loadEvent(event.id); state.section = 'basics'; render();
        CB.toast('Kopie als Entwurf angelegt. Bitte Namen anpassen.', 'ok'); return;
      }
      if (ds.delete) {
        if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Wirklich löschen?'; b.classList.add('btn-danger'); return; }
        await api(`/api/admin/events/${ds.delete}`, { method: 'DELETE' });
        if (state.selectedId === ds.delete) { state.selectedId = null; state.saved = null; state.draft = null; }
        await loadEvents(); if (state.selectedId) await loadEvent(state.selectedId); render(); return;
      }
      if (ds.suggest) { setPath(d, 'settings.guestAccess.localUrl', ds.suggest); changed({ rerender: true }); return; }
      if (ds.clear) { setPath(d, ds.clear, ''); changed({ rerender: true }); return; }
      if (ds.orient) { state.previewOrientation = ds.orient; render(); return; }

      // Organisationen
      if (ds.orgmove) { const i = d.organizations.findIndex((o) => o.id === ds.orgmove); move(d.organizations, i, Number(ds.dir)); changed({ rerender: true }); return; }
      if (ds.orgremove) {
        const refs = orgReferences(d, ds.orgremove);
        if (refs.length) { state.orgRemoval = { orgId: ds.orgremove }; render(); return; }
        d.organizations = d.organizations.filter((o) => o.id !== ds.orgremove); changed({ rerender: true, sponsor: true }); return;
      }
      if (ds.orgreassign || ds.orgstrip) {
        const orgId = ds.orgreassign || ds.orgstrip;
        const repl = ds.orgreassign ? document.getElementById('orgReplacement').value : null;
        reassignLocal(d, orgId, repl);
        d.organizations = d.organizations.filter((o) => o.id !== orgId);
        state.orgRemoval = null;
        changed({ rerender: true, sponsor: true });
        CB.toast('Verweise umgestellt. Speichern nicht vergessen.', 'ok');
        return;
      }
      if (ds.jadd) { d.sponsorRule.jointOrgIds = [...(d.sponsorRule.jointOrgIds || []), ds.jadd]; changed({ rerender: true, sponsor: true }); return; }
      if (ds.jremove) { d.sponsorRule.jointOrgIds = d.sponsorRule.jointOrgIds.filter((x) => x !== ds.jremove); changed({ rerender: true, sponsor: true }); return; }
      if (ds.jmove) { const arr = d.sponsorRule.jointOrgIds; move(arr, arr.indexOf(ds.jmove), Number(ds.dir)); changed({ rerender: true, sponsor: true }); return; }
      if (ds.dsadd) { const dr = d.drinks.find((x) => x.id === ds.dsadd); dr.sponsorOrgIds = [...(dr.sponsorOrgIds || []), ds.org]; changed({ rerender: true, sponsor: true }); return; }
      if (ds.dsremove) { const dr = d.drinks.find((x) => x.id === ds.dsremove); dr.sponsorOrgIds = dr.sponsorOrgIds.filter((x) => x !== ds.org); changed({ rerender: true, sponsor: true }); return; }
      if (ds.dsmove) { const dr = d.drinks.find((x) => x.id === ds.dsmove); move(dr.sponsorOrgIds, dr.sponsorOrgIds.indexOf(ds.org), -1); changed({ rerender: true, sponsor: true }); return; }

      // Drinks
      if (ds.drinkopen) { state.openDrink = state.openDrink === ds.drinkopen ? null : ds.drinkopen; render(); return; }
      if (ds.drinkmove) { const i = d.drinks.findIndex((x) => x.id === ds.drinkmove); move(d.drinks, i, Number(ds.dir)); changed({ rerender: true }); return; }
      if (ds.drinkremove) {
        if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Wirklich löschen?'; b.classList.add('btn-danger'); return; }
        d.drinks = d.drinks.filter((x) => x.id !== ds.drinkremove); changed({ rerender: true }); return;
      }
      if (ds.catremove) {
        const used = d.drinks.filter((x) => x.categoryId === ds.catremove);
        if (used.length) { CB.toast(`Kategorie wird noch von ${used.map((x) => x.name).join(', ')} verwendet.`, 'error', 6000); return; }
        d.categories = d.categories.filter((c) => c.id !== ds.catremove); changed({ rerender: true }); return;
      }
      if (ds.donationremove) {
        const dn = d.settings.donation;
        dn.options = dn.options.filter((o) => o.id !== ds.donationremove);
        if (dn.monitorOptionId === ds.donationremove) dn.monitorOptionId = null;
        changed({ rerender: true }); return;
      }
      if (ds.groupremove) {
        if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Wirklich löschen?'; b.classList.add('btn-danger'); return; }
        d.settings.priorityGroups = d.settings.priorityGroups.filter((g) => g.id !== ds.groupremove); changed({ rerender: true }); return;
      }
      if (ds.groupnewcode) { const g = d.settings.priorityGroups.find((x) => x.id === ds.groupnewcode); if (g) g.code = ''; changed({ rerender: true }); return; }
      if (ds.sectionJump) { state.section = ds.sectionJump; if (ds.sectionJump === 'groups') await loadMembers(); render(); window.scrollTo(0, 0); return; }
      if (ds.stationremove) {
        const used = d.drinks.filter((x) => x.stationId === ds.stationremove);
        if (used.length) { CB.toast(`Station wird noch von ${used.map((x) => x.name).join(', ')} verwendet.`, 'error', 6000); return; }
        d.settings.stations = d.settings.stations.filter((x) => x.id !== ds.stationremove); changed({ rerender: true }); return;
      }
      if (ds.windowremove) { d.settings.exclusiveWindows = d.settings.exclusiveWindows.filter((w) => w.id !== ds.windowremove); changed({ rerender: true }); return; }
      if (ds.offerremove) { d.offers = d.offers.filter((o) => o.id !== ds.offerremove); changed({ rerender: true }); return; }

      switch (ds.act) {
        case 'add-size': d.settings.machine.sizes.push({ id: `size_${CB.uuid().replace(/-/g, '').slice(0, 8)}`, label: 'Groß', volumeMl: 300 }); changed({ rerender: true }); break;
        case 'add-strength': d.settings.machine.strengths.push({ id: `str_${CB.uuid().replace(/-/g, '').slice(0, 8)}`, label: 'Stark', factor: 1.5 }); changed({ rerender: true }); break;
        case 'stock-add-missing': await stockCall({ addMissing: true }); break;
        case 'sumup-status': await loadSumupInfo(); render(); break;
        case 'sumup-import': {
          if (state.dirty) { CB.toast('Bitte zuerst speichern oder verwerfen.', 'error'); break; }
          const r = await api('/api/admin/sumup/readers', { method: 'POST', body: { eventId: d.id } });
          state.saved = r.event; state.draft = clone(r.event);
          CB.toast(r.added.length ? `${r.added.length} Terminal${r.added.length === 1 ? '' : 's'} übernommen.` : 'Keine neuen Terminals bei SumUp gefunden.', 'ok', 5000);
          render(); break;
        }
        case 'add-org': d.organizations.push({ id: `org_${CB.uuid().replace(/-/g, '').slice(0, 12)}`, name: '', shortName: '', logoUrl: '', description: '', website: '' }); changed({ rerender: true }); break;
        case 'cancel-orgremove': state.orgRemoval = null; render(); break;
        case 'add-cat': d.categories.push({ id: `cat_${CB.uuid().replace(/-/g, '').slice(0, 12)}`, name: 'Neue Kategorie' }); changed({ rerender: true }); break;
        case 'add-drink': {
          const id = `drk_${CB.uuid().replace(/-/g, '').slice(0, 12)}`;
          d.drinks.push({ ...newDrink(), id });
          state.openDrink = id; changed({ rerender: true }); break;
        }
        case 'add-ritem': {
          const dr = d.drinks.find((x) => x.id === b.dataset.drink);
          if (dr) { dr.recipe = { ...(dr.recipe || {}), items: [...((dr.recipe && dr.recipe.items) || []), { name: '', amountMl: 0, alcohol: 0, hand: false }] }; changed({ rerender: true }); }
          break;
        }
        case 'remove-ritem': {
          const dr = d.drinks.find((x) => x.id === b.dataset.drink);
          if (dr) { dr.recipe.items.splice(Number(b.dataset.index), 1); syncRecipeText(dr); changed({ rerender: true }); }
          break;
        }
        case 'add-donation': {
          d.settings.donation = { ...DONATION_DEFAULTS, ...(d.settings.donation || {}) };
          const labels = { girocode: 'Per Überweisung spenden', paypal: 'Mit PayPal spenden', sumup: 'Mit Karte spenden (SumUp)' };
          d.settings.donation.options = [...(d.settings.donation.options || []), { id: `don_${CB.uuid().replace(/-/g, '').slice(0, 12)}`, type: ds.type, active: true, label: labels[ds.type], orgId: d.organizations.length === 1 ? d.organizations[0].id : null, url: '', recipient: '', iban: '', bic: '', purpose: 'Spende Vereinsarbeit', amount: null }];
          changed({ rerender: true }); break;
        }
        case 'add-group': {
          const tpl = GROUP_TEMPLATES[ds.access] || GROUP_TEMPLATES.personal;
          const used = new Set([d.settings.orderPrefix || 'A', 'T', ...(d.settings.priorityGroups || []).map((g) => g.numberPrefix)]);
          const prefix = [tpl.numberPrefix, ...'MEGVBHKP'.split('')].find((x) => !used.has(x)) || tpl.numberPrefix;
          const hasMembers = (d.settings.priorityGroups || []).some((g) => g.access === 'personal');
          d.settings.priorityGroups = [...(d.settings.priorityGroups || []), { ...GROUP_BASE, ...tpl, name: tpl.access === 'personal' && hasMembers ? '' : tpl.name, numberPrefix: prefix, id: `pg_${CB.uuid().replace(/-/g, '').slice(0, 12)}` }];
          changed({ rerender: true }); break;
        }
        case 'add-station': {
          const n = d.settings.stations.length + 1;
          d.settings.stations = [...d.settings.stations, { id: `stn${Date.now().toString(36)}`, name: `Station ${n}` }];
          changed({ rerender: true }); break;
        }
        case 'add-window':
          d.settings.exclusiveWindows = [...(d.settings.exclusiveWindows || []), { id: `exw_${CB.uuid().replace(/-/g, '').slice(0, 12)}`, from: '', until: '', label: '' }];
          changed({ rerender: true }); break;
        case 'add-offer': d.offers.push({ id: `off_${CB.uuid().replace(/-/g, '').slice(0, 12)}`, orgId: null, label: '', description: '', url: '', active: true }); changed({ rerender: true }); break;
        case 'monitor-reset-colors':
          Object.assign(d.settings.monitor, { bgColor: MONITOR_DEFAULTS.bgColor, textColor: MONITOR_DEFAULTS.textColor, readyColor: MONITOR_DEFAULTS.readyColor, highlightColor: MONITOR_DEFAULTS.highlightColor });
          changed({ rerender: true });
          break;
        case 'sponsor-preview': state.sponsorPreview = null; render(); break;
        case 'reload-stats': await loadStats(); render(); break;
        case 'delete-tests': await api(`/api/admin/events/${d.id}/test-orders`, { method: 'DELETE' }); await loadEvent(d.id); render(); CB.toast('Testbestellungen gelöscht.', 'ok'); break;
        case 'open': {
          const res = await api(`/api/admin/events/${d.id}/open`, { method: 'POST', body: {} });
          await loadEvents(); await loadEvent(d.id); render();
          CB.toast(res.warnings && res.warnings.length ? 'Geöffnet – bitte die Hinweise beachten.' : 'Die Veranstaltung ist geöffnet. Viel Erfolg!', 'ok', 5000);
          break;
        }
        case 'close': {
          if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Wirklich beenden?'; return; }
          await api(`/api/admin/events/${d.id}/close`, { method: 'POST' }); await loadEvents(); await loadEvent(d.id); render(); break;
        }
        case 'purge-personal': {
          if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Wirklich löschen? Das lässt sich nicht rückgängig machen.'; return; }
          const res = await api(`/api/admin/events/${d.id}/purge-personal`, { method: 'POST' });
          await loadEvent(d.id); render();
          CB.toast(`Personenbezogene Daten gelöscht (${res.purged} Bestellungen).`, 'ok', 5000);
          break;
        }
        case 'reopen-draft': await api(`/api/admin/events/${d.id}/reopen-draft`, { method: 'POST' }); await loadEvents(); await loadEvent(d.id); render(); break;
        default: break;
      }
    } catch (err) {
      if (err.data && err.data.issues) { state.lastIssues = err.data.issues; state.section = 'overview'; render(); }
      CB.toast(err.message, 'error', 6000);
    }
  });

  function reassignLocal(ev, orgId, replacementId) {
    const swap = (list) => { const out = []; for (const id of list || []) { const n = id === orgId ? replacementId : id; if (n && !out.includes(n)) out.push(n); } return out; };
    if (ev.sponsorRule.singleOrgId === orgId) ev.sponsorRule.singleOrgId = replacementId || null;
    ev.sponsorRule.jointOrgIds = swap(ev.sponsorRule.jointOrgIds);
    ev.drinks.forEach((dr) => { dr.sponsorOrgIds = swap(dr.sponsorOrgIds); });
    ev.offers.forEach((o) => { if (o.orgId === orgId) o.orgId = replacementId || null; });
    ev.settings.intro.orgIds = swap(ev.settings.intro.orgIds);
    if (ev.settings.members && ev.settings.members.orgId === orgId) ev.settings.members.orgId = replacementId || null;
    ((ev.settings.donation && ev.settings.donation.options) || []).forEach((o) => { if (o.orgId === orgId) o.orgId = replacementId || null; });
  }

  // Live: Änderungen anderer Geräte (z. B. Ausverkauft an der Bar) übernehmen, wenn nichts ungespeichert ist.
  CB.checkClock();
  CB.live({
    onChange: async (msg) => {
      if (msg.topic !== 'event' || state.dirty || !state.draft || msg.eventId !== state.draft.id) return;
      const { event } = await api(`/api/admin/events/${state.draft.id}`);
      state.saved = event; state.draft = clone(event);
      if (!['basics'].includes(state.section) && !main.contains(document.activeElement)) render();
    },
    pollMs: 30000,
  });

  (async () => {
    await loadEvents();
    await loadEvent(state.selectedId);
    await loadCatalog();
    state.section = state.draft ? 'overview' : 'events';
    render();
  })().catch((err) => { main.innerHTML = String(html`<p class="banner banner-danger">${err.message}</p>`); });
  void esc;
})();
