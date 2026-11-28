#!/usr/bin/env node
// tools/tile-plan-view.mjs — a plan picture drawn from nothing but tile files: the streets, curb islands, parks, woods and
// water, buildings and street trees of a window of tiles, as js/tile-codec.js reads them (docs/streaming-plan.md step 13: the
// whole City's tiles, before the game can open there). The debug path for places the game cannot yet visit.
//   node tools/tile-plan-view.mjs --tiles <folder> --center <x,z> [--size <metres, 3000>] [--px <metres per pixel, 1.5>] --out <file.png>
// (x east, z south, metres of the game's own frame). Colours: water blue, parks and woods green, pitches and other land use
// pale, curb islands grey, roads white with a dark edge, buildings by height (low to tall: sand, orange, red), trees dots.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { decodeTile } from '../js/tile-codec.js';
import { writePng } from './stills-diff.mjs';

const arg = (name, dflt) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? dflt : process.argv[i + 1]; };
const dir = arg('tiles'), out = arg('out');
const [cx, cz] = String(arg('center', '')).split(',').map(Number);
if (!dir || !out || !Number.isFinite(cx) || !Number.isFinite(cz)) { console.error('usage: node tools/tile-plan-view.mjs --tiles <folder> --center x,z [--size m] [--px m] --out file.png'); process.exit(2); }
const size = Number(arg('size', 3000)), mpp = Number(arg('px', 1.5));
const W = Math.round(size / mpp), H = W, x0 = cx - size / 2, z0 = cz - size / 2;
const img = Buffer.alloc(W * H * 3);
for (let i = 0; i < W * H; i++) { img[i * 3] = 232; img[i * 3 + 1] = 228; img[i * 3 + 2] = 218; }

const index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
const want = [];
for (let ix = Math.floor(x0 / 1000); ix <= Math.floor((x0 + size) / 1000); ix++) for (let iz = Math.floor(z0 / 1000); iz <= Math.floor((z0 + size) / 1000); iz++) want.push(`${ix},${iz}`);
const rows = { buildings: [], trees: [], blocks: [], areas: [], roads: [] };
let tilesRead = 0;
for (const t of want) {
  const files = index.tiles[t];
  if (!files) continue;
  for (const [kind, [name]] of Object.entries(files)) {
    const layers = index.layers.filter((l) => l.kind === kind);
    const got = decodeTile(new Uint8Array(zlib.gunzipSync(fs.readFileSync(path.join(dir, name)))), layers);
    for (const [layer, part] of Object.entries(got)) {
      const key = layer.replace('GEO.', '');
      const dst = { streetTrees: 'trees', buildings: 'buildings', blocks: 'blocks', areas: 'areas', roads: 'roads' }[key];
      if (dst) rows[dst].push(...part.rows);
    }
    tilesRead++;
  }
}

const px = (x) => (x - x0) / mpp, pz = (z) => (z - z0) / mpp;
const color = (c, r, g, b) => { c.r = r; c.g = g; c.b = b; return c; };
/** Even-odd fill of a polygon given as [[px, pz], ...] */
function fill(poly, r, g, b) {
  let zmin = Infinity, zmax = -Infinity;
  for (const p of poly) { zmin = Math.min(zmin, p[1]); zmax = Math.max(zmax, p[1]); }
  for (let y = Math.max(0, Math.floor(zmin)); y <= Math.min(H - 1, Math.ceil(zmax)); y++) {
    const xs = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], c = poly[(i + 1) % poly.length];
      if ((a[1] <= y + 0.5) !== (c[1] <= y + 0.5)) xs.push(a[0] + ((y + 0.5 - a[1]) / (c[1] - a[1])) * (c[0] - a[0]));
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      for (let x = Math.max(0, Math.round(xs[k])); x < Math.min(W, Math.round(xs[k + 1])); x++) { const o = (y * W + x) * 3; img[o] = r; img[o + 1] = g; img[o + 2] = b; }
    }
  }
}
const ring = (flat) => { const p = []; for (let i = 0; i + 1 < flat.length; i += 2) p.push([px(flat[i]), pz(flat[i + 1])]); return p; };
function line(flat, width, r, g, b) {
  const w = Math.max(1, width / mpp) / 2;
  for (let i = 0; i + 3 < flat.length; i += 2) {
    const ax = px(flat[i]), az = pz(flat[i + 1]), bx = px(flat[i + 2]), bz = pz(flat[i + 3]);
    if (Math.max(ax, bx) < 0 || Math.min(ax, bx) > W || Math.max(az, bz) < 0 || Math.min(az, bz) > H) continue;
    const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz) || 1, nx = (-dz / len) * w, nz = (dx / len) * w;
    fill([[ax + nx, az + nz], [bx + nx, bz + nz], [bx - nx, bz - nz], [ax - nx, az - nz]], r, g, b);
  }
}

// land use and water first, then the islands, roads, buildings and trees
const AREA = { water: [150, 190, 225], wood: [150, 190, 130], park: [185, 215, 160], cemetery: [175, 205, 160], golf: [180, 215, 150], scrub: [170, 200, 140], pitch: [165, 210, 150] };
for (const a of rows.areas) fill(ring(a[2]), ...(AREA[a[0]] || (a[0].startsWith('zone:') ? [226, 222, 212] : [215, 215, 205])));
for (const b of rows.blocks) fill(ring(b[0]), 214, 212, 205);
const WIDE = ['motorway', 'trunk', 'primary'];
for (const r of rows.roads) line(r[6], r[1] + 1.6, 120, 120, 125);
for (const r of rows.roads) line(r[6], r[1], WIDE.includes(r[7]) ? 255 : 250, WIDE.includes(r[7]) ? 235 : 250, WIDE.includes(r[7]) ? 190 : 250);
for (const b of rows.buildings) {
  const [bx, bz, ang, parts, h] = b;
  const cs = Math.cos(ang), sn = Math.sin(ang);
  const col = h > 40 ? [170, 60, 55] : h > 12 ? [205, 120, 70] : [196, 170, 130];
  for (const [u0, u1, v0, v1] of parts) fill([[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(([u, v]) => [px(bx + u * cs + v * sn), pz(bz - u * sn + v * cs)]), ...col);
}
let trees = 0;
for (const t of rows.trees) {
  const x = Math.round(px(t[0])), y = Math.round(pz(t[1]));
  if (x < 1 || y < 1 || x >= W - 1 || y >= H - 1) continue;
  for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const o = ((y + dy) * W + x + dx) * 3; img[o] = 60; img[o + 1] = 130; img[o + 2] = 60; }
  trees++;
}
writePng(out, W, H, img);
console.log(`${out}: ${W}x${H} px, ${mpp} m a pixel, centred ${cx},${cz}; read ${tilesRead} files: ${rows.buildings.length} buildings, ${rows.roads.length} roads, ${rows.blocks.length} curb islands, ${rows.areas.length} parks and the like, ${trees} trees in view`);
