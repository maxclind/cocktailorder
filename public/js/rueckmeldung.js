'use strict';
// Rückmelde-Knopf (Grundentscheidung „Rückmelde-Knopf zum Testen“). Nur sichtbar, wenn er für die
// Veranstaltung dieser Seite eingeschaltet ist. Ein Antippen hält fest, wo man gerade ist (Seite,
// Reiter, Überschrift, offenes Fenster, zuletzt angetippter Knopf), und öffnet ein Notizfeld. Für
// Sprache das Mikrofon der Bildschirmtastatur nutzen (Diktieren). Speichern: server/rueckmeldungen.js.

(() => {
  if (typeof CB === 'undefined' || /^\/(poster|planung)/.test(location.pathname)) return;
  const { api, toast, scope } = CB;
  const DRAFT_KEY = 'cb.rueckmeldung.entwurf';
  const OWN = '.fb-tab, .fb-overlay';
  let enabled = false;
  let tab = null;
  let lastTap = null; // { text, at }
  const errors = [];

  const clean = (s, max = 80) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, max);
  const visible = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const label = (el) => clean(el.getAttribute('aria-label') || el.innerText || el.value || el.title || el.getAttribute('alt'));

  // Zuletzt angetippt (ohne den Rückmelde-Knopf selbst)
  document.addEventListener('click', (e) => {
    const t = e.target;
    if (!t || !t.closest || t.closest(OWN)) return;
    const el = t.closest('button, a, summary, label, [role="button"], [data-act], [data-section], select, input, .drink, li, tr') || t;
    const text = label(el);
    if (text) lastTap = { text, at: Date.now() };
  }, true);
  window.addEventListener('error', (e) => { errors.push(clean(`${e.message || 'Fehler'}${e.filename ? ` (${e.filename.split('/').pop()}:${e.lineno})` : ''}`, 300)); errors.splice(0, errors.length - 3); });
  window.addEventListener('unhandledrejection', (e) => { const r = e.reason; errors.push(clean(r && r.message ? r.message : String(r), 300)); errors.splice(0, errors.length - 3); });

  function device() {
    const ua = navigator.userAgent;
    const ipad = /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    const os = ipad ? 'iPad' : /iPhone/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Gerät';
    const br = /Edg\//.test(ua) ? 'Edge' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : '';
    const app = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
    return [os, br, app ? 'Home-Bildschirm' : ''].filter(Boolean).join(' · ');
  }

  // Wo bin ich gerade? Aktive Reiter und Navigation, Überschrift im sichtbaren Bereich, offenes Fenster.
  function context() {
    const marked = [];
    for (const el of document.querySelectorAll('[aria-current="true"], [aria-current="page"], [aria-selected="true"], [aria-pressed="true"], .active, .is-active, .selected, .on')) {
      if (el.closest(OWN) || !visible(el)) continue;
      const t = label(el);
      if (t && t.length <= 60 && !marked.includes(t)) marked.push(t);
      if (marked.length >= 6) break;
    }
    const inMain = [...document.querySelectorAll('main h1, main h2, main h3, [role="main"] h2, [role="main"] h3')].filter((h) => !h.closest(OWN) && visible(h));
    const heads = inMain.length ? inMain : [...document.querySelectorAll('h1, h2')].filter((h) => !h.closest(OWN) && visible(h));
    let heading = '';
    for (const h of heads) {
      const top = h.getBoundingClientRect().top;
      if (top <= 140) heading = label(h); // letzte Überschrift oberhalb: Abschnitt, in dem man gerade ist
      else { if (!heading) heading = label(h); break; }
    }
    const dlg = [...document.querySelectorAll('dialog[open], [role="dialog"], .modal, .sheet, .staff-overlay')].find((d) => !d.closest(OWN) && visible(d));
    const dh = dlg ? dlg.querySelector('h1, h2, h3, strong, [aria-label]') : null;
    return {
      url: location.pathname + location.search + location.hash,
      title: document.title,
      heading,
      marked,
      dialog: dlg ? clean((dlg.getAttribute('aria-label')) || (dh && label(dh)), 160) : '',
      lastTap: lastTap ? lastTap.text : '',
      lastTapAgoSec: lastTap ? Math.round((Date.now() - lastTap.at) / 1000) : null,
      errors: [...errors],
      viewport: `${window.innerWidth}×${window.innerHeight}`,
      device: device(),
    };
  }

  const PAGE = { kiosk: 'Gäste-iPad', m: 'Gästehandy', bar: 'Bar', monitor: 'Abholmonitor', admin: 'Administration', hilfe: 'Hilfe', login: 'Anmeldung', beleg: 'Beleg' };
  function where(c) {
    const p = location.pathname.replace(/^\/e\/[a-z0-9-]+/, '').replace(/^\/+|\/+$/g, '').split('/')[0];
    return [PAGE[p] || (p ? `/${p}` : 'Übersicht'), ...c.marked.slice(0, 3), c.heading && !c.marked.includes(c.heading) ? c.heading : '', c.dialog ? `Fenster „${c.dialog}“` : ''].filter(Boolean).join(' › ');
  }

  function open() {
    if (document.querySelector('.fb-overlay')) return;
    const c = context();
    const ov = document.createElement('div');
    ov.className = 'fb-overlay';
    ov.innerHTML = String(CB.html`<form class="fb-panel" role="dialog" aria-label="Rückmeldung geben">
      <div class="fb-head"><strong>💬 Rückmeldung</strong><button type="button" class="btn btn-sm btn-ghost" data-fb-close aria-label="Schließen">✕</button></div>
      <p class="fb-where small"><span class="muted">Stelle:</span> ${where(c)}${c.lastTap ? CB.html`<br><span class="muted">Zuletzt angetippt:</span> „${c.lastTap}“` : ''}</p>
      <p class="fb-hint small muted">🎤 Zum Sprechen das Mikrofon auf der Bildschirmtastatur antippen, die App schreibt mit.</p>
      <textarea name="text" rows="6" maxlength="4000" placeholder="Sprich oder tippe, was dir hier auffällt. Zum Sprechen das Mikrofon auf der Tastatur antippen." required></textarea>
      <div class="fb-actions"><button type="button" class="btn" data-fb-close>Abbrechen</button><button class="btn btn-primary">Senden</button></div>
    </form>`);
    document.body.appendChild(ov);
    const form = ov.querySelector('form');
    const ta = form.elements.text;
    try { ta.value = localStorage.getItem(DRAFT_KEY) || ''; } catch { /* egal */ }
    ta.addEventListener('input', () => { try { localStorage.setItem(DRAFT_KEY, ta.value); } catch { /* egal */ } });
    const close = () => { ov.remove(); document.removeEventListener('keydown', onKey, true); };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    document.addEventListener('keydown', onKey, true);
    ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('[data-fb-close]')) close(); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = ta.value.trim();
      if (!text) { ta.focus(); return; }
      const btn = form.querySelector('.btn-primary');
      btn.disabled = true;
      try {
        await api(`/api/feedback${scope ? `?event=${encodeURIComponent(scope)}` : ''}`, { method: 'POST', body: { text, context: c } });
        try { localStorage.removeItem(DRAFT_KEY); } catch { /* egal */ }
        close();
        toast('Danke! Rückmeldung gespeichert.', 'ok');
      } catch (err) {
        btn.disabled = false;
        toast(`${err.message} Der Text bleibt auf diesem Gerät, bis er gesendet ist.`, 'error', 6000);
      }
    });
    ta.focus(); // im selben Antippen, damit iPad und iPhone die Tastatur öffnen
  }

  function show(on) {
    enabled = on;
    if (on && !tab) {
      tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'fb-tab noprint';
      tab.setAttribute('aria-label', 'Rückmeldung geben');
      tab.title = 'Rückmeldung geben';
      tab.textContent = '💬';
      tab.addEventListener('click', open);
      document.body.appendChild(tab);
    }
    if (!on && tab) { tab.remove(); tab = null; }
  }

  async function check() {
    try {
      const r = await api(`/api/feedback/status${scope ? `?event=${encodeURIComponent(scope)}` : ''}`, { timeout: 5000 });
      show(!!r.enabled);
    } catch { /* offline: Zustand behalten */ }
  }
  check();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
  window.CB_RUECKMELDUNG = { check, open, isEnabled: () => enabled };
})();
