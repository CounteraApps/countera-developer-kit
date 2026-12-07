#!/usr/bin/env node
// @countera/cli — build themes and plugins for Countera stores (R7).
//   countera theme init <dir> [--from fresh-market]   start from a starter theme
//   countera theme check <dir>                          the same check uploads go through + WCAG 2.1 AA (file:line problems)
//   countera theme dev <dir> [--port 9292]              preview against a dev store with sample data
//   countera theme package <dir> [out.zip]              zip it for upload
//   countera theme push <dir|zip> --url <admin url>     upload to your store (needs COUNTERA_TOKEN)
//   countera plugin init <dir> --id <id>                a plugin.json to start from
//   countera plugin check <dir>                         manifest rules (consent, origins, settings, loader)
//   countera plugin package <dir> [out.zip]
import { cp, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkPlugin } from '../src/plugin-check.js';

// the preview server's per-request logs are noise in a CLI (LOG_LEVEL=info brings them back)
process.env.LOG_LEVEL ??= 'warn';
const here = path.dirname(fileURLToPath(import.meta.url));
// Installed from npm the renderer and the starter themes ship inside this package; in the repository they are siblings.
const RENDERER = existsSync(path.resolve(here, '../renderer/src/server.js')) ? path.resolve(here, '../renderer/src') : path.resolve(here, '../../renderer/src');
const THEMES = existsSync(path.resolve(here, '../themes/fresh-market/theme.json')) ? path.resolve(here, '../themes') : path.resolve(here, '../../../themes');
const STARTERS = ['fresh-market', 'everyday-value', 'spice-bazaar', 'clean-minimal', 'bold-deals'];

function arg(name, fallback = null) {
    const i = process.argv.indexOf(`--${name}`);
    return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const fail = (msg) => { console.error(msg); process.exit(1); };
const printProblems = (problems) => { for (const p of problems) console.log(`${p.file}:${p.line}  ${p.message}`); };

async function themeInit(dir) {
    const from = arg('from', 'fresh-market');
    if (!STARTERS.includes(from)) fail(`--from must be one of ${STARTERS.join(', ')}`);
    if (existsSync(dir)) fail(`${dir} already exists`);
    await cp(path.join(THEMES, from), dir, { recursive: true });
    const name = path.basename(path.resolve(dir)).toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+/, '').slice(0, 41) || 'my-theme';
    const m = JSON.parse(await readFile(path.join(dir, 'theme.json'), 'utf8'));
    await writeFile(path.join(dir, 'theme.json'), JSON.stringify({ ...m, name, displayName: name, version: '1.0.0' }, null, 2) + '\n');
    console.log(`Created ${dir} from ${from}. Next: countera theme dev ${dir}`);
}

async function themeCheck(dir) {
    const { validateTheme } = await import(pathToFileURL(path.join(RENDERER, 'validate.js')).href);
    const r = await validateTheme(path.resolve(dir));
    // Accessibility (WCAG 2.1 AA via axe) only once the theme itself is valid enough to render.
    const problems = r.ok ? await (await import('../src/theme-a11y.js')).checkThemeA11y(dir) : r.problems;
    printProblems(problems);
    console.log(problems.length === 0 ? 'Theme OK (including accessibility)' : `${problems.length} problem(s)`);
    return problems.length === 0;
}

async function themePackage(dir, out) {
    if (!(await themeCheck(dir))) fail('Fix the problems above first.');
    const { zipDir } = await import(pathToFileURL(path.join(RENDERER, 'zip.js')).href);
    const m = JSON.parse(await readFile(path.join(dir, 'theme.json'), 'utf8'));
    const target = out || `${m.name}-${m.version}.zip`;
    await writeFile(target, await zipDir(path.resolve(dir)));
    console.log(`${target}  ${(await stat(target)).size} bytes`);
    return target;
}

async function themeDev(dir) {
    if (!(await themeCheck(dir))) console.log('(previewing anyway — fix the problems before uploading)');
    const { buildServer } = await import(pathToFileURL(path.join(RENDERER, 'server.js')).href);
    const { loadConfig } = await import(pathToFileURL(path.join(RENDERER, 'config.js')).href);
    const { sampleCatalog } = await import('../src/sample-catalog.js');
    const port = Number(arg('port', '9292'));
    const config = loadConfig({ STOREFRONT_ENABLED: 'true', STOREFRONT_THEME_DIR: path.resolve(dir), STOREFRONT_ALLOW_QUERY_STORE: 'true',
        STOREFRONT_METRICS_PORT: '0', STOREFRONT_COOKIE_SECRET: 'local-dev-only-'.padEnd(40, 'x'), STOREFRONT_PORT: String(port) });
    const app = await buildServer(config, sampleCatalog());
    await app.listen({ port, host: '127.0.0.1' });
    console.log(`Dev store: http://localhost:${port}/?store=dev   (sample data; Ctrl+C to stop; restart to pick up changes)`);
}

async function themePush(target) {
    const url = (arg('url') || process.env.COUNTERA_URL || '').replace(/\/+$/, '');
    const token = process.env.COUNTERA_TOKEN;
    if (!/^https:\/\//.test(url)) fail('--url https://<your admin> is required (or COUNTERA_URL)');
    if (!token) fail('Set COUNTERA_TOKEN to an admin access token with storefront:publish');
    const zipPath = target.endsWith('.zip') ? target : await themePackage(target);
    const zip = await readFile(zipPath);
    const res = await fetch(`${url}/graphql`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ query: 'mutation Up($z: String!) { uploadStorefrontTheme(zipBase64: $z) }', variables: { z: zip.toString('base64') } }) });
    const body = await res.json().catch(() => ({}));
    if (body.errors?.length) fail(body.errors.map((e) => e.message).join('\n'));
    const r = body.data?.uploadStorefrontTheme || {};
    if (r.error) { printProblems(r.problems || []); fail(r.error); }
    console.log(`Uploaded ${r.name} ${r.version} — waiting for Countera review (Online Store → Themes).`);
}

async function pluginInit(dir) {
    const id = arg('id');
    if (!id || !/^[a-z0-9][a-z0-9-]{1,40}$/.test(id)) fail('--id <lowercase-id> is required');
    await mkdir(dir, { recursive: true });
    const manifest = { id, name: id, version: '1.0.0', apiVersion: '2027-01', type: 'pixel', consent: 'analytics',
        origins: { script: ['https://cdn.example.com'], connect: ['https://collect.example.com'] },
        settings: [{ key: 'accountId', label: 'Account ID', pattern: '^[A-Z0-9-]{4,20}$', example: 'ACME-1234' }],
        loader: { src: 'https://cdn.example.com/tag.js?id={accountId}', integrity: 'sha384-REPLACE_WITH_THE_FILE_HASH', init: 'none' } };
    await writeFile(path.join(dir, 'plugin.json'), JSON.stringify(manifest, null, 2) + '\n');
    console.log(`Created ${dir}/plugin.json. Edit it, then: countera plugin check ${dir}`);
}

async function pluginCheck(dir) {
    let m;
    try { m = JSON.parse(await readFile(path.join(dir, 'plugin.json'), 'utf8')); } catch (e) { fail(`plugin.json: ${e.message}`); }
    let blockFiles = null;
    try { blockFiles = new Set((await readdir(path.join(dir, 'blocks'))).filter((f) => f.endsWith('.liquid')).map((f) => f.slice(0, -7))); } catch { blockFiles = new Set(); }
    const { readFileSync } = await import('node:fs');
    const problems = checkPlugin(m, path.basename(path.resolve(dir)), blockFiles, (f) => existsSync(path.join(dir, f)),
        (f) => { try { return readFileSync(path.join(dir, f), 'utf8'); } catch { return ''; } });
    printProblems(problems.map((message) => ({ file: 'plugin.json', line: 1, message })));
    console.log(problems.length ? `${problems.length} problem(s)` : 'Plugin OK');
    return problems.length === 0;
}

async function pluginPackage(dir, out) {
    if (!(await pluginCheck(dir))) fail('Fix the problems above first.');
    const { zipDir } = await import(pathToFileURL(path.join(RENDERER, 'zip.js')).href);
    const m = JSON.parse(await readFile(path.join(dir, 'plugin.json'), 'utf8'));
    const target = out || `${m.id}-${m.version}.zip`;
    await writeFile(target, await zipDir(path.resolve(dir)));
    console.log(`${target}  ${(await stat(target)).size} bytes`);
}

const [kind, cmd, a1, a2] = process.argv.slice(2).filter((x, i, all) => !x.startsWith('--') && !(i > 0 && all[i - 1].startsWith('--')));
const run = {
    'theme init': () => themeInit(a1), 'theme check': async () => process.exit((await themeCheck(a1)) ? 0 : 1),
    'theme dev': () => themeDev(a1), 'theme package': () => themePackage(a1, a2), 'theme push': () => themePush(a1),
    'plugin init': () => pluginInit(a1), 'plugin check': async () => process.exit((await pluginCheck(a1)) ? 0 : 1),
    'plugin package': () => pluginPackage(a1, a2),
}[`${kind} ${cmd}`];
if (!run || !a1) {
    console.log('Usage: countera theme <init|check|dev|package|push> <dir>   ·   countera plugin <init|check|package> <dir>');
    process.exit(run ? 1 : 0);
}
await run();
