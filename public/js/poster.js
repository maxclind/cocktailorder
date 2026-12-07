'use strict';
// Druckbares Stand-Poster mit Bestell-QR-Codes (lokales Gäste-WLAN und/oder öffentlicher HTTPS-Zugang).
(async () => {
  const { html, qrUrl } = CB;
  const id = new URLSearchParams(location.search).get('eventId');
  const { event } = await CB.api(`/api/admin/events/${encodeURIComponent(id)}`);
  const ga = event.settings.guestAccess;
  const wifiEsc = (s) => String(s || '').replace(/([\;,:"])/g, '\\$1');
  const blocks = [];
  if (ga.localUrl) {
    if (ga.wifiSsid) {
      const wifi = `WIFI:T:${ga.wifiPassword ? ga.wifiSecurity || 'WPA' : 'nopass'};S:${wifiEsc(ga.wifiSsid)};${ga.wifiPassword ? `P:${wifiEsc(ga.wifiPassword)};` : ''};`;
      blocks.push(html`<div class="card"><h2>1. WLAN verbinden</h2><img src="${qrUrl(wifi)}" alt="WLAN-QR-Code"><p><strong>${ga.wifiSsid}</strong>${ga.wifiPassword ? html`<br>Passwort: ${ga.wifiPassword}` : ''}</p></div>`);
    }
    blocks.push(html`<div class="card"><h2>${ga.wifiSsid ? '2. ' : ''}Im Stand-WLAN bestellen</h2><img src="${qrUrl(ga.localUrl)}" alt="QR-Code Bestellseite WLAN"><p class="small">${ga.localUrl}</p></div>`);
  }
  if (ga.publicUrl) blocks.push(html`<div class="card"><h2>Mit mobilen Daten bestellen</h2><img src="${qrUrl(ga.publicUrl)}" alt="QR-Code Bestellseite Internet"><p class="small">${ga.publicUrl}</p></div>`);
  document.getElementById('poster').innerHTML = String(html`
    <div class="noprint row" style="justify-content:center;margin-bottom:1rem"><button class="btn btn-primary" id="print">Drucken</button><a class="btn" href="/admin">Zurück</a></div>
    <h1 style="font-size:3rem">Dein Drink geht aufs Haus!</h1>
    <p style="font-size:1.4rem">Scanne den Code und bestell bequem mit deinem Handy, während du wartest. Oder nutze das iPad am Stand.</p>
    ${event.settings.mobileOrdering ? '' : html`<p class="banner banner-warn noprint">Hinweis: Die Handybestellung ist in dieser Veranstaltung noch ausgeschaltet.</p>`}
    ${blocks.length ? html`<div class="qrs">${blocks}</div>` : html`<p class="banner banner-warn">Bitte zuerst unter „Gästezugang“ eine WLAN- oder HTTPS-Adresse eintragen.</p>`}
    <p style="margin-top:2rem;font-size:1.2rem">${event.settings.hostLabel ? `Gastgeber: ${event.settings.hostLabel}` : ''}</p>`);
  document.getElementById('print').addEventListener('click', () => window.print());
})();
