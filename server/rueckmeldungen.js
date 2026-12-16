'use strict';
// Rückmelde-Knopf (Grundentscheidung „Rückmelde-Knopf zum Testen“): Wer die App durchgeht, tippt in
// jeder Ansicht auf 💬, spricht oder tippt eine Notiz und schickt sie ab. Die App hält dazu fest, wo
// die Person gerade war (Seite, Adresse, Reiter, Überschrift, zuletzt angetippter Knopf, Gerät).
// Gespeichert wird veranstaltungsübergreifend; zusätzlich schreibt der Server alle Rückmeldungen als
// Markdown nach data/rueckmeldungen.md, damit sie sich ohne Anmeldung einsammeln lassen.

const crypto = require('node:crypto');

const TEXT_MAX = 4000;
const PAGE_NAMES = {
  kiosk: 'Gäste-iPad', m: 'Gästehandy', bar: 'Bar', monitor: 'Abholmonitor', admin: 'Administration',
  hilfe: 'Hilfe', login: 'Anmeldung', beleg: 'Beleg', poster: 'Poster', '': 'Übersicht',
};

const str = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max);
const list = (v, maxItems, maxLen) => (Array.isArray(v) ? v : []).map((x) => str(x, maxLen)).filter(Boolean).slice(0, maxItems);

// Seitenname aus dem Pfad: /bar, /e/<kurzname>/bar, /hilfe …
function pageName(pathname) {
  const p = String(pathname || '/').replace(/^\/e\/[a-z0-9-]+/, '').replace(/^\/+|\/+$/g, '').split('/')[0];
  return PAGE_NAMES[p] || (p ? `/${p}` : PAGE_NAMES['']);
}

// Was das Gerät mitschickt, auf erwartete Felder und Längen begrenzt.
function cleanContext(c) {
  c = c && typeof c === 'object' ? c : {};
  const url = str(c.url, 500);
  let path = '/';
  try { path = new URL(url, 'http://x').pathname; } catch { /* bleibt / */ }
  return {
    url,
    page: pageName(path),
    title: str(c.title, 120),
    heading: str(c.heading, 160),
    marked: list(c.marked, 6, 80), // aktive Reiter, Navigation, gewählte Ansicht
    dialog: str(c.dialog, 160), // offenes Fenster (Überschrift)
    lastTap: str(c.lastTap, 120),
    lastTapAgoSec: c.lastTap && c.lastTapAgoSec != null && Number.isFinite(Number(c.lastTapAgoSec)) ? Math.max(0, Math.min(86400, Math.round(Number(c.lastTapAgoSec)))) : null,
    errors: list(c.errors, 3, 300), // letzte Fehlermeldungen im Browser
    viewport: str(c.viewport, 20),
    device: str(c.device, 60),
  };
}

function create({ text, context, event, role, appVersion, now }) {
  const t = str(text, TEXT_MAX);
  if (!t) return null;
  return {
    id: `fb_${crypto.randomBytes(6).toString('hex')}`,
    createdAt: now,
    text: t,
    context: cleanContext(context),
    eventId: event ? event.id : null,
    eventName: event ? str(event.name, 120) : '',
    role: role || 'gast',
    appVersion: appVersion || '',
    done: false,
    doneAt: null,
    note: '',
  };
}

const ROLE_DE = { admin: 'Admin', bar: 'Bar', gast: 'ohne Anmeldung' };

// Ortszeit „16.12.2026 15:04“ (Server läuft in der Zeitzone des Standes)
function stamp(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function whereLine(f) {
  const c = f.context || {};
  return [c.page, ...(c.marked || []), c.heading && !(c.marked || []).includes(c.heading) ? c.heading : '', c.dialog ? `Fenster „${c.dialog}“` : ''].filter(Boolean).join(' › ');
}

// Markdown, neueste offene zuerst, erledigte am Ende.
function toMarkdown(items, { title = 'Rückmeldungen' } = {}) {
  const open = items.filter((f) => !f.done).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const done = items.filter((f) => f.done).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const one = (f, i) => {
    const c = f.context || {};
    const lines = [`### ${i + 1}. ${stamp(f.createdAt)} · ${whereLine(f) || 'unbekannte Stelle'}${f.done ? ' (erledigt)' : ''}`, '', f.text.split('\n').map((l) => `> ${l}`).join('\n'), ''];
    lines.push(`- Adresse: \`${c.url || ''}\``);
    if (c.lastTap) lines.push(`- Zuletzt angetippt: „${c.lastTap}“${c.lastTapAgoSec != null ? ` (vor ${c.lastTapAgoSec} s)` : ''}`);
    if (c.errors && c.errors.length) lines.push(`- Fehler im Browser: ${c.errors.map((e) => `\`${e}\``).join('; ')}`);
    lines.push(`- Gerät: ${[c.device, c.viewport].filter(Boolean).join(', ') || 'unbekannt'} · Anmeldung: ${ROLE_DE[f.role] || f.role} · Veranstaltung: ${f.eventName || '–'} · Version ${f.appVersion || '?'} · Kennung ${f.id}`);
    if (f.note) lines.push(`- Notiz: ${f.note}`);
    return lines.join('\n');
  };
  const out = [`# ${title}`, '', `${open.length} offen, ${done.length} erledigt.`, ''];
  if (open.length) out.push('## Offen', '', open.map(one).join('\n\n'), '');
  if (done.length) out.push('## Erledigt', '', done.map(one).join('\n\n'), '');
  return `${out.join('\n').trimEnd()}\n`;
}

function toCsvRows(items) {
  const header = ['Zeit', 'Status', 'Rückmeldung', 'Ansicht', 'Stelle', 'Adresse', 'Zuletzt angetippt', 'Fehler im Browser', 'Gerät', 'Bildschirm', 'Anmeldung', 'Veranstaltung', 'Version', 'Notiz', 'Kennung'];
  const rows = [...items].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))).map((f) => {
    const c = f.context || {};
    return [stamp(f.createdAt), f.done ? 'erledigt' : 'offen', f.text, c.page, whereLine(f), c.url, c.lastTap, (c.errors || []).join(' | '), c.device, c.viewport, ROLE_DE[f.role] || f.role, f.eventName, f.appVersion, f.note, f.id];
  });
  return { header, rows };
}

module.exports = { TEXT_MAX, create, cleanContext, pageName, toMarkdown, toCsvRows, whereLine };
