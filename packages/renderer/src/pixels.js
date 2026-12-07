// Sandboxed pixels (R6): a plugin of type "pixel" with a `worker` file runs in a module web worker — no DOM, no cookies,
// no access to the page. It sees only the events the page posts (page_viewed, product_viewed, search_submitted,
// added_to_cart) and can only send to the origins its manifest declares: the worker script is served with its own CSP
// (connect-src = those origins), so the browser blocks anything else. Those origins never join the page's CSP.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export const WORKER_FILE = /^[a-z0-9][a-z0-9_/-]{0,80}\.js$/;
export const PIXEL_EVENTS = ['page_viewed', 'product_viewed', 'search_submitted', 'added_to_cart'];

/** Read a worker pixel's code at startup: {code, hash} or null. */
export async function loadWorkerCode(pluginDir, m) {
    if (m.type !== 'pixel' || !m.worker || !WORKER_FILE.test(m.worker) || m.worker.includes('..')) return null;
    try {
        const code = await readFile(path.join(pluginDir, m.worker), 'utf8');
        if (code.length > 100_000) return null;
        return { code, hash: createHash('sha256').update(code).digest('hex').slice(0, 16) };
    } catch { return null; }
}

/** The module the browser starts: wraps the plugin's register() with the event bus and a guarded send. */
export function wrapperSource(connectOrigins) {
    return `import register from './code.js';
const ALLOWED = ${JSON.stringify(connectOrigins)};
const ok = (origin) => ALLOWED.some((o) => o.startsWith('https://*.') ? origin.endsWith(o.slice(9)) && origin.startsWith('https://') : origin === o);
const subs = Object.create(null);
let started = false;
const analytics = Object.freeze({ subscribe(name, fn) { if (typeof fn === 'function') (subs[name] = subs[name] || []).push(fn); } });
const init = Object.freeze({ send(url, data) {
  try {
    const u = new URL(url);
    if (!ok(u.origin)) return false;
    fetch(u.href, { method: 'POST', body: typeof data === 'string' ? data : JSON.stringify(data), keepalive: true, credentials: 'omit',
      headers: { 'content-type': 'text/plain' } }).catch(() => {});
    return true;
  } catch { return false; }
} });
self.onmessage = (e) => {
  const m = e.data || {};
  if (m.type === 'init' && !started) { started = true; try { register({ analytics, settings: Object.freeze({ ...(m.settings || {}) }), init }); } catch {} }
  else if (m.type === 'event' && started) for (const fn of subs[m.name] || []) { try { fn(Object.freeze({ ...(m.data || {}) })); } catch {} }
};
`;
}

/** Headers for the worker scripts: nothing but our own scripts, and network only to the declared origins. */
export function workerHeaders(connectOrigins) {
    return {
        'content-type': 'text/javascript; charset=utf-8',
        'content-security-policy': `default-src 'none'; script-src 'self'; connect-src ${connectOrigins.length ? connectOrigins.join(' ') : "'none'"}`,
        'cache-control': 'public, max-age=31536000, immutable',
        'x-content-type-options': 'nosniff',
    };
}

/** GET <base>/_cs/pixels/:id/:hash/(worker|code).js */
export function registerPixelRoutes(app, manifests) {
    app.get('/_cs/pixels/host.js', async (req, reply) => reply.header('content-type', 'text/javascript; charset=utf-8')
        .header('cache-control', 'public, max-age=3600').header('x-content-type-options', 'nosniff').send(HOST_JS));
    app.get('/_cs/pixels/:id/:hash/:file', async (req, reply) => {
        const m = manifests[req.params.id];
        if (!m?.workerCode || m.workerCode.hash !== req.params.hash) return reply.code(404).send();
        const origins = (m.origins?.connect || []).filter((o) => /^https:\/\/(\*\.)?[a-z0-9.-]+\.[a-z]{2,}$/.test(o));
        if (req.params.file === 'worker.js') return reply.headers(workerHeaders(origins)).send(wrapperSource(origins));
        if (req.params.file === 'code.js') return reply.headers(workerHeaders(origins)).send(m.workerCode.code);
        return reply.code(404).send();
    });
}

/** Page side (loaded by consent.js only when a store has sandboxed pixels): starts each pixel's worker and posts events.
 *  Addresses go without query strings (shopper data never leaves) — except the terms on search pages. */
export const HOST_JS = `(function () {
  var list = window.csPixels || [], workers = [];
  list.forEach(function (p) { try { var w = new Worker(p.worker, { type: 'module' }); w.postMessage({ type: 'init', settings: p.settings || {} }); workers.push(w); } catch (e) {} });
  if (!workers.length) return;
  function emit(name, data) { workers.forEach(function (w) { try { w.postMessage({ type: 'event', name: name, data: data }); } catch (e) {} }); }
  function url() {
    var q = location.pathname.indexOf('/search') !== -1 ? new URLSearchParams(location.search).get('q') : null;
    return location.origin + location.pathname + (q ? '?q=' + encodeURIComponent(q.slice(0, 100)) : '');
  }
  emit('page_viewed', { url: url(), title: document.title });
  document.querySelectorAll('script[type="application/ld+json"]').forEach(function (el) {
    try { var d = JSON.parse(el.textContent || '{}'); if (d['@type'] === 'Product') emit('product_viewed', { url: url(), sku: d.sku, name: d.name, price: d.offers && d.offers.price }); } catch (e) {}
  });
  var q = new URLSearchParams(location.search).get('q');
  if (q && location.pathname.indexOf('/search') !== -1) emit('search_submitted', { url: url(), terms: q.slice(0, 100) });
  document.addEventListener('submit', function (ev) {
    var f = ev.target;
    if (!f || !f.action || f.action.indexOf('/cart/add') === -1) return;
    var sku = f.querySelector('[name="sku"]'), qty = f.querySelector('[name="quantity"]');
    emit('added_to_cart', { url: url(), sku: sku ? sku.value : null, quantity: qty ? Number(qty.value) || 1 : 1 });
  }, true);
})();
`;
