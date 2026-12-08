'use strict';
(() => {
  const params = new URLSearchParams(location.search);
  const need = params.get('need') === 'admin' ? 'admin' : null;
  const rawNext = params.get('next') || '/bar';
  const next = rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : '/bar';
  const f = document.getElementById('f');
  const err = document.getElementById('err');
  const input = document.getElementById('password');
  if (need === 'admin' || next.startsWith('/admin') || next.startsWith('/poster')) {
    document.getElementById('title').textContent = 'Administration';
    document.getElementById('hint').textContent = 'Bitte das Admin-Passwort eingeben.';
  } else {
    document.getElementById('title').textContent = 'Bar & Ausgabe';
  }
  document.getElementById('toggle').addEventListener('click', (e) => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    e.target.textContent = show ? 'Verbergen' : 'Zeigen';
    input.focus();
  });
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.classList.add('hidden');
    try {
      const adminTarget = need === 'admin' || next.startsWith('/admin') || next.startsWith('/poster');
      await CB.api('/api/login', { method: 'POST', body: { password: input.value, need: adminTarget ? 'admin' : undefined, device: navigator.platform } });
      location.href = next;
    } catch (ex) {
      err.textContent = ex.message;
      err.classList.remove('hidden');
      input.select();
    }
  });
})();
