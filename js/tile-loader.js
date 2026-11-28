// js/tile-loader.js — the page's city data from the tile files (docs/streaming-plan.md, step 3, "the legacy bridge").
// Fetches the map's index and far file and every tile file (data/tiles/<map>/, written by tools/build-tiles.mjs), decodes
// the tiles as they arrive and puts them back together into the very objects js/geodata-loader.js `loadGeo` gives: { GEO,
// POLES, PARKED_CARS }, so nothing that reads window.CITY changes. The builders still wait for every tile: what this step
// buys is the files for the steps that do not.
// Leaves 'geodata-decode' (the far file's decode and every tile's decode, assembly included, summed: main-thread time, as
// the single file's decode was) and 'tiles-fetch' (the first request to the last tile in) in performance measures.
import { unpackGeo } from './geodata-loader.js';
import { decodeTile, inflate, assemble } from './tile-codec.js';

/**
 * `indexRequest`: the index's URL, or its fetch already under way (the page starts it before this module has loaded);
 * `base`: the folder of the map's files. `concurrency`: tile files in flight at once (HTTP/2 multiplexes them).
 */
export async function loadTiles(indexRequest, base, { concurrency = 24 } = {}) {
  const t0 = performance.now();
  const fetched = async (url) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`tiles: ${url}: HTTP ${res.status}`);
    return res.arrayBuffer();
  };
  const res = await (typeof indexRequest === 'string' ? fetch(indexRequest) : indexRequest);
  if (!res.ok) throw new Error(`tiles: ${res.url}: HTTP ${res.status}`);
  const index = await res.json();
  let decodeMs = 0;
  const timed = (fn) => { const t = performance.now(); const out = fn(); decodeMs += performance.now() - t; return out; };

  const farPart = fetched(base + index.far.file).then((buffer) => { const t = performance.now(); return unpackGeo(buffer).then((far) => { decodeMs += performance.now() - t; return far; }); });
  // the layers of each kind of file, as the index lists them
  const layersOf = Object.fromEntries(index.kinds.map((kind) => [kind, index.layers.filter((l) => l.kind === kind)]));
  const jobs = [];
  for (const files of Object.values(index.tiles)) for (const [kind, [name]] of Object.entries(files)) jobs.push({ kind, name });
  const decoded = new Array(jobs.length);
  let next = 0, bytes = index.far.bytes;
  const lane = async () => {
    for (;;) {
      const i = next++;
      if (i >= jobs.length) return;
      const buffer = await fetched(base + jobs[i].name);
      bytes += buffer.byteLength;
      const u8 = await inflate(buffer);
      decoded[i] = timed(() => decodeTile(u8, layersOf[jobs[i].kind]));
    }
  };
  await Promise.all([farPart, ...Array.from({ length: Math.min(concurrency, jobs.length) }, lane)]);
  const tFetch = performance.now();
  const far = await farPart;
  const layers = timed(() => {
    const parts = {};
    for (const one of decoded) for (const [name, part] of Object.entries(one)) (parts[name] ||= []).push(part);
    return assemble(index, far, parts);
  });
  performance.measure('tiles-fetch', { start: t0, end: tFetch, detail: { files: jobs.length + 1, bytes } });
  const now = performance.now();
  performance.measure('geodata-decode', { start: now - decodeMs, end: now, detail: { bytes, files: jobs.length + 1 } });
  return layers;
}
