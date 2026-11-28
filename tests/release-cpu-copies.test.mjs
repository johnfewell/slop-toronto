// st-bz1o.12: after scene-culling.js releaseCpuCopies drops a static geometry's CPU copy (the bigger map on every tier,
// the phone tiers on today's), a raycast passes the mesh by instead of reading its empty arrays as NaN vertices; its
// bounds, kept from before, stay finite.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as CORE from '../vendor/three/three.core.js';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

function load() {
  class MeshBasicNodeMaterial extends CORE.MeshBasicMaterial {}
  const window = { CITY: { THREE: { ...CORE, MeshBasicNodeMaterial }, QUALITY: { cull: 1, dist: 1, shadowFar: 1, staticCell: 1 },
    Addons: { mergeGeometries: () => null }, FAR_BAND: null } };
  vm.runInNewContext(read('js/scene-culling.js'), { window, Math, console, Map, Set, Object, Array, Number, Float32Array, Infinity });
  return window.CITY;
}
// a WebGPU backend stand-in on which every attribute has been uploaded
const renderer = { backend: { isWebGPUBackend: true, get: () => ({ buffer: {} }) } };

test('a released mesh is passed by raycasts (no NaN hits) and keeps finite bounds', () => {
  const C = load();
  const root = new CORE.Group();
  root.name = 'CityGround';
  const plaza = new CORE.Mesh(new CORE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2), new CORE.MeshStandardMaterial());
  plaza.name = 'Forecourts';
  const kept = new CORE.Mesh(new CORE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2), new CORE.MeshStandardMaterial());
  kept.name = 'Kept';
  kept.position.y = -1;
  root.add(plaza);
  const scene = new CORE.Scene();
  scene.add(root, kept);
  scene.updateMatrixWorld(true);
  const down = () => new CORE.Raycaster(new CORE.Vector3(60, 60, -50), new CORE.Vector3(0, -1, 0)).intersectObjects(scene.children, true);
  assert.deepEqual(down().map((h) => h.object.name), ['Forecourts', 'Kept'], 'before: both, the plaza 60 m down');
  assert.ok(C.releaseCpuCopies(renderer, [root]) >= 0);
  assert.equal(plaza.geometry.attributes.position.array.length, 0, 'the plaza\'s positions are on the GPU only');
  const hits = down();
  assert.deepEqual(hits.map((h) => h.object.name), ['Kept'], 'after: the released plaza is passed by');
  assert.ok(hits.every((h) => Number.isFinite(h.distance)), 'no NaN distance');
  const s = plaza.geometry.boundingSphere;
  assert.ok(Number.isFinite(s.radius) && [s.center.x, s.center.y, s.center.z].every(Number.isFinite), 'bounds kept, finite');
});

// jf-ulv: the dropped copy's memory goes at once (the buffer is detached), not at V8's next major collection, unless another array looks at the same buffer
test('a released copy\'s buffer is detached; one that another attribute or a view shares is not', () => {
  const C = load();
  const root = new CORE.Group();
  root.name = 'CityGround';
  const own = new CORE.PlaneGeometry(50, 50);
  const ownPos = own.attributes.position.array;
  // a second geometry whose uv looks at the same buffer as another attribute's array (a subarray of one block of memory)
  const block = new Float32Array(64);
  const g2 = new CORE.BufferGeometry();
  g2.setAttribute('position', new CORE.BufferAttribute(block.subarray(0, 32), 3));
  g2.setAttribute('normal', new CORE.BufferAttribute(block.subarray(32, 64), 3));
  const m1 = new CORE.Mesh(own, new CORE.MeshStandardMaterial()), m2 = new CORE.Mesh(g2, new CORE.MeshStandardMaterial());
  root.add(m1, m2);
  const scene = new CORE.Scene(); scene.add(root);
  C.releaseCpuCopies(renderer, [root]);
  assert.equal(own.attributes.position.array.length, 0, 'released');
  assert.equal(ownPos.buffer.detached, true, 'its buffer is gone at once');
  assert.equal(ownPos.length, 0, 'whoever held the old array sees it empty');
  assert.equal(block.buffer.detached, false, 'a buffer two arrays look at stays until the collector takes it');
  assert.equal(block.length, 64, 'and the array that still holds it is whole');
  assert.ok(C.releaseCpuCopies.lastFreedMB >= 0);
});
