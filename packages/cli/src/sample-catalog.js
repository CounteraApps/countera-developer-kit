// A dev store with sample data (R7): what `countera theme dev` renders against — no Countera account, no network.
// Same shapes the renderer gets from the Storefront API, so a theme that looks right here looks right on a store.

const CATS = [
    ['produce', 'Fresh Produce'], ['dairy', 'Dairy & Eggs'], ['rice-atta', 'Rice & Atta'], ['spices', 'Spices & Masalas'],
    ['snacks', 'Snacks'], ['drinks', 'Drinks & Juices'], ['frozen', 'Frozen'], ['household', 'Household'],
].map(([slug, name], i) => ({ id: `cat-${slug}`, parentId: null, name, slug, level: 0, displayOrder: i, imageUrl: null, hasProducts: true }));

const P = (sku, name, brand, cat, size, price, extra = {}) => ({
    sku, name, brand, category: cat, imageUrl: null, size, price, memberPrice: extra.member ?? null, snapEligible: extra.snap ?? true,
    soldByWeight: Boolean(extra.lb), stockLevel: extra.stock ?? 'IN', zoneCode: extra.zone ?? null,
    deal: extra.deal ? { title: extra.deal, description: null, type: 'PERCENT', value: 10, endsOn: null } : null,
});

export const PRODUCTS = [
    P('DEV-TOMATO', 'Roma Tomatoes', null, 'Fresh Produce', 'per lb', 1.49, { lb: true, deal: '2 lb for $2.50' }),
    P('DEV-ONION', 'Red Onions', null, 'Fresh Produce', 'per lb', 0.99, { lb: true }),
    P('DEV-CILANTRO', 'Cilantro', null, 'Fresh Produce', 'bunch', 0.69, { deal: '2 for $0.99' }),
    P('DEV-MANGO', 'Alphonso Mangoes', null, 'Fresh Produce', 'box of 6', 24.99, { member: 21.99 }),
    P('DEV-OKRA', 'Okra', null, 'Fresh Produce', 'per lb', 2.49, { lb: true, stock: 'LOW' }),
    P('DEV-PANEER', 'Fresh Paneer', 'Nanak', 'Dairy & Eggs', '14 oz', 5.99, { member: 4.99 }),
    P('DEV-DAHI', 'Whole Milk Yogurt', 'Gopi', 'Dairy & Eggs', '2 lb', 3.99),
    P('DEV-GHEE', 'Pure Ghee', 'Amul', 'Dairy & Eggs', '32 oz', 14.99, { deal: '10% off' }),
    P('DEV-EGGS', 'Large Brown Eggs', null, 'Dairy & Eggs', 'dozen', 4.49),
    P('DEV-BASMATI', 'Extra Long Basmati Rice', 'Royal', 'Rice & Atta', '10 lb', 15.99, { member: 13.99, deal: 'Member price' }),
    P('DEV-SONA', 'Sona Masoori Rice', 'Swad', 'Rice & Atta', '20 lb', 21.99),
    P('DEV-ATTA', 'Whole Wheat Atta', 'Aashirvaad', 'Rice & Atta', '20 lb', 19.99, { deal: '$3 off' }),
    P('DEV-BESAN', 'Besan (Gram Flour)', 'Laxmi', 'Rice & Atta', '4 lb', 6.49),
    P('DEV-GARAM', 'Garam Masala', 'MDH', 'Spices & Masalas', '100 g', 3.49),
    P('DEV-TURMERIC', 'Turmeric Powder', 'Everest', 'Spices & Masalas', '200 g', 2.99),
    P('DEV-CUMIN', 'Cumin Seeds', 'Deep', 'Spices & Masalas', '400 g', 5.49, { stock: 'OUT' }),
    P('DEV-CHILLI', 'Kashmiri Chilli Powder', 'MDH', 'Spices & Masalas', '100 g', 2.79, { deal: '2 for $5' }),
    P('DEV-BHUJIA', 'Aloo Bhujia', 'Haldiram', 'Snacks', '400 g', 4.99),
    P('DEV-PARLEG', 'Parle-G Biscuits', 'Parle', 'Snacks', 'family pack', 3.29),
    P('DEV-MIXTURE', 'Kerala Mixture', 'Haldiram', 'Snacks', '200 g', 2.99, { member: 2.49 }),
    P('DEV-MAAZA', 'Mango Drink', 'Maaza', 'Drinks & Juices', '1.2 L', 2.99, { deal: '2 for $5' }),
    P('DEV-CHAI', 'Masala Chai', 'Wagh Bakri', 'Drinks & Juices', '500 g', 7.99),
    P('DEV-LASSI', 'Sweet Lassi', 'Amul', 'Drinks & Juices', '200 ml', 1.49),
    P('DEV-SAMOSA', 'Punjabi Samosa', 'Deep', 'Frozen', '12 pc', 6.99, { snap: true }),
    P('DEV-PARATHA', 'Malabar Paratha', 'Kawan', 'Frozen', '25 pc', 8.49, { member: 7.49 }),
    P('DEV-KULFI', 'Malai Kulfi', 'Deep', 'Frozen', '6 pc', 5.99, { snap: true }),
    P('DEV-SOAP', 'Sandal Soap', 'Mysore', 'Household', '3 pack', 4.99, { snap: false }),
    P('DEV-AGARBATTI', 'Incense Sticks', 'Cycle', 'Household', '100 sticks', 2.49, { snap: false }),
];

const byCat = (name) => PRODUCTS.filter((p) => p.category === name);

function facets(items) {
    const brands = {};
    for (const p of items) if (p.brand) brands[p.brand] = (brands[p.brand] || 0) + 1;
    const prices = items.map((p) => p.price);
    return { brands: Object.entries(brands).map(([name, count]) => ({ name, count, selected: false })), sizes: [],
        inStock: items.filter((p) => p.stockLevel !== 'OUT').length, deals: items.filter((p) => p.deal).length,
        memberPrice: items.filter((p) => p.memberPrice).length, priceMin: Math.min(...prices, 0), priceMax: Math.max(...prices, 0) };
}

/** The renderer catalog interface, served from the sample data. */
export function sampleCatalog({ storeName = 'Dev Market' } = {}) {
    const site = { slug: 'dev', name: storeName, companyId: 'dev-company', defaultStoreId: 'dev-store', storeIds: ['dev-store'], virtualStoreIds: [],
        stores: [{ id: 'dev-store', name: `${storeName} — Main St`, address: '100 Main St, Springfield' }] };
    const find = (q) => { const t = String(q || '').toLowerCase(); return PRODUCTS.filter((p) => `${p.name} ${p.brand || ''} ${p.category}`.toLowerCase().includes(t)); };
    return {
        site: async (slug) => (slug === 'dev' ? site : null),
        stores: async () => site.stores,
        categories: async () => CATS,
        search: async (slug, storeId, q) => find(q),
        collection: async (slug, storeId, categoryId, page = 0, filters = {}, size = 24) => {
            const cat = CATS.find((c) => c.id === categoryId);
            let items = cat ? byCat(cat.name) : [];
            if (filters.deals) items = items.filter((p) => p.deal);
            if (filters.inStock) items = items.filter((p) => p.stockLevel !== 'OUT');
            if (filters.query) {
                const words = String(filters.query).toLowerCase().split(/\s+/).filter(Boolean);
                items = items.filter((p) => words.every((w) => `${p.name} ${p.brand || ''}`.toLowerCase().includes(w)));
            }
            const start = page * size;
            return { page, size, total: items.length, hasNext: start + size < items.length, facets: facets(items), items: items.slice(start, start + size) };
        },
        product: async (slug, storeId, sku) => PRODUCTS.find((p) => p.sku === sku) || null,
        deals: async () => PRODUCTS.filter((p) => p.deal).slice(0, 12),
        bestSellers: async () => PRODUCTS.slice(0, 12),
        // pickup times for the list page: today (from the next hour) and tomorrow, every 30 minutes, 9 am – 8 pm
        slots: async () => {
            const out = [];
            const now = new Date();
            for (let d = 0; d < 2; d++) {
                for (let m = 9 * 60; m < 20 * 60; m += 30) {
                    const t = new Date(now.getFullYear(), now.getMonth(), now.getDate() + d, 0, m);
                    if (t.getTime() < now.getTime() + 60 * 60 * 1000) continue;
                    const lab = t.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
                    out.push({ start: t.toISOString(), end: new Date(t.getTime() + 30 * 60000).toISOString(), label: lab, day: d === 0 ? 'Today' : 'Tomorrow' });
                }
            }
            return out;
        },
        reviews: async () => ({ count: 2, average: 4.5, reviews: [{ name: 'Priya S.', rating: 5, title: 'Fresh every time', body: 'Great quality.' }, { name: 'Anil K.', rating: 4, title: null, body: null }] }),
        cart: async (slug, storeId, lines) => {
            const out = [];
            let subtotal = 0, discount = 0, memberSavings = 0;
            for (const l of lines) {
                const p = PRODUCTS.find((x) => x.sku === l.sku);
                if (!p) continue;
                const qty = p.soldByWeight ? Number(l.weight || 1) : Number(l.quantity || 1);
                const unit = p.memberPrice ?? p.price;
                const lineTotal = Math.round(unit * qty * 100) / 100;
                subtotal += p.price * qty; memberSavings += (p.price - unit) * qty;
                out.push({ sku: p.sku, name: p.name, brand: p.brand, size: p.size, imageUrl: null, quantity: p.soldByWeight ? 1 : qty, weight: p.soldByWeight ? qty : null,
                    unitPrice: unit, regularPrice: p.price, memberApplied: p.memberPrice != null, lineTotal, lineDiscount: 0, soldByWeight: p.soldByWeight,
                    stockLevel: p.stockLevel, deal: p.deal ? { title: p.deal.title } : null });
            }
            const r = (n) => Math.round(n * 100) / 100;
            const total = r(subtotal - discount - memberSavings);
            const tax = r(total * 0.0725);
            return { itemCount: out.length, subtotal: r(subtotal), discount: r(discount), memberSavings: r(memberSavings), tax, taxUnavailable: false, deposit: 0,
                total: r(total + tax), promotions: [], missing: [], lines: out };
        },
        slots: async () => [],
        page: async () => null,
        look: async () => null,
        plugins: async () => [],
        landingPages: async () => [],
    };
}
