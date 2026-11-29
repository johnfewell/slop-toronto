(function () {
// js/main.js
// Main entry point for Abuja, Nigeria's Federal Capital, in Three.js WebGPURenderer & TSL (three.js dev, see index.html)

const { THREE } = window.CITY;
const {
  pass,
  mrt,
  output,
  normalView,
  positionView,
  metalness,
  roughness,
  vec2,
  smoothstep,
  renderOutput
} = window.CITY.TSL;
const { ssr, fxaa, smaa } = window.CITY.PostFX;
// The quality tier, chosen before anything was built (quality.js): desktops draw everything, phones less
const QUALITY = window.CITY.QUALITY;
const { createPostProcessing } = window.CITY;
const { ClusteredLighting } = window.CITY.Addons;

const { getLocationLabel, isTypingInField } = window.CITY;
const { buildCityGrid } = window.CITY;
const { buildTerrain } = window.CITY;
const { buildLandmarks } = window.CITY;
const { buildCityBlocks } = window.CITY;
const { buildStreetDetails } = window.CITY;
const { createTourGuide } = window.CITY;
const { createTrafficSystem, createHighwayTraffic } = window.CITY;
const { buildRoadPaint } = window.CITY;
const { ThirdPersonControllerManager } = window.CITY;
const { TouchControls } = window.CITY;
const { GamepadControls } = window.CITY;
const { CameraSystem, CAMERA_PRESETS } = window.CITY;
const { LightingSystem } = window.CITY;
const { CityMapSystem } = window.CITY;
const { setupSceneCulling, updateSceneCulling } = window.CITY;

async function initApp() {
  // The start-up models' downloads (js/early-models.js): the scripts are all in, so they no longer compete with them, and the
  // build asks for each model long after this (the trees a third of the way in), when it is already here
  window.CITY.earlyModels?.start();
  // The drawn buildings (below, at 'massingData'): which pages want the sidecar and the presets files is known now, so their
  // download starts now, beside everything else the page builds, and is waiting when the buildings are made (js/massing-data.js
  // fetchData). Only the pages that load them; a phone, a low tier, ?map=detail and ?presets=0 fetch nothing more than before
  const galleryPage = new URLSearchParams(location.search).get('gallery') === 'presets';
  // The drawn buildings are on by default on the bigger desktop map (st-ndw9.21, John 2026-11-17: "just launch things"): the
  // sidecar and the presets files hold the downtown frame's buildings and the bigger map's geodata finds them again by row
  // (js/massing-data.js frameRow), so inside that frame the buildings are drawn and everywhere else they stay on their
  // boxes. ?presets=0 (or off) is the old look; a phone, a low tier and ?map=detail keep today's page (?massing=1 asks for it)
  const loader = typeof cityAppScripts !== 'undefined' ? cityAppScripts : null;
  const presetsArg = new URLSearchParams(location.search).get('presets');
  const drawnByDefault = !!loader && loader.cityMap === 'eglinton' && loader.cityDesktop === true && presetsArg !== '0' && presetsArg !== 'off';
  if (new URLSearchParams(location.search).get('massing') === '1' || galleryPage || drawnByDefault) {
    window.CITY.EARLY_FETCH = new Map();
    Promise.all([import('./massing-data.js'), import('./building-presets.js'), import('./building-presets-debug.js')]).then(([md, bp, bd]) => {
      const want = [md.MASSING_URL];
      if (presetsArg === null || presetsArg === 'draw' || presetsArg === '1' || presetsArg === 'debug' || galleryPage) want.push(bp.PRESETS_URL);
      if (presetsArg === null || presetsArg === 'draw' || galleryPage) want.push(bd.DEBUG_URL);
      if (!/^(0|off|boxes)$/.test(new URLSearchParams(location.search).get('roofs') || '') && presetsArg !== '0' && presetsArg !== 'off') want.push(md.HEIGHTS_URL);
      for (const u of want) window.CITY.EARLY_FETCH.set(u, fetch(u));
    }).catch(() => {});
  }
  // Rosedale-Moore Park's lidar box heights (js/rosedale-heights.js, jf-boq): a 4 KB file, asked for now, applied to the geodata's rows
  // just before the buildings are built. The bigger map only (the rows are its own); ?rosedaleHeights=0 keeps the City's heights
  const rosedaleHeightsReq = loader && loader.cityMap === 'eglinton' && new URLSearchParams(location.search).get('rosedaleHeights') !== '0'
    ? import('./rosedale-heights.js').then(async (rh) => ({ rh, layer: await rh.readRosedaleHeights(await fetch(rh.ROSEDALE_HEIGHTS_URL)) })).catch(() => null) : null;
  // The Rosedale-Moore Park pilot (js/rosedale-houses.js, jf-abm): the houses from their own outlines with lidar roofs, in place of their boxes. A 0.6 MB file
  // asked for now; merged into the massing rows just before the buildings are built. The bigger map on a desktop only (the drawn buildings' page);
  // ?rosedalePilot=0 keeps the boxes
  const rosedalePilotReq = drawnByDefault && new URLSearchParams(location.search).get('rosedalePilot') !== '0'
    ? import('./rosedale-houses.js').then(async (rp) => ({ rp, layer: await rp.readRosedaleHouses(await fetch(rp.ROSEDALE_HOUSES_URL)) })).catch(() => null) : null;
  // Live sky (live-sky.js, docs/live-sky.md): the mode the city opens in, and Pearson's latest reading, asked for now so
  // it arrives while the city builds (never waited on: 4 s at most, and the sky starts without it)
  const LIVE = window.CITY.LIVE_SKY;
  const liveStart = LIVE.resolveStartup({ search: location.search, webdriver: navigator.webdriver === true });
  // (a capture fixture's ?liveReading=1 condition comes the same way, already resolved, as a fetch that beat the build)
  const liveReading = liveStart.mode !== 'live' ? Promise.resolve(null)
    : liveStart.capture ? Promise.resolve(liveStart.lateCondition ?? null) : LIVE.fetchReading();
  // Biidaasige Park and the Port Lands (js/park-detail.js): their scripts load once the city is ready, unless the visit starts
  // in them (a saved position, a link, ?parkDetail=now), when they load now and are built with the city, as they always were
  const parkDetail = window.CITY.parkDetail;
  const parkDetailAtStart = !parkDetail || !parkDetail.scripts().length || parkDetail.startsInRegion();
  const parkDetailFetch = parkDetail && parkDetailAtStart ? parkDetail.load() : null; // (fetched while the renderer starts)
  if (!parkDetailAtStart) window.CITY.claimParkBaseEdits?.(); // (what the base city leaves out for them, from its first build)
  // The streaming scheduler (js/streaming.js): sites that build when the player comes near, a few milliseconds a frame
  window.CITY.streaming = window.CITY.streamingLib.createScheduler({ budgetMs: window.CITY.streamingLib.budgetFor(QUALITY.tier) });
  if (new URLSearchParams(location.search).get('stream') === 'all') window.CITY.streaming.siteMode = 'all'; // (every site asked for at once: the old page's build, for comparisons)
  const container = document.getElementById('canvas-container');
  const loadingOverlay = document.getElementById('loading-overlay');
  const loadingStatus = document.getElementById('loading-status');
  const loadingTrack = loadingOverlay ? loadingOverlay.querySelector('.loader-track') : null;
  const loadingFill = document.getElementById('loading-progress');
  // The loading bar sweeps while the city is being built (the main thread is busy) and fills as the shaders compile
  const setLoadingProgress = (p) => {
    if (!loadingFill) return;
    if (loadingTrack) loadingTrack.classList.remove('is-indeterminate');
    loadingFill.style.transform = `scaleX(${Math.min(1, Math.max(0, p))})`;
  };

  if (loadingStatus) {
    loadingStatus.textContent = `Initializing Three.js r${THREE.REVISION} WebGPURenderer & TSL Shaders...`;
  }

  // 1. Initialize Three.js WebGPURenderer with 32-bit float reversedDepthBuffer. MSAA & the render resolution (a share
  //    of the CSS pixels) by quality tier (quality.js). ?webgl=1 forces three's WebGL2 backend (same TSL, compiled to
  //    GLSL), to compare the two
  const renderer = new THREE.WebGPURenderer({
    antialias: QUALITY.aa === 'msaa',
    powerPreference: 'high-performance',
    reversedDepthBuffer: true,
    forceWebGL: new URLSearchParams(location.search).get('webgl') === '1',
    // ?gputime=1: GPU timestamp queries per pass, for profiling (window.__CITY_APP.gpuTimes())
    trackTimestamp: new URLSearchParams(location.search).get('gputime') === '1'
  });
  renderer.setPixelRatio(QUALITY.scale);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  if (QUALITY.shadowType === 'basic') renderer.shadowMap.type = THREE.BasicShadowMap;
  if (ClusteredLighting && !new URLSearchParams(location.search).has('nocl')) {
    // (max lights, screen tile px, depth slices, lights per cluster: the phone tier's coarser grid, quality.js)
    renderer.lighting = new ClusteredLighting(...QUALITY.clusterGrid);
  }
  container.appendChild(renderer.domElement);
  // ?hud=0: the interface hidden (css/style.css body.ui-hidden), for captures that should show the city, not the
  // controls. The same rule film mode uses; it changes nothing else, and the debug legend is hidden with it.
  if (new URLSearchParams(location.search).get('hud') === '0') document.body.classList.add('ui-hidden');

  // Appends a list one item at a time: the colliders and trees grow with the map, and spreading hundreds of thousands
  // of them into push() overflows the call stack (st-6m6l)
  const pushAll = (dst, src) => { for (const v of src) dst.push(v); };
  // Start-up phase timings (logged once as "[init] ...") to keep load-time regressions traceable
  let initTimings = [];
  let initMark = performance.now();
  // ?memlog=1: the JS heap after each phase too (Chrome's performance.memory), to see which phase holds what
  const memLog = new URLSearchParams(location.search).get('memlog') === '1' && performance.memory;
  const heapMB = () => { if (window.gc) window.gc(); return Math.round(performance.memory.usedJSHeapSize / 1048576); };
  const markInit = (label) => {
    const now = performance.now();
    initTimings.push(`${label} ${Math.round(now - initMark)}ms${memLog ? ` (${heapMB()} MB)` : ''}`);
    initMark = now;
    performance.mark(`init:${label}`); // (the load timing tool reads the first-frame and ready times from these: tools/load-timing.mjs)
  };

  await renderer.init();
  markInit('renderer');
  // The backend three chose: WebGPU, or WebGL2 (?webgl=1, or on its own where the browser has no WebGPU); what can't run
  // on WebGL2 reads it (the crowd's poses: pedestrians.js; the clouds ask their library: sky-clouds.js)
  window.CITY.RENDER_BACKEND = renderer.backend.isWebGLBackend ? 'webgl2' : 'webgpu';
  if (window.CITY.RENDER_BACKEND === 'webgl2') console.info('[renderer] WebGL2 backend (no WebGPU): the sky goes without volumetric clouds');
  // The clouds' atmosphere & clouds contexts go on the renderer before anything renders (sky-clouds.js)
  const skyClouds = await window.CITY.setupClouds(renderer);

  // 2. Build Scene & Physical Atmospheric Sky / PMREM IBL / 4096x4096 Shadow Lighting
  const scene = new THREE.Scene();
  const lightingSystem = new LightingSystem(scene, renderer);
  markInit('lighting');

  // --- Sites: places that build when the player comes near (js/streaming.js, docs/streaming-plan.md step 1) ---
  // A site is a fixed place with a bound, its scripts, a builder written as a generator and a mount. The scheduler runs the
  // builder a few milliseconds a frame (4 on a desktop, 3 on the medium tier, 2 on a phone), and the mount puts the built
  // pieces into the world on one frame that builds nothing: joined to the culling, warmed a few meshes a frame, then shown.
  // Biidaasige Park and the Port Lands were the first (st-nz3v, docs/park-detail-loading.md); their start-up path is unchanged
  // (parkDetailAtStart). ?stream=all asks for every site at once, as the old page built them.
  const streaming = window.CITY.streaming;
  const { STREAM_FRAME } = window.CITY.streamingLib;
  // Joins a stage's meshes to the culling and the shadow stand-ins (held visible while they warm), draws each at nothing a few a
  // frame so its pipelines and node state build while nobody can see them, then restores the counts on a frame of its own
  // (`cull: false`, `freeze: false`: a stage the page never put in the culling's roots or froze, High Park's, is left as it was)
  function* mountStageSteps(stage, mark = () => {}, { cull: joinCulling = true, freeze = true } = {}) {
    const roots = stage.children.slice();
    stage.updateMatrixWorld(true);
    const cull = joinCulling ? setupSceneCulling(scene, roots, lightingSystem.sunLight.shadow, { append: true, hold: true }) : null;
    if (freeze) for (const root of roots) {
      root.updateMatrixWorld(true);
      root.updateMatrixWorld = () => {}; // (as the city's: the static groups never move)
      root.traverse((o) => { if (o.isLight) staticLights.push(o); });
    }
    window.CITY.gateEmptyInstances(stage);
    stage.traverse((o) => {
      if (renderer.backend.isWebGPUBackend && o.isInstancedMesh) o.instanceMatrix = new THREE.StorageInstancedBufferAttribute(o.instanceMatrix.array, 16);
      if (!QUALITY.ssr) for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) m.mrtNode = null;
    });
    mark('culling');
    yield 'culling';
    const warm = [], ranges = new Map();
    stage.traverse((o) => {
      if (!(o.isMesh || o.isLine || o.isPoints) || !o.visible) return;
      warm.push({ o, fc: o.frustumCulled, count: o.isInstancedMesh ? o.count : -1 });
      if (o.isInstancedMesh) o.count = 0;
      else if (o.geometry && !ranges.has(o.geometry)) { ranges.set(o.geometry, { ...o.geometry.drawRange }); o.geometry.setDrawRange(0, 0); }
      o.visible = false;
      o.frustumCulled = false;
    });
    stage.visible = true;
    const PER_FRAME = 3;
    for (let k = 0; k < warm.length; k += PER_FRAME) {
      for (let j = k; j < Math.min(warm.length, k + PER_FRAME); j++) warm[j].o.visible = true;
      yield STREAM_FRAME;
    }
    for (let i = 0; i < 3; i++) yield STREAM_FRAME; // (let the last pipelines finish)
    mark(`warm ${warm.length}`);
    // the swap: nothing new to build this frame, only counts and visibility
    yield STREAM_FRAME;
    for (const w of warm) { if (w.count >= 0) w.o.count = w.count; w.o.frustumCulled = w.fc; }
    for (const [geometry, range] of ranges) geometry.setDrawRange(range.start, range.count);
    if (cull) window.CITY.releaseCullingHold(cull);
    return { warm: warm.length };
  }
  // A generator's units one a frame (the ground's materials: each one's shader builds on its next draw)
  function* onePerFrame(steps) {
    for (;;) {
      const r = steps.next();
      if (r.done) return r.value;
      yield STREAM_FRAME;
    }
  }
  const siteStage = (name) => {
    const stage = new THREE.Group();
    stage.name = name;
    stage.visible = false; // (nothing of it is drawn until it is built and joined to the culling)
    scene.add(stage);
    return stage;
  };


  if (loadingStatus) {
    loadingStatus.textContent = 'Building Toronto: Streets, Landmarks, the CN Tower & the Waterfront...';
  }

  // 3. Build Abuja's Ground & Terrain, Landmarks, Buildings, Street Details & Traffic
  const cityGrid = buildCityGrid(scene);
  // Lake Ontario in John's stylized water (lake-water.js)
  const lakeWater = window.CITY.setupLakeWater(scene, renderer, lightingSystem);
  markInit('cityGrid');
  const boroughs = buildTerrain(scene);
  // (the near terrain sinks 3 m under the street level: not over a road cut, which goes deeper; city-grid.js)
  scene.getObjectByName('Terrain')?.traverse((o) => { if (o.isMesh && !Array.isArray(o.material)) window.CITY.maskRoadCuts(o.material); });
  // Toronto layer: the rest of the city beyond the detailed one, on the terrain (surroundings.js)
  window.CITY.buildSurroundings(scene, boroughs.group, QUALITY);
  markInit('terrain');
  const { colliders: landmarkColliders } = buildLandmarks(scene);
  // the Humber Bay Arch Bridge, the Martin Goodman Trail over the Humber's mouth (humber-arch-bridge.js)
  if (window.CITY.buildTrailBridges) pushAll(landmarkColliders, window.CITY.buildTrailBridges(scene).colliders);
  // Distinctive waterfront beach furniture, anchored to the mapped park outlines.
  const waterfrontDetails = window.CITY.createWaterfrontDetails?.(THREE, scene);
  if (waterfrontDetails) pushAll(landmarkColliders, waterfrontDetails.colliders);
  const waterfrontPublicRealm = window.CITY.createWaterfrontPublicRealm?.(THREE, scene);
  if (waterfrontPublicRealm) pushAll(landmarkColliders, waterfrontPublicRealm.colliders);
  for (const build of [window.CITY.createWaterfrontBeachGround, window.CITY.createWaterfrontLandmarks, window.CITY.createWaterfrontMusicGarden,
    window.CITY.createWaterfrontHarbourfront, window.CITY.createWaterfrontMainBuilding, window.CITY.createWaterfrontConcertStage, window.CITY.createWaterfrontFerries, window.CITY.createWaterfrontIslandArrivals, window.CITY.createWaterfrontSherbourne, window.CITY.createWaterfrontBathurst, window.CITY.createWaterfrontBeachLandscape, window.CITY.createWaterfrontHtoLandscape, window.CITY.createWaterfrontHtoFirehall, window.CITY.createWaterfrontIslandAccess]) {
    const waterfront = build?.(THREE, scene);
    if (waterfront) pushAll(landmarkColliders, waterfront.colliders);
  }
  if (parkDetailFetch) await parkDetailFetch;
  const biidaasigePark = window.CITY.createBiidaasigePark?.(THREE, scene);
  if (biidaasigePark) {
    pushAll(landmarkColliders, biidaasigePark.colliders);
    const masked=window.CITY.maskBiidaasigeParkGround?.(scene,biidaasigePark.river,biidaasigePark.dogSurfaces,biidaasigePark.woodchipIsland,biidaasigePark.threeIsland) || 0;
    window.CITY.maskBiidaasigePlayIslandPaths?.(biidaasigePark.paths?.group,[biidaasigePark.woodchipIsland,biidaasigePark.threeIsland]);
    if(window.CITY.biidaasigeParkStats)window.CITY.biidaasigeParkStats.nativeGroundMaterialsMasked=masked;
  }
  // the Port Lands pieces: the silos and the bridge shells (js/portlands.js)
  let portLands = window.CITY.createPortLands?.(THREE, scene, { parkRing: biidaasigePark?.parkRing });
  if (portLands) pushAll(landmarkColliders, portLands.colliders);
  markInit('landmarks');
  // ?massing=1: every building from the City's 3D Massing polygons instead of its boxes (docs/massing-buildings.md;
  // js/massing-data.js and data/toronto-massing.bin are fetched only then, so normal play never loads them)
  // (?gallery=presets, the internal page that stands every building preset in a row, js/building-gallery.js, runs on
  // the polygon buildings and the drawn presets, so it implies both)
  if (new URLSearchParams(location.search).get('massing') === '1' || galleryPage || drawnByDefault) {
    try {
      // (the drawing's modules start loading now, beside the sidecar's download, not one round trip after another; they are only
      // asked for again below, which finds them already fetched. Only when the presets are to be drawn: ?presets=1 and debug need fewer)
      if (presetsArg === null || presetsArg === 'draw' || galleryPage) {
        import('./building-prototypes.js').catch(() => {});
        import('./building-presets.js').catch(() => {});
        import('./building-presets-debug.js').catch(() => {});
        import('./building-draw.js').catch(() => {});
        import('./roof-skeleton.js').catch(() => {});
      }
      // (js/massing-cells.js: the compact cell meshes buildings.js has built off the main thread, st-2nl.3)
      const [{ loadMassing }, cells, facadeEdges] = await Promise.all([import('./massing-data.js'), import('./massing-cells.js'), import('./facade-edges.js')]);
      window.CITY.MassingCells = cells;
      window.CITY.FacadeEdges = facadeEdges; // (st-2nl.6: ghost signs on exposed party walls, the faces storefront signs resolve to)
      const M = await loadMassing(window.CITY.GEO, undefined, { heights: !/^(0|off|boxes)$/.test(new URLSearchParams(location.search).get('roofs') || '') && !/^(0|off)$/.test(presetsArg || '') });
      window.CITY.MASSING = M;
      console.info(`[massing] data/toronto-massing.bin: ${M.bytes} bytes, ${M.records} records, decoded in ${M.decodeMs.toFixed(1)} ms, ` +
        `rows in ${M.expandMs.toFixed(1)} ms${M.error ? '; ' + M.error : ''}`);
      // ?massing=1&presets=1 or &presets=debug: attach every polygon record its prototype preset (js/building-presets.js,
      // js/building-prototypes.js). Only the flag fetches either module or the file; ?massing=1 alone never does.
      // (st-ndw9.19: ?massing=1 with no presets parameter is ?presets=draw; ?presets=0 or off is the old massing look, with
      // none of the presets files fetched. Every other value keeps its meaning: 1, debug, draw; the gallery implies draw)
      const presetsParam = new URLSearchParams(location.search).get('presets');
      const presetsOff = presetsParam === '0' || presetsParam === 'off';
      const presetsByDefault = presetsParam === null && !galleryPage;
      let presetsFlag = presetsOff && !galleryPage ? null : (presetsParam || (galleryPage ? 'draw' : null));
      if (presetsByDefault) presetsFlag = 'draw';
      // (the sidecar and the presets files are built for the downtown frame, which both the detail map and the bigger map
      // hold (js/massing-data.js frameRow); a sidecar refused for any other geodata means the presets did nothing: say so, once,
      // when the page was asked for them. The default page and ?massing=1 alone keep the buildings' own warning and nothing else)
      if (presetsFlag && M.error && !presetsByDefault) {
        const need = `The building presets need ?map=detail or the bigger map (the massing and presets data are built for the downtown frame of those two): ${M.error}`;
        console.warn(`[presets] ${need}`);
        if (presetsFlag === 'debug') window.CITY.__PRESETS_NEED_DETAIL = need;
      }
      if (presetsFlag && !M.error) {
        try {
          const [proto, { loadBuildingPresets, loadBuildingDrawFacts }] = await Promise.all([import('./building-prototypes.js'), import('./building-presets.js')]);
          window.CITY.BuildingPrototypes = proto;
          const p = await loadBuildingPresets(window.CITY.MASSING, window.CITY.GEO);
          window.CITY.BUILDING_PRESETS = p;
          if (p.error) console.warn(`[presets] ${p.error}; the presets are skipped`);
          else console.info(`[presets] ${p.bytes} bytes, ${p.ids.length} presets, ${p.attached} records${presetsFlag === 'debug' ? ', debug colours' : ''}`);
          // ?presets=draw (and the gallery): the house presets with drawing parameters are drawn (js/building-draw.js), from
          // each record's group and dwelling count (the debug file's groups: no file of its own). Nothing else loads these.
          if (presetsFlag === 'draw' && !p.error) {
            // (the debug module holds the groups file's name and hash, which tools/build-building-presets.mjs keeps current)
            const { DEBUG_URL } = await import('./building-presets-debug.js');
            const [draw, facts] = await Promise.all([import('./building-draw.js'), loadBuildingDrawFacts(window.CITY.MASSING, window.CITY.GEO, p, DEBUG_URL)]);
            if (facts.error) console.warn(`[presets] ${facts.error}; the house presets are not drawn`);
            else {
              // (js/buildings.js reads the address for presets=draw; with no presets parameter this says so instead of rewriting it)
              if (presetsByDefault) window.CITY.PRESETS_DRAW_BY_DEFAULT = true;
              window.CITY.BuildingDraw = draw;
              // (st-2nl.5: the roofs over the polygons, for the pitched houses the presets do not draw; ?roofs=0 keeps the boxes' hips)
              try { window.CITY.RoofSkeleton = await import('./roof-skeleton.js'); } catch (err) { console.warn('[roofs] could not load js/roof-skeleton.js; the boxes keep their hips', err); }
              window.CITY.BUILDING_DRAW_FACTS = facts.facts;
              console.info(`[presets] draw: ${facts.bytes} bytes of groups, ${facts.facts.size} records, presets drawn: ${draw.DRAWN_PRESETS.join(', ')}`);
              if (galleryPage) {
                const gallery = await import('./building-gallery.js');
                const drawn = new Set(draw.DRAWN_PRESETS);
                window.CITY.BUILDING_GALLERY = gallery.galleryLayout(proto.PROTOTYPES.map((x) => x.id), facts.counts, drawn, gallery.makeGalleryLot(draw.syntheticLot));
                window.CITY.__GALLERY = gallery;
              }
            }
          }
          // ?presets=debug mounts the legend and identify panel (js/building-presets-debug.js) after the camera exists;
          // the module and its own file are fetched only then, never for ?presets=1 or the default page
          window.CITY.__PRESETS_DEBUG = presetsFlag === 'debug' && !p.error;
        } catch (err) {
          console.warn('[presets] could not load the presets; they are skipped', err);
        }
      }
    } catch (err) {
      console.warn('[massing] could not load the polygons; the buildings stay on their boxes', err);
    }
    markInit('massingData');
  }
  // (after the massing sidecar and the presets have checked the rows: they were built for the City's heights)
  if (rosedaleHeightsReq) {
    const got = await rosedaleHeightsReq;
    const r = got && got.layer ? got.rh.applyRosedaleHeights(window.CITY.GEO.buildings, got.layer) : null;
    window.CITY.ROSEDALE_HEIGHTS = r;
    if (r && r.error) console.warn(`[rosedale] heights not applied: ${r.error}`);
    else if (r) console.info(`[rosedale] lidar heights: ${r.applied} box rows (${r.lowered} lower, ${r.raised} higher than the City's)`);
  }
  if (rosedalePilotReq) {
    const got = await rosedalePilotReq;
    const M = window.CITY.MASSING;
    const r = got && got.layer && M && !M.error ? got.rp.mergeRosedaleHouses(M, window.CITY.GEO.buildings, got.layer) : null;
    if (r && !r.error) { window.CITY.rosedaleHouses = got.rp; window.CITY.rosedaleSkips = r.skip; window.CITY.ROSEDALE_PILOT = r; console.info(`[rosedale] pilot: ${r.merged} houses from their outlines (${r.lidar} lidar roofs, ${r.planner} roof planner, ${r.flat} flat), ${r.skip.size} more box rows skipped`); }
    else if (r) console.warn(`[rosedale] pilot not applied: ${r.error}`);
  }
  const cityBlocks = buildCityBlocks(scene);
  markInit('blocks');
  // Schoolyard fences along school-grounds boundaries (on for desktops; ?schoolFences=0 turns it off;
  // js/school-fences.js + js/school-fences-data.js, loaded by explore.html on a desktop only). Nothing is built or fetched otherwise
  const schoolFences = await window.CITY.buildSchoolFences?.(scene);
  const uploadedTextures = []; // (the phone tiers drop their CPU copies once on screen, see below)
  // Source-keyed storefront signs over their shops' fascias (storefront-signs.js; js/toronto-storefronts.js)
  const storefrontSigns = window.CITY.buildStorefrontSigns ? window.CITY.buildStorefrontSigns(scene, { facadeOf: cityBlocks.facadeOf })
    : { texture: null, gpuBytes: 0, cpuBytes: 0 };
  if (storefrontSigns.texture) uploadedTextures.push(storefrontSigns.texture);
  markInit('signage');
  const allColliders = [...landmarkColliders, ...cityBlocks.colliders, ...boroughs.colliders, ...(cityGrid.colliders || [])];

  const tennis = window.CITY.buildTennis?.(scene, allColliders);
  if (tennis) pushAll(allColliders, tennis.colliders);
  // The City's rink and skate-trail outlines in their scene-date season (rinks.js); after tennis, whose paving one meets
  const rinks = window.CITY.buildRinks?.(scene, allColliders);
  // The accepted winter ice replaces any tennis court on the same pad, including its physical net.
  for (const collider of tennis?.clearFrozenCourts?.(rinks?.sites || []) || []) {
    const index = allColliders.indexOf(collider);
    if (index !== -1) allColliders.splice(index, 1);
  }
  if (rinks) pushAll(allColliders, rinks.colliders);
  // Nathan Phillips Square's three Freedom Arches over the reflecting pool, all year (freedom-arches.js)
  const freedomArches = window.CITY.buildFreedomArches?.(scene);
  if (freedomArches) pushAll(allColliders, freedomArches.colliders);
  // The lit TORONTO sign on the pool's north coping, all year (toronto-sign.js)
  const torontoSign = window.CITY.buildTorontoSign?.(scene);
  if (torontoSign) pushAll(allColliders, torontoSign.colliders);
  // Toronto's holiday installations on their real dates (holiday.js): the City Hall tree & Cavalcade arches, the Distillery's Winter Village
  const holiday = window.CITY.buildHoliday?.(scene, allColliders);
  if (holiday) pushAll(allColliders, holiday.colliders);
  // High Park's paths, gardens, paddocks, fences and Colborne Lodge on its terrain (high-park-features.js); before the
  // park's trees (street-details.js keeps them off the paths and buildings)
  // (a site: built when the player comes near, js/streaming.js; with ?stream=all, or where the zoo or park cover is asked for by their own flags, here as before)
  let highParkFeatures = null;
  const highParkSite = window.CITY.streaming.siteMode !== 'all' && window.CITY.buildHighParkFeaturesSteps && window.CITY.HIGH_PARK_COVER_DATA?.box;
  if (!highParkSite) {
    highParkFeatures = window.CITY.buildHighParkFeatures?.(scene);
    if (highParkFeatures) pushAll(allColliders, highParkFeatures.colliders);
  }

  const streetDetails = buildStreetDetails(scene);
  // These positions are procedural park/yard trees; the City street-tree
  // inventory is loaded separately and remains intact.
  if (tennis || rinks) {
    const clear = streetDetails.treePositions.filter((t) => !(tennis && (tennis.sites.some((s) => window.CITY.onCourt(s,t.x,t.z,1))||tennis.pads.some((p)=>window.CITY.inTennisPad(p,t.x,t.z))))&&!(rinks && rinks.sites.some((s)=>window.CITY.inRecord(s,t.x,t.z,1))));
    streetDetails.treePositions.length = 0;
    pushAll(streetDetails.treePositions, clear);
  }
  if (biidaasigePark) {
    const kept = streetDetails.treePositions.filter(t => !window.CITY.biidaasigeParkClearAt?.(t.x, t.z));
    streetDetails.treePositions.length = 0;
    pushAll(streetDetails.treePositions, kept);
    // This park opened in 2025–26: source photos show young planting, not mature woodland.
    // Only generated park trees change scale; the separate City street-tree inventory stays measured.
    for (const tree of streetDetails.treePositions) if (window.CITY.biidaasigeParkInside?.(tree.x,tree.z)) {
      tree.scale *= window.CITY.BIIDAASIGE_PARK_CONFIG.youngTreeScale;
    }
  } else if (!parkDetailAtStart && window.CITY.biidaasigeBaseEditsOn?.()) {
    // (the park is not loaded: the young planting scale from js/park-detail.js, its polygon; the trees the park clears leave later)
    for (const tree of streetDetails.treePositions) if (window.CITY.biidaasigeParkInside?.(tree.x, tree.z)) tree.scale *= window.CITY.BIIDAASIGE_YOUNG_TREE_SCALE;
  }
  markInit('streetDetails');
  // Trees: the City's street trees & the parkland ones in John's EZ-Tree models (ez-trees.js), else mrdoob's
  // Replace invented garden scatter with the source-located movement groves.
  // The separate City street-tree inventory remains in the shared tree builder.
  if (window.CITY.waterfrontMusicGardenEnabled && window.CITY.waterfrontMusicGardenTreeSites) {
    const kept = streetDetails.treePositions.filter(t => !window.CITY.gardenFootprintAt?.(t.x, t.z));
    streetDetails.treePositions.length = 0;
    pushAll(streetDetails.treePositions, kept);
    pushAll(streetDetails.treePositions, window.CITY.waterfrontMusicGardenTreeSites);
  }
  // HTO's designed paved courts replace generic park scatter, while the separate
  // mapped City inventory and trees on the grass berms remain.
  if (window.CITY.waterfrontHtoLandscapeEnabled) {
    const kept = streetDetails.treePositions.filter(t => !window.CITY.htoLandscapePavedAt?.(t.x, t.z));
    streetDetails.treePositions.length = 0;
    pushAll(streetDetails.treePositions, kept);
  }
  const treeMode = new URLSearchParams(location.search).get('trees'); // ?trees=slop: mrdoob's trees (comparison)
  if (window.CITY.clearParkSignTrees) window.CITY.clearParkSignTrees(streetDetails.treePositions); // (park-signs.js)
  let ezTrees = null;
  if (treeMode === 'slop' || !(ezTrees = await window.CITY.buildEzTrees(scene, streetDetails.treePositions))) streetDetails.addFallbackTrees(allColliders);
  // (the woods' impostors, tree-impostors.js: their atlases drawn once, before the shader warm-up sees them)
  if (window.CITY.bakeTreeImpostors) {
    const fitted = window.CITY.bakeTreeImpostors(renderer);
    if (window.CITY.treeImpostors?.STRIPS > 0) await fitted; // (?impstrips=N reads the atlas back for the strips' spans before the first frame)
  }
  streetDetails.releaseBuildIndexes();
  markInit('trees');
  // John's hydrants, bike rings & post boxes where the City says they stand (street-props.js)
  // Street furniture is solid (world-collision.js prop colliders; ?propcolliders=0 leaves the new ones out, for A/B):
  // the props, the cycle tracks' separators & flexi-posts, the streetlight & signal poles. The Open Data furniture's
  // colliders (parking pay stations, benches, TO360 signs & pillars) are always in
  const propColliders = new URLSearchParams(location.search).get('propcolliders') !== '0' ? allColliders : [];
  const streetProps = await window.CITY.buildStreetProps(scene, allColliders);
  for (const c of streetProps.colliders || []) (c.openData ? allColliders : propColliders).push(c);
  const wayfindingMaps=window.CITY.buildWayfindingMaps?.(streetProps.group);
  // The park's benches, bins and fountains (clear of the City's rendered benches) and its lights (clear of the rendered wayfinding
  // signs): built here when the park is part of the start-up, by assembleParkDetail after the city is on screen otherwise.
  // `into` is where their groups go: the scene, or the late build's hidden stage
  const buildParkAmenities = (into, park) => {
    if (!park || !window.CITY.buildBiidaasigeAmenities) return null;
    const renderedSites = (window.CITY.benchStats?.placed > 0 ? window.CITY.benchStats.sites : [])
      .map(s => ({ x:s.x, z:s.z, kind:'bench' }));
    return window.CITY.buildBiidaasigeAmenities(into, null, { renderedSites, skipDogAreaIds: (park.dogSurfaces?.sites || []).map(s=>s.id) });
  };
  const buildParkLighting = (into, park, addLampSites) => {
    if (!park || !window.CITY.buildBiidaasigeLighting) return null;
    const renderedSites = (streetProps.colliders || []).filter(c => c.kind === 'wayfinding')
      .map(c => ({x:(c.minX+c.maxX)/2,z:(c.minZ+c.maxZ)/2,kind:'wayfinding'}));
    return window.CITY.buildBiidaasigeLighting(into,null,{renderedSites,addLampSites});
  };
  {
    const amenities = buildParkAmenities(scene, biidaasigePark);
    if (amenities) pushAll(allColliders, amenities.colliders);
    const parkLighting = buildParkLighting(scene, biidaasigePark, streetDetails.addLampSites);
    if (parkLighting) pushAll(propColliders, parkLighting.colliders);
  }

  // the flexi-posts on the cycle tracks' separators, and the separators' & posts' colliders (cycling.js)
  if (window.CITY.buildBikePosts) pushAll(propColliders, (window.CITY.buildBikePosts(scene)?.colliders || []));
  pushAll(propColliders, (streetDetails.colliders || []));
  // the City's park name signs at the parks' entrances, each with its park's name & address (park-signs.js)
  if (window.CITY.buildParkSigns) {
    const parkSigns = await window.CITY.buildParkSigns(scene);
    pushAll(allColliders, parkSigns.colliders);
    if (parkSigns.textures) pushAll(uploadedTextures, parkSigns.textures);
  }
  // Bike Share Toronto's stations, docks, pay stations & (live) bikes (bike-share.js)
  const bikeShare = window.CITY.buildBikeShare ? await window.CITY.buildBikeShare(scene) : null;
  if (bikeShare) pushAll(allColliders, bikeShare.colliders);
  // the City's public art: two simplified public-domain monuments and a stand-in marker at each outdoor work, clear of
  // everything solid above (public-art.js); the cafés below keep clear of them in turn
  const publicArt = window.CITY.buildPublicArt?.(scene, [...allColliders, ...propColliders]);
  if (publicArt) pushAll(allColliders, publicArt.colliders);
  // the City's CaféTO sidewalk & curb lane cafés, placed by rule clear of everything above (cafeto-patios.js)
  const patioFurniture = [['bench', 'benchStats'], ['parkingMeter', 'parkingMeterStats'], ['wayfinding', 'wayfindingStats'], ['infoPillar', 'infoPillarStats'], ['posterColumn', 'posterStats'], ['publicationCorral', 'publicationStats']]
    .flatMap(([kind, key]) => (window.CITY[key]?.sites || []).map((s) => ({ x: s.x, z: s.z, kind })));
  // (prebuilt: js/toronto-patios.js; async only when it has to lay them out again, see cafeto-patios.js)
  const patios = window.CITY.buildPatios
    ? await window.CITY.buildPatios(scene, allColliders, { furniture: patioFurniture, bikeShareAt: window.CITY.bikeShareAt })
    : { colliders: [], pedestrianObstacles: [] };
  pushAll(allColliders, patios.colliders);
  // Yonge & Dundas: the screens round Sankofa Square (yonge-dundas.js)
  window.CITY.buildYongeDundas(scene);
  markInit('streetProps');
  // --- Traffic and the transit layer (after aalghooneh/slop-toronto for the streetcars) ---
  // The cars, buses and people are made here, so their pipelines compile with the city. The road network and everything that works on
  // it (the cars' and people's logic, the parked cars, the road works, the crossing signals, the streetcars, the buses, the rail
  // corridor, the road paint) are built a few milliseconds a frame once the first frame is drawn (js/late-build.js, buildTrafficAndTransit
  // below, docs/start-up-load.md): none of it is in the first picture. ?late=0 builds it here, before the first frame, as it was.
  const lateOn = new URLSearchParams(location.search).get('late') !== '0';
  let lateFrameMs = 0; // (an average of the last frames' interval, ms: the late build's slice shrinks as it nears 48)
  const late = window.CITY.createLateBuild({ slowMs: 10, budgetMs: 8 });
  let trafficHour = null, trafficListener = null;
  // (what the audio, the map and the tour guide hold while the system does not exist: its arrays are filled in place, the rest waits)
  const trafficSystem = window.CITY.createLateShell({
    cars: [], buses: [], peds: [], network: null, group: null,
    update() {},
    setHour(h) { trafficHour = h; },
    getHour: () => (trafficHour === null ? 18.6 : trafficHour),
    setCollisionListener(listener) { trafficListener = listener; },
    setObstacles() {},
    setBusRouter() {}
  });
  // Buildings turned along non-grid streets have oriented colliders whose world bounds reach past their lots: they stay
  // inside the property line anyway, so the road network (lanes & sidewalks) doesn't need them
  const trafficSteps = window.CITY.createTrafficSystemSteps(scene, cityGrid.sidewalks, [
    ...cityGrid.footprints,
    ...streetDetails.footprints,
    ...allColliders.filter((c) => !c.obb && !c.polygon && !c.circle), // (nor the landmarks' drawn outlines: js/world-collision.js)
    ...patios.pedestrianObstacles // (the sidewalk cafés standing on the walkers' outer line: it goes round them)
  ], {
    // the solid street furniture, by its own turned box or circle, that the walkers' lines step round (pedestrian-
    // routes.js detours, after mrdoob's 2bcd413): what the filter above leaves out, the street props, benches, shelters,
    // Bike Share, every café and the turned buildings among it, at ground level (not a deck's or a soffit's); the poles
    // are in streetDetails.footprints already. ?peddetours=0: the lines an obstacle crosses dropped, as before
    // (?massing=1: the polygon buildings too, in place of the turned boxes they replace)
    obstacles: allColliders.filter((c) => (c.obb || c.circle || c.massing) && c.kind !== 'pole' && !(c.minY > 2)),
    detours: new URLSearchParams(location.search).get('peddetours') !== '0',
    // people who do not walk through each other & wait for the light as a group (pedestrian-crowd.js, st-iqsg);
    // ?pedcrowd=0: as before, for A/B; ?pedoverlap=1: counts the pairs of walkers whose bodies overlap (window.__pedOverlap)
    crowd: new URLSearchParams(location.search).get('pedcrowd') !== '0',
    overlapDebug: new URLSearchParams(location.search).get('pedoverlap') === '1',
    fullCrowd: new URLSearchParams(location.search).get('pedfull') === '1',
    // the City's sidewalks the walking lines follow where an island has them (st-2t9, sidewalk-polygons.js): the
    // pieces city-grid.js laid, tested by point. ?pedwalks=0: the fixed lanes everywhere, as before, for A/B
    walks: new URLSearchParams(location.search).get('pedwalks') !== '0' && window.CITY.sidewalkWalkIndex
      ? window.CITY.sidewalkWalkIndex(window.CITY.sidewalkPieceMap) : null,
    into: trafficSystem // (the arrays the audio, the map and the rides hold: filled in place)
  });
  // (the cars, buses and people, up to the yield 'visuals' (the generator yields inside their loops too, which a caller that is not in a hurry
  // uses to give the frame back); the road network and the rest come with the late build)
  for (let step = trafficSteps.next(); !step.done && step.value !== 'visuals'; step = trafficSteps.next());
  markInit('traffic');
  // the cars standing in the front yards' drives (driveway-cars.js, jf-ykz): instanced, from where js/front-yards.js plans them; ?drivewaycars=0 leaves them out
  const drivewayCars = window.CITY.buildDrivewayCars ? window.CITY.buildDrivewayCars(scene) : null;
  const highwayTraffic = createHighwayTraffic(scene, cityGrid.highwayLanes);
  markInit('highwayTraffic');
  // Built after the first frame (buildTrafficAndTransit): null until then
  let parkedCars = null, roadworks = null, streetcars = null, transitBuses = null, railCorridor = null;
  // the TTC subway where it shows: Line 2 on the Bloor Viaduct, the station entrances (subway.js)
  const subway = window.CITY.createSubway(scene);
  pushAll(allColliders, subway.colliders);
  markInit('subway');
  // the TTC's subway pylons at the entrances (ttc-pylons.js; their colliders are subway.js's)
  if (window.CITY.buildTtcPylons) await window.CITY.buildTtcPylons(scene, subway.entrances.pylons);
  if (window.CITY.Audio && window.CITY.Audio.addStreetcars) window.CITY.Audio.addStreetcars(subway);
  markInit('streetcars');
  // --- end Toronto layer ---
  // the terrain pilots (js/don-valley.js: High Park's, and the Don Valley's with ?donvalley=1): the static ground (street level, curb islands,
  // walks, lawns, streams, road markings, track beds) split along each pilot's grid and moved onto its surface; the Don
  // Valley's terrain north of the city and its river, High Park's pond banks, and the buildings' plinths. The decks, the
  // viaduct and High Park's ponds carry their own heights.
  if (window.CITY.DON_VALLEY) {
    const DV = window.CITY.DON_VALLEY, t0 = performance.now();
    // (the road markings follow the surface themselves: road-paint.js; the decks and the lake stay: DV.undraped)
    const stats = [scene.getObjectByName('CityGround'), scene.getObjectByName('RailTracks')]
      .map((root) => DV.drape(root, { except: DV.undraped }));
    const patches = DV.buildPatches(scene);
    const sum = (k) => stats.reduce((t, s) => t + (s[k] || 0), 0);
    console.info(`[terrain-pilot] ${DV.regions.join(' + ')}: draped ${sum('meshes')} meshes (${sum('triangles')} triangles into ${sum('pieces')} pieces, ${sum('merged')} whole half cells, ${sum('hidden')} hidden under another layer, ${sum('undersides')} undersides left out: ${sum('outTriangles')} triangles, ${sum('outVertices')} vertices), ${patches.plinths} plinths, in ${Math.round(performance.now() - t0)} ms${stats.some((s) => s.skipped.length) ? `; skipped ${stats.flatMap((s) => s.skipped).join(', ')}` : ''}`);
    window.CITY.donValleyStats = { stats, plinths: patches.plinths, ms: performance.now() - t0 };
    console.info(`[terrain-pilot] by mesh: ${stats.flatMap((s) => s.byMesh || []).sort((a, b) => b.ms - a.ms).slice(0, 12).map((m) => `${m.name}/${m.material} ${m.source}->${m.pieces} pieces, ${m.merged} whole, ${m.triangles} tris, ${m.ms} ms`).join('; ')}`);
    markInit('donValley');
  }
  // Naturalistic water edges (water-edges.js): the natural shores' apron, shallows & swash, after the terrain pilots'
  // ponds have their levels
  const waterEdges = (window.CITY.buildWaterEdges && window.CITY.buildWaterEdges(scene)) || null;
  if (waterEdges) markInit('waterEdges');
  // High Park's ground cover and understory (park-cover.js): the savanna's tall grass and forbs, the woods' ground
  // plants and the shrub layer, round the viewer
  let parkCover = highParkSite ? null : (window.CITY.buildParkCover && window.CITY.buildParkCover(scene)) || null;
  if (parkCover) markInit('parkCover');
  // Source-reviewed representative garden cover; ?islandGardens=0 disables the bounded layer.
  const islandGardenCover = new URLSearchParams(location.search).get('islandGardens') !== '0'
    ? await window.CITY.buildIslandGardenCover?.(scene, { THREE }) : null;
  if (islandGardenCover) markInit('islandGardenCover');
  const waterfrontDinghies = window.CITY.waterfrontDinghiesEnabled?.() === true
    ? await window.CITY.buildWaterfrontDinghies?.(THREE, scene) : null;
  if (waterfrontDinghies?.ready) {
    pushAll(allColliders, waterfrontDinghies.colliders);
    markInit('waterfrontDinghies');
  }

  // 4. Initialize Third-Person Controllers (Person, Car, Cyclist, Helicopter) & Multi-Camera System
  const controllerManager = new ThirdPersonControllerManager(scene, allColliders);
  // --- Restored visits (mrdoob's 9301fcb): every player (walker, car, bicycle, helicopter) comes back where it was left,
  // at rest, placed by the teleport's clear-arrival search; first visits start on Yonge. The film (?film) neither
  // restores nor saves (it parks the player for its shots)
  const PLAYER_STATE_KEY = 'toronto-player-state';
  const keepPlayerState = !new URLSearchParams(location.search).has('film');
  let restoredPlayer = false;
  let restoredPrivateZone = null; // (multiplayer.js: the private zone round the real location, kept on this device only)
  if (keepPlayerState) {
    try {
      const saved = JSON.parse(localStorage.getItem(PLAYER_STATE_KEY));
      if (saved?.version === 1) {
        for (const mode of Object.keys(controllerManager.entities)) {
          const p = saved.entities?.[mode];
          if (!p || ![p.x, p.y, p.z, p.heading].every(Number.isFinite)) continue;
          controllerManager.setMode(mode);
          controllerManager.teleportActiveTo(p.x, p.z, p.heading, p.y);
        }
        controllerManager.setMode(Object.hasOwn(controllerManager.entities, saved.activeMode) ? saved.activeMode : 'cyclist');
        restoredPlayer = true;
        restoredPrivateZone = saved.privateZone || null;
      }
    } catch { /* missing or unavailable storage does not prevent riding */ }
  }
  let rideSession = null, subwayRide = null, tourGuide = null, gamepadControls = null, cityAudio = null, shaderTimeHold = null, photoCapture = null;
  function savePlayerState() {
    if (!keepPlayerState) return;
    try {
      const entities = Object.fromEntries(Object.entries(controllerManager.entities).map(([mode, entity]) => [mode, rideSession?.savedGround(mode) || {
        x: entity.position.x, y: entity.position.y, z: entity.position.z, heading: entity.heading
      }]));
      localStorage.setItem(PLAYER_STATE_KEY, JSON.stringify({ version: 1, activeMode: rideSession?.surfaceMode || subwayRide?.surfaceMode || controllerManager.activeMode, entities,
        privateZone: multiplayer ? multiplayer.privateZone : restoredPrivateZone }));
    } catch { /* storage may be disabled or full */ }
  }
  window.addEventListener('pagehide', () => { savePlayerState(); cancelTransit(); tourGuide?.endNavigation(); cityAudio?.system.setPresentationPaused(true); });
  window.addEventListener('pageshow', () => { controllerManager.resetInput(); if (!window.__CITY_APP?.deviceLost && !rideSession?.held) cityAudio?.system.setPresentationPaused(false); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) savePlayerState(); });
  // --- end restored visits
  const cameraSystem = new CameraSystem(renderer.domElement, controllerManager);
  // ?massing=1&presets=debug: the legend and identify panel (js/building-presets-debug.js and its own file are fetched
  // only here). ?presets=1 and the default page never load either.
  if (window.CITY.__PRESETS_NEED_DETAIL) { // (?presets=debug on a map with no presets data: the legend's place says why)
    const note = document.createElement('div');
    note.className = 'hud hud-preset-debug panel';
    note.id = 'preset-needs-detail';
    note.textContent = window.CITY.__PRESETS_NEED_DETAIL.split(':')[0] + '.';
    document.body.appendChild(note);
  }
  if (window.CITY.__PRESETS_DEBUG) {
    import('./building-presets-debug.js')
      .then((m) => m.mountBuildingPresetsDebug({ cameraSystem, massing: window.CITY.MASSING, geo: window.CITY.GEO, presets: window.CITY.BUILDING_PRESETS }))
      .catch((err) => console.warn('[presets] the debug view is unavailable', err));
  }
  // ?gallery=presets: the ground and the row labels (js/building-gallery.js, fetched only by the flag)
  if (window.CITY.__GALLERY && window.CITY.BUILDING_GALLERY) {
    const names = Object.fromEntries(window.CITY.BuildingPrototypes.PROTOTYPES.map((p) => [p.id, p.name]));
    window.CITY.__GALLERY.mountGallery({ THREE, scene, cameraSystem, layout: window.CITY.BUILDING_GALLERY, names });
  }
  cameraSystem.onPresetFallback = (reason) => {
    updateCameraUI();
    toast(reason === 'two-shot requires a cyclist or car'
      ? 'Choose cycling or driving for the CN Tower two-shot.'
      : 'The CN Tower two-shot needs a clear nearby view. Try the waterfront near HTO Park.', 4500);
  };
  // One resolved camera pose feeds the scene, water and cloud passes. Discontinuous
  // arrivals invalidate the existing cloud history rather than carrying the old view.
  cameraSystem.onDiscontinuity = () => {
    skyClouds?.resetHistory();
    window.__CITY_APP?.measurements?.markDiscontinuity('camera');
  };
  const touchControls = new TouchControls(controllerManager);
  // Riding a streetcar: [E] at a stop boards the car standing there, [E] at a stop gets off (streetcar-ride.js)
  rideSession = window.CITY.createTransitRideSession({ controllerManager, cameraSystem,
    onAcquire: () => { tourGuide?.endNavigation(); }, onOverlayChange,
    canOverlay: () => !window.__CITY_APP?.film?.active && !window.__CITY_APP?.deviceLost });
  // (made once the streetcars are, in the late build: until then riding has nothing to ride)
  const streetcarRideOptions = {
    scene, controllerManager, cameraSystem, selectCamera, onChange: onRideChange, session: rideSession,
    trafficSystem,
    canInteract: () => !window.CITY.uiOverlay && !subwayRide?.inside && !subwayRide?.hasEntranceCandidate && !document.hidden,
    isBlocked: (p, radius) => [...highwayTraffic.cars, ...(railCorridor?.cars || [])].some((v) =>
      (v.sections || [v]).some((q) => Math.abs((q.y || 0) - p.y) < 2 && Math.hypot(q.x - p.x, q.z - p.z) < radius + (v.half || 2.5)))
  };
  let streetcarRide = { active: false, car: null, entity: null, prompt: null, featured: () => false, action: () => false, exit() {}, update() {},
    board: () => false, boardable: () => null, exitPoint: () => null, landingAt: () => null, dispose() {} };
  subwayRide = window.CITY.createSubwayRide({ scene, subway, controllerManager, cameraSystem, session: rideSession,
    selectCamera, onChange: onRideChange,
    canInteract: () => !window.CITY.uiOverlay && !document.hidden
  });
  // Other people in the city (multiplayer.js): its models are made now, so the warm-up frame compiles them; it joins a
  // room once the city is on screen (null with ?mp=0 or no server to reach)
  const multiplayer = window.CITY.createMultiplayer ? window.CITY.createMultiplayer({ scene, controllerManager, privateZone: restoredPrivateZone }) : null;
  markInit('controllers');

  // City-wide static geometry: chunk & distance-cull the small props, shadow stand-ins for the big casters
  // (scene-culling.js). The cycle tracks' flexi-posts and the CaféTO patios set their own cull distances for it; left
  // out of this list, each drew every post and patio in the city in every frame (~430k triangles, st-z51b). The TTC
  // pylons keep their reach (no cull distance) and are cut into kilometre cells the view frustum skips
  const cullingRoots = ['CityGround', 'CityBuildings', 'CityStreetDetails', 'CityStreetProps', 'CityRoadworks', 'CityParkSigns', 'CityBikeShare', 'CityLandmarks', 'Terrain', 'RoadMarkings', 'PedestrianSignalPoles', 'BikePosts', 'CafeTOPatios', 'TtcPylons', 'WaterfrontDetails', 'WaterfrontBeachGround', 'WaterfrontPublicRealm', 'WaterfrontLandmarks', 'WaterfrontMusicGarden', 'WaterfrontHarbourfront', 'WaterfrontMainBuilding', 'WaterfrontConcertStage', 'BiidaasigePark', 'PortLands', 'BiidaasigeAmenities', 'BiidaasigeLighting', 'WaterfrontFerries', 'WaterfrontIslandArrivals', 'WaterfrontSherbourne', 'WaterfrontBathurst', 'WaterfrontBeachLandscape', 'WaterfrontHtoLandscape', 'WaterfrontHtoFirehall', 'WaterfrontIslandAccess', 'WaterfrontDinghies', 'SchoolFences']
    .map((name) => scene.getObjectByName(name))
    .filter(Boolean);
  // ?massing=1: the polygon cells, built in a worker since `blocks` (their near tier gives the shadow stand-ins)
  if (cityBlocks.massingReady) {
    await cityBlocks.massingReady;
    markInit('massingCells');
  }
  // Sky occlusion (js/sky-occlusion.js): the city's buildings drawn once into a top-down height map, which the materials'
  // aoNode searches for the horizon around each fragment. After the massing cells: their colliders are in by now
  if (window.CITY.SkyOcclusion && window.CITY.SkyOcclusion.state.setting) {
    // (the ground: the terrain's hills and High Park's ravines; the trees, in leaf; the landmarks as they are drawn)
    const C = window.CITY, valley = C.DON_VALLEY;
    window.CITY.SkyOcclusion.attach(allColliders, C.CITY_BOUNDS, {
      groundAt: (x, z) => C.terrainHeightAt(x, z) + (valley ? valley.heightAt(x, z) : 0),
      crowns: C.treeCrowns || null,
      meshRoots: ['CityLandmarks', 'WaterfrontLandmarks'].map((name) => scene.getObjectByName(name)).filter(Boolean)
    });
    window.CITY.SkyOcclusion.setBounce(lightingSystem.hemiLight, window.CITY.cityUniforms.uCanyonBounce.value, lightingSystem.lastSun || null);
    markInit('skyOcclusion');
  }
  const cullingStats = setupSceneCulling(scene, cullingRoots, lightingSystem.sunLight.shadow);
  // The island lanes' look (city-grid.js): the street-level pieces over the island take the material that carries it, the rest of the city's asphalt does not run it
  {
    const ground = scene.getObjectByName('CityGround'), islandMat = ground?.userData.islandStreetMat, ib = window.CITY.islandRoadSourceBox?.();
    if (islandMat && ib) {
      ground.traverse((m) => {
        if (!m.isMesh || m.name !== 'StreetLevel') return;
        if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
        const b = m.geometry.boundingBox;
        if (b.max.x >= ib.x0 - 20 && b.min.x <= ib.x1 + 20 && b.max.z >= ib.z0 - 20 && b.min.z <= ib.z1 + 20) m.material = islandMat;
      });
    }
  }
  // The ground is drawn after the other opaque objects (renderOrder 1): its fragment work is the heaviest in the city (the street-level asphalt
  // alone is about 2 ms at the Eglinton street) and what the buildings, props and cars hide is then turned away by the depth test before it
  // is shaded. ?groundorder=0 draws it in the scene's order (for A/B; st-aeg2)
  if (new URLSearchParams(location.search).get('groundorder') !== '0') {
    scene.getObjectByName('CityGround')?.traverse((m) => { if (m.isMesh && !(m.material && m.material.transparent)) m.renderOrder = 1; });
  }
  // The static city's ~9,000 objects never move: the per-frame matrix pass skips them (it was 2.6 ms of every frame).
  // Only its lights move (the street lights' spot pool follows the rider): the frame loop updates those itself
  const staticLights = [];
  for (const root of cullingRoots) {
    root.updateMatrixWorld(true);
    root.updateMatrixWorld = () => {}; // (three r187 walks every descendant even with the auto-update flags off)
    root.traverse((o) => { if (o.isLight) staticLights.push(o); });
  }
  cullingStats.gatedInstances = window.CITY.gateEmptyInstances(scene);
  markInit('culling');

  // On WebGPU, small InstancedMeshes (<= 1000 instances) keep their matrices in uniform buffers that three.js
  // re-uploads on every draw of every pass (~2.5 MB/frame with the shadow cascades, stalling the GPU queue).
  // Storage attributes are only uploaded when instanceMatrix.needsUpdate is set; the WebGL2 fallback needs ordinary
  // instanced attributes for correct transforms (mrdoob's 2aad875)
  if (renderer.backend.isWebGPUBackend) {
    scene.traverse((object) => {
      if (object.isInstancedMesh) {
        object.instanceMatrix = new THREE.StorageInstancedBufferAttribute(object.instanceMatrix.array, 16);
      }
    });
  }

  // 5. TSL RenderPipeline with Half-Res Screen Space Reflections (SSRNode), Bloom & Filmic Toning
  //    SSR skips pixels with zero metalness, so fading it out with distance spares the far facades, and leaving out the
  //    matte ones (roughness 0.75 and up) spends its rays on the visible glossy reflections (mrdoob's d837961)
  const scenePass = pass(scene, cameraSystem.camera);
  // The multisampled colour attachments (output, normal, metalRough) only need resolving, never storing: discarding
  // them spares the GPU writing 3 x 4 samples per pixel to memory every frame (transient, memoryless attachments where
  // the browser supports them). The multisampled depth stays stored: SSR reads it.
  // Toronto: John's stylized lake water copies the frame mid-pass (its depth & refraction), so the colour attachments
  // must be stored for the pass to carry on after the copy
  scenePass.renderTarget.storeMultisampledColorBuffer = !!lakeWater.water;
  // The phone tiers draw no SSR, so the scene pass writes its colour & depth alone (quality.js)
  const ssrFade = smoothstep(360.0, 180.0, positionView.z.negate());
  const maxSSRRoughness = 0.75;
  const sceneMRT = QUALITY.ssr ? mrt({
    output: output,
    normal: normalView,
    metalRough: vec2(roughness.lessThan(maxSSRRoughness).select(metalness.mul(ssrFade), 0), roughness)
  }) : null;
  if (sceneMRT) {
    sceneMRT.setBlendMode('normal', new THREE.BlendMode(THREE.MaterialBlending));
    sceneMRT.setBlendMode('metalRough', new THREE.BlendMode(THREE.MaterialBlending));
    scenePass.setMRT(sceneMRT);
  } else {
    // the decals' & effects' own normal / metalRough outputs (tsl-materials.js) only feed SSR: without the targets
    // they would leave their shaders with no output at all
    scene.traverse((o) => {
      for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) m.mrtNode = null;
    });
  }

  const scenePassColor = scenePass.getTextureNode('output');
  const scenePassDepth = scenePass.getTextureNode('depth');

  let ssrPass = null;
  let ssrReflections = null;
  if (QUALITY.ssr) {
    const scenePassNormal = scenePass.getTextureNode('normal');
    const scenePassMetalRough = scenePass.getTextureNode('metalRough');
    ssrPass = ssr(scenePassColor, scenePassDepth, scenePassNormal, {
      metalnessNode: scenePassMetalRough.r,
      roughnessNode: scenePassMetalRough.g,
      camera: cameraSystem.camera,
      binaryRefine: true // fewer coarse steps (quality 0.25), then each hit refined: precise reflection edges
    });
    ssrPass.resolutionScale = 0.5;
    ssrPass.blurQuality = 1;
    ssrPass.maxDistance.value = 42;
    ssrPass.thickness.value = 0.85;
    ssrPass.quality.value = 0.25;
    ssrPass.intensity.value = 0.50;
    ssrPass.screenEdgeFadeBlack = true;
    // the roughness mip blur must not spread reflections back onto matte or non-reflective surfaces
    ssrReflections = ssrPass.mul(scenePassMetalRough.r.greaterThan(0).select(smoothstep(maxSSRRoughness, 0.55, scenePassMetalRough.g), 0));
  }

  // John's volumetric clouds (sky-clouds.js): marched through the scene depth, composited over the scene colour
  if (skyClouds) {
    skyClouds.attach(cameraSystem.camera, lightingSystem);
    if (skyClouds.pass) skyClouds.pass.sceneDepth = scenePassDepth;
  }
  // ?atmosphere=1 (sky-clouds.js): takram's sky & aerial perspective over the scene (its reflections included, so they
  // haze with the surface they sit on), then the clouds over that, then the grade
  let gradeInput = scenePassColor;
  let gradeReflections = ssrReflections;
  if (skyClouds && skyClouds.atmosphereEnabled) {
    const { vec4 } = window.CITY.TSL;
    const lit = ssrReflections ? vec4(scenePassColor.rgb.add(ssrReflections.rgb), scenePassColor.a) : scenePassColor;
    gradeInput = skyClouds.aerial(lit, scenePassDepth);
    gradeReflections = null;
  }
  const colorGrade = createPostProcessing(renderer, skyClouds ? skyClouds.composite(gradeInput) : gradeInput, gradeReflections, {
    bloom: QUALITY.bloom,
    bloomScale: QUALITY.bloomScale
  });
  const { bloomPass } = colorGrade;
  // the live sky's rain & snow (precipitation.js): nothing is built until a reading calls for it
  const precipitation = window.CITY.createPrecipitation(scene, { quality: QUALITY });
  // FXAA or SMAA instead of MSAA: either smooths the tone-mapped sRGB image, so the pipeline's own
  // output transform moves ahead of it
  const postAA = QUALITY.aa === 'fxaa' ? fxaa : QUALITY.aa === 'smaa' ? smaa : null;
  const renderPipeline = new THREE.RenderPipeline(renderer, postAA ? postAA(renderOutput(colorGrade.outputNode)) : colorGrade.outputNode);
  if (postAA) renderPipeline.outputColorTransform = false;

  // 6. Wire UI Controls (Strictly using safe DOM APIs: textContent, classList, addEventListener)
  const modeButtons = document.querySelectorAll('[data-mode]');
  const cameraButtons = document.querySelectorAll('[data-camera]');
  const timeButtons = document.querySelectorAll('[data-time]');
  const teleportButtons = document.querySelectorAll('[data-teleport]');
  const hudToggleBtn = document.getElementById('btn-toggle-hud');
  const modeSwitch = document.getElementById('mode-switch');
  touchControls.onAvailabilityChange = placeModeIndicator;

  const elFps = document.getElementById('hud-fps');
  const elMode = document.getElementById('hud-active-mode');
  const elCamera = document.getElementById('hud-active-camera');
  const elSpeed = document.getElementById('hud-speed');
  const elSpeedMeter = document.getElementById('hud-speed-meter');
  const elAltitude = document.getElementById('hud-altitude');
  const elLocation = document.getElementById('hud-location');
  const elControlsHint = document.getElementById('hud-controls-hint');
  // --- Crash damage HUD (aalghooneh/slop-toronto 0557fbb): the car's condition bar & the wreck notice
  const elHealth = document.getElementById('hud-health');
  const elHealthMeter = document.getElementById('hud-health-meter');
  const elWrecked = document.getElementById('hud-wrecked');
  const elWreckedTime = document.getElementById('hud-wrecked-time');
  let shownHealth = -1;
  let shownWreck = -1;
  function renderCarCondition() { // (DOM touched only on change)
    const car = controllerManager.entities.car;
    const health = Math.ceil(car.health);
    if (health !== shownHealth && elHealthMeter) {
      shownHealth = health;
      elHealthMeter.style.transform = `scaleX(${health / 100})`;
      elHealthMeter.classList.toggle('is-warn', health <= 60 && health > 25);
      elHealthMeter.classList.toggle('is-bad', health <= 25);
      if (elHealth) elHealth.setAttribute('aria-valuenow', String(health));
    }
    const wreck = controllerManager.activeMode === 'car' && car.wrecked > 0 ? Math.ceil(car.wrecked) : 0;
    if (wreck !== shownWreck && elWrecked) {
      shownWreck = wreck;
      elWrecked.hidden = !wreck;
      if (elWreckedTime) elWreckedTime.textContent = String(wreck);
    }
  }
  // --- end crash damage HUD
  // A gamepad drives too (gamepad-controls.js): its bumpers step the mode, Y the camera, Start the map
  gamepadControls = new GamepadControls(controllerManager, cameraSystem, {
    onCycleMode: (step) => {
      const modes = ['person', 'car', 'cyclist', 'helicopter'];
      selectMode(modes[(modes.indexOf(controllerManager.activeMode) + step + modes.length) % modes.length]);
    },
    onInteract: () => subwayRide.action() || streetcarRide.action(),
    onCycleCamera: (step) => cycleCamera(step),
    onToggleMap: () => mapSystem.toggleFullMap(!mapSystem.isFullMapOpen),
    onCloseMap: () => mapSystem.toggleFullMap(false),
    onOverlayInput: (input) => {
      if (!window.__CITY_APP?.photoMode?.onGamepad(input) && input.back) rideSession.closeOverlay();
    }
  });

  // Keyboard guide for each mode: [keys, action]
  const controlHints = {
    person: [[['W', 'S'], 'Walk'], [['A', 'D'], 'Turn'], [['Shift'], 'Sprint'], [['Space'], 'Jump'], [['R'], 'Back to the road'], [['Drag'], 'Orbit']],
    car: [[['W', 'S'], 'Drive / Reverse'], [['A', 'D'], 'Steer'], [['Shift'], 'Floor it'], [['Space'], 'Handbrake'], [['B'], 'Horn'], [['R'], 'Back to the road'], [['Drag'], 'Orbit']],
    cyclist: [[['W', 'S'], 'Pedal / Brake'], [['Space'], 'Brake'], [['A', 'D'], 'Lean & Turn'], [['Shift'], 'Sprint'], [['B'], 'Bell'], [['R'], 'Back to the road'], [['Drag'], 'Orbit']],
    helicopter: [[['W', 'S'], 'Pitch'], [['A', 'D'], 'Yaw'], [['Space', 'E'], 'Ascend'], [['Q', 'C'], 'Descend'], [['Shift'], 'Boost']],
    streetcar: [[['E'], 'Get off / Request stop'], [['V'], 'Seat / Chase'], [['Drag'], 'Look around']],
    subway: [[['E'], 'Get off at arrival'], [['V'], 'Seat / Exterior on viaduct'], [['Drag'], 'Look around']],
    station: [[['W', 'S'], 'Walk along platform'], [['A', 'D'], 'Turn'], [['E'], 'Board train']]
  };
  // Top speeds in km/h (controllers.js: 8.2, 19 & 52 m/s; the car runs out of power against the air near 230): full
  // scale of the speed meter
  const topSpeedKmh = { person: 30, car: 230, cyclist: 68, helicopter: 187, streetcar: 45, subway: 60, station: 30 };

  function renderControlHints(mode) {
    if (!elControlsHint) return;
    const items = (controlHints[mode] || []).map(([keys, action]) => {
      const item = document.createElement('span');
      item.className = 'hint';
      for (const key of keys) {
        const kbd = document.createElement('kbd');
        kbd.textContent = key;
        item.appendChild(kbd);
      }
      const label = document.createElement('span');
      label.className = 'hint-label';
      label.textContent = action;
      item.appendChild(label);
      return item;
    });
    elControlsHint.replaceChildren(...items);
  }

  // The green pill under the selected mode glides from button to button
  function placeModeIndicator() {
    const active = modeSwitch ? modeSwitch.querySelector('.mode-btn.active') : null;
    if (!active) return;
    modeSwitch.style.setProperty('--ind-x', `${active.offsetLeft}px`);
    modeSwitch.style.setProperty('--ind-w', `${active.offsetWidth}px`);
  }

  function selectMode(mode) {
    if (!cancelTransit()) return false;
    tourGuide?.setAutoDrive(false);
    const previousMode = controllerManager.activeMode;
    if (!controllerManager.switchMode(mode)) return;
    if (mode !== previousMode) cameraSystem.resetForTeleport();
    touchControls.setMode(controllerManager.activeMode);
    gamepadControls.reset();
    modeButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-mode') === mode);
    });
    document.body.dataset.mode = mode;
    placeModeIndicator();
    const ent = controllerManager.getActiveEntity();
    if (elMode) elMode.textContent = ent.label;
    renderControlHints(mode);

    // If currently on a static scenic camera, switch to 3rd-Person Chase so user sees their selected character/vehicle
    const currentCam = cameraSystem.getActivePreset();
    if (currentCam.category !== 'follow') {
      selectCamera('chase', false);
    }
  }

  function selectCamera(camId, snap = false) {
    // aboard a streetcar: the seat (POV) or the chase over the car (the low action camera would sit in its body)
    if (rideSession.active && camId !== 'pov' && camId !== 'chase') camId = 'chase';
    if (subwayRide?.inside && (!subwayRide.active || !subwayRide.canChase)) camId = 'pov';
    if (streetcarRide.active) streetcarRide.car.hideBody = camId === 'pov';
    cameraSystem.setCameraPreset(camId, snap);
    updateCameraUI();
  }
  function updateCameraUI() {
    cameraButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-camera') === cameraSystem.activePresetId);
    });
    const preset = cameraSystem.getActivePreset();
    if (elCamera) elCamera.textContent = rideSession.active && preset.id === 'pov' ? `${rideSession.entity.label} seat` : preset.name;
  }

  // On & off a streetcar: the HUD's mode, hints & touch controls
  function onRideChange(active) {
    active = rideSession.active;
    document.body.classList.toggle('riding-transit', active);
    document.body.classList.toggle('in-subway', !!subwayRide?.inside);
    const ent = controllerManager.getActiveEntity();
    if (elMode) elMode.textContent = active ? rideSession.entity.label : subwayRide?.inside ? `${subwayRide.station.name} platform` : ent.label;
    renderControlHints(active ? rideSession.entity.type : subwayRide?.inside ? 'station' : controllerManager.activeMode);
    updateInputAvailability();
    if (!active) updateCameraUI();
    modeButtons.forEach((btn) => btn.classList.toggle('active', btn.getAttribute('data-mode') === controllerManager.activeMode));
    touchControls.setMode(controllerManager.activeMode);
    document.body.dataset.mode = controllerManager.activeMode;
    placeModeIndicator();
  }
  // The featured ride: on a 504 along King (the teleport menu, #ride=504), walking or on the bike
  function cancelTransit() {
    return rideSession?.cancel() ?? true;
  }
  function rideFeatured(route = '504') {
    if (!cancelTransit()) return false;
    if (route === 'subway' || route === '2') {
      if (!['person', 'cyclist'].includes(controllerManager.activeMode)) selectMode('person');
      return subwayRide.featured();
    }
    // Line 1 under Yonge, Queen to King (#ride=1; #ride=king starts the other way)
    if (route === '1' || route === 'subway-1' || route === 'queen' || route === 'king') {
      if (!['person', 'cyclist'].includes(controllerManager.activeMode)) selectMode('person');
      return subwayRide.featured(route === 'king' ? 'king' : 'queen');
    }
    // (the streetcars come a few seconds after the first frame: a ride asked for before that waits for them)
    if (!window.__CITY_APP.late.built) { window.__CITY_APP.late.done.then(() => rideFeatured(route)); return true; }
    if (controllerManager.activeMode !== 'person' && controllerManager.activeMode !== 'cyclist') selectMode('cyclist');
    touchControls.reset();
    gamepadControls.reset();
    return streetcarRide.featured(route);
  }

  // Steps through CAMERA_PRESETS (V / Shift+V, and the arrows either side of the camera name)
  function cycleCamera(step) {
    if (rideSession.active) return selectCamera(cameraSystem.activePresetId === 'pov' ? 'chase' : 'pov', true);
    if (subwayRide.inside) return selectCamera('pov', true);
    const n = CAMERA_PRESETS.length;
    const idx = CAMERA_PRESETS.findIndex((p) => p.id === cameraSystem.activePresetId);
    selectCamera(CAMERA_PRESETS[(idx + step + n) % n].id, true);
  }

  // timeId: a preset (golden, midday, twilight, midnight: a manual override) or 'live', Toronto's time & weather now
  function selectTime(timeId) {
    liveSky.active = timeId === 'live';
    applyVisualTime(timeId);
    if (rideSession.held) return;
    const hour = liveSky.active ? LIVE.torontoClock(liveNow()).hour : window.CITY.SUN_HOURS[timeId];
    if (trafficSystem.setHour && hour !== undefined) trafficSystem.setHour(hour); // (the City's volumes at that hour)
    if (roadworks && roadworks.setHour && hour !== undefined) roadworks.setHour(hour); // (the road works at work at that hour)
    liveSky.hour = liveSky.active ? hour : null;
    // the TTC's headways for that hour (transit.js; live: the preset nearest the light)
    if (window.CITY.TRANSIT) window.CITY.TRANSIT.setTime(lightingSystem.activePresetId);
  }
  // No sky change may render while precompileShaders() runs (6b below). Each one re-bakes the environment map, six
  // renders of the sky dome, and in there that would (a) draw the sky under the scene pass's target & MRT, which the
  // precompile leaves on the renderer across its awaits, into the bake's one-attachment cube target: a fragment shader
  // with an empty output struct ("struct OutputType {}") and six invalid command buffers, and (b) build the sky's shader
  // in the middle of another material's build (three's node builds must not interleave: the MRT node they share kept
  // the bake's empty member list, and that material's shader came out empty too). A change that comes in meanwhile is
  // applied as the precompile ends, before the warm-up frame. That is where Pearson's reading lands on a real open: its
  // fetch has usually finished while the city builds, and its handler runs at the startup's first await, inside the
  // precompile (bead st-eyy2; tools/check-live-sky-startup.mjs reproduces it with a capture fixture)
  const visualGate = { compiling: false, pending: null };
  // The same visual seam serves photo overrides now and continuous environment state later.
  function applyVisualTime(timeId) {
    if (visualGate.compiling) { visualGate.pending = timeId; return; } // (the latest change wins)
    const apply = () => {
      if (timeId === 'live') {
        const w = liveWeather();
        liveSky.weather = w;
        const p = lightingSystem.applyLive(liveNow(), w.look);
        // (the grey day's exposure lift is a daytime camera's: none at night)
        colorGrade.applyPreset(p.id, p.weights, w.look.saturation, 1 + ((w.look.exposure ?? 1) - 1) * (1 - p.weights.midnight));
        skyClouds?.setWeather(w.look);
        precipitation.set(w.look, Math.min(1, Math.max(0.15, p.hemiIntensity * 0.55)));
        applySeason(true, w); // (the scenery on Toronto's date: leaves, grass, snow)
      } else {
        lightingSystem.applyPreset(timeId); colorGrade.applyPreset(lightingSystem.activePresetId);
        skyClouds?.setWeather(null);
        precipitation.set(null);
        applySeason(false); // (a preset is the classic summer)
      }
    };
    if (shaderTimeHold) shaderTimeHold.render(apply, { hold: rideSession.held });
    else apply();
    timeButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-time') === timeId);
    });
    renderLiveButton(timeId === 'live');
    // (on a phone the time buttons scroll inside the toolbar: keep the chosen one in view)
    const chosen = timeId === 'live' ? liveBtn : document.getElementById(`time-${timeId}`);
    if (chosen && chosen.parentElement.scrollWidth > chosen.parentElement.clientWidth) chosen.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  }

  // ---- Live sky ------------------------------------------------------------------------------------------------------
  // On by default (live-sky.js resolveStartup: ?time=<preset> and every automated capture open on a preset instead).
  // The sun follows the real clock: re-placed every minute while live (and on reopen), the reading re-asked every 30
  // minutes (ECCC observes hourly). A capture fixture (?liveClock=, ?liveWeather=, or liveSky.inject) holds both still.
  const liveSky = { active: false, start: { ...liveStart }, reading: null, readingAt: 0, weather: LIVE.weatherFor(null), hour: null };
  const liveNow = () => (liveSky.start.fixedClock ? new Date(liveSky.start.fixedClock.getTime()) : new Date());
  // People on the ice (skaters.js): only in the ice season, within the rinks' hours (the clock, live or a preset's hour), and after
  // dusk only on rinks the City lists with lights
  const skaters = window.CITY.buildSkaters?.(scene, {
    sites: rinks?.sites || [],
    getHour: () => (liveSky.active ? LIVE.torontoClock(liveNow()).hour : window.CITY.SUN_HOURS[lightingSystem.activePresetId] ?? 13),
    getDark: () => (window.CITY.cityUniforms?.uInteriorGlow?.value ?? 0) > 0.9
  });
  function liveWeather() {
    if (liveSky.start.fixedCondition != null) {
      const { key, look } = LIVE.weatherFromCondition(liveSky.start.fixedCondition);
      return { key, look, reading: { condition: liveSky.start.fixedCondition }, stale: false };
    }
    return LIVE.weatherFor(liveSky.reading, Date.now());
  }

  // ---- Seasons -------------------------------------------------------------------------------------------------------
  // While live the scenery follows Toronto's date (seasons.js, docs/live-sky.md "Seasons"): the broadleaf trees' leaves
  // & colour, the grass, and snow lying on the ground when Pearson reports snow or ECCC's morning record has some (asked
  // for every 3 hours from mid-October to April). A preset is the classic summer of 22 August. Only the season uniforms
  // change (tsl-materials.js cityUniforms), and only when a value does: no material or shader is rebuilt. A capture
  // fixture's ?liveDate= & ?liveSnow= (honoured where ?liveClock= is) hold the day and the record still.
  const SEASONS = window.CITY.SEASONS;
  const season = { ...SEASONS.resolveCapture({ search: location.search, webdriver: navigator.webdriver === true }), record: null, recordAt: 0, state: null };
  const SEASON_UNIFORMS = { leaf: 'uLeaf', autumn: 'uAutumn', spring: 'uSpring', dormant: 'uDormant', snow: 'uSnow' };
  function applySeason(live, weather = null) {
    const now = liveNow();
    const day = live ? (season.fixedDate || SEASONS.torontoDate(now)) : SEASONS.SUMMER_DATE;
    const s = live ? SEASONS.seasonFor(day) : SEASONS.SUMMER;
    let snow = 0;
    if (live) {
      const record = season.fixedSnowCm != null ? SEASONS.fixtureRecord(season.fixedSnowCm, now.getTime()) : season.record;
      snow = SEASONS.snowCover({ weatherKey: weather?.key ?? null, temp: weather?.reading?.temp ?? null, record, now: now.getTime() });
      if (!liveSky.start.capture && SEASONS.snowSeason(day) && Date.now() - season.recordAt > 3 * 3600 * 1000) refreshSnowRecord();
    }
    const values = { leaf: s.leaf, autumn: s.autumn, spring: s.spring, dormant: s.dormant, snow };
    const cu = window.CITY.cityUniforms;
    for (const [k, name] of Object.entries(SEASON_UNIFORMS)) if (cu[name].value !== values[k]) cu[name].value = values[k];
    if (window.CITY.SkyOcclusion) window.CITY.SkyOcclusion.setLeaf(values.leaf); // (the trees' crowns are in the sky occlusion's map while in leaf)
    season.state = { live, month: day.month, day: day.day, phase: snow >= 0.5 ? 'snow' : s.phase, ...values };
    season.snowPending = false;
    season.weatherPending = false;
  }
  // Photo framing, a photo capture, or film mode owns the picture (st-7dey). A snow record or a
  // weather reading that finishes then stays in the cache. The uniforms move once the owner lets go.
  function presentationOwned() {
    return !!(rideSession.held || photoCapture || window.__CITY_APP?.film?.active);
  }
  function flushDeferredPresentation() {
    const weather = !!season.weatherPending && !presentationOwned();
    if (weather) season.weatherPending = false;
    const snow = SEASONS.releaseSnowPresentation(season, {
      live: liveSky.active && !liveSky.start.fixedClock, owned: presentationOwned()
    });
    if (!liveSky.active || liveSky.start.fixedClock || presentationOwned()) return;
    if (weather) applyVisualTime('live');
    else if (snow) applySeason(true, liveSky.weather);
  }
  function acceptWeatherReading(r) {
    if (r) liveSky.reading = r;
    const gate = SEASONS.liveReadingArrived({ live: liveSky.active, owned: presentationOwned(), fixed: !!liveSky.start.fixedClock });
    if (gate === 'apply') applyVisualTime('live');
    else if (gate === 'defer') season.weatherPending = true;
  }
  function refreshSnowRecord() {
    const generation = (season.snowNext = (season.snowNext || 0) + 1);
    season.recordAt = Date.now();
    SEASONS.fetchSnowRecord().then((r) => {
      if (!SEASONS.noteSnowRecord(season, r, { live: liveSky.active, owned: presentationOwned(), generation })) return;
      applySeason(true, liveSky.weather);
    });
  }
  const liveBtn = document.getElementById('time-live');
  const liveLabel = liveBtn && liveBtn.querySelector('.seg-label');
  function liveSummary() {
    const clock = LIVE.torontoClock(liveNow()).label;
    const w = liveSky.weather;
    const sky = w.reading && w.key ? w.reading.condition.toLowerCase() : '';
    return { clock, sky };
  }
  function renderLiveButton(active) {
    if (!liveBtn) return;
    liveBtn.classList.toggle('active', active);
    liveBtn.setAttribute('aria-pressed', String(active));
    const { clock, sky } = liveSummary();
    if (liveLabel) liveLabel.textContent = active ? `Live · ${clock}` : 'Live';
    liveBtn.title = active
      ? `Live: Toronto at ${clock}${sky ? `, ${sky} at Pearson (Environment and Climate Change Canada)` : ''}`
      : 'Back to live: Toronto\'s time of day and weather right now';
  }
  const elToast = document.getElementById('toast');
  let toastTimer = 0;
  function toast(text, ms = 2800) {
    if (!elToast) return;
    elToast.textContent = text;
    elToast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => elToast.classList.remove('show'), ms);
  }
  function liveTick() {
    if (!liveSky.active || rideSession.held || photoCapture || window.__CITY_APP?.film?.active || document.hidden) return;
    if (liveSky.start.fixedClock) return; // (a capture fixture holds still)
    if (!liveSky.start.capture && Date.now() - liveSky.readingAt > 30 * 60 * 1000) refreshReading();
    const before = lightingSystem.activePresetId;
    applyVisualTime('live');
    const hour = LIVE.torontoClock(liveNow()).hour;
    if (trafficSystem.setHour && (liveSky.hour === null || Math.abs(hour - liveSky.hour) >= 0.25)) { trafficSystem.setHour(hour); if (roadworks && roadworks.setHour) roadworks.setHour(hour); liveSky.hour = hour; }
    if (window.CITY.TRANSIT && lightingSystem.activePresetId !== before) window.CITY.TRANSIT.setTime(lightingSystem.activePresetId);
  }
  function refreshReading() {
    const generation = (liveSky.readingGeneration = (liveSky.readingGeneration || 0) + 1);
    liveSky.readingAt = Date.now();
    LIVE.fetchReading().then((r) => {
      if (generation !== liveSky.readingGeneration) return;
      acceptWeatherReading(r);
    });
  }
  setInterval(liveTick, 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) liveTick(); });
  liveReading.then((r) => {
    if (liveSky.start.capture) {
      // (?liveReading=1: the fixture's condition lands here, as Pearson's reading does; an inject() since has the say)
      if (r == null || liveSky.start.lateCondition !== r) return;
      liveSky.start.fixedCondition = r;
      liveSky.start.lateCondition = null;
      // The fixture's condition is the sky. Apply it unless photo or film currently owns the picture.
      if (presentationOwned()) season.weatherPending = true;
      else if (liveSky.active) applyVisualTime('live');
      return;
    }
    liveSky.readingAt = Date.now();
    acceptWeatherReading(r);
  });

  // Popovers (native [popover]: light dismiss & Esc for free) open against the control that toggles them: data-anchor
  // names the element they sit above / below, data-align the one whose right edge they line up with
  const popovers = document.querySelectorAll('.popover[popover]');
  const supportsPopover = typeof HTMLElement.prototype.togglePopover === 'function';
  function closePopovers() {
    if (!supportsPopover) return;
    popovers.forEach((pop) => {
      if (pop.matches(':popover-open')) pop.hidePopover();
    });
  }
  popovers.forEach((pop) => {
    const invoker = document.querySelector(`[popovertarget="${pop.id}"]`);
    pop.addEventListener('beforetoggle', (e) => {
      const open = e.newState === 'open';
      if (invoker) invoker.classList.toggle('is-open', open);
      if (!open) return;
      const anchor = document.getElementById(pop.dataset.anchor) || invoker;
      const align = document.getElementById(pop.dataset.align) || invoker;
      if (!anchor || !align) return;
      const r = anchor.getBoundingClientRect();
      const spaceAbove = Math.max(0, r.top - 20);
      const spaceBelow = Math.max(0, window.innerHeight - r.bottom - 20);
      let above = pop.dataset.side === 'above';
      // The camera control moves to the top on touch screens; open toward the available space.
      if ((above ? spaceAbove : spaceBelow) < 160) above = spaceAbove > spaceBelow;
      pop.style.right = `${Math.max(8, window.innerWidth - align.getBoundingClientRect().right)}px`;
      if (above) {
        pop.style.top = 'auto';
        pop.style.bottom = `${window.innerHeight - r.top + 8}px`;
        pop.style.maxHeight = `${spaceAbove}px`;
      } else {
        pop.style.bottom = 'auto';
        pop.style.top = `${r.bottom + 8}px`;
        pop.style.maxHeight = `${spaceBelow}px`;
      }
    });
  });

  modeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      selectMode(btn.getAttribute('data-mode'));
    });
  });

  cameraButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      selectCamera(btn.getAttribute('data-camera'), true);
      closePopovers();
    });
  });

  const camPrevBtn = document.getElementById('cam-prev');
  const camNextBtn = document.getElementById('cam-next');
  if (camPrevBtn) camPrevBtn.addEventListener('click', () => cycleCamera(-1));
  if (camNextBtn) camNextBtn.addEventListener('click', () => cycleCamera(1));

  timeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const wasLive = liveSky.active;
      selectTime(btn.getAttribute('data-time'));
      if (wasLive) toast(`${btn.title}: a fixed sky. Live brings back Toronto's sky now`);
    });
  });
  if (liveBtn) liveBtn.addEventListener('click', () => {
    if (liveSky.active) return;
    selectTime('live');
    const { clock, sky } = liveSummary();
    toast(`Live: ${clock} in Toronto${sky ? `, ${sky}` : ''}`);
  });

  // A mouse click mustn't leave the focus on a HUD button, or Space (jump / ascend) and Enter would press it again
  document.addEventListener('click', (e) => {
    const btn = e.target instanceof Element ? e.target.closest('button') : null;
    if (btn && e.detail > 0) btn.blur();
  });

  // Where you are: the place's name over its street corner, drawn as a pair of street-name signs
  const roadNames = new Set(window.CITY.ROADS.map((r) => r.name));
  const placeNames = new Set(window.CITY.CITY_LANDMARKS.map((l) => l.name));
  let locationText = '';
  function renderLocation(label) {
    if (!elLocation || label === locationText) return;
    locationText = label;
    let place = '';
    let streets = label;
    const split = label.indexOf(' · ');
    if (split >= 0) {
      place = label.slice(0, split);
      streets = label.slice(split + 3);
    } else if (placeNames.has(label) || (!label.includes(' & ') && !roadNames.has(label))) {
      place = label;
      streets = '';
    }
    const nodes = [];
    if (place) {
      const el = document.createElement('div');
      el.className = 'location-place';
      el.textContent = place;
      nodes.push(el);
    }
    if (streets) {
      const row = document.createElement('div');
      row.className = 'location-signs';
      if (streets.startsWith('near ')) {
        streets = streets.slice(5);
        const near = document.createElement('span');
        near.className = 'location-near';
        near.textContent = 'near';
        row.appendChild(near);
      }
      for (const name of streets.split(' & ')) {
        const sign = document.createElement('span');
        sign.className = 'street-sign';
        sign.textContent = name;
        row.appendChild(sign);
      }
      nodes.push(row);
    }
    elLocation.replaceChildren(...nodes);
  }

  // --- Biidaasige Park and the Port Lands, built after the city is on screen (js/park-detail.js, docs/park-detail-loading.md) ---
  // Their scripts are not part of the start-up unless the visit starts in them (parkDetailAtStart). Otherwise, once the city is
  // ready: the scripts load, the park and the Port Lands are built a few milliseconds a frame into a hidden stage, joined to the
  // culling and warmed a few meshes a frame (drawn at nothing, so their pipelines build while the player cannot see them), and
  // then, on one frame that builds nothing, shown: the trees the park replaces leave the tree field, the ground the park draws is
  // masked, its colliders and lamps join. A teleport, link or ride into them before that waits for it (parkDetailGate).
  let streamingReadyAt = 0; // (set when the loading screen goes: sites are asked for by distance from then)
  const streamLast = { x: 0, z: 0 }, streamFocusV = { x: 0, z: 0 };
  let parkDetailState = parkDetailAtStart ? 'built' : 'pending'; // pending | building | built | failed
  if (parkDetailAtStart && parkDetail) parkDetail.state = 'built';
  if (!parkDetailAtStart) {
    const PD = window.CITY.parkDetail;
    streaming.registerSite({
      id: 'biidaasige', label: 'Biidaasige Park and the Port Lands', box: PD.REGION, radius: PD.NEAR_M, level: window.CITY.streamingLib.LEVELS.N,
      load: () => PD.load(),
      * steps({ job }) {
        const C = window.CITY, t0 = performance.now();
        parkDetailState = 'building';
        PD.startedAt = t0; // (performance.now() when the build began: the captures line it up with their frame times)
        const marks = [];
        const mark = (label) => marks.push(`${label} ${Math.round(performance.now() - t0)}ms`);
        mark('scripts');
        yield STREAM_FRAME;
        const stage = siteStage('ParkDetail');
        const park = C.createBiidaasigeParkSteps ? yield* C.createBiidaasigeParkSteps(THREE, null) : null;
        if (park) stage.add(park.group);
        mark('park');
        yield STREAM_FRAME;
        const portLandsNew = C.createPortLandsSteps ? yield* C.createPortLandsSteps(THREE, null, { parkRing: park?.parkRing }) : null;
        if (portLandsNew) stage.add(portLandsNew.group);
        mark('portLands');
        yield STREAM_FRAME;
        const amenities = buildParkAmenities(stage, park);
        mark('amenities');
        yield STREAM_FRAME;
        const lamps = [];
        const lighting = buildParkLighting(stage, park, (sites) => { for (const s of sites) lamps.push(s); });
        mark('lighting');
        yield STREAM_FRAME;
        yield* mountStageSteps(stage, mark);
        const lateColliders = [...(park?.colliders || []), ...(portLandsNew?.colliders || []), ...(amenities?.colliders || []), ...(lighting?.colliders || [])];
        if (lateColliders.length) window.CITY.WorldCollision.swap([], lateColliders); // (the controllers add them to their cells)
        mark('restored');
        if (park && ezTrees) {
          const clear = ezTrees.retire((x, z) => C.biidaasigeParkClearAt?.(x, z));
          if (C.biidaasigeParkStats) Object.assign(C.biidaasigeParkStats, { treesRetired: clear });
        }
        mark('trees');
        // the ground the park draws is cut out of the city's: one material a frame (each one's shader builds on its next draw)
        if (park && C.maskBiidaasigeParkGroundSteps) {
          yield STREAM_FRAME;
          const masked = (yield* onePerFrame(C.maskBiidaasigeParkGroundSteps(scene, park.river, park.dogSurfaces, park.woodchipIsland, park.threeIsland))) || 0;
          yield STREAM_FRAME;
          C.maskBiidaasigePlayIslandPaths?.(park.paths?.group, [park.woodchipIsland, park.threeIsland]);
          if (C.biidaasigeParkStats) C.biidaasigeParkStats.nativeGroundMaterialsMasked = masked;
        }
        mark('masked');
        if (lamps.length) streetDetails.addLampSites(lamps);
        if (portLandsNew) portLands = portLandsNew;
        mark('shown');
        parkDetailState = 'built';
        PD.state = 'built';
        PD.slow = job.slow || [];
        console.info(`[park-detail] built after the city was ready: ${marks.join(', ')}; steps over 40 ms: ${PD.slow.join(', ') || 'none'}`);
        PD.marks = marks;
        return true;
      },
      onDone(ok) {
        if (ok) return;
        parkDetailState = 'failed';
        console.warn('[park-detail] the park and the Port Lands could not be built; the base city stays as it is');
      }
    });
  }
  // High Park (js/high-park-features.js, js/park-cover.js): its paths, beds, fences, fountains, Colborne Lodge, the zoo, then its grass
  // rings, shrubs and willows. What the base city needs of it at its own build (where the paths and buildings are, so the trees keep
  // off them: highParkFeatureAt; the ground's far meadow: parkCoverGroundInto and its maps) is data and stays at start-up
  if (highParkSite) {
    const HB = window.CITY.HIGH_PARK_COVER_DATA.box;
    streaming.registerSite({
      id: 'high-park', label: 'High Park', box: { x0: HB.x0, x1: HB.x1, z0: HB.z0, z1: HB.z1 }, radius: 1600, level: window.CITY.streamingLib.LEVELS.N,
      * steps({ job }) {
        const C = window.CITY, marks = [], t0 = performance.now();
        const mark = (label) => marks.push(`${label} ${Math.round(performance.now() - t0)}ms`);
        const stage = siteStage('HighParkSite');
        const features = yield* C.buildHighParkFeaturesSteps(stage);
        mark('features');
        yield STREAM_FRAME;
        const cover = C.buildParkCoverSteps ? yield* C.buildParkCoverSteps(stage) : null;
        mark('cover');
        yield STREAM_FRAME;
        yield* mountStageSteps(stage, mark, { cull: false, freeze: false });
        if (features?.colliders?.length) window.CITY.WorldCollision.swap([], features.colliders); // (the controllers add them to their cells)
        highParkFeatures = features;
        parkCover = cover;
        mark('shown');
        console.info(`[high-park] built after the city was ready: ${marks.join(', ')}; busy ${Math.round(job.busyMs)} ms in ${job.units} units; steps over 40 ms: ${(job.slow || []).join(', ') || 'none'}`);
        return true;
      },
      onDone(ok) { if (!ok) console.warn('[high-park] the park\'s features and cover could not be built; the base city stays as it is'); }
    });
  }
  // A destination in a site that is not built waits for it (a teleport, a link, Sights, the map): the sites at or near the point are
  // asked for first, and the frame budget goes up to the loading screen's while the jump waits (js/streaming.js; the plan's section 3.8)
  function siteGate(x, z) {
    const waits = [...streaming.sites.values()].filter((s) => s.state !== 'resident' && s.state !== 'failed' && window.CITY.streamingLib.inBox(s.box, x, z, 400));
    if (!waits.length) return null;
    streaming.setVeil(true);
    const all = Promise.all(waits.map((s) => streaming.request(s.id, { pin: true }))).then((oks) => oks.every(Boolean));
    all.finally(() => streaming.setVeil(false));
    all.label = waits.map((s) => s.label).join(' and ');
    return all;
  }

  // --- The traffic and the transit layer, built after the first frame (js/late-build.js, docs/start-up-load.md, jf-xgi) ---
  // The cars, buses and people exist (made above); what is built here is the road network and what works on it. Each builder runs a few
  // milliseconds a frame (their generators yield; `late.tick()` is called once a frame), into a hidden stage; what it makes is then joined
  // to the culling, its meshes drawn at nothing a few a frame so their pipelines build before they show, and moved into the scene.
  // Everything that asks for this before it is there (a ride on a streetcar, the road works' hour, the audio's listener) waits or is kept
  // and handed over: the shell `trafficSystem`, `streetcarRide`, and the `late.done` promise.
  const lateStage = new THREE.Group();
  lateStage.name = 'LateTransitStage';
  lateStage.visible = false; // (nothing built here is drawn until it is joined to the culling and its pipelines have built)
  scene.add(lateStage);
  const LATE_STATIC = new Set(['RoadMarkings', 'PedestrianSignalPoles', 'CityRoadworks']); // (the cullingRoots among what is built here)
  let lateWarm = false; // (after the first frame: the meshes' pipelines are built a few at a time before they show; ?late=0 builds them with the city's own)
  const lateNextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
  const lateLog = [];
  const lateMark = (label, t0) => lateLog.push(`${label} ${Math.round(performance.now() - t0)}ms`);
  // a builder's colliders: into the list, and to the controllers if they exist already
  const lateColliders = (list) => {
    if (!list || !list.length) return;
    pushAll(allColliders, list);
    window.CITY.WorldCollision.swap([], list); // (the controllers add them to their cells)
  };
  const lateSteps = (name, steps) => (lateOn ? late.run(name, steps) : Promise.resolve(late.drive(steps)));
  const lateCall = (name, fn) => lateSteps(name, (function* () { yield name; return fn(); })());
  async function adoptLateStage() {
    const roots = lateStage.children.slice();
    if (!roots.length) return;
    const tA = performance.now();
    lateStage.updateMatrixWorld(true);
    const statics = [...LATE_STATIC].map((name) => lateStage.getObjectByName(name)).filter(Boolean); // (the culling roots among what was built: some stand inside another group)
    let cull = null;
    if (statics.length) {
      cull = setupSceneCulling(scene, statics, lightingSystem.sunLight.shadow, { append: true, hold: true });
      for (const root of statics) {
        root.updateMatrixWorld(true);
        root.updateMatrixWorld = () => {}; // (as the city's: the static groups never move)
        root.traverse((o) => { if (o.isLight) staticLights.push(o); });
      }
    }
    const tB = performance.now();
    window.CITY.gateEmptyInstances(lateStage);
    lateStage.traverse((o) => {
      if (renderer.backend.isWebGPUBackend && o.isInstancedMesh) o.instanceMatrix = new THREE.StorageInstancedBufferAttribute(o.instanceMatrix.array, 16);
      if (!QUALITY.ssr) for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) m.mrtNode = null;
    });
    const tC = performance.now();
    lateStage.visible = true;
    let warmed = 0;
    if (lateWarm) {
      // drawn at nothing, a few a frame, so each one's pipelines build while it cannot be seen
      const warm = [], ranges = new Map();
      lateStage.traverse((o) => {
        if (!(o.isMesh || o.isLine || o.isPoints) || !o.visible) return;
        warm.push({ o, fc: o.frustumCulled, count: o.isInstancedMesh ? o.count : -1 });
        if (o.isInstancedMesh) o.count = 0;
        else if (o.geometry && !ranges.has(o.geometry)) { ranges.set(o.geometry, { ...o.geometry.drawRange }); o.geometry.setDrawRange(0, 0); }
        o.visible = false;
        o.frustumCulled = false;
      });
      warmed = warm.length;
      // (a mesh's first draw is a pipeline build, 10 to 60 ms, unless another mesh with the same material and layout has drawn: `sharesPipelineWith`.
      // So the ones that build a pipeline of their own go one a frame (two where frames are quick), and the rest, which only join a built one, a few at a time)
      const own = warm.filter((w) => !w.o.userData.sharesPipelineWith), rest = warm.filter((w) => w.o.userData.sharesPipelineWith);
      let frameAt = performance.now();
      for (const [list, perFrame] of [[own, null], [rest, 8]]) {
        let per = perFrame || 2;
        for (let k = 0; k < list.length; k += per) {
          for (let j = k; j < Math.min(list.length, k + per); j++) list[j].o.visible = true;
          await lateNextFrame();
          const now = performance.now(), took = now - frameAt;
          frameAt = now;
          if (!perFrame) per = took > 30 ? 1 : 2;
        }
      }
      for (let i = 0; i < 2; i++) await lateNextFrame();
      for (const w of warm) { if (w.count >= 0) w.o.count = w.count; w.o.frustumCulled = w.fc; }
      for (const [geometry, range] of ranges) geometry.setDrawRange(range.start, range.count);
    }
    lateLog.push(`adopt: culling ${Math.round(tB - tA)}ms, storage ${Math.round(tC - tB)}ms, warm ${warmed} meshes ${Math.round(performance.now() - tC)}ms`);
    for (const root of roots) scene.add(root); // (out of the stage, to the scene's top level where the city's groups are)
    if (cull) window.CITY.releaseCullingHold(cull);
    // the phone tiers: the CPU copies of what the GPU now holds go (as the city's own, at ready)
    if (lateWarm && (QUALITY.lean || window.CITY.FAR_BAND)) setTimeout(() => window.CITY.releaseCpuCopies(renderer, roots.filter((r) => ['RoadMarkings', 'RailCorridor', 'Streetcars'].includes(r.name)), uploadedTextures), 3000);
  }
  async function buildTrafficAndTransit() {
    const C = window.CITY, t0 = performance.now();
    // the road network, the lanes' logic, the signals: the rest of the traffic system
    const real = await lateSteps('traffic', trafficSteps);
    trafficSystem.fill(real);
    const trafficUpdate = real.update;
    trafficSystem.update = () => {}; // (nobody drives until the buses' routes, the streetcars and the rail corridor are in: the cars and the people appear then)
    if (trafficHour !== null) real.setHour(trafficHour);
    if (trafficListener) real.setCollisionListener(trafficListener);
    const network = trafficSystem.network;
    await lateSteps('patioLanes', (function* () {
      if (C.auditPatioLanesSteps) yield* C.auditPatioLanesSteps(network);
      yield 'closeRoads';
      // the park roads closed to cars: West Road and Colborne Lodge Drive's middle always, all of them on a weekend
      if (C.closeHighParkRoadsSteps) yield* C.closeHighParkRoadsSteps(network);
      else C.closeHighParkRoads?.(network);
    })());
    lateMark('traffic', t0);
    // the cars parked at the curbs where the City allows it, clear of the lanes just built (parked-cars.js): solid to the
    // player and the walkers, and the traffic's swerves keep off them (traffic.js wayRound). ?parked=0 leaves them out
    parkedCars = C.buildParkedCarsSteps ? await lateSteps('parkedCars', C.buildParkedCarsSteps(lateStage, network, { patioColliders: patios.colliders })) : null;
    if (parkedCars) {
      lateColliders(parkedCars.colliders);
      network.parkedAt = parkedCars.parkedAt;
    }
    lateMark('parkedCars', t0);
    // the City's reported road works & closures, on the roads they are reported on (roadworks.js; ?roadworks=0 leaves them out;
    // a feed that is down or late draws none)
    if (lateOn) await lateNextFrame();
    roadworks = C.buildRoadworks ? await C.buildRoadworks(lateStage, { trafficSystem, parkedAt: parkedCars?.parkedAt, colliders: allColliders }) : null;
    if (roadworks) lateColliders(roadworks.colliders);
    if (roadworks && trafficHour !== null && roadworks.setHour) roadworks.setHour(trafficHour);
    lateMark('roadworks', t0);
    // the people's heads at every crosswalk, the midblock signals & the pedestrian crossovers (pedestrian-signals.js)
    if (C.buildPedestrianSignalsSteps) {
      const signals = await lateSteps('pedSignals', C.buildPedestrianSignalsSteps(lateStage, trafficSystem, streetDetails.signalClock));
      lateColliders(signals?.colliders);
    }
    lateMark('pedSignals', t0);
    // the TTC's streetcars, which the traffic keeps behind
    streetcars = await lateSteps('streetcars', C.createStreetcarsSteps(lateStage, trafficSystem));
    lateMark('streetcars', t0);
    // the TTC's buses on their routes (transit-buses.js), in place of roaming ones
    transitBuses = C.createTransitBusesSteps ? await lateSteps('transitBuses', C.createTransitBusesSteps(trafficSystem)) : null;
    lateMark('transitBuses', t0);
    // the Union Station Rail Corridor's tracks & GO trains (rail-corridor.js)
    railCorridor = await lateSteps('railCorridor', C.createRailCorridorSteps(lateStage, trafficSystem));
    lateColliders(railCorridor.colliders); // the raised tracks' embankments (the player's only)
    lateMark('railCorridor', t0);
    // the streetcars' sounds (audio branch: reads streetcars.cars, safe before the audio exists)
    if (C.Audio && C.Audio.addStreetcars) C.Audio.addStreetcars(streetcars);
    streetcarRide = await lateSteps('streetcarRide', C.createStreetcarRideSteps({ ...streetcarRideOptions, streetcars }));
    lateMark('streetcarRide', t0);
    await lateSteps('roadPaint', window.CITY.buildRoadPaintSteps(lateStage, network));
    if (network.releasePaint) network.releasePaint();
    lateMark('roadPaint', t0);
    // the sidewalk lines round where the player is, which the people about to appear there would each build in the first frame
    await lateSteps('warmPeople', trafficSystem.warmSteps(cameraSystem.currentPos.x, cameraSystem.currentPos.z));
    lateMark('warmPeople', t0);
    await adoptLateStage();
    lateMark('adopted', t0);
    if (lateOn) trafficSystem.startRamp?.(8, cameraSystem.currentPos.x, cameraSystem.currentPos.z); // (the cars and the people come in over 8 s, not all in the first frame)
    trafficSystem.update = trafficUpdate;
    const builtIn = Math.round(performance.now() - t0);
    console.info(`[late] traffic and transit built after the first frame in ${builtIn} ms: ${lateLog.join(', ')}; steps over 25 ms: ${late.slow.join(', ') || 'none'}`);
    window.__CITY_APP.late.built = true;
    resolveLate(true);
    window.__CITY_APP.late.ms = builtIn;
    window.__CITY_APP.late.log = lateLog;
  }
  let resolveLate = null;
  const lateDone = new Promise((resolve) => { resolveLate = resolve; });
  let lateStarted = false;
  function startLateBuild() { // (the first frame has been drawn: the loop calls this once)
    if (lateStarted || !lateOn) return;
    lateStarted = true;
    lateWarm = true;
    buildTrafficAndTransit().then(() => resolveLate(true), (error) => {
      console.warn('[late] the traffic and the transit layer could not be built', error);
      window.__CITY_APP.late.failed = String(error && error.stack || error);
      resolveLate(false);
    });
  }

  // y: the surface arrived on, where it matters (the Don Valley pilot: a deck or the valley's floor under it;
  // city-config.js streetArrival), else the street level
  function teleportTo(x, z, heading = Math.PI, y = null) {
    // (a place in a site that is not built yet, Biidaasige Park, the Port Lands or High Park: the jump waits for it)
    const holdFor = siteGate(x, z);
    if (holdFor) {
      toast(`Loading ${holdFor.label}…`, 4000);
      holdFor.then((ok) => { if (ok) teleportTo(x, z, heading, y); else toast('That place could not load. Try again in a moment.', 4000); });
      return null;
    }
    if (!cancelTransit()) return null;
    tourGuide?.setAutoDrive(false);
    const destination = y === null || controllerManager.activeMode === 'helicopter' ? controllerManager.teleportActiveTo(x, z, heading)
      : controllerManager.teleportActiveTo(x, z, heading, y);
    touchControls.reset();
    gamepadControls.reset();
    cameraSystem.resetForTeleport();
    selectCamera('chase', true);
    return destination;
  }

  let mapOverlay = null, helpOverlay = null;
  const mapSystem = new CityMapSystem({
    controllerManager,
    cameraSystem,
    trafficSystem,
    onToggle: (open) => {
      if (open) {
        if (window.CITY.uiOverlay === 'help') toggleHelp(false);
        if (window.CITY.uiOverlay && window.CITY.uiOverlay !== 'map') return false;
        if (!mapOverlay) mapOverlay = openUiOverlay('map', { onClose: () => { mapOverlay = null; if (mapSystem.isFullMapOpen) mapSystem.toggleFullMap(false); } });
        if (!mapOverlay) return false;
      } else { mapOverlay?.release(); mapOverlay = null; }
      const mapHint = document.getElementById('fullmap-hover-info');
      if (open && touchControls.available && mapHint) {
        mapHint.textContent = 'Tap a place for directions · Drag to pan · Pinch to zoom';
      }
    },
    onTeleport: teleportTo
  });

  // The tour guide: search, directions, navigation & Tour Drive (tour-guide.js)
  tourGuide = createTourGuide({ scene, controllerManager, cameraSystem, mapSystem, trafficSystem, teleportTo, selectMode,
    buildingColliders: [cityBlocks.colliders, landmarkColliders], onPlaceChange: (open) => touchControls.setPanelOpen(open) });

  // The city's sound (audio-system.js): from the first click or key; [N] mutes, [B] horn / bike bell
  cityAudio = window.CITY.createCityAudio({ controllerManager, trafficSystem, highwayTraffic, streetDetails, cameraSystem, lightingSystem, mapSystem });

  function updateInputAvailability() {
    const blocked = !!window.CITY.uiOverlay;
    controllerManager.resetInput(); touchControls.reset(); gamepadControls?.reset();
    touchControls.setEnabled(!blocked && !rideSession.active);
    gamepadControls?.setEnabled(!blocked);
  }
  function onOverlayChange(current, previous) {
    if (current?.hold) {
      shaderTimeHold?.pause();
      window.CITY.TRANSIT?.setPresentationHeld(true);
      cityAudio?.system.setPresentationPaused(true);
    } else if (previous?.hold) {
      photoCapture?.release();
      shaderTimeHold?.release({ resume: true });
      lastTime = performance.now();
      window.CITY.TRANSIT?.setPresentationHeld(false);
      cityAudio?.system.setPresentationPaused(false);
      flushDeferredPresentation();
    }
    measurements?.markDiscontinuity(current?.hold || previous?.hold ? 'paused' : 'discontinuity');
    updateInputAvailability();
  }
  function openUiOverlay(id, options = {}) {
    if (!window.__CITY_APP?.ready || window.__CITY_APP.film?.active || document.hidden) return false;
    const originalTime = liveSky.active ? 'live' : lightingSystem.activePresetId;
    const originalCloudPhase = skyClouds?.context?.time;
    const lease = rideSession.openOverlay(id, { ...options, onClose: (result) => {
      if (options.hold && (originalTime === 'live' || lightingSystem.activePresetId !== originalTime)) applyVisualTime(originalTime);
      if (options.hold && Number.isFinite(originalCloudPhase) && skyClouds?.context) skyClouds.context.time = originalCloudPhase;
      options.onClose?.(result);
    } });
    if (lease && options.hold) {
      const pos = cameraSystem.currentPos.toArray(), look = cameraSystem.currentLookAt.toArray(), fov = cameraSystem.camera.fov;
      cameraSystem.cinema = () => ({ pos, look, fov });
    }
    return lease;
  }

  // Help: every control at a glance ([?] / F1)
  const helpModal = document.getElementById('help-modal');
  function toggleHelp(open = helpModal && helpModal.hidden) {
    if (!helpModal) return;
    if (open) {
      if (window.CITY.uiOverlay === 'map') mapSystem.toggleFullMap(false);
      if (window.CITY.uiOverlay && window.CITY.uiOverlay !== 'help') return false;
      if (!helpOverlay) helpOverlay = openUiOverlay('help', { onClose: () => { helpModal.hidden = true; helpOverlay = null; helpBtn?.focus(); } });
      if (!helpOverlay) return false;
    } else { helpOverlay?.release(); helpOverlay = null; }
    helpModal.hidden = !open;
    controllerManager.resetInput();
    if (open) {
      const card = helpModal.querySelector(`[data-help-mode="${rideSession.active ? rideSession.entity.type : controllerManager.activeMode}"]`);
      helpModal.querySelectorAll('[data-help-mode]').forEach((c) => c.classList.toggle('current', c === card));
    }
  }
  const helpBtn = document.getElementById('btn-help');
  if (helpBtn) helpBtn.addEventListener('click', () => toggleHelp());
  const helpClose = document.getElementById('help-close');
  if (helpClose) helpClose.addEventListener('click', () => toggleHelp(false));
  if (helpModal) helpModal.addEventListener('click', (e) => { if (e.target === helpModal) toggleHelp(false); });

  teleportButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-teleport');
      const loc = window.CITY.TELEPORT_LOCATIONS[key];
      if (loc) {
        teleportTo(loc.x, loc.z, loc.heading);
      }
      closePopovers();
    });
  });

  document.querySelectorAll('[data-ride]').forEach((btn) => {
    btn.addEventListener('click', () => {
      rideFeatured(btn.getAttribute('data-ride'));
      closePopovers();
    });
  });

  const openMapBtn = document.getElementById('btn-open-map');
  if (openMapBtn) openMapBtn.addEventListener('click', () => mapSystem.toggleFullMap(true));

  if (hudToggleBtn) {
    hudToggleBtn.addEventListener('click', () => {
      document.body.classList.toggle('hud-minimized');
      const isMin = document.body.classList.contains('hud-minimized');
      hudToggleBtn.setAttribute('aria-pressed', String(isMin));
      hudToggleBtn.setAttribute('aria-label', isMin ? 'Show HUD' : 'Hide HUD');
      hudToggleBtn.title = isMin ? 'Show the HUD [H]' : 'Clean view: hide the HUD [H]';
      if (isMin) closePopovers();
    });
  }

  // Global keyboard shortcuts for modes (1-4), cameras (V / 5-0), HUD (H), and R: back onto the nearest clear road,
  // facing along it (walking, driving & cycling; controllers.js findRoadReset)
  window.addEventListener('keydown', (e) => {
    if (isTypingInField(e)) return;
    if (window.CITY.uiOverlay) {
      if (e.code === 'Escape' && window.CITY.uiOverlay !== 'map') { e.preventDefault(); rideSession.closeOverlay(); }
      return;
    }
    switch (e.code) {
      case 'Digit1':
        selectMode('person');
        break;
      case 'Digit2':
        selectMode('car');
        break;
      case 'Digit3':
        selectMode('cyclist');
        break;
      case 'Digit4':
        selectMode('helicopter');
        break;
      case 'Digit5':
        selectCamera('chase', true);
        break;
      case 'Digit6':
        selectCamera('action', true);
        break;
      case 'Digit7':
        selectCamera('pov', true);
        break;
      case 'Digit8':
        selectCamera('trail', true);
        break;
      case 'Digit9':
        selectCamera('islands', true);
        break;
      case 'Digit0':
        selectCamera('cnTower', true);
        break;
      case 'KeyV':
        cycleCamera(e.shiftKey ? -1 : 1);
        break;
      case 'KeyH':
        if (hudToggleBtn) hudToggleBtn.click();
        break;
      case 'KeyE':
        // board the streetcar standing at the stop / get off at a stop (streetcar-ride.js)
        if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || mapSystem.isFullMapOpen || (helpModal && !helpModal.hidden)) break;
        subwayRide.action() || streetcarRide.action();
        break;
      case 'KeyR': {
        if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || mapSystem.isFullMapOpen) break;
        if (!cancelTransit()) break;
        const road = controllerManager.findRoadReset();
        if (road) teleportTo(road.x, road.z, road.heading);
        break;
      }
      case 'F1':
        e.preventDefault();
        toggleHelp();
        break;
      case 'Slash':
        if (e.shiftKey) toggleHelp(); // '?'
        break;
      case 'Escape':
        if (helpModal && !helpModal.hidden) toggleHelp(false);
        break;
    }
  });

  window.addEventListener('resize', () => {
    cameraSystem.onResize(window.innerWidth, window.innerHeight);
    renderer.setSize(window.innerWidth, window.innerHeight);
    placeModeIndicator();
    if (mapSystem.isFullMapOpen) {
      mapSystem.resizeFullCanvas();
      mapSystem.renderFullMap();
    }
  });

  // Links from the landing page: explore.html#place=National%20Mosque (go there), #to=... (directions to it),
  // #mode=walk|drive|cycle|fly, #locate (find where you really are)
  async function openDeepLink() {
    const params = new URLSearchParams(location.hash.slice(1));
    const mode = { walk: 'person', drive: 'car', cycle: 'cyclist', fly: 'helicopter' }[params.get('mode')];
    if (mode) selectMode(mode);
    if (params.get('park') === 'biidaasige') {
      const loc = window.CITY.TELEPORT_LOCATIONS.biidaasige;
      if (loc) teleportTo(loc.x, loc.z, loc.heading);
      return;
    }
    const place = params.get('place');
    const dest = params.get('to');
    if (params.has('locate')) tourGuide.requestLocation();
    const hit = (q) => (q ? tourGuide.search(q)[0] : null);
    if (params.has('ride')) {
      rideFeatured(params.get('ride') || '504');
      return;
    }
    const query = params.get('search');
    const junction = params.get('junction');
    let p;
    if (query) {
      try { p = await tourGuide.resolveSearchSelection(query, params.get('selection')); } catch {}
      if (!p) toast('That result could not be opened. Try searching again in Explore.', 6000);
    } else if (place) {
      p = junction ? tourGuide.search(place, { x: 0, z: 0 }).find((r) => r.id === junction) : hit(place);
    }
    if (p) {
      tourGuide.teleportToPlace(p);
      tourGuide.showPlace(p, { fly: false });
    } else if (dest && hit(dest)) {
      tourGuide.showDirections(hit(dest), { kind: 'mylocation', name: 'Your location' });
    }
  }

  // Initialize default selection: the restored player's mode, else the bicycle
  // a first visit starts on the bike at the start (Sugar Beach), facing the skyline; the idle car & walker wait on the
  // nearest road (Queens Quay) instead of standing on the lawn in front of the view
  const startAt = window.CITY.TELEPORT_LOCATIONS.start;
  if (!restoredPlayer && startAt) {
    for (const mode of ['car', 'person']) {
      controllerManager.setMode(mode);
      const road = controllerManager.findRoadReset();
      if (road) controllerManager.teleportActiveTo(road.x, road.z, road.heading);
    }
  }
  selectMode(restoredPlayer ? controllerManager.activeMode : 'cyclist');
  if (!restoredPlayer && startAt) controllerManager.teleportActiveTo(startAt.x, startAt.z, startAt.heading);
  if (window.CITY.BUILDING_GALLERY) { // (?gallery=presets: on foot in front of the first row)
    const at = window.CITY.BUILDING_GALLERY.start;
    selectMode('person');
    controllerManager.teleportActiveTo(at.x, at.z, at.heading);
  }
  selectCamera('chase', true);
  // Live by default: Toronto's time & weather (?time=<preset> and automated captures open on a preset, live-sky.js)
  selectTime(liveStart.mode === 'live' ? 'live' : liveStart.preset);
  if (liveStart.mode === 'live') console.info(`[live-sky] ${liveStart.reason}: ${LIVE.torontoClock(liveNow()).label} in Toronto, sun ${lightingSystem.live.elevation.toFixed(1)}° up`);
  // the web fonts change the buttons' widths once they arrive
  if (document.fonts) document.fonts.ready.then(placeModeIndicator);
  markInit('ui');

  // The loading screen stays up while the shaders compile (precompileShaders() & the warm-up frame, see the loop) and
  // until the first frame is on screen
  if (loadingStatus) {
    loadingStatus.textContent = 'Compiling Shaders & Render Pipelines...';
  }

  // ?compilelog=1: every shader build & render pipeline made after the loading screen (the on-demand compiles that
  // freeze the ride), with its object, material & pass, in window.__CITY_APP.compileLog
  const compileLog = new URLSearchParams(location.search).get('compilelog') === '1' ? [] : null;
  if (compileLog) {
    const nodes = renderer._nodes, pipes = renderer._pipelines;
    const label = (ro) => `${ro.object.name || ro.object.parent?.name || ro.object.type}|${ro.material.name || ro.material.type}|ctx${ro.context?.id}${ro.context?.depth === false ? '' : ''}`;
    const create = nodes._createNodeBuilder.bind(nodes);
    nodes._createNodeBuilder = (ro, mat) => {
      const b = create(ro, mat); b.__t0 = performance.now(); b.__ro = ro;
      return b;
    };
    const state = nodes._createNodeBuilderState.bind(nodes);
    nodes._createNodeBuilderState = (b) => {
      compileLog.push({ t: Math.round(performance.now()), kind: 'node', ready: !!(window.__CITY_APP && window.__CITY_APP.ready), what: b.__ro ? label(b.__ro) : '?', ms: +(performance.now() - b.__t0).toFixed(1) });
      return state(b);
    };
    // vertex & index buffers first uploaded mid-ride (the warm-up frame skips chunks that share a pipeline)
    const be = renderer.backend;
    for (const fn of ['createAttribute', 'createIndexAttribute']) {
      const orig = be[fn].bind(be);
      be[fn] = (attr, ...rest) => {
        const t = performance.now();
        const r = orig(attr, ...rest);
        if (window.__CITY_APP && window.__CITY_APP.ready) compileLog.push({ t: Math.round(t), kind: 'upload', what: `${attr.name || ''}${attr.array ? (attr.array.byteLength / 1048576).toFixed(2) + 'MB' : ''}`, ms: +(performance.now() - t).toFixed(1) });
        return r;
      };
    }
    const pipe = pipes._getRenderPipeline.bind(pipes);
    pipes._getRenderPipeline = (ro, ...rest) => {
      const t = performance.now();
      const r = pipe(ro, ...rest);
      compileLog.push({ t: Math.round(t), kind: 'pipeline', ready: !!(window.__CITY_APP && window.__CITY_APP.ready), what: label(ro), ms: +(performance.now() - t).toFixed(1), async: !!rest[3] });
      return r;
    };
  }

  // Expose programmatic API for testing & inspection
  let currentFps = 60;
  window.__CITY_APP = {
    renderer,
    scene,
    renderPipeline,
    postFX: { scenePass, ssrPass, bloomPass, colorGrade },
    cullingStats,
    cityBlocks,
    quadtree: cityBlocks.quadtree,
    trafficSystem,
    highwayTraffic,
    get streetcars() { return streetcars; }, // Toronto layer (built after the first frame: null until then, see `late`)
    get streetcarRide() { return streetcarRide; }, // Toronto layer
    rideSession,
    subwayRide,
    rideFeatured,
    get transitBuses() { return transitBuses; }, // Toronto layer
    get railCorridor() { return railCorridor; }, // Toronto layer
    late: { done: lateDone, built: false, build: late }, // (the traffic and the transit layer, built after the first frame: `done` is a promise)
    subway, // Toronto layer
    multiplayer,
    controllerManager,
    islandGardenCover,
    waterfrontDinghies,
    streaming: window.CITY.streaming, // (js/streaming.js: stats(), settled(), openAt(point, heading), request(siteId))
    get highParkFeatures() { return highParkFeatures; }, // (a site: null until High Park is built, js/streaming.js)
    get parkCover() { return parkCover; },
    touchControls,
    gamepadControls,
    cameraSystem,
    lightingSystem,
    mapSystem,
    selectMode,
    selectCamera,
    cycleCamera,
    selectTime,
    applyVisualTime,
    openOverlay: openUiOverlay,
    experience: rideSession,
    tourGuide,
    teleportTo,
    quality: QUALITY,
    precipitation,
    compileLog,
    getFps: () => currentFps
  };
  // The quality safety net & the ?fps=1 readout (quality.js), fed every real-time frame
  const qualityNet = QUALITY.attach(window.__CITY_APP);
  window.__CITY_APP.qualityNet = qualityNet; // (its rung & step count, for captures)

  // 6b. Shader pre-compilation behind the loading screen: one compileAsync() over the scene. It builds the node graphs
  //     one after another, in 8 ms slices, while the GPU process compiles up to 16 pipelines in parallel.
  //     It used to run 16 compileAsync() calls side by side, but three's node builds must not interleave:
  //     compileAsync() yields between a build's stages, and the material inputs every material shares (MaterialNode's
  //     map, normalMap…: one global materialReference each, its texture set from whichever material set it up last)
  //     then held another material's texture, so a shader was generated for the wrong one. The Bike Share palette's
  //     nearest filtering took the sampler out of a tree's or a post box's declarations while its code still sampled
  //     with it ("unresolved value 'nodeUniform4_sampler'", 3 boots in 12 on the M4 mini), and the other way round
  //     (the palette's pipeline asking for a sampler binding its layout lacked). One call takes about as long (1.0 s
  //     warm on the mini, 1.2 s on the laptop). (Rendering straight away compiled ~500 pipelines one after another:
  //     ~25 s with a cold shader cache.)
  async function precompileShaders() {
    visualGate.compiling = true; // (a sky change waits for the end, see visualGate)
    // An empty frame first: it sets up the post-processing chain, which configures the scene pass's render target
    // (MSAA samples, depth format), so the pipelines compiled below are the very ones the scene pass asks for
    scene.visible = false;
    renderPipeline.render();
    scene.visible = true;
    markInit('postFX');

    // Every visible object with frustum culling off (like the warm-up frame, see the loop), less what shares another
    // object's pipeline: chunks of one mesh share its pipeline, so the first visible one compiles it (the first chunk
    // itself may be hidden; mrdoob's 539289a), and the shadow stand-ins only ever draw in the shadow maps (the
    // warm-up frame compiles those). Those are hidden while the scene compiles.
    const culled = [];
    const skipped = [];
    const pipelines = new Set();
    let first = null;
    scene.traverseVisible((o) => {
      if (o.frustumCulled) {
        culled.push(o);
        o.frustumCulled = false;
      }
      if (!o.isMesh && !o.isLine && !o.isPoints && !o.isSprite) return;
      const pipeline = o.userData.sharesPipelineWith || o;
      if (o.userData.shadowProxy || pipelines.has(pipeline)) {
        if (!o.children.length) skipped.push(o);
        return;
      }
      pipelines.add(pipeline);
      if (!first && o.receiveShadow) first = o;
    });

    renderer.setRenderTarget(scenePass.renderTarget);
    renderer.setMRT(sceneMRT);
    const compile = async (object, onProgress) => {
      try {
        await renderer.compileAsync(object, cameraSystem.camera, scene, onProgress);
      } catch (e) {
        console.warn('[compile]', e); // the warm-up frame compiles it instead
      }
    };
    // One shadow-receiving object alone first: its build sets up the sun's shadow node, which bumps the light node's
    // version, part of every material's cache key (three's LightsNode.customCacheKey). Built alongside the others,
    // the objects started before that bump got a key the frames never use, and the warm-up frame built ~75 of them again
    if (first) await compile(first);
    for (const o of skipped) o.visible = false;
    await compile(scene, (e) => {
      if (loadingStatus) loadingStatus.textContent = `Compiling Shaders & Render Pipelines... ${Math.round((e.loaded / e.total) * 100)}%`;
      setLoadingProgress(e.loaded / e.total);
    });
    const outdoorMask = cameraSystem.camera.layers.mask;
    subwayRide?.warmGraphics(true);
    cameraSystem.camera.layers.set(2);
    await compile(scene);
    cameraSystem.camera.layers.mask = outdoorMask;
    subwayRide?.warmGraphics(false);
    for (const o of skipped) o.visible = true;
    renderer.setMRT(null);
    renderer.setRenderTarget(null);
    for (const o of culled) o.frustumCulled = true;
    // the sky change that came in meanwhile, if any (the latest), now that nothing holds the renderer
    visualGate.compiling = false;
    const pending = visualGate.pending;
    visualGate.pending = null;
    if (pending) applyVisualTime(pending);
  }

  if (!lateOn) { await buildTrafficAndTransit(); markInit('late'); } // (?late=0: built here, with the city, as it was before the late build)
  if (QUALITY.lean) tourGuide.warmGraphics(true); // (taken away again after the warm-up frame)
  await precompileShaders();
  markInit('compile');

  // ?debug=collisions: the colliders round the player drawn over the city (js/collision-debug.js, loaded only then:
  // normal play never fetches it)
  let collisionDebug = null;
  if (new URLSearchParams(location.search).get('debug') === 'collisions') {
    await new Promise((resolve) => {
      const s = document.createElement('script');
      s.src = './js/collision-debug.js';
      s.onload = s.onerror = resolve;
      document.head.appendChild(s);
    });
    if (window.CITY.createCollisionDebug) collisionDebug = window.CITY.createCollisionDebug({ scene, controllerManager });
  }
  // ?gputime=1: each pass's GPU time (timestamp queries), averaged per render context since the last read
  const gpuTimes = renderer.backend.trackTimestamp ? (() => {
    const sums = new Map();
    let frames = 0, busy = false;
    const pool = () => renderer.backend.timestampQueryPool || {};
    return {
      collect() {
        if (busy) return;
        busy = true;
        Promise.all([renderer.resolveTimestampsAsync('render'), renderer.resolveTimestampsAsync('compute')]).then(() => {
          busy = false;
          frames++;
          for (const type of ['render', 'compute']) {
            const p = pool()[type];
            if (!p || !p.timestamps) continue;
            const seen = new Map();
            for (const [uid, ms] of p.timestamps) {
              const key = type[0] + ':' + uid.replace(/:f\d+$/, '');
              seen.set(key, (seen.get(key) || 0) + ms);
            }
            for (const [k, ms] of seen) sums.set(k, (sums.get(k) || 0) + ms);
          }
        }).catch(() => { busy = false; });
      },
      read() {
        const out = { frames, render: +(renderer.info.render.timestamp || 0).toFixed(2), compute: +(renderer.info.compute.timestamp || 0).toFixed(2), passes: {} };
        for (const [k, ms] of [...sums].sort((a, b) => b[1] - a[1])) out.passes[k] = +(ms / Math.max(1, frames)).toFixed(2);
        sums.clear();
        frames = 0;
        return out;
      }
    };
  })() : null;
  window.__CITY_APP.gpuTimes = () => (gpuTimes ? gpuTimes.read() : null);
  // ?cputime=1: the main thread's time per frame, in the simulation (everything before the render) & in the render's
  // submission (three's scene walk, culling, bindings & draw encoding), averaged since the last read
  const cpuTimes = new URLSearchParams(location.search).get('cputime') === '1' ? (() => {
    let n = 0, sim = 0, draw = 0, worst = 0;
    return {
      add(a, b) { n++; sim += a; draw += b; worst = Math.max(worst, a + b); },
      read() { const r = { frames: n, simMs: +(sim / Math.max(1, n)).toFixed(1), renderCpuMs: +(draw / Math.max(1, n)).toFixed(1), worstMs: Math.round(worst) }; n = sim = draw = worst = 0; return r; }
    };
  })() : null;
  window.__CITY_APP.cpuTimes = () => (cpuTimes ? cpuTimes.read() : null);

  // ?metrics=1: opt-in, bounded raw frame distributions. Capture windows stop before image readback.
  const ownedResources = window.CITY.createOwnedResourceLedger();
  const measurements = new URLSearchParams(location.search).get('metrics') === '1'
    ? window.CITY.createFrameMeasurements({ metadata: () => ({
      threeRevision: THREE.REVISION, backend: renderer.backend.constructor.name,
      tier: QUALITY.tier, scale: QUALITY.scale, distanceScale: QUALITY.dist, aa: QUALITY.aa,
      viewport: [window.innerWidth, window.innerHeight], devicePixelRatio: window.devicePixelRatio,
      canvas: [renderer.domElement.width, renderer.domElement.height],
      time: lightingSystem.activePresetId, camera: cameraSystem.activePresetId,
      mode: rideSession.active ? rideSession.entity.type : controllerManager.activeMode,
      transit: window.CITY.TRANSIT?.live?.mode || 'unavailable',
      cloudPreset: QUALITY.clouds, cloudScale: QUALITY.cloudScale,
      userAgent: navigator.userAgent
    }) }) : null;
  window.__CITY_APP.resources = ownedResources;
  // the storefront signs' atlas, against its per-tier ceiling (adoption spec ID-4; storefront-signs.js)
  const storefrontLease = storefrontSigns.texture ? ownedResources.track({ owner: 'storefront-signs', kind: 'texture',
    label: 'sign lettering atlas (RGBA8 + mips)', resource: storefrontSigns.texture,
    cpuBytes: storefrontSigns.cpuBytes, gpuBytes: storefrontSigns.gpuBytes }) : null;
  window.__CITY_APP.measurements = measurements;
  window.__CITY_APP.frameTimes = (options) => measurements?.read(options) || null;
  window.__CITY_APP.resourceSnapshot = () => ({
    owned: ownedResources.snapshot(),
    renderer: { ...renderer.info.memory },
    note: 'renderer counts and feature-owned estimates; neither is total physical GPU memory'
  });
  document.addEventListener('visibilitychange', () => measurements?.markDiscontinuity('visibility'));

  // the clustered (shadowless point & spot) lights, for the dark-light pass in the loop (after the warm-up frame)
  let darkLights = null;
  const collectDarkLights = () => {
    if (!ClusteredLighting || !(renderer.lighting instanceof ClusteredLighting)) return;
    darkLights = [];
    scene.traverse((o) => { if ((o.isSpotLight || o.isPointLight) && !o.castShadow) darkLights.push(o); });
  };

  // 6. Animation Loop
  let lastTime = performance.now();
  let elapsed = 0;
  let frameCount = 0;
  let shadowFrame = 0;
  let fpsTimer = 0;
  let nextPlayerSave = 0;
  let warmedUp = false; // see the first frame below
  shaderTimeHold = window.CITY.createShaderTimeHold(window.CITY.TSL.time, window.CITY.TSL.deltaTime);
  const renderFinal = () => renderPipeline.render();
  window.__CITY_APP.clockState = () => ({ simulation: elapsed, shader: window.CITY.TSL.time.value,
    cloud: skyClouds?.context?.time ?? null, cloudFrame: skyClouds?.context?.frame ?? null,
    cloudPreset: skyClouds?.context?.qualityPreset || 'none' });

  if (elFps) elFps.textContent = '60';

  // One frame of the city. Film mode (below) passes a fixed step: the simulation then advances exactly 1 / fps per
  // frame however long the frame takes to render, so recorded footage plays back perfectly smooth
  function frame(now, fixedDt = null) {
    // The phone tier holds an even frame rate (QUALITY.maxFps, 30): a frame that comes early is skipped whole, so the
    // ride paces at a steady 33 ms instead of jumping between 17, 33 & 50, and the phone runs cooler
    if (QUALITY.maxFps && fixedDt === null && warmedUp && now - lastTime < 1000 / QUALITY.maxFps - 4) return;
    const measuring = !!measurements?.isActive();
    const wasWarmed = warmedUp;
    const frameStart = performance.now();
    const cpu0 = cpuTimes || measuring ? performance.now() : 0;
    const rawDt = fixedDt !== null ? fixedDt : (now - lastTime) * 0.001;
    if (warmedUp && fixedDt === null && rawDt < 0.5) lateFrameMs = lateFrameMs ? lateFrameMs * 0.8 + rawDt * 200 : rawDt * 1000; // (the recent frames' interval, for the late build's slice)
    lastTime = now;
    const dt = fixedDt !== null ? fixedDt : Math.min(Math.max(rawDt, 0.001), 0.05);

    // Update 3rd-person controllers, camera, signals, traffic & vehicle collisions, building LODs, and dynamic shadow focus
    // (aboard a streetcar the camera follows the car, so it moves after the car does; the player, riding along hidden,
    // is nobody's obstacle)
    gamepadControls.update(dt);
    const holding = rideSession.held;
    if (!holding) elapsed += dt;
    const riding = rideSession.active || subwayRide.inside;
    const playerEnt = riding ? null : controllerManager.getActiveEntity();
    if (!holding) {
      controllerManager.update(dt, elapsed, cameraSystem.initialized ? cameraSystem.currentPos : null);
      if (collisionDebug) collisionDebug.update();
      if (!riding) cameraSystem.update(dt, elapsed);
      streetDetails.signalClock.value = elapsed;
      trafficSystem.update(
        dt,
        elapsed,
        cameraSystem.currentPos,
        playerEnt,
        controllerManager.activeMode,
        cameraSystem.camera
      );
      highwayTraffic.update(dt, cameraSystem.camera, playerEnt, controllerManager.activeMode);
      skaters?.update(dt, elapsed, cameraSystem.currentPos, playerEnt?.position);
      if (!document.hidden && now >= nextPlayerSave) {
        savePlayerState();
        nextPlayerSave = now + 5000;
      }
      if (streetcars) streetcars.update(dt, elapsed, cameraSystem.camera, playerEnt, controllerManager.activeMode); // Toronto layer
      streetcarRide.update(dt);
      subwayRide.update(dt);
      if (riding) cameraSystem.update(dt, elapsed);
      if (multiplayer) multiplayer.update(dt);
      if (transitBuses) transitBuses.update(dt); // Toronto layer
      if (railCorridor) railCorridor.update(dt, cameraSystem.camera, playerEnt, controllerManager.activeMode); // Toronto layer
      subway.update(elapsed, cameraSystem.camera); // Toronto layer
    } else {
      // Positive presentation delta for framing; no actor, traffic, dwell, score or Tour Drive step.
      window.__CITY_APP.photoMode?.update(dt);
      cameraSystem.update(dt, elapsed);
      if (!document.hidden && now >= nextPlayerSave) { savePlayerState(); nextPlayerSave = now + 5000; }
    }
    // If even the bounded escape search found no near-plane clearance (for example
    // a new proxy encloses the rider), keep the last verified image. Movement still
    // advances above so the player can leave; never render a known overlapping eye.
    if (cameraSystem.cameraPoseValid === false) { measurements?.markDiscontinuity('camera'); return; }
    cityBlocks.update(cameraSystem.currentPos.x, cameraSystem.currentPos.z);
    if (cityBlocks.updateLights) cityBlocks.updateLights(cameraSystem.camera);
    if (streetDetails.update) streetDetails.update(cameraSystem.camera);
    for (const l of staticLights) { l.updateMatrixWorld(); if (l.target) l.target.updateMatrixWorld(); }
    lightingSystem.update(cameraSystem.currentPos);
    // the phone tier redraws the sun's shadow maps every shadowEvery frames (their matrices stay with the map drawn)
    if (QUALITY.shadowEvery > 1) {
      const sh = lightingSystem.sunLight.shadow;
      sh.autoUpdate = false;
      if (++shadowFrame % QUALITY.shadowEvery === 0 || !warmedUp) sh.needsUpdate = true;
    }
    lakeWater.update(elapsed);
    if (waterEdges) waterEdges.update(cameraSystem.camera.position); if (parkCover) parkCover.update(cameraSystem.camera); if (portLands?.update) portLands.update(cameraSystem.camera.position);
    islandGardenCover?.update(cameraSystem.camera.position);
    if (streamingReadyAt) {
      // (the player's velocity from where they were a frame ago: the scheduler looks two seconds ahead of it, js/streaming.js)
      const pp = controllerManager.getActiveEntity()?.position || cameraSystem.camera.position;
      streamFocusV.x = (pp.x - streamLast.x) / dt; streamFocusV.z = (pp.z - streamLast.z) / dt;
      streamLast.x = pp.x; streamLast.z = pp.z;
      streaming.tick(pp, streamFocusV, dt);
    }
    if (skyClouds) skyClouds.update(holding ? 0 : dt);
    precipitation.update(subwayRide.inside || (rideSession.active && cameraSystem.activePresetId === 'pov'));
    if (!holding) {
      mapSystem.update(); tourGuide.update(dt, elapsed); renderCarCondition(); cityAudio.update(dt, elapsed);
    }
    if (warmedUp) updateSceneCulling(cameraSystem.camera.position); // the warm-up frame draws every chunk
    if (warmedUp) cityBlocks.updateMassingTiers(cameraSystem.camera); // (?massing=1: each 500 m cell's distance tier)
    if (parkedCars) parkedCars.update(cameraSystem.camera); // (the cells in view, re-picked when the camera moves)
    if (drivewayCars) drivewayCars.update(cameraSystem.camera);
    if (warmedUp && bikeShare) bikeShare.update(cameraSystem.camera.position); // the nearby stations' bikes
    if (warmedUp && highParkFeatures?.zoo) highParkFeatures.zoo.update(cameraSystem.camera.position, cameraSystem.camera); // (the zoo's models, near it)
    if (warmedUp && wayfindingMaps) wayfindingMaps.update(cameraSystem.camera.position,dt);
    if (warmedUp && roadworks) roadworks.update(cameraSystem.camera.position, dt); // (the card of the road works near)

    // The pooled street, head & police lights that are off (intensity 0, parked underground) leave the clustered
    // lighting's list, so by day its per-frame cluster pass has no lights to sort and test
    if (darkLights) for (const l of darkLights) l.visible = l.intensity > 0;
    // (the scene's matrices are walked once a frame here, not in each of the frame's three scene renders: the view &
    // the two shadow cascades, see the warm-up below)
    if (!scene.matrixWorldAutoUpdate) scene.updateMatrixWorld();

    // Render frame via TSL RenderPipeline (SSR + Bloom)
    if (!warmedUp) {
      // First frame = pipeline warm-up behind the loading screen, for what precompileShaders() can't reach (the shadow
      // map passes): with frustum culling off, every visible material's pipelines compile now instead of stalling the
      // first time the camera turns towards it (one chunk / shadow stand-in per shared pipeline is enough)
      const culled = [];
      scene.traverse((o) => {
        if (o.frustumCulled && !o.userData.sharesPipelineWith) {
          culled.push(o);
          o.frustumCulled = false;
        }
      });
      renderPipeline.render();
      for (const o of culled) o.frustumCulled = true;
      markInit('warmup');
      if (QUALITY.lean) tourGuide.warmGraphics(false);
      collectDarkLights();
      scene.matrixWorldAutoUpdate = false;
    }
    const cpu1 = cpuTimes || measuring ? performance.now() : 0;
    const preRender = performance.now();
    shaderTimeHold.render(renderFinal, { hold: holding });
    const renderCpuMs = cpuTimes || measuring ? performance.now() - cpu1 : 0;
    const tickAt = performance.now();
    if (warmedUp) late.tick(Math.max(0, (QUALITY.maxFps ? 1000 / QUALITY.maxFps : 16.7) - (performance.now() - frameStart)), 48 - lateFrameMs, performance.now() - frameStart); // (the late build's few milliseconds, after this frame's render is submitted; shorter where the frames run close to 50 ms)
    if (window.__lateFrames && warmedUp) { const e = performance.now(); if (e - frameStart > 40 && window.__lateFrames.length < 500) window.__lateFrames.push([Math.round(frameStart), Math.round(preRender - frameStart), Math.round(tickAt - preRender), Math.round(e - tickAt)]); }
    if (cpuTimes && warmedUp) cpuTimes.add(cpu1 - cpu0, renderCpuMs);
    if (measuring) measurements.record(now, rawDt * 1000, cpu1 - cpu0, renderCpuMs,
      !wasWarmed ? 'startup' : holding ? 'paused' : fixedDt !== null ? 'fixed-step' : document.hidden ? 'hidden' : null);
    if (!warmedUp) {
      warmedUp = true;
      markInit('firstFrame');
      startLateBuild(); // (the traffic and the transit layer, a few milliseconds a frame from now)
      // The loading screen stays up until the GPU has got through the first frame (and the pipelines its warm-up
      // compiled), i.e. until the city is actually on screen
      const device = renderer.backend.device;
      Promise.resolve(device && device.queue.onSubmittedWorkDone()).catch(() => {}).then(() => {
        markInit('gpu');
        console.log(`[init] ${initTimings.join(', ')}`);
        initTimings = null;
        if (loadingOverlay) loadingOverlay.classList.add('hidden');
        setLoadingProgress(1);
        window.__CITY_APP.ready = true;
        window.CITY.earlyModels?.release(); // (every module has taken its models)
        streamingReadyAt = performance.now();
        { const pp = controllerManager.getActiveEntity()?.position || cameraSystem.camera.position; streamLast.x = pp.x; streamLast.z = pp.z; }
        openDeepLink();
        if (multiplayer) multiplayer.start({ tourGuide, rideSession, subwayRide, teleportTo, camera: cameraSystem.camera });
        // The phone tiers: the CPU copies of what the GPU now holds go (scene-culling.js), a second pass a little later
        // for what the first frames uploaded. And a bigger map (city-config.js FAR_BAND) on any tier: its city is ~3x
        // today's, and the copies are most of the JS heap
        if (QUALITY.lean || window.CITY.FAR_BAND) {
          const LEAN_ROOTS = new Set(['CityGround', 'CityBuildings', 'CityStreetDetails', 'CityStreetProps', 'CityParkSigns',
            'CityLandmarks', 'Terrain', 'StorefrontSigns', 'RoadMarkings', 'Trees', 'RailCorridor', 'Streetcars', 'Subway', 'ShadowProxy', 'ShadowProxies']);
          const release = () => {
            // the static city's groups (only their vertex data: the trains & streetcars move by their matrices)
            const roots = scene.children.filter((o) => LEAN_ROOTS.has(o.name));
            const mb = window.CITY.releaseCpuCopies(renderer, roots, uploadedTextures);
            if (storefrontLease && !storefrontSigns.texture.image.data) storefrontLease.update({ cpuBytes: 0 }); // (its copy went)
            const heap = performance.memory ? `, JS heap ${Math.round(performance.memory.usedJSHeapSize / 1048576)} MB` : '';
            console.info(`[mem] released ${mb} MB of CPU copies (${window.CITY.releaseCpuCopies.lastFreedMB} MB of the memory freed at once)${heap}`);
          };
          release();
          setTimeout(release, 15000);
        }
      });
    }

    if (fixedDt === null && warmedUp && !holding) qualityNet.tick(Math.max(0, rawDt));
    window.__CITY_APP.frameNo = (window.__CITY_APP.frameNo || 0) + 1; // (rendered frames, for profiling)
    if (gpuTimes && warmedUp) gpuTimes.collect();

    // Telemetry uses wall time, not the clamped simulation step, so slow frames and high-refresh displays report
    // their actual frame rate (updates DOM every 250ms).
    frameCount++;
    fpsTimer += Math.max(0, rawDt);
    if (fpsTimer >= 0.25) {
      currentFps = Math.round(frameCount / fpsTimer);
      frameCount = 0;
      fpsTimer = 0;

      const activeEnt = rideSession.active ? rideSession.entity : controllerManager.getActiveEntity();
      const mode = rideSession.active ? rideSession.entity.type : subwayRide.inside ? 'station' : controllerManager.activeMode;
      const kmh = Math.round(Math.abs(activeEnt.speed) * 3.6);
      const altM = Math.max(0, Math.round(activeEnt.position.y));

      if (elFps) {
        elFps.textContent = String(currentFps);
        elFps.className = currentFps >= 50 ? 'fps-ok' : currentFps >= 30 ? 'fps-warn' : 'fps-bad';
      }
      if (elSpeed) elSpeed.textContent = String(kmh);
      if (elSpeedMeter) elSpeedMeter.style.transform = `scaleX(${Math.min(1, kmh / (topSpeedKmh[mode] || 130))})`;
      document.body.classList.toggle('is-boosting', controllerManager.keys.boost && kmh > 0);
      if (elAltitude) elAltitude.textContent = altM.toLocaleString('en-US');
      // The street corner of the player on the follow cameras, of the camera itself on the scenic ones
      const where = cameraSystem.getActivePreset().category === 'follow' ? activeEnt.position : cameraSystem.currentPos;
      renderLocation(getLocationLabel(where.x, where.z));
    }
  }
  renderer.setAnimationLoop(frame);
  renderer.backend.device?.lost.then(() => {
    savePlayerState(); cancelTransit(); tourGuide.endNavigation(); renderer.setAnimationLoop(null);
    cityAudio.system.setPresentationPaused(true);
    window.__CITY_APP.deviceLost = true;
  });

  // Film mode (tools/video/record.mjs): the real-time loop stops; each step() advances the simulation by exactly
  // 1 / fps, renders, and resolves once the GPU has finished the frame, ready to be captured
  window.__CITY_APP.film = {
    active: false,
    fps: 30,
    start(fps = 30) {
      if (rideSession.overlay || photoCapture) return false;
      measurements?.markDiscontinuity('capture');
      shaderTimeHold.release();
      this.fps = fps;
      this.active = true;
      renderer.setAnimationLoop(null);
      return true;
    },
    async step(frames = 1) {
      if (!this.active || photoCapture) throw new Error('Film does not own frame stepping');
      shaderTimeHold.release();
      for (let i = 0; i < frames; i++) frame(performance.now(), 1 / this.fps);
      const device = renderer.backend.device;
      if (device) await device.queue.onSubmittedWorkDone();
      return elapsed;
    },
    // Developer capture seam: advance cloud sampling without stepping any city simulation.
    // frame(now, 0) is unsafe: traffic and pedestrian velocity calculations divide by dt.
    async renderHeld({ resetHistory = false, sampleFrame = null } = {}) {
      if (!this.active) throw new Error('renderHeld requires a stopped film loop');
      return drawHeldFrame(() => this.active, { resetHistory, sampleFrame });
    },
    stop() {
      if (!this.active) return false;
      shaderTimeHold.release();
      measurements?.markDiscontinuity('capture');
      this.active = false;
      cameraSystem.cinema = null;
      lastTime = performance.now();
      renderer.setAnimationLoop(frame);
      flushDeferredPresentation();
      return true;
    }
  };
  async function drawHeldFrame(valid, { resetHistory = false, sampleFrame = null } = {}) {
      // Three's FRAME nodes run once per internal RAF, even when our animation callback is null.
      // Faster repeated low-tier renders would skip cloud sampling cells without this boundary.
      const requested = performance.now();
      await new Promise((resolve) => requestAnimationFrame(resolve));
      if (!valid()) throw new Error('Frame hold ended before rendering');
      const frameReady = performance.now();
      if (rideSession.held) {
        cameraSystem.update(1 / 60, elapsed);
        cityBlocks.update(cameraSystem.currentPos.x, cameraSystem.currentPos.z);
        cityBlocks.updateLights?.(cameraSystem.camera); streetDetails.update?.(cameraSystem.camera);
        for (const light of staticLights) { light.updateMatrixWorld(); light.target?.updateMatrixWorld(); }
        lightingSystem.update(cameraSystem.currentPos); lakeWater.update(elapsed); if (waterEdges) waterEdges.update(cameraSystem.camera.position); if (parkCover) parkCover.update(cameraSystem.camera); if (portLands?.update) portLands.update(cameraSystem.camera.position);
        if (resetHistory) lightingSystem.sunLight.shadow.needsUpdate = true;
        updateSceneCulling(cameraSystem.camera.position);
        cityBlocks.updateMassingTiers(cameraSystem.camera);
        if (!scene.matrixWorldAutoUpdate) scene.updateMatrixWorld();
      }
      if (resetHistory) skyClouds?.resetHistory(sampleFrame);
      skyClouds?.update(0); // Updates camera uniforms/sample index; cloud time stays fixed.
      const start = performance.now();
      shaderTimeHold.render(() => renderPipeline.render());
      const submitted = performance.now();
      const rendererFrame = renderer.info.frame;
      const device = renderer.backend.device;
      if (device) await device.queue.onSubmittedWorkDone();
      if (!valid()) throw new Error('Frame hold was cancelled');
      return { elapsed, shaderTime: shaderTimeHold.value, cloudTime: skyClouds?.context?.time ?? null,
        cloudFrame: skyClouds?.context?.frame ?? null, rendererFrame,
        waitFrameMs: frameReady - requested, renderMs: submitted - start, waitMs: performance.now() - submitted };
  }
  window.__CITY_APP.beginPhotoCapture = () => {
    if (!rideSession.held || rideSession.overlay.id !== 'photo' || window.__CITY_APP.film.active || photoCapture) return false;
    const lease = {
      active: true,
      renderHeld: (options) => drawHeldFrame(() => lease.active && rideSession.held, options),
      async jpeg() {
        if (!lease.active || !rideSession.held) throw new Error('Photo capture was cancelled');
        // Snapshot through the proven canvas encoder first. Drawing a WebGPU canvas directly into
        // a 2D resize canvas can read a discarded presentation buffer and silently produce black.
        const canvas = renderer.domElement, width = canvas.width, height = canvas.height;
        const blob = await new Promise((resolve, reject) => canvas.toBlob((value) => value?.type === 'image/jpeg' ? resolve(value) : reject(new Error('JPEG capture is unavailable')), 'image/jpeg', 0.88));
        if (!lease.active || !rideSession.held) throw new Error('Photo capture was cancelled');
        let result = { blob, width, height, quality: 0.88 };
        if (Math.max(width, height) > 1920 || blob.size > 2 * 1024 * 1024) {
          const bitmap = await createImageBitmap(blob);
          let imageLease = null, blobLease = null;
          try {
            blobLease = ownedResources.track({ owner: 'photo', kind: 'image', resource: blob, cpuBytes: blob.size, gpuBytes: 0 });
            imageLease = ownedResources.track({ owner: 'photo', kind: 'image', resource: bitmap, cpuBytes: width * height * 4, gpuBytes: null });
            result = await window.CITY.encodePhotoJPEG(bitmap, { resources: ownedResources });
          } finally { bitmap.close(); imageLease?.release(); blobLease?.release(); }
        }
        if (!lease.active || !rideSession.held) throw new Error('Photo capture was cancelled');
        return result;
      },
      release() {
        if (!lease.active) return false;
        lease.active = false; photoCapture = null; lastTime = performance.now();
        if (!window.__CITY_APP.deviceLost) renderer.setAnimationLoop(frame);
        return true;
      }
    };
    photoCapture = lease; renderer.setAnimationLoop(null); measurements?.markDiscontinuity('capture');
    return lease;
  };
  window.__CITY_APP.resetPhotoHistory = () => skyClouds?.resetHistory();
  window.__CITY_APP.applyPhotoEnvironment = (environment) => {
    if (!rideSession.held || rideSession.overlay.id !== 'photo') return false;
    applyVisualTime(environment.presetId);
    if (Number.isFinite(environment.cloudPhase) && skyClouds?.context) skyClouds.context.time = environment.cloudPhase;
    skyClouds?.resetHistory();
    return true;
  };
  // The scenery's season (seasons.js), and (automated captures & tests only, as liveSky.inject) a fixed day & snow record:
  // seasons.inject('2026-12-20', 10) shows 20 December with 10 cm on the ground while live (null: the date of the clock,
  // and no record). It doesn't turn live on: liveSky.inject (or ?liveClock=) does. The rinks and patios were built on the
  // opening day (CITY.SITE_DATE): a capture moves them with ?liveClock= & ?liveDate= in the URL, not inject().
  window.__CITY_APP.seasons = {
    state() {
      // (sites: the day the load-built rinks, patios & bikeways stand on, seasons.js CITY.SITE_DATE; inject() can't move it)
      const C = window.CITY, site = C.SITE_DATE;
      return { ...season.state, fixedDate: season.fixedDate, fixedSnowCm: season.fixedSnowCm, record: season.record,
        sites: site ? { month: site.month, day: site.day, source: site.source, rinks: C.rinkStats?.season ?? null,
          patios: C.patioStats ? C.patioStats.season : null, bikeDetours: C.bikeDetourStats?.platforms ?? 0 } : null };
    },
    inject(date = null, snowCm = null) {
      if (!liveSky.start.capture) return false;
      const day = date == null ? null : SEASONS.parseDay(date);
      if (date != null && !day) throw new Error(`seasons.inject: bad date ${date}`);
      season.fixedDate = day;
      season.fixedSnowCm = Number.isFinite(snowCm) && snowCm >= 0 ? snowCm : null;
      applySeason(liveSky.active, liveSky.weather);
      return this.state();
    }
  };
  // The live sky's state, and (automated captures & tests only: navigator.webdriver) a fixed fake clock & condition:
  // liveSky.inject('2026-10-31T12:00:00-04:00', 'Sunny') turns live on at that instant under that sky, frozen there.
  // Outside automation inject() refuses, so a page script can't fake the real sky.
  window.__CITY_APP.liveSky = {
    state() {
      const L = lightingSystem.live, w = liveSky.weather, p = lightingSystem.activePreset;
      return { active: liveSky.active, mode: liveSky.start.mode, reason: liveSky.start.reason, capture: liveSky.start.capture,
        clock: LIVE.torontoClock(liveNow()).label, fixedClock: liveSky.start.fixedClock ? liveSky.start.fixedClock.toISOString() : null,
        elevation: L ? +L.elevation.toFixed(2) : null, azimuth: L ? +L.azimuth.toFixed(2) : null, presetId: lightingSystem.activePresetId,
        weights: p && p.weights ? p.weights : null, weather: w.key, condition: w.reading ? w.reading.condition : null, stale: w.stale,
        clouds: skyClouds ? skyClouds.weather : null, precipitation: precipitation.kind, fog: lightingSystem.scene.fog.density,
        wetness: window.CITY.cityUniforms.uRoadWetness.value };
    },
    inject(clock, condition = null) {
      if (!liveSky.start.capture) return false;
      const date = new Date(clock);
      if (!Number.isFinite(date.getTime())) throw new Error(`liveSky.inject: bad clock ${clock}`);
      liveSky.start.fixedClock = date;
      liveSky.start.fixedCondition = condition;
      liveSky.start.lateCondition = null;
      selectTime('live');
      return this.state();
    }
  };
  if (new URLSearchParams(location.search).get('photo') === '1') window.__CITY_APP.photoMode = window.CITY.createPhotoMode(window.__CITY_APP);
}

initApp();

})();
