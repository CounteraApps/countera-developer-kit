// Minimal ZIP (PKWARE) reader/writer on node:zlib — enough for theme packages (R5/R7): stored or deflated files, no
// encryption, no zip64. Reading is defensive: path traversal, absolute paths, too many files, too many bytes and
// suspicious compression ratios are refused before anything is written.
import { deflateRawSync, inflateRawSync, crc32 as zcrc } from 'node:zlib';
import { readdir, readFile, stat, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const crc = typeof zcrc === 'function' ? zcrc : (buf) => {           // node < 20.15 has no zlib.crc32
    let c, table = crc.t;
    if (!table) { table = crc.t = new Int32Array(256); for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; table[n] = c; } }
    c = -1; for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
};

async function walk(dir, base = '') {
    const out = [];
    for (const e of await readdir(path.join(dir, base), { withFileTypes: true })) {
        if (e.name.startsWith('.') || e.name === 'node_modules') continue;
        const rel = base ? `${base}/${e.name}` : e.name;
        if (e.isDirectory()) out.push(...await walk(dir, rel));
        else if (e.isFile()) out.push(rel);
    }
    return out.sort();
}

/** Zip a folder (paths relative to it, forward slashes). */
export async function zipDir(dir) {
    const locals = [], centrals = [];
    let offset = 0;
    for (const rel of await walk(dir)) {
        const data = await readFile(path.join(dir, rel));
        const comp = deflateRawSync(data, { level: 9 });
        const name = Buffer.from(rel, 'utf8');
        const sum = crc(data);
        const lh = Buffer.alloc(30);
        lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(8, 8);
        lh.writeUInt32LE(0, 10); lh.writeUInt32LE(sum, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22);
        lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
        const ch = Buffer.alloc(46);
        ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(8, 10);
        ch.writeUInt32LE(0, 12); ch.writeUInt32LE(sum, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24);
        ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(offset, 42);
        locals.push(lh, name, comp);
        centrals.push(ch, name);
        offset += lh.length + name.length + comp.length;
    }
    const cd = Buffer.concat(centrals);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(centrals.length / 2, 8); end.writeUInt16LE(centrals.length / 2, 10);
    end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, cd, end]);
}

/** Entries of a zip: [{name, data}] — refuses anything unsafe. */
export function unzip(buf, { maxFiles = 600, maxBytes = 25 * 1024 * 1024, maxRatio = 200 } = {}) {
    if (!Buffer.isBuffer(buf) || buf.length < 22) throw new Error('Not a zip file');
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('Not a zip file');
    const count = buf.readUInt16LE(eocd + 10);
    if (count > maxFiles) throw new Error(`Too many files (${count} > ${maxFiles})`);
    let p = buf.readUInt32LE(eocd + 16);
    const out = [];
    let total = 0;
    for (let n = 0; n < count; n++) {
        if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Broken zip directory');
        const flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10);
        const csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
        const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
        const local = buf.readUInt32LE(p + 42);
        const name = buf.subarray(p + 46, p + 46 + nlen).toString('utf8');
        p += 46 + nlen + xlen + clen;
        if (flags & 1) throw new Error(`${name}: encrypted files are not allowed`);
        if (name.endsWith('/')) continue;                                   // folder entry
        const clean = path.posix.normalize(name);
        if (clean.startsWith('../') || clean.startsWith('/') || clean.includes('\\') || /^[a-zA-Z]:/.test(clean) || clean === '..') throw new Error(`${name}: unsafe path`);
        if (usize > maxBytes || (csize > 0 && usize / csize > maxRatio)) throw new Error(`${name}: too large`);
        total += usize;
        if (total > maxBytes) throw new Error('Package is too large');
        if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error('Broken zip entry');
        const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        const raw = buf.subarray(start, start + csize);
        let data;
        if (method === 0) data = Buffer.from(raw);
        else if (method === 8) data = inflateRawSync(raw, { maxOutputLength: usize + 1 });
        else throw new Error(`${name}: compression method ${method} is not supported`);
        if (data.length !== usize) throw new Error(`${name}: size mismatch`);
        out.push({ name: clean, data });
    }
    return out;
}

/** Write unzipped entries under dir (paths already checked by unzip). */
export async function extract(entries, dir) {
    for (const e of entries) {
        const target = path.join(dir, e.name);
        if (!target.startsWith(path.resolve(dir) + path.sep)) throw new Error(`${e.name}: unsafe path`);
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, e.data);
    }
}

// CLI: node src/zip.js <theme dir> <out.zip>
if (import.meta.url === `file://${process.argv[1]}`) {
    const [dir, out] = process.argv.slice(2);
    if (!dir || !out) { console.error('usage: node src/zip.js <theme dir> <out.zip>'); process.exit(2); }
    const buf = await zipDir(dir);
    await writeFile(out, buf);
    console.log(`${out}  ${(await stat(out)).size} bytes`);
}
