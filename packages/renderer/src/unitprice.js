// Unit price (R1): "$3.99, 16 oz" → "$0.25 / oz". Shoppers compare by unit; many US states
// require it on shelf labels. Only when the size string parses cleanly; otherwise nothing.
const UNITS = {
    oz: ['oz', 1], ounce: ['oz', 1], ounces: ['oz', 1],
    lb: ['lb', 1], lbs: ['lb', 1], pound: ['lb', 1], pounds: ['lb', 1],
    'fl oz': ['fl oz', 1], floz: ['fl oz', 1],
    g: ['100 g', 0.01], gram: ['100 g', 0.01], grams: ['100 g', 0.01], kg: ['kg', 1],
    ml: ['100 ml', 0.01], l: ['l', 1], liter: ['l', 1], litre: ['l', 1],
    ct: ['ct', 1], count: ['ct', 1], pk: ['ct', 1], pack: ['ct', 1],
};

export function unitPrice(price, size) {
    const p = Number(price);
    if (!size || !Number.isFinite(p) || p <= 0) return null;
    const m = String(size).toLowerCase().trim().match(/^(\d+(?:\.\d+)?)\s*(fl\.?\s*oz|[a-z]+)\.?$/);
    if (!m) return null;
    const qty = Number(m[1]);
    const key = m[2].replace(/\./g, '').replace(/\s+/g, ' ');
    const u = UNITS[key] || UNITS[key.replace(' ', '')];
    if (!u || qty <= 0) return null;
    if (u[0] === 'ct' && qty < 2) return null;
    const per = p / (qty * u[1]);
    return { amount: Math.round(per * 100) / 100, unit: u[0] };
}
