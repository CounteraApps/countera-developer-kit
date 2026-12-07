// Hero arrows (design: Everyday Value · Desktop home): ‹ › move one slide; without scripts the dots and swipe still work.
(function () {
  var track = document.querySelector('.cs-hero2__track');
  if (!track) return;
  document.querySelectorAll('[data-hero-step]').forEach(function (b) {
    b.hidden = false;
    b.addEventListener('click', function () {
      var w = track.clientWidth, n = Math.round(track.scrollLeft / w) + Number(b.getAttribute('data-hero-step'));
      var max = Math.round(track.scrollWidth / w) - 1;
      track.scrollTo({ left: (n < 0 ? max : n > max ? 0 : n) * w, behavior: 'smooth' });
    });
  });
})();
