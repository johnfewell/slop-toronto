# Tile files: the city data in 1 km squares (streaming plan, steps 3 and 13)

Status: step 3 is in the game (the page reads its city data from the tile files by default, the builders still wait for
every tile); step 13's data for the whole City is built privately and uploaded with the deploy, the game does not read it
until the runtime steps ([streaming-plan.md](streaming-plan.md) section 4) let it open anywhere. Beads `jf-s7y` and `jf-34y`
(parent `jf-059`).

## What is on disk

`node tools/build-tiles.mjs --map eglinton|detail|city` writes, per map, one folder:

| File | What it holds |
|---|---|
| `index.json` | the schema of every cut layer (`layers`), every top-level layer's key order (`keys`), the far file and every tile's files with their byte counts; the page asks for it by its hash (`cityTiles` in `explore.html`, set by the script) |
| `far.<hash>.bin` | everything that is not cut yet, packed as `data/toronto-geodata.bin` is (`tools/geo-pack.mjs`, read by `js/geodata-loader.js`): the terrain, the road graph, rails, cycling network, districts, landmarks, the pois, signals, props, mapped poles, parked cars, and the three scripts' data the page no longer downloads (`SIDEWALKS`, `TRAFFIC_DATA`, `GEO_TRANSIT`) |
| `<ix>_<iz>_<kind>.<hash>.bin` | per tile (`ix = floor(x / 1000)`, `iz = floor(z / 1000)` of the game's own frame) and kind (`ground`, `buildings`, `trees`): the rows of the cut layers whose centre is in the tile |

Files carry the hash of their bytes in their name, so they are cached for good (`/data/*` is immutable in `_headers`).
Maps in the repo: `data/tiles/eglinton/` (the desktop map: 200 tile positions, 540 files with the index) and `data/tiles/detail/` (the phone's:
93, 209 files). The whole City: `~/.cache/slop-toronto/tiles/city/` (never in git; see "The whole City" below).

**What is cut.** A layer is cut when the step that reads it by area comes, because cutting costs bytes (below). Now: `buildings`
(step 6), `streetTrees` (step 5), `blocks` (the curb islands), `areas` (parks, woods, water, pitches, land use) and `roads` (step 7).
Everything else stays whole in the far file until its step (pois, signals, decks, gores, park paths, streams, walls: steps 8
and 9; props, poles, parked cars: step 8; the road graph: step 9; rails, transit: step 10; cycling, terrain, districts: step 11).
`CUT` in `tools/build-tiles.mjs` lists the layers and the point of each row that says which tile it is in: a building's or
street tree's position, a curb island's or road's first point, a park, wood or water polygon's box centre pulled into the
map's box (the lake's centre is far out in the lake). A polygon that spans tiles is not cut at the edges yet; step 7 does.

**Order.** Rows come back in their original order: the massing and preset files are keyed to the buildings' row numbers
(`rowCheck`), the sidewalks to the curb islands' (`SIDEWALKS.blocks`). Each tile file holds the rows' positions in the layer
(`idx`, ascending, stored as differences) and `js/tile-codec.js` `assemble` puts every row back at its place. The one
exception is the street trees (`ordered: false` in the index): nothing reads their order (each tree's look comes from where it
stands, `hashPos` in `js/ez-trees.js`), so each tile's trees are sorted by place (25 m bands of z, then x), which makes
their coordinates cheap, and they come back in tile order. `tests/tiles-roundtrip.test.mjs` compares every other layer
key by key with `assert.deepStrictEqual`, and the street trees as a set.

**Format** (`js/tile-codec.js` has the reader, `tools/tile-pack.mjs` the writer). A gzip'd container, `TTL1`: a column table, the
strings, then the columns. A row's fields are columns by kind: a number (stored as an integer count of its own decimals, like
`geo-pack.mjs`), a string (an index into the file's own strings), an array of numbers (lengths, then values), an array of
arrays of numbers (outer lengths, inner lengths, values), or JSON text for anything else. Each column takes the transform that
deflates smallest (differences within each row's array, fields split, 1, 2 or 4 bytes, byte plane by byte plane).

**The page.** `js/tile-loader.js` fetches the index and far file, then every tile file (24 in flight, HTTP/2), decodes them as they
arrive and hands back `{ GEO, POLES, PARKED_CARS, SIDEWALKS, TRAFFIC_DATA, GEO_TRANSIT }`: the objects the page read before, so
nothing downstream changed (`Object.assign(window.CITY, ...)` in `explore.html`). `?tiles=0` reads the one database file and
the three scripts as before (to compare the two; it goes with step 12's `?stream=all`). Under `?tiles=0` the page is
byte-for-byte what it was.

## What the cut costs

Splitting a layer into 1 km files costs bytes in two places: each file is its own small gzip stream (it learns its
statistics from a thousand rows rather than a hundred thousand), and the rows' places in the layer have to be kept. Measured on
the same rows, the layer packed whole against cut into tiles (bytes of the gzip'd files; `GEO.<layer>` cut one layer at a time,
`node tools/tile-pack.mjs` through `packTile`):

| Layer | Rows | Tiles | Whole | In tiles | |
|---|---|---|---|---|---|
| buildings | 140,548 | 168 | 1,494,778 | 1,811,669 | +21.2% |
| street trees | 180,125 | 170 | 1,075,420 | 736,351 | -31.5% (sorted by place, no order kept) |
| curb islands | 7,374 | 171 | 424,197 | 482,431 | +13.7% |
| parks, woods, water | 7,358 | 181 | 392,046 | 453,305 | +15.6% |
| roads | 20,412 | 190 | 318,455 | 391,166 | +22.8% |
| **all five** | | | **3,704,896** | **3,874,922** | **+4.6%** |

(The detail map, 57 tiles with buildings: +2.6% over the same five layers.) Cutting the other layers the plan lists costs more
still (points of interest +31%, signals +43%, the small ones more: a file of a hundred rows is mostly its own overhead), which is
why they stay whole until their step. The plan's `3%` gate assumed the pieces add up to the whole; they do not, by
the 4.6% above, and the street trees' sort is what brings the total back (without it the five layers cost +17%).

## The step 3 gate, measured

Paired cold runs on the Mac mini (`gpu2-local`, `tools/load-timing.mjs`, plan `tools/load-plans-streaming-tiles.json`: A the main of 28 November
`6373e3f0`, B this branch; real-site headers, brotli on JS and JSON only, as Cloudflare serves; 1600x900 and the phone profile
(412x915, x2.625, 4x CPU, `quality=low`); `liveDate=2026-11-26`; three rounds each, alternating; production transcription and other
agents were using the mini, so the times are relative):

| | Ready, A (before) | Ready, B (tiles) | Data bytes A | Data bytes B | Requests A / B |
|---|---|---|---|---|---|
| Desktop | 22.74 s (22.60 to 23.30) | 22.68 s (22.63 to 22.83) | 6,412,372 | 6,602,439 (**+2.96%**) | 300 / 838 |
| Phone profile | 37.03 s (36.79 to 37.16) | 37.10 s (36.97 to 37.17) | 2,636,913 | 2,678,489 (**+1.58%**) | 271 / 478 |

Data bytes: before, the database file plus the sidewalks, traffic data and timetable scripts as served (brotli); after, the index,
the far file and every tile file plus `js/tile-loader.js` and `js/tile-codec.js`. Ready: within 0.5 s (-0.06 s and +0.07 s).
The desktop figure is 0.04 points under the gate: the street trees' sort is what gets it there (the five cut layers cost +4.6% on
their own, and the sidewalks, traffic data and timetable packed into the far file save 138 kB against their brotli'd scripts (918,876 packed, 1,056,981 as served)).
Pictures: eight same-camera stills (downtown, High Park, Rosedale, east and north of the map, the skyline and the Don Valley and High
Park from the air) against the main, `tools/stills-diff.mjs`: 0.25 to 4.2% of pixels differ by more than 8 of 255, and the differing
pixels are the moving things (the downtown car and bus), animated clouds, wind in the High Park grass and a button; no building,
road, ground or tree moves (the diff pictures of downtown, High Park and the east edge were looked at; the others differ by the same kinds of pixel). The phone profile's start (Sugar Beach) from the timing runs: 0.7 to 1.8%
of pixels, none more than 84 in a channel (clouds and dither). `tools/check-tier-shaders.mjs`: high, medium, low and phone clean.
`npm test` includes `tests/tiles-roundtrip.test.mjs` and `tests/tile-loader.test.mjs`.

## Sizes of the files

`tools/tile-coverage.mjs` writes these per tile; the table is the Eglinton map's (200 tile positions):

| Kind | Files | Total (bytes) | Median | 90th percentile | Largest |
|---|---|---|---|---|---|
| ground | 200 | 1,304,554 | 7,175 | 10,693 | 28,508 (-3,3, the lake's edge tile: the lake polygon) |
| buildings | 168 | 1,811,669 | 11,299 | 20,351 | 25,920 (6,-4) |
| trees | 170 | 736,351 | 4,349 | 8,144 | 10,712 (1,-5) |
| far | 1 | 2,574,443 | | | |
| index | 1 | 28,995 (8,661 gzip'd) | | | |

Downtown tile (0,-1) is 9.6 kB of ground, 16.6 kB of buildings and 4.5 kB of trees.

## The whole City (step 13)

`tools/frames/build-frame.mjs --frame tools/frames/city.json` builds the City frame's database, sidewalks, traffic data and
timetable from the same raw downloads the committed data comes from (the Geofabrik Ontario extract, the City's 3D Massing
2025, edge of roadway, sidewalks, poles, street trees, traffic counts, GTFS: [map-scale-measurements.md](map-scale-measurements.md)); then
`node tools/build-tiles.mjs --map city` cuts it with the same script and the same layers into `~/.cache/slop-toronto/tiles/city/`.
Nothing outside today's maps is in git or in the public snapshot.

**Upload.** `tools/build-site.mjs` copies that folder into `dist/data/tiles/city/` when `SLOP_CITY_TILES` names it, so the deploy's
`wrangler deploy` (the ship recipe's step 3) uploads the City's files with the site's other static assets: no new storage, no
new credentials, the same cache headers. The Workers static-assets limit is 20,000 files a version (free plan) and 100,000 (paid);
the City is about 1,600 files with the layers cut now, plus today's 1,585. A re-cut that changes every file's hash uploads
them all again. `~/.cache/slop-toronto/ops/ship-recipe.md` has the step.

Results, counts and the coverage report are in [streaming-tiles-city.md](streaming-tiles-city.md).
