// Plausible Analytics (cookie-free) as a sandboxed pixel: runs in a worker, sees only the events below, and can only
// talk to plausible.io. https://plausible.io/docs/events-api
export default function register({ analytics, settings, init }) {
    const send = (name, url, props) => init.send('https://plausible.io/api/event', { name, url, domain: settings.domain, ...(props ? { props } : {}) });
    analytics.subscribe('page_viewed', (e) => send('pageview', e.url));
    analytics.subscribe('product_viewed', (e) => send('Product viewed', e.url, { sku: e.sku }));
    analytics.subscribe('search_submitted', (e) => send('Search', e.url, { terms: e.terms }));
    analytics.subscribe('added_to_cart', (e) => send('Added to list', e.url, { sku: e.sku }));
}
