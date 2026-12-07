// WCAG 2.x contrast for merchant colours (R1 accessibility AA). The theme puts text on the brand
// colour (buttons, announcement bar) and uses the brand colour as text (links, prices); a merchant can
// pick any colour, so the text colours are chosen here to keep 4.5:1.
const INK = '#1D1B17';

function lum(hex) {
    const m = /^#([0-9a-f]{6})$/i.exec(String(hex || ''));
    if (!m) return null;
    const c = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255)
        .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

export function contrast(a, b) {
    const x = lum(a), y = lum(b);
    if (x == null || y == null) return 0;
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

function darken(hex, f) {
    const n = parseInt(hex.slice(1), 16);
    const ch = (s) => Math.round(((n >> s) & 255) * f).toString(16).padStart(2, '0');
    return `#${ch(16)}${ch(8)}${ch(0)}`;
}

/** Text colours that stay readable with this brand colour. */
export function brandInks(brand, ground = '#FAF7F0') {
    if (lum(brand) == null) return { onBrand: '#ffffff', brandText: INK };
    const onBrand = contrast(brand, '#ffffff') >= contrast(brand, INK) ? '#ffffff' : INK;
    let brandText = brand;
    for (let f = 0.9; (contrast(brandText, '#ffffff') < 4.5 || contrast(brandText, ground) < 4.5) && f > 0.1; f -= 0.1) brandText = darken(brand, f);
    return { onBrand, brandText };
}
