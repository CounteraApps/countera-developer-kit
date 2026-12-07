// Shopper-facing tidy-up of catalog data, applied to every gateway answer the renderer shows (online store only:
// the catalog itself, the register and reports keep their names).
//  - "Green leaf lettuce ec — Lettuce Green Leaf": when one half of a joined product/variant name only repeats the
//    other half's words, show the fuller half once.
//  - "Cilantro ea": a trailing "ea"/"each" says nothing on a card that already shows the price per item.
//  - Sold by weight ("Persian Cucumber Per Lb"): the price already says "/ lb", so a trailing "per lb/kg" goes, and a
//    pack size of "per kg"/"per lb" (which contradicted the "/ lb" price) is dropped.

const SEP = ' — ';
const words = (s) => new Set(String(s).toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
const within = (a, b) => { for (const w of a) if (!b.has(w)) return false; return a.size > 0; };

export function shopName(name, soldByWeight = false) {
    if (typeof name !== 'string') return name;
    let n = name.replace(/\s+/g, ' ').trim();
    const i = n.indexOf(SEP);
    if (i > 0 && n.indexOf(SEP, i + 1) < 0) {
        const a = n.slice(0, i).trim(), b = n.slice(i + SEP.length).trim();
        const wa = words(a), wb = words(b);
        if (within(wb, wa)) n = a;
        else if (within(wa, wb)) n = b;
    }
    n = n.replace(/(\D)\s+(?:ea|each)\.?$/i, '$1');
    if (soldByWeight) n = n.replace(/\s+(?:per\s+|\/\s*)(?:lb|lbs|kg|pound)\.?$/i, '');
    return n || name;
}

const PER_UNIT = /^\s*(?:per\s+|\/\s*)?(?:lb|lbs|kg|pound|each|ea)\.?\s*$/i;

/** Walks a gateway answer in place: every object with a sku gets a shopper-facing name and a sensible pack size. */
export function tidyProducts(data) {
    const walk = (v) => {
        if (Array.isArray(v)) { v.forEach(walk); return; }
        if (!v || typeof v !== 'object') return;
        if (typeof v.sku === 'string') {
            if (typeof v.name === 'string') v.name = shopName(v.name, v.soldByWeight === true);
            if (v.soldByWeight === true && typeof v.size === 'string' && PER_UNIT.test(v.size)) v.size = null;
        }
        for (const k of Object.keys(v)) { const x = v[k]; if (x && typeof x === 'object') walk(x); }
    };
    walk(data);
    return data;
}
