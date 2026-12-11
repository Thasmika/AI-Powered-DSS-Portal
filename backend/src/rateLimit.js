/**
 * Small in-memory rate limiter (one portal container, so no shared store is needed).
 *
 *   const limit = rateLimit({ windowMs: 60_000, max: 20, key: (req) => req.user.username, message: '...' });
 *   app.post('/api/x', requireAuth, limit, handler);
 *
 * Counts requests per key in a fixed window; over `max` -> 429 with a Retry-After header.
 * Old entries are swept every minute, so the map cannot grow without limit.
 */
function rateLimit({ windowMs, max, key = (req) => req.ip, message = 'Too many requests. Please wait a moment and try again.' }) {
  const hits = new Map();
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
  }, 60_000);
  sweep.unref();

  return function limiter(req, res, next) {
    const now = Date.now();
    const k = String(key(req) || req.ip);
    let entry = hits.get(k);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(k, entry);
    }
    entry.count += 1;
    if (entry.count > max) {
      res.setHeader('Retry-After', Math.ceil((entry.resetAt - now) / 1000));
      return res.status(429).json({ error: message });
    }
    next();
  };
}

module.exports = { rateLimit };
