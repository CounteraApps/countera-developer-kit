import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unitPrice } from '../src/unitprice.js';

test('unit price parses common grocery sizes', () => {
    assert.deepEqual(unitPrice(3.99, '16 oz'), { amount: 0.25, unit: 'oz' });
    assert.deepEqual(unitPrice(4.5, '12 fl oz'), { amount: 0.38, unit: 'fl oz' });
    assert.deepEqual(unitPrice(2.0, '500g'), { amount: 0.4, unit: '100 g' });
    assert.deepEqual(unitPrice(6, '2 lb'), { amount: 3, unit: 'lb' });
    assert.deepEqual(unitPrice(5, '10 ct'), { amount: 0.5, unit: 'ct' });
    assert.equal(unitPrice(5, '1 ct'), null);
    assert.equal(unitPrice(5, 'Family size'), null);
    assert.equal(unitPrice(0, '16 oz'), null);
    assert.equal(unitPrice(3, null), null);
});
