#!/usr/bin/env node
'use strict';
// Startpunkt: node server/index.js [--port 8080] [--data ./data] [--admin-password …] [--bar-password …] [--seed]

const path = require('node:path');
const { createApp } = require('./app');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) return process.argv[i + 1];
  return fallback;
}

const port = Number(arg('port', process.env.PORT || 8080));
const host = arg('host', process.env.HOST || '0.0.0.0');
const dataDir = path.resolve(arg('data', process.env.DATA_DIR || path.join(__dirname, '..', 'data')));
const adminPassword = arg('admin-password', process.env.ADMIN_PASSWORD);
const barPassword = arg('bar-password', process.env.BAR_PASSWORD);

let app;
try {
  app = createApp({ dataDir, port, adminPassword, barPassword });
} catch (err) {
  console.error(`Start abgebrochen: ${err.message}`);
  process.exit(1);
}

if (process.argv.includes('--seed') && app.store.data.events.length === 0) {
  const { seedDemoEvent } = require('./seed');
  seedDemoEvent(app.store);
  console.log('Beispielveranstaltung „Messestand verdigado eG & netzbegrünung e.V.“ angelegt.');
}

app.server.listen(port, host, () => {
  const net = app.networkInfo();
  const urls = net.addresses.length ? net.addresses.map((a) => a.url) : [`http://localhost:${port}`];
  console.log('');
  console.log('Cocktailbestellung läuft.');
  console.log(`Daten: ${dataDir}`);
  console.log('Bar und Administration sind mit Passwörtern geschützt. Vergessen? Neu setzen mit --admin-password … bzw. --bar-password …');
  console.log('');
  for (const u of urls) {
    console.log(`  Übersicht      ${u}/`);
    console.log(`  Gäste-iPad     ${u}/kiosk`);
    console.log(`  Gästehandy     ${u}/m`);
    console.log(`  Bar & Ausgabe  ${u}/bar`);
    console.log(`  Abholmonitor   ${u}/monitor`);
    console.log(`  Administration ${u}/admin`);
    console.log('');
  }
});

function shutdown() {
  console.log('Beende Server …');
  app.closeStreams();
  app.server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
