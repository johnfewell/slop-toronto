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

function createLateBuild({ budgetMs = 5, slowMs = 25 } = {}) {
  const queue = [];
  const slow = []; // steps over `slowMs`: 'job/where it was -> where it stopped: ms' (for the captures and the load timing tool)
  const stats = { jobs: 0, busyMs: 0, ticks: 0, longestMs: 0 };
  const timings = []; // [name, ms of the job's own steps, ticks it took]
  let maxBudget = budgetMs;

  function run(name, steps) {
    return new Promise((resolve, reject) => { queue.push({ name, steps, resolve, reject, label: 'start', ms: 0, ticks: 0, last: Object.create(null) }); });
  }
  // A plain function as a job of one step
  const call = (name, fn) => run(name, (function* () { return fn(); })());

  // Runs the job at the head of the queue (and the ones behind it, while there is time) for at most the budget; true if any ran.
  // `spareMs`: how much of the frame's time is left (the page's frame interval less what the frame has taken): the slice is two thirds of that,
  // between 5 ms and `budgetMs`, so a frame that was already long is not made longer
  function tick(spareMs) {
    if (!queue.length) return false;
    const t0 = performance.now();
    const budget = spareMs === undefined ? maxBudget : Math.max(5, Math.min(maxBudget, spareMs * 0.65));
    stats.ticks++;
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
      const d = performance.now() - s0;
      job.ms += d;
      job.last[job.label] = d;
      if (d > stats.longestMs) stats.longestMs = d;
      if (d > slowMs) slow.push(`${job.name}/${job.label}->${r.done ? 'end' : r.value || '?'} ${Math.round(d)}ms`);
      if (r.done) {
        queue.shift();
        stats.jobs++;
        timings.push([job.name, Math.round(job.ms), job.ticks]);
        job.resolve(r.value);
      } else if (r.value) job.label = r.value;
    }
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
    run, call, tick, drive, slow, stats, timings,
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

Object.assign(C, { createLateBuild, createLateShell });
})();
