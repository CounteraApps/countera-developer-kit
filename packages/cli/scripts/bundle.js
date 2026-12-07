// npm pack/publish: put the store renderer and the five starter themes inside the CLI package.
import { cpSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const pkg = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
for (const d of ['renderer', 'themes']) rmSync(path.join(pkg, d), { recursive: true, force: true });
cpSync(path.join(pkg, '../renderer/src'), path.join(pkg, 'renderer/src'), { recursive: true });
for (const t of ['fresh-market', 'everyday-value', 'spice-bazaar', 'clean-minimal', 'bold-deals'])
    cpSync(path.join(pkg, '../../themes', t), path.join(pkg, 'themes', t), { recursive: true });
console.log('bundled renderer + starter themes');
