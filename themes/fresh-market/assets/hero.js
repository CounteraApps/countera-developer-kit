// Phone hero (design: Phone · Home): slides swipe sideways; the dot follows the slide in view.
(function () {
  var row = document.querySelector('.cs-fhero'), dots = document.querySelectorAll('.cs-fhero__dots span');
  if (!row || !dots.length || !('IntersectionObserver' in window)) return;
  var cards = row.querySelectorAll('.cs-fhero__main, .cs-fhero__tile');
  var io = new IntersectionObserver(function (es) {
    es.forEach(function (e) {
      if (!e.isIntersecting) return;
      var i = Array.prototype.indexOf.call(cards, e.target);
      dots.forEach(function (d, k) { d.className = k === i ? 'on' : ''; });
    });
  }, { root: row, threshold: 0.6 });
  cards.forEach(function (c) { io.observe(c); });
})();
