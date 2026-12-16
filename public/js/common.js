'use strict';
// Gemeinsame Helfer für alle Ansichten. Keine externen Bibliotheken.

const CB = (() => {
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // Tagged template: html`<p>${wert}</p>` maskiert Werte automatisch. raw() für vertrauenswürdiges HTML.
  class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
  const raw = (s) => new Raw(s);
  function html(strings, ...vals) {
    let out = '';
    strings.forEach((str, i) => {
      out += str;
      if (i < vals.length) {
        const v = vals[i];
        if (v instanceof Raw) out += v.s;
        else if (Array.isArray(v)) out += v.map((x) => (x instanceof Raw ? x.s : esc(x))).join('');
        else if (v === false || v == null) out += '';
        else out += esc(v);
      }
    });
    return raw(out);
  }

  function uuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  }

  // Veranstaltung aus der Adresse: /e/<kurzname>/<seite>. Ohne Kurzname gilt die aktive Veranstaltung.
  const scopeMatch = location.pathname.match(/^\/e\/([a-z0-9-]{1,60})(\/[a-z]+)?\/?$/);
  const scope = scopeMatch ? scopeMatch[1] : null;
  const page = scopeMatch ? (scopeMatch[2] || '/m') : (location.pathname.replace(/\/+$/, '') || '/');
  const SCOPED_API = /^\/api\/(guest\/|monitor|stream|bar\/state|bar\/orders$|bar\/accepting)/;
  // Hängt ?event=<kurzname> an Schnittstellen, die eine Veranstaltung auswählen.
  function scopedApi(path) {
    if (!scope || !SCOPED_API.test(path) || /[?&](event|eventId)=/.test(path)) return path;
    return `${path}${path.includes('?') ? '&' : '?'}event=${encodeURIComponent(scope)}`;
  }
  // Seitenadresse im selben Veranstaltungsbereich: '/bar?view=prep' → '/e/<kurzname>/bar?view=prep'
  // Exklusive Zeitfenster (Mitglieder und Ehrengäste). offset = Serverzeit - Gerätezeit.
  function exclusiveState(windows, offset = 0, soonMinutes = 60) {
    const now = Date.now() + offset;
    const list = (windows || []).map((w) => ({ ...w, a: Date.parse(w.from), b: Date.parse(w.until) }));
    const active = list.find((w) => now >= w.a && now < w.b) || null;
    const soon = active ? null : list.find((w) => w.a > now && w.a - now <= soonMinutes * 60000) || null;
    return { active, soon };
  }

  function pageUrl(href) {
    if (!scope) return href;
    const m = href.match(/^\/(kiosk|m|monitor|bar)(\?.*)?$/);
    return m ? `/e/${scope}/${m[1]}${m[2] || ''}` : href;
  }

  class ApiError extends Error {
    constructor(message, status, data, network) {
      super(message);
      this.status = status;
      this.data = data || {};
      this.network = !!network;
    }
  }

  async function api(path, { method = 'GET', body, timeout = 8000 } = {}) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeout);
    let res;
    try {
      res = await fetch(scopedApi(path), {
        method,
        headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
        credentials: 'same-origin',
        cache: 'no-store',
      });
    } catch (err) {
      throw new ApiError('Keine Verbindung zum Standserver.', 0, null, true);
    } finally {
      clearTimeout(t);
    }
    let data = null;
    try { data = await res.json(); } catch { data = {}; }
    const staffPage = !location.pathname.startsWith('/login') && !['/kiosk', '/m', '/monitor'].includes(page);
    if (res.status === 401 && staffPage) {
      location.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
    }
    if (!res.ok) throw new ApiError(data.error || `Fehler ${res.status}`, res.status, data, false);
    return data;
  }

  // Live-Verbindung: Server-Sent Events mit automatischem Wiederaufbau und Abfrage als Rückfallebene.
  function live({ onChange, onStatus, pollMs = 10000 }) {
    let es = null;
    let online = null;
    let pollTimer = null;
    const setStatus = (v) => {
      if (v === online) return;
      online = v;
      onStatus && onStatus(v);
      if (v) onChange && onChange({ topic: 'reconnect' });
    };
    function connect() {
      es = new EventSource(scopedApi('/api/stream'));
      es.addEventListener('hello', () => setStatus(true));
      es.addEventListener('change', (e) => {
        try { onChange && onChange(JSON.parse(e.data)); } catch { /* ignorieren */ }
      });
      es.onerror = () => setStatus(false);
    }
    connect();
    pollTimer = setInterval(async () => {
      try {
        await api('/api/health', { timeout: 4000 });
        if (online === false && es && es.readyState === EventSource.CLOSED) { es.close(); connect(); }
        // Server erreichbar: als verbunden gelten, auch wenn der Live-Kanal gerade abgelehnt wird
        // (z. B. Grenze für Live-Verbindungen). Die Abfrage hier hält die Ansicht dann aktuell.
        setStatus(true);
        onChange && onChange({ topic: 'poll' });
      } catch {
        setStatus(false);
      }
    }, pollMs);
    window.addEventListener('online', () => { if (es) es.close(); connect(); });
    return { close() { es && es.close(); clearInterval(pollTimer); } };
  }

  function qrUrl(data) {
    return `/api/qr.svg?data=${encodeURIComponent(data)}`;
  }

  function fmtTime(iso) {
    if (!iso) return '';
    return new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  }

  function minutesSince(iso, now = Date.now()) {
    return Math.max(0, Math.floor((now - Date.parse(iso)) / 60000));
  }

  function joinNames(names) {
    if (names.length <= 1) return names.join('');
    return `${names.slice(0, -1).join(', ')} und ${names[names.length - 1]}`;
  }

  function fill(template, vars) {
    return String(template || '').replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)).replace(/([A-Za-zäöüÄÖÜ]\.)\.(?!\.)/g, '$1');
  }

  function toast(message, kind = 'info', ms = 3500) {
    let box = document.getElementById('toasts');
    if (!box) {
      box = document.createElement('div');
      box.id = 'toasts';
      box.setAttribute('role', 'status');
      box.setAttribute('aria-live', 'polite');
      document.body.appendChild(box);
    }
    const t = document.createElement('div');
    t.className = `toast toast-${kind}`;
    t.textContent = message;
    box.appendChild(t);
    setTimeout(() => t.remove(), ms);
  }

  function statusLabel(s) {
    return { new: 'Neu', in_progress: 'In Zubereitung', ready: 'Abholbereit', picked_up: 'Ausgegeben', cancelled: 'Storniert' }[s] || s;
  }

  function channelLabel(c) {
    return { kiosk: 'iPad', mobile: 'Handy', counter: 'Theke' }[c] || c;
  }

  function connectionBadge(el, online) {
    if (!el) return;
    el.className = `conn ${online ? 'conn-ok' : 'conn-bad'}`;
    el.textContent = online ? 'Verbunden' : 'Keine Verbindung';
  }

  // Defekte Bilder ausblenden (Inline-Handler sind per CSP gesperrt).
  document.addEventListener('error', (e) => {
    const el = e.target;
    if (!el || el.tagName !== 'IMG' || el.classList.contains('qr')) return;
    if (el.classList.contains('drink-img') && el.closest('.drink')) {
      const ph = document.createElement('div');
      ph.className = 'drink-noimg';
      ph.textContent = '🍹';
      el.replaceWith(ph);
    } else {
      el.remove();
    }
  }, true);

  // ---------------------------------------------------------------------------
  // Vollbild. Browser erlauben Vollbild nur nach einem Antippen und beenden es bei jedem Seitenwechsel.
  // Deshalb merkt sich das Gerät den Wunsch („Vollbild beim Wechseln“) und bittet nach dem Wechsel
  // um ein einziges Antippen. Als Home-Bildschirm-App (iPad) ist die Seite ohnehin randlos.

  const FS_KEY = 'cb.fullscreen';
  const fsPref = () => { try { return localStorage.getItem(FS_KEY) !== '0'; } catch { return true; } };
  const setFsPref = (on) => { try { localStorage.setItem(FS_KEY, on ? '1' : '0'); } catch { /* egal */ } };
  const fsSupported = () => { const d = document.documentElement; return !!(d.requestFullscreen || d.webkitRequestFullscreen); };
  const isStandalone = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  const isFullscreen = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  function enterFullscreen() {
    const d = document.documentElement;
    const fn = d.requestFullscreen || d.webkitRequestFullscreen;
    if (!fn) return Promise.reject(new Error('nicht unterstützt'));
    try { const r = fn.call(d); return r && r.then ? r : Promise.resolve(); } catch (e) { return Promise.reject(e); }
  }
  function exitFullscreen() {
    const fn = document.exitFullscreen || document.webkitExitFullscreen;
    if (fn && isFullscreen()) try { const r = fn.call(document); if (r && r.catch) r.catch(() => {}); } catch { /* egal */ }
  }

  // Nach einem Wechsel über das Menü (?vollbild=1): ein Antippen startet das Vollbild.
  function fullscreenAfterSwitch() {
    const params = new URLSearchParams(location.search);
    if (params.get('vollbild') !== '1') return;
    params.delete('vollbild');
    const clean = location.pathname + (params.toString() ? `?${params}` : '') + location.hash;
    history.replaceState(null, '', clean);
    if (isStandalone() || isFullscreen()) return;
    const ov = document.createElement('div');
    ov.className = 'fs-prompt';
    ov.setAttribute('role', 'button');
    ov.tabIndex = 0;
    ov.innerHTML = fsSupported()
      ? '<div><strong>Antippen für Vollbild</strong><span>Menü später: oben links 2 Sekunden gedrückt halten</span></div>'
      : '<div><strong>Vollbild ist in diesem Browser nicht möglich</strong><span>Tipp fürs iPad/iPhone: Teilen → „Zum Home-Bildschirm“ und von dort starten. Antippen zum Schließen.</span></div>';
    const go = () => { ov.remove(); if (fsSupported()) enterFullscreen().catch(() => {}); };
    ov.addEventListener('click', go);
    ov.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') go(); });
    document.body.appendChild(ov);
  }

  // Umschalter zwischen den Ansichten für Team-Geräte (Bar, Ausgabe, Monitor, Gäste-iPad, Administration).
  // Ziele öffnen im selben Fenster; mit „Vollbild beim Wechseln“ geht es danach randlos weiter.
  function navTarget(href) {
    if (!fsPref()) return href;
    return href + (href.includes('?') ? '&' : '?') + 'vollbild=1';
  }

  async function menuHtml(current) {
    let role = null;
    try { role = (await api('/api/session')).role; } catch { /* offline: Menü trotzdem zeigen */ }
    const item = (href, label) => html`<a href="${navTarget(pageUrl(href))}" data-nav ${current === href ? raw('aria-current="page"') : ''}>${label}</a>`;
    return { role, markup: html`
        ${item('/bar?view=prep', 'Bar · Zubereitung')}
        ${item('/bar?view=pickup', 'Ausgabe')}
        ${item('/bar?view=avail', 'Verfügbarkeit & Pause')}
        ${item('/monitor', 'Abholmonitor')}
        ${item('/kiosk', 'Gäste-iPad')}
        <a href="/hilfe#${current === '/admin' ? 'einrichten' : 'bar'}" target="_blank" rel="noopener">Hilfe ↗</a>
        ${role === 'admin' ? item('/admin', 'Administration') : html`<a href="/login?next=/admin&need=admin">Administration (Admin-Passwort)</a>`}
        <hr>
        <label class="check small" style="padding:0 .75rem"><input type="checkbox" data-fspref ${fsPref() ? 'checked' : ''}> Vollbild beim Wechseln</label>
        ${fsSupported() ? html`<button type="button" class="btn btn-sm" data-fstoggle>${isFullscreen() ? 'Vollbild beenden' : 'Vollbild jetzt'}</button>` : ''}
        <span class="small muted">Angemeldet als ${role === 'admin' ? 'Admin' : role === 'bar' ? 'Bar-Team' : '– (nicht angemeldet)'}</span>
        ${role ? html`<button type="button" class="btn btn-sm" data-logout>Abmelden</button>` : html`<a href="/login?next=${encodeURIComponent(location.pathname)}">Anmelden</a>`}` };
  }

  function wireMenu(root) {
    const logout = root.querySelector('[data-logout]');
    if (logout) logout.addEventListener('click', async () => {
      try { await api('/api/logout', { method: 'POST' }); } catch { /* egal */ }
      location.href = `/login?next=${encodeURIComponent(location.pathname)}`;
    });
    const pref = root.querySelector('[data-fspref]');
    if (pref) pref.addEventListener('change', () => {
      setFsPref(pref.checked);
      root.querySelectorAll('[data-nav]').forEach((a) => {
        const base = a.getAttribute('href').replace(/[?&]vollbild=1$/, '');
        a.setAttribute('href', navTarget(base));
      });
    });
    const tog = root.querySelector('[data-fstoggle]');
    if (tog) tog.addEventListener('click', () => {
      if (isFullscreen()) exitFullscreen(); else enterFullscreen().catch(() => toast('Vollbild ist hier nicht möglich.', 'error'));
      setTimeout(() => { tog.textContent = isFullscreen() ? 'Vollbild beenden' : 'Vollbild jetzt'; }, 300);
    });
  }

  async function staffNav(el, current) {
    if (!el) return;
    const { markup } = await menuHtml(current);
    el.innerHTML = String(html`<details class="viewmenu"><summary>Ansicht wechseln ▾</summary><div class="viewmenu-list">${markup}</div></details>`);
    wireMenu(el);
    document.addEventListener('click', (e) => { const d = el.querySelector('details'); if (d && d.open && !el.contains(e.target)) d.open = false; });
    fullscreenAfterSwitch();
  }

  // Verstecktes Menü für Gästeansichten (Gäste-iPad, Monitor): oben links 2 Sekunden gedrückt halten
  // oder Taste „M“. Ohne Anmeldung führt es nur zur Anmeldung.
  function hiddenStaffMenu(current) {
    fullscreenAfterSwitch();
    const zone = document.createElement('div');
    zone.className = 'staff-corner';
    zone.setAttribute('aria-hidden', 'true');
    document.body.appendChild(zone);
    let timer = null;
    let closeTimer = null;
    const open = async () => {
      if (document.querySelector('.staff-overlay')) return;
      const { markup } = await menuHtml(current);
      const ov = document.createElement('div');
      ov.className = 'staff-overlay';
      ov.innerHTML = String(html`<div class="viewmenu-list staff-panel" role="dialog" aria-label="Ansicht wechseln"><strong style="padding:.5rem .75rem">Ansicht wechseln</strong>${markup}<button type="button" class="btn btn-sm btn-primary" data-close>Schließen</button></div>`);
      document.body.appendChild(ov);
      wireMenu(ov);
      const close = () => { clearTimeout(closeTimer); ov.remove(); };
      ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('[data-close]')) close(); });
      closeTimer = setTimeout(close, 20000);
    };
    const cancel = () => { clearTimeout(timer); timer = null; zone.classList.remove('pressing'); };
    zone.addEventListener('pointerdown', (e) => { e.preventDefault(); zone.classList.add('pressing'); timer = setTimeout(() => { cancel(); open(); }, 2000); });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((t) => zone.addEventListener(t, cancel));
    zone.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => { if ((e.key === 'm' || e.key === 'M') && !/input|textarea/i.test((e.target.tagName || ''))) open(); });
  }

  // Uhrzeit des Servers prüfen (z. B. Raspberry Pi ohne Internet und ohne Uhr-Batterie): Weicht sie
  // um mehr als 5 Minuten von diesem Gerät ab, gibt es einen Hinweis. Zeitstempel und Löschfrist
  // hängen an der Serveruhr.
  async function checkClock() {
    try {
      const h = await api('/api/health', { timeout: 4000 });
      const diffMin = Math.round((Date.parse(h.time) - Date.now()) / 60000);
      if (Number.isFinite(diffMin) && Math.abs(diffMin) >= 5) {
        toast(`Die Uhr des Servers geht ${Math.abs(diffMin)} Minuten ${diffMin > 0 ? 'vor' : 'nach'}. Bestellzeiten stimmen dann nicht. Hilfe: „Wenn etwas hakt“.`, 'error', 20000);
      }
      return diffMin;
    } catch { return null; }
  }

  // Text in die Zwischenablage. navigator.clipboard gibt es nur über https oder localhost;
  // im Stand-WLAN (http) hilft der ältere Weg über ein unsichtbares Textfeld.
  function copy(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    return new Promise((resolve, reject) => {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      let ok = false;
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      ta.remove();
      if (ok) resolve(); else reject(new Error('copy'));
    });
  }

  return { copy, checkClock, scope, page, pageUrl, exclusiveState, scopedApi, staffNav, hiddenStaffMenu, enterFullscreen, isFullscreen, esc, html, raw, uuid, api, ApiError, live, qrUrl, fmtTime, minutesSince, joinNames, fill, toast, statusLabel, channelLabel, connectionBadge };
})();
