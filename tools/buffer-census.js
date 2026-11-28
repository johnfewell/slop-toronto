// tools/buffer-census.js: what the page's array buffers hold, found from outside the page's own code (tools/load-timing.mjs setting.census).
// The engine will not list its typed arrays (CDP Runtime.queryObjects skips them), so this walks what it can reach: window.CITY, window.__CITY_APP
// (the renderer, the scene, every system) and window's own properties, breadth first over own properties, arrays, Maps and Sets, and labels each typed
// array or buffer by the first path that reaches it. What CDP says the buffers hold in all (backingStorageSize, after a collection) less what
// the walk reached is what lives in module variables and closures: the table reports that gap. Run after a forced collection.
// `walkSource` is a page expression: (opts) => { reachedMB, buffers, byPath: [{ path, MB, count }], biggest: [{ MB, path }] }
export const walkSource = `(opts) => {
  const MIN = opts.minBytes || 65536;
  const isView = (o) => ArrayBuffer.isView(o) && !(o instanceof DataView);
  const objs = [], parent = [], key = [];
  const seen = new WeakSet(), bufSeen = new Set();
  const hits = []; // { bytes, path, arr }
  const texNames = new Map(); // a data texture's array -> 'name WxH'
  let reached = 0, smallBytes = 0, smallCount = 0;
  const push = (o, p, k) => { if (o && typeof o === 'object' && !seen.has(o)) { seen.add(o); objs.push(o); parent.push(p); key.push(k); } };
  // (the renderer holds the same attributes as the scene does, through its render objects: it goes last, so a buffer is named by the scene or system that owns it)
  const roots = [];
  const app = window.__CITY_APP || {};
  for (const n of Object.keys(app)) if (n !== 'renderer' && app[n] && typeof app[n] === 'object') roots.push(['__CITY_APP.' + n, app[n]]);
  roots.push(['CITY', window.CITY], ['__CITY_APP.renderer', app.renderer]);
  for (const n of Object.getOwnPropertyNames(window)) {
    if (n === 'CITY' || n === '__CITY_APP') continue;
    let v; try { v = window[n]; } catch { continue; }
    if (v && typeof v === 'object' && !(v instanceof Node) && !(v instanceof Window) && !(v instanceof Storage) && !(v instanceof Location)) roots.push(['window.' + n, v]);
  }
  for (const [k, v] of roots) push(v, -1, k);
  const pathOf = (i) => { const ks = []; while (i >= 0) { ks.push(key[i]); i = parent[i]; } return ks.reverse().join('.'); };
  const MAXN = 8000000;
  const backend = window.__CITY_APP && window.__CITY_APP.renderer && window.__CITY_APP.renderer.backend;
  const onGpu = (o) => { try { return !!(backend && backend.get(o).buffer); } catch { return false; } };
  const flags = (o) => !o ? '' : o.isBufferAttribute || o.isInterleavedBuffer ? ' {' + (o.isInterleavedBuffer ? 'interleaved ' : '') + (o.isInstancedBufferAttribute ? 'instanced ' : '') + 'v' + o.version + (o.usage !== 35044 ? ' usage' + o.usage : '') + (o.isBufferAttribute && !o.isInterleavedBufferAttribute ? (onGpu(o) ? ' ON-GPU' : ' not-uploaded') : '') + '}' : '';
  const hit = (v, h, k) => {
    const buf = v instanceof ArrayBuffer ? v : v.buffer;
    if (bufSeen.has(buf)) return;
    bufSeen.add(buf);
    const bytes = buf.byteLength;
    reached += bytes;
    if (bytes < MIN) { smallBytes += bytes; smallCount++; return; }
    hits.push({ arr: v, bytes, path: pathOf(h) + '.' + k + ' (' + (v instanceof ArrayBuffer ? 'ArrayBuffer' : v.constructor.name + ' x' + v.length) + ')' + flags(objs[h]) });
  };
  for (let h = 0; h < objs.length && h < MAXN; h++) {
    const o = objs[h];
    if (o instanceof Node || o instanceof Window || (typeof GPUDevice !== 'undefined' && (o instanceof GPUDevice || o instanceof GPUBuffer))) continue;
    const add = (v, k) => {
      if (!v || typeof v !== 'object') return;
      if (isView(v) || v instanceof ArrayBuffer) hit(v, h, k);
      else if (!(v instanceof Node) && !(v instanceof Window)) push(v, h, k);
    };
    if (isView(o) || o instanceof ArrayBuffer) continue;
    if (o.isTexture) { const d = o.source && o.source.data; if (d && d.data) texNames.set(d.data, (o.name || o.constructor.name) + ' ' + d.width + 'x' + d.height + (d.depth ? 'x' + d.depth : '')); else if (o.image && o.image.data) texNames.set(o.image.data, (o.name || o.constructor.name) + ' ' + o.image.width + 'x' + o.image.height); }
    if (Array.isArray(o)) { for (let i = 0; i < o.length; i++) add(o[i], '[]'); continue; }
    if (o instanceof Map) { for (const [mk, v] of o) { add(v, '{}'); if (mk && typeof mk === 'object') add(mk, '{key}'); } continue; }
    if (o instanceof Set) { for (const v of o) add(v, '{}'); continue; }
    let names; try { names = Object.getOwnPropertyNames(o); } catch { continue; }
    for (const n of names) { const d = Object.getOwnPropertyDescriptor(o, n); if (d && 'value' in d) add(d.value, n); }
  }
  const mb = (b) => +(b / 1048576).toFixed(1);
  const byPath = new Map();
  for (const h of hits) {
    const tn = texNames.get(h.arr); if (tn) h.path += ' tex=' + tn;
    const pat = h.path.replace(/\\.\\[\\]/g, '[]').replace(/\\.\\{\\}/g, '{}').replace(/\\.\\d+/g, '[]').replace(/ x\\d+\\)/, ')');
    const r = byPath.get(pat) || { path: pat, bytes: 0, count: 0 }; r.bytes += h.bytes; r.count++; byPath.set(pat, r);
  }
  return {
    reachedMB: mb(reached), buffers: bufSeen.size, walked: Math.min(objs.length, MAXN), smallMB: mb(smallBytes), smallCount,
    byPath: [...byPath.values()].sort((a, b) => b.bytes - a.bytes).slice(0, 60).map((r) => ({ path: r.path, MB: mb(r.bytes), count: r.count })),
    biggest: hits.sort((a, b) => b.bytes - a.bytes).slice(0, 30).map((r) => ({ MB: mb(r.bytes), path: r.path }))
  };
}`;
