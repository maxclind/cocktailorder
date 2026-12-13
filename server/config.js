'use strict';
// Zentrale Konfiguration. Quellen: Kommandozeile (--name wert) vor Umgebungsvariablen vor Standard.
// Für den lokalen Messebetrieb muss nichts gesetzt werden.
//
//   PORT / --port                 Standard 8080
//   HOST / --host                 Standard 0.0.0.0
//   DATA_DIR / --data             Standard ./data
//   BACKUP_DIR2 / --backup-dir2   zweiter Ordner für Sicherungskopien, z. B. ein USB-Stick (Standard: aus)
//   STORAGE / --storage           auto (Standard: SQLite ab Node 22.13, sonst JSON) | sqlite | json
//   PUBLIC_HOSTS                  zusätzliche öffentliche Hostnamen (nur Gästeseiten), durch Komma getrennt
//   PUBLIC_BASE_URL               öffentliche Basisadresse, z. B. https://drinks.example.org (Host zählt als öffentlich)
//   TRUST_PROXY                   false (Standard) | true | loopback | Liste von IP-Adressen
//   PUBLIC_PEERS                  IP-Adressen, deren Anfragen immer öffentlich sind (z. B. Tunnel-IP des vServers)
//                                 Nur dann werden X-Forwarded-For / CF-Connecting-IP / X-Forwarded-Proto ausgewertet,
//                                 und nur, wenn die Verbindung direkt von einem vertrauenswürdigen Proxy kommt.
//   COOKIE_SECURE                 auto (Standard: Secure bei HTTPS) | true | false
//   Grenzen (Schutz im Onlinebetrieb, lokal großzügig):
//   MAX_JSON_KB                   Höchstgröße normaler Anfragen in KB, Standard 1024
//   MAX_IMPORT_MB                 Höchstgröße für Veranstaltungs- und Mitgliederimporte in MB, Standard 20
//   MAX_UPLOAD_MB                 Höchstgröße für hochgeladene Bilder/Videos in MB, Standard 300
//   MAX_SSE_PER_IP                gleichzeitige Live-Verbindungen je IP-Adresse, Standard 50
//   MAX_SSE_TOTAL                 gleichzeitige Live-Verbindungen insgesamt, Standard 1000
//   MACHINE_TOKEN                 Schlüssel für das Maschinen-Addon bzw. den Webhook (Authorization: Bearer …)
//   MACHINE_SIM_MS                Dauer eines Cocktails in der nachgebauten Maschine in ms, Standard 8000
//   COCKTAILBERRY_PASSWORD        Passwort der CocktailBerry-API (Weg „api“), COCKTAILBERRY_AUTH_HEADER Header-Name
//   SUMUP_API_KEY, SUMUP_MERCHANT_CODE  SumUp-Konto für Kartenterminals (alle Verkäufer)
//   SUMUP_ACCOUNTS / SUMUP_ACCOUNTS_FILE eigene Konten je Verkäufer als JSON, siehe server/sumup.js
//   SUMUP_API_URL, SUMUP_APP_ID, SUMUP_AFFILIATE_KEY  optional
//   Ausfallsicherung (docs/FAILOVER.md), Standard aus:
//   FAILOVER                      an | aus
//   FAILOVER_NAME                 a | b (Name dieses Servers)
//   FAILOVER_PARTNER              Adresse des anderen Servers, z. B. http://192.168.178.22:8080
//   FAILOVER_SCHIEDSRICHTER       Adresse des Schiedsrichters, z. B. http://192.168.178.10:8090
//   FAILOVER_SCHLUESSEL           gemeinsamer Schlüssel (mindestens 16 Zeichen), überall gleich
//   FAILOVER_ADRESSE_AN / _AUS    Befehle, die die gemeinsame Adresse übernehmen bzw. abgeben (optional)
//   FAILOVER_FRIST_MS             Frist des Buchungsrechts in ms, Standard 6000
//   RATE_LIMIT_FACTOR             Faktor auf alle Ratenbegrenzungen (z. B. 0.5 = strenger), Standard 1

const path = require('node:path');

function readArg(argv, name) {
  const i = argv.indexOf(`--${name}`);
  if (i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--')) return argv[i + 1];
  return undefined;
}

function parseTrustProxy(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  if (!s || s === 'false' || s === '0' || s === 'no' || s === 'nein') return { enabled: false, any: false, list: [] };
  if (s === 'true' || s === '1' || s === 'yes' || s === 'ja') return { enabled: true, any: true, list: [] };
  const list = s.split(',').map((x) => x.trim()).filter(Boolean);
  return { enabled: true, any: false, list };
}

function normalizeIp(ip) {
  const s = String(ip || '').trim();
  return s.startsWith('::ffff:') ? s.slice(7) : s;
}

function isLoopback(ip) {
  const s = normalizeIp(ip);
  return s === '::1' || s.startsWith('127.');
}

function loadConfig({ argv = process.argv, env = process.env, overrides = {} } = {}) {
  const pick = (argName, envName, fallback) => {
    if (overrides[argName] !== undefined) return overrides[argName];
    const a = readArg(argv, argName);
    if (a !== undefined) return a;
    if (env[envName] !== undefined && env[envName] !== '') return env[envName];
    return fallback;
  };
  const publicBaseUrl = String(pick('public-base-url', 'PUBLIC_BASE_URL', '') || '').replace(/\/+$/, '');
  if (publicBaseUrl) {
    let u;
    try { u = new URL(publicBaseUrl); } catch { throw new Error(`PUBLIC_BASE_URL ist keine gültige Adresse: ${publicBaseUrl}`); }
    if (u.protocol !== 'https:') throw new Error('PUBLIC_BASE_URL muss mit https:// beginnen.');
  }
  const cookieSecure = String(pick('cookie-secure', 'COOKIE_SECURE', 'auto')).toLowerCase();
  if (!['auto', 'true', 'false'].includes(cookieSecure)) throw new Error('COOKIE_SECURE muss auto, true oder false sein.');
  const publicHosts = String(pick('public-hosts', 'PUBLIC_HOSTS', '') || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  if (publicBaseUrl) publicHosts.push(new URL(publicBaseUrl).host.toLowerCase());
  const num = (argName, envName, fallback, min, max) => {
    const v = Number(pick(argName, envName, fallback));
    if (!Number.isFinite(v) || v < min || v > max) throw new Error(`${envName} muss eine Zahl zwischen ${min} und ${max} sein.`);
    return v;
  };
  return {
    limits: {
      jsonBytes: Math.round(num('max-json-kb', 'MAX_JSON_KB', 1024, 16, 102400) * 1024),
      importBytes: Math.round(num('max-import-mb', 'MAX_IMPORT_MB', 20, 1, 1024) * 1024 * 1024),
      uploadBytes: Math.round(num('max-upload-mb', 'MAX_UPLOAD_MB', 300, 1, 4096) * 1024 * 1024),
      ssePerIp: Math.floor(num('max-sse-per-ip', 'MAX_SSE_PER_IP', 50, 1, 100000)),
      sseTotal: Math.floor(num('max-sse-total', 'MAX_SSE_TOTAL', 1000, 1, 1000000)),
      rateFactor: num('rate-limit-factor', 'RATE_LIMIT_FACTOR', 1, 0.01, 1000),
    },
    port: Number(pick('port', 'PORT', 8080)),
    host: pick('host', 'HOST', '0.0.0.0'),
    dataDir: path.resolve(pick('data', 'DATA_DIR', path.join(__dirname, '..', 'data'))),
    storage: String(pick('storage', 'STORAGE', 'auto')).toLowerCase(),
    backupDir2: (() => { const d = String(pick('backup-dir2', 'BACKUP_DIR2', '') || '').trim(); return d ? path.resolve(d) : ''; })(),
    publicHosts: [...new Set(publicHosts)],
    publicBaseUrl,
    trustProxy: parseTrustProxy(pick('trust-proxy', 'TRUST_PROXY', '')),
    publicPeers: String(pick('public-peers', 'PUBLIC_PEERS', '') || '').split(',').map((x) => normalizeIp(x.trim())).filter(Boolean),
    cookieSecure,
    machine: {
      token: String(pick('machine-token', 'MACHINE_TOKEN', '') || ''),
      simMs: Math.round(num('machine-sim-ms', 'MACHINE_SIM_MS', 8000, 10, 600000)),
      password: String(pick('cocktailberry-password', 'COCKTAILBERRY_PASSWORD', '') || ''),
      authHeader: String(pick('cocktailberry-auth-header', 'COCKTAILBERRY_AUTH_HEADER', 'x-master-key')),
    },
    sumup: {
      apiUrl: String(pick('sumup-api-url', 'SUMUP_API_URL', 'https://api.sumup.com')),
      apiKey: String(pick('sumup-api-key', 'SUMUP_API_KEY', '') || ''),
      merchantCode: String(pick('sumup-merchant-code', 'SUMUP_MERCHANT_CODE', '') || ''),
      accountsJson: String(pick('sumup-accounts', 'SUMUP_ACCOUNTS', '') || ''),
      accountsFile: String(pick('sumup-accounts-file', 'SUMUP_ACCOUNTS_FILE', '') || ''),
      appId: String(pick('sumup-app-id', 'SUMUP_APP_ID', '') || ''),
      affiliateKey: String(pick('sumup-affiliate-key', 'SUMUP_AFFILIATE_KEY', '') || ''),
    },
    failover: (() => {
      const an = ['an', 'ja', 'true', '1', 'on'].includes(String(pick('failover', 'FAILOVER', 'aus')).trim().toLowerCase());
      const f = {
        an,
        name: String(pick('failover-name', 'FAILOVER_NAME', '') || '').trim().toLowerCase(),
        partner: String(pick('failover-partner', 'FAILOVER_PARTNER', '') || '').trim().replace(/\/+$/, ''),
        schiedsrichter: String(pick('failover-schiedsrichter', 'FAILOVER_SCHIEDSRICHTER', '') || '').trim().replace(/\/+$/, ''),
        schluessel: String(pick('failover-schluessel', 'FAILOVER_SCHLUESSEL', '') || ''),
        adresseAn: String(pick('failover-adresse-an', 'FAILOVER_ADRESSE_AN', '') || ''),
        adresseAus: String(pick('failover-adresse-aus', 'FAILOVER_ADRESSE_AUS', '') || ''),
        fristMs: Math.round(num('failover-frist-ms', 'FAILOVER_FRIST_MS', 6000, 1500, 60000)),
      };
      if (an) {
        if (!['a', 'b'].includes(f.name)) throw new Error('FAILOVER_NAME muss a oder b sein.');
        for (const [k, v] of [['FAILOVER_PARTNER', f.partner], ['FAILOVER_SCHIEDSRICHTER', f.schiedsrichter]]) {
          let u;
          try { u = new URL(v); } catch { throw new Error(`${k} fehlt oder ist keine Adresse (z. B. http://192.168.178.22:8080).`); }
          if (u.protocol !== 'http:') throw new Error(`${k} muss mit http:// beginnen (lokales Netz).`);
        }
        if (f.schluessel.length < 16 || /^HIER-/.test(f.schluessel)) throw new Error('FAILOVER_SCHLUESSEL fehlt, ist noch der Platzhalter oder kürzer als 16 Zeichen.');
      }
      return f;
    })(),
    adminPassword: pick('admin-password', 'ADMIN_PASSWORD', undefined),
    barPassword: pick('bar-password', 'BAR_PASSWORD', undefined),
  };
}

// Kommt diese Verbindung direkt von einem Proxy, dem wir vertrauen?
function peerIsTrustedProxy(trust, remoteAddress) {
  if (!trust || !trust.enabled) return false;
  if (trust.any) return true;
  const ip = normalizeIp(remoteAddress);
  return trust.list.some((t) => (t === 'loopback' ? isLoopback(ip) : normalizeIp(t) === ip));
}

module.exports = { loadConfig, parseTrustProxy, peerIsTrustedProxy, normalizeIp, isLoopback };
