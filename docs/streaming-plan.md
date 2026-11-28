# Streaming the city by area: the plan (28 November 2026)

Status: **plan only.** No game code changes with this document. It replaces a page that downloads and builds the whole map
before anyone can play with one that builds the area around the player first, then the rest by distance as they move, and
drops the areas they have left. The same design covers the whole City of Toronto (about 630 km²), not only today's two maps
(desktop 190.8 km², phone 76.6 km²).

Where the numbers come from: the start-up measurements in [start-up-load.md](start-up-load.md) (PRs 255 to 258), the map-scale
measurements in [map-scale-measurements.md](map-scale-measurements.md), captures on the Mac mini on 28 November (appendix A),
the shared Toronto data repo's registry (private; appendix B) and counts taken straight from the game's data files (appendix C).
Where a figure is worked out from those rather than measured, it says so.

## Summary, in plain words

- **The problem.** The page fetches about 20 MB and spends 23 s (desktop) or 37 s (phone profile) of one processor building
  every street, building, tree and prop of the whole map before the first frame. It then holds 1.2 GB of live data in a heap
  that reaches 3 to 4 GB, whose once-per-session clean-up freezes the page for four frames. Only drawing is culled by distance.
- **The idea.** Cut the city into 1 km squares ("tiles"; each is four 500 m cells, the size the game already culls, casts shadows
  and picks building detail by). Each tile has a few data files, one per kind of thing in it. The page builds the tile under the
  player and the eight around it first, then rings further out by distance, always building ahead of where the player is heading, and
  throws away tiles they have left. A small always-loaded file holds the cheap far view of the whole City: the land, the water,
  the arterial roads for the map, the tall buildings (for the skyline and their long shadows) and the landmarks.
- **What it is worth (worked out in section 3.9, to be proved by the steps in section 4).** First frame after about 9 to 10 s
  on the desktop profile and 18 to 19 s on the phone profile, against 23.1 s and 36.9 s today; first data about
  1.7 MB (1.2 MB on a phone) against 5.4 to 9 MB; live JS data about 0.6 GB sampled, 1.3 GB by the forced collection reading (0.33 and 0.7 GB on a phone) however far you travel, against 1.15 GB sampled and 2.5 to 3.0 GB by `performance.memory` today (the two disagree; section 1.1).
  The rest of the time is the part that does not depend on the map at all (compiling shaders, 5.0 s desktop and 11.9 s phone, is
  another bead: st-z1g5).
- **Fourteen steps**, smallest risk first, each with the file list, the win to expect and the paired runs that prove it
  (section 4). Two of them (the tile files and the engine changes that let a world gain and lose pieces) cannot show a speed win alone, so they carry a
  no-regression gate instead and the step after each one cashes them in; that is said where it happens.
- **What it finishes:** jf-qet (the city database by region), jf-xgi (transit and traffic after the first frame), st-1pxn
  (crossings on demand), st-wa52 (the ground and road mask ahead of time), st-9u14 (road lanes only within reach), st-yjnt (park woods data by
  distance) and the cure for jf-ulv (the heap) and the downtown stutter, which is a symptom of the 3 to 4 GB heap.
  st-wt0.22 (the go or no-go on streaming) is answered here: go.
- **Decisions for John** are in section 5.

---

## 1. Today: what is built and loaded at start-up, and what covers what

### 1.1 The page now (desktop, default page, Mac mini, fast link)

- **Bytes.** 20.7 MB over 305 requests on the desktop map: scripts 4.7 MB (brotli), data files 9.2 MB (the city database 5.36 MB, the cloud shape 2.1 MB, the massing boxes 0.88 MB, the Rosedale houses 0.57 MB), `.glb` models 5.9 MB, images 0.95 MB. The phone profile fetches 14.9 MB (13.6 MB after the early downloads), with the smaller map's 2.24 MB database.
- **Time.** Ready (the loading screen goes, the player can move) 23.1 s desktop and 36.9 s phone profile after PR 257, first frame 0.4 to 0.9 s before that. A warm start with everything cached is as long: it is the build, not the download. On the slow link (1.6 / 0.75 Mbps) the city database alone takes 52 s and the build cannot start until it is in: 105.9 s desktop, 86.3 s phone.
- **What the time is.** Of the 23.9 s in the latest cold desktop run (the heap agent's capture, 28 November), 6.0 s is fixed (shader compile and warm-up 4.8 s, the renderer and lighting, the controllers, the interface, the post effects), 2.4 s is **places** (landmarks, rail corridor, subway, the Don Valley, High Park's cover, the islands), and **15.5 s grows with the size of the map**. On the phone profile: 14.4 s fixed (compile and warm-up 12.2 s), 6.0 s places, 17.5 s area. The sums are in the table below.
- **Memory.** `performance.memory` reads **2.5 GB of JS heap at ready on the desktop map** (3.0 GB after a forced collection at the first frame; 3.1 to 4.1 GB in the earlier runs of [start-up-load.md](start-up-load.md)), **1.4 GB on `?map=detail` at the desktop tier and 1.0 GB on the phone profile**. The sampling heap profiler counts **1.15 GB live on the desktop map, 0.60 GB on the detail map and 0.54 GB on the phone profile**; the two instruments differ by a factor of 2.6 on the desktop map and the heap agent (jf-ulv) is working out why, so this plan carries both. The renderer's own estimate (`info.memory`) is 1.70 GB on the desktop map (0.77 GB of it vertex and instance buffers, 0.79 GB textures), 0.96 GB on the detail map and 0.66 GB on the phone. When V8's major collection comes (once, 15 to 55 s after ready), three or four frames of 100 to 150 ms freeze the page at the downtown street. It is the same heap that makes a bigger map impossible: the whole City frame took 6.0 to 6.4 GB and 196 s ([map-scale-measurements.md](map-scale-measurements.md)).
- **What is culled.** Only drawing: the small props by distance, the buildings by tier, the trees by level, the shadows by cascade. Everything is built and held for the whole map.

### 1.2 Every start-up builder

"Area" in the last column means the work grows with the number of buildings, trees, roads or blocks in the map, so it could be done
for a tile at a time. "Place" means it is one fixed spot (a landmark, a park) and could be built when that spot comes near.
"Fixed" means the same cost whatever the map. Times are milliseconds from the page's own `[init]` record of one cold run on the Mac
mini (desktop profile and phone profile: 412x915 at x2.625, 4x CPU throttle), main as of 28 November (after PR 257); the profile
table in [start-up-load.md](start-up-load.md) has the earlier profiled numbers.

| Builder (`[init]` phase) | What it builds | Covers | Desktop ms | Phone ms | Kind | Could it build per area? |
|---|---|---|---|---|---|---|
| module scripts, geodata decode, `city-config.js` tables (`renderer`) | decodes the database, builds the 4 m block lookup and rasters | whole frame | 1,002 | 1,530 | half fixed (scripts), half area (decode and rasters, 0.4 s) | rasters per tile (step 7) |
| shader compile, warm-up (`compile`, `warmup`) | pipelines for every material | not map | 3,590 + 1,228 | 9,757 + 2,405 | fixed | no (st-z1g5; fewer layers mean fewer materials) |
| lighting, terrain and surroundings (`lighting`, `terrain`) | sun, sky, the 60 m terrain to ±26 km and the procedural far city | the whole City already | 80 + 104 | 162 + 184 | fixed | stays: it is the far layer |
| ground, curb islands, sidewalks (`cityGrid`) | street-level ground, curb islands, sidewalks, road mask, lake | whole frame | 2,946 | 4,576 | area | yes (step 7) |
| landmarks (`landmarks`) | 23 landmarks and the waterfront, Biidaasige, Port Lands builders; their colliders | whole frame, 40 places | 821 | 2,297 | place | yes, by site (step 1) |
| buildings (`massingData`, `blocks`) | the boxes, the polygons' rows, presets, roofs, the Rosedale houses, the quadtree | whole frame | 178 + 3,240 | – + 860 | area | yes (step 6) |
| signage (`signage`) | storefront signs, school fences | whole frame | 45 | 91 | area | yes (step 8) |
| street details (`streetDetails`) | poles, park trees, tennis, rinks, holiday, High Park features | whole frame | 1,539 | 2,508 | area, partly places | yes (steps 1 and 8) |
| trees (`trees`) | the City's street trees and park trees as instanced meshes, the woods' impostors | whole frame | 950 | 1,669 | area | yes (step 5) |
| street props, signs (`streetProps`) | hydrants, bike rings, bins, benches, meters, wayfinding, bike share, public art, patios | whole frame | 399 | 752 | area | yes (step 8) |
| traffic (`traffic`) | the road network, junction rules, pedestrian routes and crossings, signal detectors | whole frame | 2,177 | 2,617 | area | yes (steps 2 and 9) |
| parked cars, road works, signals, highway (`parkedCars`, `roadworks`, `pedSignals`, `highwayTraffic`) | cars at curbs, road closures, crossing heads, motorway lanes | whole frame | 118 + 1 + 145 + 17 | 143 + 3 + 184 + 66 | area | yes (steps 8, 9) |
| streetcars, buses (`streetcarCars`, `transitBuses`) | routes matched to the road network, vehicles | whole frame | 480 + 600 | 1,218 + 577 | area | yes (step 10) |
| rail corridor, subway, pylons (`railCorridor`, `subway`, `streetcars`) | the Union rail tracks and trains, the subway and its entrances | Union and Line 2 | 560 + 163 + 13 | 769 + 253 + 36 | place | yes, by site (steps 1, 10) |
| road paint (`roadPaint`) | road markings | whole frame | 174 | 291 | area | yes (step 7) |
| Don Valley drape (`donValley`) | moves the ground onto the terrain where it is rough | the valley and High Park | 435 | 1,295 | place | yes, by site (step 1) |
| water edges, High Park cover, island gardens, dinghies | shores, understory, garden cover, boats | places | 24 + 382 + 3 + 30 | 26 + 1,302 + 10 + 72 | place | yes, by site (step 1) |
| controllers, interface, post effects (`controllers`, `ui`, `postFX`) | player entities and cameras, the HUD, the post pipeline | not map | 162 + 40 + 123 | 343 + 232 + 416 | fixed | no |
| sky occlusion (`skyOcclusion`) | the buildings' top-down height map | whole frame | 224 | – | area | yes, as a sliding window (step 4) |
| culling (`culling`) | chunks small props, cuts the shadow stand-ins, bounds, matrices | whole frame | 1,588 | 905 | area | yes (step 4: a register per tile) |
| first frame and GPU finish (`firstFrame`, `gpu`) | | | 2 + 176 | 9 + 161 | fixed | no |
| **Totals** | | | **23,921 ms ready** | **37,875 ms ready** | | |
| of which fixed / places / area | | | **6.0 / 2.4 / 15.5 s** | **14.4 / 6.0 / 17.5 s** | | |

(One cold run each, 1600x900 desktop and the phone profile, in the heap agent's capture of 28 November with the heap sampler on, so a few per cent above the
timing-only runs of [start-up-load.md](start-up-load.md); PR 257's scans are in this run. The mini was shared (production transcription was running), so these are relative figures.)

### 1.3 Every data file the start-up reads

Sizes are raw bytes of the file in the build (the scripts and JSON go out brotli-compressed; `.bin`, `.glb` and `.png` go out as they are: [start-up-load.md](start-up-load.md)). "Whole frame" means the file covers the loaded map (desktop 190.8 km² or phone 76.6 km²) and is read before the first frame; "site" means it covers one place; "not area" does not depend on the map.

| File | Size | Covers | Read by | Could it come per area? |
|---|---|---|---|---|
| `data/frames/eglinton/toronto-geodata.bin` (desktop) | 5.36 MB (gzip inside) | whole frame | every builder: roads, buildings, blocks, trees, props, poles, terrain, water mask | yes: 28 kB a km², cut by tile and layer (3.2) |
| `data/toronto-geodata.bin` (phone, detail frame) | 2.24 MB | whole frame | the same | yes; one tile set would replace both |
| `js/frames/eglinton/toronto-sidewalks.js` (`js/toronto-sidewalks.js` on the phone) | 1.80 MB (0.61 MB) | whole frame | the ground (`city-grid.js`, `sidewalk-polygons.js`) | yes, `ground` file |
| `.../toronto-traffic-data.js` | 0.83 MB (0.37 MB) | whole frame | traffic counts, signals | yes, `near` file |
| `.../toronto-transit.js`, `-subway.js`, `-subway-topology.js` | 0.53 + 0.05 + 0.09 MB | whole frame | transit, subway | yes, `near` file; the schedule table goes in `far` |
| `.../toronto-city-facilities.js`, `-parking.js`, `-parking-meters.js`, `-benches.js`, `-wayfinding.js`, `-street-furniture.js`, `-public-art.js`, `-cafeto.js`, patios, `-signal-plan.js` | 0.82 + 0.60 + 0.10 + 0.11 + 0.04 + 0.08 + 0.20 + 0.14 + 0.05 + 0.02 MB | whole frame | street details, props, patios, signals | yes, `near` file |
| `js/toronto-tennis.js`, `-rinks.js` and the Eglinton additions | 0.04 + 0.05 MB and more | whole frame (tennis and rinks are places) | `tennis.js`, `rinks.js` | yes (sites or `near`) |
| `data/toronto-massing.bin`, `-massing-heights.bin`, `-building-presets.bin` | 0.88 + 0.07 + 0.01 MB | the detail frame (35,254 buildings), also read on the desktop | `buildings.js`, `massing-cells.js`, presets, roofs | yes, `massing` file |
| `data/frames/eglinton/rosedale-houses.bin`, `rosedale-heights.bin` | 0.57 + 0.004 MB | Rosedale only | `rosedale-houses.js` | yes (the `massing` file of its tiles) |
| `js/toronto-landmarks.js` | 2.23 MB (raw script; triangles in base64) | 23 landmarks | `landmarks.js` | yes, a site per landmark |
| `js/high-park-*-data.js`, `js/don-valley-data.js`, `js/toronto-island-woods-data.js`, the waterfront and Biidaasige data scripts (about 20 files) | about 2.5 MB | places | the sites' builders | yes: sites |
| `assets/shape.bin`, `shape_detail.bin` (the cloud shape) | 2.10 MB | not area | clouds | no |
| `assets/trees/*.glb` (4 species files), `assets/props`, `assets/landmarks` and the other `.glb` models | 5.9 MB in the start-up downloads | not area | trees, props, landmarks | no (shared); a model not needed by a ring need not wait |
| Scripts (three.js from jsDelivr, the game's modules) | 4.7 MB brotli | not area | everything | no (but the fork loads fewer) |
| `index.html`/images, fonts | 0.95 MB images | not area | | no |
| Live: `/live/vehicles`, address shards (`assets/geocoder/addresses`, 13 MB on the site, one 50 kB file a street) | per request | whole City | transit, search | already by region |

### 1.4 What one area costs (measured and worked out)

**What lives in the heap, by who made it** (the sampling heap profiler's live bytes at ready, the heap agent's capture on 28 November, `tools/heapprofile-summary.mjs`):

| Owner | Desktop (190.8 km²) | Phone profile (76.6 km²) | Kind |
|---|---|---|---|
| three.js (nodes, materials, objects, `three.tsl.js`, `three.core.js`, `three.webgpu.js`) | 311 MB | 240 MB | fixed |
| `city-config.js` (block lookup, bands, roads index, water raster) | 88 MB | 36 MB | area |
| `buildings.js`, `building-draw.js`, `massing-data.js`, `rosedale-houses.js`, `building-presets.js` | 192 MB | 12 MB (no polygon drawing on the phone) | area |
| `geodata-loader.js` (the decoded database) | 56 MB | 20 MB | area |
| `road-network.js`, `pedestrian-routes.js`, `traffic.js` | 81 MB | 26 MB | area |
| `controllers.js`, `world-collision.js` (colliders) | 52 MB | 24 MB | area |
| `street-details.js`, `mapped-poles.js`, `parked-cars.js`, `sidewalk-polygons.js`, `water-edges.js`, `park-cover.js`, `front-yards.js` | 107 MB | 42 MB | area / place |
| `streetcars.js` | 24 MB | 14 MB | area |
| native (maps, sets, typed arrays) | 156 MB | 75 MB | mostly area |
| other modules (each under 8 MB) | 81 MB | 45 MB | mixed |
| **Live total** | **1,148 MB** | **534 MB** | fixed 0.31 to 0.35 GB desktop and 0.24 GB phone, the rest (about 0.75 GB desktop, 0.3 GB phone) area |

That is **about 3.7 to 3.9 MB of live JS a km²** on the sampling profiler's count (the forced-collection reading, 3.0 GB at the first frame on the desktop map against 1.19 GB on the detail map, would be about 16 MB a km²; which is right is jf-ulv's question; step 4 measures a real tile on both instruments).

The renderer's own estimate (`info.memory`, 28 November, the street at the start) separates what is the map's from what is not: textures are 0.79 GB on the desktop map, 0.68 GB on the detail map and 0.42 GB on the phone (the fixed part: shadow maps, the sky, post targets, atlases), and vertex and instance buffers are 0.77 GB, 0.20 GB and 0.18 GB. **The map's part is the buffers: 0.57 GB more on the desktop map than on the detail map for 114 km² more, about 5 MiB a km²** (the desktop map also draws the polygon buildings and presets, which the detail map at the same tier does not: part of that difference is what is drawn, not the area).

The same two desktop-tier runs, side by side, are the best measured check of how much of the time scales with the map: the detail map is ready at **13.3 s** and the desktop map at **23.8 s** (first frame 13.1 and 23.5 s), a difference of 10.5 s for 114.2 km², **92 ms a km²**, against the 80 ms a km² worked out below from the phases (the places not in the detail frame make up the rest).

**What one 1 km² tile would cost** (worked out: each phase's time and each owner's heap divided by the map's area, then scaled by how much more or less of the layer that phase works on the sample place has than the frame average, counted in appendix C; the build time is the main-thread time of the builders, at the desktop and the phone profile, and is the sum of the
phases that become per-tile work, not a measured per-tile build, which step 4's spike will measure):

| 1 km² at | Buildings (boxes) | Trees | Roads | Build time, desktop | Build time, phone profile | Live JS | Files (all layers) |
|---|---|---|---|---|---|---|---|
| Frame average | 737 | 944 | 107 | 80 ms | 225 ms | 3.9 MB | 46 kB |
| **Downtown** (King and Bay) | 807 | 693 | 280 | **190 ms** | **630 ms** | **about 9 MB** | 60 to 100 kB |
| **High Park** (the park) | 27 | 400 | 17 | **11 ms** | **35 ms** | **about 0.5 MB** | 3 to 10 kB |
| **Rosedale** | 740 | 2,036 | 108 | **75 ms** | **206 ms** | **about 3.5 MB** | 45 to 60 kB |

The live-JS column is on the sampling profiler's count; on the forced-collection reading it is about four times that.

A tile at the lower levels is less: the far boxes and ground colour (F) about 0.8 MB of heap, the mid level (M) about 2.5 MB, the data alone (D) about 0.1 MB; the near level adds the
colliders, props, network and transit (about 1.6 MB of the 3.9 MB average, from the owners above).

---

## 2. What needs the whole city, and how each would work with streaming

Streaming is possible only if nothing at start-up has to see the whole map. These are the places that do today, and what replaces
each. **The far layer** is the small file that is always loaded for the whole City (section 3.2); each row says what it holds
for that row.

| What | Why it needs the whole map today | With streaming | What the far layer holds for it |
|---|---|---|---|
| **Minimap (radar) and the full atlas** (`js/city-map.js`) | Draws every block, road, park, stream, district and landmark of `GEO` into canvases once. The atlas shows the whole frame. | The radar draws from the tiles in memory (it only shows a few hundred metres). The atlas draws the far layer's map for the whole City and, once zoomed to a few kilometres, draws the street detail of whichever tiles are loaded, asking for the ground files of the tiles in view as "data only" tiles (decoded, no meshes: about 10 kB each, section 3.7). | The **map layer**: motorways, trunk, primary and secondary roads (simplified to 15 m), parks, woods and water (simplified to 25 m), rail, subway lines, the 158 neighbourhood outlines and the district and landmark labels. Measured on the Eglinton data: 47 kB gzip for the roads, 117 kB for the green and water, 50 kB for the district outlines; scaled by area the City is about 0.7 MB gzip, fewer after quantizing. |
| **Teleports, place search, saved position, links** (`TELEPORT_LOCATIONS`, `#place=`, `#search=`, `#ride=`, `toronto-player-state`) | Every target lies inside the one loaded map; the start-up builds the spawn area last, with everything else. | A target is a point. The page asks the streaming scheduler "make this point ready" (3.8): it fetches and builds the tile there and its eight neighbours first, in the order ground, colliders, roads, buildings, trees, props, and moves the player only when the ground and colliders are in. The first build of the page does the same for a saved position or a link, so a page opened at Scarborough builds Scarborough first and never builds downtown. | Names and positions of the 23 landmarks, the 158 neighbourhoods, the City's address shards (already 256 files fetched per street, `assets/geocoder/addresses`, city-wide today) and the intersection catalogue. "Outside the map" results in address search stop existing. |
| **The road graph for routes** (`navigation.js` A* over `GEO.roadGraph`) | One graph for the whole frame (22,750 nodes, 15,114 links on the desktop map). | Local lanes come per tile. A route across the City runs over a **routing layer**, a compact whole-City graph without road shapes (nodes, links, class, one-way flags, turn costs: about 58,000 links, an estimate by area from the Eglinton frame's 15,114 links and 189 kB packed, so about 0.7 MB packed, fetched when the guide opens, not at start-up). The route's detailed tiles are fetched along the route as the guide shows it (pinned while a route is active, ST-4 of the adoption spec). | Nothing; the routing layer is its own file, not part of the always-loaded layer. |
| **Traffic: cars on lanes** (`traffic.js`, `road-network.js`) | `createTrafficSystem` builds lanes, junction rules, signal detectors and pedestrian routes for the whole frame in one 2.1 s call, holding about 41 MB on the Eglinton map (st-9u14). | The 200 cars and 340 walkers are already "fixed-size local populations" that replenish round the player (header of `traffic.js`); only the network is whole-frame. Each tile builds its own lanes (`network` layer). Lanes cross tile edges at junction nodes with global ids (`GEO_IDS`), so a car follows a lane into the next tile as soon as that tile's network is in. A car whose next lane is not built yet is removed where nobody can see it, as cars far from the player are replaced today. Spawns choose only lanes of built tiles. | Nothing. |
| **Pedestrians and crossings** (`pedestrian-routes.js`, `pedestrian-signals.js`) | Every crossing's sidewalk line is worked out at start-up (`acrossMid`, 0.8 s desktop, 1.0 s phone) because the signal heads ask for every crossing's tracks (st-1pxn). | Per tile, on demand: a crossing's lines exist when its tile's network is built, and the signal heads belong to the tile. A walker that reaches an unbuilt tile turns round (or is replaced, as above). | Nothing. |
| **Transit vehicles, timetable mode** (`streetcars.js`, `transit-buses.js`, `rail-corridor.js`, `subway.js`) | Every route is matched against the road network at start-up (streetcars 0.5 s, buses 0.55 s), and every vehicle exists all the time. | A vehicle's place is a function of the clock (the timetable), so it need not exist anywhere it is not seen. The `transit` layer of each tile holds the route pieces inside it already matched to its roads (done by the data script, not at runtime) and its stops. A vehicle is made when a tile it is passing through is resident and removed when the tile goes. A small always-loaded **schedule table** (route, pattern, headway by hour: 0.2 to 0.6 MB, City 206 routes and 641 patterns, from the map-scale measurements) gives how many vehicles a route has at this hour. | The schedule table is in the far layer file; the route pieces are in tiles. The subway's long underground stretches have no meshes except at stations and portals. |
| **Live vehicles** (`transit-live.js`, the Worker's `/live/vehicles`) | The Worker returns every TTC vehicle in the City every 20 s; the client keeps them all. | The client keeps the records (a few hundred kB) but makes a vehicle only where a resident tile holds its route piece; outside, nothing is drawn or simulated. The poll is unchanged. | Nothing. |
| **Riding a streetcar or the subway** (`streetcar-ride.js`, `subway-ride.js`) | The rider stays inside the loaded map; the route is all built. | The rider's tile and a corridor ahead (the next 3 km of the route, a few seconds of ride at vehicle speed, more at the end of a line) are pinned and prefetched (3.8), like the route preview of the guide. | Route lines of all routes (in the map layer). |
| **Other players** (`multiplayer.js`, the rooms Worker) | Everyone is inside the same frame. The Worker holds positions only (I found no bounds check in `rooms/*.js`). | A ghost over an unbuilt tile is drawn on the far terrain's height (`terrainHeightAt` is always available), with its name tag; nothing collides with ghosts anyway. When the tile arrives the ghost is simply placed on the real ground. Rooms need no change. | The far terrain. |
| **Collisions** (`world-collision.js`, `controllers.js`) | One flat array of every collider in the frame (about 150,000, hundreds of thousands on a bigger map) handed to the controllers, with a spatial hash and a 64 m grid built once. | A **collider set** with add and remove per tile and a grid per tile (section 3.5). Ground modes (walk, ride a bicycle, drive) may only be where their tile's ground and colliders are ready (ST-5); the player is held at the edge of the ready region as at a wall that is never closer than 1 km at normal speed, which is more than 15 s of the fastest car (64 m/s). The helicopter may fly over unbuilt tiles above the tallest building of the tile (the far layer knows it) and cannot descend below that until the tile is ready. | The tallest building's height per tile (a byte each), for the helicopter's floor. |
| **Sky occlusion and ground shading** (`sky-occlusion.js`: one top-down height map of every building, read by the materials' ambient-occlusion node) | Built once from all colliders over `CITY_BOUNDS`. | A fixed-size window of height texels centred on the player, with each tile's buildings drawn into it when the tile arrives (a cheap pass) and the window scrolled by whole cells. | Tall buildings' heights outside the window so the sky is dark enough at the edge. |
| **Sun shadows** (`lighting.js` two cascades, far plane 300 m at street level, up to 720 m from the air; `scene-culling.js` shadow stand-ins in 500 m cells) | Only what is built can cast: a building beyond the built area casts nothing, and a tower casts no shadow farther than the cascade reaches. | A ring of cheap shadow casters, section 3.10: the City's tall buildings (3,982 parts of 40 m or more, 195 of 100 m or more) as simple prisms from the far layer, in the shadow cascades only, taking over from the tile's own caster when its tile is resident. | **The tall layer**: footprint (as a simplified ring), base and top for every part of 40 m or more (a 40 m building at 5 degrees of sun still throws 460 m; lower ones are left to the tile). About 4,000 rows; roughly 100 to 150 kB. |
| **Far views: the skyline from the CN Tower or a plane height, from the lake** (the massing far tier boxes, tree impostors, `surroundings.js`) | The far boxes and trees exist for the whole frame; beyond the frame there is only the terrain and `surroundings.js` (a procedural Toronto: roads grid, houses, high-rise clusters, on the 60 m and 240 m terrain out to 26 km). | Inside the ring: the tiles at the "far" level (building boxes and ground colour only, section 3.3). Beyond it: the far layer's silhouettes: every part of 25 m or more (8,550) as a box in 4 km cells (frustum culled, one draw per cell), the procedural city between them, the terrain under them. At altitude the near rings shrink (3.8) so a flight to 380 m asks for fewer detailed tiles, not more. | The **silhouettes** (parts of 25 m or more; the tall layer's rows plus the 25 to 40 m ones, about 0.2 MB), the 60 m terrain (205 kB packed, already `GEO.terrain`, covers ±26 km, so the whole City and its surroundings), the surroundings data (185 kB, already loaded), the lake outline. |
| **Landmarks** (`toronto-landmarks.js` 2.2 MB of triangles, `landmarks.js` 0.9 s desktop and 2.9 s phone, the waterfront builders, Biidaasige Park, Port Lands, High Park features) | Built at start for the whole map, whether in view or not. | A **site** is a fixed place with a bound, its data file and its builder; it is built when its bound comes within its radius (the CN Tower's, because it is seen from everywhere, is a plain mesh in the far layer and its detailed build comes when its tile does). | The CN Tower's far mesh, the 23 landmarks' positions and bounds. |
| **Water and ground** (`GEO.waterMask`: 4 m cells over the frame; `LOOKUP` block id per 4 m cell, 24 MB on the desktop map, 115 MB on the whole City; `cityGrid`) | One dense raster per frame, one ground mesh set. | Per-tile rasters (a tile is 250 x 250 cells at 4 m: run-length coded about 1 to 3 kB for the water mask; the block lookup is made from the tile's blocks when it arrives) kept in a sliding window texture for the shaders that read them, and per-tile ground meshes. `blockAt` and `waterAt` outside the resident tiles answer from the far layer's coarse land and water. | The coarse land and water (a 60 m mask, a few tens of kB) and the lake outline. |
| **The ground beyond the built tiles** | The terrain with `surroundings.js` draws the unbuilt city in the same look as today's far city. | Unchanged. A tile that arrives replaces the terrain's procedural look with the real street-level ground through the same screen-door dither the trees and buildings use (3.6), so there is no pop. | The 60 m and 240 m terrain and the surroundings' land use. |
| **World walls** (`CITY_BOUNDS` is read in 146 places: the walls players cannot pass, `blockAt`, `nearestRoads`, the quadtree) | The map's edge is the world's edge. | Two things replace it: the **world box** (the City plus a margin: the walls) and the **resident set** (the tiles whose ground is in). Each of the 146 uses is one or the other; the steps in section 4 convert them layer by layer. | The world box. |
| **Audio and district names** (`districtAt`, `getLocationLabel`) | Read the district list of the frame. | Read the far layer's neighbourhood outlines. | The neighbourhood polygons. |
| **Tests, capture and timing tools** (`npm test` reads `GEO` directly; `tools/capture.mjs` and `tools/load-timing.mjs` wait for `__CITY_APP.ready`) | Ready means everything is built. | A `?stream=all` mode loads and builds every tile of the old frame (the old behaviour, used for parity pictures, tests and shot lists), and `__CITY_APP.streaming.settled()` resolves when no tile is queued or building, which the tools wait for after a teleport. | Nothing. |

---

## 3. The design

### 3.1 Area size and shape

**A tile is a 1 km square of the game's own frame** (x grid east, z grid south, turned 16.6 degrees from true north, the frame
every module already uses), identified by `(ix, iz) = (floor(x / 1000), floor(z / 1000))`. Four 500 m cells make a tile.

Why this fits what exists:

| Existing grid | Size | What the tile does with it |
|---|---|---|
| Massing blocks (`massing-cells.js` `BLOCK`) | 1,000 m | one tile is one block; its four 500 m `SUB` cells are the tile's four cells |
| Massing tier cells, shadow stand-ins (`PROXY_CELL`), drawn roofs (`ROOF_CELL`) | 500 m | the cell is the unit the tile builds, culls and casts by |
| Static batch cells (`STATIC_CELL`) | 1,000 m | one tile |
| Front-yard sub-cells (`front-yards.js`) | 125 m | stay a build-in-slices unit inside a cell |
| Lidar tree cells (`data/frames/eglinton/lidar-trees`) | 1,200 m | re-cut to 1,000 m (a data change only) |
| The shared data repo's cells (`buildings/4`, `trees/2`, `shoreline/2`) | 500 m, aligned to north (EPSG:2958), not to the game's turned frame | re-cut by the data script into game-frame tiles; an element goes to the tile of its centre |

Why not smaller or bigger: 500 m tiles would be 2,600 or more per layer for the City (about 50 kB downtown becomes 12 kB, so each
request carries little and the request count is high); 2 km tiles would be 150 to 250 kB downtown and a build of about 4 times as long
as one tile, which at a fixed per-frame budget (3.5) is a longer build and a bigger memory step when it lands. 1 km is also about
what one frame of the fastest vehicle (the car, 64 m/s) crosses in 16 s, so the next ring can always be asked for early enough (3.8).
A square tile keeps the street grid downtown lined up with the tile edges. The City has 702 tiles with a building in them (the
whole box that holds it is 922 tiles); today's desktop map is 168 of them and the phone's 57.

**Levels.** A tile is at one of four levels, each a superset of the one before:

| Level | What is built | Typical cost of a tile |
|---|---|---|
| **D** (data) | the `ground` file decoded; no meshes. Feeds the atlas, search, the guide, `blockAt`. | about 10 kB of files, about 0.1 MB of heap of heap |
| **F** (far) | building boxes in their far tier, ground colour and water, tall-building shadow stand-ins | about 0.8 MB of heap |
| **M** (mid) | F plus the polygon buildings' mid tier, trees as mid meshes or impostors, road paint | about 2.5 MB of heap |
| **N** (near) | M plus the near tier, street details and props, colliders, the road and pedestrian network, transit pieces, parked cars, patios, sites | about 4 MB of heap (9 MB downtown, 0.5 MB in High Park) |

**Radii.** A tile is at level L while any part of it is within the radius R(L) of the player, with 250 m of hysteresis before
it is dropped. The radii follow the draw distances already in `js/quality.js`: the near tier of buildings within 250 m and the mid tier within 1,200 m (`massingLimits`); trees full within 55 m, mid within
320 m, impostors and cards to 3 km in the parks (`treeNear`, `treeMid`, `treeFar`); small props culled between 300 m and 2 km (`CULL_MIN`, `CULL_MAX`); fog (exponential, density 0.00018 to 0.00032) hides almost everything at 6 to 8 km.

| Level | Desktop | Mid tiers (`quality=medium`) | Phone (`quality=low`) | Tiles resident, flat ground |
|---|---|---|---|---|
| N | 1,000 m | 900 m | 700 m | 4 to 9 / 4 to 9 / 1 to 4 |
| M | 2,500 m | 2,000 m | 1,600 m | about 30 to 49 / 21 to 36 / 12 to 20 |
| F | 6,000 m | 4,500 m | 3,500 m | about 113 to 150 / 64 to 90 / 38 to 50 |
| D | 8,000 m, capped by bytes (below) | 6,000 m | 4,000 m | up to about 200 / 110 / 50 |

Each radius guarantees at least that much finished city in every direction: at the middle of a tile the desktop has the tile and its 8
neighbours at N (at least 1 km each way); at a corner, the 4 tiles that meet there at N (still 1 km).

**Altitude.** The helicopter flies up to 380 m. N and M do not grow with altitude (a view straight down needs the ground below,
which is N). F stays at 6 km; beyond it the far layer's silhouettes (3.2) and the terrain draw the City to the fog. The far
layer is what is seen from the CN Tower's top or a plane.

### 3.2 What is in the files, and how it is cut

**One build-time script** (a new `tools/build-tiles.mjs`, run on a developer's machine and in the site build) turns the existing builders'
outputs and the shared data repo's City-wide datasets into tile files. It does not run in the page. Everything the page makes
at start-up from raw data today stays a function of the same data; the difference is that the script has cut it per tile.

**Ownership.** Every element belongs to exactly one tile, the tile of its centre (a building, a tree, a pole, a curb island, a block), or
of its first point (a road piece after the script has cut roads at tile edges with one node of overlap). Features that spread over many tiles (a park, a lake, a ravine, a road) are cut at the
tile edges by the script, so each tile file holds only its own piece, with a flag at each cut edge so no outline is drawn there.
Durable ids (`GEO_IDS`, [geodata-ids.md](geodata-ids.md)) give every junction, road and building the same name in every tile it touches, so the
network joins at tile edges without guessing. Shared-wall facts for buildings (`sharedSides`, `sharedEdges` in `buildings/4`) are worked out by the script
before the cut, so a party wall between two tiles needs no neighbour at run time.

**The files** (names carry the content hash, as `data/toronto-geodata.bin` does now, so every file can be cached for a year):

| File | What it holds | Needed from level | Packed size per km², desktop data (worked out from the current city database, appendix C) | Per tile, downtown / typical | City total (702 tiles with data) |
|---|---|---|---|---|---|
| `index` (one) | build id, schema, frame, per tile: which files exist, their size and hash, the tallest building, the lowest and highest ground | always | 25 kB for the whole City | | 25 kB |
| `far` (one) | the 60 m terrain, the surroundings' land use, the coarse land and water mask and lake outline, the silhouettes (parts of 25 m or more: 8,550) and the tall layer flag (4,000 of 40 m or more), the 158 neighbourhood outlines, the 23 landmarks' positions and the CN Tower's far mesh, the schedule table | always | n/a | | about 0.6 to 0.7 MB (205 kB terrain, 185 kB surroundings data, about 200 kB silhouettes) |
| `map` (one, on demand) | arterials, parks, woods, water, rail, subway, district labels, for the atlas and the guide | when the atlas or guide opens | n/a | | about 0.7 MB gzip |
| `routing` (one, on demand) | the City-wide road graph without shapes | when a route is asked for | n/a | | about 0.7 MB |
| `ground` (per tile) | curb islands and blocks, parks and woods polygons, streams, decks and bridges, road lines (for paint and for the ground), sidewalks (the City's polygons), the water mask rows, the ground heights where the 60 m terrain is not enough (ravines, High Park, the Don Valley: a 10 m grid), rail beds | D | 10 kB | 15 to 30 kB / 10 kB | about 7 MB |
| `buildings` (per tile) | the building rows (boxes: position, size, turn, height, roof, kind, the durable id, shared-wall flags) | F | 9 kB | 15 to 25 kB / 9 kB | about 6 MB |
| `massing` (per tile) | the polygons' rings, heights, the prototype preset and drawing facts, the Rosedale lidar roofs and houses where they exist | M (near tier at N) | 11 kB | 20 to 40 kB / 11 kB | about 8.3 MB (measured raw on the City frame: `map-scale-measurements.md`), fewer packed |
| `trees` (per tile) | the City's street trees (position, model, trunk), the woods trees, the lidar-only trees | M | 6 kB street trees (10 kB with the lidar-only trees) | 8 to 20 kB / 6 kB | about 4 to 10 MB |
| `near` (per tile) | poles and props (hydrants, bike rings, shelters, bins, post boxes, park signs), signals, parked car sites, benches and meters, public art, patios, storefronts; the road network (links, lanes, signal plan, crossings), the transit route pieces, stops, rail | N | 10 kB | 20 to 40 kB / 8 kB | about 7 MB |
| `site/<name>` (per place) | the landmark meshes (2.2 MB now as one script), the waterfront, Biidaasige Park, Port Lands, High Park features, woods, Don Valley, the islands | when the site's bound enters its radius (N) | n/a | | about 4 MB raw today |

A tile is 5 files at most, all optional: a tile with no buildings has no `buildings` file, a tile in the lake has only `ground`, and the
index says which exist, so a layer can be absent for an area and nothing else notices (requirement c of the proposed-buildings tool). **The City in total is about 30 MB of tile
files, against 17 to 21 MB of data today for 190.8 km²; the first area asks for 1.7 MB (1.2 MB on a phone) of it.** The Workers static asset limit is 20,000 files on the free plan and 100,000 on the paid one (Cloudflare's published limits); this is about 3,600
files for the City, plus today's 834.

**Packing.** The same container as `data/toronto-geodata.bin` (`js/geodata-loader.js`: columns of integers by byte plane with prediction), one
container per file, decoded in a worker. A tile file is far smaller than the whole database, so its header is small too.

**The data script's own cost.** The whole-City geodata build today (`tools/frames/build-frame.mjs`) took 2,379 s and 8.9 GB on one thread
(`map-scale-measurements.md`) because its 1 m block raster is dense over the whole frame (922 million cells). The tile script
works in windows of 6 x 6 km with a 250 m margin (about 36 million cells at 1 m: under 0.5 GB), runs windows in parallel, and keeps the owned elements. From the
detail frame's 151 s for 76.6 km² that is about 2 s a km² (30 minutes for the City on one thread, a few minutes on all cores); the shared registry's
`buildings/4`, `trees/2` and `shoreline/2` build the whole City in 16 s and a few minutes.

**Versioning.** The index names the build id, the schema of each file kind, and the hash of every file; a tile from another build is
refused before it is mounted (ST-1 of the adoption spec), and a page that has been open across a deploy keeps asking for its own
build's files, which stay on the site (the old index is served by its hash) until they expire.

### 3.3 Outside today's maps: how the whole City gets its data

The brief for the proposed-buildings tool needs buildings, roads, ground, trees, terrain and water for the City (640 km²), plainer than downtown is acceptable. I checked
the shared data repo's registry first (appendix B). What each layer is made from outside the Eglinton frame:

| Layer | Source for the whole City | In the registry? | Looks like (outside the desktop map) |
|---|---|---|---|
| Buildings, boxes and polygons, with the City's massing ids | City 3D Massing 2025, through `buildings/4` (428,184 records, 428,600 parts, 2,595 cells, built 15 November) | **yes, whole City** | polygons with the City's heights; roofs as the massing gives (box roofs and the roof planner), no Rosedale-style lidar roofs; house presets only where the preset data is cut (`building-prototypes/1`, the whole City) |
| Trees | `trees/2`: 688,335 City street trees and 1,612,785 lidar-only trees (2.3 million) | **yes, whole City** | the City's street trees plus the lidar crowns, in the same model families |
| Water and shore | `shoreline/2` (water bodies, the shore classed beach, wetland, hard, bank, unknown) | **yes, whole City** | the lake outline, rivers and ponds; the shore class `unknown` is 23% of the City shore |
| Roads, junctions, one-ways, signals | OpenStreetMap Ontario extract (a Geofabrik download, cached on the build machine), and the City's centreline | **sources yes, no ready Slop-format tiles**: the City frame was built once for the map-scale test (104,807 road ways, 16.7 MB) and is not kept; the tile script rebuilds it in windows | OSM roads with lanes from their tags; the City's edge-of-roadway and sidewalk polygons where the City has them (27% of curb islands in the box have none, 7% on today's map: those get the fixed 4.6 m band) |
| Sidewalks, curb lines | `toronto-sidewalks` (Topographic Mapping), `toronto-edge-of-roadway` | **source yes** | as today's, where the City has mapped them |
| Ground heights | the 60 m terrain already in `GEO.terrain` (±26 km, covers the City); for ravines and hills a 10 m grid from the 2023 lidar DTM (`ontario-lidar-dsm-dtm`, City-wide, cached: 687 MB) cut per tile only where the 60 m grid errs by more than 0.5 m | **source yes**; the DTM tiles another project cut in the shared repo are not used (the tile script cuts its own from the lidar) | smooth 60 m ground in the flat suburbs; real ravines where the DTM says so |
| Street furniture, poles, hydrants, bike rings, bins | City open data layers (poles, hydrants, bicycle parking, litter, shelters), City-wide | sources yes | present wherever the City published them |
| Transit | TTC GTFS (206 routes, 641 patterns, 8,990 stops City-wide in the City frame build), Metrolinx and `train-runs/1` (GO and UP trips for the City) | yes | routes as drawn on the road network; streetcars and buses; no subway interiors outside the detail frame |
| What is not built outside the desktop map | parked cars (need a downtown parking-permit rule), CaféTO patios, the storefront signs, public art markers, heritage, tennis and rinks, High Park and Island special sites, the Rosedale lidar houses and roofs | | absent there; present where they exist today (they are sites or optional layers) |

So the City-wide data is already in the registry for buildings, trees and water; roads, sidewalks and ground need the tile script to run Slop's own road and
curb tools in windows. That is a data job (track D in section 4), not a research one.

### 3.4 The order things are built in

The scheduler holds one priority queue of (tile, layer, level) jobs. Priority is lower-is-first:

1. **Pinned** jobs (the tile under the player or camera, a teleport's destination, the corridor ahead of a ride).
2. **Level, then distance**: every N job before any M job, M before F, F before D, and inside a level nearest first.
3. Within one tile, the layer order the player needs: `ground`, colliders from `near`, `buildings` (boxes), `massing`, the
   road network, `trees`, props, sites.
4. **Toward the heading.** Distance is measured from the player's position pushed forward along their velocity (the player's
   position plus 2 seconds of travel, capped at 250 m), and a tile in the 90 degree cone ahead has its distance cut by 25%. A player
   standing still gets plain distance.

On the first page load the scheduler is given the same inputs as a teleport: the spawn point (a saved position, `#place=`, `#search=`, a `?proposal=` link
or the default start at Sugar Beach) and the viewing direction. It builds the tile there and its eight neighbours, and **the loading screen goes when the spawn tile's `ground`, colliders and
buildings are in and the shaders have compiled** (3.9). Everything else arrives in the first seconds of play, nearest first.

### 3.5 How a tile is built without a hitch

The page already holds the pieces; the design follows them.

- **Data is decoded off the main thread.** A pool of two workers (the cap in ST-2 of the adoption spec: 3 fetches, 2 worker builds) decodes a file and,
  where a builder is pure (it turns data into arrays), builds the arrays there: this is how `massing-worker.js` builds cell meshes now.
  Results come back as transferable typed arrays, with a byte limit on how many are queued.
- **The main thread's share is a time budget, not a job.** Each frame the scheduler runs build steps (generators that yield between
  units of work; `footprintCollidersSteps` and the front yards' "one sub-cell a frame" are the precedents) until it has used **4 ms on desktop, 3 ms on mid tiers, 2 ms on phones**, and never starts a unit it knows is longer than 1.5 ms. One new
  generator unit is a block, a sub-cell, or at most 500 elements. Nothing waits on a promise as if it were a yield (the awaited-settled-promise trap in the
  threejs-lod-culling-perf notes: it does not give the frame back). While the loading screen or a teleport veil is up the budget rises to 12 ms.
- **Uploads are capped**: at most 1.5 MiB of new geometry per frame and one tile attachment per frame (ST-2), and any file that would exceed that is split
  by the script into several chunks rather than uploaded as one.
- **No new draw objects after boot.** The measured trap (threejs-lod-culling-perf: in three r187 each new instanced mesh builds node state from scratch in every
  pass, about 6 ms) means a tile cannot make meshes. Each layer and material has a fixed ring of **slots** made, filled once and warmed (drawn once with
  `count = 0`) behind the loading screen, as `massing-cells.js` already keeps one mesh per facade material per tier per block; a tile fills the slot its `(ix mod n, iz mod n)` maps to (n = 7 for N and M, 13
  for F), by writing vertex and index ranges and setting the slot's position, then computing its matrices once and joining the culling and shadow registers (ST-3; today
  `main.js` freezes every root's matrix update after boot). Each slot's capacity is known from the index (the data script sets it from the largest tile mapping to
  the slot, with a margin), so a refill never reallocates. Whether a refill is as free as this claims is the first thing the step 4 spike measures (6 ms
  per new mesh against nothing per refill).
- **Colliders.** The collision set takes a tile's colliders in one call and has them in its per-tile grid (the 64 m grid of `WorldCollision.colliderGrid`) before the tile counts as ready for ground play.
- **Culling and shadows.** `scene-culling.js` today runs once over named roots; its `setupSceneCulling` becomes a per-tile register and unregister (the chunking, the
  shadow stand-ins in 500 m cells, the bounds read straight from the arrays) and does the same work, a cell at a time.
- **Warm before reveal.** A tile is built hidden, drawn once through the real passes at the end of a frame's budget (the shader programs are already compiled: slots reuse
  them), and shown on a later frame that builds nothing. Revealed tiles that replace the procedural ground fade in through the screen-door dither (the same threshold and
  opposite roles, one level drawing each pixel), so nothing pops.
- **One RNG per tile.** What the page invents at start-up (park and yard trees in `street-details.js`, the parked cars' fill, patio layouts) is drawn from one global random stream today. A
  tile built in any order needs its own stream (seeded by the tile and the feature). The look of invented trees therefore changes a little (section 5, question 4); what the City published does not.

### 3.6 Unloading and memory

- **Hysteresis**: a tile drops one level when it is 250 m beyond its level's radius for more than 5 s; a tile that comes back within that time costs nothing.
- **Order of release**: farther levels first, then least recently inside radius; the tiles pinned (the player's, a ride's corridor, a teleport's destination, an active route) never go.
- **What release does**: removes the tile's colliders from the set and its grid; unregisters its culling cells and shadow stand-ins; marks its slots free (nothing is
  reallocated); drops its decoded arrays (kept only for D) and its network pieces; clears per-tile caches (nodes, materials keyed on tile content). A tile that has to come back is rebuilt from its files (cached by the browser), never from released arrays (ST-3).
- **Byte ceilings** (ST-6): the resident set has a byte ceiling per device tier, taken from the measurements of the step 4 pilot, and a count of D tiles that follows from it. Targets from today's measurements: live JS 0.8 GB (sampling profiler; 1.6 GB by forced collection) on desktop, 0.42 GB (0.85 GB) on the phone profile, with at most about 200 D tiles (desktop) and 50 (phone); the renderer's estimate must stay within 1.3 GB on desktop and 0.6 GB on the phone.
- **Leaks are checked by test, not hoped for**: a soak that walks or flies a long loop (a flight over 40 km, a drive over 20 km) and teleports 100 times, recording the JS heap after a forced collection and the renderer's resource counts every 10 s; the heap after
  each cycle must return to within 5% of the first cycle's. Known hazards from the notes: in three r187 a RenderObject is disposed only with its material, so shared materials' listeners keep removed meshes alive; slots avoid this (meshes are never removed) but
  per-tile geometry in the ground's special pieces must be released explicitly.

### 3.7 Phones

Phones use the same tiles with smaller radii (3.1), the 2 ms build budget, a lower D cap and the phone tier's quality (`quality=low`). What changes in what they download:
no `massing` file beyond the near tier (their 0.5 `massingLimits` multiple), `trees` only within M, no polygon mid tier. Targets (measured numbers for today are in appendix A; a real phone check
is an open item, section 5, question 7): first frame in 18 to 19 s on the phone profile (12.2 s of it the shader compile and warm-up), 1.2 MB of data, 0.30 GB of live JS at the first frame (0.6 GB on the forced-collection reading) and no more than 0.42 GB (0.85 GB) after any amount of travel; the renderer estimate 0.5 GB; a downtown tile takes 630 ms of main-thread work at that profile, 5.3 s of elapsed time at 2 ms a frame.

### 3.8 When the player teleports or moves fast

| Case | What happens |
|---|---|
| **Teleport** (map click, place search, link, `T` locations, the guide's "go here", a saved position on opening the page) | The page resolves a point, then asks the scheduler to make it ready (ST-5). Everything not under the destination is deprioritized; the destination tile and its 8 neighbours go first (a pinned job set). The player stays where they are, with the old area still resident, until the destination's `ground`, colliders and `buildings` are in and a short veil can fade in; then they are moved (the clear-arrival search runs when the roads and colliders exist) and the veil goes. The budget is 12 ms a frame behind the veil. A request that is superseded by another teleport is cancelled; an arrival cannot run late. A failed fetch shows a retry and cancel and keeps the player where they are. Expected time to arrive at a point is 1 to 2 s on desktop and 2 to 4 s on the phone profile on a fast link (the destination tile at N, its neighbours at M, at 12 ms a frame behind the veil: worked out from 1.4); on the slow link (1.6 Mbps) the bytes of the 3x3 dominate: about 350 kB to 1 MB, 2 to 5 s. |
| **Walking, cycling** (3 to 19 m/s) | A walker needs a new tile about every 5 minutes, a cyclist at 19 m/s about every minute; the ring is at least 1 km deep, so the next tile is built long before it is reached. Nothing noticeable. |
| **Driving** (up to 64 m/s: the car "runs out of power near 230 km/h") | The velocity term of the priority (3.4) reaches 128 m ahead and the cone bias pulls the ring forward; N and M cover at least 1 km, 15 s of the fastest car, to build one tile (about 0.08 s of main-thread work on average and 0.19 s downtown on desktop; 0.23 s and 0.63 s on the phone profile) and fetch it (tens of ms on a fast link). If the player does outrun the loader (a slow link), the ground-mode wall at the edge of ready tiles stops them (3.4's rule, ST-5), as a soft limit that fades the speed over the last 200 m, not a stop. |
| **Flying** (32 m/s, 52 with boost, up to 380 m) | Same rules as driving, plus the floor: flight over a tile whose colliders are not ready is held above that tile's tallest building (from the index). Altitude does not enlarge N or M; F stays 6 km; the far layer draws the rest. |
| **Riding** (streetcar, subway, the guide's drive) | The vehicle's route ahead (3 km, or to the end of the route) is pinned and prefetched like a corridor (ST-4); the rider's own tile is pinned; when the ride ends the last safe ground stays. |
| **Photo mode and film mode** | A shot that leaves the player's tile pins the camera's tile and asks for it; the film mode waits for `settled()` before each shot. |
| **A saved position far outside any default area** | The page opens at that point, as any link does. |

### 3.9 Time and memory budgets

Targets are worked out from the table in 1.2 and 1.4: the fixed part stays; the place and area parts shrink to the share the first rings hold. They are targets to be proved by the steps in section 4, not measurements.

**Time to first frame, opening one area cold, fast link, Mac mini** (the fixed part is the same compile and warm-up, st-z1g5's):

| | Today | Fixed part | Area, places and far layer at the spawn (N 4 to 9 tiles at downtown density, M 30 to 49, sites in range) | Target |
|---|---|---|---|---|
| Desktop | 23.6 s (ready 23.9 s) | 6.0 s | N work 0.5 s, M work 1.4 s, sites near the spawn (Union's rail and subway, the downtown landmarks) 1.1 s, far layer and scheduler 0.3 s = **3.3 s** | **9 to 10 s** |
| Phone profile | 37.6 s (ready 37.9 s) | 14.4 s | N 0.7 s, M 0.8 s, sites 2.0 s, far layer 0.4 s = **3.9 s** | **18 to 19 s** |

The first frame on the phone profile therefore stays above 14 s however the map is cut; the fixed part is 12.2 s of shader compile and warm-up and 1.6 s of everything else. **Opening one
area cold** is 3 to 4 s of work beyond the fixed floor on both. With the fork's smaller set of layers the fixed floor itself falls (fewer materials to compile); how far is the first
measurement of step 14.

**Bytes to the first frame** (data, fast or slow link): the `far` file (0.65 MB), the index (25 kB), the N tiles (4 to 9 tiles at 29 kB, up to 45 kB downtown: 0.2 to 0.4 MB), the M
tiles (30 to 49 at 17 kB: 0.5 to 0.8 MB): **about 1.7 MB on desktop and 1.2 MB on the phone profile (N 700 m, M 1.6 km, no mid-tier polygons)**, against 5.36 MB for the city database alone today (about 8 MB with
the sidewalks, traffic, transit, massing and Rosedale files). On the slow link (1.6 Mbps) that is 9 s of download for the data, against 52 s for the database alone.

**Memory** (the resident area in full-tile equivalents, from the tile levels' relative heap of 1.4: N 1, M 0.6, F 0.2, D 0.03, is about 58 km² on the desktop ring (6.5 N + 40 M + 110 F + 200 D) against the 190.8 km² built now, about 31%; on the phone ring about 21 of 76.6 km², 27%). The fixed part stays; the area part scales by those shares, so the targets are given on both instruments:

| | Today at ready: sampling profiler / forced collection | Target at the first frame (fixed + N and M rings) | Target after walking, driving and flying 40 km (all rings) | Ceiling |
|---|---|---|---|---|
| Desktop, live JS | 1.15 GB / 3.0 GB | 0.45 GB / 1.0 GB | **0.6 GB / 1.3 GB** | **0.8 GB / 1.6 GB** |
| Phone profile, live JS | 0.54 GB / 1.07 GB | 0.30 GB / 0.6 GB | **0.33 GB / 0.7 GB** | **0.42 GB / 0.85 GB** |
| Desktop, renderer estimate | 1.70 GB (0.79 textures, 0.77 buffers) | 1.0 GB | **1.1 GB** | **1.3 GB** |
| Phone, renderer estimate | 0.66 GB (0.42 textures, 0.18 buffers) | 0.5 GB | **0.5 GB** | **0.6 GB** |

The ceilings are what the soak must not exceed; step 4's pilot replaces these worked-out numbers with measured ones before any layer moves (ST-6: "an explicit residency byte ceiling derived from the accepted pilot measurement").
Besides the heap, the allocation a tile makes becomes garbage in small pieces (0.1 to 1 MB a tile, collected in minor collections), which is how the once-per-session freeze of a 3 to 4 GB major collection goes away: nothing is held that was built for 190 km² at once. That is a prediction to be checked by the soak's collection counts, not a result.

**Build time per tile and the budget.** A downtown tile is 190 ms of main-thread work on the desktop and 630 ms on the phone profile (1.4); at 4 ms a frame (desktop) that is 48 frames (0.8 s elapsed at 60 Hz), at 2 ms a frame (phone) 315 frames (5.3 s). The fastest car crosses a tile in 16 s,
so the next ring is built in time everywhere on desktop; on the phone profile a downtown tile at the fastest speed is the one place the soft wall of 3.8 might show. The average tile is 80 ms and 225 ms, the High Park tile 11 and 35.

### 3.10 Shadows from tall buildings beyond the built area

Today the two sun cascades draw casters up to `shadow.camera.far` beyond the highest corner of the view along the sun ray: **300 m at street level** and up to 720 m from the air (`lighting.js`), times
`Q.shadowFar` (1 desktop, 0.75 mid, 0.5 phone). `scene-culling.js` gives the big casters position-only stand-ins on a layer only the cascades see, in 500 m cells. A building 40 to 95 storeys tall (150 to 300 m)
at 20 degrees of sun throws 410 to 820 m, and at 10 degrees twice that; at 5 degrees, a 40 m building throws 460 m. The City's tall buildings: 3,982 parts of 40 m or more (in 588 cells), 1,586 of 60 m, 195 of 100 m, the tallest
252 m in the massing.

The design is a **ring of cheap casters further out than the detailed ring**:

1. The far layer has the **tall layer**: every part of 40 m or more as a prism (a simplified ring of at most 8 corners, a base and a top), merged into one geometry per 4 km cell and
   registered as stand-ins on the cascades' layer. About 4,000 rows, roughly 100 to 150 kB. They draw nothing in the colour pass.
2. A tall building whose tile is resident at M or better is drawn by the tile; its prism is switched off by id so it does not cast twice.
3. **The cascade's reach follows the sun and the tall layer.** Each time the sun moves enough to matter (and at a teleport), the page works out the longest shadow any tall prism near the view can throw into it: for each prism within 3 km of the view,
   `reach = height / tan(elevation) - distance to the view`, take the maximum, and set `shadow.camera.far` to `max(300, reach + 50) x Q.shadowFar`, never above a ceiling (2 km desktop, 1 km mid, 600 m phone).
   Most of the time (no tall building within reach, or the sun high) the far stays 300 m and costs nothing extra.
4. The cost is the one thing this design cannot promise from reading: a farther `far` stretches the second cascade (its split is logarithmic, the near cascade ends at about far/4), so the street-level shadow's resolution falls. **Decision for the step 11 spike**: measure
   (a) the stretched two-cascade shadow at far = 1.5 km, (b) a third, tall-only cascade (2048², tall prisms only, about 20 draws), (c) a coarse "tall shadow" map drawn from the tall prisms alone and sampled by the ground and walls; ship the cheapest that keeps street shadows within a pixel of today's and has the
   shadow edge of a known tower within 10 m of an analytic one. Section 5 names the conflict with the phone's 0.5 `shadowFar`.
5. The proposed-buildings tool's own meshes (a proposed tower) are added to an area after it is built with `addShadowCaster(areaId, mesh)`, which registers the mesh in the tile's culling and stand-in tables and removes it with the tile (requirement d).

### 3.11 What stays in the tool's reduced fork (requirements of the proposed-buildings tool)

The tool "relies on this streaming, not on a loader of its own". The design meets each requirement:

| | Requirement | How |
|---|---|---|
| a | Open on any point, not only a spawn | The first build takes a point (3.4). `?proposal=<id>` resolves to a point through the tool's own list and calls `streaming.openAt(point, heading)`; the first area built is the tile there and its neighbours; nothing else is needed before the first frame. |
| b | The whole City | 702 tiles (3.3); the 702 drawn proposals outside the desktop map are inside it. |
| c | Reduced layer set; each layer optional per area | `streaming.configure({ layers: ['ground','buildings','massing','trees','water','terrain'] })` (the rest of the layers are not fetched, built or compiled); the index records which layers exist per tile. Pedestrians, traffic, transit, riding, multiplayer, audio, seasonal scenery and the whole-City minimap are separate modules the fork does not load. |
| d | Per-building identity; hide; add casters | Building rows and polygons carry the City's massing id (`to-3dmassing-2025:<fid>`); the building table (one row per building, read by the shader) gets a hidden bit set by `hideBuilding(id)`, which also removes its collider and its shadow stand-in; `addShadowCaster` (3.10). |
| e | Shadows from tall things beyond the nearest area | 3.10. |
| f | Phone first | 3.7 and 3.9. |
| g | Full scope | This plan; the tool needs steps 3 to 7 (tile files, the engine, trees, buildings, ground), 11 (the shadow ring), 12 (opening at a point), 13 (the City's data) and 14 (the API); not 1, 2 and 8 to 10 (sites, crossings, props, traffic, transit). |

---

## 4. Steps

Sizes: **S** is a few files and one module; **M** a module and its tests plus a data change; **L** touches several builders or the engine; **XL** is a data pipeline or an engine-wide change.
No dates are estimated. Every step ships on by default when it passes its proof, and every step leaves `?stream=all`
(the old whole-frame start, 3.5) working until step 12 retires it, so any step can be compared with the step before it picture by picture.

**How every step is proved.** Same Mac mini, `gpu2-local`, short jobs, `GPU2_LOCK_WAIT=3600`, `liveDate=2026-11-26`, a fresh browser for each run, the two builds
alternating (A, B, A, B), at least three each, desktop and phone profile, fast link (and the slow link where bytes are the claim):

- **Time to first frame and ready**: `tools/load-timing.mjs` with a plan of A and B (`tools/load-plans-startup-abcd.json` is the pattern); the median and range of three.
- **Memory**: the page's JS heap at first frame, at ready and 60 s later, after a forced collection (`--js-flags=--expose-gc`, `?memlog=1`), and `__CITY_APP.resourceSnapshot()` for the renderer's counts.
- **Frame time**: `tools/frame-time-chart.mjs --overlay` with both SHAs recorded, downtown street and High Park woods
  (`tools/shots/load-frame-times.json`), 60 s after ready: no new frame over 50 ms, p50 and p95 within 1 ms.
- **Pictures**: same-camera stills of every view the step touches, streaming against `?stream=all`, with the pixels that change counted (the start-up scans PR did this for rinks and tennis).
- **Shaders**: `tools/check-tier-shaders.mjs` (required, any step that touches js or shaders) and `npm test`.
- **Soak** (from step 4): a new `tools/stream-soak.mjs` that walks, drives and flies fixed loops and teleports to 50 places, writing the frame-time series, the heap after each loop and the scheduler's queue, to find leaks and hitches.

### Track R: the runtime

**Step 1: Sites by distance, and the scheduler they run on** (size L)

- *What.* Introduce the unit "site": a fixed place with a bound, a data file, a builder and a disposer. The builders that are one place, not an area, move behind it and build when the player's bound comes within the site's radius: High Park's features, woods, ground cover and its terrain; the Toronto Island woods, garden cover, dinghies and cottages; Biidaasige Park and the Port Lands; the waterfront landmarks (Music Garden, Harbourfront, HTO, concert stage, ferries, Sherbourne, Bathurst); the Don Valley drape; the rail corridor; tennis and rinks; the landmark colliders (the outlines `footprintCollidersSteps` traces, today 0.35 s desktop, 1.3 s phone). The CN Tower and the landmarks' meshes stay visible from afar through one coarse mesh each (later in the far layer, step 11). Alongside, the first version of `js/streaming.js`: the priority queue (3.4), the lifecycle (cold, requested, decoded, building, staged, resident, evicting, cold, with failure and cancel paths), the frame budget (3.5), the caps (3 fetches, 2 worker builds, 1 attach, 1.5 MiB uploaded a frame), the pinning, and `window.__CITY_APP.streaming` with `stats()`, `settled()` and `openAt(point)`.
- *Files.* `js/streaming.js` (new), `js/main.js` (the calls that build these things move behind sites), `js/park-cover.js`, `js/high-park-features.js`, `js/don-valley.js`, `js/rail-corridor.js`, `js/tennis.js`, `js/rinks.js`, `js/landmarks.js` and the waterfront, Biidaasige and Port Lands modules (each exposes `build` and `dispose`), `explore.html` (the data scripts they read become fetched on demand), tests.
- *Status (28 November): done for Biidaasige Park, the Port Lands and High Park (features, grass, shrubs, willows); the rest of the list waits for the steps that move what those builders share. Measured: the desktop start-up gives back 0.4 to 0.5 s (the `parkCover` phase, 0.37 to 0.47 s, and High Park's features), not the 1.5 to 2.5 s below. What each site that was left needs, and the numbers, are in [streaming-sites.md](streaming-sites.md).*

- *Win to expect* (worked out from the phase table, to be proved): the phases below that are far from the default spawn leave the start-up: parkCover 0.38 s (1.3 s phone), donValley 0.42 s (1.2 s), the High Park, island and waterfront parts of `landmarks`, `streetDetails` and `islandGardenCover`, and the sites' data scripts (about 3 MB of scripts and 0.7 MB of JSON not fetched at start-up). About **1.5 to 2.5 s desktop and 4 to 6 s phone** off ready, and the sites' memory until you visit them. The player who starts at Sugar Beach still gets Union Station's rail corridor and City Hall's landmarks, which are within their radii.
- *Proof.* Paired cold runs (A before, B after), 3 each, desktop and phone, fast link; teleport to High Park, the Island, the Port Lands and Union on B and compare with A's still (same camera, count changed pixels; the sites must look as they do now); frame time at High Park's woods; `check-tier-shaders`.
- *Finishes or replaces.* st-yjnt (park woods data by distance, per island), the High Park and Don Valley parts of start-up in jf-xgi's list, and the scheduler the later steps share.

**Step 2: Pedestrian crossings and their signals by area** (size M)

- *What.* `pedestrian-routes.js` makes a crossing's sidewalk lines (`acrossMid`) when the crossing's area is within N, and `pedestrian-signals.js` makes a head for it then, not for every crossing at start. The signals ask "does this crossing have tracks" first with a cheap test (a precomputed flag per crossing).
- *Files.* `js/pedestrian-routes.js`, `js/pedestrian-signals.js`, `js/traffic.js` (the jump), the data script that sets the flag.
- *Win to expect.* The 0.8 s (desktop) and 1.0 s (phone) of `acrossMid`, and a little of the 50 ms frame at a teleport (the first sidewalk line of each street is worked out then).
- *Proof.* Paired runs; the crossing counts and the signal heads in `probe` the same as now for the area around the spawn and after a teleport to downtown.
- *Finishes.* st-1pxn.

**Step 3: Tile files, the index and the far layer, loaded in the old order** (size XL, the data script and the page's loader)

- *Status (28 November): done for today's two maps, with five layers cut and the rest whole in the far file; the gate measured in [streaming-tiles.md](streaming-tiles.md). Two findings that change the plan: cutting a layer costs +14 to +23% in bytes (so a layer is cut when its step comes, not all at once), and the rows' original order has to be kept (the massing and sidewalk files are keyed to row numbers) except where nothing reads it (the street trees).*

- *What.* The build-time script `tools/build-tiles.mjs` (3.2): cuts today's frame (not yet the City) into tile files, writes the index and the `far` file, with a round-trip test (the tiles put back together are the original `GEO`, the sidewalks, traffic and transit data, the massing and the presets, hash for hash). The page gains `js/tile-loader.js`: fetch the index and `far`, then the tile files over HTTP/2 in worker decode, **assembling the same `GEO` the builders read today**, so nothing downstream changes (the "legacy bridge"). The phone's separate detail database goes (one file set, 57 tiles, the phone asks for fewer).
- *Files.* `tools/build-tiles.mjs`, `tools/tile-pack.mjs` (uses `tools/geo-bin.mjs`), `js/tile-loader.js`, `js/geodata-loader.js` (reused), `tools/build-site.mjs`, `explore.html`, `data/tiles/` (output; where it lives is section 5 question 1), `tests/tiles-roundtrip.test.mjs`.
- *Win.* **None expected by design**: the builders still wait for every tile. The gate: ready within 0.5 s of before, bytes within 3% (the sum of the tiles against `toronto-geodata.bin` plus the scripts it replaces), the pictures the same, the round-trip identical. What it buys is that every later step has files to ask for.
- *Proof.* The round-trip test; paired runs for the gate; the sizes per tile in a table in this document.
- *Replaces.* The first half of jf-qet (splitting the database).

**Step 4: A world that gains and loses pieces** (size XL, the engine)

- *What.* The engine pieces every area-by-area layer needs, built and proved before any layer uses them: (1) the **collider set** with add and remove and a grid per tile (`controllers.js`, `world-collision.js`: the flat array, the order index `_orderNext` and the swap code move behind it); (2) **scene culling** as a per-tile register (`scene-culling.js`: chunking, shadow stand-ins, bounds, matrices); (3) the **slots** (3.5): the ring of fixed meshes per layer and material, made and warmed at boot; (4) the **sliding windows** for rasters the shaders read: the water mask, the block lookup (`city-config.js` `LOOKUP`) and the sky occlusion's height map; (5) `CITY_BOUNDS`'s 146 uses split into the world box and the resident set (`blockAt`, `waterAt`, `nearestRoads` answer from the far layer outside the resident set, and say so); (6) per-tile random streams; (7) `tools/stream-soak.mjs`, the leak and hitch harness, with `?stream=all` as its reference. The spike this step starts with: refill a slot 1,000 times and measure the first-draw hitch and the heap against making a new mesh each time (3.5).
- *Files.* `js/controllers.js`, `js/world-collision.js`, `js/scene-culling.js`, `js/city-config.js`, `js/sky-occlusion.js`, `js/buildings.js` (quadtree), `js/city-grid.js` (`CITY_BOUNDS`), `js/lighting.js` (only where a register is called), `tools/stream-soak.mjs`, tests.
- *Win.* **None alone.** The gate: every picture the same as before, frame time within 1 ms at downtown and High Park, no new frames over 50 ms, 100 teleports and a 40 km flight with the heap back to within 5%, and the slot spike number.
- *Proof.* Soak plus the standard stills; `check-tier-shaders`.

**Step 5: Trees by area** (size M)

- *What.* `trees` per tile: the City's street trees, the woods' trees (High Park, the Island) and, where the file has them, the lidar-only trees, into the tree field's instanced meshes (`ez-trees.js`, `trees.js`, `tree-impostors.js`) through slots; the impostor atlases drawn once at boot. Radius: M (the trees' own draw distances are 55 m full, 320 m mid, 3 km cards and impostors in the parks).
- *Files.* `js/ez-trees.js`, `js/trees.js`, `js/street-details.js` (invented trees: per-tile stream), `js/park-woods.js`, `js/lidar-trees.js`, `js/lidar-trees-cells.js` (the 1,200 m cells become tiles), `js/tree-impostors.js`, data script.
- *Win to expect.* The `trees` phase (0.94 s desktop, 1.7 s phone) falls by the share of the map outside M, and the trees' heap goes the same way. About **0.7 s desktop, 1.4 s phone** and a few tens of MB of heap.
- *Proof.* Paired runs; stills in leaf (the `liveDate` of the day) and in winter and summer (the standing season rule: captures use the real date, so trees are bare on 26 November and in leaf in summer); `?lidarTrees` pictures; frame time at High Park.

**Step 6: Buildings by area** (size L)

- *What.* `buildings` and `massing` per tile through the existing cell structure (`massing-cells.js` blocks, tiers and worker; `buildings.js` quadtree and drawn roofs; presets and Rosedale houses and heights): the far tier of the tile's boxes at F, the mid tier at M, the near tier at N. The massing records stop being one 0.88 MB file read whole; the Rosedale houses file (0.57 MB) and heights (4 kB) become the `massing` file of the tiles they are in.
- *Files.* `js/buildings.js`, `js/massing-cells.js`, `js/massing-data.js`, `js/massing-worker.js`, `js/building-presets.js`, `js/building-draw*.js`, `js/rosedale-houses.js`, `js/rosedale-heights.js`, `js/facade-edges.js`, `js/storefront-signs.js`, data script.
- *Win to expect.* `blocks` (3.3 s desktop, 1.1 to 1.2 s phone) and `massingData` (0.17 s), the 0.88 and 0.57 MB files and the `massing` heap shrink with the share of the map outside M: about **2.0 s desktop, 0.7 s phone** and 150 to 250 MB of live heap on desktop (the "buildings, drawing plans and massing rows 0.2 GB" in the heap profile).
- *Proof.* Paired runs; the standing downtown, Rosedale and High Park stills, building by building; frame time; `?massing` probes (counts of buildings at each tier).
- *Closes with.* the buildings part of jf-qet.

**Step 7: Ground by area** (size L)

- *What.* `ground` per tile through slots: the street-level ground, curb islands, sidewalks, lawns, water (the lake shader reads the sliding-window water mask), the Don Valley and High Park drape per tile (the terrain grids as a 10 m grid per tile where they exist), the road mask as a file (cut by the script), and `blockAt` from the resident tiles.
- *Files.* `js/city-grid.js`, `js/city-config.js`, `js/sidewalk-polygons.js`, `js/sidewalk-sections.js`, `js/don-valley.js`, `js/terrain.js`, `js/surroundings.js` (the procedural look under unbuilt tiles and the dither handover), `js/lake-water.js`, `js/water-edges.js`, `js/road-paint.js`, data script.
- *Win to expect.* `cityGrid` 3.0 s (4.5 s phone) and the 0.4 s (0.4 s phone: the rasters) of `city-config.js`'s tables fall to the N and M share: about **3.0 s desktop, 4.0 s phone** and the 24 MB of the block lookup.
- *Proof.* Paired runs; stills at every ground type (street, sidewalk, park, water edge, deck, drape, the beach); frame time (the ground is the heaviest fragment work in the city: `groundorder`); the handover dither seen at a tile edge during a walk.
- *Finishes.* st-wa52 (the ground and road mask ahead of time: the tile script is that cache).

**Step 8: Street details, props, poles and signs by area** (size L)

- *What.* `near` (props part) per tile: poles, hydrants, bike rings, shelters, bins, post boxes, park signs, benches, meters, wayfinding, signals' poles, bike share, public art, patios, parked cars, storefront signs. Each module's start-up call becomes `buildTile(tile)` and `disposeTile(tile)`.
- *Files.* `js/street-details.js`, `js/street-props.js`, `js/mapped-poles.js`, `js/toronto-street-furniture.js` and the modules for each kind above, `js/parked-cars.js`, `js/cafeto-patios.js`, `js/storefront-signs.js`.
- *Win to expect.* `streetDetails` 1.5 s, `streetProps` 0.48 s, `parkedCars` 0.12 s, `signage`, and the scripts for benches, facilities, public art, cafeto and patios (about 1 MB gzip): about **1.7 s desktop, 2.5 s phone**.
- *Proof.* Paired runs; stills of each kind; the `[tennis]`, `[rinks]` and prop records equal for the spawn area; collider counts in the area equal.

**Step 9: Roads, traffic and pedestrians by area** (size XL)

- *What.* The `near` network part per tile; `createTrafficSystem` builds a tile's lanes, junction rules, detectors and pedestrian routes in steps within the budget; cars and walkers spawn only on built lanes; a car at a missing tile is removed unseen; the routing layer for the guide is a separate file; the guide's A* runs on it and asks for the route's tiles. Replaces the whole-frame network (41 MB on the Eglinton map, st-9u14).
- *Files.* `js/road-network.js`, `js/traffic.js`, `js/pedestrian-routes.js`, `js/pedestrian-signals.js`, `js/signal-plan.js`, `js/navigation.js`, `js/tour-guide.js`, `js/road-paint.js`, data script.
- *Win to expect.* `traffic` 2.1 s (2.5 s phone) plus `pedSignals`, `highwayTraffic`, and the network's heap (41 MB on the larger map): about **2.3 s desktop, 2.8 s phone** and 40 to 100 MB.
- *Proof.* Paired runs and the 60 s frame-time chart after ready; a drive across ten tiles at 20, 40 and 64 m/s with no frame over 50 ms; a traffic-counts probe at the spawn and after teleports; the guide's route across the City equal in length and turns to the whole-graph answer.
- *Finishes.* st-9u14, and the traffic part of jf-xgi. **Another agent is working on jf-xgi now** (splitting the transit and traffic builders into steps after the first frame); this step builds on theirs: their steps become the tile builders' steps.

**Step 10: Transit by area** (size L)

- *What.* Route pieces, stops, rail and subway per tile; vehicles made where their tile is resident, from the schedule table and the live feed (3.8's pinning for rides); `transit.js`'s destination-sign atlas grows with the signs of resident routes only (it is capped under 8,192 texels today).
- *Files.* `js/streetcars.js`, `js/transit-buses.js`, `js/rail-corridor.js`, `js/subway.js`, `js/transit.js`, `js/transit-live.js`, `js/streetcar-ride.js`, `js/subway-ride.js`, `js/ttc-pylons.js`, data script.
- *Win to expect.* `streetcarCars`, `transitBuses`, `railCorridor`, `subway` (together 2.5 s desktop, 4 s phone after PR 257's scans) fall to the N and M share: about **2.2 s desktop, 3.6 s phone**.
- *Proof.* Paired runs; a ride on 504 and on Line 2 end to end with the corridor loading ahead and no frame over 50 ms; live vehicles seen in a tile that was loaded after the feed.
- *Finishes.* jf-xgi (with step 9).

**Step 11: The far layer in use** (size L)

- *What.* The always-loaded `far` file drives: the silhouettes (parts of 25 m or more as boxes in 4 km cells), the CN Tower's far mesh, the coarse land and water behind `blockAt` and `waterAt`, the neighbourhood outlines for `districtAt`, the atlas's `map` layer, the tall layer and the **shadow ring** (3.10, with the cascade measurement spike), the helicopter's floor and the ghost heights.
- *Files.* `js/surroundings.js`, `js/lighting.js`, `js/scene-culling.js`, `js/city-map.js`, `js/landmarks.js`, `js/controllers.js`, `js/multiplayer.js`, data script.
- *Win.* Not speed: the whole City is visible from the CN Tower and from the air; a 40-storey tower's shadow reaches as far as its height says (measured against a computed shadow edge of one known tower, within 10 m); the atlas shows the whole City. Cost to measure and bound: frame time with the shadow ring on (must stay within 1 ms of before at the street on desktop).
- *Proof.* Same-camera stills from the CN Tower, from 380 m and from the lake, A and B; the shadow-edge check against the analytic edge; frame-time pairs at the downtown street and at the lake; the atlas open and close.

**Step 12: Moving, arriving and the new start** (size L)

- *What.* The movement rules of 3.8 (velocity-weighted priority, the soft ground wall, the helicopter's floor, teleport arrival, ride corridors, the hysteresis and byte ceilings of 3.6); phone radii and budgets; `?stream=all` retired as the default start (kept as a flag for tests and parity); the default page opens spawn-first on every device. `?map=detail` and `?map=eglinton` retire (one tile set; `st-bz1o.11`'s runtime switch is not needed).
- *Files.* `js/streaming.js`, `js/main.js`, `js/city-map-selection.js`, `js/controllers.js`, `js/cameras.js`, `js/navigation.js`, `js/quality.js` (radii per tier), `explore.html`.
- *Win to expect (this is where the earlier steps pay):* the first frame at about 9 to 10 s desktop and 18 to 19 s phone, the heap flat while travelling, the stutter gone (3.9).
- *Proof.* The full paired run set (3 each, fast link, plus the 25 Mbps and slow links), the soak, no frame over 50 ms in 60 s after ready and in a 10-minute drive and flight, the teleport times in 3.8.

### Track D: the data

**Step 13: The whole City's data** (size XL, runs beside steps 3 to 12)

- *Status (28 November): the City's tiles are built (835 positions, 2,309 files, 20.6 MB) by running the frame build whole (11.9 GB, 35 minutes) and the same tile script, not by windows; coverage, the registry records and the upload path are in [streaming-tiles-city.md](streaming-tiles-city.md). The drive and walk in the game wait for step 12.*

- *What.* The tile script extended to the whole City (3.3): roads and ground in windows from OpenStreetMap and the City's sidewalk and edge-of-roadway polygons; buildings, trees and water from `buildings/4`, `trees/2` and `shoreline/2`; furniture from the City's layers; transit from the GTFS; the DTM grid where the 60 m terrain is not enough. Output to `data/tiles/` for 702 tiles. A coverage report per layer per tile (what exists, what was filled with defaults); a registry record in the shared repo for the new derived datasets (the shared repo's rule: a record after each investigation).
- *Files.* `tools/build-tiles.mjs` (windowed mode), the existing road, curb, sidewalk, poles, transit tools run per window (`tools/geo-roads.mjs`, `tools/build-geodata.mjs`, `tools/build-sidewalks.mjs`, `tools/build-poles.mjs`, `tools/build-transit.mjs`), the registry in the shared data repo.
- *Win.* Coverage: from 190.8 km² (168 tiles) to the whole City (702 tiles) at **no start-up cost**, because only the ring around the player is ever read. Measure the data: bytes per tile and per City (30 MB expected), the build time and peak memory of the script (expected under 0.5 GB per window, the City in minutes).
- *Proof.* The coverage report; a drive and a walk through Etobicoke, North York and Scarborough with stills; tile counts by layer; the soak across the City.
- *Needs checking early:* the 3 unreviewed GTFS patterns that stopped the City build (`build-transit.mjs`, `tools/data/transit-variants.json`); the Line 5 train drawn at street level at Yonge and Eglinton in the Eglinton build.

**Step 14: The reduced layer set and the proposed-buildings tool's calls** (size M)

- *What.* `streaming.configure({ layers })` and `streaming.openAt(point, heading, { layers })`; a fork that does not load traffic, transit, riding, multiplayer, audio, seasons or the whole-City minimap (its `index.html` does not load those scripts and its shaders are those of the layers it keeps, so the compile and warm-up phases shrink too: st-z1g5's lever); `hideBuilding(id)`, `addShadowCaster(areaId, mesh)`, `buildingAt(x, z)` returning the massing id; a `streaming.areaReady(point)` promise.
- *Files.* `js/streaming.js`, `js/buildings.js`, `js/massing-cells.js`, `js/scene-culling.js`, the fork's `explore.html`.
- *Win.* In the fork: first frame on a phone profile opening at an address is not claimed: the area part of 3.9 (about 4 s) shrinks with the layers the fork drops, and the fixed part, 14.4 s, falls with the materials it no longer compiles; both are to be measured; the compile and warm-up (11.9 s phone today) shrink with the materials of absent layers (a number to measure, not claimed here).
- *Proof.* Open `?proposal=` on a point in Scarborough, in Etobicoke and downtown on the phone profile cold: time to first frame, heap, bytes; the hidden building gone with its shadow; the added caster in the shadow; the layers actually not fetched (the request list).

### Which beads this closes or replaces

| Bead | Step |
|---|---|
| jf-qet (the city database by region; the downtown hitch) | steps 3, 6, 7, 8, 9 and 12 (the database is gone as one file; the hitch is the heap, step 12) |
| jf-xgi (transit and traffic after the first frame) | steps 9 and 10; the agent on it now splits builders into slices, which become each tile builder's steps |
| st-1pxn (crossings on demand) | step 2 |
| st-wa52 (cache the ground and road mask) | step 7 (the tile script's `ground` file is that cache) |
| st-9u14 (lanes only within reach) | step 9 |
| st-yjnt (park woods data lazy, per island) | step 1 |
| jf-ulv (shrink the 3 to 4 GB heap) | the whole plan: the live data is the resident ring's, the build garbage is per tile; it stays open for the node and material caches (0.3 GB), which are fixed |
| st-wt0.22 (decision: justify streaming and the residency and surface budgets) | answered: go, with the budgets of 3.6 and 3.9 and the pilot of step 4 as its measurement |
| st-bz1o.11 (runtime switch: desktop Eglinton frame, phones detail frame) | no longer needed after step 12 |
| st-z1g5 (shader variants) | not replaced; step 14 helps it for the fork |

### Order, and what depends on what

1 and 2 stand alone (no data change). 3 needs nothing but the script. 4 needs 1 (the scheduler). 5 to 10 each need 3 and 4, in any order; 5, 6 and 7 first because they are the biggest by cost and the safest to compare. 11 needs 6 and 7. 12 needs 5 to 11. 13 runs beside 3 to 12 and
only 12's spawn-anywhere is useful before it ends; 14 needs 4, 6, 7, 11. The smallest risk first, in this order: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, then 13 and 14.

---

## 5. Risks and open questions for John

### 5.0 John's answers (28 November 2026)

1. Tile files: built in the private pipeline and uploaded with each deploy (option b).
2. Whole City: yes, everyone gets all of Toronto, plainer outside today's map.
3. Teleport: hold the player and fade a short veil in for the destination's first build.
4. Invented trees: may move; each tile gets its own random stream.
5. and 6. Phones: smaller far-detail radius and a shorter tall-building shadow reach than desktop; tune the numbers by measurement.
7. Real phone: the Pixel 8.
8. Old maps: retire `?map=detail` and `?map=eglinton` after step 12 (the parameter is read and ignored).
9. Order: the City's data (step 13) runs in parallel with the runtime steps, from the start.

### 5.1 Questions John has to answer

1. **Where do the tile files live?** The City is about 30 MB of tile files (up to 36 with the lidar-only trees), and the public snapshot has to build without the shared data repo. Three ways: (a) commit them to the game's repo (the public snapshot then builds on its own; every re-cut adds up to 30 MB to git history); (b) build them in the private pipeline and upload them with each deploy, and keep only today's maps' tiles (about 9 MB) in the repo, so the public snapshot runs the old area and the live site the whole City; (c) keep them as a separate release download that the build fetches. The plan works with any; (b) costs the least history and is my pick, at the price that anyone building the public snapshot gets today's map, not the City.
2. **Does everyone get the whole City, plainer outside today's map?** Outside the desktop map the game would have the City's buildings (with heights and the massing's roofs), trees, water, roads, sidewalks where the City mapped them, poles and street furniture where the City published them, bus and streetcar routes, and none of: parked cars, patios, storefront signs, public-art markers, heritage plaques, tennis and rinks, the special sites (High Park's features, the Island, Biidaasige, Port Lands, the waterfront), the drawn house presets or the Rosedale lidar houses. The edge of the old map becomes visible as a step in detail. The proposed-buildings tool needs the City; the game would get it too.
3. **How should a teleport feel?** Hold the player where they are (the old area stays up) and fade a short veil in for the destination's first build (1 to 2 s on a fast link, 2 to 5 s on the slow one), or move them at once to a place with ground and no buildings yet? The plan does the first (ST-5 of the adoption spec has the same rule).
4. **Are invented trees allowed to move?** The game invents park and yard trees where the City has no inventory, drawing positions from one random stream that depends on the order of building. A tile built in any order needs its own stream, so those invented trees stand somewhere slightly different from now. The City's own street trees, the lidar crowns and High Park's woods do not move.
5. **Phones lose far detail.** Phones today build the whole 76.6 km² map. At N 700 m, M 1.6 km, F 3.5 km, a phone sees full buildings to 3.5 km and silhouettes beyond, not the whole map's boxes to its edge. Fine, or should the phone's F ring be bigger and cost memory?
6. **Tall-building shadows on phones.** The phone's shadow reach is half the desktop's (150 m at street level). Shadows 300 m to 1.5 km long are a main point of the proposed-buildings tool and cost something on the second cascade. Is a longer reach on phones (with a ceiling of 600 m) acceptable for the tool's fork only, or in the game too?
7. **A real phone.** My phone numbers are the Mac mini's phone profile (412x915, 4x CPU throttle): a throttled desktop processor, not a phone. Which phones should the targets be checked on (the code's comments mention a Pixel 8), and can I have them?
8. **Retire the old maps?** After step 12 `?map=detail` and `?map=eglinton` stop meaning anything (one tile set, a radius per tier), and the phone's separate smaller map goes. Anything linking to them keeps working (the parameter is read and ignored). OK?
9. **Order of the work.** The plan does the runtime steps and the City's data beside each other. If only one can go first, the runtime (steps 1 to 12) gives every visitor a faster start on today's map and does not need the City's data; the data (step 13) alone gives nothing visible. Runtime first?

### 5.2 Where my design conflicts with the proposed-buildings tool's requirements

Named, not dropped:

- **(a) "Nothing else needed before the first frame" is true of the map, not of the page.** The shader compile and warm-up (5.0 s desktop, 11.9 s phone profile) and the 4.7 MB of scripts come before any first frame in the game, whatever streams. Streaming does not remove them. In the fork, fewer layers mean fewer materials, so these shrink (step 14), but by how much is not known until it is built and measured. If the entry's target is a first frame within a few seconds on a phone, this is the likely miss.
- **(b) The City's roads are rebuilt from OpenStreetMap, not copied from a ready dataset.** The shared registry has the City-wide buildings, trees and water, but no ready road or ground tiles in Slop's frame; the tool's 702 outside sites depend on step 13 doing that well, and 27% of curb islands in the City frame have no City sidewalk polygon (7% on today's map). The ground there is plainer than downtown's.
- **(d) Building ids belong to this edition of the City's massing.** The id `to-3dmassing-2025:<fid>` holds for this edition only (the registry notes it). A proposal that names a building to hide must be re-checked when the City publishes a new edition.
- **(e) Shadow reach against the phone's `shadowFar`.** Section 3.10 reaches 600 m on a phone, 1.5 to 2 km on a desktop; a 250 m tower at 10 degrees of sun throws 1.4 km, so a phone shows only the first 600 m of it. A third cascade or a tall-only map (3.10, option b or c) lifts that, at a cost not yet measured.
- **(f) Time to first frame on a phone.** Section 3.9 gives 18 to 19 s on the throttled phone profile for the full game; for the fork with its reduced set, an unmeasured smaller figure; this is a worked-out figure from the throttled profile, not a measured phone.
- **(g)** Full scope: nothing in the design was cut for the entry's date.

### 5.3 What could go wrong, in plain words

- **A tile arriving causes a hitch.** The biggest unknown. The page's budget (4 ms a frame), the slots (no new meshes) and the warm-before-reveal are the plan; the spike in step 4 tests whether refilling a mesh is as free as claimed. If it is not, slots can be warmed ahead (hidden, a few per frame) as the Sedona fix did.
- **Seams.** Roads, curbs, sidewalks, a park's edge, the Don Valley's drape, a building's shared wall and a tree row all cross tile edges. The data script owns each element once and cuts the rest, and every step's proof includes pictures taken across an edge against `?stream=all`.
- **It touches a great deal.** 95 modules read `GEO`; `CITY_BOUNDS` is used in 53 files (146 places); 123 test files read the geodata. The `?stream=all` mode and the legacy bridge exist so that each can be converted one at a time and compared with the old behaviour at every step.
- **Memory that does not come back.** In three r187 a RenderObject is disposed only with its material, so a shared material's listeners can keep removed meshes alive. Slots avoid removing meshes; the soak test measures the heap through 100 teleports and a 40 km flight.
- **Many small files.** The first area asks for about 50 files (9 tiles with up to 5 files each, `far` and `index`). On HTTP/2 that is fine on a fast link; on the slow one the bytes dominate (about 2 MB of data). The cap of 3 fetches (ST-2) is too low for 50; the plan raises it by link speed and measures. If round trips still cost too much, files of one tile's `ground` and `buildings` can be joined in one.
- **The edge of the City.** City sources stop at the boundary; the corners of the box (Mississauga, Vaughan, Markham, Pickering) have OSM roads and land use but no buildings or trees; the world box should stop at the City boundary plus a margin of terrain.
- **The data script's cost and its dependence on the shared repo.** The tile script reads the shared data repo's derived datasets (private). That is the same dependency the game already has for its geodata; question 1 is how the public snapshot builds.
- **Third-party limits.** Cloudflare's static assets: 20,000 files a version on the free plan, 100,000 on the paid one; about 3,600 tile files plus today's 834. Each deploy uploads only changed files, but a re-cut of the whole City changes every hash.
- **GC and the heap.** The tile builders must not recreate the 3 to 4 GB of build garbage in small pieces: the step proofs include the heap after a forced collection and the number and length of the collections in a 10-minute soak.
- **Other agents' work.** jf-xgi (transit and traffic after the first frame), jf-ulv (the heap), the perf pass on rendering, culling and ground, and st-z1g5 all touch files these steps touch; the steps are written to build on them and each is merged against `origin/main` before it lands.

---

## Appendix A. Measurements made for this plan

The brief asked for memory and build time per area for two or three sample areas, measured on the Mac mini. **The game builds the whole map at start-up, so there is no build of one area to time without changing the game, and this plan changes none.** What was measured and what was worked out:

| Figure | Basis | Measured or worked out |
|---|---|---|
| Phase times of a cold start, desktop and phone profile (1.2) | `[init]` record and marks of one cold run each on the mini (the heap agent's capture, 28 November, `tools/load-timing.mjs`) | measured |
| Live heap by owner (1.4) | V8 sampling heap profile of the same two runs (`tools/heapprofile-summary.mjs`): 1,148.5 MB desktop, 534.1 MB phone | measured |
| Heap per km² (3.9 MB sampled, up to 16 MB by forced collection), per-tile build times and heap for downtown, High Park and Rosedale (1.4) | the two figures above divided by the map's area, then scaled by how many buildings, trees, roads, blocks and props the 1 km² around each place holds relative to the frame average (counted in the decoded city database, appendix C) | **worked out**: the density of each layer stands in for the cost of its builders. Step 4's pilot measures a real tile build |
| GPU buffer memory per km² (about 5 MiB) | `info.memory` on the 28 November runs below: 0.77 GB of buffers on the desktop map against 0.20 GB on the detail map (the 4 November map-scale run had 2.7 MiB a km² before the polygon buildings were the default) | measured; partly what is drawn, not the area |
| First-frame, bytes and memory targets (3.9) | worked out from the above (fixed part measured; the area part scaled to the first rings; bytes from the layer sizes of the packed database) | worked out |
| Sizes of the City-wide tile files (3.2) | the packed size of each layer in the Eglinton database (the file size with the layer removed, through `tools/geo-bin.mjs` `packCity`) scaled by area; the City frame's database (16.74 MB) and the other files measured in the map-scale document; the shared repo's cell files | worked out from measured pieces |
| Map-layer size (0.7 MB) | the arterial roads simplified to 15 m, the parks, woods and water simplified to 25 m and the district outlines of the Eglinton frame, gzip'd (47 kB, 117 kB, 50 kB), scaled by the City's area | worked out from a measured piece |
| Tile counts, parts per tile, tall buildings (3.1, 3.10, appendix C) | the shared repo's `buildings/4` cell files (428,600 parts), projected into the game's frame | counted |
| Shadow reach (3.10) | the sun's elevation and the building's height; the cascade's far plane from `js/lighting.js` | arithmetic; the cost of a longer reach is not measured |

**My own runs** (28 November, Mac mini, `tools/load-timing.mjs` through `gpu2-local`, build `d97ce8012bf8` of main `03a26491`, one cold run of each setting, `liveDate=2026-11-26`, a fresh browser each, `--js-flags=--expose-gc`; production transcription was running on the mini, so the figures are relative; one run each, no spread):

| Setting | First frame | Ready | JS heap at ready, no collection (`performance.memory`) | JS heap at the first frame after a forced collection (`?memlog=1` run) | Live by the sampling heap profiler | Renderer estimate (`info.memory`), of it buffers / textures |
|---|---|---|---|---|---|---|
| Desktop, default map (190.8 km²) | 23.5 s | 23.8 s | 2.50 GB | 3.00 GB | 1.149 GB | 1.70 GB: 0.77 / 0.79 |
| Desktop tier, `?map=detail` (76.6 km²) | 13.1 s | 13.3 s | 1.37 GB | 1.19 GB | 0.602 GB | 0.96 GB: 0.20 / 0.68 |
| Phone profile (412x915, x2.625, 4x CPU, `quality=low`, detail map) | 37.3 s | 37.6 s | 1.01 GB | 1.07 GB | 0.540 GB | 0.66 GB: 0.18 / 0.42 |

(The `?memlog=1` runs, which collect after every phase, were ready in 27.5, 12.0 and 38.0 s; their per-phase retained heap is in the console logs of the capture folder. The default-map heap grew 0.9 GB inside `culling` and fell back by 0.7 GB in `ui`: temporary arrays that the culling pass holds until the interface is built.) The two instruments on the heap disagree by 1.85 GB on the default map; I report both and have left the question to jf-ulv.

The heap agent's capture the same morning (one cold run each of the desktop and phone profiles: 23.9 s and 37.9 s ready, 1,148.5 and 534.1 MB live) agrees with these to 1%; its phase table is the one in 1.2 because it was complete when the plan was written.

## Appendix B. Where the whole-City data is (shared data repo registry, checked 28 November)

Read before this plan was written: `registry/datasets.json`, `registry/sources.json` and the investigations on the massing, the map-scale measurements and the
City inventory. The registry is private; the table is a summary.

| Dataset or source | What it is | Covers | Use in this plan |
|---|---|---|---|
| `buildings/4` (exists; `buildings/1` to `3` superseded) | per-part attributes of the City's 3D Massing 2025: outline reference, area, heights, shared walls and neighbours, use, form, year, worship and school flags, in 500 m cells aligned to north; 127 MB, 2,595 cells, 428,184 records into 428,600 parts, built in 16 s | the whole City | `buildings` and `massing` layers; the tall layer and silhouettes (parts of 25 m or more: 8,550; 40 m or more: 3,982; 100 m or more: 195); durable ids `to-3dmassing-2025:<fid>`, which hold for this edition only. It has no footprints: the tile script joins by id to the City's shapefile |
| `building-prototypes/1`, `building-shapes/1` | the house preset assigned to each part (37 presets) and the drawn shapes of the presets as triangles | prototypes: the whole City; shapes: the downtown frame only | `massing` layer presets; the drawn shapes stay a downtown pilot |
| `trees/2` (exists; `trees/1` superseded) | 2,301,120 trees in the neutral frame: 688,335 City street trees, 1,612,785 lidar-only crowns; 236 MB, 2,708 cells | the whole City | `trees` layer |
| `shoreline/2` | the lake outline, 409 City water bodies, the classed shore | the whole City | `ground` water and the far layer's coarse water |
| `train-runs/1` | GO and UP Express runs for the City | the whole City | `transit` layer for rail |
| `rosedale-houses/1`, `rosedale-roofs/1`, `front-yard-vegetation/1` | the Rosedale pilot data | one neighbourhood | the `massing` file of the Rosedale tiles |
| OpenStreetMap Ontario extract (Geofabrik; ODbL), the City's Centreline, Edge of Roadway, Physical Area of Sidewalks, Poles, Street Trees, Hydrants, Bicycle Parking, Litter Receptacles, Transit Shelters, Parks (all Open Government Licence, Toronto) | the raw sources of roads, curbs, sidewalks and furniture | the whole City (the City's data stops at the boundary) | step 13's windowed run of the existing road, curb, sidewalk, poles and transit tools |
| `ontario-lidar-dsm-dtm` (Ontario Elevation Mapping Program, GTA 2023; Open Government Licence, Ontario), `aws-terrain-tiles` (SRTM) | ground and surface heights | the GTA / the world | the 60 m terrain already in the game's data and the 10 m per-tile grid where it errs |
| Other project's whole-City ground and tree cuts (`toronto-3d-ground-cells`, `-ground-heights`, `-city-inventory`, `-trees-lidar-v1`) | cuts made for another project and its closed-source tools | the whole City | **not used.** The tile script cuts what it needs from the shared sources above |
| `slop-toronto-geodata` | Slop Toronto's packed city database | the detail frame only (the Eglinton frame in `data/frames/eglinton`) | what step 3 re-cuts into tiles |

Not in the registry yet, and made by step 13: Slop-format road, curb and ground tiles for the whole City. After the work, a record goes in the registry (`registry/investigations/`), including what could not be filled.

## Appendix C. Counts used above

Everything here was counted from the game's data files (the Eglinton frame's `data/frames/eglinton/toronto-geodata.bin`, decoded with `js/geodata-loader.js`) and from the shared repo's `buildings/4` cells, on 28 November. The scripts were throwaway ones (not committed).

**What the city database holds, packed** (bytes in the 5,355,091-byte file; each layer's share is the file's size with the layer removed; it covers 190.8 km², so 28 kB a km² in all):

| Layer | Packed bytes | per km² | Rows (Eglinton frame) |
|---|---|---|---|
| buildings (boxes) | 1,487,200 | 7.8 kB | 140,548 |
| street trees | 1,076,176 | 5.6 kB | 180,125 |
| blocks (curb islands) | 413,499 | 2.2 kB | 7,374 |
| areas (parks, woods, water, pitches, land use) | 384,921 | 2.0 kB | 7,358 |
| points of interest | 326,970 | 1.7 kB | 22,491 |
| mapped poles | 313,652 (+15,007) | 1.6 kB | about 100,700 |
| roads (OSM ways) | 308,241 | 1.6 kB | 20,412 |
| 60 m terrain (±26 km, a fixed 868 x 868 grid, not per km²) | 204,901 | n/a | 753,424 cells |
| road graph | 189,093 | 1.0 kB | 15,114 links, 11,375 nodes |
| props (hydrants, bike rings, shelters, bins, post boxes, park signs) | 157,003 | 0.8 kB | 35,162 |
| cycling | 133,518 | 0.7 kB | |
| parked cars | 86,665 | 0.5 kB | 11,040 |
| park paths, rails, district outlines, water mask, decks, signals, the rest | about 190,000 | 1.0 kB | |

Beside the database the page loads, per the Eglinton frame: sidewalks 1.78 MB (0.67 MB gzip), traffic data 0.83 MB (0.23 MB gzip), transit 0.52 MB (0.16 MB gzip), the massing 0.87 MB (for the detail frame's 35,254 buildings), the Rosedale houses 0.57 MB.

**Density in a 1 km square at three places** (rows whose first point lies inside; counted on the Eglinton frame):

| | Downtown (King and Bay) | High Park (the park) | Rosedale | Frame average a km² |
|---|---|---|---|---|
| Buildings (boxes) | 807 | 27 | 740 | 737 |
| Street trees | 693 | 400 | 2,036 | 944 |
| Road ways | 280 | 17 | 108 | 107 |
| Road graph links | 230 | 9 | 118 | 79 |
| Curb islands | 84 | 4 | 26 | 39 |
| Points of interest | 1,101 | 37 | 16 | 118 |
| Hydrants / bike rings | 209 / 638 | 1 / 18 | 78 / 0 | 66 / 81 |
| Signals | 205 | 0 | 5 | 29 |

The boxes of the downtown are merged parts; a downtown tile holds many more polygon records (the shared repo's `buildings/4`: the nearest cells hold 205 to 340 parts in 0.25 km²).

**The City's buildings** (`buildings/4`, 428,600 parts, projected to the game's frame): 702 one-kilometre tiles hold at least one building (168 inside the desktop map's box, 57 inside the phone's). Parts per tile: median 593, 90th percentile 1,235, 99th 1,831, largest 2,399. 33.5% of the parts are inside the desktop map's box (143,600; the game draws 140,541), 8.6% inside the phone's. Parts by height: 63,005 of 15 m or more; 20,761 of 20 m; 8,550 of 25 m; 5,964 of 30 m; 3,982 of 40 m (in 588 cells of 500 m, 323 tiles); 1,586 of 60 m; 195 of 100 m (in 52 cells); the tallest 252 m.

**Speeds the movement rules assume** (`controllers.js`): walking and cycling up to 19 m/s boosted; the car about 64 m/s ("runs out of power near 230 km/h"); the helicopter 32 m/s, 52 m/s boosted, climbing 16 m/s, up to 380 m.

**Draw distances the radii follow** (`quality.js`, desktop): near buildings 250 m, mid 1,200 m (`massingLimits`); trees full 55 m, mid 320 m, 180 m from street level, cards and impostors to 3 km in parks (`treeFar` 1); props culled between 300 m and 2 km (`scene-culling.js`); fog density 0.00018 to 0.00032; sun shadow far plane 300 m at street level, 720 m from the air.
