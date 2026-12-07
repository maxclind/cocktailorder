'use strict';
(() => {
  const f = document.getElementById('f');
  const err = document.getElementById('err');
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.classList.add('hidden');
    try {
      await CB.api('/api/login', { method: 'POST', body: { pin: document.getElementById('pin').value, device: navigator.platform } });
      const next = new URLSearchParams(location.search).get('next') || '/bar';
      location.href = next.startsWith('/') && !next.startsWith('//') ? next : '/bar';
    } catch (ex) {
      err.textContent = ex.message;
      err.classList.remove('hidden');
    }
  });
})();
