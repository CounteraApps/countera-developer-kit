import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildServer } from '../src/server.js';
import { loadConfig } from '../src/config.js';
import { placementApplies } from '../src/theme.js';

const stores = { dev: { companyId: 'c1', storeId: 's1', name: 'Dev <Market>' } };
const cfg = (env) => loadConfig({ STOREFRONT_STORES: JSON.stringify(stores), ...env });
const noSites = { site: async () => null, search: async () => [] };

test('off by default: only /healthz answers', async () => {
    const app = await buildServer(cfg({}), noSites);
    assert.equal((await app.inject('/healthz')).statusCode, 200);
    assert.equal((await app.inject({ url: '/', headers: { host: 'dev.shop.countera.ai' } })).statusCode, 404);
});

test('renders home for the host store with every global area wired', async () => {
    const app = await buildServer(cfg({ STOREFRONT_ENABLED: 'true' }), noSites);
    const r = await app.inject({ url: '/', headers: { host: 'dev.shop.countera.ai' } });
    assert.equal(r.statusCode, 200);
    assert.match(r.body, /Festival pantry, stocked for less/);
    assert.match(r.body, /data-area="header.above"/);
    assert.match(r.body, /Shop by aisle/);
    // store name is HTML-escaped (outputEscape)
    assert.match(r.body, /Dev &lt;Market&gt;/);
    assert.doesNotMatch(r.body, /Dev <Market>/);
});

test('unknown host or other domain is 404, never a default store', async () => {
    const app = await buildServer(cfg({ STOREFRONT_ENABLED: 'true' }), noSites);
    assert.equal((await app.inject({ url: '/', headers: { host: 'nope.shop.countera.ai' } })).statusCode, 404);
    assert.equal((await app.inject({ url: '/', headers: { host: 'dev.evil.com' } })).statusCode, 404);
});

test('?store= only works when explicitly allowed (DEV)', async () => {
    const off = await buildServer(cfg({ STOREFRONT_ENABLED: 'true' }), noSites);
    assert.equal((await off.inject({ url: '/?store=dev', headers: { host: 'localhost' } })).statusCode, 404);
    const on = await buildServer(cfg({ STOREFRONT_ENABLED: 'true', STOREFRONT_ALLOW_QUERY_STORE: 'true' }), noSites);
    assert.equal((await on.inject({ url: '/?store=dev', headers: { host: 'localhost' } })).statusCode, 200);
});

test('security + CDN cache headers on pages, immutable assets', async () => {
    const app = await buildServer(cfg({ STOREFRONT_ENABLED: 'true' }), noSites);
    const r = await app.inject({ url: '/', headers: { host: 'dev.shop.countera.ai' } });
    assert.match(r.headers['content-security-policy'], /script-src 'self' 'nonce-/);
    assert.match(r.headers['content-security-policy'], /frame-ancestors 'self'/);
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.match(r.headers['strict-transport-security'], /max-age=63072000/);
    assert.match(r.headers['cache-control'], /s-maxage=60, stale-while-revalidate=600/);
    const cssUrl = r.body.match(/href="(\/assets\/fresh-market\/0\.1\.0\/theme\.css\?v=[0-9a-f]+)"/)[1];
    const css = await app.inject({ url: cssUrl, headers: { host: 'dev.shop.countera.ai' } });
    assert.equal(css.statusCode, 200);
    assert.match(css.headers['cache-control'], /immutable/);
    const escape = await app.inject({ url: '/assets/fresh-market/0.1.0/../theme.json' });
    assert.equal(escape.statusCode, 404);
});

test('placement rules: store, device, schedule, hidden', () => {
    const now = new Date('2026-12-01T12:00:00Z');
    assert.equal(placementApplies({}, { storeId: 's1', device: 'phone', now }), true);
    assert.equal(placementApplies({ storeIds: ['s2'] }, { storeId: 's1', now }), false);
    assert.equal(placementApplies({ devices: ['desktop'] }, { device: 'phone', now }), false);
    assert.equal(placementApplies({ startsAt: '2026-12-02T00:00:00Z' }, { now }), false);
    assert.equal(placementApplies({ endsAt: '2026-12-01T00:00:00Z' }, { now }), false);
    assert.equal(placementApplies({ hidden: true }, { now }), false);
    assert.equal(placementApplies({ audience: 'members' }, { now }), true);       // shipped inert, shown after sign-in
    assert.equal(placementApplies({ audience: 'signed_out' }, { now }), true);
});

test('site from the gateway + search page renders escaped product cards', async () => {
    const calls = [];
    const catalog = {
        site: async (slug) => { calls.push(['site', slug]); return slug === 'acme' ? { slug, name: 'Acme Foods', companyId: 'c9', defaultStoreId: 's9', storeIds: ['s9'] } : null; },
        search: async (slug, storeId, q) => { calls.push(['search', slug, storeId, q]); return [
            { sku: '1', name: 'Basmati <rice>', brand: 'B', size: '10 lb', price: 12.5, memberPrice: 11, stockLevel: 'LOW', zoneCode: '3', deal: { title: '2 for $20' } }]; },
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const home = await app.inject({ url: '/', headers: { host: 'acme.shop.countera.ai' } });
    assert.equal(home.statusCode, 200);
    assert.match(home.body, /Acme Foods/);
    const r = await app.inject({ url: '/search?q=rice', headers: { host: 'acme.shop.countera.ai' } });
    assert.equal(r.statusCode, 200);
    assert.match(r.body, /1 results for “rice”/);
    assert.match(r.body, /Basmati &lt;rice&gt;/);
    assert.match(r.body, /\$12\.50/);
    assert.match(r.body, /Members? \$11\.00/);
    assert.match(r.body, /Only a few left/);
    assert.match(r.body, /2 for \$20/);
    assert.deepEqual(calls.at(-1), ['search', 'acme', 's9', 'rice']);
    assert.equal((await app.inject({ url: '/', headers: { host: 'nobody.shop.countera.ai' } })).statusCode, 404);
});

test('gateway down: 503 with retry, not a crash', async () => {
    const catalog = { site: async () => { throw new Error('ECONNREFUSED'); }, search: async () => [] };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const r = await app.inject({ url: '/', headers: { host: 'acme.shop.countera.ai' } });
    assert.equal(r.statusCode, 503);
    assert.equal(r.headers['retry-after'], '30');
});

test('DEV preview: base path + ?store= kept on links and assets', async () => {
    const app = await buildServer(cfg({ STOREFRONT_ENABLED: 'true', STOREFRONT_ALLOW_QUERY_STORE: 'true', STOREFRONT_BASE_PATH: '/shop-preview' }), noSites);
    const r = await app.inject({ url: '/?store=dev', headers: { host: 'dev.countera.ai' } });
    assert.equal(r.statusCode, 200);
    assert.match(r.body, /href="\/shop-preview\/assets\/fresh-market\/0\.1\.0\/theme\.css\?v=[0-9a-f]{10}"/);
    assert.match(r.body, /action="\/shop-preview\/search\?store=dev"/);
    assert.match(r.body, /name="store" value="dev"/);
    assert.match(r.body, /href="\/shop-preview\/\?store=dev"/);
});

test('collection page: live categories, cards, paging; unknown category 404', async () => {
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [],
        categories: async () => [{ id: 'cat-1', parentId: null, name: 'Rice & Grains', slug: 'rice-grains' }, { id: 'cat-2', parentId: 'cat-1', name: 'Basmati', slug: 'basmati' }],
        collection: async (slug, storeId, categoryId, page) => ({ items: [{ sku: 'r1', name: 'Sona Masoori', price: 20 }], page, size: 24, total: 30, hasNext: page === 0 }),
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const home = await app.inject({ url: '/', headers: { host: 'acme.shop.countera.ai' } });
    assert.match(home.body, /href="\/collections\/rice-grains"/);
    assert.doesNotMatch(home.body.slice(home.body.indexOf('cs-tiles')), /collections\/basmati/);   // only top-level in the tiles
    const r = await app.inject({ url: '/collections/rice-grains', headers: { host: 'acme.shop.countera.ai' } });
    assert.equal(r.statusCode, 200);
    assert.match(r.body, /<h1>Rice &amp; Grains<\/h1>/);
    assert.match(r.body, /30 products/);
    assert.match(r.body, /Sona Masoori/);
    assert.match(r.body, /href="\/collections\/rice-grains\?page=1"/);
    assert.equal((await app.inject({ url: '/collections/nope', headers: { host: 'acme.shop.countera.ai' } })).statusCode, 404);
});

test('SEO: canonical, meta, JSON-LD (escaped), noindex on search, robots + sitemap', async () => {
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [],
        categories: async () => [{ id: 'cat-1', parentId: null, name: 'Rice', slug: 'rice' }],
        collection: async () => ({ items: [{ sku: 'r1', name: 'Rice </script><b>', price: 20, stockLevel: 'OUT' }], page: 0, size: 24, total: 1, hasNext: false }),
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const h = { host: 'acme.shop.countera.ai' };
    const c = await app.inject({ url: '/collections/rice?page=0&utm=x', headers: h });
    assert.match(c.body, /<link rel="canonical" href="https:\/\/acme\.shop\.countera\.ai\/collections\/rice">/);
    assert.match(c.body, /<title>Rice \| Acme<\/title>/);
    assert.match(c.body, /"@type":"BreadcrumbList"/);
    assert.match(c.body, /OutOfStock/);
    assert.doesNotMatch(c.body, /Rice <\/script><b>/);          // JSON-LD cannot break out of its script tag
    const s = await app.inject({ url: '/search?q=rice', headers: h });
    assert.match(s.body, /<meta name="robots" content="noindex, follow">/);
    const robots = await app.inject({ url: '/robots.txt', headers: h });
    assert.match(robots.body, /Sitemap: https:\/\/acme\.shop\.countera\.ai\/sitemap\.xml/);
    const map = await app.inject({ url: '/sitemap.xml', headers: h });
    assert.match(map.body, /<loc>https:\/\/acme\.shop\.countera\.ai\/collections\/rice<\/loc>/);
});

test('product page: details, Product JSON-LD, unknown sku 404; cards link to it', async () => {
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [{ sku: 'R 1', name: 'Rice', price: 5 }],
        categories: async () => [],
        product: async (slug, storeId, sku) => sku === 'r1' ? { sku: 'r1', name: 'Sona Masoori', brand: 'B', size: '10 lb', price: 20, memberPrice: 18, stockLevel: 'IN', zoneCode: '4', snapEligible: true } : null,
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const h = { host: 'acme.shop.countera.ai' };
    const r = await app.inject({ url: '/products/r1', headers: h });
    assert.equal(r.statusCode, 200);
    assert.match(r.body, /<h1>Sona Masoori<\/h1>/);
    assert.match(r.body, /Members \$18\.00/);
    assert.match(r.body, /In stock at this store/);
    assert.match(r.body, /"@type":"Product"/);
    assert.match(r.body, /<link rel="canonical" href="https:\/\/acme\.shop\.countera\.ai\/products\/r1">/);
    assert.equal((await app.inject({ url: '/products/zzz', headers: h })).statusCode, 404);
    assert.doesNotMatch(r.body, /data-cart-bar/);                 // on a phone the list bar would cover "Add to cart"
    const s = await app.inject({ url: '/search?q=rice', headers: h });
    assert.match(s.body, /href="\/products\/R(%20|\+)1"/);
    assert.match(s.body, /data-cart-bar/);
    assert.match(s.body, /name="q" type="search"[^>]* value="rice"/);  // the word stays in the box
});

test('collection filters: parsed, sent to the gateway, chips + pager keep them, filtered pages noindex', async () => {
    let sent;
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [],
        categories: async () => [{ id: 'cat-1', parentId: null, name: 'Rice', slug: 'rice' }],
        collection: async (slug, storeId, categoryId, page, filters) => { sent = filters; return {
            items: [{ sku: 'r1', name: 'Royal Basmati', brand: 'Royal', price: 20 }], page, size: 24, total: 30, hasNext: true,
            facets: { brands: [{ name: 'Royal', count: 3, selected: true }, { name: 'Laxmi', count: 2, selected: false }], inStock: 4, deals: 1, memberPrice: 0, priceMin: 4, priceMax: 21 } }; },
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const r = await app.inject({ url: '/collections/rice?brand=Royal&in_stock=1&sort=price_asc&min=5', headers: { host: 'acme.shop.countera.ai' } });
    assert.equal(r.statusCode, 200);
    assert.deepEqual(sent, { sort: 'price_asc', brands: ['Royal'], inStock: true, minPrice: 5 });
    const z = await app.inject({ url: '/collections/rice?size=10%20lb', headers: { host: 'acme.shop.countera.ai' } });
    assert.deepEqual(sent.sizes, ['10 lb']);
    assert.match(z.body, /aria-label="Remove 10 lb"/);
    assert.match(r.body, /value="Royal" checked> Royal \(3\)/);
    assert.match(r.body, /In stock at my store <small>\(4\)<\/small>/);
    assert.match(r.body, /aria-label="Remove Royal"/);
    assert.match(r.body, /href="\/collections\/rice\?brand=Royal&amp;in_stock=1&amp;min=5&amp;sort=price_asc&amp;page=1"/);
    assert.match(r.body, /<meta name="robots" content="noindex, follow">/);
    assert.match(r.body, /<option value="price_asc" selected>/);
});

test('pickup list: add/update via signed cookie, same-site only, priced server-side, never cached', async () => {
    let priced;
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [], categories: async () => [],
        cart: async (slug, storeId, lines) => { priced = lines; return {
            itemCount: 3, subtotal: 30, discount: 2, tax: 1.5, taxUnavailable: false, deposit: 0, total: 29.5, promotions: ['Weekend deal'], missing: [],
            lines: [{ sku: 'r1', name: 'Rice', quantity: 3, unitPrice: 10, lineTotal: 28, lineDiscount: 2 }] }; },
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_COOKIE_SECRET: 'test-secret' }), catalog);
    const h = { host: 'acme.shop.countera.ai', origin: 'https://acme.shop.countera.ai', 'content-type': 'application/x-www-form-urlencoded' };

    const blocked = await app.inject({ method: 'POST', url: '/cart/add', headers: { ...h, origin: 'https://evil.example' }, payload: 'sku=r1&quantity=1' });
    assert.equal(blocked.statusCode, 403);

    const add = await app.inject({ method: 'POST', url: '/cart/add', headers: h, payload: 'sku=r1&quantity=2&return_to=/collections/rice' });
    assert.equal(add.statusCode, 303);
    assert.equal(add.headers.location, '/collections/rice');
    const set = add.cookies.find((c) => c.name === 'cs_cart');
    assert.ok(set.httpOnly && set.secure && set.sameSite === 'Lax');

    const add2 = await app.inject({ method: 'POST', url: '/cart/add', headers: { ...h, cookie: `cs_cart=${set.value}` }, payload: 'sku=r1&quantity=1&return_to=//evil.example' });
    assert.equal(add2.headers.location, '/cart');                       // open redirect refused
    const c2 = add2.cookies.find((c) => c.name === 'cs_cart').value;

    const page = await app.inject({ url: '/cart', headers: { host: h.host, cookie: `cs_cart=${c2}` } });
    assert.equal(page.statusCode, 200);
    assert.deepEqual(priced, [{ sku: 'r1', quantity: 3 }]);              // only SKU + qty leave the browser
    assert.equal(page.headers['cache-control'], 'private, no-store');
    assert.match(page.body, /✓ Weekend deal/);
    assert.match(page.body, /\$29\.50/);

    const tampered = c2.replace(/.$/, (ch) => (ch === 'A' ? 'B' : 'A'));
    priced = undefined;
    const t = await app.inject({ url: '/cart', headers: { host: h.host, cookie: `cs_cart=${tampered}` } });
    assert.match(t.body, /Your list is empty/);
    assert.equal(priced, undefined);

    const upd = await app.inject({ method: 'POST', url: '/cart/update', headers: { ...h, cookie: `cs_cart=${c2}` }, payload: 'sku=r1&quantity=0' });
    const emptied = upd.cookies.find((c) => c.name === 'cs_cart').value;
    const e = await app.inject({ url: '/cart', headers: { host: h.host, cookie: `cs_cart=${emptied}` } });
    assert.match(e.body, /Your list is empty/);
});

test('pickup time: live slots on the cart page, chosen slot kept only if still offered', async () => {
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [], categories: async () => [],
        cart: async () => ({ itemCount: 1, subtotal: 5, discount: 0, tax: 0, taxUnavailable: false, deposit: 0, total: 5, promotions: [], missing: [],
            lines: [{ sku: 'r1', name: 'Rice', quantity: 1, unitPrice: 5, lineTotal: 5, lineDiscount: 0 }] }),
        slots: async () => [{ start: '2026-11-30T11:00-08:00', end: '2026-11-30T12:00-08:00', label: '11:00 AM – 12:00 PM', day: 'Today' }],
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_COOKIE_SECRET: 's3' }), catalog);
    const h = { host: 'acme.shop.countera.ai', origin: 'https://acme.shop.countera.ai', 'content-type': 'application/x-www-form-urlencoded' };
    const add = await app.inject({ method: 'POST', url: '/cart/add', headers: h, payload: 'sku=r1&quantity=1' });
    const cart = add.cookies.find((c) => c.name === 'cs_cart').value;
    const pick = await app.inject({ method: 'POST', url: '/cart/slot', headers: { ...h, cookie: `cs_cart=${cart}` }, payload: 'slot=' + encodeURIComponent('2026-11-30T11:00-08:00') });
    const slot = pick.cookies.find((c) => c.name === 'cs_slot');
    assert.equal(slot.value, '2026-11-30T11:00-08:00');
    const page = await app.inject({ url: '/cart', headers: { host: h.host, cookie: `cs_cart=${cart}; cs_slot=${slot.value}` } });
    assert.match(page.body, /✓ Today, 11:00 AM – 12:00 PM/);
    const stale = await app.inject({ url: '/cart', headers: { host: h.host, cookie: `cs_cart=${cart}; cs_slot=2026-11-01T09:00-08:00` } });
    assert.doesNotMatch(stale.body, /class="cs-sumcard__ok"/);
    const junk = await app.inject({ method: 'POST', url: '/cart/slot', headers: h, payload: 'slot=<script>' });
    assert.ok(!junk.cookies.find((c) => c.name === 'cs_slot' && c.value));
});

test('send pickup list: name + phone, re-priced server-side, cart cleared, private confirmation, rate limited', async () => {
    let sent;
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [], categories: async () => [], slots: async () => [],
        cart: async () => ({ itemCount: 1, subtotal: 5, discount: 0, tax: 0, taxUnavailable: false, deposit: 0, total: 5, promotions: [], missing: [],
            lines: [{ sku: 'r1', name: 'Rice', quantity: 1, unitPrice: 5, lineTotal: 5, lineDiscount: 0 }] }),
        submitPickup: async (slug, storeId, lines, slot, name, phone) => { sent = { lines, slot, name, phone }; return { code: 'K7Q2MX', slotLabel: '', itemCount: 1, total: 5 }; },
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_COOKIE_SECRET: 's4' }), catalog);
    const h = { host: 'acme.shop.countera.ai', origin: 'https://acme.shop.countera.ai', 'content-type': 'application/x-www-form-urlencoded' };
    const add = await app.inject({ method: 'POST', url: '/cart/add', headers: h, payload: 'sku=r1&quantity=1' });
    const cart = add.cookies.find((c) => c.name === 'cs_cart').value;

    const bad = await app.inject({ method: 'POST', url: '/cart/submit', headers: { ...h, cookie: `cs_cart=${cart}` }, payload: 'name=&phone=12' });
    assert.equal(bad.headers.location, '/cart');
    assert.equal(sent, undefined);

    const ok = await app.inject({ method: 'POST', url: '/cart/submit', headers: { ...h, cookie: `cs_cart=${cart}` }, payload: 'name=Asha&phone=(510) 555-0100' });
    assert.equal(ok.headers.location, '/pickup/sent');
    assert.deepEqual(sent.lines, [{ sku: 'r1', quantity: 1 }]);
    assert.equal(sent.name, 'Asha');
    assert.ok(ok.cookies.find((c) => c.name === 'cs_cart' && c.value === ''));      // list cleared
    const done = ok.cookies.find((c) => c.name === 'cs_done').value;
    const conf = await app.inject({ url: '/pickup/sent', headers: { host: h.host, cookie: `cs_done=${done}` } });
    assert.match(conf.body, /K7Q2MX/);
    assert.equal(conf.headers['cache-control'], 'private, no-store');
    assert.equal((await app.inject({ url: '/pickup/sent', headers: { host: h.host } })).statusCode, 404);

    for (let i = 0; i < 4; i++) await app.inject({ method: 'POST', url: '/cart/submit', headers: { ...h, cookie: `cs_cart=${cart}` }, payload: 'name=A&phone=5105550100' });
    const limited = await app.inject({ method: 'POST', url: '/cart/submit', headers: { ...h, cookie: `cs_cart=${cart}` }, payload: 'name=A&phone=5105550100' });
    const msg = limited.cookies.find((c) => c.name === 'cs_msg');
    assert.match(decodeURIComponent(msg.value), /Too many tries/);
});

test('home: banner slides, live deals rail, 3D switch only when the store has it', async () => {
    const mk = (virtual) => ({
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c1', defaultStoreId: 's1', storeIds: ['s1'], virtualStoreIds: virtual ? ['s1'] : [] }),
        search: async () => [], categories: async () => [],
        deals: async () => [{ sku: 'd1', name: 'Atta 20 lb', price: 18, deal: { title: '$3 off' } }],
    });
    const cfgEnv = { STOREFRONT_ENABLED: 'true', STOREFRONT_PORTAL_URL: 'https://dev.countera.ai/' };
    const on = await buildServer(loadConfig(cfgEnv), mk(true));
    const r = await on.inject({ url: '/', headers: { host: 'acme.shop.countera.ai' } });
    assert.match(r.body, /class="cs-fhero__main"/);
    assert.equal((r.body.match(/class="cs-fhero__tile"/g) || []).length, 2, 'first slide is the big card, the next two are tiles');
    assert.match(r.body, /Weekend deals<\/h2>/);
    assert.match(r.body, /Atta 20 lb/);
    assert.match(r.body, /\$3 off/);
    assert.match(r.body, /href="https:\/\/dev\.countera\.ai\/customer-portal\/virtual-store\?companyid=c1&amp;store=s1">(?:<svg[\s\S]*?<\/svg>)?Walk the store 3D/);
    const off = await buildServer(loadConfig(cfgEnv), mk(false));
    const r2 = await off.inject({ url: '/', headers: { host: 'acme.shop.countera.ai' } });
    assert.doesNotMatch(r2.body, /Walk the store 3D/);
});

test('collection: list view + load more (no JS) ask for more items and keep filters', async () => {
    let asked;
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [], categories: async () => [{ id: 'cat-1', parentId: null, name: 'Rice', slug: 'rice' }],
        collection: async (slug, storeId, categoryId, page, filters, size) => { asked = { page, size }; return {
            items: Array.from({ length: Math.min(size, 30) }, (_, i) => ({ sku: 'r' + i, name: 'Item ' + i, price: 1 })),
            page, size, total: 100, hasNext: true, facets: { brands: [] } }; },
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const h = { host: 'acme.shop.countera.ai' };
    const r = await app.inject({ url: '/collections/rice?deals=1&view=list', headers: h });
    assert.match(r.body, /cs-grid cs-grid--list/);
    assert.match(r.body, /href="\/collections\/rice\?deals=1&amp;view=list&amp;show=48">Load more/);
    const more = await app.inject({ url: '/collections/rice?deals=1&show=48', headers: h });
    assert.deepEqual(asked, { page: 0, size: 48 });
    assert.match(more.body, /Showing 30 of 100/);
});

test('phone chrome: tab bar + cart bar in cached HTML without personal data; count from a private endpoint', async () => {
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_STORES: JSON.stringify({ dev: { name: 'Dev' } }), STOREFRONT_COOKIE_SECRET: 's5' }), { site: async () => null, search: async () => [] });
    const h = { host: 'dev.shop.countera.ai', origin: 'https://dev.shop.countera.ai', 'content-type': 'application/x-www-form-urlencoded' };
    const home = await app.inject({ url: '/', headers: { host: h.host } });
    assert.match(home.body, /class="cs-tabbar"/);
    assert.match(home.body, /data-cart-bar hidden/);
    assert.match(home.body, /<script src="\/assets\/fresh-market\/0\.1\.0\/cart-count\.js\?v=[0-9a-f]{10}" defer nonce="/);
    const add = await app.inject({ method: 'POST', url: '/cart/add', headers: h, payload: 'sku=a&quantity=3' });
    const c = add.cookies.find((x) => x.name === 'cs_cart').value;
    const sum = await app.inject({ url: '/cart/summary.json', headers: { host: h.host, cookie: `cs_cart=${c}` } });
    assert.deepEqual(JSON.parse(sum.body), { count: 3, lines: 1 });
    assert.equal(sum.headers['cache-control'], 'private, no-store');
    const js = await app.inject({ url: '/assets/fresh-market/0.1.0/cart-count.js', headers: { host: h.host } });
    assert.equal(js.statusCode, 200);
    assert.ok(js.body.length < 2000, 'island stays tiny');
});

test('page builder: published page overrides theme areas it sets, others stay', async () => {
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [], categories: async () => [], deals: async () => [],
        page: async (slug, template) => template === 'index' ? { areas: { 'home.sections': [
            { id: 'r1', type: 'rich-text', settings: { heading: 'Diwali hours', text: 'Open till 10 pm' } },
            { id: 'h1', type: 'rich-text', hidden: true, settings: { heading: 'Hidden one' } }] } } : null,
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const r = await app.inject({ url: '/', headers: { host: 'acme.shop.countera.ai' } });
    assert.match(r.body, /Diwali hours/);
    assert.doesNotMatch(r.body, /Hidden one/);
    assert.doesNotMatch(r.body, /Festival pantry, stocked for less/);       // theme default for that area replaced
    assert.match(r.body, /class="cs-header"/);                         // theme header area kept
});

test('page builder preview: draft only with a token the gateway accepts; private + noindex; banner', async () => {
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [], categories: async () => [], deals: async () => [], page: async () => null,
        draft: async (slug, template, token) => token === 'good' ? { areas: { 'home.sections': [{ id: 'x', type: 'rich-text', settings: { heading: 'Draft heading' } }] } } : null,
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const h = { host: 'acme.shop.countera.ai' };
    const ok = await app.inject({ url: '/?preview_token=good', headers: h });
    assert.match(ok.body, /Draft heading/);
    assert.match(ok.body, /Preview of unpublished changes/);
    assert.equal(ok.headers['cache-control'], 'private, no-store');
    assert.match(ok.body, /<meta name="robots" content="noindex, follow">/);
    const bad = await app.inject({ url: '/?preview_token=forged', headers: h });
    assert.doesNotMatch(bad.body, /Draft heading/);
    assert.doesNotMatch(bad.body, /Preview of unpublished/);
});

test('custom HTML block: opaque sandbox, only our nonce script may run, pasted HTML escaped into srcdoc', async () => {
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [], categories: async () => [], deals: async () => [],
        page: async () => ({ areas: { 'home.sections': [{ id: 'c1', type: 'custom-html', settings: { html: '<script>steal()</script><b>Hi</b>"x', height: 99999 } }] } }),
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const r = await app.inject({ url: '/', headers: { host: 'acme.shop.countera.ai' } });
    assert.match(r.body, /<iframe class="cs-custom__frame" data-cs-frame="c1" sandbox="allow-scripts" /);
    assert.doesNotMatch(r.body, /allow-same-origin/);                                  // never the store's origin
    const nonce = r.headers['content-security-policy'].match(/'nonce-([^']+)'/)[1];
    // the frame's own CSP lets only our nonce'd script run; the pasted <script> has no nonce and stays escaped text
    const esc = nonce.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    assert.match(r.body, new RegExp(`script-src &#39;nonce-${esc}&#39;`));               // inside the escaped srcdoc
    assert.match(r.body, /&lt;script&gt;steal\(\)&lt;\/script&gt;&lt;b&gt;Hi&lt;\/b&gt;&#34;x/);
    assert.doesNotMatch(r.body, /<script>steal/);
    assert.match(r.body, /height:1200px/);
});

test('sub-category tiles + breadcrumb to parent; sub-departments have their own pages', async () => {
    const cats = [{ id: 'p', parentId: null, name: 'Pantry', slug: 'pantry' }, { id: 'c1', parentId: 'p', name: 'Rice', slug: 'rice' }, { id: 'c2', parentId: 'p', name: 'Dal', slug: 'dal' }];
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [], categories: async () => cats,
        collection: async () => ({ items: [], page: 0, size: 24, total: 0, hasNext: false, facets: { brands: [] } }),
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const h = { host: 'acme.shop.countera.ai' };
    const top = await app.inject({ url: '/collections/pantry', headers: h });
    assert.match(top.body, /aria-label="Sub-categories"/);
    assert.match(top.body, /href="\/collections\/rice">(?:<span[^>]*>R<\/span><span>)?Rice/);
    const sub = await app.inject({ url: '/collections/rice', headers: h });
    assert.equal(sub.statusCode, 200);
    assert.match(sub.body, /href="\/collections\/pantry">Pantry<\/a> ›/);
});

test('R4 page areas: a block placed in collection.results.top renders inside the category page', async () => {
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [], categories: async () => [{ id: 'p', parentId: null, name: 'Pantry', slug: 'pantry' }],
        collection: async () => ({ items: [], page: 0, size: 24, total: 0, hasNext: false, facets: { brands: [] } }),
        page: async (slug, t) => t === 'collection' ? { areas: { 'collection.results.top': [{ id: 'b', type: 'rich-text', settings: { heading: 'Build your masala dabba' } }] } } : null,
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const r = await app.inject({ url: '/collections/pantry', headers: { host: 'acme.shop.countera.ai' } });
    assert.match(r.body, /data-area="collection.results.top"><section class="cs-wrap cs-rich"><h2>Build your masala dabba/);
    assert.match(r.body, /Pantry<\/h1>/);       // the page's own sections still render
});

test('in-results banner (collection.results.between) sits after the 8th product, full width', async () => {
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [], categories: async () => [{ id: 'p', parentId: null, name: 'Pantry', slug: 'pantry' }],
        collection: async () => ({ items: Array.from({ length: 12 }, (_, i) => ({ sku: 's' + i, name: 'P' + i, price: 1 })), page: 0, size: 24, total: 12, hasNext: false, facets: { brands: [] } }),
        page: async (slug, t) => t === 'collection' ? { areas: { 'collection.results.between': [{ id: 'm', type: 'rich-text', settings: { heading: 'Shop the set' } }] } } : null,
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const r = await app.inject({ url: '/collections/pantry', headers: { host: 'acme.shop.countera.ai' } });
    const i8 = r.body.indexOf('>P7<'), banner = r.body.indexOf('Shop the set'), i9 = r.body.indexOf('>P8<');
    assert.ok(i8 > 0 && banner > i8 && i9 > banner, 'banner between 8th and 9th product');
});

test('store look: company colours, logo, corners, announcement and card options apply over the theme', async () => {
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [{ sku: 'a', name: 'Atta', price: 5, memberPrice: 4, zoneCode: '3' }], categories: async () => [],
        look: async () => ({ brandColor: '#8E2D2D', corners: 'round', font: 'serif', logoUrl: 'https://cdn.example.com/l.png', announcement: 'Diwali hours', showAisle: false, showMemberPrice: false }),
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const r = await app.inject({ url: '/search?q=atta', headers: { host: 'acme.shop.countera.ai' } });
    assert.match(r.body, /--brand:#8E2D2D/);
    assert.match(r.body, /--radius:18px/);
    assert.match(r.body, /font-family:Georgia, serif/);
    assert.match(r.body, /<img src="https:\/\/cdn\.example\.com\/l\.png" alt="Acme"/);
    assert.match(r.body, /Diwali hours/);
    assert.doesNotMatch(r.body, /Aisle 3/);
    assert.doesNotMatch(r.body, /Members \$4/);
});

test('theme validation: the default theme passes; a broken theme reports file + line', async () => {
    const { validateTheme } = await import('../src/validate.js');
    const ok = await validateTheme(new URL('../../../themes/fresh-market', import.meta.url).pathname);
    assert.deepEqual(ok.problems, []);
    const { mkdtemp, mkdir, writeFile, cp } = await import('node:fs/promises');
    const os = await import('node:os');
    const dir = await mkdtemp(os.tmpdir() + '/theme-');
    await cp(new URL('../../../themes/fresh-market', import.meta.url).pathname, dir, { recursive: true });
    await writeFile(dir + '/sections/rich-text.liquid', '<h2>{{ settings.heading }}</h2>\n{% include "x" %}\n{% if %}');
    await writeFile(dir + '/layout/theme.liquid', (await (await import('node:fs/promises')).readFile(dir + '/layout/theme.liquid', 'utf8')).replace("{% area 'overlay' %}", ''));
    const bad = await validateTheme(dir);
    assert.equal(bad.ok, false);
    assert.ok(bad.problems.some((p) => p.file === 'sections/rich-text.liquid' && p.line === 2 && /render/.test(p.message)));
    assert.ok(bad.problems.some((p) => p.file === 'sections/rich-text.liquid' && /does not parse/.test(p.message)));
    assert.ok(bad.problems.some((p) => /global area 'overlay'/.test(p.message)));
    void mkdir;
});

test('plugins: valid ones become consent-gated loaders + CSP origins; bad IDs dropped; none = no banner', async () => {
    const mk = (rows) => ({
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [], categories: async () => [], plugins: async () => rows,
    });
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), mk([
        { pluginId: 'ga4', settings: { measurementId: 'G-ABC123XYZ' } },
        { pluginId: 'meta-pixel', settings: { pixelId: 'not-a-number</script>' } },
        { pluginId: 'unknown', settings: {} },
    ]));
    const r = await app.inject({ url: '/', headers: { host: 'acme.shop.countera.ai' } });
    assert.match(r.headers['content-security-policy'], /script-src 'self' 'nonce-[^']+' https:\/\/www\.googletagmanager\.com/);
    assert.match(r.headers['content-security-policy'], /connect-src 'self' https:\/\/www\.google-analytics\.com/);
    assert.doesNotMatch(r.headers['content-security-policy'], /facebook/);
    assert.match(r.body, /"id":"ga4","consent":"analytics","src":"https:\/\/www\.googletagmanager\.com\/gtag\/js\?id=G-ABC123XYZ"/);
    assert.match(r.body, /id="cs-consent"[^>]*hidden/);
    assert.match(r.body, /consent\.js\?v=[0-9a-f]{10}" defer nonce=/);
    assert.doesNotMatch(r.body, /not-a-number/);
    const none = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), mk([]));
    const r2 = await none.inject({ url: '/', headers: { host: 'acme.shop.countera.ai' } });
    assert.doesNotMatch(r2.body, /cs-consent/);
});

test('accessibility basics: lang, skip link to focusable main, labelled search, alt on logo', async () => {
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_STORES: JSON.stringify({ dev: { name: 'Dev' } }) }), { site: async () => null, search: async () => [] });
    const r = await app.inject({ url: '/', headers: { host: 'dev.shop.countera.ai' } });
    assert.match(r.body, /<html lang="en">/);
    assert.match(r.body, /<a class="cs-skip" href="#main">Skip to content<\/a>/);
    assert.match(r.body, /<main id="main" tabindex="-1">/);
    assert.match(r.body, /<label class="cs-sr" for="q">Search products<\/label>/);
});

test('/account sends shoppers to the customer portal for this company (D3)', async () => {
    const catalog = { site: async (slug) => ({ slug, name: 'Acme', companyId: 'c1', defaultStoreId: 's', storeIds: ['s'] }), search: async () => [] };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_PORTAL_URL: 'https://dev.countera.ai' }), catalog);
    const r = await app.inject({ url: '/account', headers: { host: 'acme.shop.countera.ai' } });
    assert.equal(r.statusCode, 302);
    assert.equal(r.headers.location, 'https://dev.countera.ai/customer-portal?companyid=c1');
});

test('performance budgets (F7): small HTML, no render-blocking scripts, tiny islands', async () => {
    const { stat } = await import('node:fs/promises');
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'], virtualStoreIds: ['s'] }),
        search: async () => [], categories: async () => Array.from({ length: 20 }, (_, i) => ({ id: 'c' + i, parentId: null, name: 'Department ' + i, slug: 'd' + i })),
        deals: async () => Array.from({ length: 12 }, (_, i) => ({ sku: 's' + i, name: 'Product ' + i, price: 2.5, deal: { title: '2 for $5' } })),
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_PORTAL_URL: 'https://x.example' }), catalog);
    const r = await app.inject({ url: '/', headers: { host: 'acme.shop.countera.ai' } });
    assert.ok(Buffer.byteLength(r.body) < 60 * 1024, `home HTML ${Buffer.byteLength(r.body)} bytes`);
    const head = r.body.slice(0, r.body.indexOf('</head>'));
    assert.doesNotMatch(head, /<script(?![^>]*type="application\/ld\+json")[^>]*src=/, 'no external script in <head>');
    for (const m of r.body.matchAll(/<script[^>]*src="([^"]+)"[^>]*>/g)) {
        assert.match(m[0], /\sdefer|\sasync/, `script ${m[1]} must not block rendering`);
        assert.match(m[1], /^\/assets\//, 'only our own assets');
    }
    const assets = new URL('../../../themes/fresh-market/assets/', import.meta.url).pathname;
    for (const f of ['cart-count.js', 'brand-find.js', 'consent.js', 'barcode-scan.js', 'cart-drawer.js', 'shop-inplace.js', 'search-suggest.js', 'buy-again.js', 'saved.js', 'cart-page.js']) {
        assert.ok((await stat(assets + f)).size < 4096, `${f} island stays under 4 kB`);
    }
    // every store template: what the browser downloads (gzip) stays small, and the file stays reasonable
    const { gzipSync } = await import('node:zlib');
    const { readFileSync } = await import('node:fs');
    for (const t of ['fresh-market', 'everyday-value']) {
        const css = readFileSync(new URL(`../../../themes/${t}/assets/theme.css`, import.meta.url));
        assert.ok(gzipSync(css).length < 10 * 1024, `${t} theme.css under 10 kB gzipped`);
        assert.ok(css.length < 50 * 1024, `${t} theme.css under 50 kB`);
    }
});

test('store picker: lists stores, pick sets cs_store, resolution honours it, other ids ignored (R1)', async () => {
    const site = { slug: 'acme', name: 'Acme', companyId: 'c1', defaultStoreId: 's1', storeIds: ['s1', 's2'], virtualStoreIds: [] };
    const seen = [];
    const catalog = { site: async () => site, stores: async () => [{ id: 's1', name: 'Fremont', address: '1 Main St' }, { id: 's2', name: 'Dublin', address: null }],
        search: async (slug, storeId) => { seen.push(storeId); return []; }, categories: async () => [], deals: async () => [] };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const host = { host: 'acme.shop.countera.ai' };
    const list = await app.inject({ url: '/stores', headers: host });
    assert.equal(list.statusCode, 200);
    assert.match(list.body, /Fremont/);
    assert.match(list.body, /Dublin/);
    const home = await app.inject({ url: '/', headers: host });
    assert.match(home.body, /class="cs-fh__loc" href="\/stores"/);
    const bad = await app.inject({ method: 'POST', url: '/stores/pick', headers: { ...host, origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded' }, payload: 'store_id=s2' });
    assert.equal(bad.statusCode, 403);
    const pick = await app.inject({ method: 'POST', url: '/stores/pick', headers: { ...host, origin: 'https://acme.shop.countera.ai', 'content-type': 'application/x-www-form-urlencoded' }, payload: 'store_id=s2' });
    assert.equal(pick.statusCode, 303);
    assert.match(String(pick.headers['set-cookie']), /cs_store=s2/);
    await app.inject({ url: '/search?q=rice', headers: host, cookies: { cs_store: 's2' } });
    await app.inject({ url: '/search?q=rice', headers: host, cookies: { cs_store: 'other-company-store' } });
    assert.deepEqual(seen, ['s2', 's1']);
});

test('share list (R2): cart shows a link; the link previews; adding needs a same-origin POST; tampered links are empty', async () => {
    const catalog = { site: async () => ({ slug: 'acme', name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }), search: async () => [],
        categories: async () => [], deals: async () => [], slots: async () => [],
        cart: async (slug, storeId, lines) => ({ lines: lines.map((l) => ({ ...l, name: 'Item ' + l.sku, unitPrice: 2 })), itemCount: lines.length, total: 2, promotions: [], missing: [] }) };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_COOKIE_SECRET: 'k' }), catalog);
    const host = 'acme.shop.countera.ai';
    const post = (url, payload, cookies) => app.inject({ method: 'POST', url, headers: { host, origin: 'https://' + host, 'content-type': 'application/x-www-form-urlencoded' }, payload, cookies });
    const add = await post('/cart/add', 'sku=RICE&quantity=2');
    const cartCookie = /cs_cart=([^;]+)/.exec(String(add.headers['set-cookie']))[1];
    const cart = await app.inject({ url: '/cart', headers: { host }, cookies: { cs_cart: cartCookie } });
    const link = /href="(\/list\?l=[^"]+)"/.exec(cart.body)[1].replace(/&amp;/g, '&');
    const token = decodeURIComponent(/l=([^&]+)/.exec(link)[1]);
    assert.notEqual(token, decodeURIComponent(cartCookie), 'share token is not the cart cookie');
    const view = await app.inject({ url: link, headers: { host } });
    assert.match(view.body, /Item RICE/);
    assert.equal(view.headers['set-cookie'], undefined, 'viewing a link never changes the list');
    const forged = await app.inject({ url: '/list?l=' + encodeURIComponent(decodeURIComponent(cartCookie)), headers: { host } });
    assert.doesNotMatch(forged.body, /Item RICE/);
    const merged = await post('/list/add', 'l=' + encodeURIComponent(token), { cs_cart: cartCookie });
    assert.equal(merged.statusCode, 303);
    assert.match(String(merged.headers['set-cookie']), /cs_cart=/);
    const cross = await app.inject({ method: 'POST', url: '/list/add', headers: { host, origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded' }, payload: 'l=' + encodeURIComponent(token) });
    assert.equal(cross.statusCode, 403);
});

test('F15: the renderer sends the service token to the gateway only when configured', async () => {
    const { createCatalog } = await import('../src/catalog.js');
    const seen = [];
    const fetchImpl = async (url, opts) => { seen.push(opts.headers); return { ok: true, json: async () => ({ data: { storefrontSite: null } }) }; };
    await createCatalog({ gatewayUrl: 'http://gw', serviceToken: 'tok', fetchImpl }).site('a');
    await createCatalog({ gatewayUrl: 'http://gw', fetchImpl }).site('b');
    assert.equal(seen[0]['x-storefront-token'], 'tok');
    assert.equal(seen[1]['x-storefront-token'], undefined);
});

test('landing pages (R3): /pages/<slug> renders its published page, 404 before publish, listed in the sitemap', async () => {
    const pages = { 'page:diwali': { seo: { title: 'Diwali sweets 2026', description: 'Order sweets for pickup' }, areas: { 'page.sections': [{ id: 'r', type: 'rich-text', settings: { heading: 'Diwali sweets', text: 'Fresh this week' } }] } } };
    const asked = [];
    const catalog = { site: async () => ({ slug: 'acme', name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }), search: async () => [],
        categories: async () => [], deals: async () => [], landingPages: async () => ['diwali'],
        page: async (slug, t) => { asked.push(t); return pages[t] || null; } };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const host = { host: 'acme.shop.countera.ai' };
    const ok = await app.inject({ url: '/pages/diwali', headers: host });
    assert.equal(ok.statusCode, 200);
    assert.match(ok.body, /Diwali sweets/);
    assert.ok(asked.includes('page:diwali'));
    assert.match(ok.body, /<title>Diwali sweets 2026 \| Acme<\/title>/);
    assert.match(ok.body, /content="Order sweets for pickup"/);
    assert.equal((await app.inject({ url: '/pages/missing', headers: host })).statusCode, 404);
    assert.equal((await app.inject({ url: '/pages/BAD..x', headers: host })).statusCode, 404);
    const map = await app.inject({ url: '/sitemap.xml', headers: host });
    assert.match(map.body, /\/pages\/diwali/);
});

test('product rails (R3): department and hand-picked sources render their products; unpriced picks dropped', async () => {
    const item = (sku, name, price) => ({ sku, name, price, imageUrl: null, deal: null, stockLevel: 'IN_STOCK' });
    const page = { areas: { 'home.sections': [
        { id: 'frz', type: 'product-rail', settings: { source: 'category', category: 'frozen', heading: 'Frozen picks' } },
        { id: 'hand', type: 'product-rail', settings: { source: 'manual', skus: 'A1, B2, bad sku!, C3', heading: 'Our picks' } },
    ] } };
    const asked = [];
    const catalog = { site: async () => ({ slug: 'acme', name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }), search: async () => [],
        categories: async () => [{ id: 'cat-frozen', slug: 'frozen', name: 'Frozen' }], deals: async () => [],
        page: async (slug, t) => (t === 'index' ? page : null),
        collection: async (slug, storeId, categoryId, p, f, size) => { asked.push([categoryId, size]); return { items: [item('F1', 'Frozen peas', 2.5)] }; },
        product: async (slug, storeId, sku) => ({ A1: item('A1', 'Basmati rice', 9.99), B2: item('B2', 'No price yet', 0) })[sku] ?? null };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const r = await app.inject({ url: '/', headers: { host: 'acme.shop.countera.ai' } });
    assert.equal(r.statusCode, 200);
    assert.deepEqual(asked.filter((a) => a[1] === 12), [['cat-frozen', 12]]);   // (size 8 = the tile picture)
    assert.match(r.body, /Frozen picks/);
    assert.match(r.body, /Frozen peas/);
    assert.match(r.body, /Our picks/);
    assert.match(r.body, /Basmati rice/);
    assert.doesNotMatch(r.body, /No price yet/);
});

test('links typed in the page builder: javascript:, data: and //host never reach href', async () => {
    const page = { areas: { 'home.sections': [
        { id: 'h', type: 'hero', settings: { slides: [{ heading: 'A', buttonText: 'Go', buttonLink: 'javascript:alert(1)' }, { heading: 'B', buttonText: 'Go', buttonLink: '//evil.example/x' }, { heading: 'C', buttonText: 'Go', buttonLink: 'https://example.com/recipes' }] } },
        { id: 'c', type: 'countdown', settings: { heading: 'Sale ends', endsAt: '2099-01-01T00:00:00Z', link: 'data:text/html,x', linkText: 'Shop' } },
    ] } };
    const catalog = { site: async () => ({ slug: 'acme', name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }), search: async () => [],
        categories: async () => [], deals: async () => [], page: async (slug, t) => (t === 'index' ? page : null) };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const r = await app.inject({ url: '/', headers: { host: 'acme.shop.countera.ai' } });
    assert.equal(r.statusCode, 200);
    assert.doesNotMatch(r.body, /href="(javascript|data):/i);
    assert.doesNotMatch(r.body, /href="\/\/evil/);
    assert.match(r.body, /href="https:\/\/example.com\/recipes"/);
    assert.match(r.body, /data-countdown="2099-01-01T00:00:00Z"/);
    assert.match(r.body, /Sale ends/);
});

test('related searches on a department: neighbouring departments + top brands, never itself', async () => {
    const all = [{ id: 'p', parentId: null, slug: 'grocery', name: 'Grocery' },
        { id: 'a', parentId: 'p', slug: 'rice', name: 'Rice' }, { id: 'b', parentId: 'p', slug: 'flour', name: 'Flour' },
        { id: 'c', parentId: 'p', slug: 'empty', name: 'Empty', hasProducts: false }];
    const catalog = { site: async () => ({ slug: 'acme', name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }), search: async () => [],
        categories: async () => all, deals: async () => [],
        collection: async () => ({ items: [], page: 0, size: 24, total: 0, hasNext: false, facets: { brands: [{ name: 'Daawat', count: 4 }, { name: 'India Gate', count: 2, selected: true }] } }) };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const r = await app.inject({ url: '/collections/rice', headers: { host: 'acme.shop.countera.ai' } });
    assert.equal(r.statusCode, 200);
    const relStart = r.body.indexOf('Related searches');
    const rel = r.body.slice(relStart, r.body.indexOf('</nav>', relStart));
    assert.match(rel, /href="\/collections\/flour"/);
    assert.doesNotMatch(rel, /\/collections\/(rice|empty)"/);
    assert.match(rel, /href="\/search\?q=Daawat%20Rice"/);
    assert.doesNotMatch(rel, /India Gate/);
});

test('store info block shows the shopper\'s store; the header names it on every page', async () => {
    let loaded = 0;
    const page = { areas: { 'home.sections': [{ id: 'si', type: 'store-info', settings: { heading: 'Visit us', text: 'Open 8–10 daily', showMap: true } }] } };
    const catalog = { site: async () => ({ slug: 'acme', name: 'Acme', companyId: 'c', defaultStoreId: 's2', storeIds: ['s1', 's2'] }), search: async () => [],
        categories: async () => [], deals: async () => [], page: async (slug, t) => (t === 'index' ? page : null),
        stores: async () => { loaded++; return [{ id: 's1', name: 'North', address: '1 A St' }, { id: 's2', name: 'South', address: '2 B Ave, Fremont' }]; } };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const r = await app.inject({ url: '/', headers: { host: 'acme.shop.countera.ai' } });
    assert.match(r.body, /Visit us/);
    assert.match(r.body, /<strong>South<\/strong><br>2 B Ave, Fremont/);
    assert.match(r.body, /maps\/search\/\?api=1&amp;query=2\+B\+Ave%2C\+Fremont/);
    assert.match(r.body, /href="\/stores">Change store/);
    assert.equal(loaded, 1);
    // a multi-store site names the shopper's store on every page (header, cart), not the site's name
    const s = await app.inject({ url: '/search?q=x', headers: { host: 'acme.shop.countera.ai' } });
    assert.equal(loaded, 2);
    assert.match(s.body, /<b>South ▾<\/b>/);
    assert.doesNotMatch(s.body, /<b>Acme ▾<\/b>/);
});

test('banner block: https image only, colours limited to #RRGGBB', async () => {
    const page = { areas: { 'home.sections': [
        { id: 'b1', type: 'banner', settings: { heading: 'Mangoes', image: 'https://cdn.example.com/m.jpg', imageAlt: 'Mangoes', background: 'red;background-image:url(https://x.example/t)' } },
        { id: 'b2', type: 'banner', settings: { heading: 'Second', image: 'javascript:alert(1)', background: '#123ABC' } },
    ] } };
    const catalog = { site: async () => ({ slug: 'acme', name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }), search: async () => [],
        categories: async () => [], deals: async () => [], page: async (slug, t) => (t === 'index' ? page : null) };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const r = await app.inject({ url: '/', headers: { host: 'acme.shop.countera.ai' } });
    assert.match(r.body, /<img class="cs-banner__img" src="https:\/\/cdn.example.com\/m.jpg" alt="Mangoes"[^>]*loading="lazy"/);
    assert.doesNotMatch(r.body, /javascript:alert/);
    assert.doesNotMatch(r.body, /x\.example\/t/);
    assert.match(r.body, /style="background:#FFF1D6"/);
    assert.match(r.body, /style="background:#123ABC"/);
});

test('video block: click-to-play facade, only a valid YouTube ID, frame origin added only when used', async () => {
    const page = { areas: { 'home.sections': [
        { id: 'v1', type: 'video', settings: { title: 'Mango season', url: 'https://youtu.be/dQw4w9WgXcQ' } },
        { id: 'v2', type: 'video', settings: { title: 'Bad', url: 'https://evil.example/watch?v=dQw4w9WgXcQ"><script>' } },
    ] } };
    const catalog = { site: async () => ({ slug: 'acme', name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }), search: async () => [],
        categories: async () => [], deals: async () => [], page: async (slug, t) => (t === 'index' ? page : null) };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const r = await app.inject({ url: '/', headers: { host: 'acme.shop.countera.ai' } });
    assert.match(r.body, /data-video="dQw4w9WgXcQ"/);
    assert.doesNotMatch(r.body, /<iframe[^>]*youtube/);
    assert.equal((r.body.match(/data-video=/g) || []).length, 1);
    assert.match(r.headers['content-security-policy'], /frame-src 'self' https:\/\/www.youtube-nocookie.com/);
    const s = await app.inject({ url: '/search?q=x', headers: { host: 'acme.shop.countera.ai' } });
    assert.match(s.headers['content-security-policy'], /frame-src 'self';/);
});

test('shoppable recipe: priced ingredients, steps, signed add-all that /list/add accepts', async () => {
    const item = (sku, name, price) => ({ sku, name, price });
    const page = { areas: { 'home.sections': [{ id: 'rc', type: 'recipe', settings: { title: 'Mango lassi', skus: 'M1, Y2, Z9', steps: 'Blend.\nServe <b>cold</b>.' } }] } };
    const catalog = { site: async () => ({ slug: 'acme', name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }), search: async () => [],
        categories: async () => [], deals: async () => [], page: async (slug, t) => (t === 'index' ? page : null),
        product: async (slug, storeId, sku) => ({ M1: item('M1', 'Mango pulp', 3.99), Y2: item('Y2', 'Yogurt', 2.49) })[sku] ?? null };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const host = { host: 'acme.shop.countera.ai' };
    const r = await app.inject({ url: '/', headers: host });
    assert.match(r.body, /Mango lassi/);
    assert.match(r.body, /Mango pulp/);
    assert.match(r.body, /Add all 2 to my list/);
    assert.match(r.body, /<li>Serve &lt;b&gt;cold&lt;\/b&gt;\.<\/li>/);
    const token = r.body.match(/name="l" value="([^"]+)"/)[1].replace(/&amp;/g, '&');
    const add = await app.inject({ method: 'POST', url: '/list/add', headers: { ...host, origin: 'https://acme.shop.countera.ai', 'content-type': 'application/x-www-form-urlencoded' }, payload: `l=${encodeURIComponent(token)}` });
    assert.equal(add.statusCode, 303);
    assert.match(String(add.headers['set-cookie']), /cs_cart=/);
});

test('in-results banner (R4): a block in collection.results.between shows after the 8th product', async () => {
    const items = Array.from({ length: 12 }, (_, i) => ({ sku: 'S' + i, name: 'Item ' + i, price: 1.5 }));
    const page = { areas: { 'collection.results.between': [{ id: 'mid', type: 'banner', settings: { heading: 'Mid-results offer' } }] } };
    const catalog = { site: async () => ({ slug: 'acme', name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }), search: async () => [],
        categories: async () => [{ id: 'f', slug: 'frozen', name: 'Frozen' }], deals: async () => [],
        page: async (slug, t) => (t === 'collection' ? page : null),
        collection: async () => ({ items, page: 0, size: 24, total: 12, hasNext: false, facets: { brands: [] } }) };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const r = await app.inject({ url: '/collections/frozen', headers: { host: 'acme.shop.countera.ai' } });
    const at = r.body.indexOf('Mid-results offer');
    const cards = [...r.body.matchAll(/cs-card__name/g)].map((m) => m.index);
    assert.equal(cards.length, 12);
    assert.ok(at > cards[7] && at < cards[8], 'banner sits between the 8th and 9th product');
});

test('shopper sign-in (F16): code by text, signed HttpOnly session, private name endpoint, sign out, limits', async () => {
    const sent = [];
    const catalog = { site: async () => ({ slug: 'acme', name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }), search: async () => [],
        categories: async () => [], deals: async () => [],
        sendCode: async (slug, who) => { sent.push(who); return true; },
        verifyCode: async (slug, who, code) => (code === '123456' ? { customerId: 'cust-1', firstName: 'Asha' } : null) };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_COOKIE_SECRET: 'x'.repeat(40) }), catalog);
    const host = 'acme.shop.countera.ai';
    const post = (url, body, cookie) => app.inject({ method: 'POST', url, payload: new URLSearchParams(body).toString(),
        headers: { host, origin: `https://${host}`, 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) } });

    const form = await app.inject({ url: '/account/sign-in', headers: { host } });
    assert.equal(form.statusCode, 200);
    assert.match(form.headers['cache-control'], /no-store/);
    assert.match(form.body, /Mobile number or email/);

    const step2 = await post('/account/send-code', { who: '(510) 555-0100' });
    assert.match(step2.body, /We sent a code to/);
    assert.deepEqual(sent[0], { phone: '5105550100' });

    const wrong = await post('/account/verify', { who: '5105550100', code: '000000' });
    assert.match(wrong.body, /not right or has expired/);
    assert.equal(wrong.headers['set-cookie'], undefined);

    const ok = await post('/account/verify', { who: '5105550100', code: '123456', return_to: '/cart' });
    assert.equal(ok.statusCode, 303);
    assert.equal(ok.headers.location, '/cart');
    const cookie = String(ok.headers['set-cookie']);
    assert.match(cookie, /cs_shopper=/);
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /Secure/i);
    assert.match(cookie, /SameSite=Lax/i);
    const session = cookie.split(';')[0];

    const me = await app.inject({ url: '/account/me.json', headers: { host, cookie: session } });
    assert.deepEqual(JSON.parse(me.body), { signedIn: true, firstName: 'Asha' });
    assert.match(me.headers['cache-control'], /private, no-store/);
    const forged = await app.inject({ url: '/account/me.json', headers: { host, cookie: session.replace(/.$/, (c) => (c === 'a' ? 'b' : 'a')) } });
    assert.deepEqual(JSON.parse(forged.body), { signedIn: false });

    const home = await app.inject({ url: '/', headers: { host, cookie: session } });
    assert.doesNotMatch(home.body, /Asha/, 'cached pages never carry the name');

    const out = await post('/account/sign-out', {}, session);
    assert.equal(out.statusCode, 303);
    assert.match(String(out.headers['set-cookie']), /cs_shopper=;/);

    const offsite = await app.inject({ method: 'POST', url: '/account/verify', payload: 'who=1&code=123456',
        headers: { host, origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded' } });
    assert.equal(offsite.statusCode, 403);

    for (let i = 0; i < 4; i++) await post('/account/send-code', { who: '5105550100' });
    const limited = await post('/account/send-code', { who: '5105550100' });
    assert.match(limited.body, /Too many codes/);
});

test('asset URLs carry a content hash; only the hashed URL is cached as immutable', async () => {
    const app = await buildServer(cfg({ STOREFRONT_ENABLED: 'true' }), noSites);
    const r = await app.inject({ url: '/', headers: { host: 'dev.shop.countera.ai' } });
    const m = r.body.match(/href="(\/assets\/fresh-market\/[^"]+\/theme\.css)\?v=([0-9a-f]{10})"/);
    assert.ok(m, 'stylesheet link has ?v=<hash>');
    const pinned = await app.inject({ url: `${m[1]}?v=${m[2]}` });
    assert.match(pinned.headers['cache-control'], /immutable/);
    const bare = await app.inject({ url: m[1] });
    assert.equal(bare.headers['cache-control'], 'public, max-age=300');
    const stale = await app.inject({ url: `${m[1]}?v=0000000000` });
    assert.doesNotMatch(stale.headers['cache-control'], /immutable/);
});

test('no-photo placeholder shows the first letter, not a leading digit', async () => {
    const item = { sku: 'A', name: '24 Mantra Aloo Paratha', price: 4.99, imageUrl: null };
    const catalog = { site: async () => ({ slug: 'acme', name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }), search: async () => [item],
        categories: async () => [], deals: async () => [] };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const r = await app.inject({ url: '/search?q=paratha', headers: { host: 'acme.shop.countera.ai' } });
    assert.match(r.body, /cs-card__noimg" aria-hidden="true">M</);
});

test('pickup list: Remove really removes (quantity box is in the same form) and Update keeps the line in place', async () => {
    const catalog = { site: async () => ({ slug: 'acme', name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }), search: async () => [],
        categories: async () => [], deals: async () => [] };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_COOKIE_SECRET: 'y'.repeat(40) }), catalog);
    const host = 'acme.shop.countera.ai';
    let cookie = '';
    const post = async (url, body) => {
        const r = await app.inject({ method: 'POST', url, payload: body, headers: { host, origin: `https://${host}`, 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) } });
        const c = r.headers['set-cookie']; if (c) cookie = String(c).split(';')[0];
        return r;
    };
    await post('/cart/add', 'sku=A&quantity=1');
    await post('/cart/add', 'sku=B&quantity=1');
    await post('/cart/update', 'sku=A&quantity=3');
    const { decodeCart } = await import('../src/cart.js');
    const lines = () => decodeCart(decodeURIComponent(cookie.split('=').slice(1).join('=')), 'y'.repeat(40));
    assert.deepEqual(lines().map((l) => `${l.sku}${l.quantity}`), ['A3', 'B1']);
    await post('/cart/update', 'sku=B&quantity=1&remove=1');
    assert.deepEqual(lines().map((l) => l.sku), ['A']);
});

test('DMart-style menu: departments with sub-departments, admin order/names/hidden/links applied', async () => {
    const all = [{ id: 'g', parentId: null, slug: 'grocery', name: 'Grocery' }, { id: 'r', parentId: 'g', slug: 'rice', name: 'Rice' },
        { id: 'f', parentId: null, slug: 'frozen', name: 'Frozen' }, { id: 'd', parentId: null, slug: 'dry', name: 'Dry' },
        { id: 'e', parentId: null, slug: 'empty', name: 'Empty', hasProducts: false }];
    const menu = { label: 'Shop by aisle', barCount: 2, departments: [{ slug: 'frozen', label: 'Frozen foods' }, { slug: 'dry', hidden: true }],
        links: [{ label: 'Deals', href: '/search?q=deal' }] };
    const catalog = { site: async () => ({ slug: 'acme', name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }), search: async () => [],
        categories: async () => all, deals: async () => [], look: async () => ({ menu, template: 'everyday-value' }) };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const r = await app.inject({ url: '/', headers: { host: 'acme.shop.countera.ai' } });
    const nav = r.body.slice(r.body.indexOf('class="cs-nav cs-vnav"'), r.body.indexOf('</nav>', r.body.indexOf('class="cs-nav cs-vnav"')));
    assert.match(nav, /Shop by aisle/);
    const order = [...nav.matchAll(/class="cs-mega__dept" href="\/collections\/([a-z]+)"/g)].map((m) => m[1]);
    assert.deepEqual(order, ['frozen', 'grocery'], 'admin order first, hidden and empty departments left out');
    assert.match(nav, />Frozen foods</);
    assert.match(nav, /href="\/collections\/rice">Rice</);
    assert.match(nav, /All Grocery/);
    assert.match(nav, /class="cs-nav__link" href="\/search\?q=deal">Deals</);
});

test('deals page lists products on promotion at the store, with an empty state', async () => {
    const mk = (deals) => ({ site: async () => ({ slug: 'acme', name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }), search: async () => [],
        categories: async () => [], deals: async () => deals });
    const host = { host: 'acme.shop.countera.ai' };
    const a = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), mk([{ sku: 'X', name: 'Mango pulp', price: 2.99, deal: { title: '2 for $5' } }]));
    const r = await a.inject({ url: '/deals', headers: host });
    assert.equal(r.statusCode, 200);
    assert.match(r.body, /This week's deals|This week&#39;s deals/);
    assert.match(r.body, /Mango pulp/);
    const b = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), mk([]));
    assert.match((await b.inject({ url: '/deals', headers: host })).body, /No deals at this store right now/);
});

test('store templates: a company on Everyday Value gets the value-mart layout; others keep Fresh Market', async () => {
    const all = [{ id: 'g', parentId: null, slug: 'grocery', name: 'Grocery' }, { id: 'r', parentId: 'g', slug: 'rice', name: 'Rice' }];
    const mk = (template) => ({ site: async () => ({ slug: 'acme', name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }), search: async () => [],
        categories: async () => all, deals: async () => [], look: async () => (template ? { template } : {}),
        collection: async () => ({ items: [{ sku: 'A', name: 'Basmati', price: 9.99, deal: { title: 'Save $2' }, size: '10 lb' }] }) });
    const host = { host: 'acme.shop.countera.ai' };
    const value = await (await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), mk('everyday-value'))).inject({ url: '/', headers: host });
    assert.match(value.body, /class="cs-wrap cs-vh"/);
    assert.match(value.body, /All categories/);
    assert.match(value.body, /assets\/everyday-value\/0\.1\.0\/theme\.css\?v=/);
    assert.match(value.body, /Popular right now/);
    assert.match(value.body, /cs-vcard__ribbon">Save \$2</);
    const fresh = await (await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), mk(null))).inject({ url: '/', headers: host });
    assert.match(fresh.body, /assets\/fresh-market\/0\.1\.0\/theme\.css/);
    assert.doesNotMatch(fresh.body, /cs-vh__/);
    const unknown = await (await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), mk('nope'))).inject({ url: '/', headers: host });
    assert.match(unknown.body, /assets\/fresh-market\//);
});

test('popular rail: best sellers at the store, first department when the store has no recent sales', async () => {
    const all = [{ id: 'g', parentId: null, slug: 'grocery', name: 'Grocery' }];
    const mk = (best) => ({ site: async () => ({ slug: 'acme', name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }), search: async () => [],
        categories: async () => all, deals: async () => [], bestSellers: async () => best,
        collection: async () => ({ items: [{ sku: 'z1', name: 'Zz first department item', price: 2 }] }),
        look: async () => ({ template: 'everyday-value' }) });
    const a = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), mk([{ sku: 'm1', name: 'Whole milk gallon', price: 4.99 }]));
    const r = await a.inject({ url: '/', headers: { host: 'acme.shop.countera.ai' } });
    assert.match(r.body, /Whole milk gallon/);
    assert.doesNotMatch(r.body, /Zz first department item/);
    const b = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), mk([]));
    const r2 = await b.inject({ url: '/', headers: { host: 'acme.shop.countera.ai' } });
    assert.match(r2.body, /Zz first department item/);
});

test('cart slider: /cart/drawer is a private fragment with the priced lines and its page-builder areas', async () => {
    for (const template of ['everyday-value', 'fresh-market']) {
        const catalog = {
            site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
            search: async () => [], categories: async () => [], look: async () => ({ template }),
            cart: async () => ({ itemCount: 2, subtotal: 10, discount: 1, tax: 0, taxUnavailable: false, deposit: 0, total: 9, promotions: [], missing: [],
                lines: [{ sku: 'r1', name: 'Basmati rice', quantity: 2, unitPrice: 5, lineTotal: 9, lineDiscount: 1 }] }),
            page: async (slug, t) => t === 'cart-drawer' ? { areas: { 'drawer.below_total': [{ type: 'rich-text', settings: { heading: 'Free pickup over $35' } }] } } : null,
        };
        const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_COOKIE_SECRET: 's4' }), catalog);
        const h = { host: 'acme.shop.countera.ai', origin: 'https://acme.shop.countera.ai', 'content-type': 'application/x-www-form-urlencoded' };
        const add = await app.inject({ method: 'POST', url: '/cart/add', headers: h, payload: 'sku=r1&quantity=2' });
        const cookie = `cs_cart=${add.cookies.find((c) => c.name === 'cs_cart').value}`;
        const r = await app.inject({ url: '/cart/drawer', headers: { host: h.host, cookie } });
        assert.equal(r.statusCode, 200);
        assert.match(r.headers['cache-control'], /private, no-store/);
        assert.doesNotMatch(r.body, /<html|<header/i, `${template}: fragment only`);
        assert.match(r.body, /Your list <span>\(2\)<\/span>/);
        assert.match(r.body, /Basmati rice/);
        assert.match(r.body, /Free pickup over \$35/);
        assert.match(r.body, /data-drawer-form/);
        const empty = await app.inject({ url: '/cart/drawer', headers: { host: h.host } });
        assert.match(empty.body, /Your list is empty/);
        const home = await app.inject({ url: '/', headers: { host: h.host } });
        assert.match(home.body, /cart-drawer\.js/);
    }
});

test('search as you type: /search/suggest.json gives departments + first priced products at the store', async () => {
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        categories: async () => [{ id: 'r', parentId: null, slug: 'rice', name: 'Rice & grains' }, { id: 'f', parentId: null, slug: 'frozen', name: 'Frozen' }],
        search: async (slug, storeId, q) => [{ sku: 'a1', name: 'Aged basmati rice', price: 18.99, memberPrice: 16.99, size: '10 lb', imageUrl: null, deal: { title: 'Save $3' } },
            { sku: 'x', name: 'No price here', price: null }],
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const r = await app.inject({ url: '/search/suggest.json?q=rice', headers: { host: 'acme.shop.countera.ai' } });
    assert.equal(r.statusCode, 200);
    const d = r.json();
    assert.deepEqual(d.departments, [{ name: 'Rice & grains', slug: 'rice' }]);
    assert.equal(d.products.length, 1);
    assert.equal(d.products[0].deal, 'Save $3');
    assert.match(r.headers['cache-control'], /public, max-age=60/);
    const short = await app.inject({ url: '/search/suggest.json?q=r', headers: { host: 'acme.shop.countera.ai' } });
    assert.deepEqual(short.json().products, []);
});

test('buy it again: hidden block on the cached home; private cards for a signed-in shopper only', async () => {
    let asked;
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [], categories: async () => [], deals: async () => [], look: async () => ({ template: 'everyday-value' }),
        buyAgain: async (slug, storeId, customerId) => { asked = customerId; return [{ sku: 'g1', name: 'Desi ghee 1 lb', price: 9.99 }]; },
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_COOKIE_SECRET: 's5' }), catalog);
    const host = 'acme.shop.countera.ai';
    const home = await app.inject({ url: '/', headers: { host } });
    assert.match(home.body, /data-buy-again="\/account\/buy-again"[^>]*hidden/);
    assert.match(home.body, /buy-again\.js/);
    assert.doesNotMatch(home.body, /Desi ghee/, 'never in the shared page');
    const out = await app.inject({ url: '/account/buy-again', headers: { host } });
    assert.equal(out.statusCode, 204);
    assert.equal(asked, undefined);
    const { encodeShopper } = await import('../src/shopper.js');
    const cookie = `cs_shopper=${encodeShopper({ customerId: 'cust-9', firstName: 'Asha' }, 's5')}`;
    const r = await app.inject({ url: '/account/buy-again', headers: { host, cookie } });
    assert.equal(r.statusCode, 200);
    assert.equal(asked, 'cust-9');
    assert.match(r.headers['cache-control'], /private, no-store/);
    assert.match(r.body, /Desi ghee 1 lb/);
    assert.doesNotMatch(r.body, /<html/i);
    const forged = await app.inject({ url: '/account/buy-again', headers: { host, cookie: 'cs_shopper=eyJjIjoieCJ9.bad' } });
    assert.equal(forged.statusCode, 204);
});

test('sold by weight: add 1 lb, adding again adds weight, the list prices by weight, 0 lb removes', async () => {
    let sent;
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [], categories: async () => [],
        cart: async (slug, storeId, lines) => { sent = lines; return { itemCount: 1, subtotal: 4.49, discount: 0, tax: 0, deposit: 0, total: 4.49, promotions: [], missing: [],
            lines: lines.map((l) => ({ sku: l.sku, name: 'Okra', quantity: 1, weight: l.weight, unitPrice: 2.99, lineTotal: 4.49, lineDiscount: 0, soldByWeight: true })) }; },
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_COOKIE_SECRET: 's6' }), catalog);
    const h = { host: 'acme.shop.countera.ai', origin: 'https://acme.shop.countera.ai', 'content-type': 'application/x-www-form-urlencoded' };
    let cookie = '';
    const post = async (url, payload) => {
        const r = await app.inject({ method: 'POST', url, headers: { ...h, cookie }, payload });
        const c = r.cookies.find((x) => x.name === 'cs_cart'); if (c) cookie = `cs_cart=${c.value}`;
        return r;
    };
    await post('/cart/add', 'sku=OKRA&quantity=1&weight=1');
    await post('/cart/add', 'sku=OKRA&quantity=1&weight=0.5');
    const list = await app.inject({ url: '/cart', headers: { host: h.host, cookie } });
    assert.deepEqual(sent, [{ sku: 'OKRA', quantity: 1, weight: 1.5 }]);
    assert.match(list.body, /<output>1.5 lb<\/output>/);
    assert.match(list.body, /name="weight" value="1.75"/);
    assert.match(list.body, /\$2.99 \/ lb/);
    const drawer = await app.inject({ url: '/cart/drawer', headers: { host: h.host, cookie } });
    assert.match(drawer.body, /name="weight" value="1.75"/);
    assert.match(drawer.body, /1.5 lb/);
    await post('/cart/update', 'sku=OKRA&weight=0');
    const after = await app.inject({ url: '/cart', headers: { host: h.host, cookie } });
    assert.match(after.body, /Your list is empty/);
});

test('saved for later: heart toggles a signed cookie list; /saved prices them at the store; hearts marked privately', async () => {
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [], categories: async () => [], deals: async () => [{ sku: 'g1', name: 'Desi ghee', price: 9.99 }],
        cart: async (slug, storeId, lines) => ({ lines: lines.map((l) => ({ sku: l.sku, name: 'Desi ghee', unitPrice: 9.99, quantity: 1 })) }),
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_COOKIE_SECRET: 's7' }), catalog);
    const h = { host: 'acme.shop.countera.ai', origin: 'https://acme.shop.countera.ai', 'content-type': 'application/x-www-form-urlencoded' };
    const home = await app.inject({ url: '/', headers: { host: h.host } });
    assert.match(home.body, /data-save="g1" aria-pressed="false"/);
    const t1 = await app.inject({ method: 'POST', url: '/saved/toggle', headers: { ...h, accept: 'application/json' }, payload: 'sku=g1' });
    assert.deepEqual(t1.json(), { saved: true, count: 1 });
    const cookie = `cs_saved=${t1.cookies.find((c) => c.name === 'cs_saved').value}`;
    const j = await app.inject({ url: '/saved.json', headers: { host: h.host, cookie } });
    assert.deepEqual(j.json().skus, ['g1']);
    assert.match(j.headers['cache-control'], /private/);
    const page = await app.inject({ url: '/saved', headers: { host: h.host, cookie } });
    assert.match(page.body, /Saved for later/);
    assert.match(page.body, /data-save="g1" aria-pressed="true"/);
    const t2 = await app.inject({ method: 'POST', url: '/saved/toggle', headers: { ...h, accept: 'application/json', cookie }, payload: 'sku=g1' });
    assert.deepEqual(t2.json(), { saved: false, count: 0 });
    const evil = await app.inject({ method: 'POST', url: '/saved/toggle', headers: { ...h, origin: 'https://evil.example' }, payload: 'sku=g1' });
    assert.equal(evil.statusCode, 403);
    const cartCookie = await app.inject({ url: '/saved.json', headers: { host: h.host, cookie: cookie.replace('cs_saved', 'cs_cart') } });
    assert.deepEqual(cartCookie.json().skus, [], 'a cart cookie is not a saved list');
});

test('search: department chips with counts, ?dept narrows, names with & encoded', async () => {
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        categories: async () => [],
        search: async () => [{ sku: 'a', name: 'Rice A', price: 1, category: 'Grocery' }, { sku: 'b', name: 'Rice B', price: 1, category: 'Grocery' },
            { sku: 'c', name: 'Rice crackers', price: 1, category: 'Biscuits, Cookies & Crackers' }],
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const r = await app.inject({ url: '/search?q=rice', headers: { host: 'acme.shop.countera.ai' } });
    assert.match(r.body, /All \(3\)/);
    assert.match(r.body, />Grocery \(2\)</);
    assert.match(r.body, /dept=Biscuits%2C\+Cookies\+%26\+Crackers/);
    const n = await app.inject({ url: '/search?q=rice&dept=' + encodeURIComponent('Biscuits, Cookies & Crackers'), headers: { host: 'acme.shop.countera.ai' } });
    assert.match(n.body, /1 results for “rice” in Biscuits, Cookies &amp; Crackers/);
    assert.doesNotMatch(n.body, /Rice A/);
    const junk = await app.inject({ url: '/search?q=rice&dept=Nope', headers: { host: 'acme.shop.countera.ai' } });
    assert.match(junk.body, /3 results for “rice”<\/h1>/);
});

test('member prices: a signed-in shopper\'s list is priced with their customer id and shows the member price', async () => {
    const seen = [];
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [], categories: async () => [],
        cart: async (slug, storeId, lines, customerId) => { seen.push(customerId); return { itemCount: 1, subtotal: 10.99, discount: 0, memberSavings: 2, tax: 0, deposit: 0, total: 10.99, promotions: [], missing: [],
            lines: [{ sku: 'g', name: 'Ghee', quantity: 1, unitPrice: customerId ? 10.99 : 12.99, regularPrice: 12.99, memberApplied: Boolean(customerId), lineTotal: 10.99, lineDiscount: 0 }] }; },
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_COOKIE_SECRET: 's8' }), catalog);
    const h = { host: 'acme.shop.countera.ai', origin: 'https://acme.shop.countera.ai', 'content-type': 'application/x-www-form-urlencoded' };
    const add = await app.inject({ method: 'POST', url: '/cart/add', headers: h, payload: 'sku=g&quantity=1' });
    const cart = `cs_cart=${add.cookies.find((c) => c.name === 'cs_cart').value}`;
    const anon = await app.inject({ url: '/cart', headers: { host: h.host, cookie: cart } });
    assert.doesNotMatch(anon.body, /class="cs-member-tag">Member price/);
    const { encodeShopper } = await import('../src/shopper.js');
    const id = '33333333-3333-3333-3333-333333333333';
    const signed = `${cart}; cs_shopper=${encodeShopper({ customerId: id, firstName: 'Asha' }, 's8')}`;
    const r = await app.inject({ url: '/cart', headers: { host: h.host, cookie: signed } });
    assert.match(r.body, /Member price<\/b> <s>\$12.99<\/s>/);
    assert.match(r.body, /Member prices<\/dt><dd>−\$2.00/);
    const d = await app.inject({ url: '/cart/drawer', headers: { host: h.host, cookie: signed } });
    assert.match(d.body, /Member prices/);
    assert.deepEqual(seen, [null, id, id]);
});

test('saved for later, signed in: the account list is used and written; sign-in merges this device\'s list', async () => {
    const account = { list: ['OLD'] };
    const calls = [];
    const id = '44444444-4444-4444-4444-444444444444';
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [], categories: async () => [],
        savedGet: async (slug, who) => { calls.push(['get', who]); return [...account.list]; },
        savedPut: async (slug, who, skus) => { calls.push(['put', who, skus]); account.list = [...skus]; return skus; },
        verifyCode: async () => ({ customerId: id, firstName: 'Asha' }),
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_COOKIE_SECRET: 's9' }), catalog);
    const h = { host: 'acme.shop.countera.ai', origin: 'https://acme.shop.countera.ai', 'content-type': 'application/x-www-form-urlencoded' };
    // signed out: device list only, the account is never touched
    const t = await app.inject({ method: 'POST', url: '/saved/toggle', headers: { ...h, accept: 'application/json' }, payload: 'sku=NEW' });
    assert.deepEqual(t.json(), { saved: true, count: 1 });
    assert.equal(calls.length, 0);
    const device = `cs_saved=${t.cookies.find((c) => c.name === 'cs_saved').value}`;
    // sign in on this device → device item joins the account list
    const v = await app.inject({ method: 'POST', url: '/account/verify', headers: { ...h, cookie: device }, payload: 'who=5551234567&code=123456' });
    assert.equal(v.statusCode, 303);
    assert.deepEqual(account.list, ['NEW', 'OLD']);
    const shopper = v.cookies.find((c) => c.name === 'cs_shopper').value;
    // another device, signed in, no cookie list: sees the account list
    const j = await app.inject({ url: '/saved.json', headers: { host: h.host, cookie: `cs_shopper=${shopper}` } });
    assert.deepEqual(j.json().skus, ['NEW', 'OLD']);
    const off = await app.inject({ method: 'POST', url: '/saved/toggle', headers: { ...h, accept: 'application/json', cookie: `cs_shopper=${shopper}` }, payload: 'sku=OLD' });
    assert.deepEqual(off.json(), { saved: false, count: 1 });
    assert.deepEqual(account.list, ['NEW']);
});

test('delivery checkout: address → options → place with a server-made reference; retries reuse it; a declined card keeps the list', async () => {
    const placed = [];
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [], categories: async () => [], look: async () => ({ offerDelivery: true }),
        cart: async (slug, storeId, lines) => ({ itemCount: 1, subtotal: 20, discount: 0, tax: 0, deposit: 0, total: 20, promotions: [], missing: [],
            lines: lines.map((l) => ({ sku: l.sku, name: 'Rice', quantity: l.quantity, unitPrice: 20, lineTotal: 20, lineDiscount: 0 })) }),
        deliveryQuote: async (slug, storeId, lines, who, address) => (address.postalCode === '99999' ? { available: false, rates: [] }
            : { available: true, testMode: true, rates: [{ code: 'ground', label: 'Standard delivery', amount: 4.99, minDays: 2, maxDays: 4 }] }),
        placeDelivery: async (slug, storeId, lines, who, address, phone, email, rate, token, ref) => {
            placed.push({ rate, token, ref, zip: address.postalCode });
            if (token.includes('decline')) throw new Error('Your card was not accepted: Declined (test card)');
            if (token.includes('unknown')) throw new Error('We could not confirm the payment. Do not pay again — the store will contact you.');
            return { orderNumber: 'ORD-77', total: 24.99, deliveryLabel: 'Standard delivery' };
        },
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_COOKIE_SECRET: 's10' }), catalog);
    const h = { host: 'acme.shop.countera.ai', origin: 'https://acme.shop.countera.ai', 'content-type': 'application/x-www-form-urlencoded' };
    const jar = {};
    const keep = (r) => r.cookies.forEach((c) => { if (c.value) jar[c.name] = c.value; else delete jar[c.name]; });
    const cookie = () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
    keep(await app.inject({ method: 'POST', url: '/cart/add', headers: h, payload: 'sku=RICE&quantity=1' }));
    const list = await app.inject({ url: '/cart', headers: { host: h.host, cookie: cookie() } });
    assert.match(list.body, /Get it delivered →/);
    const start = await app.inject({ url: '/checkout/delivery', headers: { host: h.host, cookie: cookie() } });
    keep(start);
    assert.ok(jar.cs_co, 'checkout reference cookie set');
    assert.match(start.headers['cache-control'], /private, no-store/);
    const addr = 'name=Asha+Rao&street=1+Main+St&city=Fremont&state=ca&postalCode=94536&phone=5105550101';
    const far = await app.inject({ method: 'POST', url: '/checkout/delivery/options', headers: { ...h, cookie: cookie() }, payload: addr.replace('94536', '99999') });
    assert.match(far.body, /not delivering to this address/);
    const opts = await app.inject({ method: 'POST', url: '/checkout/delivery/options', headers: { ...h, cookie: cookie() }, payload: addr });
    assert.match(opts.body, /Standard delivery/);
    assert.match(opts.body, /Test mode — no money moves/);
    assert.match(opts.body, /name="state" value="CA"/);
    const declined = await app.inject({ method: 'POST', url: '/checkout/delivery/place', headers: { ...h, cookie: cookie() }, payload: `${addr}&rate=ground&payment_token=tok_test_decline_card` });
    keep(declined);
    assert.match(declined.body, /not accepted/);
    const ok = await app.inject({ method: 'POST', url: '/checkout/delivery/place', headers: { ...h, cookie: cookie() }, payload: `${addr}&rate=ground&payment_token=tok_test_approve_visa` });
    assert.equal(ok.statusCode, 303);
    keep(ok);
    assert.notEqual(placed[0].ref, placed[1].ref, 'a declined attempt is finished: the next try gets a new reference');
    assert.match(declined.body, /Standard delivery/, 'options are offered again after a decline');
    assert.match(placed[0].ref, /^web-[0-9a-f]{24}$/);
    assert.equal(jar.cs_cart, undefined, 'list cleared after the order');
    const done = await app.inject({ url: '/checkout/delivery/done', headers: { host: h.host, cookie: cookie() } });
    assert.match(done.body, /ORD-77/);
    // an unknown outcome keeps the reference (no second charge on retry)
    keep(await app.inject({ url: '/checkout/delivery', headers: { host: h.host, cookie: cookie() } }));
    keep(await app.inject({ method: 'POST', url: '/cart/add', headers: { ...h, cookie: cookie() }, payload: 'sku=RICE&quantity=1' }));
    await app.inject({ method: 'POST', url: '/checkout/delivery/place', headers: { ...h, cookie: cookie() }, payload: `${addr}&rate=ground&payment_token=tok_test_unknown` });
    await app.inject({ method: 'POST', url: '/checkout/delivery/place', headers: { ...h, cookie: cookie() }, payload: `${addr}&rate=ground&payment_token=tok_test_unknown` });
    assert.equal(placed.at(-1).ref, placed.at(-2).ref, 'unknown outcome: same reference on retry');
    const forged = await app.inject({ method: 'POST', url: '/checkout/delivery/place', headers: { ...h, cookie: 'cs_co=web-aaaaaaaa.bad; ' + cookie() }, payload: `${addr}&rate=ground&payment_token=tok_test_approve_visa` });
    assert.doesNotMatch(forged.body, /web-aaaaaaaa/);
});

test('CDN: X-CS-Host picks the store only with the CloudFront secret', async () => {
    const catalog = { site: async (slug) => (slug === 'acme' ? { slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] } : null),
        search: async () => [], categories: async () => [] };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_ORIGIN_KEY: 'k'.repeat(40) }), catalog);
    const ok = await app.inject({ url: '/', headers: { host: 'dev.countera.ai', 'x-cs-host': 'acme.shop-dev.countera.ai', 'x-cs-origin': 'k'.repeat(40) } });
    assert.equal(ok.statusCode, 200);
    assert.match(ok.body, /Acme/);
    const spoof = await app.inject({ url: '/', headers: { host: 'dev.countera.ai', 'x-cs-host': 'acme.shop.countera.ai', 'x-cs-origin': 'wrong' } });
    assert.equal(spoof.statusCode, 404);
    // a form post from the shopper's CDN address passes the same-site check
    const add = await app.inject({ method: 'POST', url: '/cart/add', headers: { host: 'dev.countera.ai', 'x-cs-host': 'acme.shop-dev.countera.ai', 'x-cs-origin': 'k'.repeat(40),
        origin: 'https://acme.shop-dev.countera.ai', 'content-type': 'application/x-www-form-urlencoded' }, payload: 'sku=A&quantity=1' });
    assert.equal(add.statusCode, 303);
});

test('cart in our system: the browser keeps only a signed cart id; add/update/clear go to the cart service; it falls back to the cookie when down', async () => {
    const carts = new Map();
    let down = false;
    let loads = 0;
    const id = '55555555-5555-5555-5555-555555555555';
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [], categories: async () => [],
        cartLoad: async (slug, cartId) => { loads++; if (down) throw new Error('down'); return { cartId: cartId || id, lines: carts.get(cartId || id) || [] }; },
        cartSave: async (slug, cartId, who, lines) => { if (down) throw new Error('down'); carts.set(cartId || id, lines); return { cartId: cartId || id, lines }; },
        cart: async (slug, storeId, lines) => ({ itemCount: lines.length, subtotal: 1, discount: 0, tax: 0, deposit: 0, total: 1, promotions: [], missing: [],
            lines: lines.map((l) => ({ sku: l.sku, name: l.sku, quantity: l.quantity, unitPrice: 1, lineTotal: 1, lineDiscount: 0 })) }),
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_COOKIE_SECRET: 's11' }), catalog);
    const h = { host: 'acme.shop.countera.ai', origin: 'https://acme.shop.countera.ai', 'content-type': 'application/x-www-form-urlencoded' };
    const jar = {};
    const keep = (r) => r.cookies.forEach((c) => { if (c.value) jar[c.name] = c.value; else delete jar[c.name]; });
    const cookie = () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
    keep(await app.inject({ method: 'POST', url: '/cart/add', headers: h, payload: 'sku=RICE&quantity=2' }));
    assert.ok(jar.cs_cid, 'a signed cart id');
    assert.equal(jar.cs_cart, undefined, 'no lines in the browser');
    assert.deepEqual(carts.get(id), [{ sku: 'RICE', quantity: 2 }]);
    keep(await app.inject({ method: 'POST', url: '/cart/update', headers: { ...h, cookie: cookie() }, payload: 'sku=RICE&quantity=5' }));
    assert.deepEqual(carts.get(id), [{ sku: 'RICE', quantity: 5 }]);
    const before = loads;
    const count = await app.inject({ url: '/cart/summary.json', headers: { host: h.host, cookie: cookie() } });
    assert.equal(count.json().count, 5);
    assert.equal(loads, before, 'the badge reads the signed cookie, not the cart service');
    const fresh = await app.inject({ url: '/cart/summary.json', headers: { host: h.host } });
    assert.equal(fresh.json().count, 0);
    await app.inject({ url: '/cart', headers: { host: h.host } });
    assert.equal(loads, before, 'a visitor with no cart costs no cart-service call');
    // cart service down: shopping goes on in the cookie, and moves back on the next save
    down = true;
    const during = await app.inject({ url: '/cart/summary.json', headers: { host: h.host, cookie: cookie() } });
    assert.equal(during.statusCode, 200, 'the store keeps working');
    keep(await app.inject({ method: 'POST', url: '/cart/add', headers: { ...h, cookie: cookie() }, payload: 'sku=DAL&quantity=1' }));
    assert.ok(jar.cs_cart, 'kept in the cookie meanwhile');
    down = false;
    keep(await app.inject({ method: 'POST', url: '/cart/add', headers: { ...h, cookie: cookie() }, payload: 'sku=TEA&quantity=1' }));
    assert.deepEqual(carts.get(id).map((l) => l.sku), ['RICE', 'DAL', 'TEA'], 'nothing lost across the outage');
    assert.equal(jar.cs_cart, undefined, 'cookie cart moved into the system');
});

test('product photos stored on the app host become absolute (the store may be served from the CDN address)', async () => {
    const { absolutizeImages } = await import('../src/catalog.js');
    const data = { storefrontSearch: [{ imageUrl: '/api/v1/files/download/p/a.jpg' }, { imageUrl: 'https://cdn.example/b.jpg' }, { imageUrl: '//evil/x.jpg' }, { imageUrl: null }],
        nested: { lines: [{ imageUrl: '/api/v1/files/x.png' }] } };
    absolutizeImages(data, 'https://dev.countera.ai');
    assert.equal(data.storefrontSearch[0].imageUrl, 'https://dev.countera.ai/api/v1/files/download/p/a.jpg');
    assert.equal(data.storefrontSearch[1].imageUrl, 'https://cdn.example/b.jpg');
    assert.equal(data.storefrontSearch[2].imageUrl, '//evil/x.jpg');
    assert.equal(data.nested.lines[0].imageUrl, 'https://dev.countera.ai/api/v1/files/x.png');
});

test('metrics: request latency per route and the shopper funnel per store (Prometheus text)', async () => {
    const catalog = { site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [{ sku: 'a', name: 'Rice', price: 1, category: 'Grocery' }], categories: async () => [] };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const h = { host: 'acme.shop.countera.ai', origin: 'https://acme.shop.countera.ai', 'content-type': 'application/x-www-form-urlencoded' };
    await app.inject({ url: '/', headers: { host: h.host } });
    await app.inject({ url: '/search?q=rice', headers: { host: h.host } });
    await app.inject({ method: 'POST', url: '/cart/add', headers: h, payload: 'sku=a&quantity=1' });
    const text = app.metrics.render();
    assert.match(text, /storefront_events_total\{event="page_view",page="index",store="acme"\} 1/);
    assert.match(text, /storefront_events_total\{event="search",results="some",store="acme"\} 1/);
    assert.match(text, /storefront_events_total\{event="add_to_cart",store="acme"\} 1/);
    assert.match(text, /storefront_http_request_duration_seconds_bucket\{method="POST",route="\/cart\/add",status="3xx",store="acme",le="\+Inf"\} 1/);
    assert.match(text, /# TYPE storefront_http_request_duration_seconds histogram/);
});

test('custom domain through the CDN: the store comes from the domain (only with the origin key)', async () => {
    const catalog = { site: async (slug) => (slug === 'acme' ? { slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] } : null),
        siteByDomain: async (d) => (d === 'shop.acme.com' ? { slug: 'acme', name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] } : null),
        search: async () => [], categories: async () => [] };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_ORIGIN_KEY: 'k'.repeat(40) }), catalog);
    const via = (host, key) => ({ host: 'dev.countera.ai', 'x-cs-host': host, 'x-cs-kind': 'custom', 'x-cs-origin': key });
    const ok = await app.inject({ url: '/', headers: via('shop.acme.com', 'k'.repeat(40)) });
    assert.equal(ok.statusCode, 200);
    assert.match(ok.body, /Acme/);
    assert.equal((await app.inject({ url: '/', headers: via('shop.other.com', 'k'.repeat(40)) })).statusCode, 404);
    assert.equal((await app.inject({ url: '/', headers: via('shop.acme.com', 'wrong') })).statusCode, 404);
    const add = await app.inject({ method: 'POST', url: '/cart/add', headers: { ...via('shop.acme.com', 'k'.repeat(40)), origin: 'https://shop.acme.com', 'content-type': 'application/x-www-form-urlencoded' }, payload: 'sku=A&quantity=1' });
    assert.equal(add.statusCode, 303);
});

test('chat plugins: several settings, functional consent, CSP allows their frames, styles and fonts', async () => {
    const { loadPlugins, resolvePlugins } = await import('../src/plugins.js');
    const manifests = await loadPlugins(new URL('../../../plugins/', import.meta.url).pathname);
    assert.ok(manifests.tawkto && manifests.crisp && manifests.tidio);
    const set = resolvePlugins(manifests, [
        { pluginId: 'tawkto', settings: { propertyId: '64a1b2c3d4e5f60718293a4b', widgetId: 'default' } },
        { pluginId: 'crisp', settings: { websiteId: 'not-a-uuid' } },                    // bad id → left out
    ]);
    assert.equal(set.plugins.length, 1);
    assert.equal(set.plugins[0].consent, 'functional');
    assert.equal(set.plugins[0].src, 'https://embed.tawk.to/64a1b2c3d4e5f60718293a4b/default');
    assert.ok(set.frameOrigins.includes('https://*.tawk.to'));
    assert.ok(set.connectOrigins.includes('wss://*.tawk.to'));
    const { securityHeaders } = await import('../src/security.js');
    const csp = securityHeaders({ nonce: 'n', ...set })['content-security-policy'];
    assert.match(csp, /frame-src 'self' https:\/\/\*\.tawk\.to/);
    assert.match(csp, /font-src 'self' https:\/\/fonts\.gstatic\.com https:\/\/\*\.tawk\.to/);
});

test('newsletter sign-up: same-origin only, honeypot, consent required, rate-limited, then reaches the catalog', async () => {
    const calls = [];
    const catalog = { site: async (slug) => (slug === 'acme' ? { slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] } : null),
        search: async () => [], categories: async () => [],
        newsletter: async (slug, email, name, store) => { calls.push({ slug, email, name, store }); return true; } };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_ALLOW_QUERY_STORE: 'true' }), catalog);
    const post = (payload, origin = 'https://acme.example', ip = '10.0.0.1') => app.inject({ method: 'POST', url: '/newsletter?store=acme',
        headers: { host: 'acme.example', origin, 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': ip }, payload });
    assert.equal((await post('email=a@b.co&consent=1', 'https://evil.example')).statusCode, 403);
    let r = await post('email=a@b.co&consent=1&website=spam');
    assert.match(r.headers.location, /newsletter=ok/);
    assert.equal(calls.length, 0);                                  // bot trap: thanked, nothing saved
    r = await post('email=a@b.co');
    assert.match(r.headers.location, /newsletter=invalid/);         // no consent tick
    r = await post('email=Priya%40Example.com&first_name=Priya&consent=1&return_to=%2F%3Fstore%3Dacme');
    assert.match(r.headers.location, /newsletter=ok#newsletter$/);
    assert.deepEqual(calls[0], { slug: 'acme', email: 'Priya@Example.com', name: 'Priya', store: 's' });
    for (let i = 0; i < 6; i++) r = await post('email=x@y.co&consent=1', undefined, '10.0.0.9');
    assert.match(r.headers.location, /newsletter=busy/);
});

test('product reviews: page shows approved reviews + rating in JSON-LD; writing one needs sign-in', async () => {
    const product = { sku: 'RICE1', name: 'Basmati Rice', price: 9.99, stockLevel: 'IN' };
    const catalog = { site: async (slug) => (slug === 'acme' ? { slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] } : null),
        search: async () => [], categories: async () => [], product: async () => product,
        reviews: async () => ({ count: 2, average: 4.5, reviews: [{ name: 'Priya S.', rating: 5, title: 'Lovely <b>rice</b>', body: 'Cooks well' }, { name: 'Anil K.', rating: 4 }] }),
        submitReview: async () => true };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_ALLOW_QUERY_STORE: 'true' }), catalog);
    const page = await app.inject({ url: '/products/RICE1?store=acme', headers: { host: 'acme.example' } });
    assert.equal(page.statusCode, 200);
    assert.match(page.body, /★ 4.5/);
    assert.match(page.body, /Lovely &lt;b&gt;rice&lt;\/b&gt;/);             // shopper text is escaped
    assert.match(page.body, /"aggregateRating":\{"@type":"AggregateRating","ratingValue":4.5,"reviewCount":2/);
    const post = await app.inject({ method: 'POST', url: '/reviews?store=acme', headers: { host: 'acme.example', origin: 'https://acme.example', 'content-type': 'application/x-www-form-urlencoded' },
        payload: 'sku=RICE1&rating=5&return_to=%2Fproducts%2FRICE1%3Fstore%3Dacme' });
    assert.equal(post.statusCode, 303);
    assert.match(post.headers.location, /\/account\/sign-in\?return_to=/);    // signed out → sign in first
});

test('theme package: section schemas + settings schema load, {% section %} and image_url work, validator catches bad schemas', async () => {
    const { loadTheme } = await import('../src/theme.js');
    const { validateTheme } = await import('../src/validate.js');
    const dir = new URL('../../../themes/fresh-market', import.meta.url).pathname;
    const theme = await loadTheme(dir);
    assert.equal(theme.schemas.newsletter.name, 'Newsletter sign-up');
    assert.ok(theme.settingsSchema.some((g) => g.settings.some((s) => s.id === 'brandColor')));
    const out = await theme.engine.parseAndRender(`{% section 'announcement-bar' %}|{{ 'https://img.example/a.jpg' | image_url: 400 }}|{{ 'javascript:x' | image_url: 400 }}|`, { store: {}, request: {} });
    assert.match(out, /Pickup in 2 hours/);                                 // schema default used
    assert.match(out, /\|https:\/\/img\.example\/a\.jpg\?w=400\|\|$/);
    // a broken theme: bad schema JSON, unknown setting type, missing section
    const { mkdtemp, cp, writeFile } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const bad = await mkdtemp(`${tmpdir()}/theme-`);
    await cp(dir, bad, { recursive: true });
    await writeFile(`${bad}/sections/banner.liquid`, `<p>x</p>\n{% schema %}{"name":"B","settings":[{"id":"x","type":"wat","label":"X"}]}{% endschema %}\n`);
    await writeFile(`${bad}/sections/rich-text.liquid`, `{% schema %}{not json{% endschema %}`);
    await writeFile(`${bad}/snippets/uses.liquid`, `{% section 'nope' %}`);
    const r = await validateTheme(bad);
    assert.equal(r.ok, false);
    const msgs = r.problems.map((p) => `${p.file}: ${p.message}`).join('\n');
    assert.match(msgs, /sections\/banner\.liquid: setting 'x': type 'wat'/);
    assert.match(msgs, /sections\/rich-text\.liquid: \{% schema %\} is not valid JSON/);
    assert.match(msgs, /snippets\/uses\.liquid: \{% section 'nope' %\}: sections\/nope\.liquid does not exist/);
});

test('theme package check endpoint: token required, zip validated, unsafe zips refused', async () => {
    const { zipDir } = await import('../src/zip.js');
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_SERVICE_TOKEN: 't'.repeat(40) }), { site: async () => null });
    const zip = await zipDir(new URL('../../../themes/fresh-market', import.meta.url).pathname);
    const send = (body, token = 't'.repeat(40)) => app.inject({ method: 'POST', url: '/internal/themes/validate', headers: { 'content-type': 'application/zip', 'x-storefront-token': token }, payload: body });
    assert.equal((await send(zip, 'wrong')).statusCode, 401);
    const ok = await send(zip);
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.json().ok, true);
    assert.equal(ok.json().theme.name, 'fresh-market');
    // a zip-slip entry (../evil) in the central directory is refused before anything is written
    const evil = Buffer.from(zip);
    const j = evil.lastIndexOf(Buffer.from('assets/'));                      // the last file name = central directory
    Buffer.from('../xxx/').copy(evil, j);
    const bad = await send(evil);
    assert.equal(bad.statusCode, 400);
    assert.equal(bad.json().ok, false);
    assert.equal((await send(Buffer.from('not a zip'))).statusCode, 400);
});

test('R7: a published uploaded theme is used (own asset key); a broken one falls back to the built-in theme', async () => {
    const { zipDir } = await import('../src/zip.js');
    const { mkdtemp, cp, writeFile, readFile } = await import('node:fs/promises');
    const { createHash } = await import('node:crypto');
    const { tmpdir } = await import('node:os');
    const src = new URL('../../../themes/fresh-market', import.meta.url).pathname;
    const dir = await mkdtemp(`${tmpdir()}/up-`);
    await cp(src, dir, { recursive: true });
    const manifest = JSON.parse(await readFile(`${dir}/theme.json`, 'utf8'));
    await writeFile(`${dir}/theme.json`, JSON.stringify({ ...manifest, name: 'acme-own', version: '2.0.0' }));
    const tpl = JSON.parse(await readFile(`${dir}/templates/index.json`, 'utf8'));
    tpl.areas['header.above'] = [{ type: 'announcement-bar', settings: { text: 'ACME OWN THEME' } }];
    await writeFile(`${dir}/templates/index.json`, JSON.stringify(tpl));
    const zip = await zipDir(dir);
    const good = '11111111-2222-3333-4444-555555555555', bad = '99999999-2222-3333-4444-555555555555';
    let active = good;
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'], activeThemeId: active }),
        search: async () => [], categories: async () => [], deals: async () => [],
        themePackage: async (slug, id) => (id === good ? { zip: zip.toString('base64'), sha256: createHash('sha256').update(zip).digest('hex') }
            : { zip: Buffer.from('broken').toString('base64') }),
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const r = await app.inject({ url: '/', headers: { host: 'acme.shop.countera.ai' } });
    assert.equal(r.statusCode, 200);
    assert.match(r.body, /ACME OWN THEME/);
    const asset = r.body.match(/\/assets\/(u1111111122223333)\/2\.0\.0\/theme\.css\?v=\w+/);
    assert.ok(asset, 'assets served under the upload key');
    assert.equal((await app.inject({ url: asset[0], headers: { host: 'acme.shop.countera.ai' } })).statusCode, 200);
    active = bad;
    const fallback = await app.inject({ url: '/?x=1', headers: { host: 'acme.shop.countera.ai' } });
    assert.equal(fallback.statusCode, 200);
    assert.doesNotMatch(fallback.body, /ACME OWN THEME/);                       // built-in theme instead, store stays up
});

test('members-only blocks ship inside an inert template (shown by shopper.js after sign-in)', async () => {
    const catalog = { site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [], categories: async () => [], deals: async () => [],
        page: async () => ({ areas: { 'home.sections': [
            { id: 'm1', type: 'rich-text', audience: 'members', settings: { heading: 'Members save 10%', text: 'x' } },
            { id: 'p1', type: 'rich-text', settings: { heading: 'Everyone sees this', text: 'y' } }] } }) };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const r = await app.inject({ url: '/', headers: { host: 'acme.shop.countera.ai' } });
    assert.match(r.body, /<template data-cs-members><div class="cs-block cs-block--rich-text"[^>]*>[\s\S]*Members save 10%[\s\S]*?<\/template>/);
    assert.match(r.body, /Everyone sees this/);
    assert.doesNotMatch(r.body.replace(/<template data-cs-members>[\s\S]*?<\/template>/g, ''), /Members save 10%/);
});

test('links: the store address (CDN) gets clean paths; only a direct preview through the base path gets the prefix', async () => {
    const catalog = { site: async (slug) => (slug === 'acme' ? { slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] } : null),
        search: async () => [], categories: async () => [{ id: 'f', name: 'Frozen', slug: 'frozen', productCount: 3 }], deals: async () => [] };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_ORIGIN_KEY: 'k'.repeat(40), STOREFRONT_BASE_PATH: '/shop-preview',
        STOREFRONT_ALLOW_QUERY_STORE: 'true' }), catalog);
    const shopper = await app.inject({ url: '/', headers: { host: 'dev.countera.ai', 'x-cs-host': 'acme.shop-dev.countera.ai', 'x-cs-origin': 'k'.repeat(40) } });
    assert.equal(shopper.statusCode, 200);
    assert.doesNotMatch(shopper.body, /\/shop-preview\//, 'no preview prefix anywhere on the store address');
    assert.match(shopper.body, /href="\/assets\/[^"]+theme\.css/);
    assert.match(shopper.body, /href="\/search/);
    const direct = await app.inject({ url: '/?store=acme', headers: { host: 'dev.countera.ai' } });
    assert.equal(direct.statusCode, 200);
    assert.match(direct.body, /href="\/shop-preview\/assets\/[^"]+theme\.css/);
    assert.match(direct.body, /href="\/shop-preview\/search/);
    // redirects follow the same rule
    const post = await app.inject({ method: 'POST', url: '/cart/add', headers: { host: 'dev.countera.ai', 'x-cs-host': 'acme.shop-dev.countera.ai', 'x-cs-origin': 'k'.repeat(40),
        origin: 'https://acme.shop-dev.countera.ai', 'content-type': 'application/x-www-form-urlencoded' }, payload: 'sku=A&quantity=1' });
    assert.equal(post.statusCode, 303);
    assert.doesNotMatch(String(post.headers.location), /shop-preview/);
});

test('preview framing: only a valid draft preview may be framed, and only by the admin portal', async () => {
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [], categories: async () => [], deals: async () => [], page: async () => null,
        draft: async (slug, template, token) => token === 'good' ? { areas: { 'home.sections': [] } } : null,
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_PORTAL_URL: 'https://dev.countera.ai/' }), catalog);
    const h = { host: 'acme.shop.countera.ai' };
    const ancestors = (r) => /frame-ancestors ([^;]*)/.exec(r.headers['content-security-policy'])[1].trim();
    assert.equal(ancestors(await app.inject({ url: '/?preview_token=good', headers: h })), "'self' https://dev.countera.ai");
    assert.equal(ancestors(await app.inject({ url: '/?preview_token=forged', headers: h })), "'self'");
    assert.equal(ancestors(await app.inject({ url: '/', headers: h })), "'self'");
});

test('header "Search in" a department: /search?in=<slug> goes to that department filtered by the words; junk slugs ignored', async () => {
    const app = await buildServer(cfg({ STOREFRONT_ENABLED: 'true', STOREFRONT_ALLOW_QUERY_STORE: 'true' }), noSites);
    const r = await app.inject({ url: '/search?in=spices&q=garam%20masala&store=dev', headers: { host: 'localhost' } });
    assert.equal(r.statusCode, 302);
    assert.equal(r.headers.location, '/collections/spices?q=garam+masala&store=dev');
    const junk = await app.inject({ url: '/search?in=%2F%2Fevil.com&q=x', headers: { host: 'dev.shop.countera.ai' } });
    assert.notEqual(junk.statusCode, 302);
});

test('cart "Save all for later": every item on the list joins the saved list (same-site only)', async () => {
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [], categories: async () => [], deals: async () => [],
        cart: async (slug, storeId, lines) => ({ lines: lines.map((l) => ({ sku: l.sku, name: l.sku, unitPrice: 1, quantity: l.quantity || 1, lineTotal: 1 })), itemCount: lines.length, total: lines.length }),
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_COOKIE_SECRET: 's8' }), catalog);
    const h = { host: 'acme.shop.countera.ai', origin: 'https://acme.shop.countera.ai', 'content-type': 'application/x-www-form-urlencoded' };
    let cookie = '';
    const jar = (r) => { for (const c of r.cookies) cookie = `${cookie.split('; ').filter((x) => x && !x.startsWith(c.name + '=')).join('; ')}${cookie ? '; ' : ''}${c.name}=${c.value}`; };
    jar(await app.inject({ method: 'POST', url: '/cart/add', headers: h, payload: 'sku=A&quantity=1' }));
    jar(await app.inject({ method: 'POST', url: '/cart/add', headers: { ...h, cookie }, payload: 'sku=B&quantity=2' }));
    const page = await app.inject({ url: '/cart', headers: { host: h.host, cookie } });
    assert.match(page.body, /Save all for later/);
    const bad = await app.inject({ method: 'POST', url: '/saved/add-all', headers: { ...h, origin: 'https://evil.example', cookie }, payload: '' });
    assert.equal(bad.statusCode, 403);
    const r = await app.inject({ method: 'POST', url: '/saved/add-all', headers: { ...h, cookie }, payload: '' });
    assert.equal(r.statusCode, 303);
    assert.match(r.headers.location, /\/saved/);
    jar(r);
    const j = await app.inject({ url: '/saved.json', headers: { host: h.host, cookie } });
    assert.deepEqual(j.json().skus.sort(), ['A', 'B']);
});

test('template preview: ?preview_template with a token the gateway accepts shows that built-in template (private, noindex); forged tokens get the live store', async () => {
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [], categories: async () => [], deals: async () => [], page: async () => null,
        look: async () => ({ template: 'fresh-market' }),
        draft: async (slug, template, token) => (token === 'good' ? { areas: {} } : null),
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const h = { host: 'acme.shop.countera.ai' };
    const live = await app.inject({ url: '/', headers: h });
    assert.match(live.body, /assets\/fresh-market\//);
    const ok = await app.inject({ url: '/?preview_template=everyday-value&preview_token=good', headers: h });
    assert.match(ok.body, /assets\/everyday-value\//);
    assert.equal(ok.headers['cache-control'], 'private, no-store');
    assert.match(ok.body, /noindex/);
    const forged = await app.inject({ url: '/?preview_template=everyday-value&preview_token=forged', headers: h });
    assert.match(forged.body, /assets\/fresh-market\//);
    const unknown = await app.inject({ url: '/?preview_template=nope&preview_token=good', headers: h });
    assert.match(unknown.body, /assets\/fresh-market\//);
});

test('cart pickup times (design: Cart + pickup slot): day tabs + time chips, the chosen one checked, and the phone send bar names it', async () => {
    const slots = [
        { start: '2026-12-04T21:30:00Z', end: '2026-12-04T22:00:00Z', label: '1:30 PM', day: 'Today' },
        { start: '2026-12-04T22:00:00Z', end: '2026-12-04T22:30:00Z', label: '2:00 PM', day: 'Today' },
        { start: '2026-12-05T17:00:00Z', end: '2026-12-05T17:30:00Z', label: '9:00 AM', day: 'Tomorrow' },
    ];
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [], categories: async () => [], deals: async () => [], slots: async () => slots,
        cart: async (slug, storeId, lines) => ({ lines: lines.map((l) => ({ sku: l.sku, name: l.sku, unitPrice: 2, quantity: l.quantity || 1, lineTotal: 2 })), itemCount: lines.length, subtotal: 2, total: 2, tax: 0 }),
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_COOKIE_SECRET: 's9' }), catalog);
    const h = { host: 'acme.shop.countera.ai', origin: 'https://acme.shop.countera.ai', 'content-type': 'application/x-www-form-urlencoded' };
    const add = await app.inject({ method: 'POST', url: '/cart/add', headers: h, payload: 'sku=A&quantity=1' });
    const cookie = add.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    const before = await app.inject({ url: '/cart', headers: { host: h.host, cookie } });
    assert.match(before.body, /<label for="slot-day-1">Today<\/label><label for="slot-day-2">Tomorrow<\/label>/);
    assert.equal((before.body.match(/class="cs-slots__chip"/g) || []).length, 3);
    assert.match(before.body, /<a href="#pickup" class="cs-sendbar__btn">Choose a pickup time<\/a>/);   // jumps to the times, never a dead button
    const pick = await app.inject({ method: 'POST', url: '/cart/slot', headers: { ...h, cookie }, payload: `slot=${encodeURIComponent(slots[2].start)}` });
    const cookie2 = [cookie, ...pick.cookies.map((c) => `${c.name}=${c.value}`)].join('; ');
    const after = await app.inject({ url: '/cart', headers: { host: h.host, cookie: cookie2 } });
    assert.match(after.body, /value="2026-12-05T17:00:00Z" data-autosubmit checked/);
    assert.match(after.body, /id="slot-day-2" value="Tomorrow" checked/);
    assert.match(after.body, /Send list · \$2\.00 · ready 9:00 AM/);
});

test('cart permalink: the 3D basket lands in the cart (SKUs + quantities only), then the cart page', async () => {
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_STORES: JSON.stringify({ dev: { name: 'Dev' } }), STOREFRONT_COOKIE_SECRET: 's6' }), { site: async () => null, search: async () => [] });
    const host = 'dev.shop.countera.ai';
    const r = await app.inject({ url: '/cart/basket?items=' + encodeURIComponent('A1*2,B2,bad sku*3,C3*500,,D4*0'), headers: { host } });
    assert.equal(r.statusCode, 303);
    assert.match(String(r.headers.location), /\/cart\?from=3d$/);
    assert.equal(r.headers['cache-control'], 'no-store');
    const c = r.cookies.find((x) => x.name === 'cs_cart').value;
    const sum = await app.inject({ url: '/cart/summary.json', headers: { host, cookie: `cs_cart=${c}` } });
    // A1×2 + B2×1 + D4 (×0 counts as 1); "bad sku" and "C3*500" (quantity over 2 digits) are dropped
    assert.deepEqual(JSON.parse(sum.body), { count: 4, lines: 3 });
    // the same basket handed over again sets its quantities, it does not double them
    const again = await app.inject({ url: '/cart/basket?items=' + encodeURIComponent('A1*2,B2'), headers: { host, cookie: `cs_cart=${c}` } });
    const c2 = again.cookies.find((x) => x.name === 'cs_cart').value;
    const sum2 = await app.inject({ url: '/cart/summary.json', headers: { host, cookie: `cs_cart=${c2}` } });
    assert.deepEqual(JSON.parse(sum2.body), { count: 4, lines: 3 });
    const none = await app.inject({ url: '/cart/basket', headers: { host } });
    assert.equal(none.statusCode, 303);
    assert.equal(none.cookies.find((x) => x.name === 'cs_cart'), undefined, 'nothing to add, cart untouched');
});

test('cart permalink at=<store>: picks that store only when it is live on the site', async () => {
    const catalog = { site: async () => ({ slug: 'acme', name: 'Acme', companyId: 'c', defaultStoreId: 's1', storeIds: ['s1', 's2'] }), search: async () => [] };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_COOKIE_SECRET: 's7' }), catalog);
    const host = 'acme.shop.countera.ai';
    const ok = await app.inject({ url: '/cart/basket?items=A1&at=s2', headers: { host } });
    assert.equal(ok.statusCode, 303);
    assert.equal(ok.cookies.find((x) => x.name === 'cs_store')?.value, 's2');
    const other = await app.inject({ url: '/cart/basket?items=A1&at=zz', headers: { host } });
    assert.equal(other.cookies.find((x) => x.name === 'cs_store'), undefined, 'another company\'s store is ignored');
});

test('product page: a recommendation app picks and orders "More from" among the department\'s products; failure keeps the store order', async () => {
    const items = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((k) => ({ sku: k, name: `Item ${k.toUpperCase()}`, price: 2 }));
    let asked = null;
    let fail = false;
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [],
        categories: async () => [{ id: 'cat1', name: 'Rice', slug: 'rice' }],
        product: async (slug, storeId, sku) => (sku === 'p1' ? { sku: 'p1', name: 'Basmati', price: 20, category: 'Rice', stockLevel: 'IN' } : null),
        collection: async () => ({ items: [{ sku: 'p1', name: 'Basmati', price: 20 }, ...items], page: 0, size: 24, total: 9, hasNext: false }),
        recommend: async (slug, storeId, sku, candidates) => { asked = { sku, candidates }; if (fail) throw new Error('down'); return ['h', 'zz', 'c']; },
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const h = { host: 'acme.shop.countera.ai' };
    const r = await app.inject({ url: '/products/p1', headers: h });
    assert.equal(r.statusCode, 200);
    assert.equal(asked.sku, 'p1');
    assert.deepEqual(asked.candidates, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], 'the product itself is not a candidate');
    const hAt = r.body.indexOf('Item H'), cAt = r.body.indexOf('Item C');
    assert.ok(hAt > 0 && cAt > hAt, 'app order: H then C');
    assert.doesNotMatch(r.body, /Item A/, 'only what the app picked');
    fail = true;
    const r2 = await app.inject({ url: '/products/p1', headers: h });
    assert.match(r2.body, /Item A/);
    assert.doesNotMatch(r2.body, /Item G/, 'store order, six shown');
});

test('product page: two departments with the same name — "More from" and the breadcrumb follow the product\'s category id', async () => {
    let askedCat = null;
    const catalog = {
        site: async (slug) => ({ slug, name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        search: async () => [],
        categories: async () => [{ id: 'empty', name: 'Snacks', slug: 'snacks' }, { id: 'real', name: 'Snacks', slug: 'snacks-2' }],
        product: async () => ({ sku: 'p1', name: 'Chips', price: 2, category: 'Snacks', categoryId: 'real', stockLevel: 'IN' }),
        collection: async (slug, storeId, categoryId) => { askedCat = categoryId; return { items: [{ sku: 'x', name: 'Namkeen', price: 1 }], page: 0, size: 24, total: 1, hasNext: false }; },
    };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const r = await app.inject({ url: '/products/p1', headers: { host: 'acme.shop.countera.ai' } });
    assert.equal(askedCat, 'real');
    assert.match(r.body, /href="\/collections\/snacks-2"/);
    assert.match(r.body, /Namkeen/);
});

test('department tiles show a product photo when the department has no picture of its own', async () => {
    const catalog = { site: async () => ({ slug: 'acme', name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }), search: async () => [],
        categories: async () => [{ id: 'cat-frozen', slug: 'frozen', name: 'Frozen' }, { id: 'cat-rice', slug: 'rice', name: 'Rice', imageUrl: 'https://img.example/rice.jpg' },
            { id: 'cat-dal', slug: 'dal', name: 'Dal' }],
        deals: async () => [],
        collection: async (slug, storeId, categoryId, p, f) => {
            assert.equal(f.inStock, true);
            if (categoryId === 'cat-dal') throw new Error('down');
            return { items: [{ sku: 'X', name: 'No photo' }, { sku: 'F1', name: 'Peas', imageUrl: 'https://img.example/peas.jpg' }] };
        } };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const first = await app.inject({ url: '/', headers: { host: 'acme.shop.countera.ai' } });
    assert.doesNotMatch(first.body, /peas\.jpg/);                         // looked up in the background: the page never waits
    assert.match(first.body, /<img src="[^"]*rice\.jpg[^"]*" alt=""/);     // the department's own picture is there at once
    await new Promise((res) => setTimeout(res, 20));
    const r = await app.inject({ url: '/', headers: { host: 'acme.shop.countera.ai' } });
    assert.equal(r.statusCode, 200);
    assert.match(r.body, /<img src="[^"]*peas\.jpg[^"]*" alt=""/);
    assert.match(r.body, /<img src="[^"]*rice\.jpg[^"]*" alt=""/);
    assert.match(r.body, /aria-hidden="true">D<\/span><span>Dal<\/span>/);   // failing department keeps its letter
});

test('everyday value hero: the slide picture when set, else photos of this week\'s deals, topped up with best sellers', async () => {
    const page = { areas: { 'home.sections': [{ id: 'h', type: 'hero', settings: { slides: [
        { heading: 'With picture', image: 'https://img.example/banner.jpg' }, { heading: 'Without' }] } }] } };
    const catalog = { site: async () => ({ slug: 'acme', name: 'Acme', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }), search: async () => [],
        categories: async () => [], page: async (slug, t) => (t === 'index' ? page : null),
        look: async () => ({ template: 'everyday-value' }),
        deals: async () => ['a', 'b', 'c', 'd'].map((x) => ({ sku: x, name: x, price: 1, imageUrl: `https://img.example/deal-${x}.jpg` })),
        bestSellers: async () => [{ sku: 'b1', name: 'Best', price: 1, imageUrl: 'https://img.example/best-1.jpg' }] };
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalog);
    const r = await app.inject({ url: '/', headers: { host: 'acme.shop.countera.ai' } });
    assert.equal(r.statusCode, 200);
    assert.match(r.body, /cs-hero2__art"><img src="[^"]*banner\.jpg/);
    assert.match(r.body, /deal-d\.jpg[^]*best-1\.jpg/);   // second slide: the fourth deal, then a best seller
    assert.doesNotMatch(r.body, /cs-hero2__art--deals[^]*deal-a\.jpg[^]*cs-hero2__arrow/);
});
