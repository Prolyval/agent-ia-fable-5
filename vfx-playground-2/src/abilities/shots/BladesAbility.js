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
import { DEFAULT_SETTINGS, settings } from '../../config/settings.js';
import { Easing, clamp, lerp, saturate, smoothstep } from '../../utils/math.js';
import { getColor, retintColor, retintParams } from '../../utils/color.js';
import { rng } from '../../utils/rng.js';
import {
  buildAnalyticBillboardGeometry,
  buildFloorQuad,
  buildGiantSwordGeometry,
  buildHaloRibbonsGeometry,
  buildImpactStarGeometry,
  buildLightDomeGeometry,
  buildRadialSlashSpikesGeometry,
  buildSpectralSwordGeometry,
  buildVerticalSpeedLinesGeometry,
  buildVolleyStreakGeometry
} from '../../materials/shots/blades/BladesGeometry.js';
import {
  createAnimeParticlesMaterial,
  createGiantSwordMaterial,
  createHaloRibbonsMaterial,
  createHexagramSigilMaterial,
  createImpactFloorRingMaterial,
  createImpactStarMaterial,
  createLightDomeMaterial,
  createLockOnReticleMaterial,
  createRadialSlashSpikesMaterial,
  createScallopedShockwaveMaterial,
  createSpectralSwordMaterial,
  createVerticalSpeedLinesMaterial,
  createVolleyStreakMaterial
} from '../../materials/shots/blades/BladesMaterials.js';

/* -------------------------------------------------------------------------- */
/* Timeline constants               */
/*   0.00s: resting arena                                               */
/*   0.15-0.30s: golden hexagram star sigil flash; concentric       */
/*                         tiered rings of spectral anime swords materialize  */
/*   0.45-1.20s: rotating halo forms; swirling cyan halo ring       */
/*                         ribbons wrap crown; 3 cyan lock-on reticles lock   */
/*                         under left/right/back dummies; rising gold flecks  */
/*   1.35-1.80s: halo accelerates spin & fans/tilts outward aiming  */
/*                         toward dummies and arena perimeter                 */
/*   1.95-2.55s: PEAK VOLLEYS rain down with crisp white-cyan       */
/*                         streak trails, 8-point anime star impact flashes   */
/*                         on floor & ON dummy torsos, graphic floor rings,   */
/*                         shard sprays; ~30 swords stay embedded around rim  */
/*   2.70-2.85s: GIANT ornate hero sword plunges dead-centre        */
/*                         flanked by crisp vertical anime speed-lines        */
/*   3.00-3.75s: FINALE impact burst: radial slash spikes, cel      */
/*                         hemisphere dome of light, 12-lobe scalloped floor  */
/*                         shockwave crossing dummies (r=4.95m) at t=3.12s!   */
/*   3.90-6.20s: RELEASE shatter burst; giant & embedded swords    */
/*                          crack & dissolve into glittering cyan-gold        */
/*                          light petals and sparks drifting upward & fading  */
/* -------------------------------------------------------------------------- */
const T_SIGIL_START = 0.06;
const T_HALO_START = 0.08;
const T_RIBBON_START = 0.32;
const T_LOCKON_START = 0.48;
const T_TILT_START = 1.22;
const T_VOLLEY_START = 1.92;

const T_GIANT_DROP = 2.50;
const T_GIANT_IMPACT = 2.86;
const T_GIANT_SHOCK_HIT = 3.12; // exact timestamp scalloped wave hits r = 4.95 m!
const T_SHATTER_START = 3.84;
const T_LINGER_FADE = 4.85;
const TOTAL_DURATION = 6.20;

const SWORD_COUNT = 39;   // 3 neat concentric rings: 14 outer hero + 15 mid dummy-volley + 10 inner barrage
const STAR_COUNT = 34;    // impact 8-point anime star bursts (floor + ON dummy torsos!)
const RING_COUNT = 26;    // graphic cyan floor rings at sword impact points
const SPEEDLINE_COUNT = 14;
const PARTICLE_COUNT = 560; // summon flecks + halo motes + impact shards + release light petals & gold sparks

const DEFAULT_DUMMIES = {
  left: { x: -4.287, z: 2.475 },
  right: { x: 4.287, z: 2.475 },
  back: { x: 0.0, z: -4.95 }
};

const DUMMY_VOLLEY_HITS = {
  left: [
    { t: 2.04, strength: 0.72, y: 1.50, twist:  0.24 },
    { t: 2.24, strength: 0.64, y: 1.18, twist: -0.20 },
    { t: 2.44, strength: 0.85, y: 1.64, twist:  0.30 }
  ],
  right: [
    { t: 2.10, strength: 0.76, y: 1.48, twist: -0.26 },
    { t: 2.30, strength: 0.66, y: 1.22, twist:  0.22 },
    { t: 2.50, strength: 0.88, y: 1.60, twist: -0.32 }
  ],
  back: [
    { t: 2.14, strength: 0.74, y: 1.54, twist:  0.22 },
    { t: 2.34, strength: 0.65, y: 1.20, twist: -0.24 },
    { t: 2.52, strength: 0.84, y: 1.62, twist:  0.28 }
  ]
};

/* Pre-allocated scratch math objects (ZERO per-frame heap allocations!) */
const _mat4 = new Matrix4();
const _zeroMat = new Matrix4().makeScale(0, 0, 0);
const _pos = new Vector3();
const _pos2 = new Vector3();
const _dir = new Vector3();
const _negDir = new Vector3();
const _scale = new Vector3();
const _quat = new Quaternion();
const _quatTilt = new Quaternion();
const _quatYaw = new Quaternion();
const _euler = new Euler();
const _up = new Vector3(0, 1, 0);
const _decalPos = new Vector3();
const _lightPosA = new Vector3();
const _lightPosB = new Vector3();
const _lightColA = new Color();
const _lightColB = new Color();
const DEFAULT_BLADES = DEFAULT_SETTINGS.blades;

const _defaultRim = new Color('#3fd8ff');
const _cyanRimBase = new Color('#4ef2ff');
const _flashRimBase = new Color('#e8ffff');
const _shockABase = new Color('#24d8ff');
const _shockBBase = new Color('#e8ffff');
const _hitVolleyBase = new Color('#48e8ff');
const _hitGiantBase = new Color('#58ecff');
const _crackBase = new Color('#46ecff');
const _electricBase = new Color('#2ad8ff');
const _tintBase = new Color('#2edcff');

const _cyanRim = new Color();
const _flashRim = new Color();
const _curRim = new Color();
const _shockA = new Color();
const _shockB = new Color();
const _hitVolleyCol = new Color();
const _hitGiantCol = new Color();
const _crackCol = new Color();
const _electricCol = new Color();
const _tintCol = new Color();
const _retintBladeMid = new Vector3(0, 1, 1);
const _retintEdgeWhite = new Vector3(0, 1, 1);

/**
 * Analytic cumulative halo spin angle (radians) — gentle majestic rotation that accelerates into the volley.
 */
function evalHaloSpin(t) {
  const dt = Math.max(0, t - T_HALO_START);
  const accel = Math.max(0, t - 1.05);
  return dt * 0.38 + accel * accel * 0.56;
}

/**
 * Leading outer radius (metres) of the 12-lobe scalloped anime floor shockwave.
 * Starts at r = 1.45 m at T_GIANT_IMPACT (2.86 s) and crosses EXACTLY r = 4.950 m
 * at T_GIANT_SHOCK_HIT = 3.12 s, sweeping cleanly out to r ~ 9.2 m!
 */
function evalGiantWaveRadius(t) {
  const tau = t - T_GIANT_IMPACT;
  if (tau <= 0) return 0;
  return 1.45 + 3.50 * Math.pow(tau / 0.26, 0.52);
}

/**
 * 05 — Thousand Blades (`blades`).
 */
export class BladesAbility extends ShotAbility {
  constructor(context) {
    super('blades', context, TOTAL_DURATION);
  }

  createShaders() {
    this.root = new Group();
    this.root.name = 'ThousandBladesRoot';
    this.root.layers.set(LAYER.VFX);
    this.group.add(this.root);

    /* ---- 1. Golden 6-Point Hexagram / Star Sigil Flash in Rune Circle ---- */
    this.sigilGeo = buildFloorQuad(5.8);
    this.sigilMat = createHexagramSigilMaterial();
    this.sigilMesh = new Mesh(this.sigilGeo, this.sigilMat);
    this.sigilMesh.position.set(0, 0.022, 0);
    this.sigilMesh.layers.set(LAYER.VFX);
    this.sigilMesh.renderOrder = 4;
    this.sigilMesh.frustumCulled = false;
    this.root.add(this.sigilMesh);

    /* ---- 2. Three Cyan Lock-On Target Marks directly under Dummies ---- */
    this.lockonGeo = buildFloorQuad(3.35);
    this.lockonMeshes = [];
    this.lockonMats = [];
    for (let i = 0; i < 3; i++) {
      const mat = createLockOnReticleMaterial();
      const mesh = new Mesh(this.lockonGeo, mat);
      mesh.position.set(0, 0.026 + i * 0.0005, 0);
      mesh.layers.set(LAYER.VFX);
      mesh.renderOrder = 5;
      mesh.frustumCulled = false;
      this.root.add(mesh);
      this.lockonMeshes.push(mesh);
      this.lockonMats.push(mat);
    }

    /* ---- 3. Concentric Tiered Halo of 84 Instanced Spectral Anime Swords ---- */
    this.swordGeo = buildSpectralSwordGeometry();
    this._swordData = new Float32Array(SWORD_COUNT * 4);
    this._swordDataAttr = new InstancedBufferAttribute(this._swordData, 4);
    this._swordDataAttr.setUsage(DynamicDrawUsage);
    this.swordGeo.setAttribute('aSwordData', this._swordDataAttr);

    this.swordMat = createSpectralSwordMaterial();
    this.swordMesh = new InstancedMesh(this.swordGeo, this.swordMat, SWORD_COUNT);
    this.swordMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.swordMesh.layers.set(LAYER.VFX);
    this.swordMesh.renderOrder = 8;
    this.swordMesh.frustumCulled = false;
    this.root.add(this.swordMesh);

    this._swords = Array.from({ length: SWORD_COUNT }, () => ({
      role: 0,          // 0=Ring 1 outer hero, 1=Ring 2 dummy body hit, 2=Ring 2 dummy base embed, 3=Ring 3 inner barrage
      ringIdx: 0,       // 0=outer, 1=middle, 2=inner
      dummyIdx: -1,
      tAppear: 0.1,
      haloAng0: 0,
      haloR: 3.55,
      haloY0: 2.65,
      haloY1: 2.88,
      scale: 1.12,
      embedScale: 0.92,
      coneTilt: 0.36,   // clean outward radial tilt angle (radians)
      tLaunch: 2.0,
      tHit: 2.35,
      targetX: 0,
      targetY: -0.34,
      targetZ: 0,
      staysEmbedded: false,
      tShatter: 4.5,
      shatterDur: 0.7,
      seed: 0
    }));

    /* ---- 4. Swirling Cyan Halo Ring Ribbons ---- */
    this.haloRibbonGeo = buildHaloRibbonsGeometry(72);
    this.haloRibbonMat = createHaloRibbonsMaterial();
    this.haloRibbonMesh = new Mesh(this.haloRibbonGeo, this.haloRibbonMat);
    this.haloRibbonMesh.position.set(0, 3.6, 0);
    this.haloRibbonMesh.layers.set(LAYER.VFX);
    this.haloRibbonMesh.renderOrder = 10;
    this.haloRibbonMesh.frustumCulled = false;
    this.root.add(this.haloRibbonMesh);

    /* ---- 5. Instanced Volley Motion Streak Trails behind Diving Blades ---- */
    this.streakGeo = buildVolleyStreakGeometry();
    this._streakData = new Float32Array(SWORD_COUNT * 4);
    this._streakDataAttr = new InstancedBufferAttribute(this._streakData, 4);
    this._streakDataAttr.setUsage(DynamicDrawUsage);
    this.streakGeo.setAttribute('aStreakData', this._streakDataAttr);

    this.streakMat = createVolleyStreakMaterial();
    this.streakMesh = new InstancedMesh(this.streakGeo, this.streakMat, SWORD_COUNT);
    this.streakMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.streakMesh.layers.set(LAYER.VFX);
    this.streakMesh.renderOrder = 11;
    this.streakMesh.frustumCulled = false;
    this.root.add(this.streakMesh);

    /* ---- 6. Instanced Anime 8-Point Impact Star Flashes ---- */
    this.starGeo = buildImpactStarGeometry();
    this._starData = new Float32Array(STAR_COUNT * 4);
    this._starDataAttr = new InstancedBufferAttribute(this._starData, 4);
    this._starDataAttr.setUsage(DynamicDrawUsage);
    this.starGeo.setAttribute('aStarData', this._starDataAttr);

    this.starMat = createImpactStarMaterial();
    this.starMesh = new InstancedMesh(this.starGeo, this.starMat, STAR_COUNT);
    this.starMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.starMesh.layers.set(LAYER.VFX);
    this.starMesh.renderOrder = 14;
    this.starMesh.frustumCulled = false;
    this.root.add(this.starMesh);

    this._stars = Array.from({ length: STAR_COUNT }, () => ({
      x: 0, y: 0.4, z: 0,
      tHit: 2.2,
      dur: 0.34,
      scale: 1.0,
      rotY: 0,
      rotZ: 0,
      glow: 1.15,
      seed: 0
    }));

    /* ---- 7. Instanced Graphic Cyan Floor Impact Rings ---- */
    this.impactRingGeo = buildFloorQuad(2.4);
    this._ringData = new Float32Array(RING_COUNT * 4);
    this._ringDataAttr = new InstancedBufferAttribute(this._ringData, 4);
    this._ringDataAttr.setUsage(DynamicDrawUsage);
    this.impactRingGeo.setAttribute('aRingData', this._ringDataAttr);

    this.impactRingMat = createImpactFloorRingMaterial();
    this.impactRingMesh = new InstancedMesh(this.impactRingGeo, this.impactRingMat, RING_COUNT);
    this.impactRingMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.impactRingMesh.layers.set(LAYER.VFX);
    this.impactRingMesh.renderOrder = 6;
    this.impactRingMesh.frustumCulled = false;
    this.root.add(this.impactRingMesh);

    this._rings = Array.from({ length: RING_COUNT }, () => ({
      x: 0, z: 0,
      tHit: 2.2,
      dur: 0.52,
      scale: 1.0,
      seed: 0
    }));

    /* ---- 8. GIANT Hero Ornate Sword & Vertical Anime Speed-Lines ---- */
    this.giantSwordGeo = buildGiantSwordGeometry();
    this.giantSwordMat = createGiantSwordMaterial();
    this.giantSwordMesh = new Mesh(this.giantSwordGeo, this.giantSwordMat);
    this.giantSwordMesh.layers.set(LAYER.VFX);
    this.giantSwordMesh.renderOrder = 9;
    this.giantSwordMesh.frustumCulled = false;
    this.root.add(this.giantSwordMesh);

    this._speedLines = buildVerticalSpeedLinesGeometry(SPEEDLINE_COUNT);
    this.speedLinesMat = createVerticalSpeedLinesMaterial();
    this.speedLinesMesh = new Mesh(this._speedLines.geo, this.speedLinesMat);
    this.speedLinesMesh.layers.set(LAYER.VFX);
    this.speedLinesMesh.renderOrder = 12;
    this.speedLinesMesh.frustumCulled = false;
    this.root.add(this.speedLinesMesh);

    /* ---- 9. Finale Cel-Shaded Light Dome & Radial Slash Spikes ---- */
    this.domeGeo = buildLightDomeGeometry(44, 20);
    this.domeMat = createLightDomeMaterial();
    this.domeMesh = new Mesh(this.domeGeo, this.domeMat);
    this.domeMesh.position.set(0, 0.02, 0);
    this.domeMesh.layers.set(LAYER.VFX);
    this.domeMesh.renderOrder = 13;
    this.domeMesh.frustumCulled = false;
    this.root.add(this.domeMesh);

    this.spikesGeo = buildRadialSlashSpikesGeometry(28);
    this.spikesMat = createRadialSlashSpikesMaterial();
    this.spikesMesh = new Mesh(this.spikesGeo, this.spikesMat);
    this.spikesMesh.position.set(0, 0.02, 0);
    this.spikesMesh.layers.set(LAYER.VFX);
    this.spikesMesh.renderOrder = 12;
    this.spikesMesh.frustumCulled = false;
    this.root.add(this.spikesMesh);

    /* ---- 10. Scalloped Anime Floor Shockwave & Radial Floor Slash Beams ---- */
    this.scallopGeo = buildFloorQuad(21.0); // half-size 10.5 m -> plenty of room past r = 9.0 m!
    this.scallopMat = createScallopedShockwaveMaterial();
    this.scallopMat.uniforms.uQuadHalf.value = 10.5;
    this.scallopMesh = new Mesh(this.scallopGeo, this.scallopMat);
    this.scallopMesh.position.set(0, 0.030, 0);
    this.scallopMesh.layers.set(LAYER.VFX);
    this.scallopMesh.renderOrder = 5;
    this.scallopMesh.frustumCulled = false;
    this.root.add(this.scallopMesh);

    /* ---- 11. Analytic GPU Anime Particles (Flecks, Halo Motes, Shards, Release Petals) ---- */
    this._particles = buildAnalyticBillboardGeometry(PARTICLE_COUNT);
    this.particlesMat = createAnimeParticlesMaterial();
    this.particlesMesh = new Mesh(this._particles.geo, this.particlesMat);
    this.particlesMesh.layers.set(LAYER.VFX);
    this.particlesMesh.renderOrder = 15;
    this.particlesMesh.frustumCulled = false;
    this.root.add(this.particlesMesh);

    this.lightMain = null;
    this.lightAccent = null;
    this._activeDecals = [];
    this._resetVisualState();
  }

  get instanceCount() {
    let n = 0;
    if (this.swordMesh?.visible) n += SWORD_COUNT;
    if (this.streakMesh?.visible) n += SWORD_COUNT;
    if (this.starMesh?.visible) n += STAR_COUNT;
    if (this.impactRingMesh?.visible) n += RING_COUNT;
    if (this.speedLinesMesh?.visible) n += SPEEDLINE_COUNT;
    if (this.particlesMesh?.visible) n += PARTICLE_COUNT;
    return n;
  }

  _resetVisualState() {
    this.sigilMesh.visible = false;
    for (let i = 0; i < 3; i++) this.lockonMeshes[i].visible = false;
    this.swordMesh.visible = false;
    this.haloRibbonMesh.visible = false;
    this.streakMesh.visible = false;
    this.starMesh.visible = false;
    this.impactRingMesh.visible = false;
    this.giantSwordMesh.visible = false;
    this.speedLinesMesh.visible = false;
    this.domeMesh.visible = false;
    this.spikesMesh.visible = false;
    this.scallopMesh.visible = false;
    this.particlesMesh.visible = false;

    for (let i = 0; i < SWORD_COUNT; i++) {
      this.swordMesh.setMatrixAt(i, _zeroMat);
      this.streakMesh.setMatrixAt(i, _zeroMat);
    }
    this.swordMesh.instanceMatrix.needsUpdate = true;
    this.streakMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < STAR_COUNT; i++) this.starMesh.setMatrixAt(i, _zeroMat);
    this.starMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < RING_COUNT; i++) this.impactRingMesh.setMatrixAt(i, _zeroMat);
    this.impactRingMesh.instanceMatrix.needsUpdate = true;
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
    this._dummyPos = [dLeft, dRight, dBack];
    this._dummyNames = ['left', 'right', 'back'];

    // Anchor the 3 cyan lock-on reticles directly under left, right, back dummies
    for (let i = 0; i < 3; i++) {
      this.lockonMeshes[i].position.set(this._dummyPos[i].x, 0.026 + i * 0.0005, this._dummyPos[i].z);
    }

    /* ---- 1. Configure 39 Uniform Spectral Broadswords in 3 Neat Concentric Rings ---- */
    let si = 0;

    // RING 1 (0..13): 14 Large Hero Broadswords — Outer Concentric Ring (R = 3.55 m, wide dark sky gaps, UNIFORM!)
    // Tips float high ABOVE all 3 dummies (~29-30% down), golden cross-guards & grips clearly framed at top!
    for (let k = 0; k < 14; k++, si++) {
      const s = this._swords[si];
      const ang = (k / 14) * Math.PI * 2 + 0.11;
      s.role = 0;
      s.ringIdx = 0;
      s.dummyIdx = -1;
      s.tAppear = T_HALO_START + (k % 5) * 0.015;
      s.haloAng0 = ang;
      s.haloR = 3.55;
      s.haloY0 = 2.84;
      s.haloY1 = 2.98;
      s.scale = 0.98;       // big heroic broadswords (~1/3 frame height), tips cleanly above back dummy head!
      s.embedScale = 0.96;
      s.coneTilt = 0.44;    // bold ~25° outward radial fan pointing toward dummies & rim
      s.tLaunch = 1.94 + (k % 5) * 0.046;
      s.tHit = s.tLaunch + 0.32;

      // Embed cleanly along exact radial launch angle around rune perimeter (r = 4.0..5.25 m)!
      const landAng = ang + evalHaloSpin(s.tLaunch);
      const landR = (k % 3 === 0) ? 5.20 : (4.15 + (k % 2) * 0.45);
      s.targetX = Math.cos(landAng) * landR;
      s.targetY = -0.34;
      s.targetZ = Math.sin(landAng) * landR;
      s.staysEmbedded = true;
      s.tShatter = 4.35 + (k / 14) * 0.72;
      s.shatterDur = 0.62;
      s.seed = (k + 0.5) / 14;
    }

    // RING 2 (14..28): 15 Uniform Broadswords — Middle Concentric Ring (R = 2.45 m, EVEN spacing every 24°!)
    // All launch from a tight synchronized window (1.96..2.02s) right over their nearest dummy -> ZERO sideways crossings!
    const ring2Slots = [];
    const midLaunchBase = 1.98;
    const midSpinRef = evalHaloSpin(midLaunchBase);
    for (let k = 0; k < 15; k++) {
      const ang = (k / 15) * Math.PI * 2 + 0.22;
      ring2Slots.push({ k, ang, launchAng: ang + midSpinRef });
    }
    const dummyCounts = [0, 0, 0];
    const dummyAngles = this._dummyPos.map(dp => Math.atan2(dp.z, dp.x));
    const slotAssign = ring2Slots.map(slot => {
      const dists = dummyAngles.map((da, idx) => {
        const diff = Math.atan2(Math.sin(slot.launchAng - da), Math.cos(slot.launchAng - da));
        return { idx, dist: Math.abs(diff) };
      }).sort((a, b) => a.dist - b.dist);
      return { slot, dists };
    }).sort((a, b) => a.dists[0].dist - b.dists[0].dist);

    const assignedRing2 = new Array(15);
    for (const item of slotAssign) {
      let chosen = item.dists[0].idx;
      if (dummyCounts[chosen] >= 5) {
        chosen = item.dists[1].idx;
        if (dummyCounts[chosen] >= 5) chosen = item.dists[2].idx;
      }
      const orderInDummy = dummyCounts[chosen]++;
      assignedRing2[item.slot.k] = { dIdx: chosen, order: orderInDummy };
    }

    this._embeddedDummySwordIndices = [];
    for (let k = 0; k < 15; k++, si++) {
      const s = this._swords[si];
      const ang = ring2Slots[k].ang;
      const { dIdx, order } = assignedRing2[k];
      const dp = this._dummyPos[dIdx];
      const dName = this._dummyNames[dIdx];
      const hits = DUMMY_VOLLEY_HITS[dName];
      const dAng = dummyAngles[dIdx];
      const isBodyHit = order < 3;

      s.role = isBodyHit ? 1 : 2;
      s.ringIdx = 1;
      s.dummyIdx = dIdx;
      s.tAppear = T_HALO_START + 0.03 + (k % 5) * 0.015;
      s.haloAng0 = ang;
      s.haloR = 2.45;
      s.haloY0 = 2.86;
      s.haloY1 = 2.98;
      s.scale = 0.86;       // slightly stepped smaller inner crown so both tiers of gold hilts read crisply!
      s.embedScale = 0.92;
      s.coneTilt = 0.34;

      if (isBodyHit) {
        const hitSpec = hits[order];
        // Launch right while directly above this dummy (1.94..2.02s) with staggered dive arrival = exact hit time!
        s.tLaunch = 1.93 + order * 0.045;
        s.tHit = Math.max(hitSpec.t, s.tLaunch + 0.16);
        s.targetX = dp.x + (order - 1) * 0.14;
        s.targetY = hitSpec.y;
        s.targetZ = dp.z + ((order % 2) - 0.5) * 0.18;
        s.staysEmbedded = false;
        s.tShatter = s.tHit + 0.02;
        s.shatterDur = 0.14;
      } else {
        // 2 swords embedded cleanly in the floor flanking each dummy on the SAME angular side as launch!
        const launchDiff = Math.atan2(Math.sin(ring2Slots[k].launchAng - dAng), Math.cos(ring2Slots[k].launchAng - dAng));
        const sideSign = launchDiff >= 0 ? 1 : -1;
        const localAng = dAng + sideSign * 1.15;
        const offR = 0.92;
        s.tLaunch = 1.96 + dIdx * 0.02 + (order - 3) * 0.04;
        s.tHit = s.tLaunch + 0.34;
        s.targetX = dp.x + Math.cos(localAng) * offR;
        s.targetY = -0.34;
        s.targetZ = dp.z + Math.sin(localAng) * offR;
        s.staysEmbedded = true;
        s.tShatter = 4.40 + dIdx * 0.14 + (order - 3) * 0.16;
        s.shatterDur = 0.58;
        this._embeddedDummySwordIndices.push(si);
      }
      s.seed = (k + 0.5) / 15;
    }

    // RING 3 (29..38): 10 Uniform Broadswords — Inner Concentric Ring (R = 1.42 m, EVEN spacing every 36°!)
    for (let k = 0; k < 10; k++, si++) {
      const s = this._swords[si];
      const ang = (k / 10) * Math.PI * 2 + 0.18;
      s.role = 3;
      s.ringIdx = 2;
      s.dummyIdx = -1;
      s.tAppear = T_HALO_START + 0.05 + (k % 5) * 0.015;
      s.haloAng0 = ang;
      s.haloR = 1.42;
      s.haloY0 = 2.92;
      s.haloY1 = 3.04;
      s.scale = 0.76;
      s.embedScale = 0.86;
      s.coneTilt = 0.22;
      s.tLaunch = 1.95 + (k % 5) * 0.045;
      s.tHit = s.tLaunch + 0.30;

      const landAng = ang + evalHaloSpin(s.tLaunch);
      const landR = 1.85 + (k % 2) * 0.75;
      s.targetX = Math.cos(landAng) * landR;
      s.targetY = -0.30;
      s.targetZ = Math.sin(landAng) * landR;
      s.staysEmbedded = false;
      s.tShatter = Math.min(s.tHit + 0.10, 2.54);
      s.shatterDur = 0.14;
      s.seed = (k + 0.5) / 10;
    }

    /* ---- 2. Configure 34 Anime 8-Point Impact Star Flashes ---- */
    let sti = 0;
    for (let dIdx = 0; dIdx < 3; dIdx++) {
      const dp = this._dummyPos[dIdx];
      const hits = DUMMY_VOLLEY_HITS[this._dummyNames[dIdx]];
      for (let k = 0; k < 3; k++, sti++) {
        const h = hits[k];
        const st = this._stars[sti];
        st.x = dp.x + (rng.random() - 0.5) * 0.32;
        st.y = h.y + (rng.random() - 0.5) * 0.18;
        st.z = dp.z + (rng.random() - 0.5) * 0.32;
        st.tHit = h.t;
        st.dur = 0.22; // snappy anime flash! finishes cleanly!
        st.scale = 0.68 + rng.random() * 0.24;
        st.rotY = rng.random() * Math.PI * 2;
        st.rotZ = (rng.random() - 0.5) * 0.40;
        st.glow = 1.05;
        st.seed = rng.random();
      }
    }
    for (let k = 0; k < STAR_COUNT - 9; k++, sti++) {
      const sw = this._swords[(k * 2) % SWORD_COUNT];
      const st = this._stars[sti];
      st.x = sw.targetX;
      st.y = Math.max(0.24, sw.targetY + 0.56);
      st.z = sw.targetZ;
      st.tHit = Math.min(sw.tHit, 2.48);
      st.dur = 0.22 + rng.random() * 0.05;
      st.scale = (k < 8) ? (0.92 + rng.random() * 0.30) : (0.64 + rng.random() * 0.28);
      st.rotY = rng.random() * Math.PI * 2;
      st.rotZ = (rng.random() - 0.5) * 0.4;
      st.glow = 1.02;
      st.seed = rng.random();
    }

    /* ---- 3. Configure 26 Graphic Cyan Floor Impact Rings ---- */
    for (let i = 0; i < RING_COUNT; i++) {
      const rg = this._rings[i];
      if (i < 6) {
        const dp = this._dummyPos[i % 3];
        const hits = DUMMY_VOLLEY_HITS[this._dummyNames[i % 3]];
        rg.x = dp.x;
        rg.z = dp.z;
        rg.tHit = hits[i < 3 ? 0 : 2].t;
        rg.dur = 0.38;
        rg.scale = 1.12;
      } else {
        const sw = this._swords[(i * 2) % SWORD_COUNT];
        rg.x = sw.targetX;
        rg.z = sw.targetZ;
        rg.tHit = Math.min(sw.tHit, 2.46);
        rg.dur = 0.36 + rng.random() * 0.08;
        rg.scale = 0.68 + rng.random() * 0.46;
      }
      rg.seed = rng.random();
    }

    /* ---- 4. Configure 14 Vertical Anime Speed-Lines flanking the Giant Sword ---- */
    {
      const { geo, lineA, lineB } = this._speedLines;
      for (let i = 0; i < SPEEDLINE_COUNT; i++) {
        const i4 = i * 4;
        const isHeroPair = i < 6;
        const ang = isHeroPair
          ? ((i % 2 === 0 ? 0.0 : Math.PI) + (Math.floor(i / 2) - 1) * 0.32)
          : ((i - 6) / (SPEEDLINE_COUNT - 6)) * Math.PI * 2 + 0.35;
        const rad = isHeroPair ? (0.52 + (Math.floor(i / 2) * 0.28)) : (0.95 + rng.random() * 0.85);
        lineA[i4 + 0] = Math.cos(ang) * rad;
        lineA[i4 + 1] = Math.sin(ang) * rad;
        lineA[i4 + 2] = isHeroPair ? (0.055 + rng.random() * 0.035) : (0.04 + rng.random() * 0.03);
        lineA[i4 + 3] = 7.2 + rng.random() * 2.4;

        lineB[i4 + 0] = 0.15 + rng.random() * 0.65;
        lineB[i4 + 1] = rng.random();
        lineB[i4 + 2] = 4.2 + rng.random() * 2.8;
        lineB[i4 + 3] = isHeroPair ? 1.05 : 0.72;
      }
      geo.attributes.aLineA.needsUpdate = true;
      geo.attributes.aLineB.needsUpdate = true;
    }

    /* ---- 5. Configure 540 Analytic GPU Anime Particles (Flecks, Motes, Shards, Release Petals) ---- */
    {
      const { geo, start, vel, params, extra } = this._particles;
      let pi = 0;

      // Group A (0..39): 40 Rising Golden Summon Flecks strictly in lower air gap
      for (let i = 0; i < 40; i++, pi++) {
        const i3 = pi * 3;
        const i4 = pi * 4;
        const ang = (i / 40) * Math.PI * 2 + rng.random() * 0.3;
        const r = 1.5 + rng.random() * 2.5;
        start[i3 + 0] = Math.cos(ang) * r;
        start[i3 + 1] = 0.12 + rng.random() * 0.35;
        start[i3 + 2] = Math.sin(ang) * r;

        vel[i3 + 0] = Math.cos(ang) * (0.18 + rng.random() * 0.24);
        vel[i3 + 1] = 1.7 + rng.random() * 1.1;
        vel[i3 + 2] = Math.sin(ang) * (0.18 + rng.random() * 0.24);

        params[i4 + 0] = 0.34 + rng.random() * 0.26;
        params[i4 + 1] = 0.38 + rng.random() * 0.24;
        params[i4 + 2] = 0.036 + rng.random() * 0.022;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 0.03;
        extra[i4 + 1] = 4.2 + rng.random() * 2.4;
        extra[i4 + 2] = 1.0;
        extra[i4 + 3] = 0.0;
      }

      // Group B (40..139): 100 Glittering Gold & Cyan Halo Motes twinkling overhead
      for (let i = 0; i < 100; i++, pi++) {
        const i3 = pi * 3;
        const i4 = pi * 4;
        const ang = rng.random() * Math.PI * 2;
        const r = 1.1 + Math.pow(rng.random(), 0.72) * 3.4;
        start[i3 + 0] = Math.cos(ang) * r;
        start[i3 + 1] = 2.5 + rng.random() * 2.8;
        start[i3 + 2] = Math.sin(ang) * r;

        vel[i3 + 0] = (rng.random() - 0.5) * 0.45;
        vel[i3 + 1] = 0.25 + rng.random() * 0.55;
        vel[i3 + 2] = (rng.random() - 0.5) * 0.45;

        params[i4 + 0] = 1.65 + rng.random() * 1.15;
        params[i4 + 1] = 1.25 + rng.random() * 1.05;
        params[i4 + 2] = 0.095 + rng.random() * 0.085;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 0.22 + rng.random() * 0.25;
        extra[i4 + 1] = 1.0;
        extra[i4 + 2] = rng.random() < 0.65 ? 1.0 : 0.0; // 65% warm golden sparkles, 35% cyan
        extra[i4 + 3] = 0.0; // mode 0
      }

      // Group C (140..289): 150 Sharp Angular Impact Diamond Shard Sprays (Volleys + Dummies + Giant Impact!)
      for (let i = 0; i < 150; i++, pi++) {
        const i3 = pi * 3;
        const i4 = pi * 4;
        let sx, sy, sz, t0, spdMul;

        if (i < 54) {
          // 18 angular cyan shards blasting off EACH struck dummy!
          const dIdx = i % 3;
          const dp = this._dummyPos[dIdx];
          const hits = DUMMY_VOLLEY_HITS[this._dummyNames[dIdx]];
          const isShock = i >= 36;
          sx = dp.x + (rng.random() - 0.5) * 0.45;
          sy = isShock ? (0.9 + rng.random() * 1.1) : (1.2 + rng.random() * 0.7);
          sz = dp.z + (rng.random() - 0.5) * 0.45;
          t0 = isShock ? (T_GIANT_SHOCK_HIT + rng.random() * 0.08) : (hits[(Math.floor(i / 3)) % hits.length].t + rng.random() * 0.06);
          spdMul = 1.15;
        } else if (i < 102) {
          // 48 shards spraying from arena floor volley hits
          const sw = this._swords[(i * 3) % SWORD_COUNT];
          sx = sw.targetX;
          sy = 0.22 + rng.random() * 0.28;
          sz = sw.targetZ;
          t0 = sw.tHit + rng.random() * 0.05;
          spdMul = 0.95;
        } else {
          // 48 shards rocketing out from the GIANT sword impact & shatter
          const ang0 = rng.random() * Math.PI * 2;
          const isShatter = i >= 126;
          sx = Math.cos(ang0) * (0.4 + rng.random() * 0.8);
          sy = isShatter ? (0.6 + rng.random() * 2.4) : (0.25 + rng.random() * 0.6);
          sz = Math.sin(ang0) * (0.4 + rng.random() * 0.8);
          t0 = isShatter ? (T_SHATTER_START + rng.random() * 0.25) : (T_GIANT_IMPACT + 0.04 + rng.random() * 0.16);
          spdMul = 1.35;
        }

        const az = rng.random() * Math.PI * 2;
        const elev = 0.22 + rng.random() * 0.95;
        const ce = Math.cos(elev);
        const spd = (3.4 + rng.random() * 5.2) * spdMul;

        start[i3 + 0] = sx;
        start[i3 + 1] = sy;
        start[i3 + 2] = sz;
        vel[i3 + 0] = Math.cos(az) * ce * spd;
        vel[i3 + 1] = Math.sin(elev) * spd + 1.1;
        vel[i3 + 2] = Math.sin(az) * ce * spd;

        params[i4 + 0] = t0;
        params[i4 + 1] = 0.55 + rng.random() * 0.52;
        params[i4 + 2] = 0.11 + rng.random() * 0.11;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 6.8 + rng.random() * 2.4; // gravity
        extra[i4 + 1] = 2.4 + rng.random() * 1.4; // angular shard elongation
        extra[i4 + 2] = rng.random() < 0.18 ? 1.0 : 0.0; // crisp cyan + occasional gold spark
        extra[i4 + 3] = 1.0; // mode 1: angular shard
      }

      // Group D (290..469): 180 Cel-Shaded Glowing Cyan-White Oval Light Petals swirling UP
      for (let i = 0; i < 180; i++, pi++) {
        const i3 = pi * 3;
        const i4 = pi * 4;
        const isEarlyFountain = i < 58;
        const isEmbeddedShatter = i >= 134;

        let sx, sy, sz, t0, life, sz0, spdOut, spdUp;
        if (isEarlyFountain) {
          const ang = (i / 58) * Math.PI * 2 + rng.random() * 0.4;
          const r = 0.55 + rng.random() * 1.15;
          sx = Math.cos(ang) * r;
          sy = 0.45 + rng.random() * 1.65;
          sz = Math.sin(ang) * r;
          t0 = 3.12 + rng.random() * 0.52;
          life = 1.35 + rng.random() * 0.85;
          sz0 = 0.18 + rng.random() * 0.15;
          spdOut = 1.15 + rng.random() * 1.55;
          spdUp = 0.65 + rng.random() * 1.05;
        } else if (!isEmbeddedShatter) {
          // 76 Hero Shatter Light Petals bursting out of the Giant Sword
          const ang = rng.random() * Math.PI * 2;
          const r = 0.15 + rng.random() * 0.95;
          sx = Math.cos(ang) * r;
          sy = 0.35 + rng.random() * 3.65;
          sz = Math.sin(ang) * r;
          t0 = T_SHATTER_START + 0.06 + rng.random() * 0.46;
          life = 1.55 + rng.random() * 1.15;
          sz0 = 0.28 + rng.random() * 0.24;
          spdOut = 1.95 + rng.random() * 2.85;
          spdUp = 0.65 + rng.random() * 1.35;
        } else {
          // 46 Light Petals rising from the shattering embedded perimeter & dummy swords
          const embTotal = 14 + this._embeddedDummySwordIndices.length;
          const embIdx = (i - 134) % embTotal;
          const sw = embIdx < 14
            ? this._swords[embIdx]
            : this._swords[this._embeddedDummySwordIndices[embIdx - 14]];
          sx = sw.targetX + (rng.random() - 0.5) * 0.45;
          sy = 0.25 + rng.random() * 1.55;
          sz = sw.targetZ + (rng.random() - 0.5) * 0.45;
          t0 = Math.max(4.15, sw.tShatter) + rng.random() * 0.45;
          life = 1.25 + rng.random() * 0.85;
          sz0 = 0.15 + rng.random() * 0.14;
          spdOut = 0.45 + rng.random() * 0.95;
          spdUp = 0.85 + rng.random() * 1.15;
        }

        const outAng = Math.atan2(sz, sx) + (rng.random() - 0.5) * 0.85;
        start[i3 + 0] = sx;
        start[i3 + 1] = sy;
        start[i3 + 2] = sz;
        vel[i3 + 0] = Math.cos(outAng) * spdOut;
        vel[i3 + 1] = spdUp;
        vel[i3 + 2] = Math.sin(outAng) * spdOut;

        params[i4 + 0] = t0;
        params[i4 + 1] = life;
        params[i4 + 2] = sz0;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 0.18;
        extra[i4 + 1] = 1.0;
        extra[i4 + 2] = rng.random() < 0.12 ? 0.45 : 0.0; // crisp cyan-white light petals
        extra[i4 + 3] = 2.0; // mode 2: cel oval light petal
      }

      // Group E (470..559): 90 Glittering Gold & Cyan Release Particles drifting up from Giant Hilt & Arena
      for (let i = 0; i < PARTICLE_COUNT - 470; i++, pi++) {
        const i3 = pi * 3;
        const i4 = pi * 4;
        const isHiltGold = i < 38;
        const ang = rng.random() * Math.PI * 2;
        const r = isHiltGold ? (0.15 + rng.random() * 0.85) : (0.5 + Math.pow(rng.random(), 0.72) * 5.2);

        start[i3 + 0] = Math.cos(ang) * r;
        start[i3 + 1] = isHiltGold ? (3.2 + rng.random() * 1.65) : (0.35 + rng.random() * 2.8);
        start[i3 + 2] = Math.sin(ang) * r;

        vel[i3 + 0] = (rng.random() - 0.5) * 0.65;
        vel[i3 + 1] = 0.65 + rng.random() * 1.05;
        vel[i3 + 2] = (rng.random() - 0.5) * 0.65;

        params[i4 + 0] = isHiltGold ? (3.85 + rng.random() * 0.75) : (4.15 + rng.random() * 0.95);
        params[i4 + 1] = 1.35 + rng.random() * 0.85;
        params[i4 + 2] = 0.085 + rng.random() * 0.085;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 0.25 + rng.random() * 0.28;
        extra[i4 + 1] = 1.0;
        extra[i4 + 2] = isHiltGold ? 1.0 : (rng.random() < 0.58 ? 1.0 : 0.0); // rich golden + cyan release glitter
        extra[i4 + 3] = 0.0; // mode 0: sparkling star mote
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

    this._volleyFxDone = [false, false, false];
    this._giantImpactFxDone = false;
    this._giantShockFxDone = false;
    this._shatterFxDone = false;
    this._activeDecals.length = 0;

    this._initDeterministicData();
    this._resetVisualState();

    // Schedule deterministic staggered VOLLEY hits (3 per dummy, ~0.64-0.88) + HARD giant shockwave hit (1.25)!
    const dummies = this.ctx.dummies;
    if (dummies?.hit) {
      const cfg = this.config;
      retintParams(_retintBladeMid, DEFAULT_BLADES.colorBladeMid, cfg.colorBladeMid);
      retintColor(_hitVolleyCol, _hitVolleyBase, _retintBladeMid);
      retintColor(_hitGiantCol, _hitGiantBase, _retintBladeMid);

      for (let dIdx = 0; dIdx < 3; dIdx++) {
        const name = this._dummyNames[dIdx];
        const dp = this._dummyPos[dIdx];
        const hits = DUMMY_VOLLEY_HITS[name];

        // Outward radial unit vector from arena center to this dummy
        _dir.set(dp.x, 0, dp.z);
        if (_dir.lengthSq() > 1e-4) _dir.normalize();
        else _dir.set(0, 0, -1);

        // 1. Staggered blade volley direct impacts (3 hits each, 0.64-0.88)
        for (const h of hits) {
          dummies.hit(name, {
            time: h.t,
            strength: h.strength,
            dir: { x: _dir.x, z: _dir.z },
            stiffness: 112,
            damping: 0.26,
            twist: h.twist,
            flashColor: _hitVolleyCol,
            flashIntensity: 0.72
          });
        }

        // 2. Giant Sword scalloped shockwave HARD impact (strength 1.25) when wave hits r = 4.95 m!
        dummies.hit(name, {
          time: T_GIANT_SHOCK_HIT,
          strength: 1.25,
          dir: { x: _dir.x, z: _dir.z },
          stiffness: 88,
          damping: 0.24,
          twist: dIdx === 1 ? -0.36 : 0.36,
          flashColor: _hitGiantCol,
          flashIntensity: 0.62
        });
      }
    }
  }

  _updateFloorSigilAndLockons(t, fade) {
    const cfg = this.config;

    /* ---- 1. Golden 6-Point Star Sigil Flash in Rune Circle ---- */
    const sigIn = Easing.outCubic(saturate((t - T_SIGIL_START) / 0.24));
    const sigFlash = 1.0 + Math.exp(-Math.max(0, t - 0.14) * 5.2) * 0.55;
    const sigOut = 1.0 - smoothstep(T_GIANT_IMPACT - 0.10, T_GIANT_IMPACT + 0.20, t);
    const sigInt = sigIn * sigOut * fade * cfg.sigilGlow;

    if (sigInt > 0.006 && t >= T_SIGIL_START) {
      this.sigilMesh.visible = true;
      const su = this.sigilMat.uniforms;
      su.uShotTime.value = t;
      su.uIntensity.value = sigInt * sigFlash;
      su.uColorGoldHot.value.copy(getColor(cfg.colorGoldHot));
      su.uColorGoldMid.value.copy(getColor(cfg.colorGoldMid));
    } else {
      this.sigilMesh.visible = false;
    }

    /* ---- 2. Three Cyan Lock-On Target Marks under Dummies ---- */
    const lockIn = Easing.outBack(saturate((t - T_LOCKON_START) / 0.26));
    const lockOut = 1.0 - smoothstep(T_GIANT_IMPACT - 0.14, T_GIANT_IMPACT + 0.14, t);
    const lockAlpha = saturate((t - T_LOCKON_START) / 0.16) * lockOut * fade;

    for (let i = 0; i < 3; i++) {
      if (lockAlpha > 0.008 && t >= T_LOCKON_START) {
        this.lockonMeshes[i].visible = true;
        const sc = 0.72 + 0.28 * lockIn;
        this.lockonMeshes[i].scale.set(sc, 1, sc);

        // Flash lock-on reticle brightly on each volley strike against that dummy!
        const hits = DUMMY_VOLLEY_HITS[this._dummyNames[i]];
        let flash = 0;
        for (const h of hits) {
          if (t >= h.t) flash += Math.exp(-(t - h.t) * 9.0) * 0.9;
        }
        const lu = this.lockonMats[i].uniforms;
        lu.uShotTime.value = t;
        lu.uOpacity.value = lockAlpha * settings.global.opacity;
        lu.uFlash.value = clamp(flash, 0, 1.2);
        lu.uColorCyan.value.copy(getColor(cfg.colorBladeMid));
        lu.uColorWhite.value.copy(getColor(cfg.colorEdgeWhite));
      } else {
        this.lockonMeshes[i].visible = false;
      }
    }
  }

  _updateSwordsAndStreaks(t, fade) {
    const cfg = this.config;
    const spinNow = evalHaloSpin(t);
    const haloLift = Easing.outCubic(saturate((t - 0.24) / 0.85));
    const tiltGlobal = smoothstep(T_TILT_START, T_VOLLEY_START + 0.04, t);
    const sMul = cfg.swordScale;
    // Uniform gentle architectural crown hover (shared across ring so tips stay razor-level!)
    const ringHover = Math.sin(t * 2.2) * 0.02;
    const GUARD_LOCAL_Y = 1.46;

    let anySword = false;
    let anyStreak = false;

    for (let i = 0; i < SWORD_COUNT; i++) {
      const s = this._swords[i];
      const i4 = i * 4;

      if (t < s.tAppear || fade <= 0.004) {
        this.swordMesh.setMatrixAt(i, _zeroMat);
        this.streakMesh.setMatrixAt(i, _zeroMat);
        this._swordData[i4 + 0] = 0;
        this._streakData[i4 + 0] = 0;
        continue;
      }

      // Compute shatter progress (either immediate impact shatter for non-embedded or Release shatter for embedded!)
      let shatter = 0.0;
      if (t >= s.tShatter) {
        shatter = saturate((t - s.tShatter) / Math.max(s.shatterDur, 0.08));
        if (shatter >= 1.0) {
          this.swordMesh.setMatrixAt(i, _zeroMat);
          this.streakMesh.setMatrixAt(i, _zeroMat);
          this._swordData[i4 + 0] = 0;
          this._streakData[i4 + 0] = 0;
          continue;
        }
      }

      anySword = true;
      const matProg = Easing.outCubic(saturate((t - s.tAppear) / 0.20));

      // Compute sword's exact tilted launch tip position at tLaunch (pivoting around hilt on the crown!)
      const spinAtLaunch = evalHaloSpin(s.tLaunch);
      const launchAng = s.haloAng0 + spinAtLaunch;
      const lCos = Math.cos(launchAng);
      const lSin = Math.sin(launchAng);
      const hoverScale = s.scale * sMul;
      const hiltOff = GUARD_LOCAL_Y * hoverScale;
      const lHiltX = lCos * s.haloR;
      const lHiltY = s.haloY1 + hiltOff;
      const lHiltZ = lSin * s.haloR;
      const lx = lHiltX + lCos * Math.sin(s.coneTilt) * hiltOff;
      const ly = lHiltY - Math.cos(s.coneTilt) * hiltOff;
      const lz = lHiltZ + lSin * Math.sin(s.coneTilt) * hiltOff;

      // Exact dive direction vector from tilted launch tip -> target impact pos
      _dir.set(s.targetX - lx, s.targetY - ly, s.targetZ - lz);
      const diveDist = _dir.length();
      if (diveDist > 1e-4) _dir.divideScalar(diveDist);
      else _dir.set(0, -1, 0);

      // Local +Y of sword points from tip -> hilt, so -_dir is the aimed axis!
      _negDir.copy(_dir).negate();

      let hitGlow = 0.0;
      let streakAlpha = 0.0;
      let curScale = hoverScale * (0.76 + 0.24 * matProg);

      if (t < s.tLaunch) {
        const curAng = s.haloAng0 + spinNow;
        const cA = Math.cos(curAng);
        const sA = Math.sin(curAng);
        const baseY = lerp(s.haloY0, s.haloY1, haloLift) + ringHover;
        const pxHilt = cA * s.haloR;
        const pyHilt = baseY + GUARD_LOCAL_Y * curScale;
        const pzHilt = sA * s.haloR;

        // Tangential facing: local +Z faces radially outward so cross-guards form a grand celestial ring!
        const outYaw = Math.atan2(pxHilt, pzHilt);
        _quatYaw.setFromAxisAngle(_up, outYaw);

        // Strictly straight vertical until T_TILT_START, completing the clean radial cone by 1.82s!
        const localTilt = Easing.inOutCubic(smoothstep(T_TILT_START, 1.84, t));
        if (localTilt > 0.002) {
          const theta = s.coneTilt * localTilt;
          // Local +Y axis (tip -> hilt) tilts INWARD at top / OUTWARD at tip so tip points radially outward & down!
          _pos2.set(-cA * Math.sin(theta), Math.cos(theta), -sA * Math.sin(theta)).normalize();
          // Right before launch, align cleanly into exact dive vector
          const alignDive = smoothstep(s.tLaunch - 0.08, s.tLaunch, t);
          _pos2.lerp(_negDir, alignDive).normalize();
          _quatTilt.setFromUnitVectors(_up, _pos2);
          _quat.multiplyQuaternions(_quatTilt, _quatYaw);
          // Keep hilt anchored neatly on the upper crown ring while tip swings outward!
          _pos.set(
            pxHilt - _pos2.x * GUARD_LOCAL_Y * curScale,
            pyHilt - _pos2.y * GUARD_LOCAL_Y * curScale,
            pzHilt - _pos2.z * GUARD_LOCAL_Y * curScale
          );
        } else {
          _quat.copy(_quatYaw);
          _pos.set(pxHilt, baseY, pzHilt);
        }

        hitGlow = (1.0 - matProg) * 0.60 + tiltGlobal * 0.12;
        streakAlpha = 0.0; // STRICTLY ZERO trails while hovering in the halo!
      } else if (t < s.tHit) {
        // === PHASE 3: High-Speed Volley Dive with Crisp Motion Streak Trail (ONLY while falling!) ===
        const diveU = saturate((t - s.tLaunch) / Math.max(s.tHit - s.tLaunch, 0.06));
        const easeU = Math.pow(diveU, 1.35);
        curScale = lerp(s.scale, s.embedScale, easeU) * sMul;
        _pos.set(
          lerp(lx, s.targetX, easeU),
          lerp(ly, s.targetY, easeU),
          lerp(lz, s.targetZ, easeU)
        );
        const outYaw = Math.atan2(lx, lz);
        _quatYaw.setFromAxisAngle(_up, outYaw);
        _quatTilt.setFromUnitVectors(_up, _negDir);
        _quat.multiplyQuaternions(_quatTilt, _quatYaw);

        hitGlow = 0.45;
        streakAlpha = smoothstep(0.0, 0.16, diveU) * (1.0 - smoothstep(0.88, 1.0, diveU)) * 0.88;
      } else {
        // === PHASE 4: Planted / Embedded in Floor (or Shattering on Dummy Impact) ===
        const ageHit = t - s.tHit;
        const vib = Math.exp(-ageHit * 14.0) * Math.sin(ageHit * 58.0) * 0.025;
        curScale = s.embedScale * sMul;
        _pos.set(s.targetX, s.targetY, s.targetZ);

        const outYaw = Math.atan2(s.targetX, s.targetZ);
        _quatYaw.setFromAxisAngle(_up, outYaw);
        _quatTilt.setFromUnitVectors(_up, _negDir);
        _quat.multiplyQuaternions(_quatTilt, _quatYaw);
        if (Math.abs(vib) > 0.001) {
          _euler.set(vib, 0, vib * 0.7);
          _quatTilt.setFromEuler(_euler);
          _quat.multiply(_quatTilt);
        }

        hitGlow = Math.exp(-ageHit * 7.5) * 0.85;
        streakAlpha = (1.0 - smoothstep(0.0, 0.12, ageHit)) * 0.55;
      }

      _scale.set(curScale, curScale, curScale);
      _mat4.compose(_pos, _quat, _scale);
      this.swordMesh.setMatrixAt(i, _mat4);

      this._swordData[i4 + 0] = matProg;
      this._swordData[i4 + 1] = shatter;
      this._swordData[i4 + 2] = hitGlow;
      this._swordData[i4 + 3] = s.seed;

      if (streakAlpha > 0.015) {
        anyStreak = true;
        _scale.set(curScale * 1.08, curScale * 1.05, curScale * 1.08);
        _mat4.compose(_pos, _quat, _scale);
        this.streakMesh.setMatrixAt(i, _mat4);
        this._streakData[i4 + 0] = streakAlpha * fade;
        this._streakData[i4 + 1] = 1.10;
        this._streakData[i4 + 2] = s.seed;
        this._streakData[i4 + 3] = 0.0;
      } else {
        this.streakMesh.setMatrixAt(i, _zeroMat);
        this._streakData[i4 + 0] = 0;
      }
    }

    this.swordMesh.visible = anySword;
    if (anySword) {
      this.swordMesh.instanceMatrix.needsUpdate = true;
      this._swordDataAttr.needsUpdate = true;
      const su = this.swordMat.uniforms;
      su.uShotTime.value = t;
      su.uBladeGlow.value = cfg.bladeGlow;
      su.uOpacity.value = fade * settings.global.opacity;
      su.uColorBladeDeep.value.copy(getColor(cfg.colorBladeDeep));
      su.uColorBladeMid.value.copy(getColor(cfg.colorBladeMid));
      su.uColorBladeLight.value.copy(getColor(cfg.colorBladeLight));
      su.uColorEdgeWhite.value.copy(getColor(cfg.colorEdgeWhite));
      su.uColorGoldDeep.value.copy(getColor(cfg.colorGoldDeep));
      su.uColorGoldMid.value.copy(getColor(cfg.colorGoldMid));
      su.uColorGoldHot.value.copy(getColor(cfg.colorGoldHot));
    }

    this.streakMesh.visible = anyStreak;
    if (anyStreak) {
      this.streakMesh.instanceMatrix.needsUpdate = true;
      this._streakDataAttr.needsUpdate = true;
      const tu = this.streakMat.uniforms;
      tu.uColorCyan.value.copy(getColor(cfg.colorBladeMid));
      tu.uColorWhite.value.copy(getColor(cfg.colorEdgeWhite));
    }

    /* ---- Swirling Cyan Halo Ring Ribbons framing the HIGH Sword Crown ---- */
    const ribIn = Easing.outCubic(saturate((t - T_RIBBON_START) / 0.36));
    const ribOut = 1.0 - smoothstep(1.98, 2.42, t);
    const ribInt = ribIn * ribOut * fade * cfg.ribbonGlow;
    if (ribInt > 0.008 && t >= T_RIBBON_START) {
      this.haloRibbonMesh.visible = true;
      // Sweeps smoothly from lower blade tips up to tightly crown the golden cross-guards!
      const riseU = Easing.outCubic(saturate((t - T_RIBBON_START) / 1.02));
      this.haloRibbonMesh.position.y = lerp(3.08, 4.22, riseU);
      const rScale = lerp(0.95, 1.01, riseU) * lerp(1.0, 0.92, smoothstep(1.90, 2.42, t));
      this.haloRibbonMesh.scale.set(rScale, lerp(0.85, 0.92, riseU), rScale);
      this.haloRibbonMesh.rotation.y = spinNow * 1.15;

      const ru = this.haloRibbonMat.uniforms;
      ru.uShotTime.value = t;
      ru.uIntensity.value = ribInt * (0.85 + 0.20 * tiltGlobal);
      ru.uSpinPhase.value = spinNow;
      ru.uColorDeep.value.copy(getColor(cfg.colorBladeDeep));
      ru.uColorMid.value.copy(getColor(cfg.colorBladeMid));
      ru.uColorCore.value.copy(getColor(cfg.colorEdgeWhite));
    } else {
      this.haloRibbonMesh.visible = false;
    }
  }

  _updateImpacts(t, fade) {
    const cfg = this.config;

    /* ---- 1. 42 Anime 8-Point Impact Star Flashes (Floor & Dummy Bodies) ---- */
    let anyStar = false;
    for (let i = 0; i < STAR_COUNT; i++) {
      const st = this._stars[i];
      const age = t - st.tHit;
      if (age < 0 || age > st.dur || fade <= 0.004) {
        this.starMesh.setMatrixAt(i, _zeroMat);
        this._starData[i * 4 + 0] = 0;
        continue;
      }
      anyStar = true;
      const u = age / st.dur;
      // Snappy anime pop-in (0..0.16) then sharp spike stretch-and-vanish!
      const pop = Easing.outBack(saturate(u / 0.18));
      const shrink = 1.0 - smoothstep(0.42, 1.0, u);
      const sc = st.scale * pop * (0.45 + 0.55 * shrink);
      const alpha = (1.0 - smoothstep(0.35, 1.0, u)) * fade;

      _pos.set(st.x, st.y, st.z);
      _euler.set(0, st.rotY + u * 0.35, st.rotZ);
      _quat.setFromEuler(_euler);
      _scale.set(sc, sc * (1.0 + u * 0.28), sc);
      _mat4.compose(_pos, _quat, _scale);
      this.starMesh.setMatrixAt(i, _mat4);

      const i4 = i * 4;
      this._starData[i4 + 0] = alpha;
      this._starData[i4 + 1] = st.glow * cfg.starGlow;
      this._starData[i4 + 2] = st.seed;
      this._starData[i4 + 3] = 0.0;
    }
    this.starMesh.visible = anyStar;
    if (anyStar) {
      this.starMesh.instanceMatrix.needsUpdate = true;
      this._starDataAttr.needsUpdate = true;
      const u = this.starMat.uniforms;
      u.uColorDeep.value.copy(getColor(cfg.colorBladeDeep));
      u.uColorCyan.value.copy(getColor(cfg.colorBladeMid));
      u.uColorWhite.value.copy(getColor(cfg.colorEdgeWhite));
    }

    /* ---- 2. 32 Graphic Cyan Floor Impact Rings ---- */
    let anyRing = false;
    for (let i = 0; i < RING_COUNT; i++) {
      const rg = this._rings[i];
      const age = t - rg.tHit;
      if (age < 0 || age > rg.dur || fade <= 0.004) {
        this.impactRingMesh.setMatrixAt(i, _zeroMat);
        this._ringData[i * 4 + 1] = 0;
        continue;
      }
      anyRing = true;
      const u = age / rg.dur;
      const prog = Easing.outCubic(u);
      const alpha = (1.0 - smoothstep(0.32, 1.0, u)) * fade;

      _pos.set(rg.x, 0.024 + (i % 5) * 0.0005, rg.z);
      _quat.identity();
      _scale.set(rg.scale, 1.0, rg.scale);
      _mat4.compose(_pos, _quat, _scale);
      this.impactRingMesh.setMatrixAt(i, _mat4);

      const i4 = i * 4;
      this._ringData[i4 + 0] = prog;
      this._ringData[i4 + 1] = alpha;
      this._ringData[i4 + 2] = rg.seed;
      this._ringData[i4 + 3] = 0.0;
    }
    this.impactRingMesh.visible = anyRing;
    if (anyRing) {
      this.impactRingMesh.instanceMatrix.needsUpdate = true;
      this._ringDataAttr.needsUpdate = true;
      const ru = this.impactRingMat.uniforms;
      ru.uColorCyan.value.copy(getColor(cfg.colorBladeMid));
      ru.uColorWhite.value.copy(getColor(cfg.colorEdgeWhite));
    }
  }

  _updateGiantFinale(t, fade) {
    const cfg = this.config;

    /* ---- 1. Giant Hero Ornate Sword ---- */
    const shatterProg = t >= T_SHATTER_START
      ? saturate((t - T_SHATTER_START) / 0.86)
      : 0.0;

    if (t >= T_GIANT_DROP && shatterProg < 1.0 && fade > 0.004) {
      this.giantSwordMesh.visible = true;
      const dropU = saturate((t - T_GIANT_DROP) / (T_GIANT_IMPACT - T_GIANT_DROP));
      // Accelerating heavenly plunge: (t=2.70, dropU=0.55) tip is visibly plunging through y~1.85m!
      const plungeY = lerp(5.15, -0.52, Math.pow(dropU, 1.38));
      const impactAge = Math.max(0, t - T_GIANT_IMPACT);
      const slamVib = t >= T_GIANT_IMPACT
        ? Math.exp(-impactAge * 15.0) * Math.sin(impactAge * 62.0) * 0.025
        : 0.0;
      const releaseSink = smoothstep(T_SHATTER_START, T_SHATTER_START + 0.55, t) * 0.36;

      this.giantSwordMesh.position.set(0, plungeY - releaseSink, 0);
      this.giantSwordMesh.rotation.set(slamVib, 0, slamVib * 0.7);
      const gs = cfg.giantScale;
      this.giantSwordMesh.scale.set(gs, gs, gs);

      const hitGlow = t >= T_GIANT_IMPACT
        ? Math.exp(-impactAge * 4.2) * 0.45
        : 0.15;

      const gu = this.giantSwordMat.uniforms;
      gu.uShotTime.value = t;
      gu.uMaterialize.value = 1.0;
      gu.uShatter.value = shatterProg;
      gu.uHitGlow.value = hitGlow;
      gu.uBladeGlow.value = cfg.bladeGlow * 1.04;
      gu.uOpacity.value = fade * settings.global.opacity;
      gu.uColorBladeDeep.value.copy(getColor(cfg.colorBladeDeep));
      gu.uColorBladeMid.value.copy(getColor(cfg.colorBladeMid));
      gu.uColorBladeLight.value.copy(getColor(cfg.colorBladeLight));
      gu.uColorEdgeWhite.value.copy(getColor(cfg.colorEdgeWhite));
      gu.uColorGoldDeep.value.copy(getColor(cfg.colorGoldDeep));
      gu.uColorGoldMid.value.copy(getColor(cfg.colorGoldMid));
      gu.uColorGoldHot.value.copy(getColor(cfg.colorGoldHot));
    } else {
      this.giantSwordMesh.visible = false;
    }

    /* ---- 2. Vertical Anime Speed-Lines flanking Giant Sword Drop ---- */
    const slIn = smoothstep(T_GIANT_DROP + 0.12, T_GIANT_IMPACT + 0.02, t);
    const slOut = 1.0 - smoothstep(T_GIANT_IMPACT + 0.16, T_GIANT_IMPACT + 0.56, t);
    const slOp = slIn * slOut * fade;
    if (slOp > 0.008) {
      this.speedLinesMesh.visible = true;
      const su = this.speedLinesMat.uniforms;
      su.uShotTime.value = t;
      su.uOpacity.value = slOp * 0.92;
      su.uColorCyan.value.copy(getColor(cfg.colorBladeMid));
      su.uColorWhite.value.copy(getColor(cfg.colorEdgeWhite));
    } else {
      this.speedLinesMesh.visible = false;
    }

    /* ---- 3. Finale Cel-Shaded Hemispherical Dome of Light ---- */
    const domeAge = t - (T_GIANT_IMPACT + 0.02);
    const domeDur = 0.94;
    if (domeAge >= 0 && domeAge <= domeDur && fade > 0.004) {
      this.domeMesh.visible = true;
      const du = domeAge / domeDur;
      // Smooth anime expansion: r ~ 1.7m -> 2.85m -> 3.6m -> 4.35m!
      const domeR = lerp(0.85, 4.45, Easing.outCubic(du));
      this.domeMesh.scale.set(domeR, domeR * 0.88, domeR);

      const dIn = smoothstep(0.0, 0.08, du);
      const dOut = 1.0 - smoothstep(0.68, 1.0, du);
      const frac = smoothstep(0.38, 0.92, du); // fractures cleanly into curved anime arcs!

      const mu = this.domeMat.uniforms;
      mu.uShotTime.value = t;
      mu.uOpacity.value = dIn * dOut * fade * cfg.domeGlow;
      mu.uFracture.value = frac;
      mu.uColorDeep.value.copy(getColor(cfg.colorBladeDeep));
      mu.uColorCyan.value.copy(getColor(cfg.colorWaveBright));
      mu.uColorWhite.value.copy(getColor(cfg.colorEdgeWhite));
    } else {
      this.domeMesh.visible = false;
    }

    /* ---- 4. 3D Jagged Anime Radial Slash Spikes ---- */
    const burst1Age = t - T_GIANT_IMPACT;
    const burst1Dur = 0.72;
    const burst2Age = t - T_SHATTER_START;
    const burst2Dur = 0.56;

    let activeBurst = 0;
    let bU = 0;
    if (burst1Age >= 0 && burst1Age <= burst1Dur) {
      activeBurst = 1;
      bU = burst1Age / burst1Dur;
    } else if (burst2Age >= 0 && burst2Age <= burst2Dur) {
      activeBurst = 2;
      bU = burst2Age / burst2Dur;
    }

    if (activeBurst > 0 && fade > 0.004) {
      this.spikesMesh.visible = true;
      this.spikesMesh.rotation.y = activeBurst === 1 ? 0.12 : 1.08;
      const sc = activeBurst === 1 ? 1.02 : 0.76;
      this.spikesMesh.scale.set(sc, sc * (activeBurst === 1 ? 0.98 : 0.86), sc);

      const spu = this.spikesMat.uniforms;
      spu.uExtend.value = Easing.outCubic(saturate(bU / 0.34));
      spu.uDissolve.value = smoothstep(0.28, 0.98, bU);
      spu.uOpacity.value = (1.0 - smoothstep(0.65, 1.0, bU)) * fade * cfg.starGlow;
      spu.uColorDeep.value.copy(getColor(cfg.colorBladeDeep));
      spu.uColorCyan.value.copy(getColor(cfg.colorWaveBright));
      spu.uColorWhite.value.copy(getColor(cfg.colorEdgeWhite));
    } else {
      this.spikesMesh.visible = false;
    }

    /* ---- 5. Scalloped Anime Floor Shockwave, Slash-Wave Crescents & Cyan Ground Ring ---- */
    const waveR = evalGiantWaveRadius(t);
    const waveIn = smoothstep(T_GIANT_IMPACT, T_GIANT_IMPACT + 0.08, t);
    const waveOut = 1.0 - smoothstep(3.98, 4.72, t);
    const waveAlpha = waveIn * waveOut * fade * cfg.shockwaveGlow;

    const innerIn = smoothstep(T_GIANT_IMPACT, T_GIANT_IMPACT + 0.08, t);
    const innerOut = 1.0 - smoothstep(3.65, 4.55, t);
    const innerAlpha = innerIn * innerOut * fade * cfg.shockwaveGlow;

    const shatterFlash = (t >= T_SHATTER_START)
      ? smoothstep(T_SHATTER_START, T_SHATTER_START + 0.08, t) * (1.0 - smoothstep(T_SHATTER_START + 0.22, T_SHATTER_START + 0.65, t)) * fade
      : 0.0;

    if ((waveAlpha > 0.006 || innerAlpha > 0.006 || shatterFlash > 0.006) && t >= T_GIANT_IMPACT) {
      this.scallopMesh.visible = true;
      const scU = this.scallopMat.uniforms;
      scU.uShotTime.value = t;
      scU.uWaveR.value = waveR;
      scU.uWaveAlpha.value = clamp(waveAlpha, 0, 1.05);
      scU.uInnerAlpha.value = clamp(innerAlpha, 0, 1.05);
      scU.uShatterFlash.value = shatterFlash;
      scU.uColorDark.value.copy(getColor(cfg.colorWaveDark));
      scU.uColorMid.value.copy(getColor(cfg.colorWaveMid));
      scU.uColorBright.value.copy(getColor(cfg.colorWaveBright));
      scU.uColorWhite.value.copy(getColor(cfg.colorEdgeWhite));
    } else {
      this.scallopMesh.visible = false;
    }
  }

  /** Drive cyan-white glowing blade 'crack' cuts + short 'electric' cyan tremor + cyan rim on all 3 dummies! */
  _updateDummies(t) {
    const dummies = this.ctx.dummies;
    if (!dummies?.setStatus || !dummies?.setRim) return;

    const releaseClear = 1.0 - smoothstep(4.35, this.duration - 0.15, t);
    retintColor(_crackCol, _crackBase, _retintBladeMid);
    retintColor(_electricCol, _electricBase, _retintBladeMid);
    retintColor(_tintCol, _tintBase, _retintBladeMid);
    retintColor(_cyanRim, _cyanRimBase, _retintBladeMid);
    retintColor(_flashRim, _flashRimBase, _retintEdgeWhite);

    for (let i = 0; i < 3; i++) {
      const name = this._dummyNames[i];
      const hits = DUMMY_VOLLEY_HITS[name];

      // Accumulate glowing cyan blade cuts across volley hits -> peak hard at giant sword shockwave!
      let volleyCount = 0;
      let tremorPulse = 0;
      let hitFlash = 0;
      for (const h of hits) {
        if (t >= h.t) {
          const dt = t - h.t;
          volleyCount += smoothstep(0.0, 0.08, dt);
          tremorPulse += Math.exp(-dt * 4.8) * 0.58;
          hitFlash += Math.exp(-dt * 7.5) * 0.85;
        }
      }

      const giantHitIn = smoothstep(T_GIANT_SHOCK_HIT - 0.02, T_GIANT_SHOCK_HIT + 0.08, t);
      if (t >= T_GIANT_SHOCK_HIT) {
        const dtG = t - T_GIANT_SHOCK_HIT;
        tremorPulse += Math.exp(-dtG * 3.4) * 0.92;
        hitFlash += Math.exp(-dtG * 5.2) * 1.15;
      }

      // 'crack' status: glowing cyan-white blade cuts across dummy torso/head -> fades cleanly in release!
      const crackAmt = clamp((volleyCount * 0.24 + giantHitIn * 0.42) * releaseClear, 0.0, 0.90);
      const crackGlow = clamp((0.52 + hitFlash * 0.30) * releaseClear, 0.0, 0.82);
      dummies.setStatus(name, 'crack', crackAmt, {
        color: _crackCol,
        glow: crackGlow,
        scale: 5.8
      });

      // 'electric' status: short sharp cyan kinetic shock tremor right after volley & giant slam hits!
      const electricAmt = clamp(tremorPulse * 0.82 * releaseClear, 0.0, 0.82);
      dummies.setStatus(name, 'electric', electricAmt, {
        color: _electricCol
      });

      // Subtle cool cyan tint while struck by blade storm
      const tintAmt = clamp((crackAmt * 0.18 + hitFlash * 0.08) * releaseClear, 0.0, 0.24);
      dummies.setTint?.(name, _tintCol, tintAmt);

      // Electric cyan Fresnel rim surging brightly on impacts -> smoothly restores in release
      const aura = clamp(crackAmt * 0.75 + electricAmt * 0.45, 0, 1);
      const rimBlend = (this.config.colorBladeMid !== DEFAULT_BLADES.colorBladeMid)
        ? smoothstep(0.0, 0.25, aura)
        : aura;
      _curRim.copy(_defaultRim)
        .lerp(_cyanRim, rimBlend)
        .lerp(_flashRim, clamp(hitFlash * 0.35, 0, 0.45));
      const rimInt = lerp(2.15, 2.95, aura) + clamp(hitFlash, 0, 0.8) * 0.65;
      dummies.setRim(name, _curRim, rimInt);
    }
  }

  onUpdate(t, dt) {
    const cfg = this.config;
    const expScale = settings.global.explosionIntensity;
    const fade = 1.0 - smoothstep(T_LINGER_FADE, this.duration, t);

    retintParams(_retintBladeMid, DEFAULT_BLADES.colorBladeMid, cfg.colorBladeMid);
    retintParams(_retintEdgeWhite, DEFAULT_BLADES.colorEdgeWhite, cfg.colorEdgeWhite);
    retintColor(_shockA, _shockABase, _retintBladeMid);
    retintColor(_shockB, _shockBBase, _retintEdgeWhite);

    /* ---- One-shot impact decals, camera shake & strictly capped screen flash ---- */
    for (let i = 0; i < 3; i++) {
      const firstHitT = DUMMY_VOLLEY_HITS[this._dummyNames[i]][0].t;
      if (t >= firstHitT && !this._volleyFxDone[i]) {
        this._volleyFxDone[i] = true;
        const dp = this._dummyPos[i];
        _decalPos.set(this.centre.x + dp.x, 0, this.centre.z + dp.z);
        const decal = this.ctx.decals?.spawn(DecalType.SHOCKWAVE, _decalPos, {
          radius: 2.25,
          life: 0.55,
          colorA: _shockA,
          colorB: _shockB,
          intensity: 0.48,
          width: 0.085,
          growth: 0.34,
          height: 0.025
        });
        if (decal) this._activeDecals.push({ decal, kind: 'shock' });
        this.ctx.shake?.add(0.036 * expScale, 5.2, 28);
      }
    }

    if (t >= T_GIANT_IMPACT && !this._giantImpactFxDone) {
      this._giantImpactFxDone = true;
      this.ctx.shake?.add(0.11 * expScale, 4.0, 26);
      // Strictly capped ScreenFlash <= 0.02
      this.ctx.flash?.trigger(getColor(cfg.colorBladeMid), 0.016 * expScale, 0.22);
      _decalPos.set(this.centre.x, 0, this.centre.z);
      const decal = this.ctx.decals?.spawn(DecalType.CRACK, _decalPos, {
        radius: 3.85,
        life: 3.1,
        colorA: getColor(cfg.colorBladeDeep),
        colorB: getColor(cfg.colorBladeMid),
        intensity: 0.65,
        width: 0.18,
        height: 0.015
      });
      if (decal) this._activeDecals.push({ decal, kind: 'crack' });
    }

    if (t >= T_GIANT_SHOCK_HIT && !this._giantShockFxDone) {
      this._giantShockFxDone = true;
      this.ctx.shake?.add(0.055 * expScale, 4.5, 24);
      for (let i = 0; i < 3; i++) {
        const dp = this._dummyPos[i];
        _decalPos.set(this.centre.x + dp.x, 0, this.centre.z + dp.z);
        const decal = this.ctx.decals?.spawn(DecalType.SHOCKWAVE, _decalPos, {
          radius: 2.15,
          life: 0.52,
          colorA: _shockA,
          colorB: _shockB,
          intensity: 0.52,
          width: 0.095,
          growth: 0.35,
          height: 0.026
        });
        if (decal) this._activeDecals.push({ decal, kind: 'shock' });
      }
    }

    if (this._activeDecals.length > 0 && this.ctx.decals?.active) {
      for (let i = this._activeDecals.length - 1; i >= 0; i--) {
        const entry = this._activeDecals[i];
        if (!this.ctx.decals.active.includes(entry.decal)) {
          this._activeDecals.splice(i, 1);
          continue;
        }
        const du = entry.decal.material.uniforms;
        if (entry.kind === 'crack') {
          du.uColorA.value.copy(getColor(cfg.colorBladeDeep));
          du.uColorB.value.copy(getColor(cfg.colorBladeMid));
        } else {
          du.uColorA.value.copy(_shockA);
          du.uColorB.value.copy(_shockB);
        }
      }
    }

    if (t >= T_SHATTER_START && !this._shatterFxDone) {
      this._shatterFxDone = true;
      this.ctx.shake?.add(0.048 * expScale, 4.8, 26);
    }

    /* ---- 1. Inlaid Arena Floor Rune Glow ---- */
    if (this.ctx.runes) {
      const goldPhase = smoothstep(0.06, 0.28, t) * (1.0 - smoothstep(T_GIANT_IMPACT - 0.12, T_GIANT_IMPACT + 0.18, t));
      const cyanPhase = smoothstep(T_GIANT_IMPACT - 0.05, T_GIANT_IMPACT + 0.18, t) * (1.0 - smoothstep(4.25, 5.45, t));
      if (cyanPhase > goldPhase * 0.8) {
        this.ctx.runes.setGlow(cfg.colorBladeMid, cyanPhase * 0.72 * fade);
        if (cfg.colorBladeMid !== DEFAULT_BLADES.colorBladeMid) {
          this.ctx.runes.setTint?.(cfg.colorBladeMid, clamp(cyanPhase * fade, 0, 1));
        } else {
          this.ctx.runes.setTint?.('#ffffff', 0);
        }
      } else {
        this.ctx.runes.setGlow(cfg.colorGoldMid, goldPhase * 0.92 * fade);
        if (cfg.colorGoldMid !== DEFAULT_BLADES.colorGoldMid) {
          this.ctx.runes.setTint?.(cfg.colorGoldMid, clamp(goldPhase * fade, 0, 1));
        } else {
          this.ctx.runes.setTint?.('#ffffff', 0);
        }
      }
    }

    /* ---- 2. Golden Star Sigil & 3 Dummy Lock-On Marks ---- */
    this._updateFloorSigilAndLockons(t, fade);

    /* ---- 3. 84 Spectral Swords, Volley Streak Trails & Cyan Halo Ring Ribbons ---- */
    this._updateSwordsAndStreaks(t, fade);

    /* ---- 4. Anime 8-Point Impact Star Flashes & Graphic Cyan Floor Rings ---- */
    this._updateImpacts(t, fade);

    /* ---- 5. Giant Hero Sword, Vertical Speed-Lines, Light Dome, Radial Spikes & Scalloped Floor Wave ---- */
    this._updateGiantFinale(t, fade);

    /* ---- 6. Analytic GPU Anime Particles (Flecks, Halo Motes, Shards, Release Petals) ---- */
    if (t >= 0.32 && fade > 0.004) {
      this.particlesMesh.visible = true;
      const pu = this.particlesMat.uniforms;
      pu.uShotTime.value = t;
      pu.uSizeScale.value = settings.global.particleSize;
      pu.uOpacity.value = fade * settings.global.opacity;
      pu.uIntensity.value = cfg.particleGlow;
      pu.uColorCyan.value.copy(getColor(cfg.colorBladeMid));
      pu.uColorWhite.value.copy(getColor(cfg.colorEdgeWhite));
      pu.uColorGold.value.copy(getColor(cfg.colorGoldMid));
      pu.uColorGoldHot.value.copy(getColor(cfg.colorGoldHot));
    } else {
      this.particlesMesh.visible = false;
    }

    /* ---- 7. Training Dummy Blade Cuts ('crack'), Short Cyan Tremor ('electric') & Cyan Rim ---- */
    this._updateDummies(t);

    /* ---- 8. Pooled Dynamic Lights (Tightly Controlled so Floor & Dummies Glow without Whiteout!) ---- */
    const liRaw = Math.max(0, cfg.lightIntensity);
    const liNorm = liRaw / 0.21;
    const liScale = liRaw > 0 ? liRaw * Math.pow(liNorm, 0.85) : 0;
    const liDistScale = Math.pow(Math.max(liNorm, 0.2), 0.25);

    if (this.lightMain) {
      const goldSigil = smoothstep(0.08, 0.30, t) * (1.0 - smoothstep(2.65, 2.95, t)) * 1.45;
      const volleyPulse = smoothstep(2.00, 2.25, t) * (1.0 - smoothstep(2.68, 2.88, t)) * 1.35;
      const giantSlam = t >= T_GIANT_IMPACT ? Math.exp(-(t - T_GIANT_IMPACT) * 2.2) * 2.35 : 0.0;
      const domeGlow = smoothstep(T_GIANT_IMPACT, T_GIANT_IMPACT + 0.18, t) * (1.0 - smoothstep(3.85, 4.95, t)) * 1.85;
      const shatterPulse = t >= T_SHATTER_START ? Math.exp(-(t - T_SHATTER_START) * 3.8) * 1.45 : 0.0;

      const mainInt = Math.min(3.4, goldSigil + volleyPulse + giantSlam + domeGlow + shatterPulse) * liScale * fade;
      const isCyanDom = smoothstep(1.95, 2.88, t);
      _lightPosA.set(this.centre.x, lerp(0.85, 2.05, isCyanDom), this.centre.z);
      _lightColA.copy(getColor(cfg.colorGoldMid)).lerp(getColor(cfg.colorBladeMid), isCyanDom);
      this.ctx.lights.set(this.lightMain, _lightPosA, _lightColA, mainInt, 14.5 * liDistScale, dt);
    }

    if (this.lightAccent) {
      const haloGlow = smoothstep(0.15, 0.65, t) * (1.0 - smoothstep(2.10, 2.68, t)) * 1.65;
      const releaseGlow = smoothstep(3.80, 4.15, t) * (1.0 - smoothstep(4.65, 5.95, t)) * 1.25;
      const accInt = Math.max(haloGlow, releaseGlow) * liScale * fade;
      _lightPosB.set(this.centre.x, lerp(3.8, 2.4, smoothstep(2.5, 4.0, t)), this.centre.z);
      _lightColB.copy(getColor(cfg.colorBladeMid));
      this.ctx.lights.set(this.lightAccent, _lightPosB, _lightColB, accInt, 13.5 * liDistScale, dt);
    }
  }

  onDestroy() {
    this.ctx.dummies?.resetAll?.();
    this.ctx.runes?.reset?.();
    this._activeDecals.length = 0;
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
    this.sigilGeo?.dispose();
    this.sigilMat?.dispose();
    this.lockonGeo?.dispose();
    for (const m of this.lockonMats) m.dispose();
    this.swordGeo?.dispose();
    this.swordMat?.dispose();
    this.haloRibbonGeo?.dispose();
    this.haloRibbonMat?.dispose();
    this.streakGeo?.dispose();
    this.streakMat?.dispose();
    this.starGeo?.dispose();
    this.starMat?.dispose();
    this.impactRingGeo?.dispose();
    this.impactRingMat?.dispose();
    this.giantSwordGeo?.dispose();
    this.giantSwordMat?.dispose();
    this._speedLines?.geo?.dispose();
    this.speedLinesMat?.dispose();
    this.domeGeo?.dispose();
    this.domeMat?.dispose();
    this.spikesGeo?.dispose();
    this.spikesMat?.dispose();
    this.scallopGeo?.dispose();
    this.scallopMat?.dispose();
    this._particles?.geo?.dispose();
    this.particlesMat?.dispose();
    super.dispose();
  }
}
