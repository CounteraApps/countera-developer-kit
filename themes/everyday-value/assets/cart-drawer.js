// Cart slider: any link to the pickup list opens a panel with the shopper's items instead of leaving
// the page. Its content comes from /cart/drawer (private, per shopper); without JS the link still works.
(function () {
  var panel, shade, last;
  function load(url) {
    return fetch(url, { credentials: 'same-origin', headers: { accept: 'text/html' } }).then(function (r) {
      if (!r.ok) throw new Error(r.status);
      return r.text();
    }).then(function (html) {
      panel.innerHTML = html;
      panel.dataset.url = url;
      document.dispatchEvent(new Event('cs:cart'));
    });
  }
  function close() {
    if (!panel || panel.hidden) return;
    panel.classList.remove('is-open'); shade.classList.remove('is-open');
    document.documentElement.classList.remove('cs-noscroll');
    setTimeout(function () { panel.hidden = true; shade.hidden = true; }, 200);
    if (last) last.focus();
  }
  function open(url) {
    if (!panel) {
      shade = document.createElement('div'); shade.className = 'cs-shade'; shade.hidden = true;
      panel = document.createElement('aside'); panel.className = 'cs-drawer'; panel.hidden = true;
      panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-labelledby', 'cs-drawer-title');
      document.body.appendChild(shade); document.body.appendChild(panel);
      shade.addEventListener('click', close);
      panel.addEventListener('click', function (e) { if (e.target.closest('[data-drawer-close]')) { if (e.target.closest('button')) e.preventDefault(); close(); } });
      panel.addEventListener('submit', function (e) {
        var f = e.target.closest('[data-drawer-form]');
        if (!f) return;
        e.preventDefault();
        var body = new URLSearchParams(new FormData(f));
        if (e.submitter && e.submitter.name) body.set(e.submitter.name, e.submitter.value);
        panel.setAttribute('aria-busy', 'true');
        fetch(f.action, { method: 'POST', body: body, credentials: 'same-origin', redirect: 'manual' })
          .then(function () { return load(panel.dataset.url); })
          .catch(function () { location.href = f.action.replace(/\/update.*/, ''); })
          .then(function () { panel.removeAttribute('aria-busy'); });
      });
    }
    panel.innerHTML = '<p class="cs-drawer__loading">Loading your list…</p>';
    panel.hidden = false; shade.hidden = false;
    document.documentElement.classList.add('cs-noscroll');
    requestAnimationFrame(function () { panel.classList.add('is-open'); shade.classList.add('is-open'); });
    load(url).then(function () {
      var c = panel.querySelector('.cs-drawer__close'); if (c) c.focus();
    }).catch(function () { location.href = url.replace('/cart/drawer', '/cart'); });
  }
  // Page builder preview of the "Cart slider" page: ?open_cart=1&preview_token=… opens it with the draft.
  var q = new URLSearchParams(location.search);
  if (q.get('open_cart') === '1') {
    var d = new URLSearchParams(); if (q.get('store')) d.set('store', q.get('store')); if (q.get('preview_token')) d.set('preview_token', q.get('preview_token'));
    open((document.body.dataset.base || '') + '/cart/drawer?' + d);
  }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
  document.addEventListener('click', function (e) {
    var a = e.target.closest('a[href]');
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    if (panel && panel.contains(a)) return;
    var u = new URL(a.href, location.href);
    if (u.origin !== location.origin || !/\/cart\/?$/.test(u.pathname) || /\/cart\/?$/.test(location.pathname)) return;
    e.preventDefault();
    last = a;
    u.pathname = u.pathname.replace(/\/?$/, '/drawer');
    open(u.pathname + u.search);
  });
})();
