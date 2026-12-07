// Filters start closed in the (shared, cached) HTML so a phone never gets a sheet over the page;
// on a wide screen they open as a sidebar.
(function () {
  var f = document.querySelector('[data-filters]');
  if (f && window.matchMedia && window.matchMedia('(min-width: 901px)').matches) f.open = true;
})();
// "Find a brand" (design): narrows the brand checkboxes as you type. Without this script the full
// list simply shows. ~400 bytes.
(function () {
  var box = document.querySelector('[data-brand-find]');
  if (!box) return;
  box.hidden = false;
  var labels = Array.prototype.slice.call(document.querySelectorAll('[data-brand-filter] label'));
  box.addEventListener('input', function () {
    var q = box.value.trim().toLowerCase();
    labels.forEach(function (l) { l.hidden = q !== '' && l.textContent.toLowerCase().indexOf(q) < 0; });
  });
})();
