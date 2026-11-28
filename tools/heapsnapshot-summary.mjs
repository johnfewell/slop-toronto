// tools/heapsnapshot-summary.mjs: what retains the JS heap, from a V8 .heapsnapshot (CDP HeapProfiler.takeHeapSnapshot, via
// tools/load-timing.mjs setting.snapshots). Streams the file (a 1 to 2 GB snapshot is far past what JSON.parse can hold), builds the
// dominator tree the way DevTools does (weak edges and shortcut edges ignored), and prints:
//   1. the totals by node type and by constructor name (self size: what each kind of object costs on its own);
//   2. the dominator tree from the root, only branches holding at least --min MB, each with its retained size and the edge that holds it;
//   3. the largest single nodes by retained size that are not just containers of one bigger child, each with its shortest path from a GC root;
//   4. the biggest typed arrays and array buffers by size, with their paths.
// usage: node --max-old-space-size=8192 tools/heapsnapshot-summary.mjs <file.heapsnapshot> [--min <MB, default 25>] [--top <n, default 40>] [--depth <n, default 14>] [--json <out.json>]
import fs from 'node:fs';

const args = process.argv.slice(2);
const opt = (name, d) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : d; };
const file = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--min' && args[args.indexOf(a) - 1] !== '--top' && args[args.indexOf(a) - 1] !== '--depth' && args[args.indexOf(a) - 1] !== '--json');
const MIN = Number(opt('--min', 25)) * 1048576, TOP = Number(opt('--top', 40)), DEPTH = Number(opt('--depth', 14)), JSON_OUT = opt('--json', null);
const mb = (b) => (b / 1048576).toFixed(1);

// ---- 1. parse ----
const t0 = Date.now();
const log = (m) => process.stderr.write(`[heapsnapshot ${((Date.now() - t0) / 1000).toFixed(0)} s] ${m}\n`);
const parsed = await parse(file);
const { meta, nodes, edges, strings } = parsed;
const NF = meta.node_fields.length, EF = meta.edge_fields.length;
const F = (name) => meta.node_fields.indexOf(name), EFI = (name) => meta.edge_fields.indexOf(name);
const fType = F('type'), fName = F('name'), fSelf = F('self_size'), fEdgeCount = F('edge_count');
const eType = EFI('type'), eName = EFI('name_or_index'), eTo = EFI('to_node');
const nodeTypes = meta.node_types[0], edgeTypes = meta.edge_types[0];
const N = nodes.length / NF, E = edges.length / EF;
const T_WEAK = edgeTypes.indexOf('weak'), T_SHORTCUT = edgeTypes.indexOf('shortcut'), T_ELEMENT = edgeTypes.indexOf('element'), T_HIDDEN = edgeTypes.indexOf('hidden'), T_INTERNAL = edgeTypes.indexOf('internal');
log(`parsed: ${N} nodes, ${E} edges, ${strings.length} strings`);

const firstEdge = new Uint32Array(N + 1);
for (let i = 0, e = 0; i < N; i++) { firstEdge[i] = e; e += nodes[i * NF + fEdgeCount]; }
firstEdge[N] = E;
const essential = (u, e) => { const t = edges[e * EF + eType]; return t !== T_WEAK && (t !== T_SHORTCUT || u === 0); };

// ---- 2. dominators (Cooper, Harvey, Kennedy over a reverse postorder of the essential edges) ----
// (--dom 0 skips them: on a 50-million-node snapshot they take five minutes; the owners by reference path below do not need them)
const DOM = opt('--dom', N < 30000000 ? '1' : '0') === '1';
const postIdx = new Int32Array(N).fill(-1), order = new Uint32Array(N);
let count = 0, reach = 0, doms = null, retained = null, total = 0;
{
  // reachability order (iterative depth-first search over the essential edges)
  const stack = new Uint32Array(N), cur = new Uint32Array(N); let sp = 0;
  stack[sp++] = 0; cur[0] = firstEdge[0]; postIdx[0] = -2; // (-2: on the stack)
  while (sp) {
    const u = stack[sp - 1];
    if (cur[u] < firstEdge[u + 1]) {
      const e = cur[u]++;
      if (!essential(u, e)) continue;
      const v = edges[e * EF + eTo] / NF;
      if (postIdx[v] === -1) { postIdx[v] = -2; cur[v] = firstEdge[v]; stack[sp++] = v; }
    } else { sp--; postIdx[u] = count; order[count++] = u; }
  }
}
reach = count;
log(`reachable: ${count} of ${N} nodes`);
if (DOM) {
  const inCount = new Uint32Array(N + 1);
  for (let u = 0; u < N; u++) {
    if (postIdx[u] < 0) continue;
    for (let e = firstEdge[u]; e < firstEdge[u + 1]; e++) if (essential(u, e)) inCount[edges[e * EF + eTo] / NF + 1]++;
  }
  for (let i = 0; i < N; i++) inCount[i + 1] += inCount[i];
  const inStart = inCount, inFill = new Uint32Array(N);
  const inList = new Uint32Array(inStart[N]);
  for (let u = 0; u < N; u++) {
    if (postIdx[u] < 0) continue;
    for (let e = firstEdge[u]; e < firstEdge[u + 1]; e++) if (essential(u, e)) { const v = edges[e * EF + eTo] / NF; inList[inStart[v] + inFill[v]++] = u; }
  }
  doms = new Int32Array(reach).fill(-1);
  doms[reach - 1] = reach - 1;
  for (let changed = true, pass = 0; changed; pass++) {
    changed = false;
    for (let i = reach - 2; i >= 0; i--) {
      const v = order[i]; let nd = -1;
      for (let k = inStart[v]; k < inStart[v + 1]; k++) {
        const p = postIdx[inList[k]]; if (p < 0 || doms[p] === -1) continue;
        if (nd === -1) nd = p; else { let a = p, b = nd; while (a !== b) { while (a < b) a = doms[a]; while (b < a) b = doms[b]; } nd = a; }
      }
      if (doms[i] !== nd) { doms[i] = nd; changed = true; }
    }
    log(`dominators pass ${pass}`);
  }
  retained = new Float64Array(reach); // by postorder index
  for (let i = 0; i < reach; i++) retained[i] = nodes[order[i] * NF + fSelf];
  for (let i = 0; i < reach - 1; i++) retained[doms[i]] += retained[i];
  total = retained[reach - 1];
} else { for (let i = 0; i < reach; i++) total += nodes[order[i] * NF + fSelf]; }
log(`total reachable ${mb(total)} MB`);

// ---- names ----
const nameOf = (u) => {
  const t = nodeTypes[nodes[u * NF + fType]], s = strings[nodes[u * NF + fName]] ?? '';
  const short = s.length > 60 ? s.slice(0, 57) + '...' : s;
  if (t === 'object') return short || 'Object';
  if (t === 'closure') return `${short || '(anonymous)'}()`;
  if (t === 'string' || t === 'concatenated string' || t === 'sliced string') return `"${short.replace(/\n/g, ' ')}"`;
  if (t === 'array' || t === 'hidden' || t === 'native' || t === 'synthetic' || t === 'code') return `(${t}) ${short}`;
  return `(${t}) ${short}`;
};
const edgeLabel = (e) => {
  const t = edges[e * EF + eType], n = edges[e * EF + eName];
  if (t === T_ELEMENT) return `[${n}]`;
  if (t === T_HIDDEN) return `(hidden ${n})`;
  const s = strings[n] ?? '';
  return t === T_INTERNAL ? `(${s})` : s;
};

// ---- shortest paths from the root (breadth first over the essential edges) ----
const parentEdge = new Int32Array(N).fill(-1), parentNode = new Int32Array(N).fill(-1);
const bfs = new Uint32Array(reach); let bfsLen = 0;
{
  const q = bfs; let h = 0, tl = 0; q[tl++] = 0; parentNode[0] = 0;
  while (h < tl) {
    const u = q[h++];
    for (let e = firstEdge[u]; e < firstEdge[u + 1]; e++) {
      if (!essential(u, e)) continue;
      const v = edges[e * EF + eTo] / NF;
      if (parentNode[v] === -1) { parentNode[v] = u; parentEdge[v] = e; q[tl++] = v; }
    }
  }
  bfsLen = tl;
}
const pathTo = (v, max = 12) => {
  const parts = []; let u = v;
  while (u !== 0 && parentNode[u] >= 0 && parts.length < 60) { parts.push(edgeLabel(parentEdge[u])); u = parentNode[u]; }
  parts.reverse();
  return (parts.length > max ? ['...', ...parts.slice(-max)] : parts).join(' > ');
};


// ---- owners by reference path: every node's self size goes to the first PATHDEPTH edges below the page's global object on its shortest path ----
// (a variable of a module's closure shows as "CITY.trailBridgeAt > (context) > LOOKUP > cells"; array indices are collapsed to [] and table slots to (#))
const PATHDEPTH = 6;
const labelIds = new Map(), labelStrs = ['']; // edge key -> label id
const labelId = (e) => {
  const t = edges[e * EF + eType], n = edges[e * EF + eName];
  const key = (t === T_ELEMENT || t === T_HIDDEN) ? -1 - t : t * 16777216 + n;
  let id = labelIds.get(key);
  if (id === undefined) {
    let l = (t === T_ELEMENT) ? '[]' : (t === T_HIDDEN) ? '(hidden)' : edgeLabel(e);
    l = l.replace(/^\(\d+(?: \/ [^)]*)?\)$/, '(#)').replace(/^\(\d+ \/ part of key.*$/, '(weakmap entry)').replace(/@\d+/g, '@#').replace(/^\[\d+\]$/, '[]');
    id = labelStrs.length; labelStrs.push(l); labelIds.set(key, id);
  }
  return id;
};
const sigOf = new Uint32Array(N), depthOf = new Int8Array(N);
const sigKids = new Map(), sigParent = [0], sigLabel = [0]; // sig id -> parent sig id, label id
const sigStat = [{ self: 0, native: 0, numbers: 0, objects: 0, arrays: 0, strings: 0, n: 0 }];
const typeIdx = (name) => nodeTypes.indexOf(name);
const TY_NATIVE = typeIdx('native'), TY_NUMBER = typeIdx('number'), TY_OBJECT = typeIdx('object'), TY_ARRAY = typeIdx('array'), TY_STRING = typeIdx('string');
// the page's global object: the Window node that has a property named CITY (else the first Window with a document)
const GLOBAL_NODE = (() => {
  const nameIdx = (n) => strings.indexOf(n);
  const cityStr = nameIdx('CITY'), docStr = nameIdx('document');
  let fallback = -1;
  for (let u = 0; u < N; u++) {
    if (postIdx[u] < 0 || nodes[u * NF + fType] !== TY_OBJECT) continue;
    const nm = strings[nodes[u * NF + fName]] || '';
    if (!nm.startsWith('Window')) continue;
    let hasDoc = false;
    for (let e = firstEdge[u]; e < firstEdge[u + 1]; e++) {
      const t = edges[e * EF + eType], n = edges[e * EF + eName];
      if (t === T_ELEMENT || t === T_HIDDEN) continue;
      if (n === cityStr) return u;
      if (n === docStr) hasDoc = true;
    }
    if (hasDoc && fallback < 0) fallback = u;
  }
  return fallback;
})();
for (let i = 0; i < bfsLen; i++) {
  const v = bfs[i];
  let sg, dp;
  if (i === 0) { sg = 0; dp = -1; }
  else {
    const u = parentNode[v], e = parentEdge[v];
    if (v === GLOBAL_NODE) { sg = 0; dp = 0; }
    else if (depthOf[u] >= PATHDEPTH || depthOf[u] < 0) { sg = sigOf[u]; dp = depthOf[u] < 0 ? -1 : depthOf[u]; }
    else {
      const lid = labelId(e), k = sigOf[u] * 1048576 + lid;
      let id = sigKids.get(k);
      if (id === undefined) { id = sigParent.length; sigParent.push(sigOf[u]); sigLabel.push(lid); sigKids.set(k, id); sigStat.push({ self: 0, native: 0, numbers: 0, objects: 0, arrays: 0, strings: 0, n: 0 }); }
      sg = id; dp = depthOf[u] + 1;
    }
  }
  sigOf[v] = sg; depthOf[v] = dp;
  const st = sigStat[sg], t = nodes[v * NF + fType], sz = nodes[v * NF + fSelf];
  st.self += sz; st.n++;
  if (t === TY_NATIVE) st.native += sz; else if (t === TY_NUMBER) st.numbers++; else if (t === TY_OBJECT) st.objects++; else if (t === TY_ARRAY) st.arrays++; else if (t === TY_STRING) st.strings++;
}
const sigPath = (id) => { const ps = []; while (id > 0) { ps.push(labelStrs[sigLabel[id]]); id = sigParent[id]; } return ps.reverse().join(' > '); };
const ownerRows = sigStat.map((st, id) => ({ id, ...st })).filter((r) => r.self > 0).sort((a, b) => b.self - a.self);

// ---- 3. report ----
const out = { file, totalMB: +mb(total), nodes: N, edges: E };
const lines = [];
const say = (s = '') => { lines.push(s); console.log(s); };
say(`reachable heap: ${mb(total)} MB in ${reach} nodes (${N - reach} unreachable, ${N} in the file)`);

// by node type, and by name within type (self size)
const byType = new Map(), byName = new Map();
for (let u = 0; u < N; u++) {
  if (postIdx[u] < 0) continue;
  const tn = nodeTypes[nodes[u * NF + fType]], sz = nodes[u * NF + fSelf];
  const a = byType.get(tn) || [0, 0]; a[0] += sz; a[1]++; byType.set(tn, a);
  const key = `${tn}: ${tn === 'string' || tn === 'concatenated string' || tn === 'sliced string' ? '(strings)' : (strings[nodes[u * NF + fName]] || '').slice(0, 60)}`;
  const b = byName.get(key) || [0, 0]; b[0] += sz; b[1]++; byName.set(key, b);
}
say('\nself size by node type:');
out.byType = [...byType].sort((a, b) => b[1][0] - a[1][0]).map(([k, [s, c]]) => ({ type: k, MB: +mb(s), count: c }));
for (const r of out.byType) say(`  ${String(r.MB).padStart(8)} MB  ${String(r.count).padStart(9)}  ${r.type}`);
say('\nself size by constructor / kind (top 30):');
out.byName = [...byName].sort((a, b) => b[1][0] - a[1][0]).slice(0, 30).map(([k, [s, c]]) => ({ name: k, MB: +mb(s), count: c }));
for (const r of out.byName) say(`  ${String(r.MB).padStart(8)} MB  ${String(r.count).padStart(9)}  ${r.name}`);

say(`\nowners by reference path (self size of everything whose shortest path from the global object starts with it; the first ${PATHDEPTH} edges; typed-array data in "buffers"), top ${TOP * 2}:`);
out.ownersByPath = ownerRows.slice(0, TOP * 2).map((r) => ({ path: sigPath(r.id) || '(not under the global object: engine and browser internals)', MB: +mb(r.self), buffersMB: +mb(r.native), heapNumbers: r.numbers, objects: r.objects, arrays: r.arrays, nodes: r.n }));
for (const r of out.ownersByPath) say(`  ${String(r.MB).padStart(8)} MB (buffers ${String(r.buffersMB).padStart(7)})  numbers ${String(r.heapNumbers).padStart(9)} objects ${String(r.objects).padStart(9)} arrays ${String(r.arrays).padStart(9)}  ${r.path}`);

// the same rolled up to the first 2 and 3 edges (a whole module's variable, a whole system)
for (const K of [2, 3]) {
  const depthOfSig = [0]; for (let id = 1; id < sigParent.length; id++) depthOfSig.push(depthOfSig[sigParent[id]] + 1);
  const anc = new Uint32Array(sigParent.length); // the ancestor at depth K (or the sig itself when shallower)
  for (let id = 1; id < sigParent.length; id++) anc[id] = depthOfSig[id] <= K ? id : anc[sigParent[id]];
  const roll = new Map();
  for (const r of ownerRows) { const a = anc[r.id]; const x = roll.get(a) || { self: 0, native: 0, numbers: 0, objects: 0, arrays: 0, n: 0 }; x.self += r.self; x.native += r.native; x.numbers += r.numbers; x.objects += r.objects; x.arrays += r.arrays; x.n += r.n; roll.set(a, x); }
  const rows = [...roll].sort((a, b) => b[1].self - a[1].self).slice(0, TOP).map(([id, x]) => ({ path: sigPath(id) || '(not under the global object: engine and browser internals)', MB: +mb(x.self), buffersMB: +mb(x.native), heapNumbers: x.numbers, objects: x.objects, arrays: x.arrays }));
  (out['rollup' + K] = rows);
  say(`\nthe same rolled up to the first ${K} edges, top ${TOP}:`);
  for (const r of rows) say(`  ${String(r.MB).padStart(8)} MB (buffers ${String(r.buffersMB).padStart(7)})  numbers ${String(r.heapNumbers).padStart(9)} objects ${String(r.objects).padStart(9)} arrays ${String(r.arrays).padStart(9)}  ${r.path}`);
}

// dominator tree drill-down
if (DOM) {
const kids = new Map();
for (let i = 0; i < reach - 1; i++) { if (retained[i] < MIN) continue; const p = doms[i]; (kids.get(p) || kids.set(p, []).get(p)).push(i); }
say(`\ndominator tree (branches over ${mb(MIN)} MB; "retained MB  node  <- edge from its shortest-path parent"):`);
out.tree = [];
const walk = (pi, depth) => {
  const list = (kids.get(pi) || []).sort((a, b) => retained[b] - retained[a]);
  for (const ci of list) {
    const u = order[ci];
    let pe = '';
    { const pu = order[pi]; for (let e = firstEdge[pu]; e < firstEdge[pu + 1]; e++) if (edges[e * EF + eTo] / NF === u) { pe = ` <- .${edgeLabel(e)}`; break; } }
    const row = `${'  '.repeat(depth)}${mb(retained[ci]).padStart(8)} MB  ${nameOf(u)}${pe}  (self ${mb(nodes[u * NF + fSelf])})`;
    say(row);
    if (depth < DEPTH) walk(ci, depth + 1);
  }
};
walk(reach - 1, 0);

// the biggest nodes whose retained size is not simply one child's (the real owners)
say(`\nlargest owners (retained size; a node is listed when no single child holds 80% of it), top ${TOP}, with the shortest path from the roots:`);
const bestChild = new Float64Array(reach);
for (let i = 0; i < reach - 1; i++) { const p = doms[i]; if (retained[i] > bestChild[p]) bestChild[p] = retained[i]; }
const owners = [];
for (let i = 0; i < reach - 1; i++) if (retained[i] >= MIN / 2 && bestChild[i] < retained[i] * 0.8 && nodeTypes[nodes[order[i] * NF + fType]] !== 'synthetic') owners.push(i);
owners.sort((a, b) => retained[b] - retained[a]);
out.owners = [];
for (const i of owners.slice(0, TOP)) {
  const u = order[i];
  const row = { MB: +mb(retained[i]), selfMB: +mb(nodes[u * NF + fSelf]), node: nameOf(u), path: pathTo(u) };
  out.owners.push(row);
  say(`  ${String(row.MB).padStart(8)} MB  ${row.node}\n            ${row.path}`);
}

} // (DOM)
// big arrays and buffers (self size)
say('\nlargest single typed arrays / buffers / arrays by size, with paths:');
const big = [];
for (let u = 0; u < N; u++) {
  if (postIdx[u] < 0) continue;
  const sz = nodes[u * NF + fSelf]; if (sz < 4 * 1048576) continue;
  big.push(u);
}
big.sort((a, b) => nodes[b * NF + fSelf] - nodes[a * NF + fSelf]);
out.big = [];
for (const u of big.slice(0, TOP)) {
  const row = { MB: +mb(nodes[u * NF + fSelf]), node: nameOf(u), path: pathTo(u) };
  out.big.push(row);
  say(`  ${String(row.MB).padStart(8)} MB  ${row.node}\n            ${row.path}`);
}
if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify(out, null, 1));
fs.writeFileSync((JSON_OUT || file) + '.txt', lines.join('\n') + '\n');

// ---- streaming parser for the V8 snapshot format ----
async function parse(path) {
  const stream = fs.createReadStream(path, { highWaterMark: 16 * 1048576 });
  let meta = null, nodes = null, edges = null; const strings = [];
  // state: 'top' (looking for "key":), 'obj' (the snapshot header object), 'ints' (a number array), 'strs' (the strings array)
  let state = 'top', key = '', keyBuf = [], inKey = false;
  let depth = 0, inStr = false, esc = false, header = [];
  let num = 0, inNum = false, target = null, ti = 0;
  let sbuf = Buffer.allocUnsafe(1 << 16), sl = 0, sIn = false, sEsc = false, sHasEsc = false;
  for await (const chunk of stream) {
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk[i];
      if (state === 'top') {
        if (inKey) { if (c === 34) { inKey = false; key = Buffer.from(keyBuf).toString(); keyBuf = []; } else keyBuf.push(c); }
        else if (c === 34) { inKey = true; }
        else if (c === 123 && key === 'snapshot') { state = 'obj'; depth = 1; header = [123]; inStr = false; esc = false; }
        else if (c === 91) {
          if (key === 'strings') state = 'strs';
          else { state = 'ints'; num = 0; inNum = false; target = key === 'nodes' ? nodes : key === 'edges' ? edges : null; ti = 0; }
        }
      } else if (state === 'obj') {
        header.push(c);
        if (inStr) { if (esc) esc = false; else if (c === 92) esc = true; else if (c === 34) inStr = false; }
        else if (c === 34) inStr = true;
        else if (c === 123) depth++;
        else if (c === 125 && --depth === 0) {
          const snap = JSON.parse(Buffer.from(header).toString()); header = [];
          meta = snap.meta; meta.node_count = snap.node_count; meta.edge_count = snap.edge_count;
          nodes = new Uint32Array(snap.node_count * meta.node_fields.length); edges = new Uint32Array(snap.edge_count * meta.edge_fields.length);
          state = 'top'; key = '';
        }
      } else if (state === 'ints') {
        if (c >= 48 && c <= 57) { num = num * 10 + (c - 48); inNum = true; }
        else {
          if (inNum) { if (target) target[ti++] = num; num = 0; inNum = false; }
          if (c === 93) { state = 'top'; key = ''; }
        }
      } else { // strs
        if (!sIn) {
          if (c === 34) { sIn = true; sl = 0; sHasEsc = false; sEsc = false; }
          else if (c === 93) { state = 'done'; }
        } else {
          if (sEsc) { sEsc = false; }
          else if (c === 92) { sEsc = true; sHasEsc = true; }
          else if (c === 34) {
            sIn = false;
            strings.push(sHasEsc ? JSON.parse('"' + sbuf.toString('utf8', 0, sl) + '"') : sbuf.toString('utf8', 0, sl));
            continue;
          }
          if (sl === sbuf.length) { const nb = Buffer.allocUnsafe(sbuf.length * 2); sbuf.copy(nb); sbuf = nb; }
          sbuf[sl++] = c;
        }
      }
    }
  }
  return { meta, nodes, edges, strings };
}
