// js/late-build.js (jf-xgi): the traffic and the transit layer are built a few milliseconds a frame after the first frame. The scheduler runs
// generators a slice at a time, in order; the shell is what the rest of the page holds until the real object exists.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const window = { CITY: {} };
vm.runInNewContext(fs.readFileSync(new URL('../js/late-build.js', import.meta.url), 'utf8'), { window, performance });
const { createLateBuild, createLateShell } = window.CITY;

const spin = (ms) => { const t = performance.now(); while (performance.now() - t < ms); };

test('a job runs a slice a tick, in the order queued, and answers with the generator\'s value', async () => {
  const late = createLateBuild({ budgetMs: 2 });
  const order = [];
  function* job(name, n) { for (let i = 0; i < n; i++) { spin(1); order.push(`${name}${i}`); yield 'step'; } return name; }
  const a = late.run('a', job('a', 3)), b = late.run('b', job('b', 2));
  assert.equal(late.pending, 2);
  let ticks = 0;
  while (late.tick()) ticks++;
  assert.deepEqual(order, ['a0', 'a1', 'a2', 'b0', 'b1']);
  assert.equal(await a, 'a');
  assert.equal(await b, 'b');
  assert.ok(ticks > 1, 'several slices, not one');
  assert.equal(late.pending, 0);
  assert.deepEqual(Array.from(late.timings, (t) => t[0]), ['a', 'b']);
});

test('a tick stays near its budget when the steps are short', () => {
  const late = createLateBuild({ budgetMs: 4 });
  function* job() { for (let i = 0; i < 100; i++) { spin(0.5); yield; } }
  late.run('j', job());
  const t0 = performance.now();
  late.tick();
  const took = performance.now() - t0;
  assert.ok(took >= 3.5 && took < 12, `a tick took ${took} ms`);
  assert.ok(late.pending === 1);
});

test('a step over the slow limit is logged with where it was and where it stopped', () => {
  const late = createLateBuild({ budgetMs: 100, slowMs: 5 });
  function* job() { yield 'start'; spin(10); yield 'big'; return 1; }
  late.run('j', job());
  while (late.tick());
  assert.equal(late.slow.length, 1);
  assert.match(late.slow[0], /^j\/start->big \d+ms$/);
});

test('a job that throws rejects its promise and the next one still runs', async () => {
  const late = createLateBuild({ budgetMs: 50 });
  function* bad() { yield 'x'; throw new Error('boom'); }
  function* good() { yield 'y'; return 'fine'; }
  const p = late.run('bad', bad()), q = late.run('good', good());
  p.catch(() => {});
  while (late.tick());
  await assert.rejects(p, /boom/);
  assert.equal(await q, 'fine');
});

test('call() makes a job of one plain function; drive() runs a generator to its end', async () => {
  const late = createLateBuild();
  const p = late.call('f', () => 42);
  while (late.tick());
  assert.equal(await p, 42);
  function* g() { yield 1; yield 2; return 'end'; }
  assert.equal(late.drive(g()), 'end');
});

test('a shell keeps its arrays and takes the real object\'s members, getters staying getters', () => {
  const cars = [];
  let clock = 1;
  const shell = createLateShell({ cars, update() { return 'inert'; }, network: null });
  assert.equal(shell.built, false);
  assert.equal(shell.update(), 'inert');
  const real = { cars, update() { return 'real'; }, network: { edges: [] }, get clock() { return clock; } };
  shell.fill(real);
  assert.equal(shell.built, true);
  assert.equal(shell.cars, cars);
  assert.equal(shell.update(), 'real');
  assert.equal(shell.network, real.network);
  assert.equal(shell.clock, 1);
  clock = 7;
  assert.equal(shell.clock, 7, 'the getter still reads the live value');
});

test('one slow pass through a loop does not slow the quick ones after it to a step a tick', () => {
  const late = createLateBuild({ budgetMs: 6 });
  function* job() { for (let i = 0; i < 3000; i++) { if (i === 10) spin(8); yield 'loop'; } }
  late.run('j', job());
  let ticks = 0;
  while (late.tick()) ticks++;
  assert.ok(ticks < 12, `${ticks} ticks for 3000 quick steps and one slow one`);
});

test('lateDue is false outside a slice and true once the running slice has run out: a loop yields when it is, so a step is a piece of work, not a count', () => {
  const late = createLateBuild({ budgetMs: 4 });
  const { lateDue } = window.CITY;
  assert.equal(lateDue(), false, 'never due outside a slice (the plain functions and the tests run to the end)');
  let sawDue = 0;
  // a loop of 1 ms pieces that yields whenever the slice is used up
  function* job() { for (let i = 0; i < 12; i++) { spin(1); if (lateDue()) { sawDue++; yield 'piece'; } } }
  late.run('j', job());
  const steps = [];
  let ticks = 0;
  while (late.tick()) { ticks++; steps.push(late.stats.longestMs); }
  assert.ok(sawDue >= 2, `the loop saw the slice run out ${sawDue} times`);
  assert.ok(ticks >= 3, `${ticks} ticks for 12 ms of work in 4 ms slices`);
  assert.ok(late.stats.longestMs < 7, `no step longer than a slice and a piece of work: ${late.stats.longestMs} ms`);
  assert.equal(lateDue(), false, 'and not due again once the tick has ended');
});

test('the trace keeps the steps over 3 ms with when they started (the phone stutter chart)', () => {
  const late = createLateBuild({ budgetMs: 100 });
  function* job() { yield 'a'; spin(5); yield 'b'; spin(1); yield 'c'; }
  late.run('j', job());
  while (late.tick());
  assert.equal(late.trace.length, 1);
  assert.equal(late.trace[0][2], 'j/a');
  assert.ok(late.trace[0][1] >= 4.5);
});

test('a step that stopped because the slice ran out does not make the steps after it wait for a slice of their own', () => {
  const late = createLateBuild({ budgetMs: 4 });
  const { lateDue } = window.CITY;
  // a loop of 0.5 ms pieces that yields when the slice is used up: each of its steps is as long as the slice it was let
  function* loop() { for (let i = 0; i < 40; i++) { spin(0.5); if (lateDue()) yield 'loop'; } }
  function* quick() { for (let i = 0; i < 40; i++) { spin(0.1); yield 'quick'; } }
  late.run('a', loop());
  late.run('b', quick());
  let ticks = 0;
  while (late.tick()) ticks++;
  // 20 ms of loop and 4 ms of quick steps in 4 ms slices: about 6 ticks, not one tick a step
  assert.ok(ticks <= 9, `${ticks} ticks`);
});

test('the slice shrinks as the recent frames come close to 48 ms, is not run once it would be under 2.5 ms, and is left alone while they are far from it', () => {
  const run = (headroom) => {
    const late = createLateBuild({ budgetMs: 8 });
    function* job() { for (let i = 0; i < 200; i++) { spin(0.2); yield 'piece'; } }
    late.run('j', job());
    const t0 = performance.now();
    late.tick(20, headroom);
    return performance.now() - t0;
  };
  const far = run(30), near = run(2), mid = run(6);
  assert.ok(far >= 7 && far < 14, `far from 48 ms: ${far} ms`);
  assert.ok(near < 1, `close to 48 ms: the frame is left alone (${near} ms)`);
  assert.ok(mid >= 3 && mid < 8, `in between: ${mid} ms`);
});

test('a frame that has used most of 46 ms is not given a slice, and every sixth in a row of them gets 3 ms so the build goes on', () => {
  const late = createLateBuild({ budgetMs: 8 });
  function* job() { for (let i = 0; i < 400; i++) { spin(0.3); yield 'piece'; } }
  late.run('j', job());
  const ran = [];
  for (let frame = 0; frame < 12; frame++) {
    const t0 = performance.now();
    late.tick(20, 30, 44); // 2 ms left of 46: not run
    ran.push(performance.now() - t0 > 1.5);
  }
  assert.equal(ran.filter(Boolean).length, 2, `the slices that ran: ${ran.map((x) => (x ? 1 : 0)).join('')}`);
  const t1 = performance.now();
  late.tick(20, 30, 10); // a light frame: the usual slice
  assert.ok(performance.now() - t1 >= 7, 'a light frame gets the usual slice');
});
