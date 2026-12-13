'use strict';
// Ausfallsicherung: ein Server (Name a oder b) im Verbund mit dem anderen Server und dem Schiedsrichter.
// Wird von server/index.js gestartet, wenn FAILOVER=an gesetzt ist. Ablauf und Regeln: docs/FAILOVER.md.
//
// Rollen:
// - bereit: hält eine Kopie der Datenbank, wendet jede Änderung des aktiven Servers sofort an und bestätigt
//   sie. Beantwortet keine Bestellungen. Hört er länger als Frist + Spanne nichts vom aktiven Server, fragt er
//   den Schiedsrichter nach dem Buchungsrecht und übernimmt, wenn er es bekommt.
// - aktiv: der normale Server (createApp). Jede Änderung geht vor der Antwort an das Gerät zum Ersatz.
//   Antwortet der Ersatz nicht rechtzeitig, meldet der aktive Server das dem Schiedsrichter und macht allein
//   weiter. Kann er weder den Schiedsrichter noch den Ersatz erreichen, hört er auf (Prozess endet, der
//   Wächter startet ihn als „bereit“ neu). So bucht nie mehr als ein Server.
//
// Die Fachlogik (Bestellungen, Bar, Pfand) weiß von all dem nichts.

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { execSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const { sqliteAvailable } = require('../sqlite-repository'); // lädt node:sqlite ohne Warnhinweis
const { anfrage, schluesselOk, leseJson, sende, HEADER } = require('./netz');

function starteKnoten(config, { log = console.log, args = process.argv.slice(2) } = {}) {
  if (!sqliteAvailable()) throw new Error('Die Ausfallsicherung braucht SQLite (Node.js 22.13 oder neuer).');
  if (config.storage === 'json') throw new Error('Die Ausfallsicherung braucht STORAGE=auto oder sqlite.');
  const sqlite = require('node:sqlite');
  const F = config.failover;
  const L = F.fristMs;
  const SPANNE = Math.round(L / 3);
  const TAKT = Math.max(200, Math.round(L / 6));
  const ACK_MS = Math.min(1000, TAKT);
  const jetzt = () => performance.now();
  const dbFile = path.join(config.dataDir, 'db.sqlite');
  const backupDir = path.join(config.dataDir, 'backups');
  const mediaDir = path.join(config.dataDir, 'media');
  fs.mkdirSync(backupDir, { recursive: true });
  fs.mkdirSync(mediaDir, { recursive: true });
  const melde = (t) => log(`[Ausfallsicherung ${F.name}] ${t}`);
  const anSr = (p, body) => anfrage(F.schiedsrichter + p, { method: body ? 'POST' : 'GET', body, schluessel: F.schluessel, timeoutMs: ACK_MS * 2 });
  const anPartner = (p, body, timeoutMs = ACK_MS) => anfrage(F.partner + p, { method: body ? 'POST' : 'GET', body, schluessel: F.schluessel, timeoutMs });

  let rolle = 'bereit';
  let zuletztSr = 0; // letzte erfolgreiche Antwort des Schiedsrichters (Anzeige)
  let uebernommenUm = null;
  const timers = [];
  const alle = (ms, fn) => { const t = setInterval(() => { Promise.resolve().then(fn).catch((err) => melde(`Fehler: ${err.message}`)); }, ms); timers.push(t); return t; };

  function adresse(an) {
    const cmd = an ? F.adresseAn : F.adresseAus;
    if (!cmd) return;
    try {
      execSync(cmd, { stdio: 'inherit', timeout: 10000 });
      melde(an ? 'Gemeinsame Adresse übernommen.' : 'Gemeinsame Adresse abgegeben.');
    } catch (err) {
      melde(`Befehl für die gemeinsame Adresse fehlgeschlagen: ${err.message}`);
    }
  }

  // Aufhören, sofort und ohne weitere Schreibzugriffe. Der Wächter startet den Prozess als „bereit“ neu.
  function aufhoeren(grund) {
    if (rolle === 'aus') return;
    rolle = 'aus';
    melde(`Höre auf zu buchen: ${grund}`);
    adresse(false);
    process.exit(75);
  }

  // ------------------------------------------------------------------ Rolle „bereit“
  let db = null;
  let folgeEpoch = 0;
  let zuletztGehoert = jetzt(); // auch der Start zählt: erst nach Frist + Spanne ohne Nachricht übernehmen
  let abgleichNoetig = true;
  let abgleichLaeuft = false;
  let bereitServer = null;
  let anfrageLaeuft = false;

  function oeffnen() {
    if (!fs.existsSync(dbFile)) return null;
    const d = new sqlite.DatabaseSync(dbFile);
    d.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;');
    return d;
  }
  function stand() {
    if (!db) return { seq: 0, epoch: 0 };
    try {
      const get = (k) => { const r = db.prepare('SELECT value FROM meta WHERE key = ?').get(k); return r ? Number(r.value) || 0 : 0; };
      return { seq: get('replSeq'), epoch: get('replEpoch') };
    } catch { return { seq: 0, epoch: 0 }; }
  }
  const gehoert = () => { zuletztGehoert = jetzt(); };

  function annehmen(b) {
    const epoch = Number(b.epoch) || 0;
    if (epoch < folgeEpoch) return [409, { grund: 'alte Amtszeit' }];
    gehoert(); // ein aktiver Server meldet sich: nicht übernehmen
    if (epoch > folgeEpoch) abgleichNoetig = true;
    if (abgleichNoetig || !db) return [409, { grund: 'abgleich', seq: stand().seq }];
    for (const e of b.eintraege || []) {
      const { seq } = stand();
      if (e.seq <= seq) continue;
      if (e.seq !== seq + 1) { abgleichNoetig = true; return [409, { grund: 'luecke', seq }]; }
      db.exec('BEGIN IMMEDIATE');
      try {
        db.applyChangeset(Buffer.from(e.cs, 'base64'), { onConflict: () => sqlite.constants.SQLITE_CHANGESET_REPLACE });
        db.exec('COMMIT');
      } catch (err) {
        try { db.exec('ROLLBACK'); } catch { /* schon zurück */ }
        abgleichNoetig = true;
        melde(`Änderung ${e.seq} nicht anwendbar (${err.message}), hole neuen Abzug.`);
        return [409, { grund: 'abgleich', seq }];
      }
      if (stand().seq !== e.seq) { abgleichNoetig = true; return [409, { grund: 'abgleich', seq: stand().seq }]; }
    }
    return [200, { seq: stand().seq }];
  }

  async function abgleich() {
    if (abgleichLaeuft || rolle !== 'bereit') return;
    abgleichLaeuft = true;
    try {
      const st = await anPartner('/failover/status');
      if (st.status !== 200 || !st.data || st.data.rolle !== 'aktiv') return;
      const tmp = `${dbFile}.abgleich`;
      const kopf = await herunterladen(`${F.partner}/failover/abzug`, tmp);
      if (rolle !== 'bereit') return;
      if (db) { db.close(); db = null; }
      if (fs.existsSync(dbFile)) {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        fs.copyFileSync(dbFile, path.join(backupDir, `db-vor-abgleich-${stamp}.sqlite`));
        const alte = fs.readdirSync(backupDir).filter((f) => f.startsWith('db-vor-abgleich-')).sort();
        for (const f of alte.slice(0, Math.max(0, alte.length - 5))) fs.unlinkSync(path.join(backupDir, f));
      }
      for (const ext of ['-wal', '-shm']) fs.rmSync(dbFile + ext, { force: true });
      fs.renameSync(tmp, dbFile);
      db = oeffnen();
      folgeEpoch = Number(kopf['x-repl-epoch']) || 0;
      abgleichNoetig = false;
      gehoert();
      const s = stand();
      melde(`Abgleich mit ${st.data.name}: Stand ${s.seq} (Amtszeit ${folgeEpoch}).`);
      const r = await anPartner('/failover/bereit', { name: F.name, seq: s.seq });
      if (r.status !== 200) abgleichNoetig = true;
    } catch (err) {
      melde(`Abgleich nicht möglich: ${err.message}`);
    } finally {
      abgleichLaeuft = false;
    }
  }

  function herunterladen(url, ziel) {
    return new Promise((resolve, reject) => {
      const u = new URL(url);
      const req = http.get({ host: u.hostname, port: u.port || 80, path: u.pathname, headers: { [HEADER]: F.schluessel }, timeout: 30000 }, (res) => {
        if (res.statusCode !== 200) { res.resume(); reject(new Error(`Abzug: HTTP ${res.statusCode}`)); return; }
        const out = fs.createWriteStream(ziel);
        res.pipe(out);
        out.on('finish', () => {
          const fd = fs.openSync(ziel, 'r+');
          try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
          resolve(res.headers);
        });
        out.on('error', reject);
        res.on('error', reject);
      });
      req.on('timeout', () => req.destroy(new Error('Zeitüberschreitung beim Abzug')));
      req.on('error', reject);
    });
  }

  // Bilder und Videos nachholen (nicht zeitkritisch)
  async function medienHolen() {
    if (rolle !== 'bereit' || abgleichNoetig) return;
    const r = await anPartner('/failover/medien', undefined, 3000);
    if (r.status !== 200 || !Array.isArray(r.data)) return;
    for (const name of r.data) {
      if (!/^[\w.-]+$/.test(name) || fs.existsSync(path.join(mediaDir, name))) continue;
      const tmp = path.join(mediaDir, `.${name}.teil`);
      try { await herunterladen(`${F.partner}/failover/medien/${encodeURIComponent(name)}`, tmp); fs.renameSync(tmp, path.join(mediaDir, name)); } catch { fs.rmSync(tmp, { force: true }); }
    }
  }

  async function bereitHandler(req, res) {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/api/health') return sende(res, 200, { ok: true, rolle: 'bereit', failover: info() });
    if (p.startsWith('/failover/')) {
      if (!schluesselOk(req, F.schluessel)) return sende(res, 401, { error: 'Schlüssel fehlt oder falsch' });
      if (req.method === 'GET' && p === '/failover/status') return sende(res, 200, { name: F.name, rolle: 'bereit', epoch: folgeEpoch, seq: stand().seq, abgleichNoetig });
      if (req.method === 'POST' && p === '/failover/aenderung') { const [code, data] = annehmen(await leseJson(req)); return sende(res, code, data); }
      if (req.method === 'POST' && p === '/failover/puls') {
        const b = await leseJson(req);
        if ((Number(b.epoch) || 0) >= folgeEpoch) { gehoert(); if (Number(b.epoch) > folgeEpoch) abgleichNoetig = true; }
        return sende(res, 200, { seq: stand().seq, bereit: !abgleichNoetig });
      }
      return sende(res, 404, { error: 'Nicht gefunden' });
    }
    res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8', 'Retry-After': '5', 'Cache-Control': 'no-store' });
    res.end('<!doctype html><meta charset="utf-8"><title>Ersatzserver</title><p style="font:18px system-ui;padding:2em">Dies ist der Ersatzserver der Cocktailbestellung in Bereitschaft. Er übernimmt von selbst, wenn der Hauptserver ausfällt.</p>');
  }

  async function bereitSchritt() {
    if (rolle !== 'bereit' || anfrageLaeuft) return;
    if (abgleichNoetig) abgleich().catch(() => {});
    anfrageLaeuft = true;
    try {
      const still = jetzt() - zuletztGehoert;
      let st = null;
      try { st = await anSr('/schiedsrichter/status'); zuletztSr = Date.now(); } catch { return; }
      if (!st || st.status !== 200 || !st.data) return;
      // Eigenes Buchungsrecht (z. B. nach eigenem Neustart) oder lange nichts gehört: nachfragen
      const eigenes = st.data.holder === F.name;
      if (!eigenes && st.data.holder && still < L + SPANNE) return;
      if (!eigenes && !st.data.holder && still < L + SPANNE && folgeEpoch) return;
      const s = stand();
      const gesendet = jetzt();
      const r = await anSr('/schiedsrichter/anfrage', { name: F.name, epoch: s.epoch, seq: s.seq });
      if (rolle === 'bereit' && r.status === 200 && r.data && r.data.erteilt) await uebernehmen(r.data, gesendet);
    } catch (err) {
      melde(`Anfrage beim Schiedsrichter: ${err.message}`);
    } finally {
      anfrageLaeuft = false;
    }
  }

  // ------------------------------------------------------------------ Rolle „aktiv“
  let app = null;
  let epoch = 0;
  let letzteSeq = 0;
  let eintraege = []; // [{ seq, cs }] noch nicht vom Ersatz bestätigt bzw. für den Abgleich aufbewahrt
  let behaltenAb = Infinity;
  const partner = { zustand: 'unbekannt', ack: 0 }; // unbekannt | aufholen | aktuell
  let schiedsAktuell = false; // was der Schiedsrichter zuletzt über den Ersatz weiß
  let leaseBis = 0;
  let ackBis = 0;
  let veraltetPromise = null;
  let sendenLaeuft = false;
  const wartende = [];

  const gueltig = () => { const t = jetzt(); return t < leaseBis || t < ackBis; };

  const replikation = {
    weitergeben(seq, cs) {
      letzteSeq = seq;
      eintraege.push({ seq, cs: Buffer.from(cs).toString('base64') });
      kuerzen();
      senden();
    },
    async barriere() {
      if (rolle === 'aus') throw new Error('Server bucht nicht mehr.');
      if (rolle !== 'aktiv' && rolle !== 'uebernahme') return;
      if (!gueltig()) aufhoeren('Buchungsrecht abgelaufen, weder Schiedsrichter noch Ersatz erreichbar.');
      if (partner.zustand === 'aktuell') {
        const ziel = letzteSeq;
        if (partner.ack >= ziel) return;
        senden();
        if (await warteAuf(ziel, ACK_MS)) return;
        await veraltetMelden('Ersatz bestätigt nicht rechtzeitig');
      } else if (schiedsAktuell || veraltetPromise) {
        await veraltetMelden('Ersatz ist nicht mehr aktuell');
      }
    },
  };

  function kuerzen() {
    const grenze = Math.min(partner.zustand === 'unbekannt' ? Infinity : partner.ack, behaltenAb);
    if (grenze !== Infinity) eintraege = eintraege.filter((e) => e.seq > grenze);
    if (eintraege.length > 20000) eintraege = eintraege.slice(-20000);
  }

  function warteAuf(ziel, ms) {
    if (partner.ack >= ziel) return Promise.resolve(true);
    return new Promise((resolve) => {
      const w = { ziel, resolve };
      wartende.push(w);
      setTimeout(() => { const i = wartende.indexOf(w); if (i >= 0) { wartende.splice(i, 1); resolve(partner.ack >= ziel); } }, ms);
    });
  }
  function bestaetigt(seq) {
    partner.ack = Math.max(partner.ack, seq);
    for (const w of [...wartende]) if (partner.ack >= w.ziel) { wartende.splice(wartende.indexOf(w), 1); w.resolve(true); }
  }

  async function senden() {
    if (sendenLaeuft) return;
    sendenLaeuft = true;
    try {
      while (['aufholen', 'aktuell'].includes(partner.zustand) && partner.ack < letzteSeq && rolle === 'aktiv') {
        const offen = eintraege.filter((e) => e.seq > partner.ack).slice(0, 200);
        if (!offen.length || offen[0].seq !== partner.ack + 1) { partnerVerloren('Änderungen für den Ersatz fehlen'); break; }
        let r;
        try { r = await anPartner('/failover/aenderung', { epoch, eintraege: offen }, ACK_MS * 2); } catch (err) { partnerVerloren(err.message); break; }
        if (r.status === 200 && r.data) { bestaetigt(Number(r.data.seq) || 0); kuerzen(); } else { partnerVerloren(`Ersatz lehnt ab (${(r.data && r.data.grund) || r.status})`); break; }
      }
      if (partner.zustand === 'aufholen' && partner.ack >= letzteSeq) aktuellMelden().catch(() => {});
    } finally {
      sendenLaeuft = false;
    }
  }

  function partnerVerloren(grund) {
    const war = partner.zustand;
    partner.zustand = 'unbekannt';
    if (war === 'aktuell' || schiedsAktuell) veraltetMelden(grund).catch(() => {});
  }

  // Dem Schiedsrichter melden, dass der Ersatz nicht mehr alles hat. Erst danach dürfen Buchungen ohne
  // Bestätigung des Ersatzes gelten. Gelingt das nicht, hört dieser Server auf.
  function veraltetMelden(grund) {
    if (veraltetPromise) return veraltetPromise;
    partner.zustand = 'unbekannt';
    veraltetPromise = (async () => {
      melde(`Ersatz nicht aktuell (${grund}). Melde das dem Schiedsrichter und buche allein weiter.`);
      let r;
      const gesendet = jetzt();
      try { r = await anSr('/schiedsrichter/anfrage', { name: F.name, epoch, seq: letzteSeq, ersatzAktuell: false }); } catch (err) { aufhoeren(`Schiedsrichter nicht erreichbar (${err.message}) und Ersatz antwortet nicht.`); return; }
      if (!r || r.status !== 200 || !r.data || !r.data.erteilt || r.data.epoch !== epoch) { aufhoeren('Schiedsrichter verweigert das Buchungsrecht.'); return; }
      schiedsAktuell = false;
      leaseBis = gesendet + L - SPANNE;
      zuletztSr = Date.now();
    })().finally(() => { veraltetPromise = null; });
    return veraltetPromise;
  }

  let aktuellLaeuft = false;
  async function aktuellMelden() {
    if (aktuellLaeuft || partner.zustand !== 'aufholen') return;
    aktuellLaeuft = true;
    try {
      partner.zustand = 'aktuell'; // ab jetzt wartet jede Buchung auf den Ersatz
      if (!(await warteAuf(letzteSeq, ACK_MS * 3))) { partnerVerloren('Aufholen dauert zu lange'); return; }
      const r = await anSr('/schiedsrichter/anfrage', { name: F.name, epoch, seq: letzteSeq, ersatzAktuell: true });
      if (r.status === 200 && r.data && r.data.erteilt && partner.zustand === 'aktuell') {
        schiedsAktuell = true;
        melde('Ersatz ist aktuell, Übernahme bei Ausfall möglich.');
      }
    } catch (err) {
      melde(`Schiedsrichter nicht erreichbar, Ersatz bleibt vorerst „nicht aktuell“ (${err.message}).`);
    } finally {
      aktuellLaeuft = false;
    }
  }

  async function verlaengern() {
    if (rolle !== 'aktiv') return;
    const gesendet = jetzt();
    let r;
    try { r = await anSr('/schiedsrichter/anfrage', { name: F.name, epoch, seq: letzteSeq }); } catch { return; }
    if (rolle !== 'aktiv') return;
    if (r.status === 200 && r.data && r.data.erteilt && r.data.holder === F.name && r.data.epoch === epoch) {
      leaseBis = gesendet + L - SPANNE;
      zuletztSr = Date.now();
      if (r.data.ersatzAktuell !== schiedsAktuell && !veraltetPromise && !aktuellLaeuft) schiedsAktuell = !!r.data.ersatzAktuell;
    } else if (r.status === 200 && r.data && r.data.holder && r.data.holder !== F.name) {
      aufhoeren(`Server ${r.data.holder} hat das Buchungsrecht (Amtszeit ${r.data.epoch}).`);
    }
  }

  async function puls() {
    if (rolle !== 'aktiv') return;
    const gesendet = jetzt();
    let r;
    try { r = await anPartner('/failover/puls', { epoch, seq: letzteSeq }); } catch { if (partner.zustand !== 'unbekannt') partnerVerloren('Ersatz nicht erreichbar'); return; }
    if (r.status !== 200 || !r.data) return;
    ackBis = gesendet + L - SPANNE;
    if (!r.data.bereit && partner.zustand !== 'unbekannt') partnerVerloren('Ersatz braucht einen neuen Abgleich');
  }

  async function aktivHandler(req, res, appHandler) {
    if (!gueltig()) { aufhoeren('Buchungsrecht abgelaufen.'); return; }
    const p = new URL(req.url, 'http://x').pathname;
    if (!p.startsWith('/failover/')) return appHandler(req, res);
    if (!schluesselOk(req, F.schluessel)) return sende(res, 401, { error: 'Schlüssel fehlt oder falsch' });
    if (req.method === 'GET' && p === '/failover/status') return sende(res, 200, { name: F.name, rolle: 'aktiv', epoch, seq: letzteSeq, partner: partner.zustand });
    if (req.method === 'GET' && p === '/failover/abzug') {
      const tmp = path.join(backupDir, `abzug-${process.pid}-${Date.now()}.sqlite`);
      const s = app.repo.abzug(tmp);
      behaltenAb = Math.min(behaltenAb, s.seq);
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'x-repl-seq': String(s.seq), 'x-repl-epoch': String(epoch), 'Content-Length': fs.statSync(tmp).size });
      const st = fs.createReadStream(tmp);
      st.pipe(res);
      const weg = () => fs.rm(tmp, { force: true }, () => {});
      st.on('close', weg);
      res.on('close', weg);
      return undefined;
    }
    if (req.method === 'POST' && p === '/failover/bereit') {
      const b = await leseJson(req);
      const seq = Number(b.seq) || 0;
      behaltenAb = Infinity;
      if (seq < letzteSeq && !eintraege.some((e) => e.seq === seq + 1)) { partner.zustand = 'unbekannt'; return sende(res, 409, { grund: 'abzug' }); }
      partner.ack = seq;
      partner.zustand = 'aufholen';
      melde(`Ersatz ${b.name || ''} holt auf (Stand ${seq} von ${letzteSeq}).`);
      setImmediate(senden);
      return sende(res, 200, { ok: true });
    }
    if (req.method === 'GET' && p === '/failover/medien') return sende(res, 200, fs.readdirSync(mediaDir).filter((f) => !f.startsWith('.')));
    const m = p.match(/^\/failover\/medien\/([\w.-]+)$/);
    if (req.method === 'GET' && m && fs.existsSync(path.join(mediaDir, m[1]))) {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      fs.createReadStream(path.join(mediaDir, m[1])).pipe(res);
      return undefined;
    }
    return sende(res, 404, { error: 'Nicht gefunden' });
  }

  async function uebernehmen(r, gesendet) {
    rolle = 'uebernahme';
    epoch = r.epoch;
    leaseBis = gesendet + L - SPANNE;
    schiedsAktuell = !!r.ersatzAktuell;
    melde(r.wechsel ? `Übernehme das Buchungsrecht (Amtszeit ${epoch}).` : `Buchungsrecht erhalten (Amtszeit ${epoch}).`);
    if (r.wechsel) uebernommenUm = new Date().toISOString();
    if (bereitServer) {
      const s = bereitServer;
      const zu = new Promise((resolve) => s.close(() => resolve()));
      s.closeAllConnections();
      await zu;
    }
    bereitServer = null;
    if (db) { db.close(); db = null; }
    fs.rmSync(`${dbFile}.abgleich`, { force: true });
    config.replikation = replikation;
    config.failoverInfo = info;
    const { createApp } = require('../app');
    app = await createApp({ config });
    letzteSeq = app.repo.replStand().seq;
    // Weiß der Schiedsrichter den Ersatz noch als aktuell (eigener Neustart), zuerst abmelden
    if (schiedsAktuell) await veraltetMelden('eigener Neustart');
    await app.repo.setReplEpoch(epoch);
    if (args.includes('--seed') && (await app.repo.listEvents()).length === 0) {
      const { seedDemoEvent } = require('../seed');
      await seedDemoEvent(app.repo);
    }
    const appHandler = app.server.listeners('request')[0];
    app.server.removeAllListeners('request');
    app.server.on('request', (req, res) => { aktivHandler(req, res, appHandler).catch((err) => { if (!res.headersSent) sende(res, 500, { error: err.message }); }); });
    await new Promise((resolve, reject) => { app.server.once('error', reject); app.server.listen(config.port, config.host, resolve); });
    rolle = 'aktiv';
    adresse(true);
    melde(`Aktiv auf Port ${config.port}. Daten: ${config.dataDir}`);
    alle(TAKT, verlaengern);
    alle(TAKT, puls);
    alle(Math.max(100, Math.round(TAKT / 2)), () => { if (rolle === 'aktiv' && !gueltig()) aufhoeren('Buchungsrecht abgelaufen, weder Schiedsrichter noch Ersatz erreichbar.'); });
  }

  function info() {
    return {
      an: true,
      name: F.name,
      rolle,
      epoch: rolle === 'bereit' ? folgeEpoch : epoch,
      ersatz: rolle === 'bereit' ? null : partner.zustand,
      ersatzAktuell: rolle === 'bereit' ? null : schiedsAktuell && partner.zustand === 'aktuell',
      schiedsrichterOk: zuletztSr > 0 && Date.now() - zuletztSr < L,
      uebernommenUm,
    };
  }

  // ------------------------------------------------------------------ Start
  adresse(false);
  db = oeffnen();
  folgeEpoch = stand().epoch;
  bereitServer = http.createServer((req, res) => { bereitHandler(req, res).catch((err) => { if (!res.headersSent) sende(res, 500, { error: err.message }); }); });
  bereitServer.listen(config.port, config.host, () => melde(`Bereit auf Port ${config.port} (Stand ${stand().seq}). Partner ${F.partner}, Schiedsrichter ${F.schiedsrichter}.`));
  const bereitTimer = alle(TAKT, bereitSchritt);
  alle(30000, medienHolen);

  function beenden() {
    for (const t of timers) clearInterval(t);
    if (rolle === 'aktiv' && app) { if (app.repo.checkpoint) app.repo.checkpoint(); adresse(false); app.closeStreams(); }
    rolle = 'aus';
    if (db) db.close();
    process.exit(0);
  }
  return { info, beenden, bereitTimer };
}

module.exports = { starteKnoten };
