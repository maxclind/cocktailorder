'use strict';
// Bar- und Ausgabeansicht. Mehrere Geräte arbeiten gleichzeitig mit denselben Bestellungen.

(() => {
  const { html, api, statusLabel, channelLabel, minutesSince, fmtTime } = CB;
  const params = new URLSearchParams(location.search);
  const main = document.getElementById('main');
  const modal = document.getElementById('modal');
  const banner = document.getElementById('banner');
  const stationInput = document.getElementById('station');
  const accepting = document.getElementById('accepting');

  const state = {
    tab: params.get('view') || localStorage.getItem('cb.bar.tab') || 'prep',
    event: null,
    orders: [],
    online: true,
    confirmCancel: null,
    confirmRefund: null,
    confirmPaid: null, // Rückfrage „Karte anderes Gerät“
    reasons: {}, // begonnene Gründe für Storno/Erstattung je Bestellung
    busy: new Set(),
    knownIds: null,
    sound: localStorage.getItem('cb.bar.sound') === '1',
    stationFilter: localStorage.getItem('cb.bar.stationFilter') || '',
    myTerminal: localStorage.getItem('cb.bar.terminal') || '',
  };
  stationInput.value = localStorage.getItem('cb.bar.station') || '';
  stationInput.addEventListener('change', () => localStorage.setItem('cb.bar.station', stationInput.value.trim()));

  const byCreated = (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt);
  // Mitgliederbestellungen (priority) stehen vor allen anderen, untereinander nach Eingang.
  const byPriority = (a, b) => (b.priority ? 1 : 0) - (a.priority ? 1 : 0) || byCreated(a, b);
  // Stationsfilter (nur sichtbar, wenn mehr als eine Station angelegt ist)
  const stationList = () => (state.event && state.event.stations) || [];
  const atStation = (o) => !state.stationFilter || stationList().length < 2 || o.lines.some((l) => (l.stationId || 'bar') === state.stationFilter);
  const visible = () => state.orders.filter((o) => !o.otherEvent && atStation(o)); // Bestellungen beendeter Veranstaltungen (späte Pfandrückgabe) nur im Fenster
  const prepOrders = () => visible().filter((o) => o.status === 'new' || o.status === 'in_progress').sort(byPriority);
  const readyOrders = () => visible().filter((o) => o.status === 'ready').sort((a, b) => Date.parse(a.readyAt) - Date.parse(b.readyAt));
  const doneOrders = () => visible().filter((o) => o.status === 'picked_up' || o.status === 'cancelled').sort((a, b) => Date.parse(b.pickedUpAt || b.cancelledAt) - Date.parse(a.pickedUpAt || a.cancelledAt));

  async function load() {
    try {
      const data = await api('/api/bar/state');
      state.event = data.event;
      state.depositRequests = data.depositRequests || 0;
      state.failover = data.failover || null;
      { const q = data.depositQueue || []; const known = new Set((state.depositQueue || []).map((x) => x.id)); if (state.depositQueue && state.sound && q.some((x) => !known.has(x.id))) beep(); state.depositQueue = q; }
      { const db = document.getElementById('depositsBtn'); if (db) { state.depositChecks = data.depositChecks || 0; db.textContent = `♻️ Pfand${state.depositRequests ? ` · ${state.depositRequests} angemeldet` : ''}${state.depositChecks ? ` · ${state.depositChecks} später prüfen` : ''}`; db.classList.toggle('btn-primary', !!state.depositRequests); } }
      const ids = new Set(data.orders.map((o) => o.id));
      if (state.knownIds && state.sound) {
        const fresh = data.orders.filter((o) => !state.knownIds.has(o.id) && o.status === 'new');
        if (fresh.length) beep();
      }
      state.knownIds = ids;
      state.orders = data.orders;
      state.online = true;
      render();
    } catch (err) {
      if (err.network) { state.online = false; renderBanner(); }
      else CB.toast(err.message, 'error');
    }
  }

  function beep() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = 880;
      g.gain.value = 0.08;
      o.connect(g).connect(ctx.destination);
      o.start();
      o.stop(ctx.currentTime + 0.18);
    } catch { /* kein Ton möglich */ }
  }

  function renderBanner() {
    CB.connectionBadge(document.getElementById('conn'), state.online);
    const e = state.event;
    let out = '';
    if (!state.online) out = html`<div class="banner banner-danger" style="margin:1rem">Keine Verbindung zum Standserver. Angezeigt wird der letzte Stand. Notfallablauf: Bestellungen auf Papier notieren (siehe Betriebshandbuch).</div>`;
    else if (!e) out = html`<div class="banner banner-warn" style="margin:1rem">Es ist keine Veranstaltung aktiv. Bitte in der Administration eine Veranstaltung aktivieren.</div>`;
    else if (e.status === 'draft') out = html`<div class="banner banner-warn" style="margin:1rem">Testbetrieb: Die Veranstaltung ist noch nicht geöffnet. Testbestellungen haben T-Nummern.</div>`;
    else if (e.status === 'closed') out = html`<div class="banner banner-warn" style="margin:1rem">Die Veranstaltung ist beendet.</div>`;
    else if (!e.acceptingOrders) out = html`<div class="banner banner-warn" style="margin:1rem">Annahmepause: Gäste können gerade nicht bestellen.</div>`;
    // Ausfallsicherung: Wechsel auf den Ersatzserver und fehlende Bereitschaft anzeigen
    const f = state.online && state.failover;
    if (f && f.an && f.uebernommenUm && Date.now() - Date.parse(f.uebernommenUm) < 60 * 60 * 1000) {
      out = html`<div class="banner banner-warn" style="margin:1rem">Auf Ersatzserver ${f.name.toUpperCase()} gewechselt um ${new Date(f.uebernommenUm).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}. Alle Bestellungen sind da. Bitte nach dem ausgefallenen Gerät schauen.</div>${out}`;
    } else if (f && f.an && f.rolle === 'aktiv' && f.ersatzAktuell === false) {
      out = html`<div class="banner banner-warn" style="margin:1rem">Ersatzserver nicht bereit: Fällt dieser Server aus, gibt es gerade keine automatische Übernahme.</div>${out}`;
    }
    banner.innerHTML = String(out);
  }

  const workflow = () => (state.event && state.event.workflow) || 'full';
  const drinkOf = (l) => (state.event && l.itemId ? (state.event.drinks || []).find((d) => d.id === l.itemId) : null);
  const payMode = () => (state.event && state.event.payment && state.event.payment.mode) || 'none';
  // Wie der Server: Offene Zahlung sperrt je nach Zeitpunkt Zubereitung bzw. Ausgabe
  const payBlocks = (o, next) => {
    const p = o.payment;
    if (payMode() === 'none' || !p || !p.amountCents || ['paid', 'waived', 'free', 'refunded'].includes(p.status)) return false;
    const timing = (state.event.payment && state.event.payment.timing) || 'at_pickup';
    return timing === 'before_preparation' ? ['in_progress', 'ready', 'picked_up'].includes(next) : next === 'picked_up';
  };
  const pickupBtn = (o, dis, big = true) => (payBlocks(o, 'picked_up')
    ? html`<button class="btn btn-primary ${big ? 'btn-lg' : ''}" disabled title="Erst bezahlen lassen">Ausgegeben</button><span class="small muted">Erst bezahlen lassen</span>`
    : html`<button class="btn btn-primary ${big ? 'btn-lg' : ''}" data-do="picked_up" data-id="${o.id}" ${dis}>Ausgegeben</button>`);
  const PAY_LABEL = { open: 'offen', pending: 'läuft', paid: 'bezahlt', waived: 'erlassen', failed: 'fehlgeschlagen', refunded: 'erstattet', free: 'kostenlos' };
  const money = (cents, cur) => new Intl.NumberFormat('de-DE', { style: 'currency', currency: cur || 'EUR' }).format((cents || 0) / 100);

  // Bezahlzeile: nur bei kostenpflichtigen Bestellungen und eingeschaltetem Bezahlmodus
  // Terminals, die für diese Bestellung in Frage kommen (Verkäufer und Station passen)
  // Verkäufer mit Preis oder Pfand (wie orderSeller auf dem Server)
  function orderSellers(o) {
    return [...new Set(o.lines.filter((l) => (l.unitPriceCents || 0) > 0 || (l.depositCents || 0) > 0).map((l) => l.sellerOrgId || null))];
  }

  // Terminals mit laufender Zahlung: Terminal-ID → Bestellnummer
  function busyReaders() {
    const m = new Map();
    for (const x of state.orders) if (x.payment && x.payment.status === 'pending' && x.payment.readerId) m.set(x.payment.readerId, x.number);
    return m;
  }
  function terminalsFor(o) {
    const all = (state.event && state.event.payment && state.event.payment.readers) || [];
    const sellers = orderSellers(o);
    if (!sellers.length) return [];
    // Mehrere Verkäufer: nur mit gemeinsamem SumUp-Konto und nur an Terminals ohne festen Verkäufer
    if (sellers.length > 1 && !(state.event && state.event.payment && state.event.payment.sharedAccount)) return [];
    const st = new Set(o.lines.map((l) => l.stationId || 'bar'));
    const bySeller = all.filter((r) => !r.sellerOrgId || (sellers.length === 1 && r.sellerOrgId === sellers[0]));
    const atStation = bySeller.filter((r) => !r.stationId || st.has(r.stationId));
    const fit = atStation.length ? atStation : bySeller;
    // Dieses Bar-Gerät hat „sein“ Terminal: dann nur dessen Knopf, sofern es passt
    const mine = fit.find((r) => r.id === state.myTerminal);
    return mine ? [mine] : fit;
  }

  function paymentRow(o) {
    const p = o.payment;
    if (payMode() === 'none' || !p) return '';
    const swapped = swapUnits(o);
    // Becher getauscht und sonst nichts zu zahlen: Zeile bleibt sichtbar, damit sich der Tausch zurücknehmen lässt
    if (!p.amountCents) return swapped ? html`<div class="row pay-row"><span class="pill">♻️ ${swapped} Becher getauscht, kein neues Pfand</span><span class="spacer"></span><button class="btn btn-sm btn-ghost" data-orderinfo="${o.id}">Ändern</button></div>` : '';
    const open = !['paid', 'waived', 'free', 'refunded'].includes(p.status);
    const dis = state.busy.has(o.id) ? 'disabled' : '';
    const active = o.status !== 'cancelled';
    let terminal = '';
    let terminalNote = '';
    if (payMode() === 'sumup_cloud' && active) {
      if (p.status === 'pending') terminal = html`<span class="small pay-wait">💳 Terminal wartet auf die Karte …</span><button class="btn btn-sm" data-terminal-cancel="${o.id}" ${dis}>Abbrechen</button>`;
      else if (open) {
        const ts = terminalsFor(o);
        // Belegt = an diesem Terminal läuft gerade die Zahlung einer anderen Bestellung (1.25.1). Bleibt antippbar:
        // SumUp lehnt ein belegtes Terminal ohnehin mit Meldung ab, und die Anzeige kann einen Moment hinterherhinken.
        const busy = busyReaders();
        terminal = ts.length ? ts.map((r) => { const b = busy.get(r.id); return html`<button class="btn btn-sm ${b ? 'terminal-busy' : 'btn-primary'}" data-terminal="${o.id}" data-reader="${r.id}" title="${b ? `Hier läuft gerade die Zahlung von ${b}` : ''}" ${dis}>💳 ${ts.length > 1 ? r.name : 'Karte am Terminal'}${b ? html` <small style="white-space:nowrap">· belegt (${b})</small>` : ''}</button>`; }) : '';
        if (!ts.length) terminalNote = orderSellers(o).length > 1
          ? 'Artikel von mehreren Verkäufern mit eigenen SumUp-Konten: Das Terminal kassiert nur für ein Konto. Bitte je Verkäufer am eigenen Kartengerät kassieren, dann „Karte anderes Gerät“ tippen.'
          : 'Für diesen Verkäufer ist kein Terminal gekoppelt (Administration, Bezahlung). Am Kartengerät kassieren, dann „Karte anderes Gerät“ tippen.';
      }
    }
    const manual = open && active && p.status !== 'pending';
    // Kein Bargeld: „Bezahlt“ heißt hier immer Karte an einem anderen Gerät (sonst wäre die App eine Kasse mit TSE-Pflicht).
    const cardBtn = manual ? html`<button class="btn btn-sm ${payMode() === 'sumup_cloud' ? '' : 'btn-primary'}" data-pay="${payMode() === 'sumup_cloud' ? 'paid-ask' : 'paid'}" data-id="${o.id}" title="Nur Kartenzahlung, kein Bargeld annehmen" ${dis}>${payMode() === 'sumup_cloud' ? 'Karte anderes Gerät' : '💳 Karte bezahlt'}</button><button class="btn btn-sm btn-ghost" data-pay="waived" data-id="${o.id}" ${dis}>Erlassen</button>` : '';
    const after = [];
    if (manual && (swapped || o.lines.some((l) => l.depositCents > 0))) after.push(swapMax(o) === 1 && !swapped
      ? html`<button class="btn btn-sm" data-swapnow="${o.id}" title="Gast bringt einen Becher zurück: kein neues Pfand. Ein Tipp genügt." ${dis}>♻️ Becher getauscht</button>`
      : html`<button class="btn btn-sm" data-orderinfo="${o.id}" title="Gast bringt Becher zurück: kein neues Pfand" ${dis}>♻️ Becher getauscht${swapped ? ` (${swapped})` : ''}</button>`);
    if (p.status === 'paid') {
      if (!['sumup_cloud', 'sumup_online'].includes(p.method)) after.push(html`<button class="btn btn-sm btn-ghost" data-pay="open" data-id="${o.id}" ${dis}>Zurück auf offen</button>`);
      if (state.confirmRefund !== o.id) after.push(html`<button class="btn btn-sm btn-ghost" data-do="refund-ask" data-id="${o.id}" ${dis}>Geld erstattet? Festhalten …</button>`);
    } else if (p.status === 'waived') after.push(html`<button class="btn btn-sm btn-ghost" data-pay="open" data-id="${o.id}" ${dis}>Zurück auf offen</button>`);
    const methodLabel = p.status === 'paid' || p.status === 'refunded' ? { sumup_cloud: 'Karte', sumup_online: '📱 am Handy bezahlt', card_external: 'Karte, anderes Gerät' }[p.method] || '' : '';
    const refundForm = state.confirmRefund === o.id ? html`<div class="stack pay-refund"><div class="small">Geld zuerst ${['sumup_cloud', 'sumup_online'].includes(p.method) ? 'im SumUp-Konto' : 'am Kartengerät'} erstatten, dann hier mit Grund festhalten.</div>
      <div class="row"><input type="text" maxlength="200" data-refund-reason="${o.id}" value="${state.reasons[`r:${o.id}`] || ''}" placeholder="Grund, z. B. falscher Betrag" aria-label="Grund der Erstattung"><button class="btn btn-sm btn-danger" data-do="refund" data-id="${o.id}" ${dis}>Erstattung speichern</button><button class="btn btn-sm" data-do="refund-abort">Abbrechen</button></div></div>` : '';
    const dep = depositInfo(o);
    const hold = held(p);
    // Rabatt der bevorzugten Gruppe (beim Bestellen festgeschrieben)
    const disc = o.lines.reduce((n, l) => n + (l.discountCents > 0 ? l.discountCents * (l.quantity || 1) : 0), 0);
    const discLabel = disc ? (o.lines.find((l) => l.discountCents > 0) || {}).discountLabel : '';
    if (hold) after.push(html`<button class="btn btn-sm btn-ghost" data-orderinfo="${o.id}">🕓 ${hold} Becher zurück, Erstattung später prüfen</button>`);
    if (dep.units && p.status === 'paid' && (dep.openUnits - hold > 0 || !hold)) after.push(html`<button class="btn btn-sm" data-orderinfo="${o.id}" ${dis}>♻️ Pfand ${dep.openUnits ? `zurück (${dep.openUnits - hold} offen)` : 'erledigt'}</button>`);
    if (o.receiptToken && (p.status === 'paid' || p.status === 'refunded')) after.push(html`<button class="btn btn-sm btn-ghost" data-orderinfo="${o.id}" data-showreceipt="1">🧾 Beleg</button>`);
    return html`<div class="row pay-row ${open ? 'pay-open' : ''}"><strong>${money(p.amountCents, p.currency)}</strong>${dep.units ? html`<span class="small muted">inkl. Pfand ${money(dep.cents, p.currency)}</span>` : ''}${disc ? html`<span class="small muted discount-note">${discLabel}: ${money(disc, p.currency)} weniger</span>` : ''}<span class="pill ${open ? 'pill-warn' : ''}">${PAY_LABEL[p.status] || p.status}</span>${methodLabel ? html`<span class="small muted">${methodLabel}</span>` : ''}${p.status === 'refunded' && p.refundReason ? html`<span class="small muted">${p.refundReason}</span>` : ''}<span class="spacer"></span>${terminal}${cardBtn}${after}</div>
      ${!active && p.status === 'paid' ? html`<div class="small pay-error">Storniert, aber bezahlt: Geld ${['sumup_cloud', 'sumup_online'].includes(p.method) ? 'im SumUp-Konto' : 'am Kartengerät'} erstatten, dann „Geld erstattet? Festhalten …“ tippen.</div>` : ''}
      ${terminalNote ? html`<div class="small pay-error">${terminalNote} <button class="btn btn-sm btn-ghost" data-terminal-help="koppeln">🛠 Terminal koppeln</button></div>` : ''}
      ${open && active && p.online && p.online.checkoutId && !p.online.closed ? html`<div class="small muted pay-online-open">📱 Bezahlseite am Handy ist offen. Zahlt der Gast hier, wird sie geschlossen.</div>` : ''}
      ${p.onlineIssue ? html`<div class="small pay-error pay-online-issue">📱 Zusätzlich am Handy bezahlt: ${money(p.onlineIssue.amountCents, p.currency)} (SumUp ${p.onlineIssue.transactionCode || p.onlineIssue.transactionId || ''}). ${p.onlineIssue.kind === 'amount' ? 'Der Betrag passte nicht mehr zur Bestellung. ' : ''}Diesen Betrag im SumUp-Konto erstatten.</div>` : ''}
      ${open && active ? html`<div class="small muted">Nur Kartenzahlung, kein Bargeld annehmen.</div>` : ''}
      ${state.confirmPaid === o.id && manual ? html`<div class="row pay-refund"><span class="small">Wurde ${money(p.amountCents, p.currency)} wirklich an einem anderen Kartengerät bezahlt?${dep.units ? ' Das Pfand lässt sich dann nicht aus der App erstatten: Bei der Rückgabe am selben Gerät erstatten und hier festhalten.' : ''}</span><button class="btn btn-sm btn-primary" data-pay="paid" data-id="${o.id}" ${dis}>Ja, bezahlt</button><button class="btn btn-sm" data-pay="paid-abort" data-id="${o.id}">Nein</button></div>` : ''}
      ${refundForm}
      ${p.error && open ? html`<div class="small pay-error">${p.error}${payMode() === 'sumup_cloud' ? html` <button class="btn btn-sm btn-ghost" data-terminal-help="stoerung">🛠 Terminal-Hilfe</button>` : ''}</div>` : ''}`;
  }

  // Becher-Tausch: Stück, für die das neue Pfand entfällt (wie D.depositSwapUnits auf dem Server)
  const swapUnits = (o) => o.lines.reduce((n, l) => n + (l.depositSwapCents > 0 ? l.quantity || 1 : 0), 0);

  // Pfand einer Bestellung (wie D.depositSummary auf dem Server)
  // Becher, die schon zurück sind, deren Erstattung aber noch aussteht (vermerkt oder bei SumUp ungeklärt)
  const held = (p) => ((p && p.depositNoted && p.depositNoted.units) || 0) + ((p && p.depositRefundPending && p.depositRefundPending.units) || 0);
  // Anmeldung vom Handy, solange sie nicht abgelaufen ist (15 Minuten, wie am Server)
  const req = (p) => (p && p.depositRequest && Date.now() - Date.parse(p.depositRequest.at) < 15 * 60 * 1000 ? p.depositRequest : null);
  function depositInfo(o) {
    const back = new Map();
    for (const r of (o.payment && o.payment.depositReturns) || []) for (const x of r.lines || []) back.set(x.lineId, (back.get(x.lineId) || 0) + x.units);
    const given = new Map(); // gespendet: nicht erstattet, aber nicht mehr offen
    for (const r of (o.payment && o.payment.depositDonations) || []) for (const x of r.lines || []) given.set(x.lineId, (given.get(x.lineId) || 0) + x.units);
    let units = 0; let cents = 0; let openUnits = 0; let returnedCents = 0; let donatedUnits = 0;
    for (const l of o.lines || []) {
      if (!(l.depositCents > 0)) continue;
      const n = l.quantity || 1;
      const b = Math.min(n, back.get(l.lineId) || 0);
      const g = Math.min(n - b, given.get(l.lineId) || 0);
      donatedUnits += g;
      units += n; cents += n * l.depositCents; openUnits += n - b - g; returnedCents += b * l.depositCents;
    }
    return { units, cents, openUnits, returnedCents };
  }

  // Beleg-Adresse: dieselbe Adresse, über die Gäste die App erreichen
  const receiptUrl = (o) => `${(state.event && state.event.guestBase) || location.origin}/beleg/${o.receiptToken}`;

  // Bestellung im Fenster: Pfandrückgabe und Beleg-QR (aus dem Scanner, der Suche oder einer Karte)
  const swapMax = (o) => o.lines.reduce((n, l) => n + (l.depositCents > 0 || l.depositSwapCents > 0 ? l.quantity || 1 : 0), 0);
  function showOrder(o, { receipt = false } = {}) {
    const p = o.payment || {};
    const cur = p.currency;
    const dep = depositInfo(o);
    const paid = p.status === 'paid';
    const sumupPaid = paid && ['sumup_cloud', 'sumup_online'].includes(p.method) && p.transactionId; // der Server erstattet über die Transaktions-ID
    const free = dep.openUnits - held(p); // Becher, die noch draußen sind
    modal.innerHTML = String(html`<div class="sheet-backdrop"><div class="sheet stack" id="orderSheet" data-id="${o.id}">
      <h2>Bestellung ${o.number}</h2>
      <p class="muted">${statusLabel(o.status)} · ${fmtTime(o.createdAt)}${o.callName ? ` · ${o.callName}` : ''}</p>
      ${o.otherEvent ? html`<p class="pill pill-warn">Späte Rückgabe: Bestellung aus der beendeten Veranstaltung „${o.otherEvent.name}“</p>` : ''}
      <ul>${o.lines.map((l) => html`<li>${l.name}${l.unitPriceCents > 0 ? ` · ${money(l.unitPriceCents, cur)}` : ''}${l.discountCents > 0 ? ` (statt ${money(l.listPriceCents, cur)}, ${l.discountLabel})` : ''}${l.depositCents > 0 ? ` · Pfand ${money(l.depositCents, cur)}` : ''}</li>`)}</ul>
      ${p.amountCents ? html`<p><strong>${money(p.amountCents, cur)}</strong> · ${PAY_LABEL[p.status] || p.status}${p.transactionCode ? ` · SumUp ${p.transactionCode}` : ''}</p>` : html`<p class="muted">Kostenlose Bestellung.</p>`}
      ${swapMax(o) && (['open', 'failed'].includes(p.status) || (p.status === 'free' && swapUnits(o))) ? html`<div class="card stack">
        <strong>♻️ Becher getauscht</strong>
        <div class="small">Wie viele Becher bringt der Gast zurück? Dafür entfällt das neue Pfand. Antippen genügt.</div>
        <div class="row" id="swapUnits">${Array.from({ length: swapMax(o) + 1 }, (_, i) => html`<button class="btn ${i === swapUnits(o) ? 'btn-primary' : ''}" data-depswap="${i}" ${i === swapUnits(o) ? 'aria-pressed="true"' : ''}>${i === 0 ? 'Keiner' : i}</button>`)}</div>
        <p class="small muted">Nur wenn der Gast den Becher wirklich abgibt. Sein Pfand aus der früheren Bestellung bleibt offen und gilt für den neuen Becher; zurück gibt es das Geld mit dem Beleg von damals.</p>
      </div>` : ''}
      ${p.depositRefundPending ? html`<div class="card stack pay-later-card">
        <strong>🕓 ${p.depositRefundPending.units} Becher zurück, Erstattung ${money(p.depositRefundPending.cents, cur)} bei SumUp ungeklärt</strong>
        <p class="small">Die Rückgabe ist vermerkt, <strong>jetzt ist nichts weiter nötig</strong>. SumUp hat nicht geantwortet. Später in Ruhe im SumUp-Konto unter Transaktionen bei ${p.transactionCode || 'dieser Zahlung'} nachsehen, ob die Erstattung dort steht, und hier festhalten:</p>
        <div class="row"><button class="btn" data-depresolve="refunded">Steht bei SumUp: erstattet</button><button class="btn" data-depresolve="not_refunded">Steht nicht dort</button></div>
        <p class="small muted">„Steht nicht dort“: Die Becher bleiben als zurückgegeben vermerkt, die Erstattung lässt sich dann neu auslösen.</p>
      </div>` : ''}
      ${p.depositNoted ? html`<div class="card stack pay-later-card">
        <strong>🕓 ${p.depositNoted.units} Becher zurück, Erstattung steht noch aus</strong>
        <p class="small">Die Rückgabe ist vermerkt. Erstatten, sobald Zeit ist:</p>
        <div class="row">${sumupPaid && !p.depositRefundPending ? html`<button class="btn btn-primary" data-depret="settle">Jetzt auf die Karte erstatten (SumUp)</button>` : ''}
          <button class="btn" data-depret="settle-external">Am Kartengerät erstattet</button></div>
        ${p.depositRefundPending ? html`<p class="small muted">Über SumUp erst wieder, wenn die ungeklärte Erstattung oben festgehalten ist.</p>` : ''}
      </div>` : ''}
      ${dep.units ? html`<div class="card stack">
        <strong>♻️ Pfand: ${dep.units} Stück, ${money(dep.cents, cur)}${dep.returnedCents ? ` · zurück ${money(dep.returnedCents, cur)}` : ''}${dep.donatedUnits ? ` · gespendet ${dep.donatedUnits} Stück` : ''}</strong>
        ${!paid ? html`<p class="small muted">Pfand gibt es nur für bezahlte Bestellungen zurück.</p>`
          : !dep.openUnits ? html`<p class="small muted">${dep.donatedUnits ? (dep.returnedCents ? 'Das Pfand ist vollständig zurückgegeben oder gespendet.' : 'Der Gast hat das Pfand gespendet.') : 'Das Pfand ist vollständig zurückgegeben.'}</p>`
          : free <= 0 ? html`<p class="small muted">Alle Becher sind zurück. Es fehlt nur noch die Erstattung (oben).</p>`
          : html`${req(p) ? html`<p class="pill pill-warn">🙋 Gast hat ${Math.min(req(p).units, free)} Becher am Handy angemeldet. Bitte Becher zählen.</p>` : ''}<label class="f"><span>Zurückgegebene Stück</span><select id="depUnits">${free > 1 && !req(p) ? html`<option value="" selected>Bitte wählen</option>` : ''}${Array.from({ length: free }, (_, i) => html`<option value="${i + 1}" ${(req(p) ? i + 1 === Math.min(req(p).units, free) : free === 1) ? 'selected' : ''}>${i + 1}</option>`)}</select></label>
            <div class="row">${sumupPaid && !p.depositRefundPending ? html`<button class="btn btn-primary" data-depret="sumup">Auf die Karte erstatten (SumUp)</button>` : ''}
              <button class="btn ${sumupPaid && !p.depositRefundPending ? '' : 'btn-primary'}" data-depret="note">Rückgabe vermerken, später erstatten</button>
              <button class="btn" data-depret="external">Am Kartengerät erstattet</button>
              ${state.event && state.event.payment && state.event.payment.depositDonation ? html`<button class="btn" data-depret="donate">💚 Gast spendet das Pfand</button>` : ''}</div>
            <p class="small muted">Nie bar auszahlen. ${sumupPaid ? 'SumUp bucht den Betrag auf die Karte der Bestellung zurück. Klappt das gerade nicht, wird die Rückgabe von selbst vermerkt und steht unter „♻️ Pfand“ zum späteren Prüfen.' : 'Am Kartengerät bzw. im SumUp-Konto erstatten und hier bestätigen, oder die Rückgabe vermerken und später erstatten.'}</p>`}
      </div>` : ''}
      ${o.receiptToken && (paid || p.status === 'refunded') ? (receipt
        ? html`<div style="text-align:center"><img class="qr" style="width:220px;height:220px" src="/api/qr.svg?data=${encodeURIComponent(receiptUrl(o))}" alt="QR-Code: Beleg"><p class="small muted">Gast scannt den Code und bekommt den Beleg aufs Handy.</p></div>`
        : html`<p><button class="btn" data-receiptqr>🧾 Beleg-QR zeigen</button></p>`) : ''}
      <div class="sheet-actions"><button type="button" class="btn" data-close>Schließen</button></div>
    </div></div>`);
  }

  async function lookup(q, { fromTheke = false } = {}) {
    const query = String(q || '').trim();
    if (!query) return;
    try {
      const data = await api(`/api/bar/lookup?q=${encodeURIComponent(query)}`);
      if (data.item) {
        if (!data.item.published || data.item.soldOut) { CB.toast(`${data.item.name} ist ${data.item.soldOut ? 'ausverkauft' : 'nicht auf der Karte'}.`, 'error', 4000); return; }
        if (fromTheke || document.getElementById('manualForm')) addToTheke(data.item.id);
        else openTheke([data.item.id]);
        return;
      }
      const known = state.orders.find((o) => o.id === data.order.id);
      if (known) Object.assign(known, data.order); else state.orders.push(data.order);
      showOrder(data.order);
    } catch (err) { CB.toast(err.message, 'error', 5000); }
  }

  // Offenes Pfand: Liste aller bezahlten Bestellungen mit fehlenden Bechern, Suche nach Rufname oder Nummer
  let depositList = null;
  async function openDeposits(q = '') {
    try {
      const data = await api(`/api/bar/deposits?q=${encodeURIComponent(q)}`);
      depositList = data.orders;
      const rows = html`${data.orders.length ? html`<ul class="deposit-list">${data.orders.map((x) => { const d = depositInfo(x); return html`<li><button class="btn" data-depopen="${x.id}">${held(x.payment) ? html`<span class="pill pill-warn">🕓 ${held(x.payment)} zurück, Erstattung prüfen</span> ` : ''}${req(x.payment) ? html`<span class="pill pill-warn">🙋 ${Math.min(req(x.payment).units, d.openUnits)} Becher angemeldet</span> ` : ''}<strong>${x.number}</strong>${x.callName ? ` · ${x.callName}` : ''} · ${fmtTime(x.createdAt)} · ${d.openUnits - held(x.payment)} Becher draußen${x.otherEvent ? html` · <span class="pill pill-muted">beendet: ${x.otherEvent.name}</span>` : ''} · ${x.lines.map((l) => l.name).join(', ')}</button></li>`; })}</ul>` : html`<p class="muted">${q ? 'Nichts gefunden.' : 'Kein Pfand offen.'}</p>`}`;
      if (document.getElementById('depositRows')) { document.getElementById('depositRows').innerHTML = String(rows); return; }
      modal.innerHTML = String(html`<div class="sheet-backdrop"><div class="sheet stack" id="depositSheet">
        <h2>♻️ Offenes Pfand</h2>
        <p class="muted">${data.checks ? html`<strong>${data.checks} Bestellung${data.checks === 1 ? '' : 'en'} mit Bechern, die zurück sind, aber noch nicht erstattet (oben, 🕓).</strong> Wenn Zeit ist: antippen und erstatten. ` : ''}${data.requests ? html`<strong>${data.requests} Rückgabe${data.requests === 1 ? '' : 'n'} vom Gast angemeldet (oben).</strong> Becher zählen, antippen, erstatten. ` : ''}${data.total} Bestellungen, ${data.openUnits} Becher noch draußen. Für Gäste ohne Beleg: nach Rufname oder Nummer suchen, Bestellung antippen. Die Suche findet auch Bestellungen aus beendeten Veranstaltungen.</p>
        <input type="search" id="depositSearch" placeholder="Rufname oder Nummer" autocomplete="off" spellcheck="false" aria-label="Offenes Pfand durchsuchen">
        <div id="depositRows">${rows}</div>
        <div class="sheet-actions"><button type="button" class="btn" data-close>Schließen</button></div>
      </div></div>`);
      const inp = document.getElementById('depositSearch');
      let timer = null;
      inp.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => openDeposits(inp.value.trim()), 200); });
      inp.focus();
    } catch (err) { CB.toast(err.message, 'error', 5000); }
  }
  document.getElementById('depositsBtn').addEventListener('click', () => openDeposits());

  // --- Cocktailmaschine
  const mach = () => (state.event && state.event.machine) || null;
  const MACHINE_STATE = { queued: 'wartet auf Maschine', sent: 'an Maschine gesendet', preparing: 'Maschine mixt', done: 'Maschine fertig', error: 'Maschine: Fehler', manual: 'von Hand' };
  function machineBadge(o, l) {
    const m = l.machine;
    if (!m) return '';
    const active = ['new', 'in_progress'].includes(o.status);
    const dis = state.busy.has(o.id) ? 'disabled' : '';
    const pct = m.state === 'preparing' ? ` ${Math.round(m.progress || 0)} %` : '';
    const cls = m.state === 'error' ? 'pill-danger' : m.state === 'done' ? '' : m.state === 'manual' ? 'pill-muted' : 'pill-warn';
    let btns = '';
    if (active && m.state === 'error') btns = html`<button class="btn btn-sm btn-primary" data-job="retry" data-id="${o.id}" data-line="${l.lineId}" ${dis}>Nochmal an Maschine</button><button class="btn btn-sm" data-job="manual" data-id="${o.id}" data-line="${l.lineId}" ${dis}>Von Hand mixen</button>`;
    else if (active && m.state === 'queued') btns = html`<button class="btn btn-sm btn-ghost" data-job="manual" data-id="${o.id}" data-line="${l.lineId}" ${dis}>Von Hand mixen</button>`;
    else if (active && ['sent', 'preparing'].includes(m.state)) btns = html`<button class="btn btn-sm btn-ghost" data-job="stop" data-id="${o.id}" data-line="${l.lineId}" ${dis}>Maschine stoppen</button>`;
    else if (active && m.state === 'manual') btns = html`<button class="btn btn-sm btn-ghost" data-job="retry" data-id="${o.id}" data-line="${l.lineId}" ${dis}>Doch an Maschine</button>`;
    return html`<div class="row machine-row"><span class="pill ${cls}" data-machine-state="${m.state}">⚙ ${MACHINE_STATE[m.state] || m.state}${pct}</span>${m.state === 'preparing' ? html`<progress max="100" value="${m.progress || 0}"></progress>` : ''}${m.error && m.state === 'error' ? html`<span class="small">${m.error}</span>` : ''}<span class="spacer"></span>${btns}</div>`;
  }

  function machinePanel() {
    const m = mach();
    // Ohne Anbindung („Keine Maschine“) gibt es nichts zu melden, nur die Bestandswarnungen
    const linked = m && m.on && m.mode && m.mode !== 'off';
    if (!m || (!linked && !(m.alerts || []).length)) return '';
    const MODE = { simulator: 'Nachgebaute Maschine', addon: 'CocktailBerry (Addon)', api: 'CocktailBerry (direkt)' };
    const alerts = m.alerts || [];
    const status = !linked ? '' : !m.online ? html`<span class="pill pill-danger">offline</span>` : m.busy ? html`<span class="pill pill-warn">mixt gerade</span>` : html`<span class="pill">bereit</span>`;
    return html`<section class="card stack machine-panel" style="margin:1rem">
      ${linked ? html`<div class="row"><strong>⚙ ${MODE[m.mode] || 'Cocktailmaschine'}</strong>${status}${m.glass === false ? html`<span class="pill pill-warn">kein Glas</span>` : ''}<span class="spacer"></span>
        ${m.mode === 'simulator' ? html`<span class="small muted">Testen:</span><button class="btn btn-sm" data-sim="glass" data-value="${m.glass === false ? '1' : '0'}">${m.glass === false ? 'Glas hinstellen' : 'Glas wegnehmen'}</button><button class="btn btn-sm" data-sim="online" data-value="${m.online ? '0' : '1'}">${m.online ? 'Ausfall' : 'Wieder an'}</button><button class="btn btn-sm" data-sim="fail">Nächster Drink scheitert</button>` : ''}
      </div>` : ''}
      ${m.mode === 'addon' && !m.tokenSet ? html`<div class="small">Maschinen-Schlüssel fehlt (MACHINE_TOKEN). Das Addon kann keine Aufträge abholen.</div>` : ''}
      ${alerts.map((a) => html`<div class="row alert-${a.kind}"><span class="pill ${a.kind === 'out' ? 'pill-danger' : 'pill-warn'}">${a.kind === 'swap' ? 'Flasche wechseln' : a.kind === 'out' ? 'leer' : 'knapp'}</span><span>${a.text}</span><span class="spacer"></span>
        ${a.kind === 'swap' ? (a.canSwap ? html`<button class="btn btn-sm btn-primary" data-swap="${a.name}">Flasche gewechselt</button>` : html`<span class="small">Keine volle Flasche mehr im Lager</span>`) : ''}
        <button class="btn btn-sm" data-addbottle="${a.name}">+1 Flasche ins Lager</button></div>`)}
    </section>`;
  }

  function stockTable() {
    const m = mach();
    const list = (m && m.stock) || [];
    if (!list.length) return '';
    const unit = (s) => (s.unit === 'portion' ? 'Port.' : 'ml');
    return html`<section class="card stack"><h3 style="margin:0">Zutatenbestand</h3>
      <p class="small muted" style="margin:0">Gezählt wird alles: Lager, angebrochene Flaschen an der Bar und die Flasche in der Maschine. Mengen in der Administration genauer einstellen.</p>
      <div style="overflow-x:auto"><table class="table"><thead><tr><th>Zutat</th><th>Volle Flaschen</th><th>Angebrochen</th><th>Maschine</th><th></th></tr></thead><tbody>
      ${list.map((s) => html`<tr><td>${s.name}</td><td>${s.fullBottles}</td><td>${Math.round(s.openMl)} ${unit(s)}</td><td>${s.inMachine ? html`${Math.round(s.machineMl)} ml` : '–'}</td>
        <td class="row" style="gap:.3rem"><button class="btn btn-sm" data-addbottle="${s.name}">+1</button><button class="btn btn-sm btn-ghost" data-addbottle="${s.name}" data-value="-1">−1</button>${s.inMachine && s.fullBottles > 0 ? html`<button class="btn btn-sm" data-swap="${s.name}">Flasche gewechselt</button>` : ''}</td></tr>`)}
      </tbody></table></div></section>`;
  }

  async function stockCall(body, okText) {
    try {
      await api('/api/bar/stock', { method: 'POST', body: { eventId: state.event.id, ...body } });
      if (okText) CB.toast(okText, 'ok');
      await load();
    } catch (err) { CB.toast(err.message, 'error', 6000); }
  }

  function orderCard(o) {
    const mins = minutesSince(o.createdAt);
    const late = (o.status === 'new' || o.status === 'in_progress') && mins >= 10;
    const busy = state.busy.has(o.id);
    const dis = busy ? 'disabled' : '';
    let actions = '';
    if (state.confirmCancel === o.id) {
      const paidOrder = o.payment && o.payment.status === 'paid';
      actions = html`${paidOrder ? html`<div class="stack"><div class="small">Bezahlt: Grund angeben. Geld zurück? Danach zusätzlich „Geld erstattet? Festhalten …“ wählen.</div><input type="text" maxlength="200" data-cancel-reason="${o.id}" value="${state.reasons[o.id] || ''}" placeholder="Grund für das Storno (Pflicht)" aria-label="Grund für das Storno"></div>` : ''}<div class="actions"><button class="btn btn-danger" data-do="cancel" data-id="${o.id}" ${dis}>Wirklich stornieren</button><button class="btn" data-do="cancel-abort">Nein</button></div>`;
    } else if ((o.status === 'new' || o.status === 'in_progress') && workflow() === 'direct') {
      // Einfacher Ablauf, 1 Tipp: Gast wartet an der Theke
      actions = html`<div class="actions">${pickupBtn(o, dis)}</div>`;
    } else if ((o.status === 'new' || o.status === 'in_progress') && workflow() === 'simple') {
      // Einfacher Ablauf, 2 Tipps: Fertig ruft die Nummer auf dem Monitor auf
      actions = html`<div class="actions"><button class="btn btn-primary btn-lg" data-do="ready" data-id="${o.id}" ${dis}>Fertig · Nummer aufrufen</button></div>`;
    } else if (o.status === 'new') {
      actions = html`<div class="actions"><button class="btn" data-do="in_progress" data-id="${o.id}" title="Zeigt den anderen an der Bar, wer diesen Drink mixt. Allein an der Bar direkt „Abholbereit“ tippen." ${dis}>Übernehmen</button><button class="btn btn-primary" data-do="ready" data-id="${o.id}" ${dis}>Abholbereit</button></div>`;
    } else if (o.status === 'in_progress') {
      actions = html`<div class="actions"><button class="btn btn-primary btn-lg" data-do="ready" data-id="${o.id}" ${dis}>Abholbereit</button></div><div class="row small"><button class="btn btn-sm btn-ghost" data-do="new" data-id="${o.id}" ${dis}>Freigeben</button></div>`;
    } else if (o.status === 'ready') {
      actions = html`<div class="actions">${pickupBtn(o, dis)}</div><div class="row small"><button class="btn btn-sm btn-ghost" data-do="${workflow() === 'full' ? 'in_progress' : 'new'}" data-id="${o.id}" ${dis}>Zurück in Zubereitung</button></div>`;
    } else if (o.status === 'picked_up') {
      actions = html`<div class="row small"><button class="btn btn-sm" data-do="ready" data-id="${o.id}" ${dis}>Doch nicht ausgegeben</button></div>`;
    } else if (o.status === 'cancelled') {
      actions = html`<div class="row small"><button class="btn btn-sm" data-do="new" data-id="${o.id}" ${dis}>Storno zurücknehmen</button></div>`;
    }
    const showRecipe = ['new', 'in_progress'].includes(o.status);
    const lineBlock = (l, i) => {
      const recipe = l.recipe || {};
      return html`<div class="order-line ${o.lines.length > 1 ? 'multi' : ''}">
      ${o.lines.length > 1 ? html`<div class="line-no">Artikel ${i + 1} von ${o.lines.length}</div>` : ''}
      <div class="drinkname">${l.name} ${l.alcoholFree ? html`<span class="pill badge-af">alkoholfrei</span>` : (l.kind || 'drink') === 'drink' && !(l.choice && l.choice.virgin) ? html`<span class="pill pill-age" title="Jugendschutz: Alkohol nur an Volljährige, im Zweifel Ausweis zeigen lassen">ab 18</span>` : ''}</div>
      ${l.choiceText ? html`<div class="choice-text"><strong>${l.choiceText}</strong></div>` : ''}
      ${machineBadge(o, l)}
      ${showRecipe && (recipe.amounts || recipe.steps || recipe.garnish || recipe.glass) ? html`<details ${o.status === 'in_progress' ? 'open' : ''}><summary>Rezept</summary><div class="recipe">${recipe.glass ? html`<div><strong>Glas:</strong> ${recipe.glass}</div>` : ''}${recipe.amounts ? html`<div><strong>Mengen:</strong> ${recipe.amounts}</div>` : ''}${recipe.steps ? html`<div><strong>Zubereitung:</strong> ${recipe.steps}</div>` : ''}${recipe.garnish ? html`<div><strong>Garnitur:</strong> ${recipe.garnish}</div>` : ''}</div></details>` : ''}
      ${showRecipe && (l.ingredients || []).length ? html`<div class="small muted">Zutaten: ${l.ingredients.join(', ')}</div>` : ''}
      ${(() => { const d = drinkOf(l); return d && d.allergens && ['food', 'snack'].includes(d.kind) ? html`<div class="small"><strong>Allergene:</strong> ${d.allergens}</div>` : ''; })()}
      </div>`;
    };
    // Markierung: Bezeichnung der Gruppe, dazu Organisation (persönlicher Code) bzw. Gruppenname
    const prioLabel = o.priorityLabel || (o.guestGroupId ? 'Ehrengast' : o.member ? 'Mitglied' : '');
    const prioDetail = o.memberOrg || o.priorityGroupName || o.guestGroupName || '';
    return html`<article class="order st-${o.status} ${late ? 'late' : ''} ${o.priority ? 'is-member' : ''}">
      <div class="row"><span class="num">${o.number}</span>${o.priority ? html`<span class="member-tag" title="Bevorzugt zubereiten${o.priorityGroupName ? ` · Gruppe ${o.priorityGroupName}` : ''}">★ ${prioLabel}${prioDetail ? html` · ${prioDetail}` : ''}</span>` : ''}<span class="spacer"></span><span class="pill ${o.status === 'ready' ? '' : 'pill-muted'}">${statusLabel(o.status)}</span></div>
      ${o.callName ? html`<div class="callname">Rufname: <strong>${o.callName}</strong></div>` : html`<div class="callname muted">ohne Rufnamen · Nummer aufrufen</div>`}
      ${o.lines.length > 1 ? html`<div class="pill pill-warn" style="margin:.3rem 0">${o.lines.length} Artikel</div>` : ''}
      ${o.lines.map(lineBlock)}
      ${paymentRow(o)}
      <div class="meta">${channelLabel(o.channel)} · bestellt ${fmtTime(o.createdAt)} (vor ${mins} min)${o.claimedBy ? html` · übernommen von ${o.claimedBy}` : ''}${o.test ? ' · TEST' : ''}${o.cancelReason ? html` · ${o.cancelReason}` : ''}</div>
      ${actions}
      ${['new', 'in_progress', 'ready'].includes(o.status) && state.confirmCancel !== o.id ? html`<div class="row small"><span class="spacer"></span><button class="btn btn-sm btn-ghost" data-do="cancel-ask" data-id="${o.id}">Stornieren</button></div>` : ''}
    </article>`;
  }

  function renderAvailability() {
    const e = state.event;
    if (!e) return '';
    return html`<section class="stack">
      <div class="card row">
        <label class="switch"><input type="checkbox" data-toggle="accepting" ${e.acceptingOrders ? 'checked' : ''}> Bestellannahme offen</label>
        <label class="switch"><input type="checkbox" data-toggle="mobile" ${e.mobileOrdering ? 'checked' : ''}> Handybestellung per QR-Code aktiv</label>
        <label class="switch"><input type="checkbox" data-toggle="sound" ${state.sound ? 'checked' : ''}> Ton bei neuer Bestellung</label>
      </div>
      ${(() => {
        const rs = (payMode() === 'sumup_cloud' && e.payment && e.payment.readers) || [];
        if (rs.length < 2) return '';
        return html`<div class="card row"><label class="small">Kartenterminal an diesem Gerät
          <select data-myterminal>
            <option value="" ${!state.myTerminal ? 'selected' : ''}>alle passenden zeigen</option>
            ${rs.map((r) => html`<option value="${r.id}" ${state.myTerminal === r.id ? 'selected' : ''}>${r.name}</option>`)}
          </select></label><span class="small muted">Gilt nur für dieses Gerät. Passt das Terminal nicht zur Bestellung (anderer Verkäufer), erscheinen die passenden.</span></div>`;
      })()}
      <div class="avail">${e.drinks.filter((d) => d.status === 'published').map((d) => html`<div class="card stack">
        <div class="row"><strong style="font-size:1.2rem">${d.name}</strong><span class="spacer"></span>${d.soldOut || d.stock === 0 ? html`<span class="pill pill-danger">ausverkauft</span>` : d.noStock ? html`<span class="pill pill-danger">Zutat fehlt</span>` : html`<span class="pill">verfügbar</span>`}</div>
        <div class="small muted">${d.sponsors.join(' & ')}</div>
        <div class="row">
          <button class="btn ${d.soldOut ? 'btn-primary' : 'btn-danger'}" data-soldout="${d.id}" data-value="${d.soldOut ? '0' : '1'}">${d.soldOut ? 'Wieder verfügbar' : 'Ausverkauft'}</button>
          <label class="small">Bestand <input type="number" min="0" style="width:5rem" class="btn btn-sm" data-stock="${d.id}" value="${d.stock == null ? '' : d.stock}" placeholder="∞"></label>
        </div>
      </div>`)}</div>
      ${stockTable()}
      ${e.drinks.some((d) => d.status !== 'published') ? html`<p class="small muted">Ausgeblendete Drinks werden in der Administration veröffentlicht.</p>` : ''}
    </section>`;
  }

  function renderStationFilter() {
    let box = document.getElementById('stationFilter');
    const list = stationList();
    if (list.length < 2) { if (box) box.remove(); return; }
    if (!box) {
      box = document.createElement('label');
      box.id = 'stationFilter';
      box.className = 'small station-filter';
      document.getElementById('tabs').after(box);
      box.addEventListener('change', (ev) => {
        state.stationFilter = ev.target.value;
        localStorage.setItem('cb.bar.stationFilter', state.stationFilter);
        render();
      });
    }
    box.innerHTML = String(html`Station <select class="btn btn-sm"><option value="">Alle Stationen</option>${list.map((st) => html`<option value="${st.id}" ${st.id === state.stationFilter ? 'selected' : ''}>${st.name}</option>`)}</select>`);
  }

  // Schlange der am Handy angemeldeten Pfand-Rückgaben: älteste oben, ein Tipp bestätigt
  function depositQueuePanel() {
    const q = state.depositQueue || [];
    if (!q.length) return '';
    const mins = (at) => Math.max(0, Math.round((Date.now() - Date.parse(at)) / 60000));
    return html`<section class="card deposit-queue" id="depositQueue">
      <div class="row"><strong>🙋 Pfand-Rückgaben angemeldet (${q.length})</strong><span class="small muted">Becher an der Rückgabe zählen, dann bestätigen. Die neueste steht oben, nach 15 Minuten läuft eine Anmeldung ab.</span></div>
      <ul>${q.map((x) => { const m = mins(x.at); const dis = state.busy.has(`q:${x.id}`) ? 'disabled' : ''; return html`<li class="row">
        <span class="deposit-queue-who"><strong>${x.number}</strong>${x.callName ? ` · ${x.callName}` : ''} · <strong>${x.units} Becher</strong>${x.unitCents ? ` · ${money(x.units * x.unitCents, x.currency)}` : ''} · ${m < 1 ? 'gerade eben' : `seit ${m} min`}</span>
        <span class="spacer"></span>
        <button class="btn btn-sm btn-primary" data-queueok="${x.id}" ${dis}>✓ ${x.units} Becher da${x.sumup ? ', erstatten' : ', vermerken'}</button>
        <button class="btn btn-sm" data-queueopen="${x.number}" ${dis}>Andere Zahl</button>
        <button class="btn btn-sm btn-ghost" data-queueno="${x.id}" ${dis}>Keine Becher da</button>
      </li>`; })}</ul>
    </section>`;
  }

  function render() {
    renderBanner();
    const e = state.event;
    document.getElementById('evName').textContent = e ? e.name : 'Bar';
    accepting.checked = !!(e && e.acceptingOrders);
    document.getElementById('terminalHelpBtn').classList.toggle('hidden', payMode() !== 'sumup_cloud');
    document.getElementById('cPrep').textContent = prepOrders().length;
    document.getElementById('cPickup').textContent = readyOrders().length;
    document.querySelectorAll('#tabs button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === state.tab)));
    renderStationFilter();
    let list = [];
    let empty = '';
    if (state.tab === 'prep') { list = prepOrders(); empty = 'Keine offenen Bestellungen. Zeit für Eis und Garnitur.'; }
    if (state.tab === 'pickup') { list = readyOrders(); empty = 'Gerade ist nichts abholbereit.'; }
    if (state.tab === 'all') { list = [...prepOrders(), ...readyOrders()]; empty = 'Keine offenen Bestellungen.'; }
    if (state.tab === 'history') { list = doneOrders().slice(0, 60); empty = 'Noch nichts ausgegeben.'; }
    if (state.tab === 'avail') { main.innerHTML = String(html`${depositQueuePanel()}${machinePanel()}${renderAvailability()}`); return; }
    // Begonnene Eingabe eines Grundes (Storno/Erstattung) übersteht das Neuzeichnen
    const act = document.activeElement;
    const keep = act && main.contains(act) && (act.dataset.cancelReason || act.dataset.refundReason) ? { sel: act.dataset.cancelReason ? `[data-cancel-reason="${act.dataset.cancelReason}"]` : `[data-refund-reason="${act.dataset.refundReason}"]`, pos: act.selectionStart } : null;
    const claimHint = state.tab === 'prep' && workflow() === 'full' && list.some((o) => o.status === 'new')
      ? html`<p class="small muted claim-hint" style="margin:.5rem 1rem 0">„Übernehmen“ zeigt den anderen an der Bar, wer mixt. Allein an der Bar geht „Abholbereit“ direkt, oder in den Grunddaten den Ablauf „Einfach“ wählen.</p>` : '';
    main.innerHTML = String(html`${depositQueuePanel()}${machinePanel()}${claimHint}${list.length ? html`<div class="orders">${list.map(orderCard)}</div>` : html`<p class="empty">${empty}</p>`}`);
    if (keep) { const el = main.querySelector(keep.sel); if (el) { el.focus(); try { el.setSelectionRange(keep.pos, keep.pos); } catch { /* egal */ } } }
  }

  async function setStatus(id, status, reason) {
    const order = state.orders.find((o) => o.id === id);
    if (!order) return;
    state.busy.add(id);
    render();
    try {
      const { order: updated } = await api(`/api/bar/orders/${id}/status`, { method: 'POST', body: { status, expectedStatus: order.status, station: stationInput.value.trim(), reason } });
      Object.assign(order, updated);
    } catch (err) {
      CB.toast(err.message, 'error', 5000);
      await load();
    } finally {
      state.busy.delete(id);
      state.confirmCancel = null;
      render();
    }
  }

  // Geführte Terminal-Hilfe (terminal-hilfe.js): Knopf oben und an Fehlermeldungen der Kartenzahlung
  const terminalHelpBtn = document.getElementById('terminalHelpBtn');
  const openTerminalHelp = (flow) => TerminalHilfe.open({ eventId: state.event && state.event.id, flow: flow || 'start' });
  terminalHelpBtn.addEventListener('click', () => openTerminalHelp());
  TerminalHilfe.onPaired = () => load();
  main.addEventListener('click', (e) => {
    const h = e.target.closest('[data-terminal-help]');
    if (h) openTerminalHelp(h.dataset.terminalHelp);
  });

  main.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-do],[data-soldout],[data-pay],[data-job],[data-sim],[data-swap],[data-addbottle],[data-terminal],[data-terminal-cancel]');
    if (!b) return;
    if (b.dataset.terminal || b.dataset.terminalCancel) {
      const id = b.dataset.terminal || b.dataset.terminalCancel;
      state.busy.add(id); render();
      try {
        const url = b.dataset.terminal ? `/api/bar/orders/${id}/terminal` : `/api/bar/orders/${id}/terminal/cancel`;
        const { order } = await api(url, { method: 'POST', body: { readerId: b.dataset.reader, station: stationInput.value.trim() } });
        Object.assign(state.orders.find((o) => o.id === id) || {}, order);
        if (b.dataset.terminal) CB.toast('Betrag ist am Terminal. Gast hält die Karte hin.', 'ok', 4000);
      } catch (err) { CB.toast(err.message, 'error', 7000); await load(); }
      state.busy.delete(id); render();
      return;
    }
    if (b.dataset.job) {
      const id = b.dataset.id;
      state.busy.add(id); render();
      try { await api(`/api/bar/machine/jobs/${id}/${b.dataset.line}`, { method: 'POST', body: { action: b.dataset.job } }); await load(); } catch (err) { CB.toast(err.message, 'error', 5000); }
      state.busy.delete(id); render();
      return;
    }
    if (b.dataset.sim) {
      const body = b.dataset.sim === 'fail' ? { failNext: 'Test: Pumpe meldet Fehler' } : { [b.dataset.sim]: b.dataset.value === '1' };
      try { await api('/api/bar/machine/simulator', { method: 'POST', body }); await load(); } catch (err) { CB.toast(err.message, 'error'); }
      return;
    }
    if (b.dataset.swap) return stockCall({ swap: b.dataset.swap }, `${b.dataset.swap}: neue Flasche in der Maschine.`);
    if (b.dataset.addbottle) return stockCall({ patch: [{ name: b.dataset.addbottle, addBottles: Number(b.dataset.value || 1) }] });
    if (b.dataset.pay === 'paid-ask') { state.confirmPaid = b.dataset.id; render(); return; }
    if (b.dataset.pay === 'paid-abort') { state.confirmPaid = null; render(); return; }
    if (b.dataset.pay) {
      const id = b.dataset.id;
      state.confirmPaid = null;
      state.busy.add(id);
      render();
      try {
        const { order } = await api(`/api/bar/orders/${id}/payment`, { method: 'POST', body: { status: b.dataset.pay, station: stationInput.value.trim() } });
        Object.assign(state.orders.find((o) => o.id === id) || {}, order);
      } catch (err) { CB.toast(err.message, 'error', 5000); }
      state.busy.delete(id);
      render();
      return;
    }
    if (b.dataset.soldout) {
      try {
        await api(`/api/bar/drinks/${b.dataset.soldout}`, { method: 'PATCH', body: { soldOut: b.dataset.value === '1' } });
        await load();
      } catch (err) { CB.toast(err.message, 'error'); }
      return;
    }
    const d = b.dataset.do;
    if (d === 'cancel-ask') { state.confirmCancel = b.dataset.id; render(); return; }
    if (d === 'cancel-abort') { state.confirmCancel = null; render(); return; }
    if (d === 'cancel') {
      const o = state.orders.find((x) => x.id === b.dataset.id);
      const input = main.querySelector(`[data-cancel-reason="${b.dataset.id}"]`);
      if (o && o.payment && o.payment.status === 'paid') {
        const why = input ? input.value.trim() : '';
        if (why.length < 3) { CB.toast('Bitte einen Grund für das Storno angeben.', 'error', 4000); if (input) input.focus(); return; }
        return setStatus(b.dataset.id, 'cancelled', `${why} (storniert an ${stationInput.value.trim() || 'Theke'})`);
      }
      return setStatus(b.dataset.id, 'cancelled', `storniert an ${stationInput.value.trim() || 'Theke'}`);
    }
    if (d === 'refund-ask') { state.confirmRefund = b.dataset.id; render(); const i = main.querySelector(`[data-refund-reason="${b.dataset.id}"]`); if (i) i.focus(); return; }
    if (d === 'refund-abort') { state.confirmRefund = null; render(); return; }
    if (d === 'refund') {
      const id = b.dataset.id;
      const input = main.querySelector(`[data-refund-reason="${id}"]`);
      const why = input ? input.value.trim() : '';
      if (why.length < 3) { CB.toast('Bitte einen Grund für die Erstattung angeben.', 'error', 4000); if (input) input.focus(); return; }
      state.busy.add(id); render();
      try {
        const { order } = await api(`/api/bar/orders/${id}/payment`, { method: 'POST', body: { status: 'refunded', reason: why, station: stationInput.value.trim() } });
        Object.assign(state.orders.find((o) => o.id === id) || {}, order);
        state.confirmRefund = null;
      } catch (err) { CB.toast(err.message, 'error', 6000); }
      state.busy.delete(id); render();
      return;
    }
    setStatus(b.dataset.id, d);
  });

  main.addEventListener('input', (e) => {
    if (e.target.dataset.cancelReason) state.reasons[e.target.dataset.cancelReason] = e.target.value;
    if (e.target.dataset.refundReason) state.reasons[`r:${e.target.dataset.refundReason}`] = e.target.value;
  });

  main.addEventListener('change', async (e) => {
    const t = e.target;
    if (t.dataset.stock) {
      try {
        await api(`/api/bar/drinks/${t.dataset.stock}`, { method: 'PATCH', body: { stock: t.value === '' ? null : Number(t.value) } });
        await load();
      } catch (err) { CB.toast(err.message, 'error'); }
    }
    if (t.dataset.myterminal !== undefined) {
      state.myTerminal = t.value;
      localStorage.setItem('cb.bar.terminal', t.value);
      render();
      return;
    }
    if (t.dataset.toggle === 'sound') {
      state.sound = t.checked;
      localStorage.setItem('cb.bar.sound', t.checked ? '1' : '0');
      if (t.checked) beep();
    }
    if (t.dataset.toggle === 'accepting' || t.dataset.toggle === 'mobile') {
      try {
        const body = t.dataset.toggle === 'accepting' ? { acceptingOrders: t.checked } : { acceptingOrders: state.event.acceptingOrders, mobileOrdering: t.checked };
        await api('/api/bar/accepting', { method: 'POST', body });
        await load();
      } catch (err) { CB.toast(err.message, 'error'); }
    }
  });

  accepting.addEventListener('change', async () => {
    try {
      await api('/api/bar/accepting', { method: 'POST', body: { acceptingOrders: accepting.checked } });
      CB.toast(accepting.checked ? 'Bestellannahme ist wieder offen.' : 'Annahmepause aktiv.', 'ok');
      await load();
    } catch (err) { CB.toast(err.message, 'error'); accepting.checked = !accepting.checked; }
  });

  document.getElementById('tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (!b) return;
    state.tab = b.dataset.tab;
    localStorage.setItem('cb.bar.tab', state.tab);
    render();
  });

  // Thekenbestellung: für Gäste ohne Gerät oder wenn das Gäste-iPad ausfällt. Mehrere Artikel
  // (z. B. Fanartikel per Barcode-Scanner) in einer Bestellung.
  let theke = null; // { items: [id], key }
  const availItems = () => ((state.event && state.event.drinks) || []).filter((d) => d.status === 'published' && !d.soldOut && d.stock !== 0 && !d.noStock);
  function renderThekeItems() {
    const box = document.getElementById('thekeItems');
    if (!box || !theke) return;
    const e = state.event;
    const byId = new Map(e.drinks.map((d) => [d.id, d]));
    const total = theke.items.reduce((n, id) => n + ((byId.get(id) || {}).priceCents || 0) + ((byId.get(id) || {}).depositCents || 0), 0);
    box.innerHTML = String(theke.items.length ? html`<ul class="theke-items">${theke.items.map((id, i) => { const d = byId.get(id) || {}; return html`<li class="row"><span>${d.name}</span><span class="small muted">${d.sponsors && d.sponsors.length ? d.sponsors.join(' & ') : d.priceCents ? money(d.priceCents, e.currency) : ''}${d.depositCents ? ` + Pfand ${money(d.depositCents, e.currency)}` : ''}</span><span class="spacer"></span><button type="button" class="btn btn-sm btn-ghost" data-thekeremove="${i}" aria-label="${d.name} entfernen">✕</button></li>`; })}</ul>${total ? html`<p><strong>Zu zahlen: ${money(total, e.currency)}</strong></p>` : ''}` : html`<p class="small muted">Noch kein Artikel. Unten wählen oder scannen.</p>`);
  }
  function addToTheke(id) {
    if (!theke) return openTheke([id]);
    theke.items.push(id);
    renderThekeItems();
  }
  function openTheke(initial = []) {
    const e = state.event;
    if (!e) return;
    const avail = availItems();
    theke = { items: [...initial], key: CB.uuid() };
    modal.innerHTML = String(html`<div class="sheet-backdrop"><form class="sheet stack" id="manualForm">
      <h2>Bestellung an der Theke erfassen</h2>
      <div id="thekeItems"></div>
      <div class="row" style="align-items:flex-end"><label class="f" style="flex:1"><span>Artikel</span><select id="thekeSelect">${avail.map((d) => html`<option value="${d.id}">${d.name} · ${d.sponsors.length ? d.sponsors.join(' & ') : d.priceCents ? money(d.priceCents, e.currency) : ''}</option>`)}</select></label>
        <button type="button" class="btn" data-thekeadd>Hinzufügen</button></div>
      <label class="f"><span>Barcode scannen (freiwillig)</span><input type="text" data-scan data-scan-theke inputmode="numeric" autocomplete="off" spellcheck="false" placeholder="Scanner hier hineinscannen"></label>
      <label class="f"><span>Rufname (freiwillig)</span><input type="text" name="callName" maxlength="30"></label>
      ${(e.priorityGroups || []).length ? html`<label class="f"><span>★ Bevorzugte Gruppe (wird oben einsortiert)</span><select name="priorityGroupId"><option value="">– normaler Gast –</option>${e.priorityGroups.map((g) => html`<option value="${g.id}">${g.name} (${g.label}${g.window === 'time' ? `, ${g.from.slice(11)}–${g.until.slice(11)}` : ''}${g.window === 'time' && g.state === 'active' ? ', jetzt' : ''})</option>`)}</select></label>
        ${e.priorityGroups.some((g) => g.access === 'personal') ? html`<label class="f"><span>Persönlicher Code (freiwillig, ordnet die Person zu)</span><input type="text" name="memberCode" maxlength="20" autocapitalize="characters" spellcheck="false"></label>` : ''}` : ''}
      <div class="sheet-actions"><button type="button" class="btn" data-close>Abbrechen</button><button class="btn btn-primary">Anlegen</button></div>
    </form></div>`);
    renderThekeItems();
    const form = document.getElementById('manualForm');
    if (initial.length) { const sc = form.querySelector('[data-scan-theke]'); if (sc) sc.focus(); }
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (ev.submitter && ev.submitter.dataset.thekeadd !== undefined) return;
      const fd = new FormData(form);
      const items = theke.items.length ? theke.items : [document.getElementById('thekeSelect').value].filter(Boolean);
      if (!items.length) { CB.toast('Bitte einen Artikel wählen.', 'error'); return; }
      form.querySelector('.btn-primary').disabled = true;
      try {
        const { order } = await api('/api/bar/orders', { method: 'POST', body: { eventId: e.id, itemIds: items, itemId: items[0], callName: fd.get('callName'), memberCode: fd.get('memberCode') || undefined, priorityGroupId: fd.get('priorityGroupId') || undefined, idempotencyKey: theke.key } });
        theke = null;
        modal.innerHTML = String(html`<div class="sheet-backdrop"><div class="sheet" style="text-align:center"><p>Bestellnummer für den Gast:</p><div class="num" style="font-size:5rem;font-weight:900">${order.number}</div>${order.lines.map((l) => html`<p class="handover text">${l.sponsorText}</p>`)}<button class="btn btn-primary btn-lg" data-close>OK</button></div></div>`);
        load();
      } catch (err) {
        CB.toast(err.message, 'error', 6000);
        form.querySelector('.btn-primary').disabled = false;
      }
    });
  }
  document.getElementById('manualBtn').addEventListener('click', () => openTheke());

  // Scanner: Barcode-Scanner tippen wie eine Tastatur und schicken am Ende Enter.
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (e.key !== 'Enter' || !t || t.dataset.scan === undefined) return;
    e.preventDefault();
    const v = t.value;
    t.value = '';
    lookup(v, { fromTheke: t.dataset.scanTheke !== undefined });
  });

  modal.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-thekeadd],[data-thekeremove],[data-depret],[data-receiptqr],[data-depswap],[data-depopen],[data-depresolve]');
    if (!b) return;
    if (b.dataset.depopen) {
      const hit = (depositList || []).find((x) => x.id === b.dataset.depopen);
      if (!hit) return;
      const known = state.orders.find((x) => x.id === hit.id);
      if (known) Object.assign(known, hit); else state.orders.push(hit);
      showOrder(hit);
      return;
    }
    if (b.dataset.thekeadd !== undefined) { const sel = document.getElementById('thekeSelect'); if (sel && sel.value) addToTheke(sel.value); return; }
    if (b.dataset.thekeremove !== undefined) { theke.items.splice(Number(b.dataset.thekeremove), 1); renderThekeItems(); return; }
    const sheet = document.getElementById('orderSheet');
    const o = sheet && state.orders.find((x) => x.id === sheet.dataset.id);
    if (!o) return;
    if (b.dataset.receiptqr !== undefined) { showOrder(o, { receipt: true }); return; }
    if (b.dataset.depresolve) {
      sheet.querySelectorAll('button').forEach((x) => { x.disabled = true; });
      try {
        const { order, returnedCents } = await api(`/api/bar/orders/${o.id}/deposit-return`, { method: 'POST', body: { resolve: b.dataset.depresolve, station: stationInput.value.trim() } });
        Object.keys(o.payment).forEach((k) => { delete o.payment[k]; });
        Object.assign(o, order);
        CB.toast(b.dataset.depresolve === 'refunded' ? `Pfand ${money(returnedCents, o.payment.currency)} als erstattet festgehalten.` : 'Die Becher bleiben als zurückgegeben vermerkt. Die Erstattung lässt sich jetzt neu auslösen.', 'ok', 6000);
      } catch (err) { CB.toast(err.message, 'error', 8000); }
      showOrder(o);
      render();
      return;
    }
    if (b.dataset.depswap !== undefined) {
      b.disabled = true;
      try {
        const { order } = await api(`/api/bar/orders/${o.id}/deposit-swap`, { method: 'POST', body: { units: Number(b.dataset.depswap), station: stationInput.value.trim() } });
        Object.assign(o, order);
        const n = swapUnits(o);
        CB.toast(n ? `${n} Becher getauscht: neu zu zahlen ${money(o.payment.amountCents, o.payment.currency)}.` : 'Tausch zurückgenommen.', 'ok', 5000);
        modal.innerHTML = '';
        render();
      } catch (err) { CB.toast(err.message, 'error', 8000); b.disabled = false; }
      return;
    }
    if (b.dataset.depret) {
      const kind = b.dataset.depret;
      const settle = kind === 'settle' || kind === 'settle-external';
      const sel = document.getElementById('depUnits');
      if (!settle && sel && !sel.value) { CB.toast('Bitte erst wählen, wie viele Becher zurück sind.', 'error', 4000); sel.focus(); return; }
      const units = settle ? o.payment.depositNoted.units : Number((sel || {}).value || 1);
      sheet.querySelectorAll('button').forEach((x) => { x.disabled = true; }); // nur eine Aktion zur selben Zeit
      try {
        const data = await api(`/api/bar/orders/${o.id}/deposit-return`, { method: 'POST', body: { units, settle, external: kind === 'external' || kind === 'settle-external', donate: kind === 'donate', note: kind === 'note', station: stationInput.value.trim() } });
        Object.keys(o.payment).forEach((k) => { delete o.payment[k]; });
        Object.assign(o, data.order);
        const cur = (o.payment || {}).currency;
        if (data.noted) {
          // Der Betrieb läuft weiter: Rückgabe ist vermerkt, die Erstattung wird später geprüft
          const why = { unclear: 'SumUp hat nicht geantwortet. ', failed: 'SumUp hat die Erstattung gerade nicht angenommen. ', pending: '', asked: '' }[data.noted] || '';
          CB.toast(`${why}Rückgabe für ${data.notedUnits} Becher vermerkt. Die Erstattung steht unter „♻️ Pfand“ zum späteren Prüfen. Dem Gast sagen: Das Pfand kommt auf die Karte, es kann einige Tage dauern.`, 'ok', 8000);
          modal.innerHTML = '';
        } else {
          const rest = depositInfo(o).openUnits - held(o.payment);
          if (rest > 0 || held(o.payment)) showOrder(o); else modal.innerHTML = ''; // alles erledigt: Fenster zu
          CB.toast(kind === 'donate' ? `Pfand für ${units} Becher gespendet. Nichts erstattet.` : `Pfand ${money(data.returnedCents, cur)} ${kind === 'external' || kind === 'settle-external' ? 'als erstattet festgehalten' : 'auf die Karte erstattet'}. Dem Gast sagen: Die Gutschrift kann einige Tage dauern.`, 'ok', 7000);
        }
        render();
        // Rückgabe-Modus: Scanfeld ist sofort wieder bereit für den nächsten Beleg
        if (!modal.innerHTML) { const sc = document.getElementById('scan'); if (sc) sc.focus(); }
      } catch (err) {
        CB.toast(err.message, 'error', 12000);
        try { const data = o.otherEvent ? {} : await api(`/api/bar/lookup?q=${encodeURIComponent(o.number)}`); if (data.order) { Object.keys(o.payment).forEach((k) => { delete o.payment[k]; }); Object.assign(o, data.order); } } catch { /* bleibt wie es ist */ }
        showOrder(o);
        render();
      }
    }
  });
  main.addEventListener('click', async (e) => {
    const sw = e.target.closest('[data-swapnow]');
    if (sw) { // ein Becher: Tausch mit einem Tipp, zurücknehmen über „Ändern“
      const so = state.orders.find((x) => x.id === sw.dataset.swapnow);
      if (!so) return;
      sw.disabled = true;
      try {
        const { order } = await api(`/api/bar/orders/${so.id}/deposit-swap`, { method: 'POST', body: { units: 1, station: stationInput.value.trim() } });
        Object.assign(so, order);
        CB.toast(`1 Becher getauscht: neu zu zahlen ${money(so.payment.amountCents, so.payment.currency)}.`, 'ok', 5000);
      } catch (err) { CB.toast(err.message, 'error', 8000); }
      render();
      return;
    }
    const qb = e.target.closest('[data-queueok],[data-queueno],[data-queueopen]');
    if (qb) {
      if (qb.dataset.queueopen) { lookup(qb.dataset.queueopen); return; }
      const id = qb.dataset.queueok || qb.dataset.queueno;
      const entry = (state.depositQueue || []).find((x) => x.id === id);
      if (!entry) return;
      state.busy.add(`q:${id}`);
      render();
      try {
        if (qb.dataset.queueno) {
          await api(`/api/bar/orders/${id}/deposit-request-dismiss`, { method: 'POST', body: { station: stationInput.value.trim() } });
          CB.toast(`${entry.number}: Anmeldung verworfen. Das Pfand bleibt offen.`, 'ok', 5000);
        } else {
          // Mit SumUp bezahlt: sofort erstatten. Sonst (oder wenn SumUp gerade nicht antwortet): vermerken, später erstatten.
          const data = await api(`/api/bar/orders/${id}/deposit-return`, { method: 'POST', body: { units: entry.units, note: !entry.sumup, station: stationInput.value.trim() } });
          CB.toast(data.noted ? `${entry.number}: Rückgabe für ${entry.units} Becher vermerkt. Erstattung steht unter „♻️ Pfand“ zum späteren Prüfen.` : `${entry.number}: Pfand ${money(data.returnedCents, entry.currency)} auf die Karte erstattet.`, 'ok', 6000);
        }
        state.depositQueue = state.depositQueue.filter((x) => x.id !== id);
      } catch (err) { CB.toast(err.message, 'error', 8000); }
      state.busy.delete(`q:${id}`);
      load();
      return;
    }
    const b = e.target.closest('[data-orderinfo]');
    if (!b) return;
    const o = state.orders.find((x) => x.id === b.dataset.orderinfo);
    if (o) showOrder(o, { receipt: !!b.dataset.showreceipt });
  });
  modal.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) modal.innerHTML = ''; });

  CB.checkClock();
  CB.live({
    onStatus: (online) => { state.online = online; renderBanner(); },
    onChange: () => load(),
    pollMs: 8000,
  });
  setInterval(() => { if (state.tab !== 'avail') render(); }, 30000); // Wartezeiten aktualisieren
  CB.staffNav(document.getElementById('viewNav'), '/bar');
  load();
})();
