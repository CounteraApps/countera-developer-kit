import test from 'node:test';
import assert from 'node:assert/strict';
import { buildServer } from '../src/server.js';
import { loadConfig } from '../src/config.js';

const site = { slug: 'acme', name: 'Acme Foods', companyId: 'c1', defaultStoreId: 's1', storeIds: ['s1'], virtualStoreIds: [] };
const product = { sku: 'P1', name: 'Fresh Paneer', size: '14 oz', price: 5.99, stockLevel: 'IN' };
const page = { areas: { 'product.below_buy': [{ id: 'wa', type: 'plugin', settings: { plugin: 'whatsapp', block: 'button', label: 'Ask us', message: 'Hi' } }] } };

async function app(plugins) {
    return buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_ALLOW_QUERY_STORE: 'true', STOREFRONT_METRICS_PORT: '0' }), {
        site: async (s) => (s === 'acme' ? site : null), categories: async () => [], product: async () => product, stores: async () => [],
        page: async (slug, key) => (key === 'product' ? page : null), look: async () => ({}), plugins: async () => plugins,
    });
}

test('a plugin block renders while its plugin is on, with the product in the message', async () => {
    const a = await app([{ pluginId: 'whatsapp', settings: { phone: '15105550123' } }]);
    const r = await a.inject({ url: '/products/P1?store=acme', headers: { host: 'localhost' } });
    assert.equal(r.statusCode, 200);
    assert.match(r.body, /href="https:\/\/wa\.me\/15105550123\?text=Hi%3A%20Fresh%20Paneer%20\(14%20oz\)"/);
    assert.match(r.body, />\s*Ask us\s*</);
});

test('plugin off or a bad number: the block is not shown', async () => {
    for (const rows of [[], [{ pluginId: 'whatsapp', settings: { phone: '12"><script>' } }]]) {
        const r = await (await app(rows)).inject({ url: '/products/P1?store=acme', headers: { host: 'localhost' } });
        assert.equal(r.statusCode, 200);
        assert.doesNotMatch(r.body, /wa\.me/);
    }
});
