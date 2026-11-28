(function () {
// js/scene-culling.js
// Spatial culling for the city-wide static geometry. Most of the city's street furniture and building massing is
// built as a handful of instanced meshes spanning the whole city (bounding spheres ~13 km across), which three.js can
// never cull: every frame the GPU transformed every lamp post, signal and facade box of the city three times (the
// view and both sun shadow cascades). This module, run once after the city is built (main.js):
// 1. Splits the instanced meshes of small props into spatial chunks, each culled by the view frustum and hidden beyond
//    the distance where its props shrink below a pixel or two (updateSceneCulling, every frame).
// 2. Gives the big static shadow casters (facade boxes, piers, viaducts...) position-only stand-ins cut into cells, on
//    a layer only the shadow cascade cameras render (they cull the cells outside the ~300 m the cascades cover); the
//    originals stop casting. The stand-ins share one material per face side, so a cell costs one draw.

const { THREE } = window.CITY;
const Q = window.CITY.QUALITY; // the tier's cull distances (x Q.cull) & the safety net's (x Q.dist), quality.js

const SHADOW_PROXY_LAYER = 3;
// Distance at which an instance of typical size s (m) is culled: about s / d * 1100 px tall on a 1300 px viewport
const CULL_PER_METRE = 1100;
const CULL_MIN = 300; // never closer: the shadow cascades reach ~300 m at street level
const CULL_MAX = 2000; // beyond this the props are kept at any distance
const PROXY_CELL = 500;
// The furthest a caster can throw a shadow into the cascades: their far plane (lighting.js: 720 m from the air, x the
// quality net's runtime distance scale Q.dist) plus a long golden-hour shadow, which the net does not shorten, all x
// the tier's shadowFar (820 m x shadowFar at full distance). An opted-in chunk culled any sooner (its cull distance x
// Q.dist) casts by itself instead
const SHADOW_FAR = 720;
const SHADOW_LENGTH = 100;
const shadowReach = (k) => (SHADOW_FAR * k + SHADOW_LENGTH) * (Q.shadowFar || 1);
// The stand-ins are chosen once, but Q.dist changes at runtime (quality.js: down to Q.minDist): a chunk qualifies only
// if it stays shown out to the shadows' reach at every scale in between (both sides are linear in k: the ends suffice)
function keptToShadowReach(d) {
  const lo = Math.min(Q.dist ?? 1, Q.minDist ?? 1), hi = Math.max(Q.dist ?? 1, 1);
  return [lo, hi].every((k) => d * k >= shadowReach(k));
}
// ?standins=0 leaves the opt-ins out (every prop casts with its own geometry), for A/B captures
const OPT_INS = typeof location === 'undefined' || new URLSearchParams(location.search).get('standins') !== '0';
const STATIC_CELL = 1000; // cells of the big batches kept at any distance, for the view frustum (mrdoob's 539289a), x Q.staticCell

const _m = new THREE.Matrix4();
const _wm = new THREE.Matrix4();
const _size = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();

// BufferGeometry.computeBoundingBox() / computeBoundingSphere() for a plain float position array, the same numbers (the same min / max and the
// same sums in the same order) read straight off the array: three's own go through Vector3.fromBufferAttribute (getX, getY, getZ) a vertex at a
// time, ~0.5 s of the city's start-up. Anything else (snorm or interleaved positions, morph targets) takes three's own.
function plainPositions(g) {
  const p = g.attributes.position;
  return p && !p.isInterleavedBufferAttribute && !p.isGLBufferAttribute && !p.normalized && p.array instanceof Float32Array && p.itemSize >= 3 && !g.morphAttributes.position ? p : null;
}
function boundsOf(p) {
  const a = p.array, n = p.count, k = p.itemSize;
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0, o = 0; i < n; i++, o += k) {
    const x = a[o], y = a[o + 1], z = a[o + 2];
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); z0 = Math.min(z0, z);
    x1 = Math.max(x1, x); y1 = Math.max(y1, y); z1 = Math.max(z1, z);
  }
  return [x0, y0, z0, x1, y1, z1];
}
function computeBoundingBoxFast(g) {
  const p = plainPositions(g);
  if (!p) { g.computeBoundingBox(); return; }
  const b = boundsOf(p);
  if (g.boundingBox === null) g.boundingBox = new THREE.Box3();
  g.boundingBox.min.set(b[0], b[1], b[2]);
  g.boundingBox.max.set(b[3], b[4], b[5]);
}
function computeBoundingSphereFast(g) {
  const p = plainPositions(g);
  if (!p) { g.computeBoundingSphere(); return; }
  const b = boundsOf(p);
  if (g.boundingSphere === null) g.boundingSphere = new THREE.Sphere();
  // (Box3.getCenter: an empty box is a zero centre; else (min + max) * 0.5 per axis)
  const empty = b[3] < b[0] || b[4] < b[1] || b[5] < b[2];
  const cx = empty ? 0 : (b[0] + b[3]) * 0.5, cy = empty ? 0 : (b[1] + b[4]) * 0.5, cz = empty ? 0 : (b[2] + b[5]) * 0.5;
  const a = p.array, n = p.count, k = p.itemSize;
  let maxRadiusSq = 0;
  for (let i = 0, o = 0; i < n; i++, o += k) {
    const dx = cx - a[o], dy = cy - a[o + 1], dz = cz - a[o + 2];
    maxRadiusSq = Math.max(maxRadiusSq, dx * dx + dy * dy + dz * dz);
  }
  g.boundingSphere.center.set(cx, cy, cz);
  g.boundingSphere.radius = Math.sqrt(maxRadiusSq);
}

const triangleCount = (geo) => (geo.index ? geo.index.count : geo.attributes.position.count) / 3;

// Typical size of an instance: sqrt(middle x largest of its extents), so thin poles count by their length and flat
// decals by their area. The 90th percentile, so the larger instances of a mesh set its cull distance.
function instanceSize(mesh) {
  const geo = mesh.geometry;
  if (!geo.boundingBox) geo.computeBoundingBox();
  geo.boundingBox.getSize(_size);
  const e = mesh.instanceMatrix.array;
  const n = mesh.count;
  const step = Math.max(1, Math.floor(n / 1024));
  const sizes = [];
  for (let i = 0; i < n; i += step) {
    const o = i * 16;
    const d = [
      Math.hypot(e[o], e[o + 1], e[o + 2]) * _size.x,
      Math.hypot(e[o + 4], e[o + 5], e[o + 6]) * _size.y,
      Math.hypot(e[o + 8], e[o + 9], e[o + 10]) * _size.z
    ].sort((p, q) => p - q);
    sizes.push(Math.sqrt(d[1] * d[2]));
  }
  sizes.sort((p, q) => p - q);
  return sizes[Math.floor(sizes.length * 0.9)] || 0;
}

function isStaticMesh(o) {
  return o.isMesh && !o.isSkinnedMesh && o.visible && o.frustumCulled !== false && !o.morphTargetInfluences;
}

function copyObjectState(dst, src) {
  dst.name = src.name;
  dst.castShadow = src.castShadow;
  dst.receiveShadow = src.receiveShadow;
  dst.renderOrder = src.renderOrder;
  dst.layers.mask = src.layers.mask;
  dst.visible = src.visible;
  dst.userData = { ...src.userData };
  dst.position.copy(src.position);
  dst.quaternion.copy(src.quaternion);
  dst.scale.copy(src.scale);
  dst.matrixAutoUpdate = src.matrixAutoUpdate;
  dst.matrix.copy(src.matrix);
  if (Object.prototype.hasOwnProperty.call(src, 'onBeforeRender')) dst.onBeforeRender = src.onBeforeRender;
  if (Object.prototype.hasOwnProperty.call(src, 'onAfterRender')) dst.onAfterRender = src.onAfterRender;
}

// Several plain meshes of one kind (one parent, material, name & attributes: a city-wide batch built in strips) cut
// together by keyOf(x, z) of their triangles' centres: one piece per key from all of them (splitMeshIntoCells, for many)
function splitFamilyIntoRegions(meshes, keyOf, wholeKey = null) {
  const parent = meshes[0].parent;
  const srcs = meshes.map((m) => (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry));
  const byKey = new Map();
  const add = (key, k, t, n) => {
    let list = byKey.get(key);
    if (!list) byKey.set(key, (list = [[], 0]));
    list[0].push(k, t);
    list[1] += n;
  };
  srcs.forEach((src, k) => {
    const pos = src.attributes.position, mw = meshes[k].matrixWorld;
    // (a member wholly in one region goes in whole: today's city's strips, most of a batch)
    const whole = wholeKey ? wholeKey(meshes[k]) : null;
    if (whole !== null) return add(whole, k, -1, pos.count / 3);
    const a = pos.array, identity = mw.equals(IDENTITY);
    for (let t = 0; t + 2 < pos.count; t += 3) {
      let cx, cz;
      if (identity && !pos.isInterleavedBufferAttribute && pos.itemSize === 3) {
        cx = (a[t * 3] + a[t * 3 + 3] + a[t * 3 + 6]) / 3;
        cz = (a[t * 3 + 2] + a[t * 3 + 5] + a[t * 3 + 8]) / 3;
      } else {
        _t0.fromBufferAttribute(pos, t).applyMatrix4(mw);
        _t1.fromBufferAttribute(pos, t + 1).applyMatrix4(mw);
        _t2.fromBufferAttribute(pos, t + 2).applyMatrix4(mw);
        cx = (_t0.x + _t1.x + _t2.x) / 3;
        cz = (_t0.z + _t1.z + _t2.z) / 3;
      }
      add(keyOf(cx, cz), k, t, 1);
    }
  });
  const names = Object.keys(srcs[0].attributes);
  const pieces = [];
  for (const [tris, n] of byKey.values()) {
    const geo = new THREE.BufferGeometry();
    for (const name of names) {
      const a0 = srcs[0].attributes[name], sz = a0.itemSize, arr = new a0.array.constructor(n * 3 * sz);
      let o = 0;
      for (let j = 0; j < tris.length; j += 2) {
        const a = srcs[tris[j]].attributes[name], t = tris[j + 1];
        if (t < 0) { arr.set(a.array, o); o += a.array.length; } else { arr.set(a.array.subarray(t * sz, (t + 3) * sz), o); o += 3 * sz; }
      }
      geo.setAttribute(name, new THREE.BufferAttribute(arr, sz, a0.normalized));
    }
    computeBoundingSphereFast(geo);
    computeBoundingBoxFast(geo);
    const piece = new THREE.Mesh(geo, meshes[0].material);
    copyObjectState(piece, meshes[0]);
    pieces.push(piece);
  }
  for (const m of meshes) parent.remove(m);
  pieces.forEach((piece, k) => {
    parent.add(piece);
    if (k > 0) piece.userData.sharesPipelineWith = pieces[0];
    piece.updateMatrixWorld(true);
  });
  srcs.forEach((src, k) => { if (src !== meshes[k].geometry) src.dispose(); meshes[k].geometry.dispose(); });
  return pieces;
}

// One InstancedMesh per `cell` x `cell` m square of the instances' positions, sharing the source's vertex data and
// material (so the same shader pipeline) with its per-instance data split up
function chunkInstancedMesh(mesh, cell, keyOf = null) {
  const n = mesh.count;
  const src = mesh.instanceMatrix.array;
  const cells = new Map();
  for (let i = 0; i < n; i++) {
    const key = keyOf ? keyOf(src[i * 16 + 12], src[i * 16 + 14]) : Math.floor(src[i * 16 + 12] / cell) + ',' + Math.floor(src[i * 16 + 14] / cell);
    let ids = cells.get(key);
    if (!ids) cells.set(key, (ids = []));
    ids.push(i);
  }
  const geo0 = mesh.geometry;
  if (!geo0.boundingSphere) geo0.computeBoundingSphere();
  if (!geo0.boundingBox) geo0.computeBoundingBox();
  const attrs = Object.entries(geo0.attributes);
  const chunks = [];
  for (const ids of cells.values()) {
    const geo = new THREE.BufferGeometry();
    geo.setIndex(geo0.index);
    for (const [name, a] of attrs) {
      if (!a.isInstancedBufferAttribute) {
        geo.setAttribute(name, a);
        continue;
      }
      const s = a.itemSize;
      const arr = new a.array.constructor(ids.length * s);
      ids.forEach((id, j) => arr.set(a.array.subarray(id * s, id * s + s), j * s));
      geo.setAttribute(name, new THREE.InstancedBufferAttribute(arr, s, a.normalized, a.meshPerAttribute));
    }
    for (const g of geo0.groups) geo.addGroup(g.start, g.count, g.materialIndex);
    geo.setDrawRange(geo0.drawRange.start, geo0.drawRange.count);
    geo.boundingSphere = geo0.boundingSphere;
    geo.boundingBox = geo0.boundingBox;

    const chunk = new THREE.InstancedMesh(geo, mesh.material, ids.length);
    ids.forEach((id, j) => chunk.instanceMatrix.array.set(src.subarray(id * 16, id * 16 + 16), j * 16));
    if (mesh.instanceColor) {
      const c = mesh.instanceColor.array;
      const arr = new Float32Array(ids.length * 3);
      ids.forEach((id, j) => arr.set(c.subarray(id * 3, id * 3 + 3), j * 3));
      chunk.instanceColor = new THREE.InstancedBufferAttribute(arr, 3);
    }
    copyObjectState(chunk, mesh);
    chunk.computeBoundingSphere();
    chunks.push(chunk);
  }
  return chunks;
}

// Plain meshes of one kind cut into many small cells (the cycle tracks' separators & pavement symbols, the mapped
// walls, the ponds: 40-80 cells each of a few hundred triangles) cost a draw per cell in view, and every scene render
// (the view & both shadow cascades) walks & frustum-tests every cell: from the waterfront, looking across the city, the
// view drew ~60 of them for ~70k triangles. The cells of a kind under one parent merge into one mesh (or, for a kind of
// over MERGE_TRIS triangles, one per MERGE_CELL square): the same triangles in the same material, far fewer draws.
// Only meshes that nothing can tell apart once merged: untransformed, static, one material, no groups, no callbacks or
// userData, no children, opaque (transparent ones are sorted per mesh)
const MERGE_TRIS = 60000;
const MERGE_CELL = 3000;
const IDENTITY = new THREE.Matrix4();
function mergeableMesh(o, seeThrough = false) {
  if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || o.isBatchedMesh || !isStaticMesh(o)) return false;
  const g = o.geometry, mat = o.material;
  if (!g || !g.isBufferGeometry || !mat || Array.isArray(mat) || (mat.transparent && !seeThrough) || g.groups.length) return false;
  if (Object.keys(g.morphAttributes).length || g.drawRange.start !== 0 || g.drawRange.count !== Infinity) return false;
  if (o.children.length || Object.keys(o.userData).length || !o.matrix.equals(IDENTITY)) return false;
  if (Object.prototype.hasOwnProperty.call(o, 'onBeforeRender') || Object.prototype.hasOwnProperty.call(o, 'onAfterRender')) return false;
  return !!g.attributes.position;
}
function mergeKey(o) {
  const g = o.geometry;
  const attrs = Object.keys(g.attributes).sort().map((n) => {
    const a = g.attributes[n];
    return a.isInterleavedBufferAttribute || a.isInstancedBufferAttribute ? null : `${n}:${a.itemSize}:${a.normalized}:${a.array.constructor.name}`;
  });
  if (attrs.includes(null)) return null;
  return [o.parent.id, o.name, o.material.id, o.castShadow, o.receiveShadow, o.renderOrder, o.layers.mask, g.index ? 1 : 0, ...attrs].join('|');
}
// `parents`: the groups whose children may merge (each parent's children merge among themselves only); `names`, when
// given, limits it to children of those names (for the scene itself, where only the static city's kinds may merge;
// those may be see-through)
function mergeSmallMeshes(parents, names = null, stats = { merged: 0, into: 0 }) {
  const { mergeGeometries } = window.CITY.Addons;
  for (const parent of parents) {
    const kinds = new Map();
    for (const o of parent.children) {
      if (names && !names.has(o.name)) continue;
      if (!mergeableMesh(o, !!names)) continue;
      const k = mergeKey(o);
      if (!k) continue;
      let list = kinds.get(k);
      if (!list) kinds.set(k, (list = []));
      list.push(o);
    }
    for (const list of kinds.values()) {
      if (list.length < 2) continue;
      const tris = list.reduce((s, o) => s + triangleCount(o.geometry), 0);
      const bins = new Map();
      for (const o of list) {
        let key = 0;
        if (tris > MERGE_TRIS) {
          if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
          const c = o.geometry.boundingSphere.center;
          key = Math.floor(c.x / MERGE_CELL) + ',' + Math.floor(c.z / MERGE_CELL);
        }
        let bin = bins.get(key);
        if (!bin) bins.set(key, (bin = []));
        bin.push(o);
      }
      for (const bin of bins.values()) {
        if (bin.length < 2) continue;
        const g = mergeGeometries(bin.map((o) => o.geometry), false);
        if (!g) continue;
        const mesh = new THREE.Mesh(g, bin[0].material);
        copyObjectState(mesh, bin[0]);
        mesh.frustumCulled = bin[0].frustumCulled;
        computeBoundingSphereFast(g);
        computeBoundingBoxFast(g);
        const at = parent.children.indexOf(bin[0]);
        for (const o of bin) parent.remove(o);
        parent.add(mesh);
        // (in the first one's place among its siblings: the draw order of equal render orders stays as it was)
        parent.children.splice(parent.children.length - 1, 1);
        parent.children.splice(Math.min(at, parent.children.length), 0, mesh);
        mesh.updateMatrixWorld(true);
        stats.merged += bin.length;
        stats.into++;
      }
    }
  }
  return stats;
}

// A caster can stand in as bare positions only if its material neither moves its vertices nor cuts holes in it
function proxyableMaterial(mat) {
  return !!mat && !Array.isArray(mat) && !mat.transparent && !(mat.alphaTest > 0) && !mat.alphaMap &&
    !mat.positionNode && !mat.castShadowPositionNode && !mat.castShadowNode && !mat.alphaTestNode &&
    !mat.maskNode && !mat.maskShadowNode && !mat.depthNode && !mat.displacementMap;
}

// Splits an instanced mesh into cells in place of the original (the first chunk compiles the pipeline every chunk of
// the mesh shares, main.js)
function replaceWithChunks(mesh, cell, keyOf = null) {
  const parent = mesh.parent;
  const chunks = chunkInstancedMesh(mesh, cell, keyOf);
  parent.remove(mesh);
  chunks.forEach((chunk, k) => {
    parent.add(chunk);
    if (k > 0) chunk.userData.sharesPipelineWith = chunks[0];
    chunk.updateMatrixWorld(true);
  });
  return chunks;
}

// A plain mesh's triangles cut into `cell` x `cell` m squares of the world (by each triangle's centre), one mesh per
// square in the same material, so each scene render (the view and every shadow cascade) can skip the squares outside
// its frustum. The same triangles, so the same pixels; the first piece compiles the pipeline the others share (main.js)
const _t0 = new THREE.Vector3(), _t1 = new THREE.Vector3(), _t2 = new THREE.Vector3(), _identity = new THREE.Matrix4();
// Vector3.fromBufferAttribute(snorm16 attribute, i).applyMatrix4(m) written out on the arrays (e = m.elements): getX's denormalize
// (value / 32767, at least -1), then applyMatrix4's sums times its w, in the same order, so the same numbers
function applySnorm(P, k, e, out) {
  const x = Math.max(P[k] / 32767, -1), y = Math.max(P[k + 1] / 32767, -1), z = Math.max(P[k + 2] / 32767, -1);
  const w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15]);
  out.set((e[0] * x + e[4] * y + e[8] * z + e[12]) * w, (e[1] * x + e[5] * y + e[9] * z + e[13]) * w, (e[2] * x + e[6] * y + e[10] * z + e[14]) * w);
}

function splitMeshIntoCells(mesh, cell, keyOf = null) {
  const parent = mesh.parent;
  const src = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
  const pos = src.attributes.position;
  const byKey = new Map();
  // (a mesh in world coordinates with plain float positions, like the city-wide batches: the centres straight from the array,
  // the very same sums as through an identity matrix)
  const raw = !pos.normalized && pos.itemSize === 3 && pos.array instanceof Float32Array && mesh.matrixWorld.equals(_identity) ? pos.array : null;
  for (let t = 0; t + 2 < pos.count; t += 3) {
    let cx, cz;
    if (raw) {
      const i = t * 3;
      cx = (raw[i] + raw[i + 3] + raw[i + 6]) / 3; cz = (raw[i + 2] + raw[i + 5] + raw[i + 8]) / 3;
    } else {
      _t0.fromBufferAttribute(pos, t).applyMatrix4(mesh.matrixWorld);
      _t1.fromBufferAttribute(pos, t + 1).applyMatrix4(mesh.matrixWorld);
      _t2.fromBufferAttribute(pos, t + 2).applyMatrix4(mesh.matrixWorld);
      cx = (_t0.x + _t1.x + _t2.x) / 3; cz = (_t0.z + _t1.z + _t2.z) / 3;
    }
    const key = keyOf ? keyOf(cx, cz) : Math.floor(cx / cell) + ',' + Math.floor(cz / cell);
    let list = byKey.get(key);
    if (!list) byKey.set(key, (list = []));
    list.push(t);
  }
  if (byKey.size < 2) return [mesh];
  const attrs = Object.entries(src.attributes);
  const pieces = [];
  for (const tris of byKey.values()) {
    const geo = new THREE.BufferGeometry();
    for (const [name, a] of attrs) {
      const s = a.itemSize, arr = new a.array.constructor(tris.length * 3 * s);
      tris.forEach((t, j) => arr.set(a.array.subarray(t * s, (t + 3) * s), j * 3 * s));
      geo.setAttribute(name, new THREE.BufferAttribute(arr, s, a.normalized));
    }
    computeBoundingSphereFast(geo);
    computeBoundingBoxFast(geo);
    const piece = new THREE.Mesh(geo, mesh.material);
    copyObjectState(piece, mesh);
    pieces.push(piece);
  }
  parent.remove(mesh);
  pieces.forEach((piece, k) => {
    parent.add(piece);
    if (k > 0) piece.userData.sharesPipelineWith = pieces[0];
    piece.updateMatrixWorld(true);
  });
  if (src !== mesh.geometry) src.dispose();
  mesh.geometry.dispose();
  return pieces;
}

/**
 * Sets up the culling of the static city under `roots` (Object3Ds). `shadow` is the SunLightShadow whose cascade
 * cameras render the shadow stand-ins (none are made without it). Returns stats; the culling itself runs in
 * updateSceneCulling().
 */
// options.append: more roots joining a city already set up (main.js assembleParkDetail: the park, built after the city was on
// screen): their meshes are chunked, stood in for and culled as these were, added to the lists the frame reads; the far band is left
// as it was
function setupSceneCulling(scene, roots, shadow = null, options = {}) {
  scene.updateMatrixWorld(true);
  const stats = { chunkedMeshes: 0, chunks: 0, proxiedMeshes: 0, proxies: 0, proxyTriangles: 0 };
  const culled = [];

  // 0. Many small cells of one kind merged (see mergeSmallMeshes) under the roots (the cycle tracks' pavement symbols,
  //    once merged at the scene's top level, are road-paint.js's cells now)
  const parents = [];
  for (const root of roots) root.traverse((o) => { if (o.children.length) parents.push(o); });
  const merge = mergeSmallMeshes(parents);
  // (a bigger map's far band: its city-wide meshes cut at today's city's edge first, see splitFarBand)
  stats.bandSplit = options.append ? 0 : splitFarBand(roots);
  stats.mergedMeshes = merge.merged;
  stats.mergedInto = merge.into;

  // 1. Small props: chunked & distance culled; and meshes already cut into cells that set their own cull distance
  //    (road-paint.js: userData.cullDistance, as is, and cullFixed: kept there by the quality net too, since their
  //    material fades out to it; mrdoob's 997185d)
  const chunkable = [];
  const largeMeshes = []; // kept at any distance: cut into cells for the view frustum alone (see the end)
  for (const root of roots) {
    root.traverse((o) => {
      if (!o.isInstancedMesh && isStaticMesh(o) && o.userData.cullDistance > 0) {
        if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
        const sphere = o.geometry.boundingSphere.clone().applyMatrix4(o.matrixWorld);
        culled.push({ mesh: o, x: sphere.center.x, y: sphere.center.y, z: sphere.center.z, r: sphere.radius, d: o.userData.cullDistance, fixed: !!o.userData.cullFixed });
        return;
      }
      if (!o.isInstancedMesh || !isStaticMesh(o) || o.count < 64 || o.count !== o.instanceMatrix.count) return;
      if (o.count * triangleCount(o.geometry) < 40000) return;
      if (!o.boundingSphere) o.computeBoundingSphere();
      if (o.boundingSphere.radius < 1500) return;
      chunkable.push(o);
    });
  }
  for (const mesh of chunkable) {
    // unlit (glowing) props, like signal lenses & lamp bulbs, read from much further away at night
    const glow = mesh.material.isMeshBasicNodeMaterial || mesh.material.type === 'MeshBasicNodeMaterial' ? 3 : 1;
    let cullDist = Math.max(CULL_MIN, instanceSize(mesh) * CULL_PER_METRE * glow);
    cullDist = cullDist > CULL_MAX ? Infinity : cullDist * Q.cull;
    let cell = Number.isFinite(cullDist) ? Math.min(600, Math.max(250, cullDist * 0.5)) : 0;
    // a mesh may set its own (street-props.js: John's dense, detailed props go much sooner, in small cells)
    if (mesh.userData.cullDistance) {
      cullDist = mesh.userData.cullDistance * Q.cull;
      cell = mesh.userData.cullCell || Math.max(40, cullDist * 0.5);
    }
    if (!cell) { // big things (sidewalk slabs, light pools...) are never distance culled
      largeMeshes.push(mesh);
      continue;
    }
    const chunks = replaceWithChunks(mesh, cell);
    for (const chunk of chunks) {
      const sphere = chunk.boundingSphere.clone().applyMatrix4(chunk.matrixWorld);
      culled.push({ mesh: chunk, x: sphere.center.x, y: sphere.center.y, z: sphere.center.z, r: sphere.radius, d: cullDist });
    }
    stats.chunkedMeshes++;
    stats.chunks += chunks.length;
  }

  // 1b. The big static casters that can have no stand-in below (a masked material: the kerbs, cut round the ponds and
  //     the decks) in STATIC_CELL squares: merged city-wide, the kerbs' ~0.4M triangles went into both shadow cascades
  //     from every view, as one piece reaches every cascade's frustum (st-z51b). (500 m squares cut the shadow pass as
  //     well but added ~170 draws to the view, +1 ms of render submission on the M4 mini)
  if (shadow) {
    const big = [];
    for (const root of roots) {
      root.traverse((o) => {
        if (!o.castShadow || o.isInstancedMesh || !isStaticMesh(o) || Array.isArray(o.material) || proxyableMaterial(o.material)) return;
        const g = o.geometry;
        if (g.groups.length || g.morphAttributes.position || triangleCount(g) < 20000) return;
        if (!g.boundingSphere) g.computeBoundingSphere();
        if (g.boundingSphere.radius * o.matrixWorld.getMaxScaleOnAxis() > 600) big.push(o);
      });
    }
    for (const o of big) {
      const pieces = splitMeshIntoCells(o, STATIC_CELL);
      if (pieces.length > 1) { stats.cellCasters = (stats.cellCasters || 0) + 1; stats.cellCasterPieces = (stats.cellCasterPieces || 0) + pieces.length; }
    }
  }

  // 2. Shadow stand-ins for the big static casters
  const cams = [];
  if (shadow && typeof shadow.getCamera === 'function') {
    const count = typeof shadow.getViewportCount === 'function' ? shadow.getViewportCount() : 2;
    for (let i = 0; i < count; i++) {
      const cam = shadow.getCamera(i);
      if (cam && cam.layers) cams.push(cam);
    }
  }
  if (cams.length) {
    const instancedBySig = new Map(); // geometry signature + face side -> { geometry, material, cells: Map(key -> [matrices]) }
    const triCells = new Map(); // face side -> Map(key -> number[] world positions)
    const triChunks = new Map(); // face side -> Map(key -> Float32Array[] world positions (whole runs of triangles, as they were given))
    const proxyMaterials = new Map();
    const proxyMaterial = (side) => {
      let m = proxyMaterials.get(side);
      if (!m) {
        m = new THREE.MeshBasicNodeMaterial({ side: side.side, color: 0x000000 });
        m.shadowSide = side.shadowSide;
        m.name = 'ShadowProxy';
        proxyMaterials.set(side, m);
      }
      return m;
    };
    const sideKeys = new Map();
    const sideOf = (mat) => {
      const k = mat.side + ',' + mat.shadowSide;
      let s = sideKeys.get(k);
      if (!s) sideKeys.set(k, (s = { side: mat.side, shadowSide: mat.shadowSide }));
      return s;
    };
    const cellKey = (x, z) => Math.floor(x / PROXY_CELL) + ',' + Math.floor(z / PROXY_CELL);

    const sources = [];
    const cullDistances = new Map(culled.map((c) => [c.mesh, c.d]));
    for (const root of roots) {
      root.traverse((o) => {
        if (!o.castShadow || !isStaticMesh(o) || !proxyableMaterial(o.material)) return;
        if (o.isInstancedMesh && o.count !== o.instanceMatrix.count) return;
        // Opt-ins (userData.shadowStandIn: true, or a coarser BufferGeometry to cast with; mrdoob's c4ab18f & 0630114):
        // the thin poles' chunks (street-details.js, pedestrian-signals.js) each fall under the size limits below, and
        // cast the same shadow with far fewer triangles. Only for props kept out to the shadow cascades' reach: a stand-in
        // is never distance culled with its source chunk (UP-2), so a chunk culled within the shadows' reach casts itself
        if (OPT_INS && o.userData.shadowStandIn && keptToShadowReach(cullDistances.get(o) ?? Infinity)) {
          sources.push(o);
          return;
        }
        // a distance-culled mesh never gets a stand-in, which is never culled: hidden, it would still cast (the road
        // paint's cells, userData.cullDistance, are big enough to qualify below if they ever cast)
        if (cullDistances.has(o)) return;
        const tris =triangleCount(o.geometry) * (o.isInstancedMesh ? o.count : 1);
        if (tris < 20000) return;
        let radius;
        if (o.isInstancedMesh) {
          if (!o.boundingSphere) o.computeBoundingSphere();
          radius = o.boundingSphere.radius;
        } else {
          if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
          radius = o.geometry.boundingSphere.radius * o.matrixWorld.getMaxScaleOnAxis();
        }
        if (radius > 600) sources.push(o);
      });
    }

    const standSeen = new Set(); // (a world-cell stand-in is added once, though the pieces a far band cut a mesh into each carry it)
    for (const o of sources) {
      const side = sideOf(o.material);
      const SI = OPT_INS ? o.userData.shadowStandIn : null;
      if (SI && SI.worldCells) {
        if (standSeen.has(SI)) { o.castShadow = false; stats.proxiedMeshes++; continue; }
        standSeen.add(SI);
      }
      // (st-ndw9.22: a stand-in made ahead as world-space triangles per 500 m cell, { worldCells: [{ sx, sz, pos: Float32Array }] }, by the
      // worker that built the massing cells and by the roofs: added as they are, no walk over their triangles here)
      if (SI && SI.worldCells) {
        let bySide = triChunks.get(side);
        if (!bySide) triChunks.set(side, (bySide = new Map()));
        for (const c of SI.worldCells) {
          if (!c.pos.length) continue;
          const key = cellKey((c.sx + 0.5) * 500, (c.sz + 0.5) * 500);
          let list = bySide.get(key);
          if (!list) bySide.set(key, (list = []));
          list.push(c.pos);
        }
        o.castShadow = false;
        stats.proxiedMeshes++;
        continue;
      }
      const geo = SI?.isBufferGeometry ? SI : o.geometry;
      if (o.isInstancedMesh) {
        const pos = geo.attributes.position;
        if (!geo.boundingBox) geo.computeBoundingBox();
        const bb = geo.boundingBox;
        const sig = [pos.count, geo.index ? geo.index.count : -1, bb.min.toArray().map((v) => v.toFixed(3)), bb.max.toArray().map((v) => v.toFixed(3)), side.side, side.shadowSide].join('|');
        let entry = instancedBySig.get(sig);
        if (!entry) {
          const g = new THREE.BufferGeometry();
          g.setIndex(geo.index);
          g.setAttribute('position', pos);
          entry = { geometry: g, material: proxyMaterial(side), cells: new Map() };
          instancedBySig.set(sig, entry);
        }
        const e = o.instanceMatrix.array;
        for (let i = 0; i < o.count; i++) {
          _wm.multiplyMatrices(o.matrixWorld, _m.fromArray(e, i * 16));
          const key = cellKey(_wm.elements[12], _wm.elements[14]);
          let list = entry.cells.get(key);
          if (!list) entry.cells.set(key, (list = []));
          list.push(..._wm.elements);
        }
      } else {
        let bySide = triCells.get(side);
        if (!bySide) triCells.set(side, (bySide = new Map()));
        const pos = geo.attributes.position;
        const idx = geo.index;
        const start = geo.drawRange.start;
        const end = Math.min(idx ? idx.count : pos.count, start + geo.drawRange.count);
        // (the massing cells' snorm16 positions, 4 million vertices with the drawn presets: the same arithmetic as the vector calls
        // below, straight from the arrays: denormalize (value / 32767, at least -1) then applyMatrix4's sums and its w)
        const fast = idx && idx.array && pos.normalized && pos.array instanceof Int16Array && !pos.isInterleavedBufferAttribute ? { P: pos.array, I: idx.array, n: pos.itemSize, e: o.matrixWorld.elements } : null;
        // (a mesh in world coordinates with plain float positions and no index, like the city-wide batches: its triangles' centres straight
        // from the array, the same sums as through an identity matrix, and each run of triangles in one cell handed over as it stands)
        if (!idx && !pos.normalized && pos.itemSize === 3 && !pos.isInterleavedBufferAttribute && pos.array instanceof Float32Array && o.matrixWorld.equals(_identity)) {
          const P = pos.array;
          let chunks = triChunks.get(side);
          if (!chunks) triChunks.set(side, (chunks = new Map()));
          let runKey = null, runStart = 0;
          const flush = (stop) => {
            if (runKey === null || stop <= runStart) return;
            let list = chunks.get(runKey);
            if (!list) chunks.set(runKey, (list = []));
            list.push(P.subarray(runStart * 9, stop * 9));
          };
          const tris = Math.floor(end / 3);
          for (let k = Math.floor(start / 3); k < tris; k++) {
            const i = k * 9;
            const key = cellKey((P[i] + P[i + 3] + P[i + 6]) / 3, (P[i + 2] + P[i + 5] + P[i + 8]) / 3);
            if (key !== runKey) { flush(k); runKey = key; runStart = k; }
          }
          flush(tris);
          o.castShadow = false;
          stats.proxiedMeshes++;
          continue;
        }
        for (let t = start; t + 2 < end; t += 3) {
          if (fast) {
            applySnorm(fast.P, fast.I[t] * fast.n, fast.e, _a);
            applySnorm(fast.P, fast.I[t + 1] * fast.n, fast.e, _b);
            applySnorm(fast.P, fast.I[t + 2] * fast.n, fast.e, _c);
          } else {
          const i0 = idx ? idx.getX(t) : t;
          const i1 = idx ? idx.getX(t + 1) : t + 1;
          const i2 = idx ? idx.getX(t + 2) : t + 2;
          _a.fromBufferAttribute(pos, i0).applyMatrix4(o.matrixWorld);
          _b.fromBufferAttribute(pos, i1).applyMatrix4(o.matrixWorld);
          _c.fromBufferAttribute(pos, i2).applyMatrix4(o.matrixWorld);
          }
          const key = cellKey((_a.x + _b.x + _c.x) / 3, (_a.z + _b.z + _c.z) / 3);
          let list = bySide.get(key);
          if (!list) bySide.set(key, (list = []));
          list.push(_a.x, _a.y, _a.z, _b.x, _b.y, _b.z, _c.x, _c.y, _c.z);
        }
      }
      o.castShadow = false;
      stats.proxiedMeshes++;
    }

    // The stand-ins live in one group: hidden while the view renders (they only draw in the shadow cascades, so
    // three's walk of the view's scene skips ~1,400 of them) and never touched by the per-frame matrix walk
    const proxyGroup = new THREE.Group();
    proxyGroup.name = 'ShadowProxies';
    const firstProxy = new Map(); // material + kind -> the stand-in that compiles their shared pipeline
    const addProxy = (mesh, tris) => {
      mesh.name = 'ShadowProxy';
      mesh.layers.set(SHADOW_PROXY_LAYER);
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      mesh.frustumCulled = true;
      mesh.userData.shadowProxy = true;
      const kind = mesh.material.uuid + (mesh.isInstancedMesh ? ':i' : ':m');
      if (firstProxy.has(kind)) mesh.userData.sharesPipelineWith = firstProxy.get(kind);
      else firstProxy.set(kind, mesh);
      proxyGroup.add(mesh);
      stats.proxies++;
      stats.proxyTriangles += tris;
    };
    for (const entry of instancedBySig.values()) {
      const tris = triangleCount(entry.geometry);
      for (const list of entry.cells.values()) {
        const n = list.length / 16;
        const mesh = new THREE.InstancedMesh(entry.geometry, entry.material, n);
        mesh.instanceMatrix.array.set(list);
        mesh.computeBoundingSphere();
        addProxy(mesh, tris * n);
      }
    }
    for (const side of new Set([...triCells.keys(), ...triChunks.keys()])) {
      const bySide = triCells.get(side) || new Map(), byChunks = triChunks.get(side) || new Map();
      for (const key of new Set([...bySide.keys(), ...byChunks.keys()])) {
        const list = bySide.get(key) || [], chunks = byChunks.get(key) || [];
        let total = list.length;
        for (const c of chunks) total += c.length;
        const all = new Float32Array(total);
        let at = 0;
        for (const c of chunks) { all.set(c, at); at += c.length; }
        if (list.length) all.set(list, at);
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(all, 3));
        g.computeBoundingSphere();
        addProxy(new THREE.Mesh(g, proxyMaterial(side)), total / 9);
      }
    }
    for (const SI of standSeen) SI.worldCells = []; // (the cell proxies hold the triangles now: the 40 MB of the stand-ins' own copies go)
    for (const cam of cams) cam.layers.enable(SHADOW_PROXY_LAYER);
    // ...gathered into PROXY_BUCKET squares: a cascade's render tests the ~100 buckets against its frustum and walks
    // only the stand-ins of the few it touches, instead of walking & testing all ~1,400 (in both cascades, every frame)
    const proxyBuckets = bucketProxies(proxyGroup);
    stats.proxyBuckets = proxyBuckets.length;
    scene.add(proxyGroup);
    proxyGroup.updateMatrixWorld(true);
    proxyGroup.updateMatrixWorld = () => {};
    const shadowCams = new Set(cams);
    const before = scene.onBeforeRender;
    scene.onBeforeRender = function (renderer, s, camera, ...rest) {
      const shadowPass = shadowCams.has(camera);
      proxyGroup.visible = shadowPass;
      // (the warm-up frame draws every bucket: it compiles the stand-ins' pipelines)
      if (shadowPass && state.started) {
        _pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        _frustum.setFromProjectionMatrix(_pm, camera.coordinateSystem, camera.reversedDepth);
        for (const b of proxyBuckets) b.group.visible = _frustum.intersectsSphere(b.sphere);
      }
      return before.call(this, renderer, s, camera, ...rest);
    };
  }

  // 3. The big batches kept at any distance that cast no shadow (the casters have their stand-ins above): cells of a
  //    kilometre the view frustum can skip, with no per-frame distance checks (mrdoob's 539289a)
  for (const mesh of largeMeshes) {
    if (mesh.castShadow) continue;
    const chunks = replaceWithChunks(mesh, STATIC_CELL * (Q.staticCell || 1));
    stats.chunkedMeshes++;
    stats.chunks += chunks.length;
  }

  state.culled = options.append ? state.culled.concat(culled) : culled;
  const buckets = bucketCulled(culled); // (only the new chunks: the earlier ones are in their buckets already)
  // options.hold: the new chunks and buckets stay as they are (visible, or hidden by the caller) until releaseCullingHold(stats): the
  // caller is warming them a few at a time, and the per-frame distance test would hide the far ones before they were drawn once
  if (options.hold) { for (const c of culled) c.hold = true; for (const b of buckets) b.hold = true; stats.held = { entries: culled, buckets }; }
  state.buckets = options.append && state.buckets ? state.buckets.concat(buckets) : buckets;
  stats.buckets = state.buckets.length;
  if (!options.append) setupFarBand(scene, roots, new Set(culled.map((c) => c.mesh)), stats);
  return stats;
}

const state = { culled: [], buckets: null, started: false };

// 4. A bigger map's far band (city-config.js FAR_BAND, st-bz1o): the city beyond today's detailed city (north of Bloor,
//    east of the Don) in 1 km cells, each cell's meshes in one group per parent, hidden beyond FAR_BAND.distance of the
//    camera, where the far city (surroundings.js: its band buildings, the terrain's painted ground) shows instead, as it
//    does beyond today's map. The city-wide meshes reaching into the band are cut into the cells first (their core part
//    stays as it was). So the views from downtown draw and walk what they did on today's map
const band = { cells: [], last: null };
const bandBox = new THREE.Box3();
function bandBounds(o) {
  if (o.isInstancedMesh) {
    o.computeBoundingBox();
    bandBox.copy(o.boundingBox);
  } else {
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    bandBox.copy(o.geometry.boundingBox);
  }
  return bandBox.applyMatrix4(o.matrixWorld);
}
// (not the terrain, which carries the far city's painted ground over the band, nor the water: the lake and the rivers
// have nothing standing in for them)
const bandKept = (o) => /lake|water|pond|stream|river/i.test(o.name || '');
function bandCandidates(roots, skip = null) {
  const list = [];
  for (const root of roots) {
    if (root.name === 'Terrain') continue;
    root.traverse((o) => {
      if ((skip && skip.has(o)) || !isStaticMesh(o) || o.isBatchedMesh || o.userData.shadowProxy || bandKept(o)) return;
      if (o.isInstancedMesh && o.count !== o.instanceMatrix.count) return;
      list.push(o);
    });
  }
  return list;
}
// Before the steps above: every city-wide mesh reaching from today's city into the band is cut in two regions, its
// core part (whole, as today's map has it, so the steps above treat it as they always did) and the band's 1 km cells
// (userData.farBand, which the steps' own chunks and pieces inherit)
// A mesh's userData as a family key: its values, objects (a shadow stand-in, a shared array) by identity
const objectIds = new WeakMap();
let nextObjectId = 1;
function userDataKey(ud) {
  return Object.keys(ud).sort().map((k) => {
    const v = ud[k];
    if (v === null || typeof v !== 'object' && typeof v !== 'function') return k + '=' + String(v);
    if (!objectIds.has(v)) objectIds.set(v, nextObjectId++);
    return k + '#' + objectIds.get(v);
  }).join(';');
}
function splitFarBand(roots) {
  const B = window.CITY.FAR_BAND;
  if (!B) return 0;
  const C = B.cell, core = B.core;
  // (numbers: per triangle, millions of them; -1 today's city, else the band cell)
  const regionKey = (x, z) => (B.inCore(x, z) ? -1 : Math.floor(x / C) * 100000 + Math.floor(z / C));
  const touchesCore = (b) => b.max.x > core.x0 && b.min.x < core.x1 && b.max.z > core.z0 && b.min.z < core.z1;
  const inCoreOnly = (b) => b.min.x >= core.x0 && b.max.x <= core.x1 && b.min.z >= core.z0 && b.max.z <= core.z1;
  let split = 0;
  // a piece's region from one of its triangles' (or instances') centre, as regionKey cut it: an L-shaped piece round a
  // corner of today's city has its box's centre inside it
  const at = new THREE.Vector3();
  const mark = (pieces) => {
    for (const p of pieces) {
      if (p.isInstancedMesh) {
        const m = p.instanceMatrix.array;
        at.set(m[12], m[13], m[14]).applyMatrix4(p.matrixWorld);
      } else {
        const pos = p.geometry.attributes.position;
        _t0.fromBufferAttribute(pos, 0).applyMatrix4(p.matrixWorld);
        _t1.fromBufferAttribute(pos, 1).applyMatrix4(p.matrixWorld);
        _t2.fromBufferAttribute(pos, 2).applyMatrix4(p.matrixWorld);
        at.copy(_t0).add(_t1).add(_t2).divideScalar(3);
      }
      p.userData.farBand = !B.inCore(at.x, at.z);
      if (p.userData.farBand) p.userData.bandCell = [Math.floor(at.x / C), Math.floor(at.z / C)];
    }
  };
  const plain = (o) => !o.isInstancedMesh && !Array.isArray(o.material) && !o.geometry.groups.length && !Object.keys(o.geometry.morphAttributes).length &&
    !Object.values(o.geometry.attributes).some((a) => a.isInterleavedBufferAttribute || a.isInstancedBufferAttribute);
  // A city-wide batch built in strips (city-grid.js mergeInto: 300 islands a mesh, in the bigger map's order) is cut as
  // one: its core part one mesh, as many draws as today's strips or fewer, and one piece per band cell, not one per strip
  const families = new Map();
  for (const o of bandCandidates(roots)) {
    if (!plain(o)) continue;
    const g = o.geometry;
    const key = [o.parent.uuid, o.name, o.material.uuid, o.castShadow, o.receiveShadow, o.renderOrder, o.layers.mask, userDataKey(o.userData),
      ...Object.keys(g.attributes).sort().map((k) => `${k}:${g.attributes[k].itemSize}:${g.attributes[k].array.constructor.name}:${g.attributes[k].normalized}`)].join('|');
    (families.get(key) || families.set(key, []).get(key)).push(o);
  }
  const done = new Set();
  let families_ = 0;
  for (const list of families.values()) {
    if (list.length < 2 || !list.every((o) => o.matrixWorld.equals(list[0].matrixWorld))) continue;
    const boxes = list.map((o) => bandBounds(o).clone());
    if (!boxes.some((b) => !b.isEmpty() && touchesCore(b) && !inCoreOnly(b))) continue;
    if (!boxes.some((b) => !b.isEmpty() && touchesCore(b))) continue;
    const pieces = splitFamilyIntoRegions(list, regionKey, (o) => (inCoreOnly(bandBounds(o)) ? -1 : null));
    mark(pieces);
    for (const o of list) done.add(o);
    families_++;
  }
  splitFarBand.families = families_;
  for (const o of bandCandidates(roots)) {
    if (done.has(o)) continue;
    const b = bandBounds(o);
    if (b.isEmpty() || inCoreOnly(b) || !touchesCore(b)) continue;
    const g = o.geometry;
    let pieces = null;
    if (o.isInstancedMesh) pieces = replaceWithChunks(o, C, regionKey);
    else if (!Array.isArray(o.material) && !g.groups.length && !Object.keys(g.morphAttributes).length &&
      !Object.values(g.attributes).some((a) => a.isInterleavedBufferAttribute || a.isInstancedBufferAttribute)) pieces = splitMeshIntoCells(o, C, regionKey);
    if (!pieces || pieces.length < 2) continue;
    mark(pieces);
    split++;
  }
  return split;
}
// After them: each band cell's meshes (the cut ones' band pieces, and whatever stands wholly outside today's city) into
// one group per parent, which updateFarBand shows within reach of the camera, its far-city stand-ins beyond
function setupFarBand(scene, roots, alreadyCulled, stats) {
  const B = window.CITY.FAR_BAND;
  if (!B) return;
  const C = B.cell, core = B.core;
  const touchesCore = (b) => b.max.x > core.x0 && b.min.x < core.x1 && b.max.z > core.z0 && b.min.z < core.z1;
  const cells = new Map();
  for (const o of bandCandidates(roots, alreadyCulled)) {
    const b = bandBounds(o), mx = (b.min.x + b.max.x) / 2, mz = (b.min.z + b.max.z) / 2;
    // (a mesh reaching into today's city stays drawn; a cut piece is in the band by its triangles' or instances' centres)
    if (o.userData.farBand === false || (o.userData.farBand === undefined && touchesCore(b))) continue;
    const [i, j] = o.userData.bandCell || [Math.floor(mx / C), Math.floor(mz / C)], key = i + ',' + j;
    let cell = cells.get(key);
    if (!cell) cells.set(key, (cell = { i, j, x: (i + 0.5) * C, z: (j + 0.5) * C, byParent: new Map(), groups: [], standIns: [] }));
    let list = cell.byParent.get(o.parent);
    if (!list) cell.byParent.set(o.parent, (list = []));
    list.push(o);
  }
  let moved = 0;
  for (const cell of cells.values()) {
    for (const [parent, list] of cell.byParent) {
      const group = new THREE.Group();
      group.name = (parent.name || 'City') + 'Band';
      const set = new Set(list);
      parent.children = parent.children.filter((o) => !set.has(o));
      for (const o of list) { o.parent = group; group.children.push(o); }
      group.parent = parent;
      parent.children.push(group);
      group.updateMatrixWorld(true);
      cell.groups.push(group);
      moved += list.length;
    }
    cell.byParent = null;
  }
  scene.traverse((o) => {
    const s = o.userData.bandStandIn;
    if (!s) return;
    const key = s.i + ',' + s.j;
    let cell = cells.get(key);
    if (!cell) cells.set(key, (cell = { i: s.i, j: s.j, x: (s.i + 0.5) * C, z: (s.j + 0.5) * C, groups: [], standIns: [] }));
    cell.standIns.push(o);
  });
  // whole groups that ask for it (subway.js's open cuts: not in the culling roots) and stand wholly beyond today's city
  const groupBox = new THREE.Box3(), meshBox = new THREE.Box3();
  let bandGroups = 0;
  scene.traverse((o) => {
    if (!o.userData.farBandGroup) return;
    groupBox.makeEmpty();
    o.updateMatrixWorld(true);
    o.traverse((m) => {
      if (!m.isMesh) return;
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      meshBox.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld);
      if ([meshBox.min.x, meshBox.min.z, meshBox.max.x, meshBox.max.z].every(Number.isFinite)) groupBox.union(meshBox);
    });
    if (groupBox.isEmpty() || touchesCore(groupBox)) return;
    const i = Math.floor((groupBox.min.x + groupBox.max.x) / 2 / C), j = Math.floor((groupBox.min.z + groupBox.max.z) / 2 / C), key = i + ',' + j;
    let cell = cells.get(key);
    if (!cell) cells.set(key, (cell = { i, j, x: (i + 0.5) * C, z: (j + 0.5) * C, groups: [], standIns: [] }));
    cell.groups.push(o);
    bandGroups++;
  });
  band.cells = [...cells.values()];
  // within reach: the cell's nearest point within FAR_BAND.distance of the camera
  band.reach = B.distance;
  band.half = C / 2;
  Object.assign(stats, { bandCells: band.cells.length, bandMeshes: moved, bandSplit: stats.bandSplit || 0, bandFamilies: splitFarBand.families || 0, bandGroups,
    bandStandIns: band.cells.reduce((n, c) => n + c.standIns.length, 0) });
}
// Per frame (once started): each band cell's city within reach of the camera, its far-city stand-in otherwise
function updateFarBand(x, z) {
  for (const c of band.cells) {
    const h = band.half;
    const near = Math.hypot(Math.max(Math.abs(c.x - x) - h, 0), Math.max(Math.abs(c.z - z) - h, 0)) < band.reach;
    if (c.near === near) continue;
    c.near = near;
    for (const g of c.groups) g.visible = near;
    for (const s of c.standIns) s.visible = !near;
  }
}

const PROXY_BUCKET = 1000;
const _pm = new THREE.Matrix4();
const _frustum = new THREE.Frustum();
// The shadow stand-ins (world-space children of `group`) regrouped by square, each bucket with a sphere round its own
function bucketProxies(group) {
  const byKey = new Map();
  for (const mesh of group.children) {
    const s = mesh.isInstancedMesh ? mesh.boundingSphere : mesh.geometry.boundingSphere; // (both computed when made)
    const key = Math.floor(s.center.x / PROXY_BUCKET) + ',' + Math.floor(s.center.z / PROXY_BUCKET);
    let b = byKey.get(key);
    if (!b) byKey.set(key, (b = { meshes: [], spheres: [] }));
    b.meshes.push(mesh);
    b.spheres.push(s);
  }
  const buckets = [];
  group.children.length = 0;
  for (const b of byKey.values()) {
    const g = new THREE.Group();
    g.name = 'ShadowProxyBucket';
    g.parent = group;
    group.children.push(g);
    for (const mesh of b.meshes) {
      mesh.parent = g;
      g.children.push(mesh);
    }
    const box = new THREE.Box3();
    for (const s of b.spheres) {
      box.expandByPoint(_a.copy(s.center).subScalar(s.radius));
      box.expandByPoint(_a.copy(s.center).addScalar(s.radius));
    }
    const sphere = new THREE.Sphere();
    box.getBoundingSphere(sphere);
    for (const s of b.spheres) sphere.radius = Math.max(sphere.radius, sphere.center.distanceTo(s.center) + s.radius);
    buckets.push({ group: g, sphere });
  }
  return buckets;
}

// The culled chunks gathered into groups of BUCKET x BUCKET m under their parent, so
// a far group hides whole and three's scene walk skips it. CityStreetProps alone holds ~8,400 chunks, nearly all hidden,
// which every scene render (the view & the two shadow cascades) otherwise visits one by one
const BUCKET = 600;
function bucketCulled(culled) {
  const byKey = new Map();
  for (const c of culled) {
    const parent = c.mesh.parent;
    if (!parent) continue;
    const key = parent.uuid + ':' + Math.floor(c.x / BUCKET) + ',' + Math.floor(c.z / BUCKET);
    let b = byKey.get(key);
    if (!b) byKey.set(key, (b = { parent, entries: [] }));
    b.entries.push(c);
  }
  const moved = new Map(); // parent -> Set of moved chunks
  const buckets = [];
  for (const b of byKey.values()) {
    const group = new THREE.Group();
    group.name = (b.parent.name || 'Chunks') + 'Bucket';
    let cx = 0, cz = 0;
    for (const c of b.entries) { cx += c.x; cz += c.z; }
    cx /= b.entries.length;
    cz /= b.entries.length;
    let r = 0, dMax = 0;
    for (const c of b.entries) {
      r = Math.max(r, Math.hypot(c.x - cx, c.z - cz) + c.r);
      dMax = Math.max(dMax, c.d);
      // (a plain move, not remove() & add(): removing 8,400 children one by one from one array is quadratic)
      let set = moved.get(b.parent);
      if (!set) moved.set(b.parent, (set = new Set()));
      set.add(c.mesh);
      c.mesh.parent = group;
      group.children.push(c.mesh);
    }
    group.parent = b.parent;
    buckets.push({ group, parent: b.parent, x: cx, z: cz, r, dMax, fixed: b.entries.some((c) => c.fixed), entries: b.entries });
  }
  for (const [parent, set] of moved) parent.children = parent.children.filter((o) => !set.has(o));
  for (const b of buckets) b.parent.children.push(b.group);
  return buckets;
}

// Per frame (after the warm-up frame, which must see everything): hide the chunks beyond their cull distance
function updateSceneCulling(cameraPosition) {
  state.started = true;
  const { x, y, z } = cameraPosition;
  if (band.cells.length) updateFarBand(x, z);
  const k = Q.dist;
  const cull = (c) => {
    if (c.hold) return c.mesh.visible;
    const dx = c.x - x;
    const dy = c.y - y;
    const dz = c.z - z;
    return (c.mesh.visible = Math.sqrt(dx * dx + dy * dy + dz * dz) - c.r < c.d * (c.fixed ? 1 : k));
  };
  if (!state.buckets) {
    for (const c of state.culled) cull(c);
    return;
  }
  for (const b of state.buckets) {
    if (b.hold) continue;
    if (Math.hypot(b.x - x, b.z - z) - b.r >= b.dMax * (b.fixed ? 1 : k)) {
      b.group.visible = false;
      continue;
    }
    let any = false;
    for (const c of b.entries) if (cull(c)) any = true;
    b.group.visible = any;
  }
}

// The phone tiers (quality.js lean): once the GPU holds a static vertex or index array, its CPU copy only costs memory
// (three keeps it for re-uploads that never come). Only plain attributes not updated since they were built (version 0,
// or 1 after computeVertexNormals; not instanced, not storage, static usage) that the WebGPU backend has already uploaded; the array becomes an empty one
// of the same type (the pipelines read its type, the draws its count). Bounds are computed first (frustum culling
// computes them lazily from the array). Canvases & data textures already uploaded shrink the same way. Returns MB freed
//
// The old array's memory goes at once (freeArray), not at the next major collection: 700 MB of dropped copies used to wait in the heap until V8's
// first major collection, 15 to 55 s after ready, and freeing them then is the 100 to 150 ms freeze of three or four frames (jf-ulv).
function gpuOnlyRaycast() {} // (released: nothing to test the ray against on the CPU)

// Detaches an array's buffer (ArrayBuffer.prototype.transfer(0): the memory is freed now, whoever still held the array sees it empty) when the array is
// the whole of its buffer and `shared` says no other array looks at that buffer. Returns the bytes freed
// (?memAudit=1, for the heap tools only: nothing is detached; each buffer that would have been is remembered weakly, and CITY.memAudit() says how many of them a
// collection has since taken. All of them, when nothing else holds the dropped copies, which is what makes detaching them safe)
const memAudit = typeof location !== 'undefined' && /[?&]memAudit=1\b/.test(location.search);
const auditRefs = [];
function freeArray(arr, shared) {
  if (!arr || !arr.buffer || typeof arr.buffer.transfer !== 'function' || arr.buffer.detached) return 0;
  const b = arr.buffer;
  if (arr.byteOffset !== 0 || arr.byteLength !== b.byteLength || shared.get(b) > 1) return 0;
  const n = b.byteLength;
  if (memAudit) { auditRefs.push({ ref: new WeakRef(b), n }); return 0; }
  try { b.transfer(0); } catch { return 0; }
  return n;
}
function memAuditReport() {
  let alive = 0, aliveMB = 0, total = 0, totalMB = 0;
  for (const r of auditRefs) { total++; totalMB += r.n; if (r.ref.deref()) { alive++; aliveMB += r.n; } }
  return { total, totalMB: Math.round(totalMB / 1048576), alive, aliveMB: Math.round(aliveMB / 1048576) };
}

function releaseCpuCopies(renderer, roots, textures = []) {
  const backend = renderer.backend;
  if (!backend.isWebGPUBackend) return 0;
  let bytes = 0, freed = 0;
  const done = new Set();
  const shared = new Map(); // ArrayBuffer -> how many attributes' arrays (and texture images) look at it
  const see = (arr) => { if (arr && arr.buffer) shared.set(arr.buffer, (shared.get(arr.buffer) || 0) + 1); };
  const counted = new Set();
  const count = (attr) => { if (!attr || counted.has(attr)) return; counted.add(attr); if (attr.isInterleavedBufferAttribute) see(attr.data && attr.data.array); else see(attr.array); };
  const candidates = [];
  const release = (attr) => {
    if (!attr || done.has(attr) || attr.isInterleavedBufferAttribute || attr.isInstancedBufferAttribute ||
      attr.isStorageBufferAttribute || attr.isStorageInstancedBufferAttribute || attr.version > 1 ||
      attr.usage !== THREE.StaticDrawUsage || !attr.array || attr.array.length === 0) return;
    done.add(attr);
    if (backend.get(attr).buffer === undefined) return; // not on the GPU yet: it still needs its data
    const old = attr.array;
    bytes += old.byteLength;
    attr.array = new old.constructor(0);
    candidates.push(old);
  };
  // bounds first, for every geometry: chunks share their source's attributes (scene-culling's chunkInstancedMesh)
  const geos = [], objects = [];
  for (const root of roots) {
    if (!root) continue;
    root.traverse((o) => {
      const g = o.geometry;
      if (!g || !g.isBufferGeometry || g.morphAttributes.position) return;
      if (!g.boundingSphere) computeBoundingSphereFast(g);
      if (!g.boundingBox) computeBoundingBoxFast(g);
      if (o.isInstancedMesh && !o.boundingSphere) o.computeBoundingSphere();
      geos.push(g);
      objects.push(o);
    });
  }
  // every array in the whole scene that looks at a buffer (a mesh outside the roots may share a chunk's attribute, or a view of its buffer)
  const tops = new Set();
  for (const root of roots) { if (!root) continue; let top = root; while (top.parent) top = top.parent; tops.add(top); }
  for (const top of tops) {
    top.traverse((o) => {
      const g = o.geometry;
      if (g && g.isBufferGeometry) { for (const name in g.attributes) count(g.attributes[name]); count(g.index); }
      if (o.isInstancedMesh) { count(o.instanceMatrix); count(o.instanceColor); }
    });
  }
  for (const g of geos) {
    for (const name in g.attributes) release(g.attributes[name]);
    release(g.index);
  }
  // A geometry whose positions (or index) went keeps its count, so three's raycast read the empty array as NaN
  // vertices: hits at NaN distance (st-bz1o.12: the lake & walls straight down over a plaza, on the Eglinton map and
  // the phone tiers). Its vertices are on the GPU only now, so a raycast passes it by, as it does an invisible mesh
  for (const o of objects) {
    const g = o.geometry, p = g.attributes.position;
    if ((p && !p.isInterleavedBufferAttribute && p.array && p.array.length === 0 && p.count > 0) || (g.index && g.index.array.length === 0 && g.index.count > 0)) {
      o.raycast = gpuOnlyRaycast;
    }
  }
  const imageArrays = [];
  for (const t of textures) {
    const img = t && t.image;
    if (!img || t.version === 0 || !backend.get(t).texture) continue;
    if (typeof HTMLCanvasElement !== 'undefined' && img instanceof HTMLCanvasElement && img.width > 1) {
      bytes += img.width * img.height * 4;
      img.width = img.height = 1; // (the texture keeps its size: three only reads the image to upload it)
    } else if (img.data && img.data.byteLength) {
      bytes += img.data.byteLength;
      imageArrays.push(img.data);
      img.data = null;
    }
  }
  for (const a of imageArrays) see(a);
  for (const old of candidates) freed += freeArray(old, shared);
  for (const a of imageArrays) freed += freeArray(a, shared);
  releaseCpuCopies.lastFreedMB = Math.round(freed / 1048576);
  return Math.round(bytes / 1048576);
}

// Instanced meshes drawn whole (frustum culling off: the traffic, streetcars, trains, bike-share bikes, the near
// buildings' details...) still cost three a render object each while they hold no instances, in the view & both shadow
// cascades: ~50 a frame on the waterfront that draw nothing. They now pass the frustum test only while they hold
// instances (count > 0), and are drawn whole then as before. Indirect draws & meshes with callbacks are left alone.
// Returns how many
function gateEmptyInstances(scene) {
  let n = 0;
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  scene.traverse((o) => {
    if (!o.isInstancedMesh || o.frustumCulled || o.geometry.indirect || own(o, 'onBeforeRender') || own(o, 'intersectsFrustum')) return;
    o.frustumCulled = true;
    o.intersectsFrustum = holdsInstances;
    n++;
  });
  return n;
}
function holdsInstances() {
  return this.count > 0;
}

function releaseCullingHold(stats) {
  const h = stats && stats.held;
  if (!h) return;
  for (const c of h.entries) c.hold = false;
  for (const b of h.buckets) b.hold = false;
  stats.held = null;
}

Object.assign(window.CITY, { setupSceneCulling, updateSceneCulling, releaseCullingHold, gateEmptyInstances, SHADOW_PROXY_LAYER, releaseCpuCopies, memAuditReport, applySnorm, computeBoundingBoxFast, computeBoundingSphereFast }); // (applySnorm, the bounds: tests/scene-culling-fast.test.mjs)
})();
