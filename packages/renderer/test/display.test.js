import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shopName, tidyProducts } from '../src/display.js';

test('a joined name that only repeats itself is shown once', () => {
    assert.equal(shopName('Green leaf lettuce ec — Lettuce Green Leaf'), 'Green leaf lettuce ec');
    assert.equal(shopName('Persian Cucumber Per Lb — Cucumber Persian', true), 'Persian Cucumber');
    assert.equal(shopName('Basmati — Basmati Rice Extra Long'), 'Basmati Rice Extra Long');
    assert.equal(shopName('Toor Dal — 4 lb'), 'Toor Dal — 4 lb');   // a real variant stays
});

test('trailing each / per-lb noise goes, pack counts stay', () => {
    assert.equal(shopName('Cilantro ea'), 'Cilantro');
    assert.equal(shopName('Mint Each'), 'Mint');
    assert.equal(shopName('Aloo tikki 20 pcs'), 'Aloo tikki 20 pcs');
    assert.equal(shopName('Area 51 ea'), 'Area 51 ea');                // a number before "ea": leave it
    assert.equal(shopName('Pickle Cucumber Per Lb', true), 'Pickle Cucumber');
    assert.equal(shopName('Pickle Cucumber Per Lb', false), 'Pickle Cucumber Per Lb');
    assert.equal(shopName(''), '');
    assert.equal(shopName(null), null);
});

test('sold-by-weight products lose a "per kg" pack size that contradicts the / lb price', () => {
    const d = tidyProducts({ a: { items: [
        { sku: '1', name: 'Cut Chana Sprouts', soldByWeight: true, size: 'per kg' },
        { sku: '2', name: 'Rice', soldByWeight: false, size: '10 lb' },
        { sku: '3', name: 'Okra', soldByWeight: true, size: '2 lb bag' },
    ] } });
    assert.deepEqual(d.a.items.map((p) => p.size), [null, '10 lb', '2 lb bag']);
});
