(function () {
// js/road-paint.js
// Road markings generated from the drivable road network (js/road-network.js), so the paint matches where traffic
// actually drives and stops, in Ontario's markings: dashed white lane lines, a yellow centre line between opposing
// traffic (broken on two-lane streets, a solid double yellow on the multi-lane arterials), and at the signalised
// junctions white stop bars at the stop lines and zebra crossings across every approach. The
// paint rides the flyovers' decks & ramps (road-network.js edgeY). It covers every street as built (the network's
// paintEdges, dead ends included), and a line carries on through a street's bends, joined at a bounded mitre with its
// dashes in phase (mrdoob's 30096be).
// The markings are cut into square cells (mrdoob's 997185d): each cell is a mesh the view frustum can skip, and the
// paint's cells go beyond PAINT_CULL, by when the material has faded it out (it is a fraction of a pixel wide by then).
// The trails' asphalt surfaces (cycling.js) are cells of their own that stay at any distance.

const { THREE, CROSSWALK, createRoadPaintMaterial, edgeY } = window.CITY;
// (the late build's slice has run out: a loop yields at its next piece of work, js/late-build.js `lateDue`; never true outside the late build, nor in the tests)
const due = () => (window.CITY.lateDue ? window.CITY.lateDue() : false);

const WHITE = new THREE.Color(0xe6e2d6);
const YELLOW = new THREE.Color(0xe0b12e); // Ontario's centre lines: yellow between opposing traffic
const HEIGHT = 0.012; // above the asphalt
// (city-grid.js lays a flyover deck's asphalt 3 cm over its line, and an edge's height, edgeY, is the line: paint on a
// raised edge rides that much higher, or the deck's top hides it, st-qfx)
const DECK_LIFT = 0.03;
const PAINT_CELL = 1200; // m (the paint's cells)
const SURFACE_CELL = 2400; // m (the trails' surfaces: kept at any distance, cells for the view frustum alone)
const PAINT_CULL = 1650 * window.CITY.QUALITY.cull; // m: the paint's cells go beyond this (x the tier's cull distances)
const MAX_SEGMENT = 200; // m: longer strips are cut, so no cell's bounds reach far past it
// Local streets carry no centre line (jf-qw7): Toronto paints one on its collectors and arterials, not on local residential streets (Rosedale's, as in John's photos of
// Chestnut Park, are unmarked). A street whose OSM class is residential, unclassified or a living street (road-network.js rank 1 or less) and whose carriageway is
// under 10 m (half under 5) is local. Of 12,000 sampled residential points the City's Centreline calls 87% Local and 9% Collector. The streets the grid draws itself
// (no rank) keep theirs, and so does a wide residential road.
const LOCAL_MAX_RANK = 1;
const LOCAL_MAX_HALF = 5; // m
const isLocalStreet = (e) => e.rank !== undefined && e.rank <= LOCAL_MAX_RANK && e.half < LOCAL_MAX_HALF;
const WIDEN = 16; // createRoadPaintMaterial widens a thin strip up to 16x its width on screen (the bounds allow for it)

// The vertex arrays of one cell's mesh
const newCell = (surface) => ({ surface, position: [], side: [], paint: [], colors: [], index: [] });

// Built in steps (a generator that yields in each of its loops over the roads) for the page's late build, js/late-build.js; `buildRoadPaint` runs it through
function buildRoadPaint(scene, network) {
  const steps = buildRoadPaintSteps(scene, network);
  let r;
  do r = steps.next(); while (!r.done);
  return r.value;
}

function* buildRoadPaintSteps(scene, network) {
  const cells = new Map();
  const cellAt = (x, z, surface) => {
    const size = surface ? SURFACE_CELL : PAINT_CELL;
    const key = `${surface ? 's' : 'p'}${Math.floor(x / size)},${Math.floor(z / size)}`;
    let c = cells.get(key);
    if (!c) cells.set(key, (c = newCell(surface)));
    return c;
  };
  const lines = [];
  const bends = new Map();

  // One quad of a strip into the cell of its middle
  function quad(ax, ay, az, bx, by, bz, sx, sz, col, period, duty, u0, u1) {
    const c = cellAt((ax + bx) * 0.5, (az + bz) * 0.5, duty > 1.5);
    const i = c.position.length / 3;
    for (const [x, y, z, s, u] of [[ax, ay, az, -1, u0], [ax, ay, az, 1, u0], [bx, by, bz, 1, u1], [bx, by, bz, -1, u1]]) {
      c.position.push(x + sx * s, y + HEIGHT, z + sz * s);
      c.side.push(sx * s, sz * s);
      c.paint.push(u, period, duty);
      c.colors.push(col.r, col.g, col.b);
    }
    c.index.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  // A flat strip w wide from a (at height ay) to b (by), with a dash pattern (period, duty cycle) running along it from
  // `phase` (flow -1: the dashes run back from b to a); shorter than `min`, nothing
  function stripMin(min, ax, ay, az, bx, by, bz, w, col, period = 1, duty = 1, phase = 0, flow = 1) {
    const len = Math.hypot(bx - ax, bz - az);
    if (len < min) return;
    const sx = ((az - bz) / len) * w * 0.5;
    const sz = ((bx - ax) / len) * w * 0.5;
    // (the Don Valley pilot, js/don-valley.js: a strip on the valley's ground, or on a ramp hugging it, follows the
    // surface in 2 m parts, not the line between its ends)
    const DV = window.CITY.DON_VALLEY;
    let follow = null;
    if (DV && (DV.inBox(ax, az) || DV.inBox(bx, bz))) {
      const ga = DV.heightAt(ax, az), gb = DV.heightAt(bx, bz);
      for (const lift of [0, 0.35]) if (Math.abs(ay - ga - lift) < 0.25 && Math.abs(by - gb - lift) < 0.25 && Math.min(ga, gb) < -0.05) follow = lift;
    }
    const parts = Math.ceil(len / (follow === null ? MAX_SEGMENT : 2));
    const yAt = (t) => (follow === null ? ay + (by - ay) * t : DV.heightAt(ax + (bx - ax) * t, az + (bz - az) * t) + follow + 0.02);
    for (let k = 0; k < parts; k++) {
      const t0 = k / parts, t1 = (k + 1) / parts;
      quad(ax + (bx - ax) * t0, yAt(t0), az + (bz - az) * t0, ax + (bx - ax) * t1, yAt(t1), az + (bz - az) * t1,
        sx, sz, col, period, duty, phase + len * t0 * flow, phase + len * t1 * flow);
    }
  }
  const strip = (...args) => stripMin(0.05, ...args);

  // Edges run between stop lines; s is measured from the start one and o to the right of the centre line
  const lift = (e) => (e.paintLift ??= (e.h0 || 0) > 0.05 || (e.h1 || 0) > 0.05 ? DECK_LIFT : 0);
  const at = (e, s, o) => { const x = e.sx + e.dx * s + e.rx * o, z = e.sz + e.dz * s + e.rz * o; return [x, edgeY(e, s, x, z) + lift(e), z]; };
  // (lines along a road are gathered first: where a street bends they join the next piece's, see below)
  const along = (e, o, w, col, period = 1, duty = 1) => {
    const start = (e.sx - e.x0) * e.dx + (e.sz - e.z0) * e.dz;
    const ends = [at(e, e.from.shape ? -start : 0.9, o), at(e, e.to.shape ? e.span - start : e.len - 0.9, o)];
    lines.push({ e, o, w, col, period, duty, ends, joins: [] });
  };
  const across = (e, s, o0, o1, w, col, period, duty) => strip(...at(e, s, o0), ...at(e, s, o1), w, col, period, duty);
  // a wide gap between opposing lanes that is open road all along (no median or island) still gets its centre line
  const clearCentre = (e, o) => {
    if (!network.isRoadClear) return false;
    const steps = Math.max(1, Math.ceil((e.len - 1.8) / 2.5));
    for (let i = 0; i <= steps; i++) {
      const s = 0.9 + (e.len - 1.8) * i / steps;
      for (const offset of [o - 0.12, o + 0.12]) {
        const [x, , z] = at(e, s, offset);
        if (!network.isRoadClear(x, z, 0.15)) return false;
      }
    }
    return true;
  };
  // The islands' photo-evidenced unmarked lanes (js/waterfront-island-lanes.js, a pure gate loaded before this file):
  // where the whole painted run is on one of them, the yellow centre line is simply not emitted. This is the only
  // island change: no cover geometry, no width/kerb/routing change, no effect when the gate is absent or the point is
  // not a source-confirmed unmarked island lane. Three samples along the run keep a marked road at a frame/row edge.
  const islandUnmarkedAt = window.CITY.islandLaneCentreLineSuppressed;
  const omitIslandCentre = (e, o) => {
    if (typeof islandUnmarkedAt !== 'function') return false;
    const s0 = Math.max(0.2, e.len * 0.2), s2 = Math.min(e.len - 0.2, e.len * 0.8), s1 = e.len * 0.5;
    for (const s of [s0, s1, s2]) {
      const [x, , z] = at(e, s, o);
      if (!islandUnmarkedAt(x, z)) return false;
    }
    return true;
  };

  // The one or two directed edges of each road between a pair of intersections
  const roadsOf = (edges) => {
    const roads = new Map();
    for (const e of edges) {
      const key = Math.min(e.from.id, e.to.id) * 65536 + Math.max(e.from.id, e.to.id);
      if (roads.has(key)) roads.get(key).push(e);
      else roads.set(key, [e]);
    }
    return roads.values();
  };

  // Lines along every street as built (the network's paintEdges)
  for (const [e, back] of roadsOf(network.paintEdges || network.edges)) {
    if (due()) yield 'paint';
    const firstLine = lines.length;
    // Lanes of both directions, measured to the right of e, left to right
    const lanes = e.lanes.map((o) => ({ o, dir: 1 }));
    if (back) for (const o of back.lanes) lanes.push({ o: -o, dir: -1 });
    lanes.sort((p, q) => p.o - q.o);

    // Dashed white between lanes going the same way; between opposing ones yellow, broken where each way has one lane
    // and a solid double yellow on the wider roads (nothing across a median or a lane closed off by an obstacle)
    const local = isLocalStreet(e);
    const multiLane = lanes.filter((l) => l.dir === 1).length > 1 || lanes.filter((l) => l.dir === -1).length > 1;
    for (let k = 0; k + 1 < lanes.length; k++) {
      const p = lanes[k];
      const q = lanes[k + 1];
      const mid = (p.o + q.o) / 2;
      if (q.o - p.o > 4.5 && (p.dir === q.dir || !clearCentre(e, mid))) continue;
      if (p.dir === q.dir) {
        along(e, mid, 0.13, WHITE, 12, 0.25);
      } else if (local) {
        // (opposing lanes on a local street: no line)
      } else if (multiLane) {
        if (!omitIslandCentre(e, mid - 0.11)) along(e, mid - 0.11, 0.1, YELLOW);
        if (!omitIslandCentre(e, mid + 0.11)) along(e, mid + 0.11, 0.1, YELLOW);
      } else {
        if (!omitIslandCentre(e, mid)) along(e, mid, 0.12, YELLOW, 9, 0.35);
      }
    }

    for (const [end, node] of [[0, e.from], [1, e.to]]) {
      if (!node.shape) continue;
      if (!bends.has(node.id)) bends.set(node.id, []);
      bends.get(node.id).push({ e, end, lines: lines.slice(firstLine) });
    }
  }

  // Stop bars and crossings where the traffic stops: the routed network's edges and stop lines (the streets routing
  // dropped would paint second crossings over the same corners)
  for (const [e, back] of roadsOf(network.edges)) {
    if (due()) yield 'paint';
    // Stop bars across the lanes arriving at a signalised junction's stop line, from the centre line (or median) to the
    // curb
    for (const f of back ? [e, back] : [e]) {
      if (!f.to.signal) continue;
      const left = back ? Math.max(0, f.lanes[0] - 1.8) : -f.half;
      across(f, f.len - 0.35, left + 0.1, f.half - 0.1, 0.45, WHITE);
    }

    // Zebra crossings curb to curb at the signalised junctions, between the stop lines and the junction, on the sides
    // with a crosswalk (road-network.js n.crosswalk: the City's Pedestrian Network)
    const zebra = (n, side) => n.signal && (!n.crosswalk || n.crosswalk[side]);
    if (zebra(e.from, e.outSide)) across(e, -CROSSWALK / 2, -e.half, e.half, CROSSWALK - 0.3, WHITE, 1.2, 0.5);
    if (zebra(e.to, e.inSide)) across(e, e.len + CROSSWALK / 2, -e.half, e.half, CROSSWALK - 0.3, WHITE, 1.2, 0.5);
  }

  // The midblock crossings (network.midCrossings): a zebra curb to curb; at a pedestrian crossover the yield line of
  // "shark's teeth" across each approach a few metres before it, and at a midblock signal a stop bar
  for (const c of network.midCrossings || []) {
    if (due()) yield 'paint';
    const e = c.stops[0].e;
    const s = c.stops[0].s;
    across(e, s, -c.half, c.half, CROSSWALK - 0.3, WHITE, 1.2, 0.5);
    for (const st of c.stops) {
      const f = st.e;
      const left = f.lanes.length && f.lanes[0] > 1 ? Math.max(0, f.lanes[0] - 1.8) : -f.half;
      if (c.kind === 'pxo') across(f, st.s - CROSSWALK / 2 - 3.5, left + 0.1, f.half - 0.1, 0.6, WHITE, 0.9, 0.55);
      else across(f, st.s - CROSSWALK / 2 - 1.0, left + 0.1, f.half - 0.1, 0.45, WHITE);
    }
  }

  // Painted gores (GEO.gores, tools/classify-medians.mjs): islands the City maps inside a road that are paint on the road, not
  // a raised island (docs/road-medians.md). Ontario marks a gore with a solid white edge line and diagonal hatching
  // (a 0.2 m edge, 0.3 m bars every 1.6 m at 45 degrees to the gore's long side)
  for (const flat of (window.CITY.GEO && window.CITY.GEO.gores) || []) {
    if (due()) yield 'paint';
    const ring = [];
    for (let i = 0; i + 1 < flat.length; i += 2) ring.push([flat[i], flat[i + 1]]);
    if (ring.length < 3) continue;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      strip(a[0], 0, a[1], b[0], 0, b[1], 0.2, WHITE);
    }
    let ux = 1, uz = 0, best = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L > best) { best = L; ux = (b[0] - a[0]) / L; uz = (b[1] - a[1]) / L; }
    }
    const hx = (ux - uz) * Math.SQRT1_2, hz = (ux + uz) * Math.SQRT1_2; // the bars' direction; their spacing runs across it
    const nx = -hz, nz = hx;
    let t0 = Infinity, t1 = -Infinity;
    for (const [x, z] of ring) { const t = x * nx + z * nz; t0 = Math.min(t0, t); t1 = Math.max(t1, t); }
    for (let t = t0 + 0.8; t < t1; t += 1.6) {
      const hits = [];
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        const ta = a[0] * nx + a[1] * nz, tb = b[0] * nx + b[1] * nz;
        if ((ta > t) === (tb > t)) continue;
        const k = (t - ta) / (tb - ta);
        hits.push((a[0] + (b[0] - a[0]) * k) * hx + (a[1] + (b[1] - a[1]) * k) * hz);
      }
      hits.sort((p, q) => p - q);
      for (let k = 0; k + 1 < hits.length; k += 2) {
        const s0 = hits[k] + 0.4, s1 = hits[k + 1] - 0.4;
        if (s1 - s0 < 0.5) continue;
        strip(nx * t + hx * s0, 0, nz * t + hz * s0, nx * t + hx * s1, 0, nz * t + hz * s1, 0.3, WHITE);
      }
    }
  }

  // At a simple bend, corresponding offset lines meet at a bounded mitre, without an intersection-sized gap
  // (line ends are [x, y, z])
  for (const roadsAtBend of bends.values()) {
    if (due()) yield 'paint';
    if (roadsAtBend.length !== 2) continue;
    const [a, b] = roadsAtBend;
    const sign = a.end === b.end ? -1 : 1;
    if ((a.e.dx * b.e.dx + a.e.dz * b.e.dz) * sign < 0.5) continue;
    for (const p of a.lines) {
      let q = null;
      let distance = 0.5;
      for (const line of b.lines) {
        const d = Math.abs(p.o - line.o * sign);
        if (!line.joins[b.end] && line.col === p.col && line.w === p.w && line.period === p.period &&
          line.duty === p.duty && d < distance) {
          q = line;
          distance = d;
        }
      }
      if (!q) continue;
      const A = p.ends[a.end];
      const B = q.ends[b.end];
      const dx = B[0] - A[0];
      const dz = B[2] - A[2];
      const cross = a.e.dx * b.e.dz - a.e.dz * b.e.dx;
      let join;
      if (Math.abs(cross) < 0.001) {
        if (Math.hypot(dx, dz) > 0.5) continue;
        join = [(A[0] + B[0]) * 0.5, (A[1] + B[1]) * 0.5, (A[2] + B[2]) * 0.5];
      } else {
        const t = (dx * b.e.dz - dz * b.e.dx) / cross;
        const u = (dx * a.e.dz - dz * a.e.dx) / cross;
        const limit = Math.min(6, a.e.span * 0.25, b.e.span * 0.25);
        if (Math.abs(t) > limit || Math.abs(u) > limit) continue;
        join = [A[0] + a.e.dx * t, (A[1] + B[1]) * 0.5, A[2] + a.e.dz * t];
      }
      p.ends[a.end] = q.ends[b.end] = join;
      p.joins[a.end] = [q, b.end];
      q.joins[b.end] = [p, a.end];
    }
  }

  // Continue the same dash phase around bends, even when adjacent road edges point in opposite directions
  for (const line of lines) {
    if (due()) yield 'paint';
    // an unmatched marking keeps its original gap instead of extending towards a curb at a sharp bend
    for (const end of [0, 1]) {
      if (!line.joins[end]) line.ends[end] = at(line.e, end ? line.e.len - 0.9 : 0.9, line.o);
    }
    line.len = Math.hypot(line.ends[1][0] - line.ends[0][0], line.ends[1][2] - line.ends[0][2]);
  }
  for (const root of lines) {
    if (due()) yield 'paint';
    if (root.phase !== undefined) continue;
    root.phase = 0;
    root.flow = 1;
    const stack = [root];
    while (stack.length) {
      const line = stack.pop();
      for (let end = 0; end < 2; end++) {
        if (!line.joins[end]) continue;
        const [next, nextEnd] = line.joins[end];
        if (next.phase !== undefined) continue;
        next.flow = line.flow * (end === nextEnd ? -1 : 1);
        next.phase = line.phase + end * line.len * line.flow - nextEnd * next.len * next.flow;
        next.phase = ((next.phase % next.period) + next.period) % next.period;
        stack.push(next);
      }
      strip(...line.ends[0], ...line.ends[1], line.w, line.col, line.period, line.duty, line.phase, line.flow);
    }
  }

  // A band along a polyline P (cycling.js: points with their normal n, mitre m & distance s) between offsets o0 < o1
  // along n, dashed as strip's are (duty over 1: a surface, see createRoadPaintMaterial)
  // (o0 & o1 may also be arrays, an offset per point)
  // (each piece between two points goes into the cell of its middle; a run carries on in the next cell from the point
  // where it crosses over)
  function ribbon(P, o0, o1, col, period = 1, duty = 1) {
    if (!P || P.length < 2) return;
    // (the Don Valley pilot: a band on the valley's ground follows it between its points, every 2 m)
    const DV = window.CITY.DON_VALLEY;
    if (DV && P.some((p) => DV.inBox(p.x, p.z))) {
      const Q = [], per = (o, k) => (Array.isArray(o) ? o[k] : o), A0 = [], A1 = [];
      for (let k = 0; k < P.length; k++) {
        const p = P[k];
        if (k) {
          const q = P[k - 1], gq = DV.heightAt(q.x, q.z), gp = DV.heightAt(p.x, p.z), L = Math.hypot(p.x - q.x, p.z - q.z);
          if (Math.abs(q.y - gq) < 0.5 && Math.abs(p.y - gp) < 0.5 && Math.min(gq, gp) < -0.05 && L > 2) {
            const n = Math.ceil(L / 2);
            for (let i = 1; i < n; i++) {
              const t = i / n, x = q.x + (p.x - q.x) * t, z = q.z + (p.z - q.z) * t;
              Q.push({ ...q, x, z, s: q.s + (p.s - q.s) * t, y: DV.heightAt(x, z) + (q.y - gq) * (1 - t) + (p.y - gp) * t });
              A0.push(per(o0, k - 1) + (per(o0, k) - per(o0, k - 1)) * t); A1.push(per(o1, k - 1) + (per(o1, k) - per(o1, k - 1)) * t);
            }
          }
        }
        Q.push(p); A0.push(per(o0, k)); A1.push(per(o1, k));
      }
      if (Q.length > P.length) { Q.nRight = P.nRight; P = Q; o0 = A0; o1 = A1; }
    }
    const vertices = (c, k) => {
      const p = P[k];
      const a = Array.isArray(o0) ? o0[k] : o0, b = Array.isArray(o1) ? o1[k] : o1;
      const half = (b - a) / 2;
      const i = c.position.length / 3;
      for (const [o, sgn] of [[a, -1], [b, 1]]) {
        c.position.push(p.x + p.nx * o * p.m, p.y + HEIGHT, p.z + p.nz * o * p.m);
        c.side.push(p.nx * half * sgn * p.m, p.nz * half * sgn * p.m);
        c.paint.push(p.s, period, duty);
        c.colors.push(col.r, col.g, col.b);
      }
      return i;
    };
    let c = null, a = 0;
    for (let k = 0; k + 1 < P.length; k++) {
      const next = cellAt((P[k].x + P[k + 1].x) * 0.5, (P[k].z + P[k + 1].z) * 0.5, duty > 1.5);
      if (next !== c) { c = next; a = vertices(c, k); }
      vertices(c, k + 1);
      // facing up: n is the right normal of the way P runs (strip's winding), or the left
      if (P.nRight) c.index.push(a, a + 1, a + 3, a, a + 3, a + 2);
      else c.index.push(a, a + 3, a + 1, a, a + 2, a + 3);
      a += 2;
    }
  }
  // Toronto's bikeways: lanes, tracks, crossrides & symbols, the trails' surfaces (cycling.js); the pavement symbols'
  // many small strips go in with the paint (`symbolStrip`: strips down to 2 cm)
  const symbolStrip = (...args) => stripMin(0.02, ...args);
  if (window.CITY.bikePaintSteps) yield* window.CITY.bikePaintSteps({ strip, ribbon, symbolStrip, WHITE, YELLOW });
  else if (window.CITY.bikePaint) window.CITY.bikePaint({ strip, ribbon, symbolStrip, WHITE, YELLOW });

  // One mesh per cell: the surfaces' first (drawn first: the trails' centre lines go over them), all in one material
  const group = new THREE.Group();
  group.name = 'RoadMarkings';
  const material = createRoadPaintMaterial(PAINT_CULL);
  const first = new Map();
  let vertices = 0;
  yield 'cells';
  for (const c of [...cells.values()].sort((p, q) => q.surface - p.surface)) {
    // (a cell's arrays are copied into typed arrays a few at a time: a cell of paint was 30 to 60 ms on the phone profile)
    yield 'cell';
    const n = c.position.length / 3;
    const normal = new Float32Array(c.position.length);
    for (let i = 1; i < normal.length; i += 3) normal[i] = 1;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(c.position, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    yield 'cell';
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(c.colors, 3));
    geometry.setAttribute('side', new THREE.Float32BufferAttribute(c.side, 2));
    yield 'cell';
    geometry.setAttribute('paint', new THREE.Float32BufferAttribute(c.paint, 3));
    geometry.setIndex(n > 65535 ? new THREE.Uint32BufferAttribute(c.index, 1) : new THREE.Uint16BufferAttribute(c.index, 1));
    yield 'cell';
    // bounds round the strips as the material may widen them
    let reach = 0;
    for (let i = 0; i < c.side.length; i += 2) reach = Math.max(reach, Math.hypot(c.side[i], c.side[i + 1]));
    geometry.computeBoundingSphere();
    geometry.boundingSphere.radius += reach * (WIDEN - 1);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = c.surface ? 'RoadMarkingsSurfaces' : 'RoadMarkingsPaint';
    mesh.receiveShadow = true;
    mesh.renderOrder = -1; // under the other see-through ground effects (contact shadows, headlight beams)
    // scene-culling.js hides the paint's cells beyond PAINT_CULL (at any quality tier's safety net: the fade is fixed)
    if (!c.surface) Object.assign(mesh.userData, { cullDistance: PAINT_CULL, cullFixed: true });
    if (first.has(c.surface)) mesh.userData.sharesPipelineWith = first.get(c.surface);
    else first.set(c.surface, mesh);
    group.add(mesh);
    vertices += n;
  }
  console.info(`[roadPaint] ${vertices} vertices in ${group.children.length} cells (${group.children.filter((m) => m.name === 'RoadMarkingsSurfaces').length} of trail surfaces)`);
  scene.add(group);
  return group;
}

Object.assign(window.CITY, { buildRoadPaint, buildRoadPaintSteps });
})();
