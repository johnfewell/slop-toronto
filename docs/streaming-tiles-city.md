# The whole City as tile files (streaming plan, step 13)

Built 28 November 2026 (bead `jf-34y`, parent `jf-059`). How the files are cut and read: [streaming-tiles.md](streaming-tiles.md).

## What was built

1. `node tools/frames/build-frame.mjs --frame tools/frames/city.json --out ~/.cache/slop-toronto/frames/city --heap 24576 --skip massing-bin`
   (the City's box, 922.1 km², the same raw downloads and tools as the Eglinton frame). Steps and cost on the laptop (one thread
   each): OSM clip from the Geofabrik extract 204 s (7.7 GB peak), roadway 3 s, **database 2,115 s (11.9 GB peak)**, poles 10 s,
   pack 24 s, sidewalks 80 s, traffic data 19 s, signal plan 33 s, subway 1 s. The database build is the one the plan wanted windowed
   (its 1 m block raster is 42,301 x 21,801 cells); it ran in one piece at 11.9 GB, which fits the laptop, so the windowed mode was
   not written. The memory is the reason it would be needed on a smaller machine, and the reason to prefer it later.
2. The TTC timetable needs two things the default run does not have: `TORONTO_DATA_CACHE=~/.cache/toronto-data` (the pinned
   GTFS edition S1000544 is in the shared cache; the repo's own download is the older S1000542, which the build refuses), and
   `--allow-unreviewed` for the three shapes the plan named: 165 d0 (a shape strays 29 m from the longest), 96 d0 twice (212 and
   213 m). Each is kept as one pattern on its longest path. They are not reviewed variants (`tools/data/transit-variants.json` is not
   changed): nothing in the game's own frames needs them. Result: 204 routes, 636 patterns, 17,926 stops. The subway topology
   builds, with two platform pairs on different track chains (Bay to St George, Bloor-Yonge to Bay: a gap in the source, as in the
   other frames).
3. `node --max-old-space-size=16384 tools/build-tiles.mjs --map city` (24 s, 1.6 GB peak) writes `~/.cache/slop-toronto/tiles/city/`
   from that frame: the same layers as today's maps, the same script. `node tools/tile-coverage.mjs --map city` writes the report
   ([streaming-tiles-city-coverage.csv](streaming-tiles-city-coverage.csv): a row per tile).

## Numbers

| | Count |
|---|---|
| Tile positions with anything | 835 (836 in the coverage report counts one more by the pois and signals, which are not cut) |
| Tiles with buildings / street trees / curb islands / roads | 773 / **702** / 767 / 817 |
| Files | 2,309 (833 ground, 773 buildings, 702 trees, the far file) and the index |
| Bytes | ground 4,907,114, buildings 5,902,959, trees 2,797,675, far 6,994,488, index 121,145 (33,981 gzip'd): **20.6 MB**, against the City database's 17.1 MB |
| A tile (median, 90th percentile, largest) | ground 6.1, 9.0, 28.5 kB; buildings 7.5, 14.7, 25.9 kB; trees 4.0, 7.4, 10.7 kB |
| Rows | 449,393 buildings, 673,376 street trees, 27,951 curb islands, 17,439 parks, woods, water and land-use polygons, 77,892 road pieces, 43,502 points of interest, 15,990 signals, 3,759 decks |
| The data script | 24 s and 1.6 GB for the cut; the frame build before it 2,494 s (41.6 minutes) in all, 2,115 s of it the database |

The 702 tiles with street trees is the count the plan gave for tiles with a building in the City (it counted the massing's tiles). The
frame's own building rows fall in 773 tiles: 449,393 rows against the massing's 428,600 parts, so the frame holds buildings
beyond the City's edge, in the box's corners; where they come from was not traced.

**What was filled with defaults.** Of 27,951 curb islands: 16,033 have the City's own sidewalk polygons, 1,838 OpenStreetMap footways
(synthesized), 4,017 no sidewalk wanted (parks, cemeteries, highway loops, service yards) and **6,063 (21.7%) the fixed 4.6 m band**.
That is worse than today's desktop map (818 of 7,374, 11%) and than the 7% the plan quoted; the outer City has fewer mapped sidewalks.
The corners of the box outside the City (Mississauga, Vaughan, Markham, Pickering) have OpenStreetMap roads and land use and no
massing buildings, street trees or poles; 38 tiles with more than 50 buildings have no street trees (the City's inventory is of
street trees, so industrial and large-lot areas are thin), one tile with buildings has no curb island. Layers not built outside today's
maps, as the plan said: parked cars, patios, storefront signs, public-art markers, tennis and rinks, the special sites (High Park,
the Island, Biidaasige, Port Lands, the waterfront), the drawn house presets and the Rosedale lidar houses.

## Looking at it

The game cannot open outside today's map until the runtime steps, so these are plan views drawn by `tools/tile-plan-view.mjs` from the
tile files alone (the debug path: `js/tile-codec.js` reads them, nothing else; streets in white, curb islands grey, buildings by
height, street trees as dots, parks and water). 3 km a side, 2 m a pixel:

- Etobicoke, Kipling and Dundas (x -12311, z -2589): [streaming-tiles-etobicoke.png](images/streaming-tiles-etobicoke.png)
- North York, Yonge and Sheppard (x 1327, z -13076): [streaming-tiles-north-york.png](images/streaming-tiles-north-york.png)
- Scarborough Town Centre and Highway 401 (x 13685, z -11122): [streaming-tiles-scarborough.png](images/streaming-tiles-scarborough.png)

A drive and a walk through them in the game itself, as the plan wants, waits for step 12 (a drive over unbuilt tiles is the soak
test of steps 4 and 12). What this step proves is that the data is there, cut and complete: about 10,000 buildings, 1,500 to 2,500
road pieces and 6,000 to 14,000 street trees in each 3 km view.

## Upload

The files go up with the deploy as ordinary static assets: `SLOP_CITY_TILES=~/.cache/slop-toronto/tiles/city npm run build` copies them
into `dist/data/tiles/city/`, `wrangler deploy` uploads them (2,310 files with the index; the site is 1,585, so about 3,900 of the
20,000 a version the free plan allows), the `/data/*` headers (immutable, the hash is in each name) apply. Nothing else is needed: no
bucket, no credentials. The ship recipe has the step. The public snapshot never has the folder.
