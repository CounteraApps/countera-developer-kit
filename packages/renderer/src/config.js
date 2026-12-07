// Every setting comes from the environment so the same image runs on any tenant.
// Defaults are the SAFE ones: the store is off, and nothing is trusted from the query string.

function bool(v) { return String(v).toLowerCase() === 'true'; }

function json(env, name, fallback) {
    const raw = env[name];
    if (!raw) return fallback;
    try { return JSON.parse(raw); } catch {
        // A bad optional setting must not stop the store: ignore it and say so.
        console.warn(`${name} is not valid JSON; ignoring it`);
        return fallback;
    }
}

export function loadConfig(env = process.env) {
    return {
        port: Number(env.STOREFRONT_PORT || 8200),
        // Off unless a tenant turns it on. With it off every route except /healthz is a 404,
        // so deploying the image changes nothing for a tenant that does not use the store.
        enabled: bool(env.STOREFRONT_ENABLED),
        // <slug>.shop.countera.ai (D12). Custom domains are mapped in R5 via the CDN tenant.
        baseDomain: env.STOREFRONT_BASE_DOMAIN || 'shop.countera.ai',
        // Served under a path (DEV preview: /shop-preview behind Traefik). '' in production.
        basePath: (env.STOREFRONT_BASE_PATH || '').replace(/\/+$/, ''),
        // DEV convenience: pick the store with ?store=<slug>. Never on in production.
        allowQueryStore: bool(env.STOREFRONT_ALLOW_QUERY_STORE),
        // DEV only (D23): /_dev/webhook-sink for the end-to-end app-webhook test. Never on in production.
        webhookSink: bool(env.STOREFRONT_WEBHOOK_SINK),
        // F1 skeleton store directory (slug -> { companyId, name }). R1 replaces this with a
        // lookup through the gateway (service token), cached in Redis.
        stores: json(env, 'STOREFRONT_STORES', {}),
        // Internal gateway (service network). Never exposed to the browser (D13).
        gatewayUrl: env.STOREFRONT_GATEWAY_URL || 'http://graphql-gateway:8888',
        // Where the tenant's customer portal (and its 3D store) lives, e.g. https://<tenant>.countera.ai
        portalUrl: (env.STOREFRONT_PORTAL_URL || '').replace(/\/+$/, ''),
        // F9: resize product images (/img/<w>) — off unless set; sources = the portal's file service + these https prefixes
        imageResize: env.STOREFRONT_IMAGE_RESIZE === 'true',
        imageHosts: String(env.STOREFRONT_IMAGE_HOSTS || '').split(',').map((x) => x.trim()).filter(Boolean),
        cookieSecret: env.STOREFRONT_COOKIE_SECRET || null,
        serviceToken: env.STOREFRONT_SERVICE_TOKEN || null,
        // CDN (F8): CloudFront sends the store's address in X-CS-Host with this secret; unset = header ignored
        originKey: env.STOREFRONT_ORIGIN_KEY || null,
        // Prometheus metrics on an internal port (0 = off); never routed publicly
        metricsPort: Number(env.STOREFRONT_METRICS_PORT ?? 9464) || 0,
        pluginsDir: env.STOREFRONT_PLUGINS_DIR || new URL('../../../plugins', import.meta.url).pathname,
        themeDir: env.STOREFRONT_THEME_DIR || new URL('../../../themes/fresh-market', import.meta.url).pathname,
        // Shared CDN cache rules (spec §12): pages 60 s + stale-while-revalidate 10 min.
        pageMaxAge: Number(env.STOREFRONT_PAGE_MAX_AGE || 60),
        pageSwr: Number(env.STOREFRONT_PAGE_SWR || 600),
    };
}

export function loadConfigFromEnv() {
    const c = loadConfig();
    // Keep the old single-store env var working for local runs.
    const dev = process.env.STOREFRONT_DEV_STORE ? JSON.parse(process.env.STOREFRONT_DEV_STORE) : null;
    if (dev && !c.stores.dev) c.stores = { ...c.stores, dev };
    return c;
}
