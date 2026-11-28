// tools/load-results-to-chart.mjs: one run's frames out of a tools/load-timing.mjs results file (setting.tailSec), as the input tools/frame-time-chart.mjs reads.
// usage: node tools/load-results-to-chart.mjs <results.json> <setting> <arm> <out.json> [--round <n>] [--from <s after ready, default 0>] [--to <s>]
// The series is [[ms after ready, frame interval ms], ...]; the marks are the major collections the trace saw (setting.gcTrace), so a freeze can be seen next to its collection.
import fs from 'node:fs';
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? Number(args[i + 1]) : d; };
const [file, setting, arm, out] = args;
const round = opt('--round', 0), from = opt('--from', 0) * 1000, to = opt('--to', Infinity) * 1000;
const run = JSON.parse(fs.readFileSync(file, 'utf8')).find((r) => r.setting === setting && r.arm === arm && r.round === round && r.frames);
if (!run) { console.error(`no run with frames: ${setting} ${arm} round ${round} in ${file}`); process.exit(1); }
const series = run.frames.map(([t, d]) => [Math.round(t - run.readyMs), d]).filter(([t]) => t >= from && t <= to);
const marks = (run.gcEvents || []).filter((e) => e.name === 'MajorGC' && e.durMs >= 5 && e.atSec !== null && e.atSec * 1000 >= from && e.atSec * 1000 <= to).map((e) => ({ name: `major GC ${e.durMs} ms`, t: Math.round(e.atSec * 1000) }));
fs.writeFileSync(out, JSON.stringify({ series, marks }));
console.log(`${out}: ${series.length} frames, ${marks.length} major collections`);
