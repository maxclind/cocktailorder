'use strict';
// Austausch von Rezepten mit CocktailBerry (Open-Source-Software für Cocktailmaschinen,
// https://github.com/AndreWohnsland/CocktailBerry). CocktailBerry hat kein eigenes Dateiformat für
// Rezepte; wir verwenden die Form seiner API (GET /api/cocktails, GET /api/ingredients):
//   Zutat:    { id, name, alcohol (Vol.-%), hand (von Hand zugeben), unit: 'ml' }
//   Cocktail: { id, name, enabled, virgin_available, price_per_100_ml,
//               ingredients: [{ id, name, alcohol, hand, amount (ml, ganzzahlig), recipe_order, unit }] }
// Exportdatei: { format: 'cocktailberry', version: 1, source, exportedAt, cocktails: [...], ingredients: [...] }
// Import liest diese Datei, die Antwort von GET /api/cocktails (Liste) oder { cocktails, ingredients }.
// Läuft im Browser (Administration) und in Node (Server, Tests).
(function (root) {
  const clampInt = (v, min, max) => Math.max(min, Math.min(max, Math.round(Number(v) || 0)));
  const keyOf = (name) => String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');

  // Strukturierte Rezeptzeilen eines Drinks bereinigen.
  function normalizeItems(items) {
    return (Array.isArray(items) ? items : [])
      .map((x) => ({ name: String(x.name || '').trim().slice(0, 60), amountMl: clampInt(x.amountMl, 0, 2000), alcohol: clampInt(x.alcohol, 0, 100), hand: !!x.hand }))
      .filter((x) => x.name);
  }

  // Text für Bar und Rezeptfeld, z. B. „4 cl Gin, 2 cl Limettensaft, Soda (von Hand)“
  function amountsText(items) {
    return normalizeItems(items).map((x) => {
      const qty = !x.amountMl ? '' : x.amountMl % 10 === 0 ? `${x.amountMl / 10} cl ` : `${x.amountMl} ml `;
      return `${qty}${x.name}${x.hand ? ' (von Hand)' : ''}`;
    }).join(', ');
  }

  const isVirgin = (items) => normalizeItems(items).length > 0 && normalizeItems(items).every((x) => x.alcohol === 0);

  // Export: Drinks mit strukturierten Rezeptzeilen → CocktailBerry-Form
  function exportData(drinks, { source = 'Cocktailbestellung', now = new Date().toISOString() } = {}) {
    const ingredients = [];
    const byKey = new Map();
    const ingredientFor = (x) => {
      const k = keyOf(x.name);
      if (!byKey.has(k)) {
        const ing = { id: ingredients.length + 1, name: x.name, alcohol: x.alcohol, hand: x.hand, unit: 'ml' };
        byKey.set(k, ing);
        ingredients.push(ing);
      }
      return byKey.get(k);
    };
    const cocktails = [];
    for (const d of drinks || []) {
      const items = normalizeItems(d.recipe && d.recipe.items);
      if (!items.length || (d.kind && d.kind !== 'drink')) continue;
      cocktails.push({
        id: cocktails.length + 1,
        name: d.name,
        enabled: d.status === 'published',
        virgin_available: false,
        price_per_100_ml: 0,
        ingredients: items.map((x, i) => {
          const ing = ingredientFor(x);
          return { id: ing.id, name: ing.name, alcohol: ing.alcohol, hand: ing.hand, amount: x.amountMl, recipe_order: i + 1, unit: 'ml' };
        }),
      });
    }
    return { format: 'cocktailberry', version: 1, source, exportedAt: now, cocktails, ingredients };
  }

  // Import: Datei lesen → [{ name, enabled, items }]
  function parseImport(data) {
    if (typeof data === 'string') data = JSON.parse(data);
    const list = Array.isArray(data) ? data : data && Array.isArray(data.cocktails) ? data.cocktails : null;
    if (!list) throw new Error('Keine CocktailBerry-Rezepte gefunden (erwartet: Liste von Cocktails oder { cocktails: [...] }).');
    const ingById = new Map(((data && data.ingredients) || []).map((x) => [x.id, x]));
    return list.filter((c) => c && c.name).map((c) => {
      const items = (Array.isArray(c.ingredients) ? c.ingredients : [])
        .map((x) => ({ ...(ingById.get(x.id) || {}), ...x }))
        .sort((a, b) => (Number(a.recipe_order) || 0) - (Number(b.recipe_order) || 0))
        .map((x) => ({ name: x.name, amountMl: x.amount, alcohol: x.alcohol, hand: x.hand }));
      return { name: String(c.name).trim().slice(0, 60), enabled: c.enabled !== false, items: normalizeItems(items) };
    }).filter((c) => c.items.length);
  }

  // Import in die Drinks einer Veranstaltung übernehmen. Gleicher Name = gleicher Drink (ohne Groß/Klein).
  // Übernommen werden nur Rezeptzeilen, Mengentext, Alkoholfrei und – falls leer – die Zutatenliste.
  // Beschreibung, Sponsor, Bild, Garnitur, Arbeitsschritte und Glas bleiben unverändert.
  // Neue Drinks kommen ausgeblendet dazu. newDrink() liefert einen leeren Drink.
  function applyImport(drinks, imported, { newDrink, categoryId = null } = {}) {
    const result = { updated: [], added: [] };
    const byName = new Map(drinks.map((d) => [keyOf(d.name), d]));
    for (const c of imported) {
      let d = byName.get(keyOf(c.name));
      if (!d) {
        d = { ...newDrink(), name: c.name, categoryId, status: 'hidden' };
        drinks.push(d);
        byName.set(keyOf(c.name), d);
        result.added.push(c.name);
      } else result.updated.push(d.name);
      d.recipe = { amounts: '', steps: '', garnish: '', glass: '', ...(d.recipe || {}), items: c.items };
      d.recipe.amounts = amountsText(c.items);
      if (!d.ingredients || !d.ingredients.length) d.ingredients = c.items.map((x) => x.name);
      d.alcoholFree = isVirgin(c.items);
    }
    return result;
  }

  const api = { normalizeItems, amountsText, isVirgin, exportData, parseImport, applyImport };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CB_COCKTAILBERRY = api;
})(typeof window !== 'undefined' ? window : globalThis);
