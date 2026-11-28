#!/usr/bin/env node
// tools/tile-coverage.mjs — what each 1 km tile of a map holds, layer by layer, and what was filled with defaults
// (docs/streaming-plan.md step 13). Reads the same layers tools/build-tiles.mjs cuts and tile files it wrote.
//   node tools/tile-coverage.mjs --map eglinton|detail|city [--tiles <folder>] [--csv <file>] [--json <file>]
// A row per tile: the rows each layer has there (buildings, street trees, curb islands, roads, parks, woods and water,
// points of interest, signals, ...), how its curb islands are covered (the City's sidewalk polygons, OpenStreetMap
// footways, nothing wanted there, or the fixed 4.6 m band: the default), the bytes of each of its files, and which of those
// the City did not publish for it. Prints the totals and the tiles that stand out.
import fs from 'node:fs';
import path from 'node:path';
import { loadMap, MAPS, TILE, KINDS } from './build-tiles.mjs';

const arg = (name, dflt) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? dflt : process.argv[i + 1]; };
const map = arg('map');
if (!MAPS[map]) { console.error('usage: node tools/tile-coverage.mjs --map eglinton|detail|city [--tiles dir] [--csv file] [--json file]'); process.exit(2); }
const dir = path.resolve(arg('tiles', MAPS[map].out));
const index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
const { GEO, SIDEWALKS, TRAFFIC_DATA, GEO_TRANSIT } = loadMap(map);
const frame = GEO.frame.detail;

const tiles = new Map();
const key = (x, z) => `${Math.floor(x / TILE)},${Math.floor(z / TILE)}`;
const cell = (t) => {
  let c = tiles.get(t);
  if (!c) tiles.set(t, (c = { tile: t }));
  return c;
};
const add = (layer, x, z, n = 1) => { const c = cell(key(x, z)); c[layer] = (c[layer] || 0) + n; };
const inBox = ([x, z]) => [Math.min(Math.max(x, frame.x0), frame.x1 - 0.001), Math.min(Math.max(z, frame.z0), frame.z1 - 0.001)];

for (const b of GEO.buildings) add('buildings', b[0], b[1]);
for (let i = 0; i < GEO.streetTrees.length; i += 4) add('streetTrees', GEO.streetTrees[i], GEO.streetTrees[i + 1]);
for (const r of GEO.roads) add('roads', r[6][0], r[6][1]);
for (const p of GEO.pois) add('pois', p[0], p[1]);
for (const s of GEO.signals) add('signals', s[0], s[1]);
for (const d of GEO.decks) add('decks', d[3][0], d[3][1]);
for (const a of GEO.areas) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  const ring = a[2];
  for (let i = 0; i + 1 < ring.length; i += 2) { x0 = Math.min(x0, ring[i]); x1 = Math.max(x1, ring[i]); z0 = Math.min(z0, ring[i + 1]); z1 = Math.max(z1, ring[i + 1]); }
  const [x, z] = inBox([(x0 + x1) / 2, (z0 + z1) / 2]);
  add(`areas`, x, z);
  add(`areas_${a[0]}`, x, z);
}
// curb islands: each one's cover by sidewalks
const withPoly = new Set(SIDEWALKS.polys.map((p) => p[0])), noWalk = new Set(SIDEWALKS.noWalk || []);
if (SIDEWALKS.blocks.split(':')[0] !== String(GEO.blocks.length)) throw new Error(`the sidewalks were clipped to ${SIDEWALKS.blocks}, the database has ${GEO.blocks.length} islands`);
GEO.blocks.forEach((b, i) => {
  const x = b[0][0], z = b[0][1];
  add('blocks', x, z);
  if (noWalk.has(i)) add('blocks_noWalk', x, z);
  else if (withPoly.has(i)) add('blocks_sidewalk', x, z);
  else add('blocks_band46', x, z); // (the default: the fixed 4.6 m band round the island)
});

// the files' bytes, from the index
for (const [t, files] of Object.entries(index.tiles)) for (const kind of KINDS) if (files[kind]) cell(t)[`bytes_${kind}`] = files[kind][1];

const layers = [...new Set([...tiles.values()].flatMap((c) => Object.keys(c)))].filter((k) => k !== 'tile').sort();
const sorted = [...tiles.values()].sort((a, b) => { const [ax, az] = a.tile.split(',').map(Number), [bx, bz] = b.tile.split(',').map(Number); return ax - bx || az - bz; });
const totals = Object.fromEntries(layers.map((l) => [l, sorted.reduce((s, c) => s + (c[l] || 0), 0)]));
const withLayer = Object.fromEntries(layers.map((l) => [l, sorted.filter((c) => c[l]).length]));
const csv = ['tile,' + layers.join(','), ...sorted.map((c) => `${c.tile.replace(',', ' ')},` + layers.map((l) => c[l] || 0).join(','))].join('\n') + '\n';
if (arg('csv')) fs.writeFileSync(arg('csv'), csv);
const summary = {
  map, areaKm2: Math.round(((frame.x1 - frame.x0) * (frame.z1 - frame.z0)) / 1e4) / 100, tilesWithAnything: sorted.length,
  totals, tilesWithLayer: withLayer,
  sidewalkCover: {
    islands: GEO.blocks.length, cityPolygons: SIDEWALKS.stats.islandsWithCitySidewalks, openStreetMapFootways: SIDEWALKS.stats.islandsWithSynthesizedSidewalks,
    noneWanted: SIDEWALKS.stats.islandsNoSidewalk, band46Default: totals.blocks_band46 || 0
  },
  transit: { routes: GEO_TRANSIT.routes?.length, patterns: GEO_TRANSIT.patterns?.length, stops: GEO_TRANSIT.stops?.length },
  signals: TRAFFIC_DATA.signals ? TRAFFIC_DATA.signals.length : undefined,
  bytes: Object.fromEntries(KINDS.map((k) => [k, sorted.reduce((s, c) => s + (c[`bytes_${k}`] || 0), 0)])),
  farBytes: index.far.bytes, files: 1 + Object.values(index.tiles).reduce((s, f) => s + Object.keys(f).length, 0)
};
if (arg('json')) fs.writeFileSync(arg('json'), JSON.stringify({ summary, tiles: sorted }, null, 1) + '\n');
console.log(JSON.stringify(summary, null, 1));
// tiles with buildings but no trees, or no roads (the places data is thin)
const thin = (l) => sorted.filter((c) => c.buildings > 50 && !c[l]).map((c) => c.tile);
console.log(`tiles with over 50 buildings and no ${'streetTrees'}: ${thin('streetTrees').length}; no roads: ${thin('roads').length}; no curb islands: ${thin('blocks').length}`);
