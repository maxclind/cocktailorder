'use strict';
// Planung: JSON-API unter /api/planung (nur Administration). Eigener Bereich, getrennt von den
// Veranstaltungen. Mit der Veranstaltung verbindet sie nur:
//   - Übernahme-Pakete (server/uebernahme.js), aus denen die Veranstaltung Artikel macht oder aktualisiert,
//   - lesender Zugriff auf Veranstaltungen (welche Vorlage wird wo benutzt, Artikel als Vorlage speichern),
//   - verknuepfen(): setzt nach „Artikel in die Planung übernehmen“ den Verweis catalogId/catalogRev.
// Abschalten: config.planningEnabled === false blendet die Planung aus und macht sie wirkungslos.

const D = require('../domain');
const U = require('../uebernahme');
const K = require('./katalog');

function registerPlanung({ route, repo, send, readJson, requireStaff, HttpError, veranstaltungen }) {
  async function enabled() { return (await repo.getConfig()).planningEnabled !== false; }
  async function requireEnabled(req) {
    requireStaff(req, 'admin');
    if (!(await enabled())) throw new HttpError(409, 'Die Planung ist ausgeschaltet (Administration → Passwörter & Netzwerk).', { code: 'planning_off' });
  }
  const draftOf = (body) => ({ organizations: Array.isArray(body.organizations) ? body.organizations : [], categories: Array.isArray(body.categories) ? body.categories : [] });

  async function state() {
    const all = await repo.listCatalog();
    const config = await repo.getConfig();
    const feePercent = config.catalogFeePercent == null ? K.DEFAULT_FEE_PERCENT : Number(config.catalogFeePercent);
    return { products: all.filter((x) => x.type === 'product'), ingredients: all.filter((x) => x.type === 'ingredient'), feePercent };
  }

  // Wo wird eine Vorlage benutzt? (Löschschutz und Anzeige; nur lesend)
  async function usage() {
    const map = new Map();
    for (const ev of await veranstaltungen.list()) {
      for (const d of ev.drinks || []) {
        if (!d.catalogId) continue;
        if (!map.has(d.catalogId)) map.set(d.catalogId, []);
        map.get(d.catalogId).push({ eventId: ev.id, eventName: ev.name, itemId: d.id, rev: d.catalogRev });
      }
    }
    return map;
  }

  async function view() {
    const st = await state();
    const used = await usage();
    // Namen aus den Veranstaltungen als Auswahlhilfe für Verkäufer und Kategorie (nur lesend)
    const events = await veranstaltungen.list();
    const uniq = (list) => [...new Set(list.map((x) => String(x || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de'));
    return {
      sellers: uniq(events.flatMap((e) => (e.organizations || []).map((o) => o.shortName || o.name))),
      categories: uniq(events.flatMap((e) => (e.categories || []).map((c) => c.name))),
      enabled: true,
      products: st.products.map((p) => ({ ...K.productView(p, st.ingredients, st.feePercent), usedIn: used.get(p.id) || [] })).sort((a, b) => a.name.localeCompare(b.name, 'de')),
      ingredients: st.ingredients.sort((a, b) => a.name.localeCompare(b.name, 'de')),
      feePercent: st.feePercent,
    };
  }

  async function productOr404(id) {
    const p = (await state()).products.find((x) => x.id === id);
    if (!p) throw new HttpError(404, 'Dieses Rezept gibt es in der Planung nicht.', { code: 'not_found' });
    return p;
  }

  // Artikel in die Planung übernehmen: neue Vorlagen anlegen oder mit gleichnamigen verknüpfen.
  async function importItems(ev, onlyIds) {
    const { products } = await state();
    const scoped = onlyIds ? { ...ev, drinks: (ev.drinks || []).filter((d) => onlyIds.includes(d.id)) } : ev;
    const { created, links } = K.importEventItems(scoped, products);
    if (created.length) await repo.putCatalogEntries(created);
    const event = links.length ? await veranstaltungen.verknuepfen(ev.id, links) : null;
    return { created: created.length, linked: links.length - created.length, event };
  }

  route('GET', '/api/planung', async (req, res) => {
    requireStaff(req, 'admin');
    send(res, 200, (await enabled()) ? await view() : { enabled: false, products: [], ingredients: [], feePercent: K.DEFAULT_FEE_PERCENT });
  });

  route('PUT', '/api/planung/schalter', async (req, res) => {
    requireStaff(req, 'admin');
    const body = await readJson(req);
    await repo.updateConfig({ planningEnabled: body.enabled !== false });
    send(res, 200, { enabled: body.enabled !== false });
  });

  route('POST', '/api/planung/rezepte', async (req, res) => {
    await requireEnabled(req);
    const body = await readJson(req);
    const p = K.normalizeProduct(body.product || {});
    const issues = K.validateProduct(p, (await state()).products);
    if (issues.length) throw new HttpError(400, issues.join(' '), { code: 'invalid' });
    await repo.putCatalogEntry(p);
    send(res, 201, { product: p, planung: await view() });
  });

  route('PUT', '/api/planung/rezepte/:id', async (req, res, { params }) => {
    await requireEnabled(req);
    const prev = await productOr404(params.id);
    const body = await readJson(req);
    if (body.rev != null && body.rev !== prev.rev) throw new HttpError(409, 'Das Rezept wurde inzwischen geändert. Bitte neu laden.', { code: 'rev_conflict' });
    const p = K.normalizeProduct(body.product || {}, prev);
    const issues = K.validateProduct(p, (await state()).products);
    if (issues.length) throw new HttpError(400, issues.join(' '), { code: 'invalid' });
    p.rev = prev.rev + 1;
    p.updatedAt = D.nowIso();
    await repo.putCatalogEntry(p);
    send(res, 200, { product: p, planung: await view() });
  });

  // Löschen nur, solange keine Veranstaltung das Rezept benutzt; sonst archivieren.
  route('DELETE', '/api/planung/rezepte/:id', async (req, res, { params }) => {
    await requireEnabled(req);
    const p = await productOr404(params.id);
    const used = (await usage()).get(p.id) || [];
    if (used.length) throw new HttpError(409, `„${p.name}“ wird in ${[...new Set(used.map((u) => u.eventName))].join(', ')} benutzt. Bitte archivieren statt löschen.`, { code: 'in_use' });
    await repo.deleteCatalogEntries([p.id]);
    send(res, 200, { planung: await view() });
  });

  // Zutatenpreise (ganze Liste) und Kartengebühr für die Kalkulation
  route('PUT', '/api/planung/zutaten', async (req, res) => {
    await requireEnabled(req);
    const body = await readJson(req);
    const list = K.normalizeIngredients(body.ingredients);
    const before = (await state()).ingredients;
    await repo.putCatalogEntries(list);
    const keep = new Set(list.map((x) => x.id));
    await repo.deleteCatalogEntries(before.filter((x) => !keep.has(x.id)).map((x) => x.id));
    if (body.feePercent !== undefined) {
      const fee = Number(String(body.feePercent).replace(',', '.'));
      if (!(fee >= 0 && fee <= 20)) throw new HttpError(400, 'Gebühr in % zwischen 0 und 20.');
      await repo.updateConfig({ catalogFeePercent: Math.round(fee * 100) / 100 });
    }
    send(res, 200, await view());
  });

  // Rezepte als neue Artikel für eine Veranstaltung (ungespeicherter Stand aus der Administration).
  // Die Veranstaltung macht aus jedem Paket einen Artikel; die Administration übernimmt sie in den Entwurf.
  route('POST', '/api/planung/in-veranstaltung', async (req, res) => {
    await requireEnabled(req);
    const body = await readJson(req);
    const st = await state();
    const ids = Array.isArray(body.productIds) ? body.productIds : [];
    const categories = [];
    const items = ids.map((id) => st.products.find((p) => p.id === id)).filter(Boolean)
      .map((p) => U.artikelAusPaket(draftOf(body), K.paketAus(p, st.ingredients), categories));
    send(res, 200, { items, categories });
  });

  // Vergleich Artikel ↔ Planung; applied = Artikel nach erneuter Übernahme (noch nicht gespeichert).
  route('POST', '/api/planung/vergleich', async (req, res) => {
    await requireEnabled(req);
    const body = await readJson(req);
    const item = body.item || {};
    const p = await productOr404(item.catalogId);
    const paket = K.paketAus(p, (await state()).ingredients);
    send(res, 200, { product: p, diff: K.diffItemPaket(item, paket), applied: U.paketAnwenden(item, paket) });
  });

  // Artikel als Rezept speichern: neu (ohne catalogId) oder Rezept aktualisieren (nur gemeinsame Felder).
  route('POST', '/api/planung/aus-artikel', async (req, res) => {
    await requireEnabled(req);
    const body = await readJson(req);
    const item = body.item || {};
    const { products } = await state();
    const prev = item.catalogId ? products.find((p) => p.id === item.catalogId) : null;
    if (item.catalogId && !prev) throw new HttpError(404, 'Das Rezept dieses Artikels gibt es in der Planung nicht mehr.', { code: 'not_found' });
    const p = K.productFromItem(item, draftOf(body), prev);
    const issues = K.validateProduct(p, products);
    if (issues.length) throw new HttpError(400, issues.join(' '), { code: 'invalid' });
    if (prev) { p.rev = prev.rev + 1; p.updatedAt = D.nowIso(); }
    await repo.putCatalogEntry(p);
    send(res, prev ? 200 : 201, { product: p });
  });

  // Artikel einer gespeicherten Veranstaltung in die Planung übernehmen (alle ohne Verweis oder nur itemIds).
  route('POST', '/api/planung/aus-veranstaltung/:id', async (req, res, { params }) => {
    await requireEnabled(req);
    const body = await readJson(req);
    const ev = await veranstaltungen.get(params.id);
    const only = Array.isArray(body.itemIds) ? body.itemIds.map(String) : null;
    const r = await importItems(ev, only);
    send(res, 200, { created: r.created, linked: r.linked, event: r.event ? await veranstaltungen.view(r.event) : null });
  });
}

module.exports = { registerPlanung };
