'use strict';
// Hilfeseiten: Themen aus help-content.js, Auswahl über #thema in der Adresse.
(() => {
  const { html, raw, esc } = CB;
  const H = window.CB_HELP;
  const nav = document.getElementById('helpNav');
  const main = document.getElementById('helpMain');

  // Kleines Format: Absätze, „## “ Überschrift, „- “ Liste, **fett**
  function render(text) {
    const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    return text.split(/\n{2,}/).map((block) => {
      const lines = block.split('\n');
      if (lines[0].startsWith('## ')) {
        const rest = lines.slice(1).join('\n');
        return `<h2>${inline(lines[0].slice(3))}</h2>${rest ? render(rest) : ''}`;
      }
      if (lines.every((l) => l.startsWith('- '))) return `<ul>${lines.map((l) => `<li>${inline(l.slice(2))}</li>`).join('')}</ul>`;
      return `<p>${lines.map(inline).join('<br>')}</p>`;
    }).join('');
  }

  function show() {
    const id = decodeURIComponent(location.hash.slice(1)) || H.topics[0].id;
    const t = H.topics.find((x) => x.id === id) || H.topics[0];
    document.title = `${t.title} · Hilfe`;
    nav.innerHTML = String(html`<h1>Hilfe</h1>${H.topics.map((x) => html`<a href="#${x.id}" ${x.id === t.id ? raw('aria-current="page"') : ''}>${x.title}</a>`)}
      <p class="small muted">Stand ${H.version}</p>`);
    main.innerHTML = `<h1>${esc(t.title)}</h1>${render(t.text)}`;
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', show);
  show();
})();
