import {
  Color,
  DynamicDrawUsage,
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
import { settings } from '../../config/settings.js';
import { Easing, clamp, lerp, saturate, smoothstep } from '../../utils/math.js';
import { getColor } from '../../utils/color.js';
import { rng } from '../../utils/rng.js';
import {
  buildAnalyticBillboardGeometry,
  buildFloorQuad,
  buildInkCrownGeometry,
  buildSealStampTexture,
  createInkTubeRig,
  updateInkTubeRig
} from '../../materials/shots/ink/InkGeometry.js';
import {
  createBrushStrokeMaterial,
  createGoldEmberMaterial,
  createInkCrownMaterial,
  createInkDropletMaterial,
  createInkSmokeMaterial,
  createInkSplatterMaterial,
  createInkTentacleMaterial,
  createInkWashMaterial,
  createVermilionSealMaterial
} from '../../materials/shots/ink/InkMaterials.js';

/* -------------------------------------------------------------------------- */
/* Timeline constants               */
/*   0.00s, 0.15s, 0.60s, 1.20s, 1.50s          */
/*   1.65s (seal stamps), 1.95s, 2.10s, 2.40s         */
/*   3.00s, 3.30s, 3.60s, 4.05s, 4.35s          */
/* -------------------------------------------------------------------------- */
const T_STROKE_START = 0.06;
const T_TENTACLE_START = 0.24;
const T_SEAL_STAMP = 1.60;
const T_CENTER_SLAM = 1.88;
const T_HIT_LEFT = 1.92;  // staggered tentacle slam onto left dummy
const T_HIT_RIGHT = 2.04; // staggered tentacle slam onto right dummy
const T_HIT_BACK = 2.16;  // staggered tentacle slam onto back dummy
const T_WASH_START = 1.96;
const T_RECOIL_START = 2.82;
const T_CURL_START = 3.16;
const T_SMOKE_START = 3.22;
const T_LINGER_FADE = 4.75;
const TOTAL_DURATION = 6.20;

const TENTACLE_COUNT = 11; // 8 original + 3 front (full 360° crown)
const TENTACLE_L_SEGS = 80;
const TENTACLE_R_SEGS = 16;
const WHIP_COUNT = 12;
const WHIP_L_SEGS = 24;
const WHIP_R_SEGS = 8;
const DROPLET_COUNT = 320;
const EMBER_COUNT = 340;
const SMOKE_COUNT = 96;

/* Default dummy coordinates (fallback if ctx.dummies is unavailable) */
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
const _up = new Vector3(0, 1, 0);
const _lightPosA = new Vector3();
const _lightPosB = new Vector3();
const _lightColA = new Color();
const _lightColB = new Color();
const _decalPos = new Vector3();
const _vermilionCol = new Color('#ff2c14');
const _vermilionHot = new Color('#ff9248');
const _defaultRim = new Color('#3fd8ff');
const _dummyRimCol = new Color();
const _hitDir = new Vector3();

/**
 * 8 Ink Kraken Tentacle layout — 4 symmetrical left/right pairs spanning the
 * crown so it matches the iconic fan silhouette from the showcase camera,
 * reads lushly from all 360° orbit angles, and physically slams all 3 dummies!
 */
const TENTACLE_SPECS = [
  // 0: Front-left outer tentacle -> slams 'left' dummy at T_HIT_LEFT (1.92s)
  { ang: (150 * Math.PI) / 180, rRoot: 2.25, rearReach: 5.45, rearH: 3.70, archH: 3.65, archOut: 5.15, baseR: 0.21, midR: 0.16, delay: 0.02, curlDir: 1, dummy: 'left', hitT: T_HIT_LEFT },
  // 1: Wide outer-left crown arch -> slams left rim of vermilion seal
  { ang: (-168 * Math.PI) / 180, rRoot: 2.22, rearReach: 5.65, rearH: 3.95, archH: 3.85, archOut: 5.25, baseR: 0.23, midR: 0.17, delay: 0.04, curlDir: 1, dummy: null, hitT: T_CENTER_SLAM },
  // 2: Mid-left crown arch -> slams back-left of vermilion seal
  { ang: (-134 * Math.PI) / 180, rRoot: 2.12, rearReach: 4.35, rearH: 4.30, archH: 4.10, archOut: 4.55, baseR: 0.23, midR: 0.17, delay: 0.05, curlDir: 1, dummy: null, hitT: T_CENTER_SLAM + 0.03 },
  // 3: Inner-back-left spire -> arches tall & whips back to slam 'back' dummy at T_HIT_BACK (2.16s)
  { ang: (-106 * Math.PI) / 180, rRoot: 2.08, rearReach: 3.25, rearH: 4.45, archH: 4.25, archOut: 4.85, baseR: 0.22, midR: 0.16, delay: 0.00, curlDir: 1, dummy: 'back', hitT: T_HIT_BACK },
  // 4: Inner-back-right spire -> slams back-right of vermilion seal
  { ang: (-74 * Math.PI) / 180, rRoot: 2.08, rearReach: 3.25, rearH: 4.45, archH: 4.25, archOut: 3.90, baseR: 0.22, midR: 0.16, delay: 0.01, curlDir: -1, dummy: null, hitT: T_CENTER_SLAM + 0.02 },
  // 5: Mid-right crown arch -> slams back-right of vermilion seal
  { ang: (-46 * Math.PI) / 180, rRoot: 2.12, rearReach: 4.35, rearH: 4.30, archH: 4.10, archOut: 4.55, baseR: 0.23, midR: 0.17, delay: 0.05, curlDir: -1, dummy: null, hitT: T_CENTER_SLAM + 0.04 },
  // 6: Wide outer-right crown arch -> slams right rim of vermilion seal
  { ang: (-12 * Math.PI) / 180, rRoot: 2.22, rearReach: 5.65, rearH: 3.95, archH: 3.85, archOut: 5.25, baseR: 0.23, midR: 0.17, delay: 0.04, curlDir: -1, dummy: null, hitT: T_CENTER_SLAM + 0.01 },
  // 7: Front-right outer tentacle -> slams 'right' dummy at T_HIT_RIGHT (2.04s)
  { ang: (30 * Math.PI) / 180, rRoot: 2.25, rearReach: 5.45, rearH: 3.70, archH: 3.65, archOut: 5.15, baseR: 0.21, midR: 0.16, delay: 0.03, curlDir: -1, dummy: 'right', hitT: T_HIT_RIGHT },
  // 8..10: Front trio (camera side, +Z) so the crown is a full 360° ring — the
  // 30°..150° arc between the left/right slammers used to be empty.
  // 8: Front-right arch -> slams front-right rim of vermilion seal
  { ang: (62 * Math.PI) / 180, rRoot: 2.15, rearReach: 4.60, rearH: 3.60, archH: 3.50, archOut: 4.60, baseR: 0.22, midR: 0.16, delay: 0.03, curlDir: -1, dummy: null, hitT: T_CENTER_SLAM + 0.02 },
  // 9: Front-centre spire -> slams front rim of vermilion seal
  { ang: (90 * Math.PI) / 180, rRoot: 2.10, rearReach: 3.60, rearH: 3.90, archH: 3.70, archOut: 4.20, baseR: 0.22, midR: 0.16, delay: 0.015, curlDir: 1, dummy: null, hitT: T_CENTER_SLAM + 0.035 },
  // 10: Front-left arch -> slams front-left rim of vermilion seal
  { ang: (118 * Math.PI) / 180, rRoot: 2.15, rearReach: 4.60, rearH: 3.60, archH: 3.50, archOut: 4.60, baseR: 0.22, midR: 0.16, delay: 0.035, curlDir: 1, dummy: null, hitT: T_CENTER_SLAM + 0.01 }
];

/**
 * 01 — Ink Kraken (`ink`).
 */
export class InkAbility extends ShotAbility {
  constructor(context) {
    super('ink', context, TOTAL_DURATION);
  }

  createShaders() {
    this.root = new Group();
    this.root.name = 'InkKrakenRoot';
    this.root.layers.set(LAYER.VFX);
    this.group.add(this.root);

    /* ---- 1. Floor Calligraphy Brush Strokes ---- */
    this.brushGeo = buildFloorQuad(11.5);
    this.brushMat = createBrushStrokeMaterial();
    this.brushMesh = new Mesh(this.brushGeo, this.brushMat);
    this.brushMesh.position.set(0, 0.016, 0.10);
    this.brushMesh.layers.set(LAYER.VFX);
    this.brushMesh.renderOrder = 5;
    this.brushMesh.frustumCulled = false;
    this.root.add(this.brushMesh);

    /* ---- 2. Radial Pale Ivory-Silver Sumi-e Ink-Wash Shockwave ---- */
    this.washGeo = buildFloorQuad(15.2);
    this.washMat = createInkWashMaterial();
    this.washMesh = new Mesh(this.washGeo, this.washMat);
    this.washMesh.position.set(0, 0.013, 0.12);
    this.washMesh.layers.set(LAYER.VFX);
    this.washMesh.renderOrder = 4;
    this.washMesh.frustumCulled = false;
    this.root.add(this.washMesh);

    /* ---- 3. Jet-Black Glossy Ink Splatter Decals & Puddles ---- */
    this.splatterGeo = buildFloorQuad(28.0);
    this.splatterMat = createInkSplatterMaterial();
    this.splatterMesh = new Mesh(this.splatterGeo, this.splatterMat);
    this.splatterMesh.position.set(0, 0.018, 0.0);
    this.splatterMesh.layers.set(LAYER.VFX);
    this.splatterMesh.renderOrder = 6;
    this.splatterMesh.frustumCulled = false;
    this.root.add(this.splatterMesh);

    /* ---- 4. Glowing Vermilion Abstract Seal-Stamp Sigil ---- */
    this.sealTexture = buildSealStampTexture();
    this.sealGeo = buildFloorQuad(9.6);
    this.sealMat = createVermilionSealMaterial(this.sealTexture);
    this.sealMesh = new Mesh(this.sealGeo, this.sealMat);
    this.sealMesh.position.set(0, 0.023, 0.16);
    this.sealMesh.layers.set(LAYER.VFX);
    this.sealMesh.renderOrder = 7;
    this.sealMesh.frustumCulled = false;
    this.root.add(this.sealMesh);

    /* ---- 5. Eleven Animated 3D Ink Kraken Tentacles ---- */
    this._tentacles = [];
    for (let i = 0; i < TENTACLE_COUNT; i++) {
      const rig = createInkTubeRig(TENTACLE_L_SEGS, TENTACLE_R_SEGS, 7);
      const mat = createInkTentacleMaterial(i * 1.63 + 0.41);
      const mesh = new Mesh(rig.geo, mat);
      mesh.layers.set(LAYER.VFX);
      mesh.renderOrder = 9;
      mesh.frustumCulled = false;
      this.root.add(mesh);
      this._tentacles.push({
        rig,
        mat,
        mesh,
        spec: TENTACLE_SPECS[i],
        pRear: Array.from({ length: 7 }, () => new Vector3()),
        pSlam: Array.from({ length: 7 }, () => new Vector3()),
        pCurl: Array.from({ length: 7 }, () => new Vector3())
      });
    }

    /* ---- 6. Sculpted 3D Ink Splatter Crowns (Central + 3 Local Dummy Bursts) ---- */
    this.crownGeo = buildInkCrownGeometry(128, 18);
    this.centerCrownMat = createInkCrownMaterial(0.35);
    this.centerCrownMesh = new Mesh(this.crownGeo, this.centerCrownMat);
    this.centerCrownMesh.position.set(0, 0.02, 0.14);
    this.centerCrownMesh.layers.set(LAYER.VFX);
    this.centerCrownMesh.renderOrder = 10;
    this.centerCrownMesh.frustumCulled = false;
    this.root.add(this.centerCrownMesh);

    this._dummyCrowns = {};
    const dummyNames = ['left', 'right', 'back'];
    for (let i = 0; i < dummyNames.length; i++) {
      const name = dummyNames[i];
      const mat = createInkCrownMaterial(2.1 + i * 1.9);
      const mesh = new Mesh(this.crownGeo, mat);
      mesh.layers.set(LAYER.VFX);
      mesh.renderOrder = 10;
      mesh.frustumCulled = false;
      this.root.add(mesh);
      this._dummyCrowns[name] = { mat, mesh };
    }

    /* ---- 7. 12 Sculpted 3D Flinging Black Ink Splash Whips ---- */
    this.whipMat = createInkTentacleMaterial(9.7);
    this.whipMat.uniforms.uStreakIntensity.value = 0.25;
    this.whipMat.uniforms.uGoldFlecks.value = 0.25;
    this._whips = [];
    for (let i = 0; i < WHIP_COUNT; i++) {
      const rig = createInkTubeRig(WHIP_L_SEGS, WHIP_R_SEGS, 4);
      const mesh = new Mesh(rig.geo, this.whipMat);
      mesh.layers.set(LAYER.VFX);
      mesh.renderOrder = 10;
      mesh.frustumCulled = false;
      this.root.add(mesh);
      this._whips.push({
        rig,
        mesh,
        tStart: 2.1,
        tPeak: 2.55,
        tEnd: 3.25,
        cx: 0,
        cz: 0,
        ang: 0,
        baseR: 1.4,
        reachR: 5.5,
        peakH: 2.4,
        curl: 0.2,
        thick: 0.07
      });
    }

    /* ---- 8. Instanced Glossy Flying Ink Droplets (320) ---- */
    this.dropGeo = new SphereGeometry(1.0, 10, 8);
    this.dropMat = createInkDropletMaterial();
    this.dropMesh = new InstancedMesh(this.dropGeo, this.dropMat, DROPLET_COUNT);
    this.dropMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.dropMesh.layers.set(LAYER.VFX);
    this.dropMesh.renderOrder = 11;
    this.dropMesh.frustumCulled = false;
    this.root.add(this.dropMesh);

    this._drops = Array.from({ length: DROPLET_COUNT }, () => ({
      t0: 0,
      life: 1,
      sx: 0, sy: 0, sz: 0,
      vx: 0, vy: 0, vz: 0,
      gravity: 9.8,
      radius: 0.05,
      stretch: 1.8
    }));

    /* ---- 9. Analytic GPU Gold Ember Sparks, Leaf Flakes & Streaks (340) ---- */
    this._embers = buildAnalyticBillboardGeometry(EMBER_COUNT);
    this.emberMat = createGoldEmberMaterial();
    this.emberMesh = new Mesh(this._embers.geo, this.emberMat);
    this.emberMesh.layers.set(LAYER.VFX);
    this.emberMesh.renderOrder = 14;
    this.emberMesh.frustumCulled = false;
    this.root.add(this.emberMesh);

    /* ---- 10. Analytic GPU Curling Ink-Smoke Clouds (96) ---- */
    this._smoke = buildAnalyticBillboardGeometry(SMOKE_COUNT);
    this.smokeMat = createInkSmokeMaterial();
    this.smokeMesh = new Mesh(this._smoke.geo, this.smokeMat);
    this.smokeMesh.layers.set(LAYER.VFX);
    this.smokeMesh.renderOrder = 12;
    this.smokeMesh.frustumCulled = false;
    this.root.add(this.smokeMesh);

    this.lightSeal = null;
    this.lightCrown = null;
    this._resetVisualState();
  }

  get instanceCount() {
    let n = 0;
    if (this.dropMesh?.visible) n += DROPLET_COUNT;
    if (this.emberMesh?.visible) n += EMBER_COUNT;
    if (this.smokeMesh?.visible) n += SMOKE_COUNT;
    return n;
  }

  _resetVisualState() {
    this.brushMesh.visible = false;
    this.washMesh.visible = false;
    this.splatterMesh.visible = false;
    this.sealMesh.visible = false;
    this.centerCrownMesh.visible = false;
    for (const key of Object.keys(this._dummyCrowns)) {
      this._dummyCrowns[key].mesh.visible = false;
    }
    for (let i = 0; i < this._tentacles.length; i++) this._tentacles[i].mesh.visible = false;
    for (let i = 0; i < this._whips.length; i++) this._whips[i].mesh.visible = false;
    this.dropMesh.visible = false;
    this.emberMesh.visible = false;
    this.smokeMesh.visible = false;

    for (let i = 0; i < DROPLET_COUNT; i++) this.dropMesh.setMatrixAt(i, _zeroMat);
    this.dropMesh.instanceMatrix.needsUpdate = true;
  }

  /** Resolve a dummy's floor position in InkKrakenRoot-local XZ coordinates. */
  _getDummyLocalXZ(name) {
    const root = this.ctx.dummies?.get?.(name);
    if (!root) return DEFAULT_DUMMIES[name];
    return {
      x: root.position.x - this.centre.x,
      z: root.position.z - this.centre.z
    };
  }

  _initTrajectories() {
    const dLeft = this._getDummyLocalXZ('left');
    const dRight = this._getDummyLocalXZ('right');
    const dBack = this._getDummyLocalXZ('back');

    this.splatterMat.uniforms.uDummyLeft.value.set(dLeft.x, dLeft.z);
    this.splatterMat.uniforms.uDummyRight.value.set(dRight.x, dRight.z);
    this.splatterMat.uniforms.uDummyBack.value.set(dBack.x, dBack.z);

    /* ---- 1. 12 Sculpted 3D Whipping Ink Splash Tendrils ---- */
    const whipPresets = [
      // Long dramatic side-flung black ink splash whips!
      { tStart: 2.08, tPeak: 2.62, tEnd: 3.30, cx: 0, cz: 0.1, ang: 2.88, baseR: 1.6, reachR: 6.4, peakH: 2.35, curl: 0.28, thick: 0.095 },
      { tStart: 2.12, tPeak: 2.66, tEnd: 3.32, cx: 0, cz: 0.1, ang: 0.24, baseR: 1.6, reachR: 6.5, peakH: 2.40, curl: -0.28, thick: 0.095 },
      { tStart: 2.14, tPeak: 2.68, tEnd: 3.35, cx: 0, cz: 0.1, ang: 2.42, baseR: 1.5, reachR: 5.8, peakH: 1.85, curl: 0.22, thick: 0.082 },
      { tStart: 2.16, tPeak: 2.70, tEnd: 3.35, cx: 0, cz: 0.1, ang: 0.72, baseR: 1.5, reachR: 5.9, peakH: 1.88, curl: -0.22, thick: 0.082 },
      { tStart: 2.10, tPeak: 2.60, tEnd: 3.24, cx: 0, cz: 0.1, ang: -2.65, baseR: 1.5, reachR: 5.3, peakH: 2.65, curl: 0.20, thick: 0.078 },
      { tStart: 2.10, tPeak: 2.60, tEnd: 3.24, cx: 0, cz: 0.1, ang: -0.48, baseR: 1.5, reachR: 5.3, peakH: 2.65, curl: -0.20, thick: 0.078 },
      // Local splash whip bursts directly off the 3 struck dummies!
      { tStart: T_HIT_LEFT - 0.02, tPeak: T_HIT_LEFT + 0.34, tEnd: T_HIT_LEFT + 0.92, cx: dLeft.x, cz: dLeft.z, ang: 2.75, baseR: 0.35, reachR: 2.6, peakH: 2.55, curl: 0.26, thick: 0.080 },
      { tStart: T_HIT_LEFT + 0.02, tPeak: T_HIT_LEFT + 0.38, tEnd: T_HIT_LEFT + 0.96, cx: dLeft.x, cz: dLeft.z, ang: 2.05, baseR: 0.35, reachR: 2.3, peakH: 2.15, curl: -0.20, thick: 0.072 },
      { tStart: T_HIT_RIGHT - 0.02, tPeak: T_HIT_RIGHT + 0.34, tEnd: T_HIT_RIGHT + 0.92, cx: dRight.x, cz: dRight.z, ang: 0.38, baseR: 0.35, reachR: 2.6, peakH: 2.55, curl: -0.26, thick: 0.080 },
      { tStart: T_HIT_RIGHT + 0.02, tPeak: T_HIT_RIGHT + 0.38, tEnd: T_HIT_RIGHT + 0.96, cx: dRight.x, cz: dRight.z, ang: 1.08, baseR: 0.35, reachR: 2.3, peakH: 2.15, curl: 0.20, thick: 0.072 },
      { tStart: T_HIT_BACK - 0.02, tPeak: T_HIT_BACK + 0.34, tEnd: T_HIT_BACK + 0.92, cx: dBack.x, cz: dBack.z, ang: -1.85, baseR: 0.35, reachR: 2.5, peakH: 2.65, curl: 0.22, thick: 0.080 },
      { tStart: T_HIT_BACK + 0.02, tPeak: T_HIT_BACK + 0.38, tEnd: T_HIT_BACK + 0.96, cx: dBack.x, cz: dBack.z, ang: -1.28, baseR: 0.35, reachR: 2.5, peakH: 2.65, curl: -0.22, thick: 0.080 }
    ];

    for (let i = 0; i < WHIP_COUNT; i++) {
      const w = this._whips[i];
      const p = whipPresets[i];
      w.tStart = p.tStart;
      w.tPeak = p.tPeak;
      w.tEnd = p.tEnd;
      w.cx = p.cx;
      w.cz = p.cz;
      w.ang = p.ang + (rng.random() - 0.5) * 0.12;
      w.baseR = p.baseR;
      w.reachR = p.reachR;
      w.peakH = p.peakH;
      w.curl = p.curl;
      w.thick = p.thick;
    }

    /* ---- 2. 320 Glossy Flying Ink Droplets (Central Slam + 3 Dummy Impacts) ---- */
    let di = 0;
    // Group A (0..159): Central seal slam spray
    for (let i = 0; i < 160; i++, di++) {
      const d = this._drops[di];
      const ang = rng.random() * Math.PI * 2;
      const r0 = 1.05 + rng.random() * 1.15;
      const spd = 2.6 + rng.random() * 4.8;
      d.t0 = T_CENTER_SLAM + rng.random() * 0.34;
      d.life = 0.72 + rng.random() * 0.65;
      d.sx = Math.cos(ang) * r0;
      d.sy = 0.14 + rng.random() * 0.45;
      d.sz = Math.sin(ang) * r0 + 0.12;
      d.vx = Math.cos(ang) * spd;
      d.vy = 2.8 + rng.random() * 4.4;
      d.vz = Math.sin(ang) * spd;
      d.gravity = 9.5 + rng.random() * 2.5;
      d.radius = 0.032 + Math.pow(rng.random(), 1.6) * 0.075;
      d.stretch = 1.65 + rng.random() * 0.95;
    }

    // Group B (160..319): Local ink splash bursts at Left (54), Right (53), Back (53) dummies!
    const dummyBurstSpecs = [
      { pos: dLeft, t0: T_HIT_LEFT, count: 54 },
      { pos: dRight, t0: T_HIT_RIGHT, count: 53 },
      { pos: dBack, t0: T_HIT_BACK, count: 53 }
    ];
    for (const bs of dummyBurstSpecs) {
      const outAng = Math.atan2(bs.pos.z, bs.pos.x);
      for (let i = 0; i < bs.count; i++, di++) {
        const d = this._drops[di];
        const ang = outAng + (rng.random() - 0.5) * 2.5;
        const spd = 1.8 + rng.random() * 4.2;
        d.t0 = bs.t0 + rng.random() * 0.16;
        d.life = 0.65 + rng.random() * 0.62;
        d.sx = bs.pos.x + (rng.random() - 0.5) * 0.55;
        d.sy = 1.35 + rng.random() * 1.15;
        d.sz = bs.pos.z + (rng.random() - 0.5) * 0.55;
        d.vx = Math.cos(ang) * spd;
        d.vy = 1.8 + rng.random() * 3.8;
        d.vz = Math.sin(ang) * spd;
        d.gravity = 9.6 + rng.random() * 2.2;
        d.radius = 0.036 + Math.pow(rng.random(), 1.5) * 0.082;
        d.stretch = 1.7 + rng.random() * 1.0;
      }
    }

    /* ---- 3. 340 Analytic Gold Ember Sparks, Drifting Flakes & Streaks ---- */
    {
      const { geo, start, vel, params, extra } = this._embers;
      let ei = 0;

      // Group A (0..99): Arch-crest gold sparks bursting along the slamming tentacles
      for (let i = 0; i < 100; i++, ei++) {
        const i3 = ei * 3;
        const i4 = ei * 4;
        const tSpec = TENTACLE_SPECS[i % TENTACLE_COUNT];
        const ang = tSpec.ang + (rng.random() - 0.5) * 0.24;
        const r = 2.6 + rng.random() * 2.45;
        const y = 2.2 + rng.random() * 2.65;

        start[i3 + 0] = Math.cos(ang) * r;
        start[i3 + 1] = y;
        start[i3 + 2] = Math.sin(ang) * r;

        const outSpd = 0.6 + rng.random() * 1.65;
        vel[i3 + 0] = Math.cos(ang) * outSpd + (rng.random() - 0.5) * 0.7;
        vel[i3 + 1] = 0.45 + rng.random() * 1.45;
        vel[i3 + 2] = Math.sin(ang) * outSpd + (rng.random() - 0.5) * 0.7;

        params[i4 + 0] = 1.52 + rng.random() * 1.15;
        params[i4 + 1] = 1.25 + rng.random() * 1.35;
        params[i4 + 2] = 0.095 + rng.random() * 0.115;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 0.0; // fluttering gold-leaf flake
        extra[i4 + 1] = -0.35;
        extra[i4 + 2] = 0.72;
        extra[i4 + 3] = rng.random();
      }

      // Group B (100..269): Abundant lingering drifting gold-leaf flakes across release & linger
      for (let i = 0; i < 170; i++, ei++) {
        const i3 = ei * 3;
        const i4 = ei * 4;
        const ang = rng.random() * Math.PI * 2;
        const r = 1.4 + Math.pow(rng.random(), 0.72) * 4.4;
        const y = 1.0 + rng.random() * 3.85;

        start[i3 + 0] = Math.cos(ang) * r;
        start[i3 + 1] = y;
        start[i3 + 2] = Math.sin(ang) * r * 0.85;

        vel[i3 + 0] = Math.cos(ang) * (0.28 + rng.random() * 0.85);
        vel[i3 + 1] = 0.42 + rng.random() * 0.95;
        vel[i3 + 2] = Math.sin(ang) * (0.28 + rng.random() * 0.85);

        params[i4 + 0] = 2.40 + rng.random() * 1.55;
        params[i4 + 1] = 2.05 + rng.random() * 1.85;
        params[i4 + 2] = 0.088 + rng.random() * 0.135;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 1.0; // gentle swirl drift
        extra[i4 + 1] = -0.06;
        extra[i4 + 2] = 0.45;
        extra[i4 + 3] = rng.random();
      }

      // Group C (270..319): Local gold-ember impact bursts at all 3 dummies!
      const dummySparkTargets = [
        { pos: dLeft, t0: T_HIT_LEFT },
        { pos: dRight, t0: T_HIT_RIGHT },
        { pos: dBack, t0: T_HIT_BACK }
      ];
      for (let i = 0; i < 50; i++, ei++) {
        const i3 = ei * 3;
        const i4 = ei * 4;
        const tgt = dummySparkTargets[i % 3];
        const ang = rng.random() * Math.PI * 2;
        const spd = 1.4 + rng.random() * 2.8;

        start[i3 + 0] = tgt.pos.x + (rng.random() - 0.5) * 0.4;
        start[i3 + 1] = 1.55 + rng.random() * 0.9;
        start[i3 + 2] = tgt.pos.z + (rng.random() - 0.5) * 0.4;

        vel[i3 + 0] = Math.cos(ang) * spd;
        vel[i3 + 1] = 1.2 + rng.random() * 2.4;
        vel[i3 + 2] = Math.sin(ang) * spd;

        params[i4 + 0] = tgt.t0 + rng.random() * 0.14;
        params[i4 + 1] = 0.85 + rng.random() * 0.85;
        params[i4 + 2] = 0.08 + rng.random() * 0.09;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 0.0;
        extra[i4 + 1] = -2.2;
        extra[i4 + 2] = 0.85;
        extra[i4 + 3] = rng.random();
      }

      // Group D (320..339): Fast diagonal shooting gold comet streaks
      for (let i = 0; i < 20; i++, ei++) {
        const i3 = ei * 3;
        const i4 = ei * 4;
        const ang = rng.random() * Math.PI * 2;
        const r = 1.1 + rng.random() * 1.9;
        const spd = 6.2 + rng.random() * 5.2;

        start[i3 + 0] = Math.cos(ang) * r;
        start[i3 + 1] = 1.6 + rng.random() * 1.9;
        start[i3 + 2] = Math.sin(ang) * r * 0.7;

        vel[i3 + 0] = Math.cos(ang) * spd;
        vel[i3 + 1] = 3.2 + rng.random() * 4.2;
        vel[i3 + 2] = Math.sin(ang) * spd * 0.5;

        params[i4 + 0] = 2.95 + rng.random() * 1.05;
        params[i4 + 1] = 0.42 + rng.random() * 0.34;
        params[i4 + 2] = 0.095 + rng.random() * 0.065;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = 2.0; // streak mode!
        extra[i4 + 1] = -1.2;
        extra[i4 + 2] = 0.25;
        extra[i4 + 3] = rng.random();
      }

      geo.attributes.aStart.needsUpdate = true;
      geo.attributes.aVel.needsUpdate = true;
      geo.attributes.aParams.needsUpdate = true;
      geo.attributes.aExtra.needsUpdate = true;
    }

    /* ---- 4. 96 Analytic Curling Ink-Smoke Clouds along Dissolving Tentacles ---- */
    {
      const { geo, start, vel, params, extra } = this._smoke;
      for (let i = 0; i < SMOKE_COUNT; i++) {
        const i3 = i * 3;
        const i4 = i * 4;
        const tSpec = TENTACLE_SPECS[i % TENTACLE_COUNT];
        const frac = ((Math.floor(i / TENTACLE_COUNT) + rng.random() * 0.65) / (SMOKE_COUNT / TENTACLE_COUNT));
        const ang = tSpec.ang + (rng.random() - 0.5) * 0.26;
        const r = lerp(2.3, 4.35, frac) + (rng.random() - 0.5) * 0.45;
        const y = lerp(0.65, 2.75, Math.sin(clamp(frac * 0.95, 0, 1) * Math.PI)) + rng.random() * 0.38;

        start[i3 + 0] = Math.cos(ang) * r;
        start[i3 + 1] = y;
        start[i3 + 2] = Math.sin(ang) * r;

        const outSpd = 0.16 + rng.random() * 0.40;
        vel[i3 + 0] = Math.cos(ang) * outSpd + (rng.random() - 0.5) * 0.25;
        vel[i3 + 1] = 0.22 + rng.random() * 0.40;
        vel[i3 + 2] = Math.sin(ang) * outSpd + (rng.random() - 0.5) * 0.25;

        params[i4 + 0] = T_SMOKE_START + rng.random() * 0.72;
        params[i4 + 1] = 2.15 + rng.random() * 1.15;
        params[i4 + 2] = 1.05 + rng.random() * 0.68;
        params[i4 + 3] = rng.random();

        extra[i4 + 0] = (rng.random() < 0.5 ? 1 : -1) * (0.85 + rng.random() * 0.95);
        extra[i4 + 1] = 0.26 + rng.random() * 0.36;
        extra[i4 + 2] = 1.32 + rng.random() * 0.48;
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

    this.lightSeal = this.ctx.lights.acquire();
    this.lightCrown = this.ctx.lights.acquire();

    this._sealShook = false;
    this._leftImpactFx = false;
    this._rightImpactFx = false;
    this._backImpactFx = false;

    this._initTrajectories();
    this._resetVisualState();

    // Schedule deterministic staggered tentacle slams on all 3 training dummies!
    const dummies = this.ctx.dummies;
    if (dummies?.hit) {
      const hitPlan = [
        { name: 'left', time: T_HIT_LEFT, strength: 1.12, twist: 0.42 },
        { name: 'right', time: T_HIT_RIGHT, strength: 1.15, twist: -0.42 },
        { name: 'back', time: T_HIT_BACK, strength: 1.18, twist: 0.28 }
      ];
      for (const h of hitPlan) {
        const dPos = this._getDummyLocalXZ(h.name);
        _hitDir.set(dPos.x, 0, dPos.z);
        if (_hitDir.lengthSq() > 1e-4) _hitDir.normalize();
        else _hitDir.set(0, 0, -1);

        // Primary strong tentacle slam + intense vermilion flash
        dummies.hit(h.name, {
          time: h.time,
          strength: h.strength,
          dir: { x: _hitDir.x, z: _hitDir.z },
          stiffness: 92,
          damping: 0.26,
          twist: h.twist,
          flashColor: '#ff3014',
          flashIntensity: 1.75
        });

        // Secondary shudder as the radial ink-wash shockwave sweeps past
        dummies.hit(h.name, {
          time: h.time + 0.34,
          strength: 0.26,
          dir: { x: _hitDir.x, z: _hitDir.z },
          stiffness: 110,
          damping: 0.32,
          flashColor: '#ff5c28',
          flashIntensity: 0.55
        });
      }
    }
  }

  /**
   * Compute the 7 Catmull-Rom spline control points for tentacle `i` at shot
   * time `t`, blending seamlessly across:
   *   1) Peeling up & rearing high
   *   2) Inward brush-tip hook
   *   3) Dramatic arching slam onto seal / physical dummy smash
   *   4) Recoil brush-slash flare
   *   5) Spiral brushstroke curl-up & dissolution into ink smoke
   */
  _updateTentacles(t, sealGlow, fade) {
    const cfg = this.config;
    const tScale = cfg.tentacleScale;
    const colInk = getColor(cfg.colorInk);
    const colIvory = getColor(cfg.colorIvory);
    const colGold = getColor(cfg.colorGold);
    const colVerm = getColor(cfg.colorVermilion);

    const dLeft = this._getDummyLocalXZ('left');
    const dRight = this._getDummyLocalXZ('right');
    const dBack = this._getDummyLocalXZ('back');

    for (let i = 0; i < TENTACLE_COUNT; i++) {
      const item = this._tentacles[i];
      const sp = item.spec;
      const localT = t - (T_TENTACLE_START + sp.delay);

      if (localT <= 0.0 || t > 4.85) {
        item.mesh.visible = false;
        continue;
      }

      const rx = Math.cos(sp.ang);
      const rz = Math.sin(sp.ang);
      const tx = -rz;
      const tz = rx;
      const zBias = -0.14;

      // Growth / emergence
      const emergeU = Easing.outCubic(saturate(localT / 0.68));
      const growHeight = Easing.outQuad(saturate(localT / 0.96));
      const hookU = smoothstep(1.02, 1.48, t);
      const slamU = Easing.inOutCubic(saturate((t - (sp.hitT - 0.34)) / 0.34));
      const impactBounce = Math.exp(-Math.max(0, t - sp.hitT) * 5.2) * Math.sin(Math.max(0, t - sp.hitT) * 16.0) * (t >= sp.hitT ? 1.0 : 0.0);
      const recoilU = smoothstep(T_RECOIL_START, T_CURL_START, t);
      const curlU = smoothstep(T_CURL_START - 0.08, 3.68, t);
      const dissolveU = smoothstep(3.38, 4.65, t);

      // Living sway modulation
      const sway = Math.sin(t * 2.6 + i * 1.37) * 0.12 * (1.0 - curlU * 0.65);

      /* ---- Pose A: Rearing Crown + Inward Brush-Tip Hook ---- */
      const r0 = sp.rRoot * tScale;
      const rPeak = lerp(r0 + 0.55, sp.rearReach * tScale, growHeight);
      const hPeak = lerp(0.82, sp.rearH * tScale, growHeight);

      const pR = item.pRear;
      for (let k = 0; k < 7; k++) {
        const u = k / 6;
        // Wide sweeping tusk/horn flare outward, curving gracefully upward
        let rad = lerp(r0, rPeak, Math.pow(u, 0.66));
        let y = Math.pow(u, 1.34) * hPeak;
        let lat = sway * u * 1.25;

        // Sharp inward calligraphy brush-tip hook!
        if (hookU > 0.001 && u > 0.44) {
          const hu = smoothstep(0.44, 1.0, u);
          rad -= hu * hu * lerp(1.45, 2.75, u) * hookU * tScale;
          y += Math.sin(hu * Math.PI) * 0.62 * hookU - Math.pow(hu, 2.0) * 1.28 * hookU;
        }
        if (k === 0) y = -0.10;
        pR[k].set(rx * rad + tx * lat, y, rz * rad + tz * lat + zBias);
      }

      /* ---- Pose B: Dramatic Arching Slam (Seal Crown OR Physical Dummy Smash!) ---- */
      const pS = item.pSlam;
      const archH = (sp.archH + impactBounce * 0.16) * tScale;
      const archOut = sp.archOut * tScale;

      if (sp.dummy) {
        // Dedicated Dummy-Slammer: arches HIGH over the arena and WHIP-SLAMS straight through the dummy torso!
        const tgt = sp.dummy === 'left' ? dLeft : sp.dummy === 'right' ? dRight : dBack;
        const tgtDist = Math.hypot(tgt.x, tgt.z);
        const dirX = tgt.x / Math.max(tgtDist, 0.1);
        const dirZ = tgt.z / Math.max(tgtDist, 0.1);
        const sideX = -dirZ;
        const sideZ = dirX;

        // Whip slightly through & around the dummy on slam (y=1.75 chest -> floor beside stand)
        const slamPress = 1.0 - smoothstep(0.0, 0.45, Math.max(0, t - sp.hitT)) * 0.14;
        const recoilLift = recoilU * 1.85;

        pS[0].set(dirX * (r0 * 0.92), -0.10, dirZ * (r0 * 0.92) + zBias * 0.6);
        pS[1].set(dirX * (r0 * 0.96), archH * 0.52, dirZ * (r0 * 0.96) + zBias * 0.4);
        pS[2].set(dirX * (tgtDist * 0.44) + sideX * (0.28 * sp.curlDir), archH * 0.98, dirZ * (tgtDist * 0.44) + sideZ * (0.28 * sp.curlDir));
        pS[3].set(dirX * (tgtDist * 0.72) + sideX * (0.34 * sp.curlDir), archH * 0.86 + recoilLift * 0.4, dirZ * (tgtDist * 0.72) + sideZ * (0.34 * sp.curlDir));
        pS[4].set(tgt.x * 0.93 + sideX * (0.14 * sp.curlDir), 2.38 * slamPress + recoilLift * 0.85, tgt.z * 0.93 + sideZ * (0.14 * sp.curlDir));
        // Point 5 strikes DIRECTLY through dummy chest/shoulder height (y ~ 1.72m)!
        pS[5].set(tgt.x * 1.01, 1.55 * slamPress + recoilLift * 1.15, tgt.z * 1.01);
        pS[6].set(tgt.x * 1.07 - sideX * (0.25 * sp.curlDir), 0.34 + recoilLift * 1.35, tgt.z * 1.07 - sideZ * (0.25 * sp.curlDir));
      } else {
        // Iconic Rounded Oval Calligraphy Arch Loop (zero per-frame allocations!)
        const sealRimR = 1.48 * tScale;
        const recoilOpen = recoilU;
        const tipR = lerp(sealRimR, archOut * 0.74, recoilOpen);
        const tipY = lerp(0.10, archH * 0.80, recoilOpen);
        const cd = sp.curlDir * tScale;

        const setPt = (k, rad, y, latBase) => {
          const u = k / 6;
          const lat = latBase * cd + sway * u * 0.75;
          pS[k].set(rx * rad + tx * lat, y, rz * rad + tz * lat + zBias * (1.0 - u * 0.65));
        };
        setPt(0, r0 * 1.04, -0.08, 0.00);
        setPt(1, lerp(r0, archOut, 0.65), archH * 0.28, 0.34);
        setPt(2, archOut * 1.06, archH * 0.68, 0.50);
        setPt(3, archOut * 0.88, archH * 1.00, 0.28);
        setPt(4, lerp(archOut * 0.76, tipR, 0.42), lerp(archH * 0.86, tipY + 0.9, 0.25), -0.22);
        setPt(5, lerp(archOut * 0.56, tipR, 0.82), lerp(archH * 0.44, tipY + 0.4, 0.35), -0.34);
        setPt(6, tipR, tipY, -0.14);
      }

      /* ---- Pose C: Spiral Calligraphic Brushstroke Curl-Up ---- */
      const pC = item.pCurl;
      const loopCenterR = lerp(3.15, 4.25, (i % 3) * 0.45) * tScale;
      const loopCenterY = lerp(1.75, 3.35, (i === 2 || i === 3 || i === 4 || i === 5) ? 0.85 : 0.28) * tScale;
      const loopRad = lerp(1.05, 1.38, (i % 2) * 0.65) * tScale;
      const spinAdvance = (t - T_CURL_START) * 1.15;

      for (let k = 0; k < 7; k++) {
        const u = k / 6;
        // Curling spiral loop in the tentacle's radial-vertical plane
        const theta = -Math.PI * 0.85 + u * Math.PI * 1.85 + spinAdvance;
        const spiralShrink = lerp(1.12, 0.72, u);
        const rad = loopCenterR + Math.cos(theta) * loopRad * spiralShrink;
        const y = Math.max(0.45, loopCenterY + Math.sin(theta) * loopRad * spiralShrink);
        const lat = Math.sin(theta) * 0.35 * sp.curlDir;
        pC[k].set(rx * rad + tx * lat, y, rz * rad + tz * lat);
      }

      // Blend smoothly Pose A -> Pose B -> Pose C
      const ctrl = item.rig.ctrl;
      for (let k = 0; k < 7; k++) {
        ctrl[k].copy(pR[k]).lerp(pS[k], slamU);
        if (curlU > 0.001) {
          ctrl[k].lerp(pC[k], curlU);
        }
      }

      // Rebuild swept calligraphy tube geometry in place
      const curlThin = lerp(1.0, 0.56, curlU);
      updateInkTubeRig(item.rig, {
        baseRadius: sp.baseR * tScale * curlThin,
        midRadius: sp.midR * tScale * curlThin,
        tipRadius: 0.016 * tScale,
        visibleFrac: clamp(emergeU, 0.05, 1.0),
        flatten: 0.70,
        shotTime: t,
        seed: i * 1.73,
        isWhip: false,
        swell: smoothstep(0.6, 1.8, t) * (1.0 - curlU)
      });

      // Animate signature glowing ivory/white-gold core streak position & intensity
      const u = item.mat.uniforms;
      u.uShotTime.value = t;
      u.uCenter.value.copy(this.centre);
      u.uSwayAmp.value = lerp(0.05, 0.11, smoothstep(0.4, 2.2, t)) * (1.0 - curlU * 0.5);

      // Core streak climbs up during rearing, concentrates strongly on slam bases,
      // blazes cleanly on recoil, then stays bright along curled arcs!
      const rearStreakPos = lerp(0.18, 0.56, smoothstep(0.35, 1.48, t));
      const slamStreakPos = lerp(0.84, 0.54, recoilU);
      u.uStreakCenter.value = lerp(rearStreakPos, slamStreakPos, slamU);
      u.uStreakWidth.value = lerp(0.22, 0.26, smoothstep(0.5, 1.5, t)) + recoilU * 0.08;
      const rearWarmup = smoothstep(0.30, 0.78, t);
      u.uStreakIntensity.value = cfg.coreStreakGlow * lerp(0.65, 1.02, rearWarmup) * (1.0 + recoilU * 0.16);
      // Focused ivory-gold glow at the plunging seal bases on slam (NO screen blowout!)
      u.uBaseCoreGlow.value = smoothstep(1.64, 1.98, t) * (1.0 - smoothstep(3.15, 3.65, t)) * (sp.dummy ? 0.55 : 1.18);
      u.uSealGlow.value = sealGlow;
      u.uGoldFlecks.value = smoothstep(0.95, 1.65, t) * (1.0 - smoothstep(3.2, 4.1, t)) * 0.85;
      u.uDissolve.value = dissolveU;
      u.uOpacity.value = (1.0 - smoothstep(4.42, 4.92, t)) * fade * settings.global.opacity;

      u.uColorInk.value.copy(colInk);
      u.uColorIvory.value.copy(colIvory);
      u.uColorGold.value.copy(colGold);
      u.uColorVermilion.value.copy(colVerm);

      item.mesh.visible = u.uOpacity.value > 0.01;
    }
  }

  _updateCrownsAndWhips(t, sealGlow, fade) {
    const cfg = this.config;
    const colInk = getColor(cfg.colorInk);
    const colVerm = getColor(cfg.colorVermilion);

    /* ---- Central Vermilion-Lit Liquid Ink Splash Crown ---- */
    const cAge = (t - (T_CENTER_SLAM - 0.04)) / 1.18;
    if (cAge > 0.0 && cAge < 1.0 && fade > 0.01) {
      this.centerCrownMesh.visible = true;
      const cu = this.centerCrownMat.uniforms;
      cu.uAge.value = cAge;
      cu.uBaseRadius.value = 1.28;
      cu.uMaxRadius.value = 3.10;
      cu.uHeight.value = 1.95;
      cu.uOpacity.value = Math.sin(clamp(cAge, 0, 1) * Math.PI) * 0.96 * fade;
      cu.uVermilionGlow.value = sealGlow * 0.72;
      cu.uColorInk.value.copy(colInk);
      cu.uColorVermilion.value.copy(colVerm);
    } else {
      this.centerCrownMesh.visible = false;
    }

    /* ---- 3 Local Dummy Impact Ink Splash Crowns ---- */
    const dSpecs = [
      { name: 'left', tHit: T_HIT_LEFT, pos: this._getDummyLocalXZ('left') },
      { name: 'right', tHit: T_HIT_RIGHT, pos: this._getDummyLocalXZ('right') },
      { name: 'back', tHit: T_HIT_BACK, pos: this._getDummyLocalXZ('back') }
    ];
    for (const ds of dSpecs) {
      const crown = this._dummyCrowns[ds.name];
      const age = (t - (ds.tHit - 0.02)) / 0.74;
      if (age > 0.0 && age < 1.0 && fade > 0.01) {
        crown.mesh.visible = true;
        crown.mesh.position.set(ds.pos.x, 0.92, ds.pos.z);
        const cu = crown.mat.uniforms;
        cu.uAge.value = age;
        cu.uBaseRadius.value = 0.26;
        cu.uMaxRadius.value = 1.38;
        cu.uHeight.value = 1.28;
        cu.uOpacity.value = Math.sin(clamp(age, 0, 1) * Math.PI) * 0.95 * fade;
        cu.uVermilionGlow.value = lerp(0.16, 0.06, age);
        cu.uColorInk.value.copy(colInk);
        cu.uColorVermilion.value.copy(colVerm);
      } else {
        crown.mesh.visible = false;
      }
    }

    /* ---- 12 Sculpted 3D Whipping Ink Splash Tendrils ---- */
    const wu = this.whipMat.uniforms;
    wu.uShotTime.value = t;
    wu.uCenter.value.copy(this.centre);
    wu.uSealGlow.value = sealGlow * 0.9;
    wu.uStreakIntensity.value = 0.28;
    wu.uBaseCoreGlow.value = 0.0;
    wu.uDissolve.value = 0.0;
    wu.uOpacity.value = 0.92 * fade * settings.global.opacity;
    wu.uColorInk.value.copy(colInk);
    wu.uColorIvory.value.copy(getColor(cfg.colorIvory));
    wu.uColorGold.value.copy(getColor(cfg.colorGold));
    wu.uColorVermilion.value.copy(colVerm);

    for (let i = 0; i < WHIP_COUNT; i++) {
      const w = this._whips[i];
      if (t < w.tStart || t > w.tEnd || fade <= 0.01) {
        w.mesh.visible = false;
        continue;
      }
      w.mesh.visible = true;
      const span = Math.max(0.1, w.tEnd - w.tStart);
      const u = clamp((t - w.tStart) / span, 0, 1);
      const grow = Easing.outCubic(saturate((t - w.tStart) / Math.max(0.1, w.tPeak - w.tStart)));
      const fall = smoothstep(0.55, 1.0, u);

      const ca = Math.cos(w.ang);
      const sa = Math.sin(w.ang);
      const ta = -sa;
      const tb = ca;

      const rEnd = lerp(w.baseR, w.reachR, grow);
      const hPeak = w.peakH * Math.sin(clamp(grow * 0.92, 0, 1) * Math.PI * 0.5) * (1.0 - fall * 0.72);
      const c = w.rig.ctrl;
      c[0].set(w.cx + ca * w.baseR, 0.04, w.cz + sa * w.baseR);
      c[1].set(w.cx + ca * lerp(w.baseR, rEnd, 0.36) + ta * w.curl * 0.4, hPeak * 0.56, w.cz + sa * lerp(w.baseR, rEnd, 0.36) + tb * w.curl * 0.4);
      c[2].set(w.cx + ca * lerp(w.baseR, rEnd, 0.72) + ta * w.curl, hPeak, w.cz + sa * lerp(w.baseR, rEnd, 0.72) + tb * w.curl);
      c[3].set(w.cx + ca * rEnd + ta * w.curl * 1.35, Math.max(0.06, hPeak * (1.0 - fall * 0.82) * 0.72), w.cz + sa * rEnd + tb * w.curl * 1.35);

      updateInkTubeRig(w.rig, {
        baseRadius: w.thick * (1.0 - fall * 0.55),
        midRadius: w.thick * 0.45 * (1.0 - fall * 0.55),
        tipRadius: 0.008,
        visibleFrac: clamp(grow * 1.15, 0.08, 1.0),
        shotTime: t,
        seed: i * 2.13,
        isWhip: true
      });
    }
  }

  _updateDroplets(t, sealGlow, fade) {
    let anyVisible = false;
    for (let i = 0; i < DROPLET_COUNT; i++) {
      const d = this._drops[i];
      const age = t - d.t0;
      if (age < 0 || age > d.life || fade <= 0.01) {
        this.dropMesh.setMatrixAt(i, _zeroMat);
        continue;
      }

      const lifeU = age / d.life;
      const px = d.sx + d.vx * age;
      const py = d.sy + d.vy * age - 0.5 * d.gravity * age * age;
      const pz = d.sz + d.vz * age;

      if (py < 0.02) {
        this.dropMesh.setMatrixAt(i, _zeroMat);
        continue;
      }

      anyVisible = true;
      const vx = d.vx;
      const vy = d.vy - d.gravity * age;
      const vz = d.vz;
      _vel.set(vx, vy, vz);
      const spd = _vel.length();
      if (spd > 0.05) {
        _dir.copy(_vel).divideScalar(spd);
        _quat.setFromUnitVectors(_up, _dir);
      } else {
        _quat.identity();
      }

      const env = smoothstep(0.0, 0.08, lifeU) * (1.0 - smoothstep(0.75, 1.0, lifeU));
      const r = d.radius * env * fade;
      const stretchY = 1.0 + clamp(spd * 0.14, 0.0, d.stretch - 1.0);
      const squashXZ = 1.0 / Math.sqrt(stretchY);

      _pos.set(px, py, pz);
      _scale.set(r * squashXZ, r * stretchY, r * squashXZ);
      _mat4.compose(_pos, _quat, _scale);
      this.dropMesh.setMatrixAt(i, _mat4);
    }

    this.dropMesh.visible = anyVisible;
    if (anyVisible) {
      this.dropMesh.instanceMatrix.needsUpdate = true;
      const du = this.dropMat.uniforms;
      du.uSealGlow.value = sealGlow;
      du.uOpacity.value = fade * settings.global.opacity;
      du.uCenter.value.copy(this.centre);
      du.uColorInk.value.copy(getColor(this.config.colorInk));
      du.uColorVermilion.value.copy(getColor(this.config.colorVermilion));
    }
  }

  _updateDummies(t, sealGlow) {
    const dummies = this.ctx.dummies;
    if (!dummies?.setStatus || !dummies?.setRim) return;

    const coatDrain = 1.0 - smoothstep(T_LINGER_FADE + 0.15, this.duration - 0.08, t);
    const hitList = [
      { name: 'left', tHit: T_HIT_LEFT },
      { name: 'right', tHit: T_HIT_RIGHT },
      { name: 'back', tHit: T_HIT_BACK }
    ];

    for (const h of hitList) {
      const hitAge = t - h.tHit;
      const coatIn = smoothstep(h.tHit - 0.02, h.tHit + 0.16, t);
      const coatAmt = coatIn * coatDrain * 0.96;

      // Glossy jet-black sumi-e ink coat with heavy downward drips!
      dummies.setStatus(h.name, 'coat', coatAmt, {
        color: '#0a0a0e',
        metalness: 0.18,
        roughness: 0.12,
        drip: 0.96,
        dripSpeed: 0.48
      });

      // Subtle ink darkening tint alongside the coat
      dummies.setTint?.(h.name, '#0a0a0e', coatAmt * 0.45);

      // Vibrant vermilion flash on hit -> warm vermilion floor-seal bounce -> smooth return to cyan rim
      const vermFlash = hitAge >= 0 ? Math.exp(-hitAge * 5.8) : 0.0;
      const rimBlend = clamp(Math.max(vermFlash, sealGlow * 0.72 * coatIn), 0, 1);
      _dummyRimCol.copy(_defaultRim).lerp(_vermilionCol, rimBlend);
      const rimInt = lerp(2.15, 2.75, sealGlow * 0.65 * coatIn) + vermFlash * 1.45;
      dummies.setRim(h.name, _dummyRimCol, rimInt);
    }
  }

  onUpdate(t, dt) {
    const cfg = this.config;
    const expScale = settings.global.explosionIntensity;
    const fade = 1.0 - smoothstep(T_LINGER_FADE, this.duration, t);

    /* ---- One-shot impact triggers (shake, subtle capped flash, local dummy shockwave decals) ---- */
    if (t >= T_SEAL_STAMP && !this._sealShook) {
      this._sealShook = true;
      this.ctx.shake?.add(0.068 * expScale, 4.2, 24);
      this.ctx.flash?.trigger(getColor(cfg.colorVermilion), 0.015 * expScale, 0.24);
    }

    const spawnDummyImpactFx = (name) => {
      const dPos = this._getDummyLocalXZ(name);
      _decalPos.set(this.centre.x + dPos.x, 0, this.centre.z + dPos.z);
      this.ctx.decals?.spawn(DecalType.SHOCKWAVE, _decalPos, {
        radius: 1.85,
        life: 0.72,
        colorA: _vermilionCol,
        colorB: _vermilionHot,
        intensity: 0.52,
        width: 0.09,
        growth: 0.32,
        height: 0.026
      });
      this.ctx.shake?.add(0.055 * expScale, 4.8, 26);
    };

    if (t >= T_HIT_LEFT && !this._leftImpactFx) {
      this._leftImpactFx = true;
      spawnDummyImpactFx('left');
    }
    if (t >= T_HIT_RIGHT && !this._rightImpactFx) {
      this._rightImpactFx = true;
      spawnDummyImpactFx('right');
    }
    if (t >= T_HIT_BACK && !this._backImpactFx) {
      this._backImpactFx = true;
      spawnDummyImpactFx('back');
    }

    /* ---- 1. Floor Calligraphy Brush Strokes ---- */
    const brushFadeIn = smoothstep(T_STROKE_START, T_STROKE_START + 0.08, t);
    const brushFadeOut = 1.0 - smoothstep(1.58, 2.35, t);
    const brushVis = brushFadeIn * brushFadeOut;
    if (brushVis > 0.005) {
      this.brushMesh.visible = true;
      const bu = this.brushMat.uniforms;
      bu.uShotTime.value = t;
      bu.uPaintMain.value = Easing.outQuad(saturate((t - T_STROKE_START) / 0.34));
      bu.uPaintHook.value = Easing.outCubic(saturate((t - 0.30) / 0.28));
      bu.uPaintRing.value = Easing.outQuad(saturate((t - 0.20) / 0.45));
      bu.uFade.value = brushVis * settings.global.opacity;
      bu.uGoldShimmer.value = (1.0 - smoothstep(0.65, 1.45, t) * 0.72) * cfg.goldEmberGlow;
      bu.uColorInk.value.copy(getColor(cfg.colorInk));
      bu.uColorGold.value.copy(getColor(cfg.colorGold));
      bu.uColorIvory.value.copy(getColor(cfg.colorIvory));
    } else {
      this.brushMesh.visible = false;
    }

    /* ---- 2. Glowing Vermilion Seal-Stamp Sigil ---- */
    const sealAge = t - T_SEAL_STAMP;
    const sealIn = Easing.outExpo(saturate(sealAge / 0.16));
    const sealFade = 1.0 - smoothstep(T_LINGER_FADE, this.duration - 0.06, t);
    const sealGlow = sealAge >= 0 ? sealIn * sealFade : 0.0;

    if (sealGlow > 0.004) {
      this.sealMesh.visible = true;
      // Snappy elastic press-in scale punch when stamp slams down!
      const stampPunch = Math.exp(-Math.max(0, sealAge) * 7.5);
      const stampScale = 1.0 + stampPunch * 0.14;
      this.sealMesh.scale.set(stampScale, 1.0, stampScale);

      const su = this.sealMat.uniforms;
      su.uShotTime.value = t;
      su.uSealSize.value = cfg.sealSize;
      su.uIntensity.value = sealGlow * cfg.sealIntensity * settings.global.opacity;
      su.uStampPunch.value = stampPunch;
      su.uHaloIntensity.value = lerp(0.85, 1.25, smoothstep(1.60, 2.25, t)) * (1.0 - smoothstep(3.9, 5.2, t) * 0.35);
      su.uColorVermilion.value.copy(getColor(cfg.colorVermilion));
      su.uColorCore.value.copy(getColor(cfg.colorVermilionCore));
    } else {
      this.sealMesh.visible = false;
    }

    /* ---- 3. Radial Pale Ivory-Silver Sumi-e Brush-Wash Shockwave ---- */
    const washAge = t - T_WASH_START;
    const washIn = smoothstep(0.0, 0.24, washAge);
    const washOut = 1.0 - smoothstep(1.35, 2.25, washAge);
    const washEnv = washAge >= 0 ? washIn * washOut : 0.0;
    if (washEnv > 0.005) {
      this.washMesh.visible = true;
      const wu = this.washMat.uniforms;
      wu.uShotTime.value = t;
      wu.uExpand.value = Easing.outCubic(saturate(washAge / 0.72));
      wu.uOpacity.value = washEnv * cfg.washIntensity * settings.global.opacity;
      wu.uSealGlow.value = sealGlow;
      wu.uColorWash.value.copy(getColor(cfg.colorWash));
      wu.uColorVermilion.value.copy(getColor(cfg.colorVermilion));
    } else {
      this.washMesh.visible = false;
    }

    /* ---- 4. Jet-Black Glossy Ink Splatter Decals & Puddles ---- */
    const splatAge = t - (T_CENTER_SLAM + 0.04);
    const splatSpread = Easing.outCubic(saturate(splatAge / 0.75));
    const splatFade = 1.0 - smoothstep(T_LINGER_FADE + 0.25, this.duration, t);
    if (splatAge >= 0 && splatFade > 0.005) {
      this.splatterMesh.visible = true;
      const spU = this.splatterMat.uniforms;
      spU.uShotTime.value = t;
      spU.uSpread.value = splatSpread;
      spU.uSplatterRadius.value = cfg.splatterRadius;
      spU.uFade.value = smoothstep(0.0, 0.22, splatAge) * splatFade * settings.global.opacity;
      spU.uSealGlow.value = sealGlow;
      spU.uDummySplash.value.set(
        Easing.outCubic(saturate((t - T_HIT_LEFT) / 0.32)),
        Easing.outCubic(saturate((t - T_HIT_RIGHT) / 0.32)),
        Easing.outCubic(saturate((t - T_HIT_BACK) / 0.32))
      );
      spU.uColorInk.value.copy(getColor(cfg.colorInk));
      spU.uColorVermilion.value.copy(getColor(cfg.colorVermilion));
    } else {
      this.splatterMesh.visible = false;
    }

    /* ---- 5. Eight Animated Ink Kraken Tentacles ---- */
    this._updateTentacles(t, sealGlow, fade);

    /* ---- 6. 3D Ink Splatter Crowns & Whipping Splash Tendrils ---- */
    this._updateCrownsAndWhips(t, sealGlow, fade);

    /* ---- 7. Instanced Flying Glossy Ink Droplets ---- */
    this._updateDroplets(t, sealGlow, fade);

    /* ---- 8. Analytic Gold Ember Sparks, Leaf Flakes & Streaks ---- */
    if (t >= 1.48 && fade > 0.005) {
      this.emberMesh.visible = true;
      const eu = this.emberMat.uniforms;
      eu.uShotTime.value = t;
      eu.uSizeScale.value = settings.global.particleSize;
      eu.uIntensity.value = cfg.goldEmberGlow * fade;
      eu.uColorGold.value.copy(getColor(cfg.colorGold));
      eu.uColorIvory.value.copy(getColor(cfg.colorIvory));
    } else {
      this.emberMesh.visible = false;
    }

    /* ---- 9. Analytic Curling Ink-Smoke Clouds ---- */
    if (t >= T_SMOKE_START && fade > 0.005) {
      this.smokeMesh.visible = true;
      const smu = this.smokeMat.uniforms;
      smu.uShotTime.value = t;
      smu.uOpacity.value = cfg.smokeOpacity * fade * settings.global.opacity;
      smu.uSealGlow.value = sealGlow;
      smu.uCenter.value.copy(this.centre);
      smu.uColorVermilion.value.copy(getColor(cfg.colorVermilion));
    } else {
      this.smokeMesh.visible = false;
    }

    /* ---- 10. Training Dummy Ink Coating & Vermilion Rim ---- */
    this._updateDummies(t, sealGlow);

    /* ---- 11. Inlaid Rune Circle Glow ---- */
    if (this.ctx.runes) {
      if (sealGlow > 0.01) {
        const runeRed = sealGlow * lerp(0.55, 0.88, Math.sin(saturate((t - T_SEAL_STAMP) / 2.2) * Math.PI));
        this.ctx.runes.setGlow(cfg.colorVermilion, runeRed);
      } else {
        const warmPre = smoothstep(0.10, 0.55, t) * (1.0 - smoothstep(1.15, 1.58, t)) * 0.28;
        this.ctx.runes.setGlow(cfg.colorGold, warmPre);
      }
    }

    /* ---- 12. Pooled Dynamic Lights (Vermilion Seal Light + Warm Ivory Kraken Bounce) ---- */
    if (this.lightSeal) {
      const punch = sealAge >= 0 ? Math.exp(-sealAge * 5.0) * 1.2 : 0.0;
      const sealLightInt = (sealGlow * 2.2 + punch) * cfg.lightIntensity;
      _lightPosA.set(this.centre.x, 0.72, this.centre.z + 0.18);
      _lightColA.copy(getColor(cfg.colorVermilion));
      this.ctx.lights.set(this.lightSeal, _lightPosA, _lightColA, sealLightInt, 10.5, dt);
    }
    if (this.lightCrown) {
      const crownEnv = smoothstep(0.35, 1.05, t) * (1.0 - smoothstep(3.55, 4.45, t));
      const crownLightInt = crownEnv * 0.85 * cfg.lightIntensity;
      _lightPosB.set(this.centre.x, 3.15, this.centre.z);
      _lightColB.copy(getColor(cfg.colorIvory)).lerp(getColor(cfg.colorGold), 0.35);
      this.ctx.lights.set(this.lightCrown, _lightPosB, _lightColB, crownLightInt, 11.0, dt);
    }
  }

  onDestroy() {
    this.ctx.dummies?.resetAll?.();
    this.ctx.runes?.reset?.();
    if (this.lightSeal) {
      this.ctx.lights.release(this.lightSeal);
      this.lightSeal = null;
    }
    if (this.lightCrown) {
      this.ctx.lights.release(this.lightCrown);
      this.lightCrown = null;
    }
    this._resetVisualState();
  }

  dispose() {
    this.brushGeo.dispose();
    this.brushMat.dispose();
    this.washGeo.dispose();
    this.washMat.dispose();
    this.splatterGeo.dispose();
    this.splatterMat.dispose();
    this.sealGeo.dispose();
    this.sealMat.dispose();
    this.sealTexture.dispose();
    for (const t of this._tentacles) {
      t.rig.geo.dispose();
      t.mat.dispose();
    }
    this.crownGeo.dispose();
    this.centerCrownMat.dispose();
    for (const c of Object.values(this._dummyCrowns)) {
      c.mat.dispose();
    }
    for (const w of this._whips) {
      w.rig.geo.dispose();
    }
    this.whipMat.dispose();
    this.dropGeo.dispose();
    this.dropMat.dispose();
    this._embers.geo.dispose();
    this.emberMat.dispose();
    this._smoke.geo.dispose();
    this.smokeMat.dispose();
    super.dispose();
  }
}
