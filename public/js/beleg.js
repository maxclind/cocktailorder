'use strict';
// Beleg für Gäste unter /beleg/<token>. Freiwillig und ohne TSE: Die App nimmt kein Bargeld an
// und ist deshalb keine Kasse im Sinne von § 146a AO. Bezahlt wurde per Karte über SumUp.

(() => {
  const { html, api } = CB;
  const app = document.getElementById('app');
  const token = location.pathname.split('/').pop();
  const fmtDate = (iso) => new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const pct = (r) => (r == null ? '' : `${r} %`);

  function render(r) {
    const money = (c) => new Intl.NumberFormat('de-DE', { style: 'currency', currency: r.currency || 'EUR' }).format((c || 0) / 100);
    app.innerHTML = String(html`
      <h1>Beleg ${r.number}</h1>
      ${r.test ? html`<p class="pill pill-warn">Testbestellung, kein echter Verkauf</p>` : ''}
      <p class="muted">${r.eventName} · ${fmtDate(r.paidAt)}</p>
      ${r.sellers.map((s) => html`<section class="receipt-seller">
        <h2>${s.name}</h2>
        ${s.address ? html`<p class="receipt-address">${s.address}</p>` : ''}
        ${s.taxId ? html`<p class="small muted">Steuernummer/USt-IdNr.: ${s.taxId}</p>` : ''}
        <table class="receipt-table">
          <thead><tr><th>Menge</th><th>Artikel</th><th class="num">Einzelpreis</th><th class="num">Betrag</th><th class="num">USt</th></tr></thead>
          <tbody>${s.lines.map((l) => html`<tr><td>${l.quantity}×</td><td>${l.name}${l.discountCents > 0 ? html`<div class="small muted">Listenpreis ${money(l.listPriceCents)}, ${l.discountLabel}</div>` : ''}</td><td class="num">${money(l.unitCents)}</td><td class="num">${money(l.totalCents)}</td><td class="num">${pct(l.vatRate)}</td></tr>`)}</tbody>
          <tfoot><tr><th colspan="3">Summe</th><th class="num">${money(s.totalCents)}</th><th></th></tr></tfoot>
        </table>
        ${s.vat.length ? html`<p class="small muted">${s.vat.map((v) => (v.vatRate == null ? `ohne Steuersatz: ${money(v.grossCents)}` : `enthält ${pct(v.vatRate)} USt ${money(v.vatCents)} auf netto ${money(v.netCents)}`)).join(' · ')}</p>` : ''}
      </section>`)}
      ${r.free.length ? html`<p class="small muted">Kostenlos dazu: ${r.free.map((f) => `${f.quantity > 1 ? `${f.quantity}× ` : ''}${f.name}${f.sponsors.length ? ` (spendiert von ${f.sponsors.join(' & ')})` : ''}`).join(', ')}</p>` : ''}
      <p class="receipt-total">Bezahlt: <strong>${money(r.totalCents)}</strong></p>
      <p class="small">Zahlart: ${r.method || 'Karte'}${r.transactionCode ? html` · SumUp-Transaktion ${r.transactionCode}` : ''}</p>
      ${r.depositReturns.map((d) => html`<p class="small">Pfand zurück am ${fmtDate(d.at)}: ${d.units} Stück, ${money(d.cents)} (${d.method})</p>`)}
      ${r.depositReturns.length ? html`<p class="small">Die Gutschrift auf der Karte kann einige Tage dauern. Dieser Beleg ist der Nachweis der Rückgabe.</p>` : ''}
      ${(r.depositDonations || []).map((d) => html`<p class="small">Pfand gespendet am ${fmtDate(d.at)}: ${d.units} Stück, ${money(d.cents)} (bleibt beim Stand, keine Erstattung)</p>`)}
      ${r.depositReturns.length ? html`<p class="receipt-total">Endbetrag nach Pfandrückgabe: <strong>${money(r.totalCents - r.depositReturns.reduce((n, d) => n + (d.cents || 0), 0))}</strong></p>` : ''}
      ${r.depositOpenUnits ? html`<p class="small muted">Pfand für ${r.depositOpenUnits} Stück gibt es an der Theke gegen diesen Beleg zurück, auf deine Karte.</p>` : ''}
      ${r.status === 'refunded' ? html`<p class="banner banner-warn">Erstattet${r.refundedAt ? ` am ${fmtDate(r.refundedAt)}` : ''}${r.refundReason ? `: ${r.refundReason}` : ''}</p>` : ''}
      <p class="small muted receipt-note">Kartenzahlung über SumUp. Den Zahlungsbeleg von SumUp gibt es zusätzlich am Kartenterminal.</p>
      <p class="no-print"><button class="btn" type="button" id="printBtn">Drucken oder als PDF sichern</button></p>`);
    const b = document.getElementById('printBtn');
    if (b) b.addEventListener('click', () => window.print());
  }

  api(`/api/receipt/${encodeURIComponent(token)}`)
    .then((d) => render(d.receipt))
    .catch((err) => { app.innerHTML = String(html`<h1>Beleg</h1><p>${err.message || 'Beleg nicht gefunden.'}</p>`); });
})();
