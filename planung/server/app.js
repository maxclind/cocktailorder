'use strict';
// Planung: eigener kleiner HTTP-Server, nur für diesen Rechner (127.0.0.1). Kein Passwort, weil nur
// lokal erreichbar; Anfragen mit fremdem Host-Kopf werden abgelehnt (Schutz vor DNS-Rebinding).
// Mit der Veranstaltung verbindet die Planung nur der Dateivertrag (vertrag/paket.js):
//   - Veranstaltungspaket erzeugen (Datei zum Import in der Veranstaltung),
//   - Exportdatei einer Veranstaltung lesen und daraus Rezepte anlegen.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const K = require('./katalog');
const Z = require('./zutaten');
const { PlanungStore } = require('./store');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const FILES = { '/': 'index.html', '/index.html': 'index.html', '/planung.js': 'planung.js', '/hilfen.js': 'hilfen.js', '/planung.css': 'planung.css' };
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const CSP = "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'";
const LIMIT = 8 * 1024 * 1024;

class HttpError extends Error { constructor(status, message, data = {}) { super(message); this.status = status; this.data = data; } }

function createPlanungApp({ dataDir }) {
  const store = new PlanungStore(dataDir);

  function state() {
    const all = store.list();
    return { products: all.filter((x) => x.type === 'product'), ingredients: all.filter((x) => x.type === 'ingredient').map((x) => Z.normalizeIngredient(x)), feePercent: store.get('feePercent', K.DEFAULT_FEE_PERCENT) };
  }
  function view() {
    const st = state();
    return {
      products: st.products.map((p) => K.productView(p, st.ingredients, st.feePercent)).sort((a, b) => a.name.localeCompare(b.name, 'de')),
      ingredients: st.ingredients.map((i) => ({ ...i, preis: Z.kalkPreis(i) })).sort((a, b) => a.name.localeCompare(b.name, 'de')),
      feePercent: st.feePercent,
      sellers: store.get('sellers', []),
      categories: store.get('categories', []),
    };
  }
  function productOr404(id) {
    const p = state().products.find((x) => x.id === id);
    if (!p) throw new HttpError(404, 'Dieses Rezept gibt es nicht.');
    return p;
  }

  const routes = [];
  const route = (method, pattern, handler) => {
    const keys = [];
    routes.push({ method, keys, handler, re: new RegExp(`^${pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; })}$`) });
  };

  route('GET', '/api/planung', () => [200, view()]);

  route('POST', '/api/rezepte', (body) => {
    const p = K.normalizeProduct(body.product || {});
    const issues = K.validateProduct(p, state().products);
    if (issues.length) throw new HttpError(400, issues.join(' '));
    store.putMany([p]);
    return [201, { product: p, planung: view() }];
  });

  route('PUT', '/api/rezepte/:id', (body, { id }) => {
    const prev = productOr404(id);
    if (body.rev != null && body.rev !== prev.rev) throw new HttpError(409, 'Das Rezept wurde inzwischen geändert. Bitte neu laden.');
    const p = K.normalizeProduct(body.product || {}, prev);
    const issues = K.validateProduct(p, state().products);
    if (issues.length) throw new HttpError(400, issues.join(' '));
    p.rev = prev.rev + 1;
    p.updatedAt = new Date().toISOString();
    store.putMany([p]);
    return [200, { product: p, planung: view() }];
  });

  route('DELETE', '/api/rezepte/:id', (body, { id }) => {
    store.deleteMany([productOr404(id).id]);
    return [200, { planung: view() }];
  });

  // Zutaten einzeln: Grundeinheit, Portionen, Einkaufsquellen, Kalkulationspreis (zutaten.js)
  function zutatOder404(id) {
    const z = state().ingredients.find((x) => x.id === id);
    if (!z) throw new HttpError(404, 'Diese Zutat gibt es nicht.');
    return z;
  }
  function zutatPruefen(z) {
    if (!z.name) throw new HttpError(400, 'Bitte einen Namen für die Zutat eingeben.');
    const clash = state().ingredients.find((x) => x.id !== z.id && x.name.trim().toLowerCase() === z.name.trim().toLowerCase());
    if (clash) throw new HttpError(400, `Die Zutat „${clash.name}“ gibt es schon.`);
  }
  route('POST', '/api/zutaten', (body) => {
    // { namen: [...] } legt mehrere leere Zutaten an (z. B. „fehlende aus den Rezepten“), sonst { zutat }
    if (Array.isArray(body.namen)) {
      const known = new Set(state().ingredients.map((x) => x.name.trim().toLowerCase()));
      const neu = K.normalizeIngredients(body.namen.map((name) => ({ name }))).filter((z) => !known.has(z.name.toLowerCase()));
      store.putMany(neu);
      return [201, { angelegt: neu.length, planung: view() }];
    }
    const z = Z.normalizeIngredient({ ...(body.zutat || {}), id: undefined });
    zutatPruefen(z);
    store.putMany([z]);
    return [201, { zutat: z, planung: view() }];
  });
  route('PUT', '/api/zutaten/:id', (body, { id }) => {
    const prev = zutatOder404(id);
    const z = Z.normalizeIngredient({ ...(body.zutat || {}), id }, prev);
    zutatPruefen(z);
    store.putMany([z]);
    return [200, { zutat: z, planung: view() }];
  });
  route('DELETE', '/api/zutaten/:id', (body, { id }) => {
    store.deleteMany([zutatOder404(id).id]);
    return [200, { planung: view() }];
  });
  route('PUT', '/api/einstellungen', (body) => {
    const fee = Number(String(body.feePercent).replace(',', '.'));
    if (!(fee >= 0 && fee <= 20)) throw new HttpError(400, 'Gebühr in % zwischen 0 und 20.');
    store.set('feePercent', Math.round(fee * 100) / 100);
    return [200, view()];
  });

  // Kalkulation eines Rezepts, das gerade bearbeitet wird (Anzeige im Formular, speichert nichts)
  route('POST', '/api/kalkulation', (body) => {
    const st = state();
    const p = K.normalizeProduct(body.product || {});
    return [200, K.productView(p, st.ingredients, st.feePercent)];
  });

  // Preise aus CSV (z. B. von Claude recherchiert): erst Vorschau, dann übernehmen
  route('POST', '/api/quellen/vorschau', (body) => {
    const r = Z.quellenImport(body.csv, state().ingredients, { neueZutatenEinheit: body.einheit });
    if (!r.ok) throw new HttpError(400, r.fehler);
    return [200, { zeilen: r.zeilen, zusammenfassung: r.zusammenfassung }];
  });
  route('POST', '/api/quellen/import', (body) => {
    const r = Z.quellenImport(body.csv, state().ingredients, { neueZutatenEinheit: body.einheit });
    if (!r.ok) throw new HttpError(400, r.fehler);
    store.putMany(r.geaendert);
    return [200, { zusammenfassung: r.zusammenfassung, planung: view() }];
  });

  // Veranstaltungspaket als Datei (vertrag/paket.js)
  route('POST', '/api/paket', (body) => {
    const st = state();
    const ids = Array.isArray(body.productIds) ? body.productIds : [];
    const products = ids.map((id) => st.products.find((p) => p.id === id)).filter(Boolean);
    if (!products.length) throw new HttpError(400, 'Bitte mindestens ein Rezept auswählen.');
    return [200, { paket: K.paketAus(products, st.ingredients, { feePercent: st.feePercent, veranstaltung: body.veranstaltung }) }];
  });

  // Exportdatei einer Veranstaltung lesen: Rezepte für Artikel anlegen, Namen für Kategorien und Verkäufer merken
  route('POST', '/api/aus-veranstaltung', (body) => {
    const r = K.importEventExport(body.datei, state().products);
    if (!r.ok) throw new HttpError(400, r.fehler);
    const ev = body.datei.event;
    const merge = (key, names) => store.set(key, [...new Set([...store.get(key, []), ...names.map((x) => String(x || '').trim()).filter(Boolean)])].sort((a, b) => a.localeCompare(b, 'de')).slice(0, 200));
    store.tx(() => { store.putMany([...r.created, ...r.updated]); });
    merge('sellers', (ev.organizations || []).map((o) => o.shortName || o.name));
    merge('categories', (ev.categories || []).map((c) => c.name));
    return [200, { created: r.created.length, linked: r.updated.length, skipped: r.skipped, eventName: r.eventName, planung: view() }];
  });

  function readJson(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', (c) => { size += c.length; if (size > LIMIT) { reject(new HttpError(413, 'Datei zu groß (höchstens 8 MB).')); req.destroy(); } else chunks.push(c); });
      req.on('end', () => {
        if (!chunks.length) { resolve({}); return; }
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new HttpError(400, 'Ungültiges JSON.')); }
      });
      req.on('error', reject);
    });
  }

  const localHost = (h) => /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(String(h || ''));
  const server = http.createServer(async (req, res) => {
    const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
    try {
      if (!localHost(req.headers.host)) throw new HttpError(403, 'Die Planung ist nur auf diesem Rechner erreichbar.');
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname.startsWith('/api/')) {
        if ((req.method === 'POST' || req.method === 'PUT') && !/^application\/json/.test(req.headers['content-type'] || '')) throw new HttpError(415, 'Bitte JSON senden.');
        for (const r of routes) {
          const m = r.method === req.method && r.re.exec(url.pathname);
          if (!m) continue;
          const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
          const body = req.method === 'GET' ? {} : await readJson(req);
          const [status, out] = r.handler(body, params);
          send(status, out);
          return;
        }
        throw new HttpError(404, 'Nicht gefunden');
      }
      const name = FILES[url.pathname];
      if (!name || req.method !== 'GET') throw new HttpError(404, 'Nicht gefunden');
      res.writeHead(200, { 'Content-Type': MIME[path.extname(name)], 'Cache-Control': 'no-store', 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff' });
      res.end(fs.readFileSync(path.join(PUBLIC_DIR, name)));
    } catch (err) {
      const status = err.status || 500;
      if (status === 500) console.error(err);
      send(status, { error: status === 500 ? 'Interner Fehler in der Planung.' : err.message });
    }
  });

  return { server, store, close() { server.close(); store.close(); } };
}

module.exports = { createPlanungApp };
