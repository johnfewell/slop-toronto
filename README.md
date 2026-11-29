# Slop Toronto

Downtown Toronto and the waterfront in 3D, in the browser: walk, cycle, drive or fly from the Humber Bay Arch Bridge
along the lake to Sugar Beach, past the CN Tower and through downtown. Built with [three.js](https://threejs.org/)
WebGPURenderer and TSL on the engine of [Slop New York](https://github.com/mrdoob/slop-newyork) by mrdoob, by way of
its fork Abuja Tour. Best in a WebGPU browser (recent Chrome or Edge); without WebGPU it runs on WebGL2, without the
volumetric clouds ([why](docs/clouds-alpha7.md#webgl2-backend)).

**Live: https://sloptoronto.ca/explore**

![A Line 2 subway train crossing the Don Valley on the Bloor Viaduct's lower deck at golden hour](docs/images/hero-bloor-viaduct.jpg)

## What's in it

- **The TTC subway:** six-car trains cross the Don Valley on the Bloor Viaduct's lower deck and run through
  the open cuts in the west end (Runnymede to High Park, Keele past Vincent Yard). 27 stations have their stairways on
  the street and the TTC insignia pylon at 86 entrances, each with the station's name, lines and accessibility.
- **Ride a streetcar:** choose **Ride the 504 along King** in Sights, or walk/cycle to an open streetcar at a stop and press **E**. Use **V** for seat/chase views, and **E** to request a stop or get off with the doors open. Touch and gamepad controls work too.
- **Ride the subway:** choose **Ride the subway across the Don Valley** in Sights, or enter at Castle Frank or Broadview. Board, cross the viaduct, get off at the other station and return to the street. Change platforms for the return journey. The first route has procedural station and train interiors. Or **Ride the subway under Yonge**: Line 1 from Queen to King, walking down from the street stairs to the platforms and back up ([the topology and depths](docs/subway-topology.md)).
- **Streetcars and GO trains:** TTC streetcars on the real streetcar network (no buses on streetcar routes), and GO
  trains on real bridges and embankments over the streets, from OpenStreetMap. Union Station has an open train shed
  over its platforms, and Strachan Avenue dips under the tracks in a cutting.
- **Toronto's cycling network:** the City's bike lanes, cycle tracks (Bloor, Richmond & Adelaide, Sherbourne,
  University...) behind their curbs & flexi-posts, green crossrides, sharrows, and the multi-use trails, the Martin
  Goodman Trail's red asphalt past Sugar Beach among them, from City of Toronto Open Data; the traffic keeps out of
  them, and both maps show them.
- **Street furniture from the City's data:** the City of Toronto's park name signs at 240 parks, each with its own
  name and address, plus hydrants, bike rings, transit shelters, litter bins and post boxes where the City says they stand.
- **Public art and heritage:** search the City's public art inventory (title, artist, year, where to find it) and
  its Heritage Register (status, by-law, dates), with a stand-in marker at each outdoor work and two simplified
  public-domain monuments, the Old City Hall Cenotaph and the Fort Rouillé obelisk
  ([how they were chosen](docs/public-art-heritage.md)).
- **CaféTO patios:** the summer's curb lane platforms and sidewalk cafés on Ossington, Queen West, College, Dundas West,
  King West, the Danforth and more, placed from the City's CaféTO permits by its own clearance rules
  ([how they are placed](docs/cafeto-patios.md)).
- **Parked cars:** about 10,800 cars at the curbs where the City's parking by-laws, permit areas and pay stations allow
  it: along Euclid and Palmerston, Roncesvalles' paid curbs, but never in King's streetcar lanes. They are clear of
  hydrants, corners, crossings, stops, bike lanes and patios, solid to the player, and kept out of the traffic's way
  ([how they are placed](docs/parked-cars.md)).
- **Sky and sound:** Toronto's own sky: the app opens with the sun where it stands right now and the cloud, fog, rain
  or snow Pearson reports ([live sky](docs/live-sky.md)), under volumetric clouds; golden hour, midday, sunset and night
  stay a click away. And a city that sounds like one: traffic, streetcars, the lake.

![The Osgoode pylon at dusk, a park sign at Trinity Bellwoods, Strachan Avenue's underpass, Line 2 by Vincent Yard](docs/images/grid.jpg)

## Run it

No build step for development: `npm run dev` (or `node tools/dev-server.mjs`) and open
`http://127.0.0.1:5530/` (landing page) or `/explore.html` (the city).

Biidaasige Park: [open the live park arrival](http://localhost:5530/explore.html?map=detail#park=biidaasige&mode=walk)
or choose **Sights → Biidaasige Park**. The play structures, seven photo-registered Dodem animals and mapped infrastructure
are being checked in the live build; [source coverage and remaining work](docs/biidaasige-park.md) stays explicit.

The dev server sends `Cache-Control: no-store` and automatically reloads open tabs when app HTML, JS or CSS changes.
The city saves its safe player location on reload. Use this server rather than Python's generic file server; the
latter does not disable caching or notify already-open tabs. A tab opened before the dev server change needs one
reload to load the live-reload client.

Passenger travel: [streetcar controls and implementation notes](docs/streetcar-riding.md),
[subway controls and implementation notes](docs/subway-riding.md), and the full
[streetcar](docs/streetcar-riding-spec.md) and [subway](docs/subway-riding-spec.md) designs. The latest engine integration is recorded in
[the upstream sync notes](docs/upstream-sync.md).

Material layers: [clear coat on vehicles, water coats on wet roads, sheen on clothes](docs/material-layers.md), after Ben Houston's
Slop New York lighting; `?coat=0` turns them off for an A/B.

Camera movement: [interactive cycling/driving follow and the optional CN Tower two-shot](docs/camera-rig.md),
including the legacy comparison toggle, collision contract and repeatable checks.

Developer diagnostics: [bounded frame measurements and owned-resource accounting](docs/adoption-measurements.md),
including the `gpu2` capture recipe and the distinction between functional captures and an idle performance baseline.

## Test

`npm test` runs the default suite (`node --test tests/*.cjs tests/*.mjs`). It needs only a clean `npm ci`: the tests
use the committed Toronto geodata, stub the network (the Overpass downloader is tested against a fake `curl`) and
never read the raw downloads in `~/.cache/slop-toronto` or `tools/data/`. Tests with an external prerequisite report
as skipped, with the reason, when it is missing:

- **Raw geodata:** `npm run test:geodata` rebuilds the city database from the raw downloads into a temporary
  checkout and checks that `js/toronto-geodata.js`, `data/toronto-geodata.bin` and `js/toronto-geodata-ids.js` come
  out byte for byte the committed files (about a minute). It reads `GEO_DATA` (default `~/.cache/slop-toronto/osm-ids`)
  and `PROPS_DATA` (default `~/.cache/slop-toronto/raw`); `npm test` skips it unless both are set.
- **Headless browser UI:** the photo and postcard UI tests run in Playwright's Chromium with the GPU disabled. They
  skip until it is installed (`npx playwright install chromium`).
- **WebGPU:** rendering and capture checks are not part of `npm test`; run them on the Mac mini through `gpu2` (see
  [the capture recipe](docs/adoption-measurements.md)). `gpu2` copies each named run's output back to
  `$GPU2_REVIEW_DIR/<gpu2 name>/` (on John's laptop, `review/gpu2/` in the ride-anywhere-geo checkout). The docs
  write capture folders that way, and `tools/massing-baseline.sh` reads `GPU2_REVIEW_DIR` (or `RESULTS`) from the
  environment.
- **Frame-time chart for perf reports:** attach a frame-time chart to any report that says a load, a streaming step or a
  new feature changed how smooth the game is. Record the frame intervals with the `frame-times` shot, then draw them:

  ```sh
  # on the mini, one run per build and profile (CAPTURE_TAG names the output; FT = frame times)
  gpu2-local <name> -- env CAPTURE_ROOT=dist CAPTURE_PORT=<port> CAPTURE_CDN_CACHE=1 CAPTURE_UNCAPPED=1 \
    CAPTURE_TAG=phone-after CAPTURE_FT_SECONDS=20 CAPTURE_VIEWPORT=412x915 CAPTURE_DPR=2.625 CAPTURE_MOBILE=1 \
    CAPTURE_CPU_THROTTLE=4 'CAPTURE_QUERY=?quality=low&autoscale=0&time=midday' \
    node tools/capture.mjs tools/shots/frame-times.json
  # on the laptop: one panel per file, or --overlay for before/after in one panel
  node tools/frame-time-chart.mjs --overlay --label before --label after out.png phone-before-frame-times.json phone-after-frame-times.json
  ```

  `tools/shots/frame-times.json` records every frame's interval with `requestAnimationFrame` after the city is ready,
  for `CAPTURE_FT_SECONDS` seconds (default 20), or until a page expression is true plus `CAPTURE_FT_TAIL_SECONDS`
  (default 4) when `CAPTURE_FT_WAIT_FOR` is set, e.g. `CAPTURE_FT_WAIT_FOR="CITY.parkDetail.state==='built'"`.
  Any module can add a named event to the chart with `window.__ftMark?.('name')` (capture runs define the hook; in the
  real game the optional call does nothing). The chart draws each mark as a dashed line; `--marks a,b` keeps only some.
  `node tools/frame-time-chart.mjs` takes `--overlay`, `--label`, `--title`, `--marks`, `--max-ms`, `--x-label`,
  `--width` and `--panel-height` (see the top of the file), reads any number of metrics JSON files and writes a PNG.
  Run before and after back to back on the same mini and say so: frame times from a shared mini are relative
  evidence, not budgets.
  For the late build (the traffic and transit layer built after the first frame, docs/start-up-load.md),
  `tools/shots/late-frame-times.json` records the 60 s after ready with the late build's steps over 3 ms and the frames each one
  fell in, and `tools/late-frame-pair.sh <phone|desktop> <round> <port> <arm=built folder>...` runs one round of builds back to
  back (the phone profile is the recipe above); `node tools/frames/road-network-bench.mjs --steps` times the road network's
  steps in node, a slice of 2 ms of CPU time (the phone profile's 8 ms, four times slower) at a time.
- **Shader check on every quality tier:** a shader that breaks on one tier only (the medium tier's shore water, whose
  fragment shader had an empty struct, so its render pipeline was invalid) passes `npm test` and every high-tier capture.
  `tools/check-tier-shaders.mjs` loads the built page on the mini at high, medium, low and phone (low in a 412x915 touch
  viewport), visits three views on each (downtown, the Island beach shore, High Park) and exits 1 when the console shows
  a WebGPU shader or pipeline error. It ignores 404s (the capture server has no `/live/...` routes) and Three.js
  deprecation warnings. It takes 4 to 5 minutes of mini time and keeps each tier's console log and three frames:

  ```sh
  npm run build
  gpu2-local <name> -- env CAPTURE_ROOT=dist CAPTURE_PORT=<port> CAPTURE_CDN_CACHE=1 CAPTURE_NAVIGATION_TIMEOUT_MS=180000 \
    node tools/check-tier-shaders.mjs            # --tiers medium,low runs some tiers only
  ```

  `tests/tier-shader-check.test.mjs` pins what counts as an error, using the medium-tier bug's own console lines.
- **No local paths:** `tests/no-local-paths.test.mjs` fails if a tracked file that the public snapshot publishes names
  a laptop home folder (anything under `/Users`) or a machine's local host name (a Bonjour `.local` or Tailscale
  `.ts.net` name). Write such locations as `$GPU2_REVIEW_DIR/…`, `~/.cache/…` or a description instead.

A failing test is a regression or a recorded bug: the suite does not mark known failures as skipped.

## Publish

The site is static. `npm run build` regenerates the cloud module from the locked installed packages, then writes
`dist/`: the two pages, assets and only
the scripts they load, followed through their imports. JS and CSS receive automatic SHA-256 content fingerprints
such as `js/main.012345abcdef.js`. The build rewrites page, lazy-import and debug-script URLs; a dependency change
also invalidates its importer's filename. Identical builds keep identical URLs, and unchanged geodata stays cached
across unrelated code edits. `dist/asset-manifest.json` records the source-to-output mapping and build ID.

These are fingerprinted individual files, preserving the existing ordered scripts and lazy modules. The build does
not combine the app into one bundle. Manual `?v=` bumps are no longer needed. HTML, the manifest and unhashed media
revalidate on each use; fingerprinted code is immutable and cacheable for a year. Those policies are explicit in
`dist/_headers`, following [Cloudflare's static-asset header rules](https://developers.cloudflare.com/workers/static-assets/headers/).
Cloudflare serves `dist/` as a Worker's static assets (`wrangler.jsonc`):

- **Production** is deployed from `main` (since 2026-10-29; the old `release` branch is retired). The Cloudflare
  Worker is deployed manually with Wrangler; its dashboard has no Git build connected, so merging alone does not
  publish the site. It serves sloptoronto.ca and www; the old workers.dev address redirects its pages there.
- The static-asset server ignores `Range` (it sends the whole file as 200), and Safari / iOS won't play a `<video>`
  without byte ranges, so the landing clips (`/assets/site/clips/*`) go through the Worker first, which answers
  ranges with 206 (`worker/range.js`). Check after a deploy that both a HEAD and a GET answer
  `206` with `Content-Range: bytes 0-1023/811367` (the file's real size, never `*/0`):
  `curl -sI -H 'Range: bytes=0-1023' https://sloptoronto.ca/assets/site/clips/cinesphere.mp4` and
  `curl -s -D - -o /dev/null -H 'Range: bytes=0-1023' https://sloptoronto.ca/assets/site/clips/cinesphere.mp4`.
- Deploy, from a clean checkout of `main`: `npm ci && npm run build && npx wrangler@4 deploy`. The multiplayer rooms
  are a separate Worker (`rooms/wrangler.jsonc`); deploy them only when `rooms/` changes.
- `node tools/build-site.mjs` alone assembles the already-generated scripts without installing or rebuilding dependencies.

Cloud library and renderer: [alpha.7 on stock three.js r187, integration and verification](docs/clouds-alpha7.md).

Cache regression checks: `node --test tests/site-cache.test.mjs tests/boot.test.cjs`. The GPU runner also verifies
that editing CSS reloads the real city and preserves the player (`GPU2_LOCK_WAIT=60 gpu2 slop-toronto-subway -- node tools/check-dev-reload.mjs`).

## License and data

The project code is open source under the [MIT License](LICENSE). Data, models and third-party code keep their own
licences: see [CREDITS.md](CREDITS.md). In short: City of Toronto Open Data (Open Government Licence – Toronto),
© [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL; the built city database
`data/toronto-geodata.bin` / `js/toronto-geodata.js` is ODbL too; the binary also carries the City's mapped poles and
the parked cars placed from its by-laws, OGL – Toronto), AWS Terrain Tiles (SRTM). The ROM model is not under the MIT License.

## Rebuild the city data

`node tools/build-geodata.mjs` rebuilds the city database from the raw downloads (`tools/fetch-*.mjs`: OSM via
the Geofabrik Ontario extract and GDAL, the City of Toronto Open Data sets, AWS terrain tiles), with `GEO_DATA`
pointing at the downloaded folder (`~/.cache/slop-toronto/osm-ids`, see [docs/geodata-ids.md](docs/geodata-ids.md#raw-data-cache)).
It writes `data/toronto-geodata.bin`, which the site loads (a lossless packed binary, 2.2 MB, read by
`js/geodata-loader.js` into the same `window.CITY.GEO`, with the mapped poles of `js/toronto-poles.js` and the parked cars
of `js/toronto-parked-cars.js` packed beside it as `window.CITY.POLES` and `window.CITY.PARKED_CARS`; it sets the file's
hash in `explore.html`. `node tools/pack-geodata.mjs` repacks it from the three committed scripts without the raw
downloads, and `tools/build-poles.mjs` and `tools/build-parked-cars.mjs` do so after writing theirs),
`js/toronto-geodata.js`, the same object as a script for the node tools and tests, and `js/toronto-geodata-ids.js`, the
durable source IDs of its places and buildings ([docs/geodata-ids.md](docs/geodata-ids.md);
`tools/check-geodata-ids.mjs` proves they survive shuffled inputs). `--out <file.js>` writes elsewhere, with the binary
and the IDs beside it and `explore.html` untouched; `--bin` and `--ids` name those two separately, `--poles` and
`--parked` the scripts to pack. A rebuild from the
same inputs is byte-identical (`npm run test:geodata`); `tests/geodata-binary.test.mjs` checks the binary and the
scripts agree on every value, and that the committed binary is the committed scripts packed.
The City's physical sidewalks are their own file too: `node tools/fetch-sidewalks.mjs` caches the City's polygons in
`~/.cache/slop-toronto/raw/sidewalks`, then `node tools/build-sidewalks.mjs` clips them to the curb islands and writes
`js/toronto-sidewalks.js` (GDAL's `ogr2ogr` with SpatiaLite; rebuild it whenever the geodata's islands change, see
[sidewalk polygons](docs/sidewalk-polygons.md)).
The subway (lines, stations, street entrances) is its own file: `node tools/build-subway.mjs` writes
`js/toronto-subway.js` (`tools/fetch-osm.mjs` with `ONLY=rails` and `ONLY=subway` fetch its inputs). Then `node tools/build-subway-topology.mjs` writes
`js/toronto-subway-topology.js`, the stations, platforms, track segments and rides, from the committed files
([docs/subway-topology.md](docs/subway-topology.md)).
The Don Valley terrain pilot (`explore.html?donvalley=1`: the real valley under the Bloor Viaduct, Castle Frank and
Broadview below the street) is its own file: `node tools/build-don-valley.mjs` writes `js/don-valley-data.js` from the
Ontario GTA 2023 lidar DTM tiles (`node tools/fetch-don-valley-dtm.mjs` puts them in
`~/.cache/slop-toronto/raw/ontario-dtm-gta2023`) and the committed geodata ([docs/don-valley-terrain.md](docs/don-valley-terrain.md)).
The High Park terrain (on by default: the park's plateau, the slope down to Grenadier Pond, its ravines and each pond
at its own level) shares that pilot's runtime: `node tools/build-high-park.mjs` writes `js/high-park-data.js` from the
same lidar's High Park tiles (`node tools/fetch-don-valley-dtm.mjs --region high-park`)
([docs/high-park-terrain.md](docs/high-park-terrain.md)). `?donvalley=1` adds the Don Valley beside it.
