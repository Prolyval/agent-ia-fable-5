import {
  Color,
  Group,
  Mesh,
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
  buildAnalyticPetalsGeometry,
  buildBlossomCanopyGeometry,
  buildCenteredUnitQuad,
  buildFloorQuad,
  buildGoldVortexHelixGeometry,
  buildSakuraTreeGeometry,
  buildSlashRibbonsGeometry,
  buildSlashStarburstGeometry,
  buildUpperVortexGeometry,
  buildVolumetricRaysGeometry
} from '../../materials/shots/sakura/SakuraGeometry.js';
import {
  createAnalyticPetalsMaterial,
  createBlossomCanopyMaterial,
  createFloorSakuraMaterial,
  createGoldVortexMaterial,
  createSakuraBarkMaterial,
  createSakuraFlareMaterial,
  createSakuraSparkMaterial,
  createSlashRibbonMaterial,
  createSlashStarburstMaterial,
  createUpperVortexMaterial,
  createVolumetricRaysMaterial
} from '../../materials/shots/sakura/SakuraMaterials.js';

/* -------------------------------------------------------------------------- */
/* Timeline constants               */
/*   0.00s: clean resting arena                                         */
/*   0.15-0.45s: golden root glow + sapling sprouting rapidly       */
/*   0.60-1.20s: full gnarled spirit cherry tree blooms + gold rays */
/*   1.35-1.95s: golden root ring & vortex helices spin up          */
/*   2.10-2.55s: lilac upper wind crown + first pink slash ribbons  */
/*   2.48-3.30s: 2 staggered pink slash waves cleave all 3        */
/*                           dummies (back, left, right) w/ starbursts+petals */
/*   3.15-3.75s: PEAK saturated sakura-pink tree bloom + god-rays   */
/*   3.90-4.35s: ghostly spirit tree silhouette + huge petal dome   */
/*                         + glowing pink petal carpet across floor           */
/*   linger  (4.35-6.20s): tree dissolves into petals, carpet & coat fade     */
/* -------------------------------------------------------------------------- */
const T_SEED_START = 0.04;
const T_TREE_FULL = 0.90;
const T_GOLD_VORTEX_START = 1.05;
const T_GOLD_VORTEX_END = 3.30;
const T_UPPER_VORTEX_START = 1.92;
const T_UPPER_VORTEX_END = 3.45;

// Staggered 2-slash schedule per dummy (Wave 1 strength 0.70 -> Wave 2 strength 1.00)
const T_SLASH1_BACK = 2.48;
const T_SLASH1_LEFT = 2.68;
const T_SLASH1_RIGHT = 2.86;
const T_SLASH2_BACK = 3.00;
const T_SLASH2_RIGHT = 3.15;
const T_SLASH2_LEFT = 3.28;

const T_PEAK_BLOOM = 3.45;
const T_GHOST_START = 3.42;
const T_DISSOLVE_START = 4.18;
const T_DISSOLVE_END = 5.75;
const TOTAL_DURATION = 6.20;

const PETAL_COUNT = 1800; // 480 tornado + 420 peak dome + 720 floor carpet + 180 dummy bursts
const SPARK_COUNT = 420;  // 200 golden pollen + 150 pink slash needles + 70 spirit motes

const DEFAULT_DUMMIES = {
  left: { x: -4.287, z: 2.475 },
  right: { x: 4.287, z: 2.475 },
  back: { x: 0.0, z: -4.95 }
};

/* Pre-allocated scratch math objects (ZERO per-frame heap allocations) */
const _lightPosA = new Vector3();
const _lightPosB = new Vector3();
const _lightColA = new Color();
const _lightColB = new Color();
const _decalPos = new Vector3();
const _shockA = new Color('#ff2a92');
const _shockB = new Color('#ffd4ec');
const _flashCol = new Color('#ff6cb8');
const _defaultRim = new Color('#3fd8ff');
const _pinkRim = new Color('#ff8fc8');
const _curRim = new Color();

/**
 * 08 — Sakura Tempest (`sakura`).
 */
export class SakuraAbility extends ShotAbility {
  constructor(context) {
    super('sakura', context, TOTAL_DURATION);
  }

  createShaders() {
    this.root = new Group();
    this.root.name = 'SakuraTempestRoot';
    this.root.layers.set(LAYER.VFX);
    this.group.add(this.root);

    /* ---- 1. Procedural Gnarled Spirit Cherry Tree (Trunk + Roots + Branches) ---- */
    const treeData = buildSakuraTreeGeometry();
    this._canopyAnchors = treeData.canopyAnchors;
    this.treeGeo = treeData.geo;
    this.treeMat = createSakuraBarkMaterial();
    this.treeMesh = new Mesh(this.treeGeo, this.treeMat);
    this.treeMesh.layers.set(LAYER.VFX);
    this.treeMesh.renderOrder = 6;
    this.treeMesh.frustumCulled = false;
    this.root.add(this.treeMesh);

    /* ---- 2. Instanced Luminous Blossom Canopy (~2,200 3D Clusters, GPU Animated) ---- */
    this.canopyGeo = buildBlossomCanopyGeometry(this._canopyAnchors);
    this.canopyMat = createBlossomCanopyMaterial();
    this.canopyMesh = new Mesh(this.canopyGeo, this.canopyMat);
    this.canopyMesh.layers.set(LAYER.VFX);
    this.canopyMesh.renderOrder = 7;
    this.canopyMesh.frustumCulled = false;
    this.root.add(this.canopyMesh);

    /* ---- 3. Floor Golden Root Glow & Rings + Peak Pink Bloom + Petal Carpet ---- */
    this.floorGeo = buildFloorQuad(16.0);
    this.floorMat = createFloorSakuraMaterial();
    this.floorMesh = new Mesh(this.floorGeo, this.floorMat);
    this.floorMesh.position.set(0, 0.020, 0);
    this.floorMesh.layers.set(LAYER.VFX);
    this.floorMesh.renderOrder = 3;
    this.floorMesh.frustumCulled = false;
    this.root.add(this.floorMesh);

    /* ---- 4. Swirling Lower Golden Wind Vortex Ribbons ---- */
    this.goldVortexGeo = buildGoldVortexHelixGeometry(12, 56);
    this.goldVortexMat = createGoldVortexMaterial();
    this.goldVortexMesh = new Mesh(this.goldVortexGeo, this.goldVortexMat);
    this.goldVortexMesh.layers.set(LAYER.VFX);
    this.goldVortexMesh.renderOrder = 8;
    this.goldVortexMesh.frustumCulled = false;
    this.root.add(this.goldVortexMesh);

    /* ---- 5. Upper Lilac-Lavender Tornado Wind Crown ---- */
    this.upperVortexGeo = buildUpperVortexGeometry(7, 64);
    this.upperVortexMat = createUpperVortexMaterial();
    this.upperVortexMesh = new Mesh(this.upperVortexGeo, this.upperVortexMat);
    this.upperVortexMesh.layers.set(LAYER.VFX);
    this.upperVortexMesh.renderOrder = 8;
    this.upperVortexMesh.frustumCulled = false;
    this.root.add(this.upperVortexMesh);

    /* ---- 6. Sweeping Razor-Sharp Pink Slash-Trail Ribbons (9 3D Blade Arcs) ---- */
    this.slashMat = createSlashRibbonMaterial();
    this.slashGeo = null;
    this.slashMesh = null;

    /* ---- 7. 3D Spiky Pink Slash-Impact Starbursts (one per dummy: back, left, right) ---- */
    this.starburstGeo = buildSlashStarburstGeometry();
    this.starbursts = {};
    for (const name of ['back', 'left', 'right']) {
      const mat = createSlashStarburstMaterial();
      const mesh = new Mesh(this.starburstGeo, mat);
      mesh.layers.set(LAYER.VFX);
      mesh.renderOrder = 14;
      mesh.frustumCulled = false;
      this.root.add(mesh);
      this.starbursts[name] = { mesh, mat };
    }

    /* ---- 8. Volumetric God-Rays (Golden Under-Canopy -> Peak Saturated Pink) ---- */
    this.raysGeo = buildVolumetricRaysGeometry(36);
    this.raysMat = createVolumetricRaysMaterial();
    this.raysMesh = new Mesh(this.raysGeo, this.raysMat);
    this.raysMesh.position.set(0, 1.85, 0);
    this.raysMesh.layers.set(LAYER.VFX);
    this.raysMesh.renderOrder = 5;
    this.raysMesh.frustumCulled = false;
    this.root.add(this.raysMesh);

    /* ---- 9. Saturated Pink Heart Aura & Soft Optical Horizon Flare ---- */
    this.unitQuadGeo = buildCenteredUnitQuad();
    this.heartFlareMat = createSakuraFlareMaterial(false);
    this.heartFlareMesh = new Mesh(this.unitQuadGeo, this.heartFlareMat);
    this.heartFlareMesh.position.set(0, 2.05, 0);
    this.heartFlareMesh.layers.set(LAYER.VFX);
    this.heartFlareMesh.renderOrder = 10;
    this.heartFlareMesh.frustumCulled = false;
    this.root.add(this.heartFlareMesh);

    this.horizonFlareMat = createSakuraFlareMaterial(true);
    this.horizonFlareMesh = new Mesh(this.unitQuadGeo, this.horizonFlareMat);
    this.horizonFlareMesh.position.set(0, 2.10, 0);
    this.horizonFlareMesh.layers.set(LAYER.VFX);
    this.horizonFlareMesh.renderOrder = 11;
    this.horizonFlareMesh.frustumCulled = false;
    this.root.add(this.horizonFlareMesh);

    /* ---- 10. Analytic GPU Instanced 3D Sakura Petals (1,440 Petals) ---- */
    this._petals = buildAnalyticPetalsGeometry(PETAL_COUNT);
    this.petalsMat = createAnalyticPetalsMaterial();
    this.petalsMesh = new Mesh(this._petals.geo, this.petalsMat);
    this.petalsMesh.layers.set(LAYER.VFX);
    this.petalsMesh.renderOrder = 12;
    this.petalsMesh.frustumCulled = false;
    this.root.add(this.petalsMesh);

    /* ---- 11. Analytic GPU Gold Pollen Sparks & Pink Slash Impact Needles (420) ---- */
    this._sparks = buildAnalyticBillboardGeometry(SPARK_COUNT);
    this.sparksMat = createSakuraSparkMaterial();
    this.sparksMesh = new Mesh(this._sparks.geo, this.sparksMat);
    this.sparksMesh.layers.set(LAYER.VFX);
    this.sparksMesh.renderOrder = 13;
    this.sparksMesh.frustumCulled = false;
    this.root.add(this.sparksMesh);

    this.lightBase = null;
    this.lightCanopy = null;
    this._slashEvents = [];
    this._fxFired = new Set();
    this._resetVisualState();
  }

  get instanceCount() {
    let n = 0;
    if (this.canopyMesh?.visible) n += this._canopyAnchors.length;
    if (this.petalsMesh?.visible) n += PETAL_COUNT;
    if (this.sparksMesh?.visible) n += SPARK_COUNT;
    return n;
  }

  _resetVisualState() {
    this.treeMesh.visible = false;
    this.canopyMesh.visible = false;
    this.floorMesh.visible = false;
    this.goldVortexMesh.visible = false;
    this.upperVortexMesh.visible = false;
    if (this.slashMesh) this.slashMesh.visible = false;
    for (const k of Object.keys(this.starbursts)) {
      this.starbursts[k].mesh.visible = false;
    }
    this.raysMesh.visible = false;
    this.heartFlareMesh.visible = false;
    this.horizonFlareMesh.visible = false;
    this.petalsMesh.visible = false;
    this.sparksMesh.visible = false;
  }

  _getDummyLocalXZ(name) {
    const root = this.ctx.dummies?.get?.(name);
    if (!root) return DEFAULT_DUMMIES[name];
    return {
      x: root.position.x - this.centre.x,
      z: root.position.z - this.centre.z
    };
  }

  /** Build the 9 sweeping pink slash-trail ribbon paths aimed accurately through all 3 dummies. */
  _rebuildSlashRibbons(dummiesXZ) {
    if (this.slashMesh) {
      this.root.remove(this.slashMesh);
      this.slashGeo?.dispose();
    }

    const makeDummySlash = (dPos, tHit, tDur, dirSign, ySlope, yBow, halfWidth, intensity, seed) => {
      const angD = Math.atan2(dPos.z, dPos.x);
      const rD = Math.hypot(dPos.x, dPos.z);
      const uHit = 0.56;
      const span = 3.55; // ~203° grand sweeping crescent blade!
      const angStart = angD - dirSign * span * uHit;
      const angEnd = angD + dirSign * span * (1.0 - uHit);
      return {
        angStart,
        angEnd,
        rInner: 2.15,
        rOuter: rD + 0.10, // passes directly through r = 4.95m dummy torso at uHit!
        yHit: 1.56,
        uHit,
        ySlope,
        yBow,
        halfWidth,
        tStart: tHit - uHit * tDur,
        tDur,
        tailLen: 0.64,
        intensity,
        isOuter: true,
        seed
      };
    };

    const specs = [
      // 3 Inner/Mid Canopy Dramatic Diagonal X-Slash Ribbons
      {
        angStart: 2.65, angEnd: -0.85, rInner: 1.75, rOuter: 3.45,
        yHit: 2.05, uHit: 0.50, ySlope: 3.15, yBow: 0.55,
        halfWidth: 0.21, tStart: 1.80, tDur: 0.90, tailLen: 0.66, intensity: 0.94, isOuter: false, seed: 0.11
      },
      {
        angStart: -0.55, angEnd: 2.95, rInner: 1.95, rOuter: 3.75,
        yHit: 1.95, uHit: 0.52, ySlope: -3.25, yBow: 0.48,
        halfWidth: 0.23, tStart: 2.02, tDur: 0.88, tailLen: 0.68, intensity: 1.00, isOuter: false, seed: 0.27
      },
      {
        angStart: 3.45, angEnd: -0.25, rInner: 2.15, rOuter: 4.10,
        yHit: 2.15, uHit: 0.48, ySlope: 2.95, yBow: -0.42,
        halfWidth: 0.24, tStart: 2.24, tDur: 0.86, tailLen: 0.66, intensity: 1.04, isOuter: false, seed: 0.41
      },
      // Wave 1 Outer Dummy-Cleaving Ribbons (strength 0.70 — bold diagonal sweeping X-arcs!)
      makeDummySlash(dummiesXZ.back,  T_SLASH1_BACK,  0.74,  1, -3.05,  0.62, 0.23, 1.02, 0.53),
      makeDummySlash(dummiesXZ.left,  T_SLASH1_LEFT,  0.76, -1, -3.25,  0.58, 0.26, 1.08, 0.62),
      makeDummySlash(dummiesXZ.right, T_SLASH1_RIGHT, 0.74,  1,  3.15, -0.55, 0.25, 1.08, 0.71),
      // Wave 2 Outer Dummy-Cleaving Ribbons (strength 1.00 — dramatic opposite-diagonal cleaves!)
      makeDummySlash(dummiesXZ.back,  T_SLASH2_BACK,  0.70, -1,  3.15,  0.65, 0.26, 1.12, 0.79),
      makeDummySlash(dummiesXZ.right, T_SLASH2_RIGHT, 0.72, -1, -3.35,  0.60, 0.28, 1.15, 0.88),
      makeDummySlash(dummiesXZ.left,  T_SLASH2_LEFT,  0.72,  1,  3.35, -0.58, 0.28, 1.15, 0.96)
    ];

    this.slashGeo = buildSlashRibbonsGeometry(specs, 60);
    this.slashMesh = new Mesh(this.slashGeo, this.slashMat);
    this.slashMesh.layers.set(LAYER.VFX);
    this.slashMesh.renderOrder = 11;
    this.slashMesh.frustumCulled = false;
    this.root.add(this.slashMesh);
  }

  /** Populate all deterministic GPU buffers (1,440 petals + 420 sparks) using rng. */
  _initDeterministicData(dummiesXZ) {
    const anchors = this._canopyAnchors;
    const anchorCount = anchors.length;

    /* ---- 1. 1,640 Instanced 3D Sakura Petals across 4 Analytic Modes ---- */
    {
      const { geo, startPos, velData, params, extra } = this._petals;
      const tSc = this.config.treeScale;
      let pi = 0;

      // Group A (0..479): 480 Spiralling Tornado Tear-Off Petals
      for (let i = 0; i < 480; i++, pi++) {
        const i3 = pi * 3;
        const i4 = pi * 4;
        const a = anchors[Math.floor(rng.random() * anchorCount)];

        startPos[i3 + 0] = a.x * tSc;
        startPos[i3 + 1] = a.y * tSc;
        startPos[i3 + 2] = a.z * tSc;

        velData[i3 + 0] = 0.0;
        velData[i3 + 1] = 0.35 + rng.random() * 0.95; // updraft rise amplitude
        velData[i3 + 2] = 0.0;

        params[i4 + 0] = 1.80 + Math.pow(rng.random(), 0.85) * 1.45; // tStart
        params[i4 + 1] = 2.65 + rng.random() * 1.65;                 // life
        params[i4 + 2] = 0.11 + rng.random() * 0.12;                 // crisp readable petal size
        params[i4 + 3] = rng.random();                               // seed

        extra[i4 + 0] = 0.0;                                         // mode 0: vortex tear-off
        extra[i4 + 1] = (1.65 + rng.random() * 1.85) * (rng.random() < 0.12 ? -1 : 1); // swirl omega
        extra[i4 + 2] = 1.45 + rng.random() * 2.55;                  // radial expansion
        extra[i4 + 3] = rng.random();                                // color variation
      }

      // Group B (480..899): 420 Peak Bloom Luminous Petal Dome & Falling Shower
      for (let i = 0; i < 420; i++, pi++) {
        const i3 = pi * 3;
        const i4 = pi * 4;
        const a = anchors[Math.floor(rng.random() * anchorCount)];
        const ax = a.x * tSc;
        const ay = a.y * tSc;
        const az = a.z * tSc;

        // Start around crown & burst outward in full 360° dome!
        const outLen = Math.max(0.001, Math.hypot(ax, ay - 1.65, az));
        const dx = ax / outLen;
        const dy = (ay - 1.65) / outLen;
        const dz = az / outLen;
        const burstSpd = 1.35 + Math.pow(rng.random(), 0.72) * 3.15;

        startPos[i3 + 0] = ax * (0.88 + rng.random() * 0.25);
        startPos[i3 + 1] = Math.max(1.05, ay + (rng.random() - 0.35) * 0.45);
        startPos[i3 + 2] = az * (0.88 + rng.random() * 0.25);

        velData[i3 + 0] = dx * burstSpd + (rng.random() - 0.5) * 0.95;
        velData[i3 + 1] = dy * burstSpd * 0.78 + 0.48 + rng.random() * 1.05;
        velData[i3 + 2] = dz * burstSpd + (rng.random() - 0.5) * 0.95;

        params[i4 + 0] = 3.20 + rng.random() * 0.68; // tStart
        params[i4 + 1] = 2.15 + rng.random() * 0.95; // lasts cleanly & linger!
        params[i4 + 2] = 0.13 + Math.pow(rng.random(), 1.1) * 0.15; // crisp bright glowing sakura petals!
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 1.0;                         // mode 1: peak dome shower
        extra[i4 + 1] = 0.88 + rng.random() * 0.65;  // air drag
        extra[i4 + 2] = (0.28 + rng.random() * 0.45) * (rng.random() < 0.2 ? -1 : 1); // gentle swirl
        extra[i4 + 3] = 0.35 + rng.random() * 0.65;  // luminous pale pink tips
      }

      // Group C (900..1619): 720 Glowing Floor Petal Carpet settling densely across the rune circle
      for (let i = 0; i < 720; i++, pi++) {
        const i3 = pi * 3;
        const i4 = pi * 4;
        const ang = (i / 720) * Math.PI * 2 * 11.0 + rng.random() * 0.45;
        // Lush dense luminous carpet inside rune circle (0.25..4.8m) with graceful strays out to 6.3m!
        const r = 0.25 + Math.pow(rng.random(), 0.82) * 5.95;
        const xEnd = Math.cos(ang) * r;
        const zEnd = Math.sin(ang) * r;

        startPos[i3 + 0] = xEnd * 0.80;
        startPos[i3 + 1] = 0.35 + rng.random() * 1.55;
        startPos[i3 + 2] = zEnd * 0.80;

        velData[i3 + 0] = xEnd * 0.20;
        velData[i3 + 1] = 0.0;
        velData[i3 + 2] = zEnd * 0.20;

        params[i4 + 0] = 3.16 + rng.random() * 0.76;
        params[i4 + 1] = 2.35 + rng.random() * 0.85; // lingers glowing across floor to 6.1s
        params[i4 + 2] = 0.11 + rng.random() * 0.13; // crisp floor petals
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 2.0;                         // mode 2: floor petal carpet
        extra[i4 + 1] = 0.32 + rng.random() * 0.48;  // drop duration to settle flat
        extra[i4 + 2] = 0.0;
        extra[i4 + 3] = 0.45 + rng.random() * 0.55;
      }

      // Group D (1260..1439): 180 Dummy Slash-Impact Petal Bursts (60 per dummy: 25 Wave 1 + 35 Wave 2)
      const slashPetalSpecs = [
        { pos: dummiesXZ.back,  t0: T_SLASH1_BACK,  count: 25, spdMul: 0.90 },
        { pos: dummiesXZ.left,  t0: T_SLASH1_LEFT,  count: 25, spdMul: 0.90 },
        { pos: dummiesXZ.right, t0: T_SLASH1_RIGHT, count: 25, spdMul: 0.90 },
        { pos: dummiesXZ.back,  t0: T_SLASH2_BACK,  count: 35, spdMul: 1.18 },
        { pos: dummiesXZ.right, t0: T_SLASH2_RIGHT, count: 35, spdMul: 1.18 },
        { pos: dummiesXZ.left,  t0: T_SLASH2_LEFT,  count: 35, spdMul: 1.18 }
      ];
      for (const sp of slashPetalSpecs) {
        const outAng = Math.atan2(sp.pos.z, sp.pos.x);
        for (let k = 0; k < sp.count; k++, pi++) {
          const i3 = pi * 3;
          const i4 = pi * 4;
          const ang = outAng + (rng.random() - 0.5) * 3.1;
          const spd = (1.8 + rng.random() * 3.4) * sp.spdMul;

          startPos[i3 + 0] = sp.pos.x + (rng.random() - 0.5) * 0.45;
          startPos[i3 + 1] = 1.25 + rng.random() * 0.78;
          startPos[i3 + 2] = sp.pos.z + (rng.random() - 0.5) * 0.45;

          velData[i3 + 0] = Math.cos(ang) * spd;
          velData[i3 + 1] = 0.95 + rng.random() * 2.15;
          velData[i3 + 2] = Math.sin(ang) * spd;

          params[i4 + 0] = sp.t0 + rng.random() * 0.08;
          params[i4 + 1] = 1.25 + rng.random() * 0.85;
          params[i4 + 2] = 0.14 + rng.random() * 0.12;
          params[i4 + 3] = rng.random();

          extra[i4 + 0] = 3.0;                         // mode 3: dummy impact petal burst
          extra[i4 + 1] = 1.35 + rng.random() * 0.65;  // drag
          extra[i4 + 2] = 0.0;
          extra[i4 + 3] = 0.45 + rng.random() * 0.55;
        }
      }

      geo.attributes.aStartPos.needsUpdate = true;
      geo.attributes.aVelData.needsUpdate = true;
      geo.attributes.aParams.needsUpdate = true;
      geo.attributes.aExtra.needsUpdate = true;
    }

    /* ---- 2. 420 Analytic GPU Gold Pollen Sparks & Pink Slash Impact Needles ---- */
    {
      const { geo, start, vel, params, extra } = this._sparks;
      let si = 0;

      // Group A1 (0..89): 90 Root Bed Golden Pollen Sparkles
      for (let i = 0; i < 90; i++, si++) {
        const i3 = si * 3;
        const i4 = si * 4;
        const ang = rng.random() * Math.PI * 2;
        const r = 0.18 + Math.pow(rng.random(), 0.72) * 1.48;

        start[i3 + 0] = Math.cos(ang) * r;
        start[i3 + 1] = 0.06 + rng.random() * 0.28;
        start[i3 + 2] = Math.sin(ang) * r;

        vel[i3 + 0] = 0.18 + rng.random() * 0.35; // gentle outward expansion
        vel[i3 + 1] = 0.08 + rng.random() * 0.36; // gentle rise
        vel[i3 + 2] = 0.0;

        params[i4 + 0] = 0.08 + rng.random() * 0.75; // tStart
        params[i4 + 1] = 1.45 + rng.random() * 1.15; // life
        params[i4 + 2] = 0.11 + rng.random() * 0.11; // crisp golden sparkle dot
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 0.0;                         // mode 0: gold pollen
        extra[i4 + 1] = 0.45 + rng.random() * 1.15;  // swirl omega
        extra[i4 + 2] = 0.0;
        extra[i4 + 3] = 0.95 + rng.random() * 0.45;
      }

      // Group A2 (90..159): 70 Rising Golden Vortex Pollen Streamers
      for (let i = 0; i < 70; i++, si++) {
        const i3 = si * 3;
        const i4 = si * 4;
        const ang = rng.random() * Math.PI * 2;
        const r = 1.45 + rng.random() * 1.25;

        start[i3 + 0] = Math.cos(ang) * r;
        start[i3 + 1] = 0.18 + rng.random() * 1.15;
        start[i3 + 2] = Math.sin(ang) * r;

        vel[i3 + 0] = 0.22 + rng.random() * 0.45;
        vel[i3 + 1] = 0.75 + rng.random() * 1.05;
        vel[i3 + 2] = 0.0;

        params[i4 + 0] = 1.25 + rng.random() * 1.35;
        params[i4 + 1] = 1.15 + rng.random() * 0.95;
        params[i4 + 2] = 0.09 + rng.random() * 0.09;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 0.0;
        extra[i4 + 1] = 1.85 + rng.random() * 1.45;  // brisk tornado swirl
        extra[i4 + 2] = 0.0;
        extra[i4 + 3] = 1.05 + rng.random() * 0.45;
      }

      // Group A3 (160..199): 40 Shimmering Golden Flank Fireflies
      for (let i = 0; i < 40; i++, si++) {
        const i3 = si * 3;
        const i4 = si * 4;
        const side = i % 2 === 0 ? -1 : 1;
        start[i3 + 0] = side * (1.85 + rng.random() * 1.25);
        start[i3 + 1] = 2.05 + rng.random() * 1.15;
        start[i3 + 2] = (rng.random() - 0.5) * 1.85;

        vel[i3 + 0] = 0.05;
        vel[i3 + 1] = 0.12 + rng.random() * 0.20;
        vel[i3 + 2] = 0.0;

        params[i4 + 0] = 3.65 + rng.random() * 0.55;
        params[i4 + 1] = 1.45 + rng.random() * 0.85;
        params[i4 + 2] = 0.08 + rng.random() * 0.08;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 0.0;
        extra[i4 + 1] = 0.25 + rng.random() * 0.35;
        extra[i4 + 2] = 0.0;
        extra[i4 + 3] = 0.92 + rng.random() * 0.38;
      }

      // Group B (200..349): 150 Velocity-Stretched Pink Slash Impact Spark Needles (50 per dummy!)
      const dummyNeedleSpecs = [
        { pos: dummiesXZ.back,  t0: T_SLASH1_BACK,  count: 20, spd: 1.0 },
        { pos: dummiesXZ.left,  t0: T_SLASH1_LEFT,  count: 20, spd: 1.0 },
        { pos: dummiesXZ.right, t0: T_SLASH1_RIGHT, count: 20, spd: 1.0 },
        { pos: dummiesXZ.back,  t0: T_SLASH2_BACK,  count: 30, spd: 1.35 },
        { pos: dummiesXZ.right, t0: T_SLASH2_RIGHT, count: 30, spd: 1.35 },
        { pos: dummiesXZ.left,  t0: T_SLASH2_LEFT,  count: 30, spd: 1.35 }
      ];
      for (const dn of dummyNeedleSpecs) {
        const outAng = Math.atan2(dn.pos.z, dn.pos.x);
        for (let k = 0; k < dn.count; k++, si++) {
          const i3 = si * 3;
          const i4 = si * 4;
          const ang = outAng + (rng.random() - 0.5) * 2.6;
          const elev = -0.35 + rng.random() * 1.15;
          const ce = Math.cos(elev);
          const vMag = (3.4 + rng.random() * 5.2) * dn.spd;

          start[i3 + 0] = dn.pos.x + (rng.random() - 0.5) * 0.35;
          start[i3 + 1] = 1.35 + rng.random() * 0.65;
          start[i3 + 2] = dn.pos.z + (rng.random() - 0.5) * 0.35;

          vel[i3 + 0] = Math.cos(ang) * ce * vMag;
          vel[i3 + 1] = Math.sin(elev) * vMag + 0.85;
          vel[i3 + 2] = Math.sin(ang) * ce * vMag;

          params[i4 + 0] = dn.t0 + rng.random() * 0.06;
          params[i4 + 1] = 0.48 + rng.random() * 0.46;
          params[i4 + 2] = 0.085 + rng.random() * 0.065;
          params[i4 + 3] = rng.random();

          extra[i4 + 0] = 1.0;                        // mode 1: pink slash impact needle!
          extra[i4 + 1] = 1.25 + rng.random() * 0.65; // air drag
          extra[i4 + 2] = 3.2 + rng.random() * 2.2;   // sleek needle stretch
          extra[i4 + 3] = 1.20 + rng.random() * 0.40;
        }
      }

      // Group C (350..419): 70 Lingering Soft Spirit Motes
      for (let i = 0; i < 70; i++, si++) {
        const i3 = si * 3;
        const i4 = si * 4;
        const ang = rng.random() * Math.PI * 2;
        const r = 0.6 + Math.pow(rng.random(), 0.72) * 5.4;

        start[i3 + 0] = Math.cos(ang) * r;
        start[i3 + 1] = 0.35 + rng.random() * 3.85;
        start[i3 + 2] = Math.sin(ang) * r;

        vel[i3 + 0] = Math.cos(ang) * (0.12 + rng.random() * 0.35);
        vel[i3 + 1] = 0.18 + rng.random() * 0.42;
        vel[i3 + 2] = Math.sin(ang) * (0.12 + rng.random() * 0.35);

        params[i4 + 0] = 3.45 + rng.random() * 1.15;
        params[i4 + 1] = 1.65 + rng.random() * 1.10;
        params[i4 + 2] = 0.075 + rng.random() * 0.085;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 2.0; // mode 2: soft pink/gold spirit motes
        extra[i4 + 1] = 0.0;
        extra[i4 + 2] = 0.0;
        extra[i4 + 3] = 0.85 + rng.random() * 0.35;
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

    this.lightBase = this.ctx.lights.acquire();
    this.lightCanopy = this.ctx.lights.acquire();

    const dummiesXZ = {
      back: this._getDummyLocalXZ('back'),
      left: this._getDummyLocalXZ('left'),
      right: this._getDummyLocalXZ('right')
    };
    this._dummiesXZ = dummiesXZ;

    // Position the 3 spiky pink slash-impact starbursts directly on each dummy's torso!
    for (const name of ['back', 'left', 'right']) {
      const p = dummiesXZ[name];
      this.starbursts[name].mesh.position.set(p.x, 1.56, p.z);
    }

    this._rebuildSlashRibbons(dummiesXZ);
    this._initDeterministicData(dummiesXZ);
    this._resetVisualState();
    this._fxFired.clear();

    // Schedule 2 staggered pink slash impacts on EACH dummy (strength ~0.7 then ~1.0, pink flash!)
    this._slashEvents = [
      { id: 'b1', name: 'back',  time: T_SLASH1_BACK,  strength: 0.70, twist:  0.28, flash: '#ff8fc8', flashInt: 1.55, wave: 1 },
      { id: 'l1', name: 'left',  time: T_SLASH1_LEFT,  strength: 0.72, twist: -0.32, flash: '#ff8fc8', flashInt: 1.60, wave: 1 },
      { id: 'r1', name: 'right', time: T_SLASH1_RIGHT, strength: 0.72, twist:  0.32, flash: '#ff8fc8', flashInt: 1.60, wave: 1 },
      { id: 'b2', name: 'back',  time: T_SLASH2_BACK,  strength: 0.98, twist: -0.38, flash: '#ff5cb8', flashInt: 1.95, wave: 2 },
      { id: 'r2', name: 'right', time: T_SLASH2_RIGHT, strength: 1.02, twist: -0.42, flash: '#ff5cb8', flashInt: 2.05, wave: 2 },
      { id: 'l2', name: 'left',  time: T_SLASH2_LEFT,  strength: 1.02, twist:  0.42, flash: '#ff5cb8', flashInt: 2.05, wave: 2 }
    ];

    const dummies = this.ctx.dummies;
    if (dummies?.hit) {
      for (const ev of this._slashEvents) {
        const dp = dummiesXZ[ev.name];
        const dist = Math.max(0.001, Math.hypot(dp.x, dp.z));
        const outX = dp.x / dist;
        const outZ = dp.z / dist;
        const tanX = -outZ;
        const tanZ = outX;
        const tanSign = ev.wave === 1 ? 1 : -1;

        dummies.hit(ev.name, {
          time: ev.time,
          strength: ev.strength,
          dir: {
            x: outX * 0.78 + tanX * tanSign * 0.62,
            z: outZ * 0.78 + tanZ * tanSign * 0.62
          },
          stiffness: ev.wave === 1 ? 105 : 88,
          damping: 0.27,
          twist: ev.twist,
          flashColor: ev.flash,
          flashIntensity: ev.flashInt
        });
      }
    }
  }

  _updateDummiesStatus(t) {
    const dummies = this.ctx.dummies;
    if (!dummies) return;

    const perDummyHits = {
      back:  [T_SLASH1_BACK, T_SLASH2_BACK],
      left:  [T_SLASH1_LEFT, T_SLASH2_LEFT],
      right: [T_SLASH1_RIGHT, T_SLASH2_RIGHT]
    };

    const lingerFadeOut = 1.0 - smoothstep(4.55, 5.95, t);
    const stormBoost = smoothstep(3.25, 3.85, t) * lingerFadeOut;

    for (const name of ['back', 'left', 'right']) {
      const [t1, t2] = perDummyHits[name];
      const hit1Ramp = smoothstep(t1 - 0.04, t1 + 0.14, t);
      const hit2Ramp = smoothstep(t2 - 0.04, t2 + 0.14, t);
      const hitFlashPulse =
        Math.exp(-Math.max(0, t - t1) * 7.5) * (t >= t1 ? 0.55 : 0) +
        Math.exp(-Math.max(0, t - t2) * 6.5) * (t >= t2 ? 0.85 : 0);

      // 'coat' with pink petal colour (#ff8fc8) & low drip building up as petals stick!
      const coatAmt = saturate((hit1Ramp * 0.26 + hit2Ramp * 0.34 + stormBoost * 0.36) * lingerFadeOut);
      dummies.setStatus?.(name, 'coat', coatAmt, {
        color: '#ff8fc8',
        metalness: 0.0,
        roughness: 0.74,
        drip: 0.12,
        dripSpeed: 0.06
      });

      // Soft sakura pink tint on struck dummies during peak & petal storm
      const tintAmt = saturate((hit1Ramp * 0.10 + hit2Ramp * 0.14 + stormBoost * 0.14) * lingerFadeOut);
      dummies.setTint?.(name, '#ff98cc', tintAmt);

      // Smooth transition from default cyan rim -> vibrant sakura pink rim -> back to cyan in linger
      const rimMix = saturate((hit1Ramp * 0.45 + hit2Ramp * 0.55 + stormBoost * 0.35) * lingerFadeOut);
      _curRim.copy(_defaultRim).lerp(_pinkRim, rimMix);
      const rimInt = lerp(2.15, 2.55, rimMix) + hitFlashPulse * 0.85;
      dummies.setRim?.(name, '#' + _curRim.getHexString(), rimInt);
    }
  }

  onUpdate(t, dt) {
    const cfg = this.config;
    const expScale = settings.global.explosionIntensity;
    const endFade = 1.0 - smoothstep(5.45, TOTAL_DURATION, t);

    const colGold = getColor(cfg.colorGold);
    const colGoldHot = getColor(cfg.colorGoldHot);
    const colLilac = getColor(cfg.colorLilac);
    const colPetalDeep = getColor(cfg.colorPetalDeep);
    const colPetalMid = getColor(cfg.colorPetalMid);
    const colPetalLight = getColor(cfg.colorPetalLight);
    const colSlashMag = getColor(cfg.colorSlashMagenta);
    const colSlashCore = getColor(cfg.colorSlashCore);

    /* ---- 0. One-Shot Impact Effects (Decals, Shake, Capped ScreenFlash) ---- */
    for (const ev of this._slashEvents) {
      if (t >= ev.time && !this._fxFired.has(ev.id)) {
        this._fxFired.add(ev.id);
        const dp = this._dummiesXZ[ev.name];
        _decalPos.set(this.centre.x + dp.x, 0, this.centre.z + dp.z);
        this.ctx.decals?.spawn?.(DecalType.SHOCKWAVE, _decalPos, {
          radius: ev.wave === 1 ? 1.25 : 1.65,
          life: 0.40,
          colorA: _shockA,
          colorB: _shockB,
          intensity: ev.wave === 1 ? 0.54 : 0.68,
          width: 0.09,
          growth: 0.34,
          height: 0.025
        });
        this.ctx.shake?.add?.((ev.wave === 1 ? 0.045 : 0.072) * expScale, 4.4, 24);
      }
    }

    if (t >= T_PEAK_BLOOM - 0.18 && !this._fxFired.has('peak')) {
      this._fxFired.add('peak');
      this.ctx.shake?.add?.(0.068 * expScale, 3.6, 20);
      // Strictly capped ScreenFlash <= 0.015
      this.ctx.flash?.trigger?.(_flashCol, 0.014 * expScale, 0.24);
    }

    /* ---- 1. Spirit Cherry Tree Trunk & Blossom Canopy ---- */
    const treeActive = t >= T_SEED_START && t <= T_DISSOLVE_END + 0.08;
    const growU = saturate((t - T_SEED_START) / (T_TREE_FULL - T_SEED_START));
    // Compact sapling (~0.44 scale), surging into full majestic sakura crown by 0.90s!
    const scaleCurve = Easing.inOutQuad(growU) * 0.68 + growU * 0.32;
    const treeScale = lerp(0.16, 1.0, scaleCurve) * cfg.treeScale;
    const branchGrow = lerp(0.14, 1.0, Easing.outQuad(saturate((t - T_SEED_START) / 0.96)));

    const windAmt = smoothstep(1.35, 2.25, t) * (1.0 - smoothstep(3.65, 4.55, t));
    const goldUnder = smoothstep(0.18, 0.72, t) * (1.0 - smoothstep(2.95, 3.45, t));
    const peakBloom = smoothstep(2.95, T_PEAK_BLOOM, t) * (1.0 - smoothstep(3.72, 4.30, t));
    const ghostAmt = smoothstep(T_GHOST_START, 4.12, t);
    // Subtle outer canopy thinning begins, full spirit dissolve runs smoothly in linger (4.35–5.75s)!
    const canopyDissolve = smoothstep(4.02, 4.42, t) * 0.18 + smoothstep(4.38, T_DISSOLVE_END, t) * 0.82;
    const barkDissolve = smoothstep(T_DISSOLVE_START + 0.18, T_DISSOLVE_END, t);
    const treeOpacity = smoothstep(T_SEED_START, T_SEED_START + 0.09, t)
      * (1.0 - smoothstep(T_DISSOLVE_END - 0.32, T_DISSOLVE_END + 0.04, t));

    this.treeMesh.visible = treeActive && treeOpacity > 0.005;
    if (this.treeMesh.visible) {
      // Keep depthWrite on for crisp solid dark bark; switch off once mostly transparent ghost dissolving!
      this.treeMat.depthWrite = ghostAmt < 0.72 && barkDissolve < 0.10;
      const tu = this.treeMat.uniforms;
      tu.uShotTime.value = t;
      tu.uGrow.value = branchGrow;
      tu.uTreeScale.value = treeScale;
      tu.uWind.value = windAmt;
      tu.uGoldUnderlight.value = goldUnder;
      tu.uPeakPink.value = peakBloom;
      tu.uGhost.value = ghostAmt;
      tu.uDissolve.value = barkDissolve;
      tu.uOpacity.value = treeOpacity * settings.global.opacity;
      tu.uColorBarkDark.value.copy(getColor(cfg.colorBarkDark));
      tu.uColorBarkWarm.value.copy(getColor(cfg.colorBarkWarm));
      tu.uColorGold.value.copy(colGold);
      tu.uColorPink.value.copy(colPetalMid);
      tu.uColorGhost.value.copy(getColor(cfg.colorGhost));
    }

    this.canopyMesh.visible = treeActive && treeOpacity > 0.005 && canopyDissolve < 0.99;
    if (this.canopyMesh.visible) {
      const cu = this.canopyMat.uniforms;
      cu.uShotTime.value = t;
      cu.uGrow.value = branchGrow;
      cu.uTreeScale.value = treeScale;
      cu.uWind.value = windAmt;
      cu.uPeakBloom.value = peakBloom;
      cu.uGhost.value = ghostAmt;
      cu.uDissolve.value = canopyDissolve;
      cu.uOpacity.value = cfg.canopyOpacity * treeOpacity * settings.global.opacity;
      cu.uColorDeep.value.copy(colPetalDeep);
      cu.uColorMid.value.copy(colPetalMid);
      cu.uColorLight.value.copy(colPetalLight);
    }

    /* ---- 2. Floor Golden Root Glow & Rings + Peak Pink Bloom + Petal Carpet ---- */
    const goldFloorEnv = smoothstep(T_SEED_START, 0.24, t) * (1.0 - smoothstep(2.75, 3.30, t));
    const goldRadius = lerp(0.55, 1.72, Easing.outCubic(saturate((t - 0.10) / 1.55)));
    const pinkFloorEnv = smoothstep(2.25, T_PEAK_BLOOM, t) * (1.0 - smoothstep(3.72, 4.75, t));
    const carpetEnv = smoothstep(3.30, 4.05, t) * (1.0 - smoothstep(5.25, TOTAL_DURATION, t));

    this.floorMesh.visible = (goldFloorEnv > 0.004 || pinkFloorEnv > 0.004 || carpetEnv > 0.004);
    if (this.floorMesh.visible) {
      const fu = this.floorMat.uniforms;
      fu.uShotTime.value = t;
      fu.uGoldIntensity.value = goldFloorEnv * (0.64 + smoothstep(1.15, 2.05, t) * 0.28) * cfg.floorGlow;
      fu.uGoldRadius.value = goldRadius;
      fu.uPinkBloom.value = pinkFloorEnv * 0.62 * cfg.floorGlow;
      fu.uCarpetIntensity.value = carpetEnv * 0.56 * cfg.floorGlow;
      fu.uColorGold.value.copy(colGold);
      fu.uColorGoldHot.value.copy(colGoldHot);
      fu.uColorPinkDeep.value.copy(colPetalDeep);
      fu.uColorPinkMid.value.copy(colPetalMid);
      fu.uColorPinkLight.value.copy(colPetalLight);
    }

    /* ---- 3. Swirling Lower Golden Wind Vortex Ribbons ---- */
    const goldVortexEnv = smoothstep(T_GOLD_VORTEX_START, 1.55, t)
      * (1.0 - smoothstep(2.75, T_GOLD_VORTEX_END - 0.15, t));
    this.goldVortexMesh.visible = goldVortexEnv > 0.004;
    if (this.goldVortexMesh.visible) {
      const gu = this.goldVortexMat.uniforms;
      gu.uShotTime.value = t;
      gu.uRise.value = Easing.outCubic(saturate((t - T_GOLD_VORTEX_START) / 1.15));
      gu.uOpacity.value = goldVortexEnv * 0.66;
      gu.uGlow.value = cfg.goldVortexGlow;
      gu.uColorGold.value.copy(colGold);
      gu.uColorGoldHot.value.copy(colGoldHot);
    }

    /* ---- 4. Upper Lilac-Lavender Tornado Wind Crown ---- */
    const upperEnv = smoothstep(T_UPPER_VORTEX_START, 2.38, t)
      * (1.0 - smoothstep(3.05, T_UPPER_VORTEX_END, t));
    this.upperVortexMesh.visible = upperEnv > 0.004;
    if (this.upperVortexMesh.visible) {
      const uu = this.upperVortexMat.uniforms;
      uu.uShotTime.value = t;
      uu.uExpand.value = Easing.outQuad(saturate((t - T_UPPER_VORTEX_START) / 0.95));
      uu.uOpacity.value = upperEnv * 0.86;
      uu.uGlow.value = cfg.upperVortexGlow;
      uu.uColorLilac.value.copy(colLilac);
      uu.uColorPink.value.copy(colPetalMid);
    }

    /* ---- 5. Sweeping Pink Slash-Trail Ribbons ---- */
    const slashActive = t >= 1.78 && t <= 3.92;
    if (this.slashMesh) {
      this.slashMesh.visible = slashActive;
      if (slashActive) {
        const su = this.slashMat.uniforms;
        su.uShotTime.value = t;
        su.uGlow.value = cfg.slashGlow;
        su.uColorMagenta.value.copy(colSlashMag);
        su.uColorPink.value.copy(colPetalMid);
        su.uColorCore.value.copy(colSlashCore);
      }
    }

    /* ---- 6. Dummy 3D Spiky Pink Slash-Impact Starbursts ---- */
    const dummyHitPairs = {
      back:  [T_SLASH1_BACK, T_SLASH2_BACK],
      left:  [T_SLASH1_LEFT, T_SLASH2_LEFT],
      right: [T_SLASH1_RIGHT, T_SLASH2_RIGHT]
    };
    for (const name of ['back', 'left', 'right']) {
      const [t1, t2] = dummyHitPairs[name];
      let inten = 0;
      let sc = 0.65;
      let rotZ = 0;
      const a1 = t - t1;
      if (a1 >= -0.02 && a1 <= 0.26) {
        const u1 = saturate((a1 + 0.02) / 0.28);
        const env1 = smoothstep(0.0, 0.14, u1) * (1.0 - smoothstep(0.24, 1.0, u1));
        inten = Math.max(inten, env1 * 0.98);
        sc = lerp(0.55, 0.94, Easing.outCubic(u1));
        rotZ = 0.25 + u1 * 0.32;
      }
      const a2 = t - t2;
      if (a2 >= -0.02 && a2 <= 0.30) {
        const u2 = saturate((a2 + 0.02) / 0.32);
        const env2 = smoothstep(0.0, 0.12, u2) * (1.0 - smoothstep(0.22, 1.0, u2));
        if (env2 * 1.36 > inten) {
          inten = env2 * 1.36;
          sc = lerp(0.68, 1.22, Easing.outCubic(u2));
          rotZ = -0.35 - u2 * 0.38;
        }
      }

      const sb = this.starbursts[name];
      sb.mesh.visible = inten > 0.008;
      if (sb.mesh.visible) {
        sb.mesh.scale.setScalar(sc);
        sb.mesh.rotation.set(0.18, t * 1.2, rotZ);
        sb.mat.uniforms.uIntensity.value = inten * cfg.slashGlow;
        sb.mat.uniforms.uColorMagenta.value.copy(colSlashMag);
        sb.mat.uniforms.uColorCore.value.copy(colSlashCore);
      }
    }

    /* ---- 7. Volumetric Rays (Warm Gold Early -> Dramatic Saturated Pink Peak) & Flares ---- */
    const goldRayEnv = smoothstep(0.65, 1.15, t) * (1.0 - smoothstep(2.15, 2.75, t));
    const pinkRayEnv = smoothstep(2.90, T_PEAK_BLOOM, t) * (1.0 - smoothstep(3.72, 4.22, t));
    const totalRay = Math.max(goldRayEnv * 0.28, pinkRayEnv * 1.15);
    this.raysMesh.visible = totalRay > 0.006;
    if (this.raysMesh.visible) {
      const pinkBlend = smoothstep(2.65, 3.12, t);
      const ru = this.raysMat.uniforms;
      ru.uShotTime.value = t;
      ru.uScale.value = lerp(0.46, 0.94, pinkBlend);
      ru.uIntensity.value = totalRay * cfg.rayGlow;
      ru.uColorCore.value.copy(colGoldHot).lerp(colPetalLight, pinkBlend);
      ru.uColorOuter.value.copy(colGold).lerp(colSlashMag, pinkBlend);
      this.raysMesh.position.y = lerp(0.95, 1.55, pinkBlend);
    }

    // Compact saturated pink heart glow & soft horizontal flare at peak (NEVER washes frame!)
    const heartEnv = smoothstep(2.96, T_PEAK_BLOOM, t) * (1.0 - smoothstep(3.68, 4.35, t));
    this.heartFlareMesh.visible = heartEnv > 0.006;
    if (this.heartFlareMesh.visible) {
      if (this.ctx.camera) this.heartFlareMesh.quaternion.copy(this.ctx.camera.quaternion);
      this.heartFlareMesh.position.set(0, 1.58, 0);
      const hSc = lerp(2.0, 3.4, Easing.outCubic(saturate((t - 2.96) / 0.52)));
      this.heartFlareMesh.scale.set(hSc, hSc, 1);
      this.heartFlareMat.uniforms.uIntensity.value = heartEnv * 0.58 * cfg.rayGlow;
      this.heartFlareMat.uniforms.uColorMid.value.copy(colPetalMid);
      this.heartFlareMat.uniforms.uColorCore.value.copy(colPetalLight);
    }

    const horizEnv = smoothstep(3.22, 3.55, t) * (1.0 - smoothstep(3.72, 4.08, t));
    this.horizonFlareMesh.visible = horizEnv > 0.006;
    if (this.horizonFlareMesh.visible) {
      if (this.ctx.camera) this.horizonFlareMesh.quaternion.copy(this.ctx.camera.quaternion);
      this.horizonFlareMesh.position.set(0, 1.68, 0);
      this.horizonFlareMesh.scale.set(13.5, 1.05, 1);
      this.horizonFlareMat.uniforms.uIntensity.value = horizEnv * 0.40 * cfg.rayGlow;
      this.horizonFlareMat.uniforms.uColorMid.value.copy(colSlashMag);
      this.horizonFlareMat.uniforms.uColorCore.value.copy(colPetalLight);
    }

    /* ---- 8. Analytic GPU Instanced 3D Sakura Petals (1,640 Petals) ---- */
    const petalsActive = t >= 1.78 && endFade > 0.005;
    this.petalsMesh.visible = petalsActive;
    if (petalsActive) {
      const pu = this.petalsMat.uniforms;
      pu.uShotTime.value = t;
      pu.uSizeScale.value = settings.global.particleSize;
      pu.uGlobalOpacity.value = endFade * settings.global.opacity;
      pu.uGlow.value = cfg.petalGlow;
      pu.uColorDeep.value.copy(colPetalDeep);
      pu.uColorMid.value.copy(colPetalMid);
      pu.uColorLight.value.copy(colPetalLight);
    }

    /* ---- 9. Analytic GPU Gold Pollen Sparks & Pink Impact Spark Needles ---- */
    const sparksActive = t >= 0.06 && endFade > 0.005;
    this.sparksMesh.visible = sparksActive;
    if (sparksActive) {
      const sku = this.sparksMat.uniforms;
      sku.uShotTime.value = t;
      sku.uSizeScale.value = settings.global.particleSize;
      sku.uGlow.value = cfg.sparkGlow * endFade;
      sku.uColorGold.value.copy(colGold);
      sku.uColorGoldHot.value.copy(colGoldHot);
      sku.uColorPink.value.copy(colSlashMag);
      sku.uColorPinkCore.value.copy(colSlashCore);
    }

    /* ---- 10. Arena Rune Circle Glow (Keep Warm Gold Readable Through Pink Petals!) ---- */
    if (this.ctx.runes) {
      const goldRune = smoothstep(0.08, 0.45, t) * (1.0 - smoothstep(4.65, 5.85, t));
      const pinkWarmth = smoothstep(2.95, 3.55, t) * (1.0 - smoothstep(4.55, 5.75, t));
      if (goldRune > 0.01) {
        this.ctx.runes.setGlow(cfg.colorGold, goldRune * lerp(0.55, 0.48, pinkWarmth));
        this.ctx.runes.setTint(pinkWarmth > 0.35 ? '#ffd4b8' : cfg.colorGoldHot, goldRune * 0.25);
      } else {
        this.ctx.runes.setGlow(cfg.colorGold, 0.0);
      }
    }

    /* ---- 11. Pooled Dynamic Lights (Gold Root Glow -> Saturated Pink Spirit Light) ---- */
    const lScale = cfg.lightIntensity * endFade;
    if (this.lightBase) {
      const pinkShift = smoothstep(2.55, 3.25, t);
      const baseInt = (goldFloorEnv * 2.2 + pinkFloorEnv * 3.4 + carpetEnv * 1.45) * lScale;
      _lightPosA.set(this.centre.x, 0.85, this.centre.z);
      _lightColA.copy(colGold).lerp(colPetalMid, pinkShift);
      this.ctx.lights.set(this.lightBase, _lightPosA, _lightColA, baseInt, 14.0, dt);
    }
    if (this.lightCanopy) {
      const canopyInt = (smoothstep(0.35, 1.05, t) * (1.0 - smoothstep(4.45, 5.65, t)) * 1.85
        + peakBloom * 2.85) * lScale;
      _lightPosB.set(this.centre.x, 2.65, this.centre.z);
      _lightColB.copy(colPetalMid);
      this.ctx.lights.set(this.lightCanopy, _lightPosB, _lightColB, canopyInt, 16.0, dt);
    }

    /* ---- 12. Training Dummies Status ('coat' + Pink Rim + Tint) ---- */
    this._updateDummiesStatus(t);
  }

  onDestroy() {
    this.ctx.lights?.release?.(this.lightBase);
    this.ctx.lights?.release?.(this.lightCanopy);
    this.lightBase = null;
    this.lightCanopy = null;
    this.ctx.runes?.reset?.();
    this.ctx.dummies?.resetAll?.();
    this._resetVisualState();
  }

  dispose() {
    this.treeGeo?.dispose();
    this.treeMat?.dispose();
    this.canopyGeo?.dispose();
    this.canopyMat?.dispose();
    this.floorGeo?.dispose();
    this.floorMat?.dispose();
    this.goldVortexGeo?.dispose();
    this.goldVortexMat?.dispose();
    this.upperVortexGeo?.dispose();
    this.upperVortexMat?.dispose();
    this.slashGeo?.dispose();
    this.slashMat?.dispose();
    this.starburstGeo?.dispose();
    for (const k of Object.keys(this.starbursts)) {
      this.starbursts[k].mat?.dispose();
    }
    this.raysGeo?.dispose();
    this.raysMat?.dispose();
    this.unitQuadGeo?.dispose();
    this.heartFlareMat?.dispose();
    this.horizonFlareMat?.dispose();
    this._petals?.geo?.dispose();
    this.petalsMat?.dispose();
    this._sparks?.geo?.dispose();
    this.sparksMat?.dispose();
    super.dispose();
  }
}
