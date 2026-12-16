'use strict';
// SumUp-Kartenterminals (Solo) über die Cloud API. Ohne npm-Abhängigkeiten, nur fetch.
//
// Ablauf: Die Bar startet eine Zahlung auf einem gekoppelten Terminal (checkout), der Gast hält die
// Karte hin, der Server fragt das Ergebnis über die Transaktionsliste ab (client_transaction_id).
// So braucht der Stand-Server keine aus dem Internet erreichbare Adresse (return_url).
//
// Zugangsdaten nur aus der Umgebung (server/config.js), nie in der Datenbank:
//   SUMUP_API_KEY + SUMUP_MERCHANT_CODE      ein Konto für alle Verkäufer
//   SUMUP_ACCOUNTS (JSON) bzw. SUMUP_ACCOUNTS_FILE
//     {"verdigado": {"apiKey": "sup_sk_…", "merchantCode": "M…"}, "netzbegrünung": {…}}
//     Schlüssel = ID, Kurzname oder Name der Organisation (Groß-/Kleinschreibung egal)
//   SUMUP_API_URL                             Standard https://api.sumup.com (für Tests umstellbar)
//   SUMUP_APP_ID, SUMUP_AFFILIATE_KEY         optional, Zuordnung der Zahlungen zu dieser App

class SumUpError extends Error {
  constructor(message, { code = '', status = 0 } = {}) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const MESSAGES = {
  READER_OFFLINE: 'Das Terminal ist offline. Bitte einschalten und mit dem Internet verbinden, oder von Hand kassieren.',
  READER_BUSY: 'Das Terminal ist gerade mit einer anderen Zahlung beschäftigt.',
  READER_ACTION_TIMEOUT: 'Das Terminal hat nicht rechtzeitig geantwortet.',
  READER_ACTION_FAILED: 'Das Terminal konnte die Zahlung nicht starten.',
  UNAUTHORIZED: 'SumUp lehnt den Zugangsschlüssel ab. Bitte SUMUP_API_KEY prüfen.',
  NOT_FOUND: 'Terminal bei SumUp nicht gefunden. Bitte neu koppeln.',
  NETWORK: 'SumUp ist nicht erreichbar. Hat der Server Internet?',
  INVALID_PAIRING_CODE: 'Der Kopplungscode passt nicht oder ist abgelaufen (gilt 5 Minuten).',
};

const norm = (s) => String(s || '').trim().toLowerCase();

function createSumUp({ apiUrl = 'https://api.sumup.com', apiKey = '', merchantCode = '', accounts = {}, appId = '', affiliateKey = '', fetchImpl = globalThis.fetch, timeoutMs = 15000 } = {}) {
  const table = new Map(Object.entries(accounts || {}).map(([k, v]) => [norm(k), { apiKey: String(v.apiKey || v.api_key || ''), merchantCode: String(v.merchantCode || v.merchant_code || '') }]));
  const fallback = apiKey && merchantCode ? { apiKey, merchantCode } : null;

  // Konto eines Verkäufers (Organisation); sonst das allgemeine Konto
  function accountFor(org) {
    if (org) for (const key of [org.id, org.shortName, org.name]) {
      const a = key && table.get(norm(key));
      if (a && a.apiKey && a.merchantCode) return a;
    }
    return fallback;
  }
  const configured = () => !!fallback || [...table.values()].some((a) => a.apiKey && a.merchantCode);

  async function call(acc, method, p, body) {
    if (!acc) throw new SumUpError('Für diesen Verkäufer ist kein SumUp-Konto eingerichtet (SUMUP_API_KEY / SUMUP_ACCOUNTS).', { code: 'NO_ACCOUNT' });
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    let res;
    try {
      res = await fetchImpl(apiUrl.replace(/\/$/, '') + p, {
        method,
        headers: { Authorization: `Bearer ${acc.apiKey}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
    } catch {
      throw new SumUpError(MESSAGES.NETWORK, { code: 'NETWORK' });
    } finally {
      clearTimeout(t);
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (res.ok) return data;
    const errs = data && data.errors;
    const code = (errs && (errs.type || errs.code || errs.detail)) || (data && (data.error_code || data.code || data.type)) || (res.status === 401 ? 'UNAUTHORIZED' : res.status === 404 ? 'NOT_FOUND' : `HTTP_${res.status}`);
    const known = Object.keys(MESSAGES).find((k) => String(code).toUpperCase().includes(k));
    const detail = (errs && (errs.detail || errs.message)) || (data && (data.message || data.detail)) || '';
    throw new SumUpError(known ? MESSAGES[known] : `SumUp meldet einen Fehler (${res.status}${detail ? `: ${detail}` : ''}).`, { code: known || String(code), status: res.status });
  }

  const m = (acc) => `/v0.1/merchants/${encodeURIComponent(acc.merchantCode)}`;

  return {
    configured,
    accountFor,
    async listReaders(acc) {
      const d = await call(acc, 'GET', `${m(acc)}/readers`);
      return ((d && d.items) || []).map((r) => ({ id: r.id, name: r.name || '', status: r.status || '' }));
    },
    async pairReader(acc, pairingCode, name) {
      const r = await call(acc, 'POST', `${m(acc)}/readers`, { pairing_code: String(pairingCode || '').trim().toUpperCase(), name: String(name || 'Terminal').slice(0, 40) });
      return { id: r.id, name: r.name || name, status: r.status || '' };
    },
    async readerStatus(acc, readerId) {
      const d = await call(acc, 'GET', `${m(acc)}/readers/${encodeURIComponent(readerId)}/status`);
      const s = (d && d.data) || {};
      return { online: String(s.status || '').toUpperCase() === 'ONLINE', state: s.state || '', battery: s.battery_level ?? null };
    },
    // Betrag in Cent; liefert die client_transaction_id zum Nachschauen
    async checkout(acc, readerId, { amountCents, currency = 'EUR', description = '' }) {
      const body = { total_amount: { currency, minor_unit: 2, value: Math.round(amountCents) }, description: String(description).slice(0, 100) };
      if (appId && affiliateKey) body.affiliate = { app_id: appId, key: affiliateKey };
      const d = await call(acc, 'POST', `${m(acc)}/readers/${encodeURIComponent(readerId)}/checkout`, body);
      const id = d && d.data && d.data.client_transaction_id;
      if (!id) throw new SumUpError('SumUp hat die Zahlung ohne Kennung angenommen. Bitte am Terminal prüfen.', { code: 'NO_ID' });
      return id;
    },
    // Teil-Erstattung einer Kartenzahlung (z. B. Pfand). SumUp erwartet den Betrag in Euro, Antwort 204.
    async refund(acc, transactionId, amountCents) {
      if (!transactionId) throw new SumUpError('Zu dieser Zahlung fehlt die SumUp-Transaktions-ID.', { code: 'NO_ID' });
      await call(acc, 'POST', `/v0.1/me/refund/${encodeURIComponent(transactionId)}`, { amount: Number((Math.round(amountCents) / 100).toFixed(2)) });
    },
    // Wie viel ist auf diese Zahlung bei SumUp schon erstattet (Cent)? Aus den Ereignissen der Transaktion
    // (Typ REFUND, nicht fehlgeschlagen). null: SumUp liefert keine Ereignisse, Prüfung nicht möglich.
    async refundedCents(acc, transactionId) {
      if (!transactionId) throw new SumUpError('Zu dieser Zahlung fehlt die SumUp-Transaktions-ID.', { code: 'NO_ID' });
      const t = await call(acc, 'GET', `/v2.1/merchants/${encodeURIComponent(acc.merchantCode)}/transactions?id=${encodeURIComponent(transactionId)}`);
      if (!t) return null;
      const list = Array.isArray(t.events) ? t.events.map((e) => ({ type: e.type, status: e.status, amount: e.amount }))
        : Array.isArray(t.transaction_events) ? t.transaction_events.map((e) => ({ type: e.event_type || e.type, status: e.status, amount: e.amount }))
          : null;
      if (!list) return null;
      return list
        .filter((e) => String(e.type || '').toUpperCase() === 'REFUND' && !['FAILED', 'CANCELLED'].includes(String(e.status || '').toUpperCase()))
        .reduce((n, e) => n + Math.round(Math.abs(Number(e.amount) || 0) * 100), 0);
    },
    // Erfolgreiche Zahlungen seit einem Zeitpunkt (für den Abgleich nach einem Ausfall mitten im Terminal-Aufruf)
    async recentTransactions(acc, sinceIso) {
      // v2.1 je Händlerkonto: Nur diese Liste enthält Terminal-Zahlungen (Sandbox-Prüfung 2026-12-14; v0.1/me zeigte keine).
      // Erstattungen stehen als eigene Einträge (type REFUND) darin und werden unten aussortiert.
      const d = await call(acc, 'GET', `/v2.1/merchants/${encodeURIComponent(acc.merchantCode)}/transactions/history?oldest_time=${encodeURIComponent(sinceIso)}&statuses[]=SUCCESSFUL&limit=100&order=ascending`);
      return ((d && d.items) || []).map((t) => ({
        transactionId: t.id || '', transactionCode: t.transaction_code || '', clientTransactionId: t.client_transaction_id || '', status: String(t.status || '').toUpperCase(),
        amountCents: Math.round((Number(t.amount) || 0) * 100), timestamp: t.timestamp || '', type: String(t.type || 'PAYMENT').toUpperCase(),
        paymentType: String(t.payment_type || '').toUpperCase(),
      // Onlinezahlungen (Bezahlen am Handy, payment_type ECOM) stehen auch in dieser Liste (Sandbox 2026-12-16)
      // und gehören nie zu einem Terminal-Vorgang
      })).filter((t) => t.type === 'PAYMENT' && t.paymentType !== 'ECOM');
    },
    // Bezahlen am Handy (Hosted Checkout, seit 1.25.0): SumUp zeigt die Bezahlseite (https, Apple Pay,
    // Google Pay, Karte). Der Stand-Server fragt das Ergebnis selbst ab, ein Rückruf ist nicht nötig.
    // Sandbox-Probe 2026-12-16: Anlegen ohne Freischaltung möglich, redirect_url mit http-Adresse im
    // Stand-WLAN wird angenommen, DELETE setzt den Checkout auf EXPIRED.
    async createOnlineCheckout(acc, { amountCents, currency = 'EUR', reference, description = '', redirectUrl = '' }) {
      const body = { checkout_reference: String(reference).slice(0, 90), amount: Number((Math.round(amountCents) / 100).toFixed(2)), currency, merchant_code: acc.merchantCode, description: String(description).slice(0, 100), hosted_checkout: { enabled: true } };
      if (redirectUrl) body.redirect_url = redirectUrl;
      if (appId && affiliateKey) body.affiliate = { app_id: appId, key: affiliateKey };
      const d = await call(acc, 'POST', '/v0.1/checkouts', body);
      if (!d || !d.id || !d.hosted_checkout_url) throw new SumUpError('SumUp hat keine Bezahlseite geliefert. Sind Online-Zahlungen im SumUp-Konto möglich?', { code: 'NO_URL' });
      return { checkoutId: d.id, url: d.hosted_checkout_url };
    },
    // Ergebnis: { status: PENDING|PAID|FAILED|EXPIRED, transactionId, transactionCode }
    async onlineCheckout(acc, checkoutId) {
      const d = await call(acc, 'GET', `/v0.1/checkouts/${encodeURIComponent(checkoutId)}`);
      const tx = ((d && d.transactions) || []).find((t) => String(t.status || '').toUpperCase() === 'SUCCESSFUL') || null;
      return { status: String((d && d.status) || '').toUpperCase(), transactionId: (tx && tx.id) || (d && d.transaction_id) || '', transactionCode: (tx && tx.transaction_code) || (d && d.transaction_code) || '', amountCents: Math.round((Number(d && d.amount) || 0) * 100) };
    },
    // Bezahlseite schließen (z. B. weil der Gast an der Theke zahlt). SumUp setzt den Checkout auf EXPIRED.
    async closeOnlineCheckout(acc, checkoutId) {
      await call(acc, 'DELETE', `/v0.1/checkouts/${encodeURIComponent(checkoutId)}`);
    },
    async terminate(acc, readerId) {
      await call(acc, 'POST', `${m(acc)}/readers/${encodeURIComponent(readerId)}/terminate`);
    },
    // Ergebnis: { status: SUCCESSFUL|FAILED|CANCELLED|PENDING, transactionCode, transactionId } oder null (noch keine Transaktion)
    async transaction(acc, clientTransactionId) {
      try {
        const t = await call(acc, 'GET', `/v2.1/merchants/${encodeURIComponent(acc.merchantCode)}/transactions?client_transaction_id=${encodeURIComponent(clientTransactionId)}`);
        if (!t) return null;
        return { status: String(t.status || '').toUpperCase(), transactionCode: t.transaction_code || '', transactionId: t.id || '' };
      } catch (err) {
        if (err.status === 404) return null;
        throw err;
      }
    },
  };
}

// Zugangsdaten aus der Umgebung lesen (Datei oder JSON); Fehler deutlich melden, nicht abstürzen
function sumupAccountsFrom({ json = '', file = '' } = {}) {
  let raw = json;
  if (!raw && file) raw = require('node:fs').readFileSync(file, 'utf8');
  if (!raw) return {};
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object') throw new Error('SUMUP_ACCOUNTS muss ein JSON-Objekt sein.');
  return parsed;
}

module.exports = { createSumUp, SumUpError, sumupAccountsFrom };
