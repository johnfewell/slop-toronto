#!/usr/bin/env node
// tools/build-tiles.mjs — cuts a map's city data into 1 km tile files (docs/streaming-plan.md, step 3).
//   node tools/build-tiles.mjs --map eglinton|detail|city [--out data/tiles/<map>] [--check]
// Reads the map's packed city database (data/frames/eglinton/toronto-geodata.bin or data/toronto-geodata.bin: GEO, POLES,
// PARKED_CARS) and writes
//   far.<hash>.bin     everything that is not cut: the layers that need the whole map (the terrain, the road graph, the
//                      rails, the cycling network, the districts, the landmarks, the mapped poles, the props...)
//   <ix>_<iz>_<kind>.<hash>.bin   per tile and kind of file (ground, buildings, trees, near): the rows whose centre is in
//                      the tile (floor(x / 1000), floor(z / 1000) of the game's own frame), with their positions in the
//                      layer so js/tile-codec.js puts them back in the original order
//   index.json         the schema of every cut layer, the key order of every layer and every tile's files; the page reads it
//                      first (explore.html points at it by its hash)
// js/tile-loader.js fetches them all and hands the page the very objects js/geodata-loader.js gave it; the round-trip test
// (tests/tiles-roundtrip.test.mjs) checks that, row by row. `--check` rebuilds in memory and says whether the files on disk
// are what this script would write.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { decodeGeo } from '../js/geodata-loader.js';
import { packGeo } from './geo-pack.mjs';
import vm from 'node:vm';
import { blobsOf } from './geo-bin.mjs';
import { inferFields, packTile, hashOf } from './tile-pack.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const TILE = 1000;
// The two maps the page opens are in the repo (the files the page read before the tiles: the database and three scripts). The whole
// City is built in the private pipeline, node tools/frames/build-frame.mjs --frame tools/frames/city.json --out <dir>, and its
// tiles are never in git: SLOP_CITY_FRAME names that folder (default ~/.cache/slop-toronto/frames/city), the tiles go to
// SLOP_CITY_TILES (default ~/.cache/slop-toronto/tiles/city), and tools/build-site.mjs uploads them with the deploy.
const home = process.env.HOME || '';
const cityFrame = process.env.SLOP_CITY_FRAME || path.join(home, '.cache/slop-toronto/frames/city');
export const MAPS = {
  eglinton: { bin: 'data/frames/eglinton/toronto-geodata.bin', scripts: 'js/frames/eglinton', out: 'data/tiles/eglinton', page: true },
  detail: { bin: 'data/toronto-geodata.bin', scripts: 'js', out: 'data/tiles/detail', page: true },
  city: { bin: path.join(cityFrame, 'toronto-geodata.bin'), scripts: cityFrame, out: process.env.SLOP_CITY_TILES || path.join(home, '.cache/slop-toronto/tiles/city'), page: false }
};

const bboxCentre = (flat) => {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i + 1 < flat.length; i += 2) {
    const x = flat[i], z = flat[i + 1];
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  return [(x0 + x1) / 2, (z0 + z1) / 2];
};
/** A point pulled into the map's own box (a lake polygon's middle is far out in the lake: it is filed at the map's edge nearest it) */
const inFrame = ([x, z], f) => [Math.min(Math.max(x, f.x0), f.x1 - 0.001), Math.min(Math.max(z, f.z0), f.z1 - 0.001)];

/**
 * The layers that are cut, with the point that says which tile a row is in (a line or a curb island: its first point; a park, wood or water polygon: its box's middle, pulled
 * into the map's box so a row never lands in a tile outside the map. A polygon that spans tiles, a park or the lake, is cut at
 * the tile edges by step 7's script, not by this one). A layer not listed stays in the far file. A
 * layer is listed when the step that reads it by area comes: cutting a layer into 1 km files costs bytes (each file is its
 * own small gzip stream, and the rows' positions in the layer have to be kept: measured in docs/streaming-tiles.md), so a
 * layer nobody asks for by area yet stays whole. Cut now: the buildings (step 6; exactly in order: the massing and preset files
 * are keyed to their row numbers), the street trees (step 5; nothing reads their order), the curb islands, the parks, woods and
 * water and the roads (step 7; the sidewalks are keyed to the islands' row numbers). Still whole, with their steps: pois,
 * signals, decks, gores, park paths, streams, walls (steps 8, 9), props, poles, parked cars, the road graph, rails, cycling.
 */
export const CUT = [
  { name: 'GEO.buildings', kind: 'buildings', centre: (r) => [r[0], r[1]] },
  { name: 'GEO.streetTrees', kind: 'trees', stride: 4, ordered: false, centre: (r) => [r[0], r[1]] },
  { name: 'GEO.blocks', kind: 'ground', centre: (r) => [r[0][0], r[0][1]] },
  { name: 'GEO.areas', kind: 'ground', centre: (r, frame) => inFrame(bboxCentre(r[2]), frame) },
  { name: 'GEO.roads', kind: 'ground', centre: (r) => [r[6][0], r[6][1]] }
];
export const KINDS = ['ground', 'buildings', 'trees']; // ('near' comes with step 8)

const tileOf = ([x, z]) => `${Math.floor(x / TILE)},${Math.floor(z / TILE)}`;

/** { GEO, POLES, PARKED_CARS } of a map -> { index, files: Map(name -> bytes) } (the whole output, in memory) */
export function cutTiles(layers, map) {
  const keys = Object.fromEntries(Object.entries(layers).map(([top, layer]) => [top, Object.keys(layer)]));
  const index = { format: 'slop-tiles', version: 1, map, tile: TILE, layers: [], keys, kinds: KINDS, tiles: {} };
  const perTile = new Map(); // tile -> kind -> [{ layer, idx, rows }]
  const far = {};
  const frame = layers.GEO.frame.detail;
  for (const [top, layer] of Object.entries(layers)) far[top] = { ...layer };
  for (const spec of CUT) {
    const [top, key] = spec.name.split('.');
    const data = layers[top][key];
    const stride = spec.stride || 0;
    const rows = stride ? Array.from({ length: data.length / stride }, (_, i) => data.slice(i * stride, i * stride + stride)) : data;
    const schema = inferFields(rows);
    index.layers.push({ name: spec.name, top, key, kind: spec.kind, rows: rows.length, ...(stride ? { stride } : {}), ...(spec.ordered === false ? { ordered: false } : {}), ...schema });
    delete far[top][key];
    const groups = new Map();
    rows.forEach((row, i) => {
      const t = tileOf(spec.centre(row, frame));
      let g = groups.get(t);
      if (!g) groups.set(t, (g = { idx: [], rows: [] }));
      g.idx.push(i);
      g.rows.push(row);
    });
    if (spec.ordered === false) {
      // nothing reads this layer's order: sort each tile's rows by place (25 m bands of z, then x), which makes the
      // coordinates cheap, and let the tile order be the layer's order (the loader puts the tiles in index order)
      for (const g of groups.values()) {
        const at = g.rows.map((r) => spec.centre(r, frame));
        const order = g.rows.map((_, i) => i).sort((a, b) => Math.floor(at[a][1] / 25) - Math.floor(at[b][1] / 25) || at[a][0] - at[b][0] || a - b);
        g.rows = order.map((i) => g.rows[i]);
        g.idx = g.rows.map((_, i) => i);
      }
    }
    for (const [t, g] of groups) {
      if (!perTile.has(t)) perTile.set(t, {});
      const byKind = perTile.get(t);
      (byKind[spec.kind] ||= []).push({ name: spec.name, ...g });
    }
  }
  const files = new Map();
  const farFile = packGeo(far, blobsOf(layers.GEO)).file;
  const farName = `far.${hashOf(farFile)}.bin`;
  files.set(farName, farFile);
  index.far = { file: farName, bytes: farFile.length };
  const schemaOf = Object.fromEntries(index.layers.map((l) => [l.name, l]));
  const order = (t) => t.split(',').map(Number);
  for (const t of [...perTile.keys()].sort((a, b) => order(a)[0] - order(b)[0] || order(a)[1] - order(b)[1])) {
    const byKind = perTile.get(t);
    for (const kind of KINDS) {
      if (!byKind[kind]) continue;
      // every layer of the kind goes in, in the index's order (a layer with no rows here is an empty group)
      const have = new Map(byKind[kind].map((g) => [g.name, g]));
      const groups = index.layers.filter((l) => l.kind === kind).map((l) => {
        const g = have.get(l.name) || { idx: [], rows: [] };
        return { schema: schemaOf[l.name], idx: g.idx, rows: g.rows };
      });
      const bytes = packTile(groups);
      const name = `${t.replace(',', '_')}_${kind}.${hashOf(bytes)}.bin`;
      files.set(name, bytes);
      (index.tiles[t] ||= {})[kind] = [name, bytes.length];
    }
  }
  index.build = hashOf(Buffer.from(JSON.stringify({ far: index.far, tiles: index.tiles, layers: index.layers })));
  return { index, files };
}

/** The data scripts the page no longer downloads (the tile loader hands their layers over with the far file): window.CITY[key] of each */
export const FAR_SCRIPTS = { SIDEWALKS: 'toronto-sidewalks.js', TRAFFIC_DATA: 'toronto-traffic-data.js', GEO_TRANSIT: 'toronto-transit.js' };

/** A map's layers: the database's { GEO, POLES, PARKED_CARS } and the scripts above, each as the page holds it */
export function loadMap(map) {
  const bin = path.resolve(ROOT, MAPS[map].bin);
  const layers = decodeGeo(zlib.gunzipSync(fs.readFileSync(bin)));
  for (const [key, file] of Object.entries(FAR_SCRIPTS)) {
    const script = path.resolve(ROOT, MAPS[map].scripts, file);
    const context = { window: { CITY: {} } };
    vm.runInNewContext(fs.readFileSync(script, 'utf8'), context, { filename: script });
    if (!context.window.CITY[key]) throw new Error(`${script} does not set window.CITY.${key}`);
    layers[key] = JSON.parse(JSON.stringify(context.window.CITY[key])); // (out of the script's own realm: plain objects)
  }
  return layers;
}

const sizeTable = (index) => {
  const sums = { far: index.far.bytes };
  for (const kind of KINDS) sums[kind] = 0;
  let count = 1;
  for (const files of Object.values(index.tiles)) for (const [kind, [, bytes]] of Object.entries(files)) { sums[kind] += bytes; count++; }
  return { sums, count, tiles: Object.keys(index.tiles).length };
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (name, dflt) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? dflt : process.argv[i + 1]; };
  const map = arg('map');
  if (!MAPS[map]) { console.error('usage: node tools/build-tiles.mjs --map eglinton|detail|city [--out dir] [--check]'); process.exit(2); }
  const out = path.resolve(ROOT, arg('out', MAPS[map].out));
  const t0 = Date.now();
  const { index, files } = cutTiles(loadMap(map), map);
  const indexBytes = Buffer.from(JSON.stringify(index));
  const { sums, count, tiles } = sizeTable(index);
  const total = [...files.values()].reduce((s, b) => s + b.length, 0) + zlib.gzipSync(indexBytes).length;
  console.log(`${map}: ${tiles} tiles, ${count} files, built in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  console.log(`  far ${sums.far} B, ${KINDS.map((k) => `${k} ${sums[k]}`).join(', ')}, index ${indexBytes.length} (gzip ${zlib.gzipSync(indexBytes).length})`);
  console.log(`  total ${total} B (the index counted gzip'd), against ${fs.statSync(path.resolve(ROOT, MAPS[map].bin)).size} B in ${path.relative(ROOT, path.resolve(ROOT, MAPS[map].bin))}`);
  if (process.argv.includes('--check')) {
    let stale = 0;
    for (const [name, bytes] of files) if (!fs.existsSync(path.join(out, name)) || !fs.readFileSync(path.join(out, name)).equals(bytes)) stale++;
    const same = fs.existsSync(path.join(out, 'index.json')) && fs.readFileSync(path.join(out, 'index.json')).equals(indexBytes);
    console.log(stale || !same ? `STALE: ${stale} files differ, index ${same ? 'same' : 'differs'}` : 'up to date');
    process.exit(stale || !same ? 1 : 0);
  }
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  for (const [name, bytes] of files) fs.writeFileSync(path.join(out, name), bytes);
  fs.writeFileSync(path.join(out, 'index.json'), indexBytes);
  console.log(`  wrote ${out} (index build ${index.build})`);
  if (MAPS[map].page && !process.argv.includes('--no-page')) {
    // explore.html asks for each map's index by its hash (the files are cached for good)
    const page = path.join(ROOT, 'explore.html');
    const html = fs.readFileSync(page, 'utf8');
    const next = html.replace(new RegExp(`(const cityTiles = \\{[^}]*\\b${map}: ')[0-9a-f]+(')`), `$1${hashOf(indexBytes)}$2`);
    if (next === html && !html.includes(`${map}: '${hashOf(indexBytes)}'`)) throw new Error(`explore.html: no cityTiles.${map} to set`);
    if (next !== html) { fs.writeFileSync(page, next); console.log(`  explore.html: cityTiles.${map} = ${hashOf(indexBytes)}`); }
  }
}
