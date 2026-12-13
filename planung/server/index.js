#!/usr/bin/env node
'use strict';
// Startpunkt der Planung: node planung/server/index.js [--port 8090] [--data ./data/planung]
// Läuft nur auf diesem Rechner (http://127.0.0.1:8090) und nie gleichzeitig mit dem Veranstaltungsserver.

const path = require('node:path');
const sperre = require('../../vertrag/sperre');
const { createPlanungApp } = require('./app');

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const port = Number(arg('--port') || process.env.PLANUNG_PORT || 8090);
const dataDir = path.resolve(arg('--data') || process.env.PLANUNG_DATA || path.join(__dirname, '..', '..', 'data', 'planung'));

(async () => {
  try {
    await sperre.belegen('Die Planung');
  } catch (err) {
    console.error(`Planung nicht gestartet: ${err.message}`);
    process.exit(1);
  }
  let app;
  try { app = createPlanungApp({ dataDir }); } catch (err) {
    console.error(`Planung nicht gestartet: ${err.message}`);
    process.exit(1);
  }
  app.server.listen(port, '127.0.0.1', () => {
    console.log('');
    console.log('Planung läuft (nur auf diesem Rechner).');
    console.log(`Daten: ${app.store.file}`);
    console.log(`Öffnen: http://127.0.0.1:${port}/`);
    console.log('Der Veranstaltungsserver startet erst, wenn dieses Fenster geschlossen ist.');
    console.log('');
  });
  let stopping = false;
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    app.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('SIGHUP', shutdown);
  if (process.platform === 'win32') process.on('SIGBREAK', shutdown);
})();
