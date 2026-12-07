import test from 'node:test';
import assert from 'node:assert/strict';
import { buildServer } from '../src/server.js';
import { loadConfig } from '../src/config.js';

const site = { slug: 'acme', name: 'Acme', companyId: 'c1', defaultStoreId: 's1', storeIds: ['s1'], virtualStoreIds: [] };
const catalog = { site: async (s) => (s === 'acme' ? site : null), categories: async () => [], cart: async () => ({ lines: [], itemCount: 0 }), product: async () => null };

async function app(env = {}) {
    process.env.STOREFRONT_CART_LIMIT = '3';
    const a = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_ALLOW_QUERY_STORE: 'true', STOREFRONT_METRICS_PORT: '0', ...env }), catalog);
    delete process.env.STOREFRONT_CART_LIMIT;
    return a;
}
const add = (a, headers) => a.inject({ method: 'POST', url: '/cart/add?store=acme', headers: { host: 'localhost', origin: 'http://localhost', 'content-type': 'application/x-www-form-urlencoded', ...headers }, payload: 'sku=A&quantity=1' });

test('cart changes are limited per shopper; a forged X-Forwarded-For does not reset the count', async () => {
    const a = await app();
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await add(a, { 'x-forwarded-for': `10.0.0.${i}, 203.0.113.7` })).statusCode);
    assert.deepEqual(codes.slice(0, 3).every((c) => c !== 429), true);
    assert.equal(codes[3], 429);                       // same real address (right-most) despite different left entries
    assert.notEqual((await add(a, { 'x-forwarded-for': '203.0.113.8' })).statusCode, 429);   // another shopper
});

test('behind the CDN the viewer address counts, only with the origin secret', async () => {
    const a = await app({ STOREFRONT_ORIGIN_KEY: 'k'.repeat(32) });
    const via = (viewer, key) => add(a, { 'x-forwarded-for': '198.51.100.1', 'x-cs-origin': key, 'x-cs-host': 'acme.shop.countera.ai', 'cloudfront-viewer-address': `${viewer}:443` });
    for (let i = 0; i < 3; i++) await via(`192.0.2.${i}`, 'k'.repeat(32));            // three different shoppers through one edge
    assert.notEqual((await via('192.0.2.9', 'k'.repeat(32))).statusCode, 429);
    // without the secret the viewer header is ignored: everyone behind 198.51.100.1 shares one count
    const b = await app({ STOREFRONT_ORIGIN_KEY: 'k'.repeat(32) });
    const codes = [];
    for (let i = 0; i < 4; i++) codes.push((await add(b, { 'x-forwarded-for': '198.51.100.1', 'cloudfront-viewer-address': `192.0.2.${i}:443` })).statusCode);
    assert.equal(codes[3], 429);
});
