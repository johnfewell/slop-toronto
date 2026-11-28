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
