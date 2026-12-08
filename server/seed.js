'use strict';
// Beispielveranstaltung für den ersten Einsatz. Alle Inhalte sind Vorschläge und in der Administration änderbar.

const D = require('./domain');

function buildDemoEvent() {
  const ev = D.emptyEvent('Messestand verdigado eG & netzbegrünung e.V.');
  const verdigado = { ...D.emptyOrganization(), name: 'verdigado eG', shortName: 'verdigado', description: 'Genossenschaft für digitale Werkzeuge in Politik und Zivilgesellschaft.', website: 'https://verdigado.com/' };
  const netzbegruenung = { ...D.emptyOrganization(), name: 'netzbegrünung e.V.', shortName: 'netzbegrünung', description: 'Verein für die digitale Infrastruktur grüner Gliederungen und Mitglieder.', website: 'https://netzbegruenung.de/' };
  ev.organizations = [verdigado, netzbegruenung];
  ev.sponsorRule = { mode: 'perDrink', singleOrgId: verdigado.id, jointOrgIds: [verdigado.id, netzbegruenung.id] };
  ev.settings.hostLabel = 'verdigado eG & netzbegrünung e.V.';
  ev.settings.intro = {
    type: 'text',
    title: 'Willkommen am Stand!',
    text: 'Such dir in Ruhe einen Drink aus, während du wartest. Wir rufen deine Nummer an der Theke auf.',
    mediaUrl: '',
    posterUrl: '',
    captionsUrl: '',
    orgIds: [verdigado.id, netzbegruenung.id],
  };
  const [cocktail, longdrink, alkoholfrei] = ev.categories;
  ev.drinks = [
    {
      ...D.emptyDrink(),
      name: 'Gartenfizz',
      categoryId: cocktail.id,
      shortDescription: 'Spritzig, kräutrig und frisch mit Gin, Gurke und Basilikum.',
      ingredients: ['Gin', 'Gurke', 'Basilikum', 'Limettensaft', 'Zuckersirup', 'Soda'],
      allergens: '',
      alcoholFree: false,
      story: 'Frisch aus dem Garten, so wie gute Software wachsen sollte: offen und gemeinsam gepflegt.',
      recipe: { amounts: '4 cl Gin, 2 cl Limettensaft, 1,5 cl Zuckersirup, auffüllen mit Soda', steps: 'Gurke und Basilikum im Shaker andrücken, Gin, Limette und Sirup dazu, auf Eis shaken, ins Glas abseihen, mit Soda auffüllen.', garnish: 'Gurkenscheibe, Basilikumblatt', glass: 'Longdrinkglas' },
      status: 'published',
      sponsorOrgIds: [verdigado.id],
    },
    {
      ...D.emptyDrink(),
      name: 'Netzwerk-Mule',
      categoryId: longdrink.id,
      shortDescription: 'Wodka, Ginger Beer und Limette – scharf und erfrischend.',
      ingredients: ['Wodka', 'Ginger Beer', 'Limette'],
      allergens: '',
      alcoholFree: false,
      story: '',
      recipe: { amounts: '4 cl Wodka, 1/2 Limette, auffüllen mit Ginger Beer', steps: 'Glas mit Eis füllen, Wodka und Limettensaft dazu, mit Ginger Beer auffüllen, kurz rühren.', garnish: 'Limettenspalte', glass: 'Becher' },
      status: 'published',
      sponsorOrgIds: [netzbegruenung.id],
    },
    {
      ...D.emptyDrink(),
      name: 'Grüne Brause',
      categoryId: alkoholfrei.id,
      shortDescription: 'Alkoholfrei: Apfel, Minze und Limette mit Sprudel.',
      ingredients: ['Apfelsaft', 'Minze', 'Limettensaft', 'Zuckersirup', 'Mineralwasser'],
      allergens: '',
      alcoholFree: true,
      alcoholNote: 'Garantiert ohne Alkohol',
      story: 'Unser gemeinsamer Drink: Zusammen geht mehr.',
      recipe: { amounts: '8 cl Apfelsaft, 2 cl Limette, 1 cl Sirup, auffüllen mit Wasser', steps: 'Minze andrücken, Saft und Sirup dazu, Eis, mit Wasser auffüllen.', garnish: 'Minzzweig', glass: 'Longdrinkglas' },
      status: 'published',
      sponsorOrgIds: [verdigado.id, netzbegruenung.id],
    },
  ];
  ev.offers = [
    { ...D.emptyOffer(), orgId: netzbegruenung.id, label: 'Mitglied bei netzbegrünung e.V. werden', description: 'Scanne den Code und werde Teil des Vereins.', url: 'https://netzbegruenung.de/verein/mitgliedsantrag/', active: true },
    { ...D.emptyOffer(), orgId: verdigado.id, label: 'Produktinfos von verdigado eG erhalten', description: 'Melde dich für Neuigkeiten zu unseren Produkten an.', url: 'https://verdigado.com/', active: true },
  ];
  ev.rev = 1;
  return ev;
}

// Legt die Beispielveranstaltung über die Speicherschicht an und macht sie aktiv.
async function seedDemoEvent(repo) {
  const ev = buildDemoEvent();
  ev.slug = D.uniqueSlug(ev.name, new Set((await repo.listEvents()).map((e) => e.slug)));
  await repo.insertEvent(ev);
  await repo.setActiveEventId(ev.id);
  return ev;
}

module.exports = { buildDemoEvent, seedDemoEvent };
