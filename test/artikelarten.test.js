'use strict';
// Artikelarten Getränk, Snack, Speise, Fanartikel (1.15.0): Prüfung, Allergene für Gäste, Export.
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../server/domain');

function event() {
  const ev = D.emptyEvent('Test');
  const org = { ...D.emptyOrganization(), name: 'verdigado eG' };
  ev.organizations = [org];
  ev.categories = [{ id: 'c1', name: 'Alles' }];
  ev.settings.features = { ...(ev.settings.features || {}), paid: true };
  ev.settings.payment = { mode: 'manual', timing: 'at_pickup', readers: [] };
  const base = { categoryId: 'c1', status: 'published', shortDescription: 'x', sellerOrgId: org.id, priceCents: 500, vatRate: 19 };
  ev.drinks = [
    { ...D.emptyDrink(), ...base, id: 'f1', name: 'Wrap', kind: 'food', vatRate: 7, ingredients: ['Weizen'] },
    { ...D.emptyDrink(), ...base, id: 'f2', name: 'Suppe', kind: 'food', vatRate: 7, ingredients: ['Linsen'], allergenCodes: ['celery'] },
    { ...D.emptyDrink(), ...base, id: 'm1', name: 'Shirt', kind: 'merch', ingredients: [] },
  ];
  return ev;
}

test('Artikelarten: Steuersatz-Vorschläge', () => {
  assert.deepEqual(D.ITEM_KINDS, ['drink', 'snack', 'food', 'merch']);
  assert.equal(D.ITEM_KIND_INFO.food.vatRate, 7);
  assert.equal(D.ITEM_KIND_INFO.merch.vatRate, 19);
  assert.equal(D.kindOf({ kind: 'quatsch' }), 'drink');
});

test('Prüfung: Speise ohne Allergene warnt, Fanartikel braucht keine Zutaten', () => {
  const issues = D.validateEvent(event());
  const paths = issues.map((i) => i.path);
  assert.ok(paths.includes('drinks.f1.allergenCodes'));
  assert.equal(issues.find((i) => i.path === 'drinks.f1.allergenCodes').severity, 'warning');
  assert.ok(!paths.includes('drinks.f2.allergenCodes'));
  assert.ok(!paths.includes('drinks.m1.ingredients'));
  assert.ok(!paths.includes('drinks.m1.allergenCodes'));
  assert.ok(!paths.includes('drinks.m1.volume'), 'Menge nur bei Getränken Pflicht');
});

test('Gäste sehen Allergene mit Namen', () => {
  const pub = D.publicEventView(event());
  assert.deepEqual(pub.drinks.find((d) => d.id === 'f2').allergenNames, ['Sellerie']);
  assert.equal(pub.drinks.find((d) => d.id === 'm1').kind, 'merch');
});

test('Abholhinweis: alter Drink-Standard wird neutral, eigener Text bleibt (1.16.2)', () => {
  const alt = 'Wir rufen deine Nummer an der Theke auf. Auf dem Monitor siehst du, wann dein Drink bereit ist.';
  const ev = event();
  ev.settings.texts.pickupHint = alt;
  assert.ok(D.migrateItems(ev));
  assert.equal(ev.settings.texts.pickupHint, D.DEFAULT_TEXTS.pickupHint);
  assert.doesNotMatch(ev.settings.texts.pickupHint, /Drink/);
  const eigen = event();
  eigen.settings.texts.pickupHint = 'Dein Drink kommt gleich.';
  D.migrateItems(eigen);
  assert.equal(eigen.settings.texts.pickupHint, 'Dein Drink kommt gleich.');
});
