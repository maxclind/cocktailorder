'use strict';
// Ratenbegrenzung hinter einer kleinen Schnittstelle:
//   limiter.hit(key, max, windowMs) → true (erlaubt) | false (zu viele)
//   limiter.reset(key), limiter.size(), limiter.close()
// Lokal reicht der Speicher im Prozess. Für den Onlinebetrieb mit mehreren Serverprozessen lässt sich
// hier eine gemeinsame Ablage (z. B. Redis oder die Datenbank) einsetzen, ohne app.js anzufassen.

function createMemoryRateLimiter({ sweepMs = 60_000, maxKeys = 50_000 } = {}) {
  const buckets = new Map(); // key → { hits: number[], windowMs }
  function hit(key, max, windowMs, now = Date.now()) {
    const b = buckets.get(key) || { hits: [], windowMs };
    b.windowMs = Math.max(b.windowMs, windowMs);
    b.hits = b.hits.filter((t) => now - t < windowMs);
    if (b.hits.length >= max) { buckets.set(key, b); return false; }
    b.hits.push(now);
    // Schutz gegen sehr viele verschiedene Schlüssel: die ältesten verwerfen.
    if (!buckets.has(key) && buckets.size >= maxKeys) buckets.delete(buckets.keys().next().value);
    buckets.set(key, b);
    return true;
  }
  function sweep(now = Date.now()) {
    for (const [k, b] of buckets) {
      b.hits = b.hits.filter((t) => now - t < b.windowMs);
      if (!b.hits.length) buckets.delete(k);
    }
  }
  const timer = setInterval(sweep, sweepMs);
  timer.unref();
  return {
    kind: 'memory',
    hit,
    sweep,
    reset: (key) => buckets.delete(key),
    size: () => buckets.size,
    close: () => clearInterval(timer),
  };
}

function createRateLimiter({ kind = 'memory', ...opts } = {}) {
  if (kind === 'memory') return createMemoryRateLimiter(opts);
  throw new Error(`Unbekannte Ratenbegrenzung „${kind}“. Möglich ist derzeit: memory.`);
}

module.exports = { createRateLimiter, createMemoryRateLimiter };
