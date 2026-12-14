'use strict';
// Für Tests: Nachgebaute SumUp-API (nur die genutzten Endpunkte)
const http = require('node:http');

function fakeSumUp() {
  const st = { readers: [], checkouts: [], tx: new Map(), offline: false, calls: [], terminated: 0, refunds: [], refundFail: false, refundDrop: false, history: [], checkoutDrop: false };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const send = (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(data === undefined ? '' : JSON.stringify(data)); };
      st.calls.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: body ? JSON.parse(body) : null });
      if (req.headers.authorization !== 'Bearer sup_sk_test') return send(401, { error_code: 'UNAUTHORIZED', message: 'bad key' });
      const u = new URL(req.url, 'http://x');
      let m;
      if (req.method === 'POST' && (m = u.pathname.match(/^\/v0\.1\/merchants\/(\w+)\/readers$/))) {
        const b = JSON.parse(body);
        if (b.pairing_code !== 'ABC123') return send(422, { errors: { type: 'INVALID_PAIRING_CODE', detail: 'invalid' } });
        const r = { id: `rdr_${st.readers.length + 1}`, name: b.name, status: 'paired' };
        st.readers.push(r);
        return send(201, r);
      }
      if (req.method === 'GET' && /^\/v0\.1\/merchants\/\w+\/readers$/.test(u.pathname)) return send(200, { items: st.readers });
      if (req.method === 'GET' && /\/readers\/[\w-]+\/status$/.test(u.pathname)) return send(200, { data: { status: st.offline ? 'OFFLINE' : 'ONLINE', state: 'IDLE', battery_level: 80 } });
      if (req.method === 'POST' && (m = u.pathname.match(/\/readers\/([\w-]+)\/checkout$/))) {
        if (st.offline) return send(422, { errors: { type: 'READER_OFFLINE', detail: 'offline' } });
        const id = `ctx_${st.checkouts.length + 1}`;
        st.checkouts.push({ id, reader: m[1], body: JSON.parse(body) });
        // Terminal zeigt die Zahlung, aber die Antwort geht verloren (Ausfall mitten im Aufruf)
        if (st.checkoutDrop) { req.socket.destroy(); return undefined; }
        return send(201, { data: { client_transaction_id: id } });
      }
      if (req.method === 'POST' && (m = u.pathname.match(/^\/v0\.1\/me\/refund\/([\w-]+)$/))) {
        // Verbindung bricht ab, nachdem SumUp die Erstattung angenommen hat (unklarer Ausgang)
        if (st.refundDrop) { st.refunds.push({ transactionId: m[1], amount: JSON.parse(body || '{}').amount, dropped: true }); req.socket.destroy(); return undefined; }
        if (st.refundFail) return send(403, { error_code: 'FORBIDDEN', message: 'refund not allowed' });
        st.refunds.push({ transactionId: m[1], amount: JSON.parse(body || '{}').amount });
        return send(204);
      }
      if (req.method === 'POST' && /\/readers\/[\w-]+\/terminate$/.test(u.pathname)) { st.terminated++; return send(202); }
      if (req.method === 'GET' && /^\/v2\.1\/merchants\/[^/]+\/transactions\/history$/.test(u.pathname)) {
        const seit = Date.parse(u.searchParams.get('oldest_time') || 0);
        return send(200, { items: st.history.filter((t) => Date.parse(t.timestamp) >= seit) });
      }
      if (req.method === 'GET' && /^\/v2\.1\/merchants\/\w+\/transactions$/.test(u.pathname) && u.searchParams.get('id')) {
        // Abfrage über die Transaktions-ID: mit Ereignissen, darunter die Erstattungen (auch abgebrochene Antworten)
        const id = u.searchParams.get('id');
        if (st.txLookupFail) return send(503, { error_code: 'SERVICE_UNAVAILABLE' });
        const t = [...st.tx.values()].find((x) => x.id === id) || { id, status: 'SUCCESSFUL' };
        const events = [...(st.extraRefunds || []), ...st.refunds].filter((r) => r.transactionId === id && !r.lost)
          .map((r, i) => ({ id: i + 1, type: 'REFUND', status: 'SUCCESSFUL', amount: r.amount }));
        return send(200, st.txNoEvents ? { ...t } : { ...t, events });
      }
      if (req.method === 'GET' && /^\/v2\.1\/merchants\/\w+\/transactions$/.test(u.pathname)) {
        const t = st.tx.get(u.searchParams.get('client_transaction_id'));
        return t ? send(200, { ...t, client_transaction_id: u.searchParams.get('client_transaction_id') }) : send(404, { error_code: 'NOT_FOUND' });
      }
      send(404, { error_code: 'NOT_FOUND' });
    });
  });
  return { st, server };
}

module.exports = { fakeSumUp };
