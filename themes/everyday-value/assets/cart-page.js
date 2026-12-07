// List page: −/+ and Remove update in place (no reload, no jump to the top); the pickup time saves when
// chosen. Without JS every control is a normal form post.
(function () {
  var page = document.querySelector('[data-cart-page]');
  if (!page || !window.fetch) return;
  function swap(html) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    var fresh = doc.querySelector('[data-cart-page]');
    if (fresh) { page.replaceWith(fresh); page = fresh; }
    document.dispatchEvent(new Event('cs:cart'));
  }
  document.addEventListener('submit', function (e) {
    var f = e.target.closest('[data-cart-form]');
    if (!f || !page.contains(f)) return;
    e.preventDefault();
    var body = new URLSearchParams(new FormData(f));
    if (e.submitter && e.submitter.name) body.set(e.submitter.name, e.submitter.value);
    page.setAttribute('aria-busy', 'true');
    fetch(f.action, { method: 'POST', body: body, credentials: 'same-origin', redirect: 'manual' })
      .then(function () { return fetch(location.href, { credentials: 'same-origin' }); })
      .then(function (r) { return r.text(); })
      .then(swap)
      .catch(function () { f.submit(); });
  });
  document.addEventListener('change', function (e) {
    if (e.target.matches('[data-autosubmit]') && e.target.value) e.target.form.submit();
  });
})();
