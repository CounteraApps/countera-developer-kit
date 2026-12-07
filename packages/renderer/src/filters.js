// Collection filters from the query string, and the links that change them. Everything is a plain
// GET link or form, so filters work without JavaScript and every filtered page has its own URL.

const SORTS = ['featured', 'price_asc', 'price_desc', 'name'];

export function parseFilters(q = {}) {
    const list = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]).map(String).map((s) => s.trim()).filter(Boolean).slice(0, 30);
    const num = (v) => { const n = Number.parseFloat(String(v ?? '')); return Number.isFinite(n) && n >= 0 ? n : undefined; };
    return {
        brands: list(q.brand),
        sizes: list(q.size),
        inStock: q.in_stock === '1',
        deals: q.deals === '1',
        memberPrice: q.member === '1',
        minPrice: num(q.min),
        maxPrice: num(q.max),
        sort: SORTS.includes(String(q.sort)) ? String(q.sort) : 'featured',
        // words typed in the department's own search box ("Search in Fresh Produce")
        q: String(Array.isArray(q.q) ? q.q[0] : q.q ?? '').trim().replace(/\s+/g, ' ').slice(0, 80),
    };
}

/** Query string for these filters (no page). */
export function toQuery(f) {
    const p = new URLSearchParams();
    f.brands.forEach((b) => p.append('brand', b));
    (f.sizes || []).forEach((z) => p.append('size', z));
    if (f.inStock) p.set('in_stock', '1');
    if (f.deals) p.set('deals', '1');
    if (f.memberPrice) p.set('member', '1');
    if (f.minPrice !== undefined) p.set('min', String(f.minPrice));
    if (f.maxPrice !== undefined) p.set('max', String(f.maxPrice));
    if (f.sort !== 'featured') p.set('sort', f.sort);
    if (f.q) p.set('q', f.q);
    return p.toString();
}

/** Chips for applied filters, each with the query that clears it. */
export function chips(f) {
    const out = [];
    const without = (patch) => toQuery({ ...f, ...patch });
    if (f.q) out.push({ label: `“${f.q}”`, query: without({ q: '' }) });
    for (const b of f.brands) out.push({ label: b, query: without({ brands: f.brands.filter((x) => x !== b) }) });
    for (const z of f.sizes || []) out.push({ label: z, query: without({ sizes: f.sizes.filter((x) => x !== z) }) });
    if (f.inStock) out.push({ label: 'In stock', query: without({ inStock: false }) });
    if (f.deals) out.push({ label: 'On deal', query: without({ deals: false }) });
    if (f.memberPrice) out.push({ label: 'Member price', query: without({ memberPrice: false }) });
    if (f.minPrice !== undefined || f.maxPrice !== undefined) {
        const hi = f.maxPrice !== undefined ? `$${f.maxPrice}` : 'any';
        out.push({ label: `$${f.minPrice ?? 0} to ${hi}`, query: without({ minPrice: undefined, maxPrice: undefined }) });
    }
    return out;
}

/** Variables for the gateway query (only the set ones). */
export function toVariables(f) {
    const v = { sort: f.sort };
    if (f.brands.length) v.brands = f.brands;
    if (f.sizes && f.sizes.length) v.sizes = f.sizes;
    if (f.inStock) v.inStock = true;
    if (f.deals) v.deals = true;
    if (f.memberPrice) v.memberPrice = true;
    if (f.minPrice !== undefined) v.minPrice = f.minPrice;
    if (f.maxPrice !== undefined) v.maxPrice = f.maxPrice;
    if (f.q) v.query = f.q;
    return v;
}

/** One-tap toggles for the tablet / phone filter bar (design: Tablet · Category): each link flips one filter. */
export function quickToggles(f, hide = {}) {
    const flip = (patch) => toQuery({ ...f, ...patch });
    const out = [];
    if (!hide.deals) out.push({ label: 'On deal', active: f.deals, query: flip({ deals: !f.deals }) });
    if (!hide.inStock) out.push({ label: 'In stock', active: f.inStock, query: flip({ inStock: !f.inStock }) });
    if (!hide.memberPrice) out.push({ label: 'Member price', active: f.memberPrice, query: flip({ memberPrice: !f.memberPrice }) });
    return out;
}
