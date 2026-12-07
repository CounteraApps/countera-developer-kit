import test from 'node:test';
import assert from 'node:assert/strict';
import { buildServer } from '../src/server.js';
import { loadConfig } from '../src/config.js';

const base = { site: async (slug) => (slug === 'acme' ? { slug: 'acme', name: 'Acme Foods', companyId: 'c1', defaultStoreId: 's1', storeIds: ['s1'], virtualStoreIds: [] } : null),
    categories: async () => [], bestSellers: async () => [], deals: async () => [], stores: async () => [] };

async function server(look) {
    return buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_ALLOW_QUERY_STORE: 'true', STOREFRONT_METRICS_PORT: '0' }), { ...base, look: async () => look });
}

test('store SEO settings: home title, description, share image', async () => {
    const app = await server({ seo: { title: 'Acme Foods — Indian groceries in Fremont', description: 'Fresh produce and spices.', shareImage: 'https://cdn.example.com/share.jpg' } });
    const r = await app.inject({ url: '/?store=acme', headers: { host: 'localhost' } });
    assert.equal(r.statusCode, 200);
    assert.match(r.body, /<title>Acme Foods — Indian groceries in Fremont<\/title>/);
    assert.match(r.body, /name="description" content="Fresh produce and spices\."/);
    assert.match(r.body, /og:image" content="https:\/\/cdn\.example\.com\/share\.jpg"/);
    assert.doesNotMatch(r.body, /noindex/);
});

test('hide from search engines: noindex on pages and robots.txt disallows all', async () => {
    const app = await server({ seo: { hideFromSearch: true } });
    const r = await app.inject({ url: '/?store=acme', headers: { host: 'localhost' } });
    assert.match(r.body, /name="robots" content="noindex/);
    const robots = await app.inject({ url: '/robots.txt?store=acme', headers: { host: 'localhost' } });
    assert.equal(robots.body, 'User-agent: *\nDisallow: /\n');
});

test('no SEO settings: defaults unchanged', async () => {
    const app = await server({});
    const r = await app.inject({ url: '/?store=acme', headers: { host: 'localhost' } });
    assert.match(r.body, /<title>Acme Foods<\/title>/);
    assert.doesNotMatch(r.body, /og:image/);
});

test('search & filters: turned-off filters are not shown', async () => {
    const cats = [{ id: 'c-dairy', parentId: null, name: 'Dairy', slug: 'dairy', level: 0, hasProducts: true }];
    const coll = { page: 0, size: 24, total: 1, hasNext: false, items: [{ sku: 'A', name: 'Paneer', price: 5, brand: 'Nanak' }],
        facets: { brands: [{ name: 'Nanak', count: 1, selected: false }], sizes: [{ name: '14 oz', count: 1, selected: false }], inStock: 1, deals: 0, memberPrice: 0, priceMin: 5, priceMax: 5 } };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_ALLOW_QUERY_STORE: 'true', STOREFRONT_METRICS_PORT: '0' }),
        { ...base, categories: async () => cats, collection: async () => coll, look: async () => ({ filters: { hidden: ['deals', 'memberPrice', 'brands', 'price'] } }) });
    const r = await app.inject({ url: '/collections/dairy?store=acme', headers: { host: 'localhost' } });
    assert.equal(r.statusCode, 200);
    assert.doesNotMatch(r.body, /name="deals"/);
    assert.doesNotMatch(r.body, /<legend>Savings<\/legend>/);
    assert.doesNotMatch(r.body, /name="brand"/);
    assert.doesNotMatch(r.body, /name="min"/);
    assert.match(r.body, /name="in_stock"/);
    assert.match(r.body, /name="size"/);
});
