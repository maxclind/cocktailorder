'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../server/domain');
const { buildDemoEvent } = require('../server/seed');

function demo() {
  const ev = buildDemoEvent();
  const [v, n] = ev.organizations;
  return { ev, v, n, drinks: ev.drinks };
}

test('Modus pro Drink: einzelne und gemeinsame Sponsoren', () => {
  const { ev, drinks } = demo();
  assert.deepEqual(D.resolveSponsors(ev, drinks[0]).map((o) => o.name), ['verdigado eG']);
  assert.deepEqual(D.resolveSponsors(ev, drinks[1]).map((o) => o.name), ['netzbegrünung e.V.']);
  assert.deepEqual(D.resolveSponsors(ev, drinks[2]).map((o) => o.name), ['verdigado eG', 'netzbegrünung e.V.']);
});

test('Modus eine Organisation gilt für alle Drinks, Drink-Zuordnungen bleiben erhalten', () => {
  const { ev, n, drinks } = demo();
  ev.sponsorRule = { ...ev.sponsorRule, mode: 'single', singleOrgId: n.id };
  for (const d of drinks) assert.deepEqual(D.resolveSponsors(ev, d).map((o) => o.id), [n.id]);
  ev.sponsorRule.mode = 'perDrink';
  assert.equal(D.resolveSponsors(ev, drinks[0])[0].name, 'verdigado eG');
});

test('Modus gemeinsam: Reihenfolge der Auswahl ist Anzeigereihenfolge', () => {
  const { ev, v, n, drinks } = demo();
  ev.sponsorRule = { mode: 'joint', singleOrgId: null, jointOrgIds: [n.id, v.id] };
  assert.deepEqual(D.resolveSponsors(ev, drinks[0]).map((o) => o.name), ['netzbegrünung e.V.', 'verdigado eG']);
});

test('Kein stiller Standardwert bei leerer Regel', () => {
  const { ev, drinks } = demo();
  ev.sponsorRule = { mode: null, singleOrgId: null, jointOrgIds: [] };
  assert.deepEqual(D.resolveSponsors(ev, drinks[0]), []);
  assert.ok(D.validateSponsorRule(ev).some((i) => i.path === 'sponsorRule.mode'));
  ev.sponsorRule = { mode: 'joint', singleOrgId: null, jointOrgIds: [ev.organizations[0].id] };
  assert.ok(D.validateSponsorRule(ev).some((i) => /mindestens zwei/.test(i.message)));
});

test('Validierung meldet fehlende Zuordnung pro Drink verständlich', () => {
  const { ev, drinks } = demo();
  drinks[1].sponsorOrgIds = [];
  const issues = D.validateEvent(ev);
  assert.ok(issues.some((i) => i.message.includes('Netzwerk-Mule') && i.message.includes('kein Sponsor')));
  drinks[1].status = 'hidden';
  assert.equal(D.blockingIssues(D.validateEvent(ev)).length, 0, 'ausgeblendete Drinks dürfen unvollständig sein');
});

test('Demo-Veranstaltung ist gültig', () => {
  assert.deepEqual(D.blockingIssues(D.validateEvent(buildDemoEvent())), []);
});

test('Sponsortexte mit echten Namen', () => {
  const { ev, drinks } = demo();
  const names = D.resolveSponsors(ev, drinks[0]).map((o) => o.name);
  assert.equal(D.sponsorLine(ev, 'confirmSponsorLine', 'Gartenfizz', names), 'Dein Gartenfizz geht aufs Haus. Gesponsert von verdigado eG.');
  assert.equal(D.sponsorLine(ev, 'menuSponsorLine', 'x', ['verdigado eG', 'netzbegrünung e.V.']), 'Ein Drink von verdigado eG und netzbegrünung e.V.');
  assert.equal(D.joinNames(['A', 'B', 'C']), 'A, B und C');
});

test('Sponsortext ohne Platzhalter wird abgelehnt', () => {
  const { ev } = demo();
  ev.settings.texts.confirmSponsorLine = 'Prost!';
  assert.ok(D.validateEvent(ev).some((i) => i.path === 'settings.texts.confirmSponsorLine'));
});

test('Verweise auf Organisation finden und umstellen', () => {
  const { ev, v, n } = demo();
  const refs = D.organizationReferences(ev, v.id);
  assert.ok(refs.some((r) => r.type === 'offer'));
  assert.ok(refs.filter((r) => r.type === 'drink').length === 2);
  D.reassignOrganization(ev, v.id, n.id);
  assert.equal(D.organizationReferences(ev, v.id).length, 0);
  assert.deepEqual(ev.drinks[2].sponsorOrgIds, [n.id], 'keine doppelten Einträge nach dem Umstellen');
});

test('Vorschau eines Moduswechsels', () => {
  const { ev, v } = demo();
  const p = D.previewSponsorRule(ev, { mode: 'single', singleOrgId: v.id });
  assert.deepEqual(p.drinks[1].before, ['netzbegrünung e.V.']);
  assert.deepEqual(p.drinks[1].after, ['verdigado eG']);
  assert.equal(p.issues.length, 0);
});

test('Duplizieren erzeugt neue IDs und konsistente Verweise', () => {
  const { ev } = demo();
  const copy = D.duplicateEvent(ev, 'Folgemesse');
  assert.notEqual(copy.id, ev.id);
  assert.equal(copy.status, 'draft');
  const orgIds = new Set(copy.organizations.map((o) => o.id));
  for (const o of ev.organizations) assert.ok(!orgIds.has(o.id));
  for (const d of copy.drinks) for (const id of d.sponsorOrgIds) assert.ok(orgIds.has(id));
  for (const o of copy.offers) assert.ok(orgIds.has(o.orgId));
  assert.deepEqual(D.blockingIssues(D.validateEvent(copy)), []);
  assert.deepEqual(D.resolveSponsors(copy, copy.drinks[2]).map((o) => o.name), ['verdigado eG', 'netzbegrünung e.V.']);
});

test('Bestellnummern', () => {
  assert.equal(D.formatOrderNumber('A', 42), 'A-042');
  assert.equal(D.formatOrderNumber('', 7), '007');
  assert.equal(D.formatOrderNumber('A', 1234), 'A-1234');
});

test('Öffentliche Sicht enthält keine Rezepte', () => {
  const view = D.publicEventView(buildDemoEvent());
  assert.ok(view.drinks.length === 3);
  assert.equal(view.drinks[0].recipe, undefined);
  assert.equal(view.drinks[2].sponsorLine, 'Ein Drink von verdigado eG und netzbegrünung e.V.');
});
