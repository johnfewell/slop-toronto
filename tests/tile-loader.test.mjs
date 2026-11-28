// js/tile-loader.js, the code the page runs: from a server serving data/tiles/<map>/ over HTTP, with fetch and the stream
// decompression the browser has, it returns the layers the one database file and the three scripts gave (the round-trip test
// has the tile files and the codec; this has the requests, the decode order and the performance measures).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadTiles } from '../js/tile-loader.js';
import { loadMap } from '../tools/build-tiles.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('loadTiles over HTTP returns the same layers as the database file and the scripts', async () => {
  const requests = [];
  const server = http.createServer((req, res) => {
    const file = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    requests.push(req.url);
    if (!file.startsWith(path.join(ROOT, 'data/tiles')) || !fs.existsSync(file)) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': 'application/octet-stream' }).end(fs.readFileSync(file));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/data/tiles/detail/`;
  try {
    const layers = await loadTiles(fetch(`${base}index.json?v=1`), base, { concurrency: 5 });
    const original = loadMap('detail');
    assert.deepEqual(Object.keys(layers), Object.keys(original));
    for (const top of Object.keys(original)) {
      assert.deepEqual(Object.keys(layers[top]), Object.keys(original[top]), top);
      for (const key of Object.keys(original[top])) {
        if (top === 'GEO' && key === 'streetTrees') { assert.equal(layers[top][key].length, original[top][key].length); continue; } // (unordered: tests/tiles-roundtrip.test.mjs)
        assert.deepStrictEqual(layers[top][key], original[top][key], `${top}.${key}`);
      }
    }
    const index = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/tiles/detail/index.json'), 'utf8'));
    const files = Object.values(index.tiles).reduce((n, f) => n + Object.keys(f).length, 0);
    assert.equal(requests.length, files + 2, 'the index, the far file and every tile file');
    assert.equal(new Set(requests).size, requests.length, 'each file once');
    const decode = performance.getEntriesByName('geodata-decode').at(-1);
    assert.ok(decode && decode.duration > 0, 'a geodata-decode measure');
    assert.equal(decode.detail.files, files + 1);
    assert.ok(performance.getEntriesByName('tiles-fetch').at(-1), 'a tiles-fetch measure');
  } finally {
    server.close();
  }
});
