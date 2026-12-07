// Automated accessibility check (tracker: Accessibility AA gap). Every store template's main pages are rendered and
// run through axe-core (WCAG 2.0/2.1 A + AA rules) in jsdom. Colour contrast is left out here because jsdom has no
// layout or computed colours — contrast.test.js checks every palette at 4.5:1 and Lighthouse checks the live page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';
import { buildServer } from '../src/server.js';
import { loadConfig } from '../src/config.js';

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const TEMPLATES = ['fresh-market', 'everyday-value', 'bold-deals', 'clean-minimal', 'spice-bazaar'];
const PAGES = ['/', '/search?q=rice', '/collections/rice', '/products/r1', '/cart', '/saved', '/stores', '/account/sign-in', '/departments'];

const product = { sku: 'r1', name: 'Sona Masoori Rice', brand: 'Royal', size: '10 lb', price: 20, memberPrice: 18,
    stockLevel: 'IN', zoneCode: '4', imageUrl: null, deal: { title: '2 for $36' } };

function catalogFor(template) {
    return {
        site: async (slug) => ({ slug, name: 'Acme Foods', companyId: 'c', defaultStoreId: 's', storeIds: ['s'] }),
        look: async () => ({ template }),
        search: async () => [product],
        categories: async () => [{ id: 'cat-1', parentId: null, name: 'Rice & Grains', slug: 'rice' }],
        collection: async () => ({ items: [product], page: 0, size: 24, total: 1, hasNext: false }),
        product: async (slug, storeId, sku) => (sku === 'r1' ? product : null),
        cart: async () => ({ lines: [], subtotal: 0, total: 0 }),
        stores: async () => [{ id: 's', name: 'Acme Fremont', address: '1 Main St', city: 'Fremont' }],
    };
}

async function axeViolations(html) {
    const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true });
    dom.window.eval(AXE);
    const result = await dom.window.axe.run(dom.window.document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
        rules: { 'color-contrast': { enabled: false } },
    });
    dom.window.close();
    return result.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
}

for (const template of TEMPLATES) {
    test(`a11y: ${template} pages pass axe WCAG 2.1 AA`, async () => {
        const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true' }), catalogFor(template));
        const problems = [];
        for (const url of PAGES) {
            const r = await app.inject({ url, headers: { host: 'acme.shop.countera.ai' } });
            assert.equal(r.statusCode, 200, `${template} ${url} → ${r.statusCode}`);
            for (const v of await axeViolations(r.body)) problems.push(`${url}: ${v}`);
        }
        assert.deepEqual(problems, [], `${template}:\n${problems.join('\n')}`);
    });
}
