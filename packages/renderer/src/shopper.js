import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// F16 shopper session. The cookie holds only who signed in (customer id + first name), a random
// session id and an expiry, signed with the store's secret. HttpOnly + Secure + SameSite=Lax; a new
// session id on every sign-in. No token from customer-service ever reaches the browser.
export const SHOPPER_COOKIE = 'cs_shopper';
export const SESSION_SECONDS = 60 * 60 * 24 * 14;

const sign = (payload, secret) => createHmac('sha256', `${secret}:shopper`).update(payload).digest('base64url');

export function encodeShopper({ customerId, firstName }, secret, now = Date.now()) {
    const body = { c: String(customerId), n: firstName ? String(firstName).slice(0, 40) : null,
        s: randomBytes(9).toString('base64url'), e: Math.floor(now / 1000) + SESSION_SECONDS };
    const payload = Buffer.from(JSON.stringify(body)).toString('base64url');
    return `${payload}.${sign(payload, secret)}`;
}

export function decodeShopper(value, secret, now = Date.now()) {
    if (typeof value !== 'string' || value.length > 600 || !value.includes('.')) return null;
    const [payload, sig] = value.split('.', 2);
    const expected = Buffer.from(sign(payload, secret));
    const given = Buffer.from(sig || '');
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
    try {
        const b = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
        if (!b?.c || !b?.e || b.e * 1000 < now) return null;
        return { customerId: String(b.c), firstName: b.n || null, sessionId: b.s };
    } catch {
        return null;
    }
}

/** Fixed-window limiter per key (IP), in memory per renderer instance; the WAF limits across them. */
export function limiter(max, windowMs) {
    const hits = new Map();
    return (key, now = Date.now()) => {
        const h = hits.get(key);
        if (!h || now - h.start > windowMs) { hits.set(key, { start: now, n: 1 }); if (hits.size > 10000) hits.clear(); return true; }
        h.n++;
        return h.n <= max;
    };
}
