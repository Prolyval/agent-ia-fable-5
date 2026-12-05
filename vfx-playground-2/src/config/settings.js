/**
 * settings.js — the single source of truth for every tweakable value in the sandbox.
 *
 * Nothing in the renderer owns state that lives here: shaders, particle systems,
 * lights and post processing all *read* these objects every frame. That is what
 * makes the real-time editor work without rebuilding anything — mutating a field
 * is immediately visible on screen, including while the clock is paused (`P`).
 *
 * Conventions
 *  - Colours are stored as `#rrggbb` strings so lil-gui can bind them directly.
 *    Use `utils/color.js#getColor()` to read them as a cached THREE.Color.
 *  - `global` holds multipliers that scale everything at once (1 = neutral).
 *  - Per-shot blocks are keyed by their id in `ELEMENTS` (`settings.<id>`).
 */

/**
 * The cast animations shipped alongside the rig, in `public/models/<id>.fbx`.
 *
 * Every ability block carries a `castAnim` naming one of these, so each spell
 * can throw the body differently; `CharacterController` loads all of them once
 * at boot and keeps only their clips.
 */
export const CAST_ANIMATIONS = ['cast1', 'cast2', 'cast3'];

export const settings = {
  /* ------------------------------------------------------------------ */
  /* Global multipliers                                                  */
  /* ------------------------------------------------------------------ */
  global: {
    timeScale: 1.0, // slow-mo / fast forward for the whole simulation
    speed: 1.0, // eruption travel speed multiplier
    lifetime: 1.0, // ability lifetime multiplier
    glow: 1.0, // emissive multiplier fed into bloom
    shaderIntensity: 1.0, // master strength of every procedural shader effect
    noiseStrength: 1.0,
    noiseFrequency: 1.0,
    noiseSpeed: 1.0,
    turbulence: 1.0,
    randomness: 1.0, // per-instance / per-particle jitter multiplier
    particleCount: 1.0,
    particleLifetime: 1.0,
    particleSpeed: 1.0,
    particleSize: 1.0,
    emissionRate: 1.0,
    lightIntensity: 1.0,
    lightRadius: 1.0,
    distortion: 1.0,
    fresnel: 1.0,
    opacity: 1.0,
    animationSpeed: 1.0, // character animation playback rate
    cameraShake: 1.0,
    explosionIntensity: 1.0,
    adaptiveResolution: true, // dynamically scale internal render resolution to hold targetFps
    targetFps: 55 // target frame rate for adaptive resolution scaling
  },

  /* ------------------------------------------------------------------ */
  /* The aim indicator — the ground arrow drawn while a line cast arms   */
  /* ------------------------------------------------------------------ */
  aim: {
    /* --- silhouette (metres) --- */
    shaftWidth: 0.42, // half-width of the shaft
    headLength: 2.6, // length of the arrowhead
    headWidth: 1.35, // half-width at the base of the head
    round: 0.12, // corner rounding of the whole silhouette
    startOffset: 0.9, // gap between the caster and the tail of the arrow

    /* --- rendering --- */
    edge: 0.09, // outline thickness, metres
    edgeGlow: 2.6, // how hard the outline blooms
    softness: 0.06, // feather on the outer edge
    fill: 0.3, // opacity of the interior wash
    fillFalloff: 1.1, // how fast the wash fades from the axis to the edge
    opacity: 1.0,

    /* --- energy running up the shaft --- */
    stripes: 0.55, // chevrons per metre
    stripeSharp: 0.62, // 0 = soft gradient, 1 = hard bars
    stripeDepth: 0.55, // how much they modulate the fill
    scrollSpeed: 2.4, // metres/second they travel toward the tip
    pulse: 0.28, // brightness breathing
    pulseSpeed: 2.2,

    /* --- break-up --- */
    noise: 0.45, // how much noise eats into the fill
    noiseScale: 1.6, // features per metre
    noiseSpeed: 0.35,
    crystals: 0.55, // voronoi plates over the interior
    crystalScale: 2.4,

    /* --- furniture --- */
    baseRing: 0.62, // radius of the ring at the caster's feet, metres
    baseRingWidth: 0.06,
    tipGlyph: 0.9, // strength of the rosette at the impact point
    tipGlyphSize: 1.15, // radius of that rosette, metres
    tipSpin: 0.45, // revolutions/second
    rangeArc: 0.55, // brightness of the max-range cap
    reveal: 0.055, // seconds for the arrow to sweep out when armed

    /* --- colour --- */
    colorCore: '#ecfbff',
    colorEdge: '#3fb4ff',
    colorInvalid: '#ff6a5c', // shown when the target is inside `minRange`

    height: 0.035 // hover distance above the floor, metres
  },

  /* ------------------------------------------------------------------ */
  /* The far-cast indicator — the circle drawn at the target point       */
  /* ------------------------------------------------------------------ */
  zone: {
    /* --- the boundary (metres) --- */
    boundary: 0.34, // thickness of the band that *is* the footprint edge
    boundaryGlow: 0.8, // how hard it blooms
    brightness: 0.28, // overall HDR level of the circle; >0.6 blows out in bloom on 5 m circles
    boundaryBias: 0.35, // <0.5 grows the band inward, >0.5 outward
    liner: 0.05, // thin bright liner riding the inside of the band
    softness: 0.05, // feather on both lips

    /* --- the interior --- */
    fill: 0.1, // opacity of the wash inside the circle
    fillFalloff: 1.5, // >1 keeps the middle clear and crowds it to the rim
    rings: 2.0, // concentric contour rings across the radius
    ringWidth: 0.05,
    ringSpeed: 0.35, // how fast they travel outward, radii/second
    crawl: 0.75, // filaments crawling over the interior
    crawlScale: 1.3, // filaments per metre
    crawlSpeed: 0.45,
    noise: 0.4, // break-up eating into the wash
    noiseScale: 1.2,

    /* --- furniture --- */
    ticks: 24, // marks stepping around the boundary
    tickLength: 0.42, // how far they reach in, metres
    tickWidth: 0.2, // duty cycle, 0..1
    tickSpin: 0.06, // revolutions/second
    sweep: 0.3, // radar sweep brightness
    sweepSpeed: 0.4, // revolutions/second
    core: 0.5, // the mark at the exact target point
    coreSize: 0.4, // its radius, metres
    crosshair: 0.35, // four arms pointing out of the core
    crosshairLength: 1.1,
    pulse: 0.22, // brightness breathing
    pulseSpeed: 2.0,

    /* --- the reach ring at the caster --- */
    reach: 0.7, // brightness of the max-range circle, 0 hides it
    reachWidth: 0.05, // its half-width, metres
    reachDashes: 64, // dashes around it (0 = solid)
    reachDashGap: 0.42, // fraction of each dash that is gap
    reachSpin: 0.03, // revolutions/second the dashes creep
    reachLead: 0.9, // how much brighter the arc nearest the cursor is
    reachSegments: 192, // tessellation of that circle

    /* --- rendering --- */
    opacity: 1.0,
    reveal: 0.07, // seconds the circle takes to snap out when armed
    snap: 1.18, // how far past its radius it overshoots on the way out
    height: 0.035, // hover distance above the floor, metres

    /* --- colour --- */
    colorCore: '#eaf7ff',
    colorEdge: '#7c6bff',
    colorInvalid: '#ff6a5c' // shown when the target is inside `minRange`
  },

  /* ------------------------------------------------------------------ */
  /* Shared ground fissures — defaults used by FissureSystem             */
  /* ------------------------------------------------------------------ */
  fissures: {
    radius: 5.2, // how far the cracks reach, metres
    life: 6.5, // seconds before they close up
    arms: 6, // main cracks radiating from the impact
    wander: 1.6, // how hard an arm veers, radians per unit walked
    branches: 0.75, // fraction of the generated branches kept, 0..1
    branchLength: 0.85, // how far along a branch runs before its point, 0..1
    width: 0.14, // width of the open seam, metres
    heat: 1.5, // core temperature
    pulse: 1.0, // speed of the heat waves travelling along them
    growth: 9.0, // how fast the cracks race outward, metres/second
    rockSize: 0.3, // basalt heaved up along the lips, metres
    colorSeam: '#0d0907',
    colorEdge: '#ff3d10',
    colorCrack: '#ff6a12',
    colorHot: '#fff3d0',
    colorChar: '#17130f'
  },

  /* ------------------------------------------------------------------ */
  /* Character                                                           */
  /* ------------------------------------------------------------------ */
  character: {
    runeGlow: 0.3, // floor rune circle flare on cast in caster mode (showcase = 1)
    castBlendIn: 0.12, // seconds to cross-fade from the idle into the cast
    castBlendOut: 0.3, // seconds to fall back to the idle once it finishes
    turnToAim: true, // face the arrow while aiming
    turnRate: 0.0002, // fraction of the heading gap left after 1s (lower = snappier)
    castLean: 0.34, // radians the torso pitches forward on release
    castRecoil: 0.16, // metres the body is shoved back
    castSettle: 2.6 // seconds⁻¹ the lunge decays at
  },

  /* ------------------------------------------------------------------ */
  /* Arena NPC enemies — rigged targets standing around the caster       */
  /* ------------------------------------------------------------------ */
  npcs: {
    enabled: true,
    count: 6,
    minRadius: 5.0,
    radius: 13.0,
    separation: 2.4, // minimum spacing between spawned NPCs
    height: 1.78, // normalised human height, metres
    bodyRadius: 0.42,
    watch: true, // turn to watch the caster
    facingJitter: 0.45, // ±radians variation around facing the caster
    turnRate: 0.02,
    corpseTime: 4.5, // seconds ragdoll settles before dissolve burn starts
    dissolveTime: 1.3, // seconds for the TSL noise dissolve to consume the corpse
    respawnDelay: 2.0, // seconds after dissolve finishes before respawning
    hit: {
      enabled: true,
      zonePadding: 0.0, // kill radius = the spell circle itself
      impulse: 6.0, // m/s outward blast velocity
      lift: 3.4, // m/s upward launch velocity
      spin: 1.4, // height-weighted torque factor
      flashIntensity: 2.2, // emissive hit flash strength on kill
      flashDuration: 0.28 // seconds for the hit flash decay
    },
    look: {
      color: '#1b2029',
      roughness: 0.78,
      metalness: 0.15,
      rimColor: '#6fd2ff',
      rimPower: 2.6,
      rimEmissive: 1.5,
      edgeColor: '#8fe6ff',
      edgeEmissive: 6.0,
      edgeWidth: 0.12,
      dissolveDetail: 9.0
    },
    ragdoll: {
      gravity: -19.0,
      damping: 0.06,
      iterations: 7,
      brace: 0.45,
      radius: 0.075,
      friction: 0.75,
      bounce: 0.06,
      sleep: 0.03
    },
    slice: {
      enabled: false,
      height: 0.6,
      tilt: 16,
      separation: 0.09,
      split: 1.8,
      upper: { impulse: 0.78, lift: 0.72, spin: 0.55 },
      lower: { impulse: 0.22, lift: 0.1, spin: 0.2 },
      collide: {
        enabled: true,
        radius: 0.09,
        bounce: 0.2,
        friction: 0.45,
        maxPush: 0.05
      },
      interiorColor: '#2a1a14',
      interiorEmissive: 0.35,
      edgeColor: '#b9ff72',
      edgeEmissive: 4.0,
      edgeWidth: 0.014
    }
  },

  /* ================================================================== */
  /* 10 Spell Shots — tunables added per shot as effects are built       */
  /* ================================================================== */
  ink: {
    cooldown: 0.5,
    castAnim: 'cast2',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    tentacleScale: 1.0,
    coreStreakGlow: 1.02,
    sealIntensity: 1.48,
    sealSize: 3.18,
    splatterRadius: 6.2,
    washIntensity: 0.65,
    smokeOpacity: 0.90,
    goldEmberGlow: 1.32,
    lightIntensity: 0.85,
    colorInk: '#040508',
    colorIvory: '#ffe6bf',
    colorGold: '#f7b245',
    colorVermilion: '#ff1e0e',
    colorVermilionCore: '#ff5d28',
    colorWash: '#cfd5df'
  },
  horizon: {
    cooldown: 0.5,
    castAnim: 'cast3',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    bhScale: 1.0,
    bhHeight: 2.66,
    diskGlow: 1.14,
    lensStrength: 0.28,
    domeGlow: 0.96,
    floorWaveGlow: 0.76,
    ringGlow: 1.02,
    sparkGlow: 1.32,
    dustOpacity: 0.44,
    lightIntensity: 0.36,
    colorGoldCore: '#fff4d8',
    colorDiskMid: '#ff9d3b',
    colorDiskOuter: '#b83e0e',
    colorVioletCore: '#f2e6ff',
    colorVioletMid: '#8f48ff',
    colorVioletDeep: '#3b0fa8',
    colorSparkWarm: '#ffba66',
    colorSparkCool: '#58b8ff',
    colorDust: '#867663'
  },
  tempest: {
    cooldown: 0.5,
    castAnim: 'cast3',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    cloudHeight: 3.90,
    cloudTilt: 0.40,
    cloudOpacity: 0.97,
    eyeGlow: 1.12,
    rodRadius: 2.76,
    rodHeight: 2.28,
    rodGlow: 1.18,
    boltGlow: 1.02,
    floorBurstGlow: 0.88,
    scorchGlow: 0.94,
    smokeOpacity: 0.80,
    sparkGlow: 0.94,
    lightIntensity: 0.28,
    colorCloudDark: '#070b17',
    colorCloudLight: '#8090ae',
    colorEyeViolet: '#a44aff',
    colorRodCore: '#e8f0ff',
    colorRodHalo: '#4c52ff',
    colorBoltViolet: '#6444ff',
    colorBoltCyan: '#30dcff',
    colorFloorCyan: '#1adfff',
    colorScorchHot: '#ffe490',
    colorScorchMid: '#ff5a0c',
    colorScorchCool: '#961a04',
    colorSmoke: '#707d94'
  },
  paper: {
    cooldown: 0.5,
    castAnim: 'cast1',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    dragonScale: 1.0,
    craneOpacity: 1.0,
    flameGlow: 1.18,
    burstGlow: 1.08,
    floorBurstGlow: 0.96,
    scrapBurnGlow: 1.28,
    sparkGlow: 1.18,
    wispOpacity: 0.78,
    lightIntensity: 0.50,
    colorPaper: '#cfd8e8',
    colorPaperShadow: '#546884',
    colorRuneGold: '#ffca5c',
    colorFlameDeep: '#0632e0',
    colorFlameMid: '#187eff',
    colorFlameCore: '#9cecff',
    colorEmberHot: '#ffd468',
    colorEmberMid: '#ff5e08',
    colorEmberDeep: '#c82202',
    colorChar: '#1e1619'
  },
  blades: {
    cooldown: 0.5,
    castAnim: 'cast2',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    swordScale: 1.0,
    giantScale: 1.06,
    bladeGlow: 0.94,
    sigilGlow: 0.90,
    ribbonGlow: 0.88,
    starGlow: 0.98,
    domeGlow: 1.00,
    shockwaveGlow: 0.96,
    particleGlow: 1.02,
    lightIntensity: 0.21,
    colorBladeDeep: '#073c82',
    colorBladeMid: '#1fc8ff',
    colorBladeLight: '#80f4ff',
    colorEdgeWhite: '#ecffff',
    colorGoldDeep: '#62380c',
    colorGoldMid: '#d89624',
    colorGoldHot: '#ffec98',
    colorWaveDark: '#030d1d',
    colorWaveMid: '#1094dc',
    colorWaveBright: '#4aeaff'
  },
  eclipse: {
    cooldown: 0.5,
    castAnim: 'cast3',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    moonHeight: 3.16,
    moonRadius: 0.92,
    coronaGlow: 1.06,
    bladeScale: 1.18,
    bladeGlow: 1.08,
    trailGlow: 1.08,
    sigilGlow: 1.08,
    pillarGlow: 0.96,
    petalOpacity: 1.0,
    sparkGlow: 0.98,
    lightIntensity: 0.28,
    colorCore: '#ffd6cf',
    colorCrimson: '#ff0e1c',
    colorDeep: '#68000a',
    colorMoonLight: '#dce6f6',
    colorMoonDark: '#48546c',
    colorSilver: '#edf5ff',
    colorPetalBase: '#45000c',
    colorPetalMid: '#dc0a24',
    colorPetalRim: '#ff384e'
  },
  glitch: {
    cooldown: 0.5,
    castAnim: 'cast1',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    cubeScale: 1.82,
    cubeGlow: 0.88,
    beamGlow: 0.84,
    glyphGlow: 0.95,
    voxelGlow: 0.90,
    slabGlow: 0.85,
    gridGlow: 0.94,
    burstGlow: 0.80,
    sparkGlow: 1.12,
    distortStrength: 0.36,
    lightIntensity: 0.34,
    colorCyanCore: '#88fbff',
    colorCyan: '#00eaff',
    colorCyanDeep: '#006896',
    colorMagentaCore: '#ff88f2',
    colorMagenta: '#ff00d4',
    colorMagentaDeep: '#74008c',
    colorMint: '#00ff6a',
    colorGold: '#ffbe42',
    colorVoxelDark: '#050812'
  },
  sakura: {
    cooldown: 0.5,
    castAnim: 'cast2',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    treeScale: 0.77,
    canopyOpacity: 1.0,
    goldVortexGlow: 1.06,
    upperVortexGlow: 1.10,
    slashGlow: 1.12,
    rayGlow: 1.28,
    floorGlow: 0.64,
    petalGlow: 1.15,
    sparkGlow: 1.12,
    lightIntensity: 0.36,
    colorBarkDark: '#0f0a0b',
    colorBarkWarm: '#2f1e1a',
    colorGhost: '#c4b0dc',
    colorGold: '#f5aa28',
    colorGoldHot: '#ffe89c',
    colorLilac: '#b496e8',
    colorPetalDeep: '#c42e80',
    colorPetalMid: '#ff6cb8',
    colorPetalLight: '#ffd0ea',
    colorSlashMagenta: '#ff187e',
    colorSlashCore: '#ffe4f2'
  },
  starfall: {
    cooldown: 0.5,
    castAnim: 'cast3',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    meteorScale: 1.0,
    sigilGlow: 1.08,
    plasmaGlow: 1.05,
    flashGlow: 0.88,
    fireballGlow: 1.02,
    shockwaveGlow: 1.04,
    craterGlow: 1.35,
    smokeOpacity: 0.92,
    dustOpacity: 0.84,
    sparkGlow: 1.12,
    riftOpacity: 0.90,
    lightIntensity: 0.38,
    colorSigilHot: '#ffbe48',
    colorSigilMid: '#ff3408',
    colorSigilDeep: '#960a02',
    colorPlasmaCore: '#e6f6ff',
    colorPlasmaMid: '#3a9eff',
    colorPlasmaDeep: '#0e48cc',
    colorRockDark: '#0b080a',
    colorRockMid: '#241b1d',
    colorMagmaHot: '#ffe268',
    colorMagmaMid: '#ff5208',
    colorMagmaDeep: '#9c1202',
    colorFireCore: '#ffde58',
    colorFireMid: '#ff5a0a',
    colorFireDeep: '#9e1602',
    colorSmokeDark: '#16151a',
    colorSmokeMid: '#52525c',
    colorDust: '#6c686a',
    colorRiftSky: '#6ea8e4',
    colorRiftCloud: '#111b32'
  },
  maelstrom: {
    cooldown: 0.5,
    castAnim: 'cast1',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    serpentScale: 1.0,
    causticGlow: 1.08,
    whirlpoolGlow: 1.12,
    serpentGlow: 1.10,
    refractStrength: 0.34,
    splashOpacity: 0.96,
    foamBrightness: 1.00,
    sprayGlow: 1.02,
    mistOpacity: 0.42,
    orbGlow: 1.18,
    lightIntensity: 0.36,
    colorAbyss: '#041d30',
    colorOceanDeep: '#094464',
    colorTealMid: '#1298b8',
    colorAquaGlow: '#2ef2f8',
    colorCoreCyan: '#aafdff',
    colorFoam: '#e4f8ff',
    colorMist: '#7ab8cc'
  },

  glacier: {
    cooldown: 0.5,
    castAnim: 'cast2',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    spikeScale: 1.0,
    bloomHeight: 1.0,
    frostRadius: 6.2,
    snowDensity: 1.0,
    frostGlow: 1.0,
    spikeGlow: 1.0,
    mistOpacity: 0.55,
    snowGlow: 1.0,
    lightIntensity: 0.34,
    colorIceCore: '#e8fbff',
    colorIceEdge: '#6fd4ff',
    colorIceDeep: '#0a3a78',
    colorFrost: '#b8ecff',
    colorMist: '#7ab8ff'
  },
  solar: {
    cooldown: 0.5,
    castAnim: 'cast3',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    sunRadius: 6.0,
    pillarScale: 1.0,
    haloScale: 1.0,
    floorGlow: 1.0,
    pillarGlow: 1.0,
    haloGlow: 1.0,
    domeOpacity: 0.6,
    emberGlow: 1.0,
    lightIntensity: 0.42,
    colorGold: '#ffc84a',
    colorHot: '#fff4c8',
    colorAmber: '#ff7a14',
    colorHalo: '#ffe9a0'
  },
  venom: {
    cooldown: 0.5,
    castAnim: 'cast1',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    geyserScale: 1.0,
    vineLength: 1.0,
    sporeRadius: 5.8,
    poolGlow: 1.0,
    geyserGlow: 1.0,
    vineGlow: 1.0,
    sporeOpacity: 0.5,
    bubbleGlow: 1.0,
    lightIntensity: 0.34,
    colorToxic: '#6dff2e',
    colorAcid: '#d9ff4a',
    colorVenomDeep: '#0f4a0a',
    colorSpore: '#b45cff',
    colorSmoke: '#18301a'
  },
  aurora: {
    cooldown: 0.5,
    castAnim: 'cast2',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    curtainHeight: 1.0,
    curtainRadius: 5.6,
    beamWidth: 1.0,
    floorGlow: 1.0,
    curtainGlow: 1.0,
    beamGlow: 1.0,
    moteGlow: 1.0,
    lightIntensity: 0.34,
    colorGreen: '#3dffa0',
    colorCyan: '#3ad0ff',
    colorViolet: '#b05cff',
    colorPink: '#ff6fd0'
  },
  prism: {
    cooldown: 0.5,
    castAnim: 'cast3',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    crystalScale: 1.0,
    orbitRadius: 3.4,
    beamWidth: 1.0,
    floorGlow: 1.0,
    crystalGlow: 1.0,
    beamGlow: 1.0,
    shardGlow: 1.0,
    lightIntensity: 0.36,
    colorPrismA: '#7ad0ff',
    colorPrismB: '#ff7ae6',
    colorPrismC: '#fff08a',
    colorBeamCore: '#ffffff',
    colorCrystalDeep: '#1a1040'
  },

  raijin: {
    cooldown: 0.5,
    castAnim: 'cast3',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    stormRadius: 6.0,
    boltWidth: 1.0,
    strikeHeight: 1.0,
    flareSize: 1.0,
    flickerRate: 14,
    floorGlow: 1.0,
    boltGlow: 1.0,
    flareGlow: 1.0,
    ringGlow: 1.0,
    sparkGlow: 1.0,
    aberrationStrength: 1.0,
    lightIntensity: 0.4,
    colorBoltCore: '#ffffff',
    colorBoltGlow: '#2f8bff',
    colorBoltEdge: '#6a4dff',
    colorSpark: '#8fd0ff',
    colorEmber: '#ff8a2a',
    colorInk: '#05070c'
  },
  flashstep: {
    cooldown: 0.5,
    castAnim: 'cast1',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    dashWidth: 1.0,
    slashSize: 1.0,
    flareSize: 1.0,
    freezeTime: 0.9,
    floorGlow: 1.0,
    dashGlow: 1.0,
    slashGlow: 1.0,
    flareGlow: 1.0,
    ringGlow: 1.0,
    aberrationStrength: 1.0,
    lightIntensity: 0.4,
    colorCore: '#ffffff',
    colorDash: '#53b6ff',
    colorDashDeep: '#2340ff',
    colorSpark: '#a8e6ff',
    colorEmber: '#ff9a3a',
    colorInk: '#05070c'
  },
  cyclone: {
    cooldown: 0.5,
    castAnim: 'cast2',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    funnelRadius: 3.0,
    funnelHeight: 7.0,
    spinSpeed: 1.0,
    flareSize: 1.0,
    floorGlow: 1.0,
    windGlow: 1.0,
    boltGlow: 1.0,
    flareGlow: 1.0,
    ringGlow: 1.0,
    debrisOpacity: 0.85,
    aberrationStrength: 1.0,
    lightIntensity: 0.4,
    colorWindCore: '#e8f6ff',
    colorWind: '#5cc4ff',
    colorWindDeep: '#1d3bff',
    colorEmber: '#ff9a3a',
    colorDebris: '#12151d'
  },

  solaris: {
    cooldown: 0.5,
    castAnim: 'cast2',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    starHeight: 3.7,
    eruptionHeight: 5.5,
    lanceWidth: 1.0,
    flareSize: 1.0,
    floorGlow: 1.0,
    starGlow: 1.0,
    lanceGlow: 1.0,
    eruptionGlow: 1.0,
    flareGlow: 1.0,
    ringGlow: 1.0,
    impactFrame: 1.0,
    aberrationStrength: 1.0,
    lightIntensity: 0.4,
    colorCore: '#fffaf0',
    colorGold: '#ffc23a',
    colorAmber: '#ff7a12',
    colorInk: '#1a1208'
  },

  abyss: {
    cooldown: 0.5,
    castAnim: 'cast2',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    portalRadius: 3.4,
    orbHeight: 2.7,
    orbSize: 1.0,
    spinSpeed: 1.0,
    flareSize: 1.0,
    portalGlow: 1.0,
    orbGlow: 1.0,
    boltGlow: 1.0,
    flareGlow: 1.0,
    ringGlow: 1.0,
    impactFrame: 1.0,
    aberrationStrength: 1.0,
    lightIntensity: 0.4,
    colorHot: '#f4ecff',
    colorVoid: '#7b3dff',
    colorDeep: '#160a40',
    colorRim: '#c76bff',
    colorInk: '#07040f'
  },

  crimson: {
    cooldown: 0.5,
    castAnim: 'cast2',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    fissureWidth: 1.4,
    flareSize: 1.0,
    crackGlow: 1.0,
    scorchOpacity: 1.0,
    explosionGlow: 1.0,
    flareGlow: 1.0,
    ringGlow: 1.0,
    vignetteStrength: 0.5,
    impactFrame: 1.0,
    aberrationStrength: 1.0,
    lightIntensity: 0.4,
    colorCore: '#fff0d8',
    colorRed: '#ff2a1a',
    colorBlood: '#7a0010',
    colorEmber: '#ff7a2a',
    colorInk: '#0d0204'
  },

  chrono: {
    cooldown: 0.5,
    castAnim: 'cast2',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    clockHeight: 3.7,
    clockSize: 2.8,
    tideRadius: 5.6,
    spinSpeed: 1.0,
    flareSize: 1.0,
    clockGlow: 1.0,
    pillarGlow: 1.0,
    waterGlow: 1.0,
    flareGlow: 1.0,
    ringGlow: 1.0,
    impactFrame: 1.0,
    aberrationStrength: 1.0,
    lightIntensity: 0.4,
    colorFoam: '#f0fdff',
    colorWater: '#2fb6ff',
    colorDeep: '#0b3b8c'
  },

  nova: {
    cooldown: 0.5,
    castAnim: 'cast2',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    orbHeight: 2.6,
    orbSize: 1.3,
    domeRadius: 7.0,
    flareSize: 1.0,
    floorGlow: 1.0,
    orbGlow: 1.0,
    ringGlow: 1.0,
    boltGlow: 1.0,
    flareGlow: 1.0,
    domeGlow: 1.0,
    impactFrame: 1.0,
    aberrationStrength: 1.0,
    lightIntensity: 0.4,
    colorCore: '#ffffff',
    colorNova: '#a98bff',
    colorDeep: '#3b1fff',
    colorSpark: '#e9e2ff',
    colorEmber: '#ff9a3a',
    colorInk: '#100a1c'
  },

  /* Aura spells (summoned golem + tier aura), see abilities/shots/AuraShot.js */
  roots: {
    cooldown: 0.5,
    castAnim: 'cast2',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    scale: 0.34,
    golem: true,
    auraGlow: 1.0,
    pulseStrength: 1.0,
    lightIntensity: 0.36,
    colorLight: '#9dff4a',
    colorPulse: '#9cff4a'
  },

  sapphire: {
    cooldown: 0.5,
    castAnim: 'cast2',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    scale: 0.34,
    golem: true,
    auraGlow: 1.0,
    pulseStrength: 1.0,
    lightIntensity: 0.36,
    colorLight: '#5a8cff',
    colorPulse: '#7aa8ff'
  },

  nebula: {
    cooldown: 0.5,
    castAnim: 'cast2',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    scale: 0.32,
    golem: true,
    auraGlow: 1.0,
    pulseStrength: 1.0,
    lightIntensity: 0.36,
    colorLight: '#7c6dff',
    colorPulse: '#ff66dd'
  },

  colosseum: {
    cooldown: 0.5,
    castAnim: 'cast2',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    scale: 0.32,
    golem: true,
    auraGlow: 1.0,
    pulseStrength: 1.0,
    lightIntensity: 0.36,
    colorLight: '#5c96ff',
    colorPulse: '#ffb84a'
  },

  supernova: {
    cooldown: 0.5,
    castAnim: 'cast2',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    scale: 0.32,
    golem: true,
    auraGlow: 0.85,
    pulseStrength: 1.0,
    lightIntensity: 0.36,
    colorLight: '#6a9cff',
    colorPulse: '#bcd6ff'
  },

  /* Aura attack particles on a monster (test benches), see AuraStrikeShot.js */
  rootsStrike: {
    cooldown: 0.5,
    castAnim: 'cast2',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    wrapScale: 1.0,
    arcHeight: 1.0,
    impactScale: 1.0,
    golem: true,
    wrapGlow: 1.0,
    trailGlow: 1.0,
    impactGlow: 1.0,
    lightIntensity: 0.36,
    colorLight: '#9dff4a'
  },
  stormStrike: {
    cooldown: 0.5,
    castAnim: 'cast2',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    wrapScale: 1.0,
    arcHeight: 1.0,
    impactScale: 1.0,
    golem: true,
    wrapGlow: 1.0,
    trailGlow: 1.0,
    impactGlow: 1.0,
    lightIntensity: 0.36,
    colorLight: '#5a8cff'
  },
  nebulaStrike: {
    cooldown: 0.5,
    castAnim: 'cast2',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    wrapScale: 1.0,
    arcHeight: 1.0,
    impactScale: 1.0,
    golem: true,
    wrapGlow: 1.0,
    trailGlow: 1.0,
    impactGlow: 1.0,
    lightIntensity: 0.36,
    colorLight: '#9b6dff'
  },
  eclipseStrike: {
    cooldown: 0.5,
    castAnim: 'cast2',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    wrapScale: 1.0,
    arcHeight: 1.0,
    impactScale: 1.0,
    golem: true,
    wrapGlow: 1.0,
    trailGlow: 1.0,
    impactGlow: 1.0,
    lightIntensity: 0.36,
    colorLight: '#ffb84a'
  },
  crownStrike: {
    cooldown: 0.5,
    castAnim: 'cast2',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    wrapScale: 1.0,
    arcHeight: 1.0,
    impactScale: 1.0,
    golem: true,
    wrapGlow: 1.0,
    trailGlow: 1.0,
    impactGlow: 1.0,
    lightIntensity: 0.36,
    colorLight: '#6a9cff'
  },
  crescentStrike: {
    cooldown: 0.5,
    castAnim: 'cast2',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    wrapScale: 1.0,
    arcHeight: 1.0,
    impactScale: 1.0,
    golem: true,
    wrapGlow: 1.0,
    trailGlow: 1.0,
    impactGlow: 1.0,
    lightIntensity: 0.36,
    colorLight: '#a8c0ff'
  },
  ivoryStrike: {
    cooldown: 0.5,
    castAnim: 'cast2',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    wrapScale: 1.0,
    arcHeight: 1.0,
    impactScale: 1.0,
    golem: true,
    wrapGlow: 1.0,
    trailGlow: 1.0,
    impactGlow: 1.0,
    lightIntensity: 0.36,
    colorLight: '#b590ff'
  },
  ruinStrike: {
    cooldown: 0.5,
    castAnim: 'cast2',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    wrapScale: 1.0,
    arcHeight: 1.0,
    impactScale: 1.0,
    golem: true,
    wrapGlow: 1.0,
    trailGlow: 1.0,
    impactGlow: 1.0,
    lightIntensity: 0.36,
    colorLight: '#bcd0ff'
  },
  jadeStrike: {
    cooldown: 0.5,
    castAnim: 'cast2',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    wrapScale: 1.0,
    arcHeight: 1.0,
    impactScale: 1.0,
    golem: true,
    wrapGlow: 1.0,
    trailGlow: 1.0,
    impactGlow: 1.0,
    lightIntensity: 0.36,
    colorLight: '#3dff9a'
  },
  cycloneStrike: {
    cooldown: 0.5,
    castAnim: 'cast2',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    wrapScale: 1.0,
    arcHeight: 1.0,
    impactScale: 1.0,
    golem: true,
    wrapGlow: 1.0,
    trailGlow: 1.0,
    impactGlow: 1.0,
    lightIntensity: 0.36,
    colorLight: '#3dff90'
  },
  ichor: {
    cooldown: 0.5,
    castAnim: 'cast2',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    scale: 1,
    burstSize: 1,
    poolSize: 1,
    tendrils: true,
    glow: 1,
    lightIntensity: 0.4,
    colorLight: '#ff2414'
  },
  requiem: {
    cooldown: 0.5,
    castAnim: 'cast2',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    pillarSize: 1.0,
    flareSize: 1.0,
    boltSize: 1.0,
    boltGlow: 1.0,
    beamGlow: 1.0,
    ribbonGlow: 1.0,
    slashGlow: 1.0,
    flareGlow: 1.0,
    ringGlow: 1.0,
    splashOpacity: 1.0,
    vignetteStrength: 0.5,
    impactFrame: 1.0,
    aberrationStrength: 1.0,
    lightIntensity: 0.4,
    colorCore: '#fff0fa',
    colorRed: '#ff1f3a',
    colorMagenta: '#ff3df0',
    colorViolet: '#6a1cff',
    colorInk: '#07020c'
  },
  bloom: {
    cooldown: 0.5,
    castAnim: 'cast2',
    zoneRadius: 5,
    range: 18,
    minRange: 6.5,
    flowerSize: 1.0,
    petalGlow: 1.0,
    pollen: 1.0,
    vines: true,
    blossoms: true,
    lightIntensity: 0.4,
    colorLight: '#ffb86a'
  },

  /* ------------------------------------------------------------------ */
  /* Camera rig                                                          */
  /* ------------------------------------------------------------------ */
  camera: {
    distance: 15.5,
    minDistance: 4.0,
    maxDistance: 36,
    zoomSpeed: 1.0,
    zoomDamping: 0.002,
    minPolar: 0.35,
    maxPolar: 1.32,
    fov: 48,
    targetHeight: 1.4,
    damping: 0.06,
    autoFrame: 0.4, // how strongly the rig drifts toward an active cast
    // Fixed showcase preset (toggled with M): fronts world origin, FOV ~35°,
    // horizon ~30% from the top of a 16:9 frame, 5 m-radius circle ~55% width.
    showcaseFov: 31,
    showcasePosX: 0,
    showcasePosY: 4.95,
    showcasePosZ: 14.6,
    showcaseTargetY: 0.65
  },

  /* ------------------------------------------------------------------ */
  /* Environment & lighting                                              */
  /* ------------------------------------------------------------------ */
  environment: {
    sunIntensity: 1.10,
    sunColor: '#accbff',
    sunAzimuth: 3.55,
    sunElevation: 0.92,
    ambientIntensity: 0.14,
    ambientColor: '#48669c',
    hemiIntensity: 0.28,
    hemiSkyColor: '#6d94d4',
    hemiGroundColor: '#080e1c',
    rimIntensity: 0.82,
    rimColor: '#90baff',
    rimAzimuth: 1.28,
    rimElevation: 0.74,
    envIntensity: 0.12,
    backgroundColor: '#02050e',
    fogEnabled: true,
    fogColor: '#060c1a',
    fogNear: 20,
    fogFar: 95,
    shadowBias: -0.0008,
    shadowRadius: 2.4,
    floorColor: '#070e1d',
    floorTint: '#111e36',
    floorRoughness: 0.25,
    floorSheen: 0.50,
    floorPool: 0.38,
    floorTexture: false,
    floorTextureScale: 12.0,
    floorNormalScale: 0.85,
    floorTexTint: 0.4,
    dustAmount: 0.03,
    contactShadow: 0.55
  },

  /* ------------------------------------------------------------------ */
  /* Post processing                                                     */
  /* ------------------------------------------------------------------ */
  post: {
    enabled: true,
    exposure: 1.04,
    bloomStrength: 0.42,
    bloomRadius: 0.55,
    bloomThreshold: 0.92,
    vignette: 0.24,
    chromaticAberration: 0.1,
    contrast: 1.04,
    saturation: 1.06,
    temperature: -0.005, // + warm / - cool
    lift: 0.002,
    gain: 1.0,
    grain: 0.016,
    distortion: 0.045,
    flashStrength: 1.0
  }
};

/**
 * How an ability is aimed when showcase mode is OFF.
 *
 * `LINE` arms a ground arrow; `ZONE` arms a far-cast targeting circle.
 * All 10 shots use `CastShape.ZONE`.
 */
export const CastShape = Object.freeze({
  LINE: 'line',
  ZONE: 'zone'
});

/**
 * Shot ids, in slot order (keys 1..9, 0, then Q W E T Y, U I O and Z X V B N for the extra spells).
 *
 * `AbilityManager`, the HUD, the aim controller and capture tooling all key off
 * this array.
 */
export const ELEMENTS = [
  'ink',
  'horizon',
  'tempest',
  'paper',
  'blades',
  'eclipse',
  'glitch',
  'sakura',
  'starfall',
  'maelstrom',
  'glacier',
  'solar',
  'venom',
  'aurora',
  'prism',
  'raijin',
  'flashstep',
  'cyclone',
  'solaris',
  'abyss',
  'crimson',
  'chrono',
  'nova',
  'roots',
  'sapphire',
  'nebula',
  'colosseum',
  'supernova',
  'rootsStrike',
  'stormStrike',
  'nebulaStrike',
  'eclipseStrike',
  'crownStrike',
  'crescentStrike',
  'ivoryStrike',
  'ruinStrike',
  'jadeStrike',
  'cycloneStrike',
  'ichor',
  'requiem',
  'bloom'
];

/**
 * Registry metadata: how each shot is presented and aimed.
 *
 * `key` matches `InputManager` (`Digit1`..`Digit9`, `Digit0`).
 */
export const ELEMENT_META = {
  ink: {
    label: 'Ink Kraken',
    accent: '#e8473a',
    key: '1',
    hint: 'Ink Kraken',
    cast: CastShape.ZONE
  },
  horizon: {
    label: 'Event Horizon',
    accent: '#a77bff',
    key: '2',
    hint: 'Event Horizon',
    cast: CastShape.ZONE
  },
  tempest: {
    label: 'Tempest Crown',
    accent: '#9d8bff',
    key: '3',
    hint: 'Tempest Crown',
    cast: CastShape.ZONE
  },
  paper: {
    label: 'Paper Dragon',
    accent: '#3d8bff',
    key: '4',
    hint: 'Paper Dragon',
    cast: CastShape.ZONE
  },
  blades: {
    label: 'Thousand Blades',
    accent: '#5fe8ff',
    key: '5',
    hint: 'Thousand Blades',
    cast: CastShape.ZONE
  },
  eclipse: {
    label: 'Blood Eclipse',
    accent: '#ff2a3c',
    key: '6',
    hint: 'Blood Eclipse',
    cast: CastShape.ZONE
  },
  glitch: {
    label: 'Glitch Cascade',
    accent: '#2af0ff',
    key: '7',
    hint: 'Glitch Cascade',
    cast: CastShape.ZONE
  },
  sakura: {
    label: 'Sakura Tempest',
    accent: '#ff8fc8',
    key: '8',
    hint: 'Sakura Tempest',
    cast: CastShape.ZONE
  },
  starfall: {
    label: 'Starfall Barrage',
    accent: '#ff7a2a',
    key: '9',
    hint: 'Starfall Barrage',
    cast: CastShape.ZONE
  },
  maelstrom: {
    label: 'Maelstrom Tide',
    accent: '#2fd6c8',
    key: '0',
    hint: 'Maelstrom Tide',
    cast: CastShape.ZONE
  },
  glacier: {
    label: 'Glacial Bloom',
    accent: '#6fd4ff',
    key: 'Q',
    hint: 'Glacial Bloom',
    cast: CastShape.ZONE
  },
  solar: {
    label: 'Solar Judgment',
    accent: '#ffc84a',
    key: 'W',
    hint: 'Solar Judgment',
    cast: CastShape.ZONE
  },
  venom: {
    label: 'Venom Bloom',
    accent: '#6dff2e',
    key: 'E',
    hint: 'Venom Bloom',
    cast: CastShape.ZONE
  },
  aurora: {
    label: 'Aurora Veil',
    accent: '#3dffa0',
    key: 'T',
    hint: 'Aurora Veil',
    cast: CastShape.ZONE
  },
  prism: {
    label: 'Prism Array',
    accent: '#ff7ae6',
    key: 'Y',
    hint: 'Prism Array',
    cast: CastShape.ZONE
  },
  raijin: {
    label: 'Raijin Descent',
    accent: '#2f8bff',
    key: 'U',
    hint: 'Raijin Descent',
    cast: CastShape.ZONE
  },
  flashstep: {
    label: 'Flash Step',
    accent: '#53b6ff',
    key: 'I',
    hint: 'Flash Step',
    cast: CastShape.ZONE
  },
  cyclone: {
    label: 'Storm Vortex',
    accent: '#5cc4ff',
    key: 'O',
    hint: 'Storm Vortex',
    cast: CastShape.ZONE
  },
  solaris: {
    label: 'Solaris Lance',
    accent: '#ffc23a',
    key: 'Z',
    hint: 'Solaris Lance',
    cast: CastShape.ZONE
  },
  abyss: {
    label: 'Abyss Gate',
    accent: '#9b5cff',
    key: 'X',
    hint: 'Abyss Gate',
    cast: CastShape.ZONE
  },
  crimson: {
    label: 'Crimson Fissure',
    accent: '#ff2a1a',
    key: 'V',
    hint: 'Crimson Fissure',
    cast: CastShape.ZONE
  },
  chrono: {
    label: 'Chrono Tide',
    accent: '#2fb6ff',
    key: 'B',
    hint: 'Chrono Tide',
    cast: CastShape.ZONE
  },
  nova: {
    label: 'Nova Burst',
    accent: '#a98bff',
    key: 'N',
    hint: 'Nova Burst',
    cast: CastShape.ZONE
  },
  roots: {
    label: 'Spectral Roots',
    accent: '#8cff3a',
    key: 'A',
    hint: 'Spectral Roots (aura)',
    cast: CastShape.ZONE
  },
  sapphire: {
    label: 'Sapphire Storm',
    accent: '#4d84ff',
    key: 'S',
    hint: 'Sapphire Storm (aura)',
    cast: CastShape.ZONE
  },
  nebula: {
    label: 'Nebula Wings',
    accent: '#8a6dff',
    key: 'D',
    hint: 'Nebula Wings (aura)',
    cast: CastShape.ZONE
  },
  colosseum: {
    label: 'Colosseum Eclipse',
    accent: '#ffb84a',
    key: 'F',
    hint: 'Colosseum Eclipse (aura)',
    cast: CastShape.ZONE
  },
  supernova: {
    label: 'Supernova Crown',
    accent: '#9cc0ff',
    key: 'J',
    hint: 'Supernova Crown (aura)',
    cast: CastShape.ZONE
  },
  rootsStrike: {
    label: 'Roots Strike',
    accent: '#7cff2a',
    key: '⇧4',
    hint: 'Spectral Roots attack particles (monster test)',
    cast: CastShape.ZONE
  },
  stormStrike: {
    label: 'Storm Strike',
    accent: '#5a8cff',
    key: '⇧7',
    hint: 'Sapphire Storm attack particles (monster test)',
    cast: CastShape.ZONE
  },
  nebulaStrike: {
    label: 'Nebula Strike',
    accent: '#b06dff',
    key: '⇧8',
    hint: 'Nebula Wings attack particles (monster test)',
    cast: CastShape.ZONE
  },
  eclipseStrike: {
    label: 'Eclipse Strike',
    accent: '#ffb84a',
    key: '⇧9',
    hint: 'Colosseum Eclipse attack particles (monster test)',
    cast: CastShape.ZONE
  },
  crownStrike: {
    label: 'Crown Strike',
    accent: '#9cc0ff',
    key: '⇧0',
    hint: 'Supernova Crown attack particles (monster test)',
    cast: CastShape.ZONE
  },
  crescentStrike: {
    label: 'Crescent Strike',
    accent: '#a8c0ff',
    key: '⇧1',
    hint: 'Silver Crescent attack particles (monster test)',
    cast: CastShape.ZONE
  },
  ivoryStrike: {
    label: 'Ivory Strike',
    accent: '#c9a8ff',
    key: '⇧2',
    hint: 'Ivory Cross attack particles (monster test)',
    cast: CastShape.ZONE
  },
  ruinStrike: {
    label: 'Ruin Strike',
    accent: '#bcd0ff',
    key: '⇧3',
    hint: 'Ruin Seal attack particles (monster test)',
    cast: CastShape.ZONE
  },
  jadeStrike: {
    label: 'Jade Strike',
    accent: '#3dff9a',
    key: '⇧5',
    hint: 'Jade Fan attack particles (monster test)',
    cast: CastShape.ZONE
  },
  cycloneStrike: {
    label: 'Cyclone Strike',
    accent: '#34ff8c',
    key: '⇧6',
    hint: 'Emerald Cyclone attack particles (monster test)',
    cast: CastShape.ZONE
  },
  ichor: {
    label: 'Ichor Bloom',
    accent: '#ff2414',
    key: 'L',
    hint: 'Black ichor gathers, blooms into a flower of liquid and bites with tendrils',
    cast: CastShape.ZONE
  },
  requiem: {
    label: 'Violet Requiem',
    accent: '#ff3df0',
    key: ';',
    hint: 'A red bolt, lines of slashes, one wide cut, then pillars of violet ribbons',
    cast: CastShape.ZONE
  },
  bloom: {
    label: 'Golden Lotus',
    accent: '#ff6fae',
    key: "'",
    hint: 'A seed of light, a giant bud closing on one target, then the lotus opens',
    cast: CastShape.ZONE
  }
};

/** How the given ability is aimed. Line unless its metadata says otherwise. */
export function castShapeOf(element) {
  return ELEMENT_META[element]?.cast ?? CastShape.LINE;
}

/** The footprint a far cast will cover, metres. 0 for a line cast. */
export function zoneRadiusOf(element) {
  return castShapeOf(element) === CastShape.ZONE ? (settings[element]?.zoneRadius ?? 0) : 0;
}

/** Immutable snapshot used by "Reset to defaults" and the preset system. */
export const DEFAULT_SETTINGS = structuredClone(settings);

/**
 * Deep-merge a plain object into `settings` in place.
 * Existing object identity is preserved so every live binding keeps working.
 */
export function applySettings(patch, target = settings) {
  for (const key of Object.keys(patch)) {
    const value = patch[key];
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      if (target[key] && typeof target[key] === 'object') applySettings(value, target[key]);
    } else if (key in target) {
      target[key] = value;
    }
  }
  return target;
}

/** Restore every value to the shipped defaults (in place). */
export function resetSettings() {
  applySettings(structuredClone(DEFAULT_SETTINGS));
}

/** Serialisable clone of the current state. */
export function snapshotSettings() {
  return structuredClone(settings);
}
