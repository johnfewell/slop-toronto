// tools/tile-pack.mjs — writes one tile file (format and reader: js/tile-codec.js). Used by tools/build-tiles.mjs.
// Lossless like tools/geo-pack.mjs: every number is stored as an integer count of its own decimals (the fewest at which
// the reader's division gives back the same double), and the columns take the transform that deflates smallest.
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { decimals, packInts } from './geo-pack.mjs';

const isNumArr = (a) => Array.isArray(a) && a.every((x) => typeof x === 'number');
const isNumArrArr = (a) => Array.isArray(a) && a.every(isNumArr);

/**
 * Rows (arrays) -> the schema that holds all of them: { fields: [{ k, d }], varLen }. A field is `n`, `s`, `a`, `aa`
 * when every row has it as that, else `j` (JSON text). `d`: decimals of a number field's values, or of an array
 * field's numbers (-1: no count of decimals fits, stored as doubles).
 */
export function inferFields(rows) {
  const width = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const varLen = rows.some((r) => r.length !== width);
  const fields = [];
  for (let j = 0; j < width; j++) {
    const vals = [];
    for (const r of rows) if (j < r.length) vals.push(r[j]);
    const all = (f) => vals.every(f);
    let k = 'j';
    if (all((v) => typeof v === 'number')) k = 'n';
    else if (all((v) => typeof v === 'string')) k = 's';
    else if (all(isNumArr)) k = 'a';
    else if (all(isNumArrArr)) k = 'aa';
    const f = { k };
    if (k === 'n') f.d = decimals(vals);
    else if (k === 'a') f.d = decimals(vals.flat());
    else if (k === 'aa') f.d = decimals(vals.flat(2));
    fields.push(f);
  }
  return { fields, varLen };
}

const varint = (n) => {
  const out = [];
  while (n >= 128) { out.push((n % 128) | 128); n = Math.floor(n / 128); }
  out.push(n);
  return out;
};
const WIDTH_CODE = { 1: 0, 2: 1, 4: 2, 8: 3 };
const SPLIT_CODE = { 1: 0, 2: 1, 3: 2, 4: 3 };

/** A column of numbers -> { head: bytes of its table entry, bytes } */
function column(values, d, runs) {
  const n = values.length;
  const head = varint(n);
  if (!n) return { head: [...head, 0], bytes: Buffer.alloc(0) };
  if (d < 0) {
    return { head: [...head, WIDTH_CODE[8]], bytes: Buffer.from(Float64Array.from(values).buffer) };
  }
  const p = 10 ** d;
  const ints = d ? values.map((v) => Math.round(v * p)) : values;
  const best = packInts(ints, runs || [[0, n]]);
  if (!best) throw new Error('tile-pack: a column that fits no width');
  const flags = WIDTH_CODE[best.w] | ((best.zz ? 1 : 0) << 2) | (best.delta << 3) | (SPLIT_CODE[best.split] << 6);
  if (best.med) throw new Error('tile-pack: raster columns are not tile data');
  return { head: [...head, flags], bytes: best.bytes };
}

const runsFromLens = (lens) => {
  const runs = [];
  for (let a = 0, s = 0; a < lens.length; s += lens[a++]) runs.push([s, s + lens[a]]);
  return runs;
};

/**
 * One file: `layers` [{ name, schema: { fields, varLen }, idx: [row positions, ascending], rows }] -> the gzip'd bytes.
 * The layers go in the order given: js/tile-codec.js `decodeTile` reads them in the order the index lists them.
 */
export function packTile(layers) {
  const head = [], payload = [], strings = [];
  const put = (c) => { head.push(...c.head); payload.push(c.bytes); };
  for (const { schema, idx, rows } of layers) {
    put(column(idx, 0));
    if (schema.varLen) put(column(rows.map((r) => r.length), 0));
    schema.fields.forEach((f, j) => {
      if (f.k === 'n') put(column(rows.map((r) => (j < r.length ? r[j] : 0)), f.d));
      else if (f.k === 's' || f.k === 'j') {
        const dict = [], seen = new Map(), ids = [];
        for (const r of rows) {
          const v = j < r.length ? (f.k === 's' ? r[j] : JSON.stringify(r[j])) : '';
          let id = seen.get(v);
          if (id === undefined) { id = dict.length; seen.set(v, id); dict.push(v); }
          ids.push(id);
        }
        strings.push(dict);
        put(column(ids, 0));
      } else if (f.k === 'a') {
        const arrs = rows.map((r) => (j < r.length ? r[j] : []));
        const lens = arrs.map((a) => a.length);
        put(column(lens, 0));
        put(column(arrs.flat(), f.d, runsFromLens(lens)));
      } else {
        const arrs = rows.map((r) => (j < r.length ? r[j] : []));
        const outer = arrs.map((a) => a.length), inner = arrs.flat().map((a) => a.length);
        put(column(outer, 0));
        put(column(inner, 0));
        put(column(arrs.flat(2), f.d, runsFromLens(inner)));
      }
    });
  }
  const table = Buffer.from(head);
  const json = Buffer.from(strings.length ? JSON.stringify(strings) : '');
  const top = Buffer.alloc(12);
  top.write('TTL1', 0, 'ascii');
  top.writeUInt32LE(table.length, 4);
  top.writeUInt32LE(json.length, 8);
  const pad = Buffer.alloc((8 - ((12 + table.length + json.length) % 8)) % 8);
  return zlib.gzipSync(Buffer.concat([top, table, json, pad, ...payload]), { level: 9 });
}

/** A short content hash for a file's name: the files are cached for good, so a changed file must change its URL */
export const hashOf = (buf) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 10);
