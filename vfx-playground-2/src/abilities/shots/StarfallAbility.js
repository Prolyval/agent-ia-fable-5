import {
  Color,
  DynamicDrawUsage,
  Euler,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  Quaternion,
  Vector3
} from 'three';
import { ShotAbility } from './ShotAbility.js';
import { DecalType } from '../../effects/GroundDecals.js';
import { LAYER } from '../../core/Layers.js';
import { settings } from '../../config/settings.js';
import { Easing, clamp, lerp, saturate, smoothstep } from '../../utils/math.js';
import { getColor } from '../../utils/color.js';
import { rng } from '../../utils/rng.js';
import {
  buildAnalyticBillboardGeometry,
  buildDebrisRockGeometry,
  buildFloorQuad,
  buildImpactStarburstGeometry,
  buildMeteorRockGeometry,
  buildMoltenSplashCrownGeometry,
  buildPlasmaSheathGeometry,
  buildSkyRiftGeometry,
  buildSmokeTrailRibbonGeometry
} from '../../materials/shots/starfall/StarfallGeometry.js';
import {
  createBlueShockwaveMaterial,
  createCraterFlameMaterial,
  createCraterMaterial,
  createDebrisRockMaterial,
  createFireballDomeMaterial,
  createFlameShockwaveMaterial,
  createImpactStarburstMaterial,
  createMeteorRockMaterial,
  createMoltenSplashCrownMaterial,
  createPlasmaSheathMaterial,
  createSkyRiftMaterial,
  createSmokeBillowMaterial,
  createSmokeTrailRibbonMaterial,
  createSparkCometMaterial,
  createTargetSigilMaterial
} from '../../materials/shots/starfall/StarfallMaterials.js';

/* -------------------------------------------------------------------------- */
/* Timeline constants               */
/*   0.00s: resting arena                                               */
/*   0.15-0.75s: storm cloud rift parts in upper-right sky;         */
/*                         3 barrage meteors break through the sky rift       */
/*   0.75-1.65s: 4 glowing red-gold target sigils ignite (3 dummies */
/*                         + large centre); 3 meteors streak diagonally down  */
/*   1.72-2.10s: staggered direct hits on left (1.72s), right     */
/*                         (1.80s), back (2.02s) dummies: blue-white flash    */
/*                         spikes -> molten splash crown + jagged blue rings  */
/*                         + flying rock debris + glowing craters             */
/*   1.95-2.66s: GIANT central hero meteor dives through sky rift */
/*   2.70s: PEAK central impact kinetic starburst flash                 */
/*   2.85-3.75s: mushrooming saturated orange-yellow fireball dome, */
/*                         jagged fiery floor shockwave hits dummies (r=4.95) */
/*                         at T_SHOCK_HIT = 3.08s, rolling ground dust ring,  */
/*                         flying dark boulders & glowing lava comets         */
/*   3.90-6.20s: fireball cools to dark mushroom smoke plume,      */
/*                         4 glowing craters with flickering flames cool to   */
/*                         char, falling embers, settling ground dust         */
/* -------------------------------------------------------------------------- */
const T_RIFT_START = 0.16;
const T_SIGIL_START = 0.64;

const T_METEOR_LEFT_START = 0.38;
const T_HIT_LEFT = 1.72;

const T_METEOR_RIGHT_START = 0.46;
const T_HIT_RIGHT = 1.80;

const T_METEOR_BACK_START = 0.56;
const T_HIT_BACK = 2.02;

const T_HERO_START = 1.84;
const T_CENTER_IMPACT = 2.66;

const T_FLAME_WAVE_START = 2.74;
const T_SHOCK_HIT = 3.08; // exact moment leading flame floor wave crosses r = 4.95 m!

const T_LINGER_FADE = 4.68;
const TOTAL_DURATION = 6.20;

const METEOR_COUNT = 4; // 0=left, 1=right, 2=back, 3=center (giant hero)
const DEBRIS_COUNT = 128; // 3x18 dummy rocks + 74 central boulders
const SMOKE_COUNT = 260;  // meteor trail puffs + dummy dust + rolling base surge + mushroom column
const FIREBALL_COUNT = 108; // hero wake fireballs + layered mushrooming central dome
const CRATER_FLAME_COUNT = 84; // licking flames on all 4 craters + burning dummies
const SPARK_COUNT = 440; // meteor trail sparks + dummy/center comet streaks + falling release embers

const DEFAULT_DUMMIES = {
  left: { x: -4.287, z: 2.475 },
  right: { x: 4.287, z: 2.475 },
  back: { x: 0.0, z: -4.95 }
};

/* Pre-allocated scratch objects (ZERO per-frame heap allocations) */
const _mat4 = new Matrix4();
const _zeroMat = new Matrix4().makeScale(0, 0, 0);
const _pos = new Vector3();
const _vel = new Vector3();
const _dir = new Vector3();
const _scale = new Vector3();
const _quat = new Quaternion();
const _euler = new Euler();
const _zAxis = new Vector3(0, 0, 1);
const _decalPos = new Vector3();
const _lightPosA = new Vector3();
const _lightPosB = new Vector3();
const _lightColA = new Color();
const _lightColB = new Color();
const _defaultRim = new Color('#3fd8ff');
const _burnRimCol = new Color('#ff6c1a');
const _flashRimCol = new Color('#ffd980');
const _charRimCol = new Color('#2c2220');
const _curRim = new Color();
const _shockA = new Color('#ff6414');
const _shockB = new Color('#ffe078');
const _blueShockA = new Color('#2888ff');
const _blueShockB = new Color('#dff6ff');

/**
 * Leading edge radius (world metres) of the jagged central fiery floor shockwave.
 * Starts at r = 0.65m at T_FLAME_WAVE_START (2.74s) and hits EXACTLY r = 4.950m
 * at T_SHOCK_HIT = 3.08s (tau = 0.34s), sweeping past the outer rune rim.
 */
function evalFlameWaveRadius(t) {
  const tau = t - T_FLAME_WAVE_START;
  if (tau <= 0) return 0;
  return 0.65 + 4.30 * Math.pow(tau / 0.34, 0.78);
}

/**
 * 09 — Starfall Barrage (`starfall`).
 */
export class StarfallAbility extends ShotAbility {
  constructor(context) {
    super('starfall', context, TOTAL_DURATION);
  }

  createShaders() {
    this.root = new Group();
    this.root.name = 'StarfallBarrageRoot';
    this.root.layers.set(LAYER.VFX);
    this.group.add(this.root);

    /* ---- 1. Overhead Sky Storm-Cloud Rift ---- */
    this.skyRiftGeo = buildSkyRiftGeometry(5.6, 26);
    this.skyRiftMat = createSkyRiftMaterial();
    this.skyRiftMesh = new Mesh(this.skyRiftGeo, this.skyRiftMat);
    this.skyRiftMesh.position.set(4.5, 4.15, -9.8);
    this.skyRiftMesh.rotation.set(0.18, -0.34, -0.06);
    this.skyRiftMesh.layers.set(LAYER.VFX);
    this.skyRiftMesh.renderOrder = 6;
    this.skyRiftMesh.frustumCulled = false;
    this.root.add(this.skyRiftMesh);

    /* ---- 2. Four Floor Target Sigils + Four Cooling Lava Craters ---- */
    this.unitFloorGeo = buildFloorQuad(2.0); // scaled per site to radius
    this.sigilMeshes = [];
    this.sigilMats = [];
    this.craterMeshes = [];
    this.craterMats = [];

    for (let i = 0; i < METEOR_COUNT; i++) {
      const sMat = createTargetSigilMaterial();
      const sMesh = new Mesh(this.unitFloorGeo, sMat);
      sMesh.position.set(0, 0.020 + i * 0.0005, 0);
      sMesh.layers.set(LAYER.VFX);
      sMesh.renderOrder = 4;
      sMesh.frustumCulled = false;
      this.root.add(sMesh);
      this.sigilMeshes.push(sMesh);
      this.sigilMats.push(sMat);

      const cMat = createCraterMaterial();
      const cMesh = new Mesh(this.unitFloorGeo, cMat);
      cMesh.position.set(0, 0.014 + i * 0.0005, 0);
      cMesh.layers.set(LAYER.VFX);
      cMesh.renderOrder = 3;
      cMesh.frustumCulled = false;
      this.root.add(cMesh);
      this.craterMeshes.push(cMesh);
      this.craterMats.push(cMat);
    }

    /* ---- 3. Three Jagged Blue Dummy Shockwave Rings + Central Fiery Sunburst Wave ---- */
    this.blueRingMeshes = [];
    this.blueRingMats = [];
    for (let i = 0; i < 3; i++) {
      const bMat = createBlueShockwaveMaterial();
      const bMesh = new Mesh(this.unitFloorGeo, bMat);
      bMesh.position.set(0, 0.027 + i * 0.0005, 0);
      bMesh.layers.set(LAYER.VFX);
      bMesh.renderOrder = 5;
      bMesh.frustumCulled = false;
      this.root.add(bMesh);
      this.blueRingMeshes.push(bMesh);
      this.blueRingMats.push(bMat);
    }

    this.flameWaveGeo = buildFloorQuad(19.0);
    this.flameWaveMat = createFlameShockwaveMaterial();
    this.flameWaveMesh = new Mesh(this.flameWaveGeo, this.flameWaveMat);
    this.flameWaveMesh.position.set(0, 0.032, 0);
    this.flameWaveMesh.layers.set(LAYER.VFX);
    this.flameWaveMesh.renderOrder = 5;
    this.flameWaveMesh.frustumCulled = false;
    this.root.add(this.flameWaveMesh);

    /* ---- 4. Four Meteors (Craggy Magma Rock + Blue-White Plasma Sheath + Smoke Trail Ribbon) ---- */
    this.smallRockGeo = buildMeteorRockGeometry(2, 1.3);
    this.heroRockGeo = buildMeteorRockGeometry(3, 2.7);
    this.plasmaSheathGeo = buildPlasmaSheathGeometry(24, 22);
    this.smokeRibbonGeo = buildSmokeTrailRibbonGeometry(24);

    this.meteorAssemblies = [];
    for (let i = 0; i < METEOR_COUNT; i++) {
      const isHero = i === 3;
      const rockMat = createMeteorRockMaterial();
      const rockMesh = new Mesh(isHero ? this.heroRockGeo : this.smallRockGeo, rockMat);
      rockMesh.layers.set(LAYER.VFX);
      rockMesh.renderOrder = 8;
      rockMesh.frustumCulled = false;
      this.root.add(rockMesh);

      const sheathMat = createPlasmaSheathMaterial();
      const sheathMesh = new Mesh(this.plasmaSheathGeo, sheathMat);
      sheathMesh.layers.set(LAYER.VFX);
      sheathMesh.renderOrder = 10;
      sheathMesh.frustumCulled = false;
      this.root.add(sheathMesh);

      const ribbonMat = createSmokeTrailRibbonMaterial();
      const ribbonMesh = new Mesh(this.smokeRibbonGeo, ribbonMat);
      ribbonMesh.layers.set(LAYER.VFX);
      ribbonMesh.renderOrder = 9;
      ribbonMesh.frustumCulled = false;
      this.root.add(ribbonMesh);

      this.meteorAssemblies.push({
        isHero,
        rockMesh,
        rockMat,
        sheathMesh,
        sheathMat,
        ribbonMesh,
        ribbonMat
      });
    }

    /* ---- 5. Impact Kinetic Starburst Spikes (x4) & Dummy Molten Splash Crowns (x3) ---- */
    this.smallBurstGeo = buildImpactStarburstGeometry(20, 3.1);
    this.heroBurstGeo = buildImpactStarburstGeometry(32, 7.7);
    this.splashCrownGeo = buildMoltenSplashCrownGeometry(18);

    this.burstMeshes = [];
    this.burstMats = [];
    for (let i = 0; i < METEOR_COUNT; i++) {
      const bMat = createImpactStarburstMaterial();
      const bMesh = new Mesh(i === 3 ? this.heroBurstGeo : this.smallBurstGeo, bMat);
      bMesh.layers.set(LAYER.VFX);
      bMesh.renderOrder = 14;
      bMesh.frustumCulled = false;
      this.root.add(bMesh);
      this.burstMeshes.push(bMesh);
      this.burstMats.push(bMat);
    }

    this.splashMeshes = [];
    this.splashMats = [];
    for (let i = 0; i < 3; i++) {
      const mMat = createMoltenSplashCrownMaterial();
      const mMesh = new Mesh(this.splashCrownGeo, mMat);
      mMesh.layers.set(LAYER.VFX);
      mMesh.renderOrder = 13;
      mMesh.frustumCulled = false;
      this.root.add(mMesh);
      this.splashMeshes.push(mMesh);
      this.splashMats.push(mMat);
    }

    /* ---- 6. Instanced Ballistic Craggy Debris Rocks (128) ---- */
    this.debrisGeo = buildDebrisRockGeometry();
    this._debrisData = new Float32Array(DEBRIS_COUNT * 4);
    this._debrisDataAttr = new InstancedBufferAttribute(this._debrisData, 4);
    this._debrisDataAttr.setUsage(DynamicDrawUsage);
    this.debrisGeo.setAttribute('aDebrisData', this._debrisDataAttr);

    this.debrisMat = createDebrisRockMaterial();
    this.debrisMesh = new InstancedMesh(this.debrisGeo, this.debrisMat, DEBRIS_COUNT);
    this.debrisMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.debrisMesh.layers.set(LAYER.VFX);
    this.debrisMesh.renderOrder = 8; // depth-writes so dark boulders silhouette over the fireball!
    this.debrisMesh.frustumCulled = false;
    this.root.add(this.debrisMesh);

    this._debris = Array.from({ length: DEBRIS_COUNT }, () => ({
      tStart: 2.0,
      life: 2.5,
      sx: 0, sy: 0.2, sz: 0,
      vx: 0, vy: 5.0, vz: 0,
      grav: 11.0,
      bounce: 0.35,
      scaleX: 0.3, scaleY: 0.28, scaleZ: 0.3,
      rotX0: 0, rotY0: 0, rotZ0: 0,
      spinX: 0, spinY: 0, spinZ: 0,
      heat0: 0.8,
      seed: 0
    }));

    /* ---- 7. Analytic GPU Volumetric Pyroclastic Fireball Dome (108) ---- */
    this._fireballs = buildAnalyticBillboardGeometry(FIREBALL_COUNT);
    this.fireballMat = createFireballDomeMaterial();
    this.fireballMesh = new Mesh(this._fireballs.geo, this.fireballMat);
    this.fireballMesh.layers.set(LAYER.VFX);
    this.fireballMesh.renderOrder = 12; // renders boldly in front of dark trail smoke without fog wash!
    this.fireballMesh.frustumCulled = false;
    this.root.add(this.fireballMesh);

    /* ---- 8. Analytic GPU Billowing Smoke & Rolling Ground-Dust Puffs (260) ---- */
    this._smoke = buildAnalyticBillboardGeometry(SMOKE_COUNT);
    this.smokeMat = createSmokeBillowMaterial();
    this.smokeMesh = new Mesh(this._smoke.geo, this.smokeMat);
    this.smokeMesh.layers.set(LAYER.VFX);
    this.smokeMesh.renderOrder = 11;
    this.smokeMesh.frustumCulled = false;
    this.root.add(this.smokeMesh);

    /* ---- 9. Analytic GPU Crater & Dummy Flame Tongues (84) ---- */
    this._craterFlames = buildAnalyticBillboardGeometry(CRATER_FLAME_COUNT);
    this.craterFlameMat = createCraterFlameMaterial();
    this.craterFlameMesh = new Mesh(this._craterFlames.geo, this.craterFlameMat);
    this.craterFlameMesh.layers.set(LAYER.VFX);
    this.craterFlameMesh.renderOrder = 13;
    this.craterFlameMesh.frustumCulled = false;
    this.root.add(this.craterFlameMesh);

    /* ---- 10. Analytic GPU Lava-Comet Sparks & Falling Embers (440) ---- */
    this._sparks = buildAnalyticBillboardGeometry(SPARK_COUNT);
    this.sparkMat = createSparkCometMaterial();
    this.sparkMesh = new Mesh(this._sparks.geo, this.sparkMat);
    this.sparkMesh.layers.set(LAYER.VFX);
    this.sparkMesh.renderOrder = 15;
    this.sparkMesh.frustumCulled = false;
    this.root.add(this.sparkMesh);

    // Pre-allocated meteor definitions (populated in _initDeterministicData)
    this._meteors = Array.from({ length: METEOR_COUNT }, () => ({
      name: 'center',
      isHero: false,
      tStart: 0.5,
      tHit: 1.8,
      start: new Vector3(),
      target: new Vector3(),
      dir: new Vector3(),
      dist: 12.0,
      rockRadius: 0.44,
      sigilRadius: 1.85,
      craterRadius: 1.55,
      tumbleAxis: new Vector3(1, 0.5, 0.3).normalize(),
      tumbleSpeed: 2.5,
      seed: 0
    }));

    this.lightMain = null;
    this.lightAccent = null;
    this._resetVisualState();
  }

  get instanceCount() {
    let n = 0;
    if (this.debrisMesh?.visible) n += DEBRIS_COUNT;
    if (this.fireballMesh?.visible) n += FIREBALL_COUNT;
    if (this.smokeMesh?.visible) n += SMOKE_COUNT;
    if (this.craterFlameMesh?.visible) n += CRATER_FLAME_COUNT;
    if (this.sparkMesh?.visible) n += SPARK_COUNT;
    return n;
  }

  _resetVisualState() {
    this.skyRiftMesh.visible = false;
    this.flameWaveMesh.visible = false;
    this.debrisMesh.visible = false;
    this.fireballMesh.visible = false;
    this.smokeMesh.visible = false;
    this.craterFlameMesh.visible = false;
    this.sparkMesh.visible = false;

    for (let i = 0; i < METEOR_COUNT; i++) {
      this.sigilMeshes[i].visible = false;
      this.craterMeshes[i].visible = false;
      this.burstMeshes[i].visible = false;
      const a = this.meteorAssemblies[i];
      a.rockMesh.visible = false;
      a.sheathMesh.visible = false;
      a.ribbonMesh.visible = false;
    }
    for (let i = 0; i < 3; i++) {
      this.blueRingMeshes[i].visible = false;
      this.splashMeshes[i].visible = false;
    }
    for (let i = 0; i < DEBRIS_COUNT; i++) this.debrisMesh.setMatrixAt(i, _zeroMat);
    this.debrisMesh.instanceMatrix.needsUpdate = true;
  }

  _getDummyLocalXZ(name) {
    const root = this.ctx.dummies?.get?.(name);
    if (!root) return DEFAULT_DUMMIES[name];
    return {
      x: root.position.x - this.centre.x,
      z: root.position.z - this.centre.z
    };
  }

  _initDeterministicData() {
    const dLeft = this._getDummyLocalXZ('left');
    const dRight = this._getDummyLocalXZ('right');
    const dBack = this._getDummyLocalXZ('back');

    /* ---- 1. Configure the 4 Meteors (3 staggered dummy hits + 1 giant hero meteor) ---- */
    const specs = [
      {
        name: 'left',
        isHero: false,
        tStart: T_METEOR_LEFT_START,
        tHit: T_HIT_LEFT,
        tx: dLeft.x, tz: dLeft.z,
        // Diagonal plunge from upper-right sky rift directly into 'left' dummy!
        sx: dLeft.x + 6.9, sy: 6.8, sz: dLeft.z - 8.6,
        rockRadius: 0.45,
        sigilRadius: 1.92,
        craterRadius: 1.72,
        seed: 0.17
      },
      {
        name: 'right',
        isHero: false,
        tStart: T_METEOR_RIGHT_START,
        tHit: T_HIT_RIGHT,
        tx: dRight.x, tz: dRight.z,
        sx: dRight.x + 4.3, sy: 6.7, sz: dRight.z - 8.5,
        rockRadius: 0.44,
        sigilRadius: 1.92,
        craterRadius: 1.72,
        seed: 0.43
      },
      {
        name: 'back',
        isHero: false,
        tStart: T_METEOR_BACK_START,
        tHit: T_HIT_BACK,
        tx: dBack.x, tz: dBack.z,
        sx: dBack.x + 5.5, sy: 6.4, sz: dBack.z - 8.0,
        rockRadius: 0.46,
        sigilRadius: 1.92,
        craterRadius: 1.78,
        seed: 0.71
      },
      {
        name: 'center',
        isHero: true,
        tStart: T_HERO_START,
        tHit: T_CENTER_IMPACT,
        tx: 0.0, tz: 0.0,
        // Massive central meteor looming down from upper-right sky rift into centre!
        sx: 6.0, sy: 6.6, sz: -8.4,
        rockRadius: 1.12,
        sigilRadius: 2.48,
        craterRadius: 2.65,
        seed: 0.91
      }
    ];

    for (let i = 0; i < METEOR_COUNT; i++) {
      const sp = specs[i];
      const m = this._meteors[i];
      m.name = sp.name;
      m.isHero = sp.isHero;
      m.tStart = sp.tStart;
      m.tHit = sp.tHit;
      m.start.set(sp.sx, sp.sy, sp.sz);
      m.target.set(sp.tx, 0.0, sp.tz);
      m.dir.subVectors(m.target, m.start);
      m.dist = m.dir.length();
      m.dir.divideScalar(Math.max(m.dist, 1e-4));
      m.rockRadius = sp.rockRadius;
      m.sigilRadius = sp.sigilRadius;
      m.craterRadius = sp.craterRadius;
      m.tumbleAxis.set(rng.random() - 0.5, 0.4 + rng.random() * 0.6, rng.random() - 0.5).normalize();
      m.tumbleSpeed = sp.isHero ? 1.15 : (2.6 + rng.random() * 1.4);
      m.seed = sp.seed;

      // Anchor floor sigils, craters, impact bursts & dummy rings at each exact target
      this.sigilMeshes[i].position.set(sp.tx, 0.020 + i * 0.0005, sp.tz);
      this.sigilMeshes[i].scale.set(sp.sigilRadius, 1.0, sp.sigilRadius);

      this.craterMeshes[i].position.set(sp.tx, 0.014 + i * 0.0005, sp.tz);
      this.craterMeshes[i].scale.set(sp.craterRadius, 1.0, sp.craterRadius);

      this.burstMeshes[i].position.set(sp.tx, sp.isHero ? 0.52 : 0.35, sp.tz);

      if (i < 3) {
        this.blueRingMeshes[i].position.set(sp.tx, 0.027 + i * 0.0005, sp.tz);
        this.blueRingMeshes[i].scale.set(3.55, 1.0, 3.55);
        this.splashMeshes[i].position.set(sp.tx, 0.08, sp.tz);
      }
    }

    /* ---- 2. 128 Ballistic Craggy Debris Rocks (3x18 Dummy Chunks + 74 Central Boulders) ---- */
    let di = 0;
    // Group A (0..53): 18 volcanic rock chunks erupting from EACH dummy meteor strike!
    for (let mIdx = 0; mIdx < 3; mIdx++) {
      const m = this._meteors[mIdx];
      for (let k = 0; k < 18; k++, di++) {
        const d = this._debris[di];
        const ang = (k / 18) * Math.PI * 2 + (rng.random() - 0.5) * 0.4;
        const spd = 2.2 + rng.random() * 4.4;
        d.tStart = m.tHit + rng.random() * 0.08;
        d.life = 1.75 + rng.random() * 1.35;
        d.sx = m.target.x + Math.cos(ang) * (0.25 + rng.random() * 0.45);
        d.sy = 0.28 + rng.random() * 0.65;
        d.sz = m.target.z + Math.sin(ang) * (0.25 + rng.random() * 0.45);
        d.vx = Math.cos(ang) * spd;
        d.vy = 3.2 + rng.random() * 4.8;
        d.vz = Math.sin(ang) * spd;
        d.grav = 10.5 + rng.random() * 2.5;
        d.bounce = 0.28 + rng.random() * 0.24;
        const sc = 0.16 + Math.pow(rng.random(), 1.2) * 0.32;
        d.scaleX = sc * (0.85 + rng.random() * 0.45);
        d.scaleY = sc * (0.72 + rng.random() * 0.42);
        d.scaleZ = sc * (0.85 + rng.random() * 0.45);
        d.rotX0 = rng.random() * 6.28;
        d.rotY0 = rng.random() * 6.28;
        d.rotZ0 = rng.random() * 6.28;
        d.spinX = (rng.random() - 0.5) * 7.5;
        d.spinY = (rng.random() - 0.5) * 7.5;
        d.spinZ = (rng.random() - 0.5) * 7.5;
        d.heat0 = 0.55 + rng.random() * 0.45;
        d.seed = rng.random();
      }
    }

    // Group B (54..127): 74 Dramatic Volcanic Boulders blasting out of the central peak explosion
    for (let k = 0; k < DEBRIS_COUNT - 54; k++, di++) {
      const d = this._debris[di];
      const isHeroChunk = k < 22; // Bold foreground & mid-air dark boulders!
      const ang = (k / (DEBRIS_COUNT - 54)) * Math.PI * 2 * 2.0 + (rng.random() - 0.5) * 0.45;
      const spd = isHeroChunk ? (2.4 + rng.random() * 4.2) : (3.4 + rng.random() * 6.4);
      d.tStart = T_CENTER_IMPACT + 0.05 + rng.random() * 0.18;
      d.life = isHeroChunk ? (2.35 + rng.random() * 1.15) : (1.85 + rng.random() * 1.45);
      d.sx = Math.cos(ang) * (0.3 + rng.random() * 0.9);
      d.sy = 0.45 + rng.random() * 1.1;
      d.sz = Math.sin(ang) * (0.3 + rng.random() * 0.9);
      d.vx = Math.cos(ang) * spd;
      d.vy = isHeroChunk ? (5.2 + rng.random() * 4.4) : (3.8 + rng.random() * 5.8);
      d.vz = Math.sin(ang) * spd;
      d.grav = 9.4 + rng.random() * 2.6;
      d.bounce = 0.25 + rng.random() * 0.28;
      const sc = isHeroChunk
        ? (0.42 + rng.random() * 0.46)
        : (0.18 + Math.pow(rng.random(), 1.15) * 0.34);
      d.scaleX = sc * (0.88 + rng.random() * 0.40);
      d.scaleY = sc * (0.74 + rng.random() * 0.38);
      d.scaleZ = sc * (0.85 + rng.random() * 0.42);
      d.rotX0 = rng.random() * 6.28;
      d.rotY0 = rng.random() * 6.28;
      d.rotZ0 = rng.random() * 6.28;
      d.spinX = (rng.random() - 0.5) * 6.0;
      d.spinY = (rng.random() - 0.5) * 6.0;
      d.spinZ = (rng.random() - 0.5) * 6.0;
      d.heat0 = isHeroChunk ? (0.35 + rng.random() * 0.45) : (0.55 + rng.random() * 0.45);
      d.seed = rng.random();
    }

    /* ---- 3. 108 Layered Volumetric Pyroclastic Fireball Puffs ---- */
    {
      const { geo, start, vel, params, extra } = this._fireballs;
      let fi = 0;

      // Group A (0..19): 20 Fiery Pyroclastic Wake Fireballs trailing behind the Giant Hero Meteor
      const hero = this._meteors[3];
      for (let i = 0; i < 20; i++, fi++) {
        const frac = 0.14 + (i / 20) * 0.72; // along hero descent path from sky rift down toward center
        const tPass = lerp(hero.tStart, hero.tHit, frac);
        const px = lerp(hero.start.x, hero.target.x, frac);
        const py = lerp(hero.start.y, hero.target.y, frac);
        const pz = lerp(hero.start.z, hero.target.z, frac);
        const i3 = fi * 3;
        const i4 = fi * 4;
        start[i3 + 0] = px + (rng.random() - 0.5) * 0.75;
        start[i3 + 1] = py + (rng.random() - 0.5) * 0.65;
        start[i3 + 2] = pz + (rng.random() - 0.5) * 0.75;

        vel[i3 + 0] = (rng.random() - 0.5) * 0.9;
        vel[i3 + 1] = 0.65 + rng.random() * 0.85;
        vel[i3 + 2] = (rng.random() - 0.5) * 0.9;

        params[i4 + 0] = tPass + 0.05;
        params[i4 + 1] = 1.25 + rng.random() * 0.75;
        params[i4 + 2] = 0.68 + rng.random() * 0.52;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 1.85 + rng.random() * 0.65; // swell multiplier
        extra[i4 + 1] = 1.15;                       // drag
        extra[i4 + 2] = 1.12 + rng.random() * 0.25; // cools into dark smoke quickly
        extra[i4 + 3] = 0.92 + rng.random() * 0.24; // warm fire intensity
      }

      // Group B (20..107): 88 Layered Cauliflower Mushroom Fireball Dome Lobes at Centre
      // Tight, sculpted cauliflower dome silhouette
      for (let i = 0; i < FIREBALL_COUNT - 20; i++, fi++) {
        const i3 = fi * 3;
        const i4 = fi * 4;
        const layerU = i / (FIREBALL_COUNT - 20);
        const isCrown = i < 42;
        const isMidBody = i >= 42 && i < 72;

        const az = (i * 2.399963) + rng.random() * 0.32;
        let r0, y0, vOut, vUp, sz0, szEnd, life, coolRate, heatBias;

        if (isCrown) {
          // Sculpted cauliflower mushroom cap lobes (stays framed nicely inside viewport!)
          const capRing = Math.pow(rng.random(), 0.68);
          r0 = 0.25 + capRing * 0.95;
          y0 = 0.95 + (1.0 - capRing * 0.55) * 0.85 + rng.random() * 0.35;
          vOut = 1.15 + capRing * 1.65;
          vUp = 1.25 + (1.0 - capRing * 0.55) * 1.35;
          sz0 = 0.68 + rng.random() * 0.38;
          szEnd = 1.55 + rng.random() * 0.45;
          life = 2.15 + rng.random() * 0.85;
          coolRate = 1.24 + rng.random() * 0.26; // rims cool into rich dark charcoal mushroom smoke!
          heatBias = 1.05 + rng.random() * 0.18;
        } else if (isMidBody) {
          // Dense blazing orange mid-dome body
          r0 = 0.20 + rng.random() * 1.10;
          y0 = 0.38 + rng.random() * 0.88;
          vOut = 0.95 + rng.random() * 1.45;
          vUp = 0.62 + rng.random() * 1.05;
          sz0 = 0.64 + rng.random() * 0.36;
          szEnd = 1.42 + rng.random() * 0.42;
          life = 1.95 + rng.random() * 0.80;
          coolRate = 1.10 + rng.random() * 0.22;
          heatBias = 1.12 + rng.random() * 0.16;
        } else {
          // Incandescent golden-yellow heart pockets glowing inside the dome
          r0 = rng.random() * 0.72;
          y0 = 0.42 + rng.random() * 0.95;
          vOut = 0.48 + rng.random() * 0.85;
          vUp = 0.65 + rng.random() * 0.95;
          sz0 = 0.54 + rng.random() * 0.30;
          szEnd = 1.28 + rng.random() * 0.36;
          life = 1.65 + rng.random() * 0.68;
          coolRate = 0.98 + rng.random() * 0.20;
          heatBias = 1.22 + rng.random() * 0.12;
        }

        start[i3 + 0] = Math.cos(az) * r0;
        start[i3 + 1] = y0;
        start[i3 + 2] = Math.sin(az) * r0;

        vel[i3 + 0] = Math.cos(az) * vOut;
        vel[i3 + 1] = vUp;
        vel[i3 + 2] = Math.sin(az) * vOut;

        params[i4 + 0] = T_CENTER_IMPACT + 0.06 + layerU * 0.12 + rng.random() * 0.06;
        params[i4 + 1] = life;
        params[i4 + 2] = sz0;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = szEnd;
        extra[i4 + 1] = 1.65 + rng.random() * 0.45; // tight aerodynamic drag sculpts cauliflower dome!
        extra[i4 + 2] = coolRate;
        extra[i4 + 3] = heatBias;
      }

      geo.attributes.aStart.needsUpdate = true;
      geo.attributes.aVel.needsUpdate = true;
      geo.attributes.aParams.needsUpdate = true;
      geo.attributes.aExtra.needsUpdate = true;
    }

    /* ---- 4. 260 Billowing Smoke & Ground-Dust Puffs ---- */
    {
      const { geo, start, vel, params, extra } = this._smoke;
      let si = 0;

      // Group A (0..111): Chunky dark cumulus smoke beads trailing behind ALL 4 meteors (28 puffs/meteor)!
      for (let mIdx = 0; mIdx < METEOR_COUNT; mIdx++) {
        const m = this._meteors[mIdx];
        const perM = 28;
        for (let k = 0; k < perM; k++, si++) {
          const frac = 0.06 + (k / perM) * 0.90;
          const tPass = lerp(m.tStart, m.tHit, frac);
          const i3 = si * 3;
          const i4 = si * 4;
          const spread = m.isHero ? 0.45 : 0.22;
          start[i3 + 0] = lerp(m.start.x, m.target.x, frac) + (rng.random() - 0.5) * spread;
          start[i3 + 1] = lerp(m.start.y, m.target.y, frac) + (rng.random() - 0.5) * spread;
          start[i3 + 2] = lerp(m.start.z, m.target.z, frac) + (rng.random() - 0.5) * spread;

          vel[i3 + 0] = (rng.random() - 0.5) * 0.35;
          vel[i3 + 1] = 0.25 + rng.random() * 0.35;
          vel[i3 + 2] = (rng.random() - 0.5) * 0.35;

          params[i4 + 0] = tPass + 0.04;
          params[i4 + 1] = m.isHero ? (2.05 + rng.random() * 0.75) : (1.85 + rng.random() * 0.85);
          params[i4 + 2] = m.isHero ? (0.58 + rng.random() * 0.34) : (0.30 + rng.random() * 0.20);
          params[i4 + 3] = rng.random();

          extra[i4 + 0] = 1.62 + rng.random() * 0.42;
          extra[i4 + 1] = 1.35;
          extra[i4 + 2] = 0.0; // dark charcoal trail smoke
          extra[i4 + 3] = 0.84 + rng.random() * 0.14;
        }
      }

      // Group B (112..153): 14 Sculpted Ground-Dust Puffs hugging EACH of the 3 dummy impacts
      for (let mIdx = 0; mIdx < 3; mIdx++) {
        const m = this._meteors[mIdx];
        for (let k = 0; k < 14; k++, si++) {
          const ang = (k / 14) * Math.PI * 2 + rng.random() * 0.35;
          const r0 = 0.55 + rng.random() * 0.55;
          const spd = 1.45 + rng.random() * 1.45;
          const i3 = si * 3;
          const i4 = si * 4;
          start[i3 + 0] = m.target.x + Math.cos(ang) * r0;
          start[i3 + 1] = 0.24 + rng.random() * 0.24;
          start[i3 + 2] = m.target.z + Math.sin(ang) * r0;

          vel[i3 + 0] = Math.cos(ang) * spd;
          vel[i3 + 1] = 0.22 + rng.random() * 0.35;
          vel[i3 + 2] = Math.sin(ang) * spd;

          params[i4 + 0] = m.tHit + 0.10 + rng.random() * 0.12;
          params[i4 + 1] = 1.55 + rng.random() * 0.85;
          params[i4 + 2] = 0.38 + rng.random() * 0.24;
          params[i4 + 3] = rng.random();

          extra[i4 + 0] = 1.75 + rng.random() * 0.40;
          extra[i4 + 1] = 1.75;
          extra[i4 + 2] = 1.0; // ground dust
          extra[i4 + 3] = 0.72 + rng.random() * 0.20;
        }
      }

      // Group C (154..217): 64 Low Rolling Ground-Dust Base-Surge Collar
      for (let k = 0; k < 64; k++, si++) {
        const ang = (k / 64) * Math.PI * 2 + (rng.random() - 0.5) * 0.18;
        const isOuterWave = k >= 32;
        const r0 = isOuterWave ? (2.55 + rng.random() * 0.65) : (2.15 + rng.random() * 0.50);
        const spd = isOuterWave ? (2.55 + rng.random() * 1.85) : (1.65 + rng.random() * 1.35);
        const i3 = si * 3;
        const i4 = si * 4;
        start[i3 + 0] = Math.cos(ang) * r0;
        start[i3 + 1] = 0.28 + rng.random() * 0.30;
        start[i3 + 2] = Math.sin(ang) * r0;

        vel[i3 + 0] = Math.cos(ang) * spd;
        vel[i3 + 1] = 0.18 + rng.random() * 0.28;
        vel[i3 + 2] = Math.sin(ang) * spd;

        params[i4 + 0] = T_CENTER_IMPACT + 0.14 + (isOuterWave ? 0.16 : 0.0) + rng.random() * 0.18;
        params[i4 + 1] = 2.65 + rng.random() * 0.85;
        params[i4 + 2] = 0.46 + rng.random() * 0.28;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 1.72 + rng.random() * 0.42;
        extra[i4 + 1] = 1.25 + rng.random() * 0.35;
        extra[i4 + 2] = 1.0; // low sculpted ground dust base surge
        extra[i4 + 3] = 0.78 + rng.random() * 0.18;
      }

      // Group D (218..259): 42 Towering Dark Mushroom Smoke Cap & Cooling Crater Smoke Plumes
      for (let k = 0; k < SMOKE_COUNT - 218; k++, si++) {
        const ang = (k * 2.39996) + rng.random() * 0.38;
        const isCraterSmoke = k >= 30;
        const i3 = si * 3;
        const i4 = si * 4;
        if (!isCraterSmoke) {
          // Sculpted dark charcoal mushroom cloud billowing ABOVE the central crater (y = 2.0..4.5m!)
          const rad = 0.45 + rng.random() * 1.85;
          start[i3 + 0] = Math.cos(ang) * rad;
          start[i3 + 1] = 2.05 + rng.random() * 1.55;
          start[i3 + 2] = Math.sin(ang) * rad;

          vel[i3 + 0] = Math.cos(ang) * (0.85 + rng.random() * 1.05);
          vel[i3 + 1] = 0.72 + rng.random() * 0.85;
          vel[i3 + 2] = Math.sin(ang) * (0.85 + rng.random() * 1.05);

          params[i4 + 0] = 3.65 + rng.random() * 0.55;
          params[i4 + 1] = 2.05 + rng.random() * 0.65;
          params[i4 + 2] = 0.74 + rng.random() * 0.42;
          params[i4 + 3] = rng.random();

          extra[i4 + 0] = 1.65 + rng.random() * 0.35;
          extra[i4 + 1] = 1.15;
          extra[i4 + 2] = 2.0; // rising mushroom cap smoke
          extra[i4 + 3] = 0.82 + rng.random() * 0.14;
        } else {
          // Subtle curling wisps drifting lazily off outer craters
          const m = this._meteors[k % 4];
          start[i3 + 0] = m.target.x + (rng.random() - 0.5) * 0.75;
          start[i3 + 1] = 0.45 + rng.random() * 0.45;
          start[i3 + 2] = m.target.z + (rng.random() - 0.5) * 0.75;

          vel[i3 + 0] = (rng.random() - 0.5) * 0.35;
          vel[i3 + 1] = 0.65 + rng.random() * 0.55;
          vel[i3 + 2] = (rng.random() - 0.5) * 0.35;

          params[i4 + 0] = 3.95 + rng.random() * 0.85;
          params[i4 + 1] = 1.75 + rng.random() * 0.65;
          params[i4 + 2] = 0.36 + rng.random() * 0.24;
          params[i4 + 3] = rng.random();

          extra[i4 + 0] = 1.75;
          extra[i4 + 1] = 1.05;
          extra[i4 + 2] = 2.0;
          extra[i4 + 3] = 0.55 + rng.random() * 0.18;
        }
      }

      geo.attributes.aStart.needsUpdate = true;
      geo.attributes.aVel.needsUpdate = true;
      geo.attributes.aParams.needsUpdate = true;
      geo.attributes.aExtra.needsUpdate = true;
    }

    /* ---- 5. 84 Flickering Crater & Burning-Dummy Flame Tongues ---- */
    {
      const { geo, start, vel, params, extra } = this._craterFlames;
      let ci = 0;

      // 18 flames per crater (3 dummy craters + 30 flames in big central crater!)
      for (let mIdx = 0; mIdx < METEOR_COUNT; mIdx++) {
        const m = this._meteors[mIdx];
        const count = m.isHero ? 30 : 18;
        for (let k = 0; k < count; k++, ci++) {
          const ang = (k / count) * Math.PI * 2 + rng.random() * 0.5;
          const r = Math.pow(rng.random(), 0.75) * (m.isHero ? 1.35 : 0.95);
          const isDummyTorso = !m.isHero && k < 6; // licking fire directly on struck dummy body!
          const i3 = ci * 3;
          const i4 = ci * 4;

          start[i3 + 0] = m.target.x + Math.cos(ang) * (isDummyTorso ? 0.28 : r);
          start[i3 + 1] = isDummyTorso ? (0.95 + rng.random() * 0.95) : 0.04;
          start[i3 + 2] = m.target.z + Math.sin(ang) * (isDummyTorso ? 0.28 : r);

          vel[i3 + 0] = (rng.random() - 0.5) * 0.14;
          vel[i3 + 1] = 0.06 + rng.random() * 0.10;
          vel[i3 + 2] = (rng.random() - 0.5) * 0.14;

          const startDelay = m.isHero ? (0.85 + rng.random() * 0.95) : (0.12 + rng.random() * 1.45);
          params[i4 + 0] = m.tHit + startDelay;
          params[i4 + 1] = m.isHero ? (1.85 + rng.random() * 1.15) : (2.15 + rng.random() * 1.25);
          params[i4 + 2] = (m.isHero ? 0.42 : 0.30) + rng.random() * 0.26;
          params[i4 + 3] = rng.random();

          extra[i4 + 0] = 2.0 + rng.random() * 1.25; // flame tongue height ratio
          extra[i4 + 1] = 0.16 + rng.random() * 0.14; // sway amp
          extra[i4 + 2] = 8.0 + rng.random() * 6.0;   // flicker Hz
          extra[i4 + 3] = isDummyTorso ? 0.85 : (0.72 + rng.random() * 0.32);
        }
      }

      geo.attributes.aStart.needsUpdate = true;
      geo.attributes.aVel.needsUpdate = true;
      geo.attributes.aParams.needsUpdate = true;
      geo.attributes.aExtra.needsUpdate = true;
    }

    /* ---- 6. 440 Lava-Comet Sparks, Impact Streaks & Falling Release Embers ---- */
    {
      const { geo, start, vel, params, extra } = this._sparks;
      let ki = 0;

      // Group A (0..59): 60 Sparks shedding along the 4 plunging meteor trails!
      for (let i = 0; i < 60; i++, ki++) {
        const m = this._meteors[i % METEOR_COUNT];
        const frac = 0.12 + rng.random() * 0.84;
        const tPass = lerp(m.tStart, m.tHit, frac);
        const i3 = ki * 3;
        const i4 = ki * 4;
        start[i3 + 0] = lerp(m.start.x, m.target.x, frac) + (rng.random() - 0.5) * 0.45;
        start[i3 + 1] = lerp(m.start.y, m.target.y, frac) + (rng.random() - 0.5) * 0.45;
        start[i3 + 2] = lerp(m.start.z, m.target.z, frac) + (rng.random() - 0.5) * 0.45;

        vel[i3 + 0] = -m.dir.x * (1.2 + rng.random() * 2.2) + (rng.random() - 0.5) * 1.6;
        vel[i3 + 1] = -m.dir.y * (0.8 + rng.random() * 1.4) + (rng.random() - 0.5) * 1.2;
        vel[i3 + 2] = -m.dir.z * (1.2 + rng.random() * 2.2) + (rng.random() - 0.5) * 1.6;

        params[i4 + 0] = tPass;
        params[i4 + 1] = 0.48 + rng.random() * 0.42;
        params[i4 + 2] = 0.055 + rng.random() * 0.045;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 3.2;  // gravity
        extra[i4 + 1] = 0.9;  // drag
        extra[i4 + 2] = 1.65; // streak
        extra[i4 + 3] = 1.05;
      }

      // Group B (60..149): 30 Radial Impact Spark Streaks at EACH struck dummy (direct hit + shockwave hit)!
      for (let mIdx = 0; mIdx < 3; mIdx++) {
        const m = this._meteors[mIdx];
        for (let k = 0; k < 30; k++, ki++) {
          const isSecondHit = k >= 20;
          const ang = (k / 20) * Math.PI * 2 + rng.random() * 0.5;
          const elev = 0.25 + rng.random() * 0.95;
          const ce = Math.cos(elev);
          const spd = 4.2 + rng.random() * 5.8;
          const i3 = ki * 3;
          const i4 = ki * 4;

          start[i3 + 0] = m.target.x + (rng.random() - 0.5) * 0.4;
          start[i3 + 1] = isSecondHit ? (0.8 + rng.random() * 1.0) : (0.35 + rng.random() * 0.85);
          start[i3 + 2] = m.target.z + (rng.random() - 0.5) * 0.4;

          vel[i3 + 0] = Math.cos(ang) * ce * spd;
          vel[i3 + 1] = Math.sin(elev) * spd + 1.2;
          vel[i3 + 2] = Math.sin(ang) * ce * spd;

          params[i4 + 0] = (isSecondHit ? T_SHOCK_HIT : m.tHit) + rng.random() * 0.12;
          params[i4 + 1] = 0.72 + rng.random() * 0.65;
          params[i4 + 2] = 0.068 + rng.random() * 0.055;
          params[i4 + 3] = rng.random();

          extra[i4 + 0] = 6.8 + rng.random() * 2.2;
          extra[i4 + 1] = 0.65;
          extra[i4 + 2] = 2.4 + rng.random() * 1.4;
          extra[i4 + 3] = 1.15;
        }
      }

      // Group C (150..309): 160 Sleek Radial Lava-Comet Darts shooting OUT PAST the Fireball Dome
      for (let i = 0; i < 160; i++, ki++) {
        const isHeroComet = i < 28; // Crisp blazing comet darts arcing across sky!
        const az = (i * 2.39996) + rng.random() * 0.35;
        const elev = isHeroComet
          ? (0.30 + rng.random() * 0.76)
          : (0.16 + Math.pow(rng.random(), 0.75) * 1.08);
        const ce = Math.cos(elev);
        const spd = isHeroComet ? (8.2 + rng.random() * 5.2) : (4.8 + rng.random() * 5.6);
        const i3 = ki * 3;
        const i4 = ki * 4;

        // Spawn outside core fireball shell so streaks frame the dome instead of cluttering its face!
        const r0 = isHeroComet ? (1.45 + rng.random() * 0.85) : (1.15 + rng.random() * 1.10);
        start[i3 + 0] = Math.cos(az) * r0;
        start[i3 + 1] = 0.95 + rng.random() * 1.45;
        start[i3 + 2] = Math.sin(az) * r0;

        vel[i3 + 0] = Math.cos(az) * ce * spd;
        vel[i3 + 1] = Math.sin(elev) * spd + 1.15;
        vel[i3 + 2] = Math.sin(az) * ce * spd;

        params[i4 + 0] = T_CENTER_IMPACT + 0.14 + rng.random() * 0.55;
        params[i4 + 1] = isHeroComet ? (1.45 + rng.random() * 0.80) : (1.05 + rng.random() * 0.95);
        params[i4 + 2] = isHeroComet ? (0.048 + rng.random() * 0.026) : (0.032 + rng.random() * 0.026);
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = isHeroComet ? (4.6 + rng.random() * 1.6) : (5.8 + rng.random() * 2.2);
        extra[i4 + 1] = isHeroComet ? 0.30 : 0.55;
        extra[i4 + 2] = isHeroComet ? (3.8 + rng.random() * 1.6) : (1.9 + rng.random() * 1.1);
        extra[i4 + 3] = isHeroComet ? 1.15 : 0.92;
      }

      // Group D (310..439): 130 Falling & Drifting Glowing Release Embers
      for (let i = 0; i < SPARK_COUNT - 310; i++, ki++) {
        const az = rng.random() * Math.PI * 2;
        const rad = 0.7 + Math.pow(rng.random(), 0.72) * 5.8;
        const i3 = ki * 3;
        const i4 = ki * 4;

        start[i3 + 0] = Math.cos(az) * rad;
        start[i3 + 1] = 1.6 + rng.random() * 3.8;
        start[i3 + 2] = Math.sin(az) * rad;

        vel[i3 + 0] = Math.cos(az) * (0.45 + rng.random() * 1.05);
        vel[i3 + 1] = -0.35 - rng.random() * 0.65;
        vel[i3 + 2] = Math.sin(az) * (0.45 + rng.random() * 1.05);

        params[i4 + 0] = 3.45 + rng.random() * 1.35;
        params[i4 + 1] = 1.85 + rng.random() * 1.15;
        params[i4 + 2] = 0.042 + rng.random() * 0.036;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 0.22;
        extra[i4 + 1] = 0.42;
        extra[i4 + 2] = 0.0;
        extra[i4 + 3] = 1.05 + rng.random() * 0.35;
      }

      geo.attributes.aStart.needsUpdate = true;
      geo.attributes.aVel.needsUpdate = true;
      geo.attributes.aParams.needsUpdate = true;
      geo.attributes.aExtra.needsUpdate = true;
    }
  }

  onSpawn() {
    this.duration = TOTAL_DURATION * settings.global.lifetime;
    this.root.position.copy(this.centre);

    // Guard against CameraShake.reset() leaving stale `_time` across deterministic seeks.
    if (this.ctx.shake && this.ctx.shake.trauma <= 0.0001) {
      this.ctx.shake._time = 0;
    }

    this.lightMain = this.ctx.lights.acquire();
    this.lightAccent = this.ctx.lights.acquire();

    this._leftFxDone = false;
    this._rightFxDone = false;
    this._backFxDone = false;
    this._centerFxDone = false;
    this._shockFxDone = false;

    this._initDeterministicData();
    this._resetVisualState();

    // Schedule deterministic staggered DIRECT meteor hits (~1.2) + central shockwave hit (~0.7) on all 3 dummies!
    const dummies = this.ctx.dummies;
    if (dummies?.hit) {
      const dummyMeteors = [
        { idx: 0, name: 'left', twist: 0.42 },
        { idx: 1, name: 'right', twist: -0.44 },
        { idx: 2, name: 'back', twist: 0.36 }
      ];
      for (const dm of dummyMeteors) {
        const m = this._meteors[dm.idx];

        // 1. Direct staggered meteor impact (~1.2 strength, orange flash)
        _dir.set(m.dir.x * 0.65 + m.target.x * 0.15, 0, m.dir.z * 0.65 + m.target.z * 0.15);
        if (_dir.lengthSq() > 1e-4) _dir.normalize();
        else _dir.set(0, 0, 1);

        dummies.hit(dm.name, {
          time: m.tHit,
          strength: 1.20,
          dir: { x: _dir.x, z: _dir.z },
          stiffness: 94,
          damping: 0.25,
          twist: dm.twist,
          flashColor: '#ff7a22',
          flashIntensity: 1.85
        });

        // 2. Central peak shockwave second impact (~0.72 strength) when flame wave hits r = 4.95m!
        _dir.set(m.target.x, 0, m.target.z);
        if (_dir.lengthSq() > 1e-4) _dir.normalize();
        else _dir.set(0, 0, -1);

        dummies.hit(dm.name, {
          time: T_SHOCK_HIT,
          strength: 0.72,
          dir: { x: _dir.x, z: _dir.z },
          stiffness: 106,
          damping: 0.28,
          twist: -dm.twist * 0.55,
          flashColor: '#ff962c',
          flashIntensity: 1.55
        });
      }
    }
  }

  _updateSkyRift(t, fade) {
    const cfg = this.config;
    const openIn = Easing.outCubic(saturate((t - T_RIFT_START) / 0.42));
    const closeOut = 1.0 - smoothstep(T_LINGER_FADE - 0.15, this.duration - 0.25, t);
    const open = openIn * closeOut;
    if (open <= 0.005 || fade <= 0.005) {
      this.skyRiftMesh.visible = false;
      return;
    }

    this.skyRiftMesh.visible = true;
    // Brief warm orange reflection on the storm clouds as barrage & hero meteors pass through
    const passA = smoothstep(0.35, 0.72, t) * (1.0 - smoothstep(1.15, 1.55, t));
    const passHero = smoothstep(1.82, 2.08, t) * (1.0 - smoothstep(2.38, 2.68, t));
    const u = this.skyRiftMat.uniforms;
    u.uShotTime.value = t;
    u.uOpen.value = open;
    u.uOpacity.value = cfg.riftOpacity * fade * settings.global.opacity;
    u.uMeteorFlash.value = Math.max(passA * 0.65, passHero * 1.1);
    u.uColorSky.value.copy(getColor(cfg.colorRiftSky));
    u.uColorCloud.value.copy(getColor(cfg.colorRiftCloud));
  }

  _updateSigilsAndCraters(t, fade) {
    const cfg = this.config;

    for (let i = 0; i < METEOR_COUNT; i++) {
      const m = this._meteors[i];

      /* ---- Glowing Red-Gold Target Sigils ---- */
      const sigilStart = T_SIGIL_START + (i === 3 ? 0.04 : i * 0.025);
      const reveal = Easing.outCubic(saturate((t - sigilStart) / 0.28));
      // Sigils stay blazing bright through impact, then dim gracefully beneath the lava crater & explosion!
      const postHitDim = i === 3
        ? (1.0 - smoothstep(T_CENTER_IMPACT + 0.12, T_CENTER_IMPACT + 1.05, t))
        : (1.0 - smoothstep(m.tHit + 0.55, m.tHit + 1.55, t));
      const sigInt = reveal * postHitDim * fade;

      if (sigInt > 0.006 && t >= sigilStart) {
        this.sigilMeshes[i].visible = true;
        // Charge intensifies dramatically during the final 0.55s before impact
        const charge = smoothstep(m.tHit - 0.65, m.tHit - 0.02, t) * (1.0 - smoothstep(m.tHit, m.tHit + 0.25, t));
        const su = this.sigilMats[i].uniforms;
        su.uShotTime.value = t;
        su.uReveal.value = reveal;
        su.uIntensity.value = sigInt * cfg.sigilGlow * (i === 3 ? 1.12 : 1.0);
        su.uCharge.value = charge;
        su.uSeed.value = m.seed;
        su.uColorHot.value.copy(getColor(cfg.colorSigilHot));
        su.uColorMid.value.copy(getColor(cfg.colorSigilMid));
        su.uColorDeep.value.copy(getColor(cfg.colorSigilDeep));
      } else {
        this.sigilMeshes[i].visible = false;
      }

      /* ---- Cooling Glowing Lava Craters ---- */
      const cAge = t - m.tHit;
      if (cAge >= 0 && fade > 0.005) {
        const appear = Easing.outQuad(saturate(cAge / 0.14));
        // Craters glow bright molten orange-yellow after impact, then cool steadily during release!
        const coolDur = m.isHero ? 2.85 : 3.40;
        const heat = lerp(1.18, 0.16, smoothstep(0.35, coolDur, cAge)) * (1.0 - smoothstep(T_LINGER_FADE + 0.25, this.duration, t));
        this.craterMeshes[i].visible = true;
        const cu = this.craterMats[i].uniforms;
        cu.uShotTime.value = t;
        cu.uAppear.value = appear;
        cu.uHeat.value = heat * cfg.craterGlow;
        cu.uOpacity.value = fade * settings.global.opacity;
        cu.uSeed.value = m.seed;
        cu.uColorChar.value.copy(getColor(cfg.colorRockDark));
        cu.uColorMagmaDeep.value.copy(getColor(cfg.colorMagmaDeep));
        cu.uColorMagmaMid.value.copy(getColor(cfg.colorMagmaMid));
        cu.uColorMagmaHot.value.copy(getColor(cfg.colorMagmaHot));
      } else {
        this.craterMeshes[i].visible = false;
      }
    }
  }

  _updateMeteors(t, fade) {
    const cfg = this.config;

    for (let i = 0; i < METEOR_COUNT; i++) {
      const m = this._meteors[i];
      const a = this.meteorAssemblies[i];
      const dur = Math.max(m.tHit - m.tStart, 0.1);
      const p = (t - m.tStart) / dur;

      // Meteor rock & entry-plasma sheath visible from tStart until exact touchdown (+ tiny 0.04s bury)
      if (p >= 0.0 && p <= 1.03 && fade > 0.005) {
        // Gentle acceleration as meteor plunges down into gravity well (p^1.12)
        const travel = Math.pow(clamp(p, 0.0, 1.02), 1.12);
        _pos.lerpVectors(m.start, m.target, travel);
        // Stop center just above floor at final impact frame
        _pos.y = Math.max(_pos.y, m.rockRadius * 0.25);

        const enterFade = smoothstep(0.0, 0.10, p);
        const hitHide = 1.0 - smoothstep(0.97, 1.03, p);
        const sc = m.rockRadius * cfg.meteorScale * (0.78 + 0.22 * enterFade);

        // 1. Tumbling Craggy Magma Rock Core
        a.rockMesh.visible = hitHide > 0.05;
        if (a.rockMesh.visible) {
          a.rockMesh.position.copy(_pos);
          _quat.setFromAxisAngle(m.tumbleAxis, (t - m.tStart) * m.tumbleSpeed + m.seed * 6.28);
          a.rockMesh.quaternion.copy(_quat);
          a.rockMesh.scale.setScalar(sc);

          const ru = a.rockMat.uniforms;
          ru.uShotTime.value = t;
          ru.uSeed.value = m.seed;
          ru.uMagmaGlow.value = 1.25 * cfg.plasmaGlow;
          ru.uNoseDir.value.copy(m.dir);
          ru.uColorDark.value.copy(getColor(cfg.colorRockDark));
          ru.uColorMid.value.copy(getColor(cfg.colorRockMid));
          ru.uColorMagmaDeep.value.copy(getColor(cfg.colorMagmaDeep));
          ru.uColorMagmaMid.value.copy(getColor(cfg.colorMagmaMid));
          ru.uColorMagmaHot.value.copy(getColor(cfg.colorMagmaHot));
          ru.uColorPlasma.value.copy(getColor(cfg.colorPlasmaMid));
        }

        // 2. Aerodynamic Blue-White Entry-Plasma Bow-Shock Sheath (local +Z aligned along m.dir!)
        a.sheathMesh.visible = hitHide > 0.02;
        if (a.sheathMesh.visible) {
          a.sheathMesh.position.copy(_pos);
          _quat.setFromUnitVectors(_zAxis, m.dir);
          a.sheathMesh.quaternion.copy(_quat);
          // Slightly elongated sleek aerodynamic cone
          const wakeStretch = m.isHero ? 1.15 : 1.38;
          a.sheathMesh.scale.set(sc * 1.04, sc * 1.04, sc * wakeStretch);

          const pu = a.sheathMat.uniforms;
          pu.uShotTime.value = t;
          pu.uIntensity.value = enterFade * hitHide * cfg.plasmaGlow * fade;
          pu.uSeed.value = m.seed;
          pu.uColorPlasmaCore.value.copy(getColor(cfg.colorPlasmaCore));
          pu.uColorPlasmaMid.value.copy(getColor(cfg.colorPlasmaMid));
          pu.uColorPlasmaDeep.value.copy(getColor(cfg.colorPlasmaDeep));
          pu.uColorFireMid.value.copy(getColor(cfg.colorFireMid));
          pu.uColorFireHot.value.copy(getColor(cfg.colorFireCore));
        }
      } else {
        a.rockMesh.visible = false;
        a.sheathMesh.visible = false;
      }

      // 3. Long Volumetric Smoke Trail Ribbon (persists & drifts softly after meteor impact!)
      const ribbonFadeOut = 1.0 - smoothstep(m.tHit + 0.55, m.tHit + (m.isHero ? 1.95 : 1.75), t);
      const ribbonIn = smoothstep(0.08, 0.25, p);
      const ribbonAlpha = ribbonIn * ribbonFadeOut * fade;
      if (p > 0.08 && ribbonAlpha > 0.01) {
        const travel = Math.pow(clamp(p, 0.0, 1.0), 1.12);
        const trailLen = m.dist * travel;
        _pos.lerpVectors(m.start, m.target, travel);
        // Subtle upward drift of smoke column after impact
        const postAge = Math.max(0, t - m.tHit);
        _pos.y += postAge * 0.28;

        a.ribbonMesh.visible = true;
        a.ribbonMesh.position.copy(_pos);
        _quat.setFromUnitVectors(_zAxis, m.dir);
        a.ribbonMesh.quaternion.copy(_quat);
        const rad = (m.isHero ? 1.15 : 0.46) * (1.0 + postAge * 0.35) * cfg.meteorScale;
        a.ribbonMesh.scale.set(rad, rad, Math.max(trailLen, 0.2));

        const rbu = a.ribbonMat.uniforms;
        rbu.uShotTime.value = t;
        rbu.uOpacity.value = ribbonAlpha * cfg.smokeOpacity * 0.45 * settings.global.opacity;
        rbu.uHeadFire.value = 1.0 - smoothstep(m.tHit - 0.02, m.tHit + 0.42, t);
        rbu.uSeed.value = m.seed;
        rbu.uColorSmokeDark.value.copy(getColor(cfg.colorSmokeDark));
        rbu.uColorSmokeMid.value.copy(getColor(cfg.colorSmokeMid));
        rbu.uColorFire.value.copy(getColor(cfg.colorFireMid));
        rbu.uColorFireHot.value.copy(getColor(cfg.colorFireCore));
      } else {
        a.ribbonMesh.visible = false;
      }
    }
  }

  _updateImpactsAndShockwaves(t, fade) {
    const cfg = this.config;

    /* ---- 1. Kinetic Impact Starbursts ---- */
    for (let i = 0; i < METEOR_COUNT; i++) {
      const m = this._meteors[i];
      const age = t - m.tHit;
      const dur = m.isHero ? 0.38 : 0.26;
      if (age >= -0.02 && age <= dur && fade > 0.005) {
        const u = saturate((age + 0.02) / dur);
        const env = smoothstep(0.0, 0.14, u) * (1.0 - smoothstep(0.38, 1.0, u));
        const sc = (m.isHero ? lerp(1.65, 3.65, Easing.outCubic(u)) : lerp(0.85, 2.05, Easing.outCubic(u))) * cfg.meteorScale;

        this.burstMeshes[i].visible = env > 0.01;
        this.burstMeshes[i].scale.set(sc, sc * (m.isHero ? 0.92 : 0.85), sc);
        this.burstMeshes[i].rotation.y = m.seed * 6.28 + u * 0.22;

        const bu = this.burstMats[i].uniforms;
        bu.uIntensity.value = env * cfg.flashGlow * (m.isHero ? 1.04 : 0.96) * fade;
        bu.uWarmMix.value = smoothstep(0.32, 0.85, u) * (m.isHero ? 0.55 : 0.35);
        bu.uColorCore.value.copy(getColor(cfg.colorPlasmaCore));
        bu.uColorEdge.value.copy(getColor(cfg.colorPlasmaMid));
        bu.uColorWarm.value.copy(getColor(cfg.colorFireMid));
      } else {
        this.burstMeshes[i].visible = false;
      }
    }

    /* ---- 2. Dummy Impacts: Jagged Blue Floor Shockwaves & Molten Fire Splash Crowns ---- */
    for (let i = 0; i < 3; i++) {
      const m = this._meteors[i];
      const age = t - m.tHit;

      // Jagged ice-blue floor shockwave ring
      if (age >= 0 && age <= 1.25 && fade > 0.005) {
        const u = saturate(age / 1.25);
        const ringR = lerp(0.18, 0.96, Easing.outCubic(u));
        const env = smoothstep(0.0, 0.08, u) * (1.0 - smoothstep(0.42, 1.0, u));
        this.blueRingMeshes[i].visible = env > 0.008;
        const ru = this.blueRingMats[i].uniforms;
        ru.uShotTime.value = t;
        ru.uRadius.value = ringR;
        ru.uIntensity.value = env * cfg.shockwaveGlow * 1.02 * fade;
        ru.uSeed.value = m.seed;
        ru.uColorCore.value.copy(getColor(cfg.colorPlasmaCore));
        ru.uColorMid.value.copy(getColor(cfg.colorPlasmaMid));
        ru.uColorDeep.value.copy(getColor(cfg.colorPlasmaDeep));
      } else {
        this.blueRingMeshes[i].visible = false;
      }

      // Blazing molten orange upward splash crown
      const spAge = age - 0.16;
      if (spAge >= 0 && spAge <= 0.85 && fade > 0.005) {
        const u = saturate(spAge / 0.82);
        const env = smoothstep(0.0, 0.16, u) * (1.0 - smoothstep(0.45, 1.0, u));
        const sc = lerp(0.55, 1.18, Easing.outCubic(u)) * cfg.meteorScale;
        this.splashMeshes[i].visible = env > 0.008;
        this.splashMeshes[i].scale.set(sc, sc * lerp(0.85, 1.22, u), sc);
        this.splashMeshes[i].rotation.y = m.seed * 6.28;

        const mu = this.splashMats[i].uniforms;
        mu.uShotTime.value = t;
        mu.uProgress.value = Easing.outQuad(u);
        mu.uIntensity.value = env * cfg.fireballGlow * 1.12 * fade;
        mu.uColorCore.value.copy(getColor(cfg.colorFireCore));
        mu.uColorMid.value.copy(getColor(cfg.colorFireMid));
        mu.uColorDeep.value.copy(getColor(cfg.colorFireDeep));
      } else {
        this.splashMeshes[i].visible = false;
      }
    }

    /* ---- 3. Central Jagged Fiery Sunburst Floor Shockwave ---- */
    const fwAge = t - T_FLAME_WAVE_START;
    if (fwAge >= 0 && fwAge <= 1.55 && fade > 0.005) {
      const leadR = evalFlameWaveRadius(t);
      const u = saturate(fwAge / 1.55);
      const env = smoothstep(0.0, 0.12, u) * (1.0 - smoothstep(0.44, 1.0, u));
      this.flameWaveMesh.visible = env > 0.008;
      const fu = this.flameWaveMat.uniforms;
      fu.uShotTime.value = t;
      fu.uLeadRadius.value = leadR;
      fu.uQuadHalfSize.value = 9.5;
      fu.uIntensity.value = env * cfg.shockwaveGlow * 1.08 * fade;
      fu.uColorCore.value.copy(getColor(cfg.colorFireCore));
      fu.uColorMid.value.copy(getColor(cfg.colorFireMid));
      fu.uColorDeep.value.copy(getColor(cfg.colorFireDeep));
    } else {
      this.flameWaveMesh.visible = false;
    }
  }

  _updateDebris(t, fade) {
    const cfg = this.config;
    if (t < T_HIT_LEFT || fade <= 0.005) {
      this.debrisMesh.visible = false;
      return;
    }

    let anyVis = false;
    for (let i = 0; i < DEBRIS_COUNT; i++) {
      const d = this._debris[i];
      const age = t - d.tStart;
      if (age < 0 || age > d.life) {
        this.debrisMesh.setMatrixAt(i, _zeroMat);
        this._debrisData[i * 4 + 2] = 0;
        continue;
      }

      const u = age / d.life;
      // Analytic ballistic arc with deterministic floor bounce at y = r_chunk
      const floorY = d.scaleY * 0.42;
      let px = d.sx + d.vx * age;
      let pz = d.sz + d.vz * age;
      let py = d.sy + d.vy * age - 0.5 * d.grav * age * age;

      // Exact deterministic bounce if rock hits the stone floor!
      if (py < floorY) {
        const disc = Math.max(d.vy * d.vy + 2.0 * d.grav * Math.max(d.sy - floorY, 0.0), 0.0);
        const tGround = (d.vy + Math.sqrt(disc)) / Math.max(d.grav, 0.1);
        const after = Math.max(0.0, age - tGround);
        const vHitY = Math.sqrt(disc);
        const vBounceY = vHitY * d.bounce;
        const bounceH = vBounceY * after - 0.5 * d.grav * after * after;
        py = floorY + Math.max(0.0, bounceH);
        // Ground friction slows horizontal slide after bounce
        const slideDisp = (1.0 - Math.exp(-2.8 * after)) / 2.8;
        px = d.sx + d.vx * (tGround + slideDisp * 0.65);
        pz = d.sz + d.vz * (tGround + slideDisp * 0.65);
      }

      anyVis = true;
      const fadeIn = smoothstep(0.0, 0.06, u);
      const fadeOut = 1.0 - smoothstep(0.76, 1.0, u);
      const shrink = 1.0 - smoothstep(0.82, 1.0, u) * 0.65;
      const alpha = fadeIn * fadeOut * fade;

      const spinSlow = py <= floorY + 0.02 ? 0.35 : 1.0;
      _euler.set(
        d.rotX0 + d.spinX * age * spinSlow,
        d.rotY0 + d.spinY * age * spinSlow,
        d.rotZ0 + d.spinZ * age * spinSlow
      );
      _quat.setFromEuler(_euler);
      _pos.set(px, py, pz);
      _scale.set(
        d.scaleX * shrink * cfg.meteorScale,
        d.scaleY * shrink * cfg.meteorScale,
        d.scaleZ * shrink * cfg.meteorScale
      );
      _mat4.compose(_pos, _quat, _scale);
      this.debrisMesh.setMatrixAt(i, _mat4);

      const i4 = i * 4;
      this._debrisData[i4 + 0] = d.heat0 * (1.0 - u * 0.78);
      this._debrisData[i4 + 1] = d.seed;
      this._debrisData[i4 + 2] = alpha;
      this._debrisData[i4 + 3] = 0.0;
    }

    this.debrisMesh.visible = anyVis;
    if (anyVis) {
      this.debrisMesh.instanceMatrix.needsUpdate = true;
      this._debrisDataAttr.needsUpdate = true;
      const du = this.debrisMat.uniforms;
      du.uShotTime.value = t;
      du.uColorDark.value.copy(getColor(cfg.colorRockDark));
      du.uColorMid.value.copy(getColor(cfg.colorRockMid));
      du.uColorMagma.value.copy(getColor(cfg.colorMagmaMid));
      du.uColorHot.value.copy(getColor(cfg.colorMagmaHot));
    }
  }

  /** Drive continuous molten orange 'burn' cooling to dark char + ash dust 'coat' on all 3 dummies! */
  _updateDummies(t) {
    const dummies = this.ctx.dummies;
    if (!dummies?.setStatus || !dummies?.setRim) return;

    const lingerClear = 1.0 - smoothstep(T_LINGER_FADE + 0.15, this.duration - 0.10, t);
    const list = [
      { name: 'left', tHit: T_HIT_LEFT },
      { name: 'right', tHit: T_HIT_RIGHT },
      { name: 'back', tHit: T_HIT_BACK }
    ];

    for (const h of list) {
      const hitIn = smoothstep(h.tHit - 0.02, h.tHit + 0.10, t);
      const shockIn = smoothstep(T_SHOCK_HIT - 0.03, T_SHOCK_HIT + 0.10, t);

      // Total burn amount jumps high on direct meteor strike, stays charred through release, then clears
      const burnAmt = clamp((hitIn * 0.84 + shockIn * 0.14) * lingerClear, 0.0, 0.96);

      // Molten orange glow: blazing bright on direct meteor hit + reignited by central shockwave -> cools to char!
      const hitGlow = t >= h.tHit ? Math.exp(-(t - h.tHit) * 1.45) * 0.98 : 0.0;
      const shockGlow = t >= T_SHOCK_HIT ? Math.exp(-(t - T_SHOCK_HIT) * 1.15) * 0.92 : 0.0;
      const emberTail = smoothstep(h.tHit, h.tHit + 0.35, t) * (1.0 - smoothstep(3.45, 4.75, t)) * 0.42;
      const burnGlow = clamp(Math.max(hitGlow, shockGlow, emberTail) * lingerClear, 0.0, 1.0);

      dummies.setStatus(h.name, 'burn', burnAmt, {
        color: '#ff5a10',
        glow: burnGlow,
        origin: this.centre
      });

      // Ash / dust settling gently on dummy shoulders during the dust base surge & release
      const dustAmt = smoothstep(T_SHOCK_HIT + 0.05, T_SHOCK_HIT + 0.75, t) * 0.34 * lingerClear;
      dummies.setStatus(h.name, 'coat', dustAmt, {
        color: '#4c4440',
        metalness: 0.0,
        roughness: 0.94,
        drip: 0.25,
        dripSpeed: 0.15
      });

      // Darkened charred surface tint once molten glow cools down
      const charPhase = smoothstep(3.35, 4.15, t) * lingerClear;
      dummies.setTint?.(h.name, '#1a1412', charPhase * 0.40);

      // Blazing molten orange Fresnel rim on impacts -> dim charred rim -> restore cyan rim cleanly
      const hitSpike = (t >= h.tHit ? Math.exp(-(t - h.tHit) * 5.0) : 0.0)
        + (t >= T_SHOCK_HIT ? Math.exp(-(t - T_SHOCK_HIT) * 4.5) * 0.85 : 0.0);
      const fireLight = smoothstep(T_CENTER_IMPACT, T_CENTER_IMPACT + 0.25, t)
        * (1.0 - smoothstep(3.55, 4.45, t));

      _curRim.copy(_defaultRim)
        .lerp(_burnRimCol, clamp(hitIn * 0.75 + fireLight * 0.55, 0, 1))
        .lerp(_flashRimCol, clamp(hitSpike * 0.65, 0, 1))
        .lerp(_charRimCol, charPhase * 0.48 * (1.0 - burnGlow));

      const rimInt = lerp(2.15, 3.15, clamp(burnGlow * 0.85 + fireLight * 0.45, 0, 1))
        + hitSpike * 1.45 - charPhase * 0.55;
      dummies.setRim(h.name, _curRim, Math.max(0.85, rimInt));
    }
  }

  onUpdate(t, dt) {
    const cfg = this.config;
    const expScale = settings.global.explosionIntensity;
    const fade = 1.0 - smoothstep(T_LINGER_FADE, this.duration, t);

    /* ---- One-shot impact decals, camera shake & capped screen flash ---- */
    const triggerDummyImpact = (idx) => {
      const m = this._meteors[idx];
      _decalPos.set(this.centre.x + m.target.x, 0, this.centre.z + m.target.z);
      const scorchDecal = this.ctx.decals?.spawn(DecalType.SCORCH, _decalPos, {
        radius: 2.05,
        life: 4.2,
        colorA: getColor(cfg.colorRockDark),
        colorB: getColor(cfg.colorMagmaMid),
        intensity: 0.72,
        height: 0.012
      });
      if (scorchDecal) {
        scorchDecal.material.uniforms.uSeed.value = (idx * 0.287 + 0.17) % 1.0;
        scorchDecal.mesh.rotation.y = (idx * 2.094 + 0.43) % (Math.PI * 2);
      }
      const shockDecal = this.ctx.decals?.spawn(DecalType.SHOCKWAVE, _decalPos, {
        radius: 2.85,
        life: 0.62,
        colorA: _blueShockA,
        colorB: _blueShockB,
        intensity: 0.52,
        width: 0.095,
        growth: 0.34,
        height: 0.025
      });
      if (shockDecal) {
        shockDecal.material.uniforms.uSeed.value = (idx * 0.353 + 0.29) % 1.0;
        shockDecal.mesh.rotation.y = (idx * 2.094 + 1.15) % (Math.PI * 2);
      }
      this.ctx.shake?.add(0.058 * expScale, 4.4, 24);
    };

    if (t >= T_HIT_LEFT && !this._leftFxDone) {
      this._leftFxDone = true;
      triggerDummyImpact(0);
    }
    if (t >= T_HIT_RIGHT && !this._rightFxDone) {
      this._rightFxDone = true;
      triggerDummyImpact(1);
    }
    if (t >= T_HIT_BACK && !this._backFxDone) {
      this._backFxDone = true;
      triggerDummyImpact(2);
    }
    if (t >= T_CENTER_IMPACT && !this._centerFxDone) {
      this._centerFxDone = true;
      this.ctx.shake?.add(0.105 * expScale, 3.8, 26);
      // Strictly capped ScreenFlash <= 0.02
      this.ctx.flash?.trigger(getColor(cfg.colorFireMid), 0.017 * expScale, 0.24);
      _decalPos.set(this.centre.x, 0, this.centre.z);
      const centerScorch = this.ctx.decals?.spawn(DecalType.SCORCH, _decalPos, {
        radius: 3.35,
        life: 3.8,
        colorA: getColor(cfg.colorRockDark),
        colorB: getColor(cfg.colorMagmaMid),
        intensity: 0.85,
        height: 0.012
      });
      if (centerScorch) {
        centerScorch.material.uniforms.uSeed.value = 0.61;
        centerScorch.mesh.rotation.y = 0.85;
      }
      const centerCrack = this.ctx.decals?.spawn(DecalType.CRACK, _decalPos, {
        radius: 4.4,
        life: 3.5,
        colorA: getColor(cfg.colorMagmaDeep),
        colorB: getColor(cfg.colorMagmaHot),
        intensity: 0.78,
        width: 0.22,
        height: 0.015
      });
      if (centerCrack) {
        centerCrack.material.uniforms.uSeed.value = 0.73;
        centerCrack.mesh.rotation.y = 1.92;
      }
    }
    if (t >= T_SHOCK_HIT && !this._shockFxDone) {
      this._shockFxDone = true;
      this.ctx.shake?.add(0.045 * expScale, 4.2, 22);
      for (let i = 0; i < 3; i++) {
        const m = this._meteors[i];
        _decalPos.set(this.centre.x + m.target.x, 0, this.centre.z + m.target.z);
        const waveDecal = this.ctx.decals?.spawn(DecalType.SHOCKWAVE, _decalPos, {
          radius: 1.85,
          life: 0.55,
          colorA: _shockA,
          colorB: _shockB,
          intensity: 0.54,
          width: 0.10,
          growth: 0.36,
          height: 0.026
        });
        if (waveDecal) {
          waveDecal.material.uniforms.uSeed.value = (i * 0.293 + 0.51) % 1.0;
          waveDecal.mesh.rotation.y = (i * 2.094 + 2.17) % (Math.PI * 2);
        }
      }
    }

    /* ---- 1. Inlaid Floor Rune Glow Surge (keep subtle during sigils so red-gold sigils pop sharply!) ---- */
    if (this.ctx.runes) {
      const sigilSurge = smoothstep(T_SIGIL_START, T_SIGIL_START + 0.45, t) * (1.0 - smoothstep(2.45, 3.05, t)) * 0.14;
      const blastSurge = smoothstep(T_CENTER_IMPACT, T_CENTER_IMPACT + 0.22, t)
        * (1.0 - smoothstep(3.45, 4.75, t)) * 0.82;
      const runeInt = Math.max(sigilSurge, blastSurge) * fade;
      this.ctx.runes.setGlow(cfg.colorSigilMid, runeInt);
    }

    /* ---- 2. Sky Rift, Floor Sigils & Lava Craters ---- */
    this._updateSkyRift(t, fade);
    this._updateSigilsAndCraters(t, fade);

    /* ---- 3. Meteors, Entry-Plasma Sheaths & Smoke Trail Ribbons ---- */
    this._updateMeteors(t, fade);

    /* ---- 4. Kinetic Starbursts, Dummy Splash Crowns & Floor Shockwaves ---- */
    this._updateImpactsAndShockwaves(t, fade);

    /* ---- 5. Ballistic Bouncing Rock Debris ---- */
    this._updateDebris(t, fade);

    /* ---- 6. Layered Pyroclastic Fireball Dome ---- */
    if (t >= T_HERO_START && fade > 0.005) {
      this.fireballMesh.visible = true;
      const fu = this.fireballMat.uniforms;
      fu.uShotTime.value = t;
      fu.uGlow.value = cfg.fireballGlow;
      fu.uOpacity.value = fade * settings.global.opacity;
      fu.uSizeScale.value = settings.global.particleSize * cfg.meteorScale;
      fu.uColorCore.value.copy(getColor(cfg.colorFireCore));
      fu.uColorMid.value.copy(getColor(cfg.colorFireMid));
      fu.uColorDeep.value.copy(getColor(cfg.colorFireDeep));
      fu.uColorSmoke.value.copy(getColor(cfg.colorSmokeDark));
    } else {
      this.fireballMesh.visible = false;
    }

    /* ---- 7. Billowing Smoke Trails, Ground Dust Base-Surge & Mushroom Column ---- */
    const fireLightEnv = smoothstep(T_CENTER_IMPACT, T_CENTER_IMPACT + 0.22, t)
      * (1.0 - smoothstep(3.75, 5.15, t));
    if (t >= T_METEOR_LEFT_START && fade > 0.005) {
      this.smokeMesh.visible = true;
      const smu = this.smokeMat.uniforms;
      smu.uShotTime.value = t;
      smu.uOpacity.value = cfg.smokeOpacity * fade * settings.global.opacity;
      smu.uDustOpacity.value = cfg.dustOpacity * (0.92 / 0.84) * fade * settings.global.opacity;
      smu.uFireLight.value = fireLightEnv;
      smu.uSizeScale.value = settings.global.particleSize;
      smu.uColorDark.value.copy(getColor(cfg.colorSmokeDark));
      smu.uColorMid.value.copy(getColor(cfg.colorSmokeMid));
      smu.uColorDust.value.copy(getColor(cfg.colorDust));
      smu.uColorFire.value.copy(getColor(cfg.colorFireMid));
    } else {
      this.smokeMesh.visible = false;
    }

    /* ---- 8. Flickering Crater & Burning-Dummy Flame Tongues ---- */
    if (t >= T_HIT_LEFT && fade > 0.005) {
      this.craterFlameMesh.visible = true;
      const cfu = this.craterFlameMat.uniforms;
      cfu.uShotTime.value = t;
      cfu.uGlow.value = cfg.craterGlow * fade;
      cfu.uSizeScale.value = settings.global.particleSize;
      cfu.uColorCore.value.copy(getColor(cfg.colorFireCore));
      cfu.uColorMid.value.copy(getColor(cfg.colorFireMid));
      cfu.uColorDeep.value.copy(getColor(cfg.colorFireDeep));
    } else {
      this.craterFlameMesh.visible = false;
    }

    /* ---- 9. Lava-Comet Sparks, Impact Streaks & Falling Release Embers ---- */
    if (t >= T_METEOR_LEFT_START && fade > 0.005) {
      this.sparkMesh.visible = true;
      const sku = this.sparkMat.uniforms;
      sku.uShotTime.value = t;
      sku.uIntensity.value = cfg.sparkGlow * fade;
      sku.uSizeScale.value = settings.global.particleSize;
      sku.uColorCore.value.copy(getColor(cfg.colorFireCore));
      sku.uColorMid.value.copy(getColor(cfg.colorFireMid));
      sku.uColorDeep.value.copy(getColor(cfg.colorFireDeep));
    } else {
      this.sparkMesh.visible = false;
    }

    /* ---- 10. Training Dummy Burn, Char & Dust Reactions ---- */
    this._updateDummies(t);

    /* ---- 11. Pooled Dynamic Lights (Blue-White Impact Flash -> Warm Fireball & Cooling Craters) ---- */
    if (this.lightMain) {
      const dummyFlash = (t >= T_HIT_LEFT ? Math.exp(-(t - T_HIT_LEFT) * 4.5) * 1.4 : 0)
        + (t >= T_HIT_RIGHT ? Math.exp(-(t - T_HIT_RIGHT) * 4.5) * 1.4 : 0)
        + (t >= T_HIT_BACK ? Math.exp(-(t - T_HIT_BACK) * 4.5) * 1.3 : 0);
      const centerFlash = t >= T_CENTER_IMPACT ? Math.exp(-(t - T_CENTER_IMPACT) * 4.2) * 2.2 : 0;
      const fireballGlow = smoothstep(T_CENTER_IMPACT + 0.08, T_CENTER_IMPACT + 0.35, t)
        * (1.0 - smoothstep(3.65, 5.45, t)) * 3.1;
      const sigilWarm = smoothstep(T_SIGIL_START, T_SIGIL_START + 0.45, t)
        * (1.0 - smoothstep(2.45, 2.90, t)) * 0.95;

      const mainInt = Math.min(3.6, (sigilWarm + dummyFlash + centerFlash + fireballGlow)) * cfg.lightIntensity * fade;
      _lightPosA.set(this.centre.x, lerp(0.85, 2.35, fireLightEnv), this.centre.z);
      _lightColA.copy(getColor(cfg.colorFireMid))
        .lerp(getColor(cfg.colorPlasmaMid), clamp(centerFlash * 0.35 + dummyFlash * 0.25, 0, 0.7));
      this.ctx.lights.set(this.lightMain, _lightPosA, _lightColA, mainInt, 15.0, dt);
    }

    if (this.lightAccent) {
      const meteorPass = smoothstep(0.65, 1.45, t) * (1.0 - smoothstep(2.65, 2.95, t));
      const craterEmber = smoothstep(3.25, 3.85, t) * (1.0 - smoothstep(4.55, 5.95, t)) * 1.45;
      const accInt = Math.max(meteorPass * 1.55, craterEmber) * cfg.lightIntensity * fade;
      _lightPosB.set(this.centre.x + 1.8 * meteorPass, lerp(0.65, 3.4, meteorPass), this.centre.z - 1.4 * meteorPass);
      _lightColB.copy(getColor(cfg.colorMagmaMid))
        .lerp(getColor(cfg.colorPlasmaMid), meteorPass * 0.72);
      this.ctx.lights.set(this.lightAccent, _lightPosB, _lightColB, accInt, 13.5, dt);
    }
  }

  onDestroy() {
    this.ctx.dummies?.resetAll?.();
    this.ctx.runes?.reset?.();
    if (this.lightMain) {
      this.ctx.lights.release(this.lightMain);
      this.lightMain = null;
    }
    if (this.lightAccent) {
      this.ctx.lights.release(this.lightAccent);
      this.lightAccent = null;
    }
    this._resetVisualState();
  }

  dispose() {
    this.skyRiftGeo?.dispose();
    this.skyRiftMat?.dispose();
    this.unitFloorGeo?.dispose();
    this.flameWaveGeo?.dispose();
    this.flameWaveMat?.dispose();
    this.smallRockGeo?.dispose();
    this.heroRockGeo?.dispose();
    this.plasmaSheathGeo?.dispose();
    this.smokeRibbonGeo?.dispose();
    this.smallBurstGeo?.dispose();
    this.heroBurstGeo?.dispose();
    this.splashCrownGeo?.dispose();
    this.debrisGeo?.dispose();
    this.debrisMat?.dispose();
    this._fireballs?.geo?.dispose();
    this.fireballMat?.dispose();
    this._smoke?.geo?.dispose();
    this.smokeMat?.dispose();
    this._craterFlames?.geo?.dispose();
    this.craterFlameMat?.dispose();
    this._sparks?.geo?.dispose();
    this.sparkMat?.dispose();

    for (const m of this.sigilMats) m.dispose();
    for (const m of this.craterMats) m.dispose();
    for (const m of this.blueRingMats) m.dispose();
    for (const m of this.burstMats) m.dispose();
    for (const m of this.splashMats) m.dispose();
    for (const a of this.meteorAssemblies) {
      a.rockMat.dispose();
      a.sheathMat.dispose();
      a.ribbonMat.dispose();
    }
    super.dispose();
  }
}
