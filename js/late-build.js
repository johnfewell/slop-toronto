(function () {
'use strict';
// js/late-build.js — builds that run a few milliseconds a frame after the city's first frame (jf-xgi, docs/start-up-load.md).
//
// The traffic and the transit layer (the road network, the cars' logic, the streetcars, the buses, the rail corridor, the road
// paint) are not needed to draw the first frame, but each is one call of 0.15 to 2 s: run after the first frame as single
// calls they would freeze the page. Their builders are generators (`buildRoadNetworkSteps`, `createTrafficSystemSteps`, ...)
// that yield between their parts; `createLateBuild().run(name, steps)` runs one of them a few milliseconds a frame (`tick`,
// called once a frame by the page), the next waiting its turn, and answers with the generator's return value.
//
// `createLateShell(stub)` is the object the rest of the page holds while the real one does not exist yet: the audio, the map
// and the rides take their references to `trafficSystem` when they are made, long before it is built. The shell has the
// stub's own members (inert ones: an `update` that does nothing, arrays the real system then fills in place) and `fill(real)`
// puts the real object's members over them, getters kept as getters.
const C = window.CITY = window.CITY || {};

// When the running slice ends (performance.now(); never, outside a slice): a builder's loop asks `CITY.lateDue()` after each piece of work and yields
// once it has passed, so a step is as long as one piece of work, not a count of them picked on a fast machine (phone profile, jf-lo4)
let sliceEnd = Infinity;
const lateDue = () => performance.now() >= sliceEnd;

function createLateBuild({ budgetMs = 5, slowMs = 25 } = {}) {
  const queue = [];
  const slow = []; // steps over `slowMs`: 'job/where it was -> where it stopped: ms' (for the captures and the load timing tool)
  const stats = { jobs: 0, busyMs: 0, ticks: 0, longestMs: 0 };
  const timings = []; // [name, ms of the job's own steps, ticks it took]
  const trace = []; // [when (performance.now), ms, 'job/label'] of every step over 3 ms (the phone stutter's chart: which step each long frame holds)
  let maxBudget = budgetMs;

  function run(name, steps) {
    return new Promise((resolve, reject) => { queue.push({ name, steps, resolve, reject, label: 'start', ms: 0, ticks: 0, last: Object.create(null) }); });
  }
  // A plain function as a job of one step
  const call = (name, fn) => run(name, (function* () { return fn(); })());

  // Runs the job at the head of the queue (and the ones behind it, while there is time) for at most the budget; true if any ran.
  // `spareMs`: how much of the frame's time is left (the page's frame interval less what the frame has taken): the slice is two thirds of that,
  // between 5 ms and `budgetMs`, so a frame that was already long is not made longer
  // `headroomMs`: how far the recent frames' interval is from 48 ms (a frame over 50 ms is a visible stutter; jf-lo4): where the frames already run
  // close to it (a phone whose frames take 42 ms), the slice shrinks to the headroom's share
  // `usedMs`: what this frame's own work has taken so far: the slice does not take it past 46 ms. A slice under 2.5 ms is not run (the frame is
  // heavy already), except that every sixth frame in a row of them gets 3 ms, so the build still goes on
  let skipped = 0;
  function tick(spareMs, headroomMs, usedMs) {
    if (!queue.length) return false;
    const t0 = performance.now();
    let budget = spareMs === undefined ? maxBudget : Math.max(5, Math.min(maxBudget, spareMs * 0.65));
    if (headroomMs !== undefined) budget = Math.min(budget, headroomMs * 0.6);
    if (usedMs !== undefined) budget = Math.min(budget, 46 - usedMs);
    if (budget < 2.5 && (usedMs !== undefined || headroomMs !== undefined)) {
      if (++skipped < 6) return false;
      budget = 3;
    }
    skipped = 0;
    stats.ticks++;
    sliceEnd = t0 + budget;
    let ran = 0;
    while (queue.length && performance.now() - t0 < budget) {
      const job = queue[0];
      // the step from this place took longer than what is left of the slice the last time: wait for the next frame (the first step of a slice always runs;
      // the last time, not the worst: one slow pass through a loop must not hold up the quick ones after it)
      if (ran && (job.last[job.label] || 0) > budget - (performance.now() - t0)) break;
      ran++;
      job.ticks++;
      let r;
      const s0 = performance.now();
      try {
        r = job.steps.next();
      } catch (error) {
        queue.shift();
        job.reject(error);
        continue;
      }
      const s1 = performance.now(), d = s1 - s0;
      job.ms += d;
      // (what this step takes, to see whether the next one fits in what is left of a slice. A step that stopped because the slice had run out
      // (its loop asked `lateDue` and yielded: it ended within a millisecond and a half of the slice's end) says nothing of how long it is: it ran
      // as long as it was let. Counting it would make every such step wait for a slice of its own)
      job.last[job.label] = s1 >= sliceEnd && s1 - sliceEnd < 1.5 ? 0 : d;
      if (d > stats.longestMs) stats.longestMs = d;
      if (d >= 3 && trace.length < 4000) trace.push([Math.round(s0 * 10) / 10, Math.round(d * 10) / 10, `${job.name}/${job.label}`]);
      if (d > slowMs) slow.push(`${job.name}/${job.label}->${r.done ? 'end' : r.value || '?'} ${Math.round(d)}ms`);
      if (r.done) {
        queue.shift();
        stats.jobs++;
        timings.push([job.name, Math.round(job.ms), job.ticks]);
        job.resolve(r.value);
      } else if (r.value) job.label = r.value;
    }
    sliceEnd = Infinity;
    stats.busyMs += performance.now() - t0;
    return true;
  }

  // Runs a generator to its end now (when a caller has no frame to protect: ?late=0, the tests)
  function drive(steps) {
    let r;
    do r = steps.next(); while (!r.done);
    return r.value;
  }

  return {
    run, call, tick, drive, slow, stats, timings, trace,
    get pending() { return queue.length; },
    setBudget(ms) { maxBudget = ms; }
  };
}

// The stand-in: `fill(real)` copies the real object's members over the stub's (getters stay getters), once
function createLateShell(stub) {
  const shell = stub;
  Object.defineProperty(shell, 'fill', {
    enumerable: false,
    value(real) {
      Object.defineProperties(shell, Object.getOwnPropertyDescriptors(real));
      Object.defineProperty(shell, 'built', { enumerable: false, configurable: true, writable: true, value: true });
      return shell;
    }
  });
  Object.defineProperty(shell, 'built', { enumerable: false, configurable: true, writable: true, value: false });
  return shell;
}

Object.assign(C, { createLateBuild, createLateShell, lateDue });
})();
