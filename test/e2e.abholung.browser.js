'use strict';
// Abholung ohne Monitor: QR-Code „Bestellung am Handy verfolgen“ am iPad und Signalton am Handy.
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
  ev.status = 'open'; ev.settings.mobileOrdering = false; ev.settings.workflow = 'full'; await app.repo.saveEvent(ev);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = await playwright.chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const errors = [];
  const watch = (p, n) => { p.on('pageerror', (e) => errors.push(`${n}: ${e.message}`)); p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load/.test(m.text())) errors.push(`${n}: ${m.text()}`); }); };
  const shot = (p, n) => p.screenshot({ path: path.join(shots, `${n}.png`), fullPage: true });
  try {
    const kiosk = await (await browser.newContext({ viewport: { width: 1180, height: 820 } })).newPage(); watch(kiosk, 'kiosk');
    await kiosk.goto(`${base}/kiosk`);
    await kiosk.click('[data-act="menu"]').catch(() => {});
    await kiosk.click('.drink >> nth=0'); await kiosk.click('text=Diesen Drink wählen');
    await kiosk.fill('#callName', 'Anna');
    await kiosk.click('button:has-text("Drink bestellen")');
    await kiosk.waitForSelector('.track-phone .qr');
    const link = await kiosk.getAttribute('.track-phone', 'data-track');
    assert.match(link, /\/m\?bestellung=[0-9a-f-]{20,}/);
    await shot(kiosk, '93-ipad-verfolgen-qr');
    console.log('✓ iPad: QR-Code „Bestellung am Handy verfolgen“');

    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await phoneCtx.addInitScript(() => {
      window.__tones = 0;
      const C = window.AudioContext || window.webkitAudioContext;
      const orig = C.prototype.createOscillator;
      C.prototype.createOscillator = function () { window.__tones += 1; return orig.call(this); };
    });
    const phone = await phoneCtx.newPage(); watch(phone, 'phone');
    await phone.goto(link.replace(/^https?:\/\/[^/]+/, base));
    await phone.waitForSelector('.status-line');
    assert.ok(!(await phone.url()).includes('bestellung='), 'Schlüssel bleibt nicht in der Adresszeile');
    assert.match(await phone.textContent('.status-line'), /eingegangen/);
    await phone.click('[data-act=sound-on]');
    await phone.waitForSelector('.sound-note >> text=Ton ist an');
    const afterTest = await phone.evaluate(() => window.__tones);
    assert.ok(afterTest >= 3, 'Testton beim Einschalten');
    await shot(phone, '94-handy-verfolgen-ton-an');
    console.log('✓ Handy: iPad-Bestellung verfolgt, Ton eingeschaltet (Handybestellung aus)');

    const bar = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage(); watch(bar, 'bar');
    await bar.goto(`${base}/login?next=/bar`);
    await bar.fill('#password', 'messe-bar-2026'); await bar.click('button:has-text("Anmelden")');
    await bar.waitForURL(/\/bar/);
    await bar.click('button:has-text("Abholbereit") >> nth=0');
    await phone.waitForSelector('.status-ready', { timeout: 15000 });
    await phone.waitForFunction((n) => window.__tones >= n + 6, afterTest, { timeout: 5000 });
    await shot(phone, '95-handy-abholbereit-signal');
    console.log('✓ Handy: abholbereit mit Signalton');

    await phone.reload();
    await phone.waitForSelector('.status-ready');
    await phone.waitForTimeout(800);
    assert.equal(await phone.evaluate(() => window.__tones), 0, 'kein Signal beim Neuladen einer schon fertigen Bestellung');
    console.log('✓ Kein erneutes Signal nach Neuladen');

    const cur = await app.repo.getEvent(ev.id); cur.settings.trackOnPhone = false; await app.repo.saveEvent(cur);
    await kiosk.reload(); await kiosk.click('[data-act="menu"]').catch(() => {});
    await kiosk.click('.drink >> nth=1'); await kiosk.click('text=Diesen Drink wählen'); await kiosk.click('button:has-text("Drink bestellen")');
    await kiosk.waitForSelector('.confirm .number');
    assert.equal(await kiosk.locator('.track-phone').count(), 0);
    console.log('✓ Abschaltbar');

    assert.deepEqual(errors, []);
    console.log('Alle Prüfungen bestanden.');
  } finally {
    await browser.close(); app.closeStreams(); app.server.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
