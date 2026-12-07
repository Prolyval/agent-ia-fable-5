import {
  Color,
  DynamicDrawUsage,
  Euler,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  Quaternion,
  SphereGeometry,
  Vector3
} from 'three';
import { ShotAbility } from './ShotAbility.js';
import { DecalType } from '../../effects/GroundDecals.js';
import { LAYER } from '../../core/Layers.js';
import { DEFAULT_SETTINGS, settings } from '../../config/settings.js';
import { Easing, clamp, lerp, saturate, smoothstep } from '../../utils/math.js';
import { getColor, retintColor, retintParams } from '../../utils/color.js';
import { rng } from '../../utils/rng.js';
import {
  buildAccretionDiskGeometry,
  buildAnalyticBillboardGeometry,
  buildCenteredUnitQuad,
  buildFloatingEnergyRingsGeometry,
  buildFloorQuad,
  buildInfallStreaksGeometry,
  buildLightSpikeGeometry,
  buildTileChunkGeometry
} from '../../materials/shots/horizon/HorizonGeometry.js';
import {
  createAccretionDiskMaterial,
  createAnamorphicFlareMaterial,
  createBlackHoleDistortionMaterial,
  createCoreOrbMaterial,
  createDebrisChunkMaterial,
  createDustPlumeMaterial,
  createEventHorizonSphereMaterial,
  createFloatingEnergyRingsMaterial,
  createFloorShockwaveMaterial,
  createFloorVortexMaterial,
  createInfallStreakMaterial,
  createLensedHaloMaterial,
  createLightSpikeMaterial,
  createRadialSparkMaterial,
  createRippleDistortionMaterial,
  createShockDomeMaterial
} from '../../materials/shots/horizon/HorizonMaterials.js';

/* -------------------------------------------------------------------------- */
/* Timeline constants               */
/*   0.00s, 0.15s, 0.45s, 0.75s, 0.90s          */
/*   1.20s, 1.35s, 1.50s, 1.65s, 1.80s          */
/*   1.95s (collapse), 2.10s & 2.25s (eerie stillness)      */
/*   2.40s (white-hole detonation), 2.85s (dome hits r=4.95m!)    */
/*   3.15s, 3.60s, 4.05s, 4.35s, linger -> 6.30s      */
/* -------------------------------------------------------------------------- */
const T_BH_START = 0.06;
const T_BH_COLLAPSE = 2.00;
const T_DETONATE = 2.34;
const T_SHOCK_HIT = 2.88; // exact timestamp dome reaches r = 4.95 m!
const T_DOME_END = 4.15;
const TOTAL_DURATION = 6.30;

const INFALL_STREAK_COUNT = 16;
const SPIKE_COUNT = 18;
const INWARD_DEBRIS_COUNT = 20;
const OUTWARD_DEBRIS_COUNT = 52;
const TOTAL_DEBRIS_COUNT = INWARD_DEBRIS_COUNT + OUTWARD_DEBRIS_COUNT;
const SPARK_COUNT = 580; // 130 infall + 360 white-hole burst + 90 local dummy bursts
const DUST_COUNT = 72;

const DEFAULT_DUMMIES = {
  left: { x: -4.287, z: 2.475 },
  right: { x: 4.287, z: 2.475 },
  back: { x: 0.0, z: -4.95 }
};

/* Scratch math objects (ZERO per-frame heap allocations) */
const _mat4 = new Matrix4();
const _zeroMat = new Matrix4().makeScale(0, 0, 0);
const _pos = new Vector3();
const _vel = new Vector3();
const _dir = new Vector3();
const _scale = new Vector3();
const _quat = new Quaternion();
const _euler = new Euler();
const _up = new Vector3(0, 1, 0);
const _diskNormal = new Vector3(0, 1, 0);
const _diskQuat = new Quaternion();
const _lightPosA = new Vector3();
const _lightPosB = new Vector3();
const _lightColA = new Color();
const _lightColB = new Color();
const _decalPos = new Vector3();
const DEFAULT_HORIZON = DEFAULT_SETTINGS.horizon;

const _flashColBase = new Color('#d8b8ff');
const _defaultRim = new Color('#3fd8ff');
const _goldRimBase = new Color('#ffbe62');
const _violetRimBase = new Color('#c288ff');
const _violetDecalABase = new Color('#6d2ce0');
const _violetDecalBBase = new Color('#f2e4ff');
const _hitPullBase = new Color('#ffbe60');
const _hitBlastBase = new Color('#c488ff');
const _hitAfterBase = new Color('#9c5eff');
const _crackBase = new Color('#ece0ff');
const _electricBase = new Color('#a86bff');
const _runeGoldGlowBase = new Color('#ffad3b');
const _runeGoldTintBase = new Color('#ffd074');
const _runeVioletGlowBase = new Color('#9f64ff');
const _runeVioletTintBase = new Color('#cbb0ff');

const _flashCol = new Color();
const _goldRim = new Color();
const _violetRim = new Color();
const _curRim = new Color();
const _violetDecalA = new Color();
const _violetDecalB = new Color();
const _hitPullCol = new Color();
const _hitBlastCol = new Color();
const _hitAfterCol = new Color();
const _crackCol = new Color();
const _electricCol = new Color();
const _runeGlowCol = new Color();
const _runeTintCol = new Color();
const _retintDiskMid = new Vector3(0, 1, 1);
const _retintVioletMid = new Vector3(0, 1, 1);
const _retintVioletCore = new Vector3(0, 1, 1);

function colorLuma(c) {
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

/**
 * Perceptual luminance compensation for additive/emissive layers.
 * Strictly 1.0 when current matches default; attenuates brighter hues
 * (e.g. rotating violet -> green) so stacked additive layers do not clip white.
 */
function lumaCompColor(defCol, curCol, minComp = 0.25) {
  const defL = colorLuma(defCol);
  const curL = colorLuma(curCol);
  if (curL <= defL + 1e-6) return 1.0;
  return clamp(defL / Math.max(curL, 1e-3), minComp, 1.0);
}

function lumaComp(defaultHex, currentHex, minComp = 0.25) {
  if (defaultHex === currentHex) return 1.0;
  return lumaCompColor(getColor(defaultHex), getColor(currentHex), minComp);
}

function lumaComp2(defA, curA, wA, defB, curB, wB, minComp = 0.25) {
  if (defA === curA && defB === curB) return 1.0;
  const defL = colorLuma(getColor(defA)) * wA + colorLuma(getColor(defB)) * wB;
  const curL = colorLuma(getColor(curA)) * wA + colorLuma(getColor(curB)) * wB;
  if (curL <= defL + 1e-6) return 1.0;
  return clamp(defL / Math.max(curL, 1e-3), minComp, 1.0);
}

function lumaComp3(defA, curA, wA, defB, curB, wB, defC, curC, wC, minComp = 0.25) {
  if (defA === curA && defB === curB && defC === curC) return 1.0;
  const defL =
    colorLuma(getColor(defA)) * wA +
    colorLuma(getColor(defB)) * wB +
    colorLuma(getColor(defC)) * wC;
  const curL =
    colorLuma(getColor(curA)) * wA +
    colorLuma(getColor(curB)) * wB +
    colorLuma(getColor(curC)) * wC;
  if (curL <= defL + 1e-6) return 1.0;
  return clamp(defL / Math.max(curL, 1e-3), minComp, 1.0);
}

/** Exact expanding shock dome radius (m): crosses r = 4.950 m at t = 2.88 s. */
function evalDomeRadius(t) {
  const tau = t - T_DETONATE;
  if (tau <= 0) return 0;
  return 0.45 + 1.35 * Math.pow(saturate(tau / 0.08), 0.5) + 5.15 * tau + 0.90 * tau * tau;
}

/** Smooth black hole event horizon radius profile frame-by-frame. */
function evalBhRadius(t) {
  if (t <= T_BH_START || t >= T_BH_COLLAPSE) return 0;
  if (t < 0.48) {
    const u = saturate((t - T_BH_START) / (0.48 - T_BH_START));
    return lerp(0.03, 0.28, Easing.outCubic(u));
  }
  if (t < 1.24) {
    const u = saturate((t - 0.48) / (1.24 - 0.48));
    return lerp(0.28, 1.13, Easing.inOutCubic(u));
  }
  if (t < 1.50) {
    const u = saturate((t - 1.24) / (1.50 - 1.24));
    return 1.13 + Math.sin(u * Math.PI) * 0.04;
  }
  const u = saturate((t - 1.50) / (T_BH_COLLAPSE - 1.50));
  return 1.13 * Math.pow(1.0 - u, 1.65);
}

/**
 * 02 — Event Horizon (`horizon`).
 */
export class HorizonAbility extends ShotAbility {
  constructor(context) {
    super('horizon', context, TOTAL_DURATION);
  }

  createShaders() {
    this.root = new Group();
    this.root.name = 'EventHorizonRoot';
    this.root.layers.set(LAYER.VFX);
    this.group.add(this.root);

    /* ---- 1. Floor Infall Gravity Vortex ---- */
    this.vortexGeo = buildFloorQuad(13.5);
    this.vortexMat = createFloorVortexMaterial();
    this.vortexMesh = new Mesh(this.vortexGeo, this.vortexMat);
    this.vortexMesh.position.set(0, 0.015, 0);
    this.vortexMesh.layers.set(LAYER.VFX);
    this.vortexMesh.renderOrder = 4;
    this.vortexMesh.frustumCulled = false;
    this.root.add(this.vortexMesh);

    /* ---- 2. Jagged Radial-Filament Violet Plasma Floor Shockwave ---- */
    this.floorWaveGeo = buildFloorQuad(30.0);
    this.floorWaveMat = createFloorShockwaveMaterial();
    this.floorWaveMesh = new Mesh(this.floorWaveGeo, this.floorWaveMat);
    this.floorWaveMesh.position.set(0, 0.022, 0);
    this.floorWaveMesh.layers.set(LAYER.VFX);
    this.floorWaveMesh.renderOrder = 5;
    this.floorWaveMesh.frustumCulled = false;
    this.root.add(this.floorWaveMesh);

    /* ---- 3. Perfect Black Event Horizon Sphere + Thin Photon Ring ---- */
    this.bhSphereGeo = new SphereGeometry(1.0, 48, 32);
    this.bhSphereMat = createEventHorizonSphereMaterial();
    this.bhSphereMesh = new Mesh(this.bhSphereGeo, this.bhSphereMat);
    this.bhSphereMesh.layers.set(LAYER.VFX);
    this.bhSphereMesh.renderOrder = 6;
    this.bhSphereMesh.frustumCulled = false;
    this.root.add(this.bhSphereMesh);

    /* ---- 4. Gravitationally Lensed Back-Half Halo ---- */
    this.unitQuadGeo = buildCenteredUnitQuad();
    this.lensedHaloMat = createLensedHaloMaterial();
    this.lensedHaloMesh = new Mesh(this.unitQuadGeo, this.lensedHaloMat);
    this.lensedHaloMesh.layers.set(LAYER.VFX);
    this.lensedHaloMesh.renderOrder = 7;
    this.lensedHaloMesh.frustumCulled = false;
    this.root.add(this.lensedHaloMesh);

    /* ---- 5. Spinning 3D Equatorial Accretion Disk ---- */
    this.diskGeo = buildAccretionDiskGeometry(1.0, 3.65, 28, 96);
    this.diskMat = createAccretionDiskMaterial();
    this.diskMesh = new Mesh(this.diskGeo, this.diskMat);
    this.diskMesh.layers.set(LAYER.VFX);
    this.diskMesh.renderOrder = 8;
    this.diskMesh.frustumCulled = false;
    this.root.add(this.diskMesh);

    /* ---- 6. Gravitational Lensing Distortion Proxies (LAYER.DISTORTION) ---- */
    this.bhDistortMat = createBlackHoleDistortionMaterial();
    this.bhDistortMesh = new Mesh(this.unitQuadGeo, this.bhDistortMat);
    this.bhDistortMesh.layers.set(LAYER.DISTORTION);
    this.bhDistortMesh.frustumCulled = false;
    this.root.add(this.bhDistortMesh);

    this.rippleDistortGeo = new SphereGeometry(1.0, 36, 24);
    this.rippleDistortMat = createRippleDistortionMaterial();
    this.rippleDistortMesh = new Mesh(this.rippleDistortGeo, this.rippleDistortMat);
    this.rippleDistortMesh.layers.set(LAYER.DISTORTION);
    this.rippleDistortMesh.frustumCulled = false;
    this.root.add(this.rippleDistortMesh);

    /* ---- 7. Infalling Curved Violet & Gold Comet Streaks ---- */
    this._streaks = buildInfallStreaksGeometry(INFALL_STREAK_COUNT, 28);
    this.streakMat = createInfallStreakMaterial();
    this.streakMesh = new Mesh(this._streaks.geo, this.streakMat);
    this.streakMesh.layers.set(LAYER.VFX);
    this.streakMesh.renderOrder = 9;
    this.streakMesh.frustumCulled = false;
    this.root.add(this.streakMesh);

    /* ---- 8. Instanced Fractured Stone Debris Chunks (Infall + Outward Rain) ---- */
    this.debrisGeo = buildTileChunkGeometry();
    this.debrisMat = createDebrisChunkMaterial();
    this.debrisMesh = new InstancedMesh(this.debrisGeo, this.debrisMat, TOTAL_DEBRIS_COUNT);
    this.debrisMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.debrisMesh.layers.set(LAYER.VFX);
    this.debrisMesh.renderOrder = 9;
    this.debrisMesh.frustumCulled = false;
    this.root.add(this.debrisMesh);

    this._inwardDebris = Array.from({ length: INWARD_DEBRIS_COUNT }, () => ({
      t0: 0, dur: 1, ang0: 0, r0: 3, swirl: 2, scale: 0.25,
      rx: 0, ry: 0, rz: 0, spinX: 0, spinY: 0, spinZ: 0
    }));
    this._outwardDebris = Array.from({ length: OUTWARD_DEBRIS_COUNT }, () => ({
      t0: 2.65, sx: 0, sy: 0.1, sz: 0, vx: 0, vy: 5, vz: 0, grav: 11.5,
      scaleX: 0.3, scaleY: 0.25, scaleZ: 0.3,
      rx: 0, ry: 0, rz: 0, spinX: 0, spinY: 0, spinZ: 0, bounce: 0.32
    }));

    /* ---- 9. Massive Expanding Violet Plasma Shock Dome ---- */
    this.domeGeo = new SphereGeometry(1.0, 64, 40);
    this.domeMat = createShockDomeMaterial();
    this.domeMesh = new Mesh(this.domeGeo, this.domeMat);
    this.domeMesh.layers.set(LAYER.VFX);
    this.domeMesh.renderOrder = 10;
    this.domeMesh.frustumCulled = false;
    this.root.add(this.domeMesh);

    /* ---- 10. Floating Mid-Air Multi-Strand Violet Energy Rings ---- */
    this.floatRingGeo = buildFloatingEnergyRingsGeometry(112);
    this.floatRingMat = createFloatingEnergyRingsMaterial();
    this.floatRingMesh = new Mesh(this.floatRingGeo, this.floatRingMat);
    this.floatRingMesh.layers.set(LAYER.VFX);
    this.floatRingMesh.renderOrder = 11;
    this.floatRingMesh.frustumCulled = false;
    this.root.add(this.floatRingMesh);

    /* ---- 11. Billowing Warm Stone-Dust Plume ---- */
    this._dust = buildAnalyticBillboardGeometry(DUST_COUNT);
    this.dustMat = createDustPlumeMaterial();
    this.dustMesh = new Mesh(this._dust.geo, this.dustMat);
    this.dustMesh.layers.set(LAYER.VFX);
    this.dustMesh.renderOrder = 12;
    this.dustMesh.frustumCulled = false;
    this.root.add(this.dustMesh);

    /* ---- 12. White-Hole Core Orb / Pinpoint Ignition Spark + Anamorphic Flare ---- */
    this.coreOrbMat = createCoreOrbMaterial();
    this.coreOrbMesh = new Mesh(this.unitQuadGeo, this.coreOrbMat);
    this.coreOrbMesh.layers.set(LAYER.VFX);
    this.coreOrbMesh.renderOrder = 13;
    this.coreOrbMesh.frustumCulled = false;
    this.root.add(this.coreOrbMesh);

    this.flareMat = createAnamorphicFlareMaterial();
    this.flareMesh = new Mesh(this.unitQuadGeo, this.flareMat);
    this.flareMesh.layers.set(LAYER.VFX);
    this.flareMesh.renderOrder = 13;
    this.flareMesh.frustumCulled = false;
    this.root.add(this.flareMesh);

    /* ---- 13. Instanced 3D Radial Needle Starburst Spikes ---- */
    this.spikeGeo = buildLightSpikeGeometry();
    this.spikeMat = createLightSpikeMaterial();
    this.spikeMesh = new InstancedMesh(this.spikeGeo, this.spikeMat, SPIKE_COUNT);
    this.spikeMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.spikeMesh.layers.set(LAYER.VFX);
    this.spikeMesh.renderOrder = 13;
    this.spikeMesh.frustumCulled = false;
    this.root.add(this.spikeMesh);

    this._spikes = Array.from({ length: SPIKE_COUNT }, () => ({
      dir: new Vector3(0, 1, 0),
      quat: new Quaternion(),
      lenMul: 1.0,
      widthMul: 1.0,
      speedMul: 1.0,
      delay: 0.0
    }));

    /* ---- 14. Analytic GPU Velocity-Stretched Sparks (Infall + Burst + Dummy Hits) ---- */
    this._sparks = buildAnalyticBillboardGeometry(SPARK_COUNT);
    this.sparkMat = createRadialSparkMaterial();
    this.sparkMesh = new Mesh(this._sparks.geo, this.sparkMat);
    this.sparkMesh.layers.set(LAYER.VFX);
    this.sparkMesh.renderOrder = 14;
    this.sparkMesh.frustumCulled = false;
    this.root.add(this.sparkMesh);

    this.lightMain = null;
    this.lightAccent = null;
    this._hitDecals = [];
    this._resetVisualState();
  }

  get instanceCount() {
    let n = 0;
    if (this.streakMesh?.visible) n += INFALL_STREAK_COUNT;
    if (this.debrisMesh?.visible) n += TOTAL_DEBRIS_COUNT;
    if (this.spikeMesh?.visible) n += SPIKE_COUNT;
    if (this.sparkMesh?.visible) n += SPARK_COUNT;
    if (this.dustMesh?.visible) n += DUST_COUNT;
    return n;
  }

  _resetVisualState() {
    this.vortexMesh.visible = false;
    this.floorWaveMesh.visible = false;
    this.bhSphereMesh.visible = false;
    this.lensedHaloMesh.visible = false;
    this.diskMesh.visible = false;
    this.bhDistortMesh.visible = false;
    this.rippleDistortMesh.visible = false;
    this.streakMesh.visible = false;
    this.debrisMesh.visible = false;
    this.domeMesh.visible = false;
    this.floatRingMesh.visible = false;
    this.dustMesh.visible = false;
    this.coreOrbMesh.visible = false;
    this.flareMesh.visible = false;
    this.spikeMesh.visible = false;
    this.sparkMesh.visible = false;

    for (let i = 0; i < TOTAL_DEBRIS_COUNT; i++) this.debrisMesh.setMatrixAt(i, _zeroMat);
    this.debrisMesh.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < SPIKE_COUNT; i++) this.spikeMesh.setMatrixAt(i, _zeroMat);
    this.spikeMesh.instanceMatrix.needsUpdate = true;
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
    const bhY = this.config.bhHeight;
    const burstY = 1.62;
    const dLeft = this._getDummyLocalXZ('left');
    const dRight = this._getDummyLocalXZ('right');
    const dBack = this._getDummyLocalXZ('back');

    /* ---- 1. 16 Curved Infalling Comet Streaks ---- */
    // First 8 hero streaks frame the iconic violet/gold radial-diagonal cross seen!
    // Remaining 8 distribute around 360° in Z depth so orbit views look equally lush.
    const heroStreaks = [
      // (azRad, elevRad, startR, swirl, tStart, dur, width, colorMix: 0=violet, 1=gold)
      { az: 2.94, el:  0.38, r: 3.45, sw:  0.34, t0: 0.08, dur: 0.62, w: 0.095, col: 0.0 }, // upper-left violet
      { az: 2.50, el:  0.74, r: 3.25, sw:  0.26, t0: 0.10, dur: 0.60, w: 0.090, col: 1.0 }, // top-left gold
      { az: 0.58, el:  0.76, r: 3.35, sw: -0.28, t0: 0.09, dur: 0.62, w: 0.095, col: 1.0 }, // top-right gold
      { az: 0.16, el: -0.24, r: 3.45, sw: -0.36, t0: 0.11, dur: 0.61, w: 0.095, col: 0.0 }, // mid-right violet
      { az: 0.36, el: -0.58, r: 3.15, sw: -0.26, t0: 0.16, dur: 0.58, w: 0.085, col: 1.0 }, // bottom-right gold
      { az: 2.74, el: -0.58, r: 3.35, sw:  0.32, t0: 0.10, dur: 0.62, w: 0.095, col: 0.0 }, // bottom-left violet
      { az: 2.98, el: -0.36, r: 3.10, sw:  0.24, t0: 0.18, dur: 0.56, w: 0.080, col: 1.0 }, // lower-left gold
      { az: 0.28, el:  0.36, r: 3.30, sw: -0.30, t0: 0.14, dur: 0.60, w: 0.085, col: 0.0 }  // upper-right violet
    ];

    const { geo: sGeo, orbA, orbB } = this._streaks;
    for (let i = 0; i < INFALL_STREAK_COUNT; i++) {
      const i4 = i * 4;
      if (i < heroStreaks.length) {
        const h = heroStreaks[i];
        orbA[i4 + 0] = h.az + (rng.random() - 0.5) * 0.06;
        orbA[i4 + 1] = h.el + (rng.random() - 0.5) * 0.05;
        orbA[i4 + 2] = h.r;
        orbA[i4 + 3] = h.sw;
        orbB[i4 + 0] = h.t0;
        orbB[i4 + 1] = h.dur;
        orbB[i4 + 2] = h.w;
        orbB[i4 + 3] = h.col;
      } else {
        // Slimmer 3D depth streaks spanning front/back/side for 360° orbit richness without cluttering front
        const k = i - heroStreaks.length;
        const az = (k / 8) * Math.PI * 2 + Math.PI * 0.35 + (rng.random() - 0.5) * 0.18;
        const el = (rng.random() - 0.5) * 0.95;
        orbA[i4 + 0] = az;
        orbA[i4 + 1] = el;
        orbA[i4 + 2] = 2.9 + rng.random() * 0.95;
        orbA[i4 + 3] = (k % 2 === 0 ? 1 : -1) * (0.28 + rng.random() * 0.28);
        orbB[i4 + 0] = 0.16 + rng.random() * 0.18;
        orbB[i4 + 1] = 0.52 + rng.random() * 0.12;
        orbB[i4 + 2] = 0.052 + rng.random() * 0.022;
        orbB[i4 + 3] = k % 2 === 0 ? 0.0 : 1.0;
      }
    }
    sGeo.attributes.aOrbA.needsUpdate = true;
    sGeo.attributes.aOrbB.needsUpdate = true;

    /* ---- 2. 18 Radial 3D Needle Starburst Spikes ---- */
    // Mix of dramatic upper-hemisphere crown rays + full 360° radial spread
    for (let i = 0; i < SPIKE_COUNT; i++) {
      const sp = this._spikes[i];
      if (i < 10) {
        // Fan of prominent upper & side crown spikes silhouette!
        const frac = i / 9;
        const planeAng = lerp(-0.18, Math.PI + 0.18, frac) + (rng.random() - 0.5) * 0.10;
        const zLean = (rng.random() - 0.5) * 0.65;
        sp.dir.set(Math.cos(planeAng), Math.sin(planeAng), zLean).normalize();
      } else {
        // Full 360° lateral/back/front spikes for 3D orbit completeness
        const k = i - 10;
        const az = (k / 8) * Math.PI * 2 + 0.35;
        const el = 0.08 + rng.random() * 0.85;
        sp.dir.set(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)).normalize();
      }
      sp.quat.setFromUnitVectors(_up, sp.dir);
      sp.lenMul = 0.82 + rng.random() * 0.52;
      sp.widthMul = 0.78 + rng.random() * 0.45;
      sp.speedMul = 0.90 + rng.random() * 0.28;
      sp.delay = rng.random() * 0.04;
    }

    /* ---- 3. Stone Tile Debris Chunks (20 Infall + 52 Outward Ejected) ---- */
    for (let i = 0; i < INWARD_DEBRIS_COUNT; i++) {
      const d = this._inwardDebris[i];
      d.t0 = 0.62 + (i / INWARD_DEBRIS_COUNT) * 0.58 + rng.random() * 0.08;
      d.dur = 0.62 + rng.random() * 0.28;
      d.ang0 = (i / INWARD_DEBRIS_COUNT) * Math.PI * 2 + rng.random() * 0.25;
      d.r0 = 2.6 + rng.random() * 2.5;
      d.swirl = 1.9 + rng.random() * 1.4;
      d.scale = 0.14 + rng.random() * 0.16;
      d.rx = rng.random() * 6.28;
      d.ry = rng.random() * 6.28;
      d.rz = rng.random() * 6.28;
      d.spinX = (rng.random() - 0.5) * 7.0;
      d.spinY = (rng.random() - 0.5) * 7.0;
      d.spinZ = (rng.random() - 0.5) * 7.0;
    }

    for (let i = 0; i < OUTWARD_DEBRIS_COUNT; i++) {
      const d = this._outwardDebris[i];
      // Even 360° angular distribution around shattered floor ring with hero chunks in front & sides
      const ang = (i / OUTWARD_DEBRIS_COUNT) * Math.PI * 2 + (rng.random() - 0.5) * 0.22;
      const r0 = 1.55 + rng.random() * 2.15;
      const outSpd = 1.65 + rng.random() * 3.15;
      d.t0 = 2.58 + rng.random() * 0.24; // erupts as dome sweeps r=2..4.5 m
      d.sx = Math.cos(ang) * r0;
      d.sy = 0.06 + rng.random() * 0.12;
      d.sz = Math.sin(ang) * r0;
      d.vx = Math.cos(ang) * outSpd + (rng.random() - 0.5) * 0.45;
      d.vy = 2.8 + rng.random() * 3.8;
      d.vz = Math.sin(ang) * outSpd + (rng.random() - 0.5) * 0.45;
      d.grav = 8.6 + rng.random() * 2.6;
      const baseSz = 0.22 + Math.pow(rng.random(), 1.35) * 0.34;
      d.scaleX = baseSz * (0.90 + rng.random() * 0.55);
      d.scaleY = baseSz * (0.55 + rng.random() * 0.40);
      d.scaleZ = baseSz * (0.85 + rng.random() * 0.50);
      d.rx = rng.random() * 6.28;
      d.ry = rng.random() * 6.28;
      d.rz = rng.random() * 6.28;
      d.spinX = (rng.random() - 0.5) * 6.5;
      d.spinY = (rng.random() - 0.5) * 6.5;
      d.spinZ = (rng.random() - 0.5) * 6.5;
      d.bounce = 0.24 + rng.random() * 0.18;
    }

    /* ---- 4. 580 Analytic GPU Sparks (Infall + White-Hole Burst + Dummy Hits) ---- */
    {
      const { geo, start, vel, params, extra } = this._sparks;
      let si = 0;

      // Group A (0..129): 130 Infalling sparkles & floor dust streaks pulled into the black hole
      for (let i = 0; i < 130; i++, si++) {
        const i3 = si * 3;
        const i4 = si * 4;
        const isEarlyMote = i < 55;
        if (isEarlyMote) {
          const az = rng.random() * Math.PI * 2;
          const el = (rng.random() - 0.5) * 1.45;
          const r = 2.4 + rng.random() * 2.2;
          start[i3 + 0] = Math.cos(az) * Math.cos(el) * r;
          start[i3 + 1] = bhY + Math.sin(el) * r;
          start[i3 + 2] = Math.sin(az) * Math.cos(el) * r;
          params[i4 + 0] = 0.08 + rng.random() * 0.36;
          params[i4 + 1] = 0.42 + rng.random() * 0.32;
          params[i4 + 2] = 0.055 + rng.random() * 0.055;
          extra[i4 + 1] = (rng.random() < 0.5 ? 1 : -1) * (0.45 + rng.random() * 0.55);
          extra[i4 + 2] = 0.55;
        } else {
          // Floor-lifted dust & energy streaks spiralling inward & upward into the accretion disk
          const az = rng.random() * Math.PI * 2;
          const r = 2.0 + rng.random() * 3.6;
          start[i3 + 0] = Math.cos(az) * r;
          start[i3 + 1] = 0.08 + rng.random() * 0.75;
          start[i3 + 2] = Math.sin(az) * r;
          params[i4 + 0] = 0.56 + rng.random() * 0.85;
          params[i4 + 1] = 0.48 + rng.random() * 0.42;
          params[i4 + 2] = 0.05 + rng.random() * 0.05;
          extra[i4 + 1] = 2.2 + rng.random() * 1.8; // swirl radians
          extra[i4 + 2] = 0.95; // stretched inward streaks!
        }
        vel[i3 + 0] = 0;
        vel[i3 + 1] = 0;
        vel[i3 + 2] = 0;
        params[i4 + 3] = rng.random();
        extra[i4 + 0] = 0.0; // mode 0: infall spiral
        extra[i4 + 3] = rng.random(); // 0..1 violet vs gold
      }

      // Group B (130..489): 360 White-Hole Spherical Radial Burst Streaks
      for (let i = 0; i < 360; i++, si++) {
        const i3 = si * 3;
        const i4 = si * 4;
        // Uniform spherical direction weighted slightly toward upper hemisphere so arena fills gloriously
        const u = rng.random();
        const az = rng.random() * Math.PI * 2;
        const sinEl = lerp(-0.18, 0.96, Math.pow(u, 0.78));
        const cosEl = Math.sqrt(Math.max(0, 1.0 - sinEl * sinEl));
        const dx = Math.cos(az) * cosEl;
        const dy = sinEl;
        const dz = Math.sin(az) * cosEl;

        const r0 = 0.25 + rng.random() * 0.50;
        // Two speed bands: fast outer burst + medium-speed lingering radial dashes so sky stays packed!
        const isFastWave = i < 160;
        const spd = isFastWave
          ? (6.5 + Math.pow(rng.random(), 0.75) * 9.5)
          : (2.8 + Math.pow(rng.random(), 0.85) * 5.2);

        start[i3 + 0] = dx * r0;
        start[i3 + 1] = burstY + dy * r0;
        start[i3 + 2] = dz * r0;

        vel[i3 + 0] = dx * spd;
        vel[i3 + 1] = dy * spd;
        vel[i3 + 2] = dz * spd;

        params[i4 + 0] = T_DETONATE + (isFastWave ? rng.random() * 0.18 : 0.14 + rng.random() * 0.45);
        params[i4 + 1] = isFastWave ? (1.85 + rng.random() * 1.25) : (2.35 + rng.random() * 1.65);
        params[i4 + 2] = 0.068 + rng.random() * 0.068;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 1.0; // mode 1: white-hole radial explosion
        extra[i4 + 1] = -(0.22 + rng.random() * 0.45); // gentle downward rain drift in linger
        extra[i4 + 2] = 1.75 + rng.random() * 1.05; // crisp radial streak dashes!
        extra[i4 + 3] = rng.random(); // <0.78 warm cream-gold, >=0.78 cyan-blue/violet
      }

      // Group C (490..579): 90 Local Violet-White Spark Bursts on the 3 Struck Dummies (t = T_SHOCK_HIT!)
      const dummyList = [dLeft, dRight, dBack];
      for (let i = 0; i < 90; i++, si++) {
        const i3 = si * 3;
        const i4 = si * 4;
        const dPos = dummyList[i % 3];
        const outAng = Math.atan2(dPos.z, dPos.x);
        const az = outAng + (rng.random() - 0.5) * 2.4;
        const spd = 2.4 + rng.random() * 4.8;

        start[i3 + 0] = dPos.x + (rng.random() - 0.5) * 0.42;
        start[i3 + 1] = 1.35 + rng.random() * 1.15;
        start[i3 + 2] = dPos.z + (rng.random() - 0.5) * 0.42;

        vel[i3 + 0] = Math.cos(az) * spd;
        vel[i3 + 1] = 1.4 + rng.random() * 3.2;
        vel[i3 + 2] = Math.sin(az) * spd;

        params[i4 + 0] = T_SHOCK_HIT + rng.random() * 0.10;
        params[i4 + 1] = 0.65 + rng.random() * 0.72;
        params[i4 + 2] = 0.065 + rng.random() * 0.065;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 2.0; // mode 2: dummy impact burst
        extra[i4 + 1] = -5.8; // brisk spark gravity
        extra[i4 + 2] = 0.75;
        extra[i4 + 3] = rng.random();
      }

      geo.attributes.aStart.needsUpdate = true;
      geo.attributes.aVel.needsUpdate = true;
      geo.attributes.aParams.needsUpdate = true;
      geo.attributes.aExtra.needsUpdate = true;
    }

    /* ---- 5. 72 Billowing Warm Stone-Dust Clouds ---- */
    {
      const { geo, start, vel, params, extra } = this._dust;
      for (let i = 0; i < DUST_COUNT; i++) {
        const i3 = i * 3;
        const i4 = i * 4;
        const ang = (i / DUST_COUNT) * Math.PI * 2 + (rng.random() - 0.5) * 0.2;
        const r0 = 1.65 + rng.random() * 2.35;
        const outSpd = 1.15 + rng.random() * 1.85;

        start[i3 + 0] = Math.cos(ang) * r0;
        start[i3 + 1] = 0.35 + rng.random() * 0.55;
        start[i3 + 2] = Math.sin(ang) * r0;

        vel[i3 + 0] = Math.cos(ang) * outSpd;
        vel[i3 + 1] = 0.45 + rng.random() * 0.95;
        vel[i3 + 2] = Math.sin(ang) * outSpd;

        params[i4 + 0] = 3.10 + rng.random() * 0.58;
        params[i4 + 1] = 2.05 + rng.random() * 1.15;
        params[i4 + 2] = 1.25 + rng.random() * 0.95;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = (rng.random() < 0.5 ? 1 : -1) * (0.35 + rng.random() * 0.65);
        extra[i4 + 1] = 1.75 + rng.random() * 0.65;
        extra[i4 + 2] = 0.48 + rng.random() * 0.38;
        extra[i4 + 3] = 0.0;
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

    this.lightMain = this.ctx.lights.acquire();
    this.lightAccent = this.ctx.lights.acquire();

    this._detonatedFx = false;
    this._dummyHitFx = false;
    this._hitDecals.length = 0;

    this._initDeterministicData();
    this._resetVisualState();

    // Schedule deterministic dummy physics:
    //   1) Pull phase (0.55–1.68 s): 6 gentle overdamped hits pulling INWARD toward centre
    //      with flashIntensity: 0 and rising strength -> sustained gravitational lean!
    //   2) Detonation impact (T_SHOCK_HIT = 2.84 s, dome reaches r = 4.95 m):
    //      massive outward blast (strength 1.22, violet flash) + secondary aftershock!
    const dummies = this.ctx.dummies;
    if (dummies?.hit) {
      const cfg = this.config;
      retintParams(_retintDiskMid, DEFAULT_HORIZON.colorDiskMid, cfg.colorDiskMid);
      retintParams(_retintVioletMid, DEFAULT_HORIZON.colorVioletMid, cfg.colorVioletMid);
      retintColor(_hitPullCol, _hitPullBase, _retintDiskMid);
      retintColor(_hitBlastCol, _hitBlastBase, _retintVioletMid);
      retintColor(_hitAfterCol, _hitAfterBase, _retintVioletMid);
      const blastFlashComp = lumaCompColor(_hitBlastBase, _hitBlastCol, 0.35);
      const afterFlashComp = lumaCompColor(_hitAfterBase, _hitAfterCol, 0.35);

      const pullTimes = [0.55, 0.78, 1.00, 1.22, 1.44, 1.66];
      const pullStrengths = [0.16, 0.24, 0.34, 0.42, 0.48, 0.32];
      const names = ['left', 'right', 'back'];

      for (let ni = 0; ni < names.length; ni++) {
        const name = names[ni];
        const dPos = this._getDummyLocalXZ(name);
        const dist = Math.max(0.001, Math.hypot(dPos.x, dPos.z));
        const outX = dPos.x / dist;
        const outZ = dPos.z / dist;
        const inX = -outX;
        const inZ = -outZ;

        // Gravitational pull hits (toward centre, zero flash, overdamped -> smooth continuous lean)
        for (let pi = 0; pi < pullTimes.length; pi++) {
          dummies.hit(name, {
            time: pullTimes[pi],
            strength: pullStrengths[pi],
            dir: { x: inX, z: inZ },
            stiffness: 22,
            damping: 1.05,
            twist: 0.04 * (ni === 1 ? -1 : 1),
            flashColor: _hitPullCol,
            flashIntensity: 0
          });
        }

        // Primary white-hole shock dome blast at exact r = 4.95 m arrival (t = 2.84 s)
        dummies.hit(name, {
          time: T_SHOCK_HIT,
          strength: 1.22,
          dir: { x: outX, z: outZ },
          stiffness: 62,
          damping: 0.24,
          twist: ni === 0 ? 0.38 : ni === 1 ? -0.38 : 0.22,
          flashColor: _hitBlastCol,
          flashIntensity: 1.65 * blastFlashComp
        });

        // Secondary plasma floor-wave aftershock shudder
        dummies.hit(name, {
          time: T_SHOCK_HIT + 0.38,
          strength: 0.36,
          dir: { x: outX, z: outZ },
          stiffness: 88,
          damping: 0.30,
          twist: ni === 0 ? -0.18 : 0.18,
          flashColor: _hitAfterCol,
          flashIntensity: 0.55 * afterFlashComp
        });
      }
    }
  }

  _updateDebris(t, bhY, compDiskMid, compVioletMid) {
    const inwardActive = t >= 0.58 && t <= 2.02;
    const outwardActive = t >= 2.55 && t <= 6.10;
    if (!inwardActive && !outwardActive) {
      this.debrisMesh.visible = false;
      return;
    }

    this.debrisMesh.visible = true;
    const cfg = this.config;
    const burstY = 1.62;

    if (t < T_DETONATE) {
      this.debrisMat.uniforms.uSpellPos.value.set(this.centre.x, bhY, this.centre.z);
      this.debrisMat.uniforms.uSpellColor.value.copy(getColor(cfg.colorDiskMid));
      this.debrisMat.uniforms.uSpellIntensity.value =
        smoothstep(0.55, 1.15, t) * (1.0 - smoothstep(1.65, 1.98, t)) * 1.4 * compDiskMid;
    } else {
      this.debrisMat.uniforms.uSpellPos.value.set(this.centre.x, burstY, this.centre.z);
      this.debrisMat.uniforms.uSpellColor.value.copy(getColor(cfg.colorVioletMid));
      this.debrisMat.uniforms.uSpellIntensity.value =
        (1.0 - smoothstep(2.6, 5.2, t)) * 1.65 * compVioletMid;
    }

    // Group A: 20 floor chunks spiralling inward & upward into the black hole as stretched shards
    for (let i = 0; i < INWARD_DEBRIS_COUNT; i++) {
      const d = this._inwardDebris[i];
      const u = (t - d.t0) / d.dur;
      if (!inwardActive || u <= 0 || u >= 1.0) {
        this.debrisMesh.setMatrixAt(i, _zeroMat);
        continue;
      }

      const p = Math.pow(u, 1.45);
      const r = lerp(d.r0, 0.38, p);
      const ang = d.ang0 + d.swirl * Math.pow(u, 1.3);
      const y = lerp(0.08, bhY, Math.pow(u, 1.65));
      _pos.set(Math.cos(ang) * r, y, Math.sin(ang) * r);

      // Compute approximate tangent direction to stretch chunks slightly along infall velocity!
      const uNext = Math.min(1.0, u + 0.02);
      const pN = Math.pow(uNext, 1.45);
      const rN = lerp(d.r0, 0.38, pN);
      const angN = d.ang0 + d.swirl * Math.pow(uNext, 1.3);
      const yN = lerp(0.08, bhY, Math.pow(uNext, 1.65));
      _vel.set(Math.cos(angN) * rN - _pos.x, yN - _pos.y, Math.sin(angN) * rN - _pos.z);
      if (_vel.lengthSq() > 1e-6) _vel.normalize();
      else _vel.set(0, 1, 0);

      _quat.setFromUnitVectors(_up, _vel);
      const fadeSc = smoothstep(0.0, 0.16, u) * smoothstep(1.0, 0.78, u);
      const stretch = 1.0 + p * 2.1;
      _scale.set(d.scale * fadeSc * 0.85, d.scale * fadeSc * stretch, d.scale * fadeSc * 0.85);
      _mat4.compose(_pos, _quat, _scale);
      this.debrisMesh.setMatrixAt(i, _mat4);
    }

    // Group B: 52 fractured dark floor tiles thrown outward in parabolic arcs & raining back down!
    const lingerFade = 1.0 - smoothstep(4.85, 6.05, t);
    for (let i = 0; i < OUTWARD_DEBRIS_COUNT; i++) {
      const idx = INWARD_DEBRIS_COUNT + i;
      const d = this._outwardDebris[i];
      const age = t - d.t0;
      if (!outwardActive || age <= 0 || lingerFade <= 0.004) {
        this.debrisMesh.setMatrixAt(idx, _zeroMat);
        continue;
      }

      // Ballistic arc with analytic first floor-bounce + rest settle
      const tFlight = (d.vy + Math.sqrt(Math.max(0, d.vy * d.vy + 2 * d.grav * Math.max(0, d.sy - 0.08)))) / d.grav;
      let px, py, pz, spinT;
      if (age <= tFlight) {
        px = d.sx + d.vx * age;
        py = Math.max(0.08, d.sy + d.vy * age - 0.5 * d.grav * age * age);
        pz = d.sz + d.vz * age;
        spinT = age;
      } else {
        const bAge = age - tFlight;
        const vyImpact = Math.abs(d.vy - d.grav * tFlight);
        const vyB = vyImpact * d.bounce;
        const tBounce = (2 * vyB) / d.grav;
        if (bAge <= tBounce) {
          const slide = tFlight + bAge * 0.55;
          px = d.sx + d.vx * slide;
          py = Math.max(0.08, 0.08 + vyB * bAge - 0.5 * d.grav * bAge * bAge);
          pz = d.sz + d.vz * slide;
          spinT = tFlight + bAge * 0.5;
        } else {
          const slide = tFlight + tBounce * 0.55;
          px = d.sx + d.vx * slide;
          py = 0.08;
          pz = d.sz + d.vz * slide;
          spinT = tFlight + tBounce * 0.5;
        }
      }

      const popIn = smoothstep(0.0, 0.08, age);
      const sc = popIn * lingerFade;
      _pos.set(px, py, pz);
      _euler.set(d.rx + d.spinX * spinT, d.ry + d.spinY * spinT, d.rz + d.spinZ * spinT);
      _quat.setFromEuler(_euler);
      _scale.set(d.scaleX * sc, d.scaleY * sc, d.scaleZ * sc);
      _mat4.compose(_pos, _quat, _scale);
      this.debrisMesh.setMatrixAt(idx, _mat4);
    }

    this.debrisMesh.instanceMatrix.needsUpdate = true;
  }

  _updateSpikes(t, domeR, burstY, compViolet2) {
    const tau = t - T_DETONATE;
    if (tau <= 0.0 || tau >= 0.92) {
      this.spikeMesh.visible = false;
      return;
    }

    this.spikeMesh.visible = true;
    const op = smoothstep(0.0, 0.05, tau) * (1.0 - smoothstep(0.45, 0.90, tau));
    this.spikeMat.uniforms.uOpacity.value = op * compViolet2;
    this.spikeMat.uniforms.uColorCore.value.copy(getColor(this.config.colorVioletCore));
    this.spikeMat.uniforms.uColorMid.value.copy(getColor(this.config.colorVioletMid));

    for (let i = 0; i < SPIKE_COUNT; i++) {
      const sp = this._spikes[i];
      const st = tau - sp.delay;
      if (st <= 0) {
        this.spikeMesh.setMatrixAt(i, _zeroMat);
        continue;
      }

      // Razor-thin supernova needle spikes piercing cleanly PAST the expanding dome shell
      const innerR = Math.max(0.28, domeR * (0.58 + smoothstep(0.15, 0.85, st) * 0.48));
      const spikeLen = (1.15 + domeR * 0.42) * sp.lenMul * (1.0 - smoothstep(0.55, 0.90, st) * 0.35);
      const w = (0.34 + 0.14 * (1.0 - smoothstep(0.1, 0.8, st))) * sp.widthMul;

      _pos.set(0, burstY, 0).addScaledVector(sp.dir, innerR);
      _scale.set(w, spikeLen, w);
      _mat4.compose(_pos, sp.quat, _scale);
      this.spikeMesh.setMatrixAt(i, _mat4);
    }
    this.spikeMesh.instanceMatrix.needsUpdate = true;
  }

  _updateDummiesStatus(t) {
    const dummies = this.ctx.dummies;
    if (!dummies) return;

    // 1. Rim light & surface tint evolve continuously from golden pull -> violet burst -> cyan recovery
    if (t < T_DETONATE) {
      const pullGlow = smoothstep(0.42, 1.05, t) * (1.0 - smoothstep(1.65, 2.08, t));
      retintColor(_goldRim, _goldRimBase, _retintDiskMid);
      const goldRimComp = lumaCompColor(_goldRimBase, _goldRim, 0.35);
      _curRim.copy(_defaultRim).lerp(_goldRim, pullGlow * 0.82);
      dummies.setRim('all', _curRim, lerp(2.15, 2.55, pullGlow) * lerp(1.0, goldRimComp, pullGlow * 0.82));
      dummies.setTint('all', _goldRim, pullGlow * 0.24);
      dummies.setStatus('all', 'crack', 0);
      dummies.setStatus('all', 'electric', 0);
      dummies.setSag('all', 0);
    } else {
      const postHit = t - T_SHOCK_HIT;
      const preViolet = smoothstep(T_DETONATE, T_SHOCK_HIT, t);
      const postFade = 1.0 - smoothstep(3.85, 5.85, t);
      const violetWeight = clamp(preViolet * postFade, 0, 1);

      retintColor(_violetRim, _violetRimBase, _retintVioletMid);
      const violetRimComp = lumaCompColor(_violetRimBase, _violetRim, 0.35);
      _curRim.copy(_defaultRim).lerp(_violetRim, violetWeight * 0.92);
      dummies.setRim('all', _curRim, lerp(2.15, 2.95, violetWeight) * lerp(1.0, violetRimComp, violetWeight * 0.92));
      dummies.setTint('all', _violetRim, violetWeight * 0.30);

      if (postHit > 0) {
        // Violet-white glowing structural cracks across body (ramps sharp at impact, lingers & fades)
        const crackAmt = smoothstep(0.0, 0.14, postHit) * (1.0 - smoothstep(2.05, 3.30, postHit));
        const crackGlow = lerp(1.25, 0.35, smoothstep(0.15, 2.40, postHit));
        retintColor(_crackCol, _crackBase, _retintVioletCore);
        const crackComp = lumaCompColor(_crackBase, _crackCol, 0.35);
        dummies.setStatus('all', 'crack', crackAmt * 0.90, {
          color: _crackCol,
          glow: crackGlow * crackComp,
          scale: 5.2
        });

        // Brief electric violet tremor & crackling filaments fading cleanly out
        const elecAmt = smoothstep(0.0, 0.06, postHit) * (1.0 - smoothstep(0.38, 1.65, postHit));
        retintColor(_electricCol, _electricBase, _retintVioletMid);
        const elecComp = lumaCompColor(_electricBase, _electricCol, 0.35);
        _electricCol.multiplyScalar(elecComp);
        dummies.setStatus('all', 'electric', elecAmt * 0.85, {
          color: _electricCol
        });

        // Subtle post-shock stagger sag that recovers cleanly
        const sagAmt = smoothstep(0.12, 0.55, postHit) * (1.0 - smoothstep(1.35, 2.85, postHit));
        dummies.setSag('all', sagAmt * 0.28);
      } else {
        dummies.setStatus('all', 'crack', 0);
        dummies.setStatus('all', 'electric', 0);
        dummies.setSag('all', 0);
      }
    }
  }

  onUpdate(t, dt) {
    const cfg = this.config;
    const bhY = cfg.bhHeight;
    const burstY = 1.62;
    const bhScale = cfg.bhScale;

    const colGoldCore = getColor(cfg.colorGoldCore);
    const colDiskMid = getColor(cfg.colorDiskMid);
    const colDiskOuter = getColor(cfg.colorDiskOuter);
    const colVioletCore = getColor(cfg.colorVioletCore);
    const colVioletMid = getColor(cfg.colorVioletMid);
    const colVioletDeep = getColor(cfg.colorVioletDeep);
    const colSparkWarm = getColor(cfg.colorSparkWarm);
    const colSparkCool = getColor(cfg.colorSparkCool);
    const colDust = getColor(cfg.colorDust);

    retintParams(_retintDiskMid, DEFAULT_HORIZON.colorDiskMid, cfg.colorDiskMid);
    retintParams(_retintVioletMid, DEFAULT_HORIZON.colorVioletMid, cfg.colorVioletMid);
    retintParams(_retintVioletCore, DEFAULT_HORIZON.colorVioletCore, cfg.colorVioletCore);

    const compGoldCore = lumaComp(DEFAULT_HORIZON.colorGoldCore, cfg.colorGoldCore);
    const compDiskMid = lumaComp(DEFAULT_HORIZON.colorDiskMid, cfg.colorDiskMid);
    const compVioletCore = lumaComp(DEFAULT_HORIZON.colorVioletCore, cfg.colorVioletCore);
    const compVioletMid = lumaComp(DEFAULT_HORIZON.colorVioletMid, cfg.colorVioletMid);
    const compSparkWarm = lumaComp(DEFAULT_HORIZON.colorSparkWarm, cfg.colorSparkWarm);
    const compSparkCool = lumaComp(DEFAULT_HORIZON.colorSparkCool, cfg.colorSparkCool);
    const compDust = lumaComp(DEFAULT_HORIZON.colorDust, cfg.colorDust);

    const compDiskLayer = lumaComp3(
      DEFAULT_HORIZON.colorDiskOuter, cfg.colorDiskOuter, 0.25,
      DEFAULT_HORIZON.colorDiskMid, cfg.colorDiskMid, 0.60,
      DEFAULT_HORIZON.colorGoldCore, cfg.colorGoldCore, 0.15
    );
    const compBhRim = lumaComp2(
      DEFAULT_HORIZON.colorDiskMid, cfg.colorDiskMid, 0.70,
      DEFAULT_HORIZON.colorGoldCore, cfg.colorGoldCore, 0.30
    );
    const compVioletLayer = lumaComp3(
      DEFAULT_HORIZON.colorVioletDeep, cfg.colorVioletDeep, 0.28,
      DEFAULT_HORIZON.colorVioletMid, cfg.colorVioletMid, 0.52,
      DEFAULT_HORIZON.colorVioletCore, cfg.colorVioletCore, 0.20
    );
    const compViolet2 = lumaComp2(
      DEFAULT_HORIZON.colorVioletMid, cfg.colorVioletMid, 0.70,
      DEFAULT_HORIZON.colorVioletCore, cfg.colorVioletCore, 0.30
    );
    const compLightDisk = Math.sqrt(compDiskMid);
    const compLightViolet = Math.sqrt(compVioletMid);

    // Balanced ~15° viewing perspective -> lush sweeping elliptical Gargantua disk!
    _euler.set(0.06, 0.0, -0.025);
    _diskQuat.setFromEuler(_euler);
    _diskNormal.set(0, 1, 0).applyQuaternion(_diskQuat).normalize();

    /* ====================================================================== */
    /* PHASE 1–3: BLACK HOLE, ACCRETION DISK, LENSED HALO, INFALL & COLLAPSE  */
    /* ====================================================================== */
    const bhR = evalBhRadius(t) * bhScale;
    const bhActive = bhR > 0.008;

    // 1. Opaque Black Event Horizon Sphere + Thin Photon Ring
    this.bhSphereMesh.visible = bhActive;
    if (bhActive) {
      this.bhSphereMesh.position.set(0, bhY, 0);
      this.bhSphereMesh.scale.setScalar(bhR);
      const u = this.bhSphereMat.uniforms;
      u.uShotTime.value = t;
      u.uRimIntensity.value =
        smoothstep(T_BH_START, 0.35, t) * (1.0 - smoothstep(1.88, T_BH_COLLAPSE, t)) * 1.15 * compBhRim;
      u.uColorCore.value.copy(colGoldCore);
      u.uColorMid.value.copy(colDiskMid);
    }

    // 2. Gravitationally Lensed Upper & Lower Back-Half Halo
    this.lensedHaloMesh.visible = bhActive;
    if (bhActive) {
      this.lensedHaloMesh.position.set(0, bhY, 0);
      const u = this.lensedHaloMat.uniforms;
      u.uShotTime.value = t;
      u.uSpin.value = t * 2.15;
      u.uRadius.value = bhR;
      u.uDiskNormal.value.copy(_diskNormal);
      const arcAmt = smoothstep(0.42, 0.86, t) * (1.0 - smoothstep(1.82, T_BH_COLLAPSE, t));
      const op = smoothstep(T_BH_START, 0.18, t) * (1.0 - smoothstep(1.90, T_BH_COLLAPSE, t));
      u.uArcAmount.value = arcAmt;
      u.uOpacity.value = op;
      u.uGlow.value = cfg.diskGlow * compDiskLayer;
      u.uColorCore.value.copy(colGoldCore);
      u.uColorMid.value.copy(colDiskMid);
      u.uColorOuter.value.copy(colDiskOuter);
    }

    // 3. Spinning 3D Equatorial Accretion Disk
    const diskGrow = smoothstep(0.45, 0.96, t) * (1.0 - smoothstep(1.76, T_BH_COLLAPSE - 0.02, t));
    const diskActive = bhActive && diskGrow > 0.005;
    this.diskMesh.visible = diskActive;
    if (diskActive) {
      this.diskMesh.position.set(0, bhY, 0);
      this.diskMesh.quaternion.copy(_diskQuat);
      // Wider sweeping Gargantua wings spanning ~75% of the rune circle at peak!
      const diskRad = bhR * lerp(0.82, 1.18, smoothstep(0.55, 1.15, t));
      this.diskMesh.scale.set(diskRad, diskRad, diskRad);
      const u = this.diskMat.uniforms;
      u.uShotTime.value = t;
      u.uSpin.value = t * 2.65 + Math.max(0, t - 1.50) * 3.8; // accelerates spin during implosion!
      u.uOpacity.value = diskGrow;
      u.uGlow.value = cfg.diskGlow * compDiskLayer;
      u.uCenter.value.set(this.centre.x, bhY, this.centre.z);
      u.uDiskNormal.value.copy(_diskNormal);
      u.uColorCore.value.copy(colGoldCore);
      u.uColorMid.value.copy(colDiskMid);
      u.uColorOuter.value.copy(colDiskOuter);
    }

    // 4. Black Hole Screen-Space Gravitational Lensing Distortion (LAYER.DISTORTION)
    const bhLensStrength = smoothstep(0.28, 0.95, t) * (1.0 - smoothstep(1.75, 2.12, t)) * cfg.lensStrength;
    this.bhDistortMesh.visible = bhLensStrength > 0.004 && bhR > 0.08;
    if (this.bhDistortMesh.visible) {
      this.bhDistortMesh.position.set(0, bhY, 0);
      this.bhDistortMat.uniforms.uShotTime.value = t;
      this.bhDistortMat.uniforms.uRadius.value = bhR;
      this.bhDistortMat.uniforms.uStrength.value = bhLensStrength;
    }

    // 5. Infalling Curved Violet & Gold Energy Streaks
    const streaksActive = t >= 0.06 && t <= 1.08;
    this.streakMesh.visible = streaksActive;
    if (streaksActive) {
      const u = this.streakMat.uniforms;
      u.uShotTime.value = t;
      u.uCenter.value.set(0, bhY, 0);
      u.uGlow.value = 1.15;
      u.uColorViolet.value.copy(colVioletMid);
      u.uColorGold.value.copy(colDiskMid);
      u.uRetintViolet.value.copy(_retintVioletMid);
      u.uRetintGold.value.copy(_retintDiskMid);
      u.uCompViolet.value = compVioletMid;
      u.uCompGold.value = compDiskMid;
    }

    // 6. Floor Infall Gravity Vortex
    const vortexEnv = smoothstep(0.48, 1.05, t) * (1.0 - smoothstep(1.72, 2.02, t));
    this.vortexMesh.visible = vortexEnv > 0.004;
    if (this.vortexMesh.visible) {
      const u = this.vortexMat.uniforms;
      u.uShotTime.value = t;
      u.uIntensity.value = vortexEnv * 0.92;
      u.uColorGold.value.copy(colDiskMid).multiplyScalar(compDiskMid);
      u.uColorViolet.value.copy(colVioletMid).multiplyScalar(compVioletMid);
    }

    // Subtle gravitational pull camera rumble during peak black hole
    if (t >= 0.85 && t <= 1.85) {
      const pullRumble = smoothstep(0.85, 1.30, t) * (1.0 - smoothstep(1.55, 1.85, t));
      this.ctx.shake?.rumble?.(pullRumble * 0.12, dt);
    }

    /* ====================================================================== */
    /* PHASE 4–5: WHITE-HOLE DETONATION, SHOCK DOME, RINGS, DEBRIS & LINGER   */
    /* ====================================================================== */
    const domeR = evalDomeRadius(t);
    const tau = t - T_DETONATE;

    // One-shot detonation shock punch + restrained screen flash (<= 0.02)
    if (t >= T_DETONATE && !this._detonatedFx) {
      this._detonatedFx = true;
      this.ctx.shake?.add?.(0.58, 1.75, 24);
      retintColor(_flashCol, _flashColBase, _retintVioletMid);
      const flashComp = lumaCompColor(_flashColBase, _flashCol, 0.35);
      this.ctx.flash?.trigger?.(_flashCol, 0.018 * flashComp, 0.002);
    }

    // One-shot local shockwave decals + secondary camera punch when shock dome hits dummies at r = 4.95 m!
    if (t >= T_SHOCK_HIT && !this._dummyHitFx) {
      this._dummyHitFx = true;
      this.ctx.shake?.add?.(0.32, 2.0, 22);
      if (this.ctx.decals?.spawn) {
        retintColor(_violetDecalA, _violetDecalABase, _retintVioletMid);
        retintColor(_violetDecalB, _violetDecalBBase, _retintVioletCore);
        const names = ['left', 'right', 'back'];
        for (let i = 0; i < names.length; i++) {
          const dXZ = this._getDummyLocalXZ(names[i]);
          _decalPos.set(this.centre.x + dXZ.x, 0, this.centre.z + dXZ.z);
          const decal = this.ctx.decals.spawn(DecalType.SHOCKWAVE, _decalPos, {
            radius: 1.75,
            life: 0.78,
            colorA: _violetDecalA,
            colorB: _violetDecalB,
            intensity: 1.15 * compVioletLayer,
            width: 0.16,
            growth: 0.35,
            height: 0.025
          });
          if (decal) this._hitDecals.push(decal);
        }
      }
    }

    if (this._hitDecals.length > 0 && this.ctx.decals?.active) {
      retintColor(_violetDecalA, _violetDecalABase, _retintVioletMid);
      retintColor(_violetDecalB, _violetDecalBBase, _retintVioletCore);
      for (let i = this._hitDecals.length - 1; i >= 0; i--) {
        const d = this._hitDecals[i];
        if (!this.ctx.decals.active.includes(d)) {
          this._hitDecals.splice(i, 1);
          continue;
        }
        d.material.uniforms.uColorA.value.copy(_violetDecalA);
        d.material.uniforms.uColorB.value.copy(_violetDecalB);
        d.material.uniforms.uIntensity.value = 1.15 * compVioletLayer;
      }
    }

    // 7. Massive Expanding Violet Plasma Shock Dome
    const domeActive = tau > 0.0 && t < T_DOME_END;
    this.domeMesh.visible = domeActive;
    if (domeActive) {
      this.domeMesh.position.set(0, burstY, 0);
      this.domeMesh.scale.setScalar(domeR);
      const prog = saturate((t - T_DETONATE) / (T_DOME_END - T_DETONATE));
      const domeFade = smoothstep(0.0, 0.05, tau) * (1.0 - smoothstep(0.62, 1.0, prog));
      const earlyWhite = 1.0 - smoothstep(0.08, 0.56, tau);

      const u = this.domeMat.uniforms;
      u.uShotTime.value = t;
      u.uProgress.value = prog;
      u.uOpacity.value = domeFade;
      u.uGlow.value = cfg.domeGlow * compVioletLayer;
      u.uEarlyWhite.value = earlyWhite;
      u.uColorCore.value.copy(colVioletCore);
      u.uColorMid.value.copy(colVioletMid);
      u.uColorDeep.value.copy(colVioletDeep);
    }

    // 8. Expanding Gravitational Lensing Ripple Shell (white-hole shock & fading linger ripple!)
    const rippleActive = tau > 0.02 && t < 5.65;
    this.rippleDistortMesh.visible = rippleActive;
    if (rippleActive) {
      const ripR = tau < 1.3 ? domeR * 1.02 : (evalDomeRadius(T_DETONATE + 1.3) + (tau - 1.3) * 2.2);
      this.rippleDistortMesh.position.set(0, burstY, 0);
      this.rippleDistortMesh.scale.setScalar(ripR);
      const ripEnv = smoothstep(0.02, 0.14, tau) * (1.0 - smoothstep(0.75, 3.25, tau));
      this.rippleDistortMat.uniforms.uShotTime.value = t;
      this.rippleDistortMat.uniforms.uStrength.value = ripEnv * cfg.lensStrength * 0.85;
    }

    // 9. Jagged Radial-Filament Violet Plasma Floor Shockwave Sheet
    const floorWaveActive = tau > 0.04 && t < 5.25;
    this.floorWaveMesh.visible = floorWaveActive;
    if (floorWaveActive) {
      const outerR = Math.max(1.2, Math.sqrt(Math.max(0.1, domeR * domeR - burstY * burstY * 0.45)) * 1.04);
      const innerR = tau < 0.48 ? 0.0 : lerp(0.0, 9.6, smoothstep(0.48, 2.35, tau));
      const waveOp = smoothstep(0.04, 0.16, tau) * (1.0 - smoothstep(1.75, 2.80, tau));

      const u = this.floorWaveMat.uniforms;
      u.uShotTime.value = t;
      u.uOuterR.value = outerR;
      u.uInnerR.value = innerR;
      u.uOpacity.value = waveOp;
      u.uGlow.value = cfg.floorWaveGlow * compVioletLayer;
      u.uColorCore.value.copy(colVioletCore);
      u.uColorMid.value.copy(colVioletMid);
      u.uColorDeep.value.copy(colVioletDeep);
    }

    // 10. Floating Mid-Air Multi-Strand Violet Energy Rings
    const ringTau = t - 2.86;
    const ringActive = ringTau > 0.0 && t < 5.75;
    this.floatRingMesh.visible = ringActive;
    if (ringActive) {
      const ringR = 1.25 + Easing.outQuad(saturate(ringTau / 2.20)) * 2.95;
      const ringY = lerp(0.95, 0.78, saturate(ringTau / 2.2));
      this.floatRingMesh.position.set(0, ringY, 0);
      this.floatRingMesh.scale.set(ringR, 1.0, ringR);

      const ringOp = smoothstep(0.0, 0.24, ringTau) * (1.0 - smoothstep(1.55, 2.85, ringTau));
      const u = this.floatRingMat.uniforms;
      u.uShotTime.value = t;
      u.uOpacity.value = ringOp;
      u.uGlow.value = cfg.ringGlow * compVioletLayer;
      u.uColorCore.value.copy(colVioletCore);
      u.uColorMid.value.copy(colVioletMid);
      u.uColorDeep.value.copy(colVioletDeep);
    }

    // 11. Core Orb: Reused cleanly for violet ignition pinpoint, collapse glint, AND white-hole core star!
    const sparkIgnition = smoothstep(0.01, 0.06, t) * (1.0 - smoothstep(0.11, 0.24, t));
    const collapseGlint = smoothstep(1.84, 1.94, t) * (1.0 - smoothstep(1.96, 2.04, t));
    const whiteHoleCore = smoothstep(T_DETONATE, T_DETONATE + 0.04, t) * (1.0 - smoothstep(4.25, 5.55, t));

    if (sparkIgnition > 0.004) {
      this.coreOrbMesh.visible = true;
      this.coreOrbMesh.position.set(0, bhY, 0);
      const u = this.coreOrbMat.uniforms;
      u.uShotTime.value = t;
      u.uScale.value = lerp(0.16, 0.52, sparkIgnition);
      u.uIntensity.value = sparkIgnition * 1.10 * compVioletLayer;
      u.uRayStrength.value = 0.80;
      u.uColorCore.value.copy(colVioletCore);
      u.uColorMid.value.copy(colVioletMid);
      u.uColorDeep.value.copy(colVioletDeep);
    } else if (collapseGlint > 0.004) {
      this.coreOrbMesh.visible = true;
      this.coreOrbMesh.position.set(0, bhY, 0);
      const u = this.coreOrbMat.uniforms;
      u.uShotTime.value = t;
      u.uScale.value = lerp(0.38, 0.12, smoothstep(1.92, 2.02, t));
      u.uIntensity.value = collapseGlint * 1.15 * compDiskLayer;
      u.uRayStrength.value = 0.40;
      u.uColorCore.value.copy(colGoldCore);
      u.uColorMid.value.copy(colDiskMid);
      u.uColorDeep.value.copy(colDiskOuter);
    } else if (whiteHoleCore > 0.004) {
      this.coreOrbMesh.visible = true;
      this.coreOrbMesh.position.set(0, burstY, 0);
      const coreScale = lerp(1.92, 0.42, Easing.outCubic(saturate(tau / 1.55)));
      const coreInt = lerp(1.18, 0.85, saturate(tau / 1.4)) * whiteHoleCore;
      const u = this.coreOrbMat.uniforms;
      u.uShotTime.value = t;
      u.uScale.value = coreScale;
      u.uIntensity.value = coreInt * compVioletLayer;
      u.uRayStrength.value = lerp(0.95, 0.35, saturate(tau / 1.2));
      u.uColorCore.value.copy(colVioletCore);
      u.uColorMid.value.copy(colVioletMid);
      u.uColorDeep.value.copy(colVioletDeep);
    } else {
      this.coreOrbMesh.visible = false;
    }

    // 12. Horizontal Anamorphic Violet Lens-Flare Streak
    const flareEnv = smoothstep(T_DETONATE, T_DETONATE + 0.05, t) * (1.0 - smoothstep(2.90, 3.35, t));
    this.flareMesh.visible = flareEnv > 0.004;
    if (this.flareMesh.visible) {
      this.flareMesh.position.set(0, burstY, 0);
      const u = this.flareMat.uniforms;
      u.uWidth.value = lerp(10.5, 7.5, saturate(tau / 1.0));
      u.uHeight.value = lerp(0.36, 0.18, saturate(tau / 1.0));
      u.uIntensity.value = flareEnv * 0.65 * compViolet2;
      u.uColorCore.value.copy(colVioletCore);
      u.uColorMid.value.copy(colVioletMid);
    }

    // 13. Instanced 3D Needle Starburst Spikes
    this._updateSpikes(t, domeR, burstY, compViolet2);

    // 14. Fractured Stone Debris Chunks (inward pull + outward ballistic rain!)
    this._updateDebris(t, bhY, compDiskMid, compVioletMid);

    // 15. Analytic GPU Sparks (infall streaks + white-hole radial streaks + dummy bursts)
    const sparksActive = t >= 0.06 && t <= 6.15;
    this.sparkMesh.visible = sparksActive;
    if (sparksActive) {
      const u = this.sparkMat.uniforms;
      u.uShotTime.value = t;
      u.uBhCenter.value.set(0, bhY, 0);
      u.uGlow.value = cfg.sparkGlow;
      u.uColorWarm.value.copy(colSparkWarm);
      u.uColorCool.value.copy(colSparkCool);
      u.uColorViolet.value.copy(colVioletMid);
      u.uRetintViolet.value.copy(_retintVioletMid);
      u.uCompWarm.value = compSparkWarm;
      u.uCompCool.value = compSparkCool;
      u.uCompViolet.value = compVioletMid;
    }

    // 16. Billowing Warm Stone-Dust Plume
    const dustActive = t >= 3.05 && t <= 6.25;
    this.dustMesh.visible = dustActive;
    if (dustActive) {
      const u = this.dustMat.uniforms;
      u.uShotTime.value = t;
      u.uOpacity.value = cfg.dustOpacity;
      u.uColorDust.value.copy(colDust).multiplyScalar(compDust);
      u.uColorViolet.value.copy(colVioletMid).multiplyScalar(compVioletMid);
    }

    /* ====================================================================== */
    /* RUNE CIRCLE GLOW, DYNAMIC POINT LIGHTS & DUMMY STATUSES                */
    /* ====================================================================== */
    if (this.ctx.runes) {
      if (t < T_DETONATE) {
        // Warm crisp golden rune circle glow (never blows out into a yellow puddle!)
        const runeGold = smoothstep(0.35, 0.98, t) * (1.0 - smoothstep(2.26, T_DETONATE, t) * 0.25);
        retintColor(_runeGlowCol, _runeGoldGlowBase, _retintDiskMid);
        retintColor(_runeTintCol, _runeGoldTintBase, _retintDiskMid);
        const runeComp = lumaCompColor(_runeGoldGlowBase, _runeGlowCol, 0.25);
        this.ctx.runes.setGlow(_runeGlowCol, runeGold * 0.88 * runeComp);
        this.ctx.runes.setTint(_runeTintCol, runeGold * 0.45);
      } else {
        // Restrained lavender-gold rim pulse on detonation so floor markings stay super legible
        const runeViolet = smoothstep(T_DETONATE, T_DETONATE + 0.12, t) * (1.0 - smoothstep(3.45, 5.45, t));
        retintColor(_runeGlowCol, _runeVioletGlowBase, _retintVioletMid);
        retintColor(_runeTintCol, _runeVioletTintBase, _retintVioletMid);
        const runeComp = lumaCompColor(_runeVioletGlowBase, _runeGlowCol, 0.42);
        this.ctx.runes.setGlow(_runeGlowCol, runeViolet * 0.58 * runeComp);
        this.ctx.runes.setTint(_runeTintCol, runeViolet * 0.32);
      }
    }

    // Restrained dynamic pooled point lights (NO glossy floor specular blowout!)
    const lScale = cfg.lightIntensity;
    if (t < T_DETONATE) {
      const goldPower = smoothstep(0.35, 1.05, t) * (1.0 - smoothstep(1.75, 2.08, t));
      _lightPosA.set(this.centre.x, bhY + 0.35, this.centre.z);
      _lightColA.copy(colDiskMid);
      this.ctx.lights.set(this.lightMain, _lightPosA, _lightColA, goldPower * 5.2 * lScale * compLightDisk, 15.0, dt);

      _lightPosB.set(this.centre.x, 1.85, this.centre.z);
      _lightColB.copy(colGoldCore);
      this.ctx.lights.set(this.lightAccent, _lightPosB, _lightColB, goldPower * 1.8 * lScale * compGoldCore, 11.0, dt);
    } else {
      const blastPeak = smoothstep(T_DETONATE, T_DETONATE + 0.06, t) * (1.0 - smoothstep(2.75, 4.65, t));
      const lingerStar = smoothstep(T_DETONATE, T_DETONATE + 0.15, t) * (1.0 - smoothstep(4.20, 5.85, t));
      _lightPosA.set(this.centre.x, burstY + 1.15, this.centre.z);
      _lightColA.copy(colVioletMid);
      this.ctx.lights.set(
        this.lightMain,
        _lightPosA,
        _lightColA,
        (blastPeak * 7.5 + lingerStar * 2.4) * lScale * compLightViolet,
        18.0,
        dt
      );

      _lightPosB.set(this.centre.x, 2.25, this.centre.z);
      _lightColB.copy(colVioletCore);
      this.ctx.lights.set(
        this.lightAccent,
        _lightPosB,
        _lightColB,
        blastPeak * 3.2 * lScale * compVioletCore,
        14.0,
        dt
      );
    }

    this._updateDummiesStatus(t);
  }

  onDestroy() {
    this.ctx.lights?.release?.(this.lightMain);
    this.ctx.lights?.release?.(this.lightAccent);
    this.lightMain = null;
    this.lightAccent = null;
    this._hitDecals.length = 0;
    this.ctx.runes?.reset?.();
    this.ctx.dummies?.resetAll?.();
    this._resetVisualState();
  }

  dispose() {
    this.vortexGeo?.dispose();
    this.vortexMat?.dispose();
    this.floorWaveGeo?.dispose();
    this.floorWaveMat?.dispose();
    this.bhSphereGeo?.dispose();
    this.bhSphereMat?.dispose();
    this.unitQuadGeo?.dispose();
    this.lensedHaloMat?.dispose();
    this.diskGeo?.dispose();
    this.diskMat?.dispose();
    this.bhDistortMat?.dispose();
    this.rippleDistortGeo?.dispose();
    this.rippleDistortMat?.dispose();
    this._streaks?.geo?.dispose();
    this.streakMat?.dispose();
    this.debrisGeo?.dispose();
    this.debrisMat?.dispose();
    this.domeGeo?.dispose();
    this.domeMat?.dispose();
    this.floatRingGeo?.dispose();
    this.floatRingMat?.dispose();
    this._dust?.geo?.dispose();
    this.dustMat?.dispose();
    this.coreOrbMat?.dispose();
    this.flareMat?.dispose();
    this.spikeGeo?.dispose();
    this.spikeMat?.dispose();
    this._sparks?.geo?.dispose();
    this.sparkMat?.dispose();
    super.dispose();
  }
}
