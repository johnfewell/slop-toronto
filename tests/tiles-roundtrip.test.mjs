// The tile files (data/tiles/<map>/, tools/build-tiles.mjs, read by js/tile-loader.js and js/tile-codec.js) put back together
// are the data the page read before the tiles: the city database (data/toronto-geodata.bin and data/frames/eglinton/...) and
// the three data scripts the far file replaces (sidewalks, traffic data, the TTC timetable), layer by layer, key by key, every
// number and every row's place (docs/streaming-plan.md step 3). Also: every row stands in the tile it is filed under, the files
// are the ones the script would write now, and the massing sidecar (keyed to the buildings' row numbers) still accepts the rows.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { unpackGeo, decodeGeo } from '../js/geodata-loader.js';
import { decodeTile, assemble } from '../js/tile-codec.js';
import { massingRows } from '../js/massing-data.js';
import { cutTiles, loadMap, CUT, TILE, MAPS } from '../tools/build-tiles.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const hash = (v) => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);
const gunzip = (file) => new Uint8Array(zlib.gunzipSync(fs.readFileSync(file)));

for (const map of Object.keys(MAPS).filter((m) => MAPS[m].page)) { // (the whole City's tiles are built privately and are not in the repo)
  const dir = path.join(ROOT, 'data/tiles', map);
  const index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
  const original = loadMap(map);

  const far = decodeGeo(gunzip(path.join(dir, index.far.file)));
  const parts = {};
  const rowsByTile = [];
  for (const [tile, files] of Object.entries(index.tiles)) {
    for (const [kind, [name]] of Object.entries(files)) {
      const got = decodeTile(gunzip(path.join(dir, name)), index.layers.filter((l) => l.kind === kind));
      for (const [layer, part] of Object.entries(got)) { (parts[layer] ||= []).push(part); rowsByTile.push({ tile, layer, part }); }
    }
  }
  const assembled = assemble(index, far, parts);

  test(`${map}: the tiles put back together are the city database and the far scripts, layer by layer`, () => {
    assert.deepEqual(Object.keys(assembled), Object.keys(original));
    const unordered = new Set(index.layers.filter((l) => l.ordered === false).map((l) => l.name));
    for (const top of Object.keys(original)) {
      assert.deepEqual(Object.keys(assembled[top]), Object.keys(original[top]), `${top}: its keys, in order`);
      for (const key of Object.keys(original[top])) {
        if (unordered.has(`${top}.${key}`)) continue;
        assert.deepStrictEqual(assembled[top][key], original[top][key], `${top}.${key}`);
        assert.equal(hash(assembled[top][key]), hash(original[top][key]), `${top}.${key} hash`);
      }
    }
  });

  test(`${map}: an unordered layer (the street trees) has every row the original has, once`, () => {
    for (const name of index.layers.filter((l) => l.ordered === false).map((l) => l.name)) {
      const [top, key] = name.split('.');
      const stride = index.layers.find((l) => l.name === name).stride;
      const rows = (flat) => Array.from({ length: flat.length / stride }, (_, i) => flat.slice(i * stride, i * stride + stride).join(','));
      assert.deepEqual(rows(assembled[top][key]).sort(), rows(original[top][key]).sort(), name);
    }
  });

  test(`${map}: every row of a cut layer stands in the tile it is filed under`, () => {
    const spec = Object.fromEntries(CUT.map((c) => [c.name, c]));
    let checked = 0;
    for (const { tile, layer, part } of rowsByTile) {
      for (const row of part.rows) {
        const [x, z] = spec[layer].centre(row, original.GEO.frame.detail);
        assert.equal(`${Math.floor(x / TILE)},${Math.floor(z / TILE)}`, tile, `${layer} row at ${x}, ${z}`);
        checked++;
      }
    }
    assert.ok(checked > 1000);
  });

  test(`${map}: the files on disk are what tools/build-tiles.mjs writes now, and explore.html names the index`, () => {
    const { index: fresh, files } = cutTiles(loadMap(map), map);
    assert.deepEqual(fresh, index);
    for (const [name, bytes] of files) assert.ok(fs.readFileSync(path.join(dir, name)).equals(bytes), `${name} is stale: run node tools/build-tiles.mjs --map ${map}`);
    const onDisk = fs.readdirSync(dir).filter((f) => f !== 'index.json');
    assert.equal(onDisk.length, files.size, 'files in the folder that no index names');
    const indexHash = crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, 'index.json'))).digest('hex').slice(0, 10);
    assert.match(fs.readFileSync(path.join(ROOT, 'explore.html'), 'utf8'), new RegExp(`${map}: '${indexHash}'`));
  });

  test(`${map}: the massing sidecar still accepts the buildings' rows (they are in their original order)`, async () => {
    const { MASSING } = await unpackGeo(fs.readFileSync(path.join(ROOT, 'data/toronto-massing.bin')));
    const result = massingRows(MASSING, assembled.GEO);
    // (the sidecar is built for the detail map's rows, and carries the Eglinton map's too)
    assert.equal(result.error, null);
    assert.ok(result.records > 30000);
  });
}
