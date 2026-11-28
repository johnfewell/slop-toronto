// js/front-yards.js (jf-ugq, docs/front-yards.md): the front yards of the drawn houses: clipped hedges, wrought-iron, picket and chain-link fences, stone and brick
// low walls with piers and gate gaps, foundation shrubs, garden beds along the walk and the front wall, a lawn, the odd ornamental tree and lamp post, the walk and the
// drive. Pure functions with no three.js and no DOM (as js/building-draw-detail.js): planHouse (js/building-draw.js) calls planYard once a house's front is known
// and hands back `pushYard(A)`; js/buildings.js writes it into the yard accumulator of the house's 500 m roof cell, drawn with the yard material
// (js/front-yard-material.js) within the roofs' near distance. Nothing here goes into the roof batch.
//
// Vertex layout of the accumulator A = { pos, nor, uv, col, aux }: uv = (kind, rnd) and aux = (metres along the run, height over its foot), so ONE material draws every
// kind in the right season (KIND below). Geometry is in the house's frame (u along the front, v out of the wall: the street is v negative; F.P turns it to world).
//
// Where each thing comes from (docs/front-yards.md):
//   hedges and shrub masses  the 2023 lidar (the shared dataset front-yard-vegetation/1, build/front-yards in the shared data repo): where the lot has any, they stand where they were found
//   the lot line's fence or wall, the beds, the lawn, the foundation shrubs, trees and lamps  a rule by the neighbourhood's style, from a stable per-house seed (stream(id, ...)):
//   no two neighbours match, and a house is the same on every load.
import { stream, weighted, lerp, clamp, shade } from './building-draw-kit.js';

export const KIND = { solid: 0, evergreen: 1, deciduous: 2, lawn: 3, bed: 4, iron: 5, picket: 6, chain: 7, cardEv: 8, cardDec: 9, twig: 10, needle: 11, rock: 12, paver: 13, bag: 14, cardMaple: 15, litter: 16, mound: 17 };

// The yard styles by neighbourhood and era. Weights of the lot line's treatment: [hedge, stone wall, brick wall, iron fence (on a low stone base), picket, chain-link, nothing].
// A source: the streets of each neighbourhood from the photographs John named (Rosedale: stone walls with piers, cedar hedges, wrought iron; the Annex and Cabbagetown:
// wrought iron and low pickets on narrow lots; Leslieville and Riverdale: pickets, chain-link, low brick; the Beaches: pickets and hedges).
export const YARD_STYLES = {
  rosedale: { line: [28, 16, 2, 10, 3, 0, 41], lawn: 0.88, beds: 0.7, shrubs: 0.8, tree: 0.2, maple: 9, lamp: 0.1, rocks: 1, pavers: 0.55, bags: 0.38, flowers: 0.62, pots: 0.42, cheeks: 0.55, cars: 0.75, hedgeH: [1.2, 2.1], wallH: [0.6, 1.0] },
  rosedaleGrand: { line: [30, 22, 2, 13, 1, 0, 32], lawn: 0.92, beds: 0.75, shrubs: 0.85, tree: 0.26, maple: 9, lamp: 0.16, rocks: 1.25, pavers: 0.7, bags: 0.42, flowers: 0.72, pots: 0.55, cheeks: 0.7, cars: 0.85, hedgeH: [1.4, 2.3], wallH: [0.7, 1.1] },
  annex: { line: [12, 6, 14, 30, 8, 0, 30], cars: 0.12, lawn: 0.6, beds: 0.65, shrubs: 0.7, tree: 0.04, lamp: 0.03, pavers: 0.1, bags: 0.12, hedgeH: [0.8, 1.4], wallH: [0.4, 0.7] },
  cabbagetown: { line: [10, 4, 16, 34, 8, 0, 28], cars: 0.1, lawn: 0.5, beds: 0.7, shrubs: 0.7, tree: 0.03, lamp: 0.02, pavers: 0.1, bags: 0.1, hedgeH: [0.7, 1.2], wallH: [0.35, 0.6] },
  eastEnd: { line: [10, 2, 10, 4, 34, 18, 22], cars: 0.15, lawn: 0.65, beds: 0.55, shrubs: 0.6, tree: 0.03, lamp: 0.0, pavers: 0.05, bags: 0.1, hedgeH: [0.7, 1.3], wallH: [0.3, 0.55] },
  beaches: { line: [22, 4, 2, 3, 38, 6, 25], cars: 0.2, lawn: 0.75, beds: 0.6, shrubs: 0.65, tree: 0.05, lamp: 0.02, pavers: 0.05, bags: 0.12, hedgeH: [0.8, 1.6], wallH: [0.3, 0.5] },
  postwar: { line: [22, 2, 6, 4, 8, 12, 46], cars: 0.4, lawn: 0.92, beds: 0.5, shrubs: 0.6, tree: 0.05, lamp: 0.02, pavers: 0.05, bags: 0.15, hedgeH: [0.7, 1.3], wallH: [0.3, 0.5] },
  city: { line: [16, 3, 8, 8, 14, 10, 41], cars: 0.15, lawn: 0.7, beds: 0.55, shrubs: 0.6, tree: 0.04, lamp: 0.02, rocks: 0, pavers: 0.05, bags: 0.08, hedgeH: [0.7, 1.4], wallH: [0.3, 0.6] }
};
const LINES = ['hedge', 'stone', 'brick', 'iron', 'picket', 'chain', null];

// ---- the writer -------------------------------------------------------------------------------------------------------------
function yardWriter(A) {
  const norm = (a, b, c) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1;
    return [nx / l, ny / l, nz / l];
  };
  const W = {
    tris: 0,
    // one triangle wound to face `facing`; per-vertex (s, t) = the run's coordinate and the height over its foot, `n` an optional smooth normal for each vertex
    tri(a, b, c, col, kind, rnd, facing, st, nrm) {
      let n = norm(a, b, c), swap = false;
      if (facing && n[0] * facing[0] + n[1] * facing[1] + n[2] * facing[2] < 0) { swap = true; n = [-n[0], -n[1], -n[2]]; }
      const P = swap ? [a, c, b] : [a, b, c], S = swap ? [st[0], st[2], st[1]] : st, N = nrm ? (swap ? [nrm[0], nrm[2], nrm[1]] : nrm) : null;
      for (let i = 0; i < 3; i++) {
        const p = P[i], q = N ? N[i] : n;
        A.pos.push(p[0], p[1], p[2]); A.nor.push(q[0], q[1], q[2]); A.uv.push(kind, rnd); A.col.push(col[0], col[1], col[2]); A.aux.push(S[i][0], S[i][1]);
      }
      W.tris++;
    },
    // a quad a, b, c, d (in order round it), the (s, t) of a and of c's neighbour b are given as sa..sd
    quad(a, b, c, d, col, kind, rnd, facing, sa = [0, 0], sb = [1, 0], sc = [1, 1], sd = [0, 1]) {
      W.tri(a, b, c, col, kind, rnd, facing, [sa, sb, sc]);
      W.tri(a, c, d, col, kind, rnd, facing, [sa, sc, sd]);
    }
  };
  return W;
}

// ---- shapes in the house's frame ------------------------------------------------------------------------------------------
const up = [0, 1, 0];
const SKIRT = 0.4; // m: what a hedge, wall or plinth sinks below the house's ground height, for a lot that falls toward the street

// an upright box along the segment a -> b ([u, v] ends), half thickness ht, from yb to yt: both long sides, the top and the two ends (never the underside)
function boxAlong(W, F, a, b, ht, yb, yt, rgb, kind, rnd, capRgb = null, aux0 = 0) {
  const dx = b[0] - a[0], dv = b[1] - a[1], L = Math.hypot(dx, dv) || 1e-6, tu = dx / L, tv = dv / L, nu = -tv, nv = tu;
  const c = (p, k) => [p[0] + nu * ht * k, p[1] + nv * ht * k];
  const A1 = c(a, 1), A2 = c(a, -1), B1 = c(b, 1), B2 = c(b, -1), P = F.P;
  const h = yt - yb;
  const side = (p, q, k) => W.quad(P(p[0], p[1], yb), P(q[0], q[1], yb), P(q[0], q[1], yt), P(p[0], p[1], yt), rgb, kind, rnd, null, [aux0, 0], [aux0 + L, 0], [aux0 + L, h], [aux0, h]);
  side(A1, B1); side(B2, A2); // (two-sided material: the winding does not matter)
  W.quad(P(A1[0], A1[1], yt), P(B1[0], B1[1], yt), P(B2[0], B2[1], yt), P(A2[0], A2[1], yt), capRgb || shade(rgb, 1.1), kind, rnd, up, [0, h], [L, h], [L, h], [0, h]);
  W.quad(P(A2[0], A2[1], yb), P(A1[0], A1[1], yb), P(A1[0], A1[1], yt), P(A2[0], A2[1], yt), shade(rgb, 0.88), kind, rnd, null, [0, 0], [0, 0], [0, h], [0, h]);
  W.quad(P(B1[0], B1[1], yb), P(B2[0], B2[1], yb), P(B2[0], B2[1], yt), P(B1[0], B1[1], yt), shade(rgb, 0.9), kind, rnd, null, [0, 0], [0, 0], [0, h], [0, h]);
}

// an upright post (a pier, a fence post, a lamp post): a square box with a cap
function post(W, F, u, v, hw, yb, yt, rgb, capRgb, kind = KIND.solid, rnd = 0) {
  const P = F.P, c = [[u - hw, v - hw], [u + hw, v - hw], [u + hw, v + hw], [u - hw, v + hw]];
  for (let i = 0; i < 4; i++) {
    const p = c[i], q = c[(i + 1) % 4];
    W.quad(P(p[0], p[1], yb), P(q[0], q[1], yb), P(q[0], q[1], yt), P(p[0], p[1], yt), i % 2 ? shade(rgb, 0.9) : rgb, kind, rnd, null, [0, 0], [0, 0], [0, yt - yb], [0, yt - yb]);
  }
  const ch = hw * 0.25, cap = capRgb || shade(rgb, 1.12), e = hw * 1.25;
  W.quad(P(u - e, v - e, yt), P(u + e, v - e, yt), P(u + e, v + e, yt), P(u - e, v + e, yt), cap, kind, rnd, up, [0, yt - yb], [0, yt - yb], [0, yt - yb], [0, yt - yb]);
  void ch;
}

// a boulder at (u, v) in the house's frame (jf-qw7: the big rough rocks Rosedale sets along its curbs and at its drive mouths): a 20-faced icosahedron pushed about (each corner 0.78 to 1.22 of
// the radius, longer along the curb than across it), flat-shaded so the faces read as cut stone, sunk a third into the ground. o = { r (m), hf (height over width), yb, rgb, rnd, sx (stretch along u) }
const PHI = (1 + Math.sqrt(5)) / 2;
const ICO = [[-1, PHI, 0], [1, PHI, 0], [-1, -PHI, 0], [1, -PHI, 0], [0, -1, PHI], [0, 1, PHI], [0, -1, -PHI], [0, 1, -PHI], [PHI, 0, -1], [PHI, 0, 1], [-PHI, 0, -1], [-PHI, 0, 1]].map(unitV);
const ICO_FACES = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
function unitV(v) { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; }
function boulder(W, F, u, v, o) {
  const { r, hf, yb, rgb, rnd, sx = 1.2 } = o, sd = Math.round(u * 40) * 13 + Math.round(v * 40) * 3;
  const cy = yb + r * hf * 0.62, P = F.P;
  const pts = ICO.map((d, i) => {
    const k = 0.78 + hsh(sd, i, 61) * 0.44;
    return P(u + d[0] * r * sx * k, v + d[2] * r * k, cy + d[1] * r * hf * k);
  });
  const c = P(u, v, cy);
  for (let f = 0; f < ICO_FACES.length; f++) {
    const [a, b, d] = ICO_FACES[f], cx = (pts[a][0] + pts[b][0] + pts[d][0]) / 3, cyy = (pts[a][1] + pts[b][1] + pts[d][1]) / 3, cz = (pts[a][2] + pts[b][2] + pts[d][2]) / 3;
    const tone = 0.86 + hsh(sd, f, 71) * 0.28;
    W.tri(pts[a], pts[b], pts[d], shade(rgb, tone), KIND.rock, rnd, [cx - c[0], cyy - c[1], cz - c[2]], [[0, 0], [0, 0], [0, 0]]);
  }
}

// a flat sheet at height y over the ring of [u, v] corners (a quad)
function flat(W, F, ring, y, rgb, kind, rnd = 0) {
  const P = F.P, p = ring.map(([u, v]) => P(u, v, y));
  W.quad(p[0], p[1], p[2], p[3], rgb, kind, rnd, up, [0, 0], [1, 0], [1, 1], [0, 1]);
}

// a flat sheet over the ring whose aux is the [u, v] of each corner in metres, so the material can lay pavers out along the house's own axes
function flatUv(W, F, ring, y, rgb, kind, rnd = 0) {
  const P = F.P, p = ring.map(([u, v]) => P(u, v, y));
  W.quad(p[0], p[1], p[2], p[3], rgb, kind, rnd, up, ring[0], ring[1], ring[2], ring[3]);
}

// a paper yard-waste bag (jf-qw7: the brown kraft bags Toronto's autumn leaf collection stands at the curb): a box 0.46 x 0.3 m tapering to a creased top 0.75 m up, five faces; the material shows
// it only from the colour's peak (mid October) to the snow or the first of December
function leafBag(W, F, u, v, o) {
  const { yb, rgb, rnd, yaw = 0, h = 0.75 } = o, P = F.P, c = Math.cos(yaw), sn = Math.sin(yaw);
  const at = (a, b, y) => P(u + a * c - b * sn, v + a * sn + b * c, y);
  const ctr = P(u, v, yb + h * 0.5);
  // two sections: a body 0.46 x 0.3 m that bellies out a little, then the top gathered in and folded over (about 0.22 x 0.07 m)
  const ring = (w, d) => [[-w, -d], [w, -d], [w, d], [-w, d]];
  const levels = [[0.0, 0.21, 0.13], [0.45, 0.235, 0.15], [0.8, 0.12, 0.05], [1.0, 0.11, 0.045]];
  for (let k = 0; k + 1 < levels.length; k++) {
    const [f0, w0, d0] = levels[k], [f1, w1, d1] = levels[k + 1], B = ring(w0, d0), T = ring(w1, d1);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4, a = at(B[i][0], B[i][1], yb + h * f0), b = at(B[j][0], B[j][1], yb + h * f0), d = at(T[j][0], T[j][1], yb + h * f1), e = at(T[i][0], T[i][1], yb + h * f1);
      const mid = [(a[0] + d[0]) / 2 - ctr[0], (a[1] + d[1]) / 2 - ctr[1], (a[2] + d[2]) / 2 - ctr[2]];
      W.quad(a, b, d, e, shade(rgb, (i % 2 ? 0.88 : 1) * (k === 2 ? 0.82 : 1)), KIND.bag, rnd, mid, [0, f0], [1, f0], [1, f1], [0, f1]);
    }
  }
  const T = ring(levels[3][1], levels[3][2]);
  W.quad(at(T[0][0], T[0][1], yb + h), at(T[1][0], T[1][1], yb + h), at(T[2][0], T[2][1], yb + h), at(T[3][0], T[3][1], yb + h), shade(rgb, 0.72), KIND.bag, rnd, up, [0, 1], [1, 1], [1, 1], [0, 1]);
}

// ---- leafy things: hedges, shrub masses, twigs, small trees (jf-aru) -------------------------------------------------------------------
const hsh = (a, b, c = 0) => { const x = Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453; return x - Math.floor(x); }; // (a hash of a place: the same on every plan and across a run's pieces)
const unit = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const wdir = (F, v) => unit([F.tx * v[0] - F.nx * v[1], v[2], F.tz * v[0] - F.nz * v[1]]); // (a direction in the house's frame [u, v, y] as a world direction)

// a leaf card: the quad centred at c ([u, v, y] in the house's frame) spanned by the frame vectors e1 and e2 (half extents), vertex normals toward `nrm`
function leafCard(W, F, c, e1, e2, nrm, rgb, kind, rnd) {
  const P = F.P, at = (s, t) => P(c[0] + e1[0] * s + e2[0] * t, c[1] + e1[1] * s + e2[1] * t, c[2] + e1[2] * s + e2[2] * t), n = wdir(F, nrm);
  const a = at(-1, -1), b = at(1, -1), d = at(1, 1), e = at(-1, 1);
  W.tri(a, b, d, rgb, kind, rnd, null, [[0, 0], [1, 0], [1, 1]], [n, n, n]);
  W.tri(a, d, e, rgb, kind, rnd, null, [[0, 0], [1, 1], [0, 1]], [n, n, n]);
}

// a thin stem from p to q ([u, v, y] frame points) as two crossed ribbons, w0 wide at p and w1 at q: a twig, a branch, a trunk
function stem(W, F, p, q, w0, w1, rgb, rnd = 0) {
  const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], P = F.P;
  let p1 = unit([-d[1], d[0], 0]);
  if (Math.hypot(d[0], d[1]) < 1e-6) p1 = [1, 0, 0];
  const p2 = unit([d[1] * p1[2] - d[2] * p1[1], d[2] * p1[0] - d[0] * p1[2], d[0] * p1[1] - d[1] * p1[0]]);
  for (const e of [p1, p2]) {
    const A = P(p[0] - e[0] * w0 / 2, p[1] - e[1] * w0 / 2, p[2] - e[2] * w0 / 2), B = P(p[0] + e[0] * w0 / 2, p[1] + e[1] * w0 / 2, p[2] + e[2] * w0 / 2);
    const C = P(q[0] + e[0] * w1 / 2, q[1] + e[1] * w1 / 2, q[2] + e[2] * w1 / 2), D = P(q[0] - e[0] * w1 / 2, q[1] - e[1] * w1 / 2, q[2] - e[2] * w1 / 2);
    W.tri(A, B, C, rgb, KIND.twig, rnd, null, [[0, 0], [0, 0], [0, 0]]);
    W.tri(A, C, D, rgb, KIND.twig, rnd, null, [[0, 0], [0, 0], [0, 0]]);
  }
}

// a clipped hedge (or a strip of one) from a to b: its cross section a rounded loaf (vertical sides, a rounded shoulder, a flat crown) `w` wide at the foot and `h` high, in sections about
// 1.1 m long with a little wobble of the surface and of the crown's height (from a hash of the place, so the pieces of a run meet), the ends closed. The material breaks its silhouette up
// into leaf-sized bites; a fringe of leaf cards stands out of the shoulders (kind 8, or 9 for a deciduous hedge: bare in winter)
function hedgeRun(W, F, a, b, w, h, yb, rgb, kind, rnd, capEnds = true) {
  const dx = b[0] - a[0], dv = b[1] - a[1], L = Math.hypot(dx, dv);
  if (L < 0.15) return;
  const tu = dx / L, tv = dv / L, nu = -tv, nv = tu, P = F.P;
  const hw = w / 2, r = Math.min(w * 0.42, h * 0.36), cy = h - r, cx = hw - r, K = Math.PI / 6;
  // the profile (lateral, height) and its outward normal, left foot round the loaf to the right foot
  const prof = [[-hw, -SKIRT, -1, 0], [-hw, cy, -1, 0]];
  for (let i = 1; i <= 3; i++) { const t = i * K; prof.push([-cx - r * Math.cos(t), cy + r * Math.sin(t), -Math.cos(t), Math.sin(t)]); }
  for (let i = 3; i >= 1; i--) { const t = i * K; prof.push([cx + r * Math.cos(t), cy + r * Math.sin(t), Math.cos(t), Math.sin(t)]); }
  prof.push([hw, cy, 1, 0], [hw, -SKIRT, 1, 0]);
  const np = prof.length, n = Math.max(1, Math.round(L / 1.1));
  const rings = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n, u = a[0] + dx * t, v = a[1] + dv * t, crown = 0.965 + hsh(Math.round(u * 5), Math.round(v * 5), 1) * 0.07;
    const ring = [];
    for (let i = 0; i < np; i++) {
      const [lat0, y0, ox, oy] = prof[i];
      const wob = i === 0 || i === np - 1 ? 0 : (hsh(Math.round(u * 5), Math.round(v * 5), 2 + i) - 0.5) * 0.09 * w;
      const lat = lat0 + ox * wob, y = (i === 0 || i === np - 1 ? y0 : (y0 + oy * wob) * crown);
      ring.push({ p: P(u + nu * lat, v + nv * lat, yb + y), n: wdir(F, [nu * ox, nv * ox, oy]) });
    }
    rings.push(ring);
  }
  for (let k = 0; k < n; k++) {
    const s0 = (k / n) * L, s1 = ((k + 1) / n) * L, R0 = rings[k], R1 = rings[k + 1];
    for (let i = 0; i < np - 1; i++) {
      const y0 = prof[i][1], y1 = prof[i + 1][1];
      W.tri(R0[i].p, R1[i].p, R1[i + 1].p, rgb, kind, rnd, null, [[s0, y0], [s1, y0], [s1, y1]], [R0[i].n, R1[i].n, R1[i + 1].n]);
      W.tri(R0[i].p, R1[i + 1].p, R0[i + 1].p, rgb, kind, rnd, null, [[s0, y0], [s1, y1], [s0, y1]], [R0[i].n, R1[i + 1].n, R0[i + 1].n]);
    }
  }
  if (capEnds) {
    for (const [ring, s, sgn] of [[rings[0], 0, -1], [rings[n], L, 1]]) {
      const ax = wdir(F, [tu * sgn, tv * sgn, 0]);
      for (let i = 1; i < np - 2; i++) W.tri(ring[0].p, ring[i].p, ring[i + 1].p, shade(rgb, 0.9), kind, rnd, null, [[s, 0], [s, prof[i][1]], [s, prof[i + 1][1]]], [ax, ax, ax]);
      W.tri(ring[0].p, ring[np - 2].p, ring[np - 1].p, shade(rgb, 0.9), kind, rnd, null, [[s, 0], [s, prof[np - 2][1]], [s, 0]], [ax, ax, ax]);
    }
  }
  // the fringe: leaf cards leaning out of the shoulders and the crown's edge
  if (h >= 0.6) {
    const m = Math.max(1, Math.round(L / 0.42)), ck = kind === KIND.deciduous ? KIND.cardDec : KIND.cardEv, cs = Math.min(0.27, h * 0.2);
    for (let j = 0; j < m; j++) {
      const t = (j + 0.5) / m, u = a[0] + dx * t, v = a[1] + dv * t;
      for (const sd of [-1, 1]) {
        const pick = hsh(Math.round(u * 6), Math.round(v * 6), 20 + sd), th = pick < 0.4 ? 2 : pick < 0.8 ? 3 : 4; // (on the shoulder, higher, or at the crown's edge)
        const [lat0, y0, ox, oy] = th === 4 ? [(cx * 0.6) * (sd < 0 ? -1 : 1), h, 0, 1] : [sd * (cx + r * Math.cos(th * K - K)), cy + r * Math.sin(th * K - K), sd * Math.cos(th * K - K), Math.sin(th * K - K)];
        const lean = 0.07 + hsh(Math.round(u * 6), Math.round(v * 6), 30 + sd) * 0.06;
        const c = [u + nu * (lat0 + ox * 0.03), v + nv * (lat0 + ox * 0.03), yb + y0 + oy * 0.03];
        const tg = [nu * (-sd * oy), nv * (-sd * oy), sd * ox]; // (the surface's tangent in the profile plane: up and in)
        leafCard(W, F, c, [tu * cs, tv * cs, 0], [tg[0] * cs * 1.1 + nu * ox * lean, tg[1] * cs * 1.1 + nv * ox * lean, tg[2] * cs * 1.1 + oy * lean], [nu * ox, nv * ox, oy + 0.35], shade(rgb, 1.06 + hsh(j, sd, 5) * 0.12), ck, hsh(Math.round(u * 9), Math.round(v * 9), 40 + sd));
      }
    }
  }
}

// a rounded shrub mass (a foundation shrub, a clipped ball, a lilac): four rings up a flattened dome, smooth normals, a little irregular; leaf cards at the shoulder; an evergreen is
// green all year with a snow cap (kind 1); a deciduous one is a leafy shell in summer and, bare, a mesh of twigs over a few stems (kind 2)
function shrubMass(W, F, u, v, rx, rv, h, yb, rgb, kind, rnd, rough = 0.1) {
  const n = 9, P = F.P, rings = [[0.9, 0.03, 0.05], [1.0, 0.34, 0.25], [0.9, 0.7, 0.6], [0.52, 0.94, 0.9]];
  const pts = [], nrm = [];
  const sd = Math.round(u * 40) * 7 + Math.round(v * 40);
  for (let j = 0; j < rings.length; j++) {
    const pr = [], nr = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + (hsh(sd, i, 1) - 0.5) * 0.25, rr = 1 + (hsh(sd, i, 2 + j) - 0.5) * 2 * rough, [rad, ht, vk] = rings[j];
      pr.push(P(u + Math.cos(a) * rx * rad * rr, v + Math.sin(a) * rv * rad * rr, yb + h * ht * (1 + (hsh(sd, i, 9 + j) - 0.5) * rough * 0.5)));
      nr.push(wdir(F, [Math.cos(a) * (1 - vk), Math.sin(a) * (1 - vk), vk + 0.05]));
    }
    pts.push(pr); nrm.push(nr);
  }
  const apex = P(u, v, yb + h * 1.0), up = wdir(F, [0, 0, 1]);
  for (let j = 0; j + 1 < rings.length; j++) {
    for (let i = 0; i < n; i++) {
      const i2 = (i + 1) % n, h0 = h * rings[j][1], h1 = h * rings[j + 1][1];
      W.tri(pts[j][i], pts[j][i2], pts[j + 1][i2], rgb, kind, rnd, null, [[0, h0], [0, h0], [0, h1]], [nrm[j][i], nrm[j][i2], nrm[j + 1][i2]]);
      W.tri(pts[j][i], pts[j + 1][i2], pts[j + 1][i], rgb, kind, rnd, null, [[0, h0], [0, h1], [0, h1]], [nrm[j][i], nrm[j + 1][i2], nrm[j + 1][i]]);
    }
  }
  const last = rings.length - 1;
  for (let i = 0; i < n; i++) { const i2 = (i + 1) % n; W.tri(pts[last][i], pts[last][i2], apex, shade(rgb, 1.06), kind, rnd, null, [[0, h * rings[last][1]], [0, h * rings[last][1]], [0, h]], [nrm[last][i], nrm[last][i2], up]); }
  // a fringe of leaf cards on the shoulder, and for a deciduous mass its stems
  const ck = kind === KIND.deciduous ? KIND.cardDec : KIND.cardEv;
  if (rx >= 0.45) {
    const m = rx > 0.9 ? 6 : 4;
    for (let c = 0; c < m; c++) {
      const a = ((c + hsh(sd, c, 31)) / m) * Math.PI * 2, rad = rx * 0.9, cs = Math.min(0.24, 0.12 + rx * 0.08);
      const cu = Math.cos(a), cv = Math.sin(a);
      leafCard(W, F, [u + cu * rad, v + Math.sin(a) * rad * (rv / rx), yb + h * 0.8], [-cv * cs, cu * cs, 0], [cu * cs * 0.5, cv * cs * 0.5, cs * 0.9], [cu, cv, 0.6], shade(rgb, 1.08), ck, hsh(sd, c, 41));
    }
  }
  if (kind === KIND.deciduous) {
    const ns = rx > 0.8 ? 5 : 3, bark = [0.2, 0.15, 0.11];
    for (let c = 0; c < ns; c++) {
      const a = ((c + hsh(sd, c, 51)) / ns) * Math.PI * 2, cu = Math.cos(a), cv = Math.sin(a), k = 0.85 + hsh(sd, c, 52) * 0.1;
      const p0 = [u + cu * 0.04, v + cv * 0.04, yb - 0.05], p1 = [u + cu * rx * 0.42, v + cv * rv * 0.42, yb + h * 0.5], p2 = [u + cu * rx * 0.78 * k, v + cv * rv * 0.78 * k, yb + h * 0.86];
      stem(W, F, p0, p1, 0.035, 0.026, bark); stem(W, F, p1, p2, 0.026, 0.014, bark);
      const a2 = a + (hsh(sd, c, 53) - 0.5) * 1.4, p3 = [u + Math.cos(a2) * rx * 0.8, v + Math.sin(a2) * rv * 0.8, yb + h * 0.72];
      stem(W, F, p1, p3, 0.02, 0.011, bark);
    }
  }
}

// a low perennial dome (jf-ykz): a flower bed's clump or a planter's plant, 5 sides and two bands (25 triangles). kind = KIND.mound (flowers of `rgb`, dry in autumn, gone in winter) or KIND.evergreen (a clipped
// ball: boxwood or yew). aux.y is the height over the foot, so the material shades it
function mound(W, F, u, v, rx, h, yb, rgb, kind, rnd) {
  const n = 5, P = F.P, rings = [[1.0, 0.04], [0.95, 0.5], [0.5, 0.88]], sd = Math.round(u * 40) * 5 + Math.round(v * 40) * 3;
  const pts = rings.map(([rad, ht], j) => Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2 + hsh(sd, i, 3) * 0.6, rr = rad * (0.88 + hsh(sd, i, 4 + j) * 0.24);
    return P(u + Math.cos(a) * rx * rr, v + Math.sin(a) * rx * rr, yb + h * ht);
  }));
  const apex = P(u, v, yb + h), nrm = (j, i) => { const a = (i / n) * Math.PI * 2; return wdir(F, [Math.cos(a) * (j < 2 ? 0.8 : 0.45), Math.sin(a) * (j < 2 ? 0.8 : 0.45), j < 2 ? 0.35 : 0.9]); };
  for (let j = 0; j + 1 < rings.length; j++) {
    for (let i = 0; i < n; i++) {
      const i2 = (i + 1) % n, h0 = h * rings[j][1], h1 = h * rings[j + 1][1];
      W.tri(pts[j][i], pts[j][i2], pts[j + 1][i2], rgb, kind, rnd, null, [[0, h0], [0, h0], [0, h1]], [nrm(j, i), nrm(j, i2), nrm(j + 1, i2)]);
      W.tri(pts[j][i], pts[j + 1][i2], pts[j + 1][i], rgb, kind, rnd, null, [[0, h0], [0, h1], [0, h1]], [nrm(j, i), nrm(j + 1, i2), nrm(j + 1, i)]);
    }
  }
  const last = rings.length - 1, upN = wdir(F, [0, 0, 1]);
  for (let i = 0; i < n; i++) W.tri(pts[last][i], pts[last][(i + 1) % n], apex, rgb, kind, rnd, null, [[0, h * rings[last][1]], [0, h * rings[last][1]], [0, h]], [nrm(last, i), nrm(last, (i + 1) % n), upN]);
}

// a planter at (u, v): an 8-sided urn (r at the rim, h tall, narrowing to its foot) of stone, terracotta or black iron, holding a mound (a flower clump, or a clipped evergreen ball). 16 + 25 triangles
function planter(W, F, u, v, o) {
  const { r, h, yb, pot, plant, kind, rnd } = o, n = 8, P = F.P, foot = r * 0.62;
  const ring = (rr, y) => Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2 + Math.PI / 8; return P(u + Math.cos(a) * rr, v + Math.sin(a) * rr, y); });
  const lo = ring(foot, yb), hi = ring(r, yb + h);
  for (let i = 0; i < n; i++) {
    const i2 = (i + 1) % n, mid = ((i + 0.5) / n) * Math.PI * 2 + Math.PI / 8;
    W.quad(lo[i], lo[i2], hi[i2], hi[i], shade(pot, 0.88 + 0.16 * hsh(i, 3, 5)), KIND.solid, rnd, wdir(F, [Math.cos(mid), Math.sin(mid), 0.2]), [0, 0], [0, 0], [0, h], [0, h]);
  }
  W.quad(hi[0], hi[2], hi[4], hi[6], shade(pot, 0.7), KIND.solid, rnd, up, [0, h], [0, h], [0, h], [0, h]); // (the soil's top: the plant stands in it)
  mound(W, F, u, v, r * 1.05, kind === KIND.evergreen ? r * 1.7 : r * 1.25, yb + h - 0.03, plant, kind, rnd);
}

// the treads up to a door's slab: n steps of 0.18 m rising to `rise`, each 0.3 m deep and a little wider than the last, in front of the slab (u from c - w/2 to c + w/2, the slab's front edge at v = -depth);
// with a cheek wall each side on a share of them
function stoopSteps(W, F, e, y0, stone, cheeks) {
  const n = Math.max(1, Math.round(e.rise / 0.18)), tread = 0.3, P = F.P;
  for (let i = 1; i < n; i++) { // (the slab is the top riser: i = 1 is the one below it)
    const top = e.rise - i * 0.18, v1 = -e.depth - (i - 1) * tread, w = e.w / 2 + 0.06 * i;
    boxAlong(W, F, [e.c - w, v1 - tread / 2], [e.c + w, v1 - tread / 2], tread / 2, y0 - 0.05, y0 + top, stone, KIND.solid, 0.5, shade(stone, 1.1));
  }
  if (cheeks && n >= 2) {
    const len = tread * (n - 1) + 0.1, w = e.w / 2 + 0.06 * n;
    for (const sd of [-1, 1]) {
      const uu = e.c + sd * (w + 0.1), a = [uu, -e.depth], b = [uu, -e.depth - len];
      boxAlong(W, F, a, b, 0.1, y0 - 0.05, y0 + e.rise - 0.05, shade(stone, 0.95), KIND.solid, 0.5, shade(stone, 1.15));
    }
  }
  void P;
}

// a small ornamental tree at (u, v) in the house's frame, h high: a Japanese maple (deep red), a crab apple, a magnolia (evergreen, glossy) or a dwarf conifer. A trunk and branches of thin
// stems (the winter tree), a crown of leaf cards on them (bare in winter, in autumn colour on its way), a conifer's whorls of needle fans
function smallTree(W, F, u, v, o) {
  const { type, h, yb, rgb, rnd } = o, sd = Math.round(u * 40) * 11 + Math.round(v * 40), bark = type === 'maple' ? [0.12, 0.09, 0.09] : [0.2, 0.15, 0.11];
  const lean = [(hsh(sd, 1, 1) - 0.5) * 0.3, (hsh(sd, 2, 1) - 0.5) * 0.3];
  if (type === 'conifer') {
    const Rm = h * 0.3, tiers = 6;
    stem(W, F, [u, v, yb - 0.05], [u, v, yb + h * 0.9], 0.1, 0.03, bark);
    for (let i = 0; i < tiers; i++) {
      const f = i / tiers, yy = yb + 0.3 + f * (h - 0.4), R = Rm * Math.pow(1 - f, 0.75) + 0.1, cnt = 6, a0 = hsh(sd, i, 3) * 6.28;
      for (let c = 0; c < cnt; c++) {
        const a = a0 + (c / cnt) * Math.PI * 2, cu = Math.cos(a), cv = Math.sin(a), hwid = Math.min(0.26, 0.12 + R * 0.2), P = F.P;
        const tip = [u + cu * R, v + cv * R, yy - 0.22 - R * 0.25], root = [u + cu * 0.06, v + cv * 0.06, yy];
        const sx = -cv * hwid, sv = cu * hwid, n = wdir(F, [cu * 0.5, cv * 0.5, 0.7]);
        const A = P(root[0] - sx, root[1] - sv, root[2]), B = P(root[0] + sx, root[1] + sv, root[2]), C = P(tip[0] + sx * 0.9, tip[1] + sv * 0.9, tip[2]), D = P(tip[0] - sx * 0.9, tip[1] - sv * 0.9, tip[2]);
        const col = shade(rgb, 0.9 + hsh(sd, i * 7 + c, 4) * 0.2), rr = hsh(sd, i * 7 + c, 5);
        W.tri(A, B, C, col, KIND.needle, rr, null, [[0, 0], [1, 0], [1, 1]], [n, n, n]);
        W.tri(A, C, D, col, KIND.needle, rr, null, [[0, 0], [1, 1], [0, 1]], [n, n, n]);
      }
    }
    return;
  }
  const cr = h * 0.32, cyc = yb + h * 0.68, deciduous = type !== 'magnolia', ck = type === 'maple' ? KIND.cardMaple : deciduous ? KIND.cardDec : KIND.cardEv;
  const t1 = [u + lean[0] * 0.5, v + lean[1] * 0.5, yb + h * 0.28], t2 = [u + lean[0], v + lean[1], yb + h * 0.5];
  stem(W, F, [u, v, yb - 0.05], t1, 0.16, 0.12, bark); stem(W, F, t1, t2, 0.12, 0.09, bark);
  const nb = 5;
  for (let i = 0; i < nb; i++) {
    const a = ((i + hsh(sd, i, 7)) / nb) * Math.PI * 2, cu = Math.cos(a), cv = Math.sin(a), rr = cr * (0.55 + hsh(sd, i, 8) * 0.3);
    const e = [u + lean[0] + cu * rr, v + lean[1] + cv * rr, yb + h * (0.72 + hsh(sd, i, 9) * 0.14)], mid = [(t2[0] + e[0]) / 2, (t2[1] + e[1]) / 2, (t2[2] + e[2]) / 2 + 0.05];
    stem(W, F, t2, mid, 0.07, 0.05, bark); stem(W, F, mid, e, 0.05, 0.03, bark);
    for (const sgn of [-1, 1]) {
      const a2 = a + sgn * (0.5 + hsh(sd, i, 10 + sgn) * 0.4), f = [u + lean[0] + Math.cos(a2) * cr * 0.95, v + lean[1] + Math.sin(a2) * cr * 0.95, yb + h * (0.66 + hsh(sd, i, 12 + sgn) * 0.22)];
      stem(W, F, e, f, 0.03, 0.015, bark);
    }
  }
  const nc = 44;
  for (let c = 0; c < nc; c++) {
    // a point in the crown's ellipsoid shell, a card facing out of it
    const th = hsh(sd, c, 21) * Math.PI * 2, ph = Math.acos(1 - hsh(sd, c, 22) * 1.7), rad = 0.55 + hsh(sd, c, 23) * 0.4;
    const off = [Math.sin(ph) * Math.cos(th) * cr * rad, Math.sin(ph) * Math.sin(th) * cr * rad, Math.cos(ph) * cr * 0.8 * rad];
    const cen = [u + lean[0] + off[0], v + lean[1] + off[1], cyc + off[2] - 0.15], nrm = unit([off[0], off[1], off[2] * 1.4 + 0.1]);
    const e1 = unit([-nrm[1], nrm[0], 0]), e2 = unit([nrm[1] * e1[2] - nrm[2] * e1[1], nrm[2] * e1[0] - nrm[0] * e1[2], nrm[0] * e1[1] - nrm[1] * e1[0]]), cs = 0.3 + hsh(sd, c, 24) * 0.14;
    leafCard(W, F, cen, [e1[0] * cs, e1[1] * cs, e1[2] * cs], [e2[0] * cs, e2[1] * cs, e2[2] * cs], nrm, shade(rgb, 0.85 + hsh(sd, c, 25) * 0.35), ck, hsh(sd, c, 26));
  }
}

// a ragged-edged rectangle on the ground (a lawn or a bed): aux = the metres from its centre at each corner, color = (half width, half depth, tone), so the material can feather its edge
function softRect(W, F, u0, v0, u1, v1, y, kind, rnd, tone = 0.5) {
  const P = F.P, hw = (u1 - u0) / 2, hh = (v1 - v0) / 2, col = [hw, hh, tone];
  W.tri(P(u0, v0, y), P(u1, v0, y), P(u1, v1, y), col, kind, rnd, up, [[-hw, -hh], [hw, -hh], [hw, hh]]);
  W.tri(P(u0, v0, y), P(u1, v1, y), P(u0, v1, y), col, kind, rnd, up, [[-hw, -hh], [hw, hh], [-hw, hh]]);
}

// a fence of bars or pickets between two points on the lot line: posts, a plinth where asked, rails and one alpha-tested strip (the material cuts the bars)
function fenceRun(W, F, a, b, o) {
  const { type, h, yb, rgb, post: postRgb, plinth, plinthRgb, rnd } = o;
  const dx = b[0] - a[0], dv = b[1] - a[1], L = Math.hypot(dx, dv);
  if (L < 0.3) return;
  const tu = dx / L, tv = dv / L, P = F.P;
  const y1 = yb + (plinth || 0);
  if (plinth) boxAlong(W, F, a, b, 0.17, yb - SKIRT, y1, plinthRgb, KIND.solid, rnd, shade(plinthRgb, 1.1));
  const top = y1 + h;
  const kind = type === 'iron' ? KIND.iron : type === 'picket' ? KIND.picket : KIND.chain;
  const A = P(a[0], a[1], y1), B = P(b[0], b[1], y1), A2 = P(a[0], a[1], top), B2 = P(b[0], b[1], top);
  W.quad(A, B, B2, A2, rgb, kind, rnd, null, [0, 0], [L, 0], [L, h], [0, h]);
  // rails: a thin top rail and a low one; posts every 2.4 to 3 m
  const rh = type === 'iron' ? 0.05 : 0.04;
  boxAlong(W, F, a, b, 0.03, top - rh * 2, top - rh, postRgb, KIND.solid, rnd);
  if (type !== 'chain') boxAlong(W, F, a, b, 0.03, y1 + 0.12, y1 + 0.12 + rh, postRgb, KIND.solid, rnd);
  const nP = Math.max(1, Math.round(L / 2.6));
  for (let i = 0; i <= nP; i++) {
    const s = (i / nP) * L;
    post(W, F, a[0] + tu * s, a[1] + tv * s, type === 'iron' ? 0.045 : 0.05, y1, top + (type === 'iron' ? 0.08 : 0.04), postRgb, shade(postRgb, 1.15));
  }
}

// a low wall of stone or brick along a -> b, with piers (a pier at each end and one every 3.5 to 4.5 m)
function wallRun(W, F, a, b, o) {
  const { h, yb, rgb, pier, cap, rnd } = o;
  const dx = b[0] - a[0], dv = b[1] - a[1], L = Math.hypot(dx, dv);
  if (L < 0.3) return;
  const tu = dx / L, tv = dv / L;
  boxAlong(W, F, a, b, 0.17, yb - SKIRT, yb + h, rgb, KIND.solid, rnd, cap);
  const nP = Math.max(1, Math.round(L / 4));
  for (let i = 0; i <= nP; i++) {
    const s = (i / nP) * L;
    post(W, F, a[0] + tu * s, a[1] + tv * s, 0.22, yb - SKIRT, yb + h + 0.3, pier, cap);
  }
}

// ---- the plan --------------------------------------------------------------------------------------------------------------
// Chooses a house's yard and returns the function that writes it. ctx = {
//   F, id, y0, u0, u1 (the front wall's ends), Dp (the house's depth), partyL, partyR,
//   yd (the yard's depth: the front wall to the lot line, m), lotW (m, 0 unknown), extra (the side yard each side, m), doorU (the door's centre on the wall), gap (the walk),
//   avoid: [[u0, u1]] stretches of the front wall that hold a porch, a bay or the door, drive: { u0, u1, to, rgb } | null,
//   style: a YARD_STYLES key, canopy (0 to 1, the share of the lot under a tree crown in the lidar; unknown: -1), veg: { hedges, shrubs } in the house's world frame | null,
//   brickRgb, lin: hex -> linear rgb, house (the Rosedale house record: era, style) } and
//   returns { stats, push(A) }.
export function planYard(ctx) {
  const { F, id, u0, u1, partyL, partyR, yd, avoid = [], drive = null, lin } = ctx;
  const y0 = ctx.y0 + (ctx.lift || 0); // (the plot's ground: a sidewalk's height over the road the house stands on)
  const S = YARD_STYLES[ctx.style] || YARD_STYLES.city;
  const R = (label) => stream(id, 'yard:' + label);
  const rl = R('line'), rb = R('bed'), rs = R('shrub'), rt = R('tree'), rg = R('misc');
  const lotW = ctx.lotW || 0, Wd = u1 - u0;
  const extra = ctx.extra != null ? ctx.extra : lotW > 0 ? clamp((lotW - Wd) / 2, 0.3, 6) : 1.0;
  const uA = partyL ? u0 : u0 - extra, uB = partyR ? u1 : u1 + extra;
  const gap = ctx.gap || [(u0 + u1) / 2 - 0.7, (u0 + u1) / 2 + 0.7];
  const mid = F.xz((u0 + u1) / 2, 0);
  const stats = { site: { x: mid[0], z: mid[1], ox: F.out[0], oz: F.out[2], yd, style: ctx.style || 'city' }, hedges: 0, hedgeM: 0, lidarHedges: 0, lidarShrubs: 0, shrubs: 0, fence: null, beds: 0, lawn: 0, trees: 0, lamps: 0, rocks: 0, bags: 0, litter: 0 };
  Object.defineProperty(stats.site, 's', { value: stats, enumerable: false }); // (for the captures: what this yard drew)
  const yb = y0; // (the lot line's things stand on the house's ground height, sunk SKIRT into it)
  const veg = ctx.veg || null;
  ctx.veg = null; // (the lidar's hedges and shrubs are in `hedges` and `shrubs` below: `push` keeps this ctx, so the rest of the lidar's list would stay with every house's yard)

  // hedges and shrubs the lidar found, in the house's frame (u, v); the yard's zone is what the street sees: from the front of the house out to the lot line and a little beyond
  const zone = (u, v) => v < 3.5 && v > -yd - 1.6 && u > uA - 2.2 && u < uB + 2.2 && !(v > -0.4 && u > u0 - 0.3 && u < u1 + 0.3);
  const hedges = [], shrubs = [];
  if (veg) {
    for (const hd of veg.hedges || []) {
      const pts = hd.pts.map(([x, z]) => F.uv(x, z));
      if (!pts.some(([u, v]) => v < 0.6 && v > -yd - 1.6 && u > uA - 2.2 && u < uB + 2.2)) continue; // (a hedge only the back garden has: not in the yard)
      hedges.push({ pts, w: hd.w, h: hd.h });
    }
    for (const sh of veg.shrubs || []) {
      const [u, v] = F.uv(sh.x, sh.z);
      if (zone(u, v)) shrubs.push({ u, v, r: sh.r, h: sh.h });
    }
    shrubs.sort((p, q) => q.r - p.r);
    shrubs.length = Math.min(shrubs.length, 12);
  }
  // does the lidar's hedge cover the lot's front line? A hedge along it (within 1.4 m of the line, at least 3.5 m of it inside the lot's width) is the lot line's treatment
  let frontHedge = 0;
  for (const hd of hedges) {
    for (let i = 0; i + 1 < hd.pts.length; i++) {
      const [a, b] = [hd.pts[i], hd.pts[i + 1]];
      if (Math.abs((a[1] + b[1]) / 2 + yd) < 1.4 && Math.abs(b[0] - a[0]) > Math.abs(b[1] - a[1])) frontHedge += Math.max(0, Math.min(Math.max(a[0], b[0]), uB) - Math.max(Math.min(a[0], b[0]), uA));
    }
  }
  // the lot line: kept from the lidar's hedge where it found one; where the lidar saw an open yard and no hedge, a lower share takes the rule's treatment (a wall or fence is not visible
  // to it); under a tree (the lidar sees nothing below the crown) the rule is full
  const seen = ctx.canopy != null && ctx.canopy >= 0 ? 1 - clamp(ctx.canopy / 0.5, 0, 1) : 0;
  let line = weighted(LINES.map((k, i) => [k, S.line[i]]), rl());
  if (frontHedge >= 3.5) line = rl() < 0.3 ? 'iron' : null; // (a hedge stands there; now and then an iron fence behind it)
  else if (line === 'hedge' && seen > 0.6 && rl() < 0.6) line = null; // (an open yard with no hedge in the lidar is mostly an open yard)
  if (yd < 2.2) line = null;
  // a wall or a fence only where it stands well back from the kerb (jf-ykz): John's snow photograph of Chestnut Park shows open lawn from the kerb to the houses where the page stood an iron fence on a stone plinth
  // 4 to 5 m behind it. The kerb is found by marching out from the lot line across the frontage (the same walk as the boulders'); a stone, brick, iron or picket line within 5.2 m of the kerb is open lawn
  // instead, and a hedge line within 4 m of it. Where the kerb is not found the rule stays.
  if (line && ctx.edgeAt && S.openNearKerb !== 0) {
    let nearest = Infinity;
    for (const uu of [uA + 0.5, (uA + uB) / 2, uB - 0.5]) {
      if (ctx.edgeAt(uu, -yd) <= 0.2) { nearest = 0; break; }
      for (let vv = -yd - 0.25; vv > -yd - 9; vv -= 0.25) if (ctx.edgeAt(uu, vv) <= 0.2) { nearest = Math.min(nearest, -yd - vv); break; }
    }
    if (nearest < (line === 'hedge' ? 4 : 5.2)) { line = null; stats.openedNearKerb = 1; }
  }
  const gr = { h: rl(), tone: rl(), plinth: rl(), side: rl(), sideLen: rl(), gate: rl() };

  // cars standing in the drive (jf-ykz; js/driveway-cars.js draws them, instanced, from these): on the paved drive only, in from the lot line, nose in or out, one, now and then two nose to tail.
  // Never in the lawn and never short of the house's front wall. The world position of each car's centre and the direction its nose points (the drive's own axis)
  const rc = R('cars');
  stats.cars = [];
  if (drive && (S.cars || 0) > 0 && rc() < S.cars) {
    const L = 5.0, vStreet = -yd + 0.9, vEnd = drive.to > 0 ? drive.to - 0.3 : drive.to - 0.6, nose = rc() < 0.65 ? 1 : -1, uc = (drive.u0 + drive.u1) / 2, avail = vEnd - vStreet;
    const two = rc() < 0.25 && avail >= 2 * L + 1.0;
    if (avail >= L + 0.2) {
      const p0 = F.xz(uc, 0), p1 = F.xz(uc, 1), hx = p1[0] - p0[0], hz = p1[1] - p0[1], hl = Math.hypot(hx, hz) || 1;
      for (let i = 0; i < (two ? 2 : 1); i++) {
        const v = vStreet + L / 2 + i * (L + 0.8) + (two ? 0 : rc() * Math.min(1.5, avail - L - 0.2)), p = F.xz(uc + (rc() - 0.5) * 0.3, v);
        stats.cars.push({ x: p[0], z: p[1], hx: (nose * hx) / hl, hz: (nose * hz) / hl, y: y0 + 0.05 });
      }
    }
  }

  const colours = () => {
    const green = lin(weighted([[0x2e4a2b, 4], [0x37552d, 3], [0x2a4528, 3], [0x3d5c30, 2]], gr.tone));
    return { green };
  };

  return {
    stats,
    push(A) {
      const W = yardWriter(A);
      const wrng = R('walk');
      // ---- the walk and the drive (flat, on the ground)
      const c = (gap[0] + gap[1]) / 2;
      flat(W, F, [[gap[0] + 0.1, 0.05], [gap[1] - 0.1, 0.05], [gap[1] - 0.1, -yd], [gap[0] + 0.1, -yd]], y0 + 0.05, lin(0xb4b0a6), KIND.solid);
      if (drive) {
        const dr = R('drive'), ring = [[drive.u0, drive.to], [drive.u1, drive.to], [drive.u1, -yd], [drive.u0, -yd]];
        if (dr() < (S.pavers || 0)) flatUv(W, F, ring, y0 + 0.045, lin(weighted([[0x6c6c69, 4], [0x807b74, 3], [0x8f5d4a, 2], [0x57585c, 3], [0x9a948a, 2]], dr())), KIND.paver, dr()); // (interlocking pavers: Rosedale's drives)
        else flat(W, F, ring, y0 + 0.045, drive.rgb, KIND.solid);
      }

      // ---- the steps up to a porch: two low treads of stone at the walk's end
      if (ctx.steps) {
        const sw = 0.9, stone = lin(0xa9a59b), d = ctx.steps.depth;
        boxAlong(W, F, [ctx.steps.c - sw, -d - 0.32], [ctx.steps.c + sw, -d - 0.32], 0.16, y0 - 0.05, y0 + 0.15, stone, KIND.solid, 0.5, shade(stone, 1.12));
        boxAlong(W, F, [ctx.steps.c - sw * 0.85, -d - 0.02], [ctx.steps.c + sw * 0.85, -d - 0.02], 0.16, y0 - 0.05, y0 + 0.3, stone, KIND.solid, 0.5, shade(stone, 1.12));
      }

      // ---- the treads up to each door's slab (a Rosedale ground floor is raised: three risers), cheek walls on a share, and a pair of planters on the slab (or at the foot of a porch's steps)
      const rp = R('porch');
      const stoneS = lin(0xa9a59b);
      const flowerPal = [0xd9608c, 0xc0302f, 0x7a4fb0, 0xeee8dc, 0xe8c13a, 0xe07a2f, 0x8fa8e0, 0xf0a0b8];
      const palette = [lin(weighted(flowerPal.map((h, i) => [h, i === 3 ? 2 : 3]), rp())), lin(weighted(flowerPal.map((h) => [h, 1]), rp()))];
      const potCol = lin(weighted([[0xa4583b, 4], [0x9a968c, 3], [0x26272a, 2], [0x3a5f7d, 1]], rp()));
      const potsOn = rp() < (S.pots ?? 0.15), cheeksOn = rp() < (S.cheeks ?? 0.2);
      const potPlant = (kind0) => kind0 === 'ball' ? { kind: KIND.evergreen, rgb: lin(weighted([[0x24402a, 3], [0x2f5030, 3], [0x38582f, 2]], rp())) } : { kind: KIND.mound, rgb: palette[rp() < 0.7 ? 0 : 1] };
      for (const e of ctx.entries || []) {
        if (yd < e.depth + 2.5) continue;
        stoopSteps(W, F, e, y0, stoneS, cheeksOn);
        if (potsOn && e.w >= 1.3) {
          const kind0 = rp() < 0.45 ? 'ball' : 'flower', pp = potPlant(kind0);
          for (const sd of [-1, 1]) planter(W, F, e.c + sd * (e.w / 2 - 0.22), -e.depth + 0.26, { r: 0.24, h: 0.42, yb: y0 + e.rise, pot: potCol, plant: pp.rgb, kind: pp.kind, rnd: rp() });
          stats.pots = (stats.pots || 0) + 2;
        }
        stats.steps = (stats.steps || 0) + 1;
      }
      if (ctx.steps && potsOn && yd > ctx.steps.depth + 3) {
        const pp = potPlant(rp() < 0.5 ? 'ball' : 'flower');
        for (const sd of [-1, 1]) planter(W, F, ctx.steps.c + sd * 1.25, -ctx.steps.depth - 0.55, { r: 0.25, h: 0.45, yb: y0, pot: potCol, plant: pp.rgb, kind: pp.kind, rnd: rp() });
        stats.pots = (stats.pots || 0) + 2;
      }

      // ---- the lawn: between the walk and the drive, from the beds to the lot line
      const obstacles = [[gap[0] - 0.55, gap[1] + 0.55]];
      if (drive) obstacles.push([drive.u0 - 0.3, drive.u1 + 0.3]);
      obstacles.sort((p, q) => p[0] - q[0]);
      if (rg() < S.lawn && yd >= 2.6) {
        rg(); // (the lawn is the plot ground's own grass in the material; no colour is chosen here)
        let a = uA + 0.2;
        const lv0 = -yd + (line ? 0.5 : 0.1), lv1 = -(ctx.bedDepth ?? 0.95) - 0.3;
        for (const [o0, o1] of [...obstacles, [uB + 1, uB + 2]]) {
          const b = Math.min(o0, uB - 0.2);
          if (b - a > 0.8 && lv1 - lv0 > 0.8) { softRect(W, F, a - 0.3, lv0 - 0.3, b + 0.3, lv1 + 0.2, y0 + 0.035, KIND.lawn, rg()); stats.lawn++; }
          a = Math.max(a, o1);
        }
      }

      // ---- beds along the front wall (mulch, in the spans between the door, the porch and the bays) and the foundation shrubs
      const spans = [];
      let from = u0 + 0.2;
      const av = [...avoid].sort((p, q) => p[0] - q[0]);
      for (const [a0, a1] of av) { if (a0 - from > 1.3) spans.push([from, a0 - 0.2]); from = Math.max(from, a1 + 0.2); }
      if (u1 - 0.2 - from > 1.3) spans.push([from, u1 - 0.2]);
      const bedD = 0.8 + rb() * 0.4;
      const bedOn = rb() < S.beds && yd >= 2.4;
      const mulchTone = rb();
      const foundation = [];
      for (const [a, b] of spans) {
        if (bedOn) { softRect(W, F, a - 0.1, -0.15 - bedD, b + 0.1, -0.05, y0 + 0.04, KIND.bed, rb(), mulchTone); stats.beds++; }
        if (rs() < S.shrubs) {
          const n = clamp(Math.round((b - a) / 1.7), 1, 4);
          for (let i = 0; i < n; i++) {
            const u = a + ((i + 0.5 + (rs() - 0.5) * 0.5) / n) * (b - a);
            // (where the lidar has a shrub within 1.6 m, that one stands there instead)
            if (shrubs.some((s) => Math.hypot(s.u - u, s.v + 0.7) < 1.6)) continue;
            foundation.push({ u, v: -0.7 - rs() * 0.3, r: 0.38 + rs() * 0.34, h: 0.55 + rs() * 0.6 });
          }
        }
      }
      // a bed along each side of the walk (a mulch edge between it and the lawn), from the front wall's bed toward the street, a third of the walk's length or so
      if (bedOn && yd >= 4 && rb() < 0.7) {
        const wl = Math.min(yd - 1.0, 2.5 + rb() * Math.max(0, yd * 0.5 - 1.5)), bw = 0.55 + rb() * 0.3;
        for (const [a, b] of [[gap[0] - 0.05 - bw, gap[0] - 0.05], [gap[1] + 0.05, gap[1] + 0.05 + bw]]) {
          if (drive && b > drive.u0 - 0.2 && a < drive.u1 + 0.2) continue;
          if (a < uA + 0.3 || b > uB - 0.3) continue;
          softRect(W, F, a, -wl, b, -0.15 - bedD + 0.15, y0 + 0.04, KIND.bed, rb(), mulchTone); stats.beds++;
        }
      }
      // flower beds (jf-ykz): clumps of perennials in the front wall's bed and along the walk's beds, the bed's own colours; the material has them in flower in summer, dry in autumn, gone in winter
      const rfl = R('flowers');
      if (bedOn && rfl() < (S.flowers ?? 0.3)) {
        const hMax = 0.38 + rfl() * 0.3, flowerAt = (u, v, big) => {
          if (foundation.some((f) => Math.hypot(f.u - u, f.v - v) < f.r + 0.15)) return;
          mound(W, F, u, v, (big ? 0.34 : 0.26) + rfl() * 0.1, hMax * (0.8 + rfl() * 0.4), y0 + 0.03, palette[rfl() < 0.65 ? 0 : 1], KIND.mound, rfl());
          stats.flowers = (stats.flowers || 0) + 1;
        };
        for (const [a, b] of spans) for (let u = a + 0.4; u < b - 0.3; u += 0.75 + rfl() * 0.2) flowerAt(u + (rfl() - 0.5) * 0.15, -0.4 - bedD * (0.35 + rfl() * 0.3), true);
        if (yd >= 4) for (const side of [-1, 1]) {
          const uu = side < 0 ? gap[0] - 0.4 : gap[1] + 0.4;
          if (drive && uu > drive.u0 - 0.5 && uu < drive.u1 + 0.5) continue;
          if (uu < uA + 0.3 || uu > uB - 0.3) continue;
          for (let v = -1.1 - bedD; v > -Math.min(yd - 1.2, 3.6); v -= 0.8 + rfl() * 0.2) flowerAt(uu + (rfl() - 0.5) * 0.12, v, false);
        }
      }
      const shrubKinds = [[KIND.evergreen, 5], [KIND.deciduous, 4]];
      const shrubCol = (kind, x) => kind === KIND.evergreen ? lin(weighted([[0x24402a, 3], [0x2f5030, 3], [0x38582f, 2]], x)) : lin(weighted([[0x5d7a45, 3], [0x6b8a3d, 3], [0x4a6a35, 3], [0x7a3b4a, 1]], x));
      for (const s of foundation) {
        const k = weighted(shrubKinds, rs());
        shrubMass(W, F, s.u, s.v, s.r, s.r, s.h, y0 - 0.1, shrubCol(k, rs()), k, rs());
        stats.shrubs++;
      }
      // the lidar's shrub masses
      for (const s of shrubs) {
        const k = s.h > 2.2 ? KIND.deciduous : weighted(shrubKinds, rs());
        const r = clamp(s.r, 0.35, 2.4), h = clamp(s.h, 0.5, 4.2);
        shrubMass(W, F, s.u, s.v, r, r, h, y0 - 0.1, shrubCol(k, rs()), k, rs());
        stats.lidarShrubs++;
      }

      // ---- the hedges the lidar found, cut where the walk and the drive cross them
      const gate = [[gap[0] - 0.15, gap[1] + 0.15]];
      if (drive) gate.push([drive.u0 - 0.15, drive.u1 + 0.15]);
      const cutSeg = (a, b) => { // [a, b] with the gate gaps cut out of it where it runs along the lot line
        const onLine = Math.abs((a[1] + b[1]) / 2 + yd) < 1.5 && Math.abs(b[0] - a[0]) > Math.abs(b[1] - a[1]);
        if (!onLine) return [[a, b]];
        let pieces = [[a, b]];
        const ascending = a[0] <= b[0];
        for (const [g0, g1] of gate) {
          pieces = pieces.flatMap(([p, q]) => {
            const lo = Math.min(p[0], q[0]), hi = Math.max(p[0], q[0]);
            if (hi <= g0 || lo >= g1) return [[p, q]];
            const at = (uu) => { const t = (uu - p[0]) / ((q[0] - p[0]) || 1e-6); return [uu, p[1] + (q[1] - p[1]) * t]; };
            const out = [];
            if (ascending ? p[0] < g0 : p[0] > g1) out.push([p, at(ascending ? g0 : g1)]);
            if (ascending ? q[0] > g1 : q[0] < g0) out.push([at(ascending ? g1 : g0), q]);
            return out;
          });
        }
        return pieces;
      };
      for (const hd of hedges) {
        const hrng = stream(id, 'hedge:' + Math.round(hd.pts[0][0] * 10) + ':' + Math.round(hd.pts[0][1] * 10));
        const evergreen = hd.h >= 1.6 || hrng() < 0.6;
        const kind = evergreen ? KIND.evergreen : KIND.deciduous;
        const rgb = evergreen ? lin(weighted([[0x2e4a2b, 4], [0x37552d, 3], [0x2a4528, 3], [0x3d5c30, 2]], hrng())) : lin(weighted([[0x4a6a35, 3], [0x557a3a, 3], [0x3f5f33, 2]], hrng()));
        const rnd = hrng();
        const w = clamp(hd.w * 0.85, 0.5, 2.6), h = clamp(hd.h, 0.6, 4.0);
        for (let i = 0; i + 1 < hd.pts.length; i++) {
          for (const [p, q] of cutSeg(hd.pts[i], hd.pts[i + 1])) {
            const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
            if (L < 0.4) continue;
            // (a long run is cut into pieces of at most 6 m so a hedge's height wobbles a little)
            const n = Math.max(1, Math.round(L / 5));
            for (let k = 0; k < n; k++) {
              const a = [p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n], b = [p[0] + (q[0] - p[0]) * (k + 1) / n, p[1] + (q[1] - p[1]) * (k + 1) / n];
              hedgeRun(W, F, a, b, w, h * (0.96 + hrng() * 0.08), yb, rgb, kind, rnd, k === 0 || k === n - 1);
            }
            stats.hedgeM += L;
          }
        }
        stats.hedges++; stats.lidarHedges++;
      }

      // ---- the lot line from the rule: along the street edge of the lot (a gap at the walk, the drive's mouth), and a short return along each open side
      if (line) {
        const hh = lerp(gr.h, line === 'hedge' ? S.hedgeH : S.wallH);
        const stoneRgb = lin(weighted([[0x9a968c, 3], [0x8a8478, 2], [0xa8a398, 2]], gr.tone)), pierRgb = lin(0xb5b0a4);
        const brickCol = ctx.brickRgb ? shade(ctx.brickRgb, 0.85) : lin(0x7c6154);
        const hedgeRgb = colours().green;
        const sideLen = Math.min(yd - 0.4, 2.5 + gr.sideLen * 4);
        const doSide = gr.side < 0.6;
        const runs = [[[uA, -yd], [gap[0], -yd]], [[gap[1], -yd], [uB, -yd]]];
        if (doSide) {
          if (!partyL) runs.push([[uA, -yd], [uA, -yd + sideLen]]);
          if (!partyR) runs.push([[uB, -yd], [uB, -yd + sideLen]]);
        }
        const cuts = [];
        for (const r of runs) for (const seg of drive && Math.abs(r[0][1] - r[1][1]) < 1e-3 ? splitDrive(r, drive) : [r]) cuts.push(seg);
        const ironH = 0.95 + gr.h * 0.5, plinth = 0.3 + gr.plinth * 0.25;
        const picketRgb = lin(weighted([[0xe9e6dc, 6], [0xd8d4c8, 3], [0x8d9aa2, 1], [0x7a5b3f, 2], [0x4c6a58, 1]], gr.tone));
        for (const [a, b] of cuts) {
          if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.7) continue;
          const side = Math.abs(a[0] - b[0]) < 1e-3;
          const k = side ? 0.8 : 1;
          if (line === 'hedge') { hedgeRun(W, F, a, b, 0.8 + gr.plinth * 0.4, hh * k, yb, hedgeRgb, KIND.evergreen, gr.tone); stats.hedges++; stats.hedgeM += Math.hypot(b[0] - a[0], b[1] - a[1]); }
          else if (line === 'stone' || line === 'brick') wallRun(W, F, a, b, { h: hh * k, yb, rgb: line === 'stone' ? stoneRgb : brickCol, pier: line === 'stone' ? pierRgb : shade(brickCol, 1.12), cap: lin(0xb5b0a4), rnd: gr.tone });
          else if (line === 'iron') fenceRun(W, F, a, b, { type: 'iron', h: ironH * k, yb, rgb: lin(0x1a1b1d), post: lin(0x1a1b1d), plinth: gr.plinth < 0.6 ? plinth : 0, plinthRgb: stoneRgb, rnd: gr.tone });
          else if (line === 'picket') fenceRun(W, F, a, b, { type: 'picket', h: (0.8 + gr.h * 0.25) * k, yb, rgb: picketRgb, post: picketRgb, plinth: 0, rnd: gr.tone });
          else if (line === 'chain') fenceRun(W, F, a, b, { type: 'chain', h: 1.05 + gr.h * 0.3, yb, rgb: lin(0x8f969b), post: lin(0x6f767a), plinth: 0, rnd: gr.tone });
        }
        // piers either side of the gate on a wall or a fence of stone or iron
        if (line === 'stone' || line === 'brick' || (line === 'iron' && gr.gate < 0.7)) {
          for (const u of [gap[0] - 0.12, gap[1] + 0.12]) post(W, F, u, -yd, 0.22, yb - SKIRT, yb + hh + 0.35, line === 'brick' ? shade(brickCol, 1.12) : pierRgb, lin(0xb5b0a4));
        }
        stats.fence = line;
      }

      // ---- the odd ornamental tree (a Japanese maple, a crab apple, a magnolia or a dwarf conifer, jf-aru) and the odd lamp post at the walk
      if (rt() < S.tree && yd >= 4 && (ctx.canopy == null || ctx.canopy < 0.3)) {
        const side = rt() < 0.5 ? -1 : 1;
        const u = side < 0 ? (partyL ? u0 + 1 : Math.max(uA + 1.2, u0 - 0.5)) : (partyR ? u1 - 1 : Math.min(uB - 1.2, u1 + 0.5));
        const v = -yd * (0.45 + rt() * 0.25), type = weighted([['maple', S.maple ?? 4], ['crab', 3], ['magnolia', 2], ['conifer', 3]], rt());
        const rgb = type === 'maple' ? lin(weighted([[0x6a1f2b, 3], [0x7a2a33, 2], [0x4a1c2a, 1]], rt())) : type === 'crab' ? lin(weighted([[0x5d7a45, 3], [0x4f6f3e, 2], [0x6a7a3c, 1]], rt()))
          : type === 'magnolia' ? lin(weighted([[0x2f4a30, 3], [0x36563a, 2]], rt())) : lin(weighted([[0x2a4a3a, 3], [0x2f5240, 2], [0x3a5a4a, 1]], rt()));
        smallTree(W, F, u, v, { type, h: 2.8 + rt() * 1.4, yb: y0 - 0.05, rgb, rnd: rt() });
        stats.trees++;
      }
      // ---- boulders at the curb (jf-qw7): grey granite and reddish sandstone, set in the boulevard at the drive's mouth and at the lot's corner, now and then a row of four or five. The
      // curb is found by marching out from the lot line until the road's edge is 0.2 m away (ctx.edgeAt(u, v), metres from the pavement's edge); a stable seed per lot
      const rk = R('rocks');
      const curbV = (uu) => {
        if (!ctx.edgeAt || ctx.edgeAt(uu, -yd) <= 0.2) return null;
        for (let vv = -yd - 0.25; vv > -yd - 9; vv -= 0.25) if (ctx.edgeAt(uu, vv) <= 0.2) return vv;
        return null;
      };
      if (ctx.edgeAt && S.rocks > 0) {
        const rockRgb = (kind) => kind === 'sand' ? lin(weighted([[0x9c5a3c, 3], [0xa8654a, 2], [0x8a4e36, 2]], rk())) : lin(weighted([[0x85827a, 3], [0x6f6d68, 2], [0x9a968c, 2]], rk()));
        const put = (uu, kind, r, rowTone) => {
          const vc = curbV(uu);
          if (vc == null) return;
          const rr = r * (0.8 + rk() * 0.4);
          const rv = vc + 0.4 + rr * 0.9;
          if (rv > -yd + 2.2) return; // (a curb too near the house: the road's edge is mis-measured, not a boulevard)
          boulder(W, F, uu, rv, { r: rr, hf: 0.55 + rk() * 0.25, yb: y0 - 0.02, rgb: rockRgb(kind || (rowTone != null ? rowTone : rk() < 0.4 ? 'sand' : 'grey')), rnd: rk(), sx: 1.05 + rk() * 0.4 });
          stats.rocks++;
        };
        const row = rk() < 0.16 * S.rocks && !partyL && !partyR; // (a row of boulders along the curb: one lot in ten or so)
        if (row) {
          const kind = rk() < 0.6 ? 'sand' : 'grey', n = 3 + Math.floor(rk() * 3), c0 = (uA + uB) / 2 + (rk() - 0.5) * Math.max(0, uB - uA - 4);
          for (let i = 0; i < n; i++) put(c0 + (i - (n - 1) / 2) * (1.0 + rk() * 0.35), kind, 0.5 + rk() * 0.2);
        } else {
          if (drive) { // (either side of the drive's mouth)
            if (rk() < 0.65 * S.rocks) put(drive.u0 - 0.9 - rk() * 0.5, null, 0.5 + rk() * 0.3);
            if (rk() < 0.65 * S.rocks) put(drive.u1 + 0.9 + rk() * 0.5, null, 0.5 + rk() * 0.3);
          }
          if (!partyL && rk() < 0.45 * S.rocks) put(uA + 0.3 + rk() * 1.5, null, 0.48 + rk() * 0.3); // (the lot's corner)
          if (rk() < 0.2 * S.rocks) put((uA + uB) / 2 + (rk() - 0.5) * (uB - uA) * 0.6, null, 0.4 + rk() * 0.25); // (and one in the middle of its frontage)
        }
      }

      // ---- fallen leaves on the boulevard (jf-qw7): a ragged-edged patch from the lot line to the curb across the lot's frontage, shown by the material only from the colour's peak until the snow
      if (ctx.edgeAt && (S.litter ?? 1) > 0) {
        const rl2 = R('litter'), uc = (uA + uB) / 2, vc = curbV(uc);
        if (vc != null && vc < -yd - 0.8 && vc > -yd - 8) {
          softRect(W, F, uA - 0.2, vc - 0.1, uB + 0.2, -yd + 0.5, y0 + 0.05, KIND.litter, rl2(), rl2());
          stats.litter++;
        }
      }

      // ---- paper leaf bags at the curb (jf-qw7): two or three together, beside the drive's mouth or on the frontage; shown by the material only in the weeks of the autumn collection
      if (ctx.edgeAt && (S.bags || 0) > 0) {
        const rbg = R('bags');
        if (rbg() < S.bags) {
          const uu = drive ? (rbg() < 0.5 ? drive.u0 - 1.0 : drive.u1 + 1.0) : (uA + uB) / 2 + (rbg() - 0.5) * (uB - uA) * 0.7;
          const vc = curbV(uu);
          if (vc != null && vc + 0.7 < -yd + 2.2) {
            const n = 2 + Math.floor(rbg() * 2), kraft = lin(weighted([[0xb89a6a, 3], [0xa8895a, 2], [0xc4a875, 2]], rbg()));
            for (let i = 0; i < n; i++) { leafBag(W, F, uu + (i - (n - 1) / 2) * 0.5 + (rbg() - 0.5) * 0.12, vc + 0.7 + (rbg() - 0.5) * 0.2, { yb: y0 - 0.02, rgb: kraft, rnd: rbg(), yaw: (rbg() - 0.5) * 0.8, h: 0.7 + rbg() * 0.2 }); stats.bags++; }
          }
        }
      }

      if (rg() < S.lamp && yd >= 3.6) {
        const u = gap[1] + 0.45, v = -yd + 0.55;
        post(W, F, u, v, 0.05, y0, y0 + 2.2, lin(0x1d1e20), lin(0x1d1e20));
        post(W, F, u, v, 0.12, y0 + 2.2, y0 + 2.5, lin(0xe8dcb0), lin(0x1d1e20));
        stats.lamps++;
      }
      void wrng; void c;
      stats.tris = W.tris;
      return W.tris;
    }
  };
}

// a street-line run with the drive's mouth cut out of it
function splitDrive(run, d) {
  const [a, b] = run, lo = Math.min(a[0], b[0]), hi = Math.max(a[0], b[0]), v = a[1];
  if (hi <= d.u0 - 0.15 || lo >= d.u1 + 0.15) return [run];
  const out = [];
  if (d.u0 - 0.15 - lo > 0.5) out.push([[lo, v], [d.u0 - 0.15, v]]);
  if (hi - (d.u1 + 0.15) > 0.5) out.push([[d.u1 + 0.15, v], [hi, v]]);
  return out;
}

/** The yard style of a Rosedale house record (js/rosedale-houses.js: its style code and the lot's frontage): the post-war and Moderne houses stand behind plainer yards, a big
 *  lot of a Georgian, revival, Victorian or Tudor house behind the grander ones (walls and piers, wrought iron) */
export function rosedaleYardStyle(h) {
  if (h.style === 10 || h.style === 11) return 'postwar';
  if (h.lotW >= 15 && (h.style === 2 || h.style === 3 || h.style === 5)) return 'rosedaleGrand';
  return 'rosedale';
}

// The yard style of a place by the neighbourhood's name (js/city-config.js districtAt): the lot line's odds (YARD_STYLES) follow the streets John named
const STYLE_BY_NAME = [
  [/Rosedale|Moore Park|Summerhill|Casa Loma|Forest Hill|Lawrence Park|Governor/, 'rosedale'],
  [/Leaside|Bennington|Thorncliffe|Flemingdon|Victoria Village|Davisville|Eglinton|Yonge-Doris|North Toronto|Mount Pleasant|Don Mills|Wynford/, 'postwar'],
  [/Cabbagetown|Regent Park|Moss Park|Church-Wellesley|St\.? ?James|Corktown|Trefann/, 'cabbagetown'],
  [/Beaches|Birchcliff|Balmy|Kingston/, 'beaches'],
  [/Riverdale|Blake-Jones|Greenwood|Leslieville|East End|Danforth|Playter|Broadview|Woodbine|Pape|Greektown|East York|Gerrard/, 'eastEnd'],
  [/Annex|Wychwood|Palmerston|Little Italy|Dufferin|Dovercourt|Trinity|Bellwoods|High Park|Roncesvalles|Parkdale|Seaton|Christie|Harbord|Humewood|Davenport|Yonge-St|Brockton|Bloor|Runnymede|Junction|Swansea|Lansing|Old Mill|Kensington|Little Portugal|Mirvish/, 'annex']
];
export function yardStyleOfPlace(name) {
  for (const [re, style] of STYLE_BY_NAME) if (re.test(name || '')) return style;
  return 'city';
}
