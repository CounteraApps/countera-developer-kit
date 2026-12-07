// Plugin manifest rules (R6/R7) — the same ones the renderer applies when it loads plugins, plus review basics.
const ID = /^[a-z0-9][a-z0-9-]{1,40}$/;
const SEMVER = /^\d+\.\d+\.\d+$/;
const ORIGIN = /^(https|wss):\/\/(\*\.)?[a-z0-9.-]+\.[a-z]{2,}$/;
const SRI = /^sha(256|384|512)-[A-Za-z0-9+/]+={0,2}$/;
const TYPES = ['pixel', 'embed', 'block'];
const BLOCK = /^[a-z0-9][a-z0-9-]{0,40}$/;
const SETTING_TYPES = ['text', 'textarea', 'checkbox', 'number', 'select', 'color', 'url'];
const CONSENT = ['analytics', 'marketing', 'functional'];
const ORIGIN_KINDS = ['script', 'connect', 'frame', 'style', 'font'];

/** Problems with a plugin.json (empty = OK). folder: the folder name, which must equal the id; blockFiles: names of
 * blocks/*.liquid present (when known). */
export function checkPlugin(m, folder, blockFiles = null, workerExists = null, workerSource = null) {
    const p = [];
    if (!m || typeof m !== 'object') return ['plugin.json must be an object'];
    if (!ID.test(m.id || '')) p.push('id: 2–41 lowercase letters, digits or dashes');
    else if (folder && folder !== m.id) p.push(`id '${m.id}' must match the folder name '${folder}'`);
    if (typeof m.name !== 'string' || !m.name.trim()) p.push('name is required');
    if (!SEMVER.test(m.version || '')) p.push('version must be semver, e.g. 1.0.0');
    if (m.apiVersion !== '2027-01') p.push("apiVersion must be '2027-01'");
    if (!TYPES.includes(m.type)) p.push(`type must be one of ${TYPES.join(', ')}`);
    if (!CONSENT.includes(m.consent)) p.push(`consent must be one of ${CONSENT.join(', ')} (no plugin runs before the shopper agrees)`);
    for (const [kind, list] of Object.entries(m.origins || {})) {
        if (!ORIGIN_KINDS.includes(kind)) { p.push(`origins.${kind} is not a known kind (${ORIGIN_KINDS.join(', ')})`); continue; }
        for (const o of list || []) if (!ORIGIN.test(o)) p.push(`origins.${kind}: '${o}' must be https:// or wss:// host (optionally *.)`);
    }
    const keys = new Set();
    for (const s of m.settings || []) {
        if (!/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(s?.key || '')) { p.push(`setting key '${s?.key}' is not valid`); continue; }
        keys.add(s.key);
        try { new RegExp(s.pattern); } catch { p.push(`setting '${s.key}': pattern is not a valid regular expression`); }
        if (typeof s.pattern !== 'string' || !s.pattern.startsWith('^') || !s.pattern.endsWith('$')) p.push(`setting '${s.key}': pattern must be anchored (^…$)`);
        else if (s.example !== undefined && !new RegExp(s.pattern).test(String(s.example))) p.push(`setting '${s.key}': the example does not match the pattern`);
    }
    for (const b of m.blocks || []) {
        if (!BLOCK.test(b?.name || '')) { p.push(`block name '${b?.name}' is not valid`); continue; }
        if (typeof b.label !== 'string' || !b.label.trim()) p.push(`block '${b.name}': label is required`);
        if (!Array.isArray(b.areas) || !b.areas.length) p.push(`block '${b.name}': list the areas it can go in`);
        if (blockFiles && !blockFiles.has(b.name)) p.push(`block '${b.name}': blocks/${b.name}.liquid is missing`);
        for (const st of b.settings || []) {
            if (!/^[a-zA-Z][a-zA-Z0-9_]{0,40}$/.test(st?.id || '')) p.push(`block '${b.name}': setting id '${st?.id}' is not valid`);
            else if (!SETTING_TYPES.includes(st.type)) p.push(`block '${b.name}': setting '${st.id}' type must be one of ${SETTING_TYPES.join(', ')}`);
        }
    }
    if (m.type === 'pixel' && m.worker !== undefined) {
        // sandboxed pixel: code ships in the plugin, runs in a worker, talks only to origins.connect
        if (!/^[a-z0-9][a-z0-9_/-]{0,80}\.js$/.test(m.worker || '') || String(m.worker).includes('..')) p.push('worker must be a .js file inside the plugin (e.g. pixel/main.js)');
        else if (workerExists && !workerExists(m.worker)) p.push(`worker ${m.worker} is missing`);
        else if (workerSource) {
            // origins vs code: every https host the worker names must be declared in origins.connect
            const declared = m.origins?.connect || [];
            const covers = (host) => declared.some((o) => { const h = o.replace(/^https:\/\//, ''); return h.startsWith('*.') ? host.endsWith(h.slice(1)) : host === h; });
            for (const u of new Set([...String(workerSource(m.worker) || '').matchAll(/https:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi)].map((x) => x[1].toLowerCase()))) {
                if (!covers(u)) p.push(`worker code talks to ${u}, which is not in origins.connect`);
            }
        }
        if (!(m.origins?.connect || []).length) p.push('a worker pixel lists where it sends data in origins.connect');
        if ((m.origins?.script || []).length) p.push('a worker pixel loads no scripts from other sites (origins.script must be empty)');
        if (m.loader) p.push('a worker pixel has no loader — its code is the worker file');
        const known = ['page_viewed', 'product_viewed', 'search_submitted', 'added_to_cart'];
        for (const e of m.events || []) if (!known.includes(e)) p.push(`event '${e}' is not one of ${known.join(', ')}`);
        return p;
    }
    if (m.type === 'block') {
        if (!(m.blocks || []).length) p.push('a block plugin needs at least one entry in blocks');
        if (m.loader) p.push('a block plugin has no loader script — blocks are Liquid rendered by Countera');
        return p;
    }
    const src = m.loader?.src || '';
    if (!/^https:\/\//.test(src)) p.push('loader.src must be an https:// URL');
    for (const k of src.matchAll(/\{(\w+)\}/g)) if (!keys.has(k[1])) p.push(`loader.src uses {${k[1]}} but there is no such setting`);
    if (src && (m.origins?.script || []).length && !m.origins.script.some((o) => { const h = o.replace(/^https:\/\//, ''); return h.startsWith('*.') ? new URL(src.replace(/\{\w+\}/g, 'x')).host.endsWith(h.slice(1)) : new URL(src.replace(/\{\w+\}/g, 'x')).host === h; })) {
        p.push('loader.src host must be one of origins.script');
    }
    if (!SRI.test(m.loader?.integrity || '') && !m.loader?.evergreen) p.push('loader needs an integrity hash (SRI) — or "evergreen": "<why it cannot be pinned>"');
    return p;
}
