// Store menu (DMart-style mega menu). Departments come from the shopper's store (only ones with
// products), arranged by the admin's menu settings: order, display names, hidden, extra links.
export function buildNav(allCategories, menuSettings = {}) {
    const cfg = menuSettings && typeof menuSettings === 'object' ? menuSettings : {};
    const live = (c) => c.slug && c.hasProducts !== false;
    const tops = allCategories.filter((c) => !c.parentId && live(c));
    // two levels under each department: the mega menu shows a column per child with its own children
    const kids = (id, depth = 0) => allCategories.filter((c) => c.parentId === id && live(c)).slice(0, 40)
        .map((c) => ({ name: c.name, slug: c.slug, children: depth < 1 ? kids(c.id, depth + 1).slice(0, 6) : [] }));
    const bySlug = new Map(tops.map((c) => [c.slug, c]));
    const listed = Array.isArray(cfg.departments) ? cfg.departments : [];
    const items = [];
    const used = new Set();
    for (const d of listed) {
        const c = bySlug.get(d?.slug);
        if (!c || used.has(c.slug)) continue;
        used.add(c.slug);
        if (d.hidden) continue;
        items.push({ name: d.label || c.name, slug: c.slug, children: kids(c.id) });
    }
    if (!cfg.onlyListed) {
        for (const c of tops) if (!used.has(c.slug)) items.push({ name: c.name, slug: c.slug, children: kids(c.id) });
    }
    const barCount = Number.isInteger(cfg.barCount) ? Math.max(0, Math.min(12, cfg.barCount)) : 8;
    const links = (Array.isArray(cfg.links) ? cfg.links : []).filter((l) => l?.label && l?.href).slice(0, 8);
    return { label: cfg.label || 'Shop by category', items, bar: items.slice(0, barCount), links };
}
