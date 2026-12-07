// Cart count island: the page HTML is cached and the same for every shopper, so the count is
// fetched after load from a private endpoint and filled in. ~600 bytes, no framework.
(function () {
  function refresh() {
  var b = document.body;
  var url = (b.getAttribute('data-base') || '') + '/cart/summary.json' + (b.getAttribute('data-store') ? '?store=' + encodeURIComponent(b.getAttribute('data-store')) : '');
  fetch(url, { credentials: 'same-origin', headers: { accept: 'application/json' } })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (s) {
      if (!s) return;
      var n = Number(s.count) || 0;
      document.querySelectorAll('[data-cart-count]').forEach(function (el) {
        el.textContent = n > 0 ? String(n) : '';
        el.hidden = n === 0;
      });
      var bar = document.querySelector('[data-cart-bar]');
      if (bar) {
        bar.querySelector('[data-cart-bar-text]').textContent = n + (n === 1 ? ' item' : ' items') + ' on your list';
        bar.hidden = n === 0;
      }
    })
    .catch(function () { /* the count is a nicety; the page works without it */ });
  }
  refresh();
  // other islands (add in place, cart slider) announce cart changes
  document.addEventListener('cs:cart', refresh);
})();
