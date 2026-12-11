'use strict';
// Anschluss an die Cocktailmaschine. Alle Wege melden dieselben Ereignisse, damit die Warteschlange
// in app.js nicht wissen muss, wie die Maschine angebunden ist:
//
//   adapter.prepare(job)  → startet einen Auftrag (wirft, wenn die Maschine beschäftigt ist)
//   adapter.stop()        → bricht den laufenden Auftrag ab
//   adapter.on('progress', { jobId, progress })   0–100
//   adapter.on('done',     { jobId })
//   adapter.on('error',    { jobId, message, code })
//   adapter.on('levels',   [{ name, levelMl, capacityMl }])  Füllstände, wenn die Maschine sie kennt
//   adapter.state()       → { online, busy, glass, jobId }
//
// Wege:
//   simulator  nachgebaute Maschine im Server, zum Ausprobieren und für Tests
//   api        die App spricht die CocktailBerry-API an (Grundgerüst, mit echter Maschine fertigstellen)
//   addon      kein Adapter hier: Ein Addon auf der Maschine holt Aufträge über /api/machine/… ab

const { EventEmitter } = require('node:events');

class SimulatorMachine extends EventEmitter {
  constructor({ durationMs = 8000, steps = 5 } = {}) {
    super();
    this.kind = 'simulator';
    this.durationMs = durationMs;
    this.steps = steps;
    this.glass = true;
    this.online = true;
    this.failNext = null; // Testhilfe: nächster Auftrag schlägt mit dieser Meldung fehl
    this.current = null;
    this.timers = [];
    this.prepared = []; // Protokoll für Tests: was wurde in welcher Form ausgelöst
  }

  state() { return { online: this.online, busy: !!this.current, glass: this.glass, jobId: this.current ? this.current.jobId : null }; }

  async prepare(job) {
    if (!this.online) throw Object.assign(new Error('Maschine nicht erreichbar'), { code: 'offline' });
    if (this.current) throw Object.assign(new Error('Maschine ist beschäftigt'), { code: 'busy' });
    this.prepared.push(job);
    if (job.requireGlass && !this.glass) {
      setImmediate(() => this.emit('error', { jobId: job.jobId, code: 'no_glass', message: 'Kein Glas erkannt. Glas unterstellen und erneut senden.' }));
      return;
    }
    if (this.failNext) {
      const message = this.failNext;
      this.failNext = null;
      setImmediate(() => this.emit('error', { jobId: job.jobId, code: 'failed', message }));
      return;
    }
    this.current = job;
    const step = this.durationMs / this.steps;
    for (let i = 1; i <= this.steps; i++) {
      this.timers.push(setTimeout(() => {
        if (!this.current || this.current.jobId !== job.jobId) return;
        if (i < this.steps) this.emit('progress', { jobId: job.jobId, progress: Math.round((i / this.steps) * 100) });
        else { this.current = null; this.timers = []; this.emit('done', { jobId: job.jobId }); }
      }, Math.round(step * i)));
    }
  }

  async stop() {
    const job = this.current;
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    this.current = null;
    if (job) this.emit('error', { jobId: job.jobId, code: 'stopped', message: 'An der Maschine abgebrochen.' });
  }

  close() { for (const t of this.timers) clearTimeout(t); this.timers = []; this.removeAllListeners(); }
}

// Direkte Anbindung an CocktailBerry (Weg A). Endpunkte laut Quellcode von CocktailBerry 4.x:
//   GET  /api/cocktails                       Cocktails mit id und name
//   GET  /api/bottles                         Flaschen mit Zutat und Füllstand
//   POST /api/cocktails/prepare/{id}          { volume, alcohol_factor, is_virgin }
//   POST /api/cocktails/prepare/stop
//   WS   /api/cocktails/ws/prepare/status     Fortschritt
// Anmeldung und genaue Antwortformate sind ohne Maschine nicht geprüft. Deshalb ist dieser Weg
// bewusst schlicht und meldet klar, wenn etwas nicht passt. Fertigstellen, sobald eine Maschine da ist.
class CocktailBerryApiMachine extends EventEmitter {
  constructor({ url, password = '', authHeader = 'x-master-key', fetchImpl = globalThis.fetch, pollMs = 30000 } = {}) {
    super();
    this.kind = 'api';
    this.url = String(url || '').replace(/\/+$/, '');
    this.headers = { 'Content-Type': 'application/json', ...(password ? { [authHeader]: password } : {}) };
    this.fetch = fetchImpl;
    this.current = null;
    this.online = false;
    this.ws = null;
    this.ids = new Map();
    this.pollTimer = setInterval(() => this.refresh().catch(() => {}), pollMs);
    this.pollTimer.unref();
    this.refresh().catch(() => {});
  }

  state() { return { online: this.online, busy: !!this.current, glass: null, jobId: this.current ? this.current.jobId : null }; }

  async call(method, path, body) {
    const res = await this.fetch(`${this.url}${path}`, { method, headers: this.headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000) });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!res.ok) throw Object.assign(new Error((data && (data.detail || data.message)) || `CocktailBerry antwortet mit ${res.status}`), { code: res.status === 401 || res.status === 403 ? 'auth' : 'failed', status: res.status });
    return data;
  }

  async refresh() {
    try {
      const cocktails = await this.call('GET', '/api/cocktails?only_possible=false');
      this.ids = new Map((Array.isArray(cocktails) ? cocktails : []).map((c) => [String(c.name).trim().toLowerCase(), c.id]));
      const bottles = await this.call('GET', '/api/bottles');
      this.online = true;
      const levels = (Array.isArray(bottles) ? bottles : []).filter((b) => b.ingredient && b.ingredient.name).map((b) => ({
        name: b.ingredient.name, levelMl: b.ingredient.fill_level, capacityMl: b.ingredient.bottle_volume,
      }));
      if (levels.length) this.emit('levels', levels);
    } catch (err) {
      this.online = false;
      throw err;
    }
  }

  async prepare(job) {
    if (this.current) throw Object.assign(new Error('Maschine ist beschäftigt'), { code: 'busy' });
    const id = this.ids.get(String(job.cocktailName).trim().toLowerCase());
    if (id == null) throw Object.assign(new Error(`„${job.cocktailName}“ gibt es auf der Maschine nicht. Namen in beiden Programmen angleichen.`), { code: 'unknown_cocktail' });
    this.current = job;
    try {
      await this.call('POST', `/api/cocktails/prepare/${id}`, { volume: job.volumeMl, alcohol_factor: job.alcoholFactor, is_virgin: job.virgin });
    } catch (err) {
      this.current = null;
      throw err;
    }
    this.watch(job);
  }

  // Fortschritt über WebSocket (Node 22 hat einen eingebauten WebSocket-Client)
  watch(job) {
    if (typeof WebSocket !== 'function') return;
    const wsUrl = `${this.url.replace(/^http/, 'ws')}/api/cocktails/ws/prepare/status`;
    try {
      this.ws = new WebSocket(wsUrl);
      this.ws.onmessage = (ev) => {
        let msg = null;
        try { msg = JSON.parse(ev.data); } catch { return; }
        const progress = Number(msg.progress ?? msg.percent);
        const status = String(msg.status || msg.state || '').toLowerCase();
        if (Number.isFinite(progress)) this.emit('progress', { jobId: job.jobId, progress: Math.round(progress) });
        if (['done', 'finished', 'success'].includes(status) || progress >= 100) this.finish(job, null);
        else if (['error', 'failed', 'canceled', 'cancelled', 'interrupted'].includes(status)) this.finish(job, msg.message || msg.detail || 'Abgebrochen');
      };
      this.ws.onerror = () => {};
    } catch { /* ohne Fortschritt weiter */ }
  }

  finish(job, error) {
    if (!this.current || this.current.jobId !== job.jobId) return;
    this.current = null;
    try { this.ws && this.ws.close(); } catch { /* egal */ }
    if (error) this.emit('error', { jobId: job.jobId, code: 'failed', message: String(error) });
    else this.emit('done', { jobId: job.jobId });
    this.refresh().catch(() => {});
  }

  async stop() {
    await this.call('POST', '/api/cocktails/prepare/stop').catch(() => {});
    if (this.current) this.finish(this.current, 'An der Maschine abgebrochen.');
  }

  close() { clearInterval(this.pollTimer); try { this.ws && this.ws.close(); } catch { /* egal */ } this.removeAllListeners(); }
}

function createMachineAdapter(mode, opts = {}) {
  if (mode === 'simulator') return new SimulatorMachine({ durationMs: opts.simMs });
  if (mode === 'api') return new CocktailBerryApiMachine({ url: opts.url, password: opts.password, authHeader: opts.authHeader });
  return null; // off oder addon
}

module.exports = { SimulatorMachine, CocktailBerryApiMachine, createMachineAdapter };
