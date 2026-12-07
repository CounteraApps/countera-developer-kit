// F9: product images resized at the edge. Originals in the tenant file service are full-size uploads (phone photos of
// several MB); /img returns a WebP of the width a theme asks for, cached by CloudFront like any asset.
// Only sources we trust are fetched — the store's own file service and hosts the tenant lists — so the route can't be
// used to pull arbitrary URLs (SSRF) or to launder someone else's images.

export const WIDTHS = [64, 96, 128, 160, 200, 240, 320, 400, 480, 640, 800, 960, 1200, 1600];
const MAX_BYTES = 15 * 1024 * 1024;

/** The nearest allowed width at or above the ask (so the cache holds a handful of sizes per image). */
export function snapWidth(w) {
    const n = Number(w);
    if (!Number.isFinite(n) || n <= 0) return null;
    return WIDTHS.find((x) => x >= n) || WIDTHS[WIDTHS.length - 1];
}

/** Allowed source prefixes: the portal's file downloads plus STOREFRONT_IMAGE_HOSTS (https prefixes). */
export function imageSources(config) {
    const out = [];
    if (config.portalUrl && /^https:\/\//.test(config.portalUrl)) out.push(`${config.portalUrl}/api/v1/files/download/`);
    for (const p of config.imageHosts || []) if (/^https:\/\/[a-z0-9.-]+(\/[^\s"'<>]*)?$/i.test(p)) out.push(p.endsWith('/') ? p : `${p}/`);
    return out;
}

export function allowedSource(url, sources) {
    const u = String(url || '');
    if (!/^https:\/\/[^\s"'<>]+$/i.test(u) || u.includes('..') || u.includes('@')) return false;
    return sources.some((p) => u.startsWith(p));
}

/** {{ url | image_url: w }} → our resized URL when the source is allowed (else null: the theme keeps the original). */
export function proxiedUrl(basePath, url, width, sources) {
    const w = snapWidth(width);
    if (!w || !allowedSource(url, sources)) return null;
    return `${basePath}/img/${w}?u=${encodeURIComponent(url)}`;
}

/** Fastify route: GET /img/:w?u=<source>. */
export function registerImageRoute(app, config, { fetchImpl = fetch, sharpLoader = () => import('sharp') } = {}) {
    const sources = imageSources(config);
    let sharp = null;
    app.get('/img/:w', async (req, reply) => {
        const w = Number(req.params.w);
        const src = String(req.query?.u || '');
        if (!WIDTHS.includes(w) || !allowedSource(src, sources)) return reply.code(404).send();
        let res;
        try {
            res = await fetchImpl(src, { redirect: 'error', signal: AbortSignal.timeout(8000) });
        } catch { return reply.code(502).header('cache-control', 'no-store').send(); }
        const type = String(res.headers.get('content-type') || '');
        const len = Number(res.headers.get('content-length') || 0);
        if (!res.ok || !/^image\//.test(type) || len > MAX_BYTES) return reply.code(res.status === 404 ? 404 : 502).header('cache-control', 'no-store').send();
        const input = Buffer.from(await res.arrayBuffer());
        if (input.length > MAX_BYTES) return reply.code(502).header('cache-control', 'no-store').send();
        try {
            sharp = sharp || (await sharpLoader()).default;
            const out = await sharp(input, { limitInputPixels: 50_000_000, failOn: 'error' })
                .rotate().resize({ width: w, withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
            return reply.header('content-type', 'image/webp')
                .header('cache-control', 'public, max-age=604800, stale-while-revalidate=86400')
                .header('x-content-type-options', 'nosniff').send(out);
        } catch (err) {
            req.log.warn({ err: err.message }, 'image resize failed');
            return reply.code(502).header('cache-control', 'no-store').send();
        }
    });
}
