# Sites and the streaming scheduler (streaming plan, step 1)

Status: in the game (bead `jf-059.1`, parent `jf-059`). The plan is [streaming-plan.md](streaming-plan.md) (section 3.4, 3.5 and
step 1). This page is what was built, how to read it, what moved and what did not, and the numbers.

## The scheduler (`js/streaming.js`)

One priority queue of build jobs, run a few milliseconds a frame from the game's frame loop (`streaming.tick(position, velocity, dt)`,
called from `js/main.js` once the loading screen has gone). A job is a generator. Every `yield` is a unit of work done (the scheduler
keeps going while the frame's budget lasts); `yield STREAM_FRAME` gives the rest of the frame back (a warm-up draw the GPU has to
see first); `yield { wait: promise }` parks the job until the promise settles (a script that is loading). A job's return value is its
result.

| What | Value |
|---|---|
| Frame budget | 4 ms on a desktop (`quality=high`), 3 ms on the medium tier, 2 ms on a phone (`quality=low`); 12 ms while a teleport waits for a site (the veil) |
| Order | pinned first (a teleport's destination, a link, a ride); then level (N before M before F before D); then distance from the focus |
| Focus | the player's position pushed forward two seconds along their velocity, at most 250 m; a job in the 90 degree cone ahead has its distance cut by a quarter |
| Caps (for the tile jobs of the later steps) | 3 fetches in flight, 2 worker builds, 1 attach a frame, 1.5 MiB of uploads a frame (`caps.takeFetch()`, `takeBuild()`, `takeAttach()`, `takeUpload(bytes)`) |
| Lifecycle | cold, requested, decoded (a site's scripts are in), building, staged (built, hidden, warming), resident, evicting, failed; with a failure path (the job is `failed`, its promise resolves `false`, the base city stays as it is) |

`window.__CITY_APP.streaming` (the same object as `window.CITY.streaming`) has:

| Call | Does |
|---|---|
| `stats()` | the frame number, the budget, the focus, the state of every site (state, units, busy ms, steps over 40 ms), the queue length, the caps and counters (`maxFrameMs`: the longest frame the scheduler itself used) |
| `settled()` | a promise that resolves when no job is queued or building (the capture and timing tools wait on it after a teleport) |
| `openAt(point, heading)` | asks (pinned) for every site within reach of the point; resolves `true` when they are all resident. The tile layers join it in the later steps |
| `request(siteId, { pin })` | asks for one site now |
| `areaAt(x, z)` | the 1 km tile of the point: `{ ix, iz, id: '0_-1', x0, z0, x1, z1 }` (the index's key) |
| `registerSite(spec)` | `{ id, label, box: { x0, x1, z0, z1 }, radius, level, load?: () => Promise, steps: function* (ctx) }` |

`?stream=all` asks for every site at once (and builds High Park where the old page built it, in the start-up), the old page's behaviour,
for comparing two builds picture by picture.

Eviction (a site or tile going back to cold) needs the engine of step 4: a built piece has to be taken out of the culling registers and
the collider set, which today are built once. Until then a site, once built, stays (`evictable: false` in `stats()`).

## What a site is

A fixed place with a bound, a builder written as a generator, and a mount. The scheduler builds it when the player's focus comes within
the site's `radius` of its box, or when something asks for it (a teleport, a link, a saved position, `openAt`). The builder builds into a
hidden stage group (`siteStage(name)` in `main.js`); the mount (`mountStageSteps`) joins the stage's meshes to the culling and the shadow
stand-ins (held visible), draws each mesh at nothing, three a frame, so its pipelines and node state build while nobody can see them,
then restores the counts on a frame that builds nothing, and the colliders join the controllers' cells (`WorldCollision.swap`).

A teleport into a site that is not built waits for it: the toast says `Loading <place>…`, the frame budget goes to 12 ms, the jump
happens when the site is resident.

## Sites in the game now

| Site | Box | Radius | What it builds | What stays at start-up |
|---|---|---|---|---|
| `biidaasige` | x 1500..3300, z 100..1250 | 2,200 m | Biidaasige Park and the Port Lands (the site `st-nz3v` made; now on the scheduler and built by distance, not 2.5 s after ready) | its scripts load with the site; the base city's edits for it (`js/park-detail.js`) |
| `high-park` | the park cover's box (`HIGH_PARK_COVER_DATA.box`) | 1,600 m | the features (paths, beds, fences, fountains, Colborne Lodge, the zoo and its colliders), then the grass rings, shrubs and willows | the data and the predicates the trees ask (`highParkFeatureAt`), the cover's maps and the ground's far meadow (`parkCoverGroundInto`), the Don Valley drape of the ground |

## What the plan listed and did not move in this step, and why

The plan's list of sites (step 1) is longer than the two above. Each of these was read and left, because moving it now would change
something that is built once for the whole map and read by a builder that has already run; the step that fixes that is named:

- **The Don Valley and High Park drape of the ground** (`donValley`): it cuts the ground meshes (`CityGround`, `RailTracks`) into pieces and
  moves them onto the terrain, and the culling chunks those meshes at start-up. A late drape would have to re-chunk the ground. Per-tile
  ground (plan step 7) makes the drape per tile; it moves there.
- **The waterfront builders and the 23 landmarks** (`landmarks`): their colliders go into `allColliders`, which the traffic network's
  obstacles, the pedestrian detours and the sky occlusion's height map read once at start-up. The plan has their meshes visible from
  afar through the far layer (step 11); the colliders go per tile with step 4 and the road network with step 9.
- **The rail corridor, subway, streetcars, buses**: another agent is moving them after the first frame (`jf-xgi`); plan steps 9 and 10 build on that.
- **Tennis, rinks, holiday**: they clear the start-up's invented park trees where their courts and rinks are (`tennis.sites`), so they have to
  have run before the trees; per-tile random streams and trees by area (steps 4 and 5) free that order.
- **The Island's garden cover and dinghies**: 3 ms and 30 ms of the desktop's start-up by the plan's own phase table; not worth a site.
  The Island's woods data feeds the trees (step 5).
- **The scripts of the sites' data** (the plan's "3 MB of scripts not fetched"): `high-park-woods-data.js`, `toronto-island-woods-data.js`,
  `high-park-cover-data.js` and `high-park-features-data.js` are read at start-up by the trees and the predicates above, so they stay in the
  start-up list until step 5 cuts the trees by area.

## Numbers

Measured on 28 November on the laptop (John allowed captures there that day; run the same way before and after, alternating, three rounds,
`tools/load-timing.mjs` with `tools/load-plans-streaming-sites.json`, builds `8fa770db1516` before and `84d18c2f44a1` after, real-site headers,
`liveDate=2026-11-26`). The laptop was busy with other work, so the ready times swing by up to 14 s between rounds of the same build and are
not a result:

| Ready (s) | Round 1 | Round 2 | Round 3 | Median |
|---|---|---|---|---|
| Desktop, before | 37.5 | 30.2 | 23.4 | 30.2 |
| Desktop, after | 28.6 | 22.3 | 29.0 | 28.6 |
| Phone profile, before | 45.1 | 32.5 | 31.0 | 32.5 |
| Phone profile, after | 35.1 | 29.9 | 30.7 | 30.7 |

What can be read from them is the phase the page logs: before, `parkCover` took **381, 467 and 368 ms** on the desktop (the `init:parkCover` mark minus the
`init:donValley` mark in each run), and after, the phase is gone. High Park's features were part of `streetDetails`, which is not split, so they are not in that figure;
the page logs their own build at 112 ms. So **the start-up gives back about 0.4 to 0.5 s on the desktop**, against the plan's worked-out 1.5 to 2.5 s for
step 1. The rest of that estimate was the sites this step leaves (section above): the Don Valley drape (`donValley`, 0.4 s) and the waterfront and landmark builders
cannot move until the ground and the colliders are per tile.

After the first frame the sites cost: High Park builds in **136 ms of work in 92 units (4 ms a frame), 567 ms from the request to shown**; the longest unit is
the flat layers, **71 ms** (over the plan's 1.5 ms unit goal: `buildHighParkFeatures`'s `flatLayers` is one call; splitting it is left for step 4's slot work).
Frame times (`tools/shots/streaming-sites-frame-times.json`, uncapped, 30 s after ready and 16 s across a teleport to High Park): after ready p50/p95 9.2/12.2 ms
against 10.0/12.9 before, 4 frames over 50 ms against 3, the longest 92 against 89 ms; across the teleport p95 9.9 against 10.7, one frame over 100 ms in both (the
teleport's own frame: 107 against 113 ms). No new long frame comes from the sites.
Pictures: ten same-camera stills (`tools/shots/streaming-sites-stills.json`) of High Park, teleported to and waited for in the build after, against the
whole-frame build before: the Colborne Lodge, the paths, the zoo, the trail and the aerial look the same; the pixels that differ are the moving trains, the clouds
and the grass in the wind (22 to 37% by the 8-of-255 count at ground level, where the grass fills the frame, 3% in the aerial).
`tools/check-tier-shaders.mjs`: high, medium, low and phone clean. `npm test`: see the PR.
