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
  buildCenteredUnitQuad,
  buildCubeFaceShellGeometry,
  buildFloorQuad,
  buildInstancedStripGeometry,
  buildOrbitalArcsGeometry,
  buildStarburstSpikeGeometry,
  buildVoxelCubeGeometry,
  buildWireframeCubeGeometry
} from '../../materials/shots/glitch/GlitchGeometry.js';
import {
  createDataBeamMaterial,
  createFloorImpactMaterial,
  createGlitchCoreMaterial,
  createGlitchDistortionMaterial,
  createGlitchSlabMaterial,
  createGridShockwaveMaterial,
  createHoloCubeFaceMaterial,
  createOrbitalArcMaterial,
  createPixelGlyphMaterial,
  createPixelSparkMaterial,
  createStarburstRayMaterial,
  createVoxelCubeMaterial,
  createWireframeCubeMaterial
} from '../../materials/shots/glitch/GlitchMaterials.js';

/* -------------------------------------------------------------------------- */
/* Timeline constants               */
/*   0.00s: resting arena                                               */
/*   0.15-0.75s: neon-cyan wireframe cube drops from sky + beams    */
/*   0.90s: cube lands on centre; digital impact ring + reality glitch  */
/*   1.05-2.10s: floor voxels lift & scatter; falling pixel-glyph   */
/*                         columns; RGB-split / datamosh tear bands; gold     */
/*                         rune surge; chromatic magenta ghost cube           */
/*   2.15-2.40s: voxels gather into giant cube sphere -> implode  */
/*   2.40s: saturated neon starburst explosion + flying cubes + grid    */
/*   2.70s: expanding neon wireframe GRID ring reaches r = 4.95m        */
/*                -> strong dummy impacts, breaking voxels, 'holo' + jitter   */
/*   3.00-3.90s: orbital cyan/magenta arcs + churning cube sphere   */
/*   3.75-6.20s: voxels snap back into floor; dummies snap clean;  */
/*                          residual pixel sparks & faint glitch flicker      */
/* -------------------------------------------------------------------------- */
const T_CUBE_START = 0.06;
const T_CUBE_LAND = 0.90;
const T_BEAM_START = 0.34;
const T_BEAM_END = 1.42;
const T_VOXEL_START = 0.96;
const T_GATHER_START = 2.04;
const T_IMPLODE_START = 2.24;
const T_DETONATE = 2.40;
const T_RING_START = 2.12;
const T_SHOCK_HIT = 2.70; // exact timestamp leading grid ring crosses r = 4.95 m!
const T_CORE_SPHERE_START = 2.94;
const T_CORE_SPHERE_END = 4.08;
const T_SNAP_BACK = 3.42;
const TOTAL_DURATION = 6.20;

const CORE_Y = 1.66;

const BEAM_COUNT = 7;
const GLYPH_COL_COUNT = 28;
const SLAB_COUNT = 38;
const DISTORT_SLAB_COUNT = 18;
const RAY_COUNT = 56;
const ORBIT_ARC_COUNT = 8;

const FLOOR_VOXEL_COUNT = 100;
const SPHERE_VOXEL_COUNT = 62;
const DUMMY_VOXEL_PER = 22;
const DUMMY_VOXEL_COUNT = DUMMY_VOXEL_PER * 3;
const TOTAL_VOXEL_COUNT = FLOOR_VOXEL_COUNT + SPHERE_VOXEL_COUNT + DUMMY_VOXEL_COUNT;

const SPARK_COUNT = 440; // 270 radial burst comets/blocks + 98 residual motes + 72 dummy pixel flickers

const DEFAULT_DUMMIES = {
  left: { x: -4.287, z: 2.475 },
  right: { x: 4.287, z: 2.475 },
  back: { x: 0.0, z: -4.95 }
};

/* Pre-allocated scratch math objects (ZERO per-frame allocations) */
const _mat4 = new Matrix4();
const _zeroMat = new Matrix4().makeScale(0, 0, 0);
const _pos = new Vector3();
const _scale = new Vector3();
const _quat = new Quaternion();
const _euler = new Euler();
const _up = new Vector3(0, 1, 0);
const _lightPosA = new Vector3();
const _lightPosB = new Vector3();
const _lightColA = new Color();
const _lightColB = new Color();
const _decalPos = new Vector3();
const _flashCol = new Color('#7ef8ff');
const _defaultRim = new Color('#3fd8ff');
const _cyanCol = new Color('#14f0ff');
const _magentaCol = new Color('#ff1ee0');
const _curCol = new Color();

/** Deterministic pseudo-random helper for quantized glitch ticks (no Math.random). */
function detHash(n) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

/**
 * Expanding floor grid shockwave leading ring radius (metres).
 */
function evalShockRadius(t) {
  const tau = t - T_RING_START;
  if (tau <= 0) return 0;
  return 1.35 + 6.2069 * tau;
}

/**
 * 07 — Glitch Cascade (`glitch`).
 */
export class GlitchAbility extends ShotAbility {
  constructor(context) {
    super('glitch', context, TOTAL_DURATION);
  }

  createShaders() {
    this.root = new Group();
    this.root.name = 'GlitchCascadeRoot';
    this.root.layers.set(LAYER.VFX);
    this.group.add(this.root);

    /* ---- 1. Holographic Neon-Cyan Wireframe Cube + Chromatic Magenta Ghost + Scanline Faces ---- */
    this.wireCubeGeo = buildWireframeCubeGeometry(0.034);
    this.wireCubeMat = createWireframeCubeMaterial(false);
    this.wireCubeMesh = new Mesh(this.wireCubeGeo, this.wireCubeMat);
    this.wireCubeMesh.layers.set(LAYER.VFX);
    this.wireCubeMesh.renderOrder = 10;
    this.wireCubeMesh.frustumCulled = false;
    this.root.add(this.wireCubeMesh);

    this.ghostCubeMat = createWireframeCubeMaterial(true);
    this.ghostCubeMesh = new Mesh(this.wireCubeGeo, this.ghostCubeMat);
    this.ghostCubeMesh.layers.set(LAYER.VFX);
    this.ghostCubeMesh.renderOrder = 9;
    this.ghostCubeMesh.frustumCulled = false;
    this.root.add(this.ghostCubeMesh);

    this.faceShellGeo = buildCubeFaceShellGeometry();
    this.faceShellMat = createHoloCubeFaceMaterial();
    this.faceShellMesh = new Mesh(this.faceShellGeo, this.faceShellMat);
    this.faceShellMesh.layers.set(LAYER.VFX);
    this.faceShellMesh.renderOrder = 8;
    this.faceShellMesh.frustumCulled = false;
    this.root.add(this.faceShellMesh);

    /* ---- 2. Sky Vertical Data Beams ---- */
    this._beams = buildInstancedStripGeometry(BEAM_COUNT, false);
    this.beamMat = createDataBeamMaterial();
    this.beamMesh = new Mesh(this._beams.geo, this.beamMat);
    this.beamMesh.layers.set(LAYER.VFX);
    this.beamMesh.renderOrder = 9;
    this.beamMesh.frustumCulled = false;
    this.root.add(this.beamMesh);

    /* ---- 3. Cube Landing Floor Impact Splash ---- */
    this.floorImpactGeo = buildFloorQuad(11.0);
    this.floorImpactMat = createFloorImpactMaterial();
    this.floorImpactMesh = new Mesh(this.floorImpactGeo, this.floorImpactMat);
    this.floorImpactMesh.position.set(0, 0.018, 0);
    this.floorImpactMesh.layers.set(LAYER.VFX);
    this.floorImpactMesh.renderOrder = 4;
    this.floorImpactMesh.frustumCulled = false;
    this.root.add(this.floorImpactMesh);

    /* ---- 4. Expanding Neon Wireframe GRID Floor Shockwave ---- */
    this.gridWaveGeo = buildFloorQuad(30.0);
    this.gridWaveMat = createGridShockwaveMaterial();
    this.gridWaveMesh = new Mesh(this.gridWaveGeo, this.gridWaveMat);
    this.gridWaveMesh.position.set(0, 0.022, 0);
    this.gridWaveMesh.layers.set(LAYER.VFX);
    this.gridWaveMesh.renderOrder = 5;
    this.gridWaveMesh.frustumCulled = false;
    this.root.add(this.gridWaveMesh);

    /* ---- 5. Instanced 3D Glitch Voxel Cubes (Floor + Sphere + Exploding + Dummy Shatter) ---- */
    this.voxelGeo = buildVoxelCubeGeometry();
    this._voxelData = new Float32Array(TOTAL_VOXEL_COUNT * 4);
    this._voxelDataAttr = new InstancedBufferAttribute(this._voxelData, 4);
    this._voxelDataAttr.setUsage(DynamicDrawUsage);
    this.voxelGeo.setAttribute('aVoxelData', this._voxelDataAttr);

    this.voxelMat = createVoxelCubeMaterial();
    this.voxelMesh = new InstancedMesh(this.voxelGeo, this.voxelMat, TOTAL_VOXEL_COUNT);
    this.voxelMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.voxelMesh.layers.set(LAYER.VFX);
    this.voxelMesh.renderOrder = 7;
    this.voxelMesh.frustumCulled = false;
    this.root.add(this.voxelMesh);

    this._floorVoxels = Array.from({ length: FLOOR_VOXEL_COUNT }, () => ({
      tLift: 1.0,
      ang: 0,
      r0: 2.0,
      rOut: 3.5,
      yPeak: 0.4,
      size: 0.28,
      bobFreq: 3.0,
      bobPhase: 0,
      rotY0: 0,
      spinX: 0,
      spinY: 0,
      spinZ: 0,
      joinsSphere: false,
      sphDir: new Vector3(0, 1, 0),
      sphR: 1.4,
      explSpeed: 5.0,
      explVy: 2.5,
      grav: 9.0,
      bounce: 0.3,
      snapDelay: 0,
      colorMix: 0,
      seed: 0
    }));

    this._sphereVoxels = Array.from({ length: SPHERE_VOXEL_COUNT }, () => ({
      sphDir: new Vector3(0, 1, 0),
      sphR: 1.35,
      explSpeed: 4.5,
      size: 0.28,
      rotX: 0,
      rotY: 0,
      rotZ: 0,
      spinX: 0,
      spinY: 0,
      spinZ: 0,
      orbitSpd: 1.5,
      colorMix: 0,
      seed: 0
    }));

    this._dummyVoxels = Array.from({ length: DUMMY_VOXEL_COUNT }, () => ({
      sx: 0,
      sy: 1.5,
      sz: 0,
      vx: 0,
      vy: 2.0,
      vz: 0,
      grav: 10.5,
      bounce: 0.28,
      size: 0.16,
      delay: 0,
      life: 1.25,
      rx: 0,
      ry: 0,
      rz: 0,
      spinX: 0,
      spinY: 0,
      spinZ: 0,
      colorMix: 0,
      seed: 0
    }));

    /* ---- 6. Falling Columns of Neon Abstract Pixel Glyphs ---- */
    this._glyphCols = buildInstancedStripGeometry(GLYPH_COL_COUNT, false);
    this.glyphMat = createPixelGlyphMaterial();
    this.glyphMesh = new Mesh(this._glyphCols.geo, this.glyphMat);
    this.glyphMesh.layers.set(LAYER.VFX);
    this.glyphMesh.renderOrder = 11;
    this.glyphMesh.frustumCulled = false;
    this.root.add(this.glyphMesh);

    /* ---- 7. 3D RGB-Split / Datamosh Glitch Tear Slabs ---- */
    this._slabs = buildInstancedStripGeometry(SLAB_COUNT, true);
    this.slabMat = createGlitchSlabMaterial();
    this.slabMesh = new Mesh(this._slabs.geo, this.slabMat);
    this.slabMesh.layers.set(LAYER.VFX);
    this.slabMesh.renderOrder = 13;
    this.slabMesh.frustumCulled = false;
    this.root.add(this.slabMesh);

    /* ---- 8. Local Screen-Space Horizontal Glitch Tear Distortion (LAYER.DISTORTION) ---- */
    this._distortSlabs = buildInstancedStripGeometry(DISTORT_SLAB_COUNT, true);
    this.distortMat = createGlitchDistortionMaterial();
    this.distortMesh = new Mesh(this._distortSlabs.geo, this.distortMat);
    this.distortMesh.layers.set(LAYER.DISTORTION);
    this.distortMesh.frustumCulled = false;
    this.root.add(this.distortMesh);

    /* ---- 9. Compact Saturated Neon Core Starburst Orb ---- */
    this.unitQuadGeo = buildCenteredUnitQuad();
    this.coreMat = createGlitchCoreMaterial();
    this.coreMesh = new Mesh(this.unitQuadGeo, this.coreMat);
    this.coreMesh.layers.set(LAYER.VFX);
    this.coreMesh.renderOrder = 12;
    this.coreMesh.frustumCulled = false;
    this.root.add(this.coreMesh);

    /* ---- 10. Instanced 3D Saturated Neon Starburst Rays ---- */
    this.rayGeo = buildStarburstSpikeGeometry();
    this._rayData = new Float32Array(RAY_COUNT * 4);
    this._rayDataAttr = new InstancedBufferAttribute(this._rayData, 4);
    this.rayGeo.setAttribute('aRayData', this._rayDataAttr);

    this.rayMat = createStarburstRayMaterial();
    this.rayMesh = new InstancedMesh(this.rayGeo, this.rayMat, RAY_COUNT);
    this.rayMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.rayMesh.layers.set(LAYER.VFX);
    this.rayMesh.renderOrder = 12;
    this.rayMesh.frustumCulled = false;
    this.root.add(this.rayMesh);

    this._rays = Array.from({ length: RAY_COUNT }, () => ({
      dir: new Vector3(0, 1, 0),
      quat: new Quaternion(),
      lenMul: 1.0,
      widthMul: 1.0,
      speedMul: 1.0,
      delay: 0.0
    }));

    /* ---- 11. Swirling 3D Neon Magenta & Cyan Orbital Glitch Arcs ---- */
    this._orbitArcs = buildOrbitalArcsGeometry(ORBIT_ARC_COUNT, 36);
    this.orbitArcMat = createOrbitalArcMaterial();
    this.orbitArcMesh = new Mesh(this._orbitArcs.geo, this.orbitArcMat);
    this.orbitArcMesh.layers.set(LAYER.VFX);
    this.orbitArcMesh.renderOrder = 13;
    this.orbitArcMesh.frustumCulled = false;
    this.root.add(this.orbitArcMesh);

    /* ---- 12. Analytic GPU Pixel Sparks, Comet Streaks & Dummy Glitch Block Flickers ---- */
    this._sparks = buildAnalyticBillboardGeometry(SPARK_COUNT);
    this.sparkMat = createPixelSparkMaterial();
    this.sparkMesh = new Mesh(this._sparks.geo, this.sparkMat);
    this.sparkMesh.layers.set(LAYER.VFX);
    this.sparkMesh.renderOrder = 14;
    this.sparkMesh.frustumCulled = false;
    this.root.add(this.sparkMesh);

    this.lightMain = null;
    this.lightAccent = null;
    this._resetVisualState();
  }

  get instanceCount() {
    let n = 0;
    if (this.beamMesh?.visible) n += BEAM_COUNT;
    if (this.voxelMesh?.visible) n += TOTAL_VOXEL_COUNT;
    if (this.glyphMesh?.visible) n += GLYPH_COL_COUNT;
    if (this.slabMesh?.visible) n += SLAB_COUNT;
    if (this.rayMesh?.visible) n += RAY_COUNT;
    if (this.orbitArcMesh?.visible) n += ORBIT_ARC_COUNT;
    if (this.sparkMesh?.visible) n += SPARK_COUNT;
    return n;
  }

  _resetVisualState() {
    this.wireCubeMesh.visible = false;
    this.ghostCubeMesh.visible = false;
    this.faceShellMesh.visible = false;
    this.beamMesh.visible = false;
    this.floorImpactMesh.visible = false;
    this.gridWaveMesh.visible = false;
    this.voxelMesh.visible = false;
    this.glyphMesh.visible = false;
    this.slabMesh.visible = false;
    this.distortMesh.visible = false;
    this.coreMesh.visible = false;
    this.rayMesh.visible = false;
    this.orbitArcMesh.visible = false;
    this.sparkMesh.visible = false;

    for (let i = 0; i < TOTAL_VOXEL_COUNT; i++) this.voxelMesh.setMatrixAt(i, _zeroMat);
    this.voxelMesh.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < RAY_COUNT; i++) this.rayMesh.setMatrixAt(i, _zeroMat);
    this.rayMesh.instanceMatrix.needsUpdate = true;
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
    const dummyList = [dLeft, dRight, dBack];

    /* ---- 1. 7 Sky Vertical Data Beams (4 Magenta Framing + 1 Central Cyan + 2 Inner Cyan) ---- */
    {
      const { geo, dataA, dataB, dataC } = this._beams;
      const beamSpecs = [
        // Hero left & right razor-sharp neon-magenta framing beams!
        { x: -0.94, z:  0.10, w: 0.17, col: 1.0, yBot: 0.25, yTop: 10.5, ph: 0.1, del: 0.00, inten: 1.05 },
        { x:  0.94, z:  0.10, w: 0.17, col: 1.0, yBot: 0.25, yTop: 10.5, ph: 0.5, del: 0.02, inten: 1.05 },
        // Front & back magenta framing beams for full 360° orbit symmetry
        { x:  0.08, z: -0.92, w: 0.15, col: 1.0, yBot: 0.30, yTop: 10.5, ph: 0.3, del: 0.06, inten: 0.80 },
        { x: -0.08, z:  0.92, w: 0.15, col: 1.0, yBot: 0.30, yTop: 10.5, ph: 0.7, del: 0.08, inten: 0.75 },
        // Central crisp electric cyan data shaft dropping right into cube center
        { x:  0.00, z:  0.00, w: 0.26, col: 0.0, yBot: 0.12, yTop: 10.8, ph: 0.0, del: 0.04, inten: 0.95 },
        // Two ultra-slim inner cyan packet lines
        { x: -0.32, z: -0.24, w: 0.12, col: 0.0, yBot: 0.65, yTop: 10.2, ph: 0.4, del: 0.12, inten: 0.62 },
        { x:  0.32, z:  0.24, w: 0.12, col: 0.0, yBot: 0.65, yTop: 10.2, ph: 0.8, del: 0.14, inten: 0.62 }
      ];
      for (let i = 0; i < BEAM_COUNT; i++) {
        const b = beamSpecs[i];
        const i4 = i * 4;
        dataA[i4 + 0] = b.x;
        dataA[i4 + 1] = b.z;
        dataA[i4 + 2] = b.w;
        dataA[i4 + 3] = b.col;
        dataB[i4 + 0] = b.yBot;
        dataB[i4 + 1] = b.yTop;
        dataB[i4 + 2] = b.ph;
        dataB[i4 + 3] = b.del;
        dataC[i4 + 0] = b.inten;
        dataC[i4 + 1] = 1.0;
        dataC[i4 + 2] = 0.0;
        dataC[i4 + 3] = 0.0;
      }
      geo.attributes.aDataA.needsUpdate = true;
      geo.attributes.aDataB.needsUpdate = true;
      geo.attributes.aDataC.needsUpdate = true;
    }

    /* ---- 2. 28 Falling Columns of Neon Abstract Pixel Glyphs ---- */
    {
      const { geo, dataA, dataB, dataC } = this._glyphCols;
      for (let i = 0; i < GLYPH_COL_COUNT; i++) {
        const i4 = i * 4;
        // First 6 columns drop tight down the center shaft; remaining 22 fill 3D cylinder!
        const isCoreCol = i < 6;
        const ang = isCoreCol
          ? (i / 6) * Math.PI * 2 + 0.25
          : ((i - 6) / (GLYPH_COL_COUNT - 6)) * Math.PI * 2 + (rng.random() - 0.5) * 0.26;
        const rad = isCoreCol
          ? (0.35 + rng.random() * 0.75)
          : (1.25 + Math.pow(rng.random(), 0.78) * 2.35);

        dataA[i4 + 0] = Math.cos(ang) * rad;
        dataA[i4 + 1] = Math.sin(ang) * rad;
        dataA[i4 + 2] = isCoreCol ? (0.24 + rng.random() * 0.10) : (0.22 + rng.random() * 0.12);
        dataA[i4 + 3] = 4.6 + rng.random() * 2.4;

        dataB[i4 + 0] = isCoreCol ? (1.25 + rng.random() * 0.85) : (0.75 + rng.random() * 1.55); // yBase
        dataB[i4 + 1] = 3.2 + rng.random() * 2.6; // scroll speed (glyphs/sec)
        dataB[i4 + 2] = isCoreCol ? (0.68 + rng.random() * 0.24) : (0.98 + rng.random() * 0.55); // tStart
        dataB[i4 + 3] = 2.85 + rng.random() * 0.55; // tEnd

        dataC[i4 + 0] = rng.random();
        dataC[i4 + 1] = rng.random() < 0.36 ? 1.0 : 0.0; // 64% neon cyan, 36% neon magenta
        dataC[i4 + 2] = 0.62 + rng.random() * 0.28; // cell fill density
        dataC[i4 + 3] = 0.82 + rng.random() * 0.32; // brightness mul
      }
      geo.attributes.aDataA.needsUpdate = true;
      geo.attributes.aDataB.needsUpdate = true;
      geo.attributes.aDataC.needsUpdate = true;
    }

    /* ---- 3. 228 Instanced 3D Voxel Cubes (100 Floor + 62 Sphere + 66 Dummy Shatter) ---- */
    // Group A (0..99): Floor voxels that lift, scatter outward, half gather into sphere -> explode, half snap back to floor!
    for (let i = 0; i < FLOOR_VOXEL_COUNT; i++) {
      const v = this._floorVoxels[i];
      const ang = (i / FLOOR_VOXEL_COUNT) * Math.PI * 2 + (rng.random() - 0.5) * 0.24;
      const ringT = Math.pow(rng.random(), 0.72);
      v.tLift = T_VOXEL_START + ringT * 0.52 + rng.random() * 0.12;
      v.ang = ang;
      v.r0 = 1.15 + ringT * 2.25;
      v.rOut = v.r0 + 0.75 + rng.random() * 1.45;
      v.yPeak = 0.14 + Math.pow(rng.random(), 1.3) * 0.85;
      v.size = 0.20 + Math.pow(rng.random(), 1.2) * 0.24;
      v.bobFreq = 2.8 + rng.random() * 3.4;
      v.bobPhase = rng.random() * Math.PI * 2;
      v.rotY0 = (Math.floor(rng.random() * 4) * Math.PI * 0.5) + (rng.random() - 0.5) * 0.35;
      v.spinX = (rng.random() - 0.5) * 5.2;
      v.spinY = (rng.random() - 0.5) * 5.2;
      v.spinZ = (rng.random() - 0.5) * 5.2;
      v.joinsSphere = i < 52; // 52 join the giant imploding/exploding sphere; 48 scatter & snap back into floor!

      // Fibonacci-like 3D spherical target for the giant cube sphere
      const phi = Math.acos(1 - 2 * ((i + 0.5) / 52));
      const theta = Math.PI * (1 + Math.sqrt(5)) * i;
      v.sphDir.set(
        Math.sin(phi) * Math.cos(theta),
        Math.cos(phi),
        Math.sin(phi) * Math.sin(theta)
      ).normalize();
      v.sphR = 1.05 + rng.random() * 0.58;
      v.explSpeed = 3.8 + rng.random() * 5.8;
      v.explVy = 1.2 + rng.random() * 3.8;
      v.grav = 7.8 + rng.random() * 2.8;
      v.bounce = 0.28 + rng.random() * 0.22;
      v.snapDelay = rng.random() * 0.42;

      const cRand = rng.random();
      v.colorMix = cRand < 0.56 ? 0.15 : 0.62; // pure electric cyan & hot magenta floor voxels
      v.seed = rng.random();
    }

    // Group B (100..161): 62 Dense Sphere Voxels
    for (let i = 0; i < SPHERE_VOXEL_COUNT; i++) {
      const v = this._sphereVoxels[i];
      const phi = Math.acos(1 - 2 * ((i + 0.5) / SPHERE_VOXEL_COUNT));
      const theta = Math.PI * (1 + Math.sqrt(5)) * i;
      v.sphDir.set(
        Math.sin(phi) * Math.cos(theta),
        Math.cos(phi),
        Math.sin(phi) * Math.sin(theta)
      ).normalize();
      v.sphR = 0.55 + Math.pow(rng.random(), 0.72) * 0.92;
      v.explSpeed = 2.8 + rng.random() * 4.4;
      v.size = 0.20 + rng.random() * 0.22;
      v.rotX = rng.random() * Math.PI * 2;
      v.rotY = rng.random() * Math.PI * 2;
      v.rotZ = rng.random() * Math.PI * 2;
      v.spinX = (rng.random() - 0.5) * 4.2;
      v.spinY = (rng.random() - 0.5) * 4.2;
      v.spinZ = (rng.random() - 0.5) * 4.2;
      v.orbitSpd = (rng.random() < 0.5 ? 1 : -1) * (1.2 + rng.random() * 2.2);
      const cRand = rng.random();
      v.colorMix = cRand < 0.58 ? 0.15 : (cRand < 0.90 ? 0.62 : 0.92);
      v.seed = rng.random();
    }

    // Group C (162..227): 22 Breaking Mini-Voxels erupting off EACH corrupted dummy at T_SHOCK_HIT!
    let di = 0;
    for (let dIdx = 0; dIdx < 3; dIdx++) {
      const dp = dummyList[dIdx];
      const outAng = Math.atan2(dp.z, dp.x);
      for (let k = 0; k < DUMMY_VOXEL_PER; k++, di++) {
        const v = this._dummyVoxels[di];
        const ang = outAng + (rng.random() - 0.5) * 2.8;
        const spd = 1.45 + rng.random() * 3.15;
        v.sx = dp.x + (rng.random() - 0.5) * 0.52;
        v.sy = 1.15 + rng.random() * 1.45;
        v.sz = dp.z + (rng.random() - 0.5) * 0.52;
        v.vx = Math.cos(ang) * spd;
        v.vy = 1.25 + rng.random() * 2.65;
        v.vz = Math.sin(ang) * spd;
        v.grav = 8.4 + rng.random() * 2.4;
        v.bounce = 0.26 + rng.random() * 0.22;
        v.size = 0.10 + rng.random() * 0.13;
        v.delay = rng.random() * 0.14;
        v.life = 0.95 + rng.random() * 0.65;
        v.rx = rng.random() * 6.28;
        v.ry = rng.random() * 6.28;
        v.rz = rng.random() * 6.28;
        v.spinX = (rng.random() - 0.5) * 8.5;
        v.spinY = (rng.random() - 0.5) * 8.5;
        v.spinZ = (rng.random() - 0.5) * 8.5;
        v.colorMix = (k % 2 === 0) ? 0.15 : 0.62; // alternating vivid cyan & magenta shards
        v.seed = rng.random();
      }
    }

    // Write static per-voxel metadata (aVoxelData updated dynamically in _updateVoxels too)
    for (let i = 0; i < TOTAL_VOXEL_COUNT; i++) {
      const i4 = i * 4;
      let cMix = 0.15;
      let seed = 0.5;
      if (i < FLOOR_VOXEL_COUNT) {
        cMix = this._floorVoxels[i].colorMix;
        seed = this._floorVoxels[i].seed;
      } else if (i < FLOOR_VOXEL_COUNT + SPHERE_VOXEL_COUNT) {
        const sv = this._sphereVoxels[i - FLOOR_VOXEL_COUNT];
        cMix = sv.colorMix;
        seed = sv.seed;
      } else {
        const dv = this._dummyVoxels[i - FLOOR_VOXEL_COUNT - SPHERE_VOXEL_COUNT];
        cMix = dv.colorMix;
        seed = dv.seed;
      }
      this._voxelData[i4 + 0] = cMix;
      this._voxelData[i4 + 1] = 1.0;
      this._voxelData[i4 + 2] = 0.0;
      this._voxelData[i4 + 3] = seed;
    }
    this._voxelDataAttr.needsUpdate = true;

    /* ---- 4. 38 3D RGB-Split / Datamosh Glitch Tear Slabs (20 Arena + 18 Around Dummies) ---- */
    {
      const { geo, dataA, dataB, dataC } = this._slabs;
      for (let i = 0; i < SLAB_COUNT; i++) {
        const i4 = i * 4;
        if (i < 20) {
          // Arena-spanning horizontal RGB-split tear bands
          const ang = (i / 20) * Math.PI * 2 + (rng.random() - 0.5) * 0.35;
          const r = 1.2 + rng.random() * 3.8;
          dataA[i4 + 0] = Math.cos(ang) * r;
          dataA[i4 + 1] = 0.35 + rng.random() * 3.15;
          dataA[i4 + 2] = Math.sin(ang) * r;
          dataA[i4 + 3] = 1.35 + rng.random() * 2.25; // wide horizontal tear bar

          dataB[i4 + 0] = 0.09 + rng.random() * 0.18; // thin horizontal height
          dataB[i4 + 1] = 1.15 + rng.random() * 0.32; // tStart
          dataB[i4 + 2] = 2.05 + rng.random() * 0.65; // tEnd
          dataB[i4 + 3] = rng.random();

          dataC[i4 + 0] = 0.75 + rng.random() * 0.85; // horizontal jitter jump
          dataC[i4 + 1] = 11.0 + rng.random() * 7.0;  // flicker Hz
          dataC[i4 + 2] = rng.random();
          dataC[i4 + 3] = 0.72 + rng.random() * 0.38;
        } else {
          // 6 horizontal glitch tear bars snapping tightly across EACH corrupted dummy
          const k = i - 20;
          const dp = dummyList[k % 3];
          const isEarly = k < 6;
          dataA[i4 + 0] = dp.x;
          dataA[i4 + 1] = 1.05 + rng.random() * 1.55;
          dataA[i4 + 2] = dp.z;
          dataA[i4 + 3] = 0.95 + rng.random() * 0.95;

          dataB[i4 + 0] = 0.07 + rng.random() * 0.14;
          dataB[i4 + 1] = isEarly ? 1.28 : (T_SHOCK_HIT - 0.02 + rng.random() * 0.08);
          dataB[i4 + 2] = isEarly ? 1.72 : (3.85 + rng.random() * 0.38);
          dataB[i4 + 3] = rng.random();

          dataC[i4 + 0] = 0.42 + rng.random() * 0.38;
          dataC[i4 + 1] = 12.0 + rng.random() * 8.0;
          dataC[i4 + 2] = rng.random();
          dataC[i4 + 3] = isEarly ? 0.65 : 0.92;
        }
      }
      geo.attributes.aDataA.needsUpdate = true;
      geo.attributes.aDataB.needsUpdate = true;
      geo.attributes.aDataC.needsUpdate = true;
    }

    /* ---- 5. 18 Local Screen-Space Horizontal Glitch Distortion Strips (LAYER.DISTORTION) ---- */
    {
      const { geo, dataA, dataB, dataC } = this._distortSlabs;
      for (let i = 0; i < DISTORT_SLAB_COUNT; i++) {
        const i4 = i * 4;
        if (i < 9) {
          // Arena horizontal datamosh tear distortion
          const ang = (i / 9) * Math.PI * 2;
          const r = 0.6 + rng.random() * 3.2;
          dataA[i4 + 0] = Math.cos(ang) * r;
          dataA[i4 + 1] = 0.45 + rng.random() * 2.85;
          dataA[i4 + 2] = Math.sin(ang) * r;
          dataA[i4 + 3] = 2.6 + rng.random() * 2.8;

          dataB[i4 + 0] = 0.16 + rng.random() * 0.24;
          dataB[i4 + 1] = 1.20 + rng.random() * 0.22;
          dataB[i4 + 2] = 2.20 + rng.random() * 0.28; // crisp datamosh tears, leaving peak burst razor sharp!
          dataB[i4 + 3] = rng.random();

          dataC[i4 + 0] = 0.85;
          dataC[i4 + 1] = 13.0 + rng.random() * 5.0;
          dataC[i4 + 2] = (i % 2 === 0) ? 1.0 : -1.0;
          dataC[i4 + 3] = 0.78;
        } else {
          // 3 horizontal tear distortion strips per dummy
          const k = i - 9;
          const dp = dummyList[k % 3];
          dataA[i4 + 0] = dp.x;
          dataA[i4 + 1] = 1.15 + (Math.floor(k / 3) * 0.58);
          dataA[i4 + 2] = dp.z;
          dataA[i4 + 3] = 1.85;

          dataB[i4 + 0] = 0.24 + rng.random() * 0.16;
          dataB[i4 + 1] = (k < 3) ? 1.26 : T_SHOCK_HIT;
          dataB[i4 + 2] = (k < 3) ? 1.72 : 4.05;
          dataB[i4 + 3] = rng.random();

          dataC[i4 + 0] = 0.35;
          dataC[i4 + 1] = 14.0 + rng.random() * 6.0;
          dataC[i4 + 2] = (k % 2 === 0) ? 1.0 : -1.0;
          dataC[i4 + 3] = 0.88;
        }
      }
      geo.attributes.aDataA.needsUpdate = true;
      geo.attributes.aDataB.needsUpdate = true;
      geo.attributes.aDataC.needsUpdate = true;
    }

    /* ---- 6. 56 3D Saturated Neon Starburst Rays ---- */
    {
      for (let i = 0; i < RAY_COUNT; i++) {
        const ray = this._rays[i];
        // Even upper-hemisphere & radial 3D sphere burst silhouette
        const phi = Math.acos(lerp(-0.22, 0.96, rng.random()));
        const theta = (i / RAY_COUNT) * Math.PI * 2 * 3.0 + rng.random() * 0.55;
        ray.dir.set(
          Math.sin(phi) * Math.cos(theta),
          Math.cos(phi),
          Math.sin(phi) * Math.sin(theta)
        ).normalize();
        ray.quat.setFromUnitVectors(_up, ray.dir);
        ray.lenMul = 0.72 + rng.random() * 0.85;
        ray.widthMul = 0.72 + rng.random() * 0.55;
        ray.speedMul = 0.85 + rng.random() * 0.45;
        ray.delay = rng.random() * 0.12;

        const i4 = i * 4;
        // 36% cyan, 42% hot magenta, 22% cyber mint-green
        const cPick = rng.random();
        this._rayData[i4 + 0] = cPick < 0.36 ? 0.15 : (cPick < 0.78 ? 0.55 : 0.92);
        this._rayData[i4 + 1] = 0.85 + rng.random() * 0.40;
        this._rayData[i4 + 2] = rng.random();
        this._rayData[i4 + 3] = 0.0;
      }
      this._rayDataAttr.needsUpdate = true;
    }

    /* ---- 7. 8 Swirling 3D Neon Magenta & Cyan Orbital Glitch Arcs ---- */
    {
      const { geo, arcA, arcB } = this._orbitArcs;
      const arcSpecs = [
        { tx:  1.18, tz:  0.32, r: 1.50, span: 2.75, ph: 0.2, spd:  2.8, hw: 0.165, col: 1.0 },
        { tx: -1.12, tz: -0.45, r: 1.44, span: 2.55, ph: 3.1, spd: -2.6, hw: 0.155, col: 0.0 },
        { tx:  0.65, tz: -1.08, r: 1.56, span: 2.35, ph: 1.4, spd:  3.1, hw: 0.140, col: 1.0 },
        { tx: -0.78, tz:  1.05, r: 1.38, span: 2.45, ph: 4.5, spd: -3.0, hw: 0.140, col: 0.0 },
        { tx:  1.45, tz: -0.22, r: 1.26, span: 2.15, ph: 2.2, spd:  3.5, hw: 0.120, col: 0.0 },
        { tx: -0.28, tz:  1.38, r: 1.64, span: 2.05, ph: 5.1, spd: -2.4, hw: 0.125, col: 1.0 },
        { tx:  0.42, tz:  0.55, r: 1.32, span: 2.25, ph: 0.9, spd:  2.9, hw: 0.115, col: 1.0 },
        { tx: -1.35, tz:  0.15, r: 1.54, span: 2.15, ph: 3.8, spd: -3.2, hw: 0.120, col: 0.0 }
      ];
      for (let i = 0; i < ORBIT_ARC_COUNT; i++) {
        const a = arcSpecs[i];
        const i4 = i * 4;
        arcA[i4 + 0] = a.tx;
        arcA[i4 + 1] = a.tz;
        arcA[i4 + 2] = a.r;
        arcA[i4 + 3] = a.span;
        arcB[i4 + 0] = a.ph;
        arcB[i4 + 1] = a.spd;
        arcB[i4 + 2] = a.hw;
        arcB[i4 + 3] = a.col;
      }
      geo.attributes.aArcA.needsUpdate = true;
      geo.attributes.aArcB.needsUpdate = true;
    }

    /* ---- 8. 440 Analytic GPU Pixel Sparks, Comet Streaks & Dummy Flicker Blocks ---- */
    {
      const { geo, start, vel, params, extra } = this._sparks;
      let si = 0;

      // Group A (0..269): 270 Radial Exploding Neon Pixel Comets & Glowing Square Pixel Blocks
      for (let i = 0; i < 270; i++, si++) {
        const i3 = si * 3;
        const i4 = si * 4;
        const az = rng.random() * Math.PI * 2;
        const sinEl = lerp(-0.22, 0.94, Math.pow(rng.random(), 0.80));
        const cosEl = Math.sqrt(Math.max(0, 1 - sinEl * sinEl));
        const dx = Math.cos(az) * cosEl;
        const dy = sinEl;
        const dz = Math.sin(az) * cosEl;

        const r0 = 0.25 + rng.random() * 0.65;
        const isFastStreak = i < 125;
        const spd = isFastStreak
          ? (4.8 + rng.random() * 6.4)
          : (2.2 + rng.random() * 4.4);

        start[i3 + 0] = dx * r0;
        start[i3 + 1] = clamp(CORE_Y + dy * r0, 0.25, 3.2);
        start[i3 + 2] = dz * r0;

        vel[i3 + 0] = dx * spd;
        vel[i3 + 1] = dy * spd + (isFastStreak ? 0.55 : 0.85);
        vel[i3 + 2] = dz * spd;

        params[i4 + 0] = T_DETONATE + (isFastStreak ? rng.random() * 0.28 : 0.08 + rng.random() * 0.52);
        params[i4 + 1] = isFastStreak ? (1.65 + rng.random() * 1.15) : (2.15 + rng.random() * 1.55);
        params[i4 + 2] = isFastStreak ? (0.14 + rng.random() * 0.12) : (0.11 + rng.random() * 0.13);
        // seed < 0.42 => comet streak dash; seed >= 0.42 => glowing square pixel block!
        params[i4 + 3] = isFastStreak ? (rng.random() * 0.40) : (0.44 + rng.random() * 0.55);

        extra[i4 + 0] = 0.0; // mode 0: radial explosion
        extra[i4 + 1] = isFastStreak ? (0.45 + rng.random() * 0.65) : (1.8 + rng.random() * 1.6); // gravity
        extra[i4 + 2] = isFastStreak ? (1.65 + rng.random() * 1.15) : 0.0; // streak stretch
        // 35% cyan, 44% magenta, 21% mint-green
        const cp = rng.random();
        extra[i4 + 3] = cp < 0.35 ? 0.18 : (cp < 0.79 ? 0.58 : 0.92);
      }

      // Group B (270..367): 98 Residual Floating Digital Pixel Sparks & Motes
      for (let i = 0; i < 98; i++, si++) {
        const i3 = si * 3;
        const i4 = si * 4;
        const ang = rng.random() * Math.PI * 2;
        const r = 0.6 + Math.pow(rng.random(), 0.68) * 6.8;
        start[i3 + 0] = Math.cos(ang) * r;
        start[i3 + 1] = 0.20 + rng.random() * 4.4;
        start[i3 + 2] = Math.sin(ang) * r;

        vel[i3 + 0] = Math.cos(ang) * (0.18 + rng.random() * 0.55);
        vel[i3 + 1] = 0.05 + rng.random() * 0.28;
        vel[i3 + 2] = Math.sin(ang) * (0.18 + rng.random() * 0.55);

        params[i4 + 0] = 3.05 + rng.random() * 0.95;
        params[i4 + 1] = 1.50 + rng.random() * 1.40;
        params[i4 + 2] = 0.055 + rng.random() * 0.075;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 1.0; // mode 1: residual pixel mote
        extra[i4 + 1] = -(0.12 + rng.random() * 0.24);
        extra[i4 + 2] = 0.0;
        const cp = rng.random();
        extra[i4 + 3] = cp < 0.42 ? 0.18 : (cp < 0.84 ? 0.58 : 0.92);
      }

      // Group C (368..439): 72 Local Pixel-Block Flickers snapping around the 3 Corrupted Dummies (24 each)!
      for (let i = 0; i < 72; i++, si++) {
        const i3 = si * 3;
        const i4 = si * 4;
        const dp = dummyList[i % 3];
        const k = Math.floor(i / 3);
        const isEarlyGlitch = k < 6;

        start[i3 + 0] = dp.x;
        start[i3 + 1] = 1.65;
        start[i3 + 2] = dp.z;

        vel[i3 + 0] = 0;
        vel[i3 + 1] = 0;
        vel[i3 + 2] = 0;

        params[i4 + 0] = isEarlyGlitch ? 1.28 : (T_SHOCK_HIT - 0.02 + rng.random() * 0.08);
        params[i4 + 1] = isEarlyGlitch ? 0.48 : (1.28 + rng.random() * 0.34); // ends cleanly before 4.35s!
        params[i4 + 2] = 0.11 + rng.random() * 0.12;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 2.0; // mode 2: dummy pixel-block flicker
        extra[i4 + 1] = 0.0;
        extra[i4 + 2] = rng.random() < 0.55 ? (0.8 + rng.random() * 1.4) : 0.0; // mix of horizontal bars & pixel squares
        extra[i4 + 3] = (k % 2 === 0) ? 0.18 : 0.58; // alternating cyan & magenta pixel blocks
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

    this._landFx = false;
    this._detonatedFx = false;
    this._dummyHitFx = false;

    this._initDeterministicData();
    this._resetVisualState();

    // Schedule deterministic dummy impacts:
    //  1) Early datamosh glitch micro-stutter at 1.42s
    //  2) Strong outward slam at T_SHOCK_HIT = 2.70s when neon grid ring crosses r = 4.95m!
    //  3) 4 deterministic high-stiffness glitch stutter jitter hits (2.94..3.74s) -> digital stutter!
    const dummies = this.ctx.dummies;
    if (dummies?.hit) {
      const names = ['left', 'right', 'back'];
      const jitterTimes = [2.94, 3.16, 3.42, 3.74];
      const jitterStrengths = [0.26, 0.22, 0.24, 0.18];

      for (let ni = 0; ni < names.length; ni++) {
        const name = names[ni];
        const dPos = this._getDummyLocalXZ(name);
        const dist = Math.max(0.001, Math.hypot(dPos.x, dPos.z));
        const outX = dPos.x / dist;
        const outZ = dPos.z / dist;
        const tanX = -outZ;
        const tanZ = outX;

        // 1. Subtle datamosh tear stutter reality tear wave
        dummies.hit(name, {
          time: 1.42 + ni * 0.025,
          strength: 0.20,
          dir: { x: tanX * (ni === 1 ? -1 : 1), z: tanZ * (ni === 1 ? -1 : 1) },
          stiffness: 195,
          damping: 0.42,
          twist: ni === 0 ? 0.14 : ni === 1 ? -0.14 : 0.10,
          flashColor: '#ff24e4',
          flashIntensity: 0.65
        });

        // 2. Primary grid shockwave slam at exact r = 4.95 m arrival
        dummies.hit(name, {
          time: T_SHOCK_HIT,
          strength: 1.10,
          dir: { x: outX, z: outZ },
          stiffness: 78,
          damping: 0.25,
          twist: ni === 0 ? 0.36 : ni === 1 ? -0.36 : 0.24,
          flashColor: ni === 1 ? '#ff24e4' : '#1ef6ff',
          flashIntensity: 1.70
        });

        // 3. Deterministic glitch stutter jitter hits (small strength, high stiffness!)
        for (let ji = 0; ji < jitterTimes.length; ji++) {
          const sign = ((ji + ni) % 2 === 0) ? 1 : -1;
          const isMag = ((ji + ni) % 2 === 1);
          dummies.hit(name, {
            time: jitterTimes[ji] + ni * 0.03,
            strength: jitterStrengths[ji],
            dir: {
              x: outX * 0.45 + tanX * sign * 0.89,
              z: outZ * 0.45 + tanZ * sign * 0.89
            },
            stiffness: 195 + ji * 16,
            damping: 0.40,
            twist: sign * 0.18,
            flashColor: isMag ? '#ff24e4' : '#1ef6ff',
            flashIntensity: 0.88 - ji * 0.12
          });
        }
      }
    }
  }

  _updateWireframeCube(t) {
    // Visible from drop 0.06s through implosion into detonation 2.42s
    const active = t >= T_CUBE_START && t <= T_DETONATE + 0.04;
    this.wireCubeMesh.visible = active;
    this.faceShellMesh.visible = active;
    if (!active) {
      this.ghostCubeMesh.visible = false;
      return;
    }

    const cfg = this.config;
    const baseScale = cfg.cubeScale;
    let cy;
    let sc;
    let op;
    let rotX;
    let rotY;
    let rotZ;
    let glitchJitter = 0;
    let corruption = 0;

    if (t < T_CUBE_LAND) {
      // Phase 1: Vertical drop from sky vertex-down onto centre
      const u = saturate((t - T_CUBE_START) / (T_CUBE_LAND - T_CUBE_START));
      const dropEase = Easing.inQuad(u) * 0.42 + u * 0.58;
      cy = lerp(5.90, 1.52, dropEase);
      sc = baseScale * lerp(0.95, 1.0, u);
      op = smoothstep(T_CUBE_START, T_CUBE_START + 0.08, t);
      // Iconic vertex-down isometric orientation!
      rotX = 0.62;
      rotY = 0.78 + u * 0.25;
      rotZ = 0.02;
    } else if (t < T_IMPLODE_START) {
      // Phase 2: Corruption pulse, rising slight hover, maintaining hexagonal vertex-down silhouette!
      const u = saturate((t - T_CUBE_LAND) / (T_IMPLODE_START - T_CUBE_LAND));
      // Brief landing bounce settle right
      const bounce = Math.exp(-(t - T_CUBE_LAND) * 8.0) * Math.sin((t - T_CUBE_LAND) * 24.0) * 0.14;
      cy = lerp(1.52, CORE_Y, smoothstep(0.0, 0.35, u)) + bounce;
      sc = baseScale * (1.0 + smoothstep(0.15, 0.85, u) * 0.10 + Math.sin(t * 14.0) * 0.022);
      op = 1.0;
      rotX = 0.62 + Math.sin(u * 3.14) * 0.14;
      rotY = 1.03 + u * 1.15;
      rotZ = Math.sin(u * 6.28) * 0.09;
      glitchJitter = smoothstep(0.12, 0.75, u) * 0.75;
      corruption = smoothstep(0.05, 0.65, u);
    } else {
      // Phase 3: Rapid implosion collapse into detonation!
      const u = saturate((t - T_IMPLODE_START) / (T_DETONATE - T_IMPLODE_START));
      cy = CORE_Y;
      sc = baseScale * lerp(1.12, 0.24, Easing.inCubic(u));
      op = 1.0 - smoothstep(0.75, 1.0, u);
      rotX = 1.17 + u * 1.4;
      rotY = 2.58 + u * 2.6;
      rotZ = 0.46 + u * 1.2;
      glitchJitter = 1.15;
      corruption = 1.0;
    }

    this.wireCubeMesh.position.set(0, cy, 0);
    this.wireCubeMesh.rotation.set(rotX, rotY, rotZ);
    this.wireCubeMesh.scale.setScalar(sc);

    const wu = this.wireCubeMat.uniforms;
    wu.uShotTime.value = t;
    wu.uOpacity.value = op;
    wu.uGlow.value = cfg.cubeGlow;
    wu.uGlitchJitter.value = glitchJitter;
    wu.uHotBoost.value = corruption * 0.65;
    wu.uColorCore.value.copy(getColor(cfg.colorCyanCore));
    wu.uColorEdge.value.copy(getColor(cfg.colorCyan));
    wu.uColorDeep.value.copy(getColor(cfg.colorCyanDeep));

    this.faceShellMesh.position.set(0, cy, 0);
    this.faceShellMesh.rotation.set(rotX, rotY, rotZ);
    this.faceShellMesh.scale.setScalar(sc);
    const fu = this.faceShellMat.uniforms;
    fu.uShotTime.value = t;
    fu.uOpacity.value = op * lerp(0.18, 0.34, corruption);
    fu.uCorruption.value = corruption;
    fu.uColorCyan.value.copy(getColor(cfg.colorCyan));
    fu.uColorMagenta.value.copy(getColor(cfg.colorMagenta));

    // Chromatic RGB-split Magenta Ghost Wireframe Cube
    const ghostEnv = smoothstep(1.12, 1.48, t) * (1.0 - smoothstep(T_DETONATE - 0.04, T_DETONATE + 0.02, t));
    this.ghostCubeMesh.visible = ghostEnv > 0.01;
    if (this.ghostCubeMesh.visible) {
      const tick = Math.floor(t * 14.0);
      const jx = (detHash(tick * 1.7) - 0.5) * 0.28;
      const jy = (detHash(tick * 2.3) - 0.5) * 0.16;
      const jz = (detHash(tick * 3.1) - 0.5) * 0.28;
      this.ghostCubeMesh.position.set(jx, cy + jy, jz);
      this.ghostCubeMesh.rotation.set(rotX + 0.16, rotY - 0.22, rotZ + 0.12);
      this.ghostCubeMesh.scale.setScalar(sc * (0.94 + 0.10 * detHash(tick * 4.3)));

      const gu = this.ghostCubeMat.uniforms;
      gu.uShotTime.value = t;
      gu.uOpacity.value = ghostEnv * op * 0.62;
      gu.uGlow.value = cfg.cubeGlow * 0.72;
      gu.uGlitchJitter.value = glitchJitter * 1.25;
      gu.uHotBoost.value = 0.25;
      gu.uColorCore.value.copy(getColor(cfg.colorMagentaCore));
      gu.uColorEdge.value.copy(getColor(cfg.colorMagenta));
      gu.uColorDeep.value.copy(getColor(cfg.colorMagentaDeep));
    }
  }

  _updateVoxels(t) {
    const active = t >= T_VOXEL_START && t <= 5.05;
    this.voxelMesh.visible = active;
    if (!active) return;

    const cfg = this.config;
    const vu = this.voxelMat.uniforms;
    vu.uShotTime.value = t;
    vu.uGlow.value = cfg.voxelGlow;
    vu.uColorDark.value.copy(getColor(cfg.colorVoxelDark));
    vu.uColorCyan.value.copy(getColor(cfg.colorCyan));
    vu.uColorCyanDeep.value.copy(getColor(cfg.colorCyanDeep));
    vu.uColorMagenta.value.copy(getColor(cfg.colorMagenta));
    vu.uColorMagentaDeep.value.copy(getColor(cfg.colorMagentaDeep));
    vu.uColorMint.value.copy(getColor(cfg.colorMint));

    /* ---- Group A (0..99): Floor Voxels -> Lift/Scatter -> Half Gather+Implode+Explode, Half Snap Back ---- */
    for (let i = 0; i < FLOOR_VOXEL_COUNT; i++) {
      const v = this._floorVoxels[i];
      const i4 = i * 4;
      if (t < v.tLift) {
        this.voxelMesh.setMatrixAt(i, _zeroMat);
        continue;
      }

      const liftAge = t - v.tLift;
      const popIn = Easing.outBack(saturate(liftAge / 0.18));
      const scatterU = smoothstep(T_VOXEL_START + 0.25, T_GATHER_START, t);
      const curR = lerp(v.r0, v.rOut, scatterU);
      const hoverY = v.size * 0.52 + v.yPeak * smoothstep(0.0, 0.45, liftAge) + Math.sin(t * v.bobFreq + v.bobPhase) * 0.08;

      let px = Math.cos(v.ang) * curR;
      let py = hoverY;
      let pz = Math.sin(v.ang) * curR;
      let rx = Math.sin(t * 2.2 + v.bobPhase) * 0.18 * scatterU;
      let ry = v.rotY0 + liftAge * 0.35 * scatterU;
      let rz = Math.cos(t * 1.9 + v.bobPhase) * 0.18 * scatterU;
      let sc = v.size * popIn;
      let glowMul = 1.0;
      let allLit = 0.0;

      if (v.joinsSphere && t >= T_GATHER_START) {
        if (t < T_IMPLODE_START) {
          // Gather rapidly into giant 3D sphere of cubes around CORE_Y!
          const gU = Easing.inOutCubic(saturate((t - T_GATHER_START) / (T_IMPLODE_START - T_GATHER_START)));
          const tx = v.sphDir.x * v.sphR;
          const ty = CORE_Y + v.sphDir.y * v.sphR;
          const tz = v.sphDir.z * v.sphR;
          px = lerp(px, tx, gU);
          py = lerp(py, ty, gU);
          pz = lerp(pz, tz, gU);
          rx += gU * v.spinX * 0.5;
          ry += gU * v.spinY * 0.5;
          rz += gU * v.spinZ * 0.5;
          glowMul = lerp(1.0, 1.35, gU);
          allLit = gU * 0.45;
        } else if (t < T_DETONATE) {
          // Implode tight into core!
          const imU = Easing.inQuad(saturate((t - T_IMPLODE_START) / (T_DETONATE - T_IMPLODE_START)));
          const rNow = lerp(v.sphR, 0.34, imU);
          const swirl = imU * 2.4;
          const cs = Math.cos(swirl);
          const sn = Math.sin(swirl);
          const dx = v.sphDir.x * cs - v.sphDir.z * sn;
          const dz = v.sphDir.x * sn + v.sphDir.z * cs;
          px = dx * rNow;
          py = CORE_Y + v.sphDir.y * rNow;
          pz = dz * rNow;
          rx += v.spinX * imU * 1.2;
          ry += v.spinY * imU * 1.2;
          rz += v.spinZ * imU * 1.2;
          sc *= lerp(1.0, 0.78, imU);
          glowMul = 1.50;
          allLit = 0.72;
        } else {
          // EXPLODE radially outward into flying tumbling neon cubes!
          const eAge = t - T_DETONATE;
          const fadeOut = 1.0 - smoothstep(1.20, 1.72, eAge);
          if (fadeOut <= 0.005) {
            this.voxelMesh.setMatrixAt(i, _zeroMat);
            continue;
          }
          const drag = 0.52;
          const disp = (1.0 - Math.exp(-drag * eAge)) / drag;
          const vx = v.sphDir.x * v.explSpeed;
          const vy = v.sphDir.y * v.explSpeed * 0.75 + v.explVy * 0.55;
          const vz = v.sphDir.z * v.explSpeed;

          px = v.sphDir.x * 0.34 + vx * disp;
          pz = v.sphDir.z * 0.34 + vz * disp;
          // Parabolic flight with floor bounce
          let rawY = CORE_Y + v.sphDir.y * 0.34 + vy * eAge - 0.5 * v.grav * eAge * eAge * 0.55;
          const floorY = v.size * 0.45;
          if (rawY < floorY) {
            rawY = floorY + Math.abs(floorY - rawY) * v.bounce;
          }
          py = Math.max(floorY, rawY);
          rx = v.spinX * eAge * 1.6;
          ry = v.rotY0 + v.spinY * eAge * 1.6;
          rz = v.spinZ * eAge * 1.6;
          sc = v.size * lerp(0.70, 0.84, smoothstep(0.0, 0.25, eAge)) * fadeOut;
          glowMul = 1.05 * fadeOut;
          allLit = 0.22;
        }
      } else if (!v.joinsSphere && t >= T_DETONATE) {
        // Non-sphere floor voxels: shock-jolt outward slightly, then SNAP BACK crisply into the floor!
        const postDet = t - T_DETONATE;
        const jolt = smoothstep(0.0, 0.35, postDet) * 0.65;
        const rExp = curR + jolt;
        px = Math.cos(v.ang) * rExp;
        pz = Math.sin(v.ang) * rExp;

        const snapT = t - (T_SNAP_BACK + v.snapDelay);
        if (snapT > 0) {
          const sU = saturate(snapT / 0.26);
          if (sU >= 0.995) {
            this.voxelMesh.setMatrixAt(i, _zeroMat);
            continue;
          }
          // Crisp digital snap back down into the stone floor!
          const snapEase = Easing.inCubic(sU);
          py = Math.max(0.0, lerp(hoverY, -v.size * 0.5, saturate(snapEase)));
          rx *= (1.0 - sU);
          rz *= (1.0 - sU);
          sc = v.size * (1.0 - smoothstep(0.62, 1.0, sU));
          glowMul = lerp(1.0, 0.35, sU);
        } else {
          // Hover & glitch-vibrate until snap-back
          const tick = Math.floor(t * 12.0 + i);
          py = hoverY + (detHash(tick) - 0.5) * 0.14;
          glowMul = 0.95;
        }
      }

      if (sc <= 0.004) {
        this.voxelMesh.setMatrixAt(i, _zeroMat);
        continue;
      }

      this._voxelData[i4 + 1] = glowMul;
      this._voxelData[i4 + 2] = allLit;

      _pos.set(px, py, pz);
      _euler.set(rx, ry, rz);
      _quat.setFromEuler(_euler);
      _scale.setScalar(sc);
      _mat4.compose(_pos, _quat, _scale);
      this.voxelMesh.setMatrixAt(i, _mat4);
    }

    /* ---- Group B (100..161): Giant Imploding Sphere + Churning Core Voxel Sphere! ---- */
    for (let i = 0; i < SPHERE_VOXEL_COUNT; i++) {
      const idx = FLOOR_VOXEL_COUNT + i;
      const i4 = idx * 4;
      const v = this._sphereVoxels[i];

      let visible = false;
      let px = 0;
      let py = CORE_Y;
      let pz = 0;
      let sc = v.size;
      let glowMul = 1.15;
      let allLit = 0.0;

      if (t >= T_GATHER_START && t < T_DETONATE + 0.32) {
        // Giant cube sphere gather -> implode -> initial blast shell!
        visible = true;
        if (t < T_IMPLODE_START) {
          const u = saturate((t - T_GATHER_START) / (T_IMPLODE_START - T_GATHER_START));
          const rNow = lerp(v.sphR * 1.32, v.sphR * 1.08, Easing.outCubic(u));
          px = v.sphDir.x * rNow;
          py = CORE_Y + v.sphDir.y * rNow;
          pz = v.sphDir.z * rNow;
          sc = v.size * smoothstep(0.0, 0.25, u);
          allLit = 0.35;
        } else if (t < T_DETONATE) {
          const u = Easing.inQuad(saturate((t - T_IMPLODE_START) / (T_DETONATE - T_IMPLODE_START)));
          const rNow = lerp(v.sphR * 1.08, 0.32, u);
          const ang = u * 2.1;
          const cs = Math.cos(ang);
          const sn = Math.sin(ang);
          px = (v.sphDir.x * cs - v.sphDir.z * sn) * rNow;
          py = CORE_Y + v.sphDir.y * rNow;
          pz = (v.sphDir.x * sn + v.sphDir.z * cs) * rNow;
          sc = v.size * lerp(1.0, 0.72, u);
          glowMul = 1.45;
          allLit = 0.70;
        } else {
          const u = saturate((t - T_DETONATE) / 0.32);
          const rNow = 0.32 + u * v.explSpeed * 0.55;
          px = v.sphDir.x * rNow;
          py = CORE_Y + v.sphDir.y * rNow;
          pz = v.sphDir.z * rNow;
          sc = v.size * (1.0 - smoothstep(0.35, 1.0, u));
          glowMul = 1.40 * (1.0 - u);
          allLit = 0.85;
        }
      } else if (t >= T_CORE_SPHERE_START && t <= T_CORE_SPHERE_END) {
        // Churning dark-obsidian / cyan-glowing voxel sphere inside the orbital arcs
        visible = true;
        const u = saturate((t - T_CORE_SPHERE_START) / (T_CORE_SPHERE_END - T_CORE_SPHERE_START));
        const fadeIn = smoothstep(0.0, 0.16, u);
        const dissolve = smoothstep(0.62, 1.0, u);
        const ang = (t - T_CORE_SPHERE_START) * v.orbitSpd;
        const cs = Math.cos(ang);
        const sn = Math.sin(ang);
        const rNow = v.sphR * lerp(0.95, 1.28, dissolve) * (0.90 + 0.12 * Math.sin(t * 7.0 + v.seed * 18.0));
        px = (v.sphDir.x * cs - v.sphDir.z * sn) * rNow;
        py = CORE_Y + v.sphDir.y * rNow * lerp(0.96, 1.12, dissolve);
        pz = (v.sphDir.x * sn + v.sphDir.z * cs) * rNow;
        sc = v.size * 0.96 * fadeIn * (1.0 - smoothstep(0.70, 1.0, u));
        glowMul = lerp(0.88, 1.12, dissolve) * (1.0 - smoothstep(0.75, 1.0, u));
        allLit = lerp(0.02, 0.18, dissolve);
      }

      if (!visible || sc <= 0.004) {
        this.voxelMesh.setMatrixAt(idx, _zeroMat);
        continue;
      }

      this._voxelData[i4 + 1] = glowMul;
      this._voxelData[i4 + 2] = allLit;

      _pos.set(px, py, pz);
      _euler.set(v.rotX + t * v.spinX, v.rotY + t * v.spinY, v.rotZ + t * v.spinZ);
      _quat.setFromEuler(_euler);
      _scale.setScalar(sc);
      _mat4.compose(_pos, _quat, _scale);
      this.voxelMesh.setMatrixAt(idx, _mat4);
    }

    /* ---- Group C (162..227): Breaking Mini-Voxels erupting off the 3 Struck Dummies! ---- */
    const dummyBaseIdx = FLOOR_VOXEL_COUNT + SPHERE_VOXEL_COUNT;
    for (let i = 0; i < DUMMY_VOXEL_COUNT; i++) {
      const idx = dummyBaseIdx + i;
      const i4 = idx * 4;
      const v = this._dummyVoxels[i];
      const age = t - (T_SHOCK_HIT + v.delay);
      const u = age / v.life;
      if (u <= 0 || u >= 1.0) {
        this.voxelMesh.setMatrixAt(idx, _zeroMat);
        continue;
      }

      const px = v.sx + v.vx * age;
      const pz = v.sz + v.vz * age;
      let rawY = v.sy + v.vy * age - 0.5 * v.grav * age * age;
      const floorY = v.size * 0.5;
      if (rawY < floorY) {
        rawY = floorY + Math.abs(floorY - rawY) * v.bounce;
      }
      const py = Math.max(floorY, rawY);

      const pop = smoothstep(0.0, 0.06, u);
      const shrink = 1.0 - smoothstep(0.68, 1.0, u);
      const sc = v.size * pop * shrink;
      if (sc <= 0.004) {
        this.voxelMesh.setMatrixAt(idx, _zeroMat);
        continue;
      }

      this._voxelData[i4 + 1] = 1.38 * shrink;
      this._voxelData[i4 + 2] = 0.65;

      _pos.set(px, py, pz);
      _euler.set(v.rx + v.spinX * age, v.ry + v.spinY * age, v.rz + v.spinZ * age);
      _quat.setFromEuler(_euler);
      _scale.setScalar(sc);
      _mat4.compose(_pos, _quat, _scale);
      this.voxelMesh.setMatrixAt(idx, _mat4);
    }

    this.voxelMesh.instanceMatrix.needsUpdate = true;
    this._voxelDataAttr.needsUpdate = true;
  }

  _updateStarburstRays(t) {
    const tau = t - T_DETONATE;
    const active = tau > 0.0 && tau < 1.15;
    this.rayMesh.visible = active;
    if (!active) return;

    const cfg = this.config;
    const op = smoothstep(0.0, 0.05, tau) * (1.0 - smoothstep(0.55, 1.12, tau));
    const ru = this.rayMat.uniforms;
    ru.uOpacity.value = op;
    ru.uGlow.value = cfg.burstGlow;
    ru.uColorCyan.value.copy(getColor(cfg.colorCyan));
    ru.uColorMagenta.value.copy(getColor(cfg.colorMagenta));
    ru.uColorMint.value.copy(getColor(cfg.colorMint));

    for (let i = 0; i < RAY_COUNT; i++) {
      const ray = this._rays[i];
      const st = tau - ray.delay;
      if (st <= 0) {
        this.rayMesh.setMatrixAt(i, _zeroMat);
        continue;
      }

      const grow = Easing.outCubic(saturate(st / 0.24));
      const travel = st * 2.2 * ray.speedMul;
      const innerR = 0.26 + travel * 0.45;
      const len = (1.35 + grow * 2.25) * ray.lenMul * (1.0 - smoothstep(0.55, 1.05, st) * 0.32);
      const w = (0.72 + 0.35 * (1.0 - smoothstep(0.05, 0.75, st))) * ray.widthMul;

      _pos.set(0, CORE_Y, 0).addScaledVector(ray.dir, innerR);
      _scale.set(w, len, w);
      _mat4.compose(_pos, ray.quat, _scale);
      this.rayMesh.setMatrixAt(i, _mat4);
    }
    this.rayMesh.instanceMatrix.needsUpdate = true;
  }

  _updateDummiesStatus(t) {
    const dummies = this.ctx.dummies;
    if (!dummies) return;

    // 1. Pre-impact datamosh flicker + full corruption at T_SHOCK_HIT (2.70s) -> SNAP BACK CLEAN by 4.35s!
    const earlyGlitch = smoothstep(1.30, 1.42, t) * (1.0 - smoothstep(1.58, 1.78, t));
    const postHit = t - T_SHOCK_HIT;
    // Snaps cleanly back to 0 across 4.02 -> 4.30s so 4.35s is crisp & clean!
    const snapClean = 1.0 - smoothstep(4.02, 4.30, t);
    const corruptEnv = postHit > 0
      ? smoothstep(0.0, 0.05, postHit) * snapClean
      : 0.0;

    // Quantized deterministic cyan <-> magenta glitch color flip!
    const tick = Math.floor(t * 9.5);
    const isMag = detHash(tick * 3.17) > 0.46;
    _curCol.copy(isMag ? _magentaCol : _cyanCol);

    if (corruptEnv > 0.004) {
      // Strong alternating cyan/magenta holographic scanline corruption!
      const holoFlicker = 0.82 + 0.18 * stepVal(0.22, detHash(tick * 7.3));
      const holoAmt = clamp(corruptEnv * 0.96 * holoFlicker, 0, 1);

      // Slight per-dummy color alternation so left/right/back glitch asymmetrically like corrupted data
      const names = ['left', 'right', 'back'];
      for (let ni = 0; ni < names.length; ni++) {
        const dMag = detHash(tick * 2.9 + ni * 11.3) > 0.48;
        const hex = dMag ? '#ff28e8' : '#20f6ff';
        const rimCol = dMag ? _magentaCol : _cyanCol;
        dummies.setStatus(names[ni], 'holo', holoAmt, { color: hex });
        dummies.setRim(names[ni], rimCol, lerp(2.15, 3.25, corruptEnv));
        dummies.setTint(names[ni], rimCol, corruptEnv * 0.30);
      }

      // Brief high-frequency digital micro-tremor right after shock impact
      const elecAmt = smoothstep(0.0, 0.04, postHit) * (1.0 - smoothstep(0.65, 1.25, postHit));
      dummies.setStatus('all', 'electric', elecAmt * 0.42, { color: isMag ? '#ff44ec' : '#38f6ff' });
    } else if (earlyGlitch > 0.004) {
      dummies.setStatus('all', 'holo', earlyGlitch * 0.42, { color: '#ff28e8' });
      dummies.setStatus('all', 'electric', 0);
      _curCol.copy(_defaultRim).lerp(_magentaCol, earlyGlitch * 0.72);
      dummies.setRim('all', _curCol, lerp(2.15, 2.75, earlyGlitch));
      dummies.setTint('all', _magentaCol, earlyGlitch * 0.16);
    } else {
      // Cleanly snapped back to default resting mannequin state!
      dummies.setStatus('all', 'holo', 0);
      dummies.setStatus('all', 'electric', 0);
      dummies.setRim('all', _defaultRim, 2.15);
      dummies.setTint('all', _defaultRim, 0);
    }
  }

  onUpdate(t, dt) {
    const cfg = this.config;
    const colCyanCore = getColor(cfg.colorCyanCore);
    const colCyan = getColor(cfg.colorCyan);
    const colCyanDeep = getColor(cfg.colorCyanDeep);
    const colMagentaCore = getColor(cfg.colorMagentaCore);
    const colMagenta = getColor(cfg.colorMagenta);
    const colMagentaDeep = getColor(cfg.colorMagentaDeep);
    const colMint = getColor(cfg.colorMint);
    const colGold = getColor(cfg.colorGold);

    /* ---- 1. Wireframe Cube + Ghost Cube + Scanline Faces ---- */
    this._updateWireframeCube(t);

    /* ---- 2. Sky Vertical Data Beams ---- */
    const beamEnv = smoothstep(T_BEAM_START, T_BEAM_START + 0.18, t) * (1.0 - smoothstep(1.06, T_BEAM_END, t));
    this.beamMesh.visible = beamEnv > 0.004;
    if (this.beamMesh.visible) {
      const bu = this.beamMat.uniforms;
      bu.uShotTime.value = t;
      bu.uBeamProgress.value = saturate((t - T_BEAM_START) / 0.52);
      bu.uOpacity.value = beamEnv;
      bu.uGlow.value = cfg.beamGlow;
      bu.uColorCyan.value.copy(colCyan);
      bu.uColorCyanCore.value.copy(colCyanCore);
      bu.uColorMagenta.value.copy(colMagenta);
      bu.uColorMagentaCore.value.copy(colMagentaCore);
    }

    /* ---- 3. Cube Landing One-Shot & Floor Digital Impact Splash ---- */
    if (t >= T_CUBE_LAND && !this._landFx) {
      this._landFx = true;
      this.ctx.shake?.add?.(0.28, 1.8, 26);
      if (this.ctx.decals?.spawn) {
        _decalPos.set(this.centre.x, 0, this.centre.z);
        const decal = this.ctx.decals.spawn(DecalType.SHOCKWAVE, _decalPos, {
          radius: 2.35,
          life: 0.65,
          colorA: colCyan,
          colorB: colCyanCore,
          intensity: 1.10,
          width: 0.14,
          growth: 0.30,
          height: 0.025
        });
        if (decal) {
          decal.material.uniforms.uSeed.value = 0.41;
          decal.mesh.rotation.y = 0.72;
        }
      }
    }

    const impactEnv = smoothstep(T_CUBE_LAND - 0.03, T_CUBE_LAND + 0.05, t) * (1.0 - smoothstep(1.88, 2.35, t));
    this.floorImpactMesh.visible = impactEnv > 0.004;
    if (this.floorImpactMesh.visible) {
      const iu = this.floorImpactMat.uniforms;
      iu.uShotTime.value = t;
      iu.uRadius.value = lerp(1.35, 2.35, Easing.outQuad(saturate((t - T_CUBE_LAND) / 1.15)));
      iu.uOpacity.value = impactEnv * 0.92;
      iu.uGlow.value = cfg.cubeGlow * 0.85;
      iu.uColorCyan.value.copy(colCyan);
      iu.uColorCyanCore.value.copy(colCyanCore);
      iu.uColorMagenta.value.copy(colMagenta);
    }

    /* ---- 4. Peak Detonation One-Shot & Dummy Impact Local Decals/Shake ---- */
    if (t >= T_DETONATE && !this._detonatedFx) {
      this._detonatedFx = true;
      this.ctx.shake?.add?.(0.55, 1.8, 24);
      // Strictly capped ScreenFlash <= 0.016
      this.ctx.flash?.trigger?.(_flashCol, 0.015, 0.002);
    }

    if (t >= T_SHOCK_HIT && !this._dummyHitFx) {
      this._dummyHitFx = true;
      this.ctx.shake?.add?.(0.32, 2.0, 26);
      if (this.ctx.decals?.spawn) {
        const names = ['left', 'right', 'back'];
        for (let i = 0; i < names.length; i++) {
          const dXZ = this._getDummyLocalXZ(names[i]);
          _decalPos.set(this.centre.x + dXZ.x, 0, this.centre.z + dXZ.z);
          const decal = this.ctx.decals.spawn(DecalType.SHOCKWAVE, _decalPos, {
            radius: 1.85,
            life: 0.72,
            colorA: i === 1 ? colMagenta : colCyan,
            colorB: colCyanCore,
            intensity: 1.20,
            width: 0.16,
            growth: 0.34,
            height: 0.025
          });
          if (decal) {
            decal.material.uniforms.uSeed.value = (i * 0.313 + 0.17) % 1.0;
            decal.mesh.rotation.y = (i * 2.094 + 0.53) % (Math.PI * 2);
          }
        }
      }
    }

    /* ---- 5. Expanding Neon Wireframe GRID Floor Shockwave ---- */
    const gridEnv = smoothstep(1.98, 2.28, t) * (1.0 - smoothstep(3.45, 4.08, t));
    const ringEnv = smoothstep(T_RING_START, T_RING_START + 0.12, t) * (1.0 - smoothstep(3.38, 3.92, t));
    this.gridWaveMesh.visible = gridEnv > 0.004 || ringEnv > 0.004;
    if (this.gridWaveMesh.visible) {
      const gu = this.gridWaveMat.uniforms;
      gu.uShotTime.value = t;
      gu.uRingR.value = evalShockRadius(t);
      gu.uRingOpacity.value = ringEnv;
      gu.uGridOpacity.value = gridEnv;
      gu.uGlow.value = cfg.gridGlow;
      gu.uColorCyan.value.copy(colCyan);
      gu.uColorCyanCore.value.copy(colCyanCore);
      gu.uColorCyanDeep.value.copy(colCyanDeep);
      gu.uColorMagenta.value.copy(colMagenta);
      gu.uColorMagentaDeep.value.copy(colMagentaDeep);
    }

    /* ---- 6. Instanced 3D Glitch Voxel Cubes ---- */
    this._updateVoxels(t);

    /* ---- 7. Falling Neon Abstract Pixel Glyph Columns ---- */
    const glyphActive = t >= 0.65 && t <= 3.45;
    this.glyphMesh.visible = glyphActive;
    if (glyphActive) {
      const glu = this.glyphMat.uniforms;
      glu.uShotTime.value = t;
      glu.uGlow.value = cfg.glyphGlow;
      glu.uColorCyan.value.copy(colCyan);
      glu.uColorCyanCore.value.copy(colCyanCore);
      glu.uColorMagenta.value.copy(colMagenta);
      glu.uColorMagentaCore.value.copy(colMagentaCore);
    }

    /* ---- 8. 3D RGB-Split / Datamosh Glitch Tear Slabs + Local Screen Distortion ---- */
    const slabsActive = t >= 1.12 && t <= 4.30;
    this.slabMesh.visible = slabsActive;
    if (slabsActive) {
      const su = this.slabMat.uniforms;
      su.uShotTime.value = t;
      su.uGlow.value = cfg.slabGlow;
      su.uColorCyan.value.copy(colCyan);
      su.uColorMagenta.value.copy(colMagenta);
      su.uColorGold.value.copy(colGold);
    }

    const distortEnv = (smoothstep(1.18, 1.38, t) * (1.0 - smoothstep(3.85, 4.18, t)));
    this.distortMesh.visible = distortEnv > 0.004 && cfg.distortStrength > 0.004;
    if (this.distortMesh.visible) {
      this.distortMat.uniforms.uShotTime.value = t;
      this.distortMat.uniforms.uStrength.value = distortEnv * cfg.distortStrength;
    }

    /* ---- 9. Compact Saturated Neon Core Orb ---- */
    const buildupCore = smoothstep(1.02, 1.38, t) * (1.0 - smoothstep(T_DETONATE, T_DETONATE + 0.08, t));
    const peakCore = smoothstep(T_DETONATE - 0.04, T_DETONATE + 0.04, t) * (1.0 - smoothstep(3.18, 3.78, t));
    const coreVisible = buildupCore > 0.004 || peakCore > 0.004;
    this.coreMesh.visible = coreVisible;
    if (coreVisible) {
      this.coreMesh.position.set(0, CORE_Y, 0);
      const cu = this.coreMat.uniforms;
      cu.uShotTime.value = t;
      cu.uColorCore.value.copy(colCyanCore);
      cu.uColorCyan.value.copy(colCyan);
      cu.uColorCyanDeep.value.copy(colCyanDeep);
      cu.uColorMagenta.value.copy(colMagenta);
      cu.uColorMagentaDeep.value.copy(colMagentaDeep);

      if (t < T_DETONATE) {
        cu.uScale.value = lerp(0.82, 1.24, smoothstep(1.05, 2.25, t));
        cu.uIntensity.value = buildupCore * 0.72;
        cu.uRayAmount.value = 0.75;
      } else {
        const tau = t - T_DETONATE;
        // Keep core compact & saturated neon so peak NEVER washes out into white!
        cu.uScale.value = lerp(1.48, 0.92, Easing.outCubic(saturate(tau / 1.35)));
        cu.uIntensity.value = peakCore * lerp(0.86, 0.56, saturate(tau / 1.2));
        cu.uRayAmount.value = lerp(0.95, 0.35, saturate(tau / 1.1));
      }
    }

    /* ---- 10. Instanced 3D Saturated Neon Starburst Rays ---- */
    this._updateStarburstRays(t);

    /* ---- 11. Swirling 3D Neon Magenta & Cyan Orbital Glitch Arcs ---- */
    const arcEnv = smoothstep(2.86, 3.12, t) * (1.0 - smoothstep(3.68, 4.06, t));
    this.orbitArcMesh.visible = arcEnv > 0.004;
    if (this.orbitArcMesh.visible) {
      const au = this.orbitArcMat.uniforms;
      au.uShotTime.value = t;
      const arcProg = saturate((t - 2.86) / 1.20);
      au.uRadiusScale.value = lerp(0.92, 1.14, smoothstep(0.0, 0.5, arcProg)) * lerp(1.0, 0.72, smoothstep(0.68, 1.0, arcProg));
      au.uOpacity.value = arcEnv;
      au.uGlow.value = cfg.burstGlow * 1.18;
      au.uCenter.value.set(0, CORE_Y, 0);
      au.uColorCyan.value.copy(colCyan);
      au.uColorCyanCore.value.copy(colCyanCore);
      au.uColorCyanDeep.value.copy(colCyanDeep);
      au.uColorMagenta.value.copy(colMagenta);
      au.uColorMagentaCore.value.copy(colMagentaCore);
      au.uColorMagentaDeep.value.copy(colMagentaDeep);
    }

    /* ---- 12. Analytic GPU Pixel Sparks, Comet Streaks & Dummy Pixel Flickers ---- */
    const sparksActive = t >= 1.22 && t <= 6.15;
    this.sparkMesh.visible = sparksActive;
    if (sparksActive) {
      const pu = this.sparkMat.uniforms;
      pu.uShotTime.value = t;
      pu.uGlow.value = cfg.sparkGlow;
      pu.uColorCyan.value.copy(colCyan);
      pu.uColorMagenta.value.copy(colMagenta);
      pu.uColorMint.value.copy(colMint);
    }

    /* ---- 13. Rune Circle Glow ---- */
    if (this.ctx.runes) {
      const runeGold = smoothstep(0.92, 1.65, t) * (1.0 - smoothstep(2.45, 3.15, t));
      const lateFlick = (t > 4.2 && t < 5.1 && detHash(Math.floor(t * 14.0)) > 0.78) ? 0.18 : 0.0;
      if (lateFlick > 0.01) {
        this.ctx.runes.setGlow('#14f0ff', lateFlick);
        this.ctx.runes.setTint('#7cf8ff', lateFlick * 0.35);
      } else {
        this.ctx.runes.setGlow('#ffb842', runeGold * 0.85);
        this.ctx.runes.setTint('#ffd978', runeGold * 0.42);
      }
    }

    /* ---- 14. Restrained Pooled Dynamic Point Lights (Saturated reflections, NO floor blowout!) ---- */
    const lScale = cfg.lightIntensity;
    if (t < T_CUBE_LAND) {
      const dropPower = smoothstep(0.20, 0.88, t);
      _lightPosA.set(this.centre.x, lerp(6.0, 2.1, dropPower), this.centre.z);
      _lightColA.copy(colCyan);
      this.ctx.lights.set(this.lightMain, _lightPosA, _lightColA, dropPower * 4.5 * lScale, 14.0, dt);

      _lightPosB.set(this.centre.x, 3.2, this.centre.z);
      _lightColB.copy(colMagenta);
      this.ctx.lights.set(this.lightAccent, _lightPosB, _lightColB, smoothstep(0.40, 0.85, t) * 2.4 * lScale, 11.0, dt);
    } else if (t < T_DETONATE) {
      const buildPower = smoothstep(0.90, 1.65, t);
      _lightPosA.set(this.centre.x, CORE_Y + 0.5, this.centre.z);
      _lightColA.copy(colCyan);
      this.ctx.lights.set(this.lightMain, _lightPosA, _lightColA, (3.8 + buildPower * 3.2) * lScale, 16.0, dt);

      _lightPosB.set(this.centre.x, CORE_Y + 0.2, this.centre.z);
      _lightColB.copy(colMagenta);
      this.ctx.lights.set(this.lightAccent, _lightPosB, _lightColB, (2.2 + buildPower * 3.0) * lScale, 14.0, dt);
    } else {
      const blastPeak = smoothstep(T_DETONATE, T_DETONATE + 0.06, t) * (1.0 - smoothstep(2.90, 4.35, t));
      const orbGlow = smoothstep(2.90, 3.20, t) * (1.0 - smoothstep(3.75, 4.25, t));
      _lightPosA.set(this.centre.x, CORE_Y + 0.9, this.centre.z);
      _lightColA.copy(colCyan);
      this.ctx.lights.set(this.lightMain, _lightPosA, _lightColA, (blastPeak * 7.2 + orbGlow * 3.2) * lScale, 19.0, dt);

      _lightPosB.set(this.centre.x, CORE_Y + 0.4, this.centre.z);
      _lightColB.copy(colMagenta);
      this.ctx.lights.set(this.lightAccent, _lightPosB, _lightColB, (blastPeak * 5.8 + orbGlow * 3.4) * lScale, 16.0, dt);
    }

    /* ---- 15. Corrupted Dummies Status Ramp & Clean Snap-Back ---- */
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
    this.wireCubeGeo?.dispose();
    this.wireCubeMat?.dispose();
    this.ghostCubeMat?.dispose();
    this.faceShellGeo?.dispose();
    this.faceShellMat?.dispose();
    this._beams?.geo?.dispose();
    this.beamMat?.dispose();
    this.floorImpactGeo?.dispose();
    this.floorImpactMat?.dispose();
    this.gridWaveGeo?.dispose();
    this.gridWaveMat?.dispose();
    this.voxelGeo?.dispose();
    this.voxelMat?.dispose();
    this._glyphCols?.geo?.dispose();
    this.glyphMat?.dispose();
    this._slabs?.geo?.dispose();
    this.slabMat?.dispose();
    this._distortSlabs?.geo?.dispose();
    this.distortMat?.dispose();
    this.unitQuadGeo?.dispose();
    this.coreMat?.dispose();
    this.rayGeo?.dispose();
    this.rayMat?.dispose();
    this._orbitArcs?.geo?.dispose();
    this.orbitArcMat?.dispose();
    this._sparks?.geo?.dispose();
    this.sparkMat?.dispose();
    super.dispose();
  }
}

function stepVal(edge, x) {
  return x < edge ? 0 : 1;
}
