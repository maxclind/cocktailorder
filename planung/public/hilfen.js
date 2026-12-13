'use strict';
// Kleine Helfer der Planung (eigene Kopie, keine Dateien des Veranstaltungsservers).
const PL = (() => {
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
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
  async function api(path, { method = 'GET', body } = {}) {
    let res;
    try {
      res = await fetch(path, { method, headers: body !== undefined ? { 'Content-Type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined, cache: 'no-store' });
    } catch { throw new Error('Keine Verbindung zur Planung. Läuft das Programm noch?'); }
    let data = {};
    try { data = await res.json(); } catch { /* leer */ }
    if (!res.ok) throw new Error(data.error || `Fehler ${res.status}`);
    return data;
  }
  function toast(message, kind = 'info', ms = 3500) {
    let box = document.getElementById('toasts');
    if (!box) { box = document.createElement('div'); box.id = 'toasts'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite'); document.body.appendChild(box); }
    const t = document.createElement('div');
    t.className = `toast toast-${kind}`;
    t.textContent = message;
    box.appendChild(t);
    setTimeout(() => t.remove(), ms);
  }
  // Rezeptzeilen als Mengentext für die Bar („4 cl Weißer Rum, 2 cl Limettensaft“)
  function amountsText(items) {
    return (items || []).filter((x) => x && x.name).map((x) => {
      const ml = Math.max(0, Math.round(Number(x.amountMl) || 0));
      const qty = !ml ? '' : ml % 10 === 0 ? `${ml / 10} cl ` : `${ml} ml `;
      return `${qty}${x.name}${x.hand ? ' (von Hand)' : ''}`;
    }).join(', ');
  }
  function download(name, obj) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  return { esc, html, raw, api, toast, amountsText, download };
})();
