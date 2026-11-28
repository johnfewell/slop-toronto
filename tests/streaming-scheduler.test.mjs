// The streaming scheduler and its sites (js/streaming.js, docs/streaming-plan.md section 3.4 and 3.5, step 1)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const text = fs.readFileSync(new URL('../js/streaming.js', import.meta.url), 'utf8');
function load() {
  const mod = { exports: {} };
  vm.runInNewContext(text, { module: mod, console, performance });
  return mod.exports;
}
const S = load();
const plain = (v) => JSON.parse(JSON.stringify(v));
const clock = () => { let t = 0; return { now: () => t, advance: (ms) => { t += ms; } }; };
const quiet = () => {};

test('areaAt names the 1 km tile of the game frame, negative coordinates included', () => {
  assert.deepEqual(plain(S.areaAt(0, 0)), { ix: 0, iz: 0, id: '0_0', x0: 0, z0: 0, x1: 1000, z1: 1000 });
  assert.equal(S.areaAt(999.9, -0.1).id, '0_-1');
  assert.equal(S.areaAt(-1, 1500).id, '-1_1');
  assert.equal(S.areaAt(-12311, -2589).id, '-13_-3');
});

test('the focus is pushed two seconds ahead along the velocity, at most 250 m', () => {
  assert.deepEqual(plain(S.focusPoint({ x: 10, z: 20 }, null)), { x: 10, z: 20, vx: 0, vz: 0 });
  const walk = S.focusPoint({ x: 0, z: 0 }, { x: 5, z: 0 });
  assert.equal(walk.x, 10);
  const fast = S.focusPoint({ x: 0, z: 0 }, { x: 640, z: 0 });
  assert.equal(fast.x, 250);
});

test('a site builds when the player comes within its radius, not before', () => {
  const c = clock();
  const sch = S.createScheduler({ now: c.now, log: quiet });
  let built = 0;
  sch.registerSite({ id: 'a', box: { x0: 1000, x1: 1100, z0: 0, z1: 100 }, radius: 500, * steps() { built++; yield 'x'; return 'done'; } });
  sch.tick({ x: 0, z: 0 }, null, 0.016);
  assert.equal(built, 0, '1000 m away: nothing');
  assert.equal(sch.siteState('a'), 'cold');
  sch.tick({ x: 600, z: 0 }, null, 0.016);
  assert.equal(built, 1, 'inside 500 m of the box: it builds');
  assert.equal(sch.siteState('a'), 'resident');
});

test('the frame budget stops a job between units and the next frame continues it', () => {
  const c = clock();
  const sch = S.createScheduler({ now: c.now, log: quiet, budgetMs: 4 });
  let units = 0;
  sch.registerSite({ id: 'a', box: { x0: 0, x1: 1, z0: 0, z1: 1 }, radius: 10, * steps() { for (let i = 0; i < 10; i++) { units++; c.advance(1); yield `u${i}`; } } });
  sch.tick({ x: 0, z: 0 }, null, 0);
  assert.ok(units >= 4 && units <= 6, `a frame of 4 ms did about 4 one-millisecond units (${units})`);
  assert.notEqual(sch.siteState('a'), 'resident');
  for (let i = 0; i < 5; i++) sch.tick({ x: 0, z: 0 }, null, 0);
  assert.equal(units, 10);
  assert.equal(sch.siteState('a'), 'resident');
  assert.ok(sch.stats().counters.maxFrameMs <= 5.01, 'no frame past its budget by more than one unit');
});

test('STREAM_FRAME gives the rest of the frame back; a wait parks the job until the promise settles', async () => {
  const c = clock();
  const sch = S.createScheduler({ now: c.now, log: quiet, budgetMs: 100 });
  const order = [];
  let release;
  const gate = new Promise((r) => { release = r; });
  sch.registerSite({ id: 'a', box: { x0: 0, x1: 1, z0: 0, z1: 1 }, radius: 10, * steps() { order.push('one'); yield S.STREAM_FRAME; order.push('two'); yield { wait: gate }; order.push('three'); return 7; } });
  sch.tick({ x: 0, z: 0 }, null, 0);
  assert.deepEqual(plain(order), ['one']);
  sch.tick({ x: 0, z: 0 }, null, 0);
  assert.deepEqual(order, ['one', 'two'], 'parked on the gate');
  sch.tick({ x: 0, z: 0 }, null, 0);
  assert.deepEqual(order, ['one', 'two']);
  release();
  await gate; await Promise.resolve(); await Promise.resolve();
  sch.tick({ x: 0, z: 0 }, null, 0);
  assert.deepEqual(order, ['one', 'two', 'three']);
  assert.equal(await sch.request('a'), true);
  assert.equal(sch.stats().sites.a.state, 'resident');
});

test('priority: pinned first, then level, then the nearest; a job ahead of a moving player is cut by a quarter', () => {
  const c = clock();
  const sch = S.createScheduler({ now: c.now, log: quiet, budgetMs: 1 });
  const order = [];
  const mk = (id, x, level, pinned) => sch.enqueue({ id, x, z: 0, level, pinned, steps: function* () { order.push(id); c.advance(2); return id; } });
  mk('far-N', 900, S.LEVELS.N); mk('near-M', 100, S.LEVELS.M); mk('near-N', 200, S.LEVELS.N); mk('pinned-F', 5000, S.LEVELS.F, true);
  for (let i = 0; i < 6; i++) sch.tick({ x: 0, z: 0 }, null, 0);
  assert.deepEqual(order, ['pinned-F', 'near-N', 'far-N', 'near-M']);

  const sch2 = S.createScheduler({ now: c.now, log: quiet, budgetMs: 1 });
  const order2 = [];
  const mk2 = (id, x) => sch2.enqueue({ id, x, z: 0, level: S.LEVELS.N, steps: function* () { order2.push(id); c.advance(2); return id; } });
  mk2('behind', -100); mk2('ahead', 110); // (110 m ahead x 0.75 = 82 m, nearer than the 100 m behind)
  for (let i = 0; i < 3; i++) sch2.tick({ x: 0, z: 0 }, { x: 10, z: 0 }, 0);
  assert.deepEqual(order2, ['ahead', 'behind']);
});

test('a site that throws is failed, resolves false, and the others go on', async () => {
  const c = clock();
  const sch = S.createScheduler({ now: c.now, log: quiet, budgetMs: 50 });
  sch.registerSite({ id: 'bad', box: { x0: 0, x1: 1, z0: 0, z1: 1 }, radius: 10, * steps() { yield 1; throw new Error('boom'); } });
  sch.registerSite({ id: 'ok', box: { x0: 0, x1: 1, z0: 0, z1: 1 }, radius: 10, * steps() { yield 1; return 'fine'; } });
  sch.tick({ x: 0, z: 0 }, null, 0);
  assert.equal(await sch.request('bad'), false);
  assert.equal(await sch.request('ok'), true);
  assert.equal(sch.siteState('bad'), 'failed');
  assert.equal(sch.stats().counters.failed, 1);
});

test('openAt asks for the sites in reach of a point, pinned, and settled() resolves when the queue is empty', async () => {
  const c = clock();
  const sch = S.createScheduler({ now: c.now, log: quiet, budgetMs: 50 });
  sch.siteMode = 'off';
  sch.registerSite({ id: 'near', box: { x0: 4000, x1: 4100, z0: 0, z1: 100 }, radius: 800, * steps() { yield 1; return 1; } });
  sch.registerSite({ id: 'away', box: { x0: -9000, x1: -8900, z0: 0, z1: 100 }, radius: 800, * steps() { yield 1; return 1; } });
  const ready = sch.openAt({ x: 3900, z: 50 }, 0);
  const idle = sch.settled();
  sch.tick({ x: 0, z: 0 }, null, 0);
  assert.equal(await ready, true);
  assert.equal(await idle, true);
  assert.equal(sch.siteState('near'), 'resident');
  assert.equal(sch.siteState('away'), 'cold');
  assert.equal(sch.stats().sites.near.pinned, true);
});

test('?stream=all: every site is asked for at once; runNow builds one at the old place in the order', () => {
  const c = clock();
  const sch = S.createScheduler({ now: c.now, log: quiet, budgetMs: 50 });
  sch.siteMode = 'all';
  const log = [];
  sch.registerSite({ id: 'x', box: { x0: -50000, x1: -49999, z0: 0, z1: 1 }, radius: 1, * steps() { log.push('x'); yield 1; return 'X'; } });
  sch.registerSite({ id: 'y', box: { x0: 50000, x1: 50001, z0: 0, z1: 1 }, radius: 1, * steps() { log.push('y'); yield 1; return 'Y'; } });
  sch.tick({ x: 0, z: 0 }, null, 0);
  assert.deepEqual(log.sort(), ['x', 'y']);

  const sch2 = S.createScheduler({ now: c.now, log: quiet });
  sch2.siteMode = 'off';
  sch2.registerSite({ id: 'z', box: { x0: 0, x1: 1, z0: 0, z1: 1 }, radius: 1, * steps() { yield 1; return 'Z'; } });
  const site = sch2.sites.get('z');
  sch2.request('z');
  assert.equal(sch2.runNow(site.job), 'Z');
  assert.equal(sch2.siteState('z'), 'resident');
});

test('the caps: three fetches, two builds, one attach a frame, the upload bytes of a frame', () => {
  const sch = S.createScheduler({ log: quiet });
  const { caps } = sch;
  assert.deepEqual([caps.takeFetch(), caps.takeFetch(), caps.takeFetch(), caps.takeFetch()], [true, true, true, false]);
  caps.doneFetch(); assert.equal(caps.takeFetch(), true);
  assert.deepEqual([caps.takeBuild(), caps.takeBuild(), caps.takeBuild()], [true, true, false]);
  const c = clock();
  const sch2 = S.createScheduler({ now: c.now, log: quiet });
  sch2.registerSite({ id: 'q', box: { x0: 0, x1: 1, z0: 0, z1: 1 }, radius: 10, * steps() { return 1; } });
  sch2.tick({ x: 0, z: 0 }, null, 0); // (a frame resets the per-frame caps)
  assert.equal(sch2.caps.takeAttach(), true);
  assert.equal(sch2.caps.takeAttach(), false);
  assert.equal(sch2.caps.takeUpload(1000000), true, 'the first upload of a frame always goes');
  assert.equal(sch2.caps.takeUpload(1000000), false, 'past 1.5 MiB a frame');
  sch2.tick({ x: 0, z: 0 }, null, 0);
  assert.equal(sch2.caps.takeUpload(1000000), true);
});

test('the veil raises the budget to 12 ms; the budgets by tier are 4, 3 and 2', () => {
  assert.deepEqual([S.budgetFor('high'), S.budgetFor('medium'), S.budgetFor('low')], [4, 3, 2]);
  const sch = S.createScheduler({ log: quiet });
  sch.setVeil(true);
  assert.equal(sch.stats().budgetMs, 12);
});
