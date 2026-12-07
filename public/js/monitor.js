'use strict';
// Öffentlicher Abholmonitor: nur Bestellnummern und Status (Rufnamen nur, wenn ausdrücklich eingeschaltet).

(() => {
  const { html } = CB;
  const $ = (id) => document.getElementById(id);
  let seenReady = new Set();
  let first = true;

  function num(o, fresh) {
    return html`<div class="mon-num ${fresh ? 'fresh' : ''}">${o.number}${o.callName ? html`<small>${o.callName}</small>` : ''}</div>`;
  }

  async function load() {
    try {
      const data = await CB.api('/api/monitor', { timeout: 6000 });
      $('offline').classList.add('hidden');
      const e = data.event;
      $('title').textContent = e ? `${e.name} · Abholung` : 'Abholung';
      const prep = data.orders.filter((o) => o.status === 'new' || o.status === 'in_progress').sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
      const ready = data.orders.filter((o) => o.status === 'ready').sort((a, b) => Date.parse(b.readyAt) - Date.parse(a.readyAt));
      const freshIds = new Set();
      for (const o of ready) if (!seenReady.has(o.number) && !first) freshIds.add(o.number);
      seenReady = new Set(ready.map((o) => o.number));
      first = false;
      $('prep').innerHTML = String(html`${prep.map((o) => num(o, false))}`);
      $('ready').innerHTML = String(ready.length ? html`${ready.map((o) => num(o, freshIds.has(o.number)))}` : html`<p style="font-size:3vh;opacity:.7">Gleich geht's los …</p>`);
      $('foot').innerHTML = String(e ? html`<span>${e.hostLabel ? `Gastgeber: ${e.hostLabel} · ` : ''}Deine Nummer steht auf deiner Bestellbestätigung.</span>` : '');
      const pause = $('pause');
      if (e && (!e.acceptingOrders || e.status === 'closed')) {
        pause.textContent = e.status === 'closed' ? 'Die Bar hat geschlossen. Danke!' : e.pauseMessage;
        pause.classList.remove('hidden');
      } else pause.classList.add('hidden');
    } catch {
      $('offline').classList.remove('hidden');
    }
  }

  function clock() { $('clock').textContent = new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }); }
  setInterval(clock, 10000);
  clock();

  CB.live({ onChange: load, onStatus: (ok) => $('offline').classList.toggle('hidden', ok), pollMs: 7000 });
  // Vollbild per Antippen/Klick (Browser erlauben das nur nach Nutzeraktion)
  document.body.addEventListener('click', () => { if (!document.fullscreenElement && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {}); });
  load();
})();
