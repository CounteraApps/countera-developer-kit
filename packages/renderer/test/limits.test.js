import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, cpSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadTheme } from '../src/theme.js';

const THEMES = new URL('../../../themes', import.meta.url).pathname;

test('a template that tries to allocate without bound is stopped', async () => {
    const dir = path.join(mkdtempSync(path.join(tmpdir(), 'lim-')), 'fresh-market');
    cpSync(path.join(THEMES, 'fresh-market'), dir, { recursive: true });
    mkdirSync(path.join(dir, 'snippets'), { recursive: true });
    writeFileSync(path.join(dir, 'snippets', 'bomb.liquid'), "{% assign s = 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' %}{% for i in (1..40) %}{% assign s = s | append: s %}{% endfor %}{{ s.size }}");
    const theme = await loadTheme(dir);
    await assert.rejects(() => theme.engine.renderFile('bomb', {}), /limit/i);
});
