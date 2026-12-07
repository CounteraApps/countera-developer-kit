// Islands (R5): <div data-island="qty-stepper.js" ...> loads that theme asset as an ES module when the element is
// near the screen and calls its default export mount(el, ctx). ctx.storefront talks to this store only (same origin,
// the renderer's own endpoints) — islands never call other origins (the page CSP blocks it anyway).
(function () {
  var base = document.currentScript && document.currentScript.src ? document.currentScript.src.replace(/islands\.js(\?.*)?$/, '') : '';
  var store = new URLSearchParams(location.search).get('store');
  function url(p) { return p + (store ? (p.indexOf('?') < 0 ? '?' : '&') + 'store=' + encodeURIComponent(store) : ''); }
  // the store's path prefix (e.g. /shop-preview on DEV) = everything before /assets/ in this script's URL
  var root = base ? new URL(base).pathname.split('/assets/')[0] : '';
  var ctx = {
    storefront: {
      cart: {
        add: function (sku, quantity) {
          var b = new URLSearchParams({ sku: sku, quantity: String(quantity || 1) });
          return fetch(url(root + '/cart/add'), { method: 'POST', body: b, headers: { accept: 'application/json' }, credentials: 'same-origin', redirect: 'manual' });
        },
        summary: function () { return fetch(url(root + '/cart/summary.json'), { credentials: 'same-origin' }).then(function (r) { return r.json(); }); },
      },
      search: { suggest: function (q) { return fetch(url(root + '/search/suggest.json') + (store ? '&' : '?') + 'q=' + encodeURIComponent(q)).then(function (r) { return r.json(); }); } },
    },
    events: { emit: function (name, detail) { document.dispatchEvent(new CustomEvent('cs:' + name, { detail: detail })); } },
  };
  function mount(el) {
    var name = el.getAttribute('data-island') || '';
    if (!/^[a-z0-9-]+\.js$/.test(name) || el.__csIsland) return;
    el.__csIsland = true;
    import(base + name).then(function (m) { if (m && typeof m.default === 'function') m.default(el, ctx); })
      .catch(function () { el.removeAttribute('data-island'); });
  }
  var els = document.querySelectorAll('[data-island]');
  if (!els.length) return;
  if (!('IntersectionObserver' in window)) { els.forEach(mount); return; }
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) { if (e.isIntersecting) { io.unobserve(e.target); mount(e.target); } });
  }, { rootMargin: '200px' });
  els.forEach(function (el) { io.observe(el); });
})();
