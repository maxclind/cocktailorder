'use strict';
// Zweite Sicherungskopie auf einem anderen Datenträger (z. B. USB-Stick), Einstellung BACKUP_DIR2.
// Jede Sicherungskopie aus data/backups/ wird zusätzlich dorthin kopiert. Fällt der Rechner aus,
// steckt man den Stick in das Ersatzgerät. Fehlt der Stick, läuft der Betrieb normal weiter und
// der Fehler steht einmal im Serverfenster (und in /api/health).

const fs = require('node:fs');
const path = require('node:path');

function createZweitkopie(dir, { keep = 60, log = console.error } = {}) {
  const status = { aktiv: !!dir, ok: null, at: null, fehler: '' };
  function kopieren(file) {
    if (!dir) return true;
    const name = path.basename(file);
    try {
      fs.mkdirSync(dir, { recursive: true });
      // erst unter anderem Namen schreiben, dann umbenennen: nie eine halbe Kopie unter dem echten Namen
      const tmp = path.join(dir, `${name}.teil`);
      fs.copyFileSync(file, tmp);
      fs.renameSync(tmp, path.join(dir, name));
      const files = fs.readdirSync(dir).filter((f) => /^db-\d.*\.(sqlite|json)$/.test(f)).sort();
      for (const f of files.slice(0, Math.max(0, files.length - keep))) fs.unlinkSync(path.join(dir, f));
      if (status.ok === false) log(`Zweite Sicherungskopie geht wieder: ${dir}`);
      Object.assign(status, { ok: true, at: new Date().toISOString(), fehler: '' });
      return true;
    } catch (err) {
      if (status.ok !== false) log(`Zweite Sicherungskopie nach ${dir} fehlgeschlagen (Stick gesteckt?): ${err.message}`);
      Object.assign(status, { ok: false, fehler: err.message });
      return false;
    }
  }
  return { dir, status, kopieren };
}

module.exports = { createZweitkopie };
