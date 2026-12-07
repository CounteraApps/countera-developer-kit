import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { contrast, brandInks } from '../src/contrast.js';

const AA = 4.5;

test('theme text colours meet WCAG AA on their backgrounds', () => {
    const t = JSON.parse(readFileSync(new URL('../../../themes/fresh-market/theme.json', import.meta.url))).settings;
    const { onBrand, brandText } = brandInks(t.brandColor, t.ground);
    const pairs = [
        ['body ink on ground', '#1D1B17', t.ground], ['body ink on white', '#1D1B17', '#FFFFFF'],
        ['muted note on ground', '#6B6355', t.ground], ['muted note on white', '#6B6355', '#FFFFFF'],
        ['button text on brand', onBrand, t.brandColor], ['brand links on white', brandText, '#FFFFFF'],
        ['brand links on ground', brandText, t.ground], ['badge ink on accent', '#1D1B17', t.accentColor],
        ['remove link on white', '#8E2D2D', '#FFFFFF'], ['footer text', '#E8E2D6', '#1D1B17'],
    ];
    for (const [name, fg, bg] of pairs) assert.ok(contrast(fg, bg) >= AA, `${name}: ${contrast(fg, bg).toFixed(2)}:1`);
});

test('a light merchant brand colour gets dark button text and a darker link tone', () => {
    const light = brandInks('#F7E36B');
    assert.equal(light.onBrand, '#1D1B17');
    assert.ok(contrast(light.onBrand, '#F7E36B') >= AA);
    assert.ok(contrast(light.brandText, '#FFFFFF') >= AA && contrast(light.brandText, '#FAF7F0') >= AA);
    const dark = brandInks('#1F6B45');
    assert.equal(dark.onBrand, '#ffffff');
    assert.equal(dark.brandText, '#1F6B45');
    assert.deepEqual(brandInks('not-a-colour'), { onBrand: '#ffffff', brandText: '#1D1B17' });
});
