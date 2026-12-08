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
      res = await fetch(path, {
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
    const staffPage = !location.pathname.startsWith('/login') && !['/kiosk', '/m', '/monitor'].includes(location.pathname);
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
      es = new EventSource('/api/stream');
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
        if (es && es.readyState === EventSource.OPEN) setStatus(true);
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
    return String(template || '').replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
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

  // Umschalter zwischen den Ansichten für Team-Geräte (Bar, Ausgabe, Monitor, Gäste-iPad, Administration).
  async function staffNav(el, current) {
    if (!el) return;
    let role = null;
    try { role = (await api('/api/session')).role; } catch { /* offline: Menü trotzdem zeigen */ }
    const item = (href, label, opts = {}) => html`<a href="${href}" ${opts.blank ? raw('target="_blank" rel="noopener"') : ''} ${current === href ? raw('aria-current="page"') : ''}>${label}</a>`;
    el.innerHTML = String(html`<details class="viewmenu">
      <summary>Ansicht wechseln ▾</summary>
      <div class="viewmenu-list">
        ${item('/bar?view=prep', 'Bar · Zubereitung')}
        ${item('/bar?view=pickup', 'Ausgabe')}
        ${item('/bar?view=avail', 'Verfügbarkeit & Pause')}
        ${item('/monitor', 'Abholmonitor (neues Fenster)', { blank: true })}
        ${item('/kiosk', 'Gäste-iPad (neues Fenster)', { blank: true })}
        ${role === 'admin' ? item('/admin', 'Administration') : item('/login?next=/admin&need=admin', 'Administration (Admin-Passwort)')}
        <hr>
        <span class="small muted">Angemeldet als ${role === 'admin' ? 'Admin' : role === 'bar' ? 'Bar-Team' : '–'}</span>
        <button type="button" class="btn btn-sm" data-logout>Abmelden</button>
      </div></details>`);
    el.querySelector('[data-logout]').addEventListener('click', async () => {
      try { await api('/api/logout', { method: 'POST' }); } catch { /* egal */ }
      location.href = `/login?next=${encodeURIComponent(location.pathname)}`;
    });
    document.addEventListener('click', (e) => { const d = el.querySelector('details'); if (d && d.open && !el.contains(e.target)) d.open = false; });
  }

  return { staffNav, esc, html, raw, uuid, api, ApiError, live, qrUrl, fmtTime, minutesSince, joinNames, fill, toast, statusLabel, channelLabel, connectionBadge };
})();
