import { timingSafeEqual, createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { unzip, extract } from './zip.js';
import { validateTheme } from './validate.js';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import formbody from '@fastify/formbody';
import { COOKIE, cartSecret, decodeCart, encodeCart, normalize, setLine, sameOrigin, safeReturn } from './cart.js';
import { readFile, readdir } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { loadConfigFromEnv } from './config.js';
import { resolveStore, slugFor } from './store.js';
import { createMetrics } from './metrics.js';
import { securityHeaders, newNonce } from './security.js';
import { loadTheme, renderPage, loadTemplate } from './theme.js';
import { createCatalog } from './catalog.js';
import { parseFilters, toQuery, chips, toVariables, quickToggles } from './filters.js';
import { createLimiter } from './ratelimit.js';
import { loadPlugins, resolvePlugins } from './plugins.js';
import { imageSources, proxiedUrl, registerImageRoute } from './images.js';
import { registerPixelRoutes } from './pixels.js';
import { registerWebhookSink } from './webhook-sink.js';
import { brandInks } from './contrast.js';
import { buildNav } from './nav.js';
import { SHOPPER_COOKIE, SESSION_SECONDS, encodeShopper, decodeShopper, limiter } from './shopper.js';

const DEVICE = (ua = '') => (/iPad|Tablet/i.test(ua) ? 'tablet' : /Mobi|Android|iPhone/i.test(ua) ? 'phone' : 'desktop');
const ASSET_TYPES = { '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };

// gateway call timing reaches the metrics of the server built in this process
let gatewayTimingSink = null;
function gatewayTiming(op, seconds, ok) { gatewayTimingSink?.(op, seconds, ok); }

export async function buildServer(config = loadConfigFromEnv(), catalog = createCatalog({ gatewayUrl: config.gatewayUrl, serviceToken: config.serviceToken, mediaOrigin: config.portalUrl ? new URL(config.portalUrl).origin : null, onCall: (op, s, ok) => gatewayTiming(op, s, ok) })) {
    const app = Fastify({ logger: { level: process.env.LOG_LEVEL || 'info' }, trustProxy: true });
    // Store templates (design "Store templates & theme"): every theme under themes/ is loaded; each
    // company picks one in its look settings (`template`), the default one serves everyone else.
    const imgSources = config.imageResize ? imageSources(config) : [];
    const imageProxy = imgSources.length ? (u, w, base = config.basePath) => proxiedUrl(base, u, w, imgSources) : null;
    const theme = await loadTheme(config.themeDir, { basePath: config.basePath, imageProxy });
    const themes = { [theme.manifest.name]: theme };
    try {
        const root = path.dirname(config.themeDir);
        for (const d of await readdir(root, { withFileTypes: true })) {
            if (!d.isDirectory() || themes[d.name] || !existsSync(path.join(root, d.name, 'theme.json'))) continue;
            try { const t = await loadTheme(path.join(root, d.name), { basePath: config.basePath, imageProxy }); themes[t.manifest.name] = t; }
            catch (err) { console.error(`theme ${d.name} failed to load: ${err.message}`); }
        }
    } catch { /* only the default theme */ }
    const secret = config.cookieSecret || cartSecret();
    const manifests = await loadPlugins(config.pluginsDir);
    if (imageProxy) registerImageRoute(app, config);
    registerPixelRoutes(app, manifests);
    await app.register(cookie);
    // Metrics (exported on an internal port by the process entry point; never on the public port)
    const metrics = createMetrics();
    app.decorate('metrics', metrics);
    gatewayTimingSink = (op, seconds, ok) => metrics.observe('storefront_gateway_request_duration_seconds',
        'Renderer → gateway GraphQL calls by operation', { operation: op, outcome: ok ? 'ok' : 'error' }, seconds);
    const storeOf = (req) => { try { return slugFor(req, config) || 'unknown'; } catch { return 'unknown'; } };
    // Links for THIS request: a shopper on the store's own address (CDN, secret checked) sees clean paths;
    // only a direct preview through the tenant's path (DEV /shop-preview) needs the prefix.
    const baseFor = (req) => (req?.cdnSlug || req?.customHost ? '' : config.basePath);
    // Who is asking, for per-shopper limits (F16). Never the left of X-Forwarded-For — a client writes that part.
    // CloudFront's viewer address when the request came through our CDN (secret checked); otherwise the right-most
    // X-Forwarded-For entry, which the load balancer appends for the connection it accepted.
    const clientIp = (req) => {
        if (req.clientIp) return req.clientIp;
        const xff = String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean);
        return xff.length ? xff[xff.length - 1] : (req.socket?.remoteAddress || 'unknown');
    };
    app.addHook('onRequest', async (req) => { req._t0 = process.hrtime.bigint(); });
    app.addHook('onResponse', async (req, reply) => {
        const route = req.routeOptions?.url || 'unmatched';
        const s = Number(process.hrtime.bigint() - (req._t0 || process.hrtime.bigint())) / 1e9;
        metrics.observe('storefront_http_request_duration_seconds', 'Store renderer request latency by route',
            { route, method: req.method, status: `${Math.floor(reply.statusCode / 100)}xx`, store: req.cdnSlug || storeOf(req) }, s);
    });
    // CDN: the shopper's store address arrives in X-CS-Host, trusted only with CloudFront's secret
    // (X-CS-Origin). It then stands in for the host everywhere (store lookup, same-site checks).
    if (config.originKey) {
        const { timingSafeEqual } = await import('node:crypto');
        const key = Buffer.from(config.originKey);
        app.addHook('onRequest', async (req) => {
            const given = Buffer.from(String(req.headers['x-cs-origin'] || ''));
            const host = String(req.headers['x-cs-host'] || '').toLowerCase();
            if (host && given.length === key.length && timingSafeEqual(given, key) && /^[a-z0-9.-]{3,253}$/.test(host)) {
                // the shopper's real address: same-site checks compare against it; the store is its first label
                // (CloudFront only sends hosts under the store domain it serves)
                req.headers['x-forwarded-host'] = host;
                // a company's own domain (custom-domain distribution) is looked up by domain; ours carry the slug first
                if (String(req.headers['x-cs-kind'] || '') === 'custom') req.customHost = host;
                else req.cdnSlug = host.split('.')[0];
                // the shopper's own address as CloudFront saw it ("ip:port" / "[v6]:port") — only on a request carrying the secret
                const viewer = String(req.headers['cloudfront-viewer-address'] || '');
                const ip = viewer.startsWith('[') ? viewer.slice(1, viewer.indexOf(']')) : viewer.slice(0, viewer.lastIndexOf(':'));
                if (ip && /^[0-9a-fA-F:.]{2,45}$/.test(ip)) req.clientIp = ip;
            }
        });
    }
    await app.register(formbody, { bodyLimit: 4096 });
    // Theme packages for /internal/themes/validate (R5/R7): raw zip bytes, up to 10 MB.
    app.addContentTypeParser('application/zip', { parseAs: 'buffer', bodyLimit: 10 * 1024 * 1024 }, (req, body, done) => done(null, body));
    // Path '/' (not the base path): through the CDN the same store answers at '/' and at the base path, and a cookie
    // scoped to the base path is not sent to '/' — the cart looked empty after coming back to the store's address.
    const cookieOpts = { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 30 };
    const readCart = (req) => decodeCart(req.cookies?.[COOKIE], secret);   // legacy / fallback: lines in the cookie
    // Carts live in our system (customer-service); the browser keeps only a signed cart id (cs_cid). A signed-in
    // shopper gets their own cart (merged once with the device's). If the cart service can't be reached the
    // shopper keeps shopping on the cookie cart, which moves into the system on the next save.
    const CID_COOKIE = 'cs_cid';
    const cidSecret = `${secret}:cart-id`;
    // the signed cookie carries "<cartId>:<item count>" — the count lets the cart badge answer with no backend call
    const cidCookie = (req) => {
        const v = decodeCart(req.cookies?.[CID_COOKIE], cidSecret)[0]?.sku || '';
        const [id, n] = v.split(':');
        return { id: /^[0-9a-f-]{36}$/i.test(id || '') ? id : null, count: Number.parseInt(n, 10) || 0 };
    };
    const cookieCartId = (req) => cidCookie(req).id;
    const countOf = (lines) => lines.reduce((n, l) => n + (l.weight ? 1 : l.quantity), 0);
    const serverCarts = async (req) => {
        if (!catalog.cartLoad || !catalog.cartSave) return null;
        let st = null;
        try { st = await resolveStore(req, config, catalog); } catch { /* fall back */ }
        return st && !config.stores[st.slug] ? st : null;
    };
    const keepCartId = (req, reply, id, lines) => {
        const c = cidCookie(req);
        const count = countOf(lines || []);
        if (id && (id !== c.id || count !== c.count)) {
            reply.setCookie(CID_COOKIE, encodeCart([{ sku: `${id}:${count}`, quantity: 1 }], cidSecret), { ...cookieOpts, maxAge: 60 * 60 * 24 * 90 });
        }
        req._cartId = id;
    };
    const cartOf = async (req, reply) => {
        if (req._cart) return req._cart;
        const legacy = readCart(req);
        // most visitors have no cart yet: answer without any backend call
        if (!cookieCartId(req) && !shopperId(req) && !legacy.length) return (req._cart = []);
        const st = await serverCarts(req);
        if (!st) return (req._cart = legacy);
        try {
            const r = await catalog.cartLoad(st.slug, cookieCartId(req), shopperId(req));
            const stored = normalize((r?.lines || []).map((l) => ({ sku: l.sku, quantity: l.quantity, weight: l.weight })));
            if (legacy.length) {
                // items kept in the cookie (an old cart, or added while the cart service was down) join the stored
                // cart — the cookie's amount wins for the same item — and move into the system right away
                const bySku = new Map(stored.map((l) => [l.sku, l]));
                for (const l of legacy) bySku.set(l.sku, l);
                req._cart = [...bySku.values()].slice(0, 50);
                await saveCart(req, reply, req._cart);
            } else req._cart = stored;
            keepCartId(req, reply, r?.cartId, req._cart);
        } catch (err) {
            req.log.warn({ err: err.message }, 'cart load failed; using the cookie cart');
            req._cart = legacy;
        }
        return req._cart;
    };
    const saveCart = async (req, reply, lines) => {
        req._cart = lines;
        const st = await serverCarts(req);
        if (st) {
            try {
                const r = await catalog.cartSave(st.slug, req._cartId || cookieCartId(req), shopperId(req), lines);
                keepCartId(req, reply, r?.cartId, lines);
                if (req.cookies?.[COOKIE]) reply.clearCookie(COOKIE, { path: cookieOpts.path });
                return;
            } catch (err) { req.log.warn({ err: err.message }, 'cart save failed; keeping it in the cookie'); }
        }
        if (lines.length) reply.setCookie(COOKIE, encodeCart(lines, secret), cookieOpts);
        else reply.clearCookie(COOKIE, { path: cookieOpts.path });
    };
    const shareSecret = `${secret}:share-list`;
    // the signed-in shopper (signed session cookie) — pricing then applies the store's member prices
    const shopperId = (req) => decodeShopper(req.cookies?.[SHOPPER_COOKIE], secret)?.customerId || null;

    app.get('/healthz', async () => ({ status: 'UP', enabled: config.enabled, theme: `${theme.manifest.name}@${theme.manifest.version}`, themes: Object.keys(themes) }));

    // Off by default: nothing but the health check exists until a tenant turns the store on.
    app.addHook('onRequest', async (req, reply) => {
        if (!config.enabled && req.url !== '/healthz') return reply.code(404).type('text/plain').send('Not found');
    });
    if (config.webhookSink) registerWebhookSink(app);

    // R7 uploaded themes: fetched once per version id, checked (sha256 + the same theme check as uploads), unpacked
    // to a temp folder and loaded under an asset key from the id. Any failure → null → the built-in theme is used,
    // so a bad upload can never take a store down. Failures are retried after a minute.
    const uploaded = new Map();
    function uploadedTheme(req, slug, id) {
        if (!catalog.themePackage) return Promise.resolve(null);
        if (!uploaded.has(id)) {
            uploaded.set(id, (async () => {
                try {
                    const pkg = await catalog.themePackage(slug, id);
                    if (!pkg?.zip) return null;
                    const buf = Buffer.from(pkg.zip, 'base64');
                    if (pkg.sha256 && createHash('sha256').update(buf).digest('hex') !== pkg.sha256) throw new Error('package checksum mismatch');
                    let entries = unzip(buf);
                    const tops = new Set(entries.map((e) => e.name.split('/')[0]));
                    if (tops.size === 1 && !entries.some((e) => e.name === 'theme.json')) {
                        const top = [...tops][0] + '/';
                        entries = entries.map((e) => ({ ...e, name: e.name.slice(top.length) })).filter((e) => e.name);
                    }
                    const dir = path.join(tmpdir(), 'cs-themes', id);
                    await rm(dir, { recursive: true, force: true });
                    await extract(entries, dir);
                    const check = await validateTheme(dir);
                    if (!check.ok) throw new Error(`theme check failed: ${check.problems[0]?.message}`);
                    const key = `u${id.replace(/-/g, '').slice(0, 16)}`;
                    const t = await loadTheme(dir, { basePath: config.basePath, assetName: key, imageProxy });
                    themes[key] = t;
                    return t;
                } catch (err) {
                    req.log.warn({ err: err.message, theme: id }, 'uploaded theme not used');
                    setTimeout(() => uploaded.delete(id), 60_000).unref?.();
                    return null;
                }
            })());
        }
        return uploaded.get(id);
    }

    // Theme assets: content-addressed by theme name + version → cached for a year (spec §12).
    app.get('/assets/:theme/:version/*', async (req, reply) => {
        const { theme: name, version } = req.params;
        const th = themes[name];
        if (!th || version !== th.manifest.version) return reply.code(404).send();
        const rel = path.normalize(req.params['*']).replace(/^(\.\.(\/|\\|$))+/, '');
        const file = path.join(th.dir, 'assets', rel);
        if (!file.startsWith(path.join(th.dir, 'assets'))) return reply.code(404).send();
        try {
            const body = await readFile(file);
            // Immutable only for the exact content hash the pages link to; anything else can change.
            const current = th.assetHashes?.[rel];
            const pinned = current && req.query?.v === current;
            return reply.header('cache-control', pinned ? 'public, max-age=31536000, immutable' : 'public, max-age=300')
                .type(ASSET_TYPES[path.extname(file)] || 'application/octet-stream').send(body);
        } catch { return reply.code(404).send(); }
    });

    const FILTER_KEYS = ['deals', 'memberPrice', 'inStock', 'price', 'sizes', 'brands'];
    async function page(req, reply, template, extra = {}, opts = {}) {
        if (req.method === 'GET') metrics.event(storeOf(req), 'page_view', { page: template });
        let store;
        try {
            store = await resolveStore(req, config, catalog);
        } catch (err) {
            req.log.error({ err: err.message }, 'store lookup failed');
            return reply.code(503).type('text/plain').header('retry-after', '30').send('Store temporarily unavailable');
        }
        if (!store) return reply.code(404).type('text/plain').send('Store not found');
        const nonce = newNonce();
        let menu = [];
        let allCategories = [];
        if (!config.stores[store.slug] && catalog.categories) {
            try { allCategories = await catalog.categories(store.slug, store.storeId); menu = allCategories.filter((c) => !c.parentId && c.slug && c.hasProducts !== false); }
            catch (err) { req.log.warn({ err: err.message }, 'categories unavailable'); }
        }
        const data = typeof extra === 'function' ? await extra(store, menu, allCategories) : extra;
        if (data === null) return reply.code(404).type('text/plain').send('Not found');
        const origin = req.customHost ? `https://${req.customHost}` : `https://${store.slug}.${config.baseDomain}`;
        const pathOnly = req.url.split('?')[0];
        const seo = {
            canonical: origin + (pathOnly === '/' ? '/' : pathOnly) + (data.canonicalQuery || ''),
            origin,
            title: data.pageTitle ? `${data.pageTitle} | ${store.name}` : store.name,
            description: data.pageDescription || `Shop ${store.name} online — order and pick up in store.`,
            jsonld: JSON.stringify(data.jsonld || { '@context': 'https://schema.org', '@type': 'GroceryStore', name: store.name, url: origin + '/' })
                .replace(/</g, '\\u003c'),
            noindex: Boolean(data.noindex),
        };
        // Store look (R5): company settings over the theme's defaults, values validated upstream.
        let saved = {};
        if (!config.stores[store.slug] && catalog.look) {
            try { saved = (await catalog.look(store.slug)) || {}; } catch (err) { req.log.warn({ err: err.message }, 'look unavailable'); }
        }
        // R7: the company's published uploaded theme, or — on a valid preview link — the version being previewed.
        const wantTheme = typeof req.query?.preview_theme === 'string' && /^[0-9a-f-]{36}$/.test(req.query.preview_theme) && req.query?.preview_token
            ? req.query.preview_theme : store.activeThemeId;
        const uploadedThemeObj = wantTheme && !config.stores[store.slug] ? await uploadedTheme(req, store.slug, wantTheme) : null;
        // Look → template card → Preview: ?preview_template=<built-in name> with a preview token the gateway accepts
        // shows that template in its own colours (private, noindex); a forged token falls back to the live store.
        let templatePreview = null;
        const wantTemplate = typeof req.query?.preview_template === 'string' && req.query?.preview_token ? req.query.preview_template : null;
        if (wantTemplate && themes[wantTemplate] && !uploadedThemeObj && catalog.draft && !config.stores[store.slug]) {
            try { if (await catalog.draft(store.slug, 'index', String(req.query.preview_token).slice(0, 600))) templatePreview = themes[wantTemplate]; }
            catch (err) { req.log.warn({ err: err.message }, 'template preview check failed'); }
        }
        const activeTheme = uploadedThemeObj || templatePreview || themes[saved.template] || theme;
        let look = templatePreview
            ? { ...(templatePreview.manifest.settings || {}), logoUrl: saved.logoUrl, announcement: saved.announcement, showAisle: saved.showAisle, showMemberPrice: saved.showMemberPrice, filters: saved.filters, seo: saved.seo, template: wantTemplate }
            : { ...(activeTheme.manifest.settings || {}), ...saved };
        if (templatePreview) { opts = { ...opts, private: true }; seo.noindex = true; }
        // an uploaded theme's own settings: its settings_schema defaults, then what the company saved (look.custom.<id>)
        const customDefaults = {};
        for (const g of activeTheme.settingsSchema || []) for (const st of g?.settings || []) if (st?.id && st.default !== undefined) customDefaults[st.id] = st.default;
        look.custom = { ...customDefaults, ...(saved.custom || {}) };
        // Store-wide SEO (Online Store → SEO): home title/description, share image, keep out of search engines.
        const storeSeo = saved.seo || {};
        if (template === 'index' && !data.pageTitle && storeSeo.title) seo.title = String(storeSeo.title).slice(0, 70);
        if (!data.pageDescription && storeSeo.description) seo.description = String(storeSeo.description).slice(0, 160);
        if (storeSeo.shareImage) seo.image = String(storeSeo.shareImage);
        if (storeSeo.hideFromSearch) seo.noindex = true;
        // Search & filters (Online Store → Search & filters): filters the merchant turned off. Brand and size lists are
        // emptied (every theme already hides an empty list); the rest are flagged in collection.hide for theme guards.
        const off = saved.filters?.hidden;
        if (Array.isArray(off) && off.length && data.collection) {
            const hide = Object.fromEntries(off.filter((k) => FILTER_KEYS.includes(k)).map((k) => [k, true]));
            data.collection = { ...data.collection, hide, facets: { ...data.collection.facets,
                ...(hide.brands ? { brands: [] } : {}), ...(hide.sizes ? { sizes: [] } : {}) } };
        }
        // one-tap toggles for the tablet / phone filter bar, without the ones the merchant turned off
        if (data.collection?.filters) data.collection = { ...data.collection, quick: quickToggles(data.collection.filters, data.collection.hide || {}) };
        look.radius = { square: '4px', soft: '10px', round: '18px' }[look.corners] || look.radius;
        Object.assign(look, brandInks(look.brandColor, look.ground));
        look.fontStack = { inter: 'Inter, system-ui, sans-serif', bricolage: '"Bricolage Grotesque", system-ui, sans-serif',
            nunito: '"Nunito Sans", system-ui, sans-serif', serif: 'Georgia, serif' }[look.font] || 'system-ui, sans-serif';
        // Plugins (R6): validated against manifests; their declared origins join this company's CSP.
        let pluginSet = { plugins: [], blocks: {}, scriptOrigins: [], connectOrigins: [], frameOrigins: [], styleOrigins: [], fontOrigins: [] };
        if (!config.stores[store.slug] && catalog.plugins) {
            try { pluginSet = resolvePlugins(manifests, await catalog.plugins(store.slug), baseFor(req)); } catch (err) { req.log.warn({ err: err.message }, 'plugins unavailable'); }
        }
        let published = null;
        // Page builder preview: ?preview_token=… shows the editor's draft (private, never cached).
        const previewToken = typeof req.query?.preview_token === 'string' ? req.query.preview_token.slice(0, 600) : null;
        let previewing = false;
        if (previewToken && catalog.draft && !config.stores[store.slug]) {
            try { published = await catalog.draft(store.slug, opts.pageKey || template, previewToken); previewing = Boolean(published); }
            catch (err) { req.log.warn({ err: err.message }, 'draft preview failed'); }
        }
        if (!previewing && !(templatePreview && template === 'index') && !config.stores[store.slug] && catalog.page) {
            try { published = await catalog.page(store.slug, opts.pageKey || template); } catch (err) { req.log.warn({ err: err.message }, 'published page unavailable'); }
        }
        // A landing page exists only once it is published (or while its editor previews it).
        if (opts.requirePublished && !published) return reply.code(404).type('text/plain').send('Not found');
        if (published?.seo?.title) seo.title = `${String(published.seo.title).slice(0, 70)} | ${store.name}`;
        if (published?.seo?.description) seo.description = String(published.seo.description).slice(0, 160);
        if (previewing) { opts = { ...opts, private: true }; seo.noindex = true; }
        // Blocks on the page as shoppers will see it: the theme's defaults with published areas on top.
        let baseAreas = {};
        try { baseAreas = (await loadTemplate(activeTheme, template))?.areas || {}; } catch { /* page without a template */ }
        const shownAreas = { ...baseAreas, ...(published?.areas || {}) };
        // Product rails placed in the page builder with a department or hand-picked products.
        const rails = {};
        if (!config.stores[store.slug]) {
            const wanted = Object.values(shownAreas).flat()
                .filter((b) => b?.type === 'product-rail' && b.id && ['category', 'manual', 'popular'].includes(b.settings?.source)).slice(0, 8);
            await Promise.all(wanted.map(async (b) => {
                try { rails[b.id] = await railItems(store, allCategories, b.settings); }
                catch (err) { req.log.warn({ err: err.message, block: b.id }, 'rail failed'); }
            }));
        }
        // Shoppable recipes: ingredients priced at this store + a signed "add all" list (same as a shared list).
        const recipes = {};
        if (!config.stores[store.slug]) {
            const wanted = Object.values(shownAreas).flat().filter((b) => b?.type === 'recipe' && b.id).slice(0, 4);
            await Promise.all(wanted.map(async (b) => {
                try {
                    const items = await railItems(store, allCategories, { source: 'manual', skus: b.settings?.skus });
                    recipes[b.id] = { items, token: items.length ? encodeCart(items.map((p) => ({ sku: p.sku, quantity: 1 })), shareSecret) : null };
                } catch (err) { req.log.warn({ err: err.message, block: b.id }, 'recipe failed'); }
            }));
        }
        // Video blocks: only a checked YouTube ID reaches the page; its player origin joins this page's CSP.
        const videos = {};
        for (const b of Object.values(shownAreas).flat()) {
            if (b?.type !== 'video' || !b.id) continue;
            const m = String(b.settings?.url || '').match(/(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?v=|embed\/|shorts\/))([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/);
            if (m) videos[b.id] = m[1];
        }
        // The shopper's store (name + address), on every page (cached list) so the header and the cart's
        // "Pickup at" name the store they shop, not the site's name.
        let here = null;
        let allStores = [];
        if (catalog.stores && !config.stores[store.slug]) {
            try {
                const list = await catalog.stores(store.slug);
                here = list.find((s) => s.id === store.storeId) || null;
                // store locator: every store of the company, the shopper's own first
                allStores = list.map((s) => ({ ...s, current: s.id === store.storeId })).sort((a, b) => Number(b.current) - Number(a.current));
            } catch (err) { req.log.warn({ err: err.message }, 'store info failed'); }
        }
        const nlq = String(req.query?.newsletter || '');
        const newsletterStatus = ['ok', 'invalid', 'busy', 'error'].includes(nlq) ? nlq : null;
        // a page newer than the store's theme (an uploaded theme without it) goes to the home page instead of failing
        if (template === 'departments' && !existsSync(path.join(activeTheme.dir, 'templates', 'departments.json'))) {
            return reply.code(302).header('cache-control', 'no-store').redirect(`${baseFor(req)}/${storeQs(req)}`);
        }
        const html = await renderPage(activeTheme, template, {
            seo, previewing,
            plugin_blocks: pluginSet.blocks || {},
            plugins_json: JSON.stringify(pluginSet.plugins).replace(/</g, '\\u003c'),
            has_plugins: pluginSet.plugins.length > 0,
            store, nonce, menu, nav: buildNav(allCategories, look.menu), ...data, rails, here, all_stores: allStores, newsletter_status: newsletterStatus, videos, recipes,
            link_store: config.allowQueryStore && typeof req.query?.store === 'string' ? store.slug : null,
            three_d_url: store.virtual && config.portalUrl && store.companyId
                ? `${config.portalUrl}/customer-portal/virtual-store?companyid=${encodeURIComponent(store.companyId)}&store=${encodeURIComponent(store.storeId)}` : null,
            return_to: `${baseFor(req)}${req.url}`,
            base_path: baseFor(req),
            request: { storeId: store.storeId, device: DEVICE(req.headers['user-agent']), path: req.url },
            settings: look,
            onBlockError: (block, err) => req.log.warn({ block: block.type, err: err.message }, 'block skipped'),
        }, published);
        // Same HTML for every shopper of this store (no personal data in it), so the CDN can
        // cache it; signed-in bits load separately (spec §12).
        return reply.headers({
            ...securityHeaders({ nonce, scriptOrigins: pluginSet.scriptOrigins, connectOrigins: pluginSet.connectOrigins,
                frameOrigins: [...(pluginSet.frameOrigins || []), ...(Object.keys(videos).length ? ['https://www.youtube-nocookie.com'] : [])],
                styleOrigins: pluginSet.styleOrigins || [], fontOrigins: pluginSet.fontOrigins || [],
                // a valid draft preview may be shown inside the admin's page builder (private, never cached)
                ancestorOrigins: previewing && config.portalUrl ? [new URL(config.portalUrl).origin] : [] }),
            // a shopper's own pages (cart) are never stored by the CDN or the browser
            'cache-control': opts.private ? 'private, no-store'
                : `public, max-age=0, s-maxage=${config.pageMaxAge}, stale-while-revalidate=${config.pageSwr}`,
            vary: 'Accept-Encoding',
        }).type('text/html; charset=utf-8').send(html);
    }

    async function railItems(store, allCategories, settings) {
        if (settings.source === 'category' && catalog.collection) {
            const cat = allCategories.find((c) => c.slug === String(settings.category || ''));
            if (!cat) return [];
            const r = await catalog.collection(store.slug, store.storeId, cat.id, 1, {}, 12);
            return r?.items || [];
        }
        // "popular": what the store sells most (last 30 days); a store with no recent sales shows its first department
        if (settings.source === 'popular' && catalog.bestSellers) {
            try {
                const best = await catalog.bestSellers(store.slug, store.storeId, 12);
                if (best?.length) return best;
            } catch { /* fall through to the first department */ }
        }
        if (settings.source === 'popular' && catalog.collection) {
            const first = buildNav(allCategories, {}).items[0];
            const cat = first && allCategories.find((c) => c.slug === first.slug);
            if (!cat) return [];
            const r = await catalog.collection(store.slug, store.storeId, cat.id, 1, {}, 12);
            return r?.items || [];
        }
        if (settings.source === 'manual' && catalog.product) {
            const skus = (Array.isArray(settings.skus) ? settings.skus : String(settings.skus || '').split(/[\s,]+/))
                .map((s) => String(s).trim()).filter((s) => /^[A-Za-z0-9._-]{1,64}$/.test(s)).slice(0, 12);
            const found = await Promise.all(skus.map((sku) => catalog.product(store.slug, store.storeId, sku).catch(() => null)));
            return found.filter((p) => p && p.price != null && p.price > 0);
        }
        return [];
    }

    app.get('/', (req, reply) => page(req, reply, 'index', async (store, menu) => {
        let deals = [];
        if (!config.stores[store.slug] && catalog.deals) {
            try { deals = await catalog.deals(store.slug, store.storeId, 12); } catch (err) { req.log.warn({ err: err.message }, 'deals failed'); }
        }
        // hero art: this week's deals, topped up with best sellers when the store has few deal photos
        let heroPics = deals.map((d) => d.imageUrl).filter(Boolean);
        if (heroPics.length < 9 && !config.stores[store.slug] && catalog.bestSellers) {
            try { heroPics = [...heroPics, ...(await catalog.bestSellers(store.slug, store.storeId, 12)).map((d) => d.imageUrl).filter(Boolean)]; }
            catch { /* deals only */ }
        }
        return { home: { deals, heroPics: [...new Set(heroPics)].slice(0, 9), tilePics: tilePictures(store, menu) } };
    }));

    // Department tiles: the department's own picture, else a photo of one of its in-stock products at this store.
    // Never holds the page: what is known is used now, the rest is looked up in the background and kept 6 hours.
    const tileCache = new Map();
    const TILE_TTL = 6 * 3600_000;
    function tilePictures(store, menu) {
        const out = {};
        if (config.stores[store.slug] || !catalog.collection) return out;
        const now = Date.now();
        for (const c of menu.slice(0, 24)) {
            if (c.imageUrl) { out[c.slug] = c.imageUrl; continue; }
            const key = `${store.slug}:${store.storeId}:${c.id}`;
            const hit = tileCache.get(key);
            if (hit && hit.until > now) { if (hit.url) out[c.slug] = hit.url; continue; }
            if (hit?.pending) continue;
            tileCache.set(key, { pending: true, until: 0, url: hit?.url || null });
            if (hit?.url) out[c.slug] = hit.url;
            catalog.collection(store.slug, store.storeId, c.id, 0, { inStock: true }, 8)
                .then((r) => tileCache.set(key, { url: (r?.items || []).find((p) => p.imageUrl)?.imageUrl || null, until: Date.now() + TILE_TTL }))
                .catch(() => tileCache.set(key, { url: hit?.url || null, until: Date.now() + 60_000 }));
        }
        if (tileCache.size > 20_000) tileCache.delete(tileCache.keys().next().value);
        return out;
    }

    // The address search engines should index: the merchant's own domain when the request came through it.
    const originFor = (req, store) => (req.customHost ? `https://${req.customHost}` : `https://${store.slug}.${config.baseDomain}`);
    const storeLook = async (store) => {
        if (config.stores[store.slug] || !catalog.look) return {};
        try { return (await catalog.look(store.slug)) || {}; } catch { return {}; }
    };

    app.get('/robots.txt', async (req, reply) => {
        let store = null;
        try { store = await resolveStore(req, config, catalog); } catch { /* fall through */ }
        const origin = store ? originFor(req, store) : '';
        reply.header('cache-control', 'public, max-age=3600').type('text/plain');
        if (store && (await storeLook(store)).seo?.hideFromSearch) return 'User-agent: *\nDisallow: /\n';
        return store ? `User-agent: *\nDisallow: /search\nDisallow: /cart\nDisallow: /account\nSitemap: ${origin}/sitemap.xml\n` : 'User-agent: *\nDisallow: /\n';
    });

    app.get('/sitemap.xml', async (req, reply) => {
        let store;
        try { store = await resolveStore(req, config, catalog); } catch { return reply.code(503).send(); }
        if (!store) return reply.code(404).send();
        const origin = originFor(req, store);
        let cats = [];
        try { cats = config.stores[store.slug] ? [] : (await catalog.categories(store.slug, store.storeId)).filter((c) => c.slug); } catch { cats = []; }
        const esc = (u) => u.replace(/&/g, '&amp;').replace(/</g, '&lt;');
        let landing = [];
        if (!config.stores[store.slug] && catalog.landingPages) { try { landing = await catalog.landingPages(store.slug); } catch { landing = []; } }
        const urls = [`${origin}/`, ...cats.filter((c) => c.hasProducts !== false).map((c) => `${origin}/collections/${encodeURIComponent(c.slug)}`),
            ...landing.map((l) => `${origin}/pages/${encodeURIComponent(l)}`)];
        reply.header('cache-control', 'public, max-age=3600').type('application/xml');
        return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${esc(u)}</loc></url>`).join('\n')}\n</urlset>\n`;
    });

    // "Related searches" (design DesktopCategory): neighbouring departments and this department's top
    // brands — from data already on the page, no shopper tracking.
    function relatedSearches(category, parent, all, facets) {
        const out = [];
        const seen = new Set([category.slug]);
        for (const c of all) {
            if (out.length >= 4) break;
            if (c.slug && !seen.has(c.slug) && c.parentId === category.parentId && c.hasProducts !== false) { out.push({ label: c.name, href: `/collections/${c.slug}` }); seen.add(c.slug); }
        }
        for (const b of (facets?.brands || []).filter((x) => x.name && !x.selected).slice(0, 4)) {
            out.push({ label: `${b.name} ${category.name}`.slice(0, 60), href: `/search?q=${encodeURIComponent(`${b.name} ${category.name}`)}` });
        }
        return out.slice(0, 8);
    }

    // All departments (phone "Categories" tab / "All" chip): every department with its sub-departments, from the menu.
    app.get('/departments', (req, reply) => page(req, reply, 'departments', async (store) => ({
        pageTitle: 'All departments', pageDescription: `Every department at ${store.name} — order online, pick up in store.` })));

    app.get('/collections/:handle', (req, reply) => page(req, reply, 'collection', async (store, menu, all = []) => {
        const handle = String(req.params.handle || '').toLowerCase();
        // any department or sub-department has a page; tiles show the next level down
        const category = all.find((c) => c.slug === handle) || menu.find((c) => c.slug === handle);
        const children = all.filter((c) => category && c.parentId === category.id && c.slug).slice(0, 24);
        const parent = category && category.parentId ? all.find((c) => c.id === category.parentId) : null;
        if (!category) return null;
        const pageNo = Math.max(0, Math.min(500, Number.parseInt(String(req.query.page ?? '0'), 10) || 0));
        // "Load more" (design): ?show=48|72|96 shows that many from the top, no JavaScript needed
        const show = Math.max(24, Math.min(96, Number.parseInt(String(req.query.show ?? '24'), 10) || 24));
        const view = req.query.view === 'list' ? 'list' : 'grid';
        const filters = parseFilters(req.query);
        const fq = toQuery(filters);
        let result = { items: [], page: pageNo, size: 24, total: 0, hasNext: false, facets: { brands: [] } };
        let error = false;
        try { result = await catalog.collection(store.slug, store.storeId, category.id, show > 24 ? 0 : pageNo, toVariables(filters), show); }
        catch (err) { error = true; req.log.warn({ err: err.message }, 'collection failed'); }
        const origin = `https://${store.slug}.${config.baseDomain}`;
        return {
            collection: { title: category.name, handle, children, parent, ...result, error, prev: pageNo > 0 ? pageNo - 1 : null, next: result.hasNext ? pageNo + 1 : null,
                filters, filter_query: fq ? `${fq}&` : '', chips: chips(filters), view, show,
                weighed: (result.items || []).some((p) => p.soldByWeight),
                more: result.hasNext && show < 96 ? show + 24 : null,
                view_query: view === 'list' ? 'view=list&' : '',
                related: relatedSearches(category, parent, all, result.facets) },
            // filtered views are useful to shoppers but are not separate pages for search engines
            noindex: fq !== '',
            pageTitle: category.name,
            pageDescription: `Shop ${category.name} at ${store.name}: ${result.total} products, store prices and deals.`,
            canonicalQuery: pageNo > 0 ? `?page=${pageNo}` : '',
            jsonld: {
                '@context': 'https://schema.org',
                '@graph': [
                    { '@type': 'BreadcrumbList', itemListElement: [
                        { '@type': 'ListItem', position: 1, name: store.name, item: origin + '/' },
                        { '@type': 'ListItem', position: 2, name: category.name, item: `${origin}/collections/${handle}` }] },
                    { '@type': 'ItemList', itemListElement: result.items.map((p, i) => ({
                        '@type': 'ListItem', position: i + 1,
                        item: { '@type': 'Product', name: p.name, sku: p.sku, ...(p.brand ? { brand: { '@type': 'Brand', name: p.brand } } : {}),
                            ...(p.imageUrl ? { image: p.imageUrl } : {}),
                            offers: { '@type': 'Offer', price: Number(p.price).toFixed(2), priceCurrency: 'USD',
                                availability: p.stockLevel === 'OUT' ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock' } } })) },
                ],
            },
        };
    }));

    app.get('/products/:sku', (req, reply) => page(req, reply, 'product', async (store, menu, all = []) => {
        const sku = String(req.params.sku || '').trim();
        if (!sku || sku.length > 64 || config.stores[store.slug]) return null;
        let p;
        try { p = await catalog.product(store.slug, store.storeId, sku); }
        catch (err) { req.log.warn({ err: err.message }, 'product failed'); throw err; }
        if (!p) return null;
        const origin = `https://${store.slug}.${config.baseDomain}`;
        let reviews = { count: 0, average: 0, reviews: [] };
        if (catalog.reviews) {
            try { reviews = (await catalog.reviews(store.slug, p.sku)) || reviews; } catch (err) { req.log.warn({ err: err.message }, 'reviews failed'); }
        }
        // "More from <department>" (design: Product page) — other products of its category at this store
        let more = [];
        // by id first: two departments can share a name ("Snacks"), and the wrong one is an empty page
        const cat = (p.categoryId ? all.find((c) => c.id === p.categoryId) : null) || (p.category ? all.find((c) => c.name === p.category) : null);
        if (cat && catalog.collection) {
            try { more = ((await catalog.collection(store.slug, store.storeId, cat.id, 0, {}, catalog.recommend ? 24 : 8))?.items || []).filter((x) => x.sku !== p.sku); }
            catch (err) { req.log.warn({ err: err.message }, 'more from category failed'); }
            // a recommendation app (tier 4) may pick and order them — only among these; any failure keeps this order
            if (catalog.recommend && more.length > 1) {
                try {
                    const order = await catalog.recommend(store.slug, store.storeId, p.sku, more.map((x) => x.sku));
                    const bySku = new Map(more.map((x) => [x.sku, x]));
                    const picked = (Array.isArray(order) ? order : []).map((k) => bySku.get(k)).filter(Boolean);
                    if (picked.length) more = picked;
                } catch (err) { req.log.warn({ err: err.message }, 'recommendations failed'); }
            }
            more = more.slice(0, 6);
        }
        const rs = String(req.query?.review || '');
        return {
            product: p,
            more, more_category: cat ? { name: cat.name, slug: cat.slug } : null,
            reviews,
            review_status: ['ok', 'invalid', 'error'].includes(rs) ? rs : null,
            pageTitle: p.name,
            pageDescription: `${p.name}${p.size ? ` (${p.size})` : ''} at ${store.name}${p.price != null ? ` — ${Number(p.price).toFixed(2)} USD` : ''}. Order online, pick up in store.`,
            jsonld: { '@context': 'https://schema.org', '@type': 'Product', name: p.name, sku: p.sku,
                ...(p.brand ? { brand: { '@type': 'Brand', name: p.brand } } : {}), ...(p.imageUrl ? { image: p.imageUrl } : {}),
                ...(p.category ? { category: p.category } : {}),
                offers: { '@type': 'Offer', url: `${origin}/products/${encodeURIComponent(p.sku)}`, price: Number(p.price).toFixed(2), priceCurrency: 'USD',
                    availability: p.stockLevel === 'OUT' ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock',
                    seller: { '@type': 'Organization', name: store.name } },
                ...(reviews.count > 0 ? {
                    aggregateRating: { '@type': 'AggregateRating', ratingValue: Number(reviews.average), reviewCount: reviews.count, bestRating: 5, worstRating: 1 },
                    review: reviews.reviews.slice(0, 5).map((r) => ({ '@type': 'Review', author: { '@type': 'Person', name: r.name },
                        reviewRating: { '@type': 'Rating', ratingValue: r.rating, bestRating: 5 }, ...(r.title ? { name: r.title } : {}), ...(r.body ? { reviewBody: r.body } : {}) })),
                } : {}) },
        };
    }));

    // ---- pickup list (R2) ----
    const storeQs = (req) => (config.allowQueryStore && typeof req.query?.store === 'string' ? `?store=${encodeURIComponent(req.query.store)}` : '');

    // Private count for the cart-count island (the cached HTML never carries a shopper's data).
    // The cart badge on every page: a signed-out shopper's count comes from the signed cart cookie (no backend
    // call); a signed-in shopper's cart can change on another device, so theirs is read.
    app.get('/cart/summary.json', async (req, reply) => {
        reply.header('cache-control', 'private, no-store').type('application/json');
        if (!shopperId(req) && !readCart(req).length) {
            const c = cidCookie(req);
            return { count: c.id ? c.count : 0 };
        }
        const lines = (await cartOf(req, reply));
        return { count: countOf(lines), lines: lines.length };
    });

    // F16: limits on cart / list changes per shopper address — far above what a person taps, low enough to stop scripts
    const cartLimit = limiter(Number(process.env.STOREFRONT_CART_LIMIT || 120), 60 * 1000);
    const tooMany = (reply) => reply.code(429).header('retry-after', '60').header('cache-control', 'no-store').type('text/plain')
        .send('Too many changes in a minute — please wait a moment and try again.');
    app.addHook('preHandler', async (req, reply) => {
        if (req.method !== 'POST') return;
        let path = req.url.split('?')[0];
        if (config.basePath && path.startsWith(`${config.basePath}/`)) path = path.slice(config.basePath.length);
        if (!/^\/(cart|list|saved|stores\/pick)(\/|$)/.test(path)) return;
        if (!cartLimit(clientIp(req))) return tooMany(reply);
    });
    app.post('/cart/add', async (req, reply) => {
        if (!sameOrigin(req)) return reply.code(403).type('text/plain').send('Forbidden');
        const body = req.body || {};
        const lines = normalize([...(await cartOf(req, reply)), { sku: String(body.sku || ''), quantity: body.quantity ?? 1, weight: body.weight }]);
        await saveCart(req, reply, lines);
        metrics.event(storeOf(req), 'add_to_cart');
        return reply.code(303).header('cache-control', 'no-store')
            .redirect(safeReturn(body.return_to, `${baseFor(req)}/cart${storeQs(req)}`));
    });

    // Cart permalink (like other shops' cart links): the 3D store's checkout lane hands its basket over as
    // /cart/basket?items=SKU*2,SKU*1&at=<storeId> — set in this shopper's cart (its quantities win), then the cart page. SKUs and quantities
    // only (priced here, items the store doesn't sell drop out); 60 lines, 99 each, same rate limit as adds.
    app.get('/cart/basket', async (req, reply) => {
        if (!cartLimit(clientIp(req))) return tooMany(reply);
        const raw = typeof req.query?.items === 'string' ? req.query.items.slice(0, 4000) : '';
        const wanted = raw.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 60).map((x) => {
            const m = /^([^*\s]{1,64})(?:\*(\d{1,2}))?$/.exec(x);
            return m ? { sku: m[1], quantity: Math.max(1, Math.min(99, Number(m[2] || 1))) } : null;
        }).filter(Boolean);
        // at=<storeId>: the 3D store the basket came from becomes the shopper's store, when it is live on this site
        const at = typeof req.query?.at === 'string' ? req.query.at.trim() : '';
        if (at && at !== req.cookies?.cs_store) {
            let site = null;
            try { site = await resolveStore(req, config, catalog); } catch { /* keep the current store */ }
            if (site?.storeIds?.includes(at)) {
                reply.setCookie('cs_store', at, { ...cookieOpts, maxAge: 60 * 60 * 24 * 365 });
                reply.clearCookie('cs_slot', { path: cookieOpts.path });
            }
        }
        if (wanted.length) {
            // the 3D basket is the truth for its items: its quantities replace the cart's (handing the same
            // basket over twice must not double it); other items already in the cart stay
            let lines = await cartOf(req, reply);
            for (const w of wanted) lines = setLine(lines, w.sku, w.quantity);
            await saveCart(req, reply, lines);
            metrics.event(storeOf(req), 'add_to_cart');
        }
        const qs = storeQs(req);
        return reply.code(303).header('cache-control', 'no-store').header('referrer-policy', 'no-referrer')
            .redirect(`${baseFor(req)}/cart${qs}${qs ? '&' : '?'}from=3d`);
    });

    app.post('/cart/update', async (req, reply) => {
        if (!sameOrigin(req)) return reply.code(403).type('text/plain').send('Forbidden');
        const body = req.body || {};
        // "Remove" posts remove=1 (the quantity box is in the same form, so quantity can't carry the 0)
        const qty = body.remove ? 0 : (Array.isArray(body.quantity) ? body.quantity[0] : body.quantity) ?? 0;
        // weighed items post weight (lb); below the minimum or "remove" takes the line off
        const weight = body.remove ? undefined : (Array.isArray(body.weight) ? body.weight[0] : body.weight);
        const w = weight === undefined || weight === '' ? undefined : (Number.parseFloat(weight) >= 0.25 ? weight : 0);
        const current = await cartOf(req, reply);
        const lines = body.remove ? setLine(current, String(body.sku || ''), 0) : setLine(current, String(body.sku || ''), qty, w);
        await saveCart(req, reply, lines);
        return reply.code(303).header('cache-control', 'no-store').redirect(`${baseFor(req)}/cart${storeQs(req)}`);
    });

    app.post('/cart/slot', async (req, reply) => {
        if (!sameOrigin(req)) return reply.code(403).type('text/plain').send('Forbidden');
        const start = String(req.body?.slot || '');
        // only an ISO timestamp is stored; it is checked against the store's live slots when shown
        if (/^\d{4}-\d{2}-\d{2}T[\d:.]+([+-]\d{2}:\d{2}|Z)$/.test(start)) reply.setCookie('cs_slot', start, cookieOpts);
        else reply.clearCookie('cs_slot', { path: cookieOpts.path });
        return reply.code(303).header('cache-control', 'no-store').redirect(`${baseFor(req)}/cart${storeQs(req)}`);
    });

    const submitLimit = createLimiter({ limit: 5, windowMs: 10 * 60_000 });

    app.post('/cart/submit', async (req, reply) => {
        if (!sameOrigin(req)) return reply.code(403).type('text/plain').send('Forbidden');
        const back = (msg) => {
            reply.setCookie('cs_msg', msg, { ...cookieOpts, maxAge: 60 });
            return reply.code(303).header('cache-control', 'no-store').redirect(`${baseFor(req)}/cart${storeQs(req)}`);
        };
        if (!submitLimit(clientIp(req))) return back('Too many tries. Please wait a few minutes and send again.');
        let store;
        try { store = await resolveStore(req, config, catalog); } catch { store = null; }
        if (!store) return reply.code(404).send('Store not found');
        const lines = (await cartOf(req, reply));
        const name = String(req.body?.name || '').trim().slice(0, 80);
        const phone = String(req.body?.phone || '').trim().slice(0, 20);
        if (!lines.length) return back('Your list is empty.');
        if (!name || phone.replace(/[^0-9]/g, '').length < 7) return back('Please enter your name and a phone number the store can call.');
        try {
            const r = await catalog.submitPickup(store.slug, store.storeId, lines, req.cookies?.cs_slot || null, name, phone, shopperId(req));
            metrics.event(store.slug, 'order_placed', { kind: 'pickup' });
            metrics.orderValue(store.slug, 'pickup', Number(r.total));
            await saveCart(req, reply, []);
            reply.clearCookie('cs_slot', { path: cookieOpts.path });
            reply.setCookie('cs_done', encodeCart([{ sku: `${r.code}|${r.slotLabel}|${r.itemCount}|${r.total}`, quantity: 1 }], secret), { ...cookieOpts, maxAge: 60 * 60 });
            return reply.code(303).header('cache-control', 'no-store').redirect(`${baseFor(req)}/pickup/sent${storeQs(req)}`);
        } catch (err) {
            req.log.warn({ err: err.message }, 'pickup submit failed');
            return back(/pickup time/i.test(err.message) ? 'That pickup time is no longer available. Please choose another.' : 'Your list could not be sent right now. Please try again.');
        }
    });

    // ---- Delivery checkout (D6). The reference that makes "Place order" safe to retry is made here,
    // random and signed in a cookie: a shopper can only ever reuse their own checkout's reference.
    const CO_COOKIE = 'cs_co';
    const coSecret = `${secret}:checkout`;
    const checkoutRef = (req) => decodeCart(req.cookies?.[CO_COOKIE], coSecret)[0]?.sku || null;
    const newCheckoutRef = (reply) => {
        const ref = `web-${randomBytes(12).toString('hex')}`;
        reply.setCookie(CO_COOKIE, encodeCart([{ sku: ref, quantity: 1 }], coSecret), { ...cookieOpts, maxAge: 60 * 60 * 2 });
        return ref;
    };
    const deliveryLimit = limiter(30, 10 * 60 * 1000);
    const formOf = (b = {}) => {
        const s = (k, n) => String(b[k] ?? '').trim().slice(0, n);
        return { name: s('name', 80), street: s('street', 120), street2: s('street2', 120), city: s('city', 60), state: s('state', 2).toUpperCase(),
            postalCode: s('postalCode', 10), phone: s('phone', 20), email: s('email', 120) };
    };
    const addressOf = (f) => ({ name: f.name, street: f.street, street2: f.street2 || null, city: f.city, state: f.state, postalCode: f.postalCode });
    const deliveryPage = (req, reply, extra) => page(req, reply, 'delivery', async (store) => {
        const lines = (await cartOf(req, reply));
        let cart = { lines: [], itemCount: 0, total: 0 };
        if (lines.length && !config.stores[store.slug]) {
            try { cart = await catalog.cart(store.slug, store.storeId, lines, shopperId(req)); } catch (err) { req.log.warn({ err: err.message }, 'cart failed'); }
        }
        return { delivery: { step: 'address', form: {}, rates: [], ...extra, empty: lines.length === 0 }, cart, pageTitle: 'Delivery checkout', noindex: true };
    }, { private: true });

    app.get('/checkout/delivery', async (req, reply) => {
        if (!checkoutRef(req)) newCheckoutRef(reply);
        metrics.event(storeOf(req), 'checkout_started', { kind: 'delivery' });
        return deliveryPage(req, reply, {});
    });

    app.post('/checkout/delivery/options', async (req, reply) => {
        if (!sameOrigin(req)) return reply.code(403).type('text/plain').send('Forbidden');
        const form = formOf(req.body);
        if (!deliveryLimit(clientIp(req))) return deliveryPage(req, reply, { form, error: 'Too many tries. Please wait a few minutes.' });
        let store = null;
        try { store = await resolveStore(req, config, catalog); } catch { /* below */ }
        const lines = (await cartOf(req, reply));
        if (!store || !lines.length || !catalog.deliveryQuote) return deliveryPage(req, reply, { form, error: 'Your list is empty.' });
        try {
            const q = await catalog.deliveryQuote(store.slug, store.storeId, lines, shopperId(req), addressOf(form));
            if (!q?.available) return deliveryPage(req, reply, { form, error: 'We are not delivering to this address online yet — pickup is available.' });
            metrics.event(storeOf(req), 'delivery_quote');
            return deliveryPage(req, reply, { step: 'pay', form, rates: q.rates, testMode: q.testMode });
        } catch (err) {
            return deliveryPage(req, reply, { form, error: String(err.message || '').slice(0, 160) || 'Please check the address.' });
        }
    });

    app.post('/checkout/delivery/place', async (req, reply) => {
        if (!sameOrigin(req)) return reply.code(403).type('text/plain').send('Forbidden');
        const form = formOf(req.body);
        const rate = String(req.body?.rate || '').slice(0, 40);
        const token = String(req.body?.payment_token || '').slice(0, 512);
        // back to the pay step with fresh options (the error page must still let the shopper choose again)
        const again = async (error, step = 'pay') => {
            let extra = {};
            if (step === 'pay' && catalog.deliveryQuote) {
                try {
                    const st = await resolveStore(req, config, catalog);
                    const q = st && (await cartOf(req, reply)).length ? await catalog.deliveryQuote(st.slug, st.storeId, (await cartOf(req, reply)), shopperId(req), addressOf(form)) : null;
                    if (q?.available) extra = { rates: q.rates, testMode: q.testMode };
                    else step = 'address';
                } catch { step = 'address'; }
            }
            return deliveryPage(req, reply, { step, form, error, rate, ...extra });
        };
        if (!deliveryLimit(clientIp(req))) return again('Too many tries. Please wait a few minutes.');
        const ref = checkoutRef(req);
        if (!ref) { newCheckoutRef(reply); return again('Your checkout timed out — please choose delivery again.', 'address'); }
        let store = null;
        try { store = await resolveStore(req, config, catalog); } catch { /* below */ }
        const lines = (await cartOf(req, reply));
        if (!store || !lines.length || !catalog.placeDelivery) return again('Your list is empty.', 'address');
        if (!rate || !token) return again('Choose a delivery option and a card.');
        try {
            const r = await catalog.placeDelivery(store.slug, store.storeId, lines, shopperId(req), addressOf(form), form.phone, form.email || null, rate, token, ref);
            metrics.event(store.slug, 'order_placed', { kind: 'delivery' });
            metrics.orderValue(store.slug, 'delivery', Number(r.total));
            await saveCart(req, reply, []);
            reply.clearCookie(CO_COOKIE, { path: cookieOpts.path });
            reply.setCookie('cs_dd', encodeCart([{ sku: `${r.orderNumber}|${r.total}|${r.deliveryLabel || ''}`.slice(0, 64), quantity: 1 }], secret), { ...cookieOpts, maxAge: 60 * 60 });
            return reply.code(303).header('cache-control', 'no-store').redirect(`${baseFor(req)}/checkout/delivery/done${storeQs(req)}`);
        } catch (err) {
            req.log.warn({ err: err.message }, 'delivery order failed');
            const msg = String(err.message || '');
            metrics.event(storeOf(req), /not accepted/i.test(msg) ? 'card_declined' : 'order_failed', { kind: 'delivery' });
            // A finished attempt (declined, voided, refused) keeps its reference forever, so the next try needs a new
            // one. Only an UNKNOWN outcome keeps it: reusing it is what stops a second charge.
            if (!/Do not pay again/i.test(msg)) newCheckoutRef(reply);
            return again(msg.slice(0, 200) || 'Your order could not be placed. Please try again.');
        }
    });

    app.get('/checkout/delivery/done', (req, reply) => page(req, reply, 'delivery-done', async () => {
        const done = decodeCart(req.cookies?.cs_dd, secret)[0];
        if (!done) return null;
        const [orderNumber, total, deliveryLabel] = done.sku.split('|');
        return { delivery: { orderNumber, total: Number(total), deliveryLabel }, pageTitle: 'Order placed', noindex: true };
    }, { private: true }));

    app.get('/pickup/sent', (req, reply) => page(req, reply, 'pickup-sent', async () => {
        const done = decodeCart(req.cookies?.cs_done, secret)[0];
        if (!done) return null;
        const [code, slotLabel, itemCount, total] = done.sku.split('|');
        return { pickup: { code, slotLabel, itemCount, total: Number(total) }, pageTitle: 'List sent', noindex: true };
    }, { private: true }));

    // Cart slider (any cart button): the same priced list as /cart, as a bare fragment for cart-drawer.js.
    // Its areas come from the "cart-drawer" page in the page builder. Private: never cached or shared.
    app.get('/cart/drawer', (req, reply) => page(req, reply, 'cart-drawer', async (store) => {
        const lines = (await cartOf(req, reply));
        let cart = { lines: [], itemCount: 0, total: 0, promotions: [], missing: [] };
        let error = null;
        if (lines.length && !config.stores[store.slug]) {
            try { cart = await catalog.cart(store.slug, store.storeId, lines, shopperId(req)); }
            catch (err) { error = 'Your list could not be priced right now. Please try again in a moment.'; req.log.warn({ err: err.message }, 'cart failed'); }
        }
        return { cart: { ...cart, error, empty: lines.length === 0 }, pageTitle: 'Your pickup list', noindex: true };
    }, { private: true }));

    app.get('/cart', (req, reply) => page(req, reply, 'cart', async (store) => {
        const lines = (await cartOf(req, reply));
        let slots = [];
        if (catalog.slots && !config.stores[store.slug]) {
            try { slots = await catalog.slots(store.slug, store.storeId); } catch (err) { req.log.warn({ err: err.message }, 'slots failed'); }
        }
        const chosen = slots.find((sl) => sl.start === req.cookies?.cs_slot) || null;
        let cart = { lines: [], itemCount: 0, total: 0, promotions: [], missing: [] };
        let error = null;
        if (lines.length && !config.stores[store.slug]) {
            try { cart = await catalog.cart(store.slug, store.storeId, lines, shopperId(req)); }
            catch (err) { error = 'Your list could not be priced right now. Please try again in a moment.'; req.log.warn({ err: err.message }, 'cart failed'); }
        }
        const message = typeof req.cookies?.cs_msg === 'string' ? req.cookies.cs_msg.slice(0, 200) : null;
        if (message) reply.clearCookie('cs_msg', { path: cookieOpts.path });
        const share = lines.length ? `${baseFor(req)}/list?l=${encodeURIComponent(encodeCart(lines, shareSecret))}${storeQs(req).replace('?', '&')}` : null;
        return { cart: { ...cart, error: error || message, empty: lines.length === 0, slots, chosen_slot: chosen, share_url: share }, pageTitle: 'Your pickup list', noindex: true };
    }, { private: true }));

    // Saved for later (heart on cards): a signed cookie of SKUs, like the cart; works signed in or not.
    const SAVED_COOKIE = 'cs_saved';
    const savedSecret = `${secret}:saved`;
    const cookieSaved = (req) => decodeCart(req.cookies?.[SAVED_COOKIE], savedSecret).map((l) => l.sku);
    const savedSlug = async (req) => { try { const s = await resolveStore(req, config, catalog); return s && !config.stores[s.slug] ? s.slug : null; } catch { return null; } };
    // signed in: the account's list (same on every device); signed out or on any failure: this device's cookie
    const readSaved = async (req) => {
        const who = shopperId(req);
        const slug = who && catalog.savedGet ? await savedSlug(req) : null;
        if (slug) { try { return await catalog.savedGet(slug, who); } catch (err) { req.log.warn({ err: err.message }, 'saved read failed'); } }
        return cookieSaved(req);
    };
    const writeSaved = async (req, reply, skus) => {
        reply.setCookie(SAVED_COOKIE, encodeCart(skus.map((s) => ({ sku: s, quantity: 1 })), savedSecret), { ...cookieOpts, maxAge: 60 * 60 * 24 * 180 });
        const who = shopperId(req);
        const slug = who && catalog.savedPut ? await savedSlug(req) : null;
        if (slug) { try { await catalog.savedPut(slug, who, skus); } catch (err) { req.log.warn({ err: err.message }, 'saved write failed'); } }
    };
    // Theme package check (R5/R7): POST a theme zip, get the same problems `npm run check` prints (file + line).
    // Countera services only (the renderer's service token); nothing is installed or kept.
    app.post('/internal/themes/validate', async (req, reply) => {
        const offered = String(req.headers['x-storefront-token'] || '');
        if (!config.serviceToken || offered.length !== config.serviceToken.length
            || !timingSafeEqual(Buffer.from(offered), Buffer.from(config.serviceToken))) return reply.code(401).send({ error: 'Unauthorized' });
        if (!Buffer.isBuffer(req.body)) return reply.code(415).send({ error: 'Send the theme as application/zip' });
        const dir = await mkdtemp(path.join(tmpdir(), 'theme-check-'));
        try {
            let entries;
            try { entries = unzip(req.body); } catch (e) { return reply.code(400).send({ ok: false, problems: [{ file: 'package.zip', line: 1, message: e.message }] }); }
            // a zip of the folder itself (theme/...) is fine: strip one shared top folder
            const tops = new Set(entries.map((e) => e.name.split('/')[0]));
            if (tops.size === 1 && !entries.some((e) => e.name === 'theme.json')) {
                const top = [...tops][0] + '/';
                entries = entries.map((e) => ({ ...e, name: e.name.slice(top.length) })).filter((e) => e.name);
            }
            await extract(entries, dir);
            const result = await validateTheme(dir);
            let manifest = null;
            try { manifest = JSON.parse(entries.find((e) => e.name === 'theme.json')?.data.toString('utf8') || 'null'); } catch { manifest = null; }
            let settingsSchema = [];
            try { settingsSchema = JSON.parse(entries.find((e) => e.name === 'config/settings_schema.json')?.data.toString('utf8') || '[]'); } catch { settingsSchema = []; }
            return reply.send({ ...result, files: entries.length, settingsSchema: Array.isArray(settingsSchema) ? settingsSchema : [],
                theme: manifest ? { name: manifest.name, version: manifest.version, apiVersion: manifest.apiVersion } : null });
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    // Product reviews (R6): a signed-in shopper's review (waits for approval); signed out → sign in, then back here.
    app.post('/reviews', async (req, reply) => {
        if (!sameOrigin(req)) return reply.code(403).type('text/plain').send('Forbidden');
        const sku = String(req.body?.sku || '').trim();
        const ret = safeReturn(req.body?.return_to, `${baseFor(req)}/products/${encodeURIComponent(sku)}${storeQs(req)}`).split('#')[0].replace(/([?&])review=[^&]*&?/, '$1').replace(/[?&]$/, '');
        const back = (q) => reply.code(303).header('cache-control', 'no-store').redirect(`${ret}${ret.includes('?') ? '&' : '?'}review=${q}#reviews`);
        const customer = shopperId(req);
        if (!customer) return reply.code(303).header('cache-control', 'no-store').redirect(`${baseFor(req)}/account/sign-in?return_to=${encodeURIComponent(ret + '#reviews')}`);
        const rating = Number.parseInt(String(req.body?.rating || ''), 10);
        if (!/^[A-Za-z0-9._-]{1,64}$/.test(sku) || !(rating >= 1 && rating <= 5)) return back('invalid');
        const store = await resolveStore(req, config, catalog).catch(() => null);
        if (!store || !catalog.submitReview) return back('error');
        try {
            await catalog.submitReview(store.slug, customer, sku, rating, String(req.body?.title || '').slice(0, 120) || null, String(req.body?.body || '').slice(0, 2000) || null);
            metrics.event(store.slug, 'review_submitted');
            return back('ok');
        } catch (err) { req.log.warn({ err: err.message }, 'review failed'); return back(/stars/i.test(err.message) ? 'invalid' : 'error'); }
    });

    // Newsletter sign-up (R6) → CRM. Same-origin form posts only, a few per address per hour, and the same thank-you
    // whether the email was new or already a customer.
    const newsletterHits = new Map();
    app.post('/newsletter', async (req, reply) => {
        if (!sameOrigin(req)) return reply.code(403).type('text/plain').send('Forbidden');
        const back = (q) => reply.code(303).header('cache-control', 'no-store')
            .redirect(`${safeReturn(req.body?.return_to, `${baseFor(req)}/${storeQs(req)}`).split('#')[0].replace(/([?&])newsletter=[^&]*&?/, '$1').replace(/[?&]$/, '')}${String(req.body?.return_to || '').includes('?') ? '&' : '?'}newsletter=${q}#newsletter`);
        if (String(req.body?.website || '').trim()) return back('ok');                    // honeypot: bots fill every field
        const ip = clientIp(req);
        const now = Date.now();
        const hit = newsletterHits.get(ip) || { n: 0, at: now };
        if (now - hit.at > 3_600_000) { hit.n = 0; hit.at = now; }
        if (++hit.n > 5) return back('busy');
        if (newsletterHits.size > 50_000) newsletterHits.clear();
        newsletterHits.set(ip, hit);
        const email = String(req.body?.email || '').trim().slice(0, 254);
        if (!/^[^\s@<>"']+@[^\s@<>"']+\.[A-Za-z]{2,}$/.test(email) || !req.body?.consent) return back('invalid');
        const store = await resolveStore(req, config, catalog).catch(() => null);
        if (!store || !catalog.newsletter) return back('error');
        try {
            await catalog.newsletter(store.slug, email, String(req.body?.first_name || '').trim().slice(0, 60) || null, store.storeId);
            metrics.event(store.slug, 'newsletter_signup');
            return back('ok');
        } catch (err) {
            req.log.warn({ err: err.message }, 'newsletter failed');
            return back(/valid|name/i.test(err.message) ? 'invalid' : 'error');
        }
    });

    app.post('/saved/toggle', async (req, reply) => {
        if (!sameOrigin(req)) return reply.code(403).type('text/plain').send('Forbidden');
        const sku = String(req.body?.sku || '').trim();
        let skus = await readSaved(req);
        const on = sku && !skus.includes(sku);
        skus = on ? [sku, ...skus].slice(0, 60) : skus.filter((s) => s !== sku);
        await writeSaved(req, reply, skus);
        if ((req.headers.accept || '').includes('application/json')) return reply.header('cache-control', 'no-store').send({ saved: Boolean(on), count: skus.length });
        return reply.code(303).header('cache-control', 'no-store').redirect(safeReturn(req.body?.return_to, `${baseFor(req)}/saved${storeQs(req)}`));
    });
    // Cart → "Save all for later" (design: Desktop · Cart): every item on the list joins the saved list.
    app.post('/saved/add-all', async (req, reply) => {
        if (!sameOrigin(req)) return reply.code(403).type('text/plain').send('Forbidden');
        let lines = [];
        try { lines = (await cartOf(req, reply)) || []; } catch (err) { req.log.warn({ err: err.message }, 'save all: cart unavailable'); }
        const current = await readSaved(req);
        const add = lines.map((l) => String(l.sku || '').trim()).filter((s) => s && !current.includes(s));
        await writeSaved(req, reply, [...add, ...current].slice(0, 60));
        return reply.code(303).header('cache-control', 'no-store').redirect(`${baseFor(req)}/saved${storeQs(req)}`);
    });
    app.get('/saved.json', async (req, reply) => reply.header('cache-control', 'private, no-store').send({ skus: await readSaved(req) }));
    app.get('/saved', (req, reply) => page(req, reply, 'saved', async (store) => {
        const skus = await readSaved(req);
        let items = [];
        if (skus.length && !config.stores[store.slug]) {
            try {
                // priced at this store by the same path as the list; items it no longer sells drop out
                const priced = await catalog.cart(store.slug, store.storeId, skus.map((s) => ({ sku: s, quantity: 1 })), shopperId(req));
                items = (priced?.lines || []).map((l) => ({ sku: l.sku, name: l.name, brand: l.brand, size: l.size, imageUrl: l.imageUrl,
                    price: l.unitPrice, soldByWeight: l.soldByWeight, stockLevel: l.stockLevel, deal: l.deal, saved: true }));
            } catch (err) { req.log.warn({ err: err.message }, 'saved failed'); }
        }
        return { home: { saved: items, savedCount: skus.length }, pageTitle: 'Saved for later', noindex: true };
    }, { private: true }));

    // Shared list (R2): a signed link opens someone's list; adding it to yours is a POST, so a link
    // alone never changes a shopper's list. Share tokens use their own key (never a valid cart cookie).
    app.get('/list', (req, reply) => page(req, reply, 'shared-list', async (store) => {
        const token = typeof req.query?.l === 'string' ? req.query.l : '';
        const lines = decodeCart(token, shareSecret);
        let cart = { lines: [], itemCount: 0, total: 0, missing: [] };
        if (lines.length && !config.stores[store.slug]) {
            try { cart = await catalog.cart(store.slug, store.storeId, lines, shopperId(req)); } catch (err) { req.log.warn({ err: err.message }, 'shared list failed'); }
        }
        return { shared: { ...cart, token, empty: lines.length === 0 }, pageTitle: 'A shared list', noindex: true };
    }, { private: true }));

    app.post('/list/add', async (req, reply) => {
        if (!sameOrigin(req)) return reply.code(403).type('text/plain').send('Forbidden');
        const shared = decodeCart(String(req.body?.l || ''), shareSecret);
        if (shared.length) await saveCart(req, reply, normalize([...(await cartOf(req, reply)), ...shared]));
        return reply.code(303).header('cache-control', 'no-store').redirect(`${baseFor(req)}/cart${storeQs(req)}`);
    });

    // Landing pages (R3): /pages/<slug>, built in the page builder as page:<slug>.
    app.get('/pages/:handle', (req, reply) => {
        const handle = String(req.params.handle || '');
        if (!/^[a-z0-9-]{1,60}$/.test(handle)) return reply.code(404).type('text/plain').send('Not found');
        const title = handle.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());
        return page(req, reply, 'page', { pageTitle: title, landing: { slug: handle } }, { pageKey: `page:${handle}`, requirePublished: true });
    });

    // Store picker (R1): only for sites with more than one live store.
    app.get('/stores', (req, reply) => page(req, reply, 'stores', async (store) => {
        if (!catalog.stores || config.stores[store.slug]) return { stores: [], pageTitle: 'Choose your store' };
        let stores = [];
        try { stores = await catalog.stores(store.slug); } catch (err) { req.log.warn({ err: err.message }, 'stores failed'); }
        return { stores, pageTitle: 'Choose your store' };
    }));

    app.post('/stores/pick', async (req, reply) => {
        if (!sameOrigin(req)) return reply.code(403).type('text/plain').send('Forbidden');
        let store = null;
        try { store = await resolveStore(req, config, catalog); } catch { /* fall through */ }
        if (!store) return reply.code(404).type('text/plain').send('Store not found');
        const id = String(req.body?.store_id || '');
        if (store.storeIds?.includes(id)) {
            reply.setCookie('cs_store', id, { ...cookieOpts, maxAge: 60 * 60 * 24 * 365 });
            // A pickup time belongs to one store: forget it when the store changes.
            reply.clearCookie('cs_slot', { path: cookieOpts.path });
        }
        return reply.code(303).header('cache-control', 'no-store').redirect(`${baseFor(req)}/${storeQs(req)}`);
    });

    // Shopper accounts live in the customer portal until account pages move into the theme (D3).
    // ---- F16 shopper sign-in: one-time code by text or email, own HttpOnly session cookie ----
    const shopperOpts = { ...cookieOpts, maxAge: SESSION_SECONDS };
    const readShopper = (req) => decodeShopper(req.cookies?.[SHOPPER_COOKIE], secret);
    const sendLimit = limiter(5, 10 * 60 * 1000);
    const verifyLimit = limiter(10, 10 * 60 * 1000);
    const whoFrom = (raw) => {
        const v = String(raw || '').trim().slice(0, 120);
        return v.includes('@') ? { email: v } : { phone: v.replace(/[\s().-]/g, '') };
    };
    const signInPage = (req, reply, extra) => page(req, reply, 'sign-in', async (store) => {
        if (config.stores[store.slug] || !catalog.sendCode) return { signin: { unavailable: true }, pageTitle: 'Sign in', noindex: true };
        return { signin: { step: 'start', return_to: safeReturn(req.query?.return_to, `${baseFor(req)}/`), ...extra }, pageTitle: 'Sign in', noindex: true };
    }, { private: true });

    app.get('/account/sign-in', (req, reply) => signInPage(req, reply, {}));

    app.post('/account/send-code', async (req, reply) => {
        if (!sameOrigin(req)) return reply.code(403).type('text/plain').send('Forbidden');
        const body = req.body || {};
        const who = whoFrom(body.who);
        if (!sendLimit(clientIp(req))) return signInPage(req, reply, { error: 'Too many codes requested. Try again in a few minutes.', who: body.who });
        let store = null;
        try { store = await resolveStore(req, config, catalog); } catch { /* handled below */ }
        if (!store || !catalog.sendCode) return reply.code(404).type('text/plain').send('Not found');
        try {
            const ok = await catalog.sendCode(store.slug, who);
            if (!ok) return signInPage(req, reply, { error: "We couldn't send a code. Check the number or email.", who: body.who });
        } catch (err) {
            return signInPage(req, reply, { error: String(err.message || '').slice(0, 120) || "We couldn't send a code right now.", who: body.who });
        }
        return signInPage(req, reply, { step: 'code', who: body.who, return_to: safeReturn(body.return_to, `${baseFor(req)}/`) });
    });

    app.post('/account/verify', async (req, reply) => {
        if (!sameOrigin(req)) return reply.code(403).type('text/plain').send('Forbidden');
        const body = req.body || {};
        if (!verifyLimit(clientIp(req))) return signInPage(req, reply, { step: 'code', who: body.who, error: 'Too many tries. Ask for a new code in a few minutes.' });
        let store = null;
        try { store = await resolveStore(req, config, catalog); } catch { /* handled below */ }
        if (!store || !catalog.verifyCode) return reply.code(404).type('text/plain').send('Not found');
        let shopper = null;
        try { shopper = await catalog.verifyCode(store.slug, whoFrom(body.who), String(body.code || '').trim(), store.storeId); }
        catch (err) { return signInPage(req, reply, { step: 'code', who: body.who, error: String(err.message || '').slice(0, 120) || "We couldn't check the code." }); }
        if (!shopper?.customerId) return signInPage(req, reply, { step: 'code', who: body.who, error: 'That code is not right or has expired.' });
        reply.setCookie(SHOPPER_COOKIE, encodeShopper(shopper, secret), shopperOpts);
        // bring this device's saved items into the account (account list first, then the device's new ones)
        const device = cookieSaved(req);
        if (device.length && catalog.savedGet && catalog.savedPut && !config.stores[store.slug]) {
            try {
                const account = await catalog.savedGet(store.slug, shopper.customerId);
                const merged = [...new Set([...device, ...account])].slice(0, 60);
                await catalog.savedPut(store.slug, shopper.customerId, merged);
            } catch (err) { req.log.warn({ err: err.message }, 'saved merge failed'); }
        }
        return reply.code(303).header('cache-control', 'no-store').redirect(safeReturn(body.return_to, `${baseFor(req)}/${storeQs(req)}`));
    });

    app.post('/account/sign-out', async (req, reply) => {
        if (!sameOrigin(req)) return reply.code(403).type('text/plain').send('Forbidden');
        reply.clearCookie(SHOPPER_COOKIE, { path: cookieOpts.path });
        return reply.code(303).header('cache-control', 'no-store').redirect(`${baseFor(req)}/${storeQs(req)}`);
    });

    // Signed-in bits load after the (cached, shared) page: name for the header, never cached.
    // "Buy it again" (home block): the signed-in shopper's most bought products at this store, as a bare
    // private fragment the buy-again island puts into the cached home page. Signed out → empty.
    app.get('/account/buy-again', async (req, reply) => {
        const s = readShopper(req);
        if (!s || !catalog.buyAgain) return reply.code(204).header('cache-control', 'private, no-store').send();
        return page(req, reply, 'buy-again', async (store) => {
            let items = [];
            if (!config.stores[store.slug]) {
                try { items = await catalog.buyAgain(store.slug, store.storeId, s.customerId, 12); }
                catch (err) { req.log.warn({ err: err.message }, 'buy again failed'); }
            }
            return { home: { again: items }, noindex: true };
        }, { private: true });
    });

    app.get('/account/me.json', async (req, reply) => {
        const s = readShopper(req);
        return reply.header('cache-control', 'private, no-store').send(s ? { signedIn: true, firstName: s.firstName } : { signedIn: false });
    });

    app.get('/account', async (req, reply) => {
        let store = null;
        try { store = await resolveStore(req, config, catalog); } catch { /* fall through */ }
        if (!store) return reply.code(404).type('text/plain').send('Store not found');
        if (!config.portalUrl) return reply.code(404).type('text/plain').send('Accounts are not available yet');
        const target = `${config.portalUrl}/customer-portal${store.companyId ? `?companyid=${encodeURIComponent(store.companyId)}` : ''}`;
        return reply.code(302).header('cache-control', 'no-store').redirect(target);
    });

    // Deals page: everything on a live promotion at the shopper's store (menu "Deals" link).
    app.get('/deals', (req, reply) => page(req, reply, 'deals', async (store) => {
        let deals = [];
        if (!config.stores[store.slug] && catalog.deals) {
            try { deals = await catalog.deals(store.slug, store.storeId, 48); } catch (err) { req.log.warn({ err: err.message }, 'deals failed'); }
        }
        return { home: { deals }, pageTitle: "This week's deals",
            pageDescription: `Deals at ${store.name} this week — order online, pick up in store.` };
    }));

    // Search-as-you-type (search box dropdown): departments whose name matches + the first products found at
    // the shopper's store. Not personal, so CDN-cacheable for a minute; limited per IP like other open endpoints.
    const suggestLimit = limiter(120, 60 * 1000);
    app.get('/search/suggest.json', async (req, reply) => {
        const q = String(req.query.q ?? '').trim().slice(0, 80);
        reply.type('application/json');
        if (!suggestLimit(clientIp(req))) return reply.code(429).header('retry-after', '30').send({ products: [], departments: [] });
        let store = null;
        try { store = await resolveStore(req, config, catalog); } catch { /* below */ }
        if (!store || q.length < 2 || config.stores[store.slug]) return { q, products: [], departments: [] };
        const ql = q.toLowerCase();
        let products = [];
        let departments = [];
        try {
            const [found, cats] = await Promise.all([
                catalog.search(store.slug, store.storeId, q),
                catalog.categories ? catalog.categories(store.slug, store.storeId).catch(() => []) : [],
            ]);
            products = (found || []).filter((p) => p.price != null).slice(0, 6)
                .map((p) => ({ sku: p.sku, name: p.name, price: p.price, memberPrice: p.memberPrice ?? null, size: p.size ?? null, imageUrl: p.imageUrl ?? null, deal: p.deal?.title ?? null }));
            departments = (cats || []).filter((c) => c.slug && c.name && c.hasProducts !== false && c.name.toLowerCase().includes(ql))
                .slice(0, 4).map((c) => ({ name: c.name, slug: c.slug }));
        } catch (err) { req.log.warn({ err: err.message }, 'suggest failed'); }
        reply.header('cache-control', 'public, max-age=60');
        return { q, products, departments };
    });

    // Header "Search in [department]" (design Desktop · Home): ?in=<department slug> searches inside that department.
    app.get('/search', async (req, reply) => {
        const inDept = String(req.query?.in ?? '').trim().toLowerCase();
        if (inDept && /^[a-z0-9-]{1,120}$/.test(inDept)) {
            const q = String(req.query.q ?? '').trim().slice(0, 80);
            const qs = new URLSearchParams();
            if (q) qs.set('q', q);
            if (typeof req.query?.store === 'string' && config.allowQueryStore) qs.set('store', req.query.store);
            const tail = qs.toString();
            return reply.code(302).header('cache-control', 'no-store').redirect(`${baseFor(req)}/collections/${inDept}${tail ? `?${tail}` : ''}`);
        }
        return searchPage(req, reply);
    });
    const searchPage = (req, reply) => page(req, reply, 'search', async (store) => {
        const q = String(req.query.q ?? '').trim().slice(0, 80);
        let results = [];
        let searchError = false;
        if (q.length >= 2 && store.slug && !config.stores[store.slug]) {
            try {
                // never a nameless product; out of stock after everything the shopper can buy today
                results = (await catalog.search(store.slug, store.storeId, q)).filter((p) => /\p{L}.*\p{L}/u.test(p.name || ''));
                results = [...results.filter((p) => p.stockLevel !== 'OUT'), ...results.filter((p) => p.stockLevel === 'OUT')];
            }
            catch (err) { searchError = true; req.log.warn({ err: err.message }, 'search failed'); }
        }
        // Aisle chips (design MobileSearch): results grouped by department, ?dept= narrows to one
        const counts = new Map();
        for (const p of results) if (p.category) counts.set(p.category, (counts.get(p.category) || 0) + 1);
        const depts = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([name, count]) => ({ name, count }));
        const dept = String(req.query.dept ?? '').trim().slice(0, 80);
        const all = results.length;
        if (dept && counts.has(dept)) results = results.filter((p) => p.category === dept);
        if (q.length >= 2) metrics.event(store.slug, 'search', { results: results.length ? 'some' : 'none' });
        return { search: { terms: q, results, count: results.length, total: all, depts: depts.length > 1 ? depts : [], dept: counts.has(dept) ? dept : '', error: searchError },
            pageTitle: q ? `Search: ${q}` : 'Search', noindex: true };
    });

    return app;
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const config = loadConfigFromEnv();
    // A theme that fails validation never serves a store: fail the start, Swarm keeps the old task.
    const { validateTheme } = await import('./validate.js');
    const check = await validateTheme(config.themeDir);
    if (!check.ok) {
        for (const p of check.problems) console.error(`theme: ${p.file}:${p.line} ${p.message}`);
        process.exit(1);
    }
    const app = await buildServer(config);
    await app.listen({ port: config.port, host: '0.0.0.0' });
    if (config.metricsPort) app.metrics.listen(config.metricsPort);   // internal only (Prometheus)
}
