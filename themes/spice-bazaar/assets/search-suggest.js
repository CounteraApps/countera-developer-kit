// Search as you type: after 2 letters, a dropdown under the search box shows matching departments and the
// first products at the shopper's store; Enter still opens the full results page. Arrows/Esc work.
(function () {
  var input = document.querySelector('input[name="q"]');
  if (!input || !window.fetch) return;
  var form = input.closest('form'), box = document.createElement('div'), t, seq = 0, active = -1;
  var b = document.body, base = b.dataset.base || '', st = b.dataset.store;
  box.className = 'cs-suggest'; box.id = 'cs-suggest'; box.hidden = true; box.setAttribute('role', 'listbox');
  form.classList.add('cs-suggest-host'); form.appendChild(box);
  input.setAttribute('autocomplete', 'off'); input.setAttribute('aria-autocomplete', 'list'); input.setAttribute('aria-controls', 'cs-suggest');
  function esc(s) { var d = document.createElement('div'); d.textContent = s == null ? '' : String(s); return d.innerHTML; }
  function link(path) { return base + path + (st ? (path.indexOf('?') < 0 ? '?' : '&') + 'store=' + encodeURIComponent(st) : ''); }
  function money(n) { return '$' + Number(n).toFixed(2); }
  function close() { box.hidden = true; active = -1; input.setAttribute('aria-expanded', 'false'); }
  function show(d) {
    var h = '';
    if (d.departments.length) h += '<p class="cs-suggest__h">Departments</p>' + d.departments.map(function (c) { return '<a role="option" href="' + esc(link('/collections/' + encodeURIComponent(c.slug))) + '">' + esc(c.name) + '</a>'; }).join('');
    if (d.products.length) h += '<p class="cs-suggest__h">Products</p>' + d.products.map(function (p) {
      return '<a role="option" class="cs-suggest__p" href="' + esc(link('/products/' + encodeURIComponent(p.sku))) + '">' +
        (p.imageUrl ? '<img src="' + esc(p.imageUrl) + '" alt="" width="40" height="40">' : '<span class="cs-suggest__ph">' + esc(p.name.charAt(0)) + '</span>') +
        '<span><b>' + esc(p.name) + '</b>' + (p.size ? '<small>' + esc(p.size) + '</small>' : '') + (p.deal ? '<i>' + esc(p.deal) + '</i>' : '') + '</span><strong>' + money(p.memberPrice && p.memberPrice < p.price ? p.memberPrice : p.price) + '</strong></a>';
    }).join('');
    if (!h) h = '<p class="cs-suggest__none">No matches for \u201c' + esc(d.q) + '\u201d</p>';
    h += '<a role="option" class="cs-suggest__all" href="' + esc(link('/search?q=' + encodeURIComponent(d.q))) + '">See all results for \u201c' + esc(d.q) + '\u201d \u2192</a>';
    box.innerHTML = h; box.hidden = false; active = -1; input.setAttribute('aria-expanded', 'true');
  }
  input.addEventListener('input', function () {
    clearTimeout(t);
    var q = input.value.trim();
    if (q.length < 2) return close();
    t = setTimeout(function () {
      var n = ++seq;
      fetch(link('/search/suggest.json?q=' + encodeURIComponent(q)), { headers: { accept: 'application/json' } })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) { if (d && n === seq && input.value.trim() === q) show(d); })
        .catch(function () {});
    }, 180);
  });
  input.addEventListener('keydown', function (e) {
    var opts = box.hidden ? [] : box.querySelectorAll('a');
    if (e.key === 'Escape') return close();
    if (!opts.length || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Enter')) return;
    if (e.key === 'Enter') { if (active >= 0) { e.preventDefault(); location.href = opts[active].href; } return; }
    e.preventDefault();
    active = (active + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length;
    opts.forEach(function (o, i) { o.classList.toggle('is-active', i === active); });
  });
  document.addEventListener('click', function (e) { if (!form.contains(e.target)) close(); });
  input.addEventListener('focus', function () { if (box.innerHTML && input.value.trim().length >= 2) { box.hidden = false; } });
})();
