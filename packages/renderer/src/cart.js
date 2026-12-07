import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// The pickup list lives in a signed, HttpOnly cookie: no server state, so it scales with the
// renderer, and the browser holds only SKUs + quantities — prices are always looked up server-side.
// The signature stops junk or tampered payloads from ever reaching the gateway.

export const COOKIE = 'cs_cart';
const MAX_LINES = 50;
const MAX_QTY = 99;
// Sold-by-weight lines carry the weight in lb (the register prices them as 1 × price per lb × weight).
export const MIN_WEIGHT = 0.25;
export const MAX_WEIGHT = 25;

/** A weight in lb, rounded to 0.01 and kept within 0.25–25; null when not a usable number. */
export function cleanWeight(w) {
    const n = Number.parseFloat(String(w ?? ''));
    if (!Number.isFinite(n) || n <= 0) return null;
    return Math.round(Math.min(MAX_WEIGHT, Math.max(MIN_WEIGHT, n)) * 100) / 100;
}

export function cartSecret(env = process.env) {
    // One secret per tenant (set in its env). Without one, a random per-process secret: carts then
    // reset on restart, which is acceptable for a preview but not for production (documented).
    return env.STOREFRONT_COOKIE_SECRET || randomBytes(32).toString('hex');
}

function sign(payload, secret) {
    return createHmac('sha256', secret).update(payload).digest('base64url');
}

export function encodeCart(lines, secret) {
    const payload = Buffer.from(JSON.stringify(lines.map((l) => (l.weight ? [l.sku, l.quantity, l.weight] : [l.sku, l.quantity])))).toString('base64url');
    return `${payload}.${sign(payload, secret)}`;
}

export function decodeCart(value, secret) {
    if (typeof value !== 'string' || !value.includes('.') || value.length > 6000) return [];
    const [payload, sig] = value.split('.', 2);
    const expected = Buffer.from(sign(payload, secret));
    const given = Buffer.from(sig || '');
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return [];
    try {
        const raw = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
        return normalize(Array.isArray(raw) ? raw.map((r) => ({ sku: r?.[0], quantity: r?.[1], weight: r?.[2] })) : []);
    } catch {
        return [];
    }
}

export function normalize(lines) {
    const map = new Map();
    for (const l of lines) {
        const sku = typeof l?.sku === 'string' ? l.sku.trim() : '';
        if (!sku || sku.length > 64) continue;
        const w = cleanWeight(l?.weight);
        const q = w ? 1 : Number.parseInt(String(l?.quantity), 10);
        if (!Number.isFinite(q) || q <= 0) continue;
        if (!map.has(sku) && map.size >= MAX_LINES) continue;
        const prev = map.get(sku);
        if (w) map.set(sku, { quantity: 1, weight: cleanWeight((prev?.weight || 0) + w) });   // adding more of a weighed item adds weight
        else map.set(sku, { quantity: Math.min(MAX_QTY, (prev && !prev.weight ? prev.quantity : 0) + q) });
    }
    return [...map].map(([sku, v]) => (v.weight ? { sku, quantity: 1, weight: v.weight } : { sku, quantity: v.quantity }));
}

/** Set a line to an exact quantity, or (weighed items) an exact weight; 0 removes it. */
export function setLine(lines, sku, quantity, weight) {
    const hasWeight = weight !== undefined && weight !== null && weight !== '';
    const w = hasWeight ? cleanWeight(weight) : null;
    const q = hasWeight ? (w ? 1 : 0) : Math.max(0, Math.min(MAX_QTY, Number.parseInt(String(quantity), 10) || 0));
    if (q === 0) return lines.filter((l) => l.sku !== sku);
    const next = w ? { sku, quantity: 1, weight: w } : { sku, quantity: q };
    // keep the line where it is in the list (a changed quantity must not jump to the end)
    const i = lines.findIndex((l) => l.sku === sku);
    if (i < 0) return normalize([...lines, next]);
    return lines.map((l, j) => (j === i ? next : l));
}

/** Same-site check for every state-changing request (with the SameSite=Lax cookie this blocks CSRF). */
export function sameOrigin(req) {
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
    const src = req.headers.origin || req.headers.referer;
    if (!src || !host) return false;
    try { return new URL(src).host.toLowerCase() === host; } catch { return false; }
}

/** Only same-site relative paths may be returned to after a form post. */
export function safeReturn(path, fallback) {
    const p = typeof path === 'string' ? path : '';
    return p.startsWith('/') && !p.startsWith('//') && !p.includes('\\') && p.length < 500 ? p : fallback;
}
