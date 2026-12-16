'use strict';
// Internetbestellung über WireGuard + Caddy (docs/INTERNET.md).
// Kein echtes Caddy im Test: Ein kleiner Node-Proxy liest die Pfadliste aus deploy/caddy/Caddyfile
// und verhält sich wie Caddy (nur Gäste-Pfade, Host bleibt, X-Forwarded-For/-Proto dazu).
// Der Proxy verbindet sich von 127.0.0.2 aus, das spielt die Tunnel-Adresse des vServers.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createApp } = require('../server/app');
const { loadConfig } = require('../server/config');
const aufraeumen = require('./aufraeumen');

const ROOT = path.join(__dirname, '..');
const CADDYFILE = fs.readFileSync(path.join(ROOT, 'deploy/caddy/Caddyfile'), 'utf8');
const TUNNEL_PEER = '127.0.0.2';
const PUBLIC_HOST = 'drinks.example.org';

function caddyGuestMatcher() {
  const block = CADDYFILE.match(/@gast\s*\{([^}]*)\}/);
  assert.ok(block, '@gast-Block im Caddyfile');
  const pathLine = block[1].match(/^\s*path\s+(.+)$/m);
  const methodLine = block[1].match(/^\s*method\s+(.+)$/m);
  const paths = pathLine[1].trim().split(/\s+/);
  const methods = methodLine[1].trim().split(/\s+/);
  // Caddy: "/x" exakt, "/x/*" Präfix, "*" in der Mitte nur innerhalb eines Pfadabschnitts
  const res = paths.map((p) => new RegExp(`^${p.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join(p.endsWith('*') ? '.*' : '[^/]*')}$`
    .replace(/\[\^\/\]\*\$$/, '.*$')));
  const fn = (method, pathname) => methods.includes(method) && res.some((r) => r.test(pathname));
  fn.paths = paths;
  return fn;
}

function startProxy(appPort, allowed) {
  const proxy = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://x').pathname;
    if (pathname === '/') { res.writeHead(302, { Location: '/m' }); return res.end(); }
    if (!allowed(req.method, pathname)) { res.writeHead(404); return res.end('Nicht gefunden'); }
    const up = http.request({
      host: '127.0.0.1', port: appPort, localAddress: TUNNEL_PEER, method: req.method, path: req.url,
      headers: { ...req.headers, host: PUBLIC_HOST, 'x-forwarded-for': req.headers['x-test-client-ip'] || '198.51.100.1', 'x-forwarded-proto': 'https', 'x-forwarded-host': PUBLIC_HOST },
    }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', () => { res.writeHead(503); res.end('Stand offline'); });
    req.pipe(up);
  });
  return new Promise((r) => proxy.listen(0, '127.0.0.1', () => r(proxy)));
}

// Direkt zur App, als käme die Anfrage durch den Tunnel (falls Caddy falsch eingestellt wäre)
function viaTunnel(port, method, url, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, localAddress: TUNNEL_PEER, method, path: url, headers }, (res) => {
      let body = ''; res.on('data', (c) => { body += c; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject); req.end();
  });
}

function client(base) {
  let cookie = '';
  return async function call(method, url, body, headers = {}) {
    const res = await fetch(base + url, {
      method, redirect: 'manual',
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const type = res.headers.get('content-type') || '';
    const data = type.includes('json') ? await res.json() : (type.includes('event-stream') ? null : await res.text());
    return { status: res.status, data, headers: res.headers, cookie };
  };
}

test('Caddyfile lässt alle Gäste-Schnittstellen durch und keine Team-Schnittstelle', () => {
  const allowed = caddyGuestMatcher();
  const guestSrc = fs.readFileSync(path.join(ROOT, 'public/js/guest.js'), 'utf8');
  const used = new Set([...guestSrc.matchAll(/['`](\/api\/[a-z0-9/.-]+)/gi)].map((m) => m[1].replace(/\/$/, '/x')));
  // Gemeinsame Helfer aus common.js, die die Gästeseite nutzt
  for (const p of ['/api/stream', '/api/health', '/api/session', '/api/qr.svg']) used.add(p);
  assert.ok(used.size >= 8, [...used].join(' '));
  for (const p of used) assert.ok(allowed('GET', p) || allowed('POST', p), `Gäste-Pfad fehlt im Caddyfile: ${p}`);
  for (const p of ['/m', '/e/messe-2027/m', '/js/guest.js', '/css/app.css', '/media/logo.png', '/go/off_1', '/go/spende/don_1']) assert.ok(allowed('GET', p), p);
  for (const p of ['/bar', '/admin', '/login', '/monitor', '/poster', '/hilfe', '/kiosk', '/e/x/bar', '/e/x/kiosk', '/e/x/y/m', '/api/login', '/api/logout', '/api/admin/events', '/api/bar/state', '/api/monitor', '/mx']) {
    assert.ok(!allowed('GET', p) && !allowed('POST', p), `darf nicht durch: ${p}`);
  }
  assert.ok(!allowed('DELETE', '/api/guest/orders') && !allowed('PUT', '/api/guest/orders'));
  // Beispielkonfigurationen: Tunnel nur zwischen den beiden Adressen, kein Vollrouting, kein DNS
  const stand = fs.readFileSync(path.join(ROOT, 'deploy/wireguard/wg0-stand.conf'), 'utf8');
  const server = fs.readFileSync(path.join(ROOT, 'deploy/wireguard/wg0-vserver.conf'), 'utf8');
  assert.match(stand, /^AllowedIPs = 10\.77\.0\.1\/32$/m);
  assert.match(stand, /^PersistentKeepalive = 25$/m);
  assert.doesNotMatch(stand, /^DNS\s*=/m);
  assert.doesNotMatch(stand, /0\.0\.0\.0\/0/);
  assert.match(server, /^AllowedIPs = 10\.77\.0\.2\/32$/m);
  assert.doesNotMatch(server, /PostUp|MASQUERADE|ip_forward/);
  assert.match(CADDYFILE, /reverse_proxy 10\.77\.0\.2:8080/);
});

test('Handybestellung über Tunnel und Proxy, Team-Zugang nur lokal', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-'));
  const config = loadConfig({ argv: [], env: { PUBLIC_BASE_URL: `https://${PUBLIC_HOST}`, TRUST_PROXY: TUNNEL_PEER, PUBLIC_PEERS: TUNNEL_PEER }, overrides: { data: dir, port: 0 } });
  assert.deepEqual(config.publicPeers, [TUNNEL_PEER]);
  config.adminPassword = 'admin-geheim-1';
  config.barPassword = 'bar-geheim-22';
  const app = await createApp({ config, log: () => {} });
  const ev = await require('../server/seed').seedDemoEvent(app.repo);
  ev.status = 'open'; ev.settings.mobileOrdering = true;
  await app.repo.saveEvent(ev);
  await app.repo.setActiveEventId?.(ev.id);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const appPort = app.server.address().port;
  const proxy = await startProxy(appPort, caddyGuestMatcher());
  const local = `http://127.0.0.1:${appPort}`;
  const pub = `http://127.0.0.1:${proxy.address().port}`;
  t.after(() => { app.closeStreams(); app.server.close(); proxy.close(); aufraeumen(dir); });

  // Lokal am Stand: alles wie gewohnt
  const staff = client(local);
  assert.equal((await staff('POST', '/api/login', { password: 'admin-geheim-1' })).status, 200);
  assert.equal((await staff('GET', '/api/admin/events')).status, 200);
  assert.equal((await staff('GET', '/bar')).status, 200);

  // Übers Internet: Gästeseite und Bestellung gehen
  const phone = client(pub);
  assert.equal((await phone('GET', '/')).headers.get('location'), '/m');
  let r = await phone('GET', '/m');
  assert.equal(r.status, 200);
  assert.match(r.data, /guest\.js/);
  assert.equal((await phone('GET', '/js/guest.js')).status, 200);
  assert.equal((await phone('GET', '/css/app.css')).status, 200);
  assert.equal((await phone('GET', `/e/${ev.slug}/m`)).status, 200);
  r = await phone('GET', '/api/session');
  assert.equal(r.data.publicHost, true);
  assert.equal(r.data.staff, false);
  r = await phone('GET', '/api/guest/event');
  assert.equal(r.status, 200);
  assert.equal(r.data.event.id, ev.id);
  const drink = r.data.event.drinks[0];
  r = await phone('POST', '/api/guest/orders', { eventId: ev.id, itemId: drink.id, idempotencyKey: 'net-1', channel: 'mobile', clientId: 'handy-1' }, { 'X-Test-Client-Ip': '203.0.113.50' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.order.channel, 'mobile');
  assert.equal((await phone('GET', `/api/guest/orders/by-key/net-1?event=${ev.id}`)).status, 200);
  // Live-Updates kommen durch
  const ac = new AbortController();
  const sse = await fetch(`${pub}/api/stream`, { signal: ac.signal });
  assert.equal(sse.status, 200);
  assert.match(sse.headers.get('content-type'), /event-stream/);
  const reader = sse.body.getReader();
  const first = new TextDecoder().decode((await reader.read()).value);
  assert.match(first, /event: hello/);
  ac.abort();
  // Bar sieht die Handybestellung
  assert.ok((await staff('GET', '/api/bar/state')).data.orders.some((o) => o.channel === 'mobile'));

  // Team-Bereiche sind über den Proxy gar nicht erreichbar, auch nicht mit Team-Cookie
  const withCookie = { Cookie: (await staff('POST', '/api/login', { password: 'admin-geheim-1' })).cookie };
  for (const p of ['/bar', '/admin', '/login', '/monitor', '/kiosk', '/api/admin/events', '/api/bar/state', `/e/${ev.slug}/bar`]) {
    assert.equal((await phone('GET', p, undefined, withCookie)).status, 404, p);
  }
  assert.equal((await phone('POST', '/api/login', { password: 'admin-geheim-1' })).status, 404);

  // Zweite Sperre in der App: Selbst wenn Caddy alles durchließe, gibt es über den Tunnel keinen
  // Team-Zugang, egal welcher Host-Header mitkommt.
  for (const host of [PUBLIC_HOST, 'localhost:8080', '10.77.0.2:8080']) {
    assert.equal((await viaTunnel(appPort, 'GET', '/api/admin/events', { host, ...withCookie })).status, 404, host);
    assert.equal((await viaTunnel(appPort, 'GET', '/api/bar/state', { host, ...withCookie })).status, 404, host);
    assert.equal((await viaTunnel(appPort, 'GET', '/admin', { host, ...withCookie })).headers.location, '/m', host);
    assert.equal((await viaTunnel(appPort, 'GET', '/bar', { host })).headers.location, '/m', host);
    assert.equal((await viaTunnel(appPort, 'GET', '/js/../api/admin/events', { host, ...withCookie })).status, 404, host);
    assert.equal((await viaTunnel(appPort, 'POST', '/api/login', { host })).status, 404, host);
  }

  // Stand offline: Proxy liefert 503 statt zu hängen
  const deadProxy = await startProxy(1, caddyGuestMatcher());
  t.after(() => deadProxy.close());
  assert.equal((await fetch(`http://127.0.0.1:${deadProxy.address().port}/m`)).status, 503);
});
