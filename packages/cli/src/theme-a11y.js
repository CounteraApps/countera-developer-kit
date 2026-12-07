// Accessibility part of `countera theme check` (decision D20). The theme is rendered with the sample store on the main
// shopper pages and each page goes through axe-core (WCAG 2.0/2.1 A + AA) in jsdom — the same rules Countera's own
// templates pass (renderer/test/a11y.test.js). Colour contrast is left out: jsdom has no layout or computed colours.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { sampleCatalog } from './sample-catalog.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const RENDERER = existsSync(path.resolve(here, '../renderer/src/server.js')) ? path.resolve(here, '../renderer/src') : path.resolve(here, '../../renderer/src');
export const A11Y_PAGES = ['/', '/search?q=rice', '/collections/rice-atta', '/products/DEV-PANEER', '/cart', '/saved', '/stores', '/account/sign-in', '/departments'];
const RULES = { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, rules: { 'color-contrast': { enabled: false } } };

let axeSource;
const axe = () => (axeSource ??= readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8'));

async function violations(html) {
    const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true });
    try {
        dom.window.eval(axe());
        const r = await dom.window.axe.run(dom.window.document, RULES);
        return r.violations;
    } finally { dom.window.close(); }
}

/** Problems in the same {file, line, message} shape as the theme validator; file = the page URL, line 0. */
export async function checkThemeA11y(themeDir, pages = A11Y_PAGES) {
    const { buildServer } = await import(pathToFileURL(path.join(RENDERER, 'server.js')).href);
    const { loadConfig } = await import(pathToFileURL(path.join(RENDERER, 'config.js')).href);
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_THEME_DIR: path.resolve(themeDir),
        STOREFRONT_ALLOW_QUERY_STORE: 'true', STOREFRONT_METRICS_PORT: '0' }), sampleCatalog());
    const problems = [];
    try {
        for (const page of pages) {
            const url = page + (page.includes('?') ? '&' : '?') + 'store=dev';
            const res = await app.inject({ url, headers: { host: 'localhost' } });
            if (res.statusCode !== 200) { problems.push({ file: page, line: 0, message: `accessibility: page returned ${res.statusCode}` }); continue; }
            for (const v of await violations(res.body)) {
                const where = v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ');
                problems.push({ file: page, line: 0, message: `accessibility ${v.id} (${v.impact}): ${v.help} — ${where}` });
            }
        }
    } finally { await app.close(); }
    return problems;
}
