'use strict';
// Geführte Terminal-Hilfe (1.26.0) für Bar und Administration: Schritt für Schritt durch Koppeln,
// Neustart und Störungssuche bei SumUp-Solo-Terminals, mit den hinterlegten Zugangsdaten
// (WLAN, SumUp-Anmeldung, PINs) genau an der Stelle, an der man sie braucht.
// Aufruf: TerminalHilfe.open({ eventId, flow })   flow: 'start' | 'stoerung' | 'koppeln' | 'neustart' | 'zugaenge'

window.TerminalHilfe = (() => {
  const { html, api } = CB;
  const KIND_LABEL = { wlan: 'WLAN', sumup: 'SumUp-Anmeldung', pin: 'PIN / Code', sonstiges: 'Sonstiges' };

  // Schritte je Ablauf. kinds = Zugangsdaten, die in diesem Schritt eingeblendet werden.
  const FLOWS = {
    stoerung: {
      title: 'Terminal geht nicht',
      steps: [
        {
          title: 'Ist das Terminal an und geladen?',
          kinds: [],
          text: html`<ul>
            <li>Bildschirm dunkel: <strong>Ein-/Aus-Taste kurz drücken</strong>.</li>
            <li>Geht es nicht an oder ist der Akku fast leer: ans <strong>Ladekabel oder in die Ladestation</strong> stellen und eine Minute warten.</li>
            <li>Zeigt das Terminal eine Anmeldeseite oder fragt nach einem Code, weiter zu Schritt 4.</li>
          </ul>`,
        },
        {
          title: 'Hat das Terminal Internet?',
          kinds: ['wlan'],
          text: html`<p>Oben auf dem Bildschirm des Terminals steht ein WLAN- oder Mobilfunk-Zeichen. Fehlt es oder ist es durchgestrichen:</p>
            <ol>
              <li>Am Terminal das <strong>Menü</strong> öffnen (☰ bzw. von links wischen).</li>
              <li><strong>Verbindungen → WLAN</strong> wählen.</li>
              <li>Das Stand-WLAN antippen und das <strong>Passwort von unten</strong> eintippen (Groß- und Kleinschreibung beachten).</li>
            </ol>
            <p class="small muted">Kein WLAN in Reichweite? Das Solo hat eine eingebaute SIM-Karte und kommt auch über Mobilfunk ins Internet (unter Verbindungen). In Hallen mit dicken Wänden ist WLAN meist zuverlässiger. Bezeichnungen können je nach Software-Stand des Terminals leicht abweichen.</p>`,
        },
        {
          title: 'Erreicht der Server SumUp?',
          kinds: ['wlan'],
          auto: 'server',
          text: html`<p>Der Server (Laptop oder Raspberry Pi) schickt den Betrag über das Internet an SumUp. Das Ergebnis der Prüfung steht oben im Kasten.</p>
            <ul>
              <li><strong>„Server erreicht SumUp nicht“:</strong> Der Laptop hat kein Internet. Laptop mit dem Internet-WLAN verbinden (Zugangsdaten unten) oder das Handy als Hotspot nutzen. Die Bestellungen laufen im Stand-WLAN trotzdem weiter.</li>
              <li><strong>„Server erreicht SumUp“:</strong> Hier liegt es nicht. Weiter.</li>
            </ul>`,
        },
        {
          title: 'Terminal neu starten',
          kinds: ['pin', 'sumup'],
          text: html`<ol>
              <li>Die <strong>Ein-/Aus-Taste etwa 8 Sekunden gedrückt halten</strong>, bis das SumUp-Logo erscheint. Dann loslassen.</li>
              <li>Fragt das Terminal nach einer <strong>PIN oder einem Code</strong>: steht unten.</li>
              <li>Zeigt es eine <strong>Anmeldeseite</strong>: mit dem SumUp-Konto von unten anmelden. Es muss dasselbe Konto sein, mit dem der Server kassiert.</li>
              <li>Etwa 30 Sekunden warten, bis der Startbildschirm da ist, dann oben <strong>„Zustand prüfen“</strong>.</li>
            </ol>
            <p class="small muted">Läuft gerade ein Update (Fortschrittsbalken bewegt sich), nicht ausschalten, sondern warten.</p>`,
        },
        {
          title: 'Ist das Terminal noch gekoppelt?',
          kinds: [],
          text: html`<ol>
              <li>Am Terminal <strong>Menü → Verbindungen → API</strong> öffnen.</li>
              <li>Steht dort <strong>„Trennen“</strong>, ist es gekoppelt. Weiter.</li>
              <li>Steht dort <strong>„Verbinden“</strong>, ist die Kopplung weg, zum Beispiel nach Abmelden oder Zurücksetzen. Dann neu koppeln:</li>
            </ol>
            <p><button class="btn btn-primary" data-th-flow="koppeln">🔗 Jetzt neu koppeln</button></p>`,
        },
        {
          title: 'Geht immer noch nicht: so kassierst du trotzdem',
          kinds: [],
          text: html`<ul>
              <li>Am Solo selbst den Betrag eintippen und kassieren (ohne App) oder ein anderes Kartengerät nehmen. Danach an der Bar <strong>„Karte anderes Gerät“</strong> tippen.</li>
              <li>Ein anderes gekoppeltes Terminal nehmen, wenn es eins gibt.</li>
              <li>Später in Ruhe: SumUp-Hilfe unter <strong>help.sumup.com</strong> oder in der SumUp-App.</li>
            </ul>`,
        },
      ],
    },
    koppeln: {
      title: 'Terminal koppeln',
      steps: [
        {
          title: 'Terminal an und im Internet',
          kinds: ['wlan'],
          text: html`<ol>
              <li>Terminal einschalten (Ein-/Aus-Taste kurz drücken).</li>
              <li>Oben muss ein WLAN- oder Mobilfunk-Zeichen stehen. Sonst <strong>Menü → Verbindungen → WLAN</strong>, Stand-WLAN wählen und das Passwort von unten eintippen.</li>
            </ol>`,
        },
        {
          title: 'Mit dem richtigen SumUp-Konto angemeldet?',
          kinds: ['sumup', 'pin'],
          text: html`<p>Terminal und Server müssen <strong>dasselbe SumUp-Konto</strong> nutzen. Zeigt das Terminal eine Anmeldeseite oder ein anderes Konto, mit den Zugangsdaten von unten anmelden.</p>
            <p class="small muted">Das Konto des Servers ist beim Start festgelegt (SUMUP_API_KEY bzw. SUMUP_ACCOUNTS). Kassieren mehrere Verkäufer mit eigenen Konten, braucht jeder sein eigenes Terminal.</p>`,
        },
        {
          title: 'Code am Terminal holen und hier eintippen',
          kinds: [],
          pair: true,
          text: html`<ol>
              <li>Am Terminal <strong>Menü → Verbindungen → API → Verbinden</strong>.</li>
              <li>Das Terminal zeigt einen <strong>Kopplungscode</strong>. Er gilt etwa 5 Minuten.</li>
              <li>Code unten eintippen und „Koppeln“ tippen. Das Terminal bestätigt kurz und geht zurück auf den Startbildschirm.</li>
            </ol>
            <p class="small muted">Steht dort „Trennen“ statt „Verbinden“, ist das Terminal schon gekoppelt, vielleicht mit einem anderen Programm. Nur wenn es hier trotzdem nicht geht: „Trennen“ und danach „Verbinden“.</p>`,
        },
      ],
    },
    neustart: {
      title: 'Terminal neu starten',
      steps: [
        {
          title: 'Ausschalten und wieder einschalten',
          kinds: [],
          text: html`<ol>
              <li>Die <strong>Ein-/Aus-Taste etwa 8 Sekunden gedrückt halten</strong>, bis das SumUp-Logo erscheint. Dann loslassen.</li>
              <li>Reagiert gar nichts: ans Ladekabel stellen, eine Minute warten, noch einmal.</li>
            </ol>
            <p class="small muted">Läuft gerade ein Update (Fortschrittsbalken bewegt sich), nicht ausschalten, sondern warten.</p>`,
        },
        {
          title: 'PIN oder Anmeldung, falls gefragt',
          kinds: ['pin', 'sumup'],
          text: html`<p>Fragt das Terminal nach dem Start nach einer PIN, einem Code oder der Anmeldung, stehen die Zugangsdaten unten.</p>`,
        },
        {
          title: 'Internet und Zustand prüfen',
          kinds: ['wlan'],
          text: html`<p>Nach etwa 30 Sekunden ist der Startbildschirm da und das WLAN verbindet sich von selbst. Oben <strong>„Zustand prüfen“</strong> tippen. Steht das Terminal auf „online“, ist alles gut.</p>
            <p>Bleibt es offline: <button class="btn btn-sm" data-th-flow="stoerung">Störung Schritt für Schritt suchen</button></p>`,
        },
      ],
    },
  };

  let st = null; // { eventId, flow, step, data, checking, showing:Set, pairMsg, pairBusy }
  let host = null;

  function open({ eventId, flow = 'start' } = {}) {
    if (!host) {
      host = document.createElement('div');
      host.id = 'terminalHilfe';
      document.body.appendChild(host);
      host.addEventListener('click', onClick);
      host.addEventListener('submit', onSubmit);
    }
    st = { eventId, flow, step: 0, data: null, checking: false, showing: new Set(), pairMsg: null, pairBusy: false, replaceId: '' };
    render();
    check();
  }
  function close() { if (host) host.innerHTML = ''; st = null; }

  async function check() {
    if (!st) return;
    st.checking = true; render();
    try {
      st.data = await api(`/api/bar/terminal-hilfe${st.eventId ? `?eventId=${encodeURIComponent(st.eventId)}` : ''}`, { timeout: 45000 });
      st.checkedAt = new Date();
    } catch (err) { st.error = err.message; }
    if (!st) return;
    st.checking = false; render();
  }

  function statusBox() {
    const d = st.data;
    if (!d) return html`<div class="card th-status muted">${st.checking ? 'Prüfe Terminals bei SumUp …' : (st.error || '')}</div>`;
    const server = d.serverOk === false ? html`<span class="pill pill-danger">Server erreicht SumUp nicht (kein Internet am Laptop?)</span>`
      : d.serverOk ? html`<span class="pill">Server erreicht SumUp</span>`
        : !d.configured ? html`<span class="pill pill-warn">Kein SumUp-Zugang am Server eingerichtet</span>` : '';
    const rows = d.readers.map((r) => html`<li class="th-reader"><strong>${r.name || 'Terminal'}</strong>${r.seller ? html` <span class="small muted">(${r.seller})</span>` : ''}: ${r.error
      ? html`<span class="th-bad">${r.error}</span>`
      : r.online ? html`<span class="th-ok">online</span>${r.battery != null ? html` · Akku ${r.battery} %${r.battery < 15 ? ' ⚠ bitte laden' : ''}` : ''}` : html`<span class="th-bad">offline</span>`}</li>`);
    return html`<div class="card th-status stack" style="gap:.4rem">
      <div class="row" style="flex-wrap:wrap">${server}<span class="spacer"></span><button class="btn btn-sm" data-th="check" ${st.checking ? 'disabled' : ''}>${st.checking ? 'Prüfe …' : '↻ Zustand prüfen'}</button></div>
      ${d.readers.length ? html`<ul class="th-readers">${rows}</ul>` : html`<p class="small muted" style="margin:0">In dieser Veranstaltung ist noch kein Terminal gekoppelt.</p>`}
      ${st.checkedAt ? html`<span class="small muted">Geprüft ${st.checkedAt.toLocaleTimeString('de-DE')}</span>` : ''}
    </div>`;
  }

  function zugangCard(z) {
    const shown = st.showing.has(z.id);
    return html`<div class="card th-zugang" style="box-shadow:none;border:1px solid var(--line)">
      <div class="row" style="flex-wrap:wrap"><strong>${z.label || KIND_LABEL[z.kind]}</strong><span class="pill">${KIND_LABEL[z.kind] || ''}</span>${z.ort ? html`<span class="small muted">${z.ort}</span>` : ''}</div>
      ${z.user ? html`<div class="row th-line"><span class="small muted">${z.kind === 'wlan' ? 'Netzname' : z.kind === 'sumup' ? 'E-Mail / Benutzer' : 'Benutzer'}</span><code class="th-value">${z.user}</code><button class="btn btn-sm btn-ghost" data-th-copy="${z.user}">Kopieren</button></div>` : ''}
      ${z.secret ? html`<div class="row th-line"><span class="small muted">${z.kind === 'pin' ? 'PIN / Code' : 'Passwort'}</span><code class="th-value th-secret">${shown ? z.secret : '••••••••'}</code><button class="btn btn-sm" data-th-show="${z.id}">${shown ? 'Verbergen' : 'Zeigen'}</button><button class="btn btn-sm btn-ghost" data-th-copy="${z.secret}">Kopieren</button></div>` : ''}
      ${z.note ? html`<div class="small" style="white-space:pre-wrap">${z.note}</div>` : ''}
    </div>`;
  }

  function zugaengeFor(kinds) {
    if (!kinds || !kinds.length) return '';
    const d = st.data;
    if (!d) return '';
    const list = d.zugaenge.filter((z) => kinds.includes(z.kind));
    const names = kinds.map((k) => KIND_LABEL[k]).join(', ');
    if (!list.length) return html`<p class="small muted">Keine Zugangsdaten (${names}) hinterlegt${d.admin ? html`. <a href="/admin#zugaenge" data-th-admin>In der Administration unter „🔑 Zugangsdaten“ eintragen</a>` : ' oder nicht für die Bar freigegeben (Administration → 🔑 Zugangsdaten)'}.</p>`;
    return html`<div class="stack" style="gap:.5rem"><h4 style="margin:.5rem 0 0">Zugangsdaten${d.ort ? html` <span class="small muted">(${d.ort} und überall)</span>` : ''}</h4>${list.map(zugangCard)}</div>`;
  }

  function pairForm() {
    const d = st.data || { readers: [], orgs: [] };
    const orgs = d.orgs.filter((o) => o.account);
    return html`<form class="stack th-pair" id="thPair">
      <label class="f"><span><strong>Kopplungscode vom Terminal</strong></span><input name="code" required maxlength="20" autocapitalize="characters" autocomplete="off" spellcheck="false" inputmode="text" style="font-size:1.6rem;letter-spacing:.15em;text-transform:uppercase"></label>
      ${d.readers.length ? html`<label class="f"><span>Welches Terminal ist das?</span><select name="replaceId">
        <option value="">ein neues Terminal</option>
        ${d.readers.map((r) => html`<option value="${r.id}" ${st.replaceId === r.id ? 'selected' : ''}>ersetzt „${r.name}“${r.online ? '' : ' (offline)'}</option>`)}
      </select><small>„ersetzt …“ behält Name, Verkäufer und Station; nur die Kopplung ist neu.</small></label>` : ''}
      <label class="f th-new"><span>Name für ein neues Terminal</span><input name="name" maxlength="40" placeholder="z. B. Solo Bar"></label>
      ${orgs.length > 1 ? html`<label class="f th-new"><span>Kassiert für</span><select name="sellerOrgId"><option value="">alle Verkäufer (ein Konto)</option>${orgs.map((o) => html`<option value="${o.id}">${o.name}</option>`)}</select></label>` : ''}
      <div class="row"><button class="btn btn-primary" ${st.pairBusy ? 'disabled' : ''}>${st.pairBusy ? 'Kopple …' : '🔗 Koppeln'}</button></div>
      ${st.pairMsg ? html`<div class="banner ${st.pairMsg.ok ? '' : 'banner-danger'}" style="margin:0">${st.pairMsg.text}</div>` : ''}
    </form>`;
  }

  function viewStart() {
    return html`<p>Was ist los? Tippe an, was passt. Die Hilfe führt dich Schritt für Schritt durch.</p>
      <div class="th-menu">
        <button class="btn btn-lg" data-th-flow="stoerung">⚠️ Terminal geht nicht<small>offline, Betrag kommt nicht an, Fehlermeldung</small></button>
        <button class="btn btn-lg" data-th-flow="koppeln">🔗 Terminal koppeln<small>neues Terminal oder Kopplung verloren</small></button>
        <button class="btn btn-lg" data-th-flow="neustart">🔄 Terminal neu starten<small>hängt, reagiert nicht</small></button>
        <button class="btn btn-lg" data-th-flow="zugaenge">🔑 Zugangsdaten zeigen<small>WLAN, SumUp-Anmeldung, PINs</small></button>
      </div>`;
  }

  function viewZugaenge() {
    const d = st.data;
    if (!d) return '';
    return d.zugaenge.length ? html`<div class="stack" style="gap:.5rem">${d.zugaenge.map(zugangCard)}</div>`
      : zugaengeFor(['wlan', 'sumup', 'pin', 'sonstiges']);
  }

  function viewStep() {
    const f = FLOWS[st.flow];
    const s = f.steps[st.step];
    const last = st.step === f.steps.length - 1;
    const anyOnline = st.data && st.data.readers.some((r) => r.online);
    return html`<div class="th-progress small muted">Schritt ${st.step + 1} von ${f.steps.length}</div>
      <h3 style="margin:.2rem 0 .5rem">${s.title}</h3>
      <div class="th-text">${s.text}</div>
      ${s.pair ? pairForm() : ''}
      ${zugaengeFor(s.kinds)}
      <div class="sheet-actions">
        ${st.step > 0 ? html`<button class="btn" data-th="back">← Zurück</button>` : html`<button class="btn" data-th-flow="start">← Übersicht</button>`}
        ${st.flow === 'stoerung' && anyOnline && st.step < f.steps.length - 1 ? html`<button class="btn" data-th="solved">✓ Geht wieder</button>` : ''}
        ${!last ? html`<button class="btn btn-primary" data-th="next">${st.flow === 'stoerung' ? 'Hat nicht geholfen, weiter →' : 'Erledigt, weiter →'}</button>` : html`<button class="btn btn-primary" data-th="close">Fertig</button>`}
      </div>`;
  }

  function render() {
    if (!host || !st) return;
    const title = st.flow === 'start' ? '🛠 Terminal-Hilfe' : st.flow === 'zugaenge' ? '🔑 Zugangsdaten' : `🛠 ${FLOWS[st.flow].title}`;
    const body = st.flow === 'start' ? viewStart() : st.flow === 'zugaenge' ? viewZugaenge() : viewStep();
    // Scrollstelle bei Neuzeichnen (z. B. nach der Prüfung) behalten
    const old = host.querySelector('.sheet');
    const top = old ? old.scrollTop : 0;
    const focusName = document.activeElement && host.contains(document.activeElement) ? document.activeElement.name : null;
    const values = {};
    host.querySelectorAll('#thPair [name]').forEach((el) => { values[el.name] = el.value; });
    host.innerHTML = String(html`<div class="sheet-backdrop" data-th-backdrop><div class="sheet stack th-sheet" role="dialog" aria-label="${title}">
      <div class="row"><h2 style="margin:0;font-size:1.5rem">${title}</h2><span class="spacer"></span>${st.flow !== 'start' ? html`<button class="btn btn-sm btn-ghost" data-th-flow="start">Übersicht</button>` : ''}<button class="btn btn-sm" data-th="close" aria-label="Schließen">✕</button></div>
      ${statusBox()}
      ${body}
    </div></div>`);
    const sheet = host.querySelector('.sheet');
    if (sheet) sheet.scrollTop = top;
    host.querySelectorAll('#thPair [name]').forEach((el) => { if (values[el.name] != null && el.tagName !== 'SELECT') el.value = values[el.name]; });
    if (focusName) { const el = host.querySelector(`#thPair [name="${focusName}"]`); if (el) el.focus(); }
    if (st.pairMsg && st.pairMsg.ok) { const c = host.querySelector('#thPair [name="code"]'); if (c) c.value = ''; }
    if (st.scrollToMsg) { st.scrollToMsg = false; const m = host.querySelector('.th-pair .banner'); if (m) m.scrollIntoView({ block: 'center' }); }
  }

  async function onClick(e) {
    if (e.target.matches('[data-th-backdrop]')) { close(); return; }
    const b = e.target.closest('[data-th],[data-th-flow],[data-th-show],[data-th-copy]');
    if (!b) return;
    if (b.dataset.thFlow) { st.flow = b.dataset.thFlow; st.step = 0; st.pairMsg = null; render(); host.querySelector('.sheet').scrollTop = 0; return; }
    if (b.dataset.thShow) { if (st.showing.has(b.dataset.thShow)) st.showing.delete(b.dataset.thShow); else st.showing.add(b.dataset.thShow); render(); return; }
    if (b.dataset.thCopy !== undefined) {
      try { await CB.copy(b.dataset.thCopy); CB.toast('Kopiert.', 'ok', 1500); } catch { CB.toast('Kopieren geht hier nicht, bitte abtippen.', 'error'); }
      return;
    }
    const a = b.dataset.th;
    if (a === 'close') close();
    else if (a === 'check') check();
    else if (a === 'next') { st.step += 1; render(); host.querySelector('.sheet').scrollTop = 0; if (FLOWS[st.flow].steps[st.step].auto) check(); }
    else if (a === 'back') { st.step = Math.max(0, st.step - 1); render(); }
    else if (a === 'solved') { CB.toast('Prima. Zahlung an der Bar noch einmal starten.', 'ok', 4000); close(); }
  }

  async function onSubmit(e) {
    if (e.target.id !== 'thPair') return;
    e.preventDefault();
    const fd = new FormData(e.target);
    st.replaceId = fd.get('replaceId') || '';
    st.pairBusy = true; st.pairMsg = null; render();
    try {
      const r = await api('/api/bar/terminal-hilfe/koppeln', { method: 'POST', timeout: 30000, body: { eventId: st.eventId, pairingCode: fd.get('code'), replaceId: st.replaceId || null, name: fd.get('name'), sellerOrgId: fd.get('sellerOrgId') || null } });
      st.pairMsg = { ok: true, text: `✓ „${r.reader.name}“ ist ${r.reader.replaced ? 'neu ' : ''}gekoppelt. Das Terminal zeigt kurz eine Bestätigung. Gleich wird der Zustand geprüft.` };
      if (typeof TerminalHilfe.onPaired === 'function') TerminalHilfe.onPaired(r);
      st.pairBusy = false; st.scrollToMsg = true;
      await check();
      return;
    } catch (err) {
      st.pairMsg = { ok: false, text: `${err.message} Code abgelaufen? Am Terminal noch einmal „Verbinden“ tippen und den neuen Code nehmen.` };
      st.scrollToMsg = true;
    }
    st.pairBusy = false; render();
  }

  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && st) close(); });

  return { open, close, onPaired: null, FLOWS };
})();
