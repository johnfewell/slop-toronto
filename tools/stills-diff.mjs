#!/usr/bin/env node
// tools/stills-diff.mjs — how many pixels differ between two folders of same-camera stills.
//   node tools/stills-diff.mjs <folder A> <folder B> [--tag-a <prefix>] [--tag-b <prefix>] [--threshold <0-255>] [--write <folder>]
// For every .png in A, the .png of the same name (after the tags are taken off) in B: the share of pixels where any colour
// channel differs by more than the threshold (default 8, past the slow flicker of the sky and the moving cars and people),
// the share of channel values that differ at all, and the largest channel difference. `--write` saves a picture of the
// differing pixels (red on the dimmed still) next to each pair. Reads 8-bit RGB and RGBA PNGs, no dependencies.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

export function readPng(file) {
  const b = fs.readFileSync(file);
  if (b.readUInt32BE(0) !== 0x89504e47) throw new Error(`${file}: not a PNG`);
  let pos = 8, width = 0, height = 0, depth = 0, color = 0, interlace = 0;
  const data = [];
  while (pos < b.length) {
    const len = b.readUInt32BE(pos), type = b.toString('ascii', pos + 4, pos + 8);
    const body = b.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') { width = body.readUInt32BE(0); height = body.readUInt32BE(4); depth = body[8]; color = body[9]; interlace = body[12]; }
    else if (type === 'IDAT') data.push(body);
    pos += 12 + len;
  }
  if (depth !== 8 || interlace || (color !== 2 && color !== 6)) throw new Error(`${file}: only 8-bit RGB/RGBA, not interlaced`);
  const bpp = color === 6 ? 4 : 3, stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(data));
  const out = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[y * stride + x - bpp] : 0, up = y ? out[(y - 1) * stride + x] : 0, c = x >= bpp && y ? out[(y - 1) * stride + x - bpp] : 0;
      let v = row[x];
      if (f === 1) v += a; else if (f === 2) v += up; else if (f === 3) v += (a + up) >> 1;
      else if (f === 4) { const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
      out[y * stride + x] = v & 255;
    }
  }
  return { width, height, bpp, pixels: out };
}

function crc32(buf) {
  let c, crc = ~0;
  for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 255; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; }
  return ~crc >>> 0;
}
export function writePng(file, width, height, rgb) {
  const stride = width * 3, raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) rgb.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  const chunk = (type, body) => {
    const t = Buffer.concat([Buffer.from(type, 'ascii'), body]);
    const out = Buffer.alloc(body.length + 12);
    out.writeUInt32BE(body.length, 0); t.copy(out, 4); out.writeUInt32BE(crc32(t), body.length + 8);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

export function compare(a, b, threshold = 8) {
  if (a.width !== b.width || a.height !== b.height) return { error: `sizes differ: ${a.width}x${a.height} against ${b.width}x${b.height}` };
  const n = a.width * a.height;
  let over = 0, values = 0, max = 0;
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    let worst = 0;
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(a.pixels[i * a.bpp + c] - b.pixels[i * b.bpp + c]);
      if (d) values++;
      if (d > worst) worst = d;
    }
    if (worst > max) max = worst;
    if (worst > threshold) { over++; mask[i] = 1; }
  }
  return { pixels: n, over, overPct: (100 * over) / n, valuesPct: (100 * values) / (n * 3), max, mask };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const opt = (name, dflt) => { const i = args.indexOf(`--${name}`); if (i < 0) return dflt; const v = args[i + 1]; args.splice(i, 2); return v; };
  const tagA = opt('tag-a', ''), tagB = opt('tag-b', ''), threshold = Number(opt('threshold', 8)), write = opt('write', null);
  const [dirA, dirB] = args;
  if (!dirA || !dirB) { console.error('usage: node tools/stills-diff.mjs <folder A> <folder B> [--tag-a p] [--tag-b p] [--threshold n] [--write dir]'); process.exit(2); }
  if (write) fs.mkdirSync(write, { recursive: true });
  for (const f of fs.readdirSync(dirA).filter((n) => n.startsWith(tagA) && n.endsWith('.png')).sort()) {
    const name = f.slice(tagA.length), other = path.join(dirB, tagB + name);
    if (!fs.existsSync(other)) { console.log(`${name}: no match in B`); continue; }
    const A = readPng(path.join(dirA, f)), B = readPng(other);
    const r = compare(A, B, threshold);
    if (r.error) { console.log(`${name}: ${r.error}`); continue; }
    console.log(`${name.padEnd(28)} ${r.over} of ${r.pixels} pixels differ by more than ${threshold} (${r.overPct.toFixed(3)}%), ${r.valuesPct.toFixed(3)}% of channel values differ at all, largest ${r.max}`);
    if (write) {
      const out = Buffer.alloc(A.width * A.height * 3);
      for (let i = 0; i < A.width * A.height; i++) {
        for (let c = 0; c < 3; c++) out[i * 3 + c] = r.mask[i] ? (c === 0 ? 255 : 0) : A.pixels[i * A.bpp + c] >> 2;
      }
      writePng(path.join(write, `diff-${name}`), A.width, A.height, out);
    }
  }
}
