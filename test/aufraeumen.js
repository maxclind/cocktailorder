'use strict';
// Löscht den Testordner. Unter Windows geht das erst, wenn die Datenbank darin geschlossen ist (EPERM);
// dann ein zweiter Versuch beim Ende des Testprozesses. Unter Linux und macOS gilt jeder Fehler.
const fs = require('node:fs');

const offen = new Set();
const loesche = (dir) => fs.rmSync(dir, { recursive: true, force: true });

module.exports = function aufraeumen(dir) {
  try { loesche(dir); } catch (err) {
    if (process.platform !== 'win32' || !['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(err.code)) throw err;
    if (!offen.size) process.once('exit', () => { for (const d of offen) { try { loesche(d); } catch { /* bleibt im Temp-Ordner */ } } });
    offen.add(dir);
  }
};
