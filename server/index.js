#!/usr/bin/env node
'use strict';
// Startpunkt: node server/index.js [--port 8080] [--data ./data] [--admin-password …] [--bar-password …] [--seed]
// Alle Einstellungen: server/config.js (Kommandozeile oder Umgebungsvariablen).

const { createApp } = require('./app');
const { loadConfig } = require('./config');

(async () => {
  let config;
  let app;
  try {
    config = loadConfig();
    app = await createApp({ config });
  } catch (err) {
    console.error(`Start abgebrochen: ${err.message}`);
    process.exit(1);
  }

  if (process.argv.includes('--seed') && (await app.repo.listEvents()).length === 0) {
    const { seedDemoEvent } = require('./seed');
    await seedDemoEvent(app.repo);
    console.log('Beispielveranstaltung „Messestand verdigado eG & netzbegrünung e.V.“ angelegt.');
  }

  app.server.listen(config.port, config.host, () => {
    const net = app.networkInfo();
    const urls = net.addresses.length ? net.addresses.map((a) => a.url) : [`http://localhost:${config.port}`];
    console.log('');
    console.log('Cocktailbestellung läuft.');
    console.log(`Daten: ${config.dataDir}`);
    if (config.publicHosts.length) console.log(`Öffentliche Hostnamen (nur Gästeseiten): ${config.publicHosts.join(', ')}`);
    if (config.trustProxy.enabled) console.log(`Vertrauenswürdiger Proxy: ${config.trustProxy.any ? 'jeder direkte Absender' : config.trustProxy.list.join(', ')}`);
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
})();
