// js/tile-codec.js — reads one tile file (data/tiles/<map>/, written by tools/build-tiles.mjs through tools/tile-pack.mjs)
// and puts the tiles' rows back into the layers they were cut from. Runs in the page, in a worker and under node (the
// round-trip test), so it imports nothing but the integer-column readers of js/geodata-loader.js.
//
// A tile file holds, for each layer the index lists for that kind of file, the rows of the layer whose centre lies in the
// tile: `idx` (the row's position in the whole layer, so the layers are put back in their original order: the builders and
// the sidewalks' block numbers read rows by position; a layer marked `ordered: false` in the index has no order that anything
// reads (the street trees: each tree's look comes from where it stands), is sorted by place inside the tile, and comes back in tile order) and one column group per field of the row (the layer's schema, in
// the index: tools/tile-pack.mjs `inferFields`).
//   file (gzip, or inflated by a server that sent it with a Content-Encoding)
//   bytes 0-3 'TTL1', 4-7 u32 LE B (the column table's length), 8-11 u32 LE S (the strings' JSON length),
//   then B bytes of column table, S bytes of JSON ([[strings of field 1], ...] for the 's' and 'j' fields, in order),
//   zero padding to a multiple of 8, then the columns' bytes back to back.
//   Column table: per column a varint n (its values) and one flags byte: bits 0-1 width code (1, 2, 4, 8 bytes; 8 is raw
//   doubles), bit 2 zigzag, bits 3-5 delta (0-4), bits 6-7 split code (1, 2, 3, 4 fields): the same transforms as
//   js/geodata-loader.js (its `readInts` and `natural` undo them).
// Field kinds (the schema's `k`): n a number (`d` decimals: stored as integers, divided back), s a string (one column of
// indexes into the file's list of strings), j anything else (the JSON text, as a string), a an array of numbers (a column
// of lengths, then the values back to back), aa an array of arrays of numbers (outer lengths, inner lengths, values).
import { readInts, natural } from './geodata-loader.js';

const MAGIC = 0x314c5454; // 'TTL1' little-endian
const WIDTH = [1, 2, 4, 8];
const SPLIT = [1, 2, 3, 4];

/** One column of the table -> its values in natural order, as a Float64Array (decimals not yet divided back) */
function readColumn(st, runs) {
  const { hdr, u8 } = st;
  let n = 0, shift = 0, b;
  do { b = hdr[st.hp++]; n += (b & 127) * 2 ** shift; shift += 7; } while (b & 128);
  const f = hdr[st.hp++];
  const w = WIDTH[f & 3];
  const c = { n, w, off: 0, zz: (f >> 2) & 1 };
  const ints = n ? readInts(u8, st.pp, c) : new Float64Array(0);
  st.pp += n * w;
  if (!n) return ints;
  return natural(ints, { w, split: SPLIT[(f >> 6) & 3], delta: (f >> 3) & 7 }, runs || [[0, n]]);
}

/** Lengths -> [start, end) of each array in the values that follow */
function runsOf(lens) {
  const runs = new Array(lens.length);
  for (let a = 0, s = 0; a < lens.length; s += lens[a++]) runs[a] = [s, s + lens[a]];
  return runs;
}

const scaled = (vals, d) => {
  if (d <= 0) return vals;
  const p = 10 ** d, out = new Float64Array(vals.length);
  for (let i = 0; i < vals.length; i++) out[i] = vals[i] / p;
  return out;
};

/**
 * The file's bytes (inflated) -> { [layer name]: { idx, rows } } for the layers listed, in the order the file holds them.
 * `layers`: [{ name, fields: [{ k, d }], varLen }] from the index.
 */
export function decodeTile(buffer, layers) {
  const u8 = new Uint8Array(buffer);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (dv.getUint32(0, true) !== MAGIC) throw new Error('tile: not a TTL1 file');
  const B = dv.getUint32(4, true), S = dv.getUint32(8, true);
  const strings = S ? JSON.parse(new TextDecoder().decode(u8.subarray(12 + B, 12 + B + S))) : [];
  const st = { u8, hdr: u8.subarray(12, 12 + B), hp: 0, pp: Math.ceil((12 + B + S) / 8) * 8 };
  let si = 0;
  const out = {};
  for (const layer of layers) {
    const idx = readColumn(st);
    const count = idx.length;
    const rowLen = layer.varLen ? readColumn(st) : null;
    const cols = [];
    for (const f of layer.fields) {
      if (f.k === 'n') {
        const v = scaled(readColumn(st), f.d);
        cols.push((i) => v[i]);
      } else if (f.k === 's' || f.k === 'j') {
        const ids = readColumn(st), dict = strings[si++];
        if (f.k === 's') cols.push((i) => dict[ids[i]]);
        else cols.push((i) => JSON.parse(dict[ids[i]]));
      } else if (f.k === 'a') {
        const lens = readColumn(st), runs = runsOf(lens);
        const v = scaled(readColumn(st, runs), f.d);
        cols.push((i) => Array.from(v.subarray(runs[i][0], runs[i][1])));
      } else if (f.k === 'aa') {
        const outer = readColumn(st), inner = readColumn(st);
        const innerRuns = runsOf(inner), v = scaled(readColumn(st, innerRuns), f.d);
        const starts = new Int32Array(count + 1);
        for (let i = 0; i < count; i++) starts[i + 1] = starts[i] + outer[i];
        cols.push((i) => {
          const row = new Array(outer[i]);
          for (let j = 0; j < row.length; j++) { const r = innerRuns[starts[i] + j]; row[j] = Array.from(v.subarray(r[0], r[1])); }
          return row;
        });
      } else throw new Error(`tile: unknown field kind ${f.k}`);
    }
    const rows = new Array(count);
    for (let i = 0; i < count; i++) {
      const row = new Array(cols.length);
      for (let j = 0; j < cols.length; j++) row[j] = cols[j](i);
      if (rowLen) row.length = rowLen[i];
      rows[i] = row;
    }
    out[layer.name] = { idx, rows };
  }
  return out;
}

/** The file as fetched (gzip, or already inflated) -> the inflated bytes */
export async function inflate(buffer) {
  const u8 = new Uint8Array(buffer);
  if (u8[0] !== 0x1f || u8[1] !== 0x8b) return u8;
  return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}

/**
 * The layers back together: `index.layers` (what was cut: { name: 'GEO.buildings', rows, stride, top: 'GEO', key: 'buildings' }),
 * `index.keys` (each top-level layer's keys in their original order), `far` (the layers with the cut keys left out, as
 * decoded from the far file) and `parts` ({ [layer name]: [{ idx, rows }, ...] }, one entry per tile that holds rows of it).
 */
export function assemble(index, far, parts) {
  const cut = {};
  for (const L of index.layers) {
    const stride = L.stride || 0;
    const rows = new Array(L.rows);
    let got = 0;
    for (const { idx, rows: r } of parts[L.name] || []) {
      // (an unordered layer, `ordered: false`, comes back in tile order: its parts are given in the index's tile order)
      if (L.ordered === false) for (let i = 0; i < r.length; i++) rows[got + i] = r[i];
      else for (let i = 0; i < idx.length; i++) rows[idx[i]] = r[i];
      got += idx.length;
    }
    if (got !== L.rows) throw new Error(`tiles: ${L.name} has ${got} of its ${L.rows} rows`);
    if (stride) {
      const flat = new Array(L.rows * stride);
      for (let i = 0; i < L.rows; i++) { const r = rows[i]; for (let j = 0; j < stride; j++) flat[i * stride + j] = r[j]; }
      cut[L.name] = flat;
    } else cut[L.name] = rows;
  }
  const out = {};
  for (const [top, keys] of Object.entries(index.keys)) {
    const layer = {};
    for (const key of keys) layer[key] = cut[`${top}.${key}`] ?? far[top][key];
    out[top] = layer;
  }
  return out;
}
