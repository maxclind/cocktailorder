#!/usr/bin/env node
'use strict';
// Startpunkt: node server/index.js [--port 8080] [--data ./data] [--admin-password …] [--bar-password …] [--seed]
//             node server/index.js --nur-passwoerter [--seed]   setzt ADMIN_PASSWORD/BAR_PASSWORD (und legt ggf. die Beispielveranstaltung an), beendet sich dann
// Alle Einstellungen: server/config.js (Kommandozeile oder Umgebungsvariablen).

const { createApp } = require('./app');
const { loadConfig } = require('./config');
const sperre = require('../vertrag/sperre');

(async () => {
  let config;
  let app;
  try {
    // Planung und Veranstaltungsserver laufen nie gleichzeitig (vertrag/sperre.js).
    // --nur-passwoerter startet keinen Server (z. B. Einrichtung auf dem Raspberry Pi) und braucht die Sperre nicht.
    if (!process.argv.includes('--nur-passwoerter')) await sperre.belegen('Der Veranstaltungsserver');
    config = loadConfig();
    // Ausfallsicherung: Dieser Server läuft im Verbund mit Ersatz und Schiedsrichter (docs/FAILOVER.md)
    if (config.failover.an && !process.argv.includes('--nur-passwoerter')) {
      const { starteKnoten } = require('./failover/knoten');
      const knoten = starteKnoten(config);
      for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', ...(process.platform === 'win32' ? ['SIGBREAK'] : [])]) process.on(sig, knoten.beenden);
      return;
    }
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

  // Nur Passwörter speichern (aus ADMIN_PASSWORD / BAR_PASSWORD) und beenden, ohne Server zu starten.
  if (process.argv.includes('--nur-passwoerter')) {
    if (!config.adminPassword || !config.barPassword) {
      console.error('Bitte ADMIN_PASSWORD und BAR_PASSWORD setzen.');
      process.exit(1);
    }
    console.log('Passwörter gespeichert.');
    app.closeStreams();
    app.server.emit('close');
    process.exit(0);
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

  let stopping = false;
  function shutdown() {
    if (stopping) return;
    stopping = true;
    console.log('Beende Server …');
    // Daten sofort vollständig in die Hauptdatei schreiben, bevor das Fenster verschwindet
    if (app.repo.checkpoint) app.repo.checkpoint();
    app.closeStreams();
    app.server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  }
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  // Windows: Fenster schließen (SIGHUP) bzw. Strg+Pause (SIGBREAK)
  process.on('SIGHUP', shutdown);
  if (process.platform === 'win32') process.on('SIGBREAK', shutdown);
})();
