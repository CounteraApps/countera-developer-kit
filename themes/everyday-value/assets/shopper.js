// Signed-in header (F16): pages are cached and shared, so the name is fetched after load from a
// private endpoint. Signed out = the plain "Sign in" link stays.
(function () {
  var link = document.querySelector('[data-shopper]');
  if (!link) return;
  var base = document.body.getAttribute('data-base') || '';
  fetch(base + '/account/me.json', { credentials: 'same-origin', headers: { accept: 'application/json' } })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (me) {
      if (!me || !me.signedIn) return;
      // members-only blocks (page builder audience: members) come in the cached page as inert templates
      document.querySelectorAll('template[data-cs-members]').forEach(function (t) { t.replaceWith(t.content.cloneNode(true)); });
      document.querySelectorAll('[data-cs-signed-out]').forEach(function (el) { el.remove(); });
      link.textContent = me.firstName ? 'Hi, ' + me.firstName : 'Your account';
      link.setAttribute('href', base + '/account');
      var out = document.querySelector('[data-sign-out]');
      if (out) out.hidden = false;
    })
    .catch(function () { /* stays "Sign in" */ });
})();

// Mega menu: close on Escape or a click outside it.
(function () {
  var m = document.querySelector('[data-mega]');
  if (!m) return;
  document.addEventListener('click', function (e) { if (m.open && !m.contains(e.target)) m.open = false; });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && m.open) { m.open = false; m.querySelector('summary').focus(); } });
})();
