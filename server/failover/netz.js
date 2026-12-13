'use strict';
// Kleine HTTP-Hilfen für die Ausfallsicherung (ohne Abhängigkeiten)
const http = require('node:http');
const crypto = require('node:crypto');

const HEADER = 'x-failover-schluessel';

// JSON-Anfrage mit Zeitlimit. Liefert { status, data } oder wirft bei Netzfehler/Zeitüberschreitung.
function anfrage(url, { method = 'GET', body, timeoutMs = 2000, schluessel = '' } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = http.request({
      host: u.hostname, port: u.port || 80, path: u.pathname + u.search, method,
      headers: { Accept: 'application/json', ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {}), ...(schluessel ? { [HEADER]: schluessel } : {}) },
      timeout: timeoutMs,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let data = null;
        try { data = text ? JSON.parse(text) : null; } catch { data = null; }
        resolve({ status: res.statusCode, data, headers: res.headers });
      });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('Zeitüberschreitung')));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function schluesselOk(req, schluessel) {
  const given = Buffer.from(String(req.headers[HEADER] || ''));
  const want = Buffer.from(String(schluessel || ''));
  return want.length > 0 && given.length === want.length && crypto.timingSafeEqual(given, want);
}

function leseJson(req, max = 64 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    req.on('data', (c) => { n += c.length; if (n > max) { req.destroy(); reject(new Error('zu groß')); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (err) { reject(err); } });
    req.on('error', reject);
  });
}

function sende(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

module.exports = { anfrage, schluesselOk, leseJson, sende, HEADER };
