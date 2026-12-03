import {
  Color,
  Group,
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
import { createRng, rng } from '../../utils/rng.js';
import {
  LICHTENBERG_EXTENT,
  buildAnalyticBillboardGeometry,
  buildCenteredUnitQuad,
  buildFloorBurstSpikesGeometry,
  buildFloorQuad,
  buildLichtenbergTexture,
  buildRuneRodGeometry,
  buildRuneRodTexture,
  buildStormVortexGeometry,
  buildVortexEyeGeometry,
  createLightningPool
} from '../../materials/shots/tempest/TempestGeometry.js';
import {
  createFloorBurstMaterial,
  createFloorSpikesMaterial,
  createLichtenbergScorchMaterial,
  createLightningBoltMaterial,
  createPlasmaOrbMaterial,
  createRodFloorGlowMaterial,
  createRuneRodMaterial,
  createSmokeColumnMaterial,
  createStormCloudMaterial,
  createTempestParticleMaterial,
  createVortexEyeMaterial
} from '../../materials/shots/tempest/TempestMaterials.js';

/* -------------------------------------------------------------------------- */
/* Timeline constants               */
/*   0.00s: 8 glowing rune-light rods standing/surging up               */
/*   0.15-0.75s: storm vortex gathers overhead, rod finials ignite  */
/*   0.90-1.50s: violet eye ignites, crown cage arcs & orbiting     */
/*                         ball-lightning orbs build to critical tension      */
/*   1.65-2.25s: PEAK massive forked bolt eye -> center, pyramid    */
/*                         canopy to 8 rods, staggered dummy strikes, blazing */
/*                         cyan-white radial floor burst + upward shards      */
/*   2.40-3.00s: central smoke column rises + fire flare, cyan wave */
/*                         sweeps out as orange Lichtenberg fractals race out */
/*                         to all 3 dummies; rods spark & short-circuit       */
/*   3.15-4.35s: dark unlit rods, glowing orange Lichtenberg scorch */
/*                         cooling, tall smoke column, warm embers & cool     */
/*                         electric motes, storm cloud vortex dissipates      */
/*   linger  (4.35-6.20s): smooth fade-out of scorch, smoke, clouds & rods    */
/* -------------------------------------------------------------------------- */
const T_DISCHARGE = 1.56;
const T_MAIN_BOLT_END = 2.34;
const T_HIT_LEFT = 1.60;
const T_HIT_RIGHT = 1.68;
const T_HIT_BACK = 1.76;
const T_SCORCH_START = 1.94;
const T_SMOKE_START = 2.18;
const TOTAL_DURATION = 6.20;

const ROD_COUNT = 8;
const BALL_ORB_COUNT = 5;
const SMOKE_COUNT = 96;
const PARTICLE_COUNT = 640;
const MAX_BOLT_SEGMENTS = 2200;

const DEFAULT_DUMMIES = {
  left: { x: -4.287, z: 2.475 },
  right: { x: 4.287, z: 2.475 },
  back: { x: 0.0, z: -4.95 }
};

/* Pre-allocated scratch buffers (ZERO per-frame heap allocations) */
const _boltPtsX = new Float32Array(32);
const _boltPtsY = new Float32Array(32);
const _boltPtsZ = new Float32Array(32);
const _forkPtsX = new Float32Array(16);
const _forkPtsY = new Float32Array(16);
const _forkPtsZ = new Float32Array(16);

const _vA = new Vector3();
const _vB = new Vector3();
const _vDir = new Vector3();
const _vPerp1 = new Vector3();
const _vPerp2 = new Vector3();
const _vUp = new Vector3(0, 1, 0);
const _vAlt = new Vector3(1, 0, 0);
const _vTiltAxis = new Vector3(1, 0, 0);
const _qTilt = new Quaternion();
const _dummyWorldPos = new Vector3();
const _lightPosA = new Vector3();
const _lightPosB = new Vector3();
const _lightColA = new Color();
const _lightColB = new Color();
const _decalPos = new Vector3();
const _flashCol = new Color('#b89eff');
const _defaultRim = new Color('#3fd8ff');
const _violetRim = new Color('#7438ff');
const _cyanRim = new Color('#2ec4ff');
const _orangeRim = new Color('#e84a0c');
const _curRim = new Color();
const _shockDecalA = new Color('#5838ff');
const _shockDecalB = new Color('#38c8ff');
const _arcDecalA = new Color('#4c30e8');
const _arcDecalB = new Color('#62dcff');

/** Build orthogonal basis vectors perpendicular to `(ax,ay,az)->(bx,by,bz)` into `_vPerp1`, `_vPerp2`. */
function buildSegmentBasis(dx, dy, dz) {
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-4) {
    _vDir.set(0, 1, 0);
    _vPerp1.set(1, 0, 0);
    _vPerp2.set(0, 0, 1);
    return 0;
  }
  _vDir.set(dx / len, dy / len, dz / len);
  const ref = Math.abs(_vDir.y) < 0.90 ? _vUp : _vAlt;
  _vPerp1.crossVectors(_vDir, ref).normalize();
  _vPerp2.crossVectors(_vDir, _vPerp1).normalize();
  return len;
}

/**
 * Append a procedural jagged 3D lightning bolt + optional recursive side forks
 * into `pool`, using only scratch typed arrays and deterministic `localRng`.
 */
function emitJaggedBolt(pool, ax, ay, az, bx, by, bz, opts, localRng) {
  const segs = Math.min(28, Math.max(3, opts.segs ?? 10));
  const jag = opts.jag ?? 0.24;
  const wStart = opts.wStart ?? 0.08;
  const wEnd = opts.wEnd ?? wStart;
  const intensity = opts.intensity ?? 1.0;
  const colorMix = opts.colorMix ?? 0.2;
  const forkChance = opts.forkChance ?? 0.0;
  const forkScale = opts.forkScale ?? 0.48;
  const sag = opts.sag ?? 0.0;
  const seed = localRng.random();

  const totalLen = buildSegmentBasis(bx - ax, by - ay, bz - az);
  if (totalLen < 1e-3) return;

  // Compute jagged polyline vertices
  let off1 = 0;
  let off2 = 0;
  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    const env = Math.sin(u * Math.PI);
    if (i === 0 || i === segs) {
      off1 = 0;
      off2 = 0;
    } else {
      // Smoothly correlated random walk + crisp lightning kinks
      off1 = off1 * 0.42 + (localRng.random() - 0.5) * 2.0 * jag * env;
      off2 = off2 * 0.42 + (localRng.random() - 0.5) * 2.0 * jag * env;
    }

    _boltPtsX[i] = lerp(ax, bx, u) + _vPerp1.x * off1 + _vPerp2.x * off2;
    _boltPtsY[i] = lerp(ay, by, u) + _vPerp1.y * off1 + _vPerp2.y * off2 - sag * env;
    _boltPtsZ[i] = lerp(az, bz, u) + _vPerp1.z * off1 + _vPerp2.z * off2;
  }

  for (let i = 0; i < segs; i++) {
    const u0 = i / segs;
    const u1 = (i + 1) / segs;
    const wA = lerp(wStart, wEnd, u0);
    const wB = lerp(wStart, wEnd, u1);
    pool.addSegment(
      _boltPtsX[i], _boltPtsY[i], _boltPtsZ[i],
      _boltPtsX[i + 1], _boltPtsY[i + 1], _boltPtsZ[i + 1],
      wA, wB, intensity, colorMix, seed
    );
  }

  // Optional jagged branching side forks sprouting off interior kinks
  if (forkChance > 0.001) {
    for (let i = 2; i < segs - 1; i++) {
      if (localRng.random() > forkChance) continue;
      const sx = _boltPtsX[i];
      const sy = _boltPtsY[i];
      const sz = _boltPtsZ[i];

      const fSegs = 4 + Math.floor(localRng.random() * 4);
      const fLen = totalLen * forkScale * (0.45 + localRng.random() * 0.55);
      const sideAng = localRng.random() * Math.PI * 2;
      const spread = 0.45 + localRng.random() * 0.55;

      // Fork aims generally forward + outward along random lateral direction
      const fdx = _vDir.x * 0.72 + (_vPerp1.x * Math.cos(sideAng) + _vPerp2.x * Math.sin(sideAng)) * spread;
      const fdy = _vDir.y * 0.72 + (_vPerp1.y * Math.cos(sideAng) + _vPerp2.y * Math.sin(sideAng)) * spread - 0.16;
      const fdz = _vDir.z * 0.72 + (_vPerp1.z * Math.cos(sideAng) + _vPerp2.z * Math.sin(sideAng)) * spread;
      const fl = Math.max(1e-4, Math.hypot(fdx, fdy, fdz));
      const ex = sx + (fdx / fl) * fLen;
      const ey = Math.max(0.08, sy + (fdy / fl) * fLen);
      const ez = sz + (fdz / fl) * fLen;

      // Save main basis before overwriting for fork jitter
      const fJag = jag * 0.62;
      const fW0 = lerp(wStart, wEnd, i / segs) * 0.58;
      let fo1 = 0;
      let fo2 = 0;
      for (let k = 0; k <= fSegs; k++) {
        const fu = k / fSegs;
        const fEnv = Math.sin(fu * Math.PI);
        if (k === 0 || k === fSegs) {
          fo1 = 0;
          fo2 = 0;
        } else {
          fo1 = fo1 * 0.35 + (localRng.random() - 0.5) * 2.0 * fJag * fEnv;
          fo2 = fo2 * 0.35 + (localRng.random() - 0.5) * 2.0 * fJag * fEnv;
        }
        _forkPtsX[k] = lerp(sx, ex, fu) + _vPerp1.x * fo1 + _vPerp2.x * fo2;
        _forkPtsY[k] = Math.max(0.05, lerp(sy, ey, fu) + _vPerp1.y * fo1 + _vPerp2.y * fo2);
        _forkPtsZ[k] = lerp(sz, ez, fu) + _vPerp1.z * fo1 + _vPerp2.z * fo2;
      }

      for (let k = 0; k < fSegs; k++) {
        const ku0 = k / fSegs;
        const ku1 = (k + 1) / fSegs;
        pool.addSegment(
          _forkPtsX[k], _forkPtsY[k], _forkPtsZ[k],
          _forkPtsX[k + 1], _forkPtsY[k + 1], _forkPtsZ[k + 1],
          lerp(fW0, 0.012, ku0),
          lerp(fW0, 0.012, ku1),
          intensity * lerp(0.78, 0.25, ku0),
          colorMix,
          seed + k * 0.13
        );
      }
    }
  }
}

/**
 * 03 — Tempest Crown (`tempest`).
 */
export class TempestAbility extends ShotAbility {
  constructor(context) {
    super('tempest', context, TOTAL_DURATION);
  }

  createShaders() {
    this.root = new Group();
    this.root.name = 'TempestCrownRoot';
    this.root.layers.set(LAYER.VFX);
    this.group.add(this.root);

    /* ---- 1. Overhead Swirling Dark Storm Cloud Vortex + Violet Eye ---- */
    this.vortexGroup = new Group();
    this.vortexGroup.name = 'TempestVortexGroup';
    this.vortexGroup.layers.set(LAYER.VFX);
    this.root.add(this.vortexGroup);

    this.cloudGeo = buildStormVortexGeometry(32, 112);
    this.cloudMat = createStormCloudMaterial();
    this.cloudMesh = new Mesh(this.cloudGeo, this.cloudMat);
    this.cloudMesh.layers.set(LAYER.VFX);
    this.cloudMesh.renderOrder = 6;
    this.cloudMesh.frustumCulled = false;
    this.vortexGroup.add(this.cloudMesh);

    this.eyeGeo = buildVortexEyeGeometry(1.62, 18, 64);
    this.eyeMat = createVortexEyeMaterial();
    this.eyeMesh = new Mesh(this.eyeGeo, this.eyeMat);
    this.eyeMesh.layers.set(LAYER.VFX);
    this.eyeMesh.renderOrder = 7;
    this.eyeMesh.frustumCulled = false;
    this.vortexGroup.add(this.eyeMesh);

    /* ---- 2. Eight Vertical Rune-Light Rods + Base Floor Reflections ---- */
    this.rodTex = buildRuneRodTexture();
    this.rodGeo = buildRuneRodGeometry(16);
    this.rodMat = createRuneRodMaterial(this.rodTex);
    this.rodGlowGeo = buildFloorQuad(1.65);
    this.rodGlowMat = createRodFloorGlowMaterial();
    this.unitQuadGeo = buildCenteredUnitQuad();

    this._rods = [];
    for (let i = 0; i < ROD_COUNT; i++) {
      const ang = ((i + 0.5) / ROD_COUNT) * Math.PI * 2;
      const rodMesh = new Mesh(this.rodGeo, this.rodMat);
      rodMesh.layers.set(LAYER.VFX);
      rodMesh.renderOrder = 8;
      rodMesh.frustumCulled = false;
      rodMesh.rotation.y = ang + i * 0.47;
      this.root.add(rodMesh);

      const glowMesh = new Mesh(this.rodGlowGeo, this.rodGlowMat);
      glowMesh.layers.set(LAYER.VFX);
      glowMesh.renderOrder = 4;
      glowMesh.frustumCulled = false;
      this.root.add(glowMesh);

      const coronaMat = createPlasmaOrbMaterial(i * 1.73 + 0.31, 0.72);
      const coronaMesh = new Mesh(this.unitQuadGeo, coronaMat);
      coronaMesh.layers.set(LAYER.VFX);
      coronaMesh.renderOrder = 12;
      coronaMesh.frustumCulled = false;
      this.root.add(coronaMesh);

      this._rods.push({
        ang,
        cos: Math.cos(ang),
        sin: Math.sin(ang),
        x: 0,
        z: 0,
        topY: 2.28,
        mesh: rodMesh,
        glowMesh,
        coronaMat,
        coronaMesh
      });
    }

    /* ---- 3. Orbiting Ball-Lightning Orbs Inside Crown Cage ---- */
    this._ballOrbs = [];
    for (let i = 0; i < BALL_ORB_COUNT; i++) {
      const mat = createPlasmaOrbMaterial(11.3 + i * 2.41, 0.55);
      const mesh = new Mesh(this.unitQuadGeo, mat);
      mesh.layers.set(LAYER.VFX);
      mesh.renderOrder = 12;
      mesh.frustumCulled = false;
      this.root.add(mesh);
      this._ballOrbs.push({
        mat,
        mesh,
        x: 0,
        y: 1.8,
        z: 0,
        baseAng: (i / BALL_ORB_COUNT) * Math.PI * 2 + 0.35,
        speed: (i % 2 === 0 ? 1 : -1) * (1.75 + i * 0.28),
        rFrac: 0.42 + (i % 3) * 0.22,
        yBase: 1.48 + (i % 3) * 0.34,
        phase: i * 1.47
      });
    }

    /* ---- 4. Local Strike Flash Orbs (Center + 3 Dummies) ---- */
    this.centerFlashMat = createPlasmaOrbMaterial(31.7, 0.25);
    this.centerFlashMesh = new Mesh(this.unitQuadGeo, this.centerFlashMat);
    this.centerFlashMesh.layers.set(LAYER.VFX);
    this.centerFlashMesh.renderOrder = 13;
    this.centerFlashMesh.frustumCulled = false;
    this.root.add(this.centerFlashMesh);

    this._dummyFlashes = {};
    const dNames = ['left', 'right', 'back'];
    for (let i = 0; i < dNames.length; i++) {
      const mat = createPlasmaOrbMaterial(41.2 + i * 3.1, 0.48);
      const mesh = new Mesh(this.unitQuadGeo, mat);
      mesh.layers.set(LAYER.VFX);
      mesh.renderOrder = 13;
      mesh.frustumCulled = false;
      this.root.add(mesh);
      this._dummyFlashes[dNames[i]] = { mat, mesh };
    }

    /* ---- 5. Dynamic 3D Crossed-Tube Lightning Bolt Pool ---- */
    this.boltPool = createLightningPool(MAX_BOLT_SEGMENTS);
    this.boltMat = createLightningBoltMaterial();
    this.boltMesh = new Mesh(this.boltPool.geo, this.boltMat);
    this.boltMesh.layers.set(LAYER.VFX);
    this.boltMesh.renderOrder = 11;
    this.boltMesh.frustumCulled = false;
    this.root.add(this.boltMesh);

    /* ---- 6. Lichtenberg Fractal Scorch Floor Decal ---- */
    this.scorchTex = buildLichtenbergTexture([
      DEFAULT_DUMMIES.left,
      DEFAULT_DUMMIES.right,
      DEFAULT_DUMMIES.back
    ]);
    this.scorchGeo = buildFloorQuad(LICHTENBERG_EXTENT * 2.0);
    this.scorchMat = createLichtenbergScorchMaterial(this.scorchTex);
    this.scorchMesh = new Mesh(this.scorchGeo, this.scorchMat);
    this.scorchMesh.position.set(0, 0.017, 0);
    this.scorchMesh.layers.set(LAYER.VFX);
    this.scorchMesh.renderOrder = 5;
    this.scorchMesh.frustumCulled = false;
    this.root.add(this.scorchMesh);

    /* ---- 7. Bright Cyan-White Radial Floor Energy Burst & Upward Shards ---- */
    this.floorBurstGeo = buildFloorQuad(16.5);
    this.floorBurstMat = createFloorBurstMaterial();
    this.floorBurstMesh = new Mesh(this.floorBurstGeo, this.floorBurstMat);
    this.floorBurstMesh.position.set(0, 0.025, 0);
    this.floorBurstMesh.layers.set(LAYER.VFX);
    this.floorBurstMesh.renderOrder = 9;
    this.floorBurstMesh.frustumCulled = false;
    this.root.add(this.floorBurstMesh);

    this.floorSpikesGeo = buildFloorBurstSpikesGeometry(20);
    this.floorSpikesMat = createFloorSpikesMaterial();
    this.floorSpikesMesh = new Mesh(this.floorSpikesGeo, this.floorSpikesMat);
    this.floorSpikesMesh.layers.set(LAYER.VFX);
    this.floorSpikesMesh.renderOrder = 10;
    this.floorSpikesMesh.frustumCulled = false;
    this.root.add(this.floorSpikesMesh);

    /* ---- 8. Rising Volumetric Smoke Column (96 GPU billboards) ---- */
    this._smoke = buildAnalyticBillboardGeometry(SMOKE_COUNT);
    this.smokeMat = createSmokeColumnMaterial();
    this.smokeMesh = new Mesh(this._smoke.geo, this.smokeMat);
    this.smokeMesh.layers.set(LAYER.VFX);
    this.smokeMesh.renderOrder = 12;
    this.smokeMesh.frustumCulled = false;
    this.root.add(this.smokeMesh);

    /* ---- 9. Unified Analytic GPU Sparks, Fire Bursts & Lingering Embers ---- */
    this._particles = buildAnalyticBillboardGeometry(PARTICLE_COUNT);
    this.particleMat = createTempestParticleMaterial();
    this.particleMesh = new Mesh(this._particles.geo, this.particleMat);
    this.particleMesh.layers.set(LAYER.VFX);
    this.particleMesh.renderOrder = 14;
    this.particleMesh.frustumCulled = false;
    this.root.add(this.particleMesh);

    this.lightSky = null;
    this.lightFloor = null;
    this._lastBoltStep = -999;
    this._resetVisualState();
  }

  get instanceCount() {
    let n = ROD_COUNT;
    if (this.smokeMesh?.visible) n += SMOKE_COUNT;
    if (this.particleMesh?.visible) n += PARTICLE_COUNT;
    return n;
  }

  _resetVisualState() {
    this.cloudMesh.visible = false;
    this.eyeMesh.visible = false;
    for (let i = 0; i < this._rods.length; i++) {
      this._rods[i].mesh.visible = false;
      this._rods[i].glowMesh.visible = false;
      this._rods[i].coronaMesh.visible = false;
    }
    for (let i = 0; i < this._ballOrbs.length; i++) {
      this._ballOrbs[i].mesh.visible = false;
    }
    this.centerFlashMesh.visible = false;
    for (const key of Object.keys(this._dummyFlashes)) {
      this._dummyFlashes[key].mesh.visible = false;
    }
    this.boltMesh.visible = false;
    this.scorchMesh.visible = false;
    this.floorBurstMesh.visible = false;
    this.floorSpikesMesh.visible = false;
    this.smokeMesh.visible = false;
    this.particleMesh.visible = false;
    this._lastBoltStep = -999;
  }

  _getDummyLocalXZ(name) {
    const root = this.ctx.dummies?.get?.(name);
    if (!root) return DEFAULT_DUMMIES[name];
    return {
      x: root.position.x - this.centre.x,
      z: root.position.z - this.centre.z
    };
  }

  _getDummyStrikeLocalPos(name, out) {
    const dummies = this.ctx.dummies;
    if (dummies?.getWorldPosition) {
      dummies.getWorldPosition(name, _dummyWorldPos, 1.18);
      out.set(
        _dummyWorldPos.x - this.centre.x,
        _dummyWorldPos.y,
        _dummyWorldPos.z - this.centre.z
      );
      return out;
    }
    const xz = DEFAULT_DUMMIES[name];
    out.set(xz.x, 1.92, xz.z);
    return out;
  }

  _initParticleData() {
    const cfg = this.config;
    const rodR = cfg.rodRadius;
    const rodH = cfg.rodHeight;
    const dLeft = this._getDummyLocalXZ('left');
    const dRight = this._getDummyLocalXZ('right');
    const dBack = this._getDummyLocalXZ('back');

    /* ---- 1. 96 Volumetric Rising Smoke Column Puffs ---- */
    {
      const { geo, start, vel, params, extra } = this._smoke;
      for (let i = 0; i < SMOKE_COUNT; i++) {
        const i3 = i * 3;
        const i4 = i * 4;
        const ang = rng.random() * Math.PI * 2;
        const r0 = Math.pow(rng.random(), 0.75) * 0.42;
        const frac = i / SMOKE_COUNT;

        // First burst launches immediately, continuous plume feeds
        const t0 = i < 26
          ? (T_SMOKE_START + (i / 26) * 0.35)
          : (T_SMOKE_START + 0.25 + frac * 2.45);
        const riseSpeed = 1.48 + rng.random() * 0.92;

        start[i3 + 0] = Math.cos(ang) * r0;
        start[i3 + 1] = 0.22 + rng.random() * 0.38;
        start[i3 + 2] = Math.sin(ang) * r0;

        vel[i3 + 0] = Math.cos(ang) * (0.04 + rng.random() * 0.12);
        vel[i3 + 1] = riseSpeed;
        vel[i3 + 2] = Math.sin(ang) * (0.04 + rng.random() * 0.12);

        params[i4 + 0] = t0;
        params[i4 + 1] = 2.15 + rng.random() * 1.15;
        params[i4 + 2] = 0.92 + rng.random() * 0.68;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = (rng.random() < 0.5 ? 1 : -1) * (0.65 + rng.random() * 0.95);
        extra[i4 + 1] = 0.20 + rng.random() * 0.28;
        extra[i4 + 2] = 1.68 + rng.random() * 0.58;
        extra[i4 + 3] = 0.38 + rng.random() * 0.32;
      }
      geo.attributes.aStart.needsUpdate = true;
      geo.attributes.aVel.needsUpdate = true;
      geo.attributes.aParams.needsUpdate = true;
      geo.attributes.aExtra.needsUpdate = true;
    }

    /* ---- 2. 640 Analytic GPU Particles across 5 distinct modes ---- */
    {
      const { geo, start, vel, params, extra } = this._particles;
      let pi = 0;

      // Mode 0 (0..191): 192 Rod-Top Electric Spark Fountains
      for (let i = 0; i < 192; i++, pi++) {
        const i3 = pi * 3;
        const i4 = pi * 4;
        const rodIdx = i % ROD_COUNT;
        const rodAng = ((rodIdx + 0.5) / ROD_COUNT) * Math.PI * 2;
        const rx = Math.cos(rodAng) * rodR;
        const rz = Math.sin(rodAng) * rodR;

        const spAng = rng.random() * Math.PI * 2;
        const hSpd = 0.85 + rng.random() * 2.45;
        const vSpd = 1.85 + rng.random() * 3.15;
        const fromShaft = i % 5 === 0;

        start[i3 + 0] = rx + (rng.random() - 0.5) * 0.16;
        start[i3 + 1] = fromShaft ? (0.45 + rng.random() * (rodH - 0.6)) : (rodH - 0.04 + rng.random() * 0.14);
        start[i3 + 2] = rz + (rng.random() - 0.5) * 0.16;

        vel[i3 + 0] = Math.cos(spAng) * hSpd;
        vel[i3 + 1] = vSpd;
        vel[i3 + 2] = Math.sin(spAng) * hSpd;

        params[i4 + 0] = 2.62 + rng.random() * 0.72;
        params[i4 + 1] = 0.58 + rng.random() * 0.65;
        params[i4 + 2] = 0.072 + rng.random() * 0.068;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 0.0; // mode 0: rod spark fountain
        extra[i4 + 1] = -5.6; // spark gravity
        extra[i4 + 2] = 1.75 + rng.random() * 0.85;
        extra[i4 + 3] = rng.random() * 0.65;
      }

      // Mode 1 (192..247): 56 Central Molten Fire/Plasma Bursts at Smoke Base
      for (let i = 0; i < 56; i++, pi++) {
        const i3 = pi * 3;
        const i4 = pi * 4;
        const ang = rng.random() * Math.PI * 2;
        const r0 = Math.pow(rng.random(), 0.7) * 0.72;

        start[i3 + 0] = Math.cos(ang) * r0;
        start[i3 + 1] = 0.16 + rng.random() * 0.35;
        start[i3 + 2] = Math.sin(ang) * r0;

        vel[i3 + 0] = Math.cos(ang) * (0.35 + rng.random() * 0.85);
        vel[i3 + 1] = 1.35 + rng.random() * 1.95;
        vel[i3 + 2] = Math.sin(ang) * (0.35 + rng.random() * 0.85);

        params[i4 + 0] = 2.32 + rng.random() * 0.62; // flares vividly
        params[i4 + 1] = 0.44 + rng.random() * 0.36;
        params[i4 + 2] = 0.28 + rng.random() * 0.26;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 1.0; // mode 1: central fire puff
        extra[i4 + 1] = 0.0;
        extra[i4 + 2] = 1.0;
        extra[i4 + 3] = rng.random();
      }

      // Mode 2 (248..383): 136 Local Electric Spark Bursts on Struck Dummies (~45 per dummy!)
      const dummySpecs = [
        { pos: dLeft, t0: T_HIT_LEFT, count: 46 },
        { pos: dRight, t0: T_HIT_RIGHT, count: 45 },
        { pos: dBack, t0: T_HIT_BACK, count: 45 }
      ];
      for (const ds of dummySpecs) {
        const outAng = Math.atan2(ds.pos.z, ds.pos.x);
        for (let k = 0; k < ds.count; k++, pi++) {
          const i3 = pi * 3;
          const i4 = pi * 4;
          const isSurge = k >= 28;
          const az = outAng + (rng.random() - 0.5) * 3.6;
          const spd = 1.6 + rng.random() * 3.8;

          start[i3 + 0] = ds.pos.x + (rng.random() - 0.5) * 0.36;
          start[i3 + 1] = 1.65 + rng.random() * 0.72;
          start[i3 + 2] = ds.pos.z + (rng.random() - 0.5) * 0.36;

          vel[i3 + 0] = Math.cos(az) * spd;
          vel[i3 + 1] = 1.2 + rng.random() * 2.8;
          vel[i3 + 2] = Math.sin(az) * spd;

          params[i4 + 0] = ds.t0 + (isSurge ? 0.44 + rng.random() * 0.16 : rng.random() * 0.14);
          params[i4 + 1] = 0.55 + rng.random() * 0.65;
          params[i4 + 2] = 0.072 + rng.random() * 0.068;
          params[i4 + 3] = rng.random();

          extra[i4 + 0] = 2.0; // mode 2: dummy impact sparks
          extra[i4 + 1] = -5.4;
          extra[i4 + 2] = 1.85 + rng.random() * 0.75;
          extra[i4 + 3] = rng.random() * 0.85;
        }
      }

      // Mode 3 (384..511): 128 Lingering Rising Warm Orange-Gold Embers
      for (let i = 0; i < 128; i++, pi++) {
        const i3 = pi * 3;
        const i4 = pi * 4;
        const ang = rng.random() * Math.PI * 2;
        const r0 = 0.18 + Math.pow(rng.random(), 0.72) * 3.35;

        start[i3 + 0] = Math.cos(ang) * r0;
        start[i3 + 1] = 0.18 + rng.random() * 1.15;
        start[i3 + 2] = Math.sin(ang) * r0;

        vel[i3 + 0] = Math.cos(ang) * (0.06 + rng.random() * 0.24);
        vel[i3 + 1] = 0.65 + rng.random() * 1.15;
        vel[i3 + 2] = Math.sin(ang) * (0.06 + rng.random() * 0.24);

        params[i4 + 0] = 2.45 + rng.random() * 1.85;
        params[i4 + 1] = 1.85 + rng.random() * 1.75;
        params[i4 + 2] = 0.088 + rng.random() * 0.082;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 3.0; // mode 3: warm orange embers
        extra[i4 + 1] = 0.0;
        extra[i4 + 2] = 1.0;
        extra[i4 + 3] = rng.random();
      }

      // Mode 4 (512..639): 128 Lingering Cool Silver-White / Pale-Blue Electric Motes
      for (let i = 0; i < 128; i++, pi++) {
        const i3 = pi * 3;
        const i4 = pi * 4;
        const ang = rng.random() * Math.PI * 2;
        const r0 = 1.55 + rng.random() * 3.15;

        start[i3 + 0] = Math.cos(ang) * r0;
        start[i3 + 1] = 0.85 + rng.random() * 2.15;
        start[i3 + 2] = Math.sin(ang) * r0;

        vel[i3 + 0] = Math.cos(ang) * (0.05 + rng.random() * 0.22);
        vel[i3 + 1] = 0.14 + rng.random() * 0.34;
        vel[i3 + 2] = Math.sin(ang) * (0.05 + rng.random() * 0.22);

        params[i4 + 0] = 2.80 + rng.random() * 1.55;
        params[i4 + 1] = 1.85 + rng.random() * 1.65;
        params[i4 + 2] = 0.062 + rng.random() * 0.058;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 4.0; // mode 4: cool drifting electric motes
        extra[i4 + 1] = 0.0;
        extra[i4 + 2] = 1.0;
        extra[i4 + 3] = rng.random();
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

    this.lightSky = this.ctx.lights.acquire();
    this.lightFloor = this.ctx.lights.acquire();

    this._dischargedFx = false;
    this._dummyDecalDone = { left: false, right: false, back: false };

    this._initParticleData();
    this._resetVisualState();

    // Schedule deterministic staggered electric strikes on all 3 training dummies!
    const dummies = this.ctx.dummies;
    if (dummies?.hit) {
      const strikePlan = [
        { name: 'left', time: T_HIT_LEFT, strength: 1.12, twist: 0.36 },
        { name: 'right', time: T_HIT_RIGHT, strength: 1.15, twist: -0.36 },
        { name: 'back', time: T_HIT_BACK, strength: 1.18, twist: 0.24 }
      ];

      for (let i = 0; i < strikePlan.length; i++) {
        const s = strikePlan[i];
        const dPos = this._getDummyLocalXZ(s.name);
        const dist = Math.max(0.01, Math.hypot(dPos.x, dPos.z));
        const dx = dPos.x / dist;
        const dz = dPos.z / dist;

        // Primary lightning strike hit (restrained saturated violet flash so dummy stays dark!)
        dummies.hit(s.name, {
          time: s.time,
          strength: s.strength,
          dir: { x: dx, z: dz },
          stiffness: 110,
          damping: 0.24,
          twist: s.twist,
          flashColor: '#7438ff',
          flashIntensity: 0.16
        });

        // Secondary high-voltage surge jolt during peak floor burst
        dummies.hit(s.name, {
          time: s.time + 0.46,
          strength: 0.44,
          dir: { x: dx, z: dz },
          stiffness: 125,
          damping: 0.28,
          twist: -s.twist * 0.55,
          flashColor: '#3a8cff',
          flashIntensity: 0.10
        });
      }
    }
  }

  /**
   * Procedurally rebuild all active jagged & branching 3D lightning bolts on a
   * deterministic ~20 Hz stepped flicker schedule (zero allocations).
   */
  _rebuildLightning(t, eyeY) {
    const step = Math.floor(t * 20.0);
    // Rebuild only when stepped schedule ticks OR during fast discharge
    if (step === this._lastBoltStep) return;
    this._lastBoltStep = step;

    const pool = this.boltPool;
    pool.begin();

    if (t < 0.72 || t > 4.45) {
      pool.end();
      this.boltMesh.visible = false;
      return;
    }

    const stepRng = createRng((0x7e3957 ^ Math.imul(step + 13, 2654435761)) >>> 0);
    const rods = this._rods;
    const orbs = this._ballOrbs;

    /* ---- A. Crown Cage Perimeter & Cross Arcs ---- */
    const cageBuild = smoothstep(0.74, 1.05, t);
    const cageFade = 1.0 - smoothstep(2.45, 2.98, t);
    const cageEnv = cageBuild * cageFade;

    if (cageEnv > 0.02) {
      const peakBoost = smoothstep(T_DISCHARGE - 0.06, T_DISCHARGE + 0.06, t) * (1.0 - smoothstep(2.35, 2.75, t));
      for (let i = 0; i < ROD_COUNT; i++) {
        const a = rods[i];
        const b = rods[(i + 1) % ROD_COUNT];

        // During early ramp, stagger perimeter pairs; full closed crown!
        if (t < 1.12 && stepRng.random() > smoothstep(0.75, 1.10, t) * 1.15) continue;

        // Primary upper crown arc between adjacent rod finials
        emitJaggedBolt(pool, a.x, a.topY, a.z, b.x, b.topY, b.z, {
          segs: 10,
          jag: 0.22 + peakBoost * 0.06,
          wStart: 0.044 + peakBoost * 0.008,
          wEnd: 0.044 + peakBoost * 0.008,
          intensity: (0.74 + peakBoost * 0.10) * cageEnv,
          colorMix: 0.06 + peakBoost * 0.06,
          forkChance: 0.16,
          forkScale: 0.34,
          sag: 0.10
        }, stepRng);

        // Secondary drooping plasma strand during crown buildup & light accent after
        if (t >= 1.12 && t <= 2.45 && (t < T_DISCHARGE || i % 2 === 0)) {
          emitJaggedBolt(pool, a.x, a.topY - 0.12, a.z, b.x, b.topY - 0.12, b.z, {
            segs: 8,
            jag: 0.24,
            wStart: 0.026,
            wEnd: 0.026,
            intensity: (t < T_DISCHARGE ? 0.50 : 0.32) * cageEnv,
            colorMix: 0.08,
            forkChance: 0.08,
            forkScale: 0.28,
            sag: 0.28
          }, stepRng);
        }
      }

      if (t >= 1.15 && t <= 1.56) {
        const crossEnv = smoothstep(1.15, 1.32, t);
        for (let k = 0; k < 2; k++) {
          const i0 = (step + k * 3) % ROD_COUNT;
          const i1 = (i0 + 3) % ROD_COUNT;
          const r0 = rods[i0];
          const r1 = rods[i1];
          emitJaggedBolt(pool, r0.x, r0.topY, r0.z, r1.x, r1.topY, r1.z, {
            segs: 12,
            jag: 0.28,
            wStart: 0.036,
            wEnd: 0.036,
            intensity: 0.62 * crossEnv,
            colorMix: 0.08,
            forkChance: 0.12,
            forkScale: 0.32,
            sag: 0.18
          }, stepRng);
        }
      }
    }

    /* ---- B. Ball-Lightning Orb Tether Arcs ---- */
    const orbEnv = smoothstep(0.84, 1.02, t) * (1.0 - smoothstep(1.52, 1.65, t));
    if (orbEnv > 0.02) {
      for (let i = 0; i < BALL_ORB_COUNT; i++) {
        const orb = orbs[i];
        let bestIdx = 0;
        let bestD2 = 1e9;
        for (let r = 0; r < ROD_COUNT; r++) {
          const dx = rods[r].x - orb.x;
          const dz = rods[r].z - orb.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < bestD2) {
            bestD2 = d2;
            bestIdx = r;
          }
        }
        const nearRod = rods[bestIdx];
        emitJaggedBolt(pool, nearRod.x, nearRod.topY, nearRod.z, orb.x, orb.y, orb.z, {
          segs: 8,
          jag: 0.18,
          wStart: 0.038,
          wEnd: 0.034,
          intensity: 0.72 * orbEnv,
          colorMix: 0.10,
          forkChance: 0.12,
          forkScale: 0.32
        }, stepRng);
      }
    }

    /* ---- C. PEAK Thin White-Hot Sky-to-Centre Bolt + Violet Pyramid Canopy ---- */
    const mainBoltEnv = smoothstep(T_DISCHARGE - 0.04, T_DISCHARGE + 0.04, t) * (1.0 - smoothstep(2.14, T_MAIN_BOLT_END, t));
    if (mainBoltEnv > 0.02) {
      // 1. Crisp, blazing white-hot central lightning trunk plunging from vortex eye -> center!
      const trunkThick = lerp(0.145, 0.088, smoothstep(2.05, T_MAIN_BOLT_END, t));
      emitJaggedBolt(pool, 0, eyeY + 0.06, 0, 0, 0.10, 0, {
        segs: 18,
        jag: 0.36,
        wStart: trunkThick * 0.90,
        wEnd: trunkThick * 1.12,
        intensity: 1.24 * mainBoltEnv,
        colorMix: 0.10,
        forkChance: 0.26,
        forkScale: 0.36
      }, stepRng);

      // 2. Fine violet braided filament weaving around the central trunk
      emitJaggedBolt(pool, 0, eyeY + 0.02, 0, 0, 0.16, 0, {
        segs: 14,
        jag: 0.44,
        wStart: trunkThick * 0.38,
        wEnd: trunkThick * 0.42,
        intensity: 0.62 * mainBoltEnv,
        colorMix: 0.02,
        forkChance: 0.14,
        forkScale: 0.30
      }, stepRng);

      // 3. Dramatic Violet Pyramid Canopy Forks arching from Vortex Eye down to Rod Tops!
      //    Start slightly offset around the eye throat (r ~ 0.24 m) so branches don't stack
      //    on the exact same pixel and blow out the eye center.
      const canopyEnv = smoothstep(T_DISCHARGE - 0.02, T_DISCHARGE + 0.06, t) * (1.0 - smoothstep(2.08, 2.30, t));
      if (canopyEnv > 0.02) {
        for (let i = 0; i < ROD_COUNT; i++) {
          const r = rods[i];
          const isOuter = i === 0 || i === 3 || i === 4 || i === 7;
          // Show all 4 silhouette pyramid legs + 2 alternating inner branches per flicker step
          if (!isOuter && ((i + step) % 2 !== 0)) continue;
          const w = isOuter ? 0.062 : 0.038;
          const startR = 0.24;
          emitJaggedBolt(
            pool,
            r.cos * startR, eyeY + 0.02, r.sin * startR,
            r.x, r.topY, r.z,
            {
              segs: 14,
              jag: 0.30,
              wStart: w * 0.80,
              wEnd: w * 1.00,
              intensity: (isOuter ? 0.92 : 0.62) * canopyEnv,
              colorMix: 0.05,
              forkChance: isOuter ? 0.18 : 0.08,
              forkScale: 0.28
            },
            stepRng
          );
        }
      }
    }

    /* ---- D. Crisp Flickering Inward Crown Arcs & Residual Rod Whips ---- */
    const inwardEnv = smoothstep(T_DISCHARGE, T_DISCHARGE + 0.06, t) * (1.0 - smoothstep(2.38, 2.78, t));
    if (inwardEnv > 0.02) {
      // Only 3 alternating thin violet arcs diving inward (never 8 thick overlapping beams!)
      for (let i = 0; i < ROD_COUNT; i++) {
        if ((i + step) % 3 !== 0) continue;
        const r = rods[i];
        if (t > 2.35 && stepRng.random() > inwardEnv * 1.15) continue;
        emitJaggedBolt(pool, r.x, r.topY - 0.05, r.z, r.cos * 0.32, 0.28, r.sin * 0.32, {
          segs: 9,
          jag: 0.22,
          wStart: 0.028,
          wEnd: 0.032,
          intensity: 0.42 * inwardEnv,
          colorMix: 0.12,
          forkChance: 0.08,
          forkScale: 0.26,
          sag: 0.20
        }, stepRng);
      }

      // Stray upward spark whips snapping off rod tops right as main bolt cuts
      if (t >= 2.15 && t <= 2.52) {
        const whipEnv = Math.sin(saturate((t - 2.15) / 0.37) * Math.PI);
        for (let i = 0; i < ROD_COUNT; i += 2) {
          const r = rods[i];
          const tipX = r.x * 1.38 + (stepRng.random() - 0.5) * 0.45;
          const tipY = r.topY + 0.95 + stepRng.random() * 0.75;
          const tipZ = r.z * 1.38 + (stepRng.random() - 0.5) * 0.45;
          emitJaggedBolt(pool, r.x, r.topY, r.z, tipX, tipY, tipZ, {
            segs: 7,
            jag: 0.15,
            wStart: 0.036,
            wEnd: 0.010,
            intensity: 0.68 * whipEnv,
            colorMix: 0.14,
            forkChance: 0.12,
            forkScale: 0.34
          }, stepRng);
        }
      }
    }

    /* ---- E. Outward Violet Lightning Bolts Striking All 3 Training Dummies ---- */
    const dummyBoltConfigs = [
      { name: 'left', hitT: T_HIT_LEFT, rods: [3, 2] },
      { name: 'right', hitT: T_HIT_RIGHT, rods: [0, 1] },
      { name: 'back', hitT: T_HIT_BACK, rods: [5, 6] }
    ];

    for (let di = 0; di < dummyBoltConfigs.length; di++) {
      const dc = dummyBoltConfigs[di];
      const since = t - dc.hitT;
      if (since < 0.0) continue;

      this._getDummyStrikeLocalPos(dc.name, _vB);

      // Sustained direct rod-to-dummy lightning bolts
      const directEnv = smoothstep(0.0, 0.04, since) * (1.0 - smoothstep(1.12, 1.50, since));
      if (directEnv > 0.02) {
        for (let ri = 0; ri < dc.rods.length; ri++) {
          const r = rods[dc.rods[ri]];
          const isPrimary = ri === 0;
          if (!isPrimary && since > 1.08 && stepRng.random() > 0.55) continue;
          const startY = isPrimary ? r.topY : r.topY * 0.62;
          const targetY = isPrimary ? _vB.y + 0.06 : _vB.y - 0.16;
          emitJaggedBolt(pool, r.x, startY, r.z, _vB.x, targetY, _vB.z, {
            segs: 10,
            jag: 0.22,
            wStart: isPrimary ? 0.052 : 0.032,
            wEnd: isPrimary ? 0.044 : 0.028,
            intensity: (isPrimary ? 0.80 : 0.52) * directEnv,
            colorMix: isPrimary ? 0.06 : 0.02,
            forkChance: isPrimary ? 0.18 : 0.08,
            forkScale: 0.30,
            sag: isPrimary ? 0.08 : 0.26
          }, stepRng);
        }
      }

      // Residual crackling arcs wrapping around struck dummies
      const wrapEnv = smoothstep(0.85, 1.25, since) * (1.0 - smoothstep(2.15, 2.75, since));
      if (wrapEnv > 0.02) {
        const arcCount = since < 1.95 ? 2 : 1;
        for (let a = 0; a < arcCount; a++) {
          if (stepRng.random() > wrapEnv * 1.15) continue;
          const a0 = stepRng.random() * Math.PI * 2;
          const a1 = a0 + (stepRng.random() < 0.5 ? 1 : -1) * (1.1 + stepRng.random() * 1.3);
          const rad = 0.44 + stepRng.random() * 0.18;
          const y0 = 1.25 + stepRng.random() * 0.95;
          const y1 = 1.15 + stepRng.random() * 1.10;
          emitJaggedBolt(
            pool,
            _vB.x + Math.cos(a0) * rad, y0, _vB.z + Math.sin(a0) * rad,
            _vB.x + Math.cos(a1) * rad, y1, _vB.z + Math.sin(a1) * rad,
            {
              segs: 7,
              jag: 0.16,
              wStart: 0.036,
              wEnd: 0.030,
              intensity: 0.78 * wrapEnv,
              colorMix: 0.10,
              forkChance: 0.14,
              forkScale: 0.36
            },
            stepRng
          );
        }
      }
    }

    /* ---- F. Rod Short-Circuit Surface Sparks & Ground Crackles ---- */
    const rodShortEnv = smoothstep(2.52, 2.78, t) * (1.0 - smoothstep(3.12, 3.45, t));
    if (rodShortEnv > 0.02) {
      for (let i = 0; i < ROD_COUNT; i++) {
        const r = rods[i];
        if (stepRng.random() > rodShortEnv * 1.1) continue;
        const a0 = stepRng.random() * Math.PI * 2;
        const y0 = 0.25 + stepRng.random() * 0.95;
        const y1 = y0 + 0.55 + stepRng.random() * 0.65;
        emitJaggedBolt(
          pool,
          r.x + Math.cos(a0) * 0.18, y0, r.z + Math.sin(a0) * 0.18,
          r.x - Math.cos(a0) * 0.22, y1, r.z - Math.sin(a0) * 0.22,
          {
            segs: 6,
            jag: 0.16,
            wStart: 0.042,
            wEnd: 0.026,
            intensity: 0.76 * rodShortEnv,
            colorMix: 0.12,
            forkChance: 0.18,
            forkScale: 0.40
          },
          stepRng
        );
      }
    }

    const written = pool.end();
    this.boltMesh.visible = written > 0;
  }

  _updateDummiesStatus(t) {
    const dummies = this.ctx.dummies;
    if (!dummies) return;

    const specs = [
      { name: 'left', hitT: T_HIT_LEFT },
      { name: 'right', hitT: T_HIT_RIGHT },
      { name: 'back', hitT: T_HIT_BACK }
    ];

    // Pre-strike electric rim tension while crown charges
    const chargeAmbient = smoothstep(0.85, 1.50, t) * (1.0 - smoothstep(T_DISCHARGE, T_DISCHARGE + 0.15, t));

    for (let i = 0; i < specs.length; i++) {
      const { name, hitT } = specs[i];
      const since = t - hitT;

      if (since < 0.0) {
        _curRim.copy(_defaultRim).lerp(_violetRim, chargeAmbient * 0.65);
        dummies.setRim(name, _curRim, lerp(2.05, 1.85, chargeAmbient));
        dummies.setTint(name, null, 0);
        dummies.setStatus(name, 'electric', 0);
        dummies.setStatus(name, 'burn', 0);
        dummies.setSag(name, 0);
      } else {
        // 1. Electric shock status: keep mannequin DARK charcoal with flickering violet/cyan filaments!
        //    Moderate intensity (0.46) + deep saturated colors prevent pale glassy whiteout.
        const elecRamp = smoothstep(0.0, 0.04, since);
        const elecDecay = 1.0 - smoothstep(1.02, 1.56, since);
        const elecAmt = clamp(elecRamp * elecDecay, 0, 1);
        const elecCyanShift = smoothstep(0.32, 1.05, since);
        _lightColA.copy(_violetRim).lerp(_cyanRim, elecCyanShift * 0.38);
        dummies.setStatus(name, 'electric', elecAmt * 0.46, {
          color: _lightColA
        });

        // 2. Burn status: chars mannequin dark with glowing orange embers once electric subsides
        const burnIn = smoothstep(0.78, 1.48, since);
        const burnFade = 1.0 - smoothstep(3.15, 4.40, since);
        const burnAmt = clamp(burnIn * burnFade, 0, 1);
        const burnGlow = clamp(burnIn * (1.0 - smoothstep(2.50, 4.10, since)), 0, 1);
        dummies.setStatus(name, 'burn', burnAmt * 0.92, {
          glow: burnGlow * 0.64,
          color: '#ee460a',
          origin: this.centre
        });

        // 3. Restrained saturated rim (deep violet -> orange -> default cyan) & NO lightening tint!
        const rimWeight = clamp(Math.max(elecAmt, burnGlow * 0.85), 0, 1);
        _curRim.copy(_defaultRim);
        if (elecAmt > 0.01) {
          _curRim.lerp(_violetRim, elecAmt * 0.94);
        }
        if (burnGlow > 0.01) {
          _curRim.lerp(_orangeRim, burnGlow * (1.0 - elecAmt * 0.72) * 0.92);
        }
        dummies.setRim(name, _curRim, lerp(2.05, 1.58, rimWeight));
        dummies.setTint(name, null, 0);

        // Subtle post-electrocution recoil sag recovering cleanly
        const sagAmt = smoothstep(0.18, 0.65, since) * (1.0 - smoothstep(1.65, 3.10, since));
        dummies.setSag(name, sagAmt * 0.24);
      }

      // Compact local bolt-contact spark orb on dummy torso during lightning strike
      const df = this._dummyFlashes[name];
      const flashEnv = since >= 0.0
        ? smoothstep(0.0, 0.03, since) * (1.0 - smoothstep(0.85, 1.42, since))
        : 0.0;
      const surgePulse = since >= 0.0
        ? (Math.exp(-since * 5.5) * 0.75 + Math.exp(-Math.max(0, since - 0.46) * 6.0) * (since >= 0.46 ? 0.45 : 0.0))
        : 0.0;
      const orbInt = flashEnv * (0.28 + surgePulse * 0.48);
      df.mesh.visible = orbInt > 0.01;
      if (df.mesh.visible) {
        this._getDummyStrikeLocalPos(name, _vA);
        df.mesh.position.copy(_vA);
        df.mat.uniforms.uShotTime.value = t;
        df.mat.uniforms.uScale.value = lerp(0.18, 0.36, clamp(surgePulse, 0, 1));
        df.mat.uniforms.uIntensity.value = orbInt;
        df.mat.uniforms.uColorCore.value.set('#ece8ff');
        df.mat.uniforms.uColorHalo.value.copy(getColor(this.config.colorBoltViolet));
      }

      // One-shot local electric shockwave & arc decals at dummy base when bolt lands!
      if (since >= 0.0 && !this._dummyDecalDone[name]) {
        this._dummyDecalDone[name] = true;
        if (this.ctx.decals?.spawn) {
          const dXZ = this._getDummyLocalXZ(name);
          _decalPos.set(this.centre.x + dXZ.x, 0, this.centre.z + dXZ.z);
          const shockDecal = this.ctx.decals.spawn(DecalType.SHOCKWAVE, _decalPos, {
            radius: 1.28,
            life: 0.68,
            colorA: _shockDecalA,
            colorB: _shockDecalB,
            intensity: 0.50,
            width: 0.14,
            growth: 0.42,
            height: 0.026
          });
          if (shockDecal) {
            shockDecal.material.uniforms.uSeed.value = (i * 0.271 + 0.13) % 1.0;
            shockDecal.mesh.rotation.y = (i * 2.094 + 0.31) % (Math.PI * 2);
          }
          const arcDecal = this.ctx.decals.spawn(DecalType.ARC, _decalPos, {
            radius: 1.22,
            life: 1.50,
            colorA: _arcDecalA,
            colorB: _arcDecalB,
            intensity: 0.44,
            width: 0.50,
            growth: 0.14,
            height: 0.024
          });
          if (arcDecal) {
            arcDecal.material.uniforms.uSeed.value = (i * 0.389 + 0.57) % 1.0;
            arcDecal.mesh.rotation.y = (i * 2.094 + 1.18) % (Math.PI * 2);
          }
        }
      }
    }
  }

  onUpdate(t, dt) {
    const cfg = this.config;
    const cloudY = cfg.cloudHeight;
    const rodR = cfg.rodRadius;
    const rodH = cfg.rodHeight;

    const colCloudDark = getColor(cfg.colorCloudDark);
    const colCloudLight = getColor(cfg.colorCloudLight);
    const colEyeViolet = getColor(cfg.colorEyeViolet);
    const colRodCore = getColor(cfg.colorRodCore);
    const colRodHalo = getColor(cfg.colorRodHalo);
    const colBoltViolet = getColor(cfg.colorBoltViolet);
    const colBoltCyan = getColor(cfg.colorBoltCyan);
    const colFloorCyan = getColor(cfg.colorFloorCyan);
    const colScorchHot = getColor(cfg.colorScorchHot);
    const colScorchMid = getColor(cfg.colorScorchMid);
    const colScorchCool = getColor(cfg.colorScorchCool);
    const colSmoke = getColor(cfg.colorSmoke);

    /* ====================================================================== */
    /* 1. OVERHEAD SWIRLING STORM CLOUD VORTEX & GLOWING VIOLET EYE           */
    /* ====================================================================== */
    const cloudIn = smoothstep(0.08, 0.55, t);
    const cloudOut = 1.0 - smoothstep(4.25, 5.95, t);
    const cloudOp = cloudIn * cloudOut * cfg.cloudOpacity;
    this.cloudMesh.visible = cloudOp > 0.004;

    // Position vortexGroup & apply gentle orbit-safe pitch tilt toward low-elevation cameras
    // so the swirling spiral & eye read cleanly in the upper third of showcase AND all 360°
    // horizontal orbits, while leveling flat when viewed from high orbit elevations!
    this.vortexGroup.position.set(0, cloudY, 0);
    const cam = this.ctx.camera;
    if (cam) {
      // Remove any residual camera shake from the prior render so cloud tilt stays deterministic across seeks.
      const rig = this.ctx.shake?.rig;
      let camX = cam.position.x;
      let camY = cam.position.y;
      let camZ = cam.position.z;
      if (rig?.showcase && rig.locked) {
        const sc = settings.camera;
        if (Math.hypot(camX - sc.showcasePosX, camY - sc.showcasePosY, camZ - sc.showcasePosZ) < 1.0) {
          camX = sc.showcasePosX;
          camY = sc.showcasePosY;
          camZ = sc.showcasePosZ;
        }
      } else if (rig?._lastShake) {
        camX -= rig._lastShake.x;
        camY -= rig._lastShake.y;
        camZ -= rig._lastShake.z;
      }
      const cdx = camX - this.centre.x;
      const cdy = camY - cloudY;
      const cdz = camZ - this.centre.z;
      const horiz = Math.hypot(cdx, cdz);
      if (horiz > 1e-3) {
        const relEl = Math.atan2(cdy, horiz);
        // Full tilt around showcase elevation (~+4 deg), fading smoothly to flat above ~+26 deg
        const tiltW = smoothstep(-0.45, -0.10, relEl) * (1.0 - smoothstep(0.14, 0.48, relEl));
        const tiltAng = (cfg.cloudTilt ?? 0.42) * tiltW;
        if (tiltAng > 1e-4) {
          // Horizontal axis perpendicular to camera direction: cross((0,1,0), toCamXZ) = (cdz, 0, -cdx)
          _vTiltAxis.set(cdz / horiz, 0, -cdx / horiz);
          _qTilt.setFromAxisAngle(_vTiltAxis, -tiltAng);
          this.vortexGroup.quaternion.copy(_qTilt);
        } else {
          this.vortexGroup.quaternion.identity();
        }
      } else {
        this.vortexGroup.quaternion.identity();
      }
    } else {
      _vTiltAxis.set(1, 0, 0);
      _qTilt.setFromAxisAngle(_vTiltAxis, -(cfg.cloudTilt ?? 0.42));
      this.vortexGroup.quaternion.copy(_qTilt);
    }

    // Eye glows across 0.78-3.25s, flares cleanly during peak strike
    const eyeGlowEnv = smoothstep(0.76, 1.12, t) * (1.0 - smoothstep(2.70, 3.25, t));
    const boltFlash = smoothstep(T_DISCHARGE - 0.04, T_DISCHARGE + 0.04, t) * (1.0 - smoothstep(2.12, 2.42, t));
    const flickerFlash = boltFlash * (0.78 + 0.22 * Math.sin(t * 48.0));
    const cloudThin = smoothstep(3.40, 5.05, t);

    if (this.cloudMesh.visible) {
      this.cloudMesh.position.set(0, 0, 0);
      // Slight gentle expansion as clouds gather then widen while dissipating
      const cScale = lerp(0.86, 1.0, smoothstep(0.08, 0.72, t)) * lerp(1.0, 1.08, cloudThin);
      this.cloudMesh.scale.set(cScale, 1.0, cScale);
      const u = this.cloudMat.uniforms;
      u.uShotTime.value = t;
      u.uOpacity.value = cloudOp;
      u.uTighten.value = smoothstep(0.15, 1.35, t) * (1.0 - cloudThin * 0.65);
      u.uEyeGlow.value = (eyeGlowEnv * 0.92 + flickerFlash * 0.42) * cfg.eyeGlow;
      u.uFlash.value = flickerFlash;
      u.uThin.value = cloudThin;
      u.uColorCloudDark.value.copy(colCloudDark);
      u.uColorCloudLight.value.copy(colCloudLight);
      u.uColorEye.value.copy(colEyeViolet);
    }

    const eyeDiscInt = (eyeGlowEnv * 1.05 + flickerFlash * 0.45) * cfg.eyeGlow;
    this.eyeMesh.visible = eyeDiscInt > 0.005;
    if (this.eyeMesh.visible) {
      this.eyeMesh.position.set(0, 0, 0);
      // Contracts slightly to tiny violet dot as it dies out (3.15s!)
      const eyeScale = lerp(0.32, 1.0, smoothstep(0.76, 1.20, t)) * lerp(1.0, 0.36, smoothstep(2.78, 3.22, t));
      this.eyeMesh.scale.set(eyeScale, 1.0, eyeScale);
      const u = this.eyeMat.uniforms;
      u.uShotTime.value = t;
      u.uIntensity.value = eyeDiscInt;
      u.uFlash.value = flickerFlash;
      u.uColorMid.value.copy(colEyeViolet);
    }

    /* ====================================================================== */
    /* 2. EIGHT VERTICAL RUNE-LIGHT RODS + TOP CORONA ORBS + FLOOR GLOWS      */
    /* ====================================================================== */
    // Fast initial surge
    const rodRise = lerp(0.84, 1.0, Easing.outCubic(saturate(t / 0.24)));
    const rodSink = 1.0 - smoothstep(4.95, 6.05, t);
    const rodHCur = rodH * rodRise * rodSink;

    const rodCharge = smoothstep(0.40, 1.15, t) * (1.0 - smoothstep(2.45, 2.95, t));
    const rodGlowBase = (1.0 - smoothstep(2.68, 3.24, t)) * (0.92 + rodCharge * 0.24 + flickerFlash * 0.14);
    const rodFlicker = smoothstep(2.50, 2.80, t) * (1.0 - smoothstep(3.15, 3.35, t));
    const scorchBounce = smoothstep(2.15, 2.95, t) * (1.0 - smoothstep(4.60, 5.85, t));

    const uRod = this.rodMat.uniforms;
    uRod.uShotTime.value = t;
    uRod.uRuneGlow.value = rodGlowBase * cfg.rodGlow;
    uRod.uCharge.value = rodCharge;
    uRod.uFlicker.value = rodFlicker;
    uRod.uScorchBounce.value = scorchBounce;
    uRod.uColorRuneCore.value.copy(colRodCore);
    uRod.uColorRuneHalo.value.copy(colRodHalo);
    uRod.uColorScorch.value.copy(colScorchMid);

    const floorGlowInt = rodGlowBase * 0.78 * rodSink;
    this.rodGlowMat.uniforms.uIntensity.value = floorGlowInt;
    this.rodGlowMat.uniforms.uColor.value.copy(colRodHalo);

    const coronaIn = smoothstep(0.36, 0.56, t);
    const coronaOut = 1.0 - smoothstep(2.48, 2.88, t);
    const coronaEnv = coronaIn * coronaOut;

    for (let i = 0; i < ROD_COUNT; i++) {
      const r = this._rods[i];
      r.x = r.cos * rodR;
      r.z = r.sin * rodR;
      r.topY = rodHCur;

      r.mesh.visible = rodHCur > 0.04;
      if (r.mesh.visible) {
        r.mesh.position.set(r.x, 0, r.z);
        r.mesh.scale.set(1.0, rodHCur, 1.0);
      }

      r.glowMesh.visible = floorGlowInt > 0.01;
      if (r.glowMesh.visible) {
        r.glowMesh.position.set(r.x, 0.015, r.z);
      }

      const cInt = coronaEnv * (0.58 + flickerFlash * 0.22 + 0.08 * Math.sin(t * 24.0 + i * 1.9));
      r.coronaMesh.visible = cInt > 0.01;
      if (r.coronaMesh.visible) {
        r.coronaMesh.position.set(r.x, rodHCur + 0.04, r.z);
        r.coronaMat.uniforms.uShotTime.value = t;
        r.coronaMat.uniforms.uScale.value = lerp(0.12, 0.22, smoothstep(0.38, 0.85, t)) + flickerFlash * 0.04;
        r.coronaMat.uniforms.uIntensity.value = cInt;
        r.coronaMat.uniforms.uColorHalo.value.copy(colBoltViolet);
      }
    }

    /* ====================================================================== */
    /* 3. ORBITING BALL-LIGHTNING ORBS INSIDE CROWN CAGE            */
    /* ====================================================================== */
    const ballIn = smoothstep(0.72, 0.96, t);
    const ballOut = 1.0 - smoothstep(1.50, 1.64, t);
    const ballEnv = ballIn * ballOut;
    const diveIn = smoothstep(1.28, 1.56, t);

    for (let i = 0; i < BALL_ORB_COUNT; i++) {
      const orb = this._ballOrbs[i];
      orb.mesh.visible = ballEnv > 0.01;
      if (!orb.mesh.visible) continue;

      const ang = orb.baseAng + t * orb.speed;
      const detach = Easing.outQuad(saturate((t - 0.72) / 0.36));
      const rOrb = lerp(rodR * 0.92, rodR * orb.rFrac, detach) * lerp(1.0, 0.24, diveIn);
      const yOrb = lerp(rodH - 0.08, orb.yBase + Math.sin(t * 3.8 + orb.phase) * 0.28, detach) * lerp(1.0, 0.48, diveIn);

      orb.x = Math.cos(ang) * rOrb;
      orb.y = Math.max(0.35, yOrb);
      orb.z = Math.sin(ang) * rOrb;
      orb.mesh.position.set(orb.x, orb.y, orb.z);

      orb.mat.uniforms.uShotTime.value = t;
      orb.mat.uniforms.uScale.value = lerp(0.15, 0.27, ballIn) * (0.90 + 0.14 * Math.sin(t * 19.0 + i));
      orb.mat.uniforms.uIntensity.value = ballEnv * 0.82;
      orb.mat.uniforms.uColorHalo.value.copy(colBoltViolet);
    }

    /* ====================================================================== */
    /* 4. PROCEDURAL BRANCHING 3D LIGHTNING BOLTS (CAGE, SKY BOLT, DUMMIES)   */
    /* ====================================================================== */
    this.boltMat.uniforms.uGlow.value = cfg.boltGlow;
    this.boltMat.uniforms.uColorViolet.value.copy(colBoltViolet);
    this.boltMat.uniforms.uColorCyan.value.copy(colBoltCyan);
    this._rebuildLightning(t, cloudY);

    /* ====================================================================== */
    /* 5. PEAK DISCHARGE ONE-SHOTS, FLOOR CYAN BURST & UPWARD PLASMA SHARDS   */
    /* ====================================================================== */
    if (t >= T_DISCHARGE && !this._dischargedFx) {
      this._dischargedFx = true;
      this.ctx.shake?.add?.(0.56, 1.85, 26);
      this.ctx.flash?.trigger?.(_flashCol, 0.014, 0.002); // strictly <= 0.02
    }
    if (t >= T_DISCHARGE && t <= 2.35) {
      const rumble = 1.0 - smoothstep(1.95, 2.35, t);
      this.ctx.shake?.rumble?.(rumble * 0.18, dt);
    }

    const tau = t - T_DISCHARGE;
    const floorBurstActive = tau > -0.02 && t < 3.45;
    this.floorBurstMesh.visible = floorBurstActive;
    if (floorBurstActive) {
      const tPos = Math.max(0.0, tau);
      // Compact initial starburst -> vivid scalloped cyan wave
      // reaching outer rune rim while hollowing out smoothly!
      const outerR = 1.24 + Easing.outQuad(saturate(tPos / 1.18)) * 3.96;
      const innerR = tPos < 0.54 ? 0.0 : lerp(0.0, 4.55, smoothstep(0.54, 1.48, tPos));
      const waveOp = smoothstep(0.0, 0.10, tPos) * (1.0 - smoothstep(1.14, 1.60, tPos));
      const coreOp = smoothstep(0.0, 0.05, tPos) * (1.0 - smoothstep(1.16, 1.76, tPos));

      const u = this.floorBurstMat.uniforms;
      u.uShotTime.value = t;
      u.uOuterR.value = outerR;
      u.uInnerR.value = innerR;
      u.uWaveOpacity.value = waveOp * 0.92;
      u.uCenterCore.value = coreOp * (0.90 - smoothstep(0.66, 1.55, tPos) * 0.36);
      u.uGlow.value = cfg.floorBurstGlow;
      u.uColorCyan.value.copy(colFloorCyan);
      u.uColorViolet.value.copy(colBoltViolet);
    }

    // Upward-flaring 3D spiky cyan plasma crown flames
    const spikesOp = smoothstep(T_DISCHARGE, T_DISCHARGE + 0.06, t) * (1.0 - smoothstep(2.26, 2.68, t));
    this.floorSpikesMesh.visible = spikesOp > 0.005;
    if (this.floorSpikesMesh.visible) {
      const u = this.floorSpikesMat.uniforms;
      u.uShotTime.value = t;
      u.uExpand.value = Easing.outQuad(saturate((t - T_DISCHARGE) / 0.90)) * 1.05;
      u.uHeightScale.value = lerp(1.24, 0.68, saturate((t - T_DISCHARGE) / 1.05));
      u.uOpacity.value = spikesOp;
      u.uColorCyan.value.copy(colFloorCyan);
    }

    // Compact central impact plasma spark billboard — violet residual core!
    const cFlashEnv = smoothstep(T_DISCHARGE - 0.02, T_DISCHARGE + 0.05, t) * (1.0 - smoothstep(3.05, 3.45, t));
    this.centerFlashMesh.visible = cFlashEnv > 0.005;
    if (this.centerFlashMesh.visible) {
      this.centerFlashMesh.position.set(0, 0.30, 0);
      const peakPhase = 1.0 - smoothstep(2.15, 2.75, t);
      const u = this.centerFlashMat.uniforms;
      u.uShotTime.value = t;
      u.uScale.value = lerp(0.38, 0.50, peakPhase);
      u.uIntensity.value = cFlashEnv * lerp(0.60, 0.62, peakPhase);
      u.uColorCore.value.set('#f0f8ff');
      u.uColorHalo.value.copy(peakPhase > 0.4 ? colFloorCyan : colBoltViolet);
    }

    /* ====================================================================== */
    /* 6. LICHTENBERG FRACTAL SCORCH DECALS RACING OUTWARD & COOLING          */
    /* ====================================================================== */
    const scorchTau = t - T_SCORCH_START;
    const scorchActive = scorchTau > 0.0 && t < 6.18;
    this.scorchMesh.visible = scorchActive;
    if (scorchActive) {
      // Races outward from center (1.95s) past outer rune rim & dummies (2.70-3.30s)!
      const growFront = Easing.outCubic(saturate(scorchTau / 1.48)) * 1.12;
      // Blazes bright molten orange, cools smoothly into embers & char in linger!
      const heat = 1.0 - smoothstep(3.65, 5.75, t) * 0.78;
      const scorchOp = smoothstep(0.0, 0.14, scorchTau) * (1.0 - smoothstep(4.85, 6.15, t));

      const u = this.scorchMat.uniforms;
      u.uShotTime.value = t;
      u.uGrowFront.value = growFront;
      u.uHeat.value = heat;
      u.uOpacity.value = scorchOp;
      u.uGlow.value = cfg.scorchGlow;
      u.uColorHot.value.copy(colScorchHot);
      u.uColorMid.value.copy(colScorchMid);
      u.uColorCool.value.copy(colScorchCool);
    }

    /* ====================================================================== */
    /* 7. RISING SMOKE COLUMN, SPARK FOUNTAINS, FIRE BURSTS & EMBER MOTES     */
    /* ====================================================================== */
    const smokeActive = t >= T_SMOKE_START && t <= 6.15;
    this.smokeMesh.visible = smokeActive;
    if (smokeActive) {
      const smokeFade = 1.0 - smoothstep(4.65, 6.05, t);
      const u = this.smokeMat.uniforms;
      u.uShotTime.value = t;
      u.uOpacity.value = cfg.smokeOpacity * smokeFade;
      u.uBaseGlow.value = smoothstep(T_SMOKE_START, 2.55, t) * (1.0 - smoothstep(2.95, 3.65, t));
      u.uEyeGlow.value = eyeGlowEnv;
      u.uColorSmoke.value.copy(colSmoke);
      u.uColorFire.value.copy(colScorchMid);
      u.uColorViolet.value.copy(colEyeViolet);
    }

    const particlesActive = t >= T_HIT_LEFT && t <= 6.15;
    this.particleMesh.visible = particlesActive;
    if (particlesActive) {
      const u = this.particleMat.uniforms;
      u.uShotTime.value = t;
      u.uGlow.value = cfg.sparkGlow;
      u.uColorViolet.value.copy(colBoltViolet);
      u.uColorCyan.value.copy(colBoltCyan);
      u.uColorOrange.value.copy(colScorchMid);
      u.uColorGold.value.copy(colScorchHot);
    }

    /* ====================================================================== */
    /* 8. RUNE CIRCLE GLOW, POOLED POINT LIGHTS & TRAINING DUMMY IMPACTS      */
    /* ====================================================================== */
    if (this.ctx.runes) {
      if (t < 2.55) {
        // Keep inlaid arena rune circle warm metallic gold (only subtle reflection!)
        const chargeGlow = smoothstep(0.60, 1.50, t) * 0.05;
        const strikeGlow = smoothstep(T_DISCHARGE, T_DISCHARGE + 0.08, t) * (1.0 - smoothstep(2.15, 2.55, t));
        _lightColA.copy(colRodHalo).lerp(colFloorCyan, strikeGlow * 0.45);
        this.ctx.runes.setGlow(_lightColA, chargeGlow + strikeGlow * 0.08);
        this.ctx.runes.setTint(_lightColA, chargeGlow * 0.18 + strikeGlow * 0.05);
      } else {
        // Subtle warm amber-orange reflection from Lichtenberg scorch
        const warmGlow = smoothstep(2.55, 3.05, t) * (1.0 - smoothstep(4.45, 5.85, t));
        this.ctx.runes.setGlow(colScorchMid, warmGlow * 0.18);
        this.ctx.runes.setTint(colScorchHot, warmGlow * 0.12);
      }
    }

    // Tight, restrained dynamic pooled point lights (keep dark stone & dummies readable, zero wash!)
    const lScale = cfg.lightIntensity;
    const skyLightInt = (eyeGlowEnv * 1.35 + flickerFlash * 2.1) * lScale;
    _lightPosA.set(this.centre.x, cloudY - 0.35, this.centre.z);
    _lightColA.copy(colEyeViolet).lerp(colBoltCyan, flickerFlash * 0.35);
    this.ctx.lights.set(this.lightSky, _lightPosA, _lightColA, skyLightInt, 11.0, dt);

    if (t < 2.68) {
      const rodAmbient = 0.72 * (1.0 - smoothstep(2.45, 2.68, t));
      const burstPower = smoothstep(T_DISCHARGE, T_DISCHARGE + 0.05, t) * (1.0 - smoothstep(2.15, 2.68, t));
      _lightPosB.set(this.centre.x, 1.35, this.centre.z);
      _lightColB.copy(colRodHalo).lerp(colFloorCyan, burstPower * 0.75);
      this.ctx.lights.set(this.lightFloor, _lightPosB, _lightColB, (rodAmbient + burstPower * 2.15) * lScale, 10.0, dt);
    } else {
      const scorchLight = smoothstep(2.68, 3.05, t) * (1.0 - smoothstep(4.55, 5.85, t));
      _lightPosB.set(this.centre.x, 1.15, this.centre.z);
      _lightColB.copy(colScorchMid);
      this.ctx.lights.set(this.lightFloor, _lightPosB, _lightColB, scorchLight * 2.1 * lScale, 10.5, dt);
    }

    this._updateDummiesStatus(t);
  }

  onDestroy() {
    this.ctx.lights?.release?.(this.lightSky);
    this.ctx.lights?.release?.(this.lightFloor);
    this.lightSky = null;
    this.lightFloor = null;
    this.ctx.runes?.reset?.();
    this.ctx.dummies?.resetAll?.();
    this._resetVisualState();
  }

  dispose() {
    this.cloudGeo?.dispose();
    this.cloudMat?.dispose();
    this.eyeGeo?.dispose();
    this.eyeMat?.dispose();
    this.rodTex?.dispose();
    this.rodGeo?.dispose();
    this.rodMat?.dispose();
    this.rodGlowGeo?.dispose();
    this.rodGlowMat?.dispose();
    this.unitQuadGeo?.dispose();
    for (let i = 0; i < this._rods.length; i++) this._rods[i].coronaMat?.dispose();
    for (let i = 0; i < this._ballOrbs.length; i++) this._ballOrbs[i].mat?.dispose();
    this.centerFlashMat?.dispose();
    for (const key of Object.keys(this._dummyFlashes)) this._dummyFlashes[key].mat?.dispose();
    this.boltPool?.geo?.dispose();
    this.boltMat?.dispose();
    this.scorchTex?.dispose();
    this.scorchGeo?.dispose();
    this.scorchMat?.dispose();
    this.floorBurstGeo?.dispose();
    this.floorBurstMat?.dispose();
    this.floorSpikesGeo?.dispose();
    this.floorSpikesMat?.dispose();
    this._smoke?.geo?.dispose();
    this.smokeMat?.dispose();
    this._particles?.geo?.dispose();
    this.particleMat?.dispose();
    super.dispose();
  }
}
