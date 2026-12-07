// Hearts: mark products this shopper saved (private list, the page itself is shared/cached) and toggle
// them in place. Without JS the heart is a normal form post.
(function () {
  if (!window.fetch) return;
  var b = document.body, base = b.dataset.base || '', st = b.dataset.store, q = st ? '?store=' + encodeURIComponent(st) : '';
  function mark(skus) {
    document.querySelectorAll('[data-save]').forEach(function (btn) { btn.setAttribute('aria-pressed', skus.indexOf(btn.getAttribute('data-save')) >= 0 ? 'true' : 'false'); });
  }
  if (document.querySelector('[data-save]')) {
    fetch(base + '/saved.json' + q, { credentials: 'same-origin' }).then(function (r) { return r.json(); }).then(function (d) { mark(d.skus || []); }).catch(function () {});
  }
  document.addEventListener('submit', function (e) {
    var f = e.target.closest('form.cs-save');
    if (!f) return;
    e.preventDefault();
    var btn = f.querySelector('button'), sku = btn.getAttribute('data-save');
    fetch(f.action, { method: 'POST', body: new URLSearchParams(new FormData(f)), credentials: 'same-origin', headers: { accept: 'application/json' } })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        document.querySelectorAll('[data-save="' + CSS.escape(sku) + '"]').forEach(function (x) { x.setAttribute('aria-pressed', d.saved ? 'true' : 'false'); });
      })
      .catch(function () { f.submit(); });
  });
})();
