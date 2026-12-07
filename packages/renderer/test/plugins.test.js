import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadPlugins, resolvePlugins } from '../src/plugins.js';

async function dir(manifests) {
    const d = await mkdtemp(path.join(tmpdir(), 'plugins-'));
    for (const m of manifests) {
        await mkdir(path.join(d, m.id));
        await writeFile(path.join(d, m.id, 'plugin.json'), JSON.stringify(m));
    }
    return d;
}
const base = (id, loader) => ({ id, consent: 'analytics', settings: [], origins: { script: ['https://cdn.example.com'] }, loader: { src: 'https://cdn.example.com/x.js', init: 'none', ...loader } });

test('F17: plugin scripts must be hash-pinned or explain why not', async () => {
    const d = await dir([
        base('pinned', { integrity: 'sha384-abcDEF123+/=' }),
        base('evergreen', { evergreen: 'vendor tag' }),
        base('bare', {}),
        base('bad-hash', { integrity: 'md5-xyz' }),
    ]);
    const m = await loadPlugins(d);
    assert.deepEqual(Object.keys(m).sort(), ['evergreen', 'pinned']);
    const out = resolvePlugins(m, [{ pluginId: 'pinned', settings: {} }, { pluginId: 'evergreen', settings: {} }]);
    assert.equal(out.plugins.find((p) => p.id === 'pinned').integrity, 'sha384-abcDEF123+/=');
    assert.equal(out.plugins.find((p) => p.id === 'evergreen').integrity, undefined);
});

test('F17: the shipped plugins all still load', async () => {
    const m = await loadPlugins(new URL('../../../plugins', import.meta.url).pathname);
    assert.deepEqual(Object.keys(m).sort(), ['crisp', 'ga4', 'gtm', 'meta-pixel', 'plausible', 'tawkto', 'tidio', 'whatsapp']);
});
