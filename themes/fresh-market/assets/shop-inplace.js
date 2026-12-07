// Shop without page jumps: "Add" posts in the background and shows a small "added" card with the item;
// "Load more" appends the next products under the ones on screen. Without JS both still work (full page).
(function () {
  var pop, timer;
  function esc(s) { var d = document.createElement('div'); d.textContent = s || ''; return d.innerHTML; }
  function cartUrl() { var b = document.body, st = b.dataset.store; return (b.dataset.base || '') + '/cart' + (st ? '?store=' + encodeURIComponent(st) : ''); }
  function added(card) {
    var img = card && card.querySelector('.cs-card__img img'), name = card && card.querySelector('.cs-card__name');
    var price = card && card.querySelector('.cs-vcard__price b, .cs-fcard__price b, .cs-card__price b');
    if (!pop) {
      pop = document.createElement('div'); pop.className = 'cs-added'; pop.setAttribute('role', 'status');
      document.body.appendChild(pop);
      pop.addEventListener('click', function (e) { if (e.target.closest('[data-added-close]')) hide(); });
    }
    pop.innerHTML = '<div class="cs-added__top"><b>\u2713 Added to your list</b><button type="button" data-added-close aria-label="Close">\u00d7</button></div>' +
      '<div class="cs-added__item">' + (img ? '<img src="' + esc(img.getAttribute('src')) + '" alt="" width="48" height="48">' : '<span class="cs-added__ph">' + esc((name ? name.textContent.trim() : '?').charAt(0)) + '</span>') +
      '<span>' + esc(name ? name.textContent.trim() : 'Item') + '</span>' + (price ? '<b>' + esc(price.textContent) + '</b>' : '') + '</div>' +
      '<a class="cs-added__go" href="' + esc(cartUrl()) + '">View list</a>';
    pop.classList.add('is-open');
    clearTimeout(timer); timer = setTimeout(hide, 5000);
  }
  function hide() { if (pop) pop.classList.remove('is-open'); }
  document.addEventListener('submit', function (e) {
    var f = e.target.closest('form.cs-add');
    if (!f || !window.fetch) return;
    e.preventDefault();
    var btn = f.querySelector('button'), label = btn && btn.textContent;
    if (btn) btn.disabled = true;
    fetch(f.action, { method: 'POST', body: new URLSearchParams(new FormData(f)), credentials: 'same-origin', redirect: 'manual' })
      .then(function (r) {
        if (r.type !== 'opaqueredirect' && !r.ok) throw new Error(r.status);
        document.dispatchEvent(new Event('cs:cart'));
        added(f.closest('li, .cs-product, article'));
        if (btn) { btn.textContent = 'Added \u2713'; setTimeout(function () { btn.textContent = label; btn.disabled = false; }, 1500); }
      })
      .catch(function () { if (btn) btn.disabled = false; f.submit(); });
  });
  document.addEventListener('click', function (e) {
    var a = e.target.closest('.cs-more a');
    if (!a || !window.fetch || e.metaKey || e.ctrlKey) return;
    var grid = document.querySelector('ul.cs-grid'), more = a.closest('.cs-more');
    if (!grid) return;
    e.preventDefault();
    a.textContent = 'Loading\u2026';
    fetch(a.href, { credentials: 'same-origin' }).then(function (r) { return r.text(); }).then(function (html) {
      var doc = new DOMParser().parseFromString(html, 'text/html');
      var have = grid.querySelectorAll(':scope > li.cs-card').length;
      var cards = doc.querySelectorAll('ul.cs-grid > li.cs-card');
      for (var i = have; i < cards.length; i++) grid.appendChild(document.adoptNode(cards[i]));
      var next = doc.querySelector('.cs-more');
      if (next) more.replaceWith(document.adoptNode(next)); else more.remove();
      var pager = document.querySelector('.cs-pager'), np = doc.querySelector('.cs-pager');
      if (pager) { if (np) pager.replaceWith(document.adoptNode(np)); else pager.remove(); }
      history.replaceState(null, '', a.href);
    }).catch(function () { location.href = a.href; });
  });
})();
