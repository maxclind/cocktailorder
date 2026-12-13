'use strict';
// Für test/waechter.test.js: kleiner Server, der /api/health beantwortet und sich auf Wunsch aufhängt
// (/haengen: Endlosschleife) oder abstürzt (/absturz).
const http = require('node:http');
const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
http.createServer((req, res) => {
  if (req.url === '/haengen') { res.end('ok'); setTimeout(() => { for (;;) { /* hängt */ } }, 10); return; }
  if (req.url === '/absturz') { res.end('ok'); setTimeout(() => { throw new Error('Absturz zum Testen'); }, 10); return; }
  if (req.url === '/api/health') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: true, pid: process.pid })); return; }
  res.writeHead(404); res.end();
}).listen(port, '127.0.0.1', () => console.log(`Testserver läuft ${process.pid}`));
process.on('SIGTERM', () => process.exit(0));
