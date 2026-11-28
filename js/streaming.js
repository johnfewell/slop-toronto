(function (root) {
'use strict';
// js/streaming.js: the streaming scheduler and the "site" (docs/streaming-plan.md section 3.4, 3.5 and step 1).
//
// One priority queue of build jobs, run a few milliseconds a frame. A job is a generator: every `yield` is a unit of work
// done (the scheduler keeps going while its frame budget lasts), `yield STREAM_FRAME` gives the rest of the frame back (a
// warm-up draw that has to be seen by the GPU first), and `yield { wait: promise }` parks the job until the promise settles
// (a script that is loading). A job's return value is its result.
//
// A site is a fixed place with a bound, data scripts, a builder (a generator) and a mount: High Park's features, the
// Island's woods, Biidaasige Park, the waterfront. It is built when the player's bound comes within the site's radius, or
// when something asks for it (a teleport's destination, a link, a saved position: `request`, `openAt`). The same queue will
// carry the tile jobs of the later steps, ordered by the rule of 3.4:
//   1. pinned first (the tile under the player, a teleport's destination, a ride's corridor);
//   2. level, then distance (every N before any M, M before F, F before D; inside a level nearest first);
//   3. toward the heading: distance is measured from the player's position pushed forward along their velocity (two seconds
//      of travel, at most 250 m) and a job in the 90 degree cone ahead has its distance cut by a quarter.
//
// The lifecycle of a job: cold, requested, decoded, building, staged, resident, evicting, failed. A site goes cold ->
// requested (asked for) -> decoded (its scripts are in) -> building -> staged (built, hidden, warming) -> resident (shown).
// Eviction (a site or tile going back to cold) needs the engine of step 4 (removing a built piece from the culling and
// the colliders): until then `evict` is not offered and a site stays resident (`evictable: false` in `stats()`).

const STREAM_FRAME = Object.freeze({ frame: true });
const STATES = Object.freeze(['cold', 'requested', 'decoded', 'building', 'staged', 'resident', 'evicting', 'failed']);
const LEVELS = Object.freeze({ N: 0, M: 1, F: 2, D: 3 });
const TILE = 1000; // (the plan's 1 km tile of the game's own frame; floor(x / 1000), floor(z / 1000))

// The tile of a point and its name (the index's key and the file prefix: tools/build-tiles.mjs)
const areaAt = (x, z) => { const ix = Math.floor(x / TILE), iz = Math.floor(z / TILE); return { ix, iz, id: `${ix}_${iz}`, x0: ix * TILE, z0: iz * TILE, x1: ix * TILE + TILE, z1: iz * TILE + TILE }; };

// The distance from (x, z) to a box { x0, x1, z0, z1 } (0 inside)
const distanceToBox = (b, x, z) => Math.hypot(Math.max(b.x0 - x, 0, x - b.x1), Math.max(b.z0 - z, 0, z - b.z1));
const inBox = (b, x, z, m = 0) => x >= b.x0 - m && x <= b.x1 + m && z >= b.z0 - m && z <= b.z1 + m;

// The point the distance is measured from: the position pushed ahead along the velocity (3.4 rule 4)
function focusPoint(position, velocity) {
  let x = position.x, z = position.z;
  if (velocity) {
    let fx = velocity.x * 2, fz = velocity.z * 2;
    const m = Math.hypot(fx, fz);
    if (m > 250) { fx *= 250 / m; fz *= 250 / m; }
    x += fx; z += fz;
  }
  return { x, z, vx: velocity ? velocity.x : 0, vz: velocity ? velocity.z : 0 };
}

// Per-tier frame budgets in milliseconds (3.5): 4 desktop, 3 mid tiers, 2 phones; 12 while the loading screen or a teleport's
// veil is up (nothing is moving and nobody can see a long frame)
const BUDGET_MS = Object.freeze({ high: 4, medium: 3, low: 2, veil: 12 });

function createScheduler(opts = {}) {
  const now = opts.now || (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
  const log = opts.log || ((...a) => console.info(...a));
  const jobs = new Map(); // id -> job
  const sites = new Map(); // id -> site
  const caps = { fetch: opts.fetchCap ?? 3, build: opts.buildCap ?? 2, attachPerFrame: 1, uploadBytesPerFrame: 1.5 * 1048576 };
  const inFlight = { fetch: 0, build: 0 };
  const frameUse = { attach: 0, upload: 0 };
  let budgetMs = opts.budgetMs ?? BUDGET_MS.high;
  let veil = false;
  let focus = { x: 0, z: 0, vx: 0, vz: 0 };
  let frameNo = 0;
  const counters = { ticks: 0, units: 0, slowUnits: 0, spentMs: 0, maxFrameMs: 0, requested: 0, built: 0, failed: 0 };
  let settleWaiters = [];

  // ---- priority (lower first) ----------------------------------------------------------------------------------------
  function distanceOf(job) {
    let d;
    if (job.box) d = distanceToBox(job.box, focus.x, focus.z);
    else d = Math.hypot(job.x - focus.x, job.z - focus.z);
    // (the cone ahead: a job within 45 degrees of the heading has its distance cut by a quarter, for a player who is moving)
    const sp = Math.hypot(focus.vx, focus.vz);
    if (sp > 1) {
      const cx = job.box ? (job.box.x0 + job.box.x1) / 2 : job.x, cz = job.box ? (job.box.z0 + job.box.z1) / 2 : job.z;
      const dx = cx - focus.x, dz = cz - focus.z, dm = Math.hypot(dx, dz);
      if (dm > 1 && (dx * focus.vx + dz * focus.vz) / (dm * sp) > Math.SQRT1_2) d *= 0.75;
    }
    return d;
  }
  const rank = (job) => [job.pinned ? 0 : 1, job.level, distanceOf(job)];
  function compare(a, b) {
    const ra = rank(a), rb = rank(b);
    for (let i = 0; i < 3; i++) if (ra[i] !== rb[i]) return ra[i] - rb[i];
    return a.seq - b.seq;
  }

  // ---- jobs ----------------------------------------------------------------------------------------------------------
  let seq = 0;
  function enqueue(spec) {
    const existing = jobs.get(spec.id);
    if (existing && existing.state !== 'failed' && existing.state !== 'cold') {
      if (spec.pinned) existing.pinned = true;
      return existing;
    }
    const job = Object.assign({ level: LEVELS.N, pinned: false, state: 'requested', x: 0, z: 0, box: null, label: spec.id }, spec,
      { seq: seq++, gen: null, parked: null, waitingOn: null, startedAt: 0, doneAt: 0, units: 0, busyMs: 0, result: undefined, error: null, requestedAt: now() });
    job.done = new Promise((resolve) => { job.resolve = resolve; });
    jobs.set(job.id, job);
    counters.requested++;
    return job;
  }

  function finish(job, ok, value) {
    job.doneAt = now();
    job.state = ok ? 'resident' : 'failed';
    job.result = value;
    if (ok) counters.built++; else counters.failed++;
    job.resolve(ok);
    job.onDone?.(ok, value, job);
    checkSettled();
  }

  // Runs one job's generator for as long as `until` (a performance.now() time) allows; returns true while it has more to do this frame
  function runJob(job, until) {
    if (job.parked) {
      if (!job.parked.settled) return false;
      job.parked = null;
    }
    if (!job.gen) {
      job.state = job.state === 'requested' ? 'building' : job.state;
      job.startedAt = now();
      try { job.gen = job.steps(job); } catch (e) { job.error = e; log(`[streaming] ${job.id} could not start`, e); finish(job, false, e); return false; }
    }
    for (;;) {
      const s0 = now();
      let r;
      try { r = job.gen.next(); } catch (e) {
        job.error = e; log(`[streaming] ${job.id} failed`, e); finish(job, false, e); return false;
      }
      const spent = now() - s0;
      job.busyMs += spent; job.units++; counters.units++; counters.spentMs += spent;
      if (spent > 40) { counters.slowUnits++; (job.slow = job.slow || []).push(`${job.label}${typeof r.value === 'string' ? ' ' + r.value : ''} ${Math.round(spent)}ms`); }
      if (r.done) { finish(job, true, r.value); return false; }
      const v = r.value;
      if (v === STREAM_FRAME) return false;
      if (v && typeof v === 'object' && v.wait && typeof v.wait.then === 'function') {
        const p = { settled: false };
        job.parked = p;
        v.wait.then(() => { p.settled = true; }, (e) => { p.settled = true; job.waitError = e; });
        return false;
      }
      if (typeof v === 'string') job.phase = v;
      if (now() >= until) return true;
    }
  }

  // One frame: the focus, the sites in range, then jobs in priority order until the frame's budget is spent
  function tick(position, velocity, dt) {
    frameNo++;
    counters.ticks++;
    frameUse.attach = 0; frameUse.upload = 0;
    focus = focusPoint(position, velocity);
    requestSitesInRange();
    const t0 = now();
    const until = t0 + (veil ? BUDGET_MS.veil : budgetMs);
    const live = [...jobs.values()].filter((j) => j.state === 'requested' || j.state === 'decoded' || j.state === 'building' || j.state === 'staged');
    live.sort(compare);
    for (const job of live) {
      if (now() >= until) break;
      runJob(job, until);
    }
    const used = now() - t0;
    if (used > counters.maxFrameMs) counters.maxFrameMs = used;
    return used;
  }

  // Run a job to the end now (the old start: ?stream=all builds the sites in the order the page always did, before the first frame)
  function runNow(job) {
    if (job.state === 'resident' || job.state === 'failed') return job.result;
    for (let guard = 0; guard < 1e6 && job.state !== 'resident' && job.state !== 'failed'; guard++) {
      if (job.parked && !job.parked.settled) throw new Error(`streaming: ${job.id} waits on a promise and cannot run now`);
      runJob(job, Infinity);
    }
    return job.result;
  }

  // ---- sites ---------------------------------------------------------------------------------------------------------
  // spec: { id, label, box: { x0, x1, z0, z1 }, radius, load?: () => Promise, steps: function* (ctx), evictable?: false, level? }
  function registerSite(spec) {
    if (!spec.id || !spec.box || typeof spec.steps !== 'function') throw new Error('streaming: a site needs id, box and steps');
    if (sites.has(spec.id)) throw new Error(`streaming: site ${spec.id} is registered twice`);
    const site = Object.assign({ label: spec.id, radius: 1000, evictable: false, level: LEVELS.N, state: 'cold', job: null }, spec);
    sites.set(site.id, site);
    return site;
  }

  // Ask for a site now (a teleport, a link, a ride, openAt); resolves true when it is resident, false when it failed
  function request(id, o = {}) {
    const site = sites.get(id);
    if (!site) return Promise.resolve(false);
    if (site.state === 'resident') return Promise.resolve(true);
    if (site.state === 'failed') return Promise.resolve(false);
    if (!site.job) startSiteJob(site, !!o.pin);
    else if (o.pin) site.job.pinned = true;
    return site.job.done;
  }

  function startSiteJob(site, pinned) {
    site.state = 'requested';
    site.job = enqueue({
      id: `site:${site.id}`, kind: 'site', label: site.id, box: site.box, level: site.level, pinned,
      steps: function* (job) {
        if (site.load) {
          site.state = 'requested';
          yield { wait: Promise.resolve(site.load()) };
          if (job.waitError) throw job.waitError;
          site.state = 'decoded';
          yield STREAM_FRAME; // (the scripts ran: the build starts on the next frame)
        }
        site.state = 'building';
        const result = yield* site.steps({ site, job, request, STREAM_FRAME, setState: (s) => { site.state = s; } });
        site.state = 'resident';
        site.result = result;
        return result;
      },
      onDone: (ok, v) => { site.state = ok ? 'resident' : 'failed'; site.onDone?.(ok, v, site); }
    });
    return site.job;
  }

  let siteMode = 'distance'; // distance | all (?stream=all: every site is asked for at once) | off (no site is asked for by distance: tests)
  function requestSitesInRange() {
    if (siteMode === 'off') return;
    for (const site of sites.values()) {
      if (site.state !== 'cold' || site.job) continue;
      if (siteMode === 'all' || distanceToBox(site.box, focus.x, focus.z) <= site.radius) startSiteJob(site, false);
    }
  }

  // The sites a point is within reach of (a teleport's destination: what has to be resident before the player arrives)
  const sitesNear = (x, z, margin = 0) => [...sites.values()].filter((s) => distanceToBox(s.box, x, z) <= s.radius + margin);

  // ---- settled, stats, the public API ----------------------------------------------------------------------------------
  const busy = () => [...jobs.values()].some((j) => j.state === 'requested' || j.state === 'decoded' || j.state === 'building' || j.state === 'staged');
  function checkSettled() {
    if (busy() || !settleWaiters.length) return;
    const w = settleWaiters; settleWaiters = [];
    for (const f of w) f(true);
  }
  // Resolves when no job is queued or building (the tools wait on it after a teleport, 2 of the plan's section 2)
  const settled = () => (busy() ? new Promise((resolve) => { settleWaiters.push(resolve); }) : Promise.resolve(true));

  // A destination is ready when its sites are resident (the tile layers join this in the later steps). Pins them
  function openAt(point, heading, o = {}) {
    const near = sitesNear(point.x, point.z, o.margin || 0);
    return Promise.all(near.map((s) => request(s.id, { pin: true }))).then((all) => all.every(Boolean));
  }

  function stats() {
    const bySite = {};
    for (const s of sites.values()) {
      const j = s.job;
      bySite[s.id] = { state: s.state, pinned: !!j?.pinned, units: j?.units || 0, busyMs: j ? Math.round(j.busyMs) : 0, startedAt: j?.startedAt || 0, doneAt: j?.doneAt || 0, evictable: !!s.evictable, slow: j?.slow || [] };
    }
    const counts = {};
    for (const st of STATES) counts[st] = 0;
    for (const s of sites.values()) counts[s.state]++;
    return { frame: frameNo, budgetMs: veil ? BUDGET_MS.veil : budgetMs, veil, focus: { x: Math.round(focus.x), z: Math.round(focus.z) }, sites: bySite, siteStates: counts,
      queued: [...jobs.values()].filter((j) => j.state === 'requested' || j.state === 'building' || j.state === 'staged').length,
      caps: { ...caps, inFlight: { ...inFlight } }, counters: { ...counters }, mode: siteMode };
  }

  // The caps (3.5): a unit that fetches, runs a worker build, attaches or uploads asks first; false means "not this frame"
  const caps_ = {
    takeFetch() { if (inFlight.fetch >= caps.fetch) return false; inFlight.fetch++; return true; },
    doneFetch() { inFlight.fetch = Math.max(0, inFlight.fetch - 1); },
    takeBuild() { if (inFlight.build >= caps.build) return false; inFlight.build++; return true; },
    doneBuild() { inFlight.build = Math.max(0, inFlight.build - 1); },
    takeAttach() { if (frameUse.attach >= caps.attachPerFrame) return false; frameUse.attach++; return true; },
    takeUpload(bytes) { if (frameUse.upload > 0 && frameUse.upload + bytes > caps.uploadBytesPerFrame) return false; frameUse.upload += bytes; return true; }
  };

  return {
    registerSite, request, openAt, tick, runNow, settled, stats, areaAt, sitesNear, enqueue,
    caps: caps_, jobs, sites,
    get siteMode() { return siteMode; }, set siteMode(m) { siteMode = m; },
    setBudget(ms) { budgetMs = ms; },
    setVeil(on) { veil = !!on; },
    siteState: (id) => sites.get(id)?.state || null
  };
}

// The budget by quality tier (quality.js: 'high' | 'medium' | 'low')
const budgetFor = (tier) => BUDGET_MS[tier] ?? BUDGET_MS.high;

const api = { createScheduler, STREAM_FRAME, STATES, LEVELS, TILE, BUDGET_MS, budgetFor, areaAt, distanceToBox, inBox, focusPoint };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (root && root.CITY) root.CITY.streamingLib = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null));
