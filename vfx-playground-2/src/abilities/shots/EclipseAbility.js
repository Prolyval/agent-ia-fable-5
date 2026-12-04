import {
  Color,
  CylinderGeometry,
  DynamicDrawUsage,
  Euler,
  Group,
  InstancedBufferAttribute,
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
import { settings } from '../../config/settings.js';
import { Easing, clamp, lerp, saturate, smoothstep } from '../../utils/math.js';
import { getColor } from '../../utils/color.js';
import { rng } from '../../utils/rng.js';
import {
  buildAnalyticBillboardGeometry,
  buildCenteredUnitQuad,
  buildCrescentBladeGeometry,
  buildFloorQuad,
  buildPetalGeometry,
  buildPillarSpikeGeometry,
  buildSigilTextures,
  buildSlashArcGeometry,
  clearRibbonSlice,
  commitRibbonRig,
  createRibbonRig,
  setParticleQuad,
  writeRibbonSlice
} from '../../materials/shots/eclipse/EclipseGeometry.js';
import {
  createBaseFlareMaterial,
  createCrescentBladeMaterial,
  createEclipseCoronaMaterial,
  createEclipseDiscMaterial,
  createEclipseParticleMaterial,
  createFloorSigilMaterial,
  createPetalMaterial,
  createPillarDistortionMaterial,
  createPillarMaterial,
  createPillarSpikeMaterial,
  createRibbonTrailMaterial,
  createSilverMoonMaterial,
  createSlashArcMaterial
} from '../../materials/shots/eclipse/EclipseMaterials.js';

/* -------------------------------------------------------------------------- */
/* Timeline constants               */
/*   0.00s: resting arena                                               */
/*   0.15-0.45s: eclipsed moon rises, crimson corona flares,        */
/*                         silver cratered moon emerges down-left             */
/*   0.60-1.80s: 8 crimson crescent blades orbit with glowing red   */
/*                         arc ribbons; staggered slashes hit right/back/left */
/*   1.95-2.40s: blades spiral inward criss-crossing the arena,     */
/*                         2nd slash pass, Blood-Moon floor sigil ignites     */
/*   2.55-3.15s: PEAK crimson vertical pillar erupts through moon,  */
/*                         helical energy ribbons, life-drain wisps + sag     */
/*   3.30-3.75s: pillar narrows to thin crimson filament, wide      */
/*                         sweeping orbital arcs whip around eclipse          */
/*   3.60-4.35s: lush 3D crimson petals & silver moon dust drift    */
/*                         across eclipse & glowing sigil                     */
/*   linger  (4.35-6.30s): eclipse disc slides off, moon & sigil fade,        */
/*                         petals settle, dummies smoothly recover            */
/* -------------------------------------------------------------------------- */
const T_MOON_START = 0.06;
const T_BLADES_START = 0.48;
const T_SPIRAL_START = 1.82;
const T_BLADES_END = 2.62;

const T_SLASH1_RIGHT = 1.02;
const T_SLASH1_BACK = 1.35;
const T_SLASH1_LEFT = 1.68;
const T_SLASH2_RIGHT = 1.94;
const T_SLASH2_BACK = 2.08;
const T_SLASH2_LEFT = 2.22;

const T_SIGIL_START = 2.18;
const T_PILLAR_START = 2.46;
const T_PILLAR_PEAK = 2.68;
const T_PILLAR_COLLAPSE = 3.22;
const T_PILLAR_END = 3.84;

const T_ECLIPSE_PASS = 4.46;
const TOTAL_DURATION = 6.30;

const BLADE_COUNT = 8;
const BLADE_TRAIL_SEGS = 38;
const HELIX_COUNT = 4;
const HELIX_SEGS = 46;
const DRAIN_PER_DUMMY = 3;
const DRAIN_COUNT = 3 * DRAIN_PER_DUMMY;
const DRAIN_SEGS = 22;
const SLASH_ARC_COUNT = 6; // 2 slash passes x 3 dummies
const SPIKE_COUNT = 18;
const PETAL_COUNT = 64;
const PARTICLE_COUNT = 440; // 180 moon dust + 120 blade/pillar sparks + 84 dummy blood sprays + 56 drain orbs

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
const _posNext = new Vector3();
const _vel = new Vector3();
const _fwd = new Vector3();
const _up = new Vector3(0, 1, 0);
const _side = new Vector3();
const _norm = new Vector3();
const _scale = new Vector3();
const _quat = new Quaternion();
const _euler = new Euler();
const _lightPosA = new Vector3();
const _lightPosB = new Vector3();
const _lightColA = new Color();
const _lightColB = new Color();
const _decalPos = new Vector3();
const _flashCol = new Color('#ff2a3c');
const _defaultRim = new Color('#3fd8ff');
const _crimsonRim = new Color('#ff2a3c');
const _curRim = new Color();
const _crimsonDecalA = new Color('#b80018');
const _crimsonDecalB = new Color('#ff6b78');

/**
 * 06 — Blood Eclipse (`eclipse`).
 */
export class EclipseAbility extends ShotAbility {
  constructor(context) {
    super('eclipse', context, TOTAL_DURATION);
  }

  createShaders() {
    this.root = new Group();
    this.root.name = 'BloodEclipseRoot';
    this.root.layers.set(LAYER.VFX);
    this.group.add(this.root);

    this.unitQuadGeo = buildCenteredUnitQuad();

    /* ---- 1. Blood-Moon Ritual Floor Sigil ---- */
    const { sigilTex, glowTex } = buildSigilTextures();
    this.sigilTex = sigilTex;
    this.sigilGlowTex = glowTex;
    this.sigilGeo = buildFloorQuad(9.1);
    this.sigilMat = createFloorSigilMaterial(sigilTex, glowTex);
    this.sigilMesh = new Mesh(this.sigilGeo, this.sigilMat);
    this.sigilMesh.position.set(0, 0.022, 0);
    this.sigilMesh.layers.set(LAYER.VFX);
    this.sigilMesh.renderOrder = 5;
    this.sigilMesh.frustumCulled = false;
    this.root.add(this.sigilMesh);

    /* ---- 2. Eclipsed Blood Moon Assembly (3D Cratered Moon + Black Disc + Corona) ---- */
    this.moonSphereGeo = new SphereGeometry(1.0, 48, 32);
    this.moonSphereMat = createSilverMoonMaterial();
    this.moonSphereMesh = new Mesh(this.moonSphereGeo, this.moonSphereMat);
    this.moonSphereMesh.layers.set(LAYER.VFX);
    this.moonSphereMesh.renderOrder = 6;
    this.moonSphereMesh.frustumCulled = false;
    this.root.add(this.moonSphereMesh);

    this.eclipseDiscMat = createEclipseDiscMaterial();
    this.eclipseDiscMesh = new Mesh(this.unitQuadGeo, this.eclipseDiscMat);
    this.eclipseDiscMesh.layers.set(LAYER.VFX);
    this.eclipseDiscMesh.renderOrder = 7;
    this.eclipseDiscMesh.frustumCulled = false;
    this.root.add(this.eclipseDiscMesh);

    this.eclipseCoronaMat = createEclipseCoronaMaterial();
    this.eclipseCoronaMesh = new Mesh(this.unitQuadGeo, this.eclipseCoronaMat);
    this.eclipseCoronaMesh.layers.set(LAYER.VFX);
    this.eclipseCoronaMesh.renderOrder = 8;
    this.eclipseCoronaMesh.frustumCulled = false;
    this.root.add(this.eclipseCoronaMesh);

    /* ---- 3. Orbiting & Inward-Slashing Crimson Crescent Blades + Ribbon Trails ---- */
    this.bladeTrailRig = createRibbonRig(BLADE_COUNT, BLADE_TRAIL_SEGS);
    this.bladeTrailMat = createRibbonTrailMaterial({
      glow: 0.94,
      coreSharp: 28.0,
      coreMix: 0.36,
      flowSpeed: 4.4
    });
    this.bladeTrailMesh = new Mesh(this.bladeTrailRig.geo, this.bladeTrailMat);
    this.bladeTrailMesh.layers.set(LAYER.VFX);
    this.bladeTrailMesh.renderOrder = 9;
    this.bladeTrailMesh.frustumCulled = false;
    this.root.add(this.bladeTrailMesh);

    this.bladeGeo = buildCrescentBladeGeometry(28);
    this._bladeData = new Float32Array(BLADE_COUNT * 4);
    this._bladeDataAttr = new InstancedBufferAttribute(this._bladeData, 4);
    this._bladeDataAttr.setUsage(DynamicDrawUsage);
    this.bladeGeo.setAttribute('aBladeData', this._bladeDataAttr);

    this.bladeMat = createCrescentBladeMaterial();
    this.bladeMesh = new InstancedMesh(this.bladeGeo, this.bladeMat, BLADE_COUNT);
    this.bladeMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.bladeMesh.layers.set(LAYER.VFX);
    this.bladeMesh.renderOrder = 10;
    this.bladeMesh.frustumCulled = false;
    this.root.add(this.bladeMesh);

    this._blades = Array.from({ length: BLADE_COUNT }, () => ({
      ang0: 0,
      yBase: 1.5,
      yAmp: 0.45,
      yPhase: 0,
      rBias: 0,
      tSpawn: 0.5,
      scale: 0.9,
      rollBias: 0,
      spiralSign: 1,
      spiralLift: 0,
      seed: 0
    }));

    /* ---- 4. Layered Vertical Crimson Light Pillar + Distortion + Base Flare ---- */
    this.pillarGeo = new CylinderGeometry(1.0, 1.0, 16.0, 36, 1, true);
    this.pillarGeo.translate(0, 8.0, 0);

    this.pillarOuterMat = createPillarMaterial(2);
    this.pillarOuterMesh = new Mesh(this.pillarGeo, this.pillarOuterMat);
    this.pillarOuterMesh.layers.set(LAYER.VFX);
    this.pillarOuterMesh.renderOrder = 10;
    this.pillarOuterMesh.frustumCulled = false;
    this.root.add(this.pillarOuterMesh);

    this.pillarMidMat = createPillarMaterial(1);
    this.pillarMidMesh = new Mesh(this.pillarGeo, this.pillarMidMat);
    this.pillarMidMesh.layers.set(LAYER.VFX);
    this.pillarMidMesh.renderOrder = 11;
    this.pillarMidMesh.frustumCulled = false;
    this.root.add(this.pillarMidMesh);

    this.pillarCoreMat = createPillarMaterial(0);
    this.pillarCoreMesh = new Mesh(this.pillarGeo, this.pillarCoreMat);
    this.pillarCoreMesh.layers.set(LAYER.VFX);
    this.pillarCoreMesh.renderOrder = 12;
    this.pillarCoreMesh.frustumCulled = false;
    this.root.add(this.pillarCoreMesh);

    this.pillarDistortMat = createPillarDistortionMaterial();
    this.pillarDistortMesh = new Mesh(this.pillarGeo, this.pillarDistortMat);
    this.pillarDistortMesh.layers.set(LAYER.DISTORTION);
    this.pillarDistortMesh.frustumCulled = false;
    this.root.add(this.pillarDistortMesh);

    this.baseFlareGeo = buildFloorQuad(3.1);
    this.baseFlareMat = createBaseFlareMaterial();
    this.baseFlareMesh = new Mesh(this.baseFlareGeo, this.baseFlareMat);
    this.baseFlareMesh.position.set(0, 0.035, 0);
    this.baseFlareMesh.layers.set(LAYER.VFX);
    this.baseFlareMesh.renderOrder = 11;
    this.baseFlareMesh.frustumCulled = false;
    this.root.add(this.baseFlareMesh);

    /* ---- 5. Swirling Helical & Sweeping Pillar Energy Ribbons ---- */
    this.helixRig = createRibbonRig(HELIX_COUNT, HELIX_SEGS);
    this.helixMat = createRibbonTrailMaterial({
      glow: 0.92,
      coreSharp: 24.0,
      coreMix: 0.44,
      flowSpeed: 5.2
    });
    this.helixMesh = new Mesh(this.helixRig.geo, this.helixMat);
    this.helixMesh.layers.set(LAYER.VFX);
    this.helixMesh.renderOrder = 12;
    this.helixMesh.frustumCulled = false;
    this.root.add(this.helixMesh);

    this._helices = Array.from({ length: HELIX_COUNT }, () => ({
      ang0: 0,
      dir: 1,
      turns: 2.2,
      rBase: 0.9,
      rSweep: 2.6,
      hMax: 12.0,
      width: 0.16,
      tiltX: 0,
      tiltZ: 0
    }));

    /* ---- 6. Upward-Shooting Base Eruption Spikes ---- */
    this.spikeGeo = buildPillarSpikeGeometry();
    this.spikeMat = createPillarSpikeMaterial();
    this.spikeMesh = new InstancedMesh(this.spikeGeo, this.spikeMat, SPIKE_COUNT);
    this.spikeMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.spikeMesh.layers.set(LAYER.VFX);
    this.spikeMesh.renderOrder = 12;
    this.spikeMesh.frustumCulled = false;
    this.root.add(this.spikeMesh);

    this._spikes = Array.from({ length: SPIKE_COUNT }, () => ({
      dir: new Vector3(0, 1, 0),
      quat: new Quaternion(),
      r0: 0.2,
      len: 1.8,
      width: 1.0,
      phase: 0
    }));

    /* ---- 7. Local Dummy Slash-Arc VFX & Life-Drain Wisp Ribbons ---- */
    this.slashArcGeo = buildSlashArcGeometry(24);
    this._slashData = new Float32Array(SLASH_ARC_COUNT * 4);
    this._slashDataAttr = new InstancedBufferAttribute(this._slashData, 4);
    this._slashDataAttr.setUsage(DynamicDrawUsage);
    this.slashArcGeo.setAttribute('aSlashData', this._slashDataAttr);

    this.slashArcMat = createSlashArcMaterial();
    this.slashArcMesh = new InstancedMesh(this.slashArcGeo, this.slashArcMat, SLASH_ARC_COUNT);
    this.slashArcMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.slashArcMesh.layers.set(LAYER.VFX);
    this.slashArcMesh.renderOrder = 13;
    this.slashArcMesh.frustumCulled = false;
    this.root.add(this.slashArcMesh);

    this._slashArcs = Array.from({ length: SLASH_ARC_COUNT }, () => ({
      dummyName: 'right',
      t0: 1.0,
      dur: 0.34,
      yOff: 1.85,
      tiltX: 0.55,
      tiltZ: 0.45,
      yaw: 0,
      radius: 1.25,
      seed: 0
    }));

    this.drainRig = createRibbonRig(DRAIN_COUNT, DRAIN_SEGS);
    this.drainMat = createRibbonTrailMaterial({
      glow: 0.86,
      coreSharp: 20.0,
      coreMix: 0.28,
      flowSpeed: 6.2
    });
    this.drainMesh = new Mesh(this.drainRig.geo, this.drainMat);
    this.drainMesh.layers.set(LAYER.VFX);
    this.drainMesh.renderOrder = 13;
    this.drainMesh.frustumCulled = false;
    this.root.add(this.drainMesh);

    this._drains = Array.from({ length: DRAIN_COUNT }, () => ({
      dummyName: 'right',
      yStart: 1.75,
      yEnd: 2.1,
      arcLift: 0.5,
      sideBow: 0.4,
      phase: 0,
      width: 0.065
    }));

    /* ---- 8. 96 Instanced 3D Velvet Crimson Rose Petals ---- */
    this.petalGeo = buildPetalGeometry(6, 4);
    this._petalData = new Float32Array(PETAL_COUNT * 4);
    this._petalDataAttr = new InstancedBufferAttribute(this._petalData, 4);
    this._petalDataAttr.setUsage(DynamicDrawUsage);
    this.petalGeo.setAttribute('aPetalData', this._petalDataAttr);

    this.petalMat = createPetalMaterial();
    this.petalMesh = new InstancedMesh(this.petalGeo, this.petalMat, PETAL_COUNT);
    this.petalMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.petalMesh.layers.set(LAYER.VFX);
    this.petalMesh.renderOrder = 14;
    this.petalMesh.frustumCulled = false;
    this.root.add(this.petalMesh);

    this._petals = Array.from({ length: PETAL_COUNT }, () => ({
      tStart: 3.3,
      life: 2.6,
      sx: 0, sy: 2.5, sz: 0,
      vx: 0, vy: 0.4, vz: 0,
      drag: 1.2,
      fallSpeed: 0.45,
      flutterAmp: 0.3,
      flutterFreq: 2.2,
      scaleX: 0.28,
      scaleY: 0.34,
      rx: 0, ry: 0, rz: 0,
      spinX: 0, spinY: 0, spinZ: 0,
      seed: 0,
      tintVar: 0
    }));

    /* ---- 9. 440 Analytic GPU Particles (Moon Dust, Sparks, Dummy Blood Spray, Drain) ---- */
    this._particles = buildAnalyticBillboardGeometry(PARTICLE_COUNT);
    this.particleMat = createEclipseParticleMaterial();
    this.particleMesh = new Mesh(this._particles.geo, this.particleMat);
    this.particleMesh.layers.set(LAYER.VFX);
    this.particleMesh.renderOrder = 15;
    this.particleMesh.frustumCulled = false;
    this.root.add(this.particleMesh);

    this.lightMain = null;
    this.lightAccent = null;
    this._resetVisualState();
  }

  get instanceCount() {
    let n = 0;
    if (this.bladeMesh?.visible) n += BLADE_COUNT;
    if (this.spikeMesh?.visible) n += SPIKE_COUNT;
    if (this.slashArcMesh?.visible) n += SLASH_ARC_COUNT;
    if (this.petalMesh?.visible) n += PETAL_COUNT;
    if (this.particleMesh?.visible) n += PARTICLE_COUNT;
    return n;
  }

  _resetVisualState() {
    this.sigilMesh.visible = false;
    this.moonSphereMesh.visible = false;
    this.eclipseDiscMesh.visible = false;
    this.eclipseCoronaMesh.visible = false;
    this.bladeTrailMesh.visible = false;
    this.bladeMesh.visible = false;
    this.pillarOuterMesh.visible = false;
    this.pillarMidMesh.visible = false;
    this.pillarCoreMesh.visible = false;
    this.pillarDistortMesh.visible = false;
    this.baseFlareMesh.visible = false;
    this.helixMesh.visible = false;
    this.spikeMesh.visible = false;
    this.slashArcMesh.visible = false;
    this.drainMesh.visible = false;
    this.petalMesh.visible = false;
    this.particleMesh.visible = false;

    for (let i = 0; i < BLADE_COUNT; i++) this.bladeMesh.setMatrixAt(i, _zeroMat);
    this.bladeMesh.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < SPIKE_COUNT; i++) this.spikeMesh.setMatrixAt(i, _zeroMat);
    this.spikeMesh.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < SLASH_ARC_COUNT; i++) this.slashArcMesh.setMatrixAt(i, _zeroMat);
    this.slashArcMesh.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < PETAL_COUNT; i++) this.petalMesh.setMatrixAt(i, _zeroMat);
    this.petalMesh.instanceMatrix.needsUpdate = true;
  }

  _getDummyLocalXZ(name) {
    const root = this.ctx.dummies?.get?.(name);
    if (!root) return DEFAULT_DUMMIES[name];
    return {
      x: root.position.x - this.centre.x,
      z: root.position.z - this.centre.z
    };
  }

  /**
   * Analytical 3D trajectory of crescent blade `b` at any time `t`.
   * Orbiting ring ->
   * dramatic inward criss-crossing 3D spiral converging at centre!
   */
  _evalBladePos(b, t, out) {
    const dtOrbit = Math.max(0, t - T_BLADES_START);
    // Accelerating angular orbit (counter-clockwise / sweeping across front cleanly)
    const angOrbit = b.ang0 + dtOrbit * 2.55 + 0.42 * dtOrbit * dtOrbit;

    // Slight elliptical wave + vertical tilt so orbiting ring reads with lush 3D depth!
    const rBase = 4.68 + b.rBias + Math.sin(angOrbit * 2.0 + b.yPhase) * 0.24;
    const yOrbit = b.yBase + Math.sin(angOrbit + b.yPhase) * b.yAmp + Math.cos(dtOrbit * 3.1 + b.seed * 6.28) * 0.14;

    if (t <= T_SPIRAL_START) {
      // Gentle materialisation radial slide-in from r + 0.45 m
      const matU = smoothstep(b.tSpawn, b.tSpawn + 0.28, t);
      const r = lerp(rBase + 0.42, rBase, Easing.outCubic(matU));
      out.set(Math.cos(angOrbit) * r, yOrbit, Math.sin(angOrbit) * r);
      return out;
    }

    // Inward criss-crossing 3D spiral convergence
    const spU = saturate((t - T_SPIRAL_START) / (T_BLADES_END - 0.04 - T_SPIRAL_START));
    const spEase = Easing.inOutQuad(spU);

    // Extra rapid inward angular whip + alternating figure-eight cross-dive!
    const whipAng = angOrbit + b.spiralSign * (spU * 2.35 + spU * spU * 2.45);
    // Alternating blades dive sharply across the centre then whip back before converging
    const crossDip = Math.sin(spU * Math.PI) * 1.15 * (b.spiralSign > 0 ? 1.0 : -0.75);
    const rSpiral = Math.max(0.08, lerp(rBase, 0.12, spEase) - crossDip * 0.65);

    const archY = Math.sin(spU * Math.PI) * b.spiralLift;
    const ySpiral = lerp(yOrbit, 1.25, spEase) + archY;

    out.set(Math.cos(whipAng) * rSpiral, clamp(ySpiral, 0.42, 3.65), Math.sin(whipAng) * rSpiral);
    return out;
  }

  _initDeterministicData() {
    const dRight = this._getDummyLocalXZ('right');
    const dBack = this._getDummyLocalXZ('back');
    const dLeft = this._getDummyLocalXZ('left');
    const moonY = this.config.moonHeight;

    /* ---- 1. 8 Orbiting Crimson Crescent Blades ---- */
    for (let i = 0; i < BLADE_COUNT; i++) {
      const b = this._blades[i];
      b.ang0 = (i / BLADE_COUNT) * Math.PI * 2 + 0.22;
      b.yBase = 1.48 + (i % 2 === 0 ? 0.22 : -0.18) + (rng.random() - 0.5) * 0.14;
      b.yAmp = 0.28 + rng.random() * 0.20;
      b.yPhase = (i / BLADE_COUNT) * Math.PI * 2 + 0.65;
      b.rBias = (i % 2 === 0 ? 0.22 : -0.20) + (rng.random() - 0.5) * 0.12;
      b.tSpawn = T_BLADES_START + (i % 4) * 0.045 + rng.random() * 0.04;
      b.scale = 0.92 + rng.random() * 0.24;
      // Sleek orbital bank so luminous energy crescents slice cleanly around the 360° ring!
      b.rollBias = (i % 2 === 0 ? 0.44 : -0.38) + (rng.random() - 0.5) * 0.16;
      b.spiralSign = i % 2 === 0 ? 1 : -1;
      b.spiralLift = (i % 3 === 0 ? 0.88 : i % 3 === 1 ? -0.32 : 0.42);
      b.seed = rng.random();
    }

    /* ---- 2. 4 Tight Swirling Crimson Pillar Energy Ribbons (NO spherical cage!) ---- */
    for (let i = 0; i < HELIX_COUNT; i++) {
      const h = this._helices[i];
      h.ang0 = (i / HELIX_COUNT) * Math.PI * 2 + 0.42;
      h.dir = i % 2 === 0 ? 1 : -1;
      h.turns = 1.65 + rng.random() * 0.85;
      h.rBase = 0.42 + (i % 2) * 0.24 + rng.random() * 0.10;
      h.rSweep = (i < 2 ? 1.48 : 0.92) + rng.random() * 0.28;
      h.hMax = 9.2 + rng.random() * 3.6;
      h.width = i < 2 ? 0.22 : 0.13;
      h.tiltX = (rng.random() - 0.5) * 0.42;
      h.tiltZ = (rng.random() - 0.5) * 0.42;
    }

    /* ---- 3. 18 Upward-Shooting Pillar Base Eruption Spikes ---- */
    for (let i = 0; i < SPIKE_COUNT; i++) {
      const sp = this._spikes[i];
      const az = (i / SPIKE_COUNT) * Math.PI * 2 + (rng.random() - 0.5) * 0.22;
      const tiltOut = 0.16 + rng.random() * 0.52;
      const sT = Math.sin(tiltOut);
      const cT = Math.cos(tiltOut);
      sp.dir.set(Math.cos(az) * sT, cT, Math.sin(az) * sT).normalize();
      sp.quat.setFromUnitVectors(_up, sp.dir);
      sp.r0 = 0.16 + rng.random() * 0.34;
      sp.len = 1.15 + rng.random() * 1.65;
      sp.width = 0.65 + rng.random() * 0.50;
      sp.phase = rng.random() * Math.PI * 2;
    }

    /* ---- 4. 6 Local Dummy Impact Slash-Arcs (2 staggered passes x 3 dummies) ---- */
    const slashSpecs = [
      { name: 'right', t0: T_SLASH1_RIGHT, yOff: 1.82, tiltX: 0.52, tiltZ: 0.48, yaw: 0.45 },
      { name: 'back',  t0: T_SLASH1_BACK,  yOff: 1.90, tiltX: -0.44, tiltZ: 0.56, yaw: 1.40 },
      { name: 'left',  t0: T_SLASH1_LEFT,  yOff: 1.78, tiltX: 0.48, tiltZ: -0.52, yaw: -0.55 },
      { name: 'right', t0: T_SLASH2_RIGHT, yOff: 1.56, tiltX: -0.56, tiltZ: -0.44, yaw: 2.35 },
      { name: 'back',  t0: T_SLASH2_BACK,  yOff: 1.62, tiltX: 0.52, tiltZ: -0.48, yaw: -1.15 },
      { name: 'left',  t0: T_SLASH2_LEFT,  yOff: 1.68, tiltX: -0.50, tiltZ: 0.50, yaw: 0.85 }
    ];
    for (let i = 0; i < SLASH_ARC_COUNT; i++) {
      const s = this._slashArcs[i];
      const sp = slashSpecs[i];
      s.dummyName = sp.name;
      s.t0 = sp.t0;
      s.dur = 0.38;
      s.yOff = sp.yOff;
      s.tiltX = sp.tiltX;
      s.tiltZ = sp.tiltZ;
      s.yaw = sp.yaw;
      s.radius = 1.28 + (i >= 3 ? 0.18 : 0);
      s.seed = rng.random();
    }

    /* ---- 5. 9 Life-Drain Energy Wisps (3 tendrils per dummy -> central pillar) ---- */
    const dNames = ['right', 'back', 'left'];
    for (let di = 0; di < 3; di++) {
      for (let k = 0; k < DRAIN_PER_DUMMY; k++) {
        const idx = di * DRAIN_PER_DUMMY + k;
        const dr = this._drains[idx];
        dr.dummyName = dNames[di];
        dr.yStart = 1.48 + k * 0.34;
        dr.yEnd = 1.25 + k * 0.78 + rng.random() * 0.35;
        dr.arcLift = 0.32 + k * 0.24;
        dr.sideBow = (k === 0 ? -0.55 : k === 1 ? 0.12 : 0.62) * (di === 1 ? -1 : 1);
        dr.phase = idx * 1.15 + rng.random() * 2.0;
        dr.width = 0.055 + (k === 1 ? 0.022 : 0.0);
      }
    }

    /* ---- 6. 64 Instanced 3D Velvet Crimson Rose Petals ---- */
    for (let i = 0; i < PETAL_COUNT; i++) {
      const p = this._petals[i];
      const isEarly = i < 10; // first petals drifting out during peak pillar
      const isHeroEclipse = i >= 10 && i < 36; // hero petals framing the dark eclipse disc & upper centre
      p.seed = rng.random();
      p.tintVar = rng.random();

      if (isEarly) {
        const ang = rng.random() * Math.PI * 2;
        const r0 = 0.30 + rng.random() * 0.85;
        p.tStart = 2.90 + rng.random() * 0.42;
        p.life = 2.45 + rng.random() * 1.25;
        p.sx = Math.cos(ang) * r0;
        p.sy = 1.6 + rng.random() * 2.4;
        p.sz = Math.sin(ang) * r0;
        p.vx = Math.cos(ang) * (0.95 + rng.random() * 1.45);
        p.vy = 0.40 + rng.random() * 0.75;
        p.vz = Math.sin(ang) * (0.95 + rng.random() * 1.45);
      } else if (isHeroEclipse) {
        // Gracefully spaced around & in front of the eclipsed moon from all 360° angles!
        const ang = ((i - 10) / 26) * Math.PI * 2 + (rng.random() - 0.5) * 0.40;
        const r0 = 0.25 + rng.random() * 1.65;
        p.tStart = 3.26 + rng.random() * 0.52;
        p.life = 2.55 + rng.random() * 1.15;
        p.sx = Math.cos(ang) * r0;
        p.sy = moonY - 0.75 + rng.random() * 2.35;
        p.sz = Math.sin(ang) * r0;
        const spd = 1.05 + rng.random() * 1.95;
        p.vx = Math.cos(ang) * spd;
        p.vy = 0.10 + rng.random() * 0.55;
        p.vz = Math.sin(ang) * spd;
      } else {
        // Arena-wide fluttering petals drifting over dummies & crimson floor sigil
        const ang = rng.random() * Math.PI * 2;
        const r0 = 0.55 + Math.pow(rng.random(), 0.70) * 3.55;
        p.tStart = 3.36 + rng.random() * 0.82;
        p.life = 2.25 + rng.random() * 1.25;
        p.sx = Math.cos(ang) * r0;
        p.sy = 1.55 + rng.random() * 3.40;
        p.sz = Math.sin(ang) * r0;
        const spd = 0.85 + rng.random() * 1.95;
        p.vx = Math.cos(ang) * spd;
        p.vy = 0.02 + rng.random() * 0.40;
        p.vz = Math.sin(ang) * spd;
      }

      p.drag = 1.05 + rng.random() * 0.55;
      p.fallSpeed = 0.42 + rng.random() * 0.44;
      p.flutterAmp = 0.20 + rng.random() * 0.36;
      p.flutterFreq = 1.6 + rng.random() * 1.8;

      const sz = isHeroEclipse ? (0.19 + rng.random() * 0.15) : (0.15 + rng.random() * 0.15);
      p.scaleX = sz * (0.86 + rng.random() * 0.28);
      p.scaleY = sz * (1.02 + rng.random() * 0.26);

      p.rx = rng.random() * Math.PI * 2;
      p.ry = rng.random() * Math.PI * 2;
      p.rz = rng.random() * Math.PI * 2;
      p.spinX = (rng.random() - 0.5) * 3.0;
      p.spinY = (rng.random() - 0.5) * 3.4;
      p.spinZ = (rng.random() - 0.5) * 2.6;
    }

    /* ---- 7. 440 Analytic GPU Particles (Moon Dust + Sparks + Dummy Blood + Drain Orbs) ---- */
    {
      const buf = this._particles;
      let pi = 0;

      // Group A (0..179): 180 Crisp Twinkling Silver Moon Dust & Crimson Release Embers
      for (let i = 0; i < 180; i++, pi++) {
        const ang = rng.random() * Math.PI * 2;
        const isMoonHalo = i < 110;
        const r = isMoonHalo ? (0.15 + Math.pow(rng.random(), 0.72) * 2.35) : (0.55 + Math.pow(rng.random(), 0.75) * 4.3);
        const sx = Math.cos(ang) * r;
        const sy = isMoonHalo ? (moonY - 1.35 + rng.random() * 3.05) : (0.75 + rng.random() * 3.75);
        const sz = Math.sin(ang) * r;

        const outSpd = 0.14 + rng.random() * 0.42;
        const vx = Math.cos(ang) * outSpd;
        const vy = -0.24 - rng.random() * 0.42;
        const vz = Math.sin(ang) * outSpd;

        const t0 = 3.24 + rng.random() * 1.08;
        const life = 2.05 + rng.random() * 1.45;
        const size = 0.036 + rng.random() * 0.032;
        const seed = rng.random();
        const driftAmp = 0.14 + rng.random() * 0.26;
        const colVar = rng.random();

        setParticleQuad(buf, pi, sx, sy, sz, vx, vy, vz, t0, life, size, seed, 0.0, driftAmp, 1.0, colVar);
      }

      // Group B (180..299): 120 Crimson Blade Slash Sparks & Pillar Eruption Embers
      for (let i = 0; i < 120; i++, pi++) {
        const isBladePhase = i < 42;
        if (isBladePhase) {
          // Sparks shedding off inward-spiralling blades
          const ang = rng.random() * Math.PI * 2;
          const r = 1.4 + rng.random() * 3.4;
          const sx = Math.cos(ang) * r;
          const sy = 1.0 + rng.random() * 1.65;
          const sz = Math.sin(ang) * r;
          const tangSpd = 2.0 + rng.random() * 3.2;
          const vx = -Math.sin(ang) * tangSpd + (rng.random() - 0.5) * 1.2;
          const vy = 0.4 + rng.random() * 1.6;
          const vz = Math.cos(ang) * tangSpd + (rng.random() - 0.5) * 1.2;
          const t0 = 1.55 + rng.random() * 0.95;
          const life = 0.55 + rng.random() * 0.65;
          const size = 0.038 + rng.random() * 0.036;
          setParticleQuad(buf, pi, sx, sy, sz, vx, vy, vz, t0, life, size, rng.random(), 1.0, -2.4, 2.2, rng.random());
        } else {
          // Fiery crimson upward-shooting pillar sparks & embers
          const ang = rng.random() * Math.PI * 2;
          const r = 0.16 + Math.pow(rng.random(), 0.78) * 1.15;
          const sx = Math.cos(ang) * r;
          const sy = 0.15 + rng.random() * 0.85;
          const sz = Math.sin(ang) * r;
          const outSpd = 0.65 + rng.random() * 1.85;
          const vx = Math.cos(ang) * outSpd;
          const vy = 2.6 + rng.random() * 5.0;
          const vz = Math.sin(ang) * outSpd;
          const t0 = T_PILLAR_START + 0.08 + rng.random() * 1.05;
          const life = 0.72 + rng.random() * 0.82;
          const size = 0.036 + rng.random() * 0.036;
          setParticleQuad(buf, pi, sx, sy, sz, vx, vy, vz, t0, life, size, rng.random(), 1.0, -1.6, 2.8, rng.random());
        }
      }

      // Group C (300..383): 84 Local Dummy Blood-Red Spark Sprays (14 sparks x 6 slash hits!)
      const dummyHitMap = [
        { pos: dRight, t0: T_SLASH1_RIGHT },
        { pos: dBack,  t0: T_SLASH1_BACK },
        { pos: dLeft,  t0: T_SLASH1_LEFT },
        { pos: dRight, t0: T_SLASH2_RIGHT },
        { pos: dBack,  t0: T_SLASH2_BACK },
        { pos: dLeft,  t0: T_SLASH2_LEFT }
      ];
      for (let hi = 0; hi < dummyHitMap.length; hi++) {
        const hit = dummyHitMap[hi];
        const outAng = Math.atan2(hit.pos.z, hit.pos.x);
        for (let k = 0; k < 14; k++, pi++) {
          const az = outAng + (rng.random() - 0.5) * 2.8;
          const spd = 2.4 + rng.random() * 4.6;
          const sx = hit.pos.x + (rng.random() - 0.5) * 0.40;
          const sy = 1.45 + rng.random() * 0.95;
          const sz = hit.pos.z + (rng.random() - 0.5) * 0.40;
          const vx = Math.cos(az) * spd;
          const vy = 1.2 + rng.random() * 3.1;
          const vz = Math.sin(az) * spd;
          const t0 = hit.t0 + rng.random() * 0.07;
          const life = 0.45 + rng.random() * 0.52;
          const size = 0.055 + rng.random() * 0.055;
          setParticleQuad(buf, pi, sx, sy, sz, vx, vy, vz, t0, life, size, rng.random(), 2.0, -6.2, 2.4, rng.random());
        }
      }

      // Group D (384..439): 56 Sleek Crimson Life-Drain Motes flowing from each dummy into the central pillar!
      const drainSources = [dRight, dBack, dLeft];
      for (let i = 0; i < 56; i++, pi++) {
        const src = drainSources[i % 3];
        const sx = src.x + (rng.random() - 0.5) * 0.32;
        const sy = 1.45 + rng.random() * 0.85;
        const sz = src.z + (rng.random() - 0.5) * 0.32;
        // Target point inside the vertical crimson pillar
        const tx = (rng.random() - 0.5) * 0.24;
        const ty = 1.25 + rng.random() * 2.15;
        const tz = (rng.random() - 0.5) * 0.24;
        const t0 = T_PILLAR_START + 0.12 + rng.random() * 0.96;
        const life = 0.52 + rng.random() * 0.44;
        const size = 0.030 + rng.random() * 0.024;
        setParticleQuad(buf, pi, sx, sy, sz, tx, ty, tz, t0, life, size, rng.random(), 3.0, 0.0, 2.1, rng.random());
      }

      buf.geo.attributes.aStart.needsUpdate = true;
      buf.geo.attributes.aVel.needsUpdate = true;
      buf.geo.attributes.aParams.needsUpdate = true;
      buf.geo.attributes.aExtra.needsUpdate = true;
    }
  }

  onSpawn() {
    this.duration = TOTAL_DURATION * settings.global.lifetime;
    this.root.position.copy(this.centre);

    this.lightMain = this.ctx.lights.acquire();
    this.lightAccent = this.ctx.lights.acquire();

    this._slashFxFired = [false, false, false, false, false, false];
    this._pillarPeakFired = false;

    this._initDeterministicData();
    this._resetVisualState();

    // Schedule deterministic staggered dummy impacts:
    //   Pass 1 (orbiting crescent blades): right (1.02s), back (1.35s), left (1.68s) — strong tangential slashes!
    //   Pass 2 (inward spiral slashes):    right (1.94s), back (2.08s), left (2.22s) — sharp inward-pulling slashes!
    //   Pillar ignition shock:             all (2.66s) — outward crimson burst knockback!
    const dummies = this.ctx.dummies;
    if (dummies?.hit) {
      const pass1 = [
        { name: 'right', time: T_SLASH1_RIGHT, twist: 0.42 },
        { name: 'back',  time: T_SLASH1_BACK,  twist: -0.40 },
        { name: 'left',  time: T_SLASH1_LEFT,  twist: 0.42 }
      ];
      for (const h of pass1) {
        const dPos = this._getDummyLocalXZ(h.name);
        const dist = Math.max(0.001, Math.hypot(dPos.x, dPos.z));
        // Tangential + slightly outward slash recoil matching orbiting blade sweep!
        const outX = dPos.x / dist;
        const outZ = dPos.z / dist;
        const tanX = -outZ;
        const tanZ = outX;
        dummies.hit(h.name, {
          time: h.time,
          strength: 0.96,
          dir: { x: tanX * 0.78 + outX * 0.62, z: tanZ * 0.78 + outZ * 0.62 },
          stiffness: 110,
          damping: 0.26,
          twist: h.twist,
          flashColor: '#ff2a3c',
          flashIntensity: 1.75
        });
      }

      const pass2 = [
        { name: 'right', time: T_SLASH2_RIGHT, twist: -0.46 },
        { name: 'back',  time: T_SLASH2_BACK,  twist: 0.44 },
        { name: 'left',  time: T_SLASH2_LEFT,  twist: -0.46 }
      ];
      for (const h of pass2) {
        const dPos = this._getDummyLocalXZ(h.name);
        const dist = Math.max(0.001, Math.hypot(dPos.x, dPos.z));
        // Inward spiral slash pulls slightly inward + counter-tangential!
        const inX = -dPos.x / dist;
        const inZ = -dPos.z / dist;
        const tanX = dPos.z / dist;
        const tanZ = -dPos.x / dist;
        dummies.hit(h.name, {
          time: h.time,
          strength: 1.08,
          dir: { x: inX * 0.65 + tanX * 0.76, z: inZ * 0.65 + tanZ * 0.76 },
          stiffness: 105,
          damping: 0.24,
          twist: h.twist,
          flashColor: '#ff2a3c',
          flashIntensity: 1.85
        });
      }

      // Pillar eruption pulse shaking all three dummies right as the blood pillar erupts!
      dummies.hit('all', {
        time: T_PILLAR_PEAK,
        strength: 0.72,
        stiffness: 78,
        damping: 0.30,
        flashColor: '#ff1828',
        flashIntensity: 0.74
      });
    }
  }

  _updateMoonAndEclipse(t) {
    const cfg = this.config;
    const active = t >= T_MOON_START && t <= 6.12;
    this.moonSphereMesh.visible = active;
    this.eclipseDiscMesh.visible = active;
    this.eclipseCoronaMesh.visible = active;
    if (!active) return;

    const targetY = cfg.moonHeight;
    const baseR = cfg.moonRadius;

    // 0.06..0.72 s: eclipse rises cleanly from upper horizon into its iconic hover height
    const riseU = Easing.outCubic(saturate((t - T_MOON_START) / 0.64));
    const curY = lerp(targetY - 0.85, targetY, riseU);

    const bottomFade = lerp(-0.18, -1.65, smoothstep(0.08, 0.52, t));

    const fadeIn = smoothstep(T_MOON_START, 0.22, t);
    const passU = Easing.inOutCubic(saturate((t - T_ECLIPSE_PASS) / 1.48));
    const lateDim = lerp(1.0, 0.72, smoothstep(3.80, 4.38, t));
    const discFadeOut = (1.0 - smoothstep(4.85, 5.88, t));
    const moonFadeOut = (1.0 - smoothstep(5.05, 6.08, t));

    // Eclipse disc slides smoothly up-right as the eclipse passes post!
    const slideX = passU * 1.18;
    const slideY = passU * 0.44;

    const moonReveal = smoothstep(0.36, 0.90, t);
    const moonOffX = lerp(-0.34, -0.54, Easing.outCubic(saturate((t - 0.34) / 0.68))) * baseR;
    const moonOffY = lerp(-0.10, -0.22, Easing.outCubic(saturate((t - 0.34) / 0.68))) * baseR;

    const colCore = getColor(cfg.colorCore);
    const colCrimson = getColor(cfg.colorCrimson);
    const colDeep = getColor(cfg.colorDeep);

    // 1. 3D Silver Cratered Moon Sphere (strictly behind black eclipse disc at depth 6.95!)
    this.moonSphereMesh.position.set(0, curY, 0);
    {
      const u = this.moonSphereMat.uniforms;
      u.uShotTime.value = t;
      u.uRadius.value = baseR * 1.07;
      u.uDepthOffset.value = 6.95;
      u.uOffsetXY.value.set(moonOffX, moonOffY);
      u.uOpacity.value = moonReveal * moonFadeOut * lerp(1.0, 0.84, smoothstep(3.90, 4.38, t)) * 0.96;
      u.uEclipseBounce.value = (1.0 - passU * 0.75) * (0.72 + 0.25 * smoothstep(T_PILLAR_START, T_PILLAR_PEAK, t) * (1.0 - smoothstep(3.4, 4.2, t)));
      u.uColorMoonLight.value.copy(getColor(cfg.colorMoonLight));
      u.uColorMoonDark.value.copy(getColor(cfg.colorMoonDark));
      u.uColorCrimson.value.copy(colCrimson);
    }

    // 2. Pitch-Black Eclipsing Disc Billboard (behind back dummy at depth 5.45, in front of silver moon!)
    this.eclipseDiscMesh.position.set(0, curY, 0);
    {
      const u = this.eclipseDiscMat.uniforms;
      u.uShotTime.value = t;
      u.uRadius.value = baseR;
      u.uDepthOffset.value = 5.45;
      u.uSlideXY.value.set(slideX, slideY);
      u.uOpacity.value = fadeIn * discFadeOut;
      u.uBottomFade.value = bottomFade;
      u.uRimIntensity.value = (1.0 - passU * 0.72) * lateDim;
      u.uColorRim.value.copy(colCrimson);
      u.uColorCore.value.copy(colCore);
    }

    // 3. Thin Blood-Red Eclipse Corona Ring & Feathery Sunburst Streamers
    this.eclipseCoronaMesh.position.set(0, curY, 0);
    {
      const u = this.eclipseCoronaMat.uniforms;
      u.uShotTime.value = t;
      u.uRadius.value = baseR;
      u.uDepthOffset.value = 5.45;
      u.uSlideXY.value.set(slideX, slideY);
      const coronaRamp = smoothstep(T_MOON_START, 0.40, t);
      const peakBoost = 1.0 + 0.16 * smoothstep(T_PILLAR_START, T_PILLAR_PEAK, t) * (1.0 - smoothstep(3.40, 4.15, t));
      u.uOpacity.value = coronaRamp * discFadeOut * lateDim * (1.0 - passU * 0.65);
      u.uBottomFade.value = bottomFade;
      u.uGlow.value = cfg.coronaGlow * peakBoost;
      u.uRayStrength.value = smoothstep(0.18, 0.62, t) * (1.0 - 0.45 * smoothstep(3.55, 4.30, t));
      u.uColorCore.value.copy(colCore);
      u.uColorMid.value.copy(colCrimson);
      u.uColorOuter.value.copy(colDeep);
    }
  }

  _updateBladesAndTrails(t) {
    const active = t >= T_BLADES_START && t <= T_BLADES_END + 0.14;
    this.bladeMesh.visible = active;
    this.bladeTrailMesh.visible = active;
    if (!active) return;

    const cfg = this.config;
    const colCore = getColor(cfg.colorCore);
    const colCrimson = getColor(cfg.colorCrimson);
    const colDeep = getColor(cfg.colorDeep);

    this.bladeMat.uniforms.uShotTime.value = t;
    this.bladeMat.uniforms.uGlow.value = cfg.bladeGlow;
    this.bladeMat.uniforms.uColorCore.value.copy(colCore);
    this.bladeMat.uniforms.uColorCrimson.value.copy(colCrimson);
    this.bladeMat.uniforms.uColorDeep.value.copy(colDeep);

    this.bladeTrailMat.uniforms.uShotTime.value = t;
    this.bladeTrailMat.uniforms.uGlow.value = cfg.trailGlow;
    this.bladeTrailMat.uniforms.uColorCore.value.copy(colCore);
    this.bladeTrailMat.uniforms.uColorMid.value.copy(colCrimson);
    this.bladeTrailMat.uniforms.uColorDeep.value.copy(colDeep);

    const spiralMix = smoothstep(T_SPIRAL_START - 0.05, T_SPIRAL_START + 0.30, t);
    const trailDuration = lerp(0.48, 0.64, spiralMix);
    const globalEndFade = 1.0 - smoothstep(T_BLADES_END - 0.24, T_BLADES_END + 0.10, t);

    for (let i = 0; i < BLADE_COUNT; i++) {
      const b = this._blades[i];
      const spawnEnv = smoothstep(b.tSpawn, b.tSpawn + 0.24, t);
      const bladeEndFade = 1.0 - smoothstep(T_BLADES_END - 0.34, T_BLADES_END - 0.04, t);
      const op = spawnEnv * bladeEndFade;

      if (op <= 0.004) {
        this.bladeMesh.setMatrixAt(i, _zeroMat);
        this._bladeData[i * 4 + 0] = 0;
      } else {
        this._evalBladePos(b, t, _pos);
        this._evalBladePos(b, t + 0.016, _posNext);
        _fwd.subVectors(_posNext, _pos);
        if (_fwd.lengthSq() < 1e-6) _fwd.set(1, 0, 0);
        else _fwd.normalize();

        // Orient curved crescent cutting edge (+X in local blade frame) outward/forward into the slash!
        _side.crossVectors(_up, _fwd);
        if (_side.lengthSq() < 1e-5) _side.set(1, 0, 0);
        else _side.normalize();
        _norm.crossVectors(_fwd, _side).normalize();

        // Slight expressive slash bank/roll so blades gleam dynamically from every orbit angle
        const bank = b.rollBias + Math.sin(t * 3.8 + b.seed * 6.28) * 0.16;
        const cb = Math.cos(bank);
        const sb = Math.sin(bank);
        const rx = _side.x * cb + _norm.x * sb;
        const ry = _side.y * cb + _norm.y * sb;
        const rz = _side.z * cb + _norm.z * sb;
        const ux = -_side.x * sb + _norm.x * cb;
        const uy = -_side.y * sb + _norm.y * cb;
        const uz = -_side.z * sb + _norm.z * cb;

        _basisMat.makeBasis(
          _vel.set(rx, ry, rz),   // local +X = outer cutting belly
          _posNext.set(ux, uy, uz), // local +Y = blade normal
          _fwd                     // local +Z = flight tangent
        );
        _quat.setFromRotationMatrix(_basisMat);

        const sc = b.scale * cfg.bladeScale * lerp(0.55, 1.0, spawnEnv) * lerp(1.0, 0.56, spiralMix);
        _scale.set(sc, sc, sc);
        _mat4.compose(_pos, _quat, _scale);
        this.bladeMesh.setMatrixAt(i, _mat4);

        this._bladeData[i * 4 + 0] = op;
        this._bladeData[i * 4 + 1] = 1.0 + spiralMix * 0.28;
        this._bladeData[i * 4 + 2] = 1.0;
        this._bladeData[i * 4 + 3] = b.seed;
      }

      // Build glowing arc ribbon trail behind this blade analytically!
      if (spawnEnv * globalEndFade <= 0.004) {
        clearRibbonSlice(this.bladeTrailRig, i);
      } else {
        const pts = this.bladeTrailRig.scratchPts;
        const widths = this.bladeTrailRig.scratchWidth;
        const alphas = this.bladeTrailRig.scratchAlpha;
        const segs = this.bladeTrailRig.segments;

        for (let s = 0; s <= segs; s++) {
          const frac = s / segs; // 0 = head, 1 = tail
          const tSample = Math.max(b.tSpawn, t - frac * trailDuration);
          this._evalBladePos(b, tSample, pts[s]);

          // Bold sweeping crimson arc width: wide saturated red energy wake behind crescent blades!
          const headTaper = smoothstep(0.0, 0.08, frac);
          const tailTaper = Math.pow(1.0 - frac, 0.72);
          const baseW = lerp(0.36, 0.48, spiralMix);
          widths[s] = baseW * (0.50 + 0.50 * headTaper) * tailTaper;

          const sampleVis = smoothstep(b.tSpawn, b.tSpawn + 0.14, tSample);
          alphas[s] = sampleVis * globalEndFade * (0.98 - frac * 0.22);
        }
        writeRibbonSlice(this.bladeTrailRig, i, segs + 1);
      }
    }

    this.bladeMesh.instanceMatrix.needsUpdate = true;
    this._bladeDataAttr.needsUpdate = true;
    commitRibbonRig(this.bladeTrailRig);
  }

  _updateSigil(t) {
    const active = t >= T_SIGIL_START && t <= 6.08;
    this.sigilMesh.visible = active;
    if (!active) return;

    const cfg = this.config;
    const reveal = Easing.outCubic(saturate((t - T_SIGIL_START) / 0.34));
    const fadeIn = smoothstep(T_SIGIL_START, T_SIGIL_START + 0.14, t);
    const fadeOut = 1.0 - smoothstep(4.58, 6.02, t);
    const peakHeat = smoothstep(T_PILLAR_START, T_PILLAR_PEAK + 0.06, t) * (1.0 - smoothstep(3.30, 4.05, t));
    const lingerBoost = lerp(1.0, 0.62, smoothstep(3.62, 4.38, t));

    const u = this.sigilMat.uniforms;
    u.uShotTime.value = t;
    u.uOpacity.value = fadeIn * fadeOut * lingerBoost;
    u.uReveal.value = reveal;
    u.uPeakHeat.value = peakHeat;
    u.uGlow.value = cfg.sigilGlow;
    u.uColorCore.value.copy(getColor(cfg.colorCore));
    u.uColorCrimson.value.copy(getColor(cfg.colorCrimson));
    u.uColorDeep.value.copy(getColor(cfg.colorDeep));
  }

  _updatePillarAndRibbons(t) {
    const cfg = this.config;
    const colCore = getColor(cfg.colorCore);
    const colCrimson = getColor(cfg.colorCrimson);
    const colDeep = getColor(cfg.colorDeep);

    /* ---- 1. 3-Layer Vertical Crimson Light Pillar ---- */
    const pillarActive = t >= T_PILLAR_START && t <= T_PILLAR_END;
    this.pillarCoreMesh.visible = pillarActive;
    this.pillarMidMesh.visible = pillarActive;
    this.pillarOuterMesh.visible = pillarActive;
    this.pillarDistortMesh.visible = pillarActive;

    if (pillarActive) {
      // Rapid vertical eruption shoot-up (partial rise, full sky-piercing column!)
      const riseU = Easing.outCubic(saturate((t - T_PILLAR_START) / 0.24));
      const fadeIn = smoothstep(T_PILLAR_START, T_PILLAR_START + 0.12, t);
      const collapseU = smoothstep(T_PILLAR_COLLAPSE, T_PILLAR_END - 0.14, t);
      const fadeOut = 1.0 - smoothstep(T_PILLAR_END - 0.18, T_PILLAR_END, t);
      const op = fadeIn * fadeOut;

      // Narrow razor-crisp crimson beam: tight peak -> thin laser filament
      const peakBreath = 1.0 + 0.06 * Math.sin((t - T_PILLAR_START) * 14.0);
      const rCore = lerp(0.19, 0.045, Easing.inOutQuad(collapseU)) * peakBreath;
      const rMid = lerp(0.48, 0.105, Easing.inOutQuad(collapseU)) * peakBreath;
      const rOuter = lerp(0.82, 0.22, Easing.inOutQuad(collapseU));

      this.pillarCoreMesh.scale.set(rCore, 1.0, rCore);
      this.pillarMidMesh.scale.set(rMid, 1.0, rMid);
      this.pillarOuterMesh.scale.set(rOuter, 1.0, rOuter);
      this.pillarDistortMesh.scale.set(rOuter * 1.15, 1.0, rOuter * 1.15);

      const coreU = this.pillarCoreMat.uniforms;
      coreU.uShotTime.value = t;
      coreU.uOpacity.value = op * lerp(0.96, 0.92, collapseU);
      coreU.uRise.value = riseU;
      coreU.uGlow.value = cfg.pillarGlow * 0.98;
      coreU.uColorCore.value.copy(colCore);
      coreU.uColorMid.value.copy(colCrimson);
      coreU.uColorDeep.value.copy(colDeep);

      const midU = this.pillarMidMat.uniforms;
      midU.uShotTime.value = t;
      midU.uOpacity.value = op * (1.0 - collapseU * 0.62) * 0.94;
      midU.uRise.value = riseU;
      midU.uGlow.value = cfg.pillarGlow * 0.92;
      midU.uColorCore.value.copy(colCore);
      midU.uColorMid.value.copy(colCrimson);
      midU.uColorDeep.value.copy(colDeep);

      const outU = this.pillarOuterMat.uniforms;
      outU.uShotTime.value = t;
      outU.uOpacity.value = op * (1.0 - collapseU * 0.78) * 0.42;
      outU.uRise.value = riseU;
      outU.uGlow.value = cfg.pillarGlow * 0.70;
      outU.uColorCore.value.copy(colCore);
      outU.uColorMid.value.copy(colCrimson);
      outU.uColorDeep.value.copy(colDeep);

      this.pillarDistortMat.uniforms.uShotTime.value = t;
      this.pillarDistortMat.uniforms.uStrength.value = op * (1.0 - collapseU * 0.6) * 0.16;
    }

    /* ---- 2. Pillar Base Floor Flare & Upward Light Needles ---- */
    const flareEnv = smoothstep(T_PILLAR_START, T_PILLAR_START + 0.14, t) * (1.0 - smoothstep(3.15, 3.62, t));
    this.baseFlareMesh.visible = flareEnv > 0.004;
    if (this.baseFlareMesh.visible) {
      const sc = lerp(0.55, 0.96, smoothstep(T_PILLAR_START, T_PILLAR_PEAK + 0.12, t))
        * lerp(1.0, 0.30, smoothstep(3.10, 3.60, t));
      this.baseFlareMesh.scale.set(sc, 1.0, sc);
      const u = this.baseFlareMat.uniforms;
      u.uShotTime.value = t;
      u.uOpacity.value = flareEnv * 0.78;
      u.uGlow.value = cfg.pillarGlow * 0.85;
      u.uColorCore.value.copy(colCore);
      u.uColorMid.value.copy(colCrimson);
      u.uColorDeep.value.copy(colDeep);
    }

    const spikeEnv = smoothstep(T_PILLAR_START + 0.04, T_PILLAR_PEAK, t) * (1.0 - smoothstep(3.10, 3.52, t));
    this.spikeMesh.visible = spikeEnv > 0.004;
    if (this.spikeMesh.visible) {
      this.spikeMat.uniforms.uOpacity.value = spikeEnv * 0.78;
      this.spikeMat.uniforms.uGlow.value = cfg.pillarGlow * 0.86;
      this.spikeMat.uniforms.uColorCore.value.copy(colCore);
      this.spikeMat.uniforms.uColorMid.value.copy(colCrimson);

      for (let i = 0; i < SPIKE_COUNT; i++) {
        const sp = this._spikes[i];
        const pulse = 0.65 + 0.45 * Math.sin(t * 11.0 + sp.phase);
        const len = sp.len * pulse * (0.75 + 0.35 * spikeEnv);
        const w = sp.width * (0.72 + 0.28 * pulse);
        _pos.set(0, 0.05, 0).addScaledVector(sp.dir, sp.r0);
        _scale.set(w, len, w);
        _mat4.compose(_pos, sp.quat, _scale);
        this.spikeMesh.setMatrixAt(i, _mat4);
      }
      this.spikeMesh.instanceMatrix.needsUpdate = true;
    }

    /* ---- 3. Tight Ascending Spiral Crimson Pillar Ribbons ---- */
    const helixActive = t >= T_PILLAR_START + 0.08 && t <= 3.84;
    this.helixMesh.visible = helixActive;
    if (helixActive) {
      const hIn = smoothstep(T_PILLAR_START + 0.08, T_PILLAR_PEAK + 0.12, t);
      const hOut = 1.0 - smoothstep(3.52, 3.84, t);
      // Slight graceful widening as the pillar narrows to a razor beam — NEVER a giant sphere!
      const sweepU = smoothstep(3.12, 3.58, t);

      this.helixMat.uniforms.uShotTime.value = t;
      this.helixMat.uniforms.uOpacity.value = hIn * hOut * 0.88;
      this.helixMat.uniforms.uGlow.value = cfg.trailGlow * 0.94;
      this.helixMat.uniforms.uColorCore.value.copy(colCore);
      this.helixMat.uniforms.uColorMid.value.copy(colCrimson);
      this.helixMat.uniforms.uColorDeep.value.copy(colDeep);

      const segs = this.helixRig.segments;
      const pts = this.helixRig.scratchPts;
      const widths = this.helixRig.scratchWidth;
      const alphas = this.helixRig.scratchAlpha;

      for (let i = 0; i < HELIX_COUNT; i++) {
        const h = this._helices[i];
        const rotSpin = (t - T_PILLAR_START) * 3.6 * h.dir;

        for (let s = 0; s <= segs; s++) {
          const frac = s / segs;

          // Tight ascending helical flame ribbon wrapping around the narrow crimson pillar!
          const turns = lerp(h.turns, 0.95, sweepU);
          const angHelix = h.ang0 + rotSpin + frac * Math.PI * 2 * turns * h.dir;
          const belly = 0.45 + 0.72 * Math.sin(frac * Math.PI);
          const rCur = lerp(h.rBase, h.rSweep, sweepU) * belly * (0.85 + 0.25 * frac);
          const hx = Math.cos(angHelix) * rCur;
          const hy = 0.25 + frac * lerp(h.hMax, 7.6, sweepU) * smoothstep(T_PILLAR_START, T_PILLAR_START + 0.42, t);
          const hz = Math.sin(angHelix) * rCur;

          pts[s].set(hx, Math.max(0.22, hy), hz);

          const env = Math.sin(frac * Math.PI);
          widths[s] = h.width * (0.26 + 0.88 * env) * lerp(1.0, 1.15, sweepU);
          alphas[s] = 0.30 + 0.70 * env;
        }
        writeRibbonSlice(this.helixRig, i, segs + 1);
      }
      commitRibbonRig(this.helixRig);
    }
  }

  _updateDummyLocalVfx(t) {
    const cfg = this.config;
    const colCore = getColor(cfg.colorCore);
    const colCrimson = getColor(cfg.colorCrimson);
    const colDeep = getColor(cfg.colorDeep);

    /* ---- 1. One-shot Local Shockwave Decals & Camera Punch on Each Slash ---- */
    for (let i = 0; i < SLASH_ARC_COUNT; i++) {
      const s = this._slashArcs[i];
      if (t >= s.t0 && !this._slashFxFired[i]) {
        this._slashFxFired[i] = true;
        this.ctx.shake?.add?.(0.18, 1.3, 24);
        if (this.ctx.decals?.spawn) {
          const dXZ = this._getDummyLocalXZ(s.dummyName);
          _decalPos.set(this.centre.x + dXZ.x, 0, this.centre.z + dXZ.z);
          this.ctx.decals.spawn(DecalType.SHOCKWAVE, _decalPos, {
            radius: 1.55,
            life: 0.62,
            colorA: _crimsonDecalA,
            colorB: _crimsonDecalB,
            intensity: 1.12,
            width: 0.14,
            growth: 0.32,
            height: 0.025
          });
        }
      }
    }

    // One-shot pillar eruption camera punch + restrained crimson screen flash (<= 0.02)
    if (t >= T_PILLAR_PEAK && !this._pillarPeakFired) {
      this._pillarPeakFired = true;
      this.ctx.shake?.add?.(0.42, 1.7, 22);
      this.ctx.flash?.trigger?.(_flashCol, 0.016, 0.002);
    }

    /* ---- 2. Instanced 3D Curved Slash-Arc Cuts Across Each Dummy Torso ---- */
    let anySlash = false;
    for (let i = 0; i < SLASH_ARC_COUNT; i++) {
      const s = this._slashArcs[i];
      const u = (t - s.t0) / s.dur;
      if (u <= 0 || u >= 1.0) {
        this.slashArcMesh.setMatrixAt(i, _zeroMat);
        this._slashData[i * 4 + 1] = 0;
        continue;
      }
      anySlash = true;
      const dXZ = this._getDummyLocalXZ(s.dummyName);
      _pos.set(dXZ.x, s.yOff, dXZ.z);
      _euler.set(s.tiltX, s.yaw + u * 0.45, s.tiltZ);
      _quat.setFromEuler(_euler);
      const grow = lerp(0.82, 1.18, Easing.outQuad(u));
      _scale.set(s.radius * grow, s.radius * grow, s.radius * grow);
      _mat4.compose(_pos, _quat, _scale);
      this.slashArcMesh.setMatrixAt(i, _mat4);

      this._slashData[i * 4 + 0] = u;
      this._slashData[i * 4 + 1] = smoothstep(0.0, 0.08, u) * smoothstep(1.0, 0.45, u);
      this._slashData[i * 4 + 2] = s.seed;
      this._slashData[i * 4 + 3] = 0;
    }
    this.slashArcMesh.visible = anySlash;
    if (anySlash) {
      this.slashArcMat.uniforms.uShotTime.value = t;
      this.slashArcMat.uniforms.uGlow.value = cfg.bladeGlow * 1.15;
      this.slashArcMat.uniforms.uColorCore.value.copy(colCore);
      this.slashArcMat.uniforms.uColorCrimson.value.copy(colCrimson);
      this.slashArcMat.uniforms.uColorDeep.value.copy(colDeep);
      this.slashArcMesh.instanceMatrix.needsUpdate = true;
      this._slashDataAttr.needsUpdate = true;
    }

    /* ---- 3. Thin Crimson Life-Drain Wisps Flowing from Each Dummy into Pillar ---- */
    const drainEnv = smoothstep(T_PILLAR_START + 0.08, T_PILLAR_PEAK + 0.14, t)
      * (1.0 - smoothstep(3.38, T_PILLAR_END, t));
    this.drainMesh.visible = drainEnv > 0.004;
    if (this.drainMesh.visible) {
      this.drainMat.uniforms.uShotTime.value = t;
      this.drainMat.uniforms.uOpacity.value = drainEnv * 0.92;
      this.drainMat.uniforms.uGlow.value = cfg.trailGlow * 0.96;
      this.drainMat.uniforms.uColorCore.value.copy(colCore);
      this.drainMat.uniforms.uColorMid.value.copy(colCrimson);
      this.drainMat.uniforms.uColorDeep.value.copy(colDeep);

      const segs = this.drainRig.segments;
      const pts = this.drainRig.scratchPts;
      const widths = this.drainRig.scratchWidth;
      const alphas = this.drainRig.scratchAlpha;

      for (let i = 0; i < DRAIN_COUNT; i++) {
        const dr = this._drains[i];
        const dXZ = this._getDummyLocalXZ(dr.dummyName);
        const dist = Math.max(0.001, Math.hypot(dXZ.x, dXZ.z));
        // Perpendicular horizontal vector for graceful sinuous life-drain curve
        const perpX = -dXZ.z / dist;
        const perpZ = dXZ.x / dist;

        for (let s = 0; s <= segs; s++) {
          // u = 0 at pillar head (so ribbon flow runs FROM dummy -> INTO pillar!)
          const u = s / segs;
          const fromDummy = 1.0 - u; // 0 at dummy -> 1 at pillar
          const arc = Math.sin(fromDummy * Math.PI);
          const wave = Math.sin(fromDummy * 7.5 - t * 9.0 + dr.phase) * 0.18 * arc;
          const bow = dr.sideBow * arc + wave;

          const px = lerp(dXZ.x, 0, fromDummy) + perpX * bow;
          const py = lerp(dr.yStart, dr.yEnd, fromDummy) + dr.arcLift * arc + Math.cos(fromDummy * 6.0 - t * 7.5 + dr.phase) * 0.09 * arc;
          const pz = lerp(dXZ.z, 0, fromDummy) + perpZ * bow;

          pts[s].set(px, py, pz);
          widths[s] = dr.width * (0.45 + 0.75 * arc);
          alphas[s] = 0.25 + 0.75 * Math.sin(fromDummy * Math.PI);
        }
        writeRibbonSlice(this.drainRig, i, segs + 1);
      }
      commitRibbonRig(this.drainRig);
    }
  }

  _updatePetals(t) {
    const active = t >= 2.84 && t <= 6.26;
    this.petalMesh.visible = active;
    if (!active) return;

    const cfg = this.config;
    this.petalMat.uniforms.uColorBase.value.copy(getColor(cfg.colorPetalBase));
    this.petalMat.uniforms.uColorMid.value.copy(getColor(cfg.colorPetalMid));
    this.petalMat.uniforms.uColorRim.value.copy(getColor(cfg.colorPetalRim));

    const globalLingerFade = 1.0 - smoothstep(4.95, 6.22, t);
    const baseOp = cfg.petalOpacity * globalLingerFade;

    for (let i = 0; i < PETAL_COUNT; i++) {
      const p = this._petals[i];
      const dt = t - p.tStart;
      const age = dt / p.life;
      if (dt <= 0 || age >= 1.0 || baseOp <= 0.004) {
        this.petalMesh.setMatrixAt(i, _zeroMat);
        this._petalData[i * 4 + 0] = 0;
        continue;
      }

      const eDrag = (1.0 - Math.exp(-p.drag * dt)) / p.drag;
      const phase = p.seed * Math.PI * 2 + dt * p.flutterFreq;
      const px = p.sx + p.vx * eDrag + Math.sin(phase) * p.flutterAmp;
      const py = Math.max(0.05, p.sy + p.vy * eDrag - p.fallSpeed * dt - 0.08 * dt * dt);
      const pz = p.sz + p.vz * eDrag + Math.cos(phase * 0.85) * p.flutterAmp;

      // Once a petal reaches the floor, settle gently instead of spinning wildly
      const onFloor = py <= 0.055;
      const spinT = onFloor ? Math.min(dt, 1.5) : dt;

      _pos.set(px, py, pz);
      _euler.set(
        onFloor ? Math.PI * 0.48 : (p.rx + p.spinX * spinT + Math.sin(phase) * 0.35),
        p.ry + p.spinY * spinT,
        onFloor ? p.rz : (p.rz + p.spinZ * spinT)
      );
      _quat.setFromEuler(_euler);

      const popIn = smoothstep(0.0, 0.10, age);
      const fadeOut = smoothstep(1.0, 0.70, age);
      const sc = lerp(0.55, 1.0, popIn);
      _scale.set(p.scaleX * sc, p.scaleY * sc, p.scaleX * sc);
      _mat4.compose(_pos, _quat, _scale);
      this.petalMesh.setMatrixAt(i, _mat4);

      this._petalData[i * 4 + 0] = popIn * fadeOut * baseOp;
      this._petalData[i * 4 + 1] = 0.85 + 0.35 * (1.0 - smoothstep(3.6, 4.6, t));
      this._petalData[i * 4 + 2] = p.seed;
      this._petalData[i * 4 + 3] = p.tintVar;
    }

    this.petalMesh.instanceMatrix.needsUpdate = true;
    this._petalDataAttr.needsUpdate = true;
  }

  _updateDummiesStatus(t) {
    const dummies = this.ctx.dummies;
    if (!dummies) return;

    // Continuous crimson rim light & red spell illumination tint tracking the Blood Eclipse
    const redRimIn = smoothstep(0.45, 1.30, t);
    const redRimOut = 1.0 - smoothstep(4.45, 5.95, t);
    const pillarBoost = smoothstep(T_PILLAR_START, T_PILLAR_PEAK, t) * (1.0 - smoothstep(3.55, 4.45, t));
    const redWeight = clamp(redRimIn * redRimOut, 0, 1);

    _curRim.copy(_defaultRim).lerp(_crimsonRim, clamp(redWeight * 0.94, 0, 1));
    dummies.setRim('all', _curRim, lerp(2.15, 2.70, redWeight) + pillarBoost * 0.35);
    // Rich deep crimson spell illumination tint on mannequins (stays dark & red, NEVER pastel pink!)
    dummies.setTint('all', _crimsonDecalA, clamp(redWeight * 0.14 + pillarBoost * 0.24, 0, 0.38));

    // Per-dummy staggered 'crack' status (glowing crimson cuts #ff1628) from each dummy's exact slash time!
    const slashSchedule = [
      { name: 'right', t1: T_SLASH1_RIGHT, t2: T_SLASH2_RIGHT },
      { name: 'back',  t1: T_SLASH1_BACK,  t2: T_SLASH2_BACK },
      { name: 'left',  t1: T_SLASH1_LEFT,  t2: T_SLASH2_LEFT }
    ];
    const crackRecover = 1.0 - smoothstep(4.35, 5.75, t);

    for (let i = 0; i < slashSchedule.length; i++) {
      const sc = slashSchedule[i];
      const cut1 = smoothstep(sc.t1, sc.t1 + 0.14, t) * 0.58;
      const cut2 = smoothstep(sc.t2, sc.t2 + 0.14, t) * 0.42;
      const crackAmt = clamp((cut1 + cut2) * crackRecover, 0, 0.96);
      const crackGlow = lerp(1.22, 0.44, smoothstep(3.45, 5.35, t));
      dummies.setStatus(sc.name, 'crack', crackAmt, {
        color: '#ff1424',
        glow: crackGlow,
        scale: 5.4
      });
    }

    // Life-drain status ('drain') + forward slump ('setSag') during the crimson pillar, then smooth recovery!
    const drainRamp = smoothstep(T_PILLAR_START + 0.12, T_PILLAR_PEAK + 0.35, t)
      * (1.0 - smoothstep(4.05, 5.55, t));
    dummies.setStatus('all', 'drain', drainRamp * 0.44, {
      color: '#9c4c56'
    });

    const sagRamp = smoothstep(T_PILLAR_START + 0.16, T_PILLAR_PEAK + 0.42, t)
      * (1.0 - smoothstep(3.95, 5.50, t));
    dummies.setSag('all', sagRamp * 0.56);
  }

  onUpdate(t, dt) {
    const cfg = this.config;
    const colCrimson = getColor(cfg.colorCrimson);
    const colCore = getColor(cfg.colorCore);
    const colSilver = getColor(cfg.colorSilver);

    // 1. Eclipsed Blood Moon (3D cratered moon + black disc + fiery crimson corona)
    this._updateMoonAndEclipse(t);

    // 2. Orbiting & Inward-Slashing Crimson Crescent Blades + Glowing Red Arc Ribbon Trails
    this._updateBladesAndTrails(t);

    // 3. Floor Blood-Moon Ritual Sigil
    this._updateSigil(t);

    // 4. Vertical Crimson Light Pillar + Base Flare + Upward Spikes + Helical/Orbital Ribbons
    this._updatePillarAndRibbons(t);

    // 5. Local Dummy Slash-Arc VFX, Shockwave Decals, & Life-Drain Wisps
    this._updateDummyLocalVfx(t);

    // 6. Release 3D Velvet Crimson Rose Petals
    this._updatePetals(t);

    // 7. Analytic GPU Particles (Silver Moon Dust, Sparks, Dummy Blood Sprays, Life-Drain Orbs)
    const particlesActive = t >= 0.98 && t <= 6.26;
    this.particleMesh.visible = particlesActive;
    if (particlesActive) {
      const u = this.particleMat.uniforms;
      u.uShotTime.value = t;
      u.uGlow.value = cfg.sparkGlow;
      u.uColorSilver.value.copy(colSilver);
      u.uColorCrimson.value.copy(colCrimson);
      u.uColorHot.value.copy(colCore);
    }

    // Subtle continuous rumble during peak pillar eruption
    if (t >= T_PILLAR_START && t <= 3.40) {
      const rumble = smoothstep(T_PILLAR_START, T_PILLAR_PEAK, t) * (1.0 - smoothstep(3.10, 3.40, t));
      this.ctx.shake?.rumble?.(rumble * 0.16, dt);
    }

    /* ---- Arena Rune Circle Subtle Crimson Glow (outer gold runes stay subtle antique gold framing the red sigil!) ---- */
    if (this.ctx.runes) {
      const rGlow = smoothstep(0.65, 2.35, t) * (1.0 - smoothstep(4.25, 5.85, t));
      const pSurge = smoothstep(T_PILLAR_START, T_PILLAR_PEAK, t) * (1.0 - smoothstep(3.45, 4.20, t));
      this.ctx.runes.setGlow('#d80a1c', (rGlow * 0.11 + pSurge * 0.10));
      this.ctx.runes.setTint('#b81824', (rGlow * 0.10 + pSurge * 0.10));
    }

    /* ---- Restrained Dynamic Point Lights (deep crimson bounce, ZERO pink wash!) ---- */
    const lScale = cfg.lightIntensity;
    const moonPower = smoothstep(0.15, 0.85, t) * (1.0 - smoothstep(4.55, 5.95, t));
    const bladePower = smoothstep(0.55, 1.15, t) * (1.0 - smoothstep(2.35, 2.70, t));
    const pillarPower = smoothstep(T_PILLAR_START, T_PILLAR_PEAK, t) * (1.0 - smoothstep(3.30, 3.92, t));
    const sigilPower = smoothstep(T_SIGIL_START, 2.65, t) * (1.0 - smoothstep(4.40, 5.95, t));

    _lightPosA.set(this.centre.x, lerp(cfg.moonHeight, 2.25, pillarPower), this.centre.z);
    _lightColA.copy(colCrimson);
    this.ctx.lights.set(
      this.lightMain,
      _lightPosA,
      _lightColA,
      (moonPower * 1.4 + bladePower * 1.8 + pillarPower * 4.4 + sigilPower * 1.4) * lScale,
      15.5,
      dt
    );

    _lightPosB.set(this.centre.x, 1.05, this.centre.z);
    _lightColB.copy(colCrimson);
    this.ctx.lights.set(
      this.lightAccent,
      _lightPosB,
      _lightColB,
      (pillarPower * 2.0 + sigilPower * 0.9) * lScale,
      11.0,
      dt
    );

    // 8. Dummy Damage Statuses ('crack', 'drain', 'setSag', red rim & illumination tint)
    this._updateDummiesStatus(t);
  }

  onDestroy() {
    this.ctx.lights?.release?.(this.lightMain);
    this.ctx.lights?.release?.(this.lightAccent);
    this.lightMain = null;
    this.lightAccent = null;
    this.ctx.runes?.reset?.();
    this.ctx.dummies?.resetAll?.();
    this._resetVisualState();
  }

  dispose() {
    this.unitQuadGeo?.dispose();
    this.sigilTex?.dispose();
    this.sigilGlowTex?.dispose();
    this.sigilGeo?.dispose();
    this.sigilMat?.dispose();
    this.moonSphereGeo?.dispose();
    this.moonSphereMat?.dispose();
    this.eclipseDiscMat?.dispose();
    this.eclipseCoronaMat?.dispose();
    this.bladeTrailRig?.geo?.dispose();
    this.bladeTrailMat?.dispose();
    this.bladeGeo?.dispose();
    this.bladeMat?.dispose();
    this.pillarGeo?.dispose();
    this.pillarOuterMat?.dispose();
    this.pillarMidMat?.dispose();
    this.pillarCoreMat?.dispose();
    this.pillarDistortMat?.dispose();
    this.baseFlareGeo?.dispose();
    this.baseFlareMat?.dispose();
    this.helixRig?.geo?.dispose();
    this.helixMat?.dispose();
    this.spikeGeo?.dispose();
    this.spikeMat?.dispose();
    this.slashArcGeo?.dispose();
    this.slashArcMat?.dispose();
    this.drainRig?.geo?.dispose();
    this.drainMat?.dispose();
    this.petalGeo?.dispose();
    this.petalMat?.dispose();
    this._particles?.geo?.dispose();
    this.particleMat?.dispose();
    super.dispose();
  }
}
