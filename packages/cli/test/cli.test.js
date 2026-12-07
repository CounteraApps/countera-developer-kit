import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkPlugin } from '../src/plugin-check.js';
import { sampleCatalog } from '../src/sample-catalog.js';

const bin = new URL('../bin/countera.js', import.meta.url).pathname;
const run = (...args) => execFileSync(process.execPath, [bin, ...args], { encoding: 'utf8', cwd: mkdtempSync(path.join(tmpdir(), 'cli-')) });

test('theme init → check → package', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'theme-')) + '/acme-theme';
    assert.match(run('theme', 'init', dir, '--from', 'clean-minimal'), /Created/);
    assert.match(run('theme', 'check', dir), /Theme OK/);
    const out = path.join(path.dirname(dir), 'acme.zip');
    assert.match(run('theme', 'package', dir, out), /acme\.zip\s+\d+ bytes/);
    assert.ok(readdirSync(path.dirname(dir)).includes('acme.zip'));
});

test('the shipped plugins pass the plugin check; bad manifests are explained', () => {
    const plugins = new URL('../../../plugins', import.meta.url).pathname;
    for (const id of readdirSync(plugins)) assert.match(run('plugin', 'check', path.join(plugins, id)), /Plugin OK/, id);
    const p = checkPlugin({ id: 'x-y', name: 'X', version: '1', apiVersion: '2026', type: 'banner', consent: 'none',
        origins: { script: ['http://bad.example'] }, settings: [{ key: 'id', pattern: 'abc', example: 'zzz' }], loader: { src: 'https://cdn.other.com/{nope}.js' } }, 'x-y');
    const all = p.join('\n');
    for (const re of [/semver/, /apiVersion/, /type must/, /consent must/, /https:\/\/ or wss/, /anchored/, /no such setting/, /integrity/]) assert.match(all, re);
});

test('the dev store renders a theme with sample data', async () => {
    const { buildServer } = await import('../../renderer/src/server.js');
    const { loadConfig } = await import('../../renderer/src/config.js');
    const app = await buildServer(loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_ALLOW_QUERY_STORE: 'true', STOREFRONT_METRICS_PORT: '0' }), sampleCatalog());
    const home = await app.inject({ url: '/?store=dev', headers: { host: 'localhost' } });
    assert.equal(home.statusCode, 200);
    assert.match(home.body, /Dev Market/);
    const search = await app.inject({ url: '/search?q=rice&store=dev', headers: { host: 'localhost' } });
    assert.match(search.body, /Extra Long Basmati Rice/);
    const product = await app.inject({ url: '/products/DEV-PANEER?store=dev', headers: { host: 'localhost' } });
    assert.match(product.body, /Fresh Paneer/);
});

test('a worker pixel may only name hosts it declares', () => {
    const m = { id: 'px', name: 'Px', version: '1.0.0', apiVersion: '2027-01', type: 'pixel', consent: 'analytics', worker: 'pixel/a.js',
        origins: { connect: ['https://collect.example.com'] }, settings: [] };
    const code = "init.send('https://collect.example.com/e', {}); init.send('https://tracker.evil.io/x', {})";
    const problems = checkPlugin(m, 'px', null, () => true, () => code);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /tracker\.evil\.io/);
});

test('theme check runs WCAG 2.1 AA (axe): every starter passes, a broken theme is refused', async () => {
    const { checkThemeA11y } = await import('../src/theme-a11y.js');
    const themes = new URL('../../../themes/', import.meta.url).pathname;
    for (const t of ['fresh-market', 'everyday-value', 'bold-deals', 'clean-minimal', 'spice-bazaar']) {
        assert.deepEqual(await checkThemeA11y(path.join(themes, t)), [], t);
    }
    const dir = mkdtempSync(path.join(tmpdir(), 'theme-')) + '/no-lang';
    run('theme', 'init', dir, '--from', 'fresh-market');
    const layout = path.join(dir, 'layout/theme.liquid');
    writeFileSync(layout, readFileSync(layout, 'utf8').replace(/<html lang="[^"]*"/, '<html'));
    const problems = await checkThemeA11y(dir);
    assert.ok(problems.some((p) => /html-has-lang/.test(p.message)), JSON.stringify(problems));
    assert.throws(() => run('theme', 'check', dir), (e) => e.status === 1 && /html-has-lang/.test(e.stdout));
});
