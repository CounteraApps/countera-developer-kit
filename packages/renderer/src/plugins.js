import { readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { Liquid } from 'liquidjs';
import { loadWorkerCode } from './pixels.js';

// First-party plugin manifests (R6) from storefront/plugins/<id>/plugin.json. A company's settings
// are checked against the manifest's patterns here, so a bad ID never reaches a page or the CSP.
const SRI = /^sha(256|384|512)-[A-Za-z0-9+/]+={0,2}$/;

export async function loadPlugins(dir) {
    const out = {};
    let names = [];
    try { names = await readdir(dir); } catch { return out; }
    for (const n of names) {
        try {
            const m = JSON.parse(await readFile(path.join(dir, n, 'plugin.json'), 'utf8'));
            if (m.id !== n) continue;
            // F17: a plugin script must be hash-pinned (SRI) unless the manifest says why it can't be
            // (vendor tags that change daily). Anything else is not loaded. Block-only plugins have no script.
            if (m.loader && !SRI.test(m.loader?.integrity || '') && !m.loader?.evergreen) continue;
            // sandboxed pixel: code from the plugin folder, run in a worker (no loader script on the page)
            if (m.type === 'pixel' && m.worker) { m.workerCode = await loadWorkerCode(path.join(dir, n), m); if (!m.workerCode) continue; }
            if (!m.loader && !m.workerCode && !(m.blocks || []).length) continue;
            if ((m.blocks || []).length) m.engine = blockEngine(path.join(dir, n, 'blocks'));
            out[n] = m;
        } catch { /* not a plugin folder */ }
    }
    return out;
}

/** Plugin blocks (R6): Liquid widgets merchants place in page areas — same escaping and limits as themes. */
function blockEngine(root) {
    const engine = new Liquid({
        root: existsSync(root) ? [root] : [], extname: '.liquid', outputEscape: 'escape', strictFilters: true, cache: true,
        relativeReference: false, ownPropertyOnly: true, parseLimit: 200_000, renderLimit: 500, memoryLimit: 20_000_000,
    });
    engine.registerTag('include', { parse() { throw new Error('{% include %} is not allowed'); }, render() {} });
    engine.registerFilter('money', (v) => (v == null || v === '' ? '' : `$${Number(v).toFixed(2)}`));
    engine.registerFilter('url_encode', (v) => encodeURIComponent(String(v ?? '')));
    return engine;
}

const BLOCK_NAME = /^[a-z0-9][a-z0-9-]{0,40}$/;

const ORIGIN = /^(https|wss):\/\/(\*\.)?[a-z0-9.-]+\.[a-z]{2,}$/;

/** Company rows → what the page needs: [{id, consent, src, init, settings}] + CSP origins (script/connect/frame/style/font). */
export function resolvePlugins(manifests, rows, basePath = '') {
    const plugins = [];
    const blocks = {};
    const script = new Set();
    const connect = new Set();
    const frame = new Set();
    const style = new Set();
    const font = new Set();
    const add = (set, list) => (list || []).filter((o) => ORIGIN.test(o)).forEach((o) => set.add(o));
    for (const row of rows || []) {
        const m = manifests[row.pluginId];
        if (!m) continue;
        const settings = {};
        let ok = true;
        for (const s of m.settings || []) {
            const v = String((row.settings || {})[s.key] ?? '');
            if (!new RegExp(s.pattern).test(v)) { ok = false; break; }
            settings[s.key] = v;
        }
        if (!ok) continue;
        if ((m.blocks || []).length) {
            blocks[m.id] = { engine: m.engine, settings, names: new Set(m.blocks.map((b) => b.name).filter((x) => BLOCK_NAME.test(x || ''))) };
        }
        if (m.workerCode) {
            // its origins go to the worker's own CSP, never the page's
            plugins.push({ id: m.id, consent: m.consent, worker: `${basePath}/_cs/pixels/${m.id}/${m.workerCode.hash}/worker.js`, settings });
            continue;
        }
        if (!m.loader) continue;
        const src = m.loader.src.replace(/\{(\w+)\}/g, (_, k) => encodeURIComponent(settings[k] || ''));
        plugins.push({ id: m.id, consent: m.consent, src, init: m.loader.init, settings, ...(m.loader.integrity ? { integrity: m.loader.integrity } : {}) });
        add(script, m.origins?.script);
        add(connect, m.origins?.connect);
        add(frame, m.origins?.frame);
        add(style, m.origins?.style);
        add(font, m.origins?.font);
    }
    return { plugins, blocks, scriptOrigins: [...script], connectOrigins: [...connect], frameOrigins: [...frame], styleOrigins: [...style], fontOrigins: [...font] };
}
