(function () {
// js/driveway-cars.js (jf-ykz; docs/rosedale-leftovers.md): the cars standing in front-yard drives. js/front-yards.js plans, per yard, where up to two cars stand on its paved drive (the
// yard's `stats.cars`: world x, z, the direction the nose points and the ground height; never in the lawn, in from the lot line, short of the front wall) and js/buildings.js lists every
// yard's site in window.CITY.frontYardSites. This module draws them with the parked cars' own bodies, paints and materials (actor-models.js; the codec of js/parked-cars.js picks the body and
// the paint from the car's place, so a car is the same on every load), instanced: one InstancedMesh per body kind and detail (the full model within Q.parkedNear, the ~250-triangle
// stand-in out to Q.parkedFar), re-picked when the camera has moved 2 m or turned. A yard only plans after its cell is built, so the list is read again when it has grown.
// ?drivewaycars=0 leaves them out (for before/after captures). They are not solid: a walker can pass through one (the parked cars at the curb are).

const MAX_PER_MESH = 384;
const KINDS = ['sedan', 'suv', 'minivan', 'pickup', 'van'];

function buildDrivewayCars(scene) {
  const stats = { enabled: true, cars: 0, sites: 0, near: 0, far: 0 };
  window.CITY.drivewayCarStats = stats;
  const off = new URLSearchParams(location.search).get('drivewaycars') === '0';
  const codec = window.CITY.parkedCarCodec;
  const { THREE, BODY_SPECS, buildCarGeometry, buildCarProxyGeometry, createLoftedCarMaterial, createContactShadowMaterial, carStyleCode } = window.CITY;
  const Q = window.CITY.QUALITY;
  if (off || !codec || !BODY_SPECS || !buildCarGeometry) { stats.enabled = false; return { update() {}, stats }; }

  const group = new THREE.Group();
  group.name = 'DrivewayCars';
  const meshes = {};
  for (const kind of KINDS) {
    const spec = BODY_SPECS[kind];
    if (!spec) continue;
    const mat = createLoftedCarMaterial(spec);
    const lod = (geo, shadows) => {
      geo.setAttribute('paintColor', new THREE.InstancedBufferAttribute(new Float32Array(MAX_PER_MESH * 3), 3));
      geo.setAttribute('carState', new THREE.InstancedBufferAttribute(new Float32Array(MAX_PER_MESH * 4), 4));
      const m = new THREE.InstancedMesh(geo, mat, MAX_PER_MESH);
      m.count = 0; m.frustumCulled = false; m.castShadow = shadows; m.receiveShadow = true; m.name = `DrivewayCars:${kind}`;
      group.add(m);
      return m;
    };
    meshes[kind] = { near: lod(buildCarGeometry(spec, true), !!Q.parkedShadows), far: lod(buildCarProxyGeometry(spec), false), spec };
  }
  const unitPlane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const shadowMesh = new THREE.InstancedMesh(unitPlane, createContactShadowMaterial(), MAX_PER_MESH * 2);
  shadowMesh.count = 0; shadowMesh.frustumCulled = false; shadowMesh.renderOrder = 998; shadowMesh.name = 'DrivewayCars:contactShadow';
  group.add(shadowMesh);
  scene.add(group);

  const cars = []; // { kind, x, z, y, yaw, paint, style, matrix, shadow }
  const dummy = new THREE.Object3D();
  let seen = 0;
  function absorb() {
    const sites = window.CITY.frontYardSites || [];
    if (sites.length === seen) return;
    for (; seen < sites.length; seen++) {
      const st = sites[seen].s;
      if (!st || !st.cars || !st.cars.length) continue;
      stats.sites++;
      for (const c of st.cars) {
        const X = Math.round(c.x * 100), Z = Math.round(c.z * 100), d = codec.drawParkedCar(X, Z, 3);
        const kind = KINDS[d.kind], m = meshes[kind];
        if (!m) continue;
        const spec = m.spec, zc = (spec.zFront + spec.zRear) / 2, hw = Math.max(...spec.halfWidth.map((p) => p[1])) + spec.archFlare;
        const yaw = Math.atan2(c.hx, c.hz);
        // (the car's centre is the planned point: its origin sits back from it by the body's own offset)
        const x = c.x - c.hx * zc, z = c.z - c.hz * zc;
        dummy.position.set(x, c.y, z); dummy.rotation.set(0, yaw, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
        const matrix = dummy.matrix.toArray(new Float32Array(16));
        dummy.position.set(c.x, c.y + 0.018, c.z); dummy.scale.set(2 * hw + 0.33, 1, spec.zFront - spec.zRear + 0.55); dummy.updateMatrix();
        const col = new THREE.Color(d.paint);
        cars.push({ kind, cx: c.x, cz: c.z, hl: (spec.zFront - spec.zRear) / 2, matrix, shadow: dummy.matrix.toArray(new Float32Array(16)), paint: [col.r, col.g, col.b], style: d.style | carStyleCode({ parked: true }) });
      }
    }
    stats.cars = cars.length;
    last.x = Infinity; // (re-pick at the next update)
  }

  const frustum = new THREE.Frustum(), projView = new THREE.Matrix4(), sphere = new THREE.Sphere(), fwd = new THREE.Vector3();
  const last = { x: Infinity, z: Infinity, y: Infinity, fx: 0, fy: 0, fz: 0, dist: 0 };
  function write(mesh, c) {
    if (mesh.count >= MAX_PER_MESH) return;
    const i = mesh.count++;
    mesh.instanceMatrix.array.set(c.matrix, i * 16);
    const a = mesh.geometry.attributes;
    a.paintColor.array.set(c.paint, i * 3);
    const s = a.carState.array;
    s[i * 4] = 0; s[i * 4 + 1] = 0; s[i * 4 + 2] = 0; s[i * 4 + 3] = c.style;
  }
  let tick = 0;
  function update(camera) {
    if ((tick++ & 15) === 0) absorb();
    if (!cars.length) return;
    const p = camera.position;
    camera.getWorldDirection(fwd);
    const dist = Q.dist || 1;
    if (Math.hypot(p.x - last.x, p.z - last.z) < 2 && Math.abs(p.y - last.y) < 2 && fwd.x * last.fx + fwd.y * last.fy + fwd.z * last.fz > 0.9995 && dist === last.dist) return;
    Object.assign(last, { x: p.x, y: p.y, z: p.z, fx: fwd.x, fy: fwd.y, fz: fwd.z, dist });
    camera.updateMatrixWorld();
    projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projView);
    const nearD = Q.parkedNear * dist, farD = Q.parkedFar * dist;
    for (const m of Object.values(meshes)) { m.near.count = 0; m.far.count = 0; }
    shadowMesh.count = 0;
    for (const c of cars) {
      const d = Math.hypot(c.cx - p.x, c.cz - p.z, p.y);
      if (d > farD) continue;
      sphere.center.set(c.cx, 1, c.cz); sphere.radius = c.hl + 1;
      if (!frustum.intersectsSphere(sphere)) continue;
      write(d < nearD ? meshes[c.kind].near : meshes[c.kind].far, c);
      if (d < farD * 0.6 && shadowMesh.count < shadowMesh.instanceMatrix.count) shadowMesh.instanceMatrix.array.set(c.shadow, shadowMesh.count++ * 16);
    }
    stats.near = stats.far = 0;
    for (const m of Object.values(meshes)) {
      stats.near += m.near.count; stats.far += m.far.count;
      for (const mesh of [m.near, m.far]) {
        if (!mesh.count) continue;
        mesh.instanceMatrix.clearUpdateRanges(); mesh.instanceMatrix.addUpdateRange(0, mesh.count * 16); mesh.instanceMatrix.needsUpdate = true;
        for (const [name, size] of [['paintColor', 3], ['carState', 4]]) {
          const a = mesh.geometry.attributes[name];
          a.clearUpdateRanges(); a.addUpdateRange(0, mesh.count * size); a.needsUpdate = true;
        }
      }
    }
    if (shadowMesh.count) { shadowMesh.instanceMatrix.clearUpdateRanges(); shadowMesh.instanceMatrix.addUpdateRange(0, shadowMesh.count * 16); shadowMesh.instanceMatrix.needsUpdate = true; }
  }
  window.CITY.drivewayCarsList = () => cars.map((c) => ({ kind: c.kind, x: c.cx, z: c.cz }));
  return { update, stats, group };
}

Object.assign(window.CITY, { buildDrivewayCars });
})();
