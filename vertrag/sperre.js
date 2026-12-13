'use strict';
// Betriebsregel (Max 2026-12-13): Planung und Veranstaltungsserver laufen nie gleichzeitig auf einem Rechner.
// Beide Startpunkte belegen vor allem anderen denselben lokalen Port. Das Betriebssystem gibt ihn beim
// Beenden oder Absturz des Prozesses von selbst frei; eine Datei oder ein Aufruf des anderen Programms
// ist nicht nötig. Port änderbar mit der Umgebungsvariable SPERRE_PORT (beide Programme gleich setzen).

const net = require('node:net');

const STANDARD_PORT = 47613;

function sperrPort(env = process.env) {
  const p = Number(env.SPERRE_PORT);
  return Number.isInteger(p) && p > 0 && p < 65536 ? p : STANDARD_PORT;
}

// Belegt die Sperre für die Laufzeit dieses Prozesses. wer = Name dieses Programms.
// Wirft einen Fehler mit verständlicher Meldung, wenn das andere Programm läuft.
function belegen(wer, { port = sperrPort() } = {}) {
  return new Promise((resolve, reject) => {
    const srv = net.createServer((sock) => { sock.end(`${wer}\n`); });
    srv.once('error', (err) => {
      if (err.code !== 'EADDRINUSE') { reject(err); return; }
      // Wer hält die Sperre? (nur für die Meldung)
      const c = net.connect(port, '127.0.0.1');
      let name = '';
      c.setTimeout(1000, () => c.destroy());
      c.on('data', (d) => { name += d.toString(); });
      c.on('close', () => {
        const other = name.trim() || 'ein anderes Programm';
        const e = new Error(`${other} läuft auf diesem Rechner. Planung und Veranstaltungsserver dürfen nicht gleichzeitig laufen. Bitte das andere Programm zuerst beenden.`);
        e.code = 'SPERRE_BELEGT';
        e.holder = other;
        reject(e);
      });
      c.on('error', () => {});
    });
    srv.listen(port, '127.0.0.1', () => { srv.unref(); resolve(srv); });
  });
}

module.exports = { STANDARD_PORT, sperrPort, belegen };
