import { randomBytes } from 'node:crypto';

// Headers every store page carries (spec §13). Scripts run only with this response's nonce;
// plugin origins are added to the CSP per company in R6 from their declared origins.
export function securityHeaders({ nonce, scriptOrigins = [], connectOrigins = [], frameOrigins = [], styleOrigins = [], fontOrigins = [], ancestorOrigins = [] } = {}) {
    const csp = [
        "default-src 'self'",
        `script-src 'self' 'nonce-${nonce}' ${scriptOrigins.join(' ')}`.trim(),
        `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com ${styleOrigins.join(' ')}`.trim(),
        `font-src 'self' https://fonts.gstatic.com ${fontOrigins.join(' ')}`.trim(),
        "img-src 'self' data: https:",
        `connect-src 'self' ${connectOrigins.join(' ')}`.trim(),
        `frame-src 'self' ${frameOrigins.join(' ')}`.trim(),
        `frame-ancestors 'self' ${ancestorOrigins.join(' ')}`.trim(),
        "base-uri 'self'",
        "form-action 'self'",
        "object-src 'none'",
        'upgrade-insecure-requests',
    ].join('; ');
    return {
        'content-security-policy': csp,
        'strict-transport-security': 'max-age=63072000; includeSubDomains; preload',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'strict-origin-when-cross-origin',
        'permissions-policy': 'camera=(self), microphone=(), geolocation=(self), payment=()',
        'cross-origin-opener-policy': 'same-origin',
    };
}

export function newNonce() { return randomBytes(16).toString('base64'); }
