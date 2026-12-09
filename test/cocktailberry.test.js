'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const CBY = require('../public/js/cocktailberry');

test('CocktailBerry: Export im API-Format', () => {
  const drinks = [
    { id: 'd1', name: 'Gartenfizz', status: 'published', kind: 'drink', recipe: { items: [{ name: 'Gin', amountMl: 40, alcohol: 40, hand: false }, { name: 'Basilikum', amountMl: 0, alcohol: 0, hand: true }] } },
    { id: 'd2', name: 'Brause', status: 'hidden', recipe: { items: [{ name: 'gin', amountMl: 20, alcohol: 40 }, { name: 'Soda', amountMl: 150, alcohol: 0 }] } },
    { id: 'd3', name: 'Ohne Rezept', status: 'published', recipe: {} },
    { id: 'd4', name: 'Brezel', kind: 'snack', recipe: { items: [{ name: 'Mehl', amountMl: 1 }] } },
  ];
  const out = CBY.exportData(drinks, { now: '2026-12-09T00:00:00Z' });
  assert.equal(out.format, 'cocktailberry');
  assert.deepEqual(out.cocktails.map((c) => [c.name, c.enabled]), [['Gartenfizz', true], ['Brause', false]]);
  assert.deepEqual(out.ingredients.map((i) => i.name), ['Gin', 'Basilikum', 'Soda'], 'gleiche Zutat (Groß/Klein egal) nur einmal');
  const fizz = out.cocktails[0];
  assert.deepEqual(fizz.ingredients[0], { id: 1, name: 'Gin', alcohol: 40, hand: false, amount: 40, recipe_order: 1, unit: 'ml' });
  assert.equal(fizz.ingredients[1].hand, true);
  assert.equal(out.cocktails[1].ingredients[0].id, 1);
});

test('CocktailBerry: Import aus API-Antwort und Exportdatei, Abgleich nach Namen', () => {
  // Form von GET /api/cocktails (Liste, Zutaten mit Namen)
  const apiList = [
    { id: 7, name: 'gartenfizz', enabled: true, ingredients: [{ id: 3, name: 'Soda', alcohol: 0, hand: false, amount: 100, recipe_order: 2 }, { id: 1, name: 'Gin', alcohol: 40, hand: false, amount: 40, recipe_order: 1 }] },
    { id: 8, name: 'Virgin Mule', ingredients: [{ id: 4, name: 'Ginger Beer', alcohol: 0, amount: 150, recipe_order: 1 }] },
    { id: 9, name: 'Leer', ingredients: [] },
  ];
  const parsed = CBY.parseImport(JSON.stringify(apiList));
  assert.deepEqual(parsed.map((c) => c.name), ['gartenfizz', 'Virgin Mule'], 'Cocktails ohne Zutaten werden übersprungen');
  assert.deepEqual(parsed[0].items.map((x) => x.name), ['Gin', 'Soda'], 'nach recipe_order sortiert');
  // Exportdatei: Zutaten nur mit id, Namen aus ingredients[]
  const file = { cocktails: [{ name: 'X', ingredients: [{ id: 2, amount: 30, recipe_order: 1 }] }], ingredients: [{ id: 2, name: 'Rum', alcohol: 38, hand: false }] };
  assert.deepEqual(CBY.parseImport(file)[0].items, [{ name: 'Rum', amountMl: 30, alcohol: 38, hand: false }]);
  assert.throws(() => CBY.parseImport({ foo: 1 }), /Keine CocktailBerry-Rezepte/);

  const drinks = [{ id: 'd1', name: 'Gartenfizz', shortDescription: 'bleibt', ingredients: ['Gin', 'Gurke'], recipe: { amounts: 'alt', steps: 'shaken', garnish: 'Gurke' }, sponsorOrgIds: ['o1'], status: 'published' }];
  let n = 0;
  const r = CBY.applyImport(drinks, parsed, { newDrink: () => ({ id: `new${++n}`, ingredients: [], recipe: {}, sponsorOrgIds: [] }), categoryId: 'c1' });
  assert.deepEqual(r, { updated: ['Gartenfizz'], added: ['Virgin Mule'] });
  const fizz = drinks[0];
  assert.equal(fizz.recipe.amounts, '4 cl Gin, 10 cl Soda');
  assert.equal(fizz.recipe.steps, 'shaken', 'Arbeitsschritte bleiben');
  assert.equal(fizz.shortDescription, 'bleibt');
  assert.deepEqual(fizz.ingredients, ['Gin', 'Gurke'], 'vorhandene Zutatenliste bleibt');
  assert.equal(fizz.alcoholFree, false);
  const mule = drinks[1];
  assert.equal(mule.status, 'hidden');
  assert.equal(mule.categoryId, 'c1');
  assert.deepEqual(mule.ingredients, ['Ginger Beer']);
  assert.equal(mule.alcoholFree, true);
  assert.equal(CBY.amountsText([{ name: 'Minze', amountMl: 0, hand: true }, { name: 'Sirup', amountMl: 15 }]), 'Minze (von Hand), 15 ml Sirup');
});
