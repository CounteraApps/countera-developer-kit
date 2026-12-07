// Small in-memory rate limit for form posts that create something (pickup lists). Per renderer
// instance; the WAF rate limits (spec §13) sit in front of this in production.

export function createLimiter({ limit = 5, windowMs = 10 * 60_000, max = 10_000 } = {}) {
    const hits = new Map();
    return function allow(key, now = Date.now()) {
        const recent = (hits.get(key) || []).filter((t) => now - t < windowMs);
        if (recent.length >= limit) { hits.set(key, recent); return false; }
        recent.push(now);
        hits.set(key, recent);
        if (hits.size > max) hits.delete(hits.keys().next().value);
        return true;
    };
}
