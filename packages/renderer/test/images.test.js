import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import sharp from 'sharp';
import { snapWidth, imageSources, allowedSource, proxiedUrl, registerImageRoute } from '../src/images.js';
import { buildServer } from '../src/server.js';
import { loadConfig } from '../src/config.js';

const config = { portalUrl: 'https://acme.countera.ai', imageHosts: ['https://cdn.acme-foods.com/img'] };
const sources = imageSources(config);

test('only our file service and listed hosts are sources; widths snap to a small set', () => {
    assert.equal(allowedSource('https://acme.countera.ai/api/v1/files/download/products/a.png', sources), true);
    assert.equal(allowedSource('https://cdn.acme-foods.com/img/x.jpg', sources), true);
    for (const bad of ['https://evil.example/x.png', 'http://acme.countera.ai/api/v1/files/download/a.png', 'https://acme.countera.ai/api/v1/orders',
        'https://acme.countera.ai/api/v1/files/download/../../orders', 'https://cdn.acme-foods.com.evil.io/img/x.jpg', 'https://cdn.acme-foods.com/imgx/y.jpg']) {
        assert.equal(allowedSource(bad, sources), false, bad);
    }
    assert.equal(snapWidth(300), 320);
    assert.equal(snapWidth(5000), 1600);
    assert.equal(proxiedUrl('', 'https://evil.example/x.png', 400, sources), null);
    assert.match(proxiedUrl('/shop', 'https://acme.countera.ai/api/v1/files/download/p/a.png', 400, sources), /^\/shop\/img\/400\?u=https%3A%2F%2F/);
});

test('/img returns a resized WebP and refuses other sources', async () => {
    const png = await sharp({ create: { width: 1000, height: 800, channels: 3, background: '#2a7' } }).png().toBuffer();
    const app = Fastify();
    let fetched = null;
    registerImageRoute(app, config, { fetchImpl: async (u) => { fetched = u; return new Response(png, { headers: { 'content-type': 'image/png' } }); } });
    const src = 'https://acme.countera.ai/api/v1/files/download/p/a.png';
    const r = await app.inject({ url: `/img/320?u=${encodeURIComponent(src)}` });
    assert.equal(r.statusCode, 200);
    assert.equal(r.headers['content-type'], 'image/webp');
    assert.match(r.headers['cache-control'], /public, max-age=604800/);
    assert.equal((await sharp(r.rawPayload).metadata()).width, 320);
    assert.equal(fetched, src);
    fetched = null;
    assert.equal((await app.inject({ url: `/img/320?u=${encodeURIComponent('https://evil.example/a.png')}` })).statusCode, 404);
    assert.equal((await app.inject({ url: `/img/333?u=${encodeURIComponent(src)}` })).statusCode, 404);
    assert.equal(fetched, null);
});

test('themes use the resized URL only when resizing is on', async () => {
    const product = { sku: 'P1', name: 'Paneer', price: 5, stockLevel: 'IN', imageUrl: 'https://acme.countera.ai/api/v1/files/download/p/paneer.png' };
    const catalog = { site: async () => ({ slug: 'acme', name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'], virtualStoreIds: [] }),
        categories: async () => [], product: async () => product, search: async () => [product] };
    const env = { STOREFRONT_ENABLED: 'true', STOREFRONT_ALLOW_QUERY_STORE: 'true', STOREFRONT_METRICS_PORT: '0', STOREFRONT_PORTAL_URL: 'https://acme.countera.ai' };
    const on = await (await buildServer(loadConfig({ ...env, STOREFRONT_IMAGE_RESIZE: 'true' }), catalog)).inject({ url: '/search?q=paneer&store=acme', headers: { host: 'localhost' } });
    assert.match(on.body, /src="\/img\/\d+\?u=https%3A%2F%2Facme\.countera\.ai/);
    const off = await (await buildServer(loadConfig(env), catalog)).inject({ url: '/search?q=paneer&store=acme', headers: { host: 'localhost' } });
    assert.doesNotMatch(off.body, /\/img\/\d+\?u=/);
});
