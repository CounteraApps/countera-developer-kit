import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { Liquid } from 'liquidjs';
import { unitPrice } from './unitprice.js';

// Global areas every theme layout must place (spec §2). A theme may move or hide one,
// never rename it — plugins target these names and so work across themes.
export const GLOBAL_AREAS = [
    'head', 'body.start', 'header.above', 'header', 'header.below', 'main.above',
    'main.below', 'footer.above', 'footer', 'footer.below', 'body.end', 'overlay',
];
// Page areas, frozen with apiVersion 2027-01 (REFERENCE.md › Areas): plugins and page blocks target these names on
// their pages, so every theme must place each one (the theme check enforces it).
export const PAGE_AREAS = [
    'collection.header', 'collection.filters.top', 'collection.filters.bottom', 'collection.results.top',
    'collection.results.between', 'collection.results.bottom', 'search.no_results',
    'product.below_title', 'product.below_price', 'product.below_buy', 'product.tabs', 'product.related',
    'cart.above_items', 'cart.below_items', 'cart.summary.below_total',
    'drawer.above_items', 'drawer.below_items', 'drawer.below_total',
    'checkout.thank_you',
];
// Script-only areas take plugin embeds, never blocks a page editor typed (spec §2 rules).
const SCRIPT_AREAS = new Set(['head', 'body.start', 'body.end']);
const BLOCK_TYPE = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** Does a placement apply to this store, device and moment? (spec §2 placement rules) */
export function placementApplies(block, { storeId, device, now = new Date() }) {
    if (block.hidden) return false;
    if (Array.isArray(block.storeIds) && block.storeIds.length && !block.storeIds.includes(storeId)) return false;
    if (Array.isArray(block.devices) && block.devices.length && device && !block.devices.includes(device)) return false;
    if (block.startsAt && now < new Date(block.startsAt)) return false;
    if (block.endsAt && now >= new Date(block.endsAt)) return false;
    return true;
}

export async function loadTheme(dir, { basePath = '', assetName = null, imageProxy = null } = {}) {
    const manifest = JSON.parse(await readFile(path.join(dir, 'theme.json'), 'utf8'));
    const localeFile = path.join(dir, 'locales', 'en.default.json');
    const locale = existsSync(localeFile) ? JSON.parse(await readFile(localeFile, 'utf8')) : {};
    // Content hash per asset: URLs change whenever a file does, so a year-long immutable cache is
    // safe (the theme version alone doesn't change between releases).
    const assetHashes = {};
    try {
        for (const f of await readdir(path.join(dir, 'assets'))) {
            assetHashes[f] = createHash('sha256').update(await readFile(path.join(dir, 'assets', f))).digest('hex').slice(0, 10);
        }
    } catch { /* theme without assets */ }

    const schemas = await readSchemas(dir);
    const settingsFile = path.join(dir, 'config', 'settings_schema.json');
    let settingsSchema = [];
    try { settingsSchema = existsSync(settingsFile) ? JSON.parse(await readFile(settingsFile, 'utf8')) : []; } catch { settingsSchema = []; }

    const engine = new Liquid({
        root: [path.join(dir, 'sections'), path.join(dir, 'snippets'), path.join(dir, 'layout')],
        extname: '.liquid',
        outputEscape: 'escape',      // every {{ }} is HTML-escaped unless the theme says | raw
        strictFilters: true,         // an unknown filter is an error, not silent output
        cache: true,
        // Uploaded themes are reviewed, but the engine still bounds what one template can cost (F19):
        relativeReference: false,    // partial names never resolve outside the theme folders
        ownPropertyOnly: true,       // templates see data fields, never prototype members
        parseLimit: 1_000_000,       // characters parsed per template
        renderLimit: 2_000,          // ms per render — a runaway loop fails that block, not the server
        memoryLimit: 100_000_000,    // bytes of strings/arrays a render may allocate
    });

    // `include` shares the caller's scope and is how themes leak data between sections;
    // only `render` (isolated scope) is allowed (spec §3).
    engine.registerTag('include', { parse() { throw new Error('{% include %} is not allowed; use {% render %}'); }, render() {} });

    // The store's path prefix for THIS request: '' for shoppers on the store's own address (CDN), the configured
    // prefix for a direct preview (DEV /shop-preview). Set per render as the base_path global.
    const baseOf = (ctx) => { const b = ctx?.getAll?.().base_path; return typeof b === 'string' ? b : basePath; };
    engine.registerFilter('asset_url', function (name) {
        const file = String(name).replace(/^\/+/, '');
        return `${baseOf(this.context)}/assets/${assetName || manifest.name}/${manifest.version}/${file}${assetHashes[file] ? `?v=${assetHashes[file]}` : ''}`;
    });
    // {{ '/search' | url }} — every internal link goes through this so the store works under a
    // path prefix and, on DEV, keeps the ?store=<slug> it was opened with.
    engine.registerFilter('url', function (path) {
        const scope = this.context.getAll();
        let p = String(path || '/').trim();
        // Merchant-typed links: an absolute https link is kept as is; anything else must be a path on
        // this site. javascript:, data:, //host and the like become the home page.
        if (/^https:\/\/[^\s"'<>]+$/i.test(p)) return p;
        if (!/^\/(?![\/\\])/.test(p)) p = '/';
        p = p.replace(/\s/g, '%20');     // quotes and <> are escaped by Liquid's output escaping
        const q = scope.link_store ? `store=${encodeURIComponent(scope.link_store)}` : '';
        return `${baseOf(this.context)}${p}${q ? (p.includes('?') ? '&' : '?') + q : ''}`;
    });
    // Merchant colours go into style attributes: only #RRGGBB passes, anything else is the fallback.
    engine.registerFilter('color', (v, fallback = '#E7F2EC') => (/^#[0-9A-Fa-f]{6}$/.test(String(v ?? '')) ? String(v) : fallback));
    // No-photo placeholder: the first letter of the name ("24 Mantra Paratha" → "M"), not a digit.
    engine.registerFilter('initial', (v) => { const t = String(v ?? ''); const m = t.match(/\p{L}/u); return (m ? m[0] : t.charAt(0)).toUpperCase(); });
    engine.registerFilter('money', (amount, currency = 'USD') => {
        const n = Number(amount);
        if (!Number.isFinite(n)) return '';
        return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(n);
    });
    engine.registerFilter('unit_price', (price, size) => {
        const u = unitPrice(price, size);
        return u ? `$${u.amount.toFixed(2)} / ${u.unit}` : '';
    });
    engine.registerFilter('t', (key) => String(key).split('.').reduce((o, k) => (o == null ? o : o[k]), locale) ?? key);

    // {% schema %}…{% endschema %} — a section's settings (JSON). Read by the editor and the validator; renders nothing.
    engine.registerTag('schema', {
        parse(token, remainTokens) {
            this.tokens = [];
            let t;
            while ((t = remainTokens.shift())) {
                if (t.name === 'endschema') return;
                this.tokens.push(t);
            }
            throw new Error('{% schema %} is not closed');
        },
        render() { return ''; },
    });

    // {% section 'site-header' %} — a fixed section placed by the layout (not by the page editor), with its
    // schema's defaults as settings and the same isolated scope a block gets.
    engine.registerTag('section', {
        parse(token) { this.name = token.args.trim().replace(/^['"]|['"]$/g, ''); },
        * render(ctx, emitter) {
            if (!BLOCK_TYPE.test(this.name)) return;
            const scope = ctx.getAll();
            const block = { id: `static-${this.name}`, type: this.name, settings: schemaDefaults(schemas[this.name]) };
            const html = yield renderArea(engine, { ...scope, page: { areas: { __static: [block] } } }, '__static');
            emitter.write(html);
        },
    });

    // {{ product.imageUrl | image_url: 400 }} — the image at (up to) that width; https only.
    engine.registerFilter('image_url', function (url, width) {
        const u = String(url ?? '');
        if (!/^https:\/\/[^\s"'<>]+$/i.test(u)) return '';
        const w = Number(width);
        if (!Number.isInteger(w) || w < 16 || w > 4000) return u;
        const resized = imageProxy ? imageProxy(u, w, baseOf(this.context)) : null;     // F9: our resized WebP when the source is allowed
        if (resized) return resized;
        return `${u}${u.includes('?') ? '&' : '?'}w=${w}`;
    });

    // {% area 'header.above' %} — renders the blocks placed in that area for this request.
    engine.registerTag('area', {
        parse(token) {
            const a = token.args.trim();
            this.literal = /^['"].*['"]$/.test(a);
            this.areaName = a.replace(/^['"]|['"]$/g, '');
        },
        * render(ctx, emitter) {
            const scope = ctx.getAll();
            // {% area 'name' %} or {% area main_area %} (the page's main area, set per template)
            const name = this.literal ? this.areaName : String(scope[this.areaName] ?? '');
            const html = name ? yield renderArea(engine, scope, name) : '';
            emitter.write(html);
        },
    });

    return { dir, manifest, engine, assetHashes, schemas, settingsSchema };
}

const SCHEMA_RE = /\{%-?\s*schema\s*-?%\}([\s\S]*?)\{%-?\s*endschema\s*-?%\}/;

/** sections/<name>.liquid → its {% schema %} JSON (or null). */
export async function readSchemas(dir) {
    const out = {};
    let names = [];
    try { names = (await readdir(path.join(dir, 'sections'))).filter((f) => f.endsWith('.liquid')); } catch { return out; }
    for (const f of names) {
        const m = SCHEMA_RE.exec(await readFile(path.join(dir, 'sections', f), 'utf8'));
        if (!m) continue;
        try { out[f.replace(/\.liquid$/, '')] = JSON.parse(m[1]); } catch { /* the validator reports it */ }
    }
    return out;
}

/** A schema's default settings ({id: default}). */
export function schemaDefaults(schema) {
    const out = {};
    for (const s of schema?.settings || []) if (s && s.id && s.default !== undefined) out[s.id] = s.default;
    return out;
}

async function renderArea(engine, scope, areaName) {
    const page = scope.page || {};
    const blocks = (page.areas && page.areas[areaName]) || [];
    const applicable = blocks
        .filter((b) => b && BLOCK_TYPE.test(b.type || ''))
        .filter((b) => placementApplies(b, scope.request || {}))
        // members-only blocks need a signed-in shopper; the cached page carries them inert (see below)
        .filter((b) => b.audience !== 'members' || !SCRIPT_AREAS.has(areaName))
        .filter((b) => !SCRIPT_AREAS.has(areaName) || b.kind === 'embed')
        .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
    let out = '';
    for (const block of applicable) {
        try {
            // A plugin block (R6) renders with its plugin's own engine, only while that plugin is on for the company.
            const pb = block.type === 'plugin' ? scope.plugin_blocks?.[block.settings?.plugin] : null;
            if (block.type === 'plugin' && (!pb || !pb.names.has(block.settings?.block))) continue;
            const body = pb ? await pb.engine.renderFile(block.settings.block, {
                settings: block.settings || {}, plugin: { settings: pb.settings }, store: scope.store, request: scope.request, nonce: scope.nonce,
                product: scope.product, collection: scope.collection, look: scope.settings, link_store: scope.link_store,
            }, { globals: { base_path: scope.base_path } }) : await engine.renderFile(block.type, {
                block, settings: block.settings || {}, store: scope.store, request: scope.request, nonce: scope.nonce,
                // page data sections may read (each page sets only its own)
                search: scope.search, collection: scope.collection, product: scope.product, seo: scope.seo,
                look: scope.settings, page: scope.page, link_store: scope.link_store, menu: scope.menu, nav: scope.nav, return_to: scope.return_to, cart: scope.cart, pickup: scope.pickup, home: scope.home, rails: scope.rails, here: scope.here, all_stores: scope.all_stores, newsletter_status: scope.newsletter_status, reviews: scope.reviews, review_status: scope.review_status, videos: scope.videos, recipes: scope.recipes, more: scope.more, more_category: scope.more_category, signin: scope.signin, multi_store: scope.store?.multiStore, stores: scope.stores, shared: scope.shared, three_d_url: scope.three_d_url, delivery: scope.delivery, plugin_blocks: scope.plugin_blocks,
            }, { globals: { base_path: scope.base_path } });
            const html = `<div class="cs-block cs-block--${block.type}" data-area="${areaName}">${body}</div>`;
            // Store pages are cached and shared: a members-only block is shipped inside an inert <template> and shown
            // by shopper.js once /account/me.json says a shopper is signed in (it holds no personal data).
            // "signed-out only" blocks (e.g. a join-the-club banner) show by default and are removed after sign-in.
            out += block.audience === 'members' ? `<template data-cs-members>${html}</template>`
                : block.audience === 'signed_out' ? `<div data-cs-signed-out>${html}</div>` : html;
        } catch (err) {
            // One broken block never takes the page down; it is skipped and logged.
            scope.onBlockError?.(block, err);
        }
    }
    return out;
}

export async function loadTemplate(theme, name) {
    if (!/^[a-z0-9_.-]+$/.test(name)) throw new Error('bad template name');
    return JSON.parse(await readFile(path.join(theme.dir, 'templates', `${name}.json`), 'utf8'));
}

/** Render a page template (templates/<name>.json) inside the theme layout. */
export async function renderPage(theme, templateName, scope, published = null) {
    const base = await loadTemplate(theme, templateName);
    // A page published from the page builder overrides the theme's default per area; areas it
    // does not mention keep the theme's blocks (header, footer, ...).
    const page = published && published.areas ? { ...base, areas: { ...base.areas, ...published.areas } } : base;
    const layout = page.layout || 'theme';
    return theme.engine.renderFile(layout, { ...scope, page, template: templateName, main_area: page.mainArea || 'home.sections' },
        { globals: { base_path: scope.base_path } });
}
