# Start-up load: what the page fetches, what gates "ready", what changed (28 November 2026, st-tw6z)

The page is ready (the loading screen goes, the player can move) when the city is built and its first frame has been through
the GPU. On the Mac mini that is the "first frame" mark plus 0.7 s, so the two numbers below move together; "playable" is "ready".
Both come from `performance.mark('init:firstFrame')` and `init:gpu`, which `js/main.js` now sets in `markInit`.

## Method

- Tool: `tools/load-timing.mjs` with the plans `tools/load-plans-startup.json` (one build) and
  `tools/load-plans-startup-abcd.json` (four builds, interleaved: A, B, C, D, then the next round). The Mac mini (Apple M4) through
  `gpu2-local`, headless Chromium, 1600x900 (the phone profile: 412x915 at x2.625, `quality=low`, 4x CPU throttle), `liveDate=2026-11-26`,
  a fresh browser for every run.
- The test server is the site as Cloudflare serves it: `dist/_headers` decide `Cache-Control` (so `/assets/*` is `no-cache`, `/js/*`, `/css/*`
  and `/data/*` immutable), every response has an ETag and answers `If-None-Match` with 304, HTTP/2 over TLS, and only text, JS, CSS, JSON,
  SVG and wasm are brotli'd. **`.glb`, `.bin` and `.png` go out as they are** (checked on sloptoronto.ca: no `content-encoding`). The browser trusts the
  test certificate by its key hash (`--ignore-certificate-errors-spki-list`): with an ignored certificate error Chrome does not keep
  responses in its HTTP cache, so no warm run was possible until that was changed.
- Warm: one full load fills a persistent browser profile, the browser closes, and a second load from that profile is measured (a returning visitor).
- Links: "fast" no limit; "mid" 25 Mbps down, 60 ms round trip; "slow" 1.6 / 0.75 Mbps, 150 ms (the st-vky3 link).
- Every request's start, end, transfer size and decoded size is in each run's record (`all`); the waterfall below is read from it.
- The mini is shared. Runs of one round are the four builds back to back; the slow-link runs repeat to within 0.5 s of each other, so a gap of
  several seconds there is not noise. The fast-link gaps (under 0.5 s) are inside the noise.
- Builds: A = main `fabca4c` (build `15101683a9b3`, plus the two timing marks); B = A plus the early downloads; C = B plus one file per tree
  species; D = C plus the cloud textures after the models (build `ba533c59f1c3`).

## What the page does at start-up (desktop, default page, fast link, main `fabca4c`)

20.7 MB over 305 requests: scripts 4.7 MB (brotli), data files 9.2 MB (the city database 5.36 MB, the cloud shape 2.1 MB, the massing boxes 0.88 MB, the Rosedale
houses 0.57 MB), `.glb` models 5.9 MB (the 11 tree models 5.3 MB), images 0.95 MB. The phone profile fetches 14.9 MB (the detail map's city database is 2.24 MB).

**On a fast link ready is the build, not the download.** 26.5 s ready, in the page's own phases: shaders compile 3.8 s and warm-up 1.2 s, city grid 2.8 s,
blocks 3.3 s, street details 2.9 s, traffic 2.1 s, culling 2.0 s, streetcars 1.0 s, buses 1.0 s, trees 1.2 s, landmarks 0.9 s. A warm start (everything in the HTTP cache,
0.01 MB over the wire) is ready at 26.1 s: the bytes cost 0.3 s on a fast link. Nothing in the fetches pays there; the CPU phases are the cost
(and are another agent's: the compile is st-z1g5, the ground is st-wa52, the crossings st-1pxn).

**On a slow link ready is the bytes, in an order the build sets.** The city database (5.36 MB) alone takes 52 s with the scripts beside it; the build cannot
start before it is in, and each asset after it (the massing boxes, the trees, the street props, the cloud textures) is asked for when the build reaches it. On the slow desktop run
the tree models were asked for at 78 s and arrived at 104 s, the cloud textures went from 58 s to 81 s, and ready came at 123 s. Every megabyte not downloaded
before the build's last wait is 5 to 8 s.

## What changed

| Change | What | Slow desktop | Slow phone | Mid desktop | Fast |
|---|---|---|---|---|---|
| Early downloads | The start-up `.glb` files (trees, street props, bike share, park sign, TTC pylons, the CN Tower, the beach chairs) are asked for when the app starts (`js/early-models.js`, `earlyModels.want` in each module, `start()` at the top of `initApp`), not when the build reaches them; the module takes the bytes with `parseAsync` | -1.3 s | **-10.4 s** | -0.7 s | none |
| One file per tree species | `assets/trees`: 4 files instead of 11; each species' sizes in one file with its leaf atlas once (`tools/merge-tree-models.mjs`): 1.27 MB (24%) less | **-9.5 s** | -2.4 s | -0.5 s | none |
| Cloud textures after the models | The four cloud textures (2.8 MB: they gate nothing, the sky fills in when they arrive) are asked for once the start-up models are in (`sky-clouds.js`, `earlyModels.settled()`) | **-6.4 s** | **-7.9 s** | -0.1 s | none |
| **All three** | | **123.1 to 105.9 s (-17.2 s, 14%)** | **106.9 to 86.3 s (-20.7 s, 19%)** | 32.2 to 31.0 s (-1.2 s) | desktop 27.6 to 26.5 s (runs 26.3 to 28.1 s: inside the noise); phone 40.1 to 40.0 s |

(Medians; slow desktop 3 rounds, slow phone 4, mid desktop 4, fast desktop and phone 3. Warm, fast link: desktop 26.15 to 26.10 s, phone 39.7 to 39.9 s: nothing, as the bytes are not the cost there. Time to first frame is the ready time less 0.7 to 0.9 s in every run.) Bytes over the wire: desktop 20.7 to 19.4 MB, phone 14.9 to 13.6 MB.

The early downloads do nothing for the slow desktop because the link is full from the first second to the last; they help the phone
because its build (4x slower CPU) reaches the trees at 46 s, long after the link has gone idle for lack of requests.

### Tried and not shipped

- **Cloud textures at low fetch priority** (`fetch(url, { priority: 'low' })`, handed on as blob URLs): no change at all (121.96 s against 122.2 s). The test server's HTTP/2
  does not honour priorities, so this could not be shown either way here; Cloudflare does, but a claim that cannot be measured is not shipped. The version that waits
  for the models is measured, and works on any server.
- **Compressing the data**: the city database is already gzip'd inside; brotli level 11 of the same bytes is 4.90 MB against 5.36 MB (9%), not worth a decoder. The `.glb` models are
  already meshopt-compressed (gzip 0.8 of that); the `.bin` and `.png` files do not compress at the edge (Cloudflare skips them), the cloud shape would be 1.64 MB gzip'd (2.1 MB now).
- **Immutable caching for `/assets/*`** (they are `no-cache`, so a returning visitor revalidates about 60 files with 304s): the warm start-up on a fast link is within 0.3 s of cold, so
  it would save a round trip or two. It needs every reference to carry a content hash (the names are built in code: `./assets/trees/${id}.glb`); not done.

### What is left

- The fast-link start-up is 26 to 27 s of CPU: the shader compile (3.8 s) and warm-up, the ground and city grid (2.8 + 3.3 s), street details (2.9 s), traffic (2.1 s), the transit layer
  (streetcars, buses, rail, subway: 2.5 s together), culling (2.0 s). The transit layer and traffic are not needed to draw the first frame, but they share colliders,
  the traffic network and the audio with the rest of the build in `js/main.js`; deferring them past the first frame is a project of its own (compare the ROM model's, st-tw6z / PR 212).
- The city database (5.36 MB on the default page) gates the whole build on a slow link and is the largest single file; streaming it by region would be the next byte win.
- `rosedale-houses.bin` (0.57 MB) and the massing boxes (0.88 MB) are fetched at the top and needed at the build's `blocks` phase.
- A pre-existing hitch: at the downtown street, about 20 to 25 s after the city is ready, three or four frames of 100 to 150 ms in a row. It is in the build before this work
  as well (5 of 8 runs of main `fabca4c`, 13 of 14 of the builds with this work, with `?earlyModels=0&cloudsFirst=1` too: the difference is inside what 22 runs on a shared mini can show), and it is not a pipeline compile (the compile log after ready is empty). Unexplained.

## Frame time

Downtown street and High Park woods (`tools/shots/load-frame-times.json`), 20 s of frame intervals each, three rounds, before (main) and after, same mini, alternating:
p50 downtown 15.6 to 15.8 ms before and 15.5 to 15.7 after; High Park 17.1 to 17.2 before and 17.1 to 17.3 after (one before round at 18.8, mini load). p95 and p99 the same except the
hitch above. The charts: `docs/images/load-time-frame-downtown.png`, `load-time-frame-highpark.png`, `load-time-frame-downtown-hitch-in-before.png`.
Both views were also captured with the live date (26 November, bare trees): the species files draw the same trees (`tools/shots/load-stills.json`).

## After the deploy: the live site, cold (28 November, Mac mini, its own connection to Cloudflare)

`tools/load-plans-live.json` (`liveOrigin`: the real site, a fresh browser each run), version `a8f64fdd-47eb-4e67-b406-dd4173f2c8b2`, build `e68eeec8ccb4`.
Ready, three runs each: desktop 34.7, 29.8 and 30.2 s (20.2 MB over 280 requests, 0.8 MB of it three.js from jsDelivr); phone profile 43.4, 42.0 and 43.6 s (14.4 to 14.6 MB);
desktop on the 25 Mbps / 60 ms link 32.0, 31.5 and 31.7 s. The pages ask for the four tree species files and none of the old eleven. These are not set beside the earlier
tables: the live site also loads three.js, fonts, analytics and the live feeds, and was not measured before the deploy. The first desktop run was 4 to 5 s slower than the others
(not looked into). On a fast link the deploy changes little, as above.

## Reproduce

```sh
npm run build && cp -R dist .load/a        # then change something and build into .load/b ...
GPU2_LOCK_WAIT=3600 gpu2-local <name> -- env CAPTURE_PORT=<port> LOAD_ONLY=desk-slow-cold LOAD_ROUNDS=1 LOAD_TAG=<tag> \
  node tools/load-timing.mjs tools/load-plans-startup-abcd.json     # edit the plan's arms
```

`LOAD_ONLY` is a setting's name (or a name prefix), `LOAD_ROUNDS` the number of rounds, `LOAD_TAG` the results file's name. The record of every run has `marks`
(`init:firstFrame`, `init:gpu`, ...), `all` (every request: name, start, end, transfer, initiator, decoded, encoded) and a picture of the page 4 s after ready.

## Start-up CPU: where the 26 s go (28 November 2026, jf-xgi, jf-2vn)

The fast-link start-up is CPU on one thread. This section says which steps it is, whether each is needed for the first view, what could move, and what was cut.

### Profile method

- `tools/load-timing.mjs` with `profile: true` in a setting runs the V8 sampling profiler (CDP `Profiler`, 0.5 ms) from the navigation to ready and writes
  `<tag>-<setting>-r<round>-<arm>.cpuprofile`; `tools/cpuprofile-summary.mjs <profile> <results.json> <setting> <round> <arm> [--min <ms>] [--top <n>]` prints each of the
  page's own `[init]` phases (they are performance marks, so the profile is cut at them) with the main thread's busy time, the functions with most inclusive time and the ones with most self
  time. `tailSec` records every frame interval for that many seconds after ready (and a second profile of that stretch); `tools/cpuprofile-hitches.mjs` says what the main thread did in
  each frame over 50 ms; `readyJs` runs a page expression once ready (the teleport downtown the frame-time shots use); `probe` puts a page expression's value in the result (to compare what two builds made).
  Plans: `tools/load-plans-profile.json`, `tools/load-plans-startup-pr.json` (the paired runs), `tools/load-plans-hitch.json`.
- The Mac mini through `gpu2-local`, headless Chromium, 1600x900 (the phone profile: 412x915 at x2.625, `quality=low`, 4x CPU throttle), fast link, `liveDate=2026-11-26`, a fresh browser each run,
  served as Cloudflare serves it (`realHeaders`). Main at `4842d7bd` (build `e68eeec8ccb4`) against the changed build, A then B inside each job, three jobs (rounds) each.
  The profiler adds a few percent: the profile runs give the table below, the paired timing runs (no profiler) the totals.

### The steps over 200 ms (main `4842d7bd`, profiled cold start, ms)

"First view" is whether the first picture needs the step's output; "could" says how it could leave the start-up (after the first frame, in a worker, by distance on demand, or ahead of time into a file).

| Step (`[init]` phase) | Desktop | Phone | In the first view? | Could it move? |
|---|---|---|---|---|
| module scripts and the city's lookup tables (`renderer`: `city-config.js`, geodata decode, `subway.js`) | 1028 | 1583 | yes (everything reads them) | tables ahead of time into a file (st-wa52's pattern); 0.4 s is `city-config.js` building its rasters |
| ground, curb islands, sidewalks (`cityGrid`) | 2968 | 4479 | yes | far ground by distance on demand; the road mask ahead of time (st-wa52). Another agent's area |
| landmarks (`landmarks`) | 973 | 2897 | the pictures yes; the colliders no | colliders: the generator that traces them (`footprintCollidersSteps`) can run after the first frame in slices, with the site's box until then (0.35 s desktop, 1.3 s phone were the outline tracing) |
| buildings (`blocks`) | 3690 | 1217 | yes | far blocks by distance on demand; the house drawing is the presets' (st-ndw9) |
| tennis, rinks, poles, park trees, High Park features (`streetDetails`) | 3089 | 3156 | yes (poles, trees); tennis and rinks only where they stand | tennis and rinks by distance on demand |
| trees (`trees`) | 1210 | 1934 | yes | far trees by distance on demand |
| street props, signs (`streetProps`) | 479 | 843 | yes | |
| road network, pedestrian routes, traffic (`traffic`) | 2122 | 2588 | cars and people appear in the first frames; the network itself no | the crossings' sidewalk lines (0.8 s desktop, 1.0 s phone: `acrossMid`, st-1pxn) on demand, but the pedestrian signals ask for every crossing's tracks at the start |
| streetcars (`streetcarCars`) | 853 | 2105 | on its routes | route matching: `near` was 0.4 s desktop, 1.15 s phone |
| buses (`transitBuses`) | 938 | 852 | on its routes | route matching: `nearest` was 0.7 s / 0.6 s |
| rail corridor (`railCorridor`) | 559 | 703 | only near Union | mesh building (0.2 s of it garbage collection); by distance on demand |
| Don Valley drape (`donValley`) | 467 | 1262 | yes (it moves the ground) | |
| High Park ground cover (`parkCover`) | 371 | 1365 | no (round the viewer, 6 km from the start) | by distance on demand |
| culling (`culling`) | 2004 | 993 | yes | the far band's cutting (1.2 s desktop) in a worker; the perf pass's |
| shader compile (`compile`) and warm-up (`warmup`) | 3760 + 1269 | 9625 + 2331 | yes | st-z1g5 |
| sky occlusion, controllers, UI, post effects, subway, road paint (each 150 to 430 ms) | | | yes | |

Totals: 27.7 s (desktop), 40.8 s (phone) from the page's first script to ready. The compile and the warm-up are 5.0 s desktop and 11.9 s phone of that.

The cost is spread over some forty builders, none over 15%. The surprise is how much of it was a scan that an index answers with the same result.

### What was cut (PR 1: indexes for the linear scans, jf-2vn)

Every change gives the same answer as the scan it replaces (unit tests below, and the start-up's console record is the same line for line apart from the counts the page draws at random: buses and streetcars on the road).

| Where | What it was | Now | Phase it shows in (profiled run, desktop / phone, ms) |
|---|---|---|---|
| `js/tennis.js`, `js/rinks.js` | every court and rink tested against every collider in the city (`staticColliders.some`, `.filter`): ~150 courts and pads, ~60 rinks, ~150,000 colliders | a 64 m grid of the colliders (`WorldCollision.colliderGrid`) | `streetDetails` 3089 to 1532 / 3156 to 2653 |
| `js/transit-buses.js` `nearest`, `js/streetcars.js` `near` | the nearest point of the route's line, over a `Map` of arrays with `Math.hypot` on every point; every track piece asked about every route | the line's points in typed arrays in a dense grid, a squared-distance test before `Math.hypot` (the same cells in the same order), track pieces far from the line turned away by the grid's bounds and an occupied-cell map | `streetcarCars` 853 to 511 / 2105 to 1196, `transitBuses` 938 to 545 / 852 to 602 |
| `js/park-detail.js` `query`, `js/city-config.js` `nearestRoads` | `new URLSearchParams(location.search)` on every call (one per building and per tree); `Math.hypot` for every road segment in reach | parsed once a turn of the event loop; a squared-distance test first | `blocks` 3690 to 3161 / 1217 to 885, `trees` 1210 to 944 / 1934 to 1678 |
| `js/street-details.js` | the park tree spots tested with `pointInPoly` over the park outline's hundreds of points, a hundred thousand times | the outline cut into 8 m bands of z (`pointInBlock`: the same crossings, the same answer) | in `streetDetails` |
| `js/world-collision.js` `roofCover` | the landmark outlines' roof raster tested every cell of each roof face's box | each row only the cells that can pass the face's three half-plane tests | `landmarks` 973 to 826 / 2897 to 2354 |
| `js/scene-culling.js` bounds | `computeBoundingBox` and `computeBoundingSphere` through `Vector3.fromBufferAttribute` a vertex at a time, on every geometry the cells and `releaseCpuCopies` handle; the second is the 400 ms freeze at the moment the loading screen goes | read straight off the float array, the same min, max, centre and radius | `culling` 2004 to 1611 / 993 to 966; the main thread's block at ready, 400 to 90 ms |

(Phase numbers are one profiled run each, a few percent apart from run to run; the paired totals below are the proof.)

Tests: `tests/tennis.test.mjs` (the grid answers as the whole list does), `tests/world-collision-roof-cover.test.mjs` (the same cells as the face-box scan, slivers and near-collinear faces among them), `tests/scene-culling-fast.test.mjs`
(the bounds bit for bit). `[tennis]` and `[rinks]` records: the same courts placed and rejected, in the page's own `probe`.

Paired cold runs, Mac mini, fast link, interleaved (A = main `4842d7bd`, B = this branch), three each, ready in ms and the first frame:

| | A ready | B ready | Gain | A first frame | B first frame |
|---|---|---|---|---|---|
| Desktop | 26,464 (26,356 to 26,476) | 23,111 (22,989 to 23,137) | **-3.35 s (12.7%)** | 25,794 | 22,734 |
| Phone profile | 39,662 (39,554 to 39,678) | 36,898 (36,882 to 36,964) | **-2.76 s (7.0%)** | 38,784 | 36,567 |

(The first frame is the ready time less 0.4 to 0.9 s: ready waits for the GPU to finish it.) The bytes are the same (19.4 MB desktop, 13.6 MB phone).

Frame time after the change (downtown street and High Park woods, 20 s of frame intervals each, three rounds, main against this branch, alternating, same mini): p50 downtown 15.6 / 15.7 / 15.6 ms before and 15.6 / 15.7 / 15.7 after, High Park 17.1 before and after; p95 and p99 within 1 ms.
The charts, both builds named: `docs/images/start-up-scans-frame-downtown.png`, `start-up-scans-frame-highpark.png`, `start-up-scans-frame-downtown-stutter-in-before.png`. Stills from above of three rinks and three tennis courts (`tools/shots/start-up-stills.json`) match to the
pixels that move (cars, people: 0.01 to 0.2% of channel values, 1.7% at one court beside a street); the `[rinks]` record (36 placed, the one rejected and its overlap of 1142.75 m2) and the placed courts (155 desktop, 43 phone: `probe`) are the same. `tools/check-tier-shaders.mjs`: clean on all four tiers.

### The stutter at the downtown street

At the downtown street, three or four frames of 100 to 150 ms in a row, once, 15 to 55 s after ready (the capture's frame-time shot sees it 11 to 20 s into its 20 s recording).

**What it is: V8's major garbage collection of a 3 to 4 GB JS heap.** Found with `tools/load-timing.mjs` (`tailSec`, `profile`, the uncapped-frames flags of the capture tool in `args`: the stutter does not show at the browser's capped 30 fps) and `tools/cpuprofile-hitches.mjs`: each of the four
frames has about 90 ms of `(garbage collector)` and 20 to 25 ms of the page's own work (the render loop, no pipeline compile, no page script of any size), and the browser's long-animation-frame record names only the render
loop's `requestAnimationFrame` callback. The heap at ready is 3.1 to 4.1 GB (`performance.memory`) of which the sampling heap profiler (`setting.heap`, `tools/heapprofile-summary.mjs`) finds 1.15 GB live, by the script that allocated it: three's node and material caches 0.30 GB, `city-config.js` and the geodata loader 0.15 GB, the buildings, drawing plans and massing rows 0.2 GB, the road network, pedestrian routes, street details and streetcars 0.12 GB; the rest is garbage the start-up made that V8 has not yet collected. The collection comes when the old generation reaches its limit.

Six runs (three pairs, 75 s each after ready, uncapped frames, same mini, main `4842d7bd` and this PR), the time after ready of the four slow frames: main 40.0, 15.5, 30.7 s; this PR 54.0, 46.5, 38.7 s. Each run has exactly one such group. The PR makes the start-up allocate less (it no longer builds a URL parser object per building and tree, a map of arrays per route, a vector per vertex: not measured one by one), so
the limit is reached later (17 s later on average here); it does not remove the collection. In the capture's 20 s window the stutter was in 3 of 3 runs of main and 0 of 3 of this PR, for that reason and no other.
Other frames over 50 ms in these runs are 50 to 55 ms ones scattered through the minute, about 20 of 4,500 frames, the same in main and in the PR, and the ones below.

**Not fixed, because there is no cheap fix.** A smaller heap is the cure (the building plans, the tree and node caches, the colliders as objects), or building less at the start; both are projects. What does not help: building it behind the first frame (it is the heap, not one step).

Frames over 50 ms in the first 10 s after ready are another thing and are the page's own work (the same trace): the first sidewalk line of each street worked out as people spawn after a teleport (50 ms a frame, PR 2), the Biidaasige Park and Port Lands being built a few milliseconds a frame (steps of 50 to 100 ms:
`buildBiidaasigeRiverAccess` `distToRing` 55 ms, the trees' `retire` 30 ms and `biidaasigeParkClearAt` 30 ms when it is shown; the park's own area), and GPU stalls of 1 s with the main thread idle at 1.3, 3.7 and 5 s on the contended mini (pipelines the GPU process builds).

### What is left

- **The transit layer and traffic after the first frame (jf-xgi): done, see the last section.**
- Not mine, in the table: the shader compile and warm-up (5.0 s desktop, 11.9 s phone: st-z1g5), the ground (`cityGrid` 3.0 s, 4.5 s phone: st-wa52), the culling's far band (1.2 s: the perf pass), the building drawing (`blocks` 3.2 s: the presets).
- The 1.7 s of garbage collection inside the start-up and the 3 to 4 GB heap behind the stutter: the cure for both is allocating less (the building plans, the node caches, the colliders as objects).
- The city database by region (jf-qet): untouched; it is a slow-link win.

### PR 146 (module preloading): closed, not merged (st-vky3)

Measured on main `4842d7bd` (which already fetches the models early), `tools/load-plans-modulepreload.json`, A = main, B = main plus the PR's `tools/build-site.mjs` change (32 `modulepreload` links), one to two cold runs per setting, ready in ms:

| Setting | main | + PR 146 |
|---|---|---|
| Desktop, fast link | 26,512 / 27,089 | 26,518 / 26,463 |
| Phone profile, fast link | 39,868 | 40,459 |
| Desktop, 25 Mbps / 60 ms | 31,037 | 31,085 |
| Phone profile, 25 Mbps / 60 ms | 42,599 | 42,587 |
| Desktop, 1.6 / 0.75 Mbps / 150 ms | 105,990 | 106,345 |

The last module arrives earlier (phone on the 25 Mbps link: 4.2 s against 1.8 s) and ready does not move: the page does not wait for modules, it waits for its own CPU and its data. Differences are inside the 0.6 s spread. Closed.

### A teleport's crowd (tried, not shipped)

On a teleport (`jump` in `js/traffic.js` `update`) every pedestrian is placed in one frame, and the first sidewalk line of each street is worked out then: about 50 ms of the 130 to 150 ms frame 0.6 s after a teleport downtown. Spreading the placement over the next frames
(5 ms a frame, the jump's rules kept, only once the page is ready) took the worst frame in the 19 s after the teleport from 136 / 141 / 134 ms to 130 / 112 / 116 ms and one of the two frames over 100 ms in each run, with the rest of that frame (the new area's first render, 55 ms) still there. Three pairs, uncapped frames
(`tools/load-plans-teleport-crowd.json`). Not worth a change in how a crowd appears; the change is in the notes of jf-qet if the new area's first render ever goes.

## The heap: what holds it, what it cost, what was cut (28 November 2026, jf-ulv)

The brief: the page's heap reaches 3 to 4 GB, and once per session, 15 to 55 s after ready, V8's first major collection comes with three or four frames of 100 to 150 ms. This section says what the 3 to 4 GB is, who holds it, what the freeze is made of, and what was cut.

### Two numbers, not one

`performance.memory.usedJSHeapSize` (what the page's own `[mem]` log line prints, and what the 3 to 4 GB was) is **the JS heap plus the memory of every array buffer** (typed arrays: vertex data, rasters, textures' CPU copies). The sampling heap profiler of PR 257 sees only the first. CDP's `Runtime.getHeapUsage` gives the two apart (`usedSize` and `backingStorageSize`), and `HeapProfiler.collectGarbage` leaves only what is alive. That is the 2.6-fold gap between the two instruments in [streaming-plan.md](streaming-plan.md): they are not measuring the same memory.

| Build `d97ce8012bf8` (main `03a26491` plus the measuring tools), Mac mini, one cold start | JS heap | array buffers | together |
|---|---|---|---|
| Desktop at ready | 1,237 MB | 1,864 MB | **3,101 MB** (`performance.memory` read 3,098 MB) |
| Desktop after a forced collection | 1,199 MB | 1,203 MB | **2,402 MB alive** |
| Phone profile at ready | 604 MB | 534 MB | **1,138 MB** (`performance.memory` 1,133 MB) |
| Phone profile after a forced collection | 588 MB | 447 MB | **1,035 MB alive** |

So of the desktop's 3.1 GB at ready, **0.7 GB is garbage array buffers**: 726 MB are the CPU copies of vertex data that `releaseCpuCopies` (`js/scene-culling.js`) drops once the GPU has them, which wait in memory for the next major collection; 37 to 190 MB of the JS heap is garbage too. The rest, 2.4 GB, is alive and does not change in 60 s (1,199 MB and 1,203 MB again at +60 s: nothing leaks after ready). Between ready and the first major collection the JS heap grows 3 to 7 MB a second (1,237 to 1,546 MB in 90 s; faster in the 30 s after a teleport) and the collection takes the garbage back.

### How it was measured

- `tools/load-timing.mjs` settings (plans `tools/load-plans-heap-*.json`): `heapPoll` (CDP heap usage every second from ready), `gcAt` (a forced collection, with the heap before and after), `census` (`tools/buffer-census.js`: every typed array the page can reach by a path from `window.CITY` and `__CITY_APP`, after a forced collection), `gcTrace` (Chrome's trace of the collector, with the major collections' times), `afterGcJs`, and `snapshotAtMarks` (a V8 heap snapshot at a page mark, read by `tools/heapsnapshot-summary.mjs`, which streams a 2.7 GB snapshot and prints each owner by the path that reaches it). `tools/load-results-to-chart.mjs` turns a run's frames into the chart tool's input; `tools/heap-pair.sh` runs the frame-time shots of two builds interleaved.
- **A heap snapshot of the finished page cannot be taken: it crashes the renderer.** At `init:culling` (the last phase before the shader compile) a desktop snapshot works (2.7 GB, 52 million nodes, about 5 minutes to read); from `init:compile` on, once the shader pipelines exist, taking one crashes the page on the Mac mini's Chromium, desktop and phone (four tries). So the owner table below is the page at the end of the build, before the first frame: everything the data modules built is there, the shader pipelines and the post-ready garbage are not. Where it matters the census (after ready, buffers only) and the sampling profiler (JS, at ready) fill in.

### The 15 largest owners (desktop, snapshot at `init:culling`)

At that moment the JS heap is 1,721 MB and the array buffers 2,551 MB (2,717 MB reachable: 1,877 MB array buffers, 338 MB in 4.6 million element arrays, 256 MB in 10.3 million objects, 199 MB in 17.8 million boxed numbers, 23 MB code, 14 MB strings). Sizes are each owner's own bytes by the first path from the page's global object that reaches them (`tools/heapsnapshot-summary.mjs`), so they add up and nothing is counted twice; "buffers" is the typed-array part.

| # | Owner | MB (buffers) | What holds it | Needed after start-up? | What to do |
|---|---|---|---|---|---|
| 1 | The buildings' one big merged geometry (`cityBlocks.group` first child: positions, normals, colours, uvs) | 519 (518) | the vertex arrays on the CPU after the GPU has them | No | dropped at ready already; **freed at once now (PR A)** |
| 2 | The ground, roads, street details and props, cut into cells (`scene.children[].children[]`) | 421 (400) | each cell's vertex arrays | not once on the GPU; a cell out of view is not on the GPU yet, so it keeps its copy until the camera sees it | uploaded ones freed at once (PR A); the rest is the build-by-distance work (streaming plan) |
| 3 | The rail corridor (`railCorridor.group`) | 107 (106) | the whole corridor's meshes, made at start-up, seen only near Union | only near Union | by distance on demand (jf-xgi, the transit agent) |
| 4 | **The front yards' jobs** (`cityBlocks.update` context `yardSubs`) | **101 (0.4)**: 3.0 million boxed numbers, 1.2 million objects, 0.6 million arrays | a closure per drawn house (35,000), each kept until the camera is within 250 m; each closure held the whole scope of the function that planned the house | the yard's plan yes, the scope no | **cut to 23 MB (PR B)** |
| 5 | The culling cells' map (`scene.onBeforeRender` context `cullDistances`) | 98 (70) | the same meshes as #2 reached by a shorter path | | counted in #2 |
| 6 | The tree stand-ins' instance matrices (`CITY.bakeTreeImpostors`: `instanced[].instanceMatrix`, `.geometry`, `matsNear`, `matsFar`) | 91 + 63 + 14 + 31 = **199 (all buffers)** | one matrix per tree and level, re-sorted into the instanced meshes by distance each frame | yes | left: smaller matrices (half the floats) or by distance |
| 7 | The buildings' detail meshes (`cityBlocks.group.children[].children`) | 89 (87) | vertex arrays | not once on the GPU | freed at once (PR A) |
| 8 | The roof cells (`cityBlocks.update` context `roofList`) | 67 (66) | the roofs' near, far and tall meshes | not once on the GPU | freed at once (PR A) |
| 9 | The sign atlases (`uploadedTextures`) | 57 (57) | CPU copies of data textures the GPU holds | No | freed at ready already; at once now (PR A) |
| 10 | The streetcars (`streetcars.group`) | 52 (51) | meshes of the whole network | on its routes | the transit agent |
| 11 | The mapped signal poles' index (`CITY.mappedSignalPoleNear`) | 30 (0): 1.1 million boxed numbers | a Map of cells to arrays of pole sites | yes (the signals ask it) | left: typed arrays in a grid |
| 12 | The pedestrian routes (`trafficSystem.pedRoutes`) | 51 (18) | cells, edge cells and tiles of sidewalk lines | yes | the traffic agent |
| 13 | `city-config.js`'s rasters (`CITY.trailBridgeAt` context: `LOOKUP`, `DECK_GRID`, `BUILT`) | 49 (23) | block and deck lookup tables | yes | left |
| 14 | The colliders (`cityBlocks.colliders` polygons, `controllerManager` grids) | 18 + 27 (0): 0.8 million boxed numbers | `{x, z}` objects per polygon point | yes | left: typed arrays |
| 15 | The decoded city database (`CITY.GEO`) | 45 (0) | 0.5 million boxed numbers in the buildings' rows | yes | left; the city database by region (jf-qet) |

On the phone profile (`quality=low`) the same snapshot totals 857 MB reachable (545 MB array buffers); the biggest single owner there is three.js itself (nodes, materials, objects: 240 MB in the sampling profile), then the same cells' vertex arrays, the sign atlas (19 MB), the tree stand-ins (18 MB) and the decoded database (16 MB).

After ready (census, after a forced collection, buffers only): 1,203 MB alive on desktop, of which the walk reaches 996 MB by a path and 212 MB sit in module variables. The biggest of those are the vertex arrays of cells **that have never been on screen** (positions 103 MB in 314 arrays, normals 27, walk-frame data 14, and the rail corridor and streetcar meshes 130 MB), instance matrices (170 MB), the node materials' data textures (53 MB), `SkyOcclusion` (12 + 5.5 MB). Those arrays are needed again the first time the camera turns that way, which is why they cannot be dropped at ready.

### What the freeze is

At the downtown street, 10 runs on the mini (`tools/load-plans-heap-pr.json`, `heap-long`, `heap-gc`):

- It is the first major collection after the build and it comes when the JS heap reaches about 1.6 GB (the three runs of main: 31.8, 43.0 and 47.8 s after ready; the earlier ones 15 to 55 s). It frees 400 to 500 MB of JS garbage and 1.3 GB of array buffers (2,512 MB to 1,208 MB buffers). The second major collection of the same run (161 s) frees 170 MB and costs no visible frame.
- The collector's own pause on the main thread is 25 to 40 ms (`V8.GCFinalizeMC`; marking and sweeping run on helper threads: seven of them, 25 to 70 ms each, in the trace). The four slow frames (108, 119, 137 ms; 118, 131, 167 ms; 96, 137, 154 ms) are more than that pause: they are the frames the collection lands in, on a machine where the helper threads and the page's own work share a few cores. In the one 200 s pair (PR A below) the collection that freed 550 MB of buffers froze four frames as hard as the one that freed 1.3 GB, so the cost follows the JS heap, not the buffers.

### PR A: the dropped CPU copies' memory goes at once (`js/scene-culling.js`)

`releaseCpuCopies` replaced each uploaded attribute's array with an empty one; the old array stayed in memory until the next major collection. It now detaches the array's buffer (`ArrayBuffer.prototype.transfer(0)`), which frees the memory then, for an array that is the whole of its buffer and that no other attribute in the scene looks at (counted over the whole scene, not only the roots it releases). `?memAudit=1` (for the heap tools only) remembers each buffer it would detach weakly instead, and `CITY.memAuditReport()` says how many a forced collection has since taken: **all of them (3,537 buffers, 730 MB on desktop; 866 buffers, 159 MB on the phone profile; 0 alive)**, so nothing else held the dropped copies and detaching them changes nothing but when the memory goes. The live heap after a collection is the same with and without the change (main 1,267 + 1,207 MB at 60 s, PR A 1,221 + 1,210 MB after its first collection at 120 s).

Paired downtown runs on the Mac mini (`tools/load-plans-heap-pr.json`, A = main `03a26491` build `d97ce8012bf8`, B = PR A build `46b75d282049`; interleaved A B in each job; uncapped frames; teleported to the downtown street as ready; the mini was shared with production transcription, so the ready times are 30 to 39 s, not the 23 s of an idle mini):

| Round | JS heap + buffers at ready, main | PR A | First major collection after ready, main (frames over 80 ms in it) | PR A, in 90 s |
|---|---|---|---|---|
| 1 | 1,393 + 2,347 = 3,740 MB | 1,391 + 1,597 = 2,988 MB | 31.8 s (108, 119, 137 ms) | none |
| 2 | 1,396 + 2,322 = 3,718 MB | 1,313 + 1,140 = 2,452 MB | 43.0 s (96, 137, 154 ms) | none |
| 3 | 1,374 + 2,325 = 3,699 MB | 1,381 + 1,546 = 2,927 MB | 40.7 s (108, 119, 123, 101 ms) | none |
| long (200 s) | | | 47.8 s (118, 131, 167 ms), then 161 s with none | **110 s (209, 145, 125, 157 ms)** |

- **Memory at ready: 3,719 MB to 2,789 MB on average (-930 MB, 25%).** The headline number `performance.memory` reports at the end of a frame-time capture: 3,677 to 2,832 MB (round 1), 3,598 to 2,769 MB (round 2). Phone profile: 1,157 to 1,029 MB at ready (-128 MB, 11%: 159 MB of buffers freed at once).
- **The freeze is not gone: it moved.** In every round of main the first major collection came 32 to 48 s after ready and froze three or four frames; with PR A none came in the first 90 s, and in the 200 s run it came at 110 s and froze four frames as hard (209 ms against 167). A later first collection means the 100 to 150 ms frames are not there for the first minute and a half of a session, which is when most of them were seen (the downtown stutter was found at 15 to 55 s); it does not mean the collection is cheaper. The freeze follows the JS heap (about 1.6 GB reached), not the array buffers.
- **At +60 s PR A reads higher than main** (1,634 + 1,713 = 3.3 GB against 1,267 + 1,207 = 2.5 GB, round 3) because main has had its collection by then and PR A has not. After its own collection (120 s) it is at 1,221 + 1,210 = 2.4 GB, the same live size. The saving is the peak and the first minutes, not the steady state.
- **Frame time is unchanged.** The 20 s capture of `tools/shots/load-frame-times.json` (the frame-time shots, A B A B, two rounds): downtown p50 19.2 / 19.0 ms before and 19.3 / 19.1 after, High Park 19.8 / 19.7 before and 19.9 / 19.7 after; p95 20.1 / 19.9 against 20.2 / 20.0 downtown, 20.7 / 20.6 against 20.8 / 20.7 in the park; no frame over 50 ms in any of the eight. The 90 s uncapped runs: downtown p50 16.2 ms before and 15.8 after (`docs/images/heap-freed-at-once-frame-downtown.png`: the collection's freeze at 31.8 s in main, none in PR A; `docs/images/heap-freed-at-once-frame-downtown-200s.png`: the 200 s pair, main's at 47.8 s and PR A's at 110 s).
- **The picture is the same.** The downtown and High Park stills (`docs/images/heap-freed-at-once-still-downtown-before.png`, `-after.png`) differ only in the cars and people the page places at random: between two runs of the same build 15% of the channel values differ (9.4% by more than 24 of 255), between main and PR A 11% (4.8%), the same in High Park (9.7% against 10.8%).
- **Time to ready is not worse.** On the idle mini: 23.1 and 23.9 s (main), 23.4 s (PR A) desktop; 37.0 and 37.9 s, 36.8 s on the phone profile. In the shared-mini pairs above A and B are 33.9 / 36.0, 39.4 / 29.7 and 36.4 / 38.9 s: inside the noise.
- Tests: `tests/release-cpu-copies.test.mjs` gains a test (a released copy's buffer is detached; one that another attribute or a view shares is not). `npm test`: 1,917 tests, 1,907 pass, 0 fail, 10 skipped (unchanged skips).

### What is left

- **The first major collection still freezes four frames, now at about 110 s instead of 30 to 50 s.** What would remove it is a smaller live JS heap (13 million small objects: 17.8 million boxed numbers, 10 million objects, 4.6 million arrays), which is the colliders, the building plans, the decoded database, the signal-pole and pedestrian indexes (rows 11 to 15 above) as typed arrays, and the city built by area (the streaming plan), not an earlier collection: V8 cannot be asked to collect from a page, and a 400 MB `ArrayBuffer` made to push external-memory pressure did not start one in the one try (laptop, contended).
- Rows 3, 10 and 12 (rail corridor, streetcars, pedestrian routes) are the transit and traffic agent's (jf-xgi): by distance on demand would take 200 MB of buffers and 50 MB of objects out of the start-up.
- Geometry that has never been on screen (600 MB on desktop) waits on the CPU until the camera sees it; the cure is not building it until then.
- Instanced matrices (the tree stand-ins' 199 MB, street instances 170 MB) are rewritten every few frames and cannot be dropped; half-size matrices would halve them.
- The release runs at ready and 15 s later; a cell the camera first sees after that keeps its copy. A sweep every few seconds over only the not-yet-released attributes would keep a long session from filling the heap with them.

### PR B: the front yards' closures hold what they need (`js/building-draw.js`, `js/front-yards.js`)

Owner 4 above. `planHouse` hands `planYard` a curb finder (`edgeAt`) written as an arrow function inside `planHouse`, so every house's kept yard job held `planHouse`'s whole scope (the outline, its edges, the input record, every inner function), and `planYard`'s own scope kept the lidar's full hedge and shrub list. 35,000 houses keep these until the camera comes within 250 m. The curb finder is now made by a module-level `yardEdgeAt(edgeDist, F)` that holds only the two things it uses, and `planYard` clears `ctx.veg` once it has taken the hedges and shrubs it needs. The yard's output is unchanged (same seeds, same code).

Snapshot at `init:culling`, desktop, before and after: that owner **100.7 MB to 22.8 MB** (heap numbers 2.99 million to 0.47 million, objects 1.2 million to 0.31 million, arrays 0.62 million to 0.13 million); the page 2,717 to 2,639 MB reachable, 52.2 to 45.8 million nodes (-12%). Three paired cold runs on the idle Mac mini (`tools/load-plans-heap-yard-pair.json`, A = PR A, B = this PR, interleaved), JS heap alive after a forced collection at 5 s / 60 s:

| Round | Desktop A | Desktop B | Ready A / B | Phone A / B |
|---|---|---|---|---|
| 1 | 1,198.1 / 1,197.9 MB | 1,120.0 / 1,119.6 MB | 23.0 / 22.9 s | 587.4 / 587.6 MB, 36.6 / 36.4 s |
| 2 | 1,197.9 / 1,197.6 MB | 1,120.2 / 1,120.0 MB | 24.3 / 24.5 s | 587.4 / 587.5 MB, 36.7 / 37.1 s |
| 3 | 1,198.1 / 1,197.9 MB | 1,120.1 / 1,119.7 MB | 23.3 / 22.9 s | 587.3 / 587.7 MB, 37.3 / 37.0 s |

**-78 MB of live JS heap (6.5%) on desktop, every round, no change in time to ready; the phone profile draws no yards, so no change.** The same house views before and after (`tools/shots/front-yards-look.json`, five Rosedale, Annex and Cabbagetown streets, `docs/images/heap-yard-closures-still-roxborough-before.png` and `-after.png`): 1.2 to 8.4% of channel values differ, 0.1 to 1.0% by more than 24 of 255, all of it the pedestrians and cars the page places at random; the yards, hedges, walls and shrubs are the same. Fewer boxed numbers and objects also means less for each major collection to mark; the freeze itself is not changed by this alone (it is PR A's section).

## The traffic and the transit layer after the first frame (jf-xgi, 28 November 2026)

The page is ready without the road network, the cars' and people's logic, the parked cars, the road works, the crossing signals, the streetcars, the buses, the rail
corridor and the road paint (4.2 s of the 22.9 s on desktop, profiled on main `03a26491`: the road network 0.8 s and the midblock crossings' sidewalk lines 0.7 s
inside `createTrafficSystem` 2.1 s, streetcars 0.7 s, buses 0.6 s, rail 0.4 s, road paint 0.2 s, parked cars 0.1 s, crossing signals 0.15 s). They are built a few milliseconds a
frame once the first frame is drawn (`js/late-build.js`, `buildTrafficAndTransit` in `js/main.js`).

### How

- **Steps, not a worker.** The outputs are graphs of objects that point at each other (nodes and edges, tracks that `before` and `after` each other), not plain data, so each builder is a
  generator that yields between its parts and inside its long loops (`buildRoadNetworkSteps`, `createTrafficSystemSteps`, `createStreetcarsSteps`, `createTransitBusesSteps`,
  `createRailCorridorSteps`, `buildParkedCarsSteps`, `buildPedestrianSignalsSteps`, `buildRoadPaintSteps`, `bikeLaneShiftSteps`, `bikePaintSteps`, `auditPatioLanesSteps`, the pedestrian routes'
  `alongSteps`, `acrossMidSteps` and `detourSteps`). The plain function of each name still exists and runs its generator to the end (the tests and `?late=0` use it), so the result is the same
  graph: `tools/frames/road-network-bench.mjs --hash` and a comparison with the old function on the crossings and stops give identical hashes. `createLateBuild().tick(spare)` (called once a frame,
  after the render is submitted) runs steps for two thirds of the frame's spare time (5 to 8 ms), the longest steps first checked against what was left of the slice.
- **The cars, buses and people are still made at start-up** (up to `yield 'visuals'` in `createTrafficSystemSteps`): their meshes, materials and lights are drawn in the first frame's compile and warm-up,
  and a pipeline built later is a 10 to 60 ms stall on its first draw. The first version let `main.js` take only the first yield, which put them in the late build: ready was as early, but a
  stall of 200 ms (750 ms on the phone profile) came 0.3 to 1.1 s after ready while the traffic materials built (found with `?compilelog=1`). What is late is the road network and everything on it.
- **Colliders** (parked cars, road works, crossing poles, the rail embankments) join through `WorldCollision.swap` (the controllers add them to their cells).
- **Things that ask before it is there.** `trafficSystem` is a shell (`createLateShell`) whose `cars`, `buses` and `peds` arrays are the ones the real system fills in place, so the audio, the map and the
  tour guide keep their references; `update` does nothing until everything is built (nobody drives before the buses' routes, the streetcars and the rail are in); `setHour` and the audio's collision listener
  wait and are handed over. The tour guide reads the signalised stop lines the first time it needs them. `streetcarRide` is made once the streetcars are; a ride asked for before that (`#ride=504`, the
  teleport menu) waits for `window.__CITY_APP.late.done`. The map's radar skips cars that are not on a street. Captures wait for `late.built` too (`tools/capture.mjs`; `CAPTURE_NO_LATE_WAIT=1` does not).
- **What the builders make joins the scene in a stage**: hidden, joined to the culling (`setupSceneCulling` with `append`), the meshes drawn at nothing 1 to 4 a frame (so their pipelines build before they
  show: one a frame where frames are slow), then moved to the scene's top level. The sidewalk lines round the player are built before the cars and people start (`warmSteps`): the first update did it in
  one 50 to 100 ms frame.
- **Cheaper as well as later**: the midblock crossings' sidewalk lines were built eagerly and all at once in `createPedestrianRoutes` (0.7 s); `stepped` leaves them to the steps. The crossing sites in
  `road-network.js` were tested against every edge (a second on the laptop); a 64 m grid of the edges, in the same order, took the build from 2.5 to 1.4 s of CPU.

### Paired cold runs (Mac mini, fast link, interleaved, three each; A = main `03a26491`, B = this branch)

| | A ready (s) | B ready (s) | Gain | A first frame | B first frame | Traffic and transit built, after the first frame |
|---|---|---|---|---|---|---|
| Desktop | 22.95 (22.74 to 23.14) | 18.61 (18.57 to 18.79) | **-4.3 s (19%)** | 22.60 | 18.23 | 20 s |
| Phone profile | 37.12 (36.70 to 37.64) | 30.59 (30.52 to 30.70) | **-6.5 s (18%)** | 36.84 | 30.31 | 43 s |

The build takes 4.8 s of the main thread on desktop, 20 s of it after ready, the cars and people appearing when it ends (the streets are empty and unpainted until the road paint lands, a few seconds
before). On the 4x slower phone profile it takes 43 s. The time to the first picture falls by the same amount, since ready is the first frame plus 0.3 s.

Frames in the 60 s after ready (the chart: `docs/images/transit-first-frame-frames-desktop.png`, `transit-first-frame-frames-phone.png`): on desktop, the first 5 s have the same stalls in both builds (a 100 ms frame 0.4 s after ready, the park's
build at 4 to 5 s); the build itself adds a frame or two of 50 to 67 ms in a run, and nothing over 100 ms that is not in the first seconds of the old build too. Its longest single step is 35 to 39 ms. **On the phone
profile it is not clean**: the build adds about 25 frames of 67 to 150 ms in the 43 s it takes (A has 39 to 45 over 50 ms in a minute, B 61 to 74): its steps are 4x as long there (the longest 57 to 78 ms),
and the first draws of the meshes it adds are pipeline builds. The clusters are the pedestrian crossings' sidewalk lines (17 s after ready), the rail corridor and road paint (34 to 36 s) and the stage's meshes
(38 to 43 s).

Frame time with everything built (downtown street and High Park woods, 20 s each, uncapped, same mini): p50 15.9 / 17.2 ms before, 15.7 / 17.1 after; p95 27 / 19.1 before and 36 / 21.3 after (the downtown p95 reads higher
after by a few frames of a 20 s record; p99 37 / 39.3 before, 37 / 40 after; max 38.6 / 48.9 after).
Stills 12 s after the build, downtown and High Park: `docs/images/transit-first-frame-still-downtown-before.png` and `-after.png` (and `-highpark-`): markings, crossings, signals, people and a bus are there in the after
picture; the cars and people are placed at random, so two pictures differ by who is in view.

### Checks

- `npm test`: all pass (1,923 tests, 10 skipped as on main; the three that read `main.js`, `streetcars.js` or `freeRuns` by their text were changed for the generator names; `tests/late-build.test.mjs` is new).
- `tools/check-tier-shaders.mjs` on the laptop (the final build): high, medium, low and phone clean, the late build finished on each (18, 10, 11 and 9.5 s after the first frame on a loaded laptop). The only new console lines are
  two "Draw with an index count of 0 is unusual" warnings (the stage's meshes drawn at nothing).
- `?late=0` (the old order: everything built before the first frame) on the laptop: the network, 24 cars on the streets, 129 streetcars, the buses and the rail corridor all there, no errors.
- The Mac mini's queue was full of other agents' runs, so the timing and frame-time pairs above were taken on the build before the last two changes (`detourSteps` and the stage's meshes warmed 1 to 4 a frame), which touch
  only the build's own steps. The laptop was at a load average of 23 to 28 when the pairs were tried there (ready from 21 to 34 s in the same build), so no timing from it is used.

### What is left

- The phone profile and the traffic appearing all at once: done in the next section (jf-lo4).
- The 1.1 s stalls with the main thread idle at 0.3 to 1 s after ready (the park detail's pipelines, GPU process) are in both builds.
- The audio's streetcar sources and the minimap are only checked by the tests that exist; there is no capture that rides a streetcar within the first 40 s.

## The late build on the phone profile (jf-lo4, 28 November 2026)

PR #268 left about 25 frames of 67 to 150 ms on the phone profile while the traffic and transit layer was built (61 to 74 frames over 50 ms in the first minute after ready, against 39 to 45 before it),
and the cars and people all came in on one frame when it ended.

### Why

The steps were cut by counts picked on a fast machine (`% 60`, `% 300`, `% 2000`): a step of 5 ms on the desktop is 20 ms on the phone profile (4x CPU throttle), and a few were not cut at all. On the phone profile the
mini's longest steps were 49 to 68 ms and 79 to 81 of them were over 10 ms (the console's `[late]` line, `late.slow`). And a slice of 5 to 8 ms is a frame over 50 ms where the frame was at 44 ms already: that profile's steady
frame, with everything built, is 44 ms (p95 47), so every slice on top of it is a coin toss.

### What changed

- **A loop yields when the slice has run out, not after a count.** `CITY.lateDue()` (`js/late-build.js`) is true once the running slice (5 to 8 ms, `tick`) is used up, and always false outside one (the plain functions, `?late=0`, the tests).
  A builder's loop asks it after a piece of work and yields, so a step is as long as one piece of work on whatever machine it runs on. The scheduler no longer counts a step that the slice cut short as a long one (it made every such step wait for
  a slice of its own).
- **The slice follows the frames** (`tick(spare, headroom, used)` in `js/late-build.js`, called from the frame loop in `js/main.js`): it does not take this frame past 46 ms (`used`), shrinks to 0.6 of the room between the last frames' average interval
  (`lateFrameMs`) and 48 ms (`headroom`), and is not run at all once that is under 2.5 ms, except that every sixth frame in a row of them gets 3 ms so the build goes on. A phone whose frames are light gets the whole slice; one whose frames are at their limit
  is not made worse, and the build waits (see the cost below).
- **The builders were cut where a step was long**, each plain function still there for the tests and `?late=0`, the graphs identical (`tools/frames/road-network-bench.mjs --hash`: `abc39e27a46b628d`, as main):
  the road network (`laneOpen`, `addEdgeGeneral`, `largestComponent` and `computeArms` are generators now, the centreline streets' joins, the stop lines, the paint snapshot, the crosswalks), the cycling lanes, the traffic system's set-up loops,
  the hour's flow (`setHourSteps`: writing it to the ten thousand edges was one 20 ms step, 40 on the phone profile), the pedestrian routes (the furniture indexed in 256 m tiles in pieces, the grid of edges, the detour search a row at a time),
  the High Park road closures (`closeHighParkRoadsSteps`), the parked cars, the pedestrian signals, the transit buses, the streetcars (`makeTrackSteps`, the route search, the track graph, the fleet's meshes), the streetcar ride's interior (`createStreetcarRideSteps`),
  the rail corridor (the road test, the tiles' normals in pieces, a mesh at a time) and the road paint (a cell's arrays in pieces).
  `node tools/frames/road-network-bench.mjs --steps` times the road network's steps in node, a slice of 2 ms of CPU time (the phone profile's 8 ms, four times slower) at a time: the longest went from 22 ms to about 4 ms (the laptop was shared,
  so these are the least of three runs).
- **The cars and people come in over 8 s** (`startRamp` in `js/traffic.js`, started by `main.js` when the build ends): the share placed grows from none to all, and where they stand is as always (round the player, out of view), so the first update is not
  one 100 ms frame with the whole street empty the frame before.
- **The stage's meshes that build a pipeline of their own** (no `sharesPipelineWith`) are drawn at nothing one a frame (two where frames are quick), the rest, which only join a built pipeline, eight a frame.

### Measured (Mac mini, phone profile and desktop, interleaved, three rounds each; this branch `8ffa54d14d54` (main `436b8da7` merged in) against main `436b8da7` (build `8f999edd9f3e`) and the build before PR #268, `03a26491`)

The mini was shared with a transcription job in every round ("running alongside it"), so these are relative figures. The shot is `tools/shots/late-frame-times.json` (60 s of frame intervals after ready, the late build not waited for), run by `tools/late-frame-pair.sh`;
the arms of a round run back to back and their order rotates. Rounds 18 to 20.

| | Frames over 50 ms in the first 60 s after ready | after the first 8 s | over 100 ms | p95 (ms) | p99 (ms) | Ready (s) |
|---|---|---|---|---|---|---|
| **Phone, before PR #268** | 44, 52, 54 | 22, 28, 29 | 13, 14, 12 | 47.2, 47.5, 47.9 | 53.5, 54.2, 53.5 | 35.7, 35.4, 40.6 |
| **Phone, main (PR #268)** | 91, 110, 104 | 62, 83, 77 | 13, 16, 14 | 47.4, 48.0, 47.7 | 68.1, 67.7, 65.8 | 28.4, 28.6, 35.2 |
| **Phone, this branch** | **57, 48, 44** | 26, 26, 21 | 16, 11, 14 | 46.3, 44.1, 44.5 | 54.9, 55.2, 56.7 | 29.0, 28.3, 29.8 |
| **Desktop, before PR #268** | 9, 7, 6 | 5, 3, 0 | 3, 4, 2 | 27.9, 25.7, 19.7 | 31.5, 31.6, 31.2 | 36.6, 35.8, 37.8 |
| **Desktop, main** | 5, 6, 13 | 0, 0, 4 | 1, 1, 3 | 25.4, 21.1, 20.9 | 30.9, 31.2, 31.5 | 33.8, 33.6, 30.6 |
| **Desktop, this branch** | **6, 6, 5** | 1, 3, 1 | 1, 2, 0 | 21.6, 21.8, 19.3 | 30.7, 30.8, 30.6 | 30.3, 33.6, 33.0 |

An earlier three rounds of this build (15 to 17, before main's last merge) read 56, 41, 48 against 54, 45, 49 before PR #268. (The first 8 s are the page's own start-up stalls, in every build; so is one run of seven frames of 115 to 160 ms, about 15 s after ready
before PR #268 and 25 s after on main and here, that is jf-qet's downtown hitch: it is 7 of the frames above in every arm.)

- **Desktop**: no frame over 50 ms is added (6, 6 and 5 in the minute against 5, 6, 13 on main and 9, 7, 6 before PR #268); the build's longest step is under 15 ms.
- **Phone**: the frames over 50 ms in the minute fall from 91 to 110 on main to 44 to 57, **the same as before PR #268 (44 to 54)**; the p95 is under both (44 to 46 ms against 47 to 48) and the p99 is as before PR #268's (55 against 53 to 54; main 66 to 68).
  The longest step of the build fell from 49 to 68 ms to 13 to 15 ms (79 to 81 steps over 10 ms on main, 5 to 9 in the 60 s after ready here), and the 20 and 25 ms frames between the build's phases are gone.
- **Time to ready** is not worse: 28 to 30 s on the phone profile against main's 28 to 35 s and 35 to 41 s before PR #268.
- **The cost: the build takes much longer on the phone profile.** Main builds it in 41 to 42 s there (three runs); here it took 122 s in the one run recorded to its end (traffic 49 s, streetcars 81 s, transit buses 95 s, the rail
  corridor 106 s, the road paint 117 s) and three runs were not done at 140 s (the traffic job read 61 to 78 s in two of them), so the cars, people, streetcars, buses and trains arrive two to three minutes after ready on that profile. After the build the minute-by-minute count of
  frames over 50 ms in that 122 s run is 37 in the first, then 7, 6, 5, 3 a minute (the cars and people placed 14 s after it ended). On the desktop the build is done within the 60 s as before (about 20 s after ready), and on a phone whose frames are
  light the slice is the whole 8 ms; it is only where the frames are already at 44 ms that it waits.

Charts (`docs/images/phone-stutter-frames-phone.png`, `phone-stutter-frames-desktop.png`, round 20, three panels: main, this branch, before PR #268). Stills at the downtown street and High Park, 12 s after the build
(`docs/images/phone-stutter-still-downtown-before.png` and `-after.png`, `-highpark-`): the same streets; the people and cars near the camera are fewer in the after picture at 12 s because they now arrive out of view and walk or drive in (before, the
first update put them in view); the markings, crossings and signals are there in both.

### Checks

- `npm test`: all pass (1,954 tests, 10 skipped as on main; `tests/late-build.test.mjs` has new tests for `lateDue`, the slice rules and the trace; two tests that read `streetcars.js` by its text were given the new names).
- `tools/check-tier-shaders.mjs` on the laptop (the final build): high, medium, low and phone clean.
- `?late=0` (the old order) is unchanged: `lateDue` is false outside a slice.

### What is left

- On the phone profile the steady frame is 44 ms, so there is no room for the build: it waits for light frames. The build could be cheaper (the road network and the transit layer precomputed at build time into a small file: the graphs are
  plain numbers and links), or a worker could take the parts whose output is plain data; the knobs are the 48 and 46 ms in `js/main.js` and `js/late-build.js` (`tick`), and the 2.5 ms floor.
- The longest steps now are the 10 to 15 ms `traffic/avenues`, `links`, `serve`, `inTheWay`, `streetcars/free`, `parkedCars/decode` and `fleetMeshes`, and the garbage collector's pauses (the heap is 1.3 GB).
