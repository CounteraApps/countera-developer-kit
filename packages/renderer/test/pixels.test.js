import test from 'node:test';
import assert from 'node:assert/strict';
import { buildServer } from '../src/server.js';
import { loadConfig } from '../src/config.js';

const site = { slug: 'acme', name: 'Acme', companyId: 'c1', defaultStoreId: 's1', storeIds: ['s1'], virtualStoreIds: [] };
const app = async (rows) => buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_ALLOW_QUERY_STORE: 'true', STOREFRONT_METRICS_PORT: '0' }),
    { site: async (s) => (s === 'acme' ? site : null), categories: async () => [], deals: async () => [], bestSellers: async () => [], plugins: async () => rows });

test('a worker pixel is listed for the page as a worker, and its origin stays out of the page CSP', async () => {
    const a = await app([{ pluginId: 'plausible', settings: { domain: 'shop.acme.com' } }]);
    const r = await a.inject({ url: '/?store=acme', headers: { host: 'localhost' } });
    const list = JSON.parse(r.body.match(/<script type="application\/json" id="cs-plugins">([\s\S]*?)<\/script>/)[1]);
    assert.equal(list[0].id, 'plausible');
    assert.match(list[0].worker, /^\/_cs\/pixels\/plausible\/[0-9a-f]{16}\/worker\.js$/);
    assert.doesNotMatch(r.headers['content-security-policy'], /plausible\.io/);
    const w = await a.inject({ url: list[0].worker });
    assert.equal(w.statusCode, 200);
    assert.match(w.headers['content-security-policy'], /default-src 'none'; script-src 'self'; connect-src https:\/\/plausible\.io/);
    assert.match(w.body, /import register from '\.\/code\.js'/);
    const code = await a.inject({ url: list[0].worker.replace('worker.js', 'code.js') });
    assert.match(code.body, /plausible\.io\/api\/event/);
    assert.equal((await a.inject({ url: '/_cs/pixels/plausible/0000000000000000/worker.js' })).statusCode, 404);
    assert.equal((await a.inject({ url: list[0].worker.replace('worker.js', 'other.js') })).statusCode, 404);
});

test('the worker wrapper only sends to declared origins', async () => {
    const { wrapperSource } = await import('../src/pixels.js');
    const src = wrapperSource(['https://plausible.io', 'https://*.example.com']);
    const okFn = new Function(src.split('\n').find((l) => l.startsWith('const ALLOWED')) + '\n' + src.split('\n').find((l) => l.startsWith('const ok')) + '\nreturn ok;')();
    assert.equal(okFn('https://plausible.io'), true);
    assert.equal(okFn('https://a.example.com'), true);
    assert.equal(okFn('https://evil.io'), false);
    assert.equal(okFn('http://a.example.com'), false);
});

test('the pixel host script is served and parses', async () => {
    const a = await app([]);
    const r = await a.inject({ url: '/_cs/pixels/host.js' });
    assert.equal(r.statusCode, 200);
    assert.match(r.headers['content-type'], /javascript/);
    new Function(r.body);   // syntax check
    assert.match(r.body, /new Worker\(p\.worker, \{ type: 'module' \}\)/);
});
