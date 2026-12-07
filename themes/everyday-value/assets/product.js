// Product page quantity stepper (design: Product page): − / + change the number; the field still works without scripts.
(function () {
  document.querySelectorAll('.cs-pp__qty').forEach(function (g) {
    var input = g.querySelector('input');
    g.querySelectorAll('[data-step]').forEach(function (b) {
      b.addEventListener('click', function () {
        var v = Math.min(99, Math.max(1, (parseInt(input.value, 10) || 1) + Number(b.getAttribute('data-step'))));
        input.value = v;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
    });
  });
})();
