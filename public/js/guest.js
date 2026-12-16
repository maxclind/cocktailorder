'use strict';
// Gästeansicht für Stand-iPad (/kiosk) und Gästehandy (/m).

(() => {
  const { html, raw, api, uuid, qrUrl, fill, joinNames } = CB;
  const params = new URLSearchParams(location.search);
  const MODE = CB.page === '/m' ? 'mobile' : 'kiosk';
  const PREVIEW_EVENT = params.get('eventId');
  const PENDING_KEY = `cb.pending.${MODE}`;
  const MY_ORDERS_KEY = 'cb.myOrders';
  const DEPOSITS_KEY = 'cb.deposits'; // Bestellungen dieses Handys, für die noch Pfand offen sein kann
  const CLIENT_KEY = 'cb.clientId';
  const MEMBER_KEY = 'cb.member';
  const GROUP_KEY = 'cb.guestGroup';
  const CART_KEY = 'cb.cart'; // Handy: Warenkorb übersteht Neuladen
  const app = document.getElementById('app');

  const state = {
    event: null,
    online: null, // Bezahlen am Handy: { key, url, loading, error }
    screen: 'loading', // loading | intro | menu | closed | pending | confirm
    category: 'all',
    modal: null, // { type: 'detail'|'summary', drinkId }
    deposits: [], // Handy: eigene Bestellungen mit Pfand [{ number, receiptUrl, units (offen), returns, currency }]
    callName: '',
    submitting: false,
    order: null,
    pending: loadJson(PENDING_KEY),
    pendingMessage: '',
    online: true,
    error: '',
    countdown: 0,
    member: MODE === 'mobile' ? loadJson(MEMBER_KEY) : null, // { code, firstName, drinksPerOrder, left }
    extraItems: [], // weitere Drinks einer Mitgliederbestellung (für Gäste)
    cart: MODE === 'mobile' ? (loadJson(CART_KEY) || []) : [], // Warenkorb bei mehreren Artikeln pro Bestellung: [{ id, choice }]
    memberError: '',
    group: MODE === 'mobile' ? loadJson(GROUP_KEY) : null, // { code, name, label, welcomeText, from, until }
    clockOffset: 0, // Serverzeit - Gerätezeit
  };

  let countdownTimer = null;
  let idleTimer = null;
  let resolveTimer = null;

  function loadJson(key) {
    try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; }
  }
  function saveJson(key, v) {
    try { if (v == null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(v)); } catch { /* Privatmodus */ }
  }
  function clientId() {
    let id = localStorage.getItem(CLIENT_KEY);
    if (!id) { id = uuid(); try { localStorage.setItem(CLIENT_KEY, id); } catch { /* egal */ } }
    return id;
  }

  const ev = () => state.event;
  const drinkById = (id) => (ev() ? ev().drinks.find((d) => d.id === id) : null);
  // Bevorzugte Gruppe: persönlicher Code (state.member) oder Gruppenlink (state.group).
  // Beide tragen die Gruppe mit Zeitfenster (group.from/until leer = ganze Veranstaltung).
  const acc = () => {
    const p = ev() && ev().priority;
    if (state.member && state.member.group && p && p.personal) return state.member;
    if (state.group && state.group.group && p && p.link) return state.group;
    return null;
  };
  const accGroup = () => (acc() ? acc().group : null);
  const serverNow = () => Date.now() + state.clockOffset;
  // Ehrengast-Gruppe: Vorzug nur innerhalb des Zeitfensters der Gruppe.
  const groupState = () => {
    const g = accGroup();
    if (!g) return null;
    if (!g.from || !g.until) return 'active';
    const now = serverNow();
    if (now < Date.parse(g.from)) return 'before';
    if (now >= Date.parse(g.until)) return 'after';
    return 'active';
  };
  const privileged = () => groupState() === 'active';
  const isMember = () => privileged() && acc() === state.member;
  const exclusive = () => CB.exclusiveState(ev() && ev().exclusiveWindows, state.clockOffset);
  const canOrder = () => {
    const e = ev();
    if (!e) return false;
    if (MODE === 'mobile' && !e.mobileOrdering && !privileged()) return false;
    if (exclusive().active && !privileged()) return false;
    const accepting = e.acceptingOrders || (privileged() && accGroup().allowWhenPaused && e.status !== 'closed');
    return accepting && (e.status === 'open' || e.preview);
  };

  // -------------------------------------------------------------------------
  // Mitglieder: persönlicher Link /m?mitglied=CODE

  function takeMemberCodeFromUrl() {
    if (MODE !== 'mobile') return null;
    const code = params.get('mitglied');
    if (!code) return null;
    // Code aus der Adresszeile entfernen, damit er nicht versehentlich mit geteilt wird.
    params.delete('mitglied');
    const q = params.toString();
    history.replaceState(null, '', location.pathname + (q ? `?${q}` : ''));
    return code;
  }

  async function checkMember(code, { silent = false } = {}) {
    try {
      const r = await api('/api/guest/member-check', { method: 'POST', body: { code, eventId: PREVIEW_EVENT || undefined } });
      state.member = { code, firstName: r.member.firstName, organization: r.member.organization, group: r.group, left: r.member.left };
      saveJson(MEMBER_KEY, state.member);
      state.memberError = '';
      if (!state.callName) state.callName = r.member.firstName || '';
      return true;
    } catch (err) {
      if (err.network || err.status >= 500) return !!state.member; // später erneut prüfen
      if (err.data && err.data.code === 'member_off') {
        // Mitgliederbestellung bei dieser Veranstaltung aus: Code behalten, nur nicht nutzen.
        if (!silent) CB.toast(err.message, 'info', 6000);
        return false;
      }
      state.member = null;
      saveJson(MEMBER_KEY, null);
      state.memberError = err.message;
      if (!silent) CB.toast(err.message, 'error', 6000);
      return false;
    }
  }

  // Ehrengäste: Gruppenlink /m?gruppe=CODE
  function takeGroupCodeFromUrl() {
    if (MODE !== 'mobile') return null;
    const code = params.get('gruppe');
    if (!code) return null;
    params.delete('gruppe');
    const q = params.toString();
    history.replaceState(null, '', location.pathname + (q ? `?${q}` : ''));
    return code;
  }

  async function checkGroup(code, { silent = false } = {}) {
    try {
      const r = await api('/api/guest/group-check', { method: 'POST', body: { code, clientId: clientId(), eventId: PREVIEW_EVENT || undefined } });
      state.group = { code, group: r.group, left: r.group.left };
      saveJson(GROUP_KEY, state.group);
      if (!silent) {
        const st = r.group.state;
        CB.toast(st === 'active' ? `Willkommen, ${r.group.name}! Ihr bestellt${r.group.until ? ` bis ${CB.fmtTime(r.group.until)} Uhr` : ''} bevorzugt.`
          : st === 'before' ? `Euer bevorzugter Zugang (${r.group.name}) gilt ab ${CB.fmtTime(r.group.from)} Uhr.`
            : 'Euer Zeitfenster ist vorbei. Du kannst ganz normal bestellen.', st === 'active' ? 'success' : 'info', 6000);
      }
      return true;
    } catch (err) {
      if (err.network || err.status >= 500) return !!state.group;
      state.group = null;
      saveJson(GROUP_KEY, null);
      if (!silent) CB.toast(err.message, 'error', 6000);
      return false;
    }
  }

  function welcomeToast() {
    const g = state.member.group;
    const name = state.member.firstName ? `, ${state.member.firstName}` : '';
    if (groupState() === 'before') return `Willkommen${name}! Du bestellst ab ${CB.fmtTime(g.from)} Uhr bevorzugt (${g.name}).`;
    return `Willkommen${name}! Du bestellst als ${g.label}.`;
  }

  // Zeitfenster beginnen und enden ohne Änderung am Server: regelmäßig neu zeichnen.
  let windowKey = '';
  function windowSignature() {
    const x = exclusive();
    return [groupState(), x.active ? x.active.from : '', x.soon ? x.soon.from : ''].join('|');
  }
  setInterval(() => {
    if (!ev() || state.screen !== 'menu' || state.submitting) return;
    const sig = windowSignature();
    if (sig !== windowKey) { windowKey = sig; render(); }
  }, 15000);

  // -------------------------------------------------------------------------
  // Laden

  async function loadEvent() {
    try {
      const q = PREVIEW_EVENT ? `?eventId=${encodeURIComponent(PREVIEW_EVENT)}` : '';
      const { event } = await api(`/api/guest/event${q}`);
      const first = !state.event;
      state.event = event;
      if (event && event.serverTime) state.clockOffset = Date.parse(event.serverTime) - Date.now();
      state.online = true;
      if (!event || event.status === 'closed' || (event.status === 'draft' && !event.preview)) {
        if (!['pending', 'confirm'].includes(state.screen)) state.screen = 'closed';
      } else if (first || state.screen === 'closed' || state.screen === 'loading') {
        if (state.pending) state.screen = 'pending';
        else if (MODE === 'mobile' && restoreMobileOrder()) state.screen = 'confirm';
        else state.screen = startScreen();
        if (first) refreshDeposits();
      }
      document.title = event ? `${event.name} · Bestellen` : 'Bestellen';
      render();
      if (state.screen === 'pending') resolvePending();
      if (first && MODE === 'mobile' && event && event.priority && event.priority.personal) {
        const fromUrl = takeMemberCodeFromUrl();
        const code = fromUrl || (state.member && state.member.code);
        if (code && await checkMember(code, { silent: !fromUrl })) {
          if (fromUrl) CB.toast(welcomeToast(), 'success', 5000);
          render();
        }
      } else if (first) takeMemberCodeFromUrl();
      if (first && MODE === 'mobile' && event && event.priority && event.priority.link) {
        const fromUrl = takeGroupCodeFromUrl();
        const code = fromUrl || (state.group && state.group.code);
        if (code && await checkGroup(code, { silent: !fromUrl })) render();
      } else if (first) takeGroupCodeFromUrl();
      windowKey = windowSignature();
    } catch (err) {
      state.online = false;
      if (state.screen === 'loading') {
        app.innerHTML = String(html`<div class="closed-screen"><h2>Keine Verbindung</h2><p class="muted">Der Standserver ist gerade nicht erreichbar. Wir versuchen es automatisch weiter.</p></div>`);
      } else render();
    }
  }

  function startScreen() {
    const e = ev();
    if (MODE === 'mobile') return 'menu';
    return e && e.intro && e.intro.type !== 'none' ? 'intro' : 'menu';
  }

  // -------------------------------------------------------------------------
  // Darstellung

  function sponsorBlock(drink, { big = false } = {}) {
    const logos = drink.sponsors.filter((s) => s.logoUrl);
    return html`<div class="sponsor ${big ? 'sponsor-box' : ''}">
      ${logos.length ? html`<span class="sponsor-logos">${logos.map((s) => html`<img src="${s.logoUrl}" alt="">`)}</span>` : ''}
      <span class="${big ? 'sponsor-text' : ''}">${drink.sponsorLine}</span>
    </div>`;
  }

  // Preisangabe (Endpreis inkl. MwSt.) und Menge
  function priceLine(d) {
    const parts = [priceTextOf(d), d.volume, d.depositText].filter(Boolean);
    return parts.length ? html`<div class="drink-price">${parts.join(' · ')}</div>` : '';
  }
  // Pflichthinweise über der Karte: nur Kartenzahlung, Jugendschutz
  function legalNotes(shown) {
    const items = shown || (ev() && ev().drinks) || [];
    const paid = items.some((d) => d.priceCents > 0 || d.depositCents > 0);
    const alcohol = items.some((d) => (d.kind || 'drink') === 'drink' && !d.alcoholFree);
    return html`${paid ? html`<p class="pay-note">💳 Bezahlung nur mit Karte oder Handy, kein Bargeld. Alle Preise sind Endpreise.</p>` : ''}${alcohol ? html`<p class="age-note">🔞 Alkoholische Drinks gibt es nur ab 18 Jahren. Bitte Ausweis bereithalten.</p>` : ''}`;
  }

  function topBar() {
    const e = ev();
    return html`
      ${e && e.preview ? html`<div class="preview-flag">Vorschau · Bestellungen werden als Test markiert (T-Nummern)</div>` : ''}
      <header class="guest-top">
        <h1>${e ? e.name : 'Drinks'}</h1>
        <span class="spacer"></span>
        ${privileged() ? html`<span class="member-badge" title="${accGroup().name}: bevorzugte Bestellung">★ ${accGroup().label}${isMember() && state.member.firstName ? html` · ${state.member.firstName}` : ''}</span>` : ''}
        ${!state.online ? html`<span class="conn conn-bad">Keine Verbindung</span>` : ''}
        ${MODE === 'mobile' && state.deposits.length ? html`<button class="btn btn-sm deposit-btn" data-act="pfand">♻️ ${depositUnits() ? `Pfand zurückholen (${depositUnits()})` : 'Pfand erledigt ✓'}</button>` : ''}
        ${state.screen === 'menu' && MODE === 'kiosk' && e && e.intro.type !== 'none' ? html`<button class="btn btn-sm btn-ghost" data-act="intro">Zurück zum Start</button>` : ''}
      </header>`;
  }

  function renderIntro() {
    const e = ev();
    const intro = e.intro;
    const orgs = (intro.orgIds || []).map((id) => e.organizations.find((o) => o.id === id)).filter(Boolean);
    let media = '';
    if (intro.type === 'video' && intro.mediaUrl) {
      media = html`<div class="video-wrap" id="videoWrap">
        <video class="intro-media" id="introVideo" src="${intro.mediaUrl}" ${raw(intro.posterUrl ? `poster="${CB.esc(intro.posterUrl)}"` : '')} muted playsinline loop autoplay preload="auto">
          ${intro.captionsUrl ? html`<track kind="captions" srclang="de" label="Deutsch" src="${intro.captionsUrl}" default>` : ''}
        </video>
        <div class="video-start hidden" id="videoStart"><button class="btn btn-lg" data-act="play">▶ Video starten</button></div>
      </div>`;
    } else if (intro.type === 'image' && intro.mediaUrl) {
      media = html`<img class="intro-image" src="${intro.mediaUrl}" alt="">`;
    }
    return html`${topBar()}<section class="intro"><div class="intro-inner">
      ${media}
      ${intro.title ? html`<h2>${intro.title}</h2>` : ''}
      ${intro.text ? html`<p class="lead ${intro.type === 'video' ? 'video-caption' : ''}">${intro.text}</p>` : ''}
      ${orgs.length ? html`<div class="intro-orgs">${orgs.map((o) => html`<div class="card">
          ${o.logoUrl ? html`<img src="${o.logoUrl}" alt="${o.name}">` : ''}
          <h3>${o.name}</h3>${o.description ? html`<p class="muted">${o.description}</p>` : ''}</div>`)}</div>` : ''}
      <div class="intro-actions"><button class="btn btn-primary btn-xl" data-act="menu">${((ev() && ev().drinks) || []).every(isDrink) ? 'Zur Getränkekarte' : 'Zur Karte'}</button></div>
    </div></section>`;
  }

  function renderMenu() {
    const e = ev();
    const cats = e.categories.filter((c) => e.drinks.some((d) => d.categoryId === c.id));
    const drinks = e.drinks.filter((d) => state.category === 'all' || (state.category === 'af' ? isDrink(d) && d.alcoholFree : d.categoryId === state.category));
    const hasAf = e.drinks.some((d) => isDrink(d) && d.alcoholFree);
    let notice = '';
    const x = exclusive();
    if (x.active && !privileged()) {
      notice = html`<div class="banner banner-warn exclusive-banner" role="status"><strong>★ ${x.active.message}</strong>
        ${MODE === 'kiosk' ? html`<br>Mitglieder und Ehrengäste bestellen mit ihrem persönlichen Link am Handy oder direkt an der Theke.` : html`<br>Du hast einen persönlichen Link oder Gruppenlink? Öffne ihn bitte noch einmal.`}</div>`;
    } else if (x.soon && !privileged()) {
      notice = html`<p class="banner banner-info exclusive-banner" role="status">Hinweis: ${x.soon.message}</p>`;
    } else if (!canOrder() && !e.acceptingOrders) notice = html`<p class="banner banner-warn">${e.texts.pauseMessage}</p>`;
    else if (!canOrder() && MODE === 'mobile' && !e.mobileOrdering) notice = html`<p class="banner banner-warn">Die Handybestellung ist gerade nicht aktiv. Bitte bestell am iPad am Stand.</p>`;
    const a = acc();
    const g = accGroup();
    const gs = groupState();
    const hello = a && a === state.member ? html`Hallo${state.member.firstName ? html` ${state.member.firstName}` : ''}!` : html`Willkommen, ${g ? g.name : ''}!`;
    const logout = a && a === state.member ? html` <button class="btn btn-sm btn-ghost" data-act="member-logout">Nicht ich?</button>` : '';
    const memberInfo = gs === 'active'
      ? html`<div class="banner member-banner"><strong>★ ${hello}</strong> ${g.welcomeText}${g.until ? html` <span class="muted">Bis ${CB.fmtTime(g.until)} Uhr.</span>` : ''}${logout}</div>`
      : gs === 'before'
        ? html`<p class="banner banner-info">Dein bevorzugter Zugang (${g.name}) gilt von ${CB.fmtTime(g.from)} bis ${CB.fmtTime(g.until)} Uhr. Bis dahin bestellst du wie alle Gäste.${logout}</p>`
        : MODE === 'mobile' && e.priority && e.priority.personal && !state.member
          ? html`<p class="member-entry"><button class="btn btn-sm btn-ghost" data-act="member-enter">★ ${e.priority.personalLabel}${e.priority.orgNames.length ? html` bei ${CB.joinNames(e.priority.orgNames)}` : ''}? Code eingeben</button></p>`
          : '';
    return html`${topBar()}<main class="guest-main">
      ${notice}
      ${memberInfo}
      <nav class="cats" aria-label="Kategorien">
        <button aria-pressed="${state.category === 'all'}" data-cat="all">Alle</button>
        ${cats.map((c) => html`<button aria-pressed="${state.category === c.id}" data-cat="${c.id}">${c.name}</button>`)}
        ${hasAf && !cats.some((c) => /alkoholfrei/i.test(c.name)) ? html`<button aria-pressed="${state.category === 'af'}" data-cat="af">Alkoholfrei</button>` : ''}
      </nav>
      ${legalNotes(drinks)}
      <div class="menu">${drinks.map((d) => html`
        <button class="drink ${d.soldOut ? 'soldout' : ''}" data-drink="${d.id}" aria-label="${d.name}${d.soldOut ? ', ausverkauft' : ''}">
          ${d.imageUrl ? html`<img class="drink-img" src="${d.imageUrl}" alt="">` : html`<div class="drink-noimg" aria-hidden="true">${KIND_ICON[d.kind] || (d.alcoholFree ? '🥤' : '🍹')}</div>`}
          <div class="drink-body">
            <div class="row"><span class="drink-name">${d.name}</span>${d.alcoholFree ? html`<span class="pill badge-af">alkoholfrei</span>` : ''}${d.soldOut ? html`<span class="pill pill-danger">ausverkauft</span>` : ''}</div>
            <div class="drink-desc">${d.shortDescription}</div>
            ${priceLine(d)}
            ${d.ingredients.length ? html`<div class="small muted">${d.kind === 'merch' ? '' : 'Zutaten: '}${d.ingredients.join(', ')}</div>` : ''}
            ${d.kind !== 'merch' && allergenText(d) ? html`<div class="small muted">Allergene: ${allergenText(d)}</div>` : ''}
            ${(d.additiveTexts || []).length ? html`<div class="small muted">${d.additiveTexts.join(', ')}</div>` : ''}
            <div class="drink-sponsor">${sponsorBlock(d)}</div>
          </div>
        </button>`)}
      </div>
      ${drinks.length === 0 ? html`<p class="empty">In dieser Kategorie gibt es gerade ${e.drinks.every(isDrink) ? 'keine Drinks' : 'nichts'}.</p>` : ''}
      ${privacyLink()}
      ${cartMode() && state.cart.length ? html`<div class="cart-spacer"></div>` : ''}
    </main>${renderCartBar()}${renderModal()}`;
  }

  // Mitglieder dürfen je nach Einstellung weitere Drinks für Gäste dazu bestellen.
  function extraSlots() {
    if (!privileged()) return 0;
    const per = Math.max(1, accGroup().drinksPerOrder || 1);
    const left = acc().left == null ? Infinity : acc().left;
    return Math.max(0, Math.min(per, left) - 1);
  }
  function renderExtraDrinks(main) {
    const slots = extraSlots();
    if (!slots) return '';
    const avail = ev().drinks.filter((x) => !x.soldOut);
    return html`<div class="extra-drinks">
      <p style="margin:.75rem 0 .25rem"><strong>Jemanden auf einen Drink einladen?</strong> Als Mitglied kannst du ${slots === 1 ? 'einen weiteren Drink' : `bis zu ${slots} weitere Drinks`} für einen Gast am Stand dazu bestellen.</p>
      ${Array.from({ length: slots }, (_, i) => html`<label class="extra-row"><span>Drink für Gast${slots > 1 ? ` ${i + 1}` : ''}</span>
        <select data-extra="${i}"><option value="">– kein weiterer Drink –</option>${avail.map((x) => html`<option value="${x.id}" ${state.extraItems[i] === x.id ? 'selected' : ''}>${x.name}${x.id === main.id ? ' (gleicher Drink)' : ''}</option>`)}</select></label>`)}
    </div>`;
  }

  function renderMemberModal() {
    const e = ev();
    return html`<div class="sheet-backdrop" data-act="close-modal"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="dlgTitle">
      <h2 id="dlgTitle">★ Mit persönlichem Code bestellen</h2>
      <p>Gib deinen persönlichen Code ein. Du findest ihn in der Einladung${e.priority.orgNames.length ? html` von ${CB.joinNames(e.priority.orgNames)}` : ''}. Am einfachsten öffnest du direkt deinen persönlichen Link oder scannst den QR-Code daraus.</p>
      <form id="memberForm" class="stack" autocomplete="off">
        <div class="field">
          <label for="memberCode">Mitgliedscode</label>
          <input id="memberCode" name="memberCode" maxlength="20" placeholder="z. B. ABCD-2345" autocapitalize="characters" spellcheck="false" enterkeyhint="go" required>
        </div>
        ${state.memberError ? html`<p class="banner banner-danger">${state.memberError}</p>` : ''}
        <div class="sheet-actions">
          <button type="button" class="btn btn-lg" data-act="close-modal">Abbrechen</button>
          <button type="submit" class="btn btn-primary btn-lg">Code prüfen</button>
        </div>
      </form>
    </div></div>`;
  }

  // Datenschutzhinweis (Text pro Veranstaltung, Administration → Datenschutz & Löschfrist)
  const privacyLink = () => (ev() && ev().privacyText ? html`<p class="privacy-link"><button type="button" data-act="privacy">Datenschutz</button></p>` : '');
  function renderPrivacyModal() {
    return html`<div class="sheet-backdrop" data-act="close-modal"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="dlgTitle">
      <h2 id="dlgTitle">Datenschutz</h2>
      <p class="privacy-text">${ev().privacyText}</p>
      <div class="sheet-actions"><button type="button" class="btn btn-lg btn-primary" data-act="close-modal">${state.modal.returnTo ? 'Zurück zur Bestellung' : 'Schließen'}</button></div>
    </div></div>`;
  }

  // Größe, Stärke, ohne Alkohol (nur mit Cocktailmaschine und Drinks mit Mengen)
  function choiceOptions(d) {
    const m = ev().machine;
    if (!m || !d.choices) return null;
    const sizes = m.sizes || []; const strengths = m.strengths || [];
    const virgin = !d.alcoholFree && d.choices.virgin;
    if (sizes.length < 2 && strengths.length < 2 && !virgin) return null;
    return { sizes, strengths, virgin };
  }
  function currentChoice(d) {
    const o = choiceOptions(d);
    if (!o) return null;
    const c = state.choice || {};
    const size = o.sizes.find((x) => x.id === c.sizeId) || o.sizes[0];
    const strength = o.strengths.find((x) => x.id === c.strengthId) || o.strengths[0];
    return { sizeId: size && size.id, strengthId: strength && strength.id, virgin: !!(o.virgin && c.virgin), size, strength };
  }
  function choiceLabel(d) {
    const c = currentChoice(d);
    if (!c) return '';
    const o = choiceOptions(d);
    const parts = [];
    if (o.sizes.length > 1 && c.size) parts.push(c.size.label);
    if (c.virgin) parts.push('ohne Alkohol');
    else if (o.strengths.length > 1 && c.strength) parts.push(c.strength.label);
    return parts.join(' · ');
  }
  function renderChoices(d) {
    const o = choiceOptions(d);
    if (!o) return '';
    const c = currentChoice(d);
    const seg = (kind, list) => html`<div class="choice-seg" role="radiogroup">${list.map((x) => html`<button type="button" class="btn ${c[kind] === x.id && !(kind === 'strengthId' && c.virgin) ? 'btn-primary' : ''}" data-act="choice" data-kind="${kind}" data-value="${x.id}" aria-pressed="${c[kind] === x.id}">${x.label}${x.volumeMl ? html` <small>${x.volumeMl} ml</small>` : ''}</button>`)}</div>`;
    return html`<div class="choices stack" style="margin-top:1rem">
      ${o.sizes.length > 1 ? html`<div><h3 style="margin:.25rem 0">Größe</h3>${seg('sizeId', o.sizes)}</div>` : ''}
      ${o.strengths.length > 1 || o.virgin ? html`<div><h3 style="margin:.25rem 0">Stärke</h3>${o.strengths.length > 1 ? seg('strengthId', o.strengths) : ''}
        ${o.virgin ? html`<button type="button" class="btn ${c.virgin ? 'btn-primary' : ''}" data-act="choice" data-kind="virgin" aria-pressed="${c.virgin}" style="margin-top:.4rem">ohne Alkohol</button>` : ''}</div>` : ''}
    </div>`;
  }

  // --- Warenkorb (nur wenn mehr als ein Artikel pro Bestellung erlaubt ist)
  const cartMode = () => !!ev() && (ev().maxItemsPerOrder || 1) > 1;
  const isDrink = (d) => (d.kind || 'drink') === 'drink';
  const KIND_ICON = { snack: '🥨', food: '🍽️', merch: '🎁' };
  const allergenText = (d) => [...(d.allergenNames || []), d.allergens].filter(Boolean).join(', ');
  function cartLimits() {
    const e = ev();
    const items = e.maxItemsPerOrder || 1;
    if (privileged()) {
      const g = accGroup();
      const left = acc().left == null ? Infinity : acc().left;
      const drinks = Math.max(0, Math.min(Math.max(1, g.drinksPerOrder || 1), left));
      return { items: Math.max(items, drinks), drinks };
    }
    return { items, drinks: Math.min(items, e.maxDrinksPerOrder || 1) };
  }
  function cartBlock(d) {
    const lim = cartLimits();
    const items = state.cart.map((x) => drinkById(x.id)).filter(Boolean);
    if (items.length >= lim.items) return `Mehr als ${lim.items} Artikel gehen nicht in eine Bestellung.`;
    if (isDrink(d) && items.filter(isDrink).length >= lim.drinks) return lim.drinks === 1 ? 'Pro Bestellung gibt es einen Drink. Er liegt schon im Warenkorb.' : `Pro Bestellung gibt es höchstens ${lim.drinks} Drinks.`;
    if (d.maxPerOrder && state.cart.filter((x) => x.id === d.id).length >= d.maxPerOrder) return `Von ${d.name} gibt es höchstens ${d.maxPerOrder} pro Bestellung.`;
    return '';
  }
  const money = (cents) => new Intl.NumberFormat('de-DE', { style: 'currency', currency: ev().currency || 'EUR' }).format((cents || 0) / 100);
  // Rabatt der bevorzugten Gruppe (nur im Zeitfenster; der Server rechnet beim Bestellen genauso)
  const discountOf = (d) => {
    if (!d || !d.priceCents || !privileged()) return null;
    const dc = accGroup().discount;
    const cents = dc && dc.prices ? dc.prices[d.id] : null;
    return cents == null || cents >= d.priceCents ? null : { cents, label: dc.label };
  };
  const payPrice = (d) => { const r = discountOf(d); return r ? r.cents : ((d && d.priceCents) || 0); };
  // Preistext mit Rabatt: „4,50 € statt 6,00 € (−25 % Mitglied)“
  const priceTextOf = (d) => { const r = discountOf(d); return r ? `${money(r.cents)} statt ${d.priceText} (${r.label})` : d.priceText; };
  const cartTotal = () => state.cart.reduce((n, x) => { const d = drinkById(x.id) || {}; return n + payPrice(d) + (d.depositCents || 0); }, 0);
  function choiceLabelOf(d, c) {
    if (!c) return '';
    const o = choiceOptions(d);
    if (!o) return '';
    const size = o.sizes.find((x) => x.id === c.sizeId);
    const strength = o.strengths.find((x) => x.id === c.strengthId);
    const parts = [];
    if (o.sizes.length > 1 && size) parts.push(size.label);
    if (c.virgin) parts.push('ohne Alkohol');
    else if (o.strengths.length > 1 && strength) parts.push(strength.label);
    return parts.join(' · ');
  }
  function renderCartBar() {
    if (!cartMode() || !state.cart.length || state.modal) return '';
    const total = cartTotal();
    return html`<div class="cart-bar" role="region" aria-label="Warenkorb">
      <span class="cart-count">🛒 ${state.cart.length} ${state.cart.length === 1 ? 'Artikel' : 'Artikel'}${total ? html` · <strong>${money(total)}</strong>` : ''}</span>
      <span class="spacer"></span>
      <button class="btn btn-primary btn-lg" data-act="cart">Weiter zur Bestellung</button>
    </div>`;
  }
  function renderCart() {
    const total = cartTotal();
    const blocked = !canOrder() || state.cart.some((x) => { const d = drinkById(x.id); return !d || d.soldOut; });
    return html`<div class="sheet-backdrop" data-act="close-modal"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="dlgTitle">
      <h2 id="dlgTitle">Deine Bestellung</h2>
      ${privileged() ? html`<p class="member-note">★ ${accGroup().name}: Wir bereiten deine Bestellung bevorzugt zu.</p>` : ''}
      <ul class="cart-list">${state.cart.map((x, i) => {
        const d = drinkById(x.id);
        if (!d) return '';
        const label = choiceLabelOf(d, x.choice);
        return html`<li class="cart-line"><div><strong>${d.name}</strong>${label ? html` <span class="choice-text">${label}</span>` : ''}${d.soldOut ? html` <span class="pill pill-danger">ausverkauft</span>` : ''}<div class="small muted">${d.priceText || d.depositText ? [priceTextOf(d), d.volume, d.depositText].filter(Boolean).join(' · ') : d.sponsorLine}</div></div>
          <button type="button" class="btn btn-sm btn-ghost" data-act="cart-remove" data-index="${i}" aria-label="${d.name} entfernen">Entfernen</button></li>`;
      })}</ul>
      ${total ? html`<p class="cart-total">Zu zahlen: <strong>${money(total)}</strong><br><span class="small muted pay-hint">${payHintText()}</span>${state.cart.some((x) => (drinkById(x.id) || {}).depositCents > 0) ? html`<br><span class="small muted deposit-hint">♻️ Pfand gibt es nur auf die Karte zurück, mit der bezahlt wurde. Die Gutschrift kann einige Tage dauern.</span>` : ''}</p>` : ''}
      <form id="orderForm" class="stack" style="margin-top:1rem" autocomplete="off">
        <div class="field">
          <label for="callName">Wie dürfen wir dich bei der Abholung rufen?</label>
          <input id="callName" name="callName" maxlength="30" value="${state.callName}" placeholder="Vorname oder Spitzname (freiwillig)" autocapitalize="words" enterkeyhint="send">
        </div>
        ${privacyLink()}
        ${state.error ? html`<p class="banner banner-danger">${state.error}</p>` : ''}
        <div class="sheet-actions">
          <button type="button" class="btn btn-lg" data-act="close-modal" ${state.submitting ? 'disabled' : ''}>Noch etwas auswählen</button>
          <button type="submit" class="btn btn-primary btn-xl" ${state.submitting || blocked || !state.cart.length ? 'disabled' : ''} aria-busy="${state.submitting}">
            ${state.submitting ? html`<span class="spinner" style="width:24px;height:24px;border-width:3px;margin:0"></span> Wird gesendet …` : total && ev().payOnline ? 'Zahlungspflichtig bestellen' : 'Jetzt bestellen'}
          </button>
        </div>
      </form>
    </div></div>`;
  }

  // Pfand-QR am Handy: Die Bar scannt ihn und erstattet das Pfand auf die Karte der Bestellung.
  const depositUnits = () => state.deposits.reduce((n, d) => n + d.units, 0);
  const timeOf = (iso) => new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  // Bestätigung je Rückgabe: Nachweis für den Gast, falls die Gutschrift ausbleibt (Beleg nennt dasselbe)
  const depositReturned = (d) => (d.returns || []).map((r) => html`<p class="deposit-done">✓ ${r.units} Becher zurückgegeben, ${timeOf(r.at)} Uhr: ${money(r.cents)} ${r.external ? 'am Kartengerät erstattet' : 'auf die Karte erstattet'}</p>`);
  const depositQr = (d) => html`<div class="deposit-entry">
    ${d.units > 0 ? html`<div class="deposit-qr"><img class="qr" src="${qrUrl(location.origin + d.receiptUrl)}" alt="Pfand-QR für Bestellung ${d.number}"><div><strong>${d.number} · Pfand offen für ${d.units} Becher</strong></div></div>` : html`<strong>${d.number}</strong>`}
    ${d.held ? html`<p class="deposit-wait">✓ ${d.held} Becher zurückgegeben und vermerkt. Die Erstattung auf deine Karte folgt, das Team kümmert sich darum.</p>` : ''}
    ${depositReturned(d)}
    ${(d.donations || []).map((r) => html`<p class="deposit-done">💚 Pfand für ${r.units} Becher gespendet, ${timeOf(r.at)} Uhr. Danke!</p>`)}
    ${d.units > 0 && d.key && d.picked ? (d.requested
      ? html`<div class="deposit-request"><p class="deposit-wait">🙋 Rückgabe angemeldet: ${d.requested} Becher. Stell ${d.requested === 1 ? 'ihn' : 'sie'} an die Rückgabe an der Bar. Sobald das Team bestätigt, steht hier die Erstattung. Die Anmeldung gilt 15 Minuten.</p><button class="btn btn-sm btn-ghost" data-act="pfand-request" data-key="${d.key}" data-units="0">Anmeldung zurücknehmen</button></div>`
      : html`<div class="deposit-request row">${d.units > 1 ? html`<select data-request-units="${d.key}" aria-label="Anzahl Becher">${Array.from({ length: d.units }, (_, i) => html`<option value="${i + 1}" ${i + 1 === d.units ? 'selected' : ''}>${i + 1} Becher</option>`)}</select>` : ''}<button class="btn btn-primary" data-act="pfand-request" data-key="${d.key}" data-units="${d.units}">🙋 Rückgabe anmelden</button></div><p class="small muted" style="margin:.2rem 0 0">Ohne Anstehen: anmelden, Becher an die Rückgabe stellen, die Bar bestätigt.</p>`) : ''}
    ${d.units > 0 && d.key && d.picked && !d.requested && !d.held && ev().depositDonation ? (state.confirmDonate === d.key
      ? html`<div class="deposit-donate"><p style="margin:.2rem 0"><strong>Pfand für ${d.units} Becher wirklich spenden?</strong> Du bekommst dann nichts erstattet. Den Becher bitte an der Bar oder in der Sammelbox abgeben.</p><div class="row"><button class="btn btn-primary" data-act="pfand-donate-yes" data-key="${d.key}">Ja, spenden</button><button class="btn" data-act="pfand-donate-no">Nein</button></div></div>`
      : html`<p style="margin:.4rem 0 0"><button class="btn btn-sm" data-act="pfand-donate" data-key="${d.key}">💚 Pfand spenden statt zurückholen</button></p>`) : ''}
    ${(d.returns || []).length ? html`<p class="small" style="margin:0"><a href="${d.receiptUrl}" target="_blank" rel="noopener">🧾 Beleg mit Rückgabe ansehen (Nachweis)</a></p>` : ''}
  </div>`;
  function renderDepositModal() {
    return html`<div class="sheet-backdrop" data-act="close-modal"><div class="sheet stack" role="dialog" aria-label="Pfand">
      <h2>♻️ Pfand</h2>
      ${depositUnits() ? html`<p>Bring den Becher zur Bar und zeig diesen Code. Das Pfand kommt auf die Karte zurück, mit der bezahlt wurde. Die Gutschrift kann einige Tage dauern.</p>` : html`<p>Kein Pfand mehr offen, danke! Eine Gutschrift auf der Karte kann einige Tage dauern. Der Beleg ist dein Nachweis.</p>`}
      ${state.deposits.map(depositQr)}
      ${depositUnits() ? html`<p class="small muted">Du bestellst noch einen Drink? Gib den Becher an der Bar ab, dann zahlst du kein neues Pfand.</p>` : ''}
      <div class="sheet-actions"><button class="btn btn-primary" data-act="close-modal">Schließen</button></div>
    </div></div>`;
  }

  function renderModal() {
    if (!state.modal) return '';
    if (state.modal.type === 'cart') return renderCart();
    if (state.modal.type === 'member') return renderMemberModal();
    if (state.modal.type === 'privacy') return renderPrivacyModal();
    if (state.modal.type === 'pfand') return renderDepositModal();
    const d = drinkById(state.modal.drinkId);
    if (!d) return '';
    const orderBlocked = !canOrder() || d.soldOut;
    if (state.modal.type === 'detail') {
      return html`<div class="sheet-backdrop" data-act="close-modal"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="dlgTitle">
        ${d.imageUrl ? html`<img class="drink-img" style="border-radius:12px;margin-bottom:1rem" src="${d.imageUrl}" alt="">` : ''}
        <h2 id="dlgTitle">${d.name}</h2>
        <p style="font-size:1.15rem">${d.shortDescription}</p>
        ${sponsorBlock(d, { big: true })}
        ${d.ingredients.length ? html`<h3 style="margin-top:1.25rem">${d.kind === 'merch' ? 'Details' : 'Zutaten'}</h3>
        <ul class="ingredients">${d.ingredients.map((i) => html`<li>${i}</li>`)}</ul>` : ''}
        ${priceLine(d)}
        ${isDrink(d) ? html`<p>${d.alcoholFree ? html`<strong>Alkoholfrei.</strong> ${d.alcoholNote}` : html`<strong>Enthält Alkohol, nur ab 18 Jahren.</strong> ${d.alcoholNote}`}</p>` : !d.alcoholFree && d.alcoholNote ? html`<p><strong>Enthält Alkohol.</strong> ${d.alcoholNote}</p>` : ''}
        ${d.kind !== 'merch' && allergenText(d) ? html`<p><strong>Allergene:</strong> ${allergenText(d)}</p>` : ''}
        ${(d.additiveTexts || []).length ? html`<p><strong>Hinweise:</strong> ${d.additiveTexts.join(', ')}</p>` : ''}
        ${d.story ? html`<h3>Warum gibt es ${isDrink(d) ? 'diesen Drink' : 'das'} bei uns?</h3><p class="story">${d.story}</p>` : ''}
        ${!d.soldOut ? renderChoices(d) : ''}
        ${d.soldOut ? html`<p class="banner banner-danger">Leider gerade ausverkauft. Schau gleich noch einmal vorbei.</p>` : ''}
        <div class="sheet-actions">
          <button class="btn btn-lg" data-act="close-modal">Zurück zur Karte</button>
          ${cartMode()
            ? html`<button class="btn btn-primary btn-lg" data-act="add" ${orderBlocked || cartBlock(d) ? 'disabled' : ''}>${d.soldOut ? 'Ausverkauft' : 'In den Warenkorb'}</button>`
            : html`<button class="btn btn-primary btn-lg" data-act="choose" ${orderBlocked ? 'disabled' : ''}>${d.soldOut ? 'Ausverkauft' : isDrink(d) ? 'Diesen Drink wählen' : 'Auswählen'}</button>`}
        </div>
        ${cartMode() && !d.soldOut && cartBlock(d) ? html`<p class="small muted" style="text-align:right;margin:.5rem 0 0">${cartBlock(d)}</p>` : ''}
      </div></div>`;
    }
    return html`<div class="sheet-backdrop" data-act="close-modal"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="dlgTitle">
      <h2 id="dlgTitle">Deine Bestellung</h2>
      <p style="font-size:1.6rem;font-weight:800;margin:.25rem 0">${d.name}</p>
      ${choiceLabel(d) ? html`<p class="choice-text" style="font-size:1.2rem;margin:0 0 .5rem">${choiceLabel(d)}</p>` : ''}
      ${sponsorBlock(d, { big: true })}
      ${d.priceText || d.depositText ? html`<p class="cart-total">Zu zahlen: <strong>${d.priceCents ? money(payPrice(d) + (d.depositCents || 0)) : d.depositText}</strong>${d.priceCents && d.depositCents ? html` <span class="small muted">(${money(payPrice(d))} + ${money(d.depositCents)} Pfand)</span>` : ''}${discountOf(d) ? html` <span class="small muted discount-hint">statt ${d.priceText}, ${discountOf(d).label}</span>` : ''}${d.volume ? html` <span class="small muted">· ${d.volume}</span>` : ''}<br><span class="small muted pay-hint">${payHintText()}</span>${d.depositCents > 0 ? html`<br><span class="small muted deposit-hint">♻️ Pfand gibt es nur auf die Karte zurück, mit der bezahlt wurde. Die Gutschrift kann einige Tage dauern.</span>` : ''}</p>` : ''}
      ${privileged() ? html`<p class="member-note">★ ${accGroup().name}: Wir bereiten deine Bestellung bevorzugt zu.</p>${renderExtraDrinks(d)}` : ''}
      <form id="orderForm" class="stack" style="margin-top:1.25rem" autocomplete="off">
        <div class="field">
          <label for="callName">Wie dürfen wir dich bei der Abholung rufen?</label>
          <input id="callName" name="callName" maxlength="30" value="${state.callName}" placeholder="Vorname oder Spitzname (freiwillig)" autocapitalize="words" enterkeyhint="send">
        </div>
        ${privacyLink()}
        ${state.error ? html`<p class="banner banner-danger">${state.error}</p>` : ''}
        <div class="sheet-actions">
          <button type="button" class="btn btn-lg" data-act="back-detail" ${state.submitting ? 'disabled' : ''}>Zurück</button>
          <button type="submit" class="btn btn-primary btn-xl" ${state.submitting || orderBlocked ? 'disabled' : ''} aria-busy="${state.submitting}">
            ${state.submitting ? html`<span class="spinner" style="width:24px;height:24px;border-width:3px;margin:0"></span> Wird gesendet …` : (d.priceCents || d.depositCents) && ev().payOnline ? 'Zahlungspflichtig bestellen' : isDrink(d) ? 'Drink bestellen' : 'Jetzt bestellen'}
          </button>
        </div>
      </form>
    </div></div>`;
  }

  function renderPending() {
    const p = state.pending;
    return html`${topBar()}<main class="guest-main"><div class="pending card">
      <div class="spinner"></div>
      <h2>Verbindung unterbrochen.</h2>
      <p style="font-size:1.2rem">Wir prüfen, ob deine Bestellung angekommen ist.</p>
      ${p ? html`<p class="muted">${p.itemName}${p.callName ? html` · für ${p.callName}` : ''}</p>` : ''}
      ${state.pendingMessage ? html`<p class="banner banner-warn">${state.pendingMessage}</p>` : ''}
      <div class="intro-actions">
        <button class="btn btn-primary btn-lg" data-act="retry">Erneut versuchen</button>
        <button class="btn btn-lg" data-act="abandon">Abbrechen</button>
      </div>
      <p class="small muted">Wenn du abbrichst und die Bestellung doch angekommen ist, bereitet die Bar sie trotzdem zu. Frag dann einfach an der Theke nach.</p>
    </div></main>`;
  }

  function renderConfirm() {
    const e = ev();
    const o = state.order;
    const greeting = o.callName ? fill(e.texts.confirmGreeting, { name: o.callName }) : 'Danke!';
    // Nur Drinks: „Dein Drink“, sonst (Snack, Speise, Fanartikel, gemischt) „Deine Bestellung“.
    const onlyDrinks = o.lines.length > 0 && o.lines.every((l) => (l.kind || 'drink') === 'drink');
    const what = onlyDrinks ? (o.lines.length > 1 ? 'Deine Drinks' : 'Dein Drink') : 'Deine Bestellung';
    const whatLower = what.replace(/^D/, 'd');
    const isAre = onlyDrinks && o.lines.length > 1 ? 'sind' : 'ist';
    const statusText = {
      new: 'Bestellung ist eingegangen.',
      in_progress: onlyDrinks ? `${what} ${isAre === 'sind' ? 'werden' : 'wird'} gerade gemixt.` : 'Deine Bestellung wird gerade vorbereitet.',
      ready: `${what} ${isAre} abholbereit! Komm zur Theke.`,
      picked_up: 'Ausgegeben. Prost!',
      cancelled: 'Diese Bestellung wurde storniert. Bitte frag an der Theke nach.',
    }[o.status];
    const offers = e.offers;
    return html`${topBar()}<main class="guest-main"><div class="confirm">
      <p style="font-size:1.4rem;margin:0">${greeting} Deine Bestellnummer:</p>
      <div class="number" aria-label="Bestellnummer ${o.number}">${o.number}</div>
      ${o.lines.map((l) => html`<p style="font-size:1.6rem;font-weight:800;margin:.25rem 0">${l.name}</p>${l.choiceText ? html`<p class="choice-text" style="margin:0">${l.choiceText}</p>` : ''}
      <div class="sponsor sponsor-box" style="justify-content:center;max-width:640px;margin:.5rem auto 1rem">
        ${l.sponsors.some((s) => s.logoUrl) ? html`<span class="sponsor-logos">${l.sponsors.filter((s) => s.logoUrl).map((s) => html`<img src="${s.logoUrl}" alt="">`)}</span>` : ''}
        <span class="sponsor-text">${l.sponsorText}</span>
      </div>`)}
      ${MODE === 'mobile' ? html`<p class="status-line ${o.status === 'ready' ? 'status-ready' : ''}">${statusText}</p>` : ''}
      ${MODE === 'mobile' && ['new', 'in_progress'].includes(o.status) ? (soundOn()
        ? html`<p class="small muted sound-note">🔔 Ton ist an. Lass diese Seite offen und den Bildschirm an, dann meldet sich dein Handy, sobald ${whatLower} abholbereit ${isAre}.</p>`
        : html`<p class="sound-note"><button class="btn btn-lg" data-act="sound-on">🔔 Ton einschalten</button><span class="small muted" style="display:block;margin-top:.4rem">Dann meldet sich dein Handy mit einem Signalton, sobald ${whatLower} abholbereit ${isAre}. Seite bitte offen lassen.</span></p>`) : ''}
      <p class="muted" style="font-size:1.1rem">${e.texts.pickupHint}</p>
      ${payable(o) && e.payOnline ? renderOnlinePay(o) : ''}
      ${payable(o) && !e.payOnline ? html`<p class="pay-hint pay-hint-confirm">💳 Bitte an der Theke mit Karte oder Handy bezahlen: <strong>${money(o.payment.amountCents)}</strong></p>` : ''}
      ${o.payment && o.payment.amountCents > 0 && o.payment.status === 'paid' && e.payOnline ? html`<p class="pay-done">✓ Bezahlt: ${money(o.payment.amountCents)}</p>` : ''}
      ${MODE === 'mobile' && o.receiptUrl && (o.depositOpenUnits > 0 || o.depositHeldUnits > 0) ? html`<div class="card deposit-card"><strong>♻️ Pfand zurückholen</strong>${depositQr({ key: o.idempotencyKey, picked: o.status === 'picked_up', held: o.depositHeldUnits || 0, requested: o.depositRequestUnits, number: o.number, receiptUrl: o.receiptUrl, units: o.depositOpenUnits, returns: o.depositReturns, donations: o.depositDonations, currency: o.payment.currency })}<p class="small muted" style="margin:0">Becher zur Bar bringen und diesen Code zeigen. Du findest ihn später oben unter „Pfand zurückholen“. Das Pfand kommt auf die Karte zurück.</p></div>` : ''}
      ${MODE === 'mobile' && o.receiptUrl && !(o.depositOpenUnits > 0) && ((o.depositReturns || []).length || (o.depositDonations || []).length) ? html`<div class="card deposit-card">${depositQr({ number: o.number, receiptUrl: o.receiptUrl, units: 0, returns: o.depositReturns, donations: o.depositDonations, currency: o.payment.currency })}</div>` : ''}
      ${MODE === 'mobile' && o.receiptUrl ? html`<p><a class="btn" href="${o.receiptUrl}" target="_blank" rel="noopener">🧾 Beleg ansehen</a></p>` : ''}
      ${o.member ? html`<p class="member-note">★ Mitgliederbestellung: Du bist an der Bar vorgezogen. Danke, dass du dabei bist!</p>` : ''}
      ${o.test ? html`<p class="pill pill-warn">Testbestellung</p>` : ''}
      ${MODE === 'kiosk' && e.trackOnPhone && o.idempotencyKey && o.status !== 'cancelled' ? html`<div class="card offer track-phone" data-track="${trackLink(o)}" style="max-width:640px;margin:1.5rem auto 0;text-align:left"><img class="qr" src="${qrUrl(trackLink(o))}" alt="QR-Code: Bestellung am Handy verfolgen"><div><strong>📱 Bestellung am Handy verfolgen${o.payment && o.payment.amountCents > 0 && e.drinks.some((d) => d.depositCents > 0 && o.lines.some((l) => l.itemId === d.id)) ? ' und Pfand-Code mitnehmen' : ''}</strong><p class="small muted" style="margin:.3rem 0 0">Scannen und die Seite offen lassen: Dein Handy meldet sich mit einem Signalton, sobald ${o.number} abholbereit ist.</p>${phoneSized() ? html`<p style="margin:.5rem 0 0"><a class="btn btn-sm" href="${trackLink(o)}">Auf diesem Handy öffnen</a></p>` : ''}</div></div>` : ''}
      ${o.status !== 'cancelled' ? renderDonation(o) : ''}
      ${offers.length ? html`<h3 style="margin-top:2rem">Magst du noch mehr erfahren? Ganz freiwillig:</h3>
        <div class="offers">${offers.map((of) => {
          const org = e.organizations.find((x) => x.id === of.orgId);
          return MODE === 'kiosk'
            ? html`<div class="card offer"><img class="qr" src="${qrUrl(of.url)}" alt="QR-Code: ${of.label}"><div><strong>${of.label}</strong>${of.description ? html`<p class="small muted" style="margin:.3rem 0 0">${of.description}</p>` : ''}${org ? html`<p class="small muted" style="margin:.3rem 0 0">${org.name}</p>` : ''}</div></div>`
            : html`<a class="card offer" href="/go/${of.id}" target="_blank" rel="noopener" style="text-decoration:none;color:inherit"><div><strong>${of.label} →</strong>${of.description ? html`<p class="small muted" style="margin:.3rem 0 0">${of.description}</p>` : ''}</div></a>`;
        })}</div>` : ''}
      <div class="intro-actions">
        ${MODE === 'kiosk' ? html`<button class="btn btn-primary btn-xl" data-act="done">Fertig / nächste Bestellung</button>
          <button class="btn btn-lg" data-act="more-time">Mehr Zeit</button>` : ''}
        ${MODE === 'mobile' && ['picked_up', 'cancelled'].includes(o.status) ? html`<button class="btn btn-primary btn-lg" data-act="done">Neue Bestellung</button>` : ''}
      </div>
      ${MODE === 'kiosk' ? html`<p class="countdown">Diese Ansicht schließt sich in <span id="cd">${state.countdown}</span> Sekunden, wenn niemand etwas antippt.</p>` : ''}
    </div></main>`;
  }

  // Bezahlen am Handy (seit 1.25.0): Die Bezahlseite liegt bei SumUp (https). Das iPad zeigt sie als
  // QR-Code, das Handy des Gastes öffnet sie über sein eigenes Netz. Das Handy, das selbst bestellt hat,
  // springt direkt hin. Die Theke bleibt immer möglich.
  function payHintText() {
    return ev() && ev().payOnline
      ? '💳 Bezahlen nach dem Bestellen: am Handy (Apple Pay, Google Pay oder Karte) oder an der Theke am Kartenterminal. Kein Bargeld.'
      : '💳 Bezahlt wird nicht hier, sondern an der Theke am Kartenterminal (Karte oder Handy), kein Bargeld.';
  }
  function payable(o) {
    return !!(o && o.payment && o.payment.amountCents > 0 && ['open', 'failed'].includes(o.payment.status) && o.status !== 'cancelled');
  }
  function renderOnlinePay(o) {
    const op = state.online && state.online.key === o.idempotencyKey ? state.online : null;
    const amount = html`<strong>${money(o.payment.amountCents)}</strong>`;
    if (MODE === 'kiosk') {
      return html`<div class="card offer pay-online" style="max-width:640px;margin:1rem auto 0;text-align:left">
        ${op && op.url ? html`<img class="qr" src="${qrUrl(op.url)}" alt="QR-Code: Mit dem Handy bezahlen">` : ''}
        <div><strong>📱 Mit dem Handy bezahlen: ${amount}</strong>
        <p class="small muted" style="margin:.3rem 0 0">${op && op.url ? 'Scannen und auf der Seite von SumUp mit Apple Pay, Google Pay oder Karte bezahlen.' : op && op.error ? op.error : 'Bezahlseite wird vorbereitet …'}</p>
        <p class="small muted" style="margin:.3rem 0 0">Oder an der Theke am Kartenterminal bezahlen. Kein Bargeld.</p></div></div>`;
    }
    return html`<div class="card pay-online stack" style="max-width:640px;margin:1rem auto 0">
      <button class="btn btn-primary btn-lg" data-act="pay-online" ${op && op.loading ? 'disabled' : ''}>${op && op.loading ? 'Bezahlseite wird geöffnet …' : `📱 Jetzt am Handy bezahlen · ${money(o.payment.amountCents)}`}</button>
      ${op && op.error ? html`<p class="banner banner-danger" style="margin:0">${op.error}</p>` : ''}
      <p class="small muted" style="margin:0">Du bezahlst auf der Seite von SumUp mit Apple Pay, Google Pay oder Karte und kommst danach hierher zurück. Oder an der Theke am Kartenterminal bezahlen. Kein Bargeld.</p></div>`;
  }
  async function prepareOnlinePay(o) {
    if (!ev() || !ev().payOnline || !payable(o)) return null;
    if (state.online && state.online.key === o.idempotencyKey && (state.online.url || state.online.loading)) return state.online;
    state.online = { key: o.idempotencyKey, loading: true, url: '', error: '' };
    render();
    try {
      const r = await api(`/api/guest/orders/by-key/${encodeURIComponent(o.idempotencyKey)}/pay-online`, { method: 'POST', timeout: 20000, body: { eventId: ev().id, returnUrl: MODE === 'mobile' ? trackLink(o) : '' } });
      if (!state.online || state.online.key !== o.idempotencyKey) return null;
      state.online = { key: o.idempotencyKey, loading: false, url: r.url || '', error: r.url ? '' : 'Bereits bezahlt.' };
      if (r.order && state.order && state.order.idempotencyKey === o.idempotencyKey) state.order = r.order;
    } catch (err) {
      if (state.online && state.online.key === o.idempotencyKey) state.online = { key: o.idempotencyKey, loading: false, url: '', error: err.message || 'Bezahlseite nicht erreichbar. Bitte an der Theke bezahlen.' };
    }
    render();
    return state.online;
  }
  // iPad: solange der QR-Code steht, nachsehen, ob am Handy bezahlt wurde
  let onlineWatch = null;
  function watchOnlinePay() {
    clearInterval(onlineWatch);
    if (MODE !== 'kiosk') return;
    onlineWatch = setInterval(async () => {
      const o = state.order;
      if (state.screen !== 'confirm' || !o || !payable(o) || !ev() || !ev().payOnline) { clearInterval(onlineWatch); return; }
      try {
        const { order } = await api(`/api/guest/orders/by-key/${encodeURIComponent(o.idempotencyKey)}?eventId=${encodeURIComponent(o.eventId)}`);
        if (state.order && state.order.idempotencyKey === order.idempotencyKey && order.payment.status !== o.payment.status) { state.order = order; render(); }
      } catch { /* nächster Versuch */ }
    }, 4000);
  }

  // Freiwillige Spende (nur Anzeige; bezahlt wird beim jeweiligen Anbieter)
  const DONATION_ICON = { girocode: '🏦', paypal: '💙', sumup: '💳' };
  function renderDonation(order) {
    const dn = ev().donation;
    // Mit Preis oder Pfand bezahlt der Gast etwas: dann nicht „bleibt kostenlos“ sagen
    const paidOrder = !!(order && order.payment && order.payment.amountCents > 0);
    const text = paidOrder ? dn && (dn.paidText || dn.text) : dn && dn.text;
    if (!dn || !dn.enabled || !dn.options.length) return '';
    const euro = (n) => n.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
    const card = (o) => {
      if (MODE === 'kiosk') {
        return html`<div class="card offer donation-opt"><img class="qr" src="${qrUrl(o.qrData)}" alt="QR-Code: ${o.label}"><div>
          <strong>${DONATION_ICON[o.type]} ${o.label}</strong>
          <p class="small muted" style="margin:.3rem 0 0">${o.type === 'girocode' ? 'Mit der Banking-App scannen (Foto-/QR-Überweisung).' : 'Mit der Handykamera scannen.'}</p>
          ${o.orgName ? html`<p class="small muted" style="margin:.3rem 0 0">${o.orgName}</p>` : ''}</div></div>`;
      }
      if (o.type === 'girocode') {
        return html`<details class="card donation-opt"><summary><strong>${DONATION_ICON.girocode} ${o.label}</strong>${o.orgName ? html` <span class="small muted">· ${o.orgName}</span>` : ''}</summary>
          <dl class="bank">
            <dt>Empfänger</dt><dd>${o.recipient}</dd>
            <dt>IBAN</dt><dd><code>${o.iban}</code> <button class="btn btn-sm btn-ghost" data-copy="${o.iban.replace(/\s/g, '')}">Kopieren</button></dd>
            ${o.bic ? html`<dt>BIC</dt><dd><code>${o.bic}</code></dd>` : ''}
            ${o.purpose ? html`<dt>Verwendungszweck</dt><dd>${o.purpose} <button class="btn btn-sm btn-ghost" data-copy="${o.purpose}">Kopieren</button></dd>` : ''}
            ${o.amount ? html`<dt>Vorschlag</dt><dd>${euro(o.amount)} (frei änderbar)</dd>` : ''}
          </dl>
          <img class="qr" src="${qrUrl(o.qrData)}" alt="GiroCode für die Überweisung">
          <p class="small muted">Viele Banking-Apps können diesen GiroCode auch aus einem Screenshot übernehmen.</p>
        </details>`;
      }
      return html`<a class="card offer donation-opt" href="/go/spende/${o.id}" target="_blank" rel="noopener" style="text-decoration:none;color:inherit"><div><strong>${DONATION_ICON[o.type]} ${o.label} →</strong>${o.orgName ? html`<p class="small muted" style="margin:.3rem 0 0">${o.orgName}</p>` : ''}</div></a>`;
    };
    return html`<section class="donation">
      <h3>${dn.headline}</h3>
      ${text ? html`<p class="muted">${text}</p>` : ''}
      <div class="offers">${dn.options.map(card)}</div>
    </section>`;
  }

  function renderClosed() {
    const e = ev();
    return html`${topBar()}<div class="closed-screen">
      <h2>${e && e.status === 'closed' ? 'Die Bar hat geschlossen.' : 'Die Bestellung ist noch nicht geöffnet.'}</h2>
      <p class="muted">Danke für deinen Besuch!</p>
    </div>`;
  }

  // Während ein Finger oder die Maus gedrückt ist, nicht neu zeichnen: Sonst ersetzt eine Aktualisierung
  // (neuer Status, Ton freigeschaltet) den Knopf zwischen Drücken und Loslassen und der Tipp geht verloren.
  let pressing = false;
  let renderWaiting = false;
  let pressTimer = null;
  const releasePress = () => { if (!pressing) return; pressing = false; clearTimeout(pressTimer); if (renderWaiting) { renderWaiting = false; setTimeout(render, 0); } };
  window.addEventListener('pointerdown', () => { pressing = true; clearTimeout(pressTimer); pressTimer = setTimeout(releasePress, 1500); }, { capture: true, passive: true });
  ['pointerup', 'pointercancel'].forEach((ty) => window.addEventListener(ty, () => setTimeout(releasePress, 0), { capture: true, passive: true }));

  function render() {
    if (MODE === 'mobile') saveJson(CART_KEY, state.cart.length ? state.cart : null);
    if (pressing) { renderWaiting = true; return; }
    let out = '';
    switch (state.screen) {
      case 'intro': out = renderIntro(); break;
      case 'menu': out = renderMenu(); break;
      case 'pending': out = renderPending(); break;
      case 'confirm': out = renderConfirm(); break;
      case 'closed': out = renderClosed(); break;
      default: return;
    }
    const active = document.activeElement && document.activeElement.id === 'callName';
    const selStart = active ? document.activeElement.selectionStart : null;
    // Pfand-Fenster gibt es auf jeder Seite (Karte, Bestätigung, Start), nicht nur auf der Karte
    if (state.modal && state.modal.type === 'pfand' && state.screen !== 'menu') out = html`${out}${renderDepositModal()}`;
    app.innerHTML = String(out);
    if (state.screen === 'intro') setupVideo();
    const input = document.getElementById('callName');
    if (input && active) { input.focus(); try { input.setSelectionRange(selStart, selStart); } catch { /* egal */ } }
  }

  function setupVideo() {
    const v = document.getElementById('introVideo');
    if (!v) return;
    const start = document.getElementById('videoStart');
    v.addEventListener('error', () => {
      const wrap = document.getElementById('videoWrap');
      if (wrap) wrap.innerHTML = '<p class="banner banner-info">Das Video kann gerade nicht abgespielt werden.</p>';
    }, { once: true });
    const p = v.play();
    if (p && p.catch) p.catch(() => start && start.classList.remove('hidden'));
  }

  // -------------------------------------------------------------------------
  // Bestellen

  async function submitOrder() {
    if (state.submitting) return;
    if (cartMode()) return submitCart();
    const d = drinkById(state.modal && state.modal.drinkId);
    if (!d) return;
    state.submitting = true;
    state.error = '';
    const attempt = {
      key: uuid(),
      eventId: ev().id,
      itemId: d.id,
      itemName: [d.name, ...state.extraItems.slice(0, extraSlots()).filter(Boolean).map((id) => (drinkById(id) || {}).name)].join(' + '),
      itemIds: [d.id, ...state.extraItems.slice(0, extraSlots()).filter(Boolean)],
      choice: (() => { const c = currentChoice(d); return c ? { sizeId: c.sizeId, strengthId: c.strengthId, virgin: c.virgin } : undefined; })(),
      callName: state.callName.trim(),
      memberCode: acc() === state.member && state.member ? state.member.code : undefined,
      groupCode: acc() === state.group && state.group ? state.group.code : undefined,
      startedAt: Date.now(),
    };
    state.pending = attempt;
    saveJson(PENDING_KEY, attempt);
    render();
    await sendAttempt(attempt, { fromSummary: true });
  }

  async function submitCart() {
    const items = state.cart.filter((x) => drinkById(x.id));
    if (!items.length) return;
    if (items.length < state.cart.length) {
      // Ein Artikel ist inzwischen nicht mehr im Angebot: nie still weglassen, sondern sagen
      state.cart = items;
      state.error = 'Ein Artikel aus deinem Warenkorb ist gerade nicht mehr zu haben und wurde entfernt. Bitte prüf deine Bestellung und tipp dann noch einmal auf „Jetzt bestellen“.';
      render();
      return;
    }
    state.submitting = true;
    state.error = '';
    const attempt = {
      key: uuid(),
      eventId: ev().id,
      itemId: items[0].id,
      itemName: items.map((x) => drinkById(x.id).name).join(' + '),
      itemIds: items.map((x) => x.id),
      choices: items.map((x) => x.choice || null),
      callName: state.callName.trim(),
      memberCode: acc() === state.member && state.member ? state.member.code : undefined,
      groupCode: acc() === state.group && state.group ? state.group.code : undefined,
      startedAt: Date.now(),
    };
    state.pending = attempt;
    saveJson(PENDING_KEY, attempt);
    render();
    await sendAttempt(attempt, { fromSummary: true });
  }

  async function sendAttempt(attempt, { fromSummary = false } = {}) {
    try {
      const { order } = await api('/api/guest/orders', {
        method: 'POST',
        timeout: 10000,
        body: { eventId: attempt.eventId, itemId: attempt.itemId, itemIds: attempt.itemIds, choices: attempt.choices || (attempt.choice ? [attempt.choice] : undefined), callName: attempt.callName, memberCode: attempt.memberCode, groupCode: attempt.groupCode, idempotencyKey: attempt.key, channel: MODE, clientId: MODE === 'mobile' ? clientId() : undefined },
      });
      onOrderConfirmed(order);
    } catch (err) {
      state.submitting = false;
      if (err.network || err.status >= 500) {
        // Unklarer Ausgang: Bestellung evtl. angenommen. Gleicher Schlüssel bleibt erhalten.
        state.screen = 'pending';
        state.modal = null;
        state.pendingMessage = '';
        render();
        scheduleResolve();
        return;
      }
      // Eindeutige Ablehnung durch den Server: nichts wurde angelegt.
      clearPending();
      if (err.data && err.data.code === 'group_invalid') {
        state.group = null;
        saveJson(GROUP_KEY, null);
      }
      if (err.data && err.data.code === 'member_invalid') {
        state.member = null;
        saveJson(MEMBER_KEY, null);
      }
      if (err.data && err.data.code === 'limit' && err.data.order) {
        onOrderConfirmed(err.data.order);
        CB.toast(err.message, 'info', 6000);
        return;
      }
      if (fromSummary) {
        state.error = err.message;
        state.screen = 'menu';
        render();
      } else {
        state.screen = 'menu';
        state.modal = null;
        render();
        CB.toast(err.message, 'error', 6000);
      }
      loadEvent();
    }
  }

  function scheduleResolve(ms = 3000) {
    clearTimeout(resolveTimer);
    resolveTimer = setTimeout(resolvePending, ms);
  }

  let resolving = false;
  async function resolvePending() {
    const p = state.pending;
    if (!p || resolving) return;
    resolving = true;
    try {
      // Erneut mit demselben Schlüssel senden: Der Server liefert eine bereits angenommene Bestellung unverändert zurück.
      await sendAttempt(p);
    } finally {
      resolving = false;
    }
  }

  function clearPending() {
    state.pending = null;
    saveJson(PENDING_KEY, null);
    clearTimeout(resolveTimer);
  }

  function onOrderConfirmed(order) {
    clearPending();
    state.submitting = false;
    state.order = order;
    state.modal = null;
    state.cart = [];
    state.screen = 'confirm';
    state.error = '';
    if (MODE === 'mobile') rememberMobileOrder(order);
    const a = acc();
    if (a && a.left != null && order.priority) { a.left = Math.max(0, a.left - order.lines.filter((l) => (l.kind || 'drink') === 'drink').length); saveJson(a === state.member ? MEMBER_KEY : GROUP_KEY, a); }
    state.extraItems = [];
    startCountdown();
    render();
    window.scrollTo(0, 0); // Bestätigung beginnt oben, nicht an der Scrollstelle des Warenkorbs
    if (MODE === 'kiosk' && payable(order) && ev() && ev().payOnline) { prepareOnlinePay(order); watchOnlinePay(); }
  }

  // Handy: Bestellung vom iPad verfolgen (/m?bestellung=SCHLÜSSEL aus dem QR-Code der iPad-Bestätigung)
  function takeTrackKeyFromUrl() {
    if (MODE !== 'mobile') return;
    const key = params.get('bestellung');
    if (!key) return;
    params.delete('bestellung');
    const q = params.toString();
    history.replaceState(null, '', location.pathname + (q ? `?${q}` : ''));
    saveJson(MY_ORDERS_KEY, { key: key.slice(0, 100), eventId: null, number: '', tracked: true });
  }
  function trackLink(order) {
    const e = ev();
    const base = e.phoneUrl || `${location.origin}${location.pathname.replace(/kiosk\/?$/, 'm')}`;
    return `${base}${base.includes('?') ? '&' : '?'}bestellung=${encodeURIComponent(order.idempotencyKey)}`;
  }

  // Signalton, wenn der Drink abholbereit ist. Browser erlauben Ton erst nach einem Antippen,
  // deshalb wird der Ton beim ersten Tippen auf der Seite freigeschaltet (oder mit „Ton einschalten“).
  let audioCtx = null;
  function unlockAudio() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return Promise.resolve(false);
      if (!audioCtx) audioCtx = new Ctx();
      const silent = audioCtx.createBuffer(1, 1, 22050);
      const src = audioCtx.createBufferSource();
      src.buffer = silent; src.connect(audioCtx.destination); src.start(0);
      return (audioCtx.state === 'suspended' ? audioCtx.resume() : Promise.resolve()).then(() => audioCtx.state === 'running', () => false);
    } catch { return Promise.resolve(false); }
  }
  const soundOn = () => !!audioCtx && audioCtx.state === 'running';
  function playSignal(times = 2) {
    if (!soundOn()) return;
    const t0 = audioCtx.currentTime + 0.05;
    for (let r = 0; r < times; r++) {
      [[880, 0], [1175, 0.2], [1568, 0.4]].forEach(([freq, dt]) => {
        const start = t0 + r * 1.2 + dt;
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine'; osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.6, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.22);
        osc.connect(gain); gain.connect(audioCtx.destination);
        osc.start(start); osc.stop(start + 0.25);
      });
    }
  }
  if (MODE === 'mobile') {
    window.addEventListener('pointerdown', (e) => { if (!soundOn() && !(e.target.closest && e.target.closest('[data-act=sound-on]'))) unlockAudio().then((on) => { if (on && state.screen === 'confirm') render(); }); }, { passive: true });
  }

  // Handy: eigene Bestellung merken und Status live anzeigen.
  let seenKey = null; // Bestellung, deren Status diese Seite schon kennt
  // Merkt sich Bestellungen dieses Handys, solange Pfand offen sein kann (auch nach dem Abholen und
  // nach einer neuen Bestellung), damit der Pfand-QR auffindbar bleibt.
  function rememberDeposit(order) {
    if (!order || !order.idempotencyKey || !(order.payment && order.payment.amountCents > 0)) return;
    const list = (loadJson(DEPOSITS_KEY) || []).filter((x) => x && x.key !== order.idempotencyKey);
    list.unshift({ key: order.idempotencyKey, eventId: order.eventId, number: order.number });
    saveJson(DEPOSITS_KEY, list.slice(0, 12));
  }
  let depositsBusy = false;
  let depositsAgain = false;
  async function refreshDeposits() {
    if (MODE !== 'mobile' || !ev()) return;
    if (depositsBusy) { depositsAgain = true; return; } // läuft schon: danach noch einmal, damit nichts Neues verloren geht
    const list = loadJson(DEPOSITS_KEY) || [];
    if (!list.length) { if (state.deposits.length) { state.deposits = []; render(); } return; }
    depositsBusy = true;
    const keep = [];
    const open = [];
    for (const x of list) {
      if (x.eventId !== ev().id) continue; // andere Veranstaltung: vergessen
      try {
        const { order } = await api(`/api/guest/orders/by-key/${encodeURIComponent(x.key)}?eventId=${encodeURIComponent(x.eventId)}`);
        const units = order.depositOpenUnits || 0;
        const waiting = ['open', 'pending', 'failed'].includes(order.payment.status) && order.status !== 'cancelled';
        const returns = order.depositReturns || [];
        const donations = order.depositDonations || [];
        if ((units > 0 || returns.length || donations.length || order.depositHeldUnits > 0) && order.receiptUrl) open.push({ key: x.key, picked: order.status === 'picked_up', held: order.depositHeldUnits || 0, requested: order.depositRequestUnits, number: order.number, receiptUrl: order.receiptUrl, units, returns, donations, currency: order.payment.currency });
        if (units > 0 || waiting || returns.length || donations.length) keep.push(x); // Rückgaben bleiben als Nachweis stehen
      } catch (err) {
        if (err.status !== 404) keep.push(x); // ohne Verbindung nichts vergessen
      }
    }
    depositsBusy = false;
    if (depositsAgain) { depositsAgain = false; setTimeout(refreshDeposits, 0); }
    // Während der Abfrage neu gemerkte Bestellungen nicht verlieren
    const seen = new Set(list.map((x) => x.key));
    const merged = [...(loadJson(DEPOSITS_KEY) || []).filter((x) => !seen.has(x.key)), ...keep];
    saveJson(DEPOSITS_KEY, merged.length ? merged : null);
    if (merged.length > keep.length) setTimeout(refreshDeposits, 0);
    const changed = JSON.stringify(open) !== JSON.stringify(state.deposits);
    state.deposits = open;
    if (changed) render();
  }

  function rememberMobileOrder(order) {
    rememberDeposit(order);
    seenKey = order.idempotencyKey;
    saveJson(MY_ORDERS_KEY, { key: order.idempotencyKey, eventId: order.eventId, number: order.number });
  }
  function restoreMobileOrder() {
    const mine = loadJson(MY_ORDERS_KEY);
    if (!mine || !ev() || (mine.eventId && mine.eventId !== ev().id)) return false;
    refreshMobileOrder();
    return false;
  }
  async function refreshMobileOrder() {
    const mine = loadJson(MY_ORDERS_KEY);
    if (!mine || !ev() || (mine.eventId && mine.eventId !== ev().id)) return;
    try {
      const { order } = await api(`/api/guest/orders/by-key/${encodeURIComponent(mine.key)}?eventId=${encodeURIComponent(mine.eventId || ev().id)}`);
      // Inzwischen neu bestellt? Dann gehört diese Antwort zur alten Bestellung und darf die neue nicht verdrängen.
      if (((loadJson(MY_ORDERS_KEY) || {}).key) !== mine.key) return;
      if (!mine.eventId) saveJson(MY_ORDERS_KEY, { ...mine, eventId: order.eventId, number: order.number });
      rememberDeposit(order);
      const prev = state.order;
      if (['picked_up', 'cancelled'].includes(order.status) && state.screen !== 'confirm') return;
      state.order = order;
      if (state.screen !== 'pending' && !state.modal) state.screen = 'confirm';
      // Signal nur beim Wechsel zu „abholbereit“, nicht wenn die Seite eine schon fertige Bestellung lädt
      const known = seenKey === order.idempotencyKey && prev && prev.idempotencyKey === order.idempotencyKey;
      if (order.status === 'ready' && known && prev.status !== 'ready') {
        if (navigator.vibrate) navigator.vibrate([200, 100, 200, 100, 200]);
        playSignal();
      }
      seenKey = order.idempotencyKey;
      render();
    } catch (err) {
      if (err.status === 404) saveJson(MY_ORDERS_KEY, null);
    }
  }

  // -------------------------------------------------------------------------
  // Kiosk-Rücksprung

  // Bestätigung: Die Zeit läuft ab der letzten Berührung. Die letzten Sekunden fragt ein
  // großer Hinweis „Noch da?“, ein Tipp darauf (oder irgendwo) lässt die Seite stehen.
  const WARN_SECONDS = 10;
  let countdownBase = 45;
  let idleWarnTimer = null;
  let stillEl = null;

  function phoneSized() {
    return window.matchMedia && window.matchMedia('(max-width: 600px)').matches;
  }

  function showStillThere(n) {
    if (n > WARN_SECONDS || n <= 0) { hideStillThere(); return; }
    if (!stillEl) {
      stillEl = document.createElement('div');
      stillEl.className = 'still-there';
      stillEl.setAttribute('role', 'alertdialog');
      stillEl.innerHTML = '<div class="card"><p class="still-title">Noch da?</p><p>Zurück zum Start in <strong data-n></strong> Sekunden.</p><button class="btn btn-primary btn-xl" type="button">Ich lese noch</button></div>';
      document.body.appendChild(stillEl);
    }
    stillEl.querySelector('[data-n]').textContent = n;
  }

  function hideStillThere() {
    if (stillEl) { stillEl.remove(); stillEl = null; }
  }

  function startCountdown(seconds) {
    clearInterval(countdownTimer);
    if (MODE !== 'kiosk') return;
    countdownBase = seconds || ev().kioskResetSeconds || 45;
    state.countdown = countdownBase;
    countdownTimer = setInterval(() => {
      state.countdown -= 1;
      const el = document.getElementById('cd');
      if (el) el.textContent = state.countdown;
      showStillThere(state.countdown);
      if (state.countdown <= 0) resetKiosk();
    }, 1000);
  }

  // Jede Berührung auf der Bestätigung setzt die Zeit zurück
  function touchCountdown() {
    if (MODE !== 'kiosk' || state.screen !== 'confirm') return;
    if (state.countdown < countdownBase) {
      state.countdown = countdownBase;
      const el = document.getElementById('cd');
      if (el) el.textContent = state.countdown;
    }
  }

  function resetKiosk() {
    if (state.pending) return; // nie eine mögliche Bestellung automatisch verwerfen
    clearInterval(countdownTimer);
    clearTimeout(idleTimer);
    clearInterval(idleWarnTimer);
    hideStillThere();
    state.order = null;
    state.modal = null;
    state.callName = MODE === 'mobile' && state.member && acc() === state.member ? state.member.firstName || '' : '';
    state.error = '';
    state.category = 'all';
    state.cart = [];
    state.submitting = false;
    if (MODE === 'mobile') saveJson(MY_ORDERS_KEY, null);
    state.screen = ev() && (ev().status === 'open' || ev().preview) ? startScreen() : 'closed';
    window.scrollTo(0, 0);
    render();
  }

  function bumpIdle() {
    clearTimeout(idleTimer);
    clearInterval(idleWarnTimer);
    hideStillThere();
    if (MODE !== 'kiosk' || !ev()) return;
    touchCountdown();
    if (!['menu'].includes(state.screen)) return;
    // Karte: nach soundso vielen Sekunden ohne Eingabe erst fragen, dann zurück zum Start
    const total = ev().idleResetSeconds || 120;
    idleTimer = setTimeout(() => {
      if (state.submitting || state.pending) return;
      let n = Math.min(WARN_SECONDS, total);
      showStillThere(n);
      idleWarnTimer = setInterval(() => {
        n -= 1;
        showStillThere(n);
        if (n <= 0) {
          clearInterval(idleWarnTimer);
          if (!state.submitting && !state.pending && state.screen === 'menu') resetKiosk();
        }
      }, 1000);
    }, Math.max(0, total - WARN_SECONDS) * 1000);
  }

  // -------------------------------------------------------------------------
  // Eingaben

  app.addEventListener('click', (e) => {
    const t = e.target.closest('[data-act],[data-drink],[data-cat],[data-copy]');
    if (!t) return;
    if (t.dataset.cat) { state.category = t.dataset.cat; render(); return; }
    if (t.dataset.drink) { state.modal = { type: 'detail', drinkId: t.dataset.drink }; state.error = ''; state.extraItems = []; state.choice = {}; render(); return; }
    const act = t.dataset.act;
    if (act === 'close-modal') {
      if (e.target !== t) return; // nur Klick direkt auf Hintergrund bzw. Knopf
      if (state.submitting) return;
      if (state.modal && state.modal.returnTo) { state.modal = state.modal.returnTo; render(); return; }
      state.modal = null; state.error = ''; render(); return;
    }
    if (act === 'pay-online') {
      const o = state.order;
      if (!o) return;
      prepareOnlinePay(o).then((r) => { if (r && r.url) location.href = r.url; });
      return;
    }
        if (act === 'pfand-request') {
      const key = t.dataset.key;
      const sel = t.parentElement.querySelector('[data-request-units]');
      const units = t.dataset.units === '0' ? 0 : Number(sel ? sel.value : t.dataset.units);
      t.disabled = true;
      api(`/api/guest/orders/by-key/${encodeURIComponent(key)}/deposit-request`, { method: 'POST', body: { eventId: ev().id, units } })
        .then(({ order }) => { if (state.order && state.order.idempotencyKey === key) state.order = order; render(); return refreshDeposits(); })
        .catch((err) => { CB.toast(err.message, 'error', 6000); render(); });
      return;
    }
    if (act === 'pfand-donate') { state.confirmDonate = t.dataset.key; render(); return; }
    if (act === 'pfand-donate-no') { state.confirmDonate = null; render(); return; }
    if (act === 'pfand-donate-yes') {
      const key = t.dataset.key;
      t.disabled = true;
      api(`/api/guest/orders/by-key/${encodeURIComponent(key)}/deposit-donate`, { method: 'POST', body: { eventId: ev().id } })
        .then(({ order }) => { state.confirmDonate = null; if (state.order && state.order.idempotencyKey === key) state.order = order; CB.toast('Danke für deine Spende! Den Becher bitte abgeben.', 'success', 6000); render(); return refreshDeposits(); })
        .catch((err) => { state.confirmDonate = null; CB.toast(err.message, 'error', 6000); render(); });
      return;
    }
    if (act === 'pfand') { state.modal = { type: 'pfand' }; render(); refreshDeposits(); return; }
    if (act === 'privacy') { state.modal = { type: 'privacy', returnTo: state.modal || null }; render(); return; }
    if (act === 'menu') { state.screen = 'menu'; render(); bumpIdle(); return; }
    if (t.dataset.copy) { CB.copy(t.dataset.copy).then(() => CB.toast('Kopiert.', 'success', 2000), () => CB.toast('Kopieren nicht möglich. Bitte markieren und kopieren.', 'error')); return; }
    if (act === 'member-enter') { state.modal = { type: 'member' }; state.memberError = ''; render(); setTimeout(() => { const i = document.getElementById('memberCode'); if (i) i.focus(); }, 50); return; }
    if (act === 'member-logout') { state.member = null; saveJson(MEMBER_KEY, null); state.callName = ''; render(); return; }
    if (act === 'intro') { resetKiosk(); return; }
    if (act === 'play') { const v = document.getElementById('introVideo'); if (v) { v.play().catch(() => {}); t.parentElement.classList.add('hidden'); } return; }
    if (act === 'choice') {
      state.choice = state.choice || {};
      if (t.dataset.kind === 'virgin') state.choice.virgin = !state.choice.virgin;
      else { state.choice[t.dataset.kind] = t.dataset.value; if (t.dataset.kind === 'strengthId') state.choice.virgin = false; }
      render(); return;
    }
    if (act === 'add') {
      const d = drinkById(state.modal.drinkId);
      if (!d || cartBlock(d)) return;
      const c = currentChoice(d);
      state.cart.push({ id: d.id, choice: c ? { sizeId: c.sizeId, strengthId: c.strengthId, virgin: c.virgin } : null });
      state.modal = null;
      CB.toast(`${d.name} ist im Warenkorb.`, 'success', 2000);
      render(); bumpIdle(); return;
    }
    if (act === 'cart') { state.modal = { type: 'cart' }; state.error = ''; render(); return; }
    if (act === 'cart-remove') { state.cart.splice(Number(t.dataset.index), 1); if (!state.cart.length) state.modal = null; render(); return; }
    if (act === 'choose') { state.modal = { type: 'summary', drinkId: state.modal.drinkId }; render(); setTimeout(() => { const i = document.getElementById('callName'); if (i && MODE === 'kiosk') i.focus(); }, 50); return; }
    if (act === 'back-detail') { state.modal = { type: 'detail', drinkId: state.modal.drinkId }; state.error = ''; render(); return; }
    if (act === 'done') { resetKiosk(); return; }
    if (act === 'sound-on') { unlockAudio().then((on) => { if (on) playSignal(1); else CB.toast('Dein Browser erlaubt hier keinen Ton. Bitte schau auf die Anzeige.', 'error', 4000); render(); }); return; }
    if (act === 'more-time') { startCountdown((ev().kioskResetSeconds || 45) + 30); render(); return; }
    if (act === 'retry') { state.pendingMessage = 'Wir versuchen es erneut …'; render(); resolvePending(); return; }
    if (act === 'abandon') {
      // Bewusster Abbruch durch den Gast (mit Hinweis). Es wird nichts weiter gesendet.
      clearPending();
      resetKiosk();
      return;
    }
  });

  app.addEventListener('input', (e) => {
    if (e.target.id === 'callName') state.callName = e.target.value;
  });
  app.addEventListener('change', (e) => {
    if (e.target.dataset.extra !== undefined) state.extraItems[Number(e.target.dataset.extra)] = e.target.value;
  });

  app.addEventListener('submit', (e) => {
    if (e.target.id === 'orderForm') { e.preventDefault(); submitOrder(); }
    if (e.target.id === 'memberForm') {
      e.preventDefault();
      const code = document.getElementById('memberCode').value;
      checkMember(code, { silent: true }).then((ok) => {
        if (ok) { state.modal = null; CB.toast(welcomeToast(), 'success', 5000); }
        else if (!state.memberError) state.memberError = 'Die Bestellung mit persönlichem Code ist gerade nicht aktiv.';
        render();
      });
    }
  });

  ['pointerdown', 'keydown', 'scroll'].forEach((t) => window.addEventListener(t, bumpIdle, { passive: true }));

  // Live-Aktualisierung (Ausverkauft, Pause, Status der eigenen Bestellung)
  CB.live({
    onStatus: (online) => {
      state.online = online;
      if (online && state.pending) resolvePending();
      if (state.screen !== 'confirm' || MODE === 'mobile') render();
    },
    onChange: (msg) => {
      if (msg.topic === 'event' || msg.topic === 'reconnect' || msg.topic === 'poll') loadEvent();
      if (MODE === 'mobile' && (msg.topic === 'orders' || msg.topic === 'reconnect' || msg.topic === 'poll')) { refreshMobileOrder(); refreshDeposits(); }
    },
  });

  // Unbestätigte Versuche nach Neuladen weiter auflösen
  setInterval(() => { if (state.pending && state.screen === 'pending') resolvePending(); }, 5000);

  if (MODE === 'kiosk') CB.hiddenStaffMenu('/kiosk');
  takeTrackKeyFromUrl();
  loadEvent();
})();
