// DEV-only webhook receiver (D23): off unless STOREFRONT_WEBHOOK_SINK=true; keeps the raw body byte-for-byte.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildServer } from '../src/server.js';
import { loadConfig } from '../src/config.js';

const catalog = { site: async () => null };
const BOX = 'e2e-test-box-0123456789';

test('webhook sink is not there unless turned on', async () => {
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const r = await app.inject({ method: 'POST', url: `/_dev/webhook-sink/${BOX}`, payload: '{}', headers: { 'content-type': 'application/json' } });
    assert.equal(r.statusCode, 404);
});

test('webhook sink keeps the raw body and signature headers, newest first', async () => {
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_WEBHOOK_SINK: 'true' }), catalog);
    const raw = '{"type":"price.updated",  "data":{"sku":"A1"}}'; // odd spacing on purpose: must survive untouched
    const post = (body) => app.inject({ method: 'POST', url: `/_dev/webhook-sink/${BOX}`, payload: body,
        headers: { 'content-type': 'application/json', 'x-countera-signature': 't=1,v1=abc', 'x-forwarded-for': '1.2.3.4' } });
    assert.equal((await post(raw)).statusCode, 200);
    assert.equal((await post('second')).statusCode, 200);
    const got = JSON.parse((await app.inject({ url: `/_dev/webhook-sink/${BOX}` })).body).deliveries;
    assert.equal(got.length, 2);
    assert.equal(got[0].body, 'second');
    assert.equal(got[1].body, raw);
    assert.equal(got[1].headers['x-countera-signature'], 't=1,v1=abc');
    assert.equal(got[1].headers['x-forwarded-for'], undefined);
    assert.equal((await app.inject({ method: 'POST', url: '/_dev/webhook-sink/short', payload: '{}' })).statusCode, 400);
    assert.deepEqual(JSON.parse((await app.inject({ url: '/_dev/webhook-sink/another-box-0123456789' })).body).deliveries, []);
});
