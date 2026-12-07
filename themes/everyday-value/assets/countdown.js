// Countdown blocks: the page carries the end time (cached HTML is the same for everyone); this ticks it.
(function () {
  var els = document.querySelectorAll('[data-countdown]');
  if (!els.length) return;
  function tick() {
    var now = Date.now();
    els.forEach(function (el) {
      var end = Date.parse(el.getAttribute('data-countdown'));
      if (isNaN(end)) return;
      var s = Math.floor((end - now) / 1000);
      if (s <= 0) { el.textContent = el.getAttribute('data-ended'); return; }
      var d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
      el.textContent = 'Ends in ' + (d ? d + ' d ' : '') + (d || h ? h + ' h ' : '') + m + ' min';
    });
  }
  tick();
  setInterval(tick, 30000);
})();
