import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { buildSchema, parse, validate } from 'graphql';
import * as catalog from '../src/catalog.js';

// Every query the renderer sends must be valid against the gateway's real schema. Catches a field
// renamed or removed on either side before it reaches DEV (this is how `deal.label` slipped in).
const schemaDir = new URL('../../../../services/graphql-gateway/src/main/resources/schema/', import.meta.url).pathname;

// (only inside the Countera monorepo — the public developer kit has no gateway source)
test('renderer queries match the gateway schema', { skip: !existsSync(schemaDir) && 'gateway schema not in this checkout' }, () => {
    const sdl = readdirSync(schemaDir).filter((f) => f.endsWith('.graphqls')).sort()
        .map((f) => readFileSync(path.join(schemaDir, f), 'utf8')).join('\n');
    const schema = buildSchema(sdl, { assumeValidSDL: true });
    const queries = Object.entries(catalog.QUERIES);
    assert.ok(queries.length >= 5, 'catalog exports its queries');
    for (const [name, q] of queries) {
        const errors = validate(schema, parse(q));
        assert.deepEqual(errors.map((e) => e.message), [], `${name} is invalid`);
    }
});
