// Theme validation (R5, docs/developer-portal/storefront/THEMES.md): everything that must hold before a
// theme can render a store. Returns problems with file + line so a developer can fix them; used by the
// renderer at start-up, by `countera theme check` and by review before a theme is signed (STANDARDS.md).
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { Liquid } from 'liquidjs';
import { GLOBAL_AREAS, PAGE_AREAS } from './theme.js';

const API_VERSIONS = ['2027-01'];
const NAME = /^[a-z0-9][a-z0-9-]{1,40}$/;
const SEMVER = /^\d+\.\d+\.\d+$/;
const BUDGET = { '.js': 50 * 1024, '.css': 120 * 1024 };

async function files(dir, sub) {
    try { return (await readdir(path.join(dir, sub))).filter((f) => !f.startsWith('.')); } catch { return []; }
}

export async function validateTheme(dir) {
    const problems = [];
    const add = (file, line, message) => problems.push({ file, line, message });

    // theme.json
    let manifest = null;
    try {
        manifest = JSON.parse(await readFile(path.join(dir, 'theme.json'), 'utf8'));
    } catch (e) {
        add('theme.json', 1, `theme.json is missing or not valid JSON (${e.message})`);
    }
    if (manifest) {
        if (!NAME.test(manifest.name || '')) add('theme.json', 1, 'name must be 2–41 lowercase letters, digits or dashes');
        if (!SEMVER.test(manifest.version || '')) add('theme.json', 1, 'version must be semver, e.g. 1.0.0');
        if (!API_VERSIONS.includes(manifest.apiVersion)) add('theme.json', 1, `apiVersion must be one of ${API_VERSIONS.join(', ')}`);
    }

    // Liquid: every file parses; no {% include %} (shares scope — use {% render %})
    const engine = new Liquid({ outputEscape: 'escape' });
    engine.registerTag('area', { parse() {}, render() {} });
    engine.registerTag('section', { parse() {}, render() {} });
    engine.registerTag('schema', {
        parse(token, remain) { let t; while ((t = remain.shift())) if (t.name === 'endschema') return; throw new Error('{% schema %} is not closed'); },
        render() {},
    });
    const liquidFiles = [];
    for (const sub of ['layout', 'sections', 'snippets']) {
        for (const f of await files(dir, sub)) if (f.endsWith('.liquid')) liquidFiles.push(`${sub}/${f}`);
    }
    const sources = {};
    for (const rel of liquidFiles) {
        const src = await readFile(path.join(dir, rel), 'utf8');
        sources[rel] = src;
        src.split('\n').forEach((l, i) => { if (/\{%-?\s*include\b/.test(l)) add(rel, i + 1, 'use {% render %} instead of {% include %}'); });
        try { engine.parse(src, rel); } catch (e) {
            const m = /line:(\d+)/.exec(e.message) || /, line (\d+)/.exec(e.message);
            add(rel, m ? Number(m[1]) : 1, `Liquid does not parse: ${e.message.split('\n')[0]}`);
        }
    }

    // layout places every global area (themes may move or hide areas, never drop them)
    const layout = sources['layout/theme.liquid'];
    if (!layout) add('layout/theme.liquid', 1, 'layout/theme.liquid is required');
    else {
        for (const a of GLOBAL_AREAS) {
            if (!new RegExp(`\\{%-?\\s*area\\s+['"]${a.replace('.', '\\.')}['"]`).test(layout)) add('layout/theme.liquid', 1, `global area '${a}' is not placed`);
        }
        if (!/\{%-?\s*area\s+main_area\b/.test(layout)) add('layout/theme.liquid', 1, "the page's main area ({% area main_area %}) is not placed");
    }

    // page areas (frozen contract, apiVersion 2027-01): each placed in some layout / section / snippet
    const allLiquid = Object.values(sources).join('\n');
    for (const a of PAGE_AREAS) {
        if (!new RegExp(`\\{%-?\\s*area\\s+['"]${a.replace(/\./g, '\\.')}['"]`).test(allLiquid)) {
            add('sections/', 1, `page area '${a}' is not placed (plugins and page blocks target it)`);
        }
    }

    // templates: valid JSON, known layout, every block type has a section
    const sections = new Set((await files(dir, 'sections')).filter((f) => f.endsWith('.liquid')).map((f) => f.replace(/\.liquid$/, '')));
    for (const t of ['index', 'collection', 'search', 'product', 'cart']) {
        if (!(await files(dir, 'templates')).includes(`${t}.json`)) add(`templates/${t}.json`, 1, `template '${t}' is required`);
    }
    for (const f of (await files(dir, 'templates')).filter((x) => x.endsWith('.json'))) {
        let tpl;
        try { tpl = JSON.parse(await readFile(path.join(dir, 'templates', f), 'utf8')); }
        catch (e) { add(`templates/${f}`, 1, `not valid JSON (${e.message})`); continue; }
        if (tpl.layout && !sources[`layout/${tpl.layout}.liquid`]) add(`templates/${f}`, 1, `layout '${tpl.layout}' does not exist`);
        for (const [area, blocks] of Object.entries(tpl.areas || {})) {
            for (const b of blocks || []) {
                if (!sections.has(b.type)) add(`templates/${f}`, 1, `block type '${b.type}' in area '${area}' has no sections/${b.type}.liquid`);
            }
        }
    }

    // section schemas: {% schema %} JSON with known setting types; {% section 'x' %} points at a real section
    for (const rel of liquidFiles) {
        const src = sources[rel];
        const m = /\{%-?\s*schema\s*-?%\}([\s\S]*?)\{%-?\s*endschema\s*-?%\}/.exec(src);
        if (m) {
            const line = src.slice(0, m.index).split('\n').length;
            let schema = null;
            try { schema = JSON.parse(m[1]); } catch (e) { add(rel, line, `{% schema %} is not valid JSON (${e.message})`); }
            if (schema) {
                if (!rel.startsWith('sections/')) add(rel, line, '{% schema %} belongs in a section');
                if (typeof schema.name !== 'string' || !schema.name.trim() || schema.name.length > 60) add(rel, line, 'schema.name is required (≤ 60 characters)');
                checkSettings(schema.settings, rel, line, add);
            }
        }
        src.split('\n').forEach((l, i) => {
            const sm = /\{%-?\s*section\s+['"]([^'"]+)['"]/.exec(l);
            if (sm && !sources[`sections/${sm[1]}.liquid`]) add(rel, i + 1, `{% section '${sm[1]}' %}: sections/${sm[1]}.liquid does not exist`);
        });
    }

    // config/settings_schema.json: groups of theme settings (optional; the store's Look page reads it)
    const ss = path.join(dir, 'config', 'settings_schema.json');
    if ((await files(dir, 'config')).includes('settings_schema.json')) {
        let groups = null;
        try { groups = JSON.parse(await readFile(ss, 'utf8')); } catch (e) { add('config/settings_schema.json', 1, `not valid JSON (${e.message})`); }
        if (groups && !Array.isArray(groups)) add('config/settings_schema.json', 1, 'must be a list of setting groups');
        for (const g of Array.isArray(groups) ? groups : []) {
            if (!g || typeof g.name !== 'string') { add('config/settings_schema.json', 1, 'every group needs a name'); continue; }
            checkSettings(g.settings, 'config/settings_schema.json', 1, add);
        }
    }

    // locales: valid JSON, en.default.json present
    const locales = (await files(dir, 'locales')).filter((f) => f.endsWith('.json'));
    if (!locales.includes('en.default.json')) add('locales/en.default.json', 1, 'locales/en.default.json is required');
    for (const f of locales) {
        try { JSON.parse(await readFile(path.join(dir, 'locales', f), 'utf8')); } catch (e) { add(`locales/${f}`, 1, `not valid JSON (${e.message})`); }
    }

    // asset budgets (STANDARDS.md §4)
    for (const f of await files(dir, 'assets')) {
        const limit = BUDGET[path.extname(f)];
        if (!limit) continue;
        const size = (await stat(path.join(dir, 'assets', f))).size;
        if (size > limit) add(`assets/${f}`, 1, `${Math.round(size / 1024)} kB is over the ${limit / 1024} kB budget`);
    }

    return { ok: problems.length === 0, problems };
}

export const SETTING_TYPES = ['text', 'textarea', 'richtext', 'number', 'range', 'checkbox', 'color', 'url', 'select', 'image', 'product', 'collection', 'datetime'];
const SETTING_ID = /^[a-zA-Z][a-zA-Z0-9_]{0,40}$/;

function checkSettings(settings, file, line, add) {
    if (settings === undefined) return;
    if (!Array.isArray(settings)) { add(file, line, 'settings must be a list'); return; }
    const seen = new Set();
    for (const st of settings) {
        if (!st || typeof st !== 'object') { add(file, line, 'every setting must be an object'); continue; }
        if (!SETTING_ID.test(st.id || '')) add(file, line, `setting id '${st.id}' must be a letter then letters, digits or _ (≤ 41)`);
        else if (seen.has(st.id)) add(file, line, `setting id '${st.id}' is used twice`);
        else seen.add(st.id);
        if (!SETTING_TYPES.includes(st.type)) add(file, line, `setting '${st.id}': type '${st.type}' is not one of ${SETTING_TYPES.join(', ')}`);
        if (typeof st.label !== 'string' || !st.label.trim()) add(file, line, `setting '${st.id}' needs a label`);
        if (st.type === 'select' && !(Array.isArray(st.options) && st.options.length && st.options.every((o) => o && o.value !== undefined && o.label))) {
            add(file, line, `setting '${st.id}': a select needs options [{value, label}]`);
        }
        if (st.type === 'range' && !(Number.isFinite(st.min) && Number.isFinite(st.max) && st.min < st.max)) add(file, line, `setting '${st.id}': a range needs min < max`);
    }
}

// CLI: node src/validate.js <theme dir>
if (import.meta.url === `file://${process.argv[1]}`) {
    const dir = process.argv[2] || new URL('../../../themes/fresh-market', import.meta.url).pathname;
    const r = await validateTheme(dir);
    for (const p of r.problems) console.log(`${p.file}:${p.line}  ${p.message}`);
    console.log(r.ok ? 'Theme OK' : `${r.problems.length} problem(s)`);
    process.exit(r.ok ? 0 : 1);
}
