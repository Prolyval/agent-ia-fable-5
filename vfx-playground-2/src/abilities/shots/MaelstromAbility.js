import {
  Color,
  Group,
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
  buildDragonHeadFinsGeometry,
  buildDragonHeadGeometry,
  buildPolarWaterGeometry,
  buildSplashCrownGeometry,
  createSerpentRig,
  createWaterRibbonRig,
  updateSerpentRig,
  writeRibbonFromPoints
} from '../../materials/shots/maelstrom/MaelstromGeometry.js';
import {
  createDragonHeadFinMaterial,
  createDragonHeadWaterMaterial,
  createGlowOrbMaterial,
  createMistParticleMaterial,
  createSerpentCrestMaterial,
  createSerpentDistortionMaterial,
  createSerpentWaterMaterial,
  createSplashCrownMaterial,
  createSprayParticleMaterial,
  createWaterRibbonMaterial,
  createWaterSurfaceMaterial
} from '../../materials/shots/maelstrom/MaelstromMaterials.js';

/* -------------------------------------------------------------------------- */
/* Timeline constants               */
/*   0.00s: calm arena                                                  */
/*   0.15-0.30s: caustic water film floods & whirlpool opens        */
/*   0.45-0.90s: ocean sea serpent rises vertically from vortex     */
/*   1.35-1.50s: towering S-curve arch, base foam collar erupts     */
/*   1.65-1.80s: serpent dives into vortex, giant splash erupts     */
/*   1.95-2.40s: PEAK vertical water coil + breaking tidal wave     */
/*                         hits dummies at r = 4.95 m (t = 2.08 s!)           */
/*   2.70-3.15s: wide lacy ocean surge, coil tightens & drains      */
/*   3.60s:      crescent tail drains back, glowing orbs rise       */
/*   4.05-4.35s: shrinking glowing whirlpool, wet glossy floor,     */
/*                         ripples, mist & floating glowing aqua droplets     */
/*   linger  (4.35-6.20s): smooth drain, dummy coat drips off & resets        */
/* -------------------------------------------------------------------------- */
const T_WATER_START = 0.04;
const T_SERPENT_START = 0.34;
const T_PLUNGE = 1.62;
const T_WAVE_START = 1.56;
const T_WAVE_HIT = 2.08;   // Exact moment breaking tidal wave front crosses r = 4.95 m!
const T_SERPENT_END = 3.84;
const TOTAL_DURATION = 6.20;

const SERPENT_CTRL_COUNT = 9;
const WATER_RIBBON_COUNT = 6;
const SPRAY_COUNT = 720;
const MIST_COUNT = 84;
const GLOW_ORB_COUNT = 68;

const DEFAULT_DUMMIES = {
  left: { x: -4.287, z: 2.475 },
  right: { x: 4.287, z: 2.475 },
  back: { x: 0.0, z: -4.95 }
};

/* Sculpted 9-control-point serpent spine poses (head attaches at last control point & projects ~1.35m along tangent!) */
const POSE_RISE = [
  [ 0.00, -0.10, 0.00],
  [ 0.05,  0.34, 0.02],
  [ 0.14,  0.78, 0.04],
  [ 0.22,  1.22, 0.04],
  [ 0.24,  1.62, 0.02],
  [ 0.18,  1.96, 0.04],
  [ 0.06,  2.26, 0.08],
  [-0.08,  2.52, 0.13],
  [-0.24,  2.74, 0.18]
];

const POSE_ARCH = [
  [-0.02, -0.10,  0.00],
  [ 0.14,  0.52, -0.04],
  [ 0.44,  1.24, -0.10],
  [ 0.78,  2.08, -0.12],
  [ 0.84,  2.96, -0.04],
  [ 0.56,  3.54,  0.08],
  [ 0.14,  3.62,  0.18],
  [-0.18,  3.48,  0.26],
  [-0.46,  3.32,  0.34]
];

const POSE_DIVE = [
  [ 0.10, -0.10,  0.00],
  [ 0.44,  0.70, -0.08],
  [ 0.84,  1.66, -0.14],
  [ 0.96,  2.76, -0.08],
  [ 0.56,  3.58,  0.10],
  [-0.08,  3.80,  0.30],
  [-0.62,  3.42,  0.46],
  [-0.74,  3.00,  0.54],
  [-0.58,  2.62,  0.54]
];

const POSE_LOOP = [
  [ 0.20, -0.10, -0.06],
  [ 0.66,  0.78, -0.20],
  [ 1.02,  1.96, -0.28],
  [ 0.90,  3.16, -0.14],
  [ 0.04,  3.84,  0.06],
  [-0.90,  3.20,  0.22],
  [-1.02,  2.02,  0.30],
  [-0.50,  0.96,  0.24],
  [-0.06,  0.08,  0.14]
];

const POSE_COIL_DRAIN = [
  [ 0.28, -0.06,  0.10],
  [ 0.72,  0.66, -0.22],
  [ 0.90,  1.68, -0.30],
  [ 0.54,  2.66, -0.12],
  [-0.22,  3.02,  0.14],
  [-0.84,  2.36,  0.30],
  [-0.78,  1.36,  0.28],
  [-0.22,  0.52,  0.16],
  [ 0.24,  0.06,  0.08]
];

const POSE_TAIL = [
  [ 0.04, -0.08,  0.00],
  [-0.28,  0.28,  0.08],
  [-0.64,  0.72,  0.14],
  [-0.98,  1.24,  0.16],
  [-1.14,  1.76,  0.14],
  [-1.06,  2.22,  0.08],
  [-0.88,  2.56,  0.04],
  [-0.70,  2.76,  0.00],
  [-0.56,  2.88, -0.04]
];

/* Pre-allocated scratch math objects (ZERO per-frame heap allocations) */
const _lightPosA = new Vector3();
const _lightPosB = new Vector3();
const _lightColA = new Color();
const _lightColB = new Color();
const _decalVec = new Vector3();
const _headRight = new Vector3();
const _headUp = new Vector3();
const _headFwd = new Vector3();
const _headBasis = new Matrix4();
const _headQuat = new Quaternion();
const _flashCol = new Color('#b8f8ff');
const _defaultRim = new Color('#3fd8ff');
const _aquaRim = new Color('#52f2ff');
const _wetTint = new Color('#7be6ff');
const _curRim = new Color();
const _shockA = new Color('#16bfd4');
const _shockB = new Color('#dcffff');

/** Exact expanding ocean flood radius (m): crosses r = 4.95 m right at t = T_WAVE_HIT (2.08 s)! */
function evalFloodRadius(t) {
  const tau = t - T_WAVE_START;
  if (tau <= 0) return 0;
  // Fast tidal surge out past r=4.95m at tau=0.52s -> sweeps to ~10.4m, then gently recedes in linger
  const surge = 1.45 + 6.72 * tau * Math.pow(1.0 + tau * 0.24, -0.62);
  const clamped = Math.min(10.6, surge);
  const recede = smoothstep(4.35, 6.15, t) * 4.8;
  return Math.max(0.0, clamped - recede);
}

/** Blend two 9-point poses directly into `ctrl` with organic sinusoidal water sway. */
function blendPosesInto(ctrl, poseA, poseB, u, t, swayAmp) {
  for (let i = 0; i < SERPENT_CTRL_COUNT; i++) {
    const a = poseA[i];
    const b = poseB[i];
    const frac = i / (SERPENT_CTRL_COUNT - 1);
    const sway = Math.sin(t * 4.2 - frac * 5.2) * swayAmp * smoothstep(0.1, 0.5, frac);
    const swayZ = Math.cos(t * 3.6 - frac * 4.4) * swayAmp * 0.7 * smoothstep(0.1, 0.5, frac);
    ctrl[i].set(
      lerp(a[0], b[0], u) + sway,
      lerp(a[1], b[1], u),
      lerp(a[2], b[2], u) + swayZ
    );
  }
}

/**
 * 10 — Maelstrom Tide (`maelstrom`).
 */
export class MaelstromAbility extends ShotAbility {
  constructor(context) {
    super('maelstrom', context, TOTAL_DURATION);
  }

  createShaders() {
    this.root = new Group();
    this.root.name = 'MaelstromTideRoot';
    this.root.layers.set(LAYER.VFX);
    this.group.add(this.root);

    /* ---- 1. Unified Polar Water Surface (Caustic Film + Whirlpool + Tidal Wave + Wet Floor) ---- */
    this.waterGeo = buildPolarWaterGeometry(88, 144);
    this.waterMat = createWaterSurfaceMaterial();
    this.waterMesh = new Mesh(this.waterGeo, this.waterMat);
    this.waterMesh.layers.set(LAYER.VFX);
    this.waterMesh.renderOrder = 5;
    this.waterMesh.frustumCulled = false;
    this.root.add(this.waterMesh);

    /* ---- 2. Colossal Transparent Ocean-Water Sea Serpent + Refraction Proxy + Foam Crest ---- */
    this.serpentRig = createSerpentRig(88, 28, SERPENT_CTRL_COUNT);
    this.serpentMat = createSerpentWaterMaterial();
    this.serpentMesh = new Mesh(this.serpentRig.geo, this.serpentMat);
    this.serpentMesh.layers.set(LAYER.VFX);
    this.serpentMesh.renderOrder = 8;
    this.serpentMesh.frustumCulled = false;
    this.root.add(this.serpentMesh);

    // Paired screen-space refraction proxy on LAYER.DISTORTION sharing the exact dynamic serpent geometry!
    this.serpentDistortMat = createSerpentDistortionMaterial();
    this.serpentDistortMesh = new Mesh(this.serpentRig.geo, this.serpentDistortMat);
    this.serpentDistortMesh.layers.set(LAYER.DISTORTION);
    this.serpentDistortMesh.frustumCulled = false;
    this.root.add(this.serpentDistortMesh);

    // 3D crossed-V dorsal white-foam mane crest swept along the serpent spine
    this.serpentCrestMat = createSerpentCrestMaterial();
    this.serpentCrestMesh = new Mesh(this.serpentRig.crestGeo, this.serpentCrestMat);
    this.serpentCrestMesh.layers.set(LAYER.VFX);
    this.serpentCrestMesh.renderOrder = 9;
    this.serpentCrestMesh.frustumCulled = false;
    this.root.add(this.serpentCrestMesh);

    /* ---- 2b. Dedicated Sculpted Ocean-Glass Dragon Head + Refraction Proxy + Crown/Jaw Water Fins ---- */
    this.headGroup = new Group();
    this.headGroup.name = 'MaelstromDragonHeadGroup';
    this.headGroup.layers.set(LAYER.VFX);
    this.root.add(this.headGroup);

    this.headGeo = buildDragonHeadGeometry(46, 40);
    this.headMat = createDragonHeadWaterMaterial();
    this.headMesh = new Mesh(this.headGeo, this.headMat);
    this.headMesh.layers.set(LAYER.VFX);
    this.headMesh.renderOrder = 9;
    this.headMesh.frustumCulled = false;
    this.headGroup.add(this.headMesh);

    // Paired screen-space refraction proxy for the dragon head on LAYER.DISTORTION!
    this.headDistortMesh = new Mesh(this.headGeo, this.serpentDistortMat);
    this.headDistortMesh.layers.set(LAYER.DISTORTION);
    this.headDistortMesh.frustumCulled = false;
    this.headGroup.add(this.headDistortMesh);

    // 5 swept-back crown/neck fin blades + 2 side jaw/cheek water fins with trailing whiskers
    this.headFinsGeo = buildDragonHeadFinsGeometry();
    this.headFinsMat = createDragonHeadFinMaterial();
    this.headFinsMesh = new Mesh(this.headFinsGeo, this.headFinsMat);
    this.headFinsMesh.layers.set(LAYER.VFX);
    this.headFinsMesh.renderOrder = 10;
    this.headFinsMesh.frustumCulled = false;
    this.headGroup.add(this.headFinsMesh);

    /* ---- 3. Dynamic 3D Spiral Water Ribbons & Overhead Spray Halo Arc ---- */
    this.ribbonRig = createWaterRibbonRig(WATER_RIBBON_COUNT, 40);
    this.ribbonMat = createWaterRibbonMaterial();
    this.ribbonMesh = new Mesh(this.ribbonRig.geo, this.ribbonMat);
    this.ribbonMesh.layers.set(LAYER.VFX);
    this.ribbonMesh.renderOrder = 10;
    this.ribbonMesh.frustumCulled = false;
    this.root.add(this.ribbonMesh);

    /* ---- 4. Layered Lacy Foam Splash Crowns (3 Central Nested + 3 Dummy Impact Crowns) ---- */
    this.crownGeo = buildSplashCrownGeometry(160, 26);
    this._centralCrowns = [];
    const centralSeeds = [0.17, 1.43, 2.89];
    for (let i = 0; i < 3; i++) {
      const mat = createSplashCrownMaterial(centralSeeds[i]);
      const mesh = new Mesh(this.crownGeo, mat);
      mesh.layers.set(LAYER.VFX);
      mesh.renderOrder = 10 + i;
      mesh.frustumCulled = false;
      this.root.add(mesh);
      this._centralCrowns.push({ mat, mesh });
    }

    this._dummyCrowns = [];
    const dummySeeds = [3.71, 4.93, 5.61];
    const dummyNames = ['left', 'right', 'back'];
    for (let i = 0; i < 3; i++) {
      const mat = createSplashCrownMaterial(dummySeeds[i]);
      const mesh = new Mesh(this.crownGeo, mat);
      mesh.layers.set(LAYER.VFX);
      mesh.renderOrder = 12;
      mesh.frustumCulled = false;
      this.root.add(mesh);
      this._dummyCrowns.push({ name: dummyNames[i], mat, mesh });
    }

    /* ---- 5. Analytic GPU Ballistic Water Droplets & Spray Streaks (720) ---- */
    this._spray = buildAnalyticBillboardGeometry(SPRAY_COUNT);
    this.sprayMat = createSprayParticleMaterial();
    this.sprayMesh = new Mesh(this._spray.geo, this.sprayMat);
    this.sprayMesh.layers.set(LAYER.VFX);
    this.sprayMesh.renderOrder = 13;
    this.sprayMesh.frustumCulled = false;
    this.root.add(this.sprayMesh);

    /* ---- 6. Analytic GPU Drifting Low Ocean Spray Mist (84) ---- */
    this._mist = buildAnalyticBillboardGeometry(MIST_COUNT);
    this.mistMat = createMistParticleMaterial();
    this.mistMesh = new Mesh(this._mist.geo, this.mistMat);
    this.mistMesh.layers.set(LAYER.VFX);
    this.mistMesh.renderOrder = 14;
    this.mistMesh.frustumCulled = false;
    this.root.add(this.mistMesh);

    /* ---- 7. Analytic GPU Floating Glowing Aqua Magic Droplets (68) ---- */
    this._orbs = buildAnalyticBillboardGeometry(GLOW_ORB_COUNT);
    this.orbMat = createGlowOrbMaterial();
    this.orbMesh = new Mesh(this._orbs.geo, this.orbMat);
    this.orbMesh.layers.set(LAYER.VFX);
    this.orbMesh.renderOrder = 15;
    this.orbMesh.frustumCulled = false;
    this.root.add(this.orbMesh);

    this.lightCore = null;
    this.lightFloor = null;
    this._resetVisualState();
  }

  get instanceCount() {
    let n = 0;
    if (this.sprayMesh?.visible) n += SPRAY_COUNT;
    if (this.mistMesh?.visible) n += MIST_COUNT;
    if (this.orbMesh?.visible) n += GLOW_ORB_COUNT;
    return n;
  }

  _resetVisualState() {
    this.waterMesh.visible = false;
    this.serpentMesh.visible = false;
    this.serpentDistortMesh.visible = false;
    this.serpentCrestMesh.visible = false;
    this.headGroup.visible = false;
    this.headMesh.visible = false;
    this.headDistortMesh.visible = false;
    this.headFinsMesh.visible = false;
    this.ribbonMesh.visible = false;
    for (let i = 0; i < this._centralCrowns.length; i++) this._centralCrowns[i].mesh.visible = false;
    for (let i = 0; i < this._dummyCrowns.length; i++) this._dummyCrowns[i].mesh.visible = false;
    this.sprayMesh.visible = false;
    this.mistMesh.visible = false;
    this.orbMesh.visible = false;
  }

  _getDummyLocalXZ(name) {
    const root = this.ctx.dummies?.get?.(name);
    if (!root) return DEFAULT_DUMMIES[name];
    return {
      x: root.position.x - this.centre.x,
      z: root.position.z - this.centre.z
    };
  }

  /** Pre-generate all deterministic GPU particle trajectories (zero Math.random()). */
  _initDeterministicData() {
    const dLeft = this._getDummyLocalXZ('left');
    const dRight = this._getDummyLocalXZ('right');
    const dBack = this._getDummyLocalXZ('back');
    const dummyList = [dLeft, dRight, dBack];

    /* ---- 1. 720 Ballistic Water Droplets & Foam Spray Streaks ---- */
    {
      const { geo, start, vel, params, extra } = this._spray;
      let si = 0;

      // Group A (0..99): Fine sparkling droplets dripping beneath the rising/arching serpent neck
      for (let i = 0; i < 100; i++, si++) {
        const i3 = si * 3;
        const i4 = si * 4;
        const ang = rng.random() * Math.PI * 2;
        const r = 0.25 + rng.random() * 0.85;
        start[i3 + 0] = Math.cos(ang) * r + (rng.random() - 0.5) * 0.6;
        start[i3 + 1] = 1.45 + rng.random() * 2.45;
        start[i3 + 2] = Math.sin(ang) * r * 0.7;

        vel[i3 + 0] = (rng.random() - 0.5) * 0.75;
        vel[i3 + 1] = -0.35 + rng.random() * 0.85;
        vel[i3 + 2] = (rng.random() - 0.5) * 0.75;

        params[i4 + 0] = 0.82 + rng.random() * 1.15;
        params[i4 + 1] = 0.65 + rng.random() * 0.55;
        params[i4 + 2] = 0.048 + rng.random() * 0.046;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 4.2 + rng.random() * 2.2;  // gravity
        extra[i4 + 1] = 0.35;                       // drag
        extra[i4 + 2] = 0.22;                       // slight droplet tear stretch
        extra[i4 + 3] = rng.random() < 0.45 ? 0.75 : 0.15;
      }

      // Group B (100..419): 320 Dramatic radial white-foam splash droplets rocketing from giant crown
      for (let i = 0; i < 320; i++, si++) {
        const i3 = si * 3;
        const i4 = si * 4;
        // Cluster around 18 radial splash streams for organic fluid finger sprays
        const stream = i % 18;
        const ang = (stream / 18) * Math.PI * 2 + (rng.random() - 0.5) * 0.22;
        const r0 = 1.25 + rng.random() * 1.65;
        const y0 = 0.65 + rng.random() * 1.95;

        start[i3 + 0] = Math.cos(ang) * r0;
        start[i3 + 1] = y0;
        start[i3 + 2] = Math.sin(ang) * r0;

        const outSpd = 3.6 + Math.pow(rng.random(), 0.75) * 5.8;
        const upSpd = 1.8 + rng.random() * 4.4;
        vel[i3 + 0] = Math.cos(ang) * outSpd + (rng.random() - 0.5) * 0.9;
        vel[i3 + 1] = upSpd;
        vel[i3 + 2] = Math.sin(ang) * outSpd + (rng.random() - 0.5) * 0.9;

        params[i4 + 0] = T_PLUNGE + 0.06 + rng.random() * 0.85;
        params[i4 + 1] = 0.78 + rng.random() * 0.78;
        params[i4 + 2] = 0.065 + Math.pow(rng.random(), 1.3) * 0.095;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 6.2 + rng.random() * 2.8;
        extra[i4 + 1] = 0.48 + rng.random() * 0.35;
        extra[i4 + 2] = 0.36 + rng.random() * 0.28;
        extra[i4 + 3] = rng.random() < 0.22 ? 0.80 : 0.08; // mostly crisp white seafoam droplets!
      }

      // Group C (420..539): 120 Sparkling overhead water-arch breakup droplets above the serpent loop
      for (let i = 0; i < 120; i++, si++) {
        const i3 = si * 3;
        const i4 = si * 4;
        const arcFrac = i / 120;
        const arcAng = lerp(-0.35, Math.PI + 0.35, arcFrac) + (rng.random() - 0.5) * 0.14;
        const loopR = 1.75 + rng.random() * 0.75;

        start[i3 + 0] = Math.cos(arcAng) * loopR * 1.15;
        start[i3 + 1] = 2.65 + Math.sin(arcAng) * loopR * 1.05;
        start[i3 + 2] = (rng.random() - 0.5) * 1.15;

        const tangX = -Math.sin(arcAng);
        const tangY = Math.cos(arcAng);
        const spd = 0.75 + rng.random() * 1.45;
        vel[i3 + 0] = (Math.cos(arcAng) * 0.65 + tangX * 0.55) * spd;
        vel[i3 + 1] = (Math.sin(arcAng) * 0.55 + tangY * 0.45) * spd + 0.65;
        vel[i3 + 2] = (rng.random() - 0.5) * 1.15;

        params[i4 + 0] = 2.15 + rng.random() * 0.95;
        params[i4 + 1] = 1.10 + rng.random() * 0.95;
        params[i4 + 2] = 0.055 + rng.random() * 0.062;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 2.6 + rng.random() * 1.6;
        extra[i4 + 1] = 0.55;
        extra[i4 + 2] = 0.26;
        extra[i4 + 3] = rng.random() < 0.42 ? 0.75 : 0.12;
      }

      // Group D (540..719): 180 Dummy impact spray bursts (60 per dummy: 42 burst + 18 post-hit water drips!)
      for (let di = 0; di < 3; di++) {
        const dPos = dummyList[di];
        const outAng = Math.atan2(dPos.z, dPos.x);

        // 42 violent outward splash spray droplets at T_WAVE_HIT
        for (let k = 0; k < 42; k++, si++) {
          const i3 = si * 3;
          const i4 = si * 4;
          const ang = outAng + (rng.random() - 0.5) * 2.2;
          const spd = 2.4 + rng.random() * 4.4;

          start[i3 + 0] = dPos.x + (rng.random() - 0.5) * 0.55;
          start[i3 + 1] = 0.75 + rng.random() * 1.45;
          start[i3 + 2] = dPos.z + (rng.random() - 0.5) * 0.55;

          vel[i3 + 0] = Math.cos(ang) * spd;
          vel[i3 + 1] = 1.8 + rng.random() * 3.6;
          vel[i3 + 2] = Math.sin(ang) * spd;

          params[i4 + 0] = T_WAVE_HIT + rng.random() * 0.16;
          params[i4 + 1] = 0.65 + rng.random() * 0.62;
          params[i4 + 2] = 0.062 + rng.random() * 0.068;
          params[i4 + 3] = rng.random();

          extra[i4 + 0] = 7.4 + rng.random() * 2.2;
          extra[i4 + 1] = 0.55;
          extra[i4 + 2] = 0.34;
          extra[i4 + 3] = rng.random() < 0.35 ? 0.72 : 0.10;
        }

        // 18 drenched dripping water beads falling off the soaked dummy during release (t = 2.5..4.8 s)
        for (let k = 0; k < 18; k++, si++) {
          const i3 = si * 3;
          const i4 = si * 4;
          const a = rng.random() * Math.PI * 2;
          const r = 0.18 + rng.random() * 0.28;

          start[i3 + 0] = dPos.x + Math.cos(a) * r;
          start[i3 + 1] = 1.25 + rng.random() * 1.15;
          start[i3 + 2] = dPos.z + Math.sin(a) * r;

          vel[i3 + 0] = Math.cos(a) * 0.16;
          vel[i3 + 1] = -0.25;
          vel[i3 + 2] = Math.sin(a) * 0.16;

          params[i4 + 0] = 2.55 + (k / 18) * 1.95 + rng.random() * 0.12;
          params[i4 + 1] = 0.55 + rng.random() * 0.35;
          params[i4 + 2] = 0.042 + rng.random() * 0.028;
          params[i4 + 3] = rng.random();

          extra[i4 + 0] = 6.5;
          extra[i4 + 1] = 0.15;
          extra[i4 + 2] = 0.25;
          extra[i4 + 3] = 0.65;
        }
      }

      geo.attributes.aStart.needsUpdate = true;
      geo.attributes.aVel.needsUpdate = true;
      geo.attributes.aParams.needsUpdate = true;
      geo.attributes.aExtra.needsUpdate = true;
    }

    /* ---- 2. 84 Drifting Low Ocean Spray Mist Clouds ---- */
    {
      const { geo, start, vel, params, extra } = this._mist;
      for (let i = 0; i < MIST_COUNT; i++) {
        const i3 = i * 3;
        const i4 = i * 4;
        const ang = (i / MIST_COUNT) * Math.PI * 2 + (rng.random() - 0.5) * 0.25;
        const isRim = i >= 36;
        const r0 = isRim ? (4.2 + rng.random() * 4.4) : (1.6 + rng.random() * 2.8);
        const outSpd = isRim ? (0.45 + rng.random() * 0.95) : (1.2 + rng.random() * 1.6);

        start[i3 + 0] = Math.cos(ang) * r0;
        start[i3 + 1] = 0.28 + rng.random() * 0.62;
        start[i3 + 2] = Math.sin(ang) * r0;

        vel[i3 + 0] = Math.cos(ang) * outSpd;
        vel[i3 + 1] = 0.18 + rng.random() * 0.42;
        vel[i3 + 2] = Math.sin(ang) * outSpd;

        params[i4 + 0] = isRim ? (2.65 + rng.random() * 1.35) : (1.98 + rng.random() * 0.72);
        params[i4 + 1] = 1.95 + rng.random() * 1.45;
        params[i4 + 2] = 1.35 + rng.random() * 1.15;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = (rng.random() < 0.5 ? 1 : -1) * (0.25 + rng.random() * 0.45);
        extra[i4 + 1] = 1.55 + rng.random() * 0.55;
        extra[i4 + 2] = 0.36 + rng.random() * 0.34;
        extra[i4 + 3] = 0.0;
      }
      geo.attributes.aStart.needsUpdate = true;
      geo.attributes.aVel.needsUpdate = true;
      geo.attributes.aParams.needsUpdate = true;
      geo.attributes.aExtra.needsUpdate = true;
    }

    /* ---- 3. 68 Floating Glowing Aqua Magic Droplets Rising in Release ---- */
    {
      const { geo, start, vel, params, extra } = this._orbs;
      for (let i = 0; i < GLOW_ORB_COUNT; i++) {
        const i3 = i * 3;
        const i4 = i * 4;
        const ang = rng.random() * Math.PI * 2;
        const r = Math.pow(rng.random(), 0.72) * 2.45;

        start[i3 + 0] = Math.cos(ang) * r;
        start[i3 + 1] = 0.45 + rng.random() * 2.35;
        start[i3 + 2] = Math.sin(ang) * r;

        vel[i3 + 0] = (rng.random() - 0.5) * 0.35;
        vel[i3 + 1] = 0.65 + rng.random() * 1.05;
        vel[i3 + 2] = (rng.random() - 0.5) * 0.35;

        params[i4 + 0] = 2.68 + rng.random() * 1.38;
        params[i4 + 1] = 1.75 + rng.random() * 1.45;
        params[i4 + 2] = 0.12 + Math.pow(rng.random(), 1.35) * 0.16;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 0.14 + rng.random() * 0.28; // gentle spiral sway amp
        extra[i4 + 1] = 1.4 + rng.random() * 1.8;   // sway freq
        extra[i4 + 2] = 4.5 + rng.random() * 5.5;   // twinkle freq
        extra[i4 + 3] = 0.85 + rng.random() * 0.45; // brightness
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

    this._plungeFxDone = false;
    this._waveHitFxDone = false;

    this._initDeterministicData();
    this._resetVisualState();

    // Schedule deterministic training-dummy physics:
    //   1) Whirlpool suction pull hits (t = 0.35..1.45 s): gentle inward pulls toward centre, flashIntensity 0!
    //   2) Tidal wave slam (t = T_WAVE_HIT = 2.08 s, wave crosses r = 4.95 m):
    //      strong outward impact (strength 1.22, aqua-white flash) + secondary surge follow-through!
    const dummies = this.ctx.dummies;
    if (dummies?.hit) {
      const pullTimes = [0.35, 0.62, 0.90, 1.18, 1.45];
      const pullStrengths = [0.14, 0.19, 0.24, 0.28, 0.22];
      const names = ['left', 'right', 'back'];

      for (let ni = 0; ni < names.length; ni++) {
        const name = names[ni];
        const dPos = this._getDummyLocalXZ(name);
        const dist = Math.max(0.001, Math.hypot(dPos.x, dPos.z));
        const outX = dPos.x / dist;
        const outZ = dPos.z / dist;

        // Small inward pull hits while the whirlpool spins (zero flash!)
        for (let pi = 0; pi < pullTimes.length; pi++) {
          dummies.hit(name, {
            time: pullTimes[pi],
            strength: pullStrengths[pi],
            dir: { x: -outX, z: -outZ },
            stiffness: 26,
            damping: 1.05,
            twist: 0.05 * (ni === 1 ? -1 : 1),
            flashColor: '#7af2ff',
            flashIntensity: 0
          });
        }

        // Primary tidal wave front slam right as breaking wave crosses r = 4.95 m (t = 2.08 s)
        dummies.hit(name, {
          time: T_WAVE_HIT,
          strength: 1.22,
          dir: { x: outX, z: outZ },
          stiffness: 64,
          damping: 0.25,
          twist: ni === 0 ? 0.36 : ni === 1 ? -0.36 : 0.20,
          flashColor: '#ccfaff',
          flashIntensity: 1.55
        });

        // Secondary surging wave backwash shudder
        dummies.hit(name, {
          time: T_WAVE_HIT + 0.40,
          strength: 0.42,
          dir: { x: outX, z: outZ },
          stiffness: 84,
          damping: 0.30,
          twist: ni === 0 ? -0.16 : 0.16,
          flashColor: '#78f0ff',
          flashIntensity: 0.55
        });
      }
    }
  }

  _updateWaterSurface(t, cfg, colors) {
    const active = t >= T_WATER_START && t <= 6.18;
    this.waterMesh.visible = active;
    if (!active) return;

    const u = this.waterMat.uniforms;
    u.uShotTime.value = t;
    u.uOpacity.value = smoothstep(T_WATER_START, 0.16, t) * (1.0 - smoothstep(5.30, 6.15, t));

    const poolGrow = Easing.outCubic(saturate((t - T_WATER_START) / 1.15));
    const poolRadius = lerp(1.65, 5.12, poolGrow);
    const poolStrength = smoothstep(T_WATER_START, 0.18, t) * (1.0 - smoothstep(2.05, 2.78, t));

    // Central whirlpool funnel opens right away, deepens during peak, shrinks gently in release
    const vortexIn = smoothstep(T_WATER_START, 0.22, t);
    const vortexOut = 1.0 - smoothstep(4.65, 6.08, t);
    const vortexRadius = lerp(2.28, 1.88, smoothstep(3.10, 4.35, t)) * lerp(1.0, 0.42, smoothstep(4.60, 6.05, t));
    const vortexSpin = lerp(3.4, 5.4, smoothstep(0.60, 2.20, t)) * lerp(1.0, 0.55, smoothstep(3.20, 5.20, t));

    // Breaking tidal wave surge
    const floodR = evalFloodRadius(t);
    const floodStrength = smoothstep(T_WAVE_START, T_WAVE_START + 0.18, t) * (1.0 - smoothstep(4.75, 6.05, t));
    const waveActive = smoothstep(T_WAVE_START, T_WAVE_START + 0.14, t) * (1.0 - smoothstep(2.85, 3.65, t));
    const waveHeight = lerp(0.48, 0.22, smoothstep(1.95, 3.25, t));

    // Foam web peaks dramatically, thins into wet glossy floor + subtle foam veins
    const foamWeb = smoothstep(T_WAVE_START, 1.88, t) * (1.0 - smoothstep(3.15, 5.20, t) * 0.72);
    const wetFloor = smoothstep(2.95, 3.85, t);
    const chopAmt = smoothstep(1.60, 2.15, t) * (1.0 - smoothstep(3.20, 4.45, t));
    const rippleAmt = smoothstep(3.25, 3.95, t) * (1.0 - smoothstep(4.95, 5.95, t));

    u.uPoolRadius.value = poolRadius;
    u.uPoolStrength.value = poolStrength;
    u.uVortexRadius.value = Math.max(0.45, vortexRadius);
    u.uVortexStrength.value = vortexIn * vortexOut;
    u.uVortexSpin.value = vortexSpin;
    u.uWaveRadius.value = Math.min(floodR, 9.4);
    u.uWaveHeight.value = waveHeight;
    u.uWaveActive.value = waveActive;
    u.uFloodRadius.value = floodR;
    u.uFloodStrength.value = floodStrength;
    u.uFoamWebStrength.value = foamWeb;
    u.uWetFloorAmt.value = wetFloor;
    u.uChopAmt.value = chopAmt;
    u.uRippleAmt.value = rippleAmt;

    u.uCausticGlow.value = cfg.causticGlow;
    u.uWhirlpoolGlow.value = cfg.whirlpoolGlow;
    u.uFoamBrightness.value = cfg.foamBrightness;

    u.uColorAbyss.value.copy(colors.abyss);
    u.uColorOceanDeep.value.copy(colors.deep);
    u.uColorTealMid.value.copy(colors.teal);
    u.uColorAquaGlow.value.copy(colors.aqua);
    u.uColorCoreCyan.value.copy(colors.core);
    u.uColorFoam.value.copy(colors.foam);
  }

  _updateSerpent(t, cfg, colors) {
    const active = t >= T_SERPENT_START && t <= T_SERPENT_END;
    this.serpentMesh.visible = active;
    this.serpentDistortMesh.visible = active && cfg.refractStrength > 0.005;
    this.serpentCrestMesh.visible = active && t >= 0.62 && t <= 3.55;
    if (!active) {
      this.headGroup.visible = false;
      this.headMesh.visible = false;
      this.headDistortMesh.visible = false;
      this.headFinsMesh.visible = false;
      return;
    }

    const ctrl = this.serpentRig.ctrl;
    let sStart = 0.0;
    let sEnd = 1.0;
    let headWeight = 1.0;
    let headScaleFrac = 1.0;
    let finScaleFrac = 1.0;
    let tailWhip = 0.0;
    let baseRadius = 0.54;
    let midRadius = 0.42;
    let crestScale = 1.0;
    let focusX = 0.0;
    let focusY = 2.4;
    let focusZ = 0.12;

    if (t < 0.92) {
      const u = saturate((t - T_SERPENT_START) / (0.92 - T_SERPENT_START));
      sEnd = lerp(0.16, 1.0, Easing.outCubic(u));
      blendPosesInto(ctrl, POSE_RISE, POSE_ARCH, smoothstep(0.60, 1.0, u) * 0.18, t, 0.035);
      headWeight = 1.0;
      headScaleFrac = lerp(0.42, 1.0, smoothstep(0.05, 0.72, u));
      finScaleFrac = smoothstep(0.32, 0.92, u);
      baseRadius = lerp(0.42, 0.50, u);
      midRadius = lerp(0.32, 0.40, u);
      crestScale = smoothstep(0.42, 0.92, u) * 0.74;
      focusX = -0.35;
      focusY = 1.85;
    } else if (t < 1.38) {
      const u = Easing.inOutCubic(saturate((t - 0.92) / (1.38 - 0.92)));
      blendPosesInto(ctrl, POSE_RISE, POSE_ARCH, lerp(0.18, 1.0, u), t, 0.05);
      headWeight = 1.0;
      headScaleFrac = 1.0;
      finScaleFrac = 1.0;
      baseRadius = lerp(0.50, 0.52, u);
      midRadius = lerp(0.40, 0.42, u);
      crestScale = lerp(0.74, 0.96, u);
      focusX = -0.22;
      focusY = 2.10;
    } else if (t < 1.92) {
      const u = Easing.inOutCubic(saturate((t - 1.38) / (1.92 - 1.38)));
      blendPosesInto(ctrl, POSE_ARCH, POSE_DIVE, u, t, 0.045);
      headWeight = 1.0;
      headScaleFrac = 1.0;
      finScaleFrac = 1.0;
      baseRadius = 0.54;
      midRadius = lerp(0.42, 0.45, u);
      crestScale = lerp(0.96, 1.12, u);
      focusX = -0.05;
      focusY = 2.25;
    } else if (t < 2.52) {
      const u = Easing.outCubic(saturate((t - 1.92) / (2.52 - 1.92)));
      blendPosesInto(ctrl, POSE_DIVE, POSE_LOOP, u, t, 0.04);
      headWeight = 1.0 - smoothstep(0.05, 0.48, u);
      headScaleFrac = 1.0 - smoothstep(0.08, 0.45, u);
      finScaleFrac = 1.0 - smoothstep(0.04, 0.40, u);
      baseRadius = lerp(0.54, 0.56, u);
      midRadius = lerp(0.45, 0.48, u);
      crestScale = lerp(1.12, 1.02, u);
      focusX = 0.0;
      focusY = 2.38;
    } else if (t < 3.20) {
      const u = Easing.inOutCubic(saturate((t - 2.52) / (3.20 - 2.52)));
      blendPosesInto(ctrl, POSE_LOOP, POSE_COIL_DRAIN, u, t, 0.05);
      headWeight = 0.0;
      headScaleFrac = 0.0;
      finScaleFrac = 0.0;
      tailWhip = smoothstep(0.68, 1.0, u) * 0.25;
      baseRadius = lerp(0.56, 0.44, u);
      midRadius = lerp(0.48, 0.34, u);
      crestScale = lerp(1.02, 0.36, u);
      focusX = -0.05;
      focusY = lerp(2.38, 1.75, u);
    } else {
      const u = saturate((t - 3.20) / (T_SERPENT_END - 3.20));
      const morphU = Easing.outCubic(saturate(u / 0.58));
      blendPosesInto(ctrl, POSE_COIL_DRAIN, POSE_TAIL, morphU, t, 0.04);
      sEnd = lerp(1.0, 0.08, smoothstep(0.35, 1.0, u));
      headWeight = 0.0;
      headScaleFrac = 0.0;
      finScaleFrac = 0.0;
      tailWhip = lerp(0.25, 1.0, morphU);
      baseRadius = lerp(0.44, 0.30, u);
      midRadius = lerp(0.34, 0.18, u);
      crestScale = lerp(0.36, 0.0, smoothstep(0.0, 0.45, u));
      focusX = -0.15;
      focusY = 1.35;
    }

    updateSerpentRig(this.serpentRig, {
      sStart,
      sEnd,
      baseRadius,
      midRadius,
      headWeight,
      tailWhip,
      crestHeight: 0.68,
      crestScale,
      archFocusX: focusX,
      archFocusY: focusY,
      archFocusZ: focusZ,
      shotTime: t,
      scale: cfg.serpentScale
    });

    const fade = smoothstep(T_SERPENT_START, T_SERPENT_START + 0.14, t) * (1.0 - smoothstep(3.62, T_SERPENT_END, t));
    const coreStrength = smoothstep(0.42, 0.85, t) * (1.0 - smoothstep(3.15, 3.72, t) * 0.65);

    const su = this.serpentMat.uniforms;
    su.uShotTime.value = t;
    su.uOpacity.value = fade;
    su.uSerpentGlow.value = cfg.serpentGlow;
    su.uHeadGlow.value = headScaleFrac;
    su.uCoreStrength.value = coreStrength;
    su.uColorAbyss.value.copy(colors.abyss);
    su.uColorOceanDeep.value.copy(colors.deep);
    su.uColorTealMid.value.copy(colors.teal);
    su.uColorAquaGlow.value.copy(colors.aqua);
    su.uColorCoreCyan.value.copy(colors.core);
    su.uColorFoam.value.copy(colors.foam);

    const du = this.serpentDistortMat.uniforms;
    du.uShotTime.value = t;
    du.uStrength.value = fade * cfg.refractStrength;

    if (this.serpentCrestMesh.visible) {
      const cu = this.serpentCrestMat.uniforms;
      cu.uShotTime.value = t;
      cu.uOpacity.value = fade * smoothstep(0.62, 0.96, t) * (1.0 - smoothstep(2.90, 3.52, t));
      cu.uFoamBrightness.value = cfg.foamBrightness;
      cu.uColorTealMid.value.copy(colors.teal);
      cu.uColorAquaGlow.value.copy(colors.aqua);
      cu.uColorFoam.value.copy(colors.foam);
    }

    /* ---- Attach & Orient Dedicated Sculpted Dragon Head + Swept-Back Crown/Jaw Fins ---- */
    const headVisible = headScaleFrac > 0.01 && fade > 0.01;
    this.headGroup.visible = headVisible;
    this.headMesh.visible = headVisible;
    this.headDistortMesh.visible = headVisible && cfg.refractStrength > 0.005;
    this.headFinsMesh.visible = headVisible && finScaleFrac > 0.01;

    if (headVisible) {
      const L = this.serpentRig.lengthSegs;
      const tipPos = this.serpentRig.spinePos[L];
      const tipTan = this.serpentRig.spineTan[L];
      const tipDorsal = this.serpentRig.spineDorsal[L];
      const rJoint = Math.max(0.05, this.serpentRig.spineRadius[L]);

      // Build guaranteed right-handed orthonormal head basis (X = right, Y = dorsal up, Z = forward snout)
      _headFwd.copy(tipTan);
      if (_headFwd.lengthSq() < 1e-6) _headFwd.set(-1, 0, 0);
      else _headFwd.normalize();

      _headUp.copy(tipDorsal).addScaledVector(_headFwd, -tipDorsal.dot(_headFwd));
      if (_headUp.lengthSq() < 1e-6) _headUp.set(0, 1, 0).addScaledVector(_headFwd, -_headFwd.y);
      _headUp.normalize();

      _headRight.crossVectors(_headUp, _headFwd).normalize();
      _headUp.crossVectors(_headFwd, _headRight).normalize();

      _headBasis.makeBasis(_headRight, _headUp, _headFwd);
      _headQuat.setFromRotationMatrix(_headBasis);

      // Anchor slightly tucked inside neck tip so neck collar & skull base merge seamlessly at every bend!
      this.headGroup.position.copy(tipPos);
      this.headGroup.quaternion.copy(_headQuat);
      this.headGroup.scale.setScalar(rJoint * headScaleFrac);

      const hu = this.headMat.uniforms;
      hu.uShotTime.value = t;
      hu.uOpacity.value = fade * smoothstep(0.0, 0.25, headScaleFrac);
      hu.uSerpentGlow.value = cfg.serpentGlow;
      hu.uCoreStrength.value = coreStrength;
      hu.uFoamBrightness.value = cfg.foamBrightness;
      hu.uColorAbyss.value.copy(colors.abyss);
      hu.uColorOceanDeep.value.copy(colors.deep);
      hu.uColorTealMid.value.copy(colors.teal);
      hu.uColorAquaGlow.value.copy(colors.aqua);
      hu.uColorCoreCyan.value.copy(colors.core);
      hu.uColorFoam.value.copy(colors.foam);

      if (this.headFinsMesh.visible) {
        const fu = this.headFinsMat.uniforms;
        fu.uShotTime.value = t;
        fu.uOpacity.value = fade * finScaleFrac;
        fu.uFoamBrightness.value = cfg.foamBrightness;
        fu.uColorAbyss.value.copy(colors.abyss);
        fu.uColorOceanDeep.value.copy(colors.deep);
        fu.uColorTealMid.value.copy(colors.teal);
        fu.uColorAquaGlow.value.copy(colors.aqua);
        fu.uColorFoam.value.copy(colors.foam);
      }
    }
  }

  _updateWaterRibbons(t, cfg, colors) {
    const active = t >= 0.72 && t <= 3.65;
    this.ribbonMesh.visible = active;
    if (!active) return;

    const rig = this.ribbonRig;
    const segs = rig.segs;
    const sc = cfg.serpentScale;

    // Ribbons 0..3: Four helical ocean-water ribbons hugging the lower vortex & serpent base (never cluttering the dragon head!)
    const swirlEnv = smoothstep(0.72, 1.25, t) * (1.0 - smoothstep(2.65, 3.35, t)) * 0.72;
    for (let r = 0; r < 4; r++) {
      const baseAng = (r / 4) * Math.PI * 2 + t * (2.2 + r * 0.25);
      const turns = 1.15 + (r % 2) * 0.35;
      const maxY = (1.68 + (r % 2) * 0.55) * smoothstep(0.72, 1.65, t);
      const rBot = 1.65 + (r % 2) * 0.42;
      const rTop = 0.88 + (r % 2) * 0.34;

      for (let i = 0; i <= segs; i++) {
        const s = i / segs;
        const ang = baseAng + s * Math.PI * 2 * turns;
        const rad = lerp(rBot, rTop, s) + Math.sin(s * 9.0 - t * 5.0 + r) * 0.14;
        const y = 0.14 + Math.pow(s, 0.85) * maxY;
        rig.pts[i].set(Math.cos(ang) * rad * sc, y * sc, Math.sin(ang) * rad * sc);
      }
      writeRibbonFromPoints(rig, r, 0.095, swirlEnv);
    }

    // Ribbons 4..5: Iconic delicate overhead sparkling spray-halo arcs orbiting above the peak water loop
    const haloEnv = smoothstep(1.98, 2.38, t) * (1.0 - smoothstep(3.12, 3.64, t));
    const haloGrow = Easing.outQuad(saturate((t - 1.98) / 1.45));
    for (let h = 0; h < 2; h++) {
      const rArc = lerp(1.62, 2.48, haloGrow) + h * 0.26;
      const cy = lerp(2.85, 3.25, haloGrow) + h * 0.18;
      const yaw = (h === 0 ? 0.18 : -0.34) + (t - 2.0) * (h === 0 ? 0.22 : -0.18);
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);

      for (let i = 0; i <= segs; i++) {
        const s = i / segs;
        const a = lerp(-0.35 + h * 0.25, Math.PI + 0.42 - h * 0.18, s);
        const lx = Math.cos(a) * rArc * 1.05;
        const ly = cy + Math.sin(a) * rArc * 0.96;
        const lz = Math.sin(s * Math.PI * 2 + t * 2.5 + h) * 0.24;
        rig.pts[i].set(
          (lx * cosY - lz * sinY) * sc,
          Math.max(0.25, ly * sc),
          (lx * sinY + lz * cosY) * sc
        );
      }
      writeRibbonFromPoints(rig, 4 + h, h === 0 ? 0.14 : 0.10, haloEnv);
    }

    rig.posAttr.needsUpdate = true;

    const u = this.ribbonMat.uniforms;
    u.uShotTime.value = t;
    u.uOpacity.value = Math.max(swirlEnv, haloEnv) * cfg.splashOpacity;
    u.uFoamBrightness.value = cfg.foamBrightness;
    u.uColorTealMid.value.copy(colors.teal);
    u.uColorAquaGlow.value.copy(colors.aqua);
    u.uColorFoam.value.copy(colors.foam);
  }

  _updateSplashCrowns(t, cfg, colors) {
    // 3 Nested Central Breaking Splash Crowns
    const specs = [
      // 0: Inner surging turquoise-to-white vortex collar around serpent base
      {
        t0: 1.48, tPeak: 2.02, tEnd: 3.05,
        base0: 0.92, base1: 1.48,
        flare0: 0.55, flare1: 1.50,
        hPeak: 1.68, curl: 0.42, fingers: 8.0, lacy: 0.82, opScale: 0.86
      },
      // 1: Dramatic Main Lacy Breaking Splash Crown curving tall & outward inside the dummy ring (r <= ~4.2 m!)
      {
        t0: 1.62, tPeak: 2.28, tEnd: 3.25,
        base0: 1.20, base1: 1.88,
        flare0: 1.05, flare1: 2.38,
        hPeak: 2.60, curl: 0.68, fingers: 10.0, lacy: 0.96, opScale: 0.90
      },
      // 2: Low Outer Rolling Tidal Wave Lip sweeping across rune rim without covering dummy busts
      {
        t0: 1.88, tPeak: 2.55, tEnd: 3.45,
        base0: 1.90, base1: 4.35,
        flare0: 0.85, flare1: 1.85,
        hPeak: 0.98, curl: 0.92, fingers: 12.0, lacy: 0.98, opScale: 0.72
      }
    ];

    for (let i = 0; i < 3; i++) {
      const sp = specs[i];
      const { mesh, mat } = this._centralCrowns[i];
      if (t <= sp.t0 || t >= sp.tEnd) {
        mesh.visible = false;
        continue;
      }
      mesh.visible = true;
      const prog = saturate((t - sp.t0) / (sp.tEnd - sp.t0));
      const rise = Easing.outCubic(saturate((t - sp.t0) / (sp.tPeak - sp.t0)));
      const fall = 1.0 - smoothstep(sp.tPeak, sp.tEnd, t);
      const hEnv = rise * lerp(0.55, 1.0, fall);
      const op = smoothstep(0.0, 0.14, prog) * (1.0 - smoothstep(0.62, 1.0, prog)) * sp.opScale * cfg.splashOpacity;

      const u = mat.uniforms;
      u.uShotTime.value = t;
      u.uOpacity.value = op;
      u.uBaseRadius.value = lerp(sp.base0, sp.base1, Easing.outQuad(prog));
      u.uFlareRadius.value = lerp(sp.flare0, sp.flare1, Easing.outQuad(prog));
      u.uHeight.value = sp.hPeak * hEnv;
      u.uCurl.value = sp.curl;
      u.uProgress.value = prog;
      u.uFingerCount.value = sp.fingers;
      u.uLacyAmount.value = sp.lacy;
      u.uFoamBrightness.value = cfg.foamBrightness;
      u.uColorOceanDeep.value.copy(colors.deep);
      u.uColorTealMid.value.copy(colors.teal);
      u.uColorAquaGlow.value.copy(colors.aqua);
      u.uColorFoam.value.copy(colors.foam);
    }

    // 3 Local Dummy Impact Splash Crowns erupting outward past each struck dummy (leaving torso/head crisp & visible!)
    const dTau = t - T_WAVE_HIT;
    const dDur = 1.12;
    for (let i = 0; i < this._dummyCrowns.length; i++) {
      const dc = this._dummyCrowns[i];
      if (dTau <= 0.0 || dTau >= dDur) {
        dc.mesh.visible = false;
        continue;
      }
      dc.mesh.visible = true;
      const dXZ = this._getDummyLocalXZ(dc.name);
      // Offset slightly outward along the wave impact vector so splash explodes off the back/sides of the dummy!
      dc.mesh.position.set(dXZ.x * 1.07, 0.01, dXZ.z * 1.07);

      const prog = saturate(dTau / dDur);
      const rise = Easing.outCubic(saturate(dTau / 0.22));
      const hEnv = rise * (1.0 - smoothstep(0.45, 1.0, prog) * 0.45);
      const op = smoothstep(0.0, 0.10, prog) * (1.0 - smoothstep(0.52, 1.0, prog)) * 0.78 * cfg.splashOpacity;

      const u = dc.mat.uniforms;
      u.uShotTime.value = t;
      u.uOpacity.value = op;
      u.uBaseRadius.value = lerp(0.38, 0.76, prog);
      u.uFlareRadius.value = lerp(0.44, 1.24, Easing.outQuad(prog));
      u.uHeight.value = 1.26 * hEnv;
      u.uCurl.value = 0.76;
      u.uProgress.value = prog;
      u.uFingerCount.value = 7.0;
      u.uLacyAmount.value = 0.94;
      u.uFoamBrightness.value = cfg.foamBrightness;
      u.uColorOceanDeep.value.copy(colors.deep);
      u.uColorTealMid.value.copy(colors.teal);
      u.uColorAquaGlow.value.copy(colors.aqua);
      u.uColorFoam.value.copy(colors.foam);
    }
  }

  _updateDummiesStatus(t) {
    const dummies = this.ctx.dummies;
    if (!dummies) return;

    // Subtle cool aqua rim boost as whirlpool builds -> bright drenched aqua rim on tidal slam -> smooth drain
    const vortexRim = smoothstep(0.25, 1.05, t) * (1.0 - smoothstep(4.20, 5.85, t));
    const postWave = t - T_WAVE_HIT;
    const hitBoost = postWave > 0 ? (smoothstep(0.0, 0.10, postWave) * (1.0 - smoothstep(1.85, 3.60, postWave))) : 0.0;
    const rimWeight = clamp(vortexRim * 0.45 + hitBoost * 0.55, 0, 1);

    _curRim.copy(_defaultRim).lerp(_aquaRim, rimWeight);
    dummies.setRim('all', _curRim, lerp(2.15, 2.95, rimWeight));
    dummies.setTint('all', _wetTint, clamp(vortexRim * 0.14 + hitBoost * 0.20, 0, 0.34));

    if (postWave > -0.04) {
      // Glossy wet ocean water coat settling on dummies & dripping briskly off during release!
      const wetRampIn = smoothstep(-0.04, 0.14, postWave);
      const wetDrainOut = 1.0 - smoothstep(2.10, 3.85, postWave);
      const wetAmt = clamp(wetRampIn * wetDrainOut, 0, 1);
      const dripAmt = lerp(0.96, 0.72, smoothstep(0.4, 2.8, postWave));
      const dripSpd = lerp(1.35, 0.88, smoothstep(0.3, 3.2, postWave));

      dummies.setStatus('all', 'coat', wetAmt * 0.92, {
        color: '#9fe8ff',
        metalness: 0.20,
        roughness: 0.08,
        drip: dripAmt,
        dripSpeed: dripSpd
      });

      // Gentle waterlogged stagger sag right after wave slam, recovering cleanly
      const sagAmt = smoothstep(0.10, 0.42, postWave) * (1.0 - smoothstep(1.15, 2.45, postWave));
      dummies.setSag('all', sagAmt * 0.18);
    } else {
      dummies.setStatus('all', 'coat', 0);
      dummies.setSag('all', 0);
    }
  }

  onUpdate(t, dt) {
    const cfg = this.config;
    const colors = {
      abyss: getColor(cfg.colorAbyss),
      deep: getColor(cfg.colorOceanDeep),
      teal: getColor(cfg.colorTealMid),
      aqua: getColor(cfg.colorAquaGlow),
      core: getColor(cfg.colorCoreCyan),
      foam: getColor(cfg.colorFoam),
      mist: getColor(cfg.colorMist)
    };

    /* ---- 1. Core Water Surface, Sea Serpent, Ribbons & Splash Crowns ---- */
    this._updateWaterSurface(t, cfg, colors);
    this._updateSerpent(t, cfg, colors);
    this._updateWaterRibbons(t, cfg, colors);
    this._updateSplashCrowns(t, cfg, colors);

    /* ---- 2. One-Shot Impact Camera Shake, Flash & Dummy Base Water Decals ---- */
    if (t >= 0.45 && t <= 1.65) {
      const rumble = smoothstep(0.45, 1.15, t) * (1.0 - smoothstep(1.45, 1.65, t));
      this.ctx.shake?.rumble?.(rumble * 0.08, dt);
    }

    if (t >= T_PLUNGE && !this._plungeFxDone) {
      this._plungeFxDone = true;
      this.ctx.shake?.add?.(0.34, 1.4, 20);
    }

    if (t >= T_WAVE_HIT && !this._waveHitFxDone) {
      this._waveHitFxDone = true;
      this.ctx.shake?.add?.(0.48, 1.75, 22);
      // Capped restrained aqua flash <= 0.02
      this.ctx.flash?.trigger?.(_flashCol, 0.015, 0.002);

      if (this.ctx.decals?.spawn) {
        const names = ['left', 'right', 'back'];
        for (let i = 0; i < names.length; i++) {
          const dXZ = this._getDummyLocalXZ(names[i]);
          _decalVec.set(this.centre.x + dXZ.x, 0, this.centre.z + dXZ.z);
          const decal = this.ctx.decals.spawn(DecalType.SHOCKWAVE, _decalVec, {
            radius: 1.85,
            life: 0.88,
            colorA: _shockA,
            colorB: _shockB,
            intensity: 0.95,
            width: 0.16,
            growth: 0.42,
            height: 0.028
          });
          if (decal) {
            decal.material.uniforms.uSeed.value = (i * 0.317 + 0.19) % 1.0;
            decal.mesh.rotation.y = (i * 2.094 + 0.42) % (Math.PI * 2);
          }
        }
      }
    }

    /* ---- 3. Analytic GPU Particle Systems (Spray, Mist, Glowing Aqua Orbs) ---- */
    const sprayActive = t >= 0.80 && t <= 5.25;
    this.sprayMesh.visible = sprayActive;
    if (sprayActive) {
      const u = this.sprayMat.uniforms;
      u.uShotTime.value = t;
      u.uSprayGlow.value = cfg.sprayGlow;
      u.uFoamBrightness.value = cfg.foamBrightness;
      u.uColorTealMid.value.copy(colors.teal);
      u.uColorAquaGlow.value.copy(colors.aqua);
      u.uColorFoam.value.copy(colors.foam);
    }

    const mistActive = t >= 1.95 && t <= 5.95;
    this.mistMesh.visible = mistActive;
    if (mistActive) {
      const u = this.mistMat.uniforms;
      u.uShotTime.value = t;
      u.uOpacity.value = cfg.mistOpacity;
      u.uColorMist.value.copy(colors.mist);
      u.uColorAquaGlow.value.copy(colors.aqua);
    }

    const orbsActive = t >= 2.65 && t <= 6.05;
    this.orbMesh.visible = orbsActive;
    if (orbsActive) {
      const u = this.orbMat.uniforms;
      u.uShotTime.value = t;
      u.uOrbGlow.value = cfg.orbGlow;
      u.uColorAquaGlow.value.copy(colors.aqua);
      u.uColorCoreCyan.value.copy(colors.core);
    }

    /* ---- 4. Rune Circle Glow, Restrained Dynamic Aqua Lights & Dummy Status ---- */
    if (this.ctx.runes) {
      // Subtle cool aqua shimmer only during caustic flood; keep gold runes crisp and moody!
      const runeTeal = smoothstep(0.18, 0.80, t) * (1.0 - smoothstep(1.85, 3.10, t));
      this.ctx.runes.setGlow('#1ec8d8', runeTeal * 0.24);
      this.ctx.runes.setTint('#56dce8', runeTeal * 0.16);
    }

    const lScale = cfg.lightIntensity;
    const vortexGlow = smoothstep(0.12, 0.65, t) * (1.0 - smoothstep(3.40, 5.45, t));
    const releaseCalm = lerp(1.0, 0.36, smoothstep(2.90, 4.10, t));
    const peakBoost = smoothstep(1.45, 2.15, t) * (1.0 - smoothstep(2.65, 3.45, t));
    const serpentLift = smoothstep(0.55, 1.35, t) * (1.0 - smoothstep(2.75, 3.55, t));

    // Restrained cool cyan-aqua lighting (moody reflections on wet floor, never blows out release frames!)
    _lightPosA.set(this.centre.x, lerp(0.95, 2.75, serpentLift), this.centre.z);
    _lightColA.copy(colors.aqua);
    this.ctx.lights.set(this.lightCore, _lightPosA, _lightColA, (vortexGlow * 2.2 * releaseCalm + peakBoost * 2.4) * lScale, 15.0, dt);

    _lightPosB.set(this.centre.x, 1.05, this.centre.z);
    _lightColB.copy(colors.teal);
    this.ctx.lights.set(this.lightFloor, _lightPosB, _lightColB, (vortexGlow * 1.1 * releaseCalm + peakBoost * 1.1) * lScale, 11.5, dt);

    this._updateDummiesStatus(t);
  }

  onDestroy() {
    this.ctx.lights?.release?.(this.lightCore);
    this.ctx.lights?.release?.(this.lightFloor);
    this.lightCore = null;
    this.lightFloor = null;
    this.ctx.runes?.reset?.();
    this.ctx.dummies?.resetAll?.();
    this._resetVisualState();
  }

  dispose() {
    this.waterGeo?.dispose();
    this.waterMat?.dispose();
    this.serpentRig?.geo?.dispose();
    this.serpentRig?.crestGeo?.dispose();
    this.serpentMat?.dispose();
    this.serpentDistortMat?.dispose();
    this.serpentCrestMat?.dispose();
    this.headGeo?.dispose();
    this.headMat?.dispose();
    this.headFinsGeo?.dispose();
    this.headFinsMat?.dispose();
    this.ribbonRig?.geo?.dispose();
    this.ribbonMat?.dispose();
    this.crownGeo?.dispose();
    for (let i = 0; i < this._centralCrowns.length; i++) this._centralCrowns[i].mat?.dispose();
    for (let i = 0; i < this._dummyCrowns.length; i++) this._dummyCrowns[i].mat?.dispose();
    this._spray?.geo?.dispose();
    this.sprayMat?.dispose();
    this._mist?.geo?.dispose();
    this.mistMat?.dispose();
    this._orbs?.geo?.dispose();
    this.orbMat?.dispose();
    super.dispose();
  }
}
