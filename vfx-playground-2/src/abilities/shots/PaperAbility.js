import {
  Color,
  DynamicDrawUsage,
  Euler,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  PlaneGeometry,
  Quaternion,
  SphereGeometry,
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
  buildDragonClawGeometry,
  buildDragonHeadGeometry,
  buildDragonSegmentGeometry,
  buildFloorQuad,
  buildIgnitionStarburstGeometry,
  buildOrigamiCraneGeometry,
  buildPaperScrapGeometry,
  buildVolumetricRaysGeometry,
  computeDragonSpineFrames,
  createFlameRibbonRig,
  sampleCatmullRom,
  updateFlameRibbonRig
} from '../../materials/shots/paper/PaperGeometry.js';
import {
  createAshEmberMaterial,
  createBlueFlameWispMaterial,
  createBlueSparkStreakMaterial,
  createBurningScrapMaterial,
  createFloorBlueBurstMaterial,
  createHorizonFlareMaterial,
  createIgnitionCoreMaterial,
  createOrigamiCraneMaterial,
  createPaperDragonMaterial,
  createSpiritFlameRibbonMaterial,
  createVolumetricRaysMaterial
} from '../../materials/shots/paper/PaperMaterials.js';

/* -------------------------------------------------------------------------- */
/* Timeline constants               */
/*   0.00s: resting arena                                               */
/*   0.15-0.60s: gold rune ignition; talismans fold into cranes     */
/*   0.75-1.20s: dragon rises on right (hits 'right' at 0.88s),     */
/*                         arches overhead (hits 'back' at 1.24s)             */
/*   1.35-1.95s: dragon dives left (hits 'left' at 1.66s), swoops   */
/*                         front-bottom with blue spirit flames on spine      */
/*   2.10-2.40s: tight ouroboros ring + PEAK blue ignition burst,   */
/*                         god-rays, floor flash, light hit on all 3 dummies  */
/*   2.55-3.15s: dragon shatters into 240+ burning paper scraps,    */
/*                         full-circle blue floor flame web + spark needles   */
/*   3.30-4.35s: tumbling ember-edged burning paper scraps, rising  */
/*                         blue spirit wisps, drifting glowing ash            */
/*   linger  (4.35-6.20s): smooth burn-out, ash settle & dummy char fade      */
/* -------------------------------------------------------------------------- */
const T_CRANE_START = 0.08;
const T_DRAGON_START = 0.62;
const T_HIT_RIGHT = 0.88;
const T_HIT_BACK = 1.24;
const T_HIT_LEFT = 1.66;
const T_FLAME_START = 1.18;
const T_IGNITE = 2.04;
const T_PEAK_BURST = 2.22;
const T_SHATTER = 2.48;
const T_DRAGON_END = 2.86;
const T_LINGER_FADE = 4.65;
const TOTAL_DURATION = 6.20;

const CRANE_COUNT = 136;
const HERO_CRANE_COUNT = 38;
const DRAGON_SEG_COUNT = 58;
const DRAGON_SPINE_SAMPLES = DRAGON_SEG_COUNT + 2;
const SCRAP_COUNT = 176; // 116 dragon shatter scraps + 60 local dummy impact scraps
const WISP_COUNT = 196;
const SPARK_COUNT = 260;
const ASH_COUNT = 200;
const WAYPOINT_COUNT = 13;

const DEFAULT_DUMMIES = {
  left: { x: -4.287, z: 2.475 },
  right: { x: 4.287, z: 2.475 },
  back: { x: 0.0, z: -4.95 }
};

/* Pre-allocated scratch math objects (ZERO per-frame heap allocations) */
const _mat4 = new Matrix4();
const _basisMat = new Matrix4();
const _zeroMat = new Matrix4().makeScale(0, 0, 0);
const _pos = new Vector3();
const _pos2 = new Vector3();
const _vel = new Vector3();
const _tan = new Vector3();
const _up = new Vector3(0, 1, 0);
const _side = new Vector3();
const _dorsal = new Vector3();
const _scale = new Vector3();
const _quat = new Quaternion();
const _euler = new Euler();
const _coilCenter = new Vector3(0, 1.98, 0);
const _hitDir = new Vector3();
const _decalPos = new Vector3();
const _lightPosA = new Vector3();
const _lightPosB = new Vector3();
const _lightColA = new Color();
const _lightColB = new Color();
const _defaultRim = new Color('#3fd8ff');
const _sapphireCol = new Color('#3d8bff');
const _cyanFlashCol = new Color('#66ccff');
const _charRimCol = new Color('#263246');
const _curRim = new Color();
const _shockA = new Color('#2478ff');
const _shockB = new Color('#b8f0ff');

/**
 * 04 — Paper Dragon (`paper`).
 */
export class PaperAbility extends ShotAbility {
  constructor(context) {
    super('paper', context, TOTAL_DURATION);
  }

  createShaders() {
    this.root = new Group();
    this.root.name = 'PaperDragonRoot';
    this.root.layers.set(LAYER.VFX);
    this.group.add(this.root);

    /* ---- 1. Instanced Paper Talismans -> Flocking Origami Cranes (180) ---- */
    this.craneGeo = buildOrigamiCraneGeometry();
    this._craneAnimData = new Float32Array(CRANE_COUNT * 4);
    this._craneAnimAttr = new InstancedBufferAttribute(this._craneAnimData, 4);
    this._craneAnimAttr.setUsage(DynamicDrawUsage);
    this.craneGeo.setAttribute('aCraneAnim', this._craneAnimAttr);

    this.craneMat = createOrigamiCraneMaterial();
    this.craneMesh = new InstancedMesh(this.craneGeo, this.craneMat, CRANE_COUNT);
    this.craneMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.craneMesh.layers.set(LAYER.VFX);
    this.craneMesh.renderOrder = 8;
    this.craneMesh.frustumCulled = false;
    this.root.add(this.craneMesh);

    this._cranes = Array.from({ length: CRANE_COUNT }, () => ({
      isHero: false,
      tSpawn: 0.1,
      foldDur: 0.3,
      angle0: 0,
      angSpeed: 1.0,
      r0: 3.0,
      rMid: 3.2,
      y0: 0.12,
      yMax: 2.5,
      scale: 0.65,
      flapFreq: 10.0,
      flapPhase: 0.0,
      flapAmp: 0.55,
      convergeT: 1.0,
      targetU: 0.3,
      wobbleAmp: 0.25,
      seed: 0
    }));

    /* ---- 2. Coiling Serpentine Origami Dragon (Body Segments + Head + Claws) ---- */
    this.dragonSegGeo = buildDragonSegmentGeometry();
    this._segData = new Float32Array(DRAGON_SEG_COUNT * 4);
    this._segDataAttr = new InstancedBufferAttribute(this._segData, 4);
    this._segDataAttr.setUsage(DynamicDrawUsage);
    this.dragonSegGeo.setAttribute('aSegData', this._segDataAttr);

    this.dragonSegMat = createPaperDragonMaterial(true);
    this.dragonSegMesh = new InstancedMesh(this.dragonSegGeo, this.dragonSegMat, DRAGON_SEG_COUNT);
    this.dragonSegMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.dragonSegMesh.layers.set(LAYER.VFX);
    this.dragonSegMesh.renderOrder = 9;
    this.dragonSegMesh.frustumCulled = false;
    this.root.add(this.dragonSegMesh);

    this.dragonHeadGeo = buildDragonHeadGeometry();
    this.dragonHeadMat = createPaperDragonMaterial(false);
    this.dragonHeadMesh = new Mesh(this.dragonHeadGeo, this.dragonHeadMat);
    this.dragonHeadMesh.layers.set(LAYER.VFX);
    this.dragonHeadMesh.renderOrder = 10;
    this.dragonHeadMesh.frustumCulled = false;
    this.root.add(this.dragonHeadMesh);

    this.dragonClawGeo = buildDragonClawGeometry();
    this.dragonClawL = new Mesh(this.dragonClawGeo, this.dragonHeadMat);
    this.dragonClawL.layers.set(LAYER.VFX);
    this.dragonClawL.renderOrder = 10;
    this.dragonClawL.frustumCulled = false;
    this.root.add(this.dragonClawL);

    this.dragonClawR = new Mesh(this.dragonClawGeo, this.dragonHeadMat);
    this.dragonClawR.layers.set(LAYER.VFX);
    this.dragonClawR.layers.set(LAYER.VFX);
    this.dragonClawR.renderOrder = 10;
    this.dragonClawR.frustumCulled = false;
    this.root.add(this.dragonClawR);

    // Pre-allocated dragon spline buffers
    this._waypoints = Array.from({ length: WAYPOINT_COUNT }, () => new Vector3());
    this._spineCtrl = Array.from({ length: 10 }, () => new Vector3());
    this._spinePos = Array.from({ length: DRAGON_SPINE_SAMPLES }, () => new Vector3());
    this._spineTan = Array.from({ length: DRAGON_SPINE_SAMPLES }, () => new Vector3());
    this._spineDorsal = Array.from({ length: DRAGON_SPINE_SAMPLES }, () => new Vector3());
    this._spineSide = Array.from({ length: DRAGON_SPINE_SAMPLES }, () => new Vector3());

    /* ---- 3. Sapphire Spirit Flame Ribbons along Dragon Spine ---- */
    this.flameRibbonRig = createFlameRibbonRig(DRAGON_SPINE_SAMPLES - 1);
    this.flameRibbonMat = createSpiritFlameRibbonMaterial();
    this.flameRibbonMesh = new Mesh(this.flameRibbonRig.geo, this.flameRibbonMat);
    this.flameRibbonMesh.layers.set(LAYER.VFX);
    this.flameRibbonMesh.renderOrder = 11;
    this.flameRibbonMesh.frustumCulled = false;
    this.root.add(this.flameRibbonMesh);

    /* ---- 4. Peak Ignition Starburst Core + Volumetric God-Rays + Optical Flare ---- */
    this.coreGeo = buildIgnitionStarburstGeometry();
    this.coreMat = createIgnitionCoreMaterial();
    this.coreMesh = new Mesh(this.coreGeo, this.coreMat);
    this.coreMesh.position.copy(_coilCenter);
    this.coreMesh.layers.set(LAYER.VFX);
    this.coreMesh.renderOrder = 12;
    this.coreMesh.frustumCulled = false;
    this.root.add(this.coreMesh);

    this.coreOrbGeo = new SphereGeometry(0.95, 16, 12);
    this.coreOrbMesh = new Mesh(this.coreOrbGeo, this.coreMat);
    this.coreOrbMesh.position.copy(_coilCenter);
    this.coreOrbMesh.layers.set(LAYER.VFX);
    this.coreOrbMesh.renderOrder = 12;
    this.coreOrbMesh.frustumCulled = false;
    this.root.add(this.coreOrbMesh);

    this.raysGeo = buildVolumetricRaysGeometry();
    this.raysMat = createVolumetricRaysMaterial();
    this.raysMesh = new Mesh(this.raysGeo, this.raysMat);
    this.raysMesh.position.copy(_coilCenter);
    this.raysMesh.layers.set(LAYER.VFX);
    this.raysMesh.renderOrder = 11;
    this.raysMesh.frustumCulled = false;
    this.root.add(this.raysMesh);

    this.flareGeo = new PlaneGeometry(16.0, 1.85);
    this.flareMat = createHorizonFlareMaterial();
    this.flareMesh = new Mesh(this.flareGeo, this.flareMat);
    this.flareMesh.position.set(0, 1.35, 0);
    this.flareMesh.layers.set(LAYER.VFX);
    this.flareMesh.renderOrder = 12;
    this.flareMesh.frustumCulled = false;
    this.root.add(this.flareMesh);

    /* ---- 5. Floor Blue Ignition Flash & Radial Spirit-Flame Web ---- */
    this.floorBurstGeo = buildFloorQuad(16.5);
    this.floorBurstMat = createFloorBlueBurstMaterial();
    this.floorBurstMesh = new Mesh(this.floorBurstGeo, this.floorBurstMat);
    this.floorBurstMesh.position.set(0, 0.022, 0);
    this.floorBurstMesh.layers.set(LAYER.VFX);
    this.floorBurstMesh.renderOrder = 6;
    this.floorBurstMesh.frustumCulled = false;
    this.root.add(this.floorBurstMesh);

    /* ---- 6. Unfolding Burning Curling Paper Scraps (300) ---- */
    this.scrapGeo = buildPaperScrapGeometry();
    this._scrapData = new Float32Array(SCRAP_COUNT * 4);
    this._scrapDataAttr = new InstancedBufferAttribute(this._scrapData, 4);
    this._scrapDataAttr.setUsage(DynamicDrawUsage);
    this.scrapGeo.setAttribute('aScrapData', this._scrapDataAttr);

    this.scrapMat = createBurningScrapMaterial();
    this.scrapMesh = new InstancedMesh(this.scrapGeo, this.scrapMat, SCRAP_COUNT);
    this.scrapMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.scrapMesh.layers.set(LAYER.VFX);
    this.scrapMesh.renderOrder = 13;
    this.scrapMesh.frustumCulled = false;
    this.root.add(this.scrapMesh);

    this._scraps = Array.from({ length: SCRAP_COUNT }, () => ({
      tStart: 2.5,
      life: 2.5,
      sx: 0, sy: 2, sz: 0,
      vx: 0, vy: 0, vz: 0,
      drag: 1.2,
      gravity: 0.4,
      swirlAmp: 0.4,
      swirlFreq: 2.0,
      scaleX: 1,
      scaleY: 1,
      rotX0: 0, rotY0: 0, rotZ0: 0,
      spinX: 0, spinY: 0, spinZ: 0,
      burnStart: 0.15,
      burnRate: 1.0,
      curl: 0.6,
      seed: 0
    }));

    /* ---- 7. Analytic GPU Sapphire Spirit-Flame Wisps (156) ---- */
    this._wisps = buildAnalyticBillboardGeometry(WISP_COUNT);
    this.wispMat = createBlueFlameWispMaterial();
    this.wispMesh = new Mesh(this._wisps.geo, this.wispMat);
    this.wispMesh.layers.set(LAYER.VFX);
    this.wispMesh.renderOrder = 14;
    this.wispMesh.frustumCulled = false;
    this.root.add(this.wispMesh);

    /* ---- 8. Analytic GPU Radial Blue Spark Needles (260) ---- */
    this._sparks = buildAnalyticBillboardGeometry(SPARK_COUNT);
    this.sparkMat = createBlueSparkStreakMaterial();
    this.sparkMesh = new Mesh(this._sparks.geo, this.sparkMat);
    this.sparkMesh.layers.set(LAYER.VFX);
    this.sparkMesh.renderOrder = 15;
    this.sparkMesh.frustumCulled = false;
    this.root.add(this.sparkMesh);

    /* ---- 9. Analytic GPU Drifting Glowing Ash & Ember Motes (200) ---- */
    this._ash = buildAnalyticBillboardGeometry(ASH_COUNT);
    this.ashMat = createAshEmberMaterial();
    this.ashMesh = new Mesh(this._ash.geo, this.ashMat);
    this.ashMesh.layers.set(LAYER.VFX);
    this.ashMesh.renderOrder = 15;
    this.ashMesh.frustumCulled = false;
    this.root.add(this.ashMesh);

    this.lightCore = null;
    this.lightFloor = null;
    this._resetVisualState();
  }

  get instanceCount() {
    let n = 0;
    if (this.craneMesh?.visible) n += CRANE_COUNT;
    if (this.dragonSegMesh?.visible) n += DRAGON_SEG_COUNT;
    if (this.scrapMesh?.visible) n += SCRAP_COUNT;
    if (this.wispMesh?.visible) n += WISP_COUNT;
    if (this.sparkMesh?.visible) n += SPARK_COUNT;
    if (this.ashMesh?.visible) n += ASH_COUNT;
    return n;
  }

  _resetVisualState() {
    this.craneMesh.visible = false;
    this.dragonSegMesh.visible = false;
    this.dragonHeadMesh.visible = false;
    this.dragonClawL.visible = false;
    this.dragonClawR.visible = false;
    this.flameRibbonMesh.visible = false;
    this.coreMesh.visible = false;
    this.coreOrbMesh.visible = false;
    this.raysMesh.visible = false;
    this.flareMesh.visible = false;
    this.floorBurstMesh.visible = false;
    this.scrapMesh.visible = false;
    this.wispMesh.visible = false;
    this.sparkMesh.visible = false;
    this.ashMesh.visible = false;

    for (let i = 0; i < CRANE_COUNT; i++) this.craneMesh.setMatrixAt(i, _zeroMat);
    this.craneMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < DRAGON_SEG_COUNT; i++) this.dragonSegMesh.setMatrixAt(i, _zeroMat);
    this.dragonSegMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < SCRAP_COUNT; i++) this.scrapMesh.setMatrixAt(i, _zeroMat);
    this.scrapMesh.instanceMatrix.needsUpdate = true;
  }

  /** Resolve a dummy's floor position in PaperDragonRoot-local XZ coordinates. */
  _getDummyLocalXZ(name) {
    const root = this.ctx.dummies?.get?.(name);
    if (!root) return DEFAULT_DUMMIES[name];
    return {
      x: root.position.x - this.centre.x,
      z: root.position.z - this.centre.z
    };
  }

  /** Build the dragon's 3D Catmull-Rom flight path so its head sweeps through all 3 dummies. */
  _initWaypoints() {
    const dR = this._getDummyLocalXZ('right');
    const dB = this._getDummyLocalXZ('back');
    const dL = this._getDummyLocalXZ('left');
    const wp = this._waypoints;

    wp[0].set(3.45, 0.25, 2.05);                         // Emerge from golden rune ring on right
    wp[1].set(dR.x * 0.94, 1.80, dR.z * 0.92);           // STRIKE 'right' dummy (t ~ 0.88s)
    wp[2].set(2.75, 3.22, 0.35);                         // Rear tall on right
    wp[3].set(1.40, 3.65, -2.35);                        // Arch back-right
    wp[4].set(dB.x + 0.05, 2.40, dB.z * 0.90);           // STRIKE 'back' dummy (t ~ 1.24s)
    wp[5].set(-1.55, 3.45, -1.25);                       // High arch across upper-left
    wp[6].set(-3.30, 2.85, 0.55);                        // Dive down left flank
    wp[7].set(dL.x * 0.94, 1.78, dL.z * 0.92);           // STRIKE 'left' dummy (t ~ 1.66s)
    wp[8].set(-1.35, 1.12, 2.10);                        // Swoop low across front-center
    wp[9].set(1.85, 1.26, 1.48);                         // Sweep across bottom-right
    wp[10].set(2.40, 2.52, -0.30);                       // Climb right rim of ouroboros coil
    wp[11].set(0.15, 3.72, -0.90);                       // Crown top of coil
    wp[12].set(-2.25, 2.25, 0.35);                       // Close coil on left
  }

  /** Pre-generate all deterministic trajectories (cranes, burning scraps, wisps, sparks, ash). */
  _initDeterministicData() {
    this._initWaypoints();

    const dR = this._getDummyLocalXZ('right');
    const dB = this._getDummyLocalXZ('back');
    const dL = this._getDummyLocalXZ('left');

    /* ---- 1. 136 Paper Talismans -> Origami Cranes ---- */
    for (let i = 0; i < CRANE_COUNT; i++) {
      const c = this._cranes[i];
      const isHero = i < HERO_CRANE_COUNT;
      c.isHero = isHero;
      c.seed = rng.random();

      if (isHero) {
        const ringSlot = (i / HERO_CRANE_COUNT) * Math.PI * 2;
        c.tSpawn = T_CRANE_START + (i % 6) * 0.016 + rng.random() * 0.04;
        c.foldDur = 0.20 + rng.random() * 0.14;
        c.angle0 = ringSlot + (rng.random() - 0.5) * 0.22;
        c.angSpeed = 0.90 + rng.random() * 0.50;
        c.r0 = 2.05 + rng.random() * 2.10;
        c.rMid = 2.15 + rng.random() * 1.80;
        c.y0 = 0.06 + rng.random() * 0.14;
        c.yMax = 1.15 + rng.random() * 1.95;
        c.scale = 0.62 + rng.random() * 0.36;
        c.flapFreq = 9.5 + rng.random() * 4.5;
        c.flapPhase = rng.random() * Math.PI * 2;
        c.flapAmp = 0.52 + rng.random() * 0.24;
        c.convergeT = 0.68 + (i / HERO_CRANE_COUNT) * 0.98;
        c.targetU = 0.15 + rng.random() * 0.80;
        c.wobbleAmp = 0.14 + rng.random() * 0.18;
      } else {
        c.tSpawn = T_CRANE_START + rng.random() * 0.30;
        c.foldDur = 0.26 + rng.random() * 0.24;
        c.angle0 = rng.random() * Math.PI * 2;
        c.angSpeed = 1.10 + rng.random() * 0.78;
        c.r0 = 1.55 + Math.pow(rng.random(), 0.78) * 3.05;
        c.rMid = 1.65 + rng.random() * 2.65;
        c.y0 = 0.05 + rng.random() * 0.18;
        c.yMax = 0.95 + rng.random() * 2.15;
        c.scale = 0.18 + rng.random() * 0.24;
        c.flapFreq = 11.5 + rng.random() * 6.0;
        c.flapPhase = rng.random() * Math.PI * 2;
        c.flapAmp = 0.48 + rng.random() * 0.28;
        c.convergeT = 0.64 + rng.random() * 1.05;
        c.targetU = 0.08 + rng.random() * 0.88;
        c.wobbleAmp = 0.18 + rng.random() * 0.26;
      }
    }

    /* ---- 2. 176 Burning Curling Paper Scraps (116 Dragon Shatter + 60 Dummy Impacts) ---- */
    let si = 0;
    // Group A (0..115): Clean, well-spaced 3D cloud of curling ember-edged paper scraps
    for (let i = 0; i < 116; i++, si++) {
      const s = this._scraps[si];
      const isEarlyCore = i < 38;
      const ringAng = (i / 116) * Math.PI * 2 * 5.0 + rng.random() * 0.6;
      const ringR = isEarlyCore ? (0.55 + rng.random() * 1.15) : (1.15 + Math.pow(rng.random(), 0.65) * 1.65);
      const elev = (rng.random() - 0.44) * 1.72;

      const lx = Math.cos(ringAng) * ringR * Math.cos(elev * 0.55);
      const ly = Math.sin(elev) * ringR * 0.95;
      const lz = Math.sin(ringAng) * ringR * Math.cos(elev * 0.55);

      s.sx = lx;
      s.sy = clamp(_coilCenter.y + ly, 0.68, 3.85);
      s.sz = lz;

      const outDir = _vel.set(lx, ly + 0.18, lz);
      if (outDir.lengthSq() < 1e-4) outDir.set(Math.cos(ringAng), 0.4, Math.sin(ringAng));
      outDir.normalize();
      const burstSpd = isEarlyCore
        ? (1.55 + rng.random() * 2.55)
        : (2.05 + Math.pow(rng.random(), 0.80) * 3.85);

      s.vx = outDir.x * burstSpd + (rng.random() - 0.5) * 1.1;
      s.vy = outDir.y * burstSpd * 0.72 + 0.25 + rng.random() * 0.85;
      s.vz = outDir.z * burstSpd + (rng.random() - 0.5) * 1.1;

      s.tStart = isEarlyCore ? (T_SHATTER - 0.02 + rng.random() * 0.12) : (T_SHATTER + 0.08 + rng.random() * 0.26);
      s.life = isEarlyCore ? (2.15 + rng.random() * 1.45) : (2.40 + rng.random() * 1.95);
      s.drag = 0.98 + rng.random() * 0.48;
      s.gravity = 0.12 + rng.random() * 0.18;
      s.swirlAmp = 0.28 + rng.random() * 0.52;
      s.swirlFreq = 1.4 + rng.random() * 2.0;

      const sz = isEarlyCore ? (0.68 + rng.random() * 0.44) : (0.54 + Math.pow(rng.random(), 0.85) * 0.74);
      s.scaleX = sz * (0.82 + rng.random() * 0.36);
      s.scaleY = sz * (0.85 + rng.random() * 0.36);

      s.rotX0 = rng.random() * Math.PI * 2;
      s.rotY0 = rng.random() * Math.PI * 2;
      s.rotZ0 = rng.random() * Math.PI * 2;
      s.spinX = (rng.random() - 0.5) * 3.2;
      s.spinY = (rng.random() - 0.5) * 3.6;
      s.spinZ = (rng.random() - 0.5) * 2.8;

      if (isEarlyCore) {
        s.burnStart = -0.32 + rng.random() * 0.12;
        s.burnRate = 0.90 + rng.random() * 0.34;
      } else if (rng.random() < 0.28) {
        s.burnStart = 0.16 + rng.random() * 0.26;
        s.burnRate = 0.65 + rng.random() * 0.35;
      } else {
        s.burnStart = -0.08 + rng.random() * 0.16;
        s.burnRate = 0.92 + rng.random() * 0.40;
      }
      s.curl = 0.48 + rng.random() * 0.52;
      s.seed = rng.random();
    }

    // Group B (240..299): 20 local fluttering/burning paper scraps bursting at EACH struck dummy!
    const dummyBursts = [
      { pos: dR, t0: T_HIT_RIGHT, count: 20 },
      { pos: dB, t0: T_HIT_BACK, count: 20 },
      { pos: dL, t0: T_HIT_LEFT, count: 20 }
    ];
    for (const db of dummyBursts) {
      const baseAng = Math.atan2(db.pos.z, db.pos.x);
      for (let i = 0; i < db.count; i++, si++) {
        const s = this._scraps[si];
        const ang = baseAng + (rng.random() - 0.5) * 2.8;
        const spd = 1.6 + rng.random() * 3.2;
        s.tStart = db.t0 + rng.random() * 0.08;
        s.life = 1.15 + rng.random() * 0.95;
        s.sx = db.pos.x + (rng.random() - 0.5) * 0.55;
        s.sy = 1.45 + rng.random() * 1.15;
        s.sz = db.pos.z + (rng.random() - 0.5) * 0.55;
        s.vx = Math.cos(ang) * spd;
        s.vy = 1.2 + rng.random() * 2.4;
        s.vz = Math.sin(ang) * spd;
        s.drag = 1.55 + rng.random() * 0.6;
        s.gravity = 0.75 + rng.random() * 0.45;
        s.swirlAmp = 0.22 + rng.random() * 0.25;
        s.swirlFreq = 2.4 + rng.random() * 1.8;
        const sz = 0.46 + rng.random() * 0.42;
        s.scaleX = sz;
        s.scaleY = sz * 1.15;
        s.rotX0 = rng.random() * Math.PI * 2;
        s.rotY0 = rng.random() * Math.PI * 2;
        s.rotZ0 = rng.random() * Math.PI * 2;
        s.spinX = (rng.random() - 0.5) * 5.2;
        s.spinY = (rng.random() - 0.5) * 5.2;
        s.spinZ = (rng.random() - 0.5) * 4.6;
        s.burnStart = 0.25 + rng.random() * 0.35;
        s.burnRate = 0.9 + rng.random() * 0.5;
        s.curl = 0.55 + rng.random() * 0.45;
        s.seed = rng.random();
      }
    }

    /* ---- 3. 156 Analytic GPU Sapphire Spirit-Flame Wisps ---- */
    {
      const { geo, start, vel, params, extra } = this._wisps;
      let wi = 0;

      // Group A (0..47): Blue flame plumes flaring off the exploding dragon coil
      for (let i = 0; i < 48; i++, wi++) {
        const i3 = wi * 3;
        const i4 = wi * 4;
        const ang = rng.random() * Math.PI * 2;
        const r = 1.4 + rng.random() * 1.65;
        start[i3 + 0] = Math.cos(ang) * r;
        start[i3 + 1] = clamp(_coilCenter.y + Math.sin(ang) * r * 0.75, 0.5, 4.2);
        start[i3 + 2] = (rng.random() - 0.5) * 1.4;

        const spd = 2.2 + rng.random() * 3.4;
        vel[i3 + 0] = Math.cos(ang) * spd;
        vel[i3 + 1] = Math.sin(ang) * spd * 0.65 + 1.15;
        vel[i3 + 2] = (rng.random() - 0.5) * 2.4;

        params[i4 + 0] = T_IGNITE + 0.34 + rng.random() * 0.38;
        params[i4 + 1] = 0.85 + rng.random() * 0.85;
        params[i4 + 2] = 0.85 + rng.random() * 0.95;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 0.35 + rng.random() * 0.45;
        extra[i4 + 1] = 0.35 + rng.random() * 0.45;
        extra[i4 + 2] = 1.35 + rng.random() * 0.65;
        extra[i4 + 3] = 0.85 + rng.random() * 0.35;
      }

      // Group B (48..119): Ethereal blue spirit-flame wisps rising & trailing among burning scraps
      for (let i = 0; i < 72; i++, wi++) {
        const i3 = wi * 3;
        const i4 = wi * 4;
        const ang = rng.random() * Math.PI * 2;
        const r = 0.8 + Math.pow(rng.random(), 0.72) * 4.4;
        start[i3 + 0] = Math.cos(ang) * r;
        start[i3 + 1] = 0.12 + rng.random() * 3.15;
        start[i3 + 2] = Math.sin(ang) * r * 0.88;

        vel[i3 + 0] = Math.cos(ang) * (0.28 + rng.random() * 0.65);
        vel[i3 + 1] = 0.55 + rng.random() * 0.95;
        vel[i3 + 2] = Math.sin(ang) * (0.28 + rng.random() * 0.65);

        params[i4 + 0] = 2.72 + rng.random() * 1.48;
        params[i4 + 1] = 1.55 + rng.random() * 1.45;
        params[i4 + 2] = 0.68 + rng.random() * 0.78;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 0.25 + rng.random() * 0.45;
        extra[i4 + 1] = 0.16 + rng.random() * 0.25;
        extra[i4 + 2] = 1.55 + rng.random() * 0.75;
        extra[i4 + 3] = 0.58 + rng.random() * 0.36;
      }

      // Group C (120..155): Blue flame wisps rising off the 3 burned dummies!
      const dTargets = [
        { pos: dR, t0: T_HIT_RIGHT },
        { pos: dB, t0: T_HIT_BACK },
        { pos: dL, t0: T_HIT_LEFT }
      ];
      for (let i = 0; i < 36; i++, wi++) {
        const i3 = wi * 3;
        const i4 = wi * 4;
        const tgt = dTargets[i % 3];
        const phase = Math.floor(i / 3) / 12;
        start[i3 + 0] = tgt.pos.x + (rng.random() - 0.5) * 0.65;
        start[i3 + 1] = 1.15 + rng.random() * 1.25;
        start[i3 + 2] = tgt.pos.z + (rng.random() - 0.5) * 0.65;

        vel[i3 + 0] = (rng.random() - 0.5) * 0.45;
        vel[i3 + 1] = 0.75 + rng.random() * 0.95;
        vel[i3 + 2] = (rng.random() - 0.5) * 0.45;

        params[i4 + 0] = tgt.t0 + phase * 1.85;
        params[i4 + 1] = 0.95 + rng.random() * 0.75;
        params[i4 + 2] = 0.58 + rng.random() * 0.52;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 0.20 + rng.random() * 0.25;
        extra[i4 + 1] = 0.22;
        extra[i4 + 2] = 1.65;
        extra[i4 + 3] = 0.72;
      }

      // Group D (156..195): Rich cobalt-sapphire dorsal flame plumes rising off the dragon arch
      for (let i = 0; i < 40; i++, wi++) {
        const i3 = wi * 3;
        const i4 = wi * 4;
        const arcU = 0.25 + (i / 40) * 0.55;
        sampleCatmullRom(this._waypoints, arcU, _pos);
        start[i3 + 0] = _pos.x + (rng.random() - 0.5) * 0.65;
        start[i3 + 1] = _pos.y + 0.35 + rng.random() * 0.45;
        start[i3 + 2] = _pos.z + (rng.random() - 0.5) * 0.65;

        vel[i3 + 0] = (rng.random() - 0.5) * 0.65;
        vel[i3 + 1] = 1.05 + rng.random() * 1.15;
        vel[i3 + 2] = (rng.random() - 0.5) * 0.65;

        params[i4 + 0] = 1.24 + (i / 40) * 0.78;
        params[i4 + 1] = 0.55 + rng.random() * 0.42;
        params[i4 + 2] = 0.78 + rng.random() * 0.62;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 0.25 + rng.random() * 0.30;
        extra[i4 + 1] = 0.35;
        extra[i4 + 2] = 1.45;
        extra[i4 + 3] = 0.92;
      }

      geo.attributes.aStart.needsUpdate = true;
      geo.attributes.aVel.needsUpdate = true;
      geo.attributes.aParams.needsUpdate = true;
      geo.attributes.aExtra.needsUpdate = true;
    }

    /* ---- 4. 260 Radial Velocity-Stretched Blue Spark Needles ---- */
    {
      const { geo, start, vel, params, extra } = this._sparks;
      let ki = 0;

      // Group A (0..169): Dramatic radial cyan-blue spark needles rocketing out on ignition
      for (let i = 0; i < 170; i++, ki++) {
        const i3 = ki * 3;
        const i4 = ki * 4;
        // Upper hemisphere + horizontal fan
        const theta = rng.random() * Math.PI * 2;
        const elev = -0.18 + Math.pow(rng.random(), 0.72) * 1.38;
        const ce = Math.cos(elev);
        const dx = Math.cos(theta) * ce;
        const dy = Math.sin(elev);
        const dz = Math.sin(theta) * ce;

        const r0 = 0.65 + rng.random() * 1.15;
        start[i3 + 0] = dx * r0;
        start[i3 + 1] = clamp(_coilCenter.y + dy * r0, 0.45, 4.2);
        start[i3 + 2] = dz * r0;

        const spd = 4.6 + rng.random() * 6.2;
        vel[i3 + 0] = dx * spd;
        vel[i3 + 1] = dy * spd + 0.65;
        vel[i3 + 2] = dz * spd;

        params[i4 + 0] = T_PEAK_BURST + 0.08 + rng.random() * 0.48;
        params[i4 + 1] = 0.78 + rng.random() * 0.85;
        params[i4 + 2] = 0.068 + rng.random() * 0.062;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 0.9 + rng.random() * 0.9;  // subtle gravity
        extra[i4 + 1] = 0.42 + rng.random() * 0.35; // gentle drag
        extra[i4 + 2] = 3.8 + rng.random() * 2.4;   // sleek needle stretch!
        extra[i4 + 3] = 0.95 + rng.random() * 0.45;
      }

      // Group B (170..259): 30 local blue flame spark needles bursting at EACH struck dummy!
      const dummySparkSpecs = [
        { pos: dR, t0: T_HIT_RIGHT, count: 30 },
        { pos: dB, t0: T_HIT_BACK, count: 30 },
        { pos: dL, t0: T_HIT_LEFT, count: 30 }
      ];
      for (const ds of dummySparkSpecs) {
        const outAng = Math.atan2(ds.pos.z, ds.pos.x);
        for (let i = 0; i < ds.count; i++, ki++) {
          const i3 = ki * 3;
          const i4 = ki * 4;
          const ang = outAng + (rng.random() - 0.5) * 3.4;
          const spd = 2.6 + rng.random() * 4.8;
          start[i3 + 0] = ds.pos.x + (rng.random() - 0.5) * 0.45;
          start[i3 + 1] = 1.45 + rng.random() * 1.15;
          start[i3 + 2] = ds.pos.z + (rng.random() - 0.5) * 0.45;

          vel[i3 + 0] = Math.cos(ang) * spd;
          vel[i3 + 1] = 1.4 + rng.random() * 3.4;
          vel[i3 + 2] = Math.sin(ang) * spd;

          params[i4 + 0] = ds.t0 + rng.random() * 0.10;
          params[i4 + 1] = 0.55 + rng.random() * 0.55;
          params[i4 + 2] = 0.062 + rng.random() * 0.052;
          params[i4 + 3] = rng.random();

          extra[i4 + 0] = 3.2 + rng.random() * 1.6;
          extra[i4 + 1] = 0.85;
          extra[i4 + 2] = 3.2 + rng.random() * 1.8;
          extra[i4 + 3] = 1.15;
        }
      }

      geo.attributes.aStart.needsUpdate = true;
      geo.attributes.aVel.needsUpdate = true;
      geo.attributes.aParams.needsUpdate = true;
      geo.attributes.aExtra.needsUpdate = true;
    }

    /* ---- 5. 200 Drifting Glowing Ash & Warm Ember Motes ---- */
    {
      const { geo, start, vel, params, extra } = this._ash;
      for (let i = 0; i < ASH_COUNT; i++) {
        const i3 = i * 3;
        const i4 = i * 4;
        const ang = rng.random() * Math.PI * 2;
        const r = 0.5 + Math.pow(rng.random(), 0.72) * 5.2;
        start[i3 + 0] = Math.cos(ang) * r;
        start[i3 + 1] = 1.0 + rng.random() * 4.2;
        start[i3 + 2] = Math.sin(ang) * r;

        vel[i3 + 0] = Math.cos(ang) * (0.4 + rng.random() * 1.2);
        vel[i3 + 1] = 0.15 + rng.random() * 0.65;
        vel[i3 + 2] = Math.sin(ang) * (0.4 + rng.random() * 1.2);

        params[i4 + 0] = 2.65 + rng.random() * 1.85;
        params[i4 + 1] = 1.95 + rng.random() * 1.85;
        params[i4 + 2] = 0.055 + rng.random() * 0.085;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 0.25 + rng.random() * 0.55; // swirl amp
        extra[i4 + 1] = 0.35 + rng.random() * 0.52; // gentle downward ash fall speed
        extra[i4 + 2] = rng.random() < 0.35 ? 1.0 : 0.0; // 65% warm glowing embers, 35% cool ash motes
        extra[i4 + 3] = 4.0 + rng.random() * 7.0;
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

    this.lightCore = this.ctx.lights.acquire();
    this.lightFloor = this.ctx.lights.acquire();

    this._rightFxDone = false;
    this._backFxDone = false;
    this._leftFxDone = false;
    this._igniteFxDone = false;
    this._shatterFxDone = false;

    this._initDeterministicData();
    this._resetVisualState();

    // Schedule deterministic staggered dragon-dive strikes on all 3 training dummies
    // PLUS a lighter radial blue flame blast hit on all 3 at peak ignition!
    const dummies = this.ctx.dummies;
    if (dummies?.hit) {
      const diveHits = [
        { name: 'right', time: T_HIT_RIGHT, strength: 1.02, twist: -0.36 },
        { name: 'back', time: T_HIT_BACK, strength: 1.05, twist: 0.30 },
        { name: 'left', time: T_HIT_LEFT, strength: 1.08, twist: 0.38 }
      ];
      for (const h of diveHits) {
        const dPos = this._getDummyLocalXZ(h.name);
        _hitDir.set(dPos.x, 0, dPos.z);
        if (_hitDir.lengthSq() > 1e-4) _hitDir.normalize();
        else _hitDir.set(0, 0, -1);

        // Strong staggered strike as the dragon's head dives past/through each dummy
        dummies.hit(h.name, {
          time: h.time,
          strength: h.strength,
          dir: { x: _hitDir.x, z: _hitDir.z },
          stiffness: 92,
          damping: 0.27,
          twist: h.twist,
          flashColor: '#3d8bff',
          flashIntensity: 1.75
        });

        // Lighter radial impact on all 3 dummies at peak blue ignition burst!
        dummies.hit(h.name, {
          time: T_PEAK_BURST,
          strength: 0.48,
          dir: { x: _hitDir.x, z: _hitDir.z },
          stiffness: 108,
          damping: 0.30,
          twist: -h.twist * 0.45,
          flashColor: '#74d4ff',
          flashIntensity: 1.45
        });
      }
    }
  }

  /**
   * Evaluate a point along the dragon's 3D trajectory at normalized arc `s ∈ [0,1]`
   * and smoothly morph onto a FULL ~340° rotating tilted Ouroboros ring during ignition.
   * `bodyFrac` (0 = head, 1 = tail) guarantees the entire ring closes cleanly around the core!
   */
  _evalDragonPoint(s, bodyFrac, t, coilBlend, expandScale, out) {
    sampleCatmullRom(this._waypoints, clamp(s, 0, 1), _pos);
    if (coilBlend <= 0.001) {
      out.copy(_pos);
      return out;
    }

    // Complete 345° circular Ouroboros coil framing (0, 1.98, 0) cleanly!
    const headAng = -0.20 + (t - 2.04) * 1.65;
    const ang = headAng - bodyFrac * (Math.PI * 1.92);
    const rx = 2.02 * expandScale;
    const ry = 1.62 * expandScale;
    const rz = 0.78 * expandScale;
    const cx = Math.cos(ang) * rx;
    const cy = _coilCenter.y + Math.sin(ang) * ry;
    const cz = Math.sin(ang - 0.65) * rz + Math.cos(ang * 2.0) * 0.18;

    out.set(
      lerp(_pos.x, cx, coilBlend),
      lerp(_pos.y, cy, coilBlend),
      lerp(_pos.z, cz, coilBlend)
    );
    return out;
  }

  /** Update the 180 paper talismans folding & flocking into origami cranes. */
  _updateCranes(t, runeGoldGlow, blueGlow, fade) {
    const cfg = this.config;
    if (t < T_CRANE_START || t > 2.22 || fade <= 0.005) {
      this.craneMesh.visible = false;
      return;
    }

    // Current dragon tail/body attraction point so cranes flock visibly INTO the forming dragon!
    const dragonProgress = clamp((t - T_DRAGON_START) / 1.45, 0, 1);
    const coilBlend = smoothstep(1.88, 2.16, t);
    let anyVis = false;

    for (let i = 0; i < CRANE_COUNT; i++) {
      const c = this._cranes[i];
      const age = t - c.tSpawn;
      if (age <= 0) {
        this.craneMesh.setMatrixAt(i, _zeroMat);
        this._craneAnimData[i * 4 + 3] = 0;
        continue;
      }

      // Cranes converge smoothly into the dragon body and vanish as they become dragon scales!
      const convU = smoothstep(c.convergeT, c.convergeT + 0.42, t);
      const lifeOut = 1.0 - smoothstep(c.convergeT + 0.34, c.convergeT + 0.46, t);
      const fadeIn = smoothstep(0.0, 0.14, age);
      const alpha = fadeIn * lifeOut * fade * (1.0 - smoothstep(1.96, 2.18, t));

      if (alpha <= 0.008) {
        this.craneMesh.setMatrixAt(i, _zeroMat);
        this._craneAnimData[i * 4 + 3] = 0;
        continue;
      }

      anyVis = true;

      // Fold factor: 0 (flat paper talisman lifting off rune circle) -> 1 (origami crane!)
      const fold = Easing.outCubic(saturate((age - 0.04) / c.foldDur));

      // Rising counter-clockwise flock spiral around the rune circle
      const riseU = Easing.outQuad(saturate(age / 1.15));
      const ang = c.angle0 + age * c.angSpeed;
      const rad = lerp(c.r0, c.rMid, riseU) + Math.sin(age * 2.4 + c.seed * 12.0) * c.wobbleAmp;
      const sx = Math.cos(ang) * rad;
      const sy = lerp(c.y0, c.yMax, riseU) + Math.sin(age * 3.1 + c.seed * 19.0) * 0.18;
      const sz = Math.sin(ang) * rad;

      // Tangent velocity of spiral flight
      let vx = -Math.sin(ang) * rad * c.angSpeed;
      let vy = (c.yMax - c.y0) * 0.65 * (1.0 - riseU * 0.7);
      let vz = Math.cos(ang) * rad * c.angSpeed;

      // Blend smoothly toward a moving point on the forming dragon spline during convergence!
      let px = sx;
      let py = sy;
      let pz = sz;
      if (convU > 0.001 && t >= T_DRAGON_START) {
        const targetS = clamp(dragonProgress * c.targetU, 0.02, 0.96);
        this._evalDragonPoint(targetS, c.targetU, t, coilBlend, 1.0, _pos2);
        const k = Easing.inOutCubic(convU);
        px = lerp(sx, _pos2.x, k);
        py = lerp(sy, _pos2.y, k);
        pz = lerp(sz, _pos2.z, k);
        vx = lerp(vx, (_pos2.x - sx) * 2.4, k);
        vy = lerp(vy, (_pos2.y - sy) * 2.4, k);
        vz = lerp(vz, (_pos2.z - sz) * 2.4, k);
      }

      // Orient crane nose (+Z) along flight velocity with natural banked roll!
      _tan.set(vx, vy, vz);
      if (_tan.lengthSq() < 1e-5) _tan.set(0, 0, 1);
      else _tan.normalize();

      // Bank inward slightly while circling
      _side.crossVectors(_up, _tan);
      if (_side.lengthSq() < 1e-5) _side.set(1, 0, 0);
      else _side.normalize();
      _dorsal.crossVectors(_tan, _side).normalize();

      // Tilt wings into the turn once folded
      const bank = 0.28 * fold;
      const cb = Math.cos(bank);
      const sb = Math.sin(bank);
      const sxB = _side.x * cb + _dorsal.x * sb;
      const syB = _side.y * cb + _dorsal.y * sb;
      const szB = _side.z * cb + _dorsal.z * sb;
      const dxB = -_side.x * sb + _dorsal.x * cb;
      const dyB = -_side.y * sb + _dorsal.y * cb;
      const dzB = -_side.z * sb + _dorsal.z * cb;

      const shrinkConv = 1.0 - smoothstep(0.65, 1.0, convU) * 0.52;
      const sc = c.scale * cfg.dragonScale * (0.45 + 0.55 * fadeIn) * shrinkConv;

      _basisMat.makeBasis(
        _pos.set(sxB * sc, syB * sc, szB * sc),
        _pos2.set(dxB * sc, dyB * sc, dzB * sc),
        _vel.set(_tan.x * sc, _tan.y * sc, _tan.z * sc)
      );
      _basisMat.setPosition(px, py, pz);
      this.craneMesh.setMatrixAt(i, _basisMat);

      const i4 = i * 4;
      this._craneAnimData[i4 + 0] = fold;
      this._craneAnimData[i4 + 1] = c.flapPhase + t * c.flapFreq;
      this._craneAnimData[i4 + 2] = c.flapAmp;
      this._craneAnimData[i4 + 3] = alpha;
    }

    this.craneMesh.visible = anyVis;
    if (anyVis) {
      this.craneMesh.instanceMatrix.needsUpdate = true;
      this._craneAnimAttr.needsUpdate = true;
      const cu = this.craneMat.uniforms;
      cu.uShotTime.value = t;
      cu.uOpacity.value = cfg.craneOpacity * settings.global.opacity;
      cu.uRuneGoldGlow.value = runeGoldGlow;
      cu.uBlueGlow.value = blueGlow;
      cu.uColorPaper.value.copy(getColor(cfg.colorPaper));
      cu.uColorShadow.value.copy(getColor(cfg.colorPaperShadow));
      cu.uColorGold.value.copy(getColor(cfg.colorRuneGold));
      cu.uColorBlue.value.copy(getColor(cfg.colorFlameMid));
    }
  }

  /**
   * Update the coiling serpentine Origami Dragon (54 body segments + head + fore-claws)
   * AND its dual-crossed dorsal sapphire spirit-flame ribbons!
   */
  _updateDragon(t, runeGoldGlow, fade) {
    const cfg = this.config;
    if (t < T_DRAGON_START || t > T_DRAGON_END + 0.05 || fade <= 0.005) {
      this.dragonSegMesh.visible = false;
      this.dragonHeadMesh.visible = false;
      this.dragonClawL.visible = false;
      this.dragonClawR.visible = false;
      this.flameRibbonMesh.visible = false;
      return;
    }

    const dAge = t - T_DRAGON_START;
    const appear = smoothstep(0.0, 0.16, dAge);
    const shatterBurn = smoothstep(T_SHATTER - 0.04, T_DRAGON_END, t);
    const dragonAlpha = appear * (1.0 - smoothstep(T_DRAGON_END - 0.12, T_DRAGON_END + 0.04, t)) * fade;

    if (dragonAlpha <= 0.008) {
      this.dragonSegMesh.visible = false;
      this.dragonHeadMesh.visible = false;
      this.dragonClawL.visible = false;
      this.dragonClawR.visible = false;
      this.flameRibbonMesh.visible = false;
      return;
    }

    // Piecewise monotonic head arc progress aligned to hit 'right' (0.88), 'back' (1.24), 'left' (1.66)
    let headU;
    if (t <= T_HIT_RIGHT) {
      headU = lerp(0.03, 0.085, saturate((t - T_DRAGON_START) / (T_HIT_RIGHT - T_DRAGON_START)));
    } else if (t <= T_HIT_BACK) {
      headU = lerp(0.085, 0.34, saturate((t - T_HIT_RIGHT) / (T_HIT_BACK - T_HIT_RIGHT)));
    } else if (t <= T_HIT_LEFT) {
      headU = lerp(0.34, 0.60, saturate((t - T_HIT_BACK) / (T_HIT_LEFT - T_HIT_BACK)));
    } else {
      headU = lerp(0.60, 0.99, saturate((t - T_HIT_LEFT) / (2.30 - T_HIT_LEFT)));
    }

    // Body length grows organically from emerging neck -> grand full-circle serpentine coil!
    const bodySpan = lerp(0.06, 0.42, Easing.outQuad(saturate(dAge / 0.85)));
    const tailU = Math.max(0.0, headU - bodySpan);

    // Smoothly transition into the iconic circular Ouroboros coil for peak ignition
    const coilBlend = smoothstep(1.88, 2.14, t);
    const expandScale = (1.0 + smoothstep(T_IGNITE, T_DRAGON_END, t) * 0.14) * cfg.dragonScale;

    // Sample 10 control points from head (index 0) -> tail (index 9)
    for (let k = 0; k < 10; k++) {
      const f = k / 9;
      const s = lerp(headU, tailU, f);
      this._evalDragonPoint(s, f, t, coilBlend, expandScale, this._spineCtrl[k]);

      // Subtle living serpentine undulation perpendicular to arc
      const undul = Math.sin(f * 10.5 - t * 6.2) * 0.11 * (1.0 - coilBlend * 0.65) * Math.sin(f * Math.PI);
      this._spineCtrl[k].y += undul;
    }

    // Compute smooth dorsal-outward spine frames across all 56 samples
    computeDragonSpineFrames(
      this._spineCtrl,
      this._spinePos,
      this._spineTan,
      this._spineDorsal,
      this._spineSide,
      _coilCenter,
      DRAGON_SPINE_SAMPLES
    );

    const edgeFlame = smoothstep(T_FLAME_START, 1.72, t);
    const igniteEnv = smoothstep(T_IGNITE - 0.06, T_PEAK_BURST + 0.08, t) * (1.0 - smoothstep(T_SHATTER + 0.12, T_DRAGON_END, t));

    // ---- Place 54 Faceted Origami Body Segments along the Spine ----
    // Note: spine index 0 is HEAD, index N-1 is TAIL, so forward (+Z) points opposite spineTan!
    for (let i = 0; i < DRAGON_SEG_COUNT; i++) {
      const sIdx = i + 1;
      const frac = i / (DRAGON_SEG_COUNT - 1); // 0 near neck -> 1 at tail tip
      const P = this._spinePos[sIdx];
      const T = this._spineTan[sIdx]; // points head -> tail
      const D = this._spineDorsal[sIdx];
      const S = this._spineSide[sIdx];

      // Taper thickness: muscular neck & torso -> graceful tapering origami tail!
      const neckEase = smoothstep(0.0, 0.08, frac);
      const belly = 0.85 + 0.25 * Math.sin(clamp(frac * 1.15, 0, 1) * Math.PI);
      const tailTaper = 1.0 - Math.pow(smoothstep(0.45, 1.0, frac), 1.35) * 0.78;
      const thickness = (0.72 + 0.28 * neckEase) * belly * tailTaper * cfg.dragonScale;

      // Length along spine adjusts to keep segments snugly interlocked with zero gaps
      const segLen = lerp(0.56, 0.42, frac) * cfg.dragonScale * (0.65 + 0.35 * appear);

      // Forward +Z points toward head (-T); right +X is -S so basis stays right-handed (+X x +Y = +Z)
      const scX = thickness * 0.92;
      const scY = thickness * 1.12;
      const scZ = segLen;

      // During shatter, burst segments slightly outward along dorsal for dramatic breakup
      const shatterPush = shatterBurn * shatterBurn * (0.35 + ((i * 19) % 11) * 0.06);

      _basisMat.makeBasis(
        _pos.set(-S.x * scX, -S.y * scX, -S.z * scX),
        _pos2.set(D.x * scY, D.y * scY, D.z * scY),
        _vel.set(-T.x * scZ, -T.y * scZ, -T.z * scZ)
      );
      _basisMat.setPosition(
        P.x + D.x * shatterPush,
        P.y + D.y * shatterPush,
        P.z + D.z * shatterPush
      );
      this.dragonSegMesh.setMatrixAt(i, _basisMat);

      const i4 = i * 4;
      this._segData[i4 + 0] = frac;
      this._segData[i4 + 1] = ((i * 0.6180339) % 1.0);
      this._segData[i4 + 2] = dragonAlpha;
      // Spirit flame starts strongest on upper dorsal arch, then covers whole spine
      this._segData[i4 + 3] = smoothstep(0.95, 0.05, frac * (1.0 - edgeFlame * 0.65));
    }

    this.dragonSegMesh.visible = true;
    this.dragonSegMesh.instanceMatrix.needsUpdate = true;
    this._segDataAttr.needsUpdate = true;

    // ---- Place Articulated Origami Dragon Head at Spine Index 0 ----
    {
      const P0 = this._spinePos[0];
      const T0 = this._spineTan[0];
      const D0 = this._spineDorsal[0];
      const S0 = this._spineSide[0];
      const headScale = 0.88 * cfg.dragonScale * (0.55 + 0.45 * appear);

      _basisMat.makeBasis(
        _pos.set(-S0.x, -S0.y, -S0.z),
        _pos2.set(D0.x, D0.y, D0.z),
        _vel.set(-T0.x, -T0.y, -T0.z)
      );
      _quat.setFromRotationMatrix(_basisMat);
      this.dragonHeadMesh.position.copy(P0).addScaledVector(D0, shatterBurn * 0.45);
      this.dragonHeadMesh.quaternion.copy(_quat);
      this.dragonHeadMesh.scale.setScalar(headScale);
      this.dragonHeadMesh.visible = shatterBurn < 0.88;
    }

    // ---- Place Articulated Origami Fore-Claws near Shoulder (Spine Index 8) ----
    {
      const shIdx = Math.min(8, DRAGON_SPINE_SAMPLES - 2);
      const Ps = this._spinePos[shIdx];
      const Ts = this._spineTan[shIdx];
      const Ds = this._spineDorsal[shIdx];
      const Ss = this._spineSide[shIdx];
      const clawVis = appear > 0.45 && shatterBurn < 0.72;
      const clawScale = 0.74 * cfg.dragonScale * smoothstep(0.45, 0.9, appear);

      if (clawVis) {
        _basisMat.makeBasis(
          _pos.set(-Ss.x, -Ss.y, -Ss.z),
          _pos2.set(Ds.x, Ds.y, Ds.z),
          _vel.set(-Ts.x, -Ts.y, -Ts.z)
        );
        _quat.setFromRotationMatrix(_basisMat);

        this.dragonClawR.position.copy(Ps).addScaledVector(Ss, -0.22 * cfg.dragonScale);
        this.dragonClawR.quaternion.copy(_quat);
        this.dragonClawR.scale.set(clawScale, clawScale, clawScale);
        this.dragonClawR.visible = true;

        this.dragonClawL.position.copy(Ps).addScaledVector(Ss, 0.22 * cfg.dragonScale);
        this.dragonClawL.quaternion.copy(_quat);
        this.dragonClawL.scale.set(-clawScale, clawScale, clawScale);
        this.dragonClawL.visible = true;
      } else {
        this.dragonClawL.visible = false;
        this.dragonClawR.visible = false;
      }
    }

    // Update shared dragon shader uniforms
    const syncDragonMat = (mat) => {
      const u = mat.uniforms;
      u.uShotTime.value = t;
      u.uOpacity.value = dragonAlpha * settings.global.opacity;
      u.uEdgeFlame.value = edgeFlame * cfg.flameGlow;
      u.uIgnite.value = igniteEnv * cfg.burstGlow;
      u.uShatterBurn.value = shatterBurn;
      u.uRuneGoldGlow.value = runeGoldGlow;
      u.uCenter.value.set(this.centre.x + _coilCenter.x, _coilCenter.y, this.centre.z + _coilCenter.z);
      u.uColorPaper.value.copy(getColor(cfg.colorPaper));
      u.uColorShadow.value.copy(getColor(cfg.colorPaperShadow));
      u.uColorGold.value.copy(getColor(cfg.colorRuneGold));
      u.uColorFlameDeep.value.copy(getColor(cfg.colorFlameDeep));
      u.uColorFlameMid.value.copy(getColor(cfg.colorFlameMid));
      u.uColorFlameCore.value.copy(getColor(cfg.colorFlameCore));
      u.uColorEmberHot.value.copy(getColor(cfg.colorEmberHot));
      u.uColorEmberMid.value.copy(getColor(cfg.colorEmberMid));
    };
    syncDragonMat(this.dragonSegMat);
    syncDragonMat(this.dragonHeadMat);

    // ---- Update Dorsal Sapphire Spirit Flame Ribbons ----
    const ribbonEnv = smoothstep(T_FLAME_START, 1.62, t) * (1.0 - smoothstep(T_SHATTER + 0.08, T_DRAGON_END, t));
    if (ribbonEnv > 0.008) {
      this.flameRibbonMesh.visible = true;
      updateFlameRibbonRig(this.flameRibbonRig, this._spinePos, this._spineDorsal, this._spineSide, {
        height: lerp(0.85, 1.55, edgeFlame) * cfg.dragonScale,
        rootOffset: 0.24 * cfg.dragonScale,
        shotTime: t,
        igniteSpread: igniteEnv
      });
      const fu = this.flameRibbonMat.uniforms;
      fu.uShotTime.value = t;
      fu.uIntensity.value = ribbonEnv * (1.0 - igniteEnv * 0.72) * cfg.flameGlow * fade;
      fu.uIgnite.value = igniteEnv;
      fu.uColorDeep.value.copy(getColor(cfg.colorFlameDeep));
      fu.uColorMid.value.copy(getColor(cfg.colorFlameMid));
      fu.uColorCore.value.copy(getColor(cfg.colorFlameCore));
    } else {
      this.flameRibbonMesh.visible = false;
    }
  }

  /** Update peak ignition starburst core, 3D god-rays, optical flare & floor blue flame web. */
  _updateIgnitionAndFloor(t, fade) {
    const cfg = this.config;

    // 1. Starburst Core & Volumetric God-Rays
    const coreIn = Easing.outExpo(saturate((t - T_IGNITE) / 0.16));
    const coreOut = 1.0 - smoothstep(T_SHATTER - 0.04, T_SHATTER + 0.36, t);
    const coreEnv = t >= T_IGNITE ? coreIn * coreOut * fade : 0.0;

    if (coreEnv > 0.008) {
      this.coreMesh.visible = true;
      this.coreOrbMesh.visible = false; // Starburst blades alone stay razor-crisp without milky fog!
      const pulse = 1.0 + Math.sin((t - T_IGNITE) * 24.0) * 0.06;
      const coreScale = lerp(0.55, 1.24, Easing.outCubic(saturate((t - T_IGNITE) / 0.26))) * pulse * cfg.dragonScale;
      this.coreMesh.scale.setScalar(coreScale);
      this.coreMesh.rotation.y = (t - T_IGNITE) * 0.9;
      this.coreMesh.rotation.z = (t - T_IGNITE) * 0.65;

      const cu = this.coreMat.uniforms;
      cu.uShotTime.value = t;
      cu.uIntensity.value = coreEnv * cfg.burstGlow;
      cu.uColorDeep.value.copy(getColor(cfg.colorFlameDeep));
      cu.uColorMid.value.copy(getColor(cfg.colorFlameMid));
      cu.uColorCore.value.copy(getColor(cfg.colorFlameCore));

      // Volumetric 3D God-Rays shooting outward from behind/inside the dragon coil
      const rayEnv = coreIn * (1.0 - smoothstep(T_SHATTER + 0.02, T_SHATTER + 0.36, t)) * fade;
      this.raysMesh.visible = rayEnv > 0.008;
      if (this.raysMesh.visible) {
        this.raysMesh.scale.setScalar(lerp(0.65, 1.15, saturate((t - T_IGNITE) / 0.35)));
        this.raysMesh.rotation.y = (t - T_IGNITE) * 0.28;
        const ru = this.raysMat.uniforms;
        ru.uShotTime.value = t;
        ru.uIntensity.value = rayEnv * cfg.burstGlow;
        ru.uColorDeep.value.copy(getColor(cfg.colorFlameDeep));
        ru.uColorMid.value.copy(getColor(cfg.colorFlameMid));
        ru.uColorCore.value.copy(getColor(cfg.colorFlameCore));
      }

      // Sleek optical blue horizon flare
      const flareEnv = coreIn * (1.0 - smoothstep(T_SHATTER - 0.12, T_SHATTER + 0.14, t)) * fade;
      this.flareMesh.visible = flareEnv > 0.008;
      if (this.flareMesh.visible) {
        const fu = this.flareMat.uniforms;
        fu.uIntensity.value = flareEnv * 0.68 * cfg.burstGlow;
        fu.uColorMid.value.copy(getColor(cfg.colorFlameMid));
        fu.uColorCore.value.copy(getColor(cfg.colorFlameCore));
      }
    } else {
      this.coreMesh.visible = false;
      this.coreOrbMesh.visible = false;
      this.raysMesh.visible = false;
      this.flareMesh.visible = false;
    }

    // 2. Floor Blue Hotspot + Explosive Full-Circle Jagged Spirit-Flame Web
    const coreFlash = t >= T_IGNITE
      ? Easing.outQuad(saturate((t - T_IGNITE) / 0.16)) * (1.0 - smoothstep(T_SHATTER + 0.10, T_SHATTER + 0.48, t))
      : 0.0;
    const webAge = t - (T_SHATTER - 0.08);
    const webIn = smoothstep(0.0, 0.22, webAge);
    const webOut = 1.0 - smoothstep(0.68, 1.35, webAge);
    const webInt = webAge >= 0 ? webIn * webOut : 0.0;
    const webExpand = Easing.outCubic(saturate(webAge / 1.15));
    const lingerGlow = smoothstep(3.15, 3.55, t) * (1.0 - smoothstep(4.25, 5.25, t));

    if ((coreFlash > 0.005 || webInt > 0.005 || lingerGlow > 0.005) && fade > 0.005) {
      this.floorBurstMesh.visible = true;
      const burstNorm = cfg.burstGlow / 1.08;
      const bu = this.floorBurstMat.uniforms;
      bu.uShotTime.value = t;
      bu.uCoreFlash.value = coreFlash * cfg.floorBurstGlow * burstNorm * fade;
      bu.uWebIntensity.value = webInt * cfg.floorBurstGlow * burstNorm * fade;
      bu.uWebExpand.value = webExpand;
      bu.uLingerGlow.value = lingerGlow * cfg.floorBurstGlow * burstNorm * fade;
      bu.uColorDeep.value.copy(getColor(cfg.colorFlameDeep));
      bu.uColorMid.value.copy(getColor(cfg.colorFlameMid));
      bu.uColorCore.value.copy(getColor(cfg.colorFlameCore));
    } else {
      this.floorBurstMesh.visible = false;
    }
  }

  /** Update 300 curling burning paper scraps. */
  _updateScraps(t, fade) {
    const cfg = this.config;
    if (t < T_HIT_RIGHT - 0.02 || fade <= 0.005) {
      this.scrapMesh.visible = false;
      return;
    }

    let anyVis = false;
    for (let i = 0; i < SCRAP_COUNT; i++) {
      const s = this._scraps[i];
      const age = t - s.tStart;
      if (age < 0 || age > s.life) {
        this.scrapMesh.setMatrixAt(i, _zeroMat);
        this._scrapData[i * 4 + 3] = 0;
        continue;
      }

      const u = age / s.life;
      // Analytic exponential air-drag + gentle floating swirl + light gravity
      const k = s.drag;
      const disp = (1.0 - Math.exp(-k * age)) / k;
      const swirlAng = age * s.swirlFreq + s.seed * 24.0;
      const px = s.sx + s.vx * disp + Math.cos(swirlAng) * s.swirlAmp * u;
      const py = Math.max(0.06, s.sy + s.vy * disp - 0.5 * s.gravity * age * age);
      const pz = s.sz + s.vz * disp + Math.sin(swirlAng) * s.swirlAmp * u;

      const burnProgress = clamp((u - s.burnStart) * s.burnRate / Math.max(0.12, 1.0 - s.burnStart), 0.0, 1.0);
      if (burnProgress >= 0.995) {
        this.scrapMesh.setMatrixAt(i, _zeroMat);
        this._scrapData[i * 4 + 3] = 0;
        continue;
      }

      anyVis = true;
      const fadeIn = smoothstep(0.0, 0.08, u);
      const fadeOut = 1.0 - smoothstep(0.84, 1.0, u);
      const alpha = fadeIn * fadeOut * fade;

      // Tumbling aerodynamic spin that slows slightly as paper glides
      const spinTime = disp * 0.72 + age * 0.28;
      _euler.set(
        s.rotX0 + s.spinX * spinTime,
        s.rotY0 + s.spinY * spinTime,
        s.rotZ0 + s.spinZ * spinTime
      );
      _quat.setFromEuler(_euler);
      _pos.set(px, py, pz);
      _scale.set(s.scaleX, s.scaleY, 1.0);
      _mat4.compose(_pos, _quat, _scale);
      this.scrapMesh.setMatrixAt(i, _mat4);

      const i4 = i * 4;
      this._scrapData[i4 + 0] = burnProgress;
      this._scrapData[i4 + 1] = s.seed;
      this._scrapData[i4 + 2] = s.curl;
      this._scrapData[i4 + 3] = alpha;
    }

    this.scrapMesh.visible = anyVis;
    if (anyVis) {
      this.scrapMesh.instanceMatrix.needsUpdate = true;
      this._scrapDataAttr.needsUpdate = true;
      const su = this.scrapMat.uniforms;
      su.uShotTime.value = t;
      su.uOpacity.value = settings.global.opacity;
      su.uEmberGlow.value = cfg.scrapBurnGlow;
      su.uBlueBounce.value = smoothstep(2.40, 2.75, t) * (1.0 - smoothstep(3.45, 4.45, t)) * 0.65 * (cfg.burstGlow / 1.08);
      su.uColorPaper.value.copy(getColor(cfg.colorPaper));
      su.uColorShadow.value.copy(getColor(cfg.colorPaperShadow));
      su.uColorChar.value.copy(getColor(cfg.colorChar));
      su.uColorEmberDeep.value.copy(getColor(cfg.colorEmberDeep));
      su.uColorEmberMid.value.copy(getColor(cfg.colorEmberMid));
      su.uColorEmberHot.value.copy(getColor(cfg.colorEmberHot));
      su.uColorBlue.value.copy(getColor(cfg.colorFlameMid));
    }
  }

  /** Drive continuous sapphire-blue 'burn' status fading to dark char embers on all 3 dummies! */
  _updateDummies(t) {
    const dummies = this.ctx.dummies;
    if (!dummies?.setStatus || !dummies?.setRim) return;

    const lingerClear = 1.0 - smoothstep(T_LINGER_FADE + 0.10, this.duration - 0.08, t);
    const hitList = [
      { name: 'right', tHit: T_HIT_RIGHT },
      { name: 'back', tHit: T_HIT_BACK },
      { name: 'left', tHit: T_HIT_LEFT }
    ];

    for (const h of hitList) {
      const hitIn = smoothstep(h.tHit - 0.02, h.tHit + 0.14, t);
      const igniteBoost = smoothstep(T_IGNITE, T_PEAK_BURST + 0.08, t);

      // Total burn amount ramps up on staggered dragon dive, deepens at ignition, lingers as dark char, then clears
      const burnAmt = clamp((hitIn * 0.72 + igniteBoost * 0.24) * lingerClear, 0.0, 0.96);

      // Blue flame glow: intense sapphire blue right on dive hit + peak ignition, then fades smoothly
      // down to dim embers while burnAmt remains high -> crisp transition to dark charred embers!
      const hitBlueFlash = t >= h.tHit ? Math.exp(-(t - h.tHit) * 2.2) * 0.95 : 0.0;
      const igniteBlue = smoothstep(T_IGNITE - 0.05, T_PEAK_BURST + 0.05, t) * (1.0 - smoothstep(2.85, 4.20, t));
      const burnGlow = clamp(Math.max(hitBlueFlash, igniteBlue * 0.98) * lingerClear, 0.0, 1.0);

      dummies.setStatus(h.name, 'burn', burnAmt, {
        color: '#3d8bff',
        glow: burnGlow,
        origin: this.centre
      });

      // Subtle charred darkening tint once blue flame cools to dark char embers
      const charPhase = smoothstep(2.95, 3.85, t) * lingerClear;
      dummies.setTint?.(h.name, '#151822', charPhase * 0.32);

      // Vivid sapphire-cyan rim flash on impact & ignition -> cool dark char -> restore default cyan rim
      const flashSpike = (t >= h.tHit ? Math.exp(-(t - h.tHit) * 5.5) : 0.0)
        + (t >= T_PEAK_BURST ? Math.exp(-(t - T_PEAK_BURST) * 4.2) * 0.85 : 0.0);
      _curRim.copy(_defaultRim)
        .lerp(_sapphireCol, clamp(igniteBlue * 0.85 + hitIn * 0.35, 0, 1))
        .lerp(_cyanFlashCol, clamp(flashSpike * 0.65, 0, 1))
        .lerp(_charRimCol, charPhase * 0.45 * (1.0 - burnGlow));

      const rimInt = lerp(2.15, 3.05, clamp(burnGlow * 0.85, 0, 1)) + flashSpike * 1.45 - charPhase * 0.55;
      dummies.setRim(h.name, _curRim, Math.max(0.85, rimInt));
    }
  }

  onUpdate(t, dt) {
    const cfg = this.config;
    const expScale = settings.global.explosionIntensity;
    const fade = 1.0 - smoothstep(T_LINGER_FADE, this.duration, t);

    /* ---- One-shot impact decals, camera shake & capped screen flash ---- */
    const triggerDummyImpactFx = (name) => {
      const dPos = this._getDummyLocalXZ(name);
      _decalPos.set(this.centre.x + dPos.x, 0, this.centre.z + dPos.z);
      this.ctx.decals?.spawn(DecalType.SHOCKWAVE, _decalPos, {
        radius: 1.95,
        life: 0.68,
        colorA: _shockA,
        colorB: _shockB,
        intensity: 0.58,
        width: 0.095,
        growth: 0.30,
        height: 0.028
      });
      this.ctx.shake?.add(0.048 * expScale, 4.6, 24);
    };

    if (t >= T_HIT_RIGHT && !this._rightFxDone) {
      this._rightFxDone = true;
      triggerDummyImpactFx('right');
    }
    if (t >= T_HIT_BACK && !this._backFxDone) {
      this._backFxDone = true;
      triggerDummyImpactFx('back');
    }
    if (t >= T_HIT_LEFT && !this._leftFxDone) {
      this._leftFxDone = true;
      triggerDummyImpactFx('left');
    }
    if (t >= T_PEAK_BURST && !this._igniteFxDone) {
      this._igniteFxDone = true;
      this.ctx.shake?.add(0.075 * expScale, 4.0, 26);
      // Capped ScreenFlash <= 0.02
      this.ctx.flash?.trigger(getColor(cfg.colorFlameMid), 0.016 * expScale, 0.24);
      _decalPos.set(this.centre.x, 0, this.centre.z);
      this.ctx.decals?.spawn(DecalType.SHOCKWAVE, _decalPos, {
        radius: 5.8,
        life: 0.85,
        colorA: _shockA,
        colorB: _shockB,
        intensity: 0.62,
        width: 0.14,
        growth: 0.42,
        height: 0.026
      });
    }
    if (t >= T_SHATTER && !this._shatterFxDone) {
      this._shatterFxDone = true;
      this.ctx.shake?.add(0.055 * expScale, 3.8, 22);
    }

    /* ---- 1. Golden Rune Ignition -> Cool Fade during Blue Burst ---- */
    const runeGoldPeak = smoothstep(0.04, 0.24, t) * (1.0 - smoothstep(1.88, 2.30, t));
    const runeGoldGlow = runeGoldPeak * lerp(1.65, 1.05, smoothstep(0.55, 1.55, t));
    const bluePhase = smoothstep(T_FLAME_START, T_PEAK_BURST, t) * (1.0 - smoothstep(3.35, 4.55, t));

    if (this.ctx.runes) {
      if (runeGoldGlow > 0.02) {
        this.ctx.runes.setGlow(cfg.colorRuneGold, runeGoldGlow);
      } else if (bluePhase > 0.02) {
        // Keep the inlaid gold rune circle softly gleaming through the sapphire floor wash
        this.ctx.runes.setGlow(cfg.colorRuneGold, 0.42 * bluePhase);
      } else {
        this.ctx.runes.setGlow(cfg.colorRuneGold, 0.0);
      }
    }

    /* ---- 2. Origami Cranes ---- */
    this._updateCranes(t, runeGoldGlow, bluePhase, fade);

    /* ---- 3. Coiling Serpentine Origami Dragon + Dorsal Flame Ribbons ---- */
    this._updateDragon(t, runeGoldGlow, fade);

    /* ---- 4. Peak Ignition Starburst Core, Volumetric Rays & Floor Flame Web ---- */
    this._updateIgnitionAndFloor(t, fade);

    /* ---- 5. Unfolding Burning Paper Scraps ---- */
    this._updateScraps(t, fade);

    /* ---- 6. Analytic GPU Sapphire Spirit-Flame Wisps ---- */
    if (t >= T_HIT_RIGHT && fade > 0.005) {
      this.wispMesh.visible = true;
      const wu = this.wispMat.uniforms;
      wu.uShotTime.value = t;
      wu.uOpacity.value = cfg.wispOpacity * fade * settings.global.opacity;
      wu.uSizeScale.value = settings.global.particleSize;
      wu.uColorDeep.value.copy(getColor(cfg.colorFlameDeep));
      wu.uColorMid.value.copy(getColor(cfg.colorFlameMid));
      wu.uColorCore.value.copy(getColor(cfg.colorFlameCore));
    } else {
      this.wispMesh.visible = false;
    }

    /* ---- 7. Analytic GPU Blue Spark Needles ---- */
    if (t >= T_HIT_RIGHT && t <= 4.65 && fade > 0.005) {
      this.sparkMesh.visible = true;
      const sku = this.sparkMat.uniforms;
      sku.uShotTime.value = t;
      sku.uIntensity.value = cfg.sparkGlow * fade;
      sku.uSizeScale.value = settings.global.particleSize;
      sku.uColorMid.value.copy(getColor(cfg.colorFlameMid));
      sku.uColorCore.value.copy(getColor(cfg.colorFlameCore));
    } else {
      this.sparkMesh.visible = false;
    }

    /* ---- 8. Analytic GPU Drifting Glowing Ash & Ember Motes ---- */
    if (t >= T_SHATTER && fade > 0.005) {
      this.ashMesh.visible = true;
      const au = this.ashMat.uniforms;
      au.uShotTime.value = t;
      au.uOpacity.value = fade * settings.global.opacity;
      au.uSizeScale.value = settings.global.particleSize;
      au.uColorHot.value.copy(getColor(cfg.colorEmberHot));
      au.uColorMid.value.copy(getColor(cfg.colorEmberMid));
    } else {
      this.ashMesh.visible = false;
    }

    /* ---- 9. Training Dummy Blue Spirit Burn & Rim ---- */
    this._updateDummies(t);

    /* ---- 10. Pooled Dynamic Lights (Gold Rune Light -> Blazing Sapphire Core Light) ---- */
    if (this.lightFloor) {
      const goldL = runeGoldPeak * 1.65;
      const blueFloorL = smoothstep(T_IGNITE - 0.05, T_PEAK_BURST + 0.05, t)
        * (1.0 - smoothstep(2.95, 4.15, t)) * 3.15;
      const totalFloorL = Math.max(goldL, blueFloorL) * cfg.lightIntensity * fade;
      _lightPosA.set(this.centre.x, 0.85, this.centre.z);
      _lightColA.copy(getColor(cfg.colorRuneGold)).lerp(
        getColor(cfg.colorFlameMid),
        smoothstep(1.85, 2.20, t)
      );
      this.ctx.lights.set(this.lightFloor, _lightPosA, _lightColA, totalFloorL, 12.5, dt);
    }

    if (this.lightCore) {
      const corePeak = smoothstep(T_FLAME_START, T_PEAK_BURST + 0.06, t)
        * (1.0 - smoothstep(2.75, 4.35, t));
      const emberTail = smoothstep(2.65, 3.30, t) * (1.0 - smoothstep(4.25, 5.55, t)) * 0.72;
      const coreInt = (corePeak * 2.85 + emberTail) * cfg.lightIntensity * fade;
      _lightPosB.set(this.centre.x, _coilCenter.y + 0.2, this.centre.z);
      _lightColB.copy(getColor(cfg.colorFlameMid)).lerp(
        getColor(cfg.colorEmberMid),
        smoothstep(3.05, 3.85, t) * 0.65
      );
      this.ctx.lights.set(this.lightCore, _lightPosB, _lightColB, coreInt, 13.5, dt);
    }
  }

  onDestroy() {
    this.ctx.dummies?.resetAll?.();
    this.ctx.runes?.reset?.();
    if (this.lightCore) {
      this.ctx.lights.release(this.lightCore);
      this.lightCore = null;
    }
    if (this.lightFloor) {
      this.ctx.lights.release(this.lightFloor);
      this.lightFloor = null;
    }
    this._resetVisualState();
  }

  dispose() {
    this.craneGeo.dispose();
    this.craneMat.dispose();
    this.dragonSegGeo.dispose();
    this.dragonSegMat.dispose();
    this.dragonHeadGeo.dispose();
    this.dragonHeadMat.dispose();
    this.dragonClawGeo.dispose();
    this.flameRibbonRig.geo.dispose();
    this.flameRibbonMat.dispose();
    this.coreGeo.dispose();
    this.coreOrbGeo.dispose();
    this.coreMat.dispose();
    this.raysGeo.dispose();
    this.raysMat.dispose();
    this.flareGeo.dispose();
    this.flareMat.dispose();
    this.floorBurstGeo.dispose();
    this.floorBurstMat.dispose();
    this.scrapGeo.dispose();
    this.scrapMat.dispose();
    this._wisps.geo.dispose();
    this.wispMat.dispose();
    this._sparks.geo.dispose();
    this.sparkMat.dispose();
    this._ash.geo.dispose();
    this.ashMat.dispose();
    super.dispose();
  }
}
