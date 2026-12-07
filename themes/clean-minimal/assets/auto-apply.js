// Sort and filters apply as soon as they change (design: Desktop · Category). Without scripts the Apply /
// Show results buttons do the same. On phones the filters sit in a sheet and wait for "Show results".
(function () {
  var wide = window.matchMedia('(min-width: 1181px)');
  document.querySelectorAll('form[data-autosubmit]').forEach(function (form) {
    var isFilters = !!form.closest('[data-filters]');
    function auto() { return !isFilters || wide.matches; }
    function sync() { form.querySelectorAll('[data-apply]').forEach(function (b) { b.hidden = auto(); }); }
    sync();
    if (wide.addEventListener) wide.addEventListener('change', sync);
    form.addEventListener('change', function (e) {
      if (!auto() || (e.target && e.target.matches('[data-brand-find]'))) return;
      if (typeof form.requestSubmit === 'function') form.requestSubmit(); else form.submit();
    });
  });
})();

// Phone filter sheet (design: Phone · Filters sheet): filter names on the left, the chosen one's options on the right.
(function () {
  var sheet = document.querySelector('[data-filters]');
  var form = sheet && sheet.querySelector('form');
  if (!form || !window.matchMedia('(max-width: 760px)').matches) return;
  var panes = Array.prototype.filter.call(form.children, function (el) { return el.matches('fieldset, .cs-switch'); });
  if (panes.length < 2) return;
  var rail = document.createElement('ul');
  rail.className = 'cs-sheet__rail';
  function show(i) {
    panes.forEach(function (p, k) { p.hidden = k !== i; });
    rail.querySelectorAll('button').forEach(function (b, k) { b.setAttribute('aria-current', k === i ? 'true' : 'false'); });
  }
  panes.forEach(function (p, i) {
    var name = p.matches('.cs-switch') ? 'In stock' : (p.querySelector('legend') || {}).textContent || 'Filter';
    var on = p.querySelectorAll('input[type=checkbox]:checked').length;
    var li = document.createElement('li'), b = document.createElement('button');
    b.type = 'button'; b.textContent = name;
    if (on) { var c = document.createElement('span'); c.textContent = on; b.appendChild(c); }
    b.addEventListener('click', function () { show(i); });
    li.appendChild(b); rail.appendChild(li);
  });
  form.classList.add('cs-sheet');
  form.insertBefore(rail, form.firstChild);
  show(0);
})();
