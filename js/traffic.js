(function () {
// js/traffic.js
// Abuja's traffic and pedestrians on the road graph road-network.js derives from the city as built:
// - 200 cars (taxis, sedans, SUVs, minivans, pickups, delivery vans, police cruisers) and 12 TTC buses keep to their lanes and follow the vehicle
//   ahead (Intelligent Driver Model), change lanes to overtake or to reach a turn lane, turn into other streets,
//   stop for the signals street-details.js shows, give way to oncoming traffic when turning left, to the major road at
//   unsignalized junctions & roundabouts and to pedestrians on crosswalks, and never enter a junction they can't clear.
//   They ride the flyovers & ramps at the height of the deck (road-network.js edgeY).
// - 340 pedestrians follow connected sidewalks, meet to talk, and cross signalized crosswalks on WALK, midblock
//   pedestrian signals on theirs, and pedestrian crossovers when the traffic can stop (the City's crossings).
// - How many cars & people, where, and which way the cars turn follow the City of Toronto's counts at the hour of day
//   (js/toronto-traffic-data.js; see `setHour`).
// - Fixed-size local populations replenish distant roads and sidewalks in every direction, protecting the near view.
// - The player's vehicle or character pushes and is pushed by the traffic (SAT contact, impulses, sparks).

const { vehicleContact, resolveVehicleContact, sweptVehicleContact } = window.CITY;
// (the late build's slice has run out: a loop yields at its next piece of work, js/late-build.js `lateDue`; never true outside the late build, nor in the tests)
const due = () => (window.CITY.lateDue ? window.CITY.lateDue() : false);
const { THREE, buildRoadNetwork, edgeY, SIGNALS, deckHeightAt, SIGNAL_JUNCTIONS, SIGNAL_CROSSINGS } = window.CITY;
const {
  cityUniforms,
  createContactShadowMaterial,
  createCarFlareMaterial,
  HEADLIGHTS,
  createVehicleHeadlight,
  placeVehicleHeadlight
} = window.CITY;
const {
  CAR_PARTS,
  BODY_SPECS,
  BUS_SPEC,
  buildCarGeometry,
  buildCarProxyGeometry,
  buildSteerableWheelGeo,
  createLoftedCarMaterial,
  createCarWheelMaterial,
  carStyleCode,
  CAR_LIVERY,
  buildLightbarGeometry,
  createLightbarMaterial,
  buildLoftedBusBodyGeometry,
  buildBusSignGeometry,
  buildBusWheelGeo,
  createBusWheelMaterial,
  createLoftedBusMaterial
} = window.CITY;
const { PersonCrowd, PersonRig, PersonRagdoll, PEDESTRIAN_DIVE_DURATION } = window.CITY;
const { mergeGeometries } = window.CITY.Addons;

// (fewer on the phone tiers, quality.js)
const NUM_CARS = window.CITY.QUALITY.cars;
const NUM_BUSES = window.CITY.QUALITY.buses;
const NUM_PEDS = window.CITY.QUALITY.peds;

// Intelligent Driver Model: max acceleration, comfortable braking, time headway, standstill gap; the sideways
// acceleration drivers accept in bends, which sets how fast they take each turn or lane shift; and how hard they brake
// in an emergency. At the wheel (see steer; mrdoob's 17c0973): the sideways acceleration the tyres grip up to, how far
// the front wheels turn (radians), and how fast the driver turns them at speed (rad/s, ~250°/s at the steering wheel;
// up to three times as fast at walking pace, 2.5 times as fast in a panic).
const CAR_DRIVER = { a: 2.0, b: 3.0, T: 1.2, s0: 2.0, aLat: 3.5, bMax: 8, grip: 8, lock: 0.6, steerRate: 0.3 };
const BUS_DRIVER = { a: 1.1, b: 2.5, T: 1.5, s0: 2.5, aLat: 2.0, bMax: 6, grip: 5, lock: 0.9, steerRate: 0.3 };
const LOOKAHEAD = 70; // metres a driver looks ahead for vehicles, stop lines and signals
// Dodging the player (see react; 17c0973): seconds before the player would hit it that a driver notices, and the least
// it keeps up its manoeuvre once it reacts
const AVOID_NOTICE = 1.8;
const AVOID_HOLD = 1.2;
// Steering round the player standing or going slowly in its lane (see passPlayer): how far ahead a driver plans it,
// the room it leaves the player, how fast it goes by, and the standstill gap it keeps behind a person or a bicycle
// it can't get round
const PASS_LOOK = 32;
const PASS_MARGIN = 0.9;
const PASS_SPEED = 6;
const PLAYER_S0 = 8;
// how far right or left of its lane centre a driver swerves or steers round the player at most (most of the next lane)
const SWERVE_MAX = 3.4;

// Car body kinds (BODY_SPECS keys) in street & highway traffic: half-length for spacing, half-width & axle for the
// path, collision half-length & mass, and the engine voice (audio-sources.js). After mrdoob's slop-newyork 52f84db.
const CAR_KINDS = {
  taxi: { half: 2.25, halfWidth: 0.86, axle: 1.4, halfL: 2.2, mass: 1600, engine: 'sedan' },
  sedan: { half: 2.25, halfWidth: 0.86, axle: 1.4, halfL: 2.2, mass: 1600, engine: 'sedan' },
  suv: { half: 2.34, halfWidth: 0.92, axle: 1.45, halfL: 2.28, mass: 2100, engine: 'suv' },
  minivan: { half: 2.6, halfWidth: 0.92, axle: 1.52, halfL: 2.52, mass: 2000, engine: 'sedan' },
  pickup: { half: 2.86, halfWidth: 0.96, axle: 1.92, halfL: 2.78, mass: 2400, engine: 'suv' },
  van: { half: 2.96, halfWidth: 0.95, axle: 1.8, halfL: 2.88, mass: 2700, engine: 'suv' }
};
// Of every 20 cars: 4 taxis, 5 sedans, 6 SUVs, 2 delivery vans, 2 minivans and a pickup (most of Canada's new cars are
// light trucks; downtown keeps plenty of sedans and taxis). One car in a hundred is a police cruiser, always a sedan.
const FLEET_MIX = ['taxi', 'sedan', 'van', 'sedan', 'suv', 'taxi', 'suv', 'minivan', 'suv', 'pickup',
  'taxi', 'sedan', 'suv', 'van', 'suv', 'taxi', 'minivan', 'sedan', 'suv', 'sedan'];
function fleetBody(i) {
  const isPolice = (i % 100) === 6;
  return { isPolice, bodyType: isPolice ? 'sedan' : FLEET_MIX[i % FLEET_MIX.length] };
}

// Retire distant actors even when looking their way: keeping them indefinitely starves upcoming streets.
// Replacements may enter the far view, but nearby visible roads and sidewalks are protected from pop-in.
const VEHICLE_RADIUS = 380;
const PED_RADIUS = 320;
const NEAR_RADIUS = 350;
const VEHICLE_SPAWN_DISTANCE = 250;
const PED_SPAWN_DISTANCE = 150;
const PED_AVOID_INTERVAL = 0.12;

function createBusDestinationTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#0c0f14';
  ctx.fillRect(0, 0, 256, 64);
  // amber LED destination: the TTC's 97 Yonge, up and down Yonge Street
  ctx.fillStyle = '#ff9d1c';
  ctx.font = '800 22px JetBrains Mono, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('97 YONGE', 128, 33);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

// (`pedestrian`: { obstacles: the solid street furniture the walkers' lines go round, pedestrian-routes.js; detours:
// false for the former dropped lines, ?peddetours=0; walks: the City's sidewalks the lines follow, sidewalkWalkIndex,
// null (?pedwalks=0) for the fixed lanes })
// The traffic system is built in steps, so that the page can build it a few milliseconds a frame after the first frame
// (js/late-build.js, docs/start-up-load.md): `createTrafficSystemSteps` is a generator that yields between its parts and inside
// the loops that take longest, and returns the system; `createTrafficSystem` runs it to the end (the tests, and any caller that
// has no frame to protect). `pedestrian.into` is an object whose `cars`, `buses` and `peds` arrays the system fills in place
// (the audio, the map and the rides hold those arrays before the system exists), and `pedestrian.lights` the headlight and
// police-light pools, which the page makes at the start (a light added after the pipelines are built would make every pipeline again).
function createTrafficSystem(scene, sidewalks, obstacles, pedestrian = {}) {
  const steps = createTrafficSystemSteps(scene, sidewalks, obstacles, pedestrian);
  let r;
  do r = steps.next(); while (!r.done);
  return r.value;
}

// The headlight pool and the police lights' pool (of the clustered lights), made once and handed to the system
function createTrafficLights() {
  const group = new THREE.Group();
  group.name = 'TrafficClusteredLights';
  const size = 2 * Math.round(48 * window.CITY.QUALITY.lightPool);
  const headlightPool = [];
  for (let i = 0; i < size; i++) {
    const spot = createVehicleHeadlight();
    spot.position.set(0, -1000, 0);
    spot.target.position.set(0, -1001, 0);
    group.add(spot, spot.target);
    headlightPool.push(spot);
  }
  // Red & blue flashes from the light bars of the nearest police cruisers
  const policeSize = Math.round(6 * window.CITY.QUALITY.lightPool);
  const policeLightPool = [];
  for (let i = 0; i < policeSize; i++) {
    const pt = new THREE.PointLight(0xff1828, 0, 12.0, 1.25);
    pt.position.set(0, -1000, 0);
    group.add(pt);
    policeLightPool.push(pt);
  }
  return { group, headlightPool, policeLightPool };
}

function* createTrafficSystemSteps(scene, sidewalks, obstacles, pedestrian = {}) {
  // (js/rocketbox-pedestrians.js: walkers near the camera are drawn as Rocketbox avatars; null with ?rocketbox=0)
  const _rocketboxHook = window.CITY.rocketbox || null;
  const group = new THREE.Group();
  group.name = 'TrafficAndPedestrians';
  // --- audio: crash sounds (audio-system.js listens). Synchronous: listeners copy what they keep; normal b -> a
  let collisionListener = null;
  const collisionEvent = { a: null, b: null, kind: 'vehicle', x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, speed: 0 };
  const setCollisionListener = (listener) => { collisionListener = typeof listener === 'function' ? listener : null; };
  function reportCollision(a, b, x, y, z, nx, nz, speed) {
    if (!collisionListener || speed <= 0.5) return;
    Object.assign(collisionEvent, { a, b, x, y, z, nx, nz, speed });
    collisionListener(collisionEvent);
  }
  // --- /audio

  const dummy = new THREE.Object3D();
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  const unitPlane = new THREE.PlaneGeometry(1, 1);
  unitPlane.rotateX(-Math.PI * 0.5);
  const contactShadowMat = createContactShadowMaterial();

  // =========================================================================
  // 1. 3D LOFTED TAXIS, SEDANS & SUVS (200 VEHICLES)
  // =========================================================================
  function createVehicle(bus, half, halfWidth, axle, driver, v0) {
    return {
      bus, half, halfWidth, axle, driver, v0,
      edge: null, lane: 0, s: 0, speed: 0, acc: 0, gap: Infinity, leaderSpeed: 0,
      move: null, out: 0, conn: null, cs: 0, trail: null, commit: null, claimed: false, yielding: false, yieldAt: 0,
      wait: 0, laneTimer: Math.random() * 0.5,
      dl: 0, dlv: 0, blink: 0, blinkPhase: Math.random() * 0.8,
      // (dodging the player, react: 1 swerving in a panic, 2 steering round it; evade, the offset right of its lane
      // centre it steers for meanwhile)
      hug: 0, dodge: 0, evade: 0, alarm: 0, panicUntil: 0, panicAcc: 0, reaction: 0.6 + Math.random() * 0.4, passCheck: 0,
      passSpeed: PASS_SPEED,
      x: 0, z: 0, prevX: 0, prevZ: 0, tx: 0, tz: 1, nose: 0, yaw: 0, yawRate: 0, steer: 0, delta: 0,
      pitch: 0, roll: 0, pitchVel: 0, rollVel: 0, vx: 0, vz: 0, yawOffset: 0, yawVel: 0, impactTime: 0,
      pAhead: Infinity, pRight: 0, pSpeed: 0, wheelSpin: Math.random() * Math.PI * 2
    };
  }

  // Every body kind shares one 3D wheel model, instanced separately and scaled to the kind's wheel radius, in its own
  // light wheel material reading each car's wheel style (mrdoob's 9cabaeb)
  const carWheelLeftGeo = buildSteerableWheelGeo(BODY_SPECS.sedan, -1);
  const carWheelRightGeo = buildSteerableWheelGeo(BODY_SPECS.sedan, 1);
  const carWheelStyles = new THREE.InstancedBufferAttribute(new Float32Array(NUM_CARS * 2), 1);
  carWheelLeftGeo.setAttribute('wheelStyle', carWheelStyles);
  carWheelRightGeo.setAttribute('wheelStyle', carWheelStyles);
  const carWheelMat = createCarWheelMaterial({ instanced: true });

  // Toronto's street fleet: per body kind, paint and style (carStyleCode: livery, metallic, chrome / blackout trim,
  // wheel style), handed out in turn. Taxis are white with their roof sign lit, police cruisers white sedans in livery.
  const style = (livery, metallic, trim, wheel) => carStyleCode({ livery, metallic, trim, wheel });
  const L = CAR_LIVERY;
  const fleetStyles = {
    taxi: [[0xeef0f2, style(0, 0, 0, 0)], [0xeef0f2, style(0, 0, 0, 1)]],
    sedan: [
      [0xc8ced4, style(0, 1, 1, 0)], // Silver
      [0x1c2026, style(0, 1, 1, 1)], // Black
      [0xeef0f2, style(0, 0, 0, 0)], // White
      [0x5a5f66, style(0, 1, 0, 2)], // Grey
      [0xb59a6a, style(0, 1, 1, 0)], // Champagne gold
      [0x1d3557, style(0, 1, 1, 1)], // Dark blue
      [0x6e1f24, style(0, 1, 0, 0)], // Wine
      [0xe6eaef, style(L.TWO_TONE, 1, 2, 2)] // Pearl white, black roof
    ],
    suv: [
      [0x16191e, style(0, 1, 2, 3)], // Black (blackout)
      [0xf0f3f7, style(0, 1, 1, 0)], // Pearl white
      [0xbec6cf, style(0, 1, 1, 1)], // Silver
      [0x3a434d, style(0, 1, 0, 2)], // Slate grey
      [0xa88d5e, style(0, 1, 1, 0)], // Gold
      [0x8f1c22, style(L.TWO_TONE, 1, 2, 2)], // Red, black roof
      [0x2b3b4f, style(0, 1, 0, 1)] // Steel blue
    ],
    minivan: [
      [0xf0f2f5, style(0, 1, 1, 0)], // Pearl white
      [0xaab2bb, style(0, 1, 0, 1)], // Silver
      [0x4a5058, style(0, 1, 0, 2)], // Steel grey
      [0x1a1d22, style(0, 1, 2, 3)], // Black
      [0x26354f, style(0, 1, 1, 0)], // Dark blue
      [0x5a1f24, style(0, 1, 1, 0)] // Burgundy
    ],
    pickup: [
      [0x14171b, style(0, 1, 1, 1)], // Black (chrome)
      [0xf2f3f5, style(0, 0, 1, 0)], // White (chrome)
      [0x9da4ab, style(0, 1, 0, 2)], // Silver
      [0x3d434a, style(0, 1, 2, 3)], // Charcoal (blackout)
      [0x8f1a1d, style(0, 0, 2, 3)], // Red (blackout)
      [0x1e2f4f, style(0, 1, 1, 1)] // Dark blue
    ],
    // Delivery vans: mostly fleet white, some in a courier's or a utility contractor's colours (generic graphics in
    // made-up colours, actor-models.js CAR_LIVERY), black plastic trim; never two-tone (its black roof would cover the
    // cargo box)
    van: [
      [0xf4f5f6, style(0, 0, 2, 0)], // Fleet white
      [0xf4f5f6, style(L.COURIER_TEAL, 0, 2, 0)],
      [0xb9c0c7, style(0, 1, 2, 0)], // Silver
      [0xf2f3f4, style(L.UTILITY, 0, 2, 3)],
      [0xf4f5f6, style(L.COURIER_ORANGE, 0, 2, 3)],
      [0xf0f1f2, style(0, 0, 2, 3)], // Fleet white, dark wheels
      [0xf4f5f6, style(L.COURIER_TEAL, 0, 2, 3)],
      [0x15181c, style(0, 1, 2, 3)], // Black
      [0xf4f5f6, style(L.COURIER_ORANGE, 0, 2, 0)],
      [0xf2f3f4, style(L.UTILITY, 0, 2, 0)]
    ]
  };
  const policeWhite = new THREE.Color(0xf6f9fc);
  const policeStyle = style(L.POLICE, 0, 2, 3);

  yield 'volumes';
  const cars = pedestrian.into?.cars || [];
  const counts = Object.fromEntries(Object.keys(CAR_KINDS).map((kind) => [kind, 0]));
  let policeCount = 0;

  for (let i = 0; i < NUM_CARS; i++) {
    if (i % 40 === 39) yield 'cars';
    const { isPolice, bodyType } = fleetBody(i);
    let col;
    let carStyle;
    if (isPolice) {
      col = policeWhite;
      carStyle = policeStyle;
      policeCount++;
    } else {
      const palette = fleetStyles[bodyType];
      const [hex, s] = palette[counts[bodyType] % palette.length];
      col = new THREE.Color(hex);
      carStyle = s;
    }
    counts[bodyType]++;

    const kind = CAR_KINDS[bodyType];
    const car = createVehicle(false, kind.half, kind.halfWidth, kind.axle, CAR_DRIVER, 10 + (i % 5) * 0.9);
    // paint as float32 values, so renderCar() can tell whether an instance slot's paint changes by comparing
    const paint = [Math.fround(col.r), Math.fround(col.g), Math.fround(col.b)];
    Object.assign(car, {
      isPolice, bodyType, paint, style: carStyle,
      halfL: kind.halfL, mass: kind.mass, engine: kind.engine
    });
    cars.push(car);
  }

  // Per body kind: the full model (with separately instanced spinning wheels near the camera) and, beyond
  // CAR_PROXY_DISTANCE, the ~250-triangle stand-in, plus the contact shadow's footprint (width, length, centre z).
  // Instance slots are handed out every frame to the cars the camera can see (or whose shadow it may see), see
  // renderCar(). Per-instance paint & lamp / livery state the car material reads: brake lights, left (+x) & right (-x)
  // turn signals, style code (livery, finish, trim, wheels).
  const bodies = {};
  for (const kind of Object.keys(CAR_KINDS)) {
    yield 'bodies';
    const spec = BODY_SPECS[kind];
    const n = Math.max(1, counts[kind]);
    const mat = createLoftedCarMaterial(spec);
    const lodMesh = (g) => {
      g.setAttribute('paintColor', new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3));
      g.setAttribute('carState', new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4));
      return new THREE.InstancedMesh(g, mat, n);
    };
    const halfWidth = Math.max(...spec.halfWidth.map((p) => p[1])) + spec.archFlare;
    bodies[kind] = {
      near: lodMesh(buildCarGeometry(spec, false)),
      far: lodMesh(buildCarProxyGeometry(spec)),
      shadow: [2 * halfWidth + 0.33, spec.zFront - spec.zRear + 0.55, (spec.zFront + spec.zRear) / 2]
    };
  }
  const bodyMeshes = Object.values(bodies).flatMap((b) => [b.near, b.far]);

  const carWheelLeftInst = new THREE.InstancedMesh(carWheelLeftGeo, carWheelMat, NUM_CARS * 2);
  const carWheelRightInst = new THREE.InstancedMesh(carWheelRightGeo, carWheelMat, NUM_CARS * 2);
  carWheelRightInst.userData.sharesPipelineWith = carWheelLeftInst;

  // 3D Collision Spark & Debris Particle Pool
  const MAX_SPARKS = 120;
  const sparkGeo = new THREE.BoxGeometry(0.038, 0.038, 0.26);
  const sparkMat = new THREE.MeshBasicNodeMaterial({ color: 0xffc438 });
  const sparkInst = new THREE.InstancedMesh(sparkGeo, sparkMat, MAX_SPARKS);
  const sparks = [];
  let sparkCursor = 0;
  for (let s = 0; s < MAX_SPARKS; s++) {
    sparks.push({ x: 0, y: -10, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.4 });
  }
  function spawnCollisionSparks(x, y, z, nx, nz, impactSpeed) {
    const count = Math.min(24, Math.max(8, Math.floor(impactSpeed * 1.4)));
    const tx = -nz;
    const tz = nx;
    for (let k = 0; k < count; k++) {
      const sp = sparks[sparkCursor];
      sparkCursor = (sparkCursor + 1) % MAX_SPARKS;
      const spread = (Math.random() - 0.5) * 2.2;
      const outBoost = (0.3 + Math.random() * 0.9) * Math.min(14.0, impactSpeed * 0.65);
      const tanBoost = spread * Math.min(12.0, impactSpeed * 0.55);
      sp.x = x + (Math.random() - 0.5) * 0.35;
      sp.y = y + (Math.random() - 0.5) * 0.18;
      sp.z = z + (Math.random() - 0.5) * 0.35;
      sp.vx = nx * outBoost + tx * tanBoost;
      sp.vy = 2.4 + Math.random() * 5.4;
      sp.vz = nz * outBoost + tz * tanBoost;
      sp.maxLife = 0.28 + Math.random() * 0.24;
      sp.life = sp.maxLife;
    }
  }

  const carShadowInst = new THREE.InstancedMesh(unitPlane, contactShadowMat, NUM_CARS);
  carShadowInst.renderOrder = 998;
  // Police roof light bars (the livery is painted by the sedan material from the instance's carState.w)
  const policeLightbarInst = new THREE.InstancedMesh(buildLightbarGeometry(BODY_SPECS.sedan), createLightbarMaterial(), Math.max(1, policeCount));
  policeLightbarInst.castShadow = true;

  for (const m of bodyMeshes) m.castShadow = m.receiveShadow = true;
  carWheelLeftInst.castShadow = carWheelLeftInst.receiveShadow = true;
  carWheelRightInst.castShadow = carWheelRightInst.receiveShadow = true;

  group.add(
    ...bodyMeshes,
    carWheelLeftInst,
    carWheelRightInst,
    sparkInst,
    policeLightbarInst
  );

  // =========================================================================
  // 2. LOFTED CITY BUSES (32 BUSES)
  // =========================================================================
  yield 'buses';
  const busBodyGeo = buildLoftedBusBodyGeometry();
  // Per-instance lamp state the bus material reads: brake lights, left (+x) & right (-x) turn signals (renderBus)
  const busStates = new THREE.InstancedBufferAttribute(new Float32Array(NUM_BUSES * 4), 4);
  busBodyGeo.setAttribute('busState', busStates);
  // Destination signs above the windshield, by the front door & above the rear window
  const busHeaderGeo = buildBusSignGeometry();

  const busBodyMat = createLoftedBusMaterial();
  // (the TTC's routes, transit.js: each bus its own route's sign, its row of the atlas per instance)
  const busSigns = window.CITY.TRANSIT && window.CITY.TRANSIT.busSigns ? window.CITY.TRANSIT.busSigns('busSign') : null;
  const busSignRows = new THREE.InstancedBufferAttribute(new Float32Array(NUM_BUSES), 1);
  if (busSigns) busHeaderGeo.setAttribute('busSign', busSignRows);
  const busDestMat = busSigns ? busSigns.material : new THREE.MeshBasicNodeMaterial({
    map: createBusDestinationTexture()
  });

  const busWheelMat = createBusWheelMaterial();
  const busBodyInst = new THREE.InstancedMesh(busBodyGeo, busBodyMat, NUM_BUSES);
  const busHeaderInst = new THREE.InstancedMesh(busHeaderGeo, busDestMat, NUM_BUSES);
  const busWheelLeftInst = new THREE.InstancedMesh(buildBusWheelGeo(-1), busWheelMat, NUM_BUSES * 2);
  const busWheelRightInst = new THREE.InstancedMesh(buildBusWheelGeo(1), busWheelMat, NUM_BUSES * 2);
  const busShadowInst = new THREE.InstancedMesh(unitPlane, contactShadowMat, NUM_BUSES);
  busShadowInst.renderOrder = 998;

  busBodyInst.castShadow = busBodyInst.receiveShadow = true;
  busWheelLeftInst.castShadow = busWheelLeftInst.receiveShadow = true;
  busWheelRightInst.castShadow = busWheelRightInst.receiveShadow = true;

  const buses = pedestrian.into?.buses || [];
  for (let i = 0; i < NUM_BUSES; i++) buses.push(createVehicle(true, 6.0, 1.3, 3.6, BUS_DRIVER, 8 + (i % 3)));
  const vehicles = [...cars, ...buses];
  group.add(busBodyInst, busHeaderInst, busWheelLeftInst, busWheelRightInst);

  // =========================================================================
  // 3. SKINNED, PROCEDURALLY ANIMATED SIDEWALK PEDESTRIANS (340 PEDESTRIANS, see pedestrians.js)
  // =========================================================================
  // One instanced draw per level of detail; every pedestrian has a PersonRig that plants its footsteps on the
  // sidewalk (no sliding), with their own build, height, sex, hair, clothes and gait
  const pedCrowd = new PersonCrowd(NUM_PEDS);
  let _rocketbox = null;
  const hash = (i, salt) => {
    const v = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
    return v - Math.floor(v);
  };
  const peds = pedestrian.into?.peds || [];
  yield 'peds';
  for (let i = 0; i < NUM_PEDS; i++) {
    if (i % 20 === 19) yield 'peds';
    const female = hash(i, 1) < 0.48;
    const hairRoll = hash(i, 2);
    peds.push({
      id: i, // (stable: pedestrian-crowd.js ranks the right of way by it)
      placed: false,
      // pedestrian-crowd.js: the step sideways off its track (sep, eased to sepTarget; sepHome where it comes to rest),
      // the stopping distance for the people ahead, and its place in the group waiting at a curb
      sep: 0, sepTarget: 0, sepHold: 0, sepHome: 0, sepLock: false, blockedFor: 0, ghostUntil: 0, crowdRoom: Infinity,
      crowdTurn: false, pushedUntil: 0, crowdNear: false, sepRoute: null, sideAt: 0, sideOk: true, sideFor: 0, spotRoute: null, spotDepth: 0, spotX: 0, spotZ: 0, face: 0, faceNow: 0,
      crossesStreets: i % 3 === 0, // a third start at crossings (by how many cross there); everyone can use them along their route
      x: 0,
      z: 0,
      ax: 0, // track: start, direction, length; position along it and walking direction
      az: 0,
      ux: 0,
      uz: 1,
      len: 1,
      t: 0,
      dir: 1,
      node: null, // the intersection of its crosswalk, which side of it, where along it
      mid: null, // (or the midblock crossing it is on: network.midCrossings)
      clx: 0, // the crosswalk's direction (its road's lateral axis): coord is measured along it
      clz: 1,
      side: 0,
      coord: 0,
      line: 0, // its line over the crosswalk, off the centre line
      waiting: false,
      // (mrdoob's 35b0b84) how long after the WALK comes on this person steps off, and when that is (-1: not yet lit)
      walkDelay: 0.2 + hash(i, 8) * 1.3,
      walkAt: -1,
      speed: 1.22 + (i % 5) * 0.1 + hash(i, 3) * 0.08, // preferred walking speed
      v: 0, // current speed, easing up to it and down to stops
      pause: 0,
      route: null,
      nextRoute: null,
      nextLeg: 0,
      goalX: 0,
      goalZ: 0,
      goalTime: 0,
      restTime: 0,
      socialTime: 0,
      conversation: null,
      avoidUntil: 0,
      avoidCheck: 0,
      avoidSpeed: 0,
      avoidT: 0,
      resumeDir: 0,
      dodge: 0,
      dodgeTarget: 0,
      diveStart: -Infinity,
      diveHeading: 0,
      diveT: 0,
      rig: new PersonRig({
        seed: i * 1.6180339 + 0.13,
        female,
        scale: (female ? 0.91 : 0.97) + hash(i, 4) * 0.1,
        girth: 0.9 + hash(i, 5) * 0.24,
        hair: female ? (hairRoll < 0.68 ? 1 : 0.3 + hairRoll * 0.25) : hairRoll < 0.08 ? 1 : hairRoll * 0.35,
        armSwing: 0.75 + hash(i, 6) * 0.5,
        stride: 0.94 + hash(i, 7) * 0.12
      })
    });
  }
  group.add(...pedCrowd.meshes);
  if (_rocketboxHook) _rocketboxHook.attach(group, peds);

  // Add vehicle contact shadows last + pre-allocated Clustered SpotLight / PointLight pools
  group.add(carShadowInst, busShadowInst);

  const HEADLIGHT_POOL_SIZE = 2 * Math.round(48 * window.CITY.QUALITY.lightPool); // (the pool's size, createTrafficLights)
  const MAX_LIGHT_DIST = 115;
  const MAX_LIGHT_DIST_SQ = MAX_LIGHT_DIST * MAX_LIGHT_DIST;
  const DUAL_BEAM_DIST_SQ = 96 * 96;
  const DUAL_BEAM_MAX_VEHICLES = 44;

  const lightPools = pedestrian.lights || createTrafficLights();
  const trafficLightsGroup = lightPools.group;
  if (!trafficLightsGroup.parent) group.add(trafficLightsGroup);
  const headlightPool = lightPools.headlightPool;
  const policeLightPool = lightPools.policeLightPool;
  const POLICE_LIGHT_POOL_SIZE = policeLightPool.length;

  // Nothing shows until it has been placed
  const carInstances = [...bodyMeshes, carWheelLeftInst, carWheelRightInst, policeLightbarInst, carShadowInst];
  const busInstances = [busBodyInst, busHeaderInst, busWheelLeftInst, busWheelRightInst, busShadowInst];
  for (const inst of [...carInstances, ...busInstances, sparkInst]) {
    inst.frustumCulled = false;
    for (let i = 0; i < inst.count; i++) inst.setMatrixAt(i, zero);
  }

  scene.add(group);

  // The cars, buses and people above (their meshes, materials and lights) are the part of the system that is drawn, so they are made
  // with the rest of the city and their pipelines compiled with it; the road network and everything that works on it comes after this
  // point. A caller that builds the system after the first frame stops here (the yield) and goes on later (js/late-build.js).
  yield 'visuals';
  // =========================================================================
  // 0. ROAD NETWORK
  // =========================================================================
  const network = window.CITY.buildRoadNetworkSteps ? yield* window.CITY.buildRoadNetworkSteps(sidewalks, obstacles) : buildRoadNetwork(sidewalks, obstacles);
  yield 'network';
  const { nodes, edges, connector, curvePoint } = network;

  // Sides of an intersection (road-network.js step 9): a grid intersection's are 0 east, 1 west, 2 south, 3 north;
  // centreline junctions number their arms from 4. Where lane i of edge e meets a crosswalk, measured along the
  // crosswalk: along its road's lateral axis (x across north-south roads, z across east-west ones)
  const laneCoord = (e, i) => (e.sx + e.rx * e.lanes[i]) * e.clx + (e.sz + e.rz * e.lanes[i]) * e.clz;

  yield 'nodes';
  let nodesSeen = 0;
  for (const n of nodes) {
    if ((++nodesSeen & 63) === 0 && due()) yield 'nodes';
    n.box = new Array(n.groupCount).fill(0); // vehicles crossing it from each road (group: on the grid avenue 0, street 1)
    n.crossing = new Array(n.sideCount).fill(0); // vehicles crossing (or about to cross) the crosswalk on each side
    n.approach = new Array(n.sideCount).fill(null); // the edge arriving over each side's crosswalk
    n.road = new Array(n.sideCount).fill(null); // an edge arriving or leaving over each side's crosswalk: the road it spans
    n.walkers = []; // pedestrians on its crosswalks
    n.curb = []; // pedestrians at the curbs of its crosswalks, standing or about to (who to queue behind)
  }
  let edgesSeen = 0;
  for (const e of edges) {
    if ((++edgesSeen & 127) === 0 && due()) yield 'nodes';
    e.occ = e.lanes.map(() => []); // vehicles in each lane, sorted by position
    // e.inSide / e.outSide: the crosswalks crossed on the way into e.to / out of e.from; e.axisIndex: its group at e.to;
    // e.opposite: the oncoming edge of its road there (road-network.js)
    e.to.approach[e.inSide] = e;
    e.to.road[e.inSide] = e.from.road[e.outSide] = e;
    e.through = 0; // vehicles from e crossing e.to straight on or to the right
    e.lefts = 0; // and to the left
  }
  // Is the intersection box held by vehicles of any road but group g's?
  const boxBusy = (n, g) => {
    for (let k = 0; k < n.box.length; k++) if (k !== g && n.box[k] > 0) return true;
    return false;
  };

  // Signals (signal-plan.js): the phase each road at a signalised node runs in, from its direction at the junction;
  // the phase pedestrians on each crosswalk walk with (the one most nearly square to the road they cross); and the
  // edges arriving at each junction, for its detectors. Crossing roads at a node must never share a phase (checked).
  const sigApproaches = new Map(); // junction -> edges arriving at its nodes
  const signalConflicts = []; // (debug: nodes whose crossing roads would share a phase)
  {
    let nodesChecked = 0, conflicts = 0, movedRoads = 0;
    let seen = 0;
    for (const n of nodes) {
      if ((++seen & 63) === 0 && due()) yield 'signals';
      if (!n.signal) continue;
      nodesChecked++;
      const J = SIGNALS.junctions[n.sigJ];
      // each road's direction here (folded onto a half-turn), from the edges arriving and leaving along it
      const dirs = Array.from({ length: n.groupCount }, () => [0, 0]);
      const add = (g, dx, dz) => {
        const d = dirs[g];
        const s = d[0] * dx + d[1] * dz < 0 ? -1 : 1;
        d[0] += dx * s;
        d[1] += dz * s;
      };
      for (const e of n.in) add(e.axisIndex, e.dx, e.dz);
      for (const e of n.out) add(e.outArm.group, e.dx, e.dz);
      n.groupPhase = dirs.map(([dx, dz]) => SIGNALS.phaseForDir(n.sigJ, dx, dz));
      // Roads crossing here must not share a phase. (Roads meeting at under 45 degrees merge or fork rather than cross,
      // and two arms of one street that jogs are one road: those may share a green, the box keeps them apart.) A road
      // that would share its crossing road's phase moves to a phase of the junction nobody crossing it uses here.
      const unit = dirs.map(([x, z]) => { const L = Math.hypot(x, z); return L ? [x / L, z / L] : null; });
      const roadOf = unit.map((u) => {
        if (!u) return null;
        let best = null, bd = -1;
        for (const a of J.arms) {
          const d = Math.abs(a.ux * u[0] + a.uz * u[1]);
          if (d > bd) { bd = d; best = a.road; }
        }
        return best;
      });
      const crosses = (g, h) => unit[g] && unit[h] && roadOf[g] !== roadOf[h] && Math.abs(unit[g][0] * unit[h][0] + unit[g][1] * unit[h][1]) < Math.SQRT1_2;
      for (let g = 0; g < unit.length; g++) {
        for (let h = g + 1; h < unit.length; h++) {
          if (n.groupPhase[g] !== n.groupPhase[h] || !crosses(g, h)) continue;
          let moved = false;
          for (let q = 0; q < J.axes.length && !moved; q++) {
            if (unit.every((_, k) => k === h || n.groupPhase[k] !== q || !crosses(k, h))) {
              n.groupPhase[h] = q;
              moved = true;
              movedRoads++;
            }
          }
          if (moved) continue;
          conflicts++;
          signalConflicts.push({ x: Math.round(n.x), z: Math.round(n.z), j: n.sigJ, phases: n.groupPhase.slice(), dirs: dirs.map(([x, z]) => Math.round(Math.atan2(z, x) * 180 / Math.PI)), roads: roadOf });
        }
      }
      const walkPhaseOf = (g) => {
        const q = n.groupPhase[g];
        const [dx, dz] = dirs[g];
        const L = Math.hypot(dx, dz) || 1;
        let best = q === 0 ? 1 : 0, bd = 2;
        J.axes.forEach(([ax, az], p) => {
          const d = Math.abs(ax * dx + az * dz) / L; // (the roads' phases: a scramble's own comes after them)
          if (p !== q && d < bd) { bd = d; best = p; }
        });
        return best;
      };
      n.walkP = n.road.map((r) => (!r ? 0 : walkPhaseOf(r.to === n ? r.inArm.group : r.outArm.group)));
      if (J.scramble) n.walkP.fill(J.phases - 1); // (a pedestrian scramble: everyone walks in its own phase)
      for (const e of n.in) {
        e.sigP = n.groupPhase[e.axisIndex];
        (sigApproaches.get(n.sigJ) || sigApproaches.set(n.sigJ, []).get(n.sigJ)).push(e);
      }
    }
    (conflicts ? console.error : console.info)(`[signals] ${nodesChecked} signalised nodes: ${conflicts} with crossing roads in the same phase (${movedRoads} roads moved to a phase of their own)`);
  }

  yield 'signals';
  // Traffic volumes (js/toronto-traffic-data.js, the City's counts): every edge's vehicles per hour its way at the hour
  // of the day (setHour: the time-of-day buttons). They set how many cars the streets around the player hold (a
  // street's flow over the speed traffic makes along it, queues & all), the streets cars appear on, and the way they
  // turn: the City's turning shares on a counted approach, else straight on more often than not, towards the busier
  // streets.
  const TD = window.CITY.TRAFFIC_DATA;
  const RGL = window.CITY.GEO.roadGraph.links;
  const RANK_DAILY = [400, 1200, 7000, 12000, 14000, 30000, 60000]; // (a street no count reaches, by class, both ways)
  let dailySeen = 0;
  for (const e of edges) {
    if ((++dailySeen & 255) === 0 && due()) yield 'signals';
    const l = e.li >= 0 ? RGL[e.li] : null;
    const daily = TD && l ? TD.linkVolume[e.li] : RANK_DAILY[e.rank || (e.axis === 'ave' ? 3 : 1)] || 1200;
    e.daily = l && l[5] !== 0 ? daily : daily / 2; // its own way
    e.vph = 0;
  }
  const HOURLY = TD ? TD.hourly : null;
  const shareAt = (h, kind) => {
    if (!HOURLY) return 1 / 24;
    const a = HOURLY[kind], h0 = Math.floor(h) % 24, f = h - Math.floor(h);
    return a[h0] * (1 - f) + a[(h0 + 1) % 24] * f;
  };
  const PEAK_PED = HOURLY ? Math.max(...HOURLY.pedestrians) : 1;
  let hour = 18.6, pedLevel = 1;
  // (a generator that yields every few hundred edges when the late build's slice has run out: writing the hour's flow to the ten thousand edges was
  // 20 ms, 40 on the phone profile, in one step; `setHour` runs it to the end)
  function* setHourSteps(h) {
    hour = h;
    const f = shareAt(h, 'vehicles');
    let n = 0;
    for (const e of edges) {
      e.vph = e.daily * f;
      if ((++n & 255) === 0 && due()) yield 'hour';
    }
    pedLevel = Math.min(1, shareAt(h, 'pedestrians') / PEAK_PED);
    nearX = Infinity; // (the spawn weights & targets again)
  }
  function setHour(h) {
    const steps = setHourSteps(h);
    while (!steps.next().done);
  }
  // the City's turning shares where the approach was counted: [left, straight, right]
  if (TD) {
    const cells = new Map();
    let turnsSeen = 0;
    for (const t of TD.turns) {
      const k = Math.floor(t[0] / 40) * 100000 + Math.floor(t[1] / 40);
      (cells.get(k) || cells.set(k, []).get(k)).push(t);
      if ((++turnsSeen & 63) === 0 && due()) yield 'turns';
    }
    let counted = 0;
    yield 'turns';
    let turnEdges = 0;
    for (const e of edges) {
      if ((++turnEdges & 7) === 0 && due()) yield 'turns';
      const n = e.to;
      let best = null, bd = 25;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        for (const t of cells.get((Math.floor(n.x / 40) + a) * 100000 + Math.floor(n.z / 40) + b) || []) {
          const d = Math.hypot(t[0] - n.x, t[1] - n.z);
          if (d < bd && -(t[2] * e.dx + t[3] * e.dz) > 0.8) { bd = d; best = t; }
        }
      }
      if (best) { e.turnShare = { L: best[4], S: best[5], R: best[6] }; counted++; }
    }
    console.info(`[traffic] the City's counts: ${counted} approaches with turning shares`);
  }

  // =========================================================================
  // 4. WHO IS WHERE: LANE OCCUPANCY, INTERSECTIONS, VIEW, PLAYER
  // =========================================================================
  let clock = 0;
  // 'green' / 'amber' / 'red' for e's traffic at its signal (signal-plan.js: its junction's phase e.sigP, see 4b)
  const phaseOf = (e) => SIGNALS.state(e.to.sigJ, e.sigP, clock);
  let focusX = 0;
  let focusZ = 140;
  const player = { active: false, entity: null, mode: 'car', x: 0, y: 0, z: 0, vx: 0, vz: 0, fx: 0, fz: 1, halfW: 0.86, halfL: 2.18 };
  let pedRange = 0;
  // --- Streetcars (streetcars.js, after aalghooneh/slop-toronto) & trains (rail-corridor.js): other moving things the
  // traffic keeps behind, one box per streetcar module or rail car { x, y, z, yaw, halfW, halfL, speed }, handed over
  // every frame (setObstacles) ---
  // (one list per source: 'streetcars', 'trains' from rail-corridor.js)
  let movers = [];
  const moverSources = {};
  const setObstacles = (list, source = 'streetcars') => {
    moverSources[source] = list || [];
    movers = [].concat(...Object.values(moverSources));
  };

  // Lane lists hold pooled { v, s } entries sorted by position s along the lane, rebuilt every frame
  const pool = [];
  let poolUsed = 0;
  const filled = [];
  function occupy(list, v, s) {
    let o = pool[poolUsed++];
    if (!o) pool.push((o = { v: null, s: 0 }));
    o.v = v;
    o.s = s;
    if (!list.length) filled.push(list);
    list.push(o);
    for (let k = list.length - 1; k > 0 && list[k - 1].s > s; k--) {
      list[k] = list[k - 1];
      list[k - 1] = o;
    }
  }

  // Half way through a lane change a vehicle still occupies the lane it is leaving (-1 left, 1 right)
  function straddle(v) {
    if (v.conn) return 0;
    if (v.dl > 0.5 && v.lane + 1 < v.edge.lanes.length) return 1;
    if (v.dl < -0.5 && v.lane > 0) return -1;
    return 0;
  }

  // A vehicle crossing an intersection, or committed to crossing it, holds it against crossing traffic and
  // pedestrians on the crosswalks it passes, and its place in the lane it heads for. The counters it raises are reset
  // next frame for just the nodes and edges touched (a few hundred out of thousands)
  const touchedNodes = [];
  const touchedEdges = [];
  const touchNode = (n) => {
    if (!n.touched) {
      n.touched = true;
      touchedNodes.push(n);
    }
    return n;
  };
  const touchEdge = (e) => {
    if (!e.touched) {
      e.touched = true;
      touchedEdges.push(e);
    }
    return e;
  };
  function claim(v) {
    if (v.claimed) return;
    v.claimed = true;
    const e = v.edge;
    const f = v.move.to;
    touchNode(e.to).box[e.axisIndex]++;
    if (!v.conn || v.cs < v.half + 2.5) e.to.crossing[e.inSide]++; // until its tail is past the crosswalk on its way in
    if (v.move.turn !== 'L') touchEdge(e).through++;
    if (!v.yielding) cross(v);
    occupy(f.occ[v.out], v, v.conn ? v.cs - v.conn.len : v.s - e.len - connector(e, v.lane, f, v.out).len);
  }

  // ...and, unless still waiting inside to turn left, the oncoming lanes and the crosswalk on its way out
  function cross(v) {
    const e = v.edge;
    if (v.move.turn === 'L') touchEdge(e).lefts++;
    touchNode(e.to).crossing[v.move.to.outSide]++;
    v.yielding = false;
  }

  function buildOccupancy() {
    for (const list of filled) list.length = 0;
    filled.length = 0;
    poolUsed = 0;
    for (const n of touchedNodes) {
      n.box.fill(0);
      n.crossing.fill(0);
      n.touched = false;
    }
    touchedNodes.length = 0;
    for (const e of touchedEdges) {
      e.through = e.lefts = 0;
      e.touched = false;
    }
    touchedEdges.length = 0;
    for (const v of vehicles) v.claimed = false;
    for (const v of vehicles) {
      const e = v.edge;
      if (!e) continue;
      if (!v.conn) {
        occupy(e.occ[v.lane], v, v.s);
        const side = straddle(v);
        if (side) occupy(e.occ[v.lane + side], v, v.s);
        if (v.commit === e.to) claim(v);
        if (v.s < v.half) touchNode(e.from).crossing[e.outSide]++; // its tail still over the crosswalk behind it
      } else {
        claim(v);
        occupy(e.occ[v.lane], v, e.len + v.cs); // until it is out of the intersection, still ahead of those behind it
      }
    }
  }

  // The camera's view, for drawing and protecting nearby spawn locations
  const frustum = new THREE.Frustum();
  const viewProjection = new THREE.Matrix4();
  let hasView = false;
  let camX = 0;
  let camY = 10;
  let camZ = 140;
  let camFwdX = 0;
  let camFwdZ = 1;
  function updateView(camera) {
    hasView = !!camera;
    if (!camera) return;
    camera.updateMatrixWorld();
    camX = camera.position.x;
    camY = camera.position.y;
    camZ = camera.position.z;
    const me = camera.matrixWorld.elements;
    camFwdX = -me[8];
    camFwdZ = -me[10];
    viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(viewProjection);
  }
  // Could the camera see a sphere of radius r around ground point (x, z)? Side planes only: the near and far
  // planes depend on depth conventions, and the side planes alone already rule out everything behind the camera.
  function visible(x, z, r) {
    if (!hasView) return false;
    for (let k = 0; k < 4; k++) {
      const { normal, constant } = frustum.planes[k];
      if (normal.x * x + normal.y + normal.z * z + constant < -r) return false;
    }
    return true;
  }

  function nearView(x, z, radius, distance) {
    return hasView && Math.hypot(x - camX, camY, z - camZ) < distance && visible(x, z, radius);
  }

  // Edges and signalized intersections around the focus, to place vehicles and pedestrians on
  const nearEdges = [];
  const nearSignals = [];
  const nearJunctions = []; // their junctions (signal-plan.js actuates these)
  let nearX = Infinity;
  let nearZ = Infinity;
  // ...and how many cars they hold (the City's volumes, see setHour): each street's flow over the speed traffic makes
  // along it, stops & queues included (V_TRAVEL); the streets new cars appear on, by how many each holds (edgeWeights,
  // cumulative); people at the crossings by how many cross there (the City's pedestrian counts)
  const V_TRAVEL = 8; // m/s (about 29 km/h, a downtown trip with its stops)
  const MIN_CARS = Math.min(NUM_CARS, 24);
  const edgeWeights = [];
  let carTarget = NUM_CARS, pedTarget = NUM_PEDS;
  const nearMids = []; // the midblock crossings around the focus (signals & crossovers)
  const nearMidSet = new Set();
  for (const c of network.midCrossings) Object.assign(c, { on: 0, onNow: 0, active: false, waitNow: false });
  const crossingWeights = []; // cumulative over nearSignals then nearMids
  const pedVolumeOf = (n) => {
    const sj = SIGNAL_JUNCTIONS[n.sigJ];
    return Math.max(300, (sj && sj.ped8) || 0);
  };
  function refreshNear() {
    if (Math.hypot(focusX - nearX, focusZ - nearZ) < 40) return;
    nearX = focusX;
    nearZ = focusZ;
    nearEdges.length = 0;
    nearSignals.length = 0;
    edgeWeights.length = 0;
    let held = 0, w = 0;
    for (const e of edges) {
      const s = clamp((focusX - e.sx) * e.dx + (focusZ - e.sz) * e.dz, 0, e.len);
      const dx = e.sx + e.dx * s - focusX, dz = e.sz + e.dz * s - focusZ;
      if (dx * dx + dz * dz < NEAR_RADIUS * NEAR_RADIUS) {
        nearEdges.push(e);
        const cars = (e.vph / 3600 / V_TRAVEL) * e.len;
        held += cars;
        edgeWeights.push((w += cars + 1e-4));
      }
    }
    carTarget = Math.round(clamp(held, MIN_CARS, NUM_CARS));
    for (const n of nodes) {
      const dx = n.x - focusX, dz = n.z - focusZ;
      if (n.signal && dx * dx + dz * dz < NEAR_RADIUS * NEAR_RADIUS) nearSignals.push(n);
    }
    nearJunctions.length = 0;
    for (const n of nearSignals) if (!nearJunctions.includes(n.sigJ)) nearJunctions.push(n.sigJ);
    for (const c of nearMids) {
      c.on = 0;
      c.active = false;
      if (c.kind === 'pxo') window.CITY.PXO_ACTIVE[c.i] = 0;
    }
    nearMids.length = 0;
    nearMidSet.clear();
    for (const c of network.midCrossings) {
      if ((c.x - focusX) ** 2 + (c.z - focusZ) ** 2 > NEAR_RADIUS * NEAR_RADIUS) continue;
      nearMids.push(c);
      nearMidSet.add(c);
      if (c.kind === 'signal') nearJunctions.push(SIGNALS.crossingIndex(c.i));
    }
    // people: as many as the City counts crossing here at this hour (downtown's crossings fill the crowd; a quiet
    // residential street has a few), by crossing
    crossingWeights.length = 0;
    let pw = 0, peds = 0;
    for (const n of nearSignals) {
      const v = pedVolumeOf(n) / Math.max(1, SIGNAL_JUNCTIONS[n.sigJ].pts.length); // (a junction of two nodes: half each)
      peds += v;
      crossingWeights.push((pw += v));
    }
    for (const c of nearMids) {
      const v = c.kind === 'signal' ? Math.max(300, SIGNAL_CROSSINGS[c.i].ped8 || 0) : 600;
      peds += v;
      crossingWeights.push((pw += v));
    }
    // (the 8 peak hours' crossings at the junctions around: 60 000 or more downtown fill the whole crowd)
    pedTarget = Math.round(clamp(NUM_PEDS * pedLevel * Math.min(1, 0.25 + peds / 80000), Math.min(NUM_PEDS, 30), NUM_PEDS));
    if (pedestrian.fullCrowd) pedTarget = NUM_PEDS; // (?pedfull=1, debug: every walker placed, so captures have comparable crowds)
  }
  const pickWeighted = (cum) => {
    const r = Math.random() * cum[cum.length - 1];
    let lo = 0, hi = cum.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] < r) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  // The detectors of the lights around the player (signal-plan.js actuates them): a vehicle within DETECT m of a stop
  // line (unless it stands there with nowhere to go), the player's own vehicle there, people waiting at a curb call
  // their phase; people on a crosswalk keep the phase they walk with from ending
  const DETECT = 45;
  function detectSignals() {
    for (const j of nearJunctions) {
      for (const e of sigApproaches.get(j) || []) {
        for (const list of e.occ) {
          for (let k = list.length - 1; k >= 0; k--) {
            const o = list[k];
            if (o.s > e.len) continue; // already crossing
            if (e.len - o.s >= DETECT + o.v.half) break;
            // (queue-aware: a vehicle standing at its line with no room beyond the junction can't use a green, so it
            // doesn't ask for one, and the light gives the time to a road that can move)
            const u = o.v, m = u.move, out = m ? m.out[u.lane] : -1;
            if (u.speed < 0.5 && e.len - o.s - u.half < 4 && (out < 0 || !room(m.to, out, u))) break;
            SIGNALS.call(j, e.sigP);
            break;
          }
        }
        if (player.active && Math.abs(player.x - e.to.x) < DETECT + 15 && Math.abs(player.z - e.to.z) < DETECT + 15) {
          const ax = player.x - e.sx, az = player.z - e.sz;
          const along = ax * e.dx + az * e.dz, side = ax * e.rx + az * e.rz;
          if (along > e.len - DETECT && along < e.len + 1 && side > e.lanes[0] - 2.2 && side < Math.max(e.lanes[e.lanes.length - 1] + 2.2, e.half || 0) &&
            player.vx * e.dx + player.vz * e.dz > -1) SIGNALS.call(j, e.sigP);
        }
        const n = e.to;
        for (const p of n.curb) if (p.waiting && p.node === n) SIGNALS.call(j, n.walkP[p.side]);
        for (const p of n.walkers) SIGNALS.busy(j, n.walkP[p.side]);
      }
    }
  }

  // Where the player is relative to v: metres ahead, metres to the right, and how fast it moves v's way
  function relateToPlayer(v) {
    v.pAhead = Infinity;
    if (!player.active || Math.abs((v.y || 0) - player.y) > 2.5) return; // a flyover above or below
    const dx = player.x - v.x;
    const dz = player.z - v.z;
    if (Math.abs(dx) > LOOKAHEAD + 10 || Math.abs(dz) > LOOKAHEAD + 10) return;
    const fx = Math.sin(v.yaw);
    const fz = Math.cos(v.yaw);
    v.pAhead = dx * fx + dz * fz;
    v.pRight = dz * fx - dx * fz;
    v.pSpeed = Math.max(0, player.vx * fx + player.vz * fz);
  }

  // --- Streetcars: gap to the nearest streetcar module ahead of v in its path, and how fast it moves v's way ---
  const moverGap = { gap: Infinity, speed: 0 };
  function obstacleGap(v, lateralOffset = 0) {
    moverGap.gap = Infinity;
    moverGap.speed = 0;
    if (!movers.length) return moverGap;
    // inside a junction its way on is the curve it is on (and the lane after it), not the line it faces
    if (v.conn && !lateralOffset) return sweepGap(v, v.edge, v.lane, v.conn, v.move.to, v.out, v.cs, v.conn.len + SWEEP_ON);
    const fx = Math.sin(v.yaw);
    const fz = Math.cos(v.yaw);
    for (const o of movers) {
      const dx = o.x - v.x;
      const dz = o.z - v.z;
      if (Math.abs(dx) > LOOKAHEAD + 20 || Math.abs(dz) > LOOKAHEAD + 20 || Math.abs((o.y || 0) - (v.y || 0)) > 2.5) continue;
      const ahead = dx * fx + dz * fz;
      if (ahead < 0 || ahead > LOOKAHEAD + 20) continue;
      // the module's extent along & across v's heading
      const ox = Math.sin(o.yaw);
      const oz = Math.cos(o.yaw);
      const along = Math.abs(ox * fx + oz * fz);
      const across = Math.abs(ox * fz - oz * fx);
      const reachAlong = o.halfL * along + o.halfW * across;
      const reachAcross = o.halfL * across + o.halfW * along;
      if (Math.abs(dz * fx - dx * fz - lateralOffset) > v.halfWidth + reachAcross + 0.3) continue;
      const gap = ahead - v.half - reachAlong;
      if (gap < moverGap.gap) {
        moverGap.gap = gap;
        moverGap.speed = Math.max(0, o.speed * (ox * fx + oz * fz));
      }
    }
    return moverGap;
  }

  // Through a junction: v's body moved along the curve it takes, against each streetcar module (st-wfq). Where a
  // junction's mouth is wide (King & Atlantic: King's lanes end 22 m short of its centre), a streetcar waiting at its red
  // stands inside it, across the curves turning there. A vehicle that turned in front of one came to face it and held,
  // and the streetcar held for the vehicle, both for good. So: nobody goes in while a streetcar stands in its way
  // (mayEnter), nobody inside holds for a streetcar its curve clears (the line it faces is not its way), and streetcars
  // keep clear of the rest of the way of a vehicle already inside (wayThrough).
  const SWEEP_STEP = 0.5; // m between the poses tested
  const SWEEP_CLEAR = 0.05; // m kept from a module (they just pass it)
  const SWEEP_ON = 20; // m looked along the lane after the curve, from inside it (then the line ahead takes over)
  const sweepA = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
  const sweepB = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
  const sweepPose = { x: 0, z: 0, tx: 0, tz: 1 };
  // the point `s` m from the start of curve c, from lane i of e into lane j of f (before it on e, past it on f)
  function turnPoint(e, i, c, f, j, s, out) {
    if (s < 0) return lanePoint(e, i, e.len + s, out);
    if (s > c.len) return lanePoint(f, j, s - c.len, out);
    return curvePoint(c, s, out);
  }
  // v's body with its centre `s` m along that way: between its axles, as locate places it
  function poseOnTurn(v, e, i, c, f, j, s) {
    turnPoint(e, i, c, f, j, s + v.axle, sweepA);
    turnPoint(e, i, c, f, j, s - v.axle, sweepB);
    const l = Math.hypot(sweepA.x - sweepB.x, sweepA.z - sweepB.z) || 1;
    sweepPose.x = (sweepA.x + sweepB.x) / 2;
    sweepPose.z = (sweepA.z + sweepB.z) / 2;
    sweepPose.tx = (sweepA.x - sweepB.x) / l;
    sweepPose.tz = (sweepA.z - sweepB.z) / l;
    return sweepPose;
  }
  // Separating-axis distance between a body (pose p, half length & width) and a streetcar module o; < 0: they overlap
  // (ox, oz: the module's heading)
  function moverSeparation(p, half, halfW, o, ox, oz) {
    const dx = o.x - p.x;
    const dz = o.z - p.z;
    const along = Math.abs(ox * p.tx + oz * p.tz);
    const across = Math.abs(ox * p.tz - oz * p.tx);
    return Math.max(
      Math.abs(dx * p.tx + dz * p.tz) - half - o.halfL * along - o.halfW * across,
      Math.abs(dx * p.tz - dz * p.tx) - halfW - o.halfL * across - o.halfW * along,
      Math.abs(dx * ox + dz * oz) - o.halfL - half * along - halfW * across,
      Math.abs(dx * oz - dz * ox) - o.halfW - half * across - halfW * along
    );
  }
  // How far v can move along the way from lane i of e through curve c into lane j of f, from its centre `s0` m along
  // it, before it comes within SWEEP_CLEAR of a streetcar module and on closer; looking as far as `s1` (moverGap.gap:
  // Infinity, clear that far). A module it is already that close to but moves away from doesn't hold it.
  const SWEEP_FRONT = 12; // m of a module's track ahead of it that a vehicle held for it keeps out of
  const sweepNear = [];
  const sweepPrev = [];
  const sweepDir = [];
  const sweepFront = []; // (where along the way the body first comes into the stretch ahead of each module)
  const frontBox = { x: 0, z: 0, halfL: SWEEP_FRONT / 2, halfW: 0 };
  function sweepGap(v, e, i, c, f, j, s0, s1) {
    moverGap.gap = Infinity;
    moverGap.speed = 0;
    if (!movers.length || !c) return moverGap;
    // only the modules on the ground that way covers: round the curve's control points (it lies within them) and the
    // lanes either side of it, as far as the body reaches
    const xa = c.x0 + e.dx * Math.min(0, s0), za = c.z0 + e.dz * Math.min(0, s0);
    const xb = c.x3 + f.dx * Math.max(0, s1 - c.len), zb = c.z3 + f.dz * Math.max(0, s1 - c.len);
    const pad = v.half + v.halfWidth + SWEEP_CLEAR;
    const minX = Math.min(xa, c.x1, c.x2, xb) - pad, maxX = Math.max(xa, c.x1, c.x2, xb) + pad;
    const minZ = Math.min(za, c.z1, c.z2, zb) - pad, maxZ = Math.max(za, c.z1, c.z2, zb) + pad;
    const y = v.y || 0;
    sweepNear.length = 0;
    sweepPrev.length = 0;
    sweepDir.length = 0;
    sweepFront.length = 0;
    for (const o of movers) {
      const r = o.halfL + o.halfW;
      if (o.x < minX - r || o.x > maxX + r || o.z < minZ - r || o.z > maxZ + r || Math.abs((o.y || 0) - y) > 2.5) continue;
      sweepNear.push(o);
      sweepPrev.push(Infinity);
      sweepDir.push(Math.sin(o.yaw), Math.cos(o.yaw));
      sweepFront.push(Infinity);
    }
    if (!sweepNear.length) return moverGap;
    // (no corner of the body moves more than this per metre along the way: far from every module, skip ahead)
    const rate = (1 + Math.hypot(v.half, v.halfWidth) * c.curv) * SWEEP_STEP;
    for (let k = 0, s = s0; s <= s1; s = s0 + ++k * SWEEP_STEP) {
      const p = poseOnTurn(v, e, i, c, f, j, s);
      let nearest = Infinity;
      for (let m = 0; m < sweepNear.length; m++) {
        const o = sweepNear[m];
        const ox = sweepDir[2 * m], oz = sweepDir[2 * m + 1];
        const sep = moverSeparation(p, v.half, v.halfWidth, o, ox, oz);
        if (sep < SWEEP_CLEAR && sep < sweepPrev[m] - 1e-3) {
          // held for it: short of the track ahead of it, too, if the way crosses that first (waiting there, in front of
          // the streetcar, it would hold the streetcar in turn)
          moverGap.gap = Math.max(0, Math.min(s, sweepFront[m]) - SWEEP_STEP - s0);
          moverGap.speed = Math.max(0, o.speed * (ox * p.tx + oz * p.tz));
          return moverGap;
        }
        sweepPrev[m] = sep;
        nearest = Math.min(nearest, sep);
        if (sweepFront[m] === Infinity) {
          frontBox.x = o.x + ox * (o.halfL + SWEEP_FRONT / 2);
          frontBox.z = o.z + oz * (o.halfL + SWEEP_FRONT / 2);
          frontBox.halfW = o.halfW + 0.35;
          const fsep = moverSeparation(p, v.half, v.halfWidth, frontBox, ox, oz);
          if (fsep < SWEEP_CLEAR) sweepFront[m] = s;
          else nearest = Math.min(nearest, fsep);
        }
      }
      const skip = Math.floor((nearest - SWEEP_CLEAR) / rate);
      if (skip > 1) k += skip - 1;
    }
    return moverGap;
  }
  // (streetcars.js: the poses v's body passes through on the rest of its way through the junction it is in, or is
  // committed to cross (too close to stop), every `step` m, fn(x, z, tx, tz) for each; while it waits inside to turn,
  // only as far as where it waits. One held by a streetcar standing in its way claims none of it: it waits for the
  // streetcar, which goes on (if the vehicle itself isn't in its way), rather than for the vehicle to come up to it)
  function wayThrough(v, step, fn) {
    const e = v.edge;
    if (!e || !v.move) return;
    let c = v.conn, s = v.cs;
    if (!c) {
      if (v.commit !== e.to || !(v.out >= 0) || v.out >= v.move.to.lanes.length) return;
      c = connector(e, v.lane, v.move.to, v.out);
      s = Math.max(v.s - e.len, -v.half);
    }
    if (sweepGap(v, e, v.lane, c, v.move.to, v.out, s, c.len + v.half).gap < Infinity) return;
    const end = v.yielding && s < v.yieldAt ? v.yieldAt : c.len + v.half;
    for (; s < end + step; s += step) {
      const p = poseOnTurn(v, e, v.lane, c, v.move.to, v.out, Math.min(s, end));
      fn(p.x, p.z, p.tx, p.tz);
    }
  }
  // --- end streetcars ---

  // Gap to the player if it is ahead in the lane whose centre is `off` metres to the right of v
  function playerGap(v, off) {
    if (v.pAhead < 0 || v.pAhead > LOOKAHEAD) return Infinity;
    if (Math.abs(v.pRight - off) > v.halfWidth + player.halfW + 0.4) return Infinity;
    return v.pAhead - v.half - player.halfL;
  }

  // =========================================================================
  // 5. DRIVING
  // =========================================================================
  // The lane nearest to `lane` that move m can be made from (m.out[i] is the lane lane i leads to, or -1)
  function nearestLane(m, lane) {
    let best = -1;
    for (let i = 0; i < m.out.length; i++) {
      if (m.out[i] >= 0 && (best < 0 || Math.abs(i - lane) < Math.abs(best - lane))) best = i;
    }
    return best;
  }

  // First vehicle ahead of position s in a lane list
  function ahead(list, s, v) {
    for (const o of list) if (o.s > s && o.v !== v) return o;
    return null;
  }

  // The front-most vehicle still approaching the end of a lane: not crossing at its end yet, though maybe still coming
  // out of the intersection at its start (at s < 0)
  function leadOf(list) {
    for (let k = list.length - 1; k >= 0; k--) if (!list[k].v.conn || list[k].s < 0) return list[k];
    return null;
  }

  // Intelligent Driver Model: acceleration on a free road, and the braking term for an obstacle `gap` metres
  // (bumper to bumper) ahead moving at `speed`
  const freeAcc = (v) => v.driver.a * (1 - (v.speed / v.v0) ** 4);
  function brake(v, gap, speed, s0 = v.driver.s0, T = v.driver.T) {
    const { a, b } = v.driver;
    const desired = s0 + Math.max(0, v.speed * T + (v.speed * (v.speed - speed)) / (2 * Math.sqrt(a * b)));
    return -a * (desired / Math.max(gap, 0.1)) ** 2;
  }
  // ...and for a line d metres ahead to stop s0 short of: no time gap to keep to a line
  const stopAt = (v, d, s0 = 1) => brake(v, d, 0, s0, 0);

  // Braking for the vehicle ahead of position s in a lane list; remembers the nearest one
  function follow(v, list, s) {
    const o = ahead(list, s, v);
    if (!o) return 0;
    const gap = o.s - o.v.half - s - v.half;
    if (gap > LOOKAHEAD) return 0;
    if (gap < v.gap) {
      v.gap = gap;
      v.leaderSpeed = o.v.speed;
    }
    return brake(v, gap, o.v.speed);
  }

  // Can v, d metres before a line, still stop at it braking no harder than its driver comfortably does?
  const canStopBefore = (v, d) => freeAcc(v) + stopAt(v, d) > -v.driver.b;

  // Braking for a red (or an amber with room to stop) at the end of edge f, `d` metres ahead
  function signalAhead(v, f, d) {
    if (v.isPolice || !f.to.signal || d > LOOKAHEAD) return 0;
    const phase = phaseOf(f);
    if (phase === 'green' || (phase === 'amber' && !canStopBefore(v, d))) return 0;
    return stopAt(v, d);
  }

  // Mostly straight on, sometimes a turn (buses keep to wide roads). Routes don't follow the camera;
  // distant vehicles are recycled instead. With `fromLane`, only moves the current lane allows.
  const weights = [];
  function chooseMove(v, fromLane) {
    const e = v.edge;
    if (v.route && !v.route.off) {
      const m = routeMove(v);
      if (m && (!fromLane || m.out[v.lane] >= 0)) return m;
      if (m) v.route.off = 'lost'; // in the wrong lane at the line: off its route (a roaming bus until recycled)
    }
    let total = 0;
    const share = !v.bus && e.turnShare;
    let types = null;
    if (share) {
      types = { L: 0, S: 0, R: 0 };
      for (const m of e.moves) types[m.turn]++;
    }
    for (let k = 0; k < e.moves.length; k++) {
      const m = e.moves[k];
      let w = m.turn === 'S' ? (v.bus ? 8 : 3) : 1;
      // (the City's shares on a counted approach; elsewhere towards the busier street)
      if (share) w = (share[m.turn] + 0.01) / types[m.turn];
      else if (!v.bus) w *= Math.sqrt((m.to.vph + 4) / (e.vph + 4));
      if (v.bus && m.turn !== 'S' && m.to.lanes.length < 2) w *= 0.05;
      if (v.bus && m.to.tram) w *= 0.001; // streetcar routes have streetcars, not buses (e.tram, streetcars.js)
      if (m.to.busOnly && !v.route) w = 0; // (a contraflow for the TTC's buses on their routes: road-network.js)
      if (m.to.worksClosed) w = 0; // (a road the City's works close: not even a bus without its route)
      if (fromLane) {
        if (m.out[v.lane] < 0) w = 0;
      } else if (Math.abs(nearestLane(m, v.lane) - v.lane) * 22 > e.len - v.s) {
        w *= 0.02; // too little road left to change lanes for it
      }
      weights[k] = w;
      total += w;
    }
    let r = Math.random() * total;
    let pick = null;
    for (let k = 0; k < e.moves.length; k++) {
      if (weights[k] <= 0) continue;
      pick = e.moves[k];
      r -= weights[k];
      if (r < 0) break;
    }
    // No move from this lane (a lane the road graph couldn't lead anywhere): take any move, changing lanes for it
    if (!pick && fromLane) return chooseMove(v, false);
    return pick || e.moves[0] || null;
  }

  // Could the vehicle of lane entry o, approaching the end of edge a, still stop easily before its line? Vehicles
  // already standing can; drivers who have been waiting a while accept any gap it can still stop for comfortably.
  function canStop(o, a, impatient) {
    const sp = o.v.speed;
    if (sp < 0.5) return true;
    const d = a.len - o.s - o.v.half;
    return impatient ? canStopBefore(o.v, d) : d > (sp * sp) / 5 + sp + 3;
  }

  // A left turn waits for oncoming traffic going straight or right (approach o); vehicles not on o yet haven't picked
  // their way on, and at a red, only police and those already committed to crossing still come. Waiting at the line, v
  // also takes turns with those waiting at theirs: whoever has waited longer goes first, if it has room to go.
  function yieldOncoming(o, impatient, v = null) {
    if (!o) return false;
    if (o.through > 0) return true;
    const red = o.to.signal && phaseOf(o) === 'red';
    for (const list of o.occ) {
      const lead = leadOf(list);
      if (!lead || (lead.v.edge === o && lead.v.move.turn === 'L')) continue;
      if (red && !lead.v.isPolice) continue;
      if (!canStop(lead, o, impatient)) return true;
      const u = lead.v;
      const j = u.edge === o ? u.move.out[u.lane] : -1;
      if (v && v.wait > 0 && u.wait > v.wait && j >= 0 && o.len - lead.s - u.half < 2 && room(u.move.to, j, u)) return true;
    }
    return false;
  }

  // How far along curve c, out of two-way edge e, v can pull forward before its front corner reaches the
  // oncoming lanes (left of the centre line): where it waits for a gap to turn left
  const corner = { x: 0, z: 0, dx: 0, dz: 1 };
  function yieldPoint(v, c, e) {
    let cs = 0;
    for (; cs < c.len; cs += 0.5) {
      curvePoint(c, cs + v.half, corner);
      const x = corner.x + corner.dz * v.halfWidth;
      const z = corner.z - corner.dx * v.halfWidth;
      if ((x - e.x0) * e.rx + (z - e.z0) * e.rz < 0.3) break;
    }
    return cs - 0.5;
  }

  // At unsignalized corners, give way to the main road. Police passing a non-green signal yield to approaching
  // cross traffic as well as vehicles already in the intersection, instead of treating the light as a clear road.
  function yieldToCrossTraffic(v, n) {
    for (const a of n.in) {
      if (n.signal ? a.axisIndex === v.edge.axisIndex : a.axisIndex !== 0) continue;
      for (const list of a.occ) {
        const lead = leadOf(list);
        if (lead && !canStop(lead, a, !n.signal && v.wait > 8)) return true;
      }
    }
    return false;
  }

  // Seconds v takes to cover dist metres from now, speeding up from rest if it has to
  const timeTo = (v, dist) => dist / Math.max(v.speed, Math.sqrt((v.driver.a * dist) / 2), 0.1);

  // Will anyone on crosswalk `side` of n be within reach of the lane meeting it at `coord` between t0 and t1
  // seconds from now? Unless `onIt`, so is anyone waiting at the curb to step off, however far away: on the WALK, they
  // only wait for the vehicles already holding the crosswalk.
  function pedestrianOn(n, side, coord, t0, t1, onIt = false) {
    for (const p of n.walkers) {
      if (p.side !== side || (onIt && p.waiting)) continue;
      const toGo = (coord - p.coord) * p.dir; // metres p still has to walk to get there
      if (p.waiting || ((toGo + 2.6) / p.speed > t0 && (toGo - 2.6) / p.speed < t1)) return true;
    }
    return false;
  }

  // ...on the crosswalk v leaves the intersection over, while v, its front bumper d metres before it, passes? Once v
  // holds that crosswalk (it isn't waiting inside to turn), people at the curb wait for it.
  const pedsOut = (v, d) => d > 0 && pedestrianOn(v.edge.to, v.move.to.outSide, laneCoord(v.move.to, v.out), timeTo(v, d), timeTo(v, d + 3 + 2 * v.half), !v.yielding);

  // Must v, pulled into the intersection to turn, wait there: for people crossing its way out (`peds`) or, turning
  // left, for oncoming traffic?
  const holdsOn = (v, peds) => peds || (v.move.turn === 'L' && yieldOncoming(v.edge.opposite, false));

  // Of two vehicles on the same road headed for the same lane, the one whose front is nearer the line goes first (by
  // the front: a bus waiting at the line goes before the cars that pull up beside it)
  const precedence = (u, s) => s + u.half;

  // Would there be room for v in lane j of edge f if everyone headed there queued bumper to bumper behind its far
  // stop line? (An empty lane always has room, however short.) Vehicles take turns for it: whoever has waited longer
  // to go there from another side, or goes first from v's own road, counts as already in.
  function room(f, j, v) {
    let free = f.len - 1;
    for (const o of f.occ[j]) if (o.v !== v && o.s - o.v.half < f.len) free -= 2 * o.v.half + o.v.driver.s0;
    for (const a of f.from.in) {
      for (const list of a.occ) {
        const o = leadOf(list);
        if (!o || o.v.claimed || !o.v.move || o.v.move.to !== f || o.v.move.out[o.v.lane] !== j) continue;
        if (a === v.edge ? precedence(o.v, o.s) > precedence(v, v.s) : o.v.wait > v.wait) free -= 2 * o.v.half + o.v.driver.s0;
      }
    }
    return free >= Math.min(2 * v.half + 0.5, f.len - 1);
  }

  // Would v, crossing into lane j of f to arrive at position vs, come alongside another vehicle headed there, cut in
  // ahead of one closing in on it, or close in on one ahead in a lane beside (which it doesn't follow)? Turning buses
  // swing wide, so where a bus turns, the lanes either side count too, and for one turning beside v from v's road, so
  // does how far apart they start turning (the outer one has further to go: side by side on f may be one behind the
  // other at the line, and the other way round).
  function alongside(f, j, v, vs, turn) {
    for (let k = Math.max(0, j - 1); k <= Math.min(f.lanes.length - 1, j + 1); k++) {
      for (const o of f.occ[k]) {
        const swing = turn && (v.bus || o.v.bus);
        if (o.v === v || (k !== j && !swing)) continue;
        let lo = o.s - vs; // how far ahead of v o is
        let hi = lo;
        if (swing && o.v.edge === v.edge) {
          const atLine = (o.v.conn ? v.edge.len + o.v.cs : o.v.s) - v.s;
          lo = Math.min(lo, atLine);
          hi = Math.max(hi, atLine);
        }
        const closing = hi < 0 ? o.v.speed - v.speed : lo > 0 && k !== j ? v.speed - o.v.speed : 0;
        const w = o.v.half + v.half + 1 + 2 * Math.max(0, closing);
        if (lo < w && hi > -w) return true;
      }
    }
    return false;
  }

  // Is a bus at the line in the lane on the outside of v's turn? A bus starting to turn swings its tail out over it.
  function besideTail(v) {
    const e = v.edge;
    const k = v.lane + (v.move.turn === 'R' ? -1 : 1);
    const o = v.move.turn !== 'S' && k >= 0 && k < e.lanes.length ? leadOf(e.occ[k]) : null;
    return !!o && o.v.bus && o.v !== v && e.len - o.s - o.v.half < 2;
  }

  // The lead of another of v's lanes that goes first into lane j of f or, turning where a bus is involved, into a lane
  // beside it (turning buses swing wide): v falls in behind it. As an entry { v, s } of f's lane: where it would be on
  // f now.
  const merger = { v: null, s: 0 };
  function mergingAhead(v, f, j) {
    const e = v.edge;
    merger.v = null;
    for (let i = 0; i < e.lanes.length; i++) {
      const o = i === v.lane ? null : leadOf(e.occ[i]);
      if (!o || o.v === v || o.v.claimed || o.v.move.to !== f || precedence(o.v, o.s) <= precedence(v, v.s)) continue;
      if (o.v.bus && besideTail(o.v)) continue; // it waits for the bus beside its tail
      const oj = o.v.move.out[o.v.lane];
      if (oj < 0 || (oj !== j && !(Math.abs(oj - j) === 1 && v.move.turn !== 'S' && (v.bus || o.v.bus)))) continue;
      const s = o.s - e.len - connector(e, o.v.lane, f, oj).len;
      if (!merger.v || s < merger.s) {
        merger.v = o.v;
        merger.s = s;
      }
    }
    return merger.v ? merger : null;
  }

  // May v, its front bumper d metres before the stop line, enter the intersection now? Sets the exit lane.
  // Once too close to stop, v is committed: it goes, and holds the intersection from then on.
  function mayEnter(v, d) {
    const e = v.edge;
    const n = e.to;
    v.streetcarInWay = false;
    const phase = n.signal ? phaseOf(e) : 'green';
    // Could it still stop? For a light that isn't green, also by crawling up to it, closer than it stops for lines
    const stoppable = canStopBefore(v, d) || (phase !== 'green' && v.speed * v.speed < 2 * v.driver.b * d);
    if (stoppable) v.commit = null; // could stop after all: decide afresh
    if (v.commit === n) return true;
    if (v.move.out[v.lane] < 0) {
      // missed the lane for the planned move: go wherever this lane goes instead
      if (d > 12) return false;
      v.move = chooseMove(v, true);
    }
    const m = v.move;
    const f = m.to;
    const j = m.out[v.lane];
    if (!(j >= 0 && j < f.lanes.length)) {
      if (!mayEnter.warned) {
        mayEnter.warned = true;
        console.warn('[traffic] lane leads nowhere', { lane: v.lane, lanes: e.lanes.length, out: m.out.slice(), moves: e.moves.length, x: Math.round(v.x), z: Math.round(v.z) });
      }
      return false;
    }
    // A bend in the street (a shape node: one way in, one way on, nothing crossing): no junction to keep clear, so v
    // follows whoever is ahead round it (accelerate looks onto the next piece) instead of waiting at the bend until the
    // piece beyond could hold its whole queue (which let a queue move up one short piece at a time)
    if (n.shape && n.in.length === 1 && n.out.length === 1) {
      v.out = j;
      v.yielding = false;
      return true;
    }
    if (!v.isPolice && (phase === 'red' || (phase === 'amber' && stoppable))) return false;
    if (boxBusy(n, e.axisIndex)) return false; // crossing traffic inside
    const lead = ahead(e.occ[v.lane], v.s, v);
    if (lead && lead.v.yielding) return false; // the vehicle ahead waits inside to turn: wait behind the line
    if (v.bus && besideTail(v)) return false; // its tail would swing out over that bus as it starts to turn
    // At a signal, the first in line to turn pulls into the intersection to wait there for the people crossing the
    // road it turns into (they walk on the same green): short of their crosswalk or, turning left across oncoming
    // traffic, short of the oncoming lanes until there is a gap. The light changing stops both for it at the latest.
    const c = connector(e, v.lane, f, j);
    // a streetcar where its way through goes (waiting at the line of the road it turns past, crossing, or standing just
    // beyond): wait at the line for it, not inside, in front of it (st-wfq)
    if (sweepGap(v, e, v.lane, c, f, j, Math.max(v.s - e.len, -v.half), c.len + v.half).gap < Infinity) {
      v.streetcarInWay = true;
      return false;
    }
    const first = n.signal && (!v.isPolice || phase === 'green') && m.turn !== 'S' && !lead;
    const across = m.turn === 'L' && !!e.opposite;
    const wait = first ? (across ? yieldPoint(v, c, e) : c.len - 3 - v.half) : -1; // < 0: no room inside to wait
    if (m.turn === 'L' ? across && wait < 0 && yieldOncoming(e.opposite, v.wait > 8, v) : e.opposite && e.opposite.lefts > 0) return false;
    if ((n.signal ? v.isPolice && phase !== 'green' : e.axisIndex !== 0) && yieldToCrossTraffic(v, n)) return false;
    // nobody on the crosswalks while it passes over them, on the way in and on the way out, and a free place to
    // clear the intersection to, taking turns with lanes merging into it
    if (pedestrianOn(n, e.inSide, laneCoord(e, v.lane), 0, timeTo(v, d + 2.5 + 2 * v.half))) return false;
    if (wait < 0 && pedestrianOn(n, f.outSide, laneCoord(f, j), timeTo(v, d + c.len - 3), timeTo(v, d + c.len + 2 * v.half))) return false;
    const vs = v.s - e.len - c.len; // where on f it would be now
    if (!room(f, j, v) || alongside(f, j, v, vs, m.turn !== 'S') || mergingAhead(v, f, j)) return false;
    // (a midblock crossing just past the junction it would have to stop at: wait at the line, out of the junction)
    if (f.stops && f.stops[0].s < 2 * v.half + 4 && crossingHolds(f.stops[0].c)) return false;
    v.out = j;
    v.yielding = wait >= 0;
    v.yieldAt = wait;
    if (!stoppable) {
      v.commit = n;
      claim(v); // at once, so vehicles and pedestrians deciding later this frame know
    }
    return true;
  }

  // (tools/traffic-measure.js: why a vehicle standing at its line doesn't go, the first of mayEnter's reasons; no side
  // effects)
  function whyWaiting(v) {
    if (!v.edge || v.conn) return v.conn ? (v.yielding ? 'inside-turning' : 'inside') : 'unplaced';
    const e = v.edge, n = e.to, m = v.move;
    if (!m) return 'no-move';
    const og = obstacleGap(v);
    if (og.gap < 8) return 'streetcar-ahead';
    if (v.gap < 6) return 'follow';
    if (e.len - v.s - v.half > 12) return 'midblock';
    const phase = n.signal ? phaseOf(e) : 'green';
    const f = m.to, j = m.out[v.lane];
    if (j < 0) return 'wrong-lane';
    if (phase !== 'green') return 'light-' + phase;
    if (boxBusy(n, e.axisIndex)) return 'box-busy';
    const lead = ahead(e.occ[v.lane], v.s, v);
    if (lead && lead.v.yielding) return 'lead-yielding';
    const c = connector(e, v.lane, f, j);
    if (sweepGap(v, e, v.lane, c, f, j, Math.max(v.s - e.len, -v.half), c.len + v.half).gap < Infinity) return 'streetcar-in-way';
    const first = n.signal && m.turn !== 'S' && !lead;
    const across = m.turn === 'L' && !!e.opposite;
    const wait = first ? (across ? yieldPoint(v, c, e) : c.len - 3 - v.half) : -1;
    if (m.turn === 'L' ? across && wait < 0 && yieldOncoming(e.opposite, v.wait > 8, v) : e.opposite && e.opposite.lefts > 0) return m.turn === 'L' ? 'left-oncoming' : 'oncoming-left';
    if (!n.signal && e.axisIndex !== 0 && yieldToCrossTraffic(v, n)) return 'give-way';
    const d = e.len - v.s - v.half;
    if (pedestrianOn(n, e.inSide, laneCoord(e, v.lane), 0, timeTo(v, d + 2.5 + 2 * v.half))) return 'peds-in';
    if (wait < 0 && pedestrianOn(n, f.outSide, laneCoord(f, j), timeTo(v, d + c.len - 3), timeTo(v, d + c.len + 2 * v.half))) return 'peds-out';
    if (!room(f, j, v)) {
      // (beyond: a short link inside the same junction, a link whose own queue reaches back, or one blocked at its end)
      const g = f.occ[j][0];
      const why = f.len < 30 && f.to.signal && f.to.sigJ === n.sigJ ? 'short-inside' : f.len < 30 ? 'short' : 'long';
      return `no-room-${why}${g && g.v.speed < 0.5 ? '' : '-moving'}`;
    }
    if (alongside(f, j, v, v.s - e.len - c.len, m.turn !== 'S')) return 'alongside';
    if (mergingAhead(v, f, j)) return 'merging';
    if (f.stops && f.stops[0].s < 2 * v.half + 4 && crossingHolds(f.stops[0].c)) return 'crossing-beyond';
    return 'none';
  }

  const RW = () => window.CITY.roadworks;
  // someone other than `self` occupying [a, b] along an edge (the shared lane of a one-lane closure)
  function stretchBusy(edge, a, b, self) {
    if (!edge || !edge.occ) return false;
    for (const lane of edge.occ) {
      if (!lane) continue;
      for (const o of lane) {
        if (!o || !o.v || o.v === self) continue;
        const half = o.v.half || 2;
        if (o.s + half > a - 2 && o.s - half < b + 2) return true;
      }
    }
    return false;
  }

  // Overtake into an adjacent lane when it is clearly quicker (MOBIL), or work towards a lane the planned turn
  // can be made from; either only if neither v nor its new follower has to brake hard for it. Not while still
  // pulling out of an intersection or dodging the player, nor in the last 12 m before the next.
  function changeLanes(v) {
    const e = v.edge;
    if (v.conn || v.commit || v.dodge || v.panicUntil || Math.abs(v.dl) > 0.5) return;
    // Road works (roadworks-layout.js): out of a closed kerb lane before the taper, into the open lane as soon as there is a
    // gap (the traffic there makes one: a driver at the taper waits and is let in), at any distance from the junction, and
    // from the first metre of the edge (a zone can start at its mouth: a driver stopped short of the taper must be able to go)
    if (e.laneZones) {
      const z = RW().closedZoneAhead(e, v.lane, v.s + v.half);
      const dec = z && RW().laneDecision(z, v.lane, v.s + v.half, v.wait);
      if (dec && dec.merge >= 0) {
        if (laneSafe(v, dec.merge, dec.bSafe, dec.minGap, true)) {
          v.dl += e.lanes[v.lane] - e.lanes[dec.merge];
          v.lane = dec.merge;
          v.trail = null;
        }
        return;
      }
    }
    // ...and a zone that starts at the mouth of the edge it is about to turn into: out of the lane that leads into a closed one, on
    // this edge, with all its length to do it in (rather than at the barrels, from the junction)
    const next = v.move && v.move.to;
    if (next && next.laneZones && v.s > 2) {
      const out = v.move.out[v.lane];
      const zn = out >= 0 ? RW().closedZoneAhead(next, out, 0, 22) : null;
      const d = e.len - v.s - v.half;
      if (zn && zn.open.length && d < RW().MERGE_LEAD) {
        let best = -1;
        for (let t = 0; t < e.lanes.length; t++) {
          const o = v.move.out[t];
          if (o >= 0 && !zn.closed[o] && (best < 0 || Math.abs(t - v.lane) < Math.abs(best - v.lane))) best = t;
        }
        const step = best >= 0 ? v.lane + Math.sign(best - v.lane) : -1;
        if (step >= 0 && step !== v.lane && v.move.out[step] >= 0 && !(e.laneZones && RW().closedZoneAhead(e, step, v.s + v.half)) && laneSafe(v, step, d > 25 ? -2.5 : d > 10 ? -4 : -6, 1.5, true)) {
          v.dl += e.lanes[v.lane] - e.lanes[step];
          v.lane = step;
          v.trail = null;
          return;
        }
      }
    }
    if (v.s < v.half) return;
    // A stopped driver may clear the shared tram lane before the stop line, using a legal straight-through lane.
    if (e.len - v.s - v.half < 12 && !(e.tram && v.wait > 4 && v.move.turn === 'S')) return;
    let target = -1;
    const curb = v.route && !v.route.off ? stopLane(v) : -1;
    if (v.move.out[v.lane] < 0) {
      const t = v.lane + Math.sign(nearestLane(v.move, v.lane) - v.lane);
      if (laneSafe(v, t, -4)) target = t;
    } else if (curb >= 0) {
      const t = v.lane + Math.sign(curb - v.lane);
      if (curb !== v.lane && v.move.out[t] >= 0 && laneSafe(v, t, -3)) target = t;
    } else if (v.speed > 2 || (e.tram && v.wait > 4)) {
      let best = laneAcc(v, v.lane) + 0.6;
      for (let t = v.lane - 1; t <= v.lane + 1; t += 2) {
        if (t < 0 || t >= e.lanes.length || v.move.out[t] < 0 || !laneSafe(v, t, -3)) continue;
        const acc = laneAcc(v, t);
        if (acc > best) {
          best = acc;
          target = t;
        }
      }
    }
    if (target < 0) return;
    v.dl += e.lanes[v.lane] - e.lanes[target]; // same spot, now measured from the new lane's centre
    v.lane = target;
    v.trail = null;
  }

  // Can v move into lane t leaving itself and its new follower at least bSafe (negative) acceleration?
  function laneSafe(v, t, bSafe, minGap = 1.5, forced = false) {
    // (never into a lane the road works close ahead, unless it is on the way out of a closed one)
    if (!forced && v.edge.laneZones && RW().closedZoneAhead(v.edge, t, v.s + v.half)) return false;
    let lead = null;
    let back = null;
    for (const o of v.edge.occ[t]) {
      if (o.v === v) continue;
      if (o.s > v.s) {
        lead = o;
        break;
      }
      back = o;
    }
    if (lead) {
      const gap = lead.s - lead.v.half - v.s - v.half;
      if (gap < minGap || freeAcc(v) + brake(v, gap, lead.v.speed) < bSafe) return false;
    }
    if (back) {
      const f = back.v;
      const gap = v.s - v.half - back.s - f.half;
      if (gap < minGap || freeAcc(f) + brake(f, gap, v.speed) < bSafe) return false;
    }
    const off = v.edge.lanes[t] - v.edge.lanes[v.lane] - v.dl;
    const og = obstacleGap(v, off);
    if (og.gap < 1.5 || (og.gap < LOOKAHEAD && freeAcc(v) + brake(v, og.gap, og.speed) < bSafe)) return false;
    const reach = v.half + player.halfL + 6;
    return !(Math.abs(v.pRight - off) < v.halfWidth + player.halfW + 0.4 && v.pAhead > -reach && v.pAhead < reach);
  }

  // Acceleration v would have in lane t behind the vehicle (or player) ahead there
  function laneAcc(v, t) {
    const o = ahead(v.edge.occ[t], v.s, v);
    let worst = o ? brake(v, o.s - o.v.half - v.s - v.half, o.v.speed) : 0;
    const pg = playerGap(v, v.edge.lanes[t] - v.edge.lanes[v.lane] - v.dl);
    if (pg < LOOKAHEAD) worst = Math.min(worst, brake(v, pg, v.pSpeed));
    const og = obstacleGap(v, v.edge.lanes[t] - v.edge.lanes[v.lane] - v.dl);
    if (og.gap < LOOKAHEAD) worst = Math.min(worst, brake(v, og.gap, og.speed));
    return freeAcc(v) + worst;
  }

  // Fastest v can take curve c at without exceeding the sideways acceleration its driver accepts
  const bendSpeed = (v, c) => Math.sqrt(v.driver.aLat / Math.max(c.curv, 1e-3));

  // The midblock crossings (network.midCrossings, e.stops): braking for a crossing `d` metres ahead (front bumper to its
  // line 1.2 m before it): a midblock signal's red (or amber with room to stop), people still on it, or a crossover
  // anyone waits at or walks on (once v could stop for them: too close, it goes on, and they wait for it)
  const STOP_BACK = 1.2;
  function stopForCrossing(v, c, d) {
    if (d < -0.3) return 0;
    if (c.kind === 'signal') {
      const ph = SIGNALS.state(SIGNALS.crossingIndex(c.i), 0, clock);
      if (ph === 'green' && !c.on) return 0;
      if (!v.isPolice && (ph === 'red' || canStopBefore(v, d))) return stopAt(v, d);
      return c.on && canStopBefore(v, d) ? stopAt(v, d) : 0;
    }
    if (!c.active) return 0;
    return canStopBefore(v, d) || v.speed < 2 ? stopAt(v, d) : 0;
  }
  const crossingHolds = (c) => (c.kind === 'signal' ? SIGNALS.state(SIGNALS.crossingIndex(c.i), 0, clock) !== 'green' || c.on : c.active);
  // the first crossing ahead on v's edge (or, near its end, on the edge it turns into) that it has to stop for
  function crossingsAhead(v) {
    const e = v.edge;
    let worst = 0;
    if (!v.conn && e.stops) {
      for (const st of e.stops) {
        const d = st.s - STOP_BACK - v.s - v.half;
        if (d < -0.3) continue;
        if (d > LOOKAHEAD) break;
        worst = Math.min(worst, stopForCrossing(v, st.c, d));
        if (worst < 0) return worst;
      }
    }
    const f = v.move && v.move.to;
    if (!f || !f.stops) return worst;
    // (its way onto f: the rest of e and the curve through the junction)
    const j = v.conn ? v.out : v.move.out[v.lane];
    if (j < 0) return worst;
    const before = v.conn ? v.conn.len - v.cs : e.len - v.s + connector(e, v.lane, f, j).len;
    for (const st of f.stops) {
      const d = before + st.s - STOP_BACK - v.half;
      if (d > LOOKAHEAD) break;
      worst = Math.min(worst, stopForCrossing(v, st.c, d));
      if (worst < 0) break;
    }
    return worst;
  }

  // IDM acceleration for vehicles ahead in the lane (and, through the intersection, in the lane it leads to),
  // the stop line while v may not go, a red beyond, the player, and slowing down for turns and give-way lines
  function accelerate(v) {
    const e = v.edge;
    let worst = 0;
    let cap = Infinity;
    v.gap = Infinity;
    if (!v.conn) {
      worst = follow(v, e.occ[v.lane], v.s);
      const side = straddle(v);
      if (side) worst = Math.min(worst, follow(v, e.occ[v.lane + side], v.s));
      const d = e.len - v.s - v.half;
      if (d < LOOKAHEAD) {
        const go = mayEnter(v, d);
        const f = v.move.to;
        const j = v.move.out[v.lane];
        const c = j < 0 ? null : connector(e, v.lane, f, j);
        const vs = c ? v.s - e.len - c.len : 0; // position on f, measured from its start
        if (!go) {
          worst = Math.min(worst, stopAt(v, d));
          // a streetcar in its way through: not over the line, even braking harder than it likes (st-wfq)
          if (v.streetcarInWay && d < v.gap) {
            v.gap = Math.max(0, d);
            v.leaderSpeed = 0;
          }
        } else {
          worst = Math.min(worst, follow(v, f.occ[j], vs), signalAhead(v, f, f.len - vs - v.half));
          // (a short piece round a bend: and whoever is on the piece after it)
          if (f.len < 30 && f.to.shape && f.moves.length === 1 && f.moves[0].out[j] >= 0) {
            const m2 = f.moves[0], j2 = m2.out[j];
            worst = Math.min(worst, follow(v, m2.to.occ[j2], vs - f.len - connector(f, j, m2.to, j2).len));
          }
          // pulling in to wait inside: slow down for that spot already if it will have to wait there
          if (v.yielding && holdsOn(v, pedsOut(v, d + c.len - 3))) worst = Math.min(worst, stopAt(v, d + v.half + v.yieldAt, 0.5));
        }
        // easing off to fall in behind a vehicle from another lane merging ahead into the same lane (unless committed:
        // then the others wait for v)
        const o = c && !v.claimed && mergingAhead(v, f, j);
        if (o) worst = Math.min(worst, Math.max(-v.driver.b, brake(v, o.s - o.v.half - vs - v.half, o.v.speed)));
        let vt = c ? bendSpeed(v, c) : Infinity;
        const cautious = e.to.signal ? v.isPolice && phaseOf(e) !== 'green' : e.axisIndex !== 0;
        if (cautious) vt = Math.min(vt, 5);
        cap = Math.sqrt(vt * vt + 5 * Math.max(0, d));
      }
    } else {
      const f = v.move.to;
      const vs = v.cs - v.conn.len;
      worst = Math.min(follow(v, f.occ[v.out], vs), follow(v, e.occ[v.lane], e.len + v.cs), signalAhead(v, f, f.len - vs - v.half));
      // someone crossing the way out: wait for them inside the intersection, short of the 2.5 m crosswalk
      const d = v.conn.len - 3 - v.cs - v.half;
      const peds = pedsOut(v, d);
      if (v.yielding && v.cs < v.yieldAt && holdsOn(v, peds)) {
        worst = Math.min(worst, stopAt(v, v.yieldAt - v.cs, 0.5)); // waiting inside to turn
      } else {
        if (v.yielding) cross(v);
        if (peds) worst = Math.min(worst, stopAt(v, d, 0.5));
      }
      cap = bendSpeed(v, v.conn);
    }
    if (v.edge.stops || (v.move && v.move.to && v.move.to.stops)) worst = Math.min(worst, crossingsAhead(v));
    if (!v.conn && v.edge.laneZones) {
      // road works: the zone's speed past them, and short of the taper in a closed lane that has not got out yet, a stop; and
      // where no lane is open, edging away from the barrels a little (v.hug, steer)
      const f = v.s + v.half;
      let hug = 0;
      for (const z of v.edge.laneZones) {
        cap = Math.min(cap, RW().zoneSpeedCap(z, f, v.s - v.half));
        if (z.hugs[v.lane] && f > z.a + 4 && v.s - v.half < z.b) hug = z.hugs[v.lane];
        const dec = RW().laneDecision(z, v.lane, f, v.wait);
        if (dec.stop < Infinity) worst = Math.min(worst, stopAt(v, dec.stop, 1));
      }
      v.hug = hug;
    } else if (v.hug && !(v.edge.worksAlts && v.edge.worksAlts.length)) v.hug = 0;
    // one open lane shared by both directions: stop for the officer or the portable signal, and the closed direction
    // shifts into that lane (v.hug) while it is their turn. A vehicle already in the stretch is let out.
    if (!v.conn && v.edge.worksAlts && v.edge.worksAlts.length && RW().alternationDecision) {
      let hugAlt = 0, have = false;
      for (const w of v.edge.worksAlts) {
        const phase = RW().alternationPhase(w.len, clock, w.mode);
        const dec = RW().alternationDecision({
          role: w.role, s: v.s, half: v.half, a: w.a, b: w.b, go: phase.go,
          oncoming: !!(w.other && stretchBusy(w.other, w.otherA, w.otherB, v)), shift: w.shift
        });
        if (!dec) continue;
        have = true;
        if (dec.stop < Infinity) worst = Math.min(worst, stopAt(v, dec.stop, 1.2));
        cap = Math.min(cap, dec.cap);
        if (dec.hug) hugAlt = dec.hug;
      }
      if (have) v.hug = hugAlt;
    }
    worst = Math.min(worst, followPlayer(v));
    // --- Streetcars: keep behind them ---
    const og = obstacleGap(v);
    if (og.gap < LOOKAHEAD) {
      worst = Math.min(worst, brake(v, Math.max(0.1, og.gap), og.speed));
      if (og.gap < v.gap) {
        v.gap = og.gap;
        v.leaderSpeed = og.speed;
      }
    }
    // --- end streetcars ---
    if (v.route && !v.route.off) worst = Math.min(worst, busStopAhead(v)); // TTC bus stops (transit-buses.js)
    const acc = Math.min(freeAcc(v) + worst, (cap - v.speed) * 2);
    v.acc = clamp(acc, -9, v.driver.a);
    dodgeAcc(v);
  }

  // Braking for the player ahead in v's lane (a player alongside, not yet clear ahead, isn't one to follow), well back
  // from a person or a bicycle, with room to steer round them once the way is clear; not while steering round it, as
  // long as the way round stays clear (passPlayer)
  function followPlayer(v) {
    const pg = v.dodge === 2 ? Infinity : playerGap(v, 0);
    if (!(pg > 0 && pg < LOOKAHEAD)) return 0;
    if (pg < v.gap) {
      v.gap = pg;
      v.leaderSpeed = v.pSpeed;
    }
    return brake(v, pg, v.pSpeed, player.halfL < 1 ? Math.max(PLAYER_S0, v.driver.s0) : v.driver.s0);
  }

  // Dodging the player (react): going round it no faster than it means to; braking (as hard as it can, unless that
  // would stop it before it has swerved out of the way), or flooring it (unless it must brake for something ahead)
  function dodgeAcc(v) {
    if (v.dodge === 2) v.acc = Math.max(-9, Math.min(v.acc, (v.passSpeed - v.speed) * 2));
    if (clock < v.panicUntil) {
      if (v.panicAcc < 0) v.acc = Math.min(v.acc, v.dodge === 1 ? -v.driver.b : -v.driver.bMax);
      else if (v.acc > -v.driver.b && v.speed < 1.5 * v.v0) v.acc = Math.max(v.acc, 1.5 * v.driver.a);
    }
  }

  // =========================================================================
  // 5b. DODGING THE PLAYER (mrdoob's 17c0973, on Toronto's streets)
  // =========================================================================
  // As people do: late, and without second thoughts. A driver who sees the player about to hit it (within AVOID_NOTICE
  // seconds, both keeping on as they go) reacts only once that has lasted its reaction time, by when it is almost too
  // late. Then it commits to one manoeuvre: braking if the player would hit its front half (hard, unless it swerves
  // too: a car that stops can't get out of the way), flooring it if its rear half (braking would only make that
  // worse), and swerving through its front wheels (steer) if that takes it clear of the player and the way there is
  // clear (wayRound: on its own roadway or deck, not over a curb or a median, and nobody there or coming, from the
  // other traffic to the streetcars and the people on the road); away from the player first (behind a player crossing
  // its way, to the right if the player comes straight at it), else the other way. With no room either way it only
  // brakes. It keeps that up for AVOID_HOLD seconds at least, and for as long as the player is still about to hit it.
  // Short of that, a driver coming up behind the player standing or going slowly in its lane steers round it
  // (passPlayer).
  function react(v, dt) {
    let t = player.active && v.impactTime === 0 ? threatTime(v) : Infinity;
    // (steering round the player already, on a way that still clears it: no surprise)
    if (t < AVOID_NOTICE && v.dodge === 2 && !v.panicUntil && playerClear(v, v.evade - v.dl, 0.25, false) >= 0) t = Infinity;
    // (hit after all, or over)
    if (v.impactTime > 0 || (v.panicUntil && clock >= v.panicUntil)) v.panicUntil = v.panicAcc = v.alarm = 0;
    // (out of the way, it straightens up there before it steers back into its lane; or stopped there, it steers back
    // as it pulls away)
    if (v.dodge === 1 && !v.panicUntil && (v.impactTime > 0 || v.speed < 0.5 || (Math.abs(v.dl - v.evade) < 0.3 && Math.abs(v.nose) < 0.08))) {
      v.dodge = v.evade = 0;
    }
    if (v.panicUntil) {
      if (t < AVOID_NOTICE) v.panicUntil = Math.max(v.panicUntil, clock + 0.5);
      return;
    }
    if (t >= AVOID_NOTICE) {
      v.alarm = 0;
      passPlayer(v, dt);
      return;
    }
    v.alarm += dt;
    if (v.alarm < v.reaction) return;
    v.panicUntil = clock + AVOID_HOLD;
    v.panicAcc = threat.ahead < 0 ? 1 : -1;
    if (v.speed < 2 || v.conn) return; // (keeping to any way round the player it was already taking)
    // where the player will be across v's way a moment after it would hit: v swerves away from there
    const later = threat.aside + threat.across * 0.5;
    const side = Math.abs(later) < 0.3 ? 1 : -Math.sign(later);
    const shift = clearShift(v, side, true) || clearShift(v, -side, true);
    if (shift) {
      v.dodge = 1;
      v.evade = v.dl + shift;
    }
  }

  // Seconds until the player would hit v (with a little margin), both keeping on straight as they go; Infinity if not
  // within AVOID_NOTICE (or on another level). Where it would hit goes in `threat`: the player's position ahead of v
  // and to its right then, and its speed across v's heading.
  const threat = { ahead: 0, aside: 0, across: 0 };
  function threatTime(v) {
    const dx = player.x - v.x;
    const dz = player.z - v.z;
    if (Math.abs(dx) > 90 || Math.abs(dz) > 90 || Math.abs((v.y || 0) - player.y) > 2.5) return Infinity;
    const hx = Math.sin(v.yaw);
    const hz = Math.cos(v.yaw);
    const ahead = dx * hx + dz * hz;
    const aside = dz * hx - dx * hz;
    const along = player.vx * hx + player.vz * hz - v.speed;
    const across = player.vz * hx - player.vx * hz;
    // the player's half extents along and across v's heading, as it is turned
    const c = Math.abs(player.fx * hx + player.fz * hz);
    const s = Math.abs(player.fz * hx - player.fx * hz);
    const reachAhead = v.half + player.halfL * c + player.halfW * s + 0.3;
    const reachAside = v.halfWidth + player.halfL * s + player.halfW * c + 0.3;
    let enter = 0;
    let exit = AVOID_NOTICE;
    for (let k = 0; k < 2; k++) {
      const p = k ? aside : ahead;
      const m = k ? across : along;
      const r = k ? reachAside : reachAhead;
      if (Math.abs(m) < 1e-6) {
        if (Math.abs(p) >= r) return Infinity;
        continue;
      }
      const t0 = (-r - p) / m;
      const t1 = (r - p) / m;
      enter = Math.max(enter, Math.min(t0, t1));
      exit = Math.min(exit, Math.max(t0, t1));
    }
    if (enter >= exit) return Infinity;
    threat.ahead = ahead + along * enter;
    threat.aside = aside + across * enter;
    threat.across = across;
    return enter;
  }

  // Steering round the player standing, walking or riding slowly in v's lane, or stopped there in a car, as a driver
  // passes a cyclist or someone in the road: planned from up to PASS_LOOK m back, when the player is not about to hit
  // it. It goes as far over as it needs to leave PASS_MARGIN, on the left if it can (to the right of a player on the
  // left of its lane, staying in its lane if that is enough), at no more than PASS_SPEED (or a little faster than a
  // cyclist rides), and only if the whole pass is
  // clear (wayRound) and done before the end of the street. It looks again every quarter second: if the way round is
  // no longer clear before it is alongside, it pulls back in and waits behind (PLAYER_S0 back from a person or a
  // bicycle, room to steer round them later); once past, it steers back into its lane.
  function passPlayer(v, dt) {
    if (v.dodge === 1 || (v.passCheck -= dt) > 0) return;
    v.passCheck = 0.25;
    const reachAlong = v.half + player.halfL;
    if (v.dodge === 2) {
      // past it, or it has gone (off the road, out of v's way, or fast enough to follow): back into the lane
      if (!player.active || v.pAhead === Infinity || v.pAhead < -reachAlong - 1 || v.conn || !slowInLane(v, true)) {
        v.dodge = v.evade = 0;
        return;
      }
      if (v.pAhead < reachAlong + 0.5) return; // alongside: on past it
      const keep = v.evade - v.dl;
      const ok = playerClear(v, keep, PASS_MARGIN - 0.2, false) >= 0 && wayRound(v, keep, false);
      if (ok) return;
      const shift = clearShift(v, Math.sign(keep) || 1, false);
      if (shift) v.evade = v.dl + shift;
      else v.dodge = v.evade = 0; // the way round has closed: back behind it
      return;
    }
    if (!player.active || v.conn || v.pAhead === Infinity || !slowInLane(v, false)) return;
    const gap = v.pAhead - reachAlong;
    if (gap < 1 || gap > PASS_LOOK) return;
    // done before the end of the street (not into a junction alongside the player)
    if (v.edge.len - v.s < v.pAhead + reachAlong + 6) return;
    // (by a cyclist, a little faster than they ride)
    v.passSpeed = Math.min(v.v0, Math.max(Math.min(PASS_SPEED, Math.max(2.5, gap / 2)), v.pSpeed + 3));
    const side = laneSide(v) - v.dl < -0.3 ? 1 : -1;
    const shift = clearShift(v, side, false) || clearShift(v, -side, false);
    if (shift) {
      v.dodge = 2;
      v.evade = v.dl + shift;
    }
  }
  // Is the player in v's lane ahead (too close to its lane centre to pass without steering round) and slow: standing,
  // walking or cycling well below v's pace, or stopped in a car; not crossing its way (that is for react).
  // (`passing`: with a little more leeway, not to give up half way)
  function slowInLane(v, passing) {
    const across = Math.abs(player.vz * Math.sin(v.yaw) - player.vx * Math.cos(v.yaw));
    if (across > (passing ? 1.5 : 1) || v.pSpeed > (player.halfL < 1 ? Math.max(0, v.v0 - 3) : 1)) return false;
    return Math.abs(laneSide(v)) < v.halfWidth + player.halfW + PASS_MARGIN + (passing ? 1 : 0);
  }
  // How far right of v's lane centre the player is (across the lane, whichever way v heads)
  const laneSide = (v) => (player.z - v.z) * v.tx - (player.x - v.x) * v.tz + v.dl;

  // The least shift (m right of where v is, signed by `side`) that takes v clear of the player as it goes, as its
  // driver steers (playerClear), going no further than SWERVE_MAX off its lane centre; 0 if none, or if the way there
  // isn't clear (wayRound)
  function clearShift(v, side, panic) {
    const room = side > 0 ? SWERVE_MAX - v.dl : SWERVE_MAX + v.dl;
    const margin = panic ? 0.25 : PASS_MARGIN;
    for (let k = 1; k <= 12; k++) {
      const shift = Math.min(0.3 * k, room);
      if (shift <= 0.05) return 0;
      if (playerClear(v, side * shift, margin, panic) >= 0) return wayRound(v, side * shift, panic) ? side * shift : 0;
      if (shift >= room) return 0;
    }
    return 0;
  }

  // v steering `shift` m over (right; left if negative) from where it is, as steer would (on a straight road), and
  // braking (panic: -b) or keeping to its passing speed, against the player keeping on as it goes: the time by which v
  // is past the player, or stopped short of it, without coming within `margin` of it; -1 if it would
  const DODGE_DT = 0.05;
  const predicted = { x: 0, z: 0, tx: 0, tz: 1 };
  const playerBox = { x: 0, z: 0, halfL: 0, halfW: 0 };
  function playerClear(v, shift, margin, panic) {
    const d = v.driver;
    const wheelbase = 2 * v.axle;
    const hx = v.tx, hz = v.tz; // (the lane's way, which it steers along)
    let along = 0, y = 0, nose = v.nose, delta = v.delta, speed = v.speed;
    const acc = panic ? (v.panicAcc < 0 ? -d.b : 0) : 0;
    playerBox.halfL = player.halfL;
    playerBox.halfW = player.halfW;
    const reach = v.half + player.halfL + player.halfW + 1;
    const end = panic ? AVOID_NOTICE + 1 : 12;
    for (let t = 0; t <= end; t += DODGE_DT) {
      const px = player.x + player.vx * t, pz = player.z + player.vz * t;
      const rel = (px - v.x) * hx + (pz - v.z) * hz - along;
      if (rel < -reach || (speed === 0 && t > 0 && rel > 0)) return t; // past it, or stopped short of it
      predicted.x = v.x + hx * along - hz * y;
      predicted.z = v.z + hz * along + hx * y;
      const heading = Math.atan2(hx, hz) - nose;
      predicted.tx = Math.sin(heading);
      predicted.tz = Math.cos(heading);
      playerBox.x = px;
      playerBox.z = pz;
      if (moverSeparation(predicted, v.half, v.halfWidth, playerBox, player.fx, player.fz) < margin) return -1;
      // on, as steer drives it (no bend ahead)
      if (panic) speed = Math.max(0, speed + acc * DODGE_DT);
      else speed = speed < v.passSpeed ? Math.min(v.passSpeed, speed + d.a * DODGE_DT) : Math.max(v.passSpeed, speed - d.b * DODGE_DT);
      const want = nose + approach(v.bus, speed, y - shift, panic ? 1 : 2);
      delta = wheelTowards(d, wheelbase, speed, delta, want, panic, DODGE_DT);
      const slide = d.grip / Math.max(speed, 0.1);
      nose -= clamp((speed * Math.tan(delta)) / wheelbase, -slide, slide) * DODGE_DT;
      along += speed * Math.cos(nose) * DODGE_DT;
      y += speed * Math.sin(nose) * DODGE_DT;
    }
    return panic ? end : -1;
  }

  // Is the way clear for v to swerve or steer `shift` m over from where it is (right; left if negative), and keep on
  // there for a while (panic: AVOID_HOLD, and until it is back in its lane; passing: as long as the pass takes)? On its
  // roadway: over no curb, island, median or parked car (road-network.js isRoadClear, parked-cars.js parkedAt) along the way it goes, nor, on a deck or a
  // ramp, off its own lanes; across the centre line of a two-way street only where it is not divided. And nobody there
  // or coming, keeping on as they go, all the while v could be anywhere from where it is now to where it steers, a
  // little faster or slower than it means to: no other vehicle (bar those behind it in its lane, who follow it), no
  // streetcar or train (with a wider margin and longer: they can't stop short or steer round, and v mustn't stand on
  // their tracks in front of them) and no one on foot.
  const wayPoint = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
  const sweptBox = { x: 0, z: 0, tx: 0, tz: 1 };
  const otherBox = { x: 0, z: 0, halfL: 0, halfW: 0 };
  function wayRound(v, shift, panic) {
    const e = v.edge;
    if (!e || v.conn) return false;
    const side = Math.sign(shift);
    const target = v.dl + shift; // off its lane centre
    const offset = e.lanes[v.lane] + target; // off the road's centre line
    const deck = (v.y || 0) > 1 || (e.h0 || 0) > 1 || (e.h1 || 0) > 1;
    if (deck && (offset < e.lanes[0] - 0.6 || offset > e.lanes[e.lanes.length - 1] + 0.6)) return false;
    if (e.divided && offset - v.halfWidth < -0.2) return false;
    // how long, and how far it may go meanwhile (from braking at its driver's limit to a little over its pace)
    const tPass = panic ? 0 : playerClear(v, shift, PASS_MARGIN - 0.2, false);
    const horizon = panic ? AVOID_HOLD + 2 : Math.min(12, tPass + 1); // (panic: there, and back into its lane)
    const pace = panic ? v.speed : Math.max(v.speed, v.passSpeed);
    const reach = pace * horizon + 0.5 * v.driver.a * horizon * horizon * 0.25 + v.half;
    if (!deck) {
      const c = v.conn ? v.cs : v.s;
      const lateral = target + side * (v.halfWidth + 0.1);
      for (let a = 0; a <= reach; a += 2) {
        pathPoint(v, c + a, wayPoint);
        const x = wayPoint.x - wayPoint.dz * lateral, z = wayPoint.z + wayPoint.dx * lateral;
        if (!network.isRoadClear(x, z, 0.2)) return false;
        if (network.parkedAt && network.parkedAt(x, z, 0.3)) return false; // (a parked car: parked-cars.js)
      }
    }
    const y = v.y || 0;
    const hx = v.tx, hz = v.tz;
    const bMax = v.driver.bMax;
    const span = (t) => {
      const lo = v.speed > bMax * t ? v.speed * t - 0.5 * bMax * t * t : (v.speed * v.speed) / (2 * bMax);
      const hi = Math.max(pace * t, v.speed * t + 0.25 * v.driver.a * t * t);
      const mid = (lo + hi) / 2;
      sweptBox.x = v.x + hx * mid - hz * (shift / 2);
      sweptBox.z = v.z + hz * mid + hx * (shift / 2);
      sweptBox.tx = hx;
      sweptBox.tz = hz;
      return (hi - lo) / 2;
    };
    const near = (x, z, r) => Math.abs(x - v.x) < r && Math.abs(z - v.z) < r;
    const clearOf = (ox, oz, oyaw, speed, halfL, halfW, margin, until) => {
      const fx = Math.sin(oyaw), fz = Math.cos(oyaw);
      otherBox.halfL = halfL;
      otherBox.halfW = halfW;
      for (let t = 0; t <= until + 1e-6; t += 0.25) {
        const grow = span(t);
        otherBox.x = ox + fx * speed * t;
        otherBox.z = oz + fz * speed * t;
        if (moverSeparation(sweptBox, v.half + grow, v.halfWidth + Math.abs(shift) / 2, otherBox, fx, fz) < margin) return false;
      }
      return true;
    };
    const range = reach + 15 * horizon + 20;
    for (const o of vehicles) {
      if (o === v || !o.edge || !near(o.x, o.z, range) || Math.abs((o.y || 0) - y) > 2.5) continue;
      if (o.edge === e && o.lane === v.lane && !o.conn && o.s < v.s) continue; // following it
      if (!clearOf(o.x, o.z, o.yaw + o.yawOffset, o.speed, o.half, o.halfWidth, 0.35, horizon)) return false;
    }
    for (const o of movers) {
      if (!near(o.x, o.z, range + 25) || Math.abs((o.y || 0) - y) > 2.5) continue;
      if (!clearOf(o.x, o.z, o.yaw, o.speed, o.halfL, o.halfW, 0.9, horizon + 1.5)) return false;
    }
    if (y < 2.5) {
      for (const p of peds) {
        if (!p.placed || !near(p.x, p.z, range)) continue;
        const k = p.knock;
        const vx = k ? k.vx || 0 : p.ux * p.dir * p.v;
        const vz = k ? k.vz || 0 : p.uz * p.dir * p.v;
        const speed = Math.hypot(vx, vz);
        if (!clearOf(p.x, p.z, speed > 0.01 ? Math.atan2(vx, vz) : 0, speed, 0.35, 0.35, 0.5, horizon)) return false;
      }
    }
    return true;
  }

  // Front bumper at the stop line: cross if allowed, or if going too fast to stop; otherwise wait there
  function enter(v) {
    const e = v.edge;
    if (!mayEnter(v, 0)) {
      const j = v.move.out[v.lane];
      if (v.speed < 4 || j < 0) {
        v.s = e.len - v.half;
        v.speed = 0;
        return;
      }
      v.out = j;
      v.yielding = false;
    }
    v.cs = v.s - e.len;
    v.conn = connector(e, v.lane, v.move.to, v.out);
    claim(v); // at once, so vehicles deciding later this frame know
  }

  function leave(v) {
    v.s = v.cs - v.conn.len;
    v.edge = v.move.to;
    v.lane = v.out;
    v.trail = v.conn; // the rear axle is still on it
    v.conn = null;
    v.commit = null;
    v.move = chooseMove(v, false);
  }

  function drive(v, dt) {
    v.laneTimer -= dt;
    if (v.laneTimer <= 0) {
      v.laneTimer = 0.4 + Math.random() * 0.3;
      changeLanes(v);
    }
    accelerate(v);
    // Give the driver a moment to recover after an impact before accelerating again.
    v.impactTime = Math.max(0, v.impactTime - dt);
    if (v.impactTime > 0) v.acc = Math.min(0, v.acc);
    const speed = v.speed;
    v.speed = Math.max(0, v.speed + v.acc * dt);
    let ds = v.speed * Math.cos(v.nose) * dt; // (along its path, heading off it as it may be)
    if (v.impactTime === 0 && ds > v.gap - 0.3) {
      // never into the vehicle ahead
      ds = Math.max(0, v.gap - 0.3);
      v.speed = Math.min(v.speed, v.leaderSpeed);
    }
    v.acc = Math.max(-9, (v.speed - speed) / dt); // as driven, for the body to pitch with: none standing still
    v.wait = v.speed < 0.5 ? v.wait + dt : 0;
    if (!v.conn) {
      v.s += ds;
      if (v.s + v.half >= v.edge.len) enter(v);
    } else {
      v.cs += ds;
      if (v.cs >= v.conn.len) leave(v);
    }
    steer(v, dt);
  }

  // The driver at the wheel (mrdoob's 17c0973). It steers for the bend in its path a moment ahead (on through the
  // intersection ahead the way it plans to cross it), to head along its path, and back onto it: onto its lane centre
  // after lane changes and knocks, or right of it by however far it swerves out of the player's way or steers round it
  // (evade; Stanley steering). It turns the front wheels no faster than a person does and no further than it is
  // comfortable with (or, in a panic, than the tyres grip). The car turns only as fast as its front wheels turn it, the
  // tyres sliding at their grip; a knock's spin turns it too, the tyres scrubbing that off. Heading off its path, it
  // drifts across it. (Toronto: the body stays between its axles on the path, at the deck's height and grade, locate;
  // and a driver stopped half way into a lane change still edges over, as before, so a queue on a streetcar's lane can
  // clear into the next.)
  const bendA = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
  const bendB = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
  function steer(v, dt) {
    const panic = v.dodge === 1;
    const wheelbase = 2 * v.axle;
    const c = v.conn ? v.cs : v.s;
    // the bend a moment ahead, as the wheel takes a while to turn: its curvature (to the left) over 2 m
    const ahead = v.axle + 0.5 * v.speed;
    previewPoint(v, c + ahead, bendA);
    previewPoint(v, c + ahead + 2, bendB);
    let bend = Math.atan2(bendB.dx, bendB.dz) - Math.atan2(bendA.dx, bendA.dz);
    bend -= Math.round(bend / (Math.PI * 2)) * Math.PI * 2;
    // ...plus how far right of its path it heads, and how far right of where it should be it is (nose and dl - evade)
    const off = v.dl - (v.dodge ? v.evade : v.hug || 0);
    const want = Math.atan((wheelbase * bend) / 2) + v.nose + approach(v.bus, v.speed, off, v.dodge);
    v.delta = wheelTowards(v.driver, wheelbase, v.speed, v.delta, want, panic, dt);
    const slide = v.driver.grip / Math.max(v.speed, 0.1);
    v.yawRate = clamp((v.speed * Math.tan(v.delta)) / wheelbase, -slide, slide);
    v.yaw += (v.yawRate + v.yawVel) * dt;
    v.yaw -= Math.round(v.yaw / (Math.PI * 2)) * Math.PI * 2;
    v.yawVel *= Math.exp(-4 * dt);
    if (Math.abs(v.yawVel) < 1e-3) v.yawVel = 0;
    // across its path, heading off it (nose: how far right of its path it heads)
    let nose = Math.atan2(v.tx, v.tz) - v.yaw;
    nose -= Math.round(nose / (Math.PI * 2)) * Math.PI * 2;
    v.dlv = v.speed * Math.sin(nose);
    // (edging over at a standstill: not into the player beside it)
    const beside = Math.abs(v.pAhead) < v.half + 3 && Math.abs(v.pRight) < 3.5;
    if (!v.dodge && v.speed < 1.5 && !beside) v.dlv += clamp(-0.42 * (v.dl - (v.hug || 0)), -0.3, 0.3) * (1 - v.speed / 1.5);
    v.dl += v.dlv * dt;
  }

  // The heading right of its path a driver steers for to close `off` m (right of where it should be): Stanley's
  // cross-track term, though no steeper than drifts it across at the pace a driver changes lanes (Toronto's, from
  // 0.3 m/s at a crawl to 1.7 m/s; buses less), so a car pulling away mid lane change doesn't swing on past its lane;
  // pulling out round the player (dodge 2), up to twice as steep at a crawl; in a panic (dodge 1), up to 4.5 m/s
  // across (the wheels and tyres permitting)
  function approach(bus, speed, off, dodge) {
    const angle = Math.atan(((dodge === 1 ? 3 : 1.2) * off) / (1 + speed));
    const pace = dodge === 1 ? Math.min(4.5, 1.5 + 0.35 * speed)
      : dodge === 2 ? Math.min(2, 0.6 + 0.3 * speed) : Math.min(1.7, 0.3 + (bus ? 0.1 : 0.22) * speed);
    // (and at a crawl no more than 25-30° off its way: it pulls away straightening up)
    const most = Math.min(Math.asin(Math.min(1, pace / Math.max(speed, 1e-3))), dodge === 1 ? 0.45 : dodge === 2 ? 0.5 : 1);
    return clamp(angle, -most, most);
  }

  // The front wheels' angle a moment on: turned towards `want` no faster than the driver turns them, and no further
  // than it is comfortable with (in a panic, than the tyres grip)
  function wheelTowards(driver, wheelbase, speed, delta, want, panic, dt) {
    const lateral = panic ? driver.grip : 1.3 * driver.aLat; // the sideways acceleration it steers up to
    const most = Math.min(driver.lock, Math.atan((lateral * wheelbase) / Math.max(speed * speed, 1e-3)));
    const rate = driver.steerRate * (panic ? 2.5 : clamp(8 / Math.max(speed, 1), 1, 3)) * dt;
    return delta + clamp(clamp(want, -most, most) - delta, -rate, rate);
  }

  // Point and direction c metres along v's path, as pathPoint, but on through the intersection ahead the way v plans
  // to cross it
  function previewPoint(v, c, out) {
    const e = v.edge;
    const j = v.conn || c <= e.len || !v.move ? -1 : v.move.out[v.lane];
    if (!(j >= 0)) return pathPoint(v, c, out);
    const k = connector(e, v.lane, v.move.to, j);
    if (c - e.len <= k.len) return curvePoint(k, c - e.len, out);
    return lanePoint(v.move.to, j, c - e.len - k.len, out);
  }

  // Point and direction at distance c along v's path: its lane, the curve through the intersection, and the
  // lane after it (or, just out of an intersection, the curve it came along)
  function lanePoint(e, i, s, out) {
    out.x = e.sx + e.dx * s + e.rx * e.lanes[i];
    out.z = e.sz + e.dz * s + e.rz * e.lanes[i];
    out.y = edgeY(e, s, out.x, out.z); // (the Don Valley pilot: the surface under the lane itself)
    out.dx = e.dx;
    out.dz = e.dz;
    return out;
  }
  function pathPoint(v, c, out) {
    const e = v.edge;
    if (v.conn) {
      if (c < 0) return lanePoint(e, v.lane, e.len + c, out);
      if (c > v.conn.len) return lanePoint(v.move.to, v.out, c - v.conn.len, out);
      return curvePoint(v.conn, c, out);
    }
    if (c < 0 && v.trail) return curvePoint(v.trail, v.trail.len + c, out);
    return lanePoint(e, v.lane, c, out);
  }

  // World position from where v's axles are along its path: between them, dl to the right of it; the path's direction
  // there (from axle to axle); and how far right of it v heads (nose: the heading is the driver's doing, see steer)
  const front = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
  const rear = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
  function locate(v) {
    const c = v.conn ? v.cs : v.s;
    pathPoint(v, c + v.axle, front);
    pathPoint(v, c - v.axle, rear);
    const l = Math.hypot(front.x - rear.x, front.z - rear.z) || 1;
    v.tx = (front.x - rear.x) / l;
    v.tz = (front.z - rear.z) / l;
    v.x = (front.x + rear.x) / 2 - v.tz * v.dl;
    v.z = (front.z + rear.z) / 2 + v.tx * v.dl;
    const nose = Math.atan2(v.tx, v.tz) - v.yaw;
    v.nose = nose - Math.round(nose / (Math.PI * 2)) * Math.PI * 2;
    // up on a flyover & its ramps: the road's height, and the body pitched to its grade
    v.y = (front.y + rear.y) / 2;
    v.grade = -Math.atan2(front.y - rear.y, l);
  }

  // Move v along and across its path by (dx, dz), as far as the road allows
  function shove(v, dx, dz) {
    const along = dx * v.tx + dz * v.tz;
    if (v.conn) v.cs = clamp(v.cs + along, -v.half, v.conn.len - 0.01);
    else v.s = clamp(v.s + along, 0, v.edge.len - v.half);
    // (no further than 2.5 m off its lane, though no knock moves it back from further out, steering round the player)
    v.dl = clamp(v.dl + dz * v.tx - dx * v.tz, Math.min(-2.5, v.dl), Math.max(2.5, v.dl));
    locate(v);
  }

  // Steering shown on the front wheels, turn signals, and body pitch & roll from acceleration & turning (the heading
  // itself is the driver's doing, see steer)
  function pose(v, dt) {
    v.steer = v.delta;

    const turn = v.move.turn;
    const off = v.dl - (v.dodge ? v.evade : v.hug || 0);
    if (v.dodge === 1) v.blink = 0; // no time to signal a swerve
    else if (Math.abs(off) > 0.3 && Math.abs(v.dlv) > 0.05) v.blink = off > 0 ? -1 : 1;
    else if (turn !== 'S' && (v.conn || v.edge.len - v.s < 35)) v.blink = turn === 'R' ? 1 : -1;
    else v.blink = 0;

    v.pitchVel += ((-0.008 * v.acc - v.pitch) * 68.0 - v.pitchVel * 10.8) * dt;
    v.pitch = clamp(v.pitch + v.pitchVel * dt, -0.22, 0.22);
    v.rollVel += ((0.01 * v.speed * v.yawRate - v.roll) * 68.0 - v.rollVel * 10.8) * dt;
    v.roll = clamp(v.roll + v.rollVel * dt, -0.26, 0.26);
  }

  // Knock velocity from collisions carries v along and across its path, and dies down
  function knock(v, dt) {
    if (v.vx === 0 && v.vz === 0) return;
    shove(v, v.vx * dt, v.vz * dt);
    const damp = Math.exp(-3.5 * dt);
    v.vx *= damp;
    v.vz *= damp;
    if (v.vx * v.vx + v.vz * v.vz < 1e-4) v.vx = v.vz = 0;
  }

  const contactA = {}, contactB = {}, vehicleHit = {};
  const impacted = [];
  let collisionStep = 0;

  function readTrafficBody(v, body) {
    const heading = v.yaw + v.yawOffset;
    body.x = v.x; body.z = v.z;
    body.prevX = v.prevX; body.prevZ = v.prevZ;
    body.sin = Math.sin(heading); body.cos = Math.cos(heading);
    body.halfW = v.halfWidth;
    // (each car kind its own collision length & mass, CAR_KINDS)
    body.halfL = v.bus ? 5.72 : v.halfL ?? 2.18;
    body.mass = v.bus ? 12000 : v.mass ?? 1600;
    body.vx = body.sin * v.speed + v.vx;
    body.vz = body.cos * v.speed + v.vz;
    body.angularVel = v.yawRate + v.yawVel;
  }

  function writeTrafficVelocity(v, body) {
    // Keep longitudinal momentum in the driving speed, so it does not disappear
    // with the short-lived tire slip. Traffic can be knocked backwards too.
    const hx = Math.sin(v.yaw + v.yawOffset);
    const hz = Math.cos(v.yaw + v.yawOffset);
    v.speed = Math.max(0, body.vx * hx + body.vz * hz);
    v.vx = body.vx - hx * v.speed;
    v.vz = body.vz - hz * v.speed;
    v.yawVel = body.angularVel - v.yawRate; // the spin turns its heading (see steer)
  }

  function impactSuspension(v, nx, nz, speed) {
    const along = nx * v.tx + nz * v.tz;
    const across = nx * v.tz - nz * v.tx;
    const kick = Math.min(10, speed);
    v.pitchVel += along * kick * 0.12;
    v.rollVel -= across * kick * 0.16;
    v.impactTime = Math.max(v.impactTime, 0.8);
  }

  function collideWithPlayer(v) {
    const pe = player.entity;
    if (Math.abs((v.y || 0) - (pe.position.y || 0)) >= 2.5) return;
    const reach = v.half + player.halfL + player.halfW;
    const prevX = pe.prevX ?? pe.position.x, prevZ = pe.prevZ ?? pe.position.z;
    const dx = pe.position.x - prevX - v.x + v.prevX;
    const dz = pe.position.z - prevZ - v.z + v.prevZ;
    if (Math.abs(pe.position.x - v.x) > reach + Math.abs(dx)
      || Math.abs(pe.position.z - v.z) > reach + Math.abs(dz)) return;
    const a = contactA, b = contactB, hit = vehicleHit;
    const heading = pe.heading || 0;
    a.x = pe.position.x; a.z = pe.position.z;
    a.prevX = prevX; a.prevZ = prevZ;
    a.sin = Math.sin(heading); a.cos = Math.cos(heading);
    a.halfW = player.halfW; a.halfL = player.halfL;
    a.mass = pe.type === 'car' ? 1800 : pe.type === 'cyclist' ? 95 : 80;
    a.vx = a.sin * (pe.speed || 0) + (pe.vx || 0);
    a.vz = a.cos * (pe.speed || 0) + (pe.vz || 0);
    a.angularVel = pe.type === 'car' ? pe.angularVel || 0 : 0;
    readTrafficBody(v, b);
    if (!sweptVehicleContact(a, b, hit) && !vehicleContact(a, b, hit)) return;
    const speed = resolveVehicleContact(a, b, hit);
    const pShare = b.mass / (a.mass + b.mass);
    pe.position.x = hit.ax + hit.nx * hit.depth * pShare;
    pe.position.z = hit.az + hit.nz * hit.depth * pShare;
    shove(v, hit.bx - v.x - hit.nx * hit.depth * (1 - pShare), hit.bz - v.z - hit.nz * hit.depth * (1 - pShare));
    // A route boundary can prevent traffic taking its full share of the correction.
    const remainder = Math.max(0, hit.depth * (1 - pShare) + (v.x - hit.bx) * hit.nx + (v.z - hit.bz) * hit.nz);
    pe.position.x += hit.nx * remainder;
    pe.position.z += hit.nz * remainder;
    if (pe.mesh) pe.mesh.position.copy(pe.position);
    if (speed <= 0) return;
    pe.takeHit?.(speed * (v.bus ? 1.25 : 1));

    writeTrafficVelocity(v, b);
    pe.speed = a.vx * a.sin + a.vz * a.cos;
    if (pe.type === 'car') {
      pe.vx = a.vx - a.sin * pe.speed;
      pe.vz = a.vz - a.cos * pe.speed;
      pe.angularVel = a.angularVel;
      const kick = Math.min(12, hit.impulse / a.mass);
      pe.pitchVel += (hit.nx * a.sin + hit.nz * a.cos) * kick * 0.16;
      pe.rollVel -= (hit.nx * a.cos - hit.nz * a.sin) * kick * 0.2;
      pe.heaveVel += Math.min(0.7, kick * 0.06);
    }
    impactSuspension(v, -hit.nx, -hit.nz, hit.impulse / b.mass);
    if (pe.type !== 'person') reportCollision(pe, v, hit.x, (v.y || 0) + 0.58, hit.z, hit.nx, hit.nz, speed);
    if (speed > 2.2) spawnCollisionSparks(hit.x, (v.y || 0) + 0.58, hit.z, hit.nx, hit.nz, speed);
  }

  // Only disturbed traffic needs pair contacts. Newly struck cars join the same
  // queue, and each pair is visited once before any instance matrices are written.
  function collideTraffic() {
    collisionStep++;
    impacted.length = 0;
    for (const v of vehicles) {
      if (v.edge && (v.impactTime > 0 || Math.abs(v.yawVel) > 0.05 || v.vx * v.vx + v.vz * v.vz > 0.04)) {
        v.contactStep = collisionStep;
        impacted.push(v);
      }
    }
    for (let i = 0; i < impacted.length; i++) {
      const v = impacted[i];
      for (const o of vehicles) {
        if (o === v || !o.edge || o.contactDone === collisionStep || Math.abs((v.y || 0) - (o.y || 0)) >= 2.5) continue;
        const reach = v.half + o.half + 0.5;
        const dx = v.x - o.x, dz = v.z - o.z;
        if (Math.abs(dx) > reach + Math.abs(dx - v.prevX + o.prevX)
          || Math.abs(dz) > reach + Math.abs(dz - v.prevZ + o.prevZ)) continue;
        readTrafficBody(v, contactA);
        readTrafficBody(o, contactB);
        const hit = vehicleHit;
        if (!sweptVehicleContact(contactA, contactB, hit) && !vehicleContact(contactA, contactB, hit)) continue;
        const speed = resolveVehicleContact(contactA, contactB, hit);
        const share = contactB.mass / (contactA.mass + contactB.mass);
        shove(v, hit.ax - v.x + hit.nx * hit.depth * share, hit.az - v.z + hit.nz * hit.depth * share);
        shove(o, hit.bx - o.x - hit.nx * hit.depth * (1 - share), hit.bz - o.z - hit.nz * hit.depth * (1 - share));
        if (speed <= 0) continue;
        writeTrafficVelocity(v, contactA);
        writeTrafficVelocity(o, contactB);
        impactSuspension(v, hit.nx, hit.nz, hit.impulse / contactA.mass);
        impactSuspension(o, -hit.nx, -hit.nz, hit.impulse / contactB.mass);
        reportCollision(v, o, hit.x, (v.y || 0) + 0.56, hit.z, hit.nx, hit.nz, speed);
        if (speed > 2.2) spawnCollisionSparks(hit.x, (v.y || 0) + 0.56, hit.z, hit.nx, hit.nz, speed);
        if (o.contactStep !== collisionStep) {
          o.contactStep = collisionStep;
          impacted.push(o);
        }
      }
      v.contactDone = collisionStep;
    }
  }

  // =========================================================================
  // 6. PLACING VEHICLES
  // =========================================================================
  // Room at s in a lane list: margin metres to the vehicles either side, and two seconds more for the one behind
  function laneClear(list, s, margin) {
    for (const o of list) if (Math.abs(o.s - s) < o.v.half + margin + (o.s < s ? 2 * o.v.speed : 0)) return false;
    return true;
  }

  function place(v, e, lane, s) {
    v.edge = e;
    v.lane = lane;
    v.s = s;
    v.conn = null;
    v.trail = null;
    v.commit = null;
    v.yielding = false;
    v.wait = 0;
    v.speed = v.v0 * 0.5;
    v.acc = 0;
    v.impactTime = 0;
    v.dl = v.dlv = 0;
    v.dodge = v.evade = v.alarm = v.panicUntil = v.panicAcc = v.passCheck = v.hug = 0;
    v.vx = v.vz = v.yawOffset = v.yawVel = v.pitch = v.pitchVel = v.roll = v.rollVel = 0;
    locate(v);
    v.prevX = v.x;
    v.prevZ = v.z;
    v.yaw = Math.atan2(v.tx, v.tz); // (placed heading down its lane)
    v.nose = v.yawRate = v.steer = v.delta = 0;
    v.move = chooseMove(v, false);
    occupy(e.occ[lane], v, s);
  }

  // Take v off the streets (until the streets around hold more cars again)
  function retire(v) {
    v.edge = null;
    v.conn = null;
    v.trail = null;
    v.commit = null;
    v.yielding = false;
    v.speed = 0;
  }

  // --- TTC bus routes (transit-buses.js): a bus given v.route follows its road links (route.edges, the current one
  // route.i) and pulls up at its stops (route.stops: { ei, s } in order, the next route.k) in the curb lane ---
  let busRouter = null;
  const BUS_DWELL = 12;
  function routeMove(v) {
    const r = v.route;
    let i = r.i;
    while (i < r.edges.length && r.edges[i] !== v.edge) i++;
    if (i >= r.edges.length - 1) {
      r.off = i >= r.edges.length ? 'lost' : 'end';
      return null;
    }
    r.i = i;
    const m = v.edge.moves.find((mv) => mv.to === r.edges[i + 1]);
    if (!m || m.to.worksClosed) r.off = 'lost'; // (a road the works closed since the route was drawn: it roams on from here)
    return m && !m.to.worksClosed ? m : null;
  }
  // the curb lane while the next stop is on this link within 150 m (-1: none)
  function stopLane(v) {
    const r = v.route, st = r.stops[r.k];
    if (!st || r.edges[st.ei] !== v.edge || st.s - v.s > 150) return -1;
    return v.edge.lanes.length - 1;
  }
  function busStopAhead(v) {
    const r = v.route;
    const st = r.stops[r.k];
    if (!st || v.conn) return 0;
    if (r.i > st.ei) {
      r.k++;
      return 0;
    }
    if (r.edges[st.ei] !== v.edge) return 0;
    const d = st.s - v.s - v.half;
    if (v.dwellUntil) {
      if (clock < v.dwellUntil) return Math.min(-v.driver.b, stopAt(v, Math.max(0.05, d), 0.2));
      v.dwellUntil = 0;
      r.k++;
      return 0;
    }
    if (d < -3) {
      r.k++; // (ran past it)
      return 0;
    }
    if (d < 1.5 && v.speed < 0.8) {
      v.dwellUntil = clock + BUS_DWELL * (0.6 + Math.random() * 0.8);
      r.stopName = st.name;
      return stopAt(v, Math.max(0.05, d), 0.2);
    }
    return d < LOOKAHEAD ? stopAt(v, Math.max(0.05, d), 0.2) : 0;
  }
  // Put bus v at s along lane `lane` of edge e if there is room (and, protecting the view, out of sight close by)
  function placeBus(v, e, lane, s, protectView) {
    if (e.len < 2 * v.half + 6) return false;
    s = clamp(s, v.half + 3, e.len - v.half - 3);
    const x = e.sx + e.dx * s + e.rx * e.lanes[lane];
    const z = e.sz + e.dz * s + e.rz * e.lanes[lane];
    if (protectView && nearView(x, z, v.half + 4, VEHICLE_SPAWN_DISTANCE)) return false;
    if (player.active && Math.hypot(x - player.x, z - player.z) < 25) return false;
    if (!laneClear(e.occ[lane], s, v.half + 8)) return false;
    if (e.laneZones && RW().closedZoneAhead(e, lane, s, 20)) return false;
    if (movers.some((o) => Math.abs(o.x - x) < o.halfL + v.half + 8 && Math.abs(o.z - z) < o.halfL + v.half + 8 && Math.abs((o.y || 0) - edgeY(e, s)) < 2.5)) return false;
    v.dwellUntil = 0;
    place(v, e, lane, s);
    return true;
  }
  // Off the roads (no route near enough to take): not driven, not drawn
  function retireBus(v) {
    v.edge = null;
    v.conn = null;
    v.trail = null;
    v.route = null;
    v.dwellUntil = 0;
  }

  // Put v in a free lane around the focus. Normal replenishment protects the near view; teleports can fill it.
  function spawnVehicle(v, rMin, rMax, protectView) {
    for (let attempt = 0; attempt < 12; attempt++) {
      // (a bus anywhere along the wide roads; a car where the City counts the traffic)
      const e = v.bus || !edgeWeights.length ? nearEdges[Math.floor(Math.random() * nearEdges.length)] : nearEdges[pickWeighted(edgeWeights)];
      if (!e || e.busOnly || (v.bus && (e.axis !== 'ave' || e.tram)) || e.len < 2 * v.half + 10) continue;
      const lane = Math.floor(Math.random() * e.lanes.length);
      const along = (focusX - e.sx) * e.dx + (focusZ - e.sz) * e.dz;
      const minS = Math.max(v.half + 5, along - rMax);
      const maxS = Math.min(e.len - v.half - 5, along + rMax);
      if (minS > maxS) continue;
      const s = minS + Math.random() * (maxS - minS);
      const x = e.sx + e.dx * s + e.rx * e.lanes[lane];
      const z = e.sz + e.dz * s + e.rz * e.lanes[lane];
      const d = Math.hypot(x - focusX, z - focusZ);
      if (d < rMin || d > rMax || (protectView && nearView(x, z, v.half + 4, VEHICLE_SPAWN_DISTANCE))) continue;
      if (player.active && Math.hypot(x - player.x, z - player.z) < 25) continue;
      if (!laneClear(e.occ[lane], s, v.half + 8)) continue;
      if (e.laneZones && RW().closedZoneAhead(e, lane, s + v.half, 0) && RW().closedZoneAhead(e, lane, s - v.half, 0)) continue; // (not in a lane the works close)
      // --- Streetcars: never spawn on one ---
      if (movers.some((o) => Math.abs(o.x - x) < o.halfL + v.half + 8 && Math.abs(o.z - z) < o.halfL + v.half + 8 && Math.abs((o.y || 0) - edgeY(e, s)) < 2.5)) continue;
      place(v, e, lane, s);
      return true;
    }
    return false;
  }

  // =========================================================================
  // 7. PEDESTRIANS
  // =========================================================================
  const KERB = 1.6; // how far along a crosswalk track pedestrians wait to cross (the curb is 2 m along)
  // Connected routes (pedestrian-routes.js, mrdoob's 0d5d574): two walking lines along each side of a street between
  // its crosswalks, on the curb island (city-config.js blockAt) and round its obstacles (2bcd413's detours, cached
  // per edge); crosswalks over signalized
  // corners, curb to curb plus 2 m of sidewalk at each end, each on its own line clear of the signal poles, where
  // walkers queue at the curb; and the links that carry them round each corner onto the next
  const { blockAt, createPedestrianRoutes } = window.CITY;
  const pedRoutes = createPedestrianRoutes({ ...network, obstacles: pedestrian.obstacles || [], detours: pedestrian.detours !== false,
    walks: pedestrian.walks || null, stepped: true }, blockAt);
  yield* pedRoutes.midSteps(); // (the midblock crossings' tracks, a few at a time)
  yield 'routes';
  const track = { ax: 0, az: 0, ux: 0, uz: 1, len: 1, node: null, mid: null, clx: 0, clz: 1, side: 0, line: 0, route: null };
  // the crossovers' flashing lights (pedestrian-signals.js): 1 while someone waits at one or walks on it
  window.CITY.PXO_ACTIVE = (window.CITY.PXOS || []).map(() => 0);

  function sidewalkTrack(e) {
    if ((e.h0 || 0) > 2 || (e.h1 || 0) > 2) return false; // (Toronto layer) never along the Gardiner's deck or a flyover
    const choices = pedRoutes.along(e);
    if (!choices.length) return false;
    const route = choices[Math.floor(Math.random() * choices.length)];
    Object.assign(track, route, { route });
    return true;
  }

  function crosswalkTrack(n) {
    const choices = pedRoutes.across(n);
    if (!choices.length) return false;
    const route = choices[Math.floor(Math.random() * choices.length)];
    Object.assign(track, route, { route });
    return true;
  }
  function midTrack(c) {
    const choices = pedRoutes.acrossMid(c);
    if (!choices.length) return false;
    const route = choices[Math.floor(Math.random() * choices.length)];
    Object.assign(track, route, { route });
    return true;
  }

  // Who is at (or just past) the curbs of each intersection's crosswalks, for whoever comes up behind to queue
  const QUEUE_GAP = 0.62; // m from one person standing in a queue to the next
  const curbNodes = [];
  const curbProgress = (p) => (p.dir > 0 ? p.t : p.len - p.t); // m along its way over (the curb it waits at is KERB)
  function atCurb(p) {
    const crossing = !p.node && p.nextRoute?.find((leg, i) => i >= p.nextLeg && leg.track.node);
    const n = p.node || crossing?.track.node;
    if (!n || (p.node && curbProgress(p) > KERB + 0.5) || n.curb.includes(p)) return;
    if (!n.curb.length) curbNodes.push(n);
    n.curb.push(p);
  }
  function gatherCurbs() {
    for (const n of curbNodes) n.curb.length = 0;
    curbNodes.length = 0;
    for (const p of peds) if (p.placed) atCurb(p);
  }

  // Try crosswalks first for crossing pedestrians, then fall back to sidewalks if no suitable crossing fits.
  function spawnPed(p, rMin, rMax, protectView) {
    p.knock = null;
    for (let attempt = 0; attempt < 10; attempt++) {
      // (at a crossing by how many people the City counts crossing there)
      const crosswalk = p.crossesStreets && crossingWeights.length > 0 && attempt < 5;
      let ok;
      if (crosswalk) {
        const k = pickWeighted(crossingWeights);
        ok = k < nearSignals.length ? crosswalkTrack(nearSignals[k]) : midTrack(nearMids[k - nearSignals.length]);
      } else ok = nearEdges.length > 0 && sidewalkTrack(nearEdges[Math.floor(Math.random() * nearEdges.length)]);
      if (!ok) continue;
      const along = (focusX - track.ax) * track.ux + (focusZ - track.az) * track.uz;
      const minT = Math.max(0, along - rMax), maxT = Math.min(track.len, along + rMax);
      if (minT > maxT) continue;
      const t = crosswalk ? (Math.random() < 0.5 ? Math.random() * KERB : track.len - Math.random() * KERB) : minT + Math.random() * (maxT - minT);
      const x = track.ax + track.ux * t;
      const z = track.az + track.uz * t;
      const d = Math.hypot(x - focusX, z - focusZ);
      if (d < rMin || d > rMax || (protectView && nearView(x, z, 2, PED_SPAWN_DISTANCE))) continue;
      if (player.active && Math.hypot(x - player.x, z - player.z) < 10) continue;
      if (crosswalk && track.node && track.node.curb.some((q) => Math.hypot(q.x - x, q.z - z) < QUEUE_GAP)) continue;
      if (p.conversation) endConversation(p.conversation);
      Object.assign(p, track);
      p.t = t;
      p.dir = t < track.len * 0.5 ? 1 : -1;
      p.x = x;
      p.z = z;
      p.v = crosswalk ? 0 : p.speed;
      p.pause = 0;
      p.waiting = false;
      p.walkAt = -1;
      p.avoidUntil = 0;
      p.resumeDir = 0;
      p.dodge = p.dodgeTarget = 0;
      p.sep = p.sepTarget = p.sepHome = 0; p.sepHold = 0; p.sepLock = false; p.blockedFor = 0; p.ghostUntil = 0;
      p.crowdRoom = Infinity; p.crowdTurn = false; p.sepRoute = null; p.spotRoute = null; p.spotDepth = 0; p.face = p.faceNow = 0;
      p.diveStart = -Infinity;
      p.avoidCheck = clock + Math.random() * PED_AVOID_INTERVAL;
      p.nextRoute = null;
      p.nextLeg = 0;
      p.goalTime = 0;
      p.restTime = clock + 25 + Math.random() * 45;
      p.socialTime = clock + 5 + Math.random() * 15;
      p.rig.placed = false; // stands afresh where it now is
      p.placed = true;
      if (crosswalk) atCurb(p);
      return true;
    }
    return false;
  }

  // Do people on crosswalk `side` have the WALK? Across the avenue with the cross street's traffic, across the street
  // with the avenue's.
  const walkOn = (n, side) => SIGNALS.walk(n.sigJ, n.walkP[side], clock);

  // May p step off the curb onto its crosswalk? On the WALK (early in the parallel traffic's green, so red for the
  // traffic arriving over it), once no vehicle is crossing it or committed to, and none is too close to stop
  function mayCross(p) {
    const n = p.node;
    if (!walkOn(n, p.side) || n.crossing[p.side] > 0) return false;
    const e = n.approach[p.side];
    if (!e) return true;
    for (const list of e.occ) {
      const lead = leadOf(list);
      if (lead && !canStop(lead, e, true)) return false;
    }
    return true;
  }

  // May p step off onto its midblock crossing? A signal's on its WALK, and either way once no vehicle is over it or too
  // close to stop for it (at a crossover the drivers stop for people waiting: they only wait for those who can't)
  function mayCrossMid(p) {
    const c = p.mid;
    if (c.kind === 'signal' && !SIGNALS.walk(SIGNALS.crossingIndex(c.i), 1, clock)) return false;
    for (const st of c.stops) {
      for (const list of st.e.occ) {
        for (const o of list) {
          const d = st.s - STOP_BACK - o.s - o.v.half;
          if (d < -2 * o.v.half - 2.5 || o.s > st.e.len) continue; // past it
          if (d < 0) return false; // over it
          if (d < 60 && o.v.speed > 1 && !canStopBefore(o.v, d)) return false;
        }
      }
    }
    return true;
  }
  // the midblock crossings near the focus: who waits at them & walks on them this frame (vehicles read it next frame)
  const CROSS_CHANCE = { signal: 0.35, pxo: 0.3 }; // people passing a crossing's end who take it
  function markMid(p, on) {
    const c = p.mid;
    if (on) c.onNow++;
    else c.waitNow = true;
    if (c.kind === 'signal') (on ? SIGNALS.busy : SIGNALS.call)(SIGNALS.crossingIndex(c.i), 1);
  }

  // Continue through validated sidewalk corners. Crossing tracks retain their curb queues and right of way;
  // only a dead end needs a turnaround. Goals guide local choices without a city-wide path search.
  const PED_ACCEL = 1.3; // m/s^2 setting off
  const PED_BRAKE = 1.6; // m/s^2 easing to a stop
  const TURN_TIME = 0.85; // s turning round at the end of the track
  const PED_ESCAPE_SPEED = 5;
  const PED_ESCAPE_ACCEL = 9;
  const PED_ESCAPE_BRAKE = 6;
  const PED_LOOKAHEAD = 1.5;
  const PED_DIVE_DISTANCE = 1.9;
  const PED_DODGE_SPEED = PED_DIVE_DISTANCE / 0.5;

  // Limit an escape to the current validated track, respecting curbs and people in either direction.
  // Only threatened pedestrians do this local scan, at most once every 120 ms.
  function escapeRoom(p, dir) {
    let room = dir > 0 ? p.len - p.t : p.t;
    const s = dir > 0 ? p.t : p.len - p.t;
    if ((p.node || p.mid) && s <= KERB + 1e-6 && !(p.mid ? mayCrossMid(p) : mayCross(p))) room = Math.min(room, Math.max(0, KERB - s));
    for (const q of peds) {
      if (q === p || !q.placed) continue;
      const dx = q.x - p.x, dz = q.z - p.z;
      const forward = (dx * p.ux + dz * p.uz) * dir;
      if (forward <= 0 || forward > Math.min(room + QUEUE_GAP, 6)) continue;
      const side = dx * p.uz - dz * p.ux;
      if (Math.abs(side) < QUEUE_GAP) room = Math.min(room, Math.max(0, forward - Math.sqrt(QUEUE_GAP * QUEUE_GAP - side * side)));
    }
    return room;
  }

  // Sweep the pedestrian against the player's oriented footprint. Short linear segments account for braking,
  // acceleration and track ends without missing fast vehicles between samples or allocating temporary vectors.
  function playerContactTime(p, speed, room, emergency = true, dodgeTarget = p.dodgeTarget, diving = false) {
    const dir = speed < 0 ? -1 : speed > 0 ? 1 : p.dir;
    let v = diving ? speed : dir === p.dir ? p.v * p.dir : 0;
    let moved = 0;
    let side = p.dodge;
    const dx = p.x - player.x, dz = p.z - player.z;
    let x = dx * player.fz - dz * player.fx, z = dx * player.fx + dz * player.fz;
    const ux = p.ux * player.fz - p.uz * player.fx, uz = p.ux * player.fx + p.uz * player.fz;
    const vx = player.vx * player.fz - player.vz * player.fx, vz = player.vx * player.fx + player.vz * player.fz;
    const sideways = dodgeTarget !== p.dodge;
    const diveX = Math.abs(sideways ? uz : ux), diveZ = Math.abs(sideways ? ux : uz);
    // A prone pedestrian is longer than a standing one; project that body into the car's frame too.
    const halfW = player.halfW + (diving ? diveX + 0.4 * diveZ : 0.45);
    const halfL = player.halfL + (diving ? diveZ + 0.4 * diveX : 0.45);
    const acceleration = emergency ? PED_ESCAPE_ACCEL : PED_ACCEL;
    const braking = emergency ? PED_ESCAPE_BRAKE : 2 * PED_BRAKE;
    const step = 0.25;
    for (let time = 0; time < PED_LOOKAHEAD; time += step) {
      const rate = Math.abs(speed) > Math.abs(v) ? acceleration : braking;
      const nextV = diving ? speed : v + clamp(speed - v, -rate * step, rate * step);
      const distance = Math.min(room - moved, Math.abs((v + nextV) * 0.5 * step));
      moved += distance;
      const sideStep = clamp(dodgeTarget - side, -(diving || dodgeTarget ? PED_DODGE_SPEED : 1.8) * step, (diving || dodgeTarget ? PED_DODGE_SPEED : 1.8) * step);
      side += sideStep;
      const sx = ux * dir * distance + uz * sideStep - vx * step;
      const sz = uz * dir * distance - ux * sideStep - vz * step;
      let enter = 0, exit = 1;
      for (let axis = 0; axis < 2; axis++) {
        const pos = axis ? z : x, delta = axis ? sz : sx;
        const extent = axis ? halfL : halfW;
        if (Math.abs(delta) < 1e-6) {
          if (Math.abs(pos) > extent) { exit = -1; break; }
        } else {
          const a = (-extent - pos) / delta, b = (extent - pos) / delta;
          enter = Math.max(enter, Math.min(a, b));
          exit = Math.min(exit, Math.max(a, b));
        }
      }
      if (enter <= exit) return time + enter * step;
      x += sx; z += sz; v = nextV;
    }
    return Infinity;
  }


  // ---------------------------------------------------------------------------------------------------------------
  // People who do not walk through each other, and who wait for the light as a loose group (js/pedestrian-crowd.js,
  // st-iqsg; ?pedcrowd=0 keeps the former behaviour, ?pedoverlap=1 counts the pairs of walkers whose bodies overlap).
  // The walker's track stays as it was; a second sideways step (p.sep) shuffles it round the people near it, and the
  // spot it waits in at a curb is its own sideways step and its own distance back from the curb.
  // ---------------------------------------------------------------------------------------------------------------
  const crowdLib = window.CITY.pedCrowd;
  const crowdOn = pedestrian.crowd !== false && !!crowdLib;
  const crowdDebug = !!pedestrian.overlapDebug && !!crowdLib;
  const crowdGrid = crowdLib ? crowdLib.createGrid(NUM_PEDS) : null;
  yield 'routesInit';
  const CROWD_RADIUS = 330; // m round the camera that people are steered in: all of them (PED_RADIUS 320), so a group that formed far off already stands scattered when the camera gets there
  const CROWD_CELL = crowdLib ? crowdLib.TUNE.CELL : 3;
  const crowdStats = { shiftN: 0, shiftMax: 0, tiltN: 0, tiltSum: 0, tilt10: 0, tilt20: 0, tiltMax: 0, worst: null, walkerFrames: 0, roadFrames: 0, roadSidewalk: 0, roadCrossing: 0, roomLow: 0, roomMid: 0, roomHigh: 0, passStrict: 0, passLoose: 0, passFree: 0, late: 0, lateFar: 0, wait: 0, cross: 0, walk: 0, tight: 0, noSpot: 0, frames: 0, pairSum: 0, pairMax: 0, last: 0, steered: 0, ghosted: 0, turned: 0, spots: 0, near: 0, ms: 0 };
  if (crowdDebug) window.__pedOverlap = crowdStats;
  const playerProxy = { id: -1, placed: true, knock: null, x: 0, z: 0, ux: 0, uz: 1, dir: 1, v: 0, waiting: false, conversation: null, pause: 0 };
  // The painted crossing is CROSSWALK - 0.3 = 2.2 m wide, its two walking lines 0.75 m either side of its middle: people stay
  // within CROSS_HALF of the middle (1.1 m and a small margin) on the road
  const CROSS_HALF = 1.25, WAIT_AREA = 2.1; // (and wait within the crossing's width plus a metre either side)
  // where the middle of p's crossing is, as a sideways step from p's own line (null: the other line is not there)
  function crossCentre(p) {
    const r = p.route;
    if (r.cs !== undefined) return r.cs;
    r.cs = null;
    const list = p.node ? pedRoutes.across(p.node) : pedRoutes.acrossMid(p.mid);
    for (const q of list) {
      if (q === r || q.node !== r.node || q.mid !== r.mid || q.side !== r.side || Math.abs(q.line + r.line) > 0.01 || q.line === r.line) continue;
      const d = ((q.ax - r.ax) * r.uz - (q.az - r.az) * r.ux) / 2;
      if (Math.abs(d) < 1.2) r.cs = d;
      break;
    }
    return r.cs;
  }
  const crowdCtx = { now: 0, dt: 0, extra: null, stats: crowdStats, canSide: null, canTurn: null };
  const spotPX = new Float64Array(24), spotPZ = new Float64Array(24);
  const spotOut = { sep: 0, depth: 0, x: 0, z: 0, face: 0 };
  const spotBase = { x: 0, z: 0, hx: 0, hz: 0, wx: 0, wz: 0 };
  // May p stand `sep` m off its track? On a crosswalk's road part any step up to 0.6 m; elsewhere on the walk (the sidewalk
  // outline, the buildings and the furniture: pedRoutes.canDodge), asked at most every 0.12 s for each side
  crowdCtx.canSide = (p, sep) => {
    if ((p.node || p.mid) && p.t > 2 && p.t < p.len - 2) {
      const cs = crossCentre(p); // (the painted crossing's width, plus a little)
      return cs === null ? Math.abs(sep) <= 0.6 : Math.abs(sep - cs) <= CROSS_HALF;
    }
    const key = Math.round(sep * 20);
    if (clock < p.sideAt && p.sideFor === key) return p.sideOk;
    p.sideAt = clock + PED_AVOID_INTERVAL;
    p.sideFor = key;
    p.sideOk = pedRoutes.canDodge(p, p.dodge + sep);
    return p.sideOk;
  };
  crowdCtx.canTurn = (p) => !p.node && !p.mid && !!p.route?.edge;

  let crowdFrame = 0, crowdDt = 0.016;
  function crowdBegin(dt) {
    crowdFrame++;
    crowdDt = dt;
    crowdCtx.now = clock;
    crowdCtx.dt = dt;
    crowdCtx.extra = null;
    if (!crowdOn && !crowdDebug) return;
    crowdGrid.begin();
    const r2 = CROWD_RADIUS * CROWD_RADIUS;
    for (let i = 0; i < NUM_PEDS; i++) {
      const p = peds[i];
      p.crowdNear = false;
      if (!p.placed || p.knock) continue;
      const dx = p.x - focusX, dz = p.z - focusZ;
      if (dx * dx + dz * dz > r2) { p.crowdRoom = Infinity; continue; }
      p.crowdNear = true;
      crowdGrid.add(i, p.x, p.z);
    }
    if (!crowdOn) return;
    if (player.active && player.mode === 'person') {
      const sp = Math.hypot(player.vx, player.vz);
      playerProxy.x = player.x; playerProxy.z = player.z;
      playerProxy.ux = sp > 0.3 ? player.vx / sp : player.fx;
      playerProxy.uz = sp > 0.3 ? player.vz / sp : player.fz;
      playerProxy.v = sp;
      crowdCtx.extra = playerProxy;
      crowdPushPlayer();
    }
  }

  // The player on foot and a walker never share a spot: the walker steps aside if it can, the player is eased out of
  // the walker's way a little each frame (never a wall: someone walking on carries the push with them)
  function crowdPushPlayer() {
    const pe = player.entity, R = 0.62;
    const cx = Math.floor(player.x / CROWD_CELL), cz = Math.floor(player.z / CROWD_CELL);
    let px = 0, pz = 0;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        for (let j = crowdGrid.first(cx + ox, cz + oz); j >= 0; j = crowdGrid.next[j]) {
          const q = peds[j];
          const dx = player.x - q.x, dz = player.z - q.z, d = Math.hypot(dx, dz);
          if (d >= R || Math.abs(pedGround(q, q.x, q.z) - player.y) >= 1.5) continue;
          const ax = d > 1e-3 ? dx / d : -player.fx, az = d > 1e-3 ? dz / d : -player.fz;
          const pen = R - d;
          // the walker's way off, across its own track
          const lat = -ax * q.uz + az * q.ux;
          let moved = false;
          if (clock - q.diveStart > 1 && !q.conversation) {
            // (dead ahead of each other: it steps to its side, the one the player is not nearer to, by its id)
            const side = Math.abs(lat) > 0.12 ? Math.sign(lat) : (q.id & 1 ? 1 : -1);
            const hi = crowdLib.TUNE.SEP_MAX;
            const tgt = clamp(q.sep + side * (pen + 0.2), Math.max(-hi, q.sepHome - 0.75), Math.min(hi, q.sepHome + 0.75));
            if (Math.abs(tgt - q.sep) > 0.01 && crowdCtx.canSide(q, tgt)) { q.sepTarget = tgt; q.sepHold = clock + 1.2; q.pushedUntil = clock + 0.6; moved = true; }
          }
          const share = moved ? 0.35 : 0.8;
          px += ax * pen * share; pz += az * pen * share;
        }
      }
    }
    const m = Math.hypot(px, pz);
    if (m > 1e-4) {
      const k = Math.min(m, 0.1) / m;
      pe.position.x += px * k; pe.position.z += pz * k;
      player.x = pe.position.x; player.z = pe.position.z;
    }
  }

  // ?pedoverlap=1: the body's tilt from vertical (pelvis to head, as drawn: the rig's lean, bank and turn included) and how
  // many walker-frames are spent on the roadway outside any crosswalk's painted width plus a margin (the crossing's own
  // track within 1.5 m of its middle; a sidewalk track off the curb island)
  const _tp = new THREE.Vector3(), _th = new THREE.Vector3();
  function crowdMeasure(p) {
    const rig = p.rig;
    if (!rig.placed || !rig.pose) return;
    rig.jointAt(0, _tp);
    rig.jointAt(2, _th);
    const dy = _th.y - _tp.y, dh = Math.hypot(_th.x - _tp.x, _th.z - _tp.z);
    const tilt = Math.atan2(dh, dy) * 57.29578;
    const st = crowdStats;
    st.tiltN++;
    st.tiltSum += tilt;
    if (crowdOn && Math.abs(p.sepTarget - p.sep) > 0.02) { st.shiftN++; if (tilt > st.shiftMax) st.shiftMax = tilt; }
    if (tilt > 10) st.tilt10++;
    if (tilt > 20) st.tilt20++;
    if (tilt > st.tiltMax) {
      st.tiltMax = tilt;
      st.worst = { id: p.id, tilt, v: p.v, speed: rig.speed, sep: p.sep, sepTarget: p.sepTarget, dodge: p.dodge, yawRate: rig.yawRate, bank: rig.bank, back: rig.back, gait: rig.gait,
        waiting: p.waiting, crossing: !!(p.node || p.mid), face: p.faceNow };
    }
    st.walkerFrames++;
    const lateral = p.dodge + (crowdOn ? p.sep : 0);
    let off = false;
    if (p.node || p.mid) {
      if (p.t > 2 && p.t < p.len - 2) {
        const cs = crossCentre(p);
        off = Math.abs(lateral - (cs === null ? 0 : cs)) > 1.5;
      }
    } else off = !blockAt(p.x, p.z);
    if (off) {
      st.roadFrames++;
      if (!(p.node || p.mid)) st.roadSidewalk++; else st.roadCrossing++;
    }
  }

  // Pairs of walkers within 0.4 m of each other this frame, among those within 80 m of the camera (?pedoverlap=1)
  function crowdCountOverlaps() {
    const r2 = 80 * 80, lim = crowdLib.TUNE.OVERLAP * crowdLib.TUNE.OVERLAP;
    let pairs = 0, near = 0;
    for (let i = 0; i < NUM_PEDS; i++) {
      const p = peds[i];
      if (!p.crowdNear) continue;
      const fx = p.x - focusX, fz = p.z - focusZ;
      if (fx * fx + fz * fz > r2) continue;
      near++;
      const cx = Math.floor(p.x / CROWD_CELL), cz = Math.floor(p.z / CROWD_CELL);
      for (let ox = -1; ox <= 1; ox++) {
        for (let oz = -1; oz <= 1; oz++) {
          for (let j = crowdGrid.first(cx + ox, cz + oz); j >= 0; j = crowdGrid.next[j]) {
            if (j <= i) continue;
            const dx = peds[j].x - p.x, dz = peds[j].z - p.z;
            if (dx * dx + dz * dz < lim) {
              pairs++;
              const q = peds[j];
              if (p.waiting || q.waiting) crowdStats.wait++;
              else if (p.node || p.mid || q.node || q.mid) crowdStats.cross++;
              else crowdStats.walk++;
            }
          }
        }
      }
    }
    crowdStats.frames++;
    crowdStats.pairSum += pairs;
    crowdStats.last = pairs;
    crowdStats.near = near;
    if (pairs > crowdStats.pairMax) crowdStats.pairMax = pairs;
  }

  // Steer one walker this frame (not while it is dodging a vehicle or diving: that has its own rules)
  function crowdSteer(p, i) {
    if (!p.crowdNear || clock < p.avoidUntil || p.dodge !== 0 || p.dodgeTarget !== 0 || clock - p.diveStart < PEDESTRIAN_DIVE_DURATION) {
      p.crowdRoom = Infinity;
      return;
    }
    // (beyond 70 m of the camera, every fourth frame each, with the time since the last: nobody sees them touch)
    const fx = p.x - focusX, fz = p.z - focusZ;
    const far = fx * fx + fz * fz > 4900;
    if (far && ((crowdFrame + i) & 3) !== 0) return;
    crowdStats.steered++;
    crowdCtx.dt = far ? crowdDt * 4 : crowdDt;
    crowdLib.steer(p, i, peds, crowdGrid, crowdCtx);
  }

  // Where p waits at the curb: clear of the places taken there already
  const standStrict = (x, z) => pedRoutes.canStand(x, z, false), standLoose = (x, z) => pedRoutes.canStand(x, z, true), standFree = (x, z) => pedRoutes.canStand(x, z, true, true);
  function assignSpot(p, s) {
    p.spotRoute = p.route;
    const key = p.node || p.mid;
    const stop = p.dir > 0 ? KERB : p.len - KERB;
    const hx = p.ux * p.dir, hz = p.uz * p.dir;
    spotBase.x = p.ax + p.ux * stop; spotBase.z = p.az + p.uz * stop;
    spotBase.hx = hx; spotBase.hz = hz; spotBase.wx = p.uz; spotBase.wz = -p.ux;
    let n = 0;
    const cx = Math.floor(spotBase.x / CROWD_CELL), cz = Math.floor(spotBase.z / CROWD_CELL);
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        for (let j = crowdGrid.first(cx + ox, cz + oz); j >= 0 && n < 24; j = crowdGrid.next[j]) {
          const q = peds[j];
          if (q === p || q.spotRoute !== q.route || (q.node || q.mid) !== key || q.side !== p.side || q.dir !== p.dir) continue;
          spotPX[n] = q.spotX; spotPZ[n] = q.spotZ; n++;
        }
      }
    }
    const room = Math.max(0, KERB - s);
    crowdStats[room < 0.3 ? 'roomLow' : room < 1.0 ? 'roomMid' : 'roomHigh']++;
    spotBase.maxDepth = Math.min(room, 1.5);
    spotBase.dir = p.dir;
    const cs = crossCentre(p);
    spotBase.cs = cs === null ? 0 : cs;
    spotBase.hw = cs === null ? 0.9 : WAIT_AREA;
    const cornerSeed = Math.floor(spotBase.x * 2) * 31 + Math.floor(spotBase.z * 2) + p.dir;
    const ra = hash(p.id * 0.37 + cornerSeed * 0.013, 11), rb = hash(p.id * 0.37 + cornerSeed * 0.013, 12), rc = hash(p.id, 13);
    // the place itself must be somewhere a person can stand (the curb stop is often on the very edge of the sidewalk, so the front
    // places are as near the curb as the island allows): clear of the buildings & furniture, else of the buildings alone
    crowdLib.pickSpot(spotBase, spotPX, spotPZ, n, ra, rb, rc, spotOut, standStrict);
    spotOut.pass = 'passStrict';
    if (!spotOut.found || spotOut.gap < 0.4) {
      spotOut.pass = 'passLoose';
      const first = { gap: spotOut.gap, found: spotOut.found };
      crowdLib.pickSpot(spotBase, spotPX, spotPZ, n, ra, rb, rc, spotOut, standLoose);
      if (!spotOut.found && first.found) crowdLib.pickSpot(spotBase, spotPX, spotPZ, n, ra, rb, rc, spotOut, standStrict);
    }
    if (!spotOut.found) {
      // already at the curb's edge, where the island's outline is rough: a place across the crossing, clear of the buildings
      spotBase.hw = Math.min(spotBase.hw, 1.9);
      crowdLib.pickSpot(spotBase, spotPX, spotPZ, n, ra, rb, rc, spotOut, standFree);
      spotOut.pass = 'passFree';
    }
    const found = spotOut.found;
    crowdStats[spotOut.pass || 'passStrict']++;
    if (found && spotOut.gap < 0.45) crowdStats.tight++;
    if (!found) crowdStats.noSpot++;
    const sep = spotOut.sep, depth = Math.min(spotOut.depth, room);
    // front first, each its own moment: 0.1 to 1.2 s after the WALK
    p.walkDelay = 0.1 + (depth / 1.5) * 0.6 + hash(p.id, 14) * 0.5;
    p.sepHome = sep; p.sepTarget = sep; p.sepHold = 0;
    p.spotDepth = depth;
    p.spotX = spotBase.x + spotBase.wx * sep - hx * depth;
    p.spotZ = spotBase.z + spotBase.wz * sep - hz * depth;
    p.face = spotOut.face;
    crowdStats.spots++;
  }

  function turnPed(p, dir) {
    p.walkAt = -1;
    p.dir = dir;
    p.v = 0;
    p.nextRoute = null;
    p.nextLeg = 0;
    p.waiting = false;
  }

  function dodgeClear(p, offset, diving = false) {
    // Reserve space for the outstretched body as well as its centre when landing.
    const end = offset + (diving ? Math.sign(offset - p.dodge) * 0.9 : 0);
    if (!pedRoutes.canDodge(p, end)) return false;
    const dx = p.uz * (end - p.dodge), dz = -p.ux * (end - p.dodge);
    const lengthSq = dx * dx + dz * dz;
    for (const q of peds) {
      if (q === p || !q.placed) continue;
      const t = clamp(((q.x - p.x) * dx + (q.z - p.z) * dz) / lengthSq, 0, 1);
      if ((p.x + dx * t - q.x) ** 2 + (p.z + dz * t - q.z) ** 2 < QUEUE_GAP ** 2) return false;
    }
    return true;
  }

  function avoidPlayer(p) {
    if (p.knock || Math.abs(pedGround(p, p.x, p.z) - player.y) >= 2.5) return;
    // Commit to the landing and get-up; steering or walking during this pose would slide across the ground.
    if (clock - p.diveStart < PEDESTRIAN_DIVE_DURATION) return;
    // Stay off the walking line until the approaching vehicle has passed; returning is swept too.
    if (p.dodgeTarget && clock >= p.avoidUntil) {
      if ((!p.dodge || dodgeClear(p, 0)) && (!pedRange || playerContactTime(p, 0, 0, true, 0) === Infinity)) p.dodgeTarget = 0;
      else p.avoidUntil = clock + 0.6;
    }
    // A retreat is temporary: once clear, turn back toward the original destination instead of walking into
    // the people behind. Corner transitions below discard this old direction along with the escape boundary.
    if (p.resumeDir && (clock >= p.avoidUntil || !pedRange)) {
      if (p.dir !== p.resumeDir) {
        turnPed(p, p.resumeDir);
        p.pause = TURN_TIME;
      }
      p.resumeDir = 0;
      p.avoidCheck = 0;
    }
    if (!pedRange) { if (!p.dodgeTarget) p.avoidUntil = 0; return; }
    const dx = p.x - player.x, dz = p.z - player.z;
    if (dx * dx + dz * dz > pedRange * pedRange || clock < p.avoidCheck) return;
    p.avoidCheck = clock + PED_AVOID_INTERVAL;
    const ahead = p.dir > 0 ? p.len - p.t : p.t;
    const dodging = p.dodge !== 0 || p.dodgeTarget !== 0;
    const normalSpeed = dodging || p.pause > 0 || p.conversation || p.waiting ? 0 : p.speed;
    const normalRoom = (p.node || p.mid) && curbProgress(p) <= KERB + 1e-6 && !(p.mid ? mayCrossMid(p) : mayCross(p)) ? Math.max(0, KERB - curbProgress(p)) : ahead;
    const avoiding = clock < p.avoidUntil;
    const escapeAhead = Math.max(0, Math.min(ahead, (p.avoidT - p.t) * p.dir));
    const contact = playerContactTime(p, p.dir * normalSpeed, normalRoom, false);
    if (contact === Infinity
      && (!avoiding || playerContactTime(p, p.dir * p.avoidSpeed, escapeAhead) === Infinity)) return;

    const forward = escapeRoom(p, p.dir);
    const stop = playerContactTime(p, 0, forward);
    const inRoad = (p.node || p.mid) && p.t > 2 && p.t < p.len - 2;
    let dir = p.dir, speed = 0, room = forward, best = stop, dodgeTarget = p.dodgeTarget;
    if (!dodging && ((inRoad && player.vx * player.vx + player.vz * player.vz > 1) || stop !== Infinity)) {
      speed = PED_ESCAPE_SPEED;
      best = playerContactTime(p, dir * speed, forward);
      // Corner connectors need their pending route; only full sidewalk/crosswalk tracks can turn around.
      if (p.node || p.mid || p.route?.edge) {
        const back = escapeRoom(p, -dir);
        const retreat = playerContactTime(p, -dir * speed, back);
        if (retreat > best + (avoiding ? 0.2 : 0)
          || (!avoiding && retreat === Infinity && inRoad && ahead > p.len * 0.5)) {
          dir = -dir; room = back; best = retreat;
        }
      }
      if (stop > best) { dir = p.dir; speed = 0; room = forward; best = stop; }
    }
    if (!inRoad && player.vx * player.vx + player.vz * player.vz > 4 && best !== Infinity) {
      for (const offset of [p.dodge - PED_DIVE_DISTANCE, p.dodge + PED_DIVE_DISTANCE]) {
        if (!dodgeClear(p, offset, true)) continue;
        const escape = playerContactTime(p, 0, 0, true, offset, true);
        if (escape > best + 0.1) {
          best = escape; dodgeTarget = offset; dir = p.dir; speed = 0; room = 0;
        }
      }
    }
    const sideDive = Math.abs(dodgeTarget - p.dodgeTarget) > 0.5;
    const diveT = p.t + dir * PED_DIVE_DISTANCE;
    const flatLanding = !(p.node || p.mid) || (Math.abs(diveT - 2) > 1 && Math.abs(diveT - (p.len - 2)) > 1);
    // In a crosswalk, dive along the checked escape route when the car is close. Include the prone body in
    // the room check and predict the stop at the landing, rather than assuming they keep running afterwards.
    const forwardDive = !dodging && !sideDive && contact < 1 && speed > 0 && room >= PED_DIVE_DISTANCE + 0.9 && flatLanding
      && player.vx * player.vx + player.vz * player.vz > 4
      && playerContactTime(p, dir * PED_DODGE_SPEED, PED_DIVE_DISTANCE, true, dodgeTarget, true) === Infinity;
    if (sideDive || forwardDive) {
      p.diveStart = clock;
      p.diveT = forwardDive ? diveT : p.t;
      const side = Math.sign(dodgeTarget - p.dodge);
      p.diveHeading = forwardDive ? Math.atan2(p.ux * dir, p.uz * dir) : Math.atan2(p.uz * side, -p.ux * side);
      speed = 0;
    }
    p.dodgeTarget = dodgeTarget;
    if (p.conversation) endConversation(p.conversation);
    if (!p.resumeDir) p.resumeDir = p.dir;
    if (dir !== p.dir) turnPed(p, dir);
    p.pause = 0;
    p.avoidSpeed = speed;
    p.avoidT = p.t + dir * room;
    p.avoidUntil = Math.max(clock + 0.6, p.diveStart + PEDESTRIAN_DIVE_DURATION);
    p.restTime = Math.max(p.restTime, clock + 5);
    p.socialTime = Math.max(p.socialTime, clock + 5);
  }

  const walkedNodes = [];
  function walk(p, dt) {
    if (p.crowdTurn) {
      p.crowdTurn = false;
      if (crowdCtx.canTurn(p) && clock >= p.avoidUntil) { turnPed(p, -p.dir); p.pause = TURN_TIME; crowdStats.turned++; }
    }
    const avoiding = clock < p.avoidUntil;
    const diving = clock - p.diveStart < PEDESTRIAN_DIVE_DURATION;
    const dodging = p.dodge !== 0 || p.dodgeTarget !== 0;
    const brake = avoiding ? PED_ESCAPE_BRAKE : PED_BRAKE;
    if (p.pause > 0) p.pause = Math.max(0, p.pause - dt);
    const ahead = p.dir > 0 ? p.len - p.t : p.t;
    if (clock >= p.goalTime || Math.hypot(p.x - p.goalX, p.z - p.goalZ) < 25) {
      const destination = nearEdges[Math.floor(Math.random() * nearEdges.length)];
      p.goalX = destination ? destination.sx + destination.dx * destination.len * 0.5 : p.x;
      p.goalZ = destination ? destination.sz + destination.dz * destination.len * 0.5 : p.z;
      p.goalTime = clock + 120 + Math.random() * 180;
    }
    if (!p.nextRoute && p.route && ahead < 4) {
      p.nextRoute = pedRoutes.next(p.route, p.dir, p.goalX, p.goalZ);
      p.nextLeg = 0;
      if (!p.node && p.nextRoute) atCurb(p);
    }
    if (!p.node && p.route?.edge && p.t > 6 && p.t < p.len - 6 && clock >= p.restTime) {
      p.pause = 1.5 + Math.random() * 3;
      p.restTime = clock + 35 + Math.random() * 55;
    }
    let vMax = avoiding ? p.avoidSpeed : p.pause > 0 || p.conversation ? 0 : p.speed;
    if (dodging || diving) p.v = vMax = 0;
    if (!p.nextRoute) vMax = Math.min(vMax, Math.sqrt(2 * brake * ahead));
    let room = Infinity;
    if (!p.node && p.nextRoute) {
      // A queue can reach back onto the sidewalk. Keep clear before entering its track, including short corner
      // segments; actual separation matters where the approach meets the crossing at an angle.
      const crossing = p.nextRoute.find((leg, i) => i >= p.nextLeg && leg.track.node);
      if (crossing) {
        const entranceX = crossing.track.ax + (crossing.dir < 0 ? crossing.track.ux * crossing.track.len : 0);
        const entranceZ = crossing.track.az + (crossing.dir < 0 ? crossing.track.uz * crossing.track.len : 0);
        let leader = null, nearest = Infinity;
        for (const q of crossing.track.node.curb) {
          const next = !q.node && q.nextRoute?.find((leg, i) => i >= q.nextLeg && leg.track.node);
          const queued = q.node ? q : next?.track;
          if (!queued || queued.node !== crossing.track.node || queued.side !== crossing.track.side || (q.node ? q.dir : next.dir) !== crossing.dir || Math.abs(queued.line - crossing.track.line) > 0.55) continue;
          const distance = Math.hypot(q.x - entranceX, q.z - entranceZ);
          if (!q.node && distance < nearest) { leader = q; nearest = distance; }
          if (q === p) continue;
          const dx = q.x - p.x, dz = q.z - p.z;
          const forward = (dx * p.ux + dz * p.uz) * p.dir;
          const lateral2 = Math.max(0, dx * dx + dz * dz - forward * forward);
          const gap = crowdOn ? 0.42 : QUEUE_GAP; // (a loose group at the curb: only someone dead ahead is in the way)
          if (forward >= 0 && lateral2 < gap * gap) {
            room = Math.min(room, Math.max(0, forward - Math.sqrt(gap * gap - lateral2)));
          }
        }
        if (leader && leader !== p) {
          // The closest arrival merges first. Keep other approaches outside its remaining walking lines,
          // so perpendicular queues cannot trap each other at the entrance after WALK turns green.
          const yieldToLine = (line) => {
            const side = (p.x - line.ax) * line.uz - (p.z - line.az) * line.ux;
            const toward = (p.ux * line.uz - p.uz * line.ux) * p.dir;
            if (side * toward < 0) room = Math.min(room, Math.max(0, (Math.abs(side) - QUEUE_GAP - 0.01) / Math.abs(toward)));
          };
          yieldToLine(leader);
          for (let i = leader.nextLeg; i < leader.nextRoute.length; i++) {
            yieldToLine(leader.nextRoute[i].track);
            if (leader.nextRoute[i].track.node) break;
          }
        }
      }
    }
    let canCross = true;
    let stopS = KERB; // how far along the crosswalk track it waits for the light (a place in the group: KERB less its depth)
    p.sepLock = false;
    if (p.node || p.mid) {
      // room to walk before standing: up to the curb unless p may cross, and (at a junction) up to the back of whoever
      // is ahead. Each person reacts to the WALK on their own (mrdoob's 35b0b84): walkDelay s after it comes on, however
      // the queue or the vehicles still clearing the crossing stand; an escape from the player doesn't wait for it. A
      // crossover (PXO) has no WALK: there people go as soon as the drivers have stopped (mayCrossMid).
      const s = curbProgress(p);
      if (s <= KERB + 1e-6) {
        const pxo = p.mid && p.mid.kind !== 'signal';
        const walk = pxo || (p.mid ? SIGNALS.walk(SIGNALS.crossingIndex(p.mid.i), 1, clock) : walkOn(p.node, p.side));
        if (!walk) p.walkAt = -1;
        else if (p.walkAt < 0) p.walkAt = clock + (pxo ? 0 : p.walkDelay);
        canCross = walk && (avoiding || clock >= p.walkAt) && (p.mid ? mayCrossMid(p) : mayCross(p));
        if (crowdOn && !canCross && p.spotRoute !== p.route && p.crowdNear) assignSpot(p, s);
      }
      if (crowdOn && p.spotRoute === p.route) {
        stopS = KERB - p.spotDepth;
        p.sepLock = !canCross && s <= KERB + 1e-6;
      }
      room = s <= KERB + 1e-6 && !canCross ? Math.max(0, stopS - s) : Infinity;
      if (p.node && !crowdOn) for (const q of p.node.curb) {
        if (q === p || q.node !== p.node || q.side !== p.side || q.dir !== p.dir || Math.abs(q.line - p.line) > 0.55) continue;
        const gap = curbProgress(q) - s;
        if (gap > 0) room = Math.min(room, Math.max(0, gap - QUEUE_GAP));
      }
    }
    if (avoiding) room = Math.min(room, Math.max(0, (p.avoidT - p.t) * p.dir));
    if (crowdOn && p.crowdRoom < room) room = p.crowdRoom;
    vMax = Math.min(vMax, Math.sqrt(2 * brake * room));
    p.v += clamp(vMax - p.v, -(avoiding ? brake : 2 * brake) * dt, (avoiding ? PED_ESCAPE_ACCEL : PED_ACCEL) * dt);
    const movement = diving ? Math.min(Math.abs(p.diveT - p.t), PED_DODGE_SPEED * dt) : Math.min(p.v * dt, room);
    if (p.v * dt > room) p.v = 0;
    let t = p.t + p.dir * movement;
    const reachesCurb = !!(p.node || p.mid) && curbProgress(p) <= KERB + 1e-6 && (p.dir > 0 ? t : p.len - t) >= stopS - 1e-6;
    p.waiting = !diving && reachesCurb && !canCross;
    if (crowdOn && p.waiting && p.spotRoute !== p.route) {
      // (anyone who got to the curb without a place, however: it takes one there, never the curb stop shared with the rest)
      crowdStats.late++;
      if (!p.crowdNear) crowdStats.lateFar++;
      assignSpot(p, curbProgress(p));
      stopS = KERB - p.spotDepth;
    }
    if (p.waiting) {
      t = p.dir > 0 ? Math.min(t, stopS) : Math.max(t, p.len - stopS);
      p.v = 0;
    }
    // along a sidewalk past the end of a midblock crossing: some take it
    const offs = !p.node && !p.mid && p.route && p.route.offs;
    if (offs && !avoiding && !dodging && !diving && p.conversation === null) {
      for (const off of offs) {
        if ((off.t - p.t) * (off.t - t) > 0 || !nearMidSet.has(off.track.mid) || Math.random() > CROSS_CHANCE[off.track.mid.kind]) continue;
        Object.assign(p, off.track);
        p.route = off.track;
        p.walkAt = -1;
        p.dir = off.end === 0 ? 1 : -1;
        t = off.end === 0 ? 0 : p.len;
        p.nextRoute = null;
        break;
      }
    }
    if (!dodging && !diving && (p.dir > 0 ? t >= p.len : t <= 0)) {
      p.avoidUntil = 0;
      p.resumeDir = 0;
      p.avoidCheck = 0;
      t = p.dir > 0 ? p.len : 0;
      if (p.mid) {
        // over: onto the sidewalk there, on towards the goal
        const land = p.route.lands[p.dir > 0 ? 1 : 0];
        Object.assign(p, land.track);
        p.route = land.track;
        p.walkAt = -1;
        t = land.t;
        p.dir = (p.goalX - p.x) * p.ux + (p.goalZ - p.z) * p.uz >= 0 ? 1 : -1;
        p.nextRoute = null;
      } else if (p.nextRoute) {
        const leg = p.nextRoute[p.nextLeg++];
        Object.assign(p, leg.track);
        p.route = leg.track;
        p.walkAt = -1;
        p.dir = leg.dir;
        t = p.dir > 0 ? 0 : p.len;
        p.t = t;
        if (p.node) atCurb(p); // later arrivals this frame must see the newly occupied entrance
        if (p.nextLeg === p.nextRoute.length) p.nextRoute = null;
      } else if (!avoiding && p.route && p.route.stub && !nearView(p.x, p.z, 2, PED_SPAWN_DISTANCE)) {
        p.placed = false; // (off a midblock crossing's stub, out of sight: gone on)
        return;
      } else if (!avoiding) {
        p.dir = -p.dir;
        p.walkAt = -1;
        p.v = 0;
        p.pause = TURN_TIME;
      }
    }
    p.t = t;
    const dodgeStep = (diving || p.dodgeTarget ? PED_DODGE_SPEED : 1.8) * dt;
    p.dodge += clamp(p.dodgeTarget - p.dodge, -dodgeStep, dodgeStep);
    if (crowdOn) {
      if (p.sepRoute !== p.route) {
        // onto another track (round a corner, onto a crossing): stay where it is on the ground, as far as the new track allows
        if (p.sepRoute) {
          const lat = (p.x - (p.ax + p.ux * t)) * p.uz - (p.z - (p.az + p.uz * t)) * p.ux - p.dodge;
          p.sep = Math.abs(lat) < 1.4 ? clamp(lat, -1, 1) : 0;
        }
        p.sepRoute = p.route;
        if (p.spotRoute !== p.route) p.sepHome = 0;
        p.sepTarget = p.sepHome;
        p.sepHold = 0;
      }
      if ((p.node || p.mid) && !p.waiting && t > 0.8 && t < p.len - 0.8) {
        // (stepping off the curb: into the crossing's width before the road, quickly enough)
        const cs = crossCentre(p);
        p.sepTarget = cs === null ? clamp(p.sepTarget, -0.6, 0.6) : clamp(p.sepTarget, cs - CROSS_HALF, cs + CROSS_HALF);
      }
      crowdLib.easeSep(p, dt, p.sepLock && clock >= p.pushedUntil ? crowdLib.TUNE.SEP_RATE_WAIT : (p.node || p.mid) && !p.waiting ? 1.8 : crowdLib.TUNE.SEP_RATE);
      p.faceNow += ((p.waiting ? p.face : 0) - p.faceNow) * Math.min(1, dt * 3);
    }
    const lateral = crowdOn ? p.dodge + p.sep : p.dodge;
    p.x = p.ax + p.ux * t + p.uz * lateral;
    p.z = p.az + p.uz * t - p.ux * lateral;
    if (p.mid) {
      if (t > KERB && t < p.len - KERB) markMid(p, true);
      else if (p.waiting) markMid(p, false);
    }
    if (p.node && ((t > KERB && t < p.len - KERB) || (p.waiting && walkOn(p.node, p.side)))) {
      p.coord = p.x * p.clx + p.z * p.clz; // (along its crosswalk's axis, like laneCoord)
      if (!p.node.walkers.length) walkedNodes.push(p.node);
      p.node.walkers.push(p);
    }
  }

  function endConversation(conversation) {
    for (const p of [conversation.a, conversation.b]) {
      p.conversation = null;
      p.socialTime = clock + 30 + Math.random() * 60;
    }
    conversation.remaining = 0;
  }

  const meetingCells = new Map();
  let nextMeeting = 0;
  function meet(dt) {
    for (const p of peds) {
      const conversation = p.conversation;
      if (!conversation || conversation.a !== p) continue;
      conversation.remaining -= dt;
      if (conversation.remaining <= 0) endConversation(conversation);
    }
    if (clock < nextMeeting) return;
    nextMeeting = clock + 1;
    meetingCells.clear();
    for (const p of peds) {
      if (!p.placed || p.node || !p.route?.edge || p.conversation || clock < p.socialTime || p.t < 6 || p.t > p.len - 6) continue;
      const ix = Math.floor(p.x / 2), iz = Math.floor(p.z / 2);
      let partner = null;
      for (let dx = -1; dx <= 1 && !partner; dx++) {
        for (let dz = -1; dz <= 1 && !partner; dz++) {
          for (const q of meetingCells.get(`${ix + dx}:${iz + dz}`) || []) {
            const distance = Math.hypot(p.x - q.x, p.z - q.z);
            if (q.conversation || p.route.block !== q.route.block || distance < 0.75 || distance > 2 || Math.random() > 0.15 || (_rocketboxHook && _rocketboxHook.twins(p, q))) continue; // (js/rocketbox-pedestrians.js: two of the same person do not stop to talk)
            partner = q;
            break;
          }
        }
      }
      if (partner) {
        p.conversation = partner.conversation = { a: p, b: partner, remaining: 6 + Math.random() * 6 };
        p.v = partner.v = 0;
      } else {
        const key = `${ix}:${iz}`;
        if (!meetingCells.has(key)) meetingCells.set(key, []);
        meetingCells.get(key).push(p);
      }
    }
  }

  // =========================================================================
  // 8. RENDERING
  // =========================================================================
  // Beyond CAR_PROXY_DISTANCE, cars use the ~250-triangle stand-in with built-in wheels instead of the full lofted
  // body + 4 separate wheel instances; vehicles outside the view frustum (with a margin for cast shadows and headlight
  // cones) are skipped altogether.
  const CAR_PROXY_DISTANCE = 90;
  const dirtyPaint = new Set();
  const dirtyState = new Set();
  let dirtyWheelStyles = false;
  const litVehicles = [];
  let litVehicleCount = 0;
  let wheelCars = 0;
  let visibleCars = 0;
  let visibleBuses = 0;
  let policeDrawn = 0;
  let updates = 0;

  function flagRange(attr, n) {
    attr.clearUpdateRanges();
    attr.addUpdateRange(0, n * attr.itemSize);
    attr.needsUpdate = true;
  }

  // 3D spinning alloy wheels & tires (left & right, front & rear), exact 1:1 ground rolling, steering front wheels.
  // The wheel geometry is modelled at baseRadius (the sedan's 0.35 m car wheel), scaled to the vehicle's radius
  function placeWheels(v, i, rotY, roll, radius, halfTrack, halfBase, leftInst, rightInst, baseRadius = 0.35) {
    const sinY = Math.sin(rotY);
    const cosY = Math.cos(rotY);
    const scale = radius / baseRadius;
    dummy.scale.set(scale, scale, scale);
    for (let w = 0; w < 2; w++) {
      const wz = w === 0 ? halfBase : -halfBase;
      dummy.rotation.set(v.wheelSpin + w * 0.55, rotY + (w === 0 ? v.steer : 0), roll, 'YXZ');
      dummy.position.set(v.x - halfTrack * cosY + wz * sinY, (v.y || 0) + radius - (v.grade || 0) * wz, v.z + halfTrack * sinY + wz * cosY);
      dummy.updateMatrix();
      leftInst.setMatrixAt(i * 2 + w, dummy.matrix);

      dummy.position.set(v.x + halfTrack * cosY + wz * sinY, (v.y || 0) + radius - (v.grade || 0) * wz, v.z - halfTrack * sinY + wz * cosY);
      dummy.updateMatrix();
      rightInst.setMatrixAt(i * 2 + w, dummy.matrix);
    }
  }

  // Lamp state for the car & bus materials: brake lights while slowing down or standing, the turn signal on the side
  // v is heading for (left = +x)
  function writeLampState(v, array, o) {
    const blinkOn = v.blink !== 0 && (clock + v.blinkPhase) % 0.8 <= 0.4;
    array[o] = v.acc < -0.8 || v.speed < 0.3 ? 1 : 0;
    array[o + 1] = blinkOn && v.blink < 0 ? 1 : 0;
    array[o + 2] = blinkOn && v.blink > 0 ? 1 : 0;
  }

  function renderCar(c) {
    const rotY = c.yaw + c.yawOffset;
    const sinY = Math.sin(rotY);
    const cosY = Math.cos(rotY);
    const spec = BODY_SPECS[c.bodyType];
    const forwardDist = (c.x - c.prevX) * sinY + (c.z - c.prevZ) * cosY;
    const rawStep = forwardDist / spec.wheelRadius;
    c.wheelSpin = (c.wheelSpin + Math.sign(rawStep) * Math.min(Math.abs(rawStep), 0.48)) % (Math.PI * 2);
    if (hasView && !visible(c.x, c.z, 18)) return;

    const near = Math.hypot(c.x - focusX, c.z - focusZ) < CAR_PROXY_DISTANCE;
    const bodyInst = near ? bodies[c.bodyType].near : bodies[c.bodyType].far;
    const slot = bodyInst.count++;

    dummy.position.set(c.x, c.y || 0, c.z);
    dummy.rotation.set(c.pitch + (c.grade || 0), rotY, c.roll, 'YXZ');
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    bodyInst.setMatrixAt(slot, dummy.matrix);
    if (c.isPolice) policeLightbarInst.setMatrixAt(policeDrawn++, dummy.matrix);

    const attrs = bodyInst.geometry.attributes;
    const paint = attrs.paintColor.array;
    const o3 = slot * 3;
    if (paint[o3] !== c.paint[0] || paint[o3 + 1] !== c.paint[1] || paint[o3 + 2] !== c.paint[2]) {
      paint[o3] = c.paint[0];
      paint[o3 + 1] = c.paint[1];
      paint[o3 + 2] = c.paint[2];
      dirtyPaint.add(bodyInst);
    }
    const state = attrs.carState.array;
    const o4 = slot * 4;
    const blinkOn = c.blink !== 0 && (clock + c.blinkPhase) % 0.8 <= 0.4;
    const b0 = c.acc < -0.8 || c.speed < 0.3 ? 1 : 0;
    const b1 = blinkOn && c.blink < 0 ? 1 : 0;
    const b2 = blinkOn && c.blink > 0 ? 1 : 0;
    const b3 = c.style; // livery, finish, trim & wheel style (actor-models.js carStyleCode)
    if (state[o4] !== b0 || state[o4 + 1] !== b1 || state[o4 + 2] !== b2 || state[o4 + 3] !== b3) {
      state[o4] = b0;
      state[o4 + 1] = b1;
      state[o4 + 2] = b2;
      state[o4 + 3] = b3;
      dirtyState.add(bodyInst);
    }

    // Soft Under-Car Contact Shadow (AO) stays flat on the asphalt, sized to the body kind
    const visIdx = visibleCars++;
    const [shadowW, shadowL, shadowZ] = bodies[c.bodyType].shadow;
    dummy.rotation.set(c.grade || 0, rotY, 0, 'YXZ');
    dummy.position.set(c.x + sinY * shadowZ, (c.y || 0) + 0.018, c.z + cosY * shadowZ);
    dummy.scale.set(shadowW, 1.0, shadowL);
    dummy.updateMatrix();
    carShadowInst.setMatrixAt(visIdx, dummy.matrix);

    const dxCam = c.x - camX;
    const dzCam = c.z - camZ;
    const distSq = dxCam * dxCam + dzCam * dzCam + camY * camY;
    if (distSq < MAX_LIGHT_DIST_SQ) {
      const d = Math.sqrt(distSq);
      const forwardDot = dxCam * camFwdX + dzCam * camFwdZ;
      const effDist = d + Math.max(0, 5.0 - forwardDot) * 3.2;
      if (effDist < MAX_LIGHT_DIST) {
        c._camDistSq = distSq;
        c._effDist = effDist;
        c._sinY = sinY;
        c._cosY = cosY;
        c._braking = b0;
        litVehicles[litVehicleCount++] = c;
      }
    }

    if (near) {
      const wi = wheelCars * 2;
      const ws = carWheelStyles.array;
      if (ws[wi] !== c.style || ws[wi + 1] !== c.style) {
        ws[wi] = ws[wi + 1] = c.style;
        dirtyWheelStyles = true;
      }
      placeWheels(c, wheelCars++, rotY, c.roll, spec.wheelRadius, spec.wheelX, spec.wheelZ, carWheelLeftInst, carWheelRightInst);
    }
  }

  function renderBus(b) {
    const rotY = b.yaw + b.yawOffset;
    const sinY = Math.sin(rotY);
    const cosY = Math.cos(rotY);
    const forwardDist = (b.x - b.prevX) * sinY + (b.z - b.prevZ) * cosY;
    const rawStep = forwardDist / BUS_SPEC.wheelRadius;
    b.wheelSpin = (b.wheelSpin + Math.sign(rawStep) * Math.min(Math.abs(rawStep), 0.48)) % (Math.PI * 2);
    if (hasView && !visible(b.x, b.z, 22)) return;

    const i = visibleBuses++;
    dummy.position.set(b.x, (b.y || 0) + 0.018, b.z);
    dummy.rotation.set(b.grade || 0, rotY, 0, 'YXZ');
    dummy.scale.set(2.92, 1.0, 12.1);
    dummy.updateMatrix();
    busShadowInst.setMatrixAt(i, dummy.matrix);

    // Lofted Bus Body is defined in ground-relative Y (0.36m skirt to 3.0m roof crown)
    dummy.position.set(b.x, b.y || 0, b.z);
    dummy.rotation.set(b.pitch + (b.grade || 0), rotY, b.roll, 'YXZ');
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    busBodyInst.setMatrixAt(i, dummy.matrix);
    busHeaderInst.setMatrixAt(i, dummy.matrix);
    busSignRows.array[i] = b.route ? b.route.signRow : 0;
    writeLampState(b, busStates.array, i * 4);

    const dxCam = b.x - camX;
    const dzCam = b.z - camZ;
    const distSq = dxCam * dxCam + dzCam * dzCam + camY * camY;
    if (distSq < MAX_LIGHT_DIST_SQ) {
      const d = Math.sqrt(distSq);
      const forwardDot = dxCam * camFwdX + dzCam * camFwdZ;
      const effDist = d + Math.max(0, 5.0 - forwardDot) * 3.2;
      if (effDist < MAX_LIGHT_DIST) {
        b._camDistSq = distSq;
        b._effDist = effDist;
        b._sinY = sinY;
        b._cosY = cosY;
        b._braking = b.acc < -0.8 || b.speed < 0.3 ? 1 : 0;
        litVehicles[litVehicleCount++] = b;
      }
    }

    placeWheels(b, i, rotY, 0, BUS_SPEC.wheelRadius, BUS_SPEC.wheelX, BUS_SPEC.wheelZ, busWheelLeftInst, busWheelRightInst, BUS_SPEC.wheelRadius);
  }

  function smoothDistFade(d, start, end) {
    const t = clamp((end - d) / (end - start), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function updateTrafficLights() {
    litVehicles.length = litVehicleCount;
    if (litVehicleCount > 1) {
      litVehicles.sort((a, b) => a._effDist - b._effDist);
    }

    const glow = cityUniforms && cityUniforms.uInteriorGlow ? cityUniforms.uInteriorGlow.value : 0.48;
    // Front headlights are off during Midday (0.24) & Golden Hour (0.48); fade in smoothly for Dusk (1.25) & Night (1.55)
    const beamScale = clamp((glow - 0.60) * 1.45, 0.0, 1.28);
    const tailScale = clamp(0.18 + glow * 0.66, 0.24, 1.22);

    const maxDualVehicles = HEADLIGHT_POOL_SIZE >> 1;
    const vehCutoff = litVehicleCount > maxDualVehicles
      ? Math.min(MAX_LIGHT_DIST, litVehicles[maxDualVehicles]._effDist)
      : MAX_LIGHT_DIST;
    let spotUsed = 0;
    if (beamScale > 0.001) {
      for (let i = 0; i < litVehicleCount && spotUsed + 2 <= HEADLIGHT_POOL_SIZE; i++) {
        const v = litVehicles[i];
        const fade = smoothDistFade(v._effDist, vehCutoff * 0.62, vehCutoff);
        if (fade <= 0.001) continue;
        const spec = v.bus ? BUS_SPEC : BODY_SPECS[v.bodyType];
        const fullReach = HEADLIGHTS.distance;
        let maxReach = fullReach;
        if (player.active && v.pAhead > 0 && v.pAhead < 30) {
          const latWeight = smoothDistFade(Math.abs(v.pRight), 2.2, 5.5);
          const clampedReach = Math.max(4.5, v.pAhead - player.halfL - 1.5);
          maxReach = fullReach + (clampedReach - fullReach) * latWeight;
        }

        const baseInt = (v.bus ? HEADLIGHTS.busIntensity : HEADLIGHTS.intensity) * beamScale * fade;
        // Match the body instance, including suspension and impact rotation.
        dummy.position.set(v.x, v.y || 0, v.z);
        dummy.rotation.set(v.pitch, v.yaw + v.yawOffset, v.roll, 'YXZ');
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        for (let side = -1; side <= 1; side += 2) {
          const spot = headlightPool[spotUsed++];
          placeVehicleHeadlight(spot, spec, side, dummy.matrix);
          spot.distance = maxReach;
          spot.intensity = baseInt;
        }
      }
    }
    for (let i = spotUsed; i < HEADLIGHT_POOL_SIZE; i++) {
      const spot = headlightPool[i];
      spot.intensity = 0;
      spot.position.set(0, -1000, 0);
    }

    // Police light bars: smoothly pulsing red / blue 360° point lights on the nearby cruisers
    let policeUsed = 0;
    for (let i = 0; i < litVehicleCount && policeUsed < POLICE_LIGHT_POOL_SIZE; i++) {
      const v = litVehicles[i];
      if (!v.isPolice || v._effDist >= 88) continue;
      const fade = smoothDistFade(v._effDist, 52, 88);
      if (fade <= 0.001) continue;
      const wave = Math.sin((clock + v.blinkPhase) * Math.PI * 6.0);
      const redPhase = wave >= 0;
      const pulse = 0.35 + 0.65 * Math.abs(wave);
      const side = redPhase ? -0.36 : 0.36;
      const pt = policeLightPool[policeUsed++];
      pt.color.setHex(redPhase ? 0xff1828 : 0x1868ff);
      pt.position.set((v.x + side * v._cosY - 0.25 * v._sinY), (v.y || 0) + 1.85, v.z - side * v._sinY - 0.25 * v._cosY);
      pt.distance = 12.0;
      pt.intensity = 42.0 * tailScale * fade * pulse;
    }
    for (let i = policeUsed; i < POLICE_LIGHT_POOL_SIZE; i++) {
      const pt = policeLightPool[i];
      pt.intensity = 0;
      pt.position.set(0, -1000, 0);
    }
  }

  // Walking surface around a pedestrian: sidewalks are 0.22 m above the road, and crosswalk tracks start and end
  // with 2 m of sidewalk (the rig steps down and up the curbs)
  const SIDEWALK_Y = 0.22;
  const CROSSWALK_Y = 0.012;
  // (down a road cut's sidewalks too: city-config.js cutAt, Strachan Ave under the railway)
  const cutAt = window.CITY.cutAt || (() => 0);
  function pedGround(p, x, z) {
    if (p.knock) return groundAt(x, z); // thrown off its track: the sidewalk or the road
    if (!p.node) return SIDEWALK_Y + cutAt(x, z);
    const t = (x - p.ax) * p.ux + (z - p.az) * p.uz;
    return (t > 2 && t < p.len - 2 ? CROSSWALK_Y : SIDEWALK_Y) + cutAt(x, z);
  }

  // Visible people (and hidden ones within footstep range) advance their gait; only those the camera may see (or whose
  // shadow it may see) solve their bone transforms and are drawn, the far ones with the light LOD. A hidden person more
  // than 50 m away skips the gait entirely and re-plants its feet when it next comes into view (mrdoob, Slop New York
  // 1fe128d).
  function renderPed(p, dt) {
    const draw = !hasView || visible(p.x, p.z, 7);
    const diveTime = clock - p.diveStart;
    const diving = diveTime < PEDESTRIAN_DIVE_DURATION;
    const dx = p.x - focusX, dz = p.z - focusZ;
    const distSq = dx * dx + dz * dz;
    if (!draw && !diving && distSq > 2500) {
      p.rig.placed = false;
      return;
    }
    const partner = p.conversation && (p.conversation.a === p ? p.conversation.b : p.conversation.a);
    const sideStep = p.dodgeTarget - p.dodge;
    const heading = diving ? p.diveHeading : partner ? Math.atan2(partner.x - p.x, partner.z - p.z)
      : Math.abs(sideStep) > 0.01 ? Math.atan2(p.uz * Math.sign(sideStep), -p.ux * Math.sign(sideStep))
      : Math.atan2(p.ux * p.dir, p.uz * p.dir) + (p.faceNow || 0);
    p.rig.update(dt, p.x, p.z, heading, pedGround, p, 0, draw, diving ? diveTime : -1);
    if (draw && typeof crowdDebug !== 'undefined' && crowdDebug && !diving && !p.knock) crowdMeasure(p);
    if (!draw) return;
    // (js/rocketbox-pedestrians.js: this walker may be a Rocketbox avatar, drawn there)
    if (typeof _rocketbox !== 'undefined' && _rocketbox && _rocketbox.claim(p, Math.sqrt(distSq))) return;
    pedCrowd.add(p.rig, Math.sqrt(distSq));
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Knocked down by the player (aalghooneh/slop-toronto 0557fbb & 26da63c, MIT): a pedestrian the car (or bicycle) runs into goes limp as a ragdoll (pedestrians.js):
  // the bumper sweeps the legs from under them, the body folds onto the bonnet, rolls up the windscreen or off to the
  // side and comes down in the road, where it slides to a stop. They lie there a few seconds, get up and walk back to
  // where they were going. Below ~10 km/h they only stumble out of the way. The vehicle loses the momentum it hands over.
  // ---------------------------------------------------------------------------------------------------------------
  const PED_MASS = 75;
  const groundAt = (x, z) => (blockAt(x, z) ? SIDEWALK_Y : 0) + cutAt(x, z);
  // The player's car as a solid for the ragdoll: its body's top along its length (bumper & bonnet, the windscreen's
  // slope, the roof, the tailgate), particles inside pushed out the shortest way
  function carBodyTop(along) {
    if (along > 1.15) return 0.98;
    if (along > 0.35) return 0.98 + ((1.15 - along) / 0.8) * 0.64;
    return along > -1.7 ? 1.62 : 1.15;
  }
  function pushOffCar(pt) {
    const pe = player.entity;
    if (!pe || pe.type !== 'car') return false;
    const sn = Math.sin(pe.heading || 0), cs = Math.cos(pe.heading || 0);
    const dx = pt.x - pe.position.x, dz = pt.z - pe.position.z;
    let across = dx * cs - dz * sn;
    let along = dx * sn + dz * cs;
    const hw = player.halfW, hl = player.halfL;
    if (Math.abs(across) > hw || Math.abs(along) > hl) return false;
    const top = pe.position.y + carBodyTop(along);
    if (pt.y > top) return false;
    const up = top - pt.y, side = hw - Math.abs(across), end = hl - Math.abs(along);
    if (up <= side && up <= end) pt.y = top;
    else if (side <= end) across = Math.sign(across || 1) * hw;
    else along = Math.sign(along || 1) * hl;
    pt.x = pe.position.x + cs * across + sn * along;
    pt.z = pe.position.z - sn * across + cs * along;
    return true;
  }

  function knockDown(p) {
    if (!player.active || p.knock) return;
    const pe = player.entity;
    if (pe.type !== 'car' && pe.type !== 'cyclist') return;
    const dx = p.x - pe.position.x, dz = p.z - pe.position.z;
    if (Math.abs(dx) > 4 || Math.abs(dz) > 4) return;
    const h = pe.heading || 0;
    const sn = Math.sin(h), cs = Math.cos(h);
    const across = dx * cs - dz * sn;
    const along = dx * sn + dz * cs;
    const r = 0.28;
    if (Math.abs(across) > player.halfW + r || Math.abs(along) > player.halfL + r) return;
    const vx = player.vx, vz = player.vz;
    const speed = Math.hypot(vx, vz);
    // which way is out of the vehicle's body (its shallower side)
    const outA = player.halfW + r - Math.abs(across), outL = player.halfL + r - Math.abs(along);
    let nx, nz;
    if (outA < outL) { const s = Math.sign(across) || 1; nx = cs * s; nz = -sn * s; }
    else { const s = Math.sign(along) || 1; nx = sn * s; nz = cs * s; }
    p.avoidUntil = 0;
    p.dodge = p.dodgeTarget = 0;
    p.diveStart = -Infinity;
    p.resumeDir = 0;
    const bike = pe.type === 'cyclist';
    const fall = speed > (bike ? 4.5 : 2.8);
    p.v = 0;
    p.waiting = false;
    if (p.conversation) endConversation(p.conversation);
    if (fall) {
      if (!p.rig.placed) p.rig.reset(p.x, p.z, Math.atan2(p.ux * p.dir, p.uz * p.dir), pedGround, p); // skipped its gait far off
      p.rig.solve(); // (its pose, even if it was out of sight)
      p.rag ??= new PersonRagdoll();
      // the legs go with the bumper, the upper body is left behind and folds over it
      const legs = bike ? 0.7 : 1.0, body = bike ? 0.45 : 0.3;
      p.rag.start(p.rig, vx * body + nx * 0.8, 0.6 + speed * (bike ? 0.04 : 0.09), vz * body + nz * 0.8,
        vx * legs + nx * 0.4, vz * legs + nz * 0.4);
      p.knock = { phase: 'rag', time: 0, still: 0, yaw: p.rig.yaw, x: p.x, z: p.z, car: !bike };
    } else {
      // a stumble: shoved clear, staggering a couple of steps
      p.x += nx * Math.min(outA, outL);
      p.z += nz * Math.min(outA, outL);
      p.knock = { phase: 'stumble', time: 0, x: p.x, z: p.z, vx: vx * 0.6 + nx * 1.6, vz: vz * 0.6 + nz * 1.6, yaw: p.rig.yaw };
    }
    // the vehicle hands over the momentum it gives the pedestrian
    const mass = bike ? 90 : 1800;
    if (typeof pe.speed === 'number') pe.speed *= 1 - Math.min(0.5, PED_MASS / (mass + PED_MASS));
    if (!bike) pe.takeHit?.(speed * 0.25);
  }

  // One step of a knocked-down pedestrian; false once it is back on its feet where it left its walk
  function updateKnock(p, dt) {
    const k = p.knock;
    k.time += dt;
    if (k.phase === 'rag') {
      // the car's body only matters while it is still about (it may drive off, or stop with the person on it)
      p.rag.step(dt, groundAt, k.car && k.time < 3 ? pushOffCar : null);
      k.x = p.rag.x;
      k.z = p.rag.z;
      k.still = p.rag.speed < 0.35 ? k.still + dt : 0;
      if (k.still > 0.8 || k.time > 10) { k.phase = 'down'; k.time = 0; }
    } else if (k.phase === 'down') {
      if (k.time > 2.5 + (p.speed % 0.1) * 15) {
        // gets up facing the way its head lay
        k.phase = 'up';
        k.time = 0;
        p.rag.apply(p.rig);
        k.saved = Float32Array.from(p.rig.pose);
        const P = p.rag.pos;
        k.yaw = Math.atan2(P[9] - P[0], P[11] - P[2]); // pelvis -> crown
      }
    } else if (k.phase === 'up') {
      if (k.time > 1.3) { k.phase = 'return'; k.time = 0; }
    } else if (k.phase === 'stumble') {
      const v = Math.hypot(k.vx, k.vz);
      const slow = Math.max(0, v - 7.5 * dt);
      k.vx = v ? (k.vx * slow) / v : 0;
      k.vz = v ? (k.vz * slow) / v : 0;
      k.x += k.vx * dt;
      k.z += k.vz * dt;
      if (k.time > 0.7 && !slow) { k.phase = 'return'; k.time = 0; }
    }
    if (k.phase === 'return') {
      // walks back to its place on its way
      const tx = p.ax + p.ux * p.t, tz = p.az + p.uz * p.t;
      const dx = tx - k.x, dz = tz - k.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.2) {
        p.knock = null;
        return false;
      }
      // thrown far: it gives up on the walk back, and is placed somewhere new once out of sight
      if (k.time > 15) {
        p.knock = null;
        p.placed = false;
        return true;
      }
      const step = Math.min(d, 1.5 * dt);
      k.x += (dx / d) * step;
      k.z += (dz / d) * step;
      k.yaw = Math.atan2(dx, dz);
    }
    p.x = k.x;
    p.z = k.z;
    return true;
  }

  function renderKnocked(p, dt) {
    const k = p.knock;
    const draw = !hasView || visible(p.x, p.z, 7);
    if (k.phase === 'rag' || k.phase === 'down') {
      if (draw) p.rag.apply(p.rig);
    } else if (k.phase === 'up') {
      p.rig.reset(p.x, p.z, k.yaw, pedGround, p);
      const t = Math.min(1, k.time / 1.3);
      p.rig.blendFrom(k.saved, 1 - t * t * (3 - 2 * t));
    } else {
      p.rig.update(dt, p.x, p.z, k.yaw, pedGround, p, 0, draw);
    }
    if (!draw || (typeof _rocketbox !== 'undefined' && _rocketbox && _rocketbox.claim(p, Math.hypot(p.x - focusX, p.z - focusZ)))) return;
    pedCrowd.add(p.rig, Math.hypot(p.x - focusX, p.z - focusZ));
  }

  function updateSparks(dt) {
    let count = 0;
    for (let s = 0; s < MAX_SPARKS; s++) {
      const sp = sparks[s];
      if (sp.life > 0) {
        sp.life -= dt;
        sp.vy -= 22.0 * dt;
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        sp.z += sp.vz * dt;
        if (sp.y < 0.03) {
          sp.y = 0.03;
          sp.vy = Math.abs(sp.vy) * 0.45;
          sp.vx *= 0.78;
          sp.vz *= 0.78;
        }
        const tLife = Math.max(0, sp.life / sp.maxLife);
        const spdXZ = Math.hypot(sp.vx, sp.vz) || 0.001;
        const yawSp = Math.atan2(sp.vx, sp.vz);
        const pitchSp = -Math.atan2(sp.vy, spdXZ);
        dummy.position.set(sp.x, sp.y, sp.z);
        dummy.rotation.set(pitchSp, yawSp, 0, 'YXZ');
        dummy.scale.set(tLife, tLife, Math.max(0.4, Math.min(2.2, spdXZ * 0.16)) * tLife);
        dummy.updateMatrix();
        sparkInst.setMatrixAt(count++, dummy.matrix);
      }
    }
    // Keep one degenerate instance for shader warm-up, then hide the empty pool and stop uploading it.
    sparkInst.visible = count > 0 || updates <= 2;
    if (count === 0 && updates <= 2) sparkInst.setMatrixAt(count++, zero);
    sparkInst.count = count;
    if (count > 0) flagRange(sparkInst.instanceMatrix, count);
  }

  // =========================================================================
  // 9. UPDATE
  // =========================================================================
  let lastFocusX = Infinity;
  let lastFocusZ = Infinity;
  // The cars and people come in over `seconds` (game time) instead of all in one frame: the late build starts the system when everything it
  // needs is built, and the first update placed every car and person at once (a 100 ms frame on the phone profile, and the whole street
  // empty the frame before). The share placed grows from none to all; where they stand is as always (round the player, out of view).
  let rampLen = 0, rampT0 = null;
  function startRamp(seconds, x, z) {
    rampLen = seconds;
    rampT0 = null;
    if (Number.isFinite(x) && Number.isFinite(z)) { lastFocusX = x; lastFocusZ = z; } // (where the player stands: the first update is not a jump)
  }
  let vehicleCursor = 0;
  let pedCursor = 0;

  function update(dt, elapsed, focusPos = null, playerEntity = null, activeMode = 'car', camera = null) {
    clock = elapsed;
    focusX = focusPos ? focusPos.x : 0;
    focusZ = focusPos ? focusPos.z : 140;
    // a jump of the camera (teleport, first frame): everything far away can be placed anywhere around it
    const jump = Math.hypot(focusX - lastFocusX, focusZ - lastFocusZ) > 140;
    lastFocusX = focusX;
    lastFocusZ = focusZ;
    let ramp = 1;
    if (rampLen > 0) {
      if (rampT0 === null) rampT0 = elapsed;
      ramp = clamp((elapsed - rampT0) / rampLen, 0, 1);
      if (ramp >= 1) rampLen = 0;
    }
    refreshNear();
    updateView(camera);

    // on the ground or on a flyover deck (not flying, not in the air above it)
    player.active = Boolean(playerEntity && activeMode !== 'helicopter' &&
      playerEntity.position.y - deckHeightAt(playerEntity.position.x, playerEntity.position.z, playerEntity.position.y + 0.5, 1.0) < 2.6);
    player.y = playerEntity ? playerEntity.position.y : 0;
    if (playerEntity) {
      const heading = playerEntity.heading || 0;
      const speed = playerEntity.speed || 0;
      player.fx = Math.sin(heading);
      player.fz = Math.cos(heading);
      player.entity = playerEntity;
      player.x = playerEntity.position.x;
      player.z = playerEntity.position.z;
      player.vx = Math.sin(heading) * speed + (playerEntity.vx || 0);
      player.vz = Math.cos(heading) * speed + (playerEntity.vz || 0);
    }
    player.mode = activeMode;
    player.halfW = activeMode === 'cyclist' ? 0.35 : activeMode === 'person' ? 0.32 : 0.86;
    player.halfL = activeMode === 'cyclist' ? 0.85 : activeMode === 'person' ? 0.32 : 2.18;
    pedRange = player.active && (activeMode === 'car' || activeMode === 'cyclist')
      ? Math.hypot(player.vx, player.vz) * PED_LOOKAHEAD + player.halfL + 6 : 0;

    // 1. Cars & buses
    // Limit attempted placements, not just successes, and rotate through the pool so an awkward location
    // cannot monopolize a frame. Previous-frame lane lists protect spawn spacing; rebuild before driving.
    // (as many cars as the streets around hold at this hour, carTarget: a car that drove away is retired while there
    // are more than that, and one waiting is placed while there are fewer; the buses always run)
    const carCap = ramp < 1 ? Math.round(carTarget * ramp) : carTarget;
    let budget = jump ? vehicles.length : ramp < 1 ? 8 : 4;
    let placedCars = 0;
    for (const c of cars) if (c.edge) placedCars++;
    for (let scanned = 0; scanned < vehicles.length && budget > 0; scanned++) {
      const v = vehicles[vehicleCursor];
      vehicleCursor = (vehicleCursor + 1) % vehicles.length;
      const d = v.edge ? Math.hypot(v.x - focusX, v.z - focusZ) : Infinity;
      if (d <= (jump || ramp < 1 ? NEAR_RADIUS : VEHICLE_RADIUS)) continue;
      if (!v.bus && !v.edge && placedCars >= carCap) continue;
      budget--;
      if (!v.bus && v.edge && placedCars > carCap) {
        retire(v);
        placedCars--;
        continue;
      }
      const was = !!v.edge;
      if (v.bus && busRouter) busRouter.spawn(v, jump);
      else if (spawnVehicle(v, jump || ramp < 1 ? 0 : 100, NEAR_RADIUS, !jump) && !was && !v.bus) placedCars++;
    }
    buildOccupancy();
    // the lights around the player see who waits, then step (the rest keep their coordinated timing: nothing to do)
    detectSignals();
    SIGNALS.step(elapsed, dt, nearJunctions);
    for (const m of bodyMeshes) m.count = 0;
    dirtyWheelStyles = false;
    litVehicleCount = 0;
    wheelCars = 0;
    visibleCars = 0;
    visibleBuses = 0;
    policeDrawn = 0;
    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      if (!v.edge) continue;

      v.prevX = v.x;
      v.prevZ = v.z;
      relateToPlayer(v);
      react(v, dt);
      drive(v, dt);
      locate(v);
      knock(v, dt);
      pose(v, dt);
    }
    if (player.active) {
      for (const v of vehicles) if (v.edge && Math.abs((v.y || 0) - player.y) < 2.5) collideWithPlayer(v);
    }
    collideTraffic();
    for (const v of vehicles) {
      if (!v.edge) continue;
      if (v.bus) renderBus(v);
      else renderCar(v);
    }
    const hideEmpty = ++updates > 2;
    for (const m of bodyMeshes) {
      const n = m.count;
      m.visible = n > 0 || !hideEmpty;
      if (n === 0) {
        if (!hideEmpty) {
          m.setMatrixAt(0, zero);
          m.count = 1;
          flagRange(m.instanceMatrix, 1);
        }
        continue;
      }
      flagRange(m.instanceMatrix, n);
      if (dirtyPaint.has(m)) flagRange(m.geometry.attributes.paintColor, n);
      if (dirtyState.has(m)) flagRange(m.geometry.attributes.carState, n);
    }
    dirtyPaint.clear();
    dirtyState.clear();
    const syncInst = (inst, n) => {
      inst.visible = n > 0 || !hideEmpty;
      if (n === 0) {
        if (!hideEmpty) {
          inst.setMatrixAt(0, zero);
          inst.count = 1;
          flagRange(inst.instanceMatrix, 1);
        } else {
          inst.count = 0;
        }
        return;
      }
      inst.count = n;
      flagRange(inst.instanceMatrix, n);
    };
    syncInst(carWheelLeftInst, wheelCars * 2);
    syncInst(carWheelRightInst, wheelCars * 2);
    if (dirtyWheelStyles && wheelCars > 0) flagRange(carWheelStyles, wheelCars * 2);
    syncInst(carShadowInst, visibleCars);
    syncInst(policeLightbarInst, policeDrawn);
    syncInst(busBodyInst, visibleBuses);
    syncInst(busHeaderInst, visibleBuses);
    syncInst(busWheelLeftInst, visibleBuses * 2);
    syncInst(busWheelRightInst, visibleBuses * 2);
    syncInst(busShadowInst, visibleBuses);
    if (visibleBuses > 0) flagRange(busStates, visibleBuses);
    if (visibleBuses > 0 && busSigns) flagRange(busSignRows, visibleBuses);
    updateTrafficLights();

    // 2. Pedestrians
    for (const n of walkedNodes) n.walkers.length = 0;
    walkedNodes.length = 0;
    // (as many people as the City counts around here at this hour, pedTarget: someone who walked away is gone while
    // there are more, and someone new appears while there are fewer)
    const pedCap = ramp < 1 ? Math.round(pedTarget * ramp) : pedTarget;
    let pedBudget = jump ? NUM_PEDS : ramp < 1 ? 12 : 6;
    let placedPeds = 0;
    for (const p of peds) if (p.placed) placedPeds++;
    for (let scanned = 0; scanned < NUM_PEDS && pedBudget > 0; scanned++) {
      const p = peds[pedCursor];
      pedCursor = (pedCursor + 1) % NUM_PEDS;
      const d = p.placed ? Math.hypot(p.x - focusX, p.z - focusZ) : Infinity;
      if (d <= (jump || ramp < 1 ? NEAR_RADIUS : PED_RADIUS)) continue;
      if (!p.placed && placedPeds >= pedCap) continue;
      pedBudget--;
      if (p.placed && placedPeds > pedCap && !p.knock) {
        if (p.conversation) endConversation(p.conversation);
        p.placed = false;
        p.node = p.mid = null;
        placedPeds--;
        continue;
      }
      const was = p.placed;
      if (spawnPed(p, jump || ramp < 1 ? 0 : 60, jump || ramp < 1 ? NEAR_RADIUS : 280, !jump) && !was) placedPeds++;
    }
    for (const p of peds) if (p.placed) avoidPlayer(p);
    meet(dt);
    gatherCurbs();
    for (const c of nearMids) {
      c.onNow = 0;
      c.waitNow = false;
    }
    pedCrowd.begin();
    _rocketbox = _rocketboxHook ? _rocketboxHook.begin() : null;
    crowdBegin(dt);
    for (let i = 0; i < NUM_PEDS; i++) {
      const p = peds[i];
      if (!p.placed) continue;
      knockDown(p);
      if (p.knock && updateKnock(p, dt)) {
        if (p.knock) renderKnocked(p, dt);
        continue;
      }
      if (crowdOn) crowdSteer(p, i);
      walk(p, dt);
      if (!p.placed) continue;
      renderPed(p, dt);
    }
    pedCrowd.end();
    if (crowdDebug) crowdCountOverlaps();
    if (_rocketbox) _rocketbox.end(dt);
    for (const c of nearMids) {
      c.on = c.onNow;
      c.active = c.onNow > 0 || c.waitNow;
      if (c.kind === 'pxo') window.CITY.PXO_ACTIVE[c.i] = c.active ? 1 : 0;
    }

    // 3. Collision sparks, including the player's own impacts against buildings
    if (playerEntity && playerEntity.lastCollisionSpark) {
      const bs = playerEntity.lastCollisionSpark;
      spawnCollisionSparks(bs.x, bs.y, bs.z, bs.nx, bs.nz, bs.speed);
      playerEntity.lastCollisionSpark = null;
    }
    updateSparks(dt);
  }

  // The sidewalk lines and the crosswalk tracks of the streets round (x, z), built a few at a time: the people who appear there in the first
  // frames would build them then (each a few milliseconds, a hundred of them in one frame). The page runs this before the first update
  // when it builds the system after its first frame (js/late-build.js)
  function* warmSteps(x, z, radius = NEAR_RADIUS + 10) {
    const r2 = radius * radius;
    for (const e of edges) {
      // (the street's nearest point to (x, z), as refreshNear does: the streets the people will be put on)
      const s = clamp((x - e.sx) * e.dx + (z - e.sz) * e.dz, 0, e.len);
      const mx = e.sx + e.dx * s - x, mz = e.sz + e.dz * s - z;
      if (mx * mx + mz * mz > r2 || (e.h0 || 0) > 2 || (e.h1 || 0) > 2) continue;
      yield 'along';
      yield* pedRoutes.alongSteps(e);
    }
    for (const n of nodes) {
      if (!n.signal || (n.x - x) * (n.x - x) + (n.z - z) * (n.z - z) > r2) continue;
      yield 'across';
      pedRoutes.across(n);
    }
  }

  yield* setHourSteps(hour);
  return {
    group,
    update,
    warmSteps,
    startRamp, // main.js: the late build's cars and people come in over a few seconds
    setHour, // main.js: the time of day (hours) the City's volumes are read at
    getHour: () => hour, // (roadworks.js: the hour the road works start at)
    pedRoutes, // (pedestrian-signals.js: the crosswalks people use)
    whyWaiting, // (tools/traffic-measure.js)
    pedWhy(p) { // (tools/pedcol: why does this person still wait at the curb)
      if (!p.node) return { mid: !!p.mid };
      return { walk: walkOn(p.node, p.side), walkAt: +(p.walkAt - clock).toFixed(2), crossing: p.node.crossing[p.side], mayCross: mayCross(p), s: +curbProgress(p).toFixed(2), waiting: p.waiting, room: p.crowdRoom, v: p.v, spotDepth: p.spotDepth,
        cars: vehicles.filter((v) => v.edge && v.claimed && (v.edge.to === p.node || v.move?.to === undefined || v.edge.from === p.node || (v.move && v.move.to && v.move.to.outSide !== undefined && v.edge.to === p.node))).slice(0, 4)
          .map((v) => ({ speed: +v.speed.toFixed(2), yielding: v.yielding, conn: !!v.conn, s: +(v.s || 0).toFixed(1), why: whyWaiting(v), bus: !!v.bus, x: +v.x.toFixed(1), z: +v.z.toFixed(1) })) };
    },
    placeVehicle: place, // (tools/shots/traffic-swerve.json: a car set down where a capture needs it)
    wayThrough, // streetcars.js: a vehicle inside a junction has to clear it
    get clock() { return clock; }, // (tools/pedcol/shot-helper.js: when the lights change)
    get carTarget() { return carTarget; },
    get pedTarget() { return pedTarget; },
    setCollisionListener, // audio
    setObstacles, // streetcars.js
    // transit-buses.js: the TTC's bus routes
    setBusRouter: (r) => { busRouter = r; },
    placeBus,
    retireBus,
    focus: () => ({ x: focusX, z: focusZ }),
    NEAR_RADIUS,
    signalConflicts,
    cars,
    buses,
    peds,
    network
  };
}

// ============================================================================
// AMBIENT SHORE-HIGHWAY TRAFFIC (West Side Highway, Henry Hudson Parkway, FDR Drive)
// ============================================================================
// The shore highways city-grid.js lays along both rivers are not part of the road graph, so a lighter model fills
// them: cars follow each lane's centre line and keep their distance with the IDM. Nobody changes lanes, so the order
// in a lane never changes and every car's leader is simply the next one (cyclically: cars dip below the deck at the
// end of a lane as if into an underpass and come back up at its start; West St and the FDR's lanes are joined through
// the Battery Park Underpass, lane points well below ground). Cars queue behind the player standing or
// driving in their lane. Within HWY_NEAR_LOD m of the camera they use the full model with wheels and cast shadows,
// up to HWY_MID_LOD m a wheel-less body, further out a coarse ~250-triangle lofted proxy; beyond HWY_FAR_CULL m (or well behind
// the camera) they aren't drawn.
const HWY_DRIVER = { a: 1.6, b: 2.8, T: 1.3, s0: 3.0 };
const HWY_CAR_LEN = 4.6;
const HWY_NEAR_LOD = 170;
const HWY_MID_LOD = 450;
const HWY_FAR_CULL = 1600;
const HWY_RAMP = 32; // the dip at the lane ends: 2.4 m down over this many metres

function createHighwayTraffic(scene, lanes) {
  const group = new THREE.Group();
  group.name = 'HighwayTraffic';
  scene.add(group);
  const KINDS = Object.keys(CAR_KINDS);
  // [paint, style]: solid (S) or metallic (M) paint; the vans' fleet colours with black plastic trim (blackout)
  const S = carStyleCode();
  const M = carStyleCode({ metallic: 1 });
  const VAN = carStyleCode({ trim: 2 });
  const VAN_M = carStyleCode({ metallic: 1, trim: 2 });
  const PALETTES = {
    taxi: [[0xeef0f2, S]],
    sedan: [[0x1c2026, M], [0xcfd6de, M], [0x1d3b6c, M], [0x52575e, M], [0x6e1f24, M], [0x8a8f96, M], [0xe9ecef, S]],
    suv: [[0x16191e, M], [0xf0f3f7, M], [0x3a434d, M], [0x28382e, M], [0xbec6cf, M], [0x5b2a2a, M]],
    minivan: [[0xf0f2f5, M], [0xaab2bb, M], [0x4a5058, M], [0x26354f, M]],
    pickup: [[0x14171b, M], [0xf2f3f5, S], [0x9da4ab, M], [0x8f1a1d, S]],
    van: [[0xf4f5f6, VAN], [0xb9c0c7, VAN_M], [0x15181c, VAN_M]]
  };
  let seed = 20240917;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  // Lanes: arc length and heading at every centre-line vertex, bounds for the player test, cars every 24-74 m
  const cars = [];
  const counts = Object.fromEntries(KINDS.map((kind) => [kind, 0]));
  for (const lane of lanes) {
    const P = lane.pts;
    lane.cum = [0];
    for (let i = 1; i < P.length; i++) lane.cum.push(lane.cum[i - 1] + P[i].distanceTo(P[i - 1]));
    lane.len = lane.cum[P.length - 1];
    lane.yaw = P.map((p, i) => {
      const a = P[Math.max(0, i - 1)];
      const b = P[Math.min(P.length - 1, i + 1)];
      return Math.atan2(b.x - a.x, b.z - a.z);
    });
    lane.box = [Infinity, -Infinity, Infinity, -Infinity];
    for (const p of P) lane.box = [Math.min(lane.box[0], p.x), Math.max(lane.box[1], p.x), Math.min(lane.box[2], p.z), Math.max(lane.box[3], p.z)];
    lane.cars = [];
    for (let u = rand() * 30; u < lane.len - 12; u += 24 + rand() * 50) {
      const h = rand();
      // mostly private cars (mrdoob's a1866b7), fewer vans than in town (mrdoob's 52f84db)
      const kind = h < 0.2 ? 'taxi' : h < 0.56 ? 'sedan' : h < 0.82 ? 'suv' : h < 0.89 ? 'minivan' : h < 0.95 ? 'pickup' : 'van';
      const [hex, carStyle] = PALETTES[kind][Math.floor(rand() * PALETTES[kind].length)];
      const col = new THREE.Color(hex);
      const spec = BODY_SPECS[kind];
      // (float32 values, so update() can tell whether an instance slot's paint changes by comparing with the buffer)
      // (x, y, z, yaw & placed: the world pose, kept for the audio even when the car isn't drawn)
      const car = {
        lane, kind, u, v: lane.speed, acc: 0, seg: 0, placed: false, x: 0, y: -1000, z: 0, yaw: 0,
        len: spec.zFront - spec.zRear, engine: CAR_KINDS[kind].engine, style: carStyle,
        col: [Math.fround(col.r), Math.fround(col.g), Math.fround(col.b)]
      };
      lane.cars.push(car);
      cars.push(car);
      counts[kind]++;
    }
  }

  // Per body type: [near (with wheels, casts shadows), mid (wheel-less), far (lofted proxy)] instanced meshes sharing
  // the traffic's cached car material (per-instance paintColor & carState)
  const meshes = {};
  for (const kind of KINDS) {
    const spec = BODY_SPECS[kind];
    const n = Math.max(1, counts[kind]);
    meshes[kind] = [0, 1, 2].map((lod) => {
      const geo = lod === 2 ? buildCarProxyGeometry(spec) : buildCarGeometry(spec, lod === 0);
      geo.setAttribute('paintColor', new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3));
      geo.setAttribute('carState', new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4));
      const mesh = new THREE.InstancedMesh(geo, createLoftedCarMaterial(spec), n);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.castShadow = lod === 0;
      mesh.receiveShadow = true;
      group.add(mesh);
      return mesh;
    });
  }

  // Night lamp flares: a soft glow on every head- and tail-lamp, at least a couple of pixels wide, so the highways read
  // as streams of white and red lights from across the river once the lamp geometry shrinks below a pixel.
  // (flareCol is rgb + an unused w: 3-component attributes get re-padded to 4 on every upload)
  const flarePos = new Float32Array(cars.length * 4 * 4); // x, y, z, size
  const flareCol = new Float32Array(cars.length * 4 * 4); // r, g, b, -
  const flareGeo = new THREE.PlaneGeometry(1, 1);
  flareGeo.setAttribute('flarePos', new THREE.InstancedBufferAttribute(flarePos, 4));
  flareGeo.setAttribute('flareCol', new THREE.InstancedBufferAttribute(flareCol, 4));
  const flares = new THREE.Mesh(flareGeo, createCarFlareMaterial());
  flares.name = 'HighwayLampFlares';
  flares.frustumCulled = false;
  flares.visible = false;
  flares.renderOrder = 2;
  group.add(flares);
  let flareCount = 0;

  // Clustered SpotLight pool for nearby highway cars (within 105 m)
  const HWY_SPOT_POOL = 28;
  const HWY_LIGHT_DIST = 105;
  const HWY_LIGHT_DIST_SQ = HWY_LIGHT_DIST * HWY_LIGHT_DIST;
  const hwyLightsGroup = new THREE.Group();
  hwyLightsGroup.name = 'HighwayClusteredLights';
  group.add(hwyLightsGroup);

  const hwySpotPool = [];
  for (let i = 0; i < HWY_SPOT_POOL; i++) {
    const spot = createVehicleHeadlight();
    spot.position.set(0, -1000, 0);
    spot.target.position.set(0, -1001, 0);
    hwyLightsGroup.add(spot, spot.target);
    hwySpotPool.push(spot);
  }
  const hwyLitCars = [];
  let hwyLitCount = 0;
  function addFlare(px, py, pz, size, r, g, b) {
    const o = flareCount * 4;
    flarePos[o] = px;
    flarePos[o + 1] = py;
    flarePos[o + 2] = pz;
    flarePos[o + 3] = size;
    const k = flareCount * 4;
    flareCol[k] = r;
    flareCol[k + 1] = g;
    flareCol[k + 2] = b;
    flareCount++;
  }
  const flareFacing = (f) => { const t = Math.min(1, Math.max(0, (f + 0.3) / 0.9)); return t * t * (3 - 2 * t); };

  const D = HWY_DRIVER;
  const brakeTerm = 2 * Math.sqrt(D.a * D.b);
  const ease = (x) => { const t = Math.min(1, Math.max(0, x / HWY_RAMP)); return t * t * (3 - 2 * t); };
  const easeSlope = (x) => { if (x <= 0 || x >= HWY_RAMP) return 0; const t = x / HWY_RAMP; return (6 * t * (1 - t)) / HWY_RAMP; };
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const pos = new THREE.Vector3();
  const ONE = new THREE.Vector3(1, 1, 1);
  const fwd = new THREE.Vector3();
  const dirtyPaint = new Set();
  const dirtyState = new Set();
  let updates = 0;
  // Flags the first n items of an attribute for upload (static usage: once per frame, not once per render pass)
  function flagRange(attr, n) {
    attr.clearUpdateRanges();
    attr.addUpdateRange(0, n * attr.itemSize);
    attr.needsUpdate = true;
  }

  // The player's arc position and speed along `lane` if they are in it (within 2 m of the centre line and near
  // its road height, not on its underground stretches), else null
  function playerInLane(lane, pl) {
    const [x0, x1, z0, z1] = lane.box;
    if (pl.x < x0 - 3 || pl.x > x1 + 3 || pl.z < z0 - 3 || pl.z > z1 + 3) return null;
    const P = lane.pts;
    for (let i = 0; i + 1 < P.length; i++) {
      if (P[i].y < -1 && P[i + 1].y < -1) continue;
      const ax = P[i].x, az = P[i].z;
      const sx = P[i + 1].x - ax, sz = P[i + 1].z - az;
      const horizontalLengthSq = sx * sx + sz * sz;
      if (horizontalLengthSq === 0) continue;
      const L = lane.cum[i + 1] - lane.cum[i];
      const t = ((pl.x - ax) * sx + (pl.z - az) * sz) / horizontalLengthSq;
      if (t < 0 || t > 1) continue;
      const y = P[i].y + (P[i + 1].y - P[i].y) * t;
      if (Math.abs(pl.y - y) >= 2.6) continue;
      if (Math.abs((pl.z - az) * sx - (pl.x - ax) * sz) / Math.sqrt(horizontalLengthSq) < 2.0) {
        // Convert horizontal progress to distance along the sloped lane, as with u above.
        return { u: lane.cum[i] + t * L, v: Math.max(0, ((pl.vx * sx + pl.vz * sz) / horizontalLengthSq) * L) };
      }
    }
    return null;
  }

  function update(dt, camera, entity, mode) {
    // 1. Car following (IDM) in every lane, the player counting as a leader
    const pl = entity && mode !== 'helicopter' ? {
      x: entity.position.x, y: entity.position.y, z: entity.position.z,
      vx: Math.sin(entity.heading || 0) * (entity.speed || 0) + (entity.vx || 0),
      vz: Math.cos(entity.heading || 0) * (entity.speed || 0) + (entity.vz || 0)
    } : null;
    for (const lane of lanes) {
      const list = lane.cars;
      const n = list.length;
      const pIn = pl ? playerInLane(lane, pl) : null;
      for (let k = 0; k < n; k++) {
        const c = list[k];
        let gap = Infinity;
        let dv = 0;
        if (n > 1) {
          const lead = list[(k + 1) % n];
          gap = lead.u - c.u;
          if (gap < 0) gap += lane.len;
          gap -= (c.len + lead.len) / 2;
          dv = c.v - lead.v;
        }
        // The player's car counts as HWY_CAR_LEN long
        if (pIn && pIn.u > c.u) {
          const playerGap = pIn.u - c.u - (c.len + HWY_CAR_LEN) / 2;
          if (playerGap < gap) {
            gap = playerGap;
            dv = c.v - pIn.v;
          }
        }
        const sStar = D.s0 + Math.max(0, c.v * D.T + (c.v * dv) / brakeTerm);
        c.acc = Math.max(-9, D.a * (1 - (c.v / lane.speed) ** 4 - (sStar / Math.max(gap, 0.1)) ** 2));
      }
      for (const c of list) {
        c.v = Math.max(0, c.v + c.acc * dt);
        c.u += c.v * dt;
        if (c.u >= lane.len) {
          c.u -= lane.len;
          c.seg = 0;
        }
      }
    }

    // 2. Instances: LOD by distance, far cars well behind the camera skipped; lamp flares at dusk & night
    const cam = camera.position;
    camera.getWorldDirection(fwd);
    for (const kind of KINDS) for (const mesh of meshes[kind]) mesh.count = 0;
    const flaresOn = cityUniforms.uInteriorGlow.value > 0.65;
    const pxAt1m = (2 * Math.tan(((camera.fov || 55) * Math.PI) / 360)) / Math.max(360, window.innerHeight || 800);
    flareCount = 0;
    hwyLitCount = 0;
    for (const c of cars) {
      const lane = c.lane;
      const cum = lane.cum;
      while (c.seg < cum.length - 2 && cum[c.seg + 1] < c.u) c.seg++;
      const i = c.seg;
      const segLen = cum[i + 1] - cum[i];
      const t = Math.min(1, Math.max(0, (c.u - cum[i]) / segLen));
      const a = lane.pts[i];
      const b = lane.pts[i + 1];
      const x = a.x + (b.x - a.x) * t;
      const z = a.z + (b.z - a.z) * t;
      const toEnd = lane.len - c.u;
      const dip = c.u < toEnd ? c.u : toEnd;
      const y = a.y + (b.y - a.y) * t - 2.4 * (1 - ease(dip));
      c.x = x; c.y = y; c.z = z; c.yaw = lane.yaw[i]; c.placed = true; // audio: the pose, drawn or not
      const dx = x - cam.x;
      const dz = z - cam.z;
      const dy = y - cam.y;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > HWY_FAR_CULL * HWY_FAR_CULL) continue;
      const lod = d2 < HWY_NEAR_LOD * HWY_NEAR_LOD ? 0 : d2 < HWY_MID_LOD * HWY_MID_LOD ? 1 : 2;
      if (lod > 0 && dx * fwd.x + dz * fwd.z < -40) continue;
      if (y < -3.6) continue; // in the Battery Park Underpass, out of sight behind the portals' screens
      const slope = (b.y - a.y) / segLen + 2.4 * easeSlope(dip) * (c.u < toEnd ? 1 : -1);
      let dYaw = lane.yaw[i + 1] - lane.yaw[i];
      if (dYaw > Math.PI) dYaw -= Math.PI * 2;
      else if (dYaw < -Math.PI) dYaw += Math.PI * 2;
      const yaw = lane.yaw[i] + dYaw * t;
      euler.set(-Math.atan(slope), yaw, 0);
      q.setFromEuler(euler);
      m4.compose(pos.set(x, y, z), q, ONE);
      const mesh = meshes[c.kind][lod];
      const slot = mesh.count++;
      m4.toArray(mesh.instanceMatrix.array, slot * 16);
      // Paint & brake lights change only when a slot changes hands or a car brakes: flagged for upload just then
      const attrs = mesh.geometry.attributes;
      const paint = attrs.paintColor.array;
      const o3 = slot * 3;
      if (paint[o3] !== c.col[0] || paint[o3 + 1] !== c.col[1] || paint[o3 + 2] !== c.col[2]) {
        paint.set(c.col, o3);
        dirtyPaint.add(mesh);
      }
      const brake = c.acc < -1.2 ? 1 : 0; // brake lights
      const state = attrs.carState.array;
      const o4 = slot * 4;
      if (state[o4] !== brake || state[o4 + 3] !== c.style) {
        state[o4] = brake;
        state[o4 + 3] = c.style;
        dirtyState.add(mesh);
      }

      if (d2 < HWY_LIGHT_DIST_SQ && dip > 1) {
        const d = Math.sqrt(d2);
        const forwardDot = dx * fwd.x + dz * fwd.z;
        const effDist = d + Math.max(0, 5.0 - forwardDot) * 3.2;
        if (effDist < HWY_LIGHT_DIST) {
          c._d2 = d2;
          c._effDist = effDist;
          c._mesh = mesh;
          c._slot = slot;
          c._brake = brake;
          hwyLitCars[hwyLitCount++] = c;
        }
      }

      // Flares (from 40 m out, full by 120 m): sprites just off the lamp faces, white at the front and red at the back,
      // brightest seen head-on / from behind, dimmed by haze
      if (!flaresOn || d2 < 1600 || dip < 1) continue;
      const d = Math.sqrt(d2);
      const sy = Math.sin(yaw);
      const cy = Math.cos(yaw);
      const facing = -(dx * sy + dz * cy) / d;
      const k = (Math.min(1, (d - 40) / 80) / (1 + (d / 2000) ** 2)) * ease(dip);
      const size = Math.max(0.6, d * pxAt1m * 3);
      const spec = BODY_SPECS[c.kind];
      for (let e = 0; e < 2; e++) {
        const front = e === 0;
        const w = k * (0.3 + 0.7 * flareFacing(front ? facing : -facing));
        const lz = front ? spec.zFront + 0.3 : spec.zRear - 0.3;
        const ly = y + (front ? spec.lamps[0] : spec.lamps[1]);
        for (let s = -1; s <= 1; s += 2) {
          const lx = s * spec.lampX[front ? 0 : 1];
          if (front) addFlare(x + lx * cy + lz * sy, ly, z - lx * sy + lz * cy, size, 4.4 * w, 4.1 * w, 3.6 * w);
          else addFlare(x + lx * cy + lz * sy, ly, z - lx * sy + lz * cy, size, 3.4 * w, 0.16 * w, 0.1 * w);
        }
      }
    }
    // Upload just the instances in use (the buffers hold every car of the kind), and nothing for empty meshes, which
    // are hidden too (an empty instanced mesh still costs a render object update in every pass). They stay visible
    // for the first couple of frames so that the shader precompile & warm-up frame (main.js) see all of them.
    const hideEmpty = ++updates > 2;
    for (const kind of KINDS) {
      for (const mesh of meshes[kind]) {
        const n = mesh.count;
        mesh.visible = n > 0 || !hideEmpty;
        if (n === 0) continue;
        flagRange(mesh.instanceMatrix, n);
        if (dirtyPaint.has(mesh)) flagRange(mesh.geometry.attributes.paintColor, n);
        if (dirtyState.has(mesh)) flagRange(mesh.geometry.attributes.carState, n);
      }
    }
    dirtyPaint.clear();
    dirtyState.clear();
    flares.visible = flareCount > 0;
    flares.count = flareCount;
    if (flareCount > 0) {
      flagRange(flareGeo.attributes.flarePos, flareCount);
      flagRange(flareGeo.attributes.flareCol, flareCount);
    }

    // Update clustered highway SpotLights (dual left/right beams for nearby cars)
    hwyLitCars.length = hwyLitCount;
    if (hwyLitCount > 1) {
      hwyLitCars.sort((a, b) => a._effDist - b._effDist);
    }
    const glow = cityUniforms && cityUniforms.uInteriorGlow ? cityUniforms.uInteriorGlow.value : 0.48;
    const beamScale = clamp((glow - 0.60) * 1.45, 0.0, 1.28);
    const maxHwyVeh = HWY_SPOT_POOL >> 1;
    const hwyCutoff = hwyLitCount > maxHwyVeh
      ? Math.min(HWY_LIGHT_DIST, hwyLitCars[maxHwyVeh]._effDist)
      : HWY_LIGHT_DIST;
    let spotUsed = 0;
    if (beamScale > 0.001) {
      for (let i = 0; i < hwyLitCount && spotUsed + 2 <= HWY_SPOT_POOL; i++) {
        const c = hwyLitCars[i];
        const t = clamp((hwyCutoff - c._effDist) / Math.max(1, hwyCutoff * 0.38), 0, 1);
        const fade = (t * t * (3 - 2 * t)) * ease(Math.min(c.u, c.lane.len - c.u));
        if (fade <= 0.001) continue;
        const spec = BODY_SPECS[c.kind];
        const baseInt = HEADLIGHTS.intensity * beamScale * fade;
        // Reuse the exact rendered transform, including the road slope and underpass dip.
        c._mesh.getMatrixAt(c._slot, m4);
        for (let side = -1; side <= 1; side += 2) {
          const spot = hwySpotPool[spotUsed++];
          placeVehicleHeadlight(spot, spec, side, m4);
          spot.intensity = baseInt;
        }
      }
    }
    for (let i = spotUsed; i < HWY_SPOT_POOL; i++) {
      const spot = hwySpotPool[i];
      spot.intensity = 0;
      spot.position.set(0, -1000, 0);
    }
  }

  return { group, update, cars, lanes };
}

Object.assign(window.CITY, { createTrafficSystem, createTrafficSystemSteps, createTrafficLights, createHighwayTraffic });
})();
