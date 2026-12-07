import { tidyProducts } from './display.js';
// The renderer's only data source: the gateway, called server-side (D13). Public, read-only
// queries; nothing here is personal, so responses can be cached briefly in memory.

const SITE_QUERY = `query Site($slug: String!) { storefrontSite(slug: $slug) { slug name companyId defaultStoreId storeIds virtualStoreIds activeThemeId } }`;
const SITE_BY_DOMAIN_QUERY = `query SiteByDomain($domain: String!) { storefrontSiteByDomain(domain: $domain) { slug name companyId defaultStoreId storeIds virtualStoreIds activeThemeId } }`;
const THEME_PACKAGE_QUERY = `query ThemePkg($slug: String!, $id: ID!) { storefrontThemePackage(slug: $slug, id: $id) }`;
const LANDING_QUERY = `query Landing($slug: String!) { storefrontPublishedLandingPages(slug: $slug) }`;
const STORES_QUERY = `query Stores($slug: String!) { storefrontSite(slug: $slug) { stores { id name address phone } } }`;
const SEARCH_QUERY = `query Search($slug: String!, $storeId: ID, $query: String!) {
  storefrontSearch(slug: $slug, storeId: $storeId, query: $query) {
    sku name brand category imageUrl size price memberPrice snapEligible soldByWeight stockLevel zoneCode
    deal { title description type value endsOn }
  } }`;

const CATEGORIES_QUERY = `query Cats($slug: String!, $storeId: ID) { storefrontCategories(slug: $slug, storeId: $storeId) { id parentId name slug level displayOrder imageUrl  hasProducts} }`;
const COLLECTION_QUERY = `query Coll($slug: String!, $storeId: ID, $categoryId: ID!, $page: Int, $size: Int,
    $brands: [String!], $inStock: Boolean, $deals: Boolean, $memberPrice: Boolean, $minPrice: Float, $maxPrice: Float, $sort: String, $sizes: [String!], $query: String) {
  storefrontCollection(slug: $slug, storeId: $storeId, categoryId: $categoryId, page: $page, size: $size, brands: $brands,
      inStock: $inStock, deals: $deals, memberPrice: $memberPrice, minPrice: $minPrice, maxPrice: $maxPrice, sort: $sort, sizes: $sizes, query: $query) {
    page size total hasNext
    facets { brands { name count selected } sizes { name count selected } inStock deals memberPrice priceMin priceMax }
    items { sku name brand category imageUrl size price memberPrice snapEligible soldByWeight stockLevel zoneCode deal { title description type value endsOn } }
  } }`;

const PRODUCT_QUERY = `query Prod($slug: String!, $storeId: ID, $sku: String!) {
  storefrontProduct(slug: $slug, storeId: $storeId, sku: $sku) {
    sku name brand category categoryId imageUrl size price memberPrice snapEligible soldByWeight stockLevel zoneCode description images deal { title description type value endsOn }
  } }`;

const CART_QUERY = `query Cart($slug: String!, $storeId: ID, $lines: [StorefrontCartLineInput!]!, $customerId: ID) {
  storefrontCart(slug: $slug, storeId: $storeId, lines: $lines, customerId: $customerId) {
    itemCount subtotal discount memberSavings tax taxUnavailable deposit total promotions missing
    lines { sku name brand size imageUrl quantity weight unitPrice regularPrice memberApplied lineTotal lineDiscount soldByWeight stockLevel deal { title } }
  } }`;

const RECOMMEND_QUERY = `query Recommend($slug: String!, $storeId: ID, $sku: String!, $candidates: [String!]!) { storefrontRecommendations(slug: $slug, storeId: $storeId, sku: $sku, candidates: $candidates) }`;
const SLOTS_QUERY = `query Slots($slug: String!, $storeId: ID) { storefrontPickupSlots(slug: $slug, storeId: $storeId) { start end label day } }`;

const SUBMIT_MUTATION = `mutation Submit($slug: String!, $storeId: ID, $lines: [StorefrontCartLineInput!]!, $slotStart: String, $name: String!, $phone: String!, $customerId: ID) {
  storefrontSubmitPickup(slug: $slug, storeId: $storeId, lines: $lines, slotStart: $slotStart, name: $name, phone: $phone, customerId: $customerId) { code slotLabel itemCount total } }`;

const SEND_CODE_MUTATION = `mutation SendCode($slug: String!, $phone: String, $email: String) { storefrontSendCode(slug: $slug, phone: $phone, email: $email) }`;
const VERIFY_CODE_MUTATION = `mutation VerifyCode($slug: String!, $phone: String, $email: String, $code: String!, $storeId: ID) {
  storefrontVerifyCode(slug: $slug, phone: $phone, email: $email, code: $code, storeId: $storeId) { customerId firstName } }`;

const DEALS_QUERY = `query Deals($slug: String!, $storeId: ID, $limit: Int) {
  storefrontDeals(slug: $slug, storeId: $storeId, limit: $limit) {
    sku name brand category imageUrl size price memberPrice snapEligible soldByWeight stockLevel zoneCode deal { title description type value endsOn }
  } }`;

const BEST_QUERY = `query Best($slug: String!, $storeId: ID, $limit: Int) {
  storefrontBestSellers(slug: $slug, storeId: $storeId, limit: $limit) {
    sku name brand category imageUrl size price memberPrice snapEligible soldByWeight stockLevel zoneCode deal { title description type value endsOn }
  } }`;

const AGAIN_QUERY = `query Again($slug: String!, $storeId: ID, $customerId: ID!, $limit: Int) {
  storefrontBuyAgain(slug: $slug, storeId: $storeId, customerId: $customerId, limit: $limit) {
    sku name brand category imageUrl size price memberPrice snapEligible soldByWeight stockLevel zoneCode deal { title description type value endsOn }
  } }`;

const SAVED_QUERY = `query Saved($slug: String!, $customerId: ID!) { storefrontSavedItems(slug: $slug, customerId: $customerId) }`;
const REVIEWS_QUERY = `query Reviews($slug: String!, $sku: String!) { storefrontProductReviews(slug: $slug, sku: $sku) }`;
const REVIEW_MUTATION = `mutation Review($slug: String!, $customerId: ID!, $sku: String!, $rating: Int!, $title: String, $body: String) { storefrontSubmitReview(slug: $slug, customerId: $customerId, sku: $sku, rating: $rating, title: $title, body: $body) }`;
const NEWSLETTER_MUTATION = `mutation News($slug: String!, $email: String!, $firstName: String, $storeId: ID) { storefrontNewsletterSignup(slug: $slug, email: $email, firstName: $firstName, storeId: $storeId) }`;
const SAVE_MUTATION = `mutation Save($slug: String!, $customerId: ID!, $skus: [String!]!) { storefrontSaveItems(slug: $slug, customerId: $customerId, skus: $skus) }`;

const QUOTE_QUERY = `query Quote($slug: String!, $storeId: ID, $lines: [StorefrontCartLineInput!]!, $customerId: ID, $address: StorefrontAddressInput!) {
  storefrontDeliveryQuote(slug: $slug, storeId: $storeId, lines: $lines, customerId: $customerId, address: $address) {
    available testMode subtotal itemCount rates { code label amount taxable minDays maxDays total } } }`;
const PLACE_MUTATION = `mutation Place($slug: String!, $storeId: ID, $lines: [StorefrontCartLineInput!]!, $customerId: ID, $address: StorefrontAddressInput!,
  $phone: String!, $email: String, $rateCode: String!, $paymentToken: String!, $reference: String!) {
  storefrontPlaceDeliveryOrder(slug: $slug, storeId: $storeId, lines: $lines, customerId: $customerId, address: $address, phone: $phone,
    email: $email, rateCode: $rateCode, paymentToken: $paymentToken, reference: $reference) { orderNumber total deliveryLabel } }`;

const CART_LOAD_QUERY = `query CartLoad($slug: String!, $cartId: ID, $customerId: ID) { storefrontLoadCart(slug: $slug, cartId: $cartId, customerId: $customerId) { cartId lines { sku quantity weight } } }`;
const CART_SAVE_MUTATION = `mutation CartSave($slug: String!, $cartId: ID, $customerId: ID, $lines: [StorefrontCartLineInput!]!) { storefrontSaveCart(slug: $slug, cartId: $cartId, customerId: $customerId, lines: $lines) { cartId lines { sku quantity weight } } }`;

const DRAFT_QUERY = `query Draft($slug: String!, $template: String!, $token: String!) { storefrontDraftPage(slug: $slug, template: $template, token: $token) }`;
const PLUGINS_QUERY = `query Plugins($slug: String!) { storefrontEnabledPlugins(slug: $slug) }`;
const LOOK_QUERY = `query Look($slug: String!) { storefrontThemeSettings(slug: $slug) }`;
const PAGE_QUERY = `query Page($slug: String!, $template: String!) { storefrontPublishedPage(slug: $slug, template: $template) }`;

/** Every query this module sends (checked against the gateway schema in test/contract.test.js). */
export const QUERIES = { THEME_PACKAGE_QUERY, REVIEWS_QUERY, REVIEW_MUTATION, NEWSLETTER_MUTATION, SITE_QUERY, SITE_BY_DOMAIN_QUERY, STORES_QUERY, LANDING_QUERY, SEARCH_QUERY, CATEGORIES_QUERY, COLLECTION_QUERY, PRODUCT_QUERY, CART_QUERY, SLOTS_QUERY, SUBMIT_MUTATION, SEND_CODE_MUTATION, VERIFY_CODE_MUTATION, DEALS_QUERY, BEST_QUERY, AGAIN_QUERY, CART_LOAD_QUERY, CART_SAVE_MUTATION, QUOTE_QUERY, PLACE_MUTATION, SAVED_QUERY, SAVE_MUTATION, PAGE_QUERY, DRAFT_QUERY, LOOK_QUERY, PLUGINS_QUERY };

/**
 * Product photos stored by the platform come back as paths on the app host (/api/v1/files/…). The store may be
 * served from another address (the CDN), so those become absolute on the app host; anything else is kept.
 */
export function absolutizeImages(data, mediaOrigin) {
    if (!mediaOrigin || data == null || typeof data !== 'object') return data;
    const walk = (v) => {
        if (Array.isArray(v)) { v.forEach(walk); return; }
        if (!v || typeof v !== 'object') return;
        for (const k of Object.keys(v)) {
            const x = v[k];
            if (k === 'imageUrl' && typeof x === 'string' && x.startsWith('/') && !x.startsWith('//')) v[k] = mediaOrigin + x;
            else if (x && typeof x === 'object') walk(x);
        }
    };
    walk(data);
    return data;
}

export function createCatalog({ gatewayUrl, serviceToken = null, fetchImpl = globalThis.fetch, ttlMs = 60_000, timeoutMs = 3_000, mediaOrigin = null, onCall = null }) {
    const cache = new Map();

    async function gql(query, variables) {
        const op = (/^(?:query|mutation)\s+(\w+)/.exec(query) || [])[1] || 'unnamed';
        const t0 = process.hrtime.bigint();
        let ok = false;
        try { const data = await gqlRaw(query, variables); ok = true; return data; }
        finally { onCall?.(op, Number(process.hrtime.bigint() - t0) / 1e9, ok); }
    }

    async function gqlRaw(query, variables) {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
            const res = await fetchImpl(`${gatewayUrl}/graphql`, {
                method: 'POST',
                // F15: the gateway only answers storefront queries that carry the service token (when set).
                headers: { 'content-type': 'application/json', 'x-storefront-renderer': '1', ...(serviceToken ? { 'x-storefront-token': serviceToken } : {}) },
                body: JSON.stringify({ query, variables }),
                signal: ctrl.signal,
            });
            if (!res.ok) throw new Error(`gateway ${res.status}`);
            const body = await res.json();
            if (body.errors?.length) throw new Error(body.errors[0].message || 'gateway error');
            return tidyProducts(absolutizeImages(body.data, mediaOrigin));
        } finally {
            clearTimeout(t);
        }
    }

    async function cached(key, load) {
        const hit = cache.get(key);
        if (hit && hit.until > Date.now()) return hit.value;
        const value = await load();
        cache.set(key, { value, until: Date.now() + ttlMs });
        if (cache.size > 5000) cache.delete(cache.keys().next().value);
        return value;
    }

    return {
        /** { slug, name, companyId, defaultStoreId, storeIds } or null (no live store). */
        site: (slug) => cached(`site:${slug}`, async () => (await gql(SITE_QUERY, { slug })).storefrontSite ?? null),
        siteByDomain: (domain) => cached(`domain:${domain}`, async () => (await gql(SITE_BY_DOMAIN_QUERY, { domain })).storefrontSiteByDomain ?? null),
        landingPages: (slug) => cached(`landing:${slug}`, async () => (await gql(LANDING_QUERY, { slug })).storefrontPublishedLandingPages ?? []),
        stores: (slug) => cached(`stores:${slug}`, async () => (await gql(STORES_QUERY, { slug })).storefrontSite?.stores ?? []),
        categories: (slug, storeId = null) => cached(`cats:${slug}:${storeId || ''}`, async () => (await gql(CATEGORIES_QUERY, { slug, storeId })).storefrontCategories ?? []),
        collection: (slug, storeId, categoryId, page, filters = {}, size = 24) => cached(`coll:${slug}:${storeId}:${categoryId}:${page}:${size}:${JSON.stringify(filters)}`,
            async () => (await gql(COLLECTION_QUERY, { slug, storeId, categoryId, page, size, ...filters })).storefrontCollection),
        product: (slug, storeId, sku) => cached(`prod:${slug}:${storeId}:${sku}`, async () => (await gql(PRODUCT_QUERY, { slug, storeId, sku })).storefrontProduct ?? null),
        // never cached: a shopper's own list
        cart: async (slug, storeId, lines, customerId = null) => (await gql(CART_QUERY, { slug, storeId, customerId, lines: lines.map((l) => (l.weight ? { sku: l.sku, quantity: 1, weight: l.weight } : { sku: l.sku, quantity: l.quantity })) })).storefrontCart,
        // recommendation apps (tier 4): candidate SKUs in the order to show (the same list when there is no app)
        recommend: (slug, storeId, sku, candidates) => cached(`rec:${slug}:${storeId}:${sku}:${candidates.join(',')}`,
            async () => (await gql(RECOMMEND_QUERY, { slug, storeId, sku, candidates })).storefrontRecommendations ?? candidates),
        slots: (slug, storeId) => cached(`slots:${slug}:${storeId}`, async () => (await gql(SLOTS_QUERY, { slug, storeId })).storefrontPickupSlots ?? []),
        sendCode: async (slug, who) => (await gql(SEND_CODE_MUTATION, { slug, ...who })).storefrontSendCode === true,
        verifyCode: async (slug, who, code, storeId) => (await gql(VERIFY_CODE_MUTATION, { slug, ...who, code, storeId })).storefrontVerifyCode ?? null,
        submitPickup: async (slug, storeId, lines, slotStart, name, phone, customerId = null) => (await gql(SUBMIT_MUTATION, { slug, storeId, lines, slotStart, name, phone, customerId })).storefrontSubmitPickup,
        // the shopper's cart, kept in our system (never cached here)
        cartLoad: async (slug, cartId, customerId) => (await gql(CART_LOAD_QUERY, { slug, cartId, customerId })).storefrontLoadCart,
        themePackage: async (slug, id) => (await gql(THEME_PACKAGE_QUERY, { slug, id })).storefrontThemePackage ?? null,
        reviews: (slug, sku) => cached(`reviews:${slug}:${sku}`, async () => (await gql(REVIEWS_QUERY, { slug, sku })).storefrontProductReviews ?? null),
        submitReview: async (slug, customerId, sku, rating, title, body) => (await gql(REVIEW_MUTATION, { slug, customerId, sku, rating, title, body })).storefrontSubmitReview === true,
        newsletter: async (slug, email, firstName, storeId) => (await gql(NEWSLETTER_MUTATION, { slug, email, firstName, storeId })).storefrontNewsletterSignup === true,
        cartSave: async (slug, cartId, customerId, lines) => (await gql(CART_SAVE_MUTATION, { slug, cartId, customerId,
            lines: lines.map((l) => (l.weight ? { sku: l.sku, quantity: 1, weight: l.weight } : { sku: l.sku, quantity: l.quantity })) })).storefrontSaveCart,
        // delivery checkout (never cached: per shopper, per address)
        deliveryQuote: async (slug, storeId, lines, customerId, address) => (await gql(QUOTE_QUERY, { slug, storeId, customerId, address,
            lines: lines.map((l) => (l.weight ? { sku: l.sku, quantity: 1, weight: l.weight } : { sku: l.sku, quantity: l.quantity })) })).storefrontDeliveryQuote,
        placeDelivery: async (slug, storeId, lines, customerId, address, phone, email, rateCode, paymentToken, reference) => (await gql(PLACE_MUTATION, {
            slug, storeId, customerId, address, phone, email, rateCode, paymentToken, reference,
            lines: lines.map((l) => (l.weight ? { sku: l.sku, quantity: 1, weight: l.weight } : { sku: l.sku, quantity: l.quantity })) })).storefrontPlaceDeliveryOrder,
        // a signed-in shopper's saved list (account-wide, never in the shared cache)
        savedGet: async (slug, customerId) => (await gql(SAVED_QUERY, { slug, customerId })).storefrontSavedItems ?? [],
        savedPut: async (slug, customerId, skus) => (await gql(SAVE_MUTATION, { slug, customerId, skus })).storefrontSaveItems ?? [],
        // a shopper's own history: never kept in this process's shared cache (the gateway caches it per customer)
        buyAgain: async (slug, storeId, customerId, limit = 12) => (await gql(AGAIN_QUERY, { slug, storeId, customerId, limit })).storefrontBuyAgain ?? [],
        bestSellers: (slug, storeId, limit = 12) => cached(`best:${slug}:${storeId}:${limit}`, async () => (await gql(BEST_QUERY, { slug, storeId, limit })).storefrontBestSellers ?? []),
        deals: (slug, storeId, limit = 12) => cached(`deals:${slug}:${storeId}:${limit}`, async () => (await gql(DEALS_QUERY, { slug, storeId, limit })).storefrontDeals ?? []),
        // never cached: an editor's draft
        draft: async (slug, template, token) => (await gql(DRAFT_QUERY, { slug, template, token })).storefrontDraftPage ?? null,
        plugins: (slug) => cached(`plugins:${slug}`, async () => (await gql(PLUGINS_QUERY, { slug })).storefrontEnabledPlugins ?? []),
        look: (slug) => cached(`look:${slug}`, async () => (await gql(LOOK_QUERY, { slug })).storefrontThemeSettings ?? {}),
        page: (slug, template) => cached(`page:${slug}:${template}`, async () => (await gql(PAGE_QUERY, { slug, template })).storefrontPublishedPage ?? null),
        search: (slug, storeId, query) => cached(`search:${slug}:${storeId}:${query.toLowerCase()}`,
            async () => (await gql(SEARCH_QUERY, { slug, storeId, query })).storefrontSearch ?? []),
    };
}
