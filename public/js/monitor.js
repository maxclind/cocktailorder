'use strict';
// Öffentlicher Abholmonitor: nur Bestellnummern und Status (Rufnamen nur, wenn ausdrücklich eingeschaltet).
// Gestaltung (Farben, Headergrafik, Footer) kommt aus der Veranstaltung.
// Vorschau aus der Administration: /monitor?eventId=…&demo=1, Live-Änderungen per postMessage.

(() => {
  const { html } = CB;
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const eventId = params.get('eventId');
  const demo = params.get('demo') === '1';
  let seenReady = new Set();
  let first = true;
  let lastData = null;
  let override = null; // ungespeicherte Gestaltung aus der Admin-Vorschau

  const DEMO_ORDERS = [
    { number: 'A-014', status: 'new', createdAt: '2026-01-01T10:05:00Z' },
    { number: 'A-015', status: 'in_progress', createdAt: '2026-01-01T10:06:00Z' },
    { number: 'A-016', status: 'new', createdAt: '2026-01-01T10:07:00Z' },
    { number: 'A-012', status: 'ready', readyAt: '2026-01-01T10:08:00Z' },
    { number: 'A-013', status: 'ready', readyAt: '2026-01-01T10:09:00Z' },
  ];

  function num(o, fresh) {
    return html`<div class="mon-num ${fresh ? 'fresh' : ''}">${o.number}${o.callName ? html`<small>${o.callName}</small>` : ''}</div>`;
  }

  function readableOn(hex) {
    const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    const lum = 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
    return 1.05 / (lum + 0.05) >= 3 ? '#ffffff' : '#000000';
  }

  function applyDesign(e) {
    const m = { ...(e && e.monitor), ...(override || {}) };
    const valid = (c) => /^#[0-9a-f]{6}$/i.test(c || '');
    const st = document.body.style;
    if (valid(m.bgColor)) st.setProperty('--mon-bg', m.bgColor);
    if (valid(m.textColor)) st.setProperty('--mon-text', m.textColor);
    if (valid(m.readyColor)) { st.setProperty('--mon-ready', m.readyColor); st.setProperty('--mon-ready-text', readableOn(m.readyColor)); }
    if (valid(m.highlightColor)) st.setProperty('--mon-hl', m.highlightColor);
    st.setProperty('--mon-header-h', `${Math.min(40, Math.max(5, Number(m.headerImageHeight) || 14))}vh`);
    const img = $('headerImg');
    if (m.headerImageUrl) {
      if (img.getAttribute('src') !== m.headerImageUrl) img.src = m.headerImageUrl;
      img.classList.remove('hidden');
    } else img.classList.add('hidden');
    $('title').textContent = m.title || (e ? `${e.name} · Abholung` : 'Abholung');
    $('clock').classList.toggle('hidden', m.showClock === false);
    $('prepLabel').textContent = m.prepLabel || 'In Zubereitung';
    $('readyLabel').textContent = m.readyLabel || 'Abholbereit';
    $('prepCol').classList.toggle('hidden', m.showPrep === false);
    $('cols').classList.toggle('no-prep', m.showPrep === false);
    const footText = m.footerText || (e && e.hostLabel ? `Gastgeber: ${e.hostLabel} · Deine Nummer steht auf deiner Bestellbestätigung.` : 'Deine Nummer steht auf deiner Bestellbestätigung.');
    const dn = e && e.donation;
    $('foot').innerHTML = String(html`<span class="mon-foot-text">${footText}</span>${m.footerImageUrl ? html`<img src="${m.footerImageUrl}" alt="">` : ''}${dn ? html`<span class="mon-donation"><span class="mon-donation-text">${dn.text}<br><strong>${dn.label}</strong></span><img class="mon-donation-qr" src="${CB.qrUrl(dn.qrData)}" alt="Spenden-QR-Code"></span>` : ''}`);
  }

  function render(data) {
    const e = data.event;
    applyDesign(e);
    const orders = demo && !data.orders.length ? DEMO_ORDERS : data.orders;
    const prep = orders.filter((o) => o.status === 'new' || o.status === 'in_progress').sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    const ready = orders.filter((o) => o.status === 'ready').sort((a, b) => Date.parse(b.readyAt) - Date.parse(a.readyAt));
    const freshIds = new Set();
    for (const o of ready) if (!seenReady.has(o.number) && !first) freshIds.add(o.number);
    seenReady = new Set(ready.map((o) => o.number));
    first = false;
    $('prep').innerHTML = String(html`${prep.map((o) => num(o, false))}`);
    $('ready').innerHTML = String(ready.length ? html`${ready.map((o) => num(o, freshIds.has(o.number)))}` : html`<p style="font-size:3vh;opacity:.7">Gleich geht's los …</p>`);
    renderBoard(data.leaderboard);
    renderExclusive();
    const pause = $('pause');
    if (e && (!e.acceptingOrders || e.status === 'closed')) {
      pause.textContent = e.status === 'closed' ? 'Die Bar hat geschlossen. Danke!' : e.pauseMessage;
      pause.classList.remove('hidden');
    } else pause.classList.add('hidden');
  }

  // Rangliste der Sponsoren: wessen Drinks gehen am besten?
  function renderBoard(list) {
    const box = $('board');
    const rows = Array.isArray(list) ? list.filter((x) => x.count > 0) : [];
    box.classList.toggle('hidden', !rows.length);
    if (!rows.length) { box.innerHTML = ''; return; }
    const max = rows[0].count;
    box.innerHTML = String(html`<span class="mon-board-title">Rangliste</span>${rows.map((r, i) => html`<span class="mon-board-row ${i === 0 ? 'lead' : ''}"><span class="mon-board-name">${i === 0 ? '🏆 ' : ''}${r.name}</span><span class="mon-board-bar"><span style="width:${Math.max(6, Math.round((r.count / max) * 100))}%"></span></span><strong>${r.count}</strong></span>`)}`);
  }

  // Exklusive Zeitfenster: Hinweis eine Stunde vorher, während des Fensters deutlich.
  function renderExclusive() {
    const box = $('exclusive');
    const e = lastData && lastData.event;
    const offset = lastData && lastData.serverTime ? Date.parse(lastData.serverTime) - (lastData.receivedAt || Date.now()) : 0;
    const x = CB.exclusiveState(e && e.exclusiveWindows, offset);
    const w = x.active || x.soon;
    box.classList.toggle('hidden', !w);
    box.classList.toggle('soon', !x.active);
    if (w) box.textContent = x.active ? `★ ${w.message}` : `Hinweis: ${w.message}`;
  }
  setInterval(() => { if (lastData) renderExclusive(); }, 15000);

  async function load() {
    try {
      const data = await CB.api(`/api/monitor${eventId ? `?eventId=${encodeURIComponent(eventId)}` : ''}`, { timeout: 6000 });
      $('offline').classList.add('hidden');
      lastData = data;
      data.receivedAt = Date.now();
      render(data);
    } catch {
      $('offline').classList.remove('hidden');
    }
  }

  // Live-Vorschau aus der Administration (nur gleiche Herkunft)
  window.addEventListener('message', (ev) => {
    if (ev.origin !== location.origin || !ev.data || ev.data.type !== 'cb-monitor-preview') return;
    override = ev.data.monitor || null;
    if (lastData) render(lastData);
  });
  if (eventId || demo) {
    const flag = document.createElement('div');
    flag.className = 'mon-preview-flag';
    flag.textContent = demo ? 'Vorschau mit Beispielnummern' : 'Vorschau';
    document.body.appendChild(flag);
  }

  function clock() { $('clock').textContent = new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }); }
  setInterval(clock, 10000);
  clock();

  CB.live({ onChange: load, onStatus: (ok) => $('offline').classList.toggle('hidden', ok), pollMs: 7000 });
  // Vollbild per Antippen/Klick (Browser erlauben das nur nach Nutzeraktion)
  document.body.addEventListener('click', () => { if (!eventId && !document.fullscreenElement && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {}); });
  CB.hiddenStaffMenu('/monitor');
  load();
})();
