# Rosedale leftovers: ivy, cars in drives, front gardens and stoops, the wall near the kerb

Bead `jf-ykz`, 2026-11-28. After the streetscape parts ([docs/rosedale-streetscape.md](rosedale-streetscape.md)) and the front yards ([docs/front-yards.md](front-yards.md)), John chose to do the four things that were left.
His photographs are private and are not in this repository; the side-by-side sheets with them are in his private review folder (`slop-toronto-updates/2026-11-28-rosedale-leftovers/`).

## 1. Ivy on house walls

About 22% of Rosedale's brick houses (30% of the grand ones) have ivy or Virginia creeper on the brick (`ivy` in `planHouse`, from `stream(house id, 'ivy:wall')`, so a house is the same on every load). The flag rides in the wall paint's
`w` (`+ 8`, beside the glass style in the fraction and `+ 2` on brick), so there is no new geometry, attribute or draw call. The wall shader (`js/tsl-materials.js`, the rendered facade, the `footprintLocal` branch)
covers patches of the wall that start at the ground and thin out up to about 9 m (a big noise), speckled in leaf clumps (two noise scales, kept to their mean once a clump is under a pixel, so it does not shimmer):

| Season | What the wall shows |
|---|---|
| Summer | dark to mid green leaves over the brick |
| Autumn | the same patches turning red and orange with `uAutumn` (the page's autumn colour), most of the way by mid October |
| Winter (`uLeaf` near 0) | bare stems: thin dark vines on the brick, about a third of the summer cover |

Window openings are drawn over it, as before. The bays and the wing of an ivy house carry the flag too.

## 2. Cars in drives

`js/driveway-cars.js`, started from `js/main.js` after the parked cars. A yard that has a paved drive plans where up to two cars stand on it (`stats.cars` in `planYard`: from 0.9 m inside the lot line, nose in or out, one car, or now and then two nose to tail
where the drive is 11 m or more; Rosedale 75% of drives, the grand houses 85%, 10 to 20% in the Annex, Cabbagetown, the east end and the Beaches, 40% in the post-war suburbs). Never on the lawn, never past the front wall of a front-yard pad.
The cars are the parked cars' own: the body and the paint come from `window.CITY.parkedCarCodec.drawParkedCar` of the car's place, drawn instanced (one `InstancedMesh` for each body kind and detail, 384 at most each) with the traffic's bodies and the parked cars' materials,
the full model within `Q.parkedNear` and the stand-in out to `Q.parkedFar`, picked again when the camera has moved 2 m or turned. The list is read again as yards plan. `?drivewaycars=0` leaves them out.
The garage doors the house presets draw are closed quads, so no car stands in front of an open one. The cars in drives are not solid for the player (the parked cars at the curb are).

## 3. Front gardens and stoops

In `js/front-yards.js` and its material (kind 17, `mound`):

- **Flower beds.** In the beds along the front wall and each side of the walk, a low dome of perennials (25 triangles, a ragged leaf edge cut by the material) every 0.75 to 0.95 m, in one or two colours a house (pink, red, purple, white, yellow, orange, blue, rose). In summer: leaves and flowers; in autumn: dry, brown, with dark seed heads; from the leaves' fall: gone (the bed's mulch, or its snow). Rosedale 62% of houses with a bed (the grand ones 72%).
- **Planters.** A pair of urns (stone, terracotta, black, glazed blue; 16 triangles each) on the stoop's slab or at the foot of a porch's steps, holding either a flower clump (the same seasons) or a clipped evergreen ball (green all year, a snow cap in winter). Rosedale 42% of houses (grand 55%).
- **Stoops.** A Rosedale house stands on a raised ground floor: its stoop slab is three risers up (0.54 m; 0.72 m on the grand houses; was 0.36 m for every house), with two (or three) treads of stone down to the walk, each a little wider than the one above, and cheek walls beside them on 55% (70%).
  The treads are in the yard's mesh (`stoopSteps`); the slab is in `planHouse` with the other stoops, and a portico gets its treads too.

A yard is 499 triangles on average now (434 before).

## 4. The wall at the curb in the snow view

The snow photograph of Chestnut Park shows open lawn from the kerb to the houses; the page stood an iron fence on a stone plinth 4 to 5 m behind the kerb along one house. A lot line is the parcel's front line, 5.8 m behind the kerb on median, but the style rule drew a stone wall, brick wall, iron fence or picket on it
on seven houses in ten. Now:

- a stone, brick, iron or picket lot line within **5.2 m of the kerb** (and a hedge within 4 m) is not drawn: that yard is open lawn (the kerb is found by marching out from the lot line over the frontage, the same walk the boulders use);
- Rosedale's odds of a wall or a fence on the lot line are lower: nothing 41% (was 29%), stone 16% (was 22%), iron 10% (was 14%); the grand houses nothing 32% (was 23%), stone 22% (was 28%), iron 13% (was 16%).

## Pictures

Same cameras before (origin/main `03a26491`) and after, 1600 x 900 on the Mac mini. The sheets with John's photographs are in his private review folder (`slop-toronto-updates/2026-11-28-rosedale-leftovers/`).

![Chestnut Park, 22 November, after: open lawn where the fence stood](images/rosedale-leftovers-chestnut-park-snow-after.jpg)

![Ivy, July](images/rosedale-leftovers-ivy-july.jpg)

![Ivy, October](images/rosedale-leftovers-ivy-october.jpg)

![Ivy, bare stems in snow](images/rosedale-leftovers-ivy-snow-bare.jpg)

![Flower beds, July](images/rosedale-leftovers-flowers-july.jpg)

![The same beds, October: dry](images/rosedale-leftovers-flowers-october.jpg)

![A car in a drive](images/rosedale-leftovers-car-in-drive.jpg)

![Planters, snow](images/rosedale-leftovers-stoop-planters-snow.jpg)

## Cost

Mac mini (Apple M4) through `gpu2`, shared with other agents' jobs (relative figures), 1600 x 900, uncapped, 20 s recordings at street level (the first 15% dropped), origin/main `03a26491` against this branch, alternated (round 2 had the branch first).
Mean ms, before -> after (budget +0.5 ms at street level):

| Place | Date | Round 1 | Round 2 |
|---|---|---|---|
| Chestnut Park | 22 Oct | 18.79 -> 18.79 (+0.00) | 18.51 -> 18.55 (+0.04) |
| Crescent Rd | 22 Oct | 16.68 -> 16.65 (-0.03) | 16.52 -> 16.68 (+0.16) |
| Chestnut Park | 26 Nov (bare) | 19.51 -> 19.44 (-0.06) | 19.50 -> 19.53 (+0.03) |
| Crescent Rd | 26 Nov (bare) | 16.93 -> 16.87 (-0.07) | 16.91 -> 16.84 (-0.06) |

Medians agree within 0.1 ms. The ivy runs only in an ivy house's pixels (an `If` on the wall paint's flag); the mounds are 25 triangles each; the cars are instanced.

![Chestnut Park, 22 October, round 2](images/rosedale-leftovers-frame-time-chestnut-fall.png)

![Crescent Rd, 26 November, round 2](images/rosedale-leftovers-frame-time-crescent-bare.png)

### On this laptop (2026-11-28, after merging origin/main `aa53a93d`; branch `144c1add`)

Apple laptop GPU, 1600 x 900, uncapped, 20 s at street level (first 15% dropped), main's build against this branch, two rounds in opposite order (round 2 ran the branch first). Mean ms, before -> after:

| Place | Date | Round 1 | Round 2 | Mean of both orders |
|---|---|---|---|---|
| Chestnut Park | 22 Oct | 11.80 -> 13.64 | 14.56 -> 10.93 | -0.9 |
| Chestnut Park | 26 Nov | 10.83 -> 10.98 | 13.57 -> 12.34 | -0.5 |
| Crescent Rd | 22 Oct | 12.33 -> 13.30 | 15.04 -> 13.44 | -0.3 |
| Crescent Rd | 26 Nov | 11.04 -> 10.74 | 13.89 -> 11.04 | -1.6 |

The laptop drifted by 2 to 3 ms between the first and second half of the run (whichever build ran second in a round was the slower one in round 1 and the faster one in round 2), so a single round cannot tell a 0.5 ms cost from the drift. Averaged over both orders the branch is not slower anywhere; the Mac mini pairs above (within 0.2 ms) are the tighter figure.

![Chestnut Park, 22 October, laptop round 1](images/rosedale-leftovers-frame-time-laptop-r1.png)

![Chestnut Park, 22 October, laptop round 2](images/rosedale-leftovers-frame-time-laptop-r2.png)

The tier shader check (high, medium, low, phone at three views) passes clean on the laptop. `npm test`: 1949 tests, 1 failure in the full run that passes alone (`tests/tile-loader.test.mjs`, a `performance.measure` timestamp from main's tile loader under load; not in this PR's code).

## What is still wrong

- Cars in drives are not solid; there is no car in a drive where the house has none (a drive is on about one house in six to ten).
- The raised stoop buries the bottom 0.2 to 0.4 m of the door the facade shader draws at ground level; a real raised ground floor would move the whole facade.
- Ivy is a wall tint, so it does not cover the window frames' edge or hang over the cornice, and the bays of a house take it only where the record is brick.
- Flowers are low domes in the bed's colour, not individual stems.

## Reproduce

```sh
node --test tests/front-yards.test.mjs
SHOTS=tools/shots/rosedale-leftovers.json ARMS="beforeFall afterFall beforeSnow afterSnow" bash tools/capture-rosedale-streetscape.sh   # on the Mac mini through gpu2
```
