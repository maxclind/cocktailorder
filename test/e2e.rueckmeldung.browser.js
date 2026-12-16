'use strict';
// Browsertest: Rückmelde-Knopf einschalten, an der Bar und am Gästehandy eine Notiz senden, in der Administration sehen.
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.join(__dirname, '..');
const { createApp } = require(root + '/server/app');
const { seedDemoEvent } = require(root + '/server/seed');
let playwright;
try { playwright = require('playwright'); } catch { playwright = require(process.env.PLAYWRIGHT_PATH || 'playwright'); }
(async () => {
  const shots = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'cb-shots')); fs.mkdirSync(shots, { recursive: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-d-'));
  const app = await createApp({ dataDir: dir, port: 0, adminPassword: 'messe-admin-2026', barPassword: 'messe-bar-2026', log: () => {} });
  const ev = await seedDemoEvent(app.repo);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  ev.status = 'open'; await app.repo.saveEvent(ev);
  const browser = await playwright.chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const errors = [];
  const watch = (p, n) => { p.on('pageerror', (e) => errors.push(`${n}: ${e.message}`)); p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load|409/.test(m.text())) errors.push(`${n}: ${m.text()}`); }); };
  const shot = (p, n) => p.screenshot({ path: path.join(shots, `${n}.png`) });
  try {
    const staffCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const admin = await staffCtx.newPage(); watch(admin, 'admin');
    await admin.goto(`${base}/login?next=/admin`);
    await admin.fill('#password', 'messe-admin-2026'); await admin.click('button:has-text("Anmelden")');
    await admin.waitForURL(/\/admin/);
    assert.equal(await admin.locator('.fb-tab').count(), 0, 'Standard aus');
    await admin.click('nav >> text=Grunddaten'); await admin.check('[data-bind="settings.features.feedback"]');
    await admin.click('#save'); await admin.waitForSelector('#toasts >> text=Gespeichert');
    await admin.waitForSelector('.fb-tab');
    await admin.waitForSelector('nav >> text=Rückmeldungen');

    // Bar: Reiter Ausgabe, dann Rückmeldung
    const bar = await staffCtx.newPage(); watch(bar, 'bar');
    await bar.goto(`${base}/bar?view=pickup`);
    await bar.waitForSelector('.fb-tab');
    await bar.click('.fb-tab');
    await bar.waitForSelector('.fb-panel textarea:focus');
    await bar.fill('.fb-panel textarea', 'Die Ausgabe-Ansicht braucht größere Nummern.');
    await shot(bar, '160-rueckmeldung-bar');
    await bar.click('.fb-panel >> text=Senden');
    await bar.waitForSelector('#toasts >> text=Rückmeldung gespeichert');

    // Gästehandy: Drink antippen, dann Rückmeldung
    const phoneCtx = await browser.newContext({ ...playwright.devices['iPhone 13'] });
    const phone = await phoneCtx.newPage(); watch(phone, 'handy');
    await phone.goto(`${base}/m`);
    await phone.waitForSelector('.fb-tab');
    await shot(phone, '161-handy-lasche');
    await phone.click('.fb-tab');
    await phone.fill('.fb-panel textarea', 'Text auf der Karte zu klein.');
    await shot(phone, '162-handy-rueckmeldung');
    await phone.click('.fb-panel >> text=Senden');
    await phone.waitForSelector('#toasts >> text=Rückmeldung gespeichert');

    await admin.click('nav >> text=Rückmeldungen');
    await admin.waitForSelector('text=Die Ausgabe-Ansicht braucht größere Nummern.');
    await admin.waitForSelector('text=Text auf der Karte zu klein.');
    await shot(admin, '163-admin-rueckmeldungen');
    const items = (await app.repo.listFeedback());
    const b = items.find((f) => f.text.startsWith('Die Ausgabe'));
    assert.equal(b.context.page, 'Bar');
    assert.equal(b.role, 'admin');
    console.log('Stelle Bar:', JSON.stringify(b.context));
    console.log('Stelle Handy:', JSON.stringify(items.find((f) => f !== b).context));
    await admin.click('[data-fbdone]');
    await admin.waitForSelector('text=1 offen, 1 erledigt');
    assert.ok(fs.readFileSync(path.join(dir, 'rueckmeldungen.md'), 'utf8').includes('Text auf der Karte zu klein.'));
    assert.deepEqual(errors, []);
    console.log('OK Rückmelde-Knopf');
  } finally {
    await browser.close(); app.closeStreams(); app.server.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
