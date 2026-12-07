// Which store is this request for? The host decides (<slug>.<baseDomain>); on DEV a
// ?store=<slug> override is allowed. Unknown host = no store = 404, never a default tenant,
// so one company's pages can never be served under another's address.

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function hostOf(request) {
    // Behind the CDN / load balancer the original host arrives in X-Forwarded-Host.
    const raw = request.headers['x-forwarded-host'] || request.headers.host || '';
    return String(raw).split(',')[0].trim().toLowerCase().replace(/:\d+$/, '');
}

export function slugFor(request, config) {
    // through the CDN (trusted by the origin key): the store is the first label of the shopper's address
    if (request.cdnSlug && SLUG.test(request.cdnSlug)) return request.cdnSlug;
    if (config.allowQueryStore) {
        const q = request.query?.store;
        if (typeof q === 'string' && SLUG.test(q)) return q;
    }
    const host = hostOf(request);
    const suffix = '.' + config.baseDomain;
    if (!host.endsWith(suffix)) return null;
    const slug = host.slice(0, -suffix.length);
    return SLUG.test(slug) ? slug : null;
}

/**
 * The site for this request: a fixed entry from STOREFRONT_STORES (tests / local runs), else the
 * live site from the gateway. Null = 404.
 */
export async function resolveStore(request, config, catalog) {
    let slug = slugFor(request, config);
    let site = null;
    if (!slug && request.customHost && catalog?.siteByDomain) {
        // a company's own domain (through the CDN): the site comes from the domain
        site = await catalog.siteByDomain(request.customHost);
        slug = site?.slug || null;
    }
    if (!slug) return null;
    const fixed = config.stores[slug];
    if (fixed) return { slug, ...fixed };
    if (!catalog) return null;
    if (!site) site = await catalog.site(slug);
    if (!site) return null;
    // ?store_id= (links) wins, then the shopper's pick (cs_store cookie, set by /stores/pick).
    const q = typeof request.query?.store_id === 'string' ? request.query.store_id : null;
    const picked = typeof request.cookies?.cs_store === 'string' ? request.cookies.cs_store : null;
    const wanted = q && site.storeIds.includes(q) ? q : picked;
    const storeId = wanted && site.storeIds.includes(wanted) ? wanted : site.defaultStoreId;
    return { slug, name: site.name, companyId: site.companyId, storeId, storeIds: site.storeIds, multiStore: site.storeIds.length > 1, activeThemeId: site.activeThemeId || null,
        virtual: (site.virtualStoreIds || []).includes(storeId) };
}
