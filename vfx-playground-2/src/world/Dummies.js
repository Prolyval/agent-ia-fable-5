/**
 * @fileoverview Shared training-dummy system (`ctx.dummies`).
 *
 * Three equal-size procedural training mannequins (`'back'`, `'left'`, `'right'`)
 * stand 120 deg apart on the outer rune circle rim (`R = 4.95 m`, scale `1.65`).
 * Every shot treats them as enemies and drives physical knockback, hit flashes
 * and combinable shader damage statuses through this module.
 *
 * Legacy `'centre'` / `'center'` names alias to `'back'`. Every mutator also
 * accepts `'all'` to target all three dummies at once (for `hit('all', ...)`,
 * omitted `dir` resolves radially away from world origin per dummy).
 *
 * Hierarchy per dummy:
 *   root (planted on floor at spec x/y/z, rotY, scale 1.65)
 *   ├── baseMesh (stays fixed on the floor)
 *   └── pivot (at y = 0.095, top of base socket — tilts, twists, squashes)
 *       └── rig (offset y = -0.095 so all meshes share dummy-local Y in [0..1.764])
 *           ├── poleMesh, bodyMesh, waistMesh, leftArm, rightArm
 *
 * Determinism:
 *   No `Math.random()` is used anywhere. Hits are stored as timestamped events
 *   and evaluated analytically from `(now - hit.time)` summed across events, so
 *   deterministic `?shot=<id>&t=<s>` seeking produces identical frames.
 *   `AbilityManager` drives `dummies.update(focus.t)` every simulation step and
 *   resets dummies on cast start, shot end, and clear; calling `update(now)`
 *   directly from a shot is optional and idempotent.
 *
 * Public API:
 *   - `names` — `['back', 'left', 'right']`
 *   - `get(name)` — root `THREE.Group` (planted on floor)
 *   - `getWorldPosition(name, out?, localY?)` — world point on body (default `localY = 1.1`)
 *   - `setVisible(nameOrVisible, visible?)` — toggle one dummy or all dummies
 *   - `setTint(name, colorHex, amount = 1)` — tint surface toward `colorHex` (`0..1`)
 *   - `setRim(name, colorHex, intensity = 2.15)` — override Fresnel rim colour & intensity
 *   - `hit(name, opts?)` — record an analytical damped-spring hit + brief emissive flash:
 *       `opts = { strength, dir, time, stiffness, damping, twist, flashColor, flashIntensity }`
 *   - `clearHits(name?)` — clear stored hit events for one or all dummies
 *   - `setFreeze(name, amount, freezeTime?)` — `0..1` stiffening; `>= 0.999` time-stops pose
 *   - `setSag(name, amount)` — `0..1` forward droop/slump (poisoned / drained)
 *   - `setStatus(name, key, amount, opts?)` — combinable shader overlays (`amount` 0..1):
 *       `'frost' | 'burn' | 'coat' | 'veins' | 'electric' | 'holo' | 'drain' | 'crack'`
 *   - `update(now)` — analytically evaluate physics, hit flash, electric tremor & shader time
 *   - `resetAll()` — restore default transforms, visibility, rim, and clear hits/statuses
 *   - `dispose()` — free shared geometries and per-dummy materials
 */

import {
  Group,
  Mesh,
  LatheGeometry,
  CylinderGeometry,
  CircleGeometry,
  MeshStandardMaterial,
  Vector2,
  Vector3,
  Quaternion,
  Color
} from 'three';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import {
  Fn,
  If,
  uniform,
  varying,
  positionLocal,
  positionWorld,
  normalWorldGeometry,
  normalView,
  positionViewDirection,
  cameraPosition,
  materialColor,
  materialRoughness,
  materialMetalness,
  float,
  vec2,
  vec3,
  vec4,
  abs,
  clamp,
  dot,
  floor,
  fract,
  inversesqrt,
  max,
  min,
  mix,
  pow,
  reflect,
  select,
  sin,
  smoothstep as tslSmoothstep,
  step
} from 'three/tsl';
import { LAYER } from '../core/Layers.js';

const DEFAULT_RIM_HEX = '#3fd8ff';
const DEFAULT_RIM_INTENSITY = 2.15;
const DEFAULT_RIM_POWER = 2.6;

/** Placement radius on the outer rune circle rim (RuneCircle OUTER_RADIUS = 5.0). */
const RING_RADIUS = 4.95;
/** Uniform scale shared by all three arena dummies. */
const DUMMY_SCALE = 1.65;
/** Pivot height at the top socket of the weighted stand base (dummy-local metres). */
const PIVOT_Y = 0.095;
/** Dummy body height from floor to crown (dummy-local metres). */
const BODY_TOP_Y = 1.764;

const SIN_120 = Math.sqrt(3) * 0.5;
const COS_120_MAG = 0.5;
const SIDE_ROT_Y = 0.55;

/** Tilt bounds: linear up to KNEE_TILT, soft-capped asymptotically at MAX_TILT (~25 deg). */
const BASE_HIT_ANGLE = (22 * Math.PI) / 180;
const KNEE_TILT = (19 * Math.PI) / 180;
const MAX_TILT = (25 * Math.PI) / 180;
const MAX_SAG_ANGLE = (14.5 * Math.PI) / 180;
const MAX_HIT_EVENTS = 32;

const STATUS_KEYS = ['frost', 'burn', 'coat', 'veins', 'electric', 'holo', 'drain', 'crack'];

/**
 * 120 degrees apart on the rune circle rim, leaving the origin open for spells.
 */
const DUMMY_SPECS = [
  { name: 'back', index: 0, x: 0, y: 0, z: -RING_RADIUS, rotY: 0, s: DUMMY_SCALE },
  {
    name: 'left',
    index: 1,
    x: -RING_RADIUS * SIN_120,
    y: 0,
    z: RING_RADIUS * COS_120_MAG,
    rotY: SIDE_ROT_Y,
    s: DUMMY_SCALE
  },
  {
    name: 'right',
    index: 2,
    x: RING_RADIUS * SIN_120,
    y: 0,
    z: RING_RADIUS * COS_120_MAG,
    rotY: -SIDE_ROT_Y,
    s: DUMMY_SCALE
  }
];

/* Reusable scratch math objects (zero per-frame heap allocations) */
const _tiltAxis = new Vector3();
const _upAxis = new Vector3(0, 1, 0);
const _tiltQuat = new Quaternion();
const _twistQuat = new Quaternion();
const _flashAccum = new Color();
const _tmpColor = new Color();

function clamp01(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return n <= 0 ? 0 : n >= 1 ? 1 : n;
}

function clampRange(v, lo, hi, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return n < lo ? lo : n > hi ? hi : n;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function setColorUniform(target, value) {
  if (value === null || value === undefined) return;
  if (value.isColor) target.copy(value);
  else target.set(value);
}

/** Soft-cap total tilt angle so it reads linearly up to 19 deg and never exceeds 25 deg. */
function softCapTilt(angle) {
  if (angle <= KNEE_TILT) return angle;
  const room = MAX_TILT - KNEE_TILT;
  return KNEE_TILT + room * Math.tanh((angle - KNEE_TILT) / room);
}

/**
 * Analytical peak-normalized impulse response of a damped spring oscillator.
 *
 * Returns 0 for `tau <= 0` or settled tail (`tau > 12`), and peaks at exact `+1.0`
 * regardless of stiffness `k` or damping ratio `zeta` across underdamped,
 * critically damped, and overdamped regimes.
 */
function evalSpringImpulse(tau, stiffness, damping) {
  if (tau <= 0 || tau > 12.0) return 0;
  const omega0 = Math.sqrt(Math.max(1.0, stiffness));
  const zeta = Math.max(0.02, damping);

  if (zeta < 0.999) {
    const rt = Math.sqrt(1.0 - zeta * zeta);
    const wd = omega0 * rt;
    const decayArg = -zeta * omega0 * tau;
    if (decayArg < -40) return 0;
    const raw = Math.exp(decayArg) * Math.sin(wd * tau);
    const phi = Math.atan2(rt, zeta);
    const peak = Math.exp((-zeta * phi) / rt) * rt;
    return raw / Math.max(peak, 1e-4);
  }

  if (zeta <= 1.001) {
    const u = omega0 * tau;
    if (u > 40) return 0;
    return Math.E * u * Math.exp(-u);
  }

  const s = Math.sqrt(zeta * zeta - 1.0);
  const r1 = omega0 * (zeta - s);
  const r2 = omega0 * (zeta + s);
  if (r1 * tau > 40) return 0;
  const raw = Math.exp(-r1 * tau) - Math.exp(-Math.min(40, r2 * tau));
  const tp = Math.log(r2 / Math.max(r1, 1e-5)) / Math.max(r2 - r1, 1e-5);
  const peak = Math.exp(-r1 * tp) - Math.exp(-r2 * tp);
  return raw / Math.max(peak, 1e-4);
}

/** Heavy round beveled pedestal base (y = 0 .. 0.098 m). */
function buildBaseGeometry() {
  const pts = [
    new Vector2(0.001, 0.0),
    new Vector2(0.42, 0.0),
    new Vector2(0.42, 0.036),
    new Vector2(0.39, 0.062),
    new Vector2(0.13, 0.072),
    new Vector2(0.062, 0.092),
    new Vector2(0.032, 0.098),
    new Vector2(0.001, 0.098)
  ];
  const geo = new LatheGeometry(pts, 32);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Sculpted dressmaker mannequin torso + neck + featureless oval head (~1.76 m tall).
 *
 * Built as a LatheGeometry first, then smoothly vertex-deformed to an elliptical
 * shoulder/chest/hip cross-section (wider across X than Z) with subtle chest
 * convexity, indented waist groove, and anatomically proportioned oval head.
 */
function buildBodyGeometry() {
  // Profile (radius, y) from rounded pelvis bottom (0.56) to crown of head (1.76)
  const pts = [
    new Vector2(0.001, 0.555),
    new Vector2(0.125, 0.562),
    new Vector2(0.195, 0.592), // lower hip base
    new Vector2(0.214, 0.665), // rounded pelvis / hips
    new Vector2(0.210, 0.745),
    new Vector2(0.186, 0.818),
    new Vector2(0.152, 0.868), // indented waist bottom
    new Vector2(0.145, 0.892), // waist seam center
    new Vector2(0.156, 0.922), // waist top
    new Vector2(0.195, 0.985), // lower ribcage
    new Vector2(0.242, 1.080), // mid chest
    new Vector2(0.265, 1.175), // upper chest
    new Vector2(0.274, 1.245), // broad rounded shoulders
    new Vector2(0.248, 1.300), // shoulder curve
    new Vector2(0.182, 1.338), // collarbone slope
    new Vector2(0.088, 1.366), // neck base
    new Vector2(0.072, 1.404), // neck mid
    new Vector2(0.070, 1.448), // neck top
    new Vector2(0.088, 1.480), // jaw / chin base
    new Vector2(0.114, 1.530), // lower face
    new Vector2(0.128, 1.602), // temples
    new Vector2(0.124, 1.668), // upper cranium
    new Vector2(0.095, 1.724), // crown curve
    new Vector2(0.044, 1.754),
    new Vector2(0.001, 1.764)
  ];

  const geo = new LatheGeometry(pts, 36);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const isTorso = 1.0 - smoothstep(1.31, 1.39, y);
    const isHead = smoothstep(1.44, 1.50, y);

    const zScale = 0.92 * (1.0 - isTorso) * (1.0 - isHead) + 0.65 * isTorso + 1.12 * isHead;
    const shoulderBoost = smoothstep(0.96, 1.24, y) * (1.0 - smoothstep(1.26, 1.35, y));
    x *= 1.0 + shoulderBoost * 0.08;
    z *= zScale;

    const chestBand = smoothstep(0.93, 1.14, y) * (1.0 - smoothstep(1.20, 1.34, y));
    if (z > 0) {
      z += chestBand * 0.032 * (z / (Math.hypot(x, z) + 1e-4));
    } else {
      z -= chestBand * 0.012 * (-z / (Math.hypot(x, z) + 1e-4));
    }

    const chinBand = smoothstep(1.46, 1.52, y) * (1.0 - smoothstep(1.55, 1.65, y));
    if (z > 0) {
      z += chinBand * 0.016;
    }

    pos.setXYZ(i, x, y, z);
  }

  geo.computeVertexNormals();
  return geo;
}

/** Slim dark waist belt band wrapping the indented dressmaker waist. */
function buildWaistBandGeometry() {
  const pts = [
    new Vector2(0.150, 0.862),
    new Vector2(0.158, 0.868),
    new Vector2(0.154, 0.892),
    new Vector2(0.160, 0.916),
    new Vector2(0.153, 0.922)
  ];
  const geo = new LatheGeometry(pts, 32);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    pos.setZ(i, pos.getZ(i) * 0.68);
  }
  geo.computeVertexNormals();
  return geo;
}

/* -------------------------------------------------------------------------- */
/* Shared TSL helpers & status overlay node material (NaN-safe & cheap)       */
/* -------------------------------------------------------------------------- */

const dSafeNorm3 = Fn(([v, fallback]) => {
  const l2 = dot(v, v);
  return select(l2.greaterThan(1e-10), v.mul(inversesqrt(max(l2, 1e-10))), fallback);
});

const dSafePow = Fn(([x, p]) => {
  return select(x.greaterThan(1e-5), pow(max(x, 1e-5), p), float(0.0));
});

const dSoftCapHDR = Fn(([col_in, knee, slope]) => {
  const col = col_in.toVar();
  const peak = max(col.r, max(col.g, col.b)).toVar();
  If(peak.greaterThan(knee), () => {
    const excess = peak.sub(knee);
    const capped = knee.add(excess.div(float(1.0).add(excess.mul(slope))));
    col.mulAssign(capped.div(max(peak, 1e-5)));
  });
  return max(col, vec3(0.0));
});

const dHash13 = Fn(([p3_in]) => {
  const p3 = fract(p3_in.mul(0.1031)).toVar();
  p3.addAssign(dot(p3, p3.zyx.add(31.32)));
  return fract(p3.x.add(p3.y).mul(p3.z));
});

const dNoise3 = Fn(([p]) => {
  const i = floor(p);
  const f = fract(p);
  const u = f.mul(f).mul(vec3(3.0).sub(f.mul(2.0)));
  const n000 = dHash13(i.add(vec3(0.0, 0.0, 0.0)));
  const n100 = dHash13(i.add(vec3(1.0, 0.0, 0.0)));
  const n010 = dHash13(i.add(vec3(0.0, 1.0, 0.0)));
  const n110 = dHash13(i.add(vec3(1.0, 1.0, 0.0)));
  const n001 = dHash13(i.add(vec3(0.0, 0.0, 1.0)));
  const n101 = dHash13(i.add(vec3(1.0, 0.0, 1.0)));
  const n011 = dHash13(i.add(vec3(0.0, 1.0, 1.0)));
  const n111 = dHash13(i.add(vec3(1.0, 1.0, 1.0)));
  const nx00 = mix(n000, n100, u.x);
  const nx10 = mix(n010, n110, u.x);
  const nx01 = mix(n001, n101, u.x);
  const nx11 = mix(n011, n111, u.x);
  return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
});

const dFbm2 = Fn(([p]) => {
  return dNoise3(p).mul(0.667).add(dNoise3(p.mul(2.07).add(vec3(13.1, 7.4, 5.9))).mul(0.333));
});

/** Create a matte charcoal MeshStandardNodeMaterial with Fresnel rim, spell tint, hit flash & all 8 status overlays. */
function createDummyMaterial(environment, { baseColor, roughness, metalness, rimScale = 1.0, seed = 0 }) {
  const u = {
    uDummyTime: uniform(0),
    uDummySeed: uniform(seed),

    uRimColor: uniform(new Color(DEFAULT_RIM_HEX)),
    uRimIntensity: uniform(DEFAULT_RIM_INTENSITY * rimScale),
    uRimPower: uniform(DEFAULT_RIM_POWER),
    uTintColor: uniform(new Color('#ffffff')),
    uTintAmount: uniform(0),
    uExtraEmissiveColor: uniform(new Color('#ffffff')),
    uExtraEmissive: uniform(0),

    uHitFlashColor: uniform(new Color('#ffffff')),
    uHitFlash: uniform(0),

    uFrost: uniform(0),
    uFrostColor: uniform(new Color('#a8e8ff')),

    uBurn: uniform(0),
    uBurnGlow: uniform(0),
    uBurnColor: uniform(new Color('#ff5a12')),
    uBurnOrigin: uniform(new Vector3(0, 0, 0)),

    uCoat: uniform(0),
    uCoatColor: uniform(new Color('#9c7e58')),
    uCoatMetalness: uniform(0),
    uCoatRoughness: uniform(0.92),
    uCoatDrip: uniform(0.85),
    uCoatDripSpeed: uniform(0.35),

    uVeins: uniform(0),
    uVeinColor: uniform(new Color('#58ff9a')),
    uVeinGlow: uniform(1.0),

    uElectric: uniform(0),
    uElectricColor: uniform(new Color('#58c8ff')),

    uHolo: uniform(0),
    uHoloColor: uniform(new Color('#38f0e0')),

    uDrain: uniform(0),
    uDrainColor: uniform(new Color('#a8c8cc')),

    uCrack: uniform(0),
    uCrackColor: uniform(new Color('#e8f8ff')),
    uCrackGlow: uniform(1.0),
    uCrackScale: uniform(5.4)
  };

  const vDummyLocalPos = varying(positionLocal, 'vDummyLocalPos');
  const dHNorm = clamp(vDummyLocalPos.y.div(1.764), 0.0, 1.0);
  const dStatusBody = mix(0.15, 1.0, tslSmoothstep(0.16, 0.32, dHNorm));
  const dLP = vDummyLocalPos.add(vec3(u.uDummySeed.mul(3.17), 0.0, u.uDummySeed.mul(1.93)));
  // Use `normalWorldGeometry` (pure vertex varying) in colorNode status blocks so
  // Three's NodeBuilder never hoists `normalView` setup inside a conditional `If`!
  const dNWorld = dSafeNorm3(normalWorldGeometry, vec3(0.0, 1.0, 0.0));

  /* ---- Per-status shared field evaluators (computed once, reused across PBR channels) ---- */
  // Frost: vec4(mask, rime, noise, fine)
  const frostData = Fn(() => {
    const out = vec4(0.0).toVar();
    If(u.uFrost.greaterThan(0.001), () => {
      const fNoise = dFbm2(dLP.mul(5.8).add(vec3(1.7, 0.0, 2.3)));
      const fFine = dNoise3(dLP.mul(19.0).add(vec3(4.1, 2.2, 7.3)));
      const frostFront = mix(0.05, 1.15, clamp(u.uFrost, 0.0, 1.0));
      const hPerturb = dHNorm.add(fNoise.sub(0.5).mul(0.22)).add(fFine.sub(0.5).mul(0.07));
      const frostGate = tslSmoothstep(0.0, 0.05, u.uFrost);
      const mask = float(1.0)
        .sub(tslSmoothstep(frostFront.sub(0.08), frostFront.add(0.11), hPerturb))
        .mul(frostGate);
      const rime = float(1.0)
        .sub(tslSmoothstep(frostFront.add(0.01), frostFront.add(0.24), hPerturb))
        .mul(float(1.0).sub(mask))
        .mul(frostGate);
      out.assign(vec4(mask, rime, fNoise, fFine));
    });
    return out;
  })();

  // Burn: vec2(charMask, burnNoise)
  const burnData = Fn(() => {
    const out = vec2(0.0).toVar();
    If(u.uBurn.greaterThan(0.001), () => {
      const toOrigRaw = u.uBurnOrigin.sub(positionWorld);
      const toOrig = vec3(toOrigRaw.x, toOrigRaw.y.mul(0.25), toOrigRaw.z);
      const facing = clamp(
        dot(dNWorld, dSafeNorm3(toOrig, vec3(0.0, 0.0, 1.0))).mul(0.55).add(0.45),
        0.0,
        1.0
      );
      const bNoise = dFbm2(dLP.mul(5.2).add(vec3(3.1, 1.4, 0.7)));
      const charMetric = float(1.0).sub(facing).add(bNoise.sub(0.5).mul(0.34));
      const charFront = mix(-0.2, 2.1, clamp(u.uBurn, 0.0, 1.0));
      const charMask = float(1.0)
        .sub(tslSmoothstep(charFront.sub(0.16), charFront.add(0.16), charMetric))
        .mul(tslSmoothstep(0.0, 0.05, u.uBurn));
      out.assign(vec2(charMask, bNoise));
    });
    return out;
  })();

  // Coat: vec2(coatMask, dripCol2)
  const coatData = Fn(() => {
    const out = vec2(0.0).toVar();
    If(u.uCoat.greaterThan(0.001), () => {
      const dripCol1 = dFbm2(
        vec3(dLP.x.mul(13.0), dLP.y.mul(1.35).add(u.uDummyTime.mul(u.uCoatDripSpeed)), dLP.z.mul(13.0))
      );
      const dripCol2 = dNoise3(
        vec3(
          dLP.x.mul(24.0).add(4.2),
          dLP.y.mul(2.1).add(u.uDummyTime.mul(u.uCoatDripSpeed).mul(1.35)),
          dLP.z.mul(24.0)
        )
      );
      const dripTex = dripCol1.mul(0.65).add(dripCol2.mul(0.35));
      const coatGate = tslSmoothstep(0.0, 0.06, u.uCoat);
      const topSettle = tslSmoothstep(-0.02, 0.52, dNWorld.y).mul(tslSmoothstep(0.0, 0.5, u.uCoat));
      const dripFront = mix(-0.05, 1.02, dSafePow(clamp(u.uCoat, 0.0, 1.0), float(0.85)));
      const dripField = float(1.0)
        .sub(dHNorm)
        .add(float(0.52).sub(dripTex).mul(float(0.42).add(u.uCoatDrip.mul(0.52))));
      const dripTongues = float(1.0)
        .sub(tslSmoothstep(dripFront.sub(0.06), dripFront.add(0.08), dripField))
        .mul(tslSmoothstep(0.32, 0.56, dripTex));
      const shoulderBand = tslSmoothstep(0.28, 0.44, dHNorm);
      const streaks = dripTongues.mul(shoulderBand);
      const mask = clamp(
        max(streaks, topSettle.mul(mix(0.7, 1.0, dripTex))).mul(coatGate),
        0.0,
        1.0
      );
      out.assign(vec2(mask, dripCol2));
    });
    return out;
  })();

  // Veins: vec2(veinMask, veinBranch)
  const veinData = Fn(() => {
    const out = vec2(0.0).toVar();
    If(u.uVeins.greaterThan(0.001), () => {
      const vp = vec3(dLP.x.mul(7.2), dLP.y.mul(3.6), dLP.z.mul(7.2));
      const vw = dNoise3(vp.mul(0.8).add(vec3(2.1, u.uDummyTime.mul(-0.14), 4.3)));
      const v1 = float(1.0).sub(
        abs(dNoise3(vp.add(vec3(vw.mul(1.35), 0.0, vw.mul(-1.15)))).mul(2.0).sub(1.0))
      );
      const v2 = float(1.0).sub(
        abs(dNoise3(vp.mul(2.05).add(vec3(vw.mul(-0.9), 1.7, vw.mul(1.1)))).mul(2.0).sub(1.0))
      );
      const branch = clamp(max(dSafePow(v1, float(7.0)), dSafePow(v2, float(9.0)).mul(0.65)), 0.0, 1.0);
      const veinFront = mix(0.05, 1.18, clamp(u.uVeins, 0.0, 1.0));
      const mask = float(1.0)
        .sub(
          tslSmoothstep(
            veinFront.sub(0.14),
            veinFront.add(0.14),
            dHNorm.add(vw.sub(0.5).mul(0.2))
          )
        )
        .mul(tslSmoothstep(0.0, 0.05, u.uVeins));
      out.assign(vec2(mask, branch));
    });
    return out;
  })();

  // Cracks: vec2(crackLine, crackHalo)
  const crackData = Fn(() => {
    const out = vec2(0.0).toVar();
    If(u.uCrack.greaterThan(0.001), () => {
      const cp = dLP.mul(max(u.uCrackScale, float(0.5)));
      const cw1 = dNoise3(cp.mul(1.15).add(vec3(4.1, 2.3, 1.7))).sub(0.5);
      const cw2 = dNoise3(cp.mul(1.28).add(vec3(9.2, 1.3, 5.4))).sub(0.5);
      const cw3 = dNoise3(cp.mul(2.4).add(vec3(1.9, 6.7, 3.3))).sub(0.5);
      const cwOff = vec3(
        cw1.add(cw3.mul(0.35)),
        cw2.mul(0.85),
        cw1.mul(-0.7).add(cw3.mul(0.3))
      ).mul(0.48);
      const c1 = float(1.0).sub(abs(dNoise3(cp.add(cwOff)).mul(2.0).sub(1.0)));
      const c2 = float(1.0).sub(
        abs(dNoise3(cp.mul(2.05).sub(cwOff.mul(0.7)).add(vec3(7.3, 3.1, 2.9))).mul(2.0).sub(1.0))
      );
      const bodyMask = tslSmoothstep(0.28, 0.42, dHNorm);
      const mainLine = tslSmoothstep(0.922, 0.986, c1);
      const subLine = tslSmoothstep(0.942, 0.99, c2).mul(0.62);
      const crackLine = clamp(max(mainLine, subLine), 0.0, 1.0).mul(bodyMask);
      const crackHalo = tslSmoothstep(0.84, 0.955, max(c1, c2.mul(0.96))).mul(bodyMask);
      out.assign(vec2(crackLine, crackHalo));
    });
    return out;
  })();

  const dFrostMask = frostData.x;
  const dFrostRime = frostData.y;
  const dFrostNoise = frostData.z;
  const dFrostFine = frostData.w;
  const dCharMask = burnData.x;
  const dBurnNoise = burnData.y;
  const dCoatMask = coatData.x;
  const dCoatDrip2 = coatData.y;
  const dVeinMask = veinData.x;
  const dVeinBranch = veinData.y;
  const dCrackLine = crackData.x;
  const dCrackHalo = crackData.y;

  /* ---- 1. Albedo (`colorNode`) ---- */
  const colorNodeFn = Fn(() => {
    const col = materialColor.rgb.toVar();

    // Existing spell tint hook
    col.assign(mix(col, col.mul(u.uTintColor).mul(1.8), clamp(u.uTintAmount, 0.0, 1.0)));

    // 1. Frost
    If(u.uFrost.greaterThan(0.001), () => {
      const ridge = tslSmoothstep(0.28, 0.78, dFrostNoise.mul(0.65).add(dFrostFine.mul(0.35)));
      const iceDeep = u.uFrostColor.mul(vec3(0.32, 0.56, 0.82));
      const iceMid = u.uFrostColor.mul(vec3(0.68, 0.88, 1.0));
      const icePeak = mix(u.uFrostColor, vec3(0.92, 0.97, 1.0), 0.72);
      const frostAlb = mix(
        mix(iceDeep, iceMid, ridge),
        icePeak,
        tslSmoothstep(0.55, 0.92, dFrostFine.mul(0.6).add(dFrostNoise.mul(0.4)))
      );
      col.assign(mix(col, frostAlb, dFrostMask.mul(0.9)));
      col.assign(mix(col, mix(col, iceMid, 0.5), dFrostRime.mul(0.55)));
    });

    // 2. Burn char
    If(u.uBurn.greaterThan(0.001), () => {
      col.assign(mix(col, vec3(0.022, 0.018, 0.018), dCharMask.mul(0.92)));
    });

    // 3. Coat
    If(u.uCoat.greaterThan(0.001), () => {
      const sandGrain = dNoise3(dLP.mul(36.0).add(vec3(2.4, 5.1, 1.8)));
      const grain = mix(
        float(0.68).add(dCoatDrip2.mul(0.55).add(sandGrain.mul(0.45)).mul(0.44)),
        1.0,
        clamp(u.uCoatMetalness, 0.0, 1.0)
      );
      const dripEdge = tslSmoothstep(0.15, 0.55, dCoatMask).mul(
        float(1.0).sub(tslSmoothstep(0.55, 0.92, dCoatMask))
      );
      const coatAlb = u.uCoatColor
        .mul(grain)
        .mul(float(1.0).sub(dripEdge.mul(0.25).mul(float(1.0).sub(clamp(u.uCoatMetalness, 0.0, 1.0)))));
      col.assign(mix(col, coatAlb, dCoatMask.mul(0.94)));
    });

    // 4. Veins
    If(u.uVeins.greaterThan(0.001), () => {
      col.assign(mix(col, col.mul(0.45).add(u.uVeinColor.mul(0.12)), dVeinMask.mul(dVeinBranch).mul(0.65)));
    });

    // 5. Holo
    If(u.uHolo.greaterThan(0.001), () => {
      col.assign(mix(col, u.uHoloColor.mul(0.24), clamp(u.uHolo, 0.0, 1.0).mul(0.68).mul(dStatusBody)));
    });

    // 6. Drain
    If(u.uDrain.greaterThan(0.001), () => {
      const lum = dot(col, vec3(0.299, 0.587, 0.114));
      const pale = mix(vec3(lum), u.uDrainColor.mul(0.55), 0.36)
        .mul(1.38)
        .add(vec3(0.055, 0.068, 0.075));
      col.assign(mix(col, pale, clamp(u.uDrain, 0.0, 1.0).mul(0.86).mul(dStatusBody)));
    });

    // 7. Damage cracks darkening
    If(u.uCrack.greaterThan(0.001), () => {
      col.mulAssign(float(1.0).sub(dCrackHalo.mul(clamp(u.uCrack, 0.0, 1.0)).mul(0.72)));
    });

    return col;
  });

  /* ---- 2. Roughness (`roughnessNode`) ---- */
  const roughnessNodeFn = Fn(() => {
    const r = materialRoughness.toVar();
    If(u.uFrost.greaterThan(0.001), () => {
      r.assign(mix(r, clamp(float(0.76).add(dFrostFine.mul(0.2)), 0.0, 1.0), dFrostMask.mul(0.88)));
    });
    If(u.uBurn.greaterThan(0.001), () => {
      r.assign(mix(r, 0.95, dCharMask.mul(0.9)));
    });
    If(u.uCoat.greaterThan(0.001), () => {
      r.assign(mix(r, clamp(u.uCoatRoughness, 0.04, 1.0), dCoatMask.mul(0.92)));
    });
    If(u.uDrain.greaterThan(0.001), () => {
      r.assign(mix(r, 0.92, clamp(u.uDrain, 0.0, 1.0).mul(0.6)));
    });
    return r;
  });

  /* ---- 3. Metalness (`metalnessNode`) ---- */
  const metalnessNodeFn = Fn(() => {
    const m = materialMetalness.toVar();
    If(u.uFrost.greaterThan(0.001), () => {
      m.mulAssign(float(1.0).sub(dFrostMask.mul(0.7)));
    });
    If(u.uBurn.greaterThan(0.001), () => {
      m.mulAssign(float(1.0).sub(dCharMask.mul(0.9)));
    });
    If(u.uCoat.greaterThan(0.001), () => {
      m.assign(mix(m, clamp(u.uCoatMetalness, 0.0, 1.0), dCoatMask.mul(0.92)));
    });
    return m;
  });

  /* ---- 4. Emissive (`emissiveNode`) ---- */
  const emissiveNodeFn = Fn(() => {
    const N = dSafeNorm3(normalView, vec3(0.0, 1.0, 0.0));
    const V = dSafeNorm3(positionViewDirection, vec3(0.0, 0.0, 1.0));
    const ndv = clamp(dot(N, V), 0.0, 1.0);

    // Default signature cyan silhouette rim
    const fres = dSafePow(float(1.0).sub(ndv), u.uRimPower);
    const rim = tslSmoothstep(0.16, 0.56, fres);
    const sideWeight = mix(0.32, 1.0, clamp(float(1.0).sub(abs(N.y)), 0.0, 1.0));
    const baseRim = u.uRimColor.mul(rim).mul(sideWeight).mul(u.uRimIntensity).toVar();
    If(u.uDrain.greaterThan(0.001), () => {
      baseRim.assign(
        mix(
          baseRim,
          u.uDrainColor.mul(rim).mul(sideWeight).mul(u.uRimIntensity).mul(0.55),
          clamp(u.uDrain, 0.0, 1.0).mul(0.75)
        )
      );
    });

    const totalEmissive = baseRim.add(u.uExtraEmissiveColor.mul(u.uExtraEmissive)).toVar();
    const statusEmissive = vec3(0.0).toVar();

    // 1. Frost crystalline sparkle + restrained icy sheen
    If(u.uFrost.greaterThan(0.001).and(dFrostMask.add(dFrostRime).greaterThan(0.001)), () => {
      const cell = floor(dLP.mul(28.0));
      const facetDir = dSafeNorm3(
        vec3(
          dHash13(cell.add(vec3(1.1, 3.7, 5.3))).sub(0.5),
          dHash13(cell.add(vec3(7.9, 2.3, 4.1))).sub(0.5),
          dHash13(cell.add(vec3(3.3, 8.7, 1.9))).sub(0.5)
        ),
        vec3(0.0, 1.0, 0.0)
      );
      const viewW = dSafeNorm3(cameraPosition.sub(positionWorld), vec3(0.0, 0.0, 1.0));
      const halfVec = dSafeNorm3(viewW.add(vec3(0.25, 0.75, 0.35)), vec3(0.0, 1.0, 0.0));
      const glint = dSafePow(abs(dot(facetDir, halfVec)), float(24.0));
      const spark = tslSmoothstep(0.46, 0.96, glint).mul(
        step(0.62, dHash13(cell.add(vec3(9.1, 4.7, 2.3))))
      );
      const iceFres = dSafePow(float(1.0).sub(ndv), float(2.4));
      const iceGlow = mix(u.uFrostColor.mul(vec3(0.55, 0.85, 1.0)), vec3(0.86, 0.96, 1.0), 0.25);
      statusEmissive.addAssign(iceGlow.mul(float(0.055).add(iceFres.mul(0.16))).mul(dFrostMask));
      statusEmissive.addAssign(vec3(0.88, 0.97, 1.0).mul(spark).mul(0.72).mul(dFrostMask));
      statusEmissive.addAssign(u.uFrostColor.mul(0.08).mul(dFrostRime));
    });

    // 2. Burn glowing orange ember cracks
    If(
      u.uBurn.greaterThan(0.001).and(u.uBurnGlow.greaterThan(0.001)).and(dCharMask.greaterThan(0.001)),
      () => {
        const bp = dLP
          .mul(5.6)
          .add(vec3(dBurnNoise.mul(0.85), dBurnNoise.mul(0.45), dBurnNoise.mul(-0.7)));
        const br1 = float(1.0).sub(abs(dNoise3(bp).mul(2.0).sub(1.0)));
        const br2 = float(1.0).sub(
          abs(dNoise3(bp.mul(1.95).add(vec3(5.2, 3.1, 8.4))).mul(2.0).sub(1.0))
        );
        const emberRidge = clamp(
          max(dSafePow(br1, float(9.0)), dSafePow(br2, float(11.0)).mul(0.7)),
          0.0,
          1.0
        );
        const pulse = float(0.86).add(
          sin(u.uDummyTime.mul(6.5).add(dBurnNoise.mul(6.283))).mul(0.14)
        );
        const emberCol = mix(u.uBurnColor, vec3(1.0, 0.82, 0.32), clamp(emberRidge.mul(0.65), 0.0, 1.0));
        statusEmissive.addAssign(
          emberCol
            .mul(emberRidge)
            .mul(dCharMask)
            .mul(clamp(u.uBurnGlow, 0.0, 1.0))
            .mul(pulse)
            .mul(1.25)
        );
      }
    );

    // 3. Coat: matte dust catch OR analytic chrome gleam
    If(u.uCoat.greaterThan(0.001).and(dCoatMask.greaterThan(0.001)), () => {
      const coatFres = dSafePow(float(1.0).sub(ndv), float(2.5));
      If(u.uCoatMetalness.greaterThan(0.35), () => {
        const viewW = dSafeNorm3(cameraPosition.sub(positionWorld), vec3(0.0, 0.0, 1.0));
        const refl = reflect(viewW.negate(), dNWorld);
        const skyBand = tslSmoothstep(-0.15, 0.65, refl.y);
        const lightDir = dSafeNorm3(vec3(0.35, 0.82, 0.45), vec3(0.0, 1.0, 0.0));
        const specPow = mix(10.0, 36.0, float(1.0).sub(clamp(u.uCoatRoughness, 0.0, 1.0)));
        const specPin = dSafePow(clamp(dot(refl, lightDir), 0.0, 1.0), specPow);
        statusEmissive.addAssign(
          u.uCoatColor
            .mul(float(0.12).add(skyBand.mul(0.28)).add(coatFres.mul(0.38)).add(specPin.mul(0.58)))
            .mul(dCoatMask)
            .mul(clamp(u.uCoatMetalness, 0.0, 1.0))
        );
      }).Else(() => {
        const topLight = clamp(dNWorld.y.mul(0.45).add(0.55), 0.25, 1.0);
        statusEmissive.addAssign(
          u.uCoatColor.mul(topLight.mul(0.065).add(coatFres.mul(0.045))).mul(dCoatMask)
        );
      });
    });

    // 4. Veins: glowing branching bioluminescent / infected veins
    If(u.uVeins.greaterThan(0.001).and(dVeinMask.greaterThan(0.001)), () => {
      const veinPulse = float(0.76).add(
        sin(dHNorm.mul(11.0).sub(u.uDummyTime.mul(4.2)).add(u.uDummySeed.mul(3.0))).mul(0.24)
      );
      const vCol = mix(u.uVeinColor, vec3(0.95, 1.0, 0.98), dVeinBranch.mul(0.25));
      statusEmissive.addAssign(
        vCol.mul(dVeinBranch).mul(dVeinMask).mul(veinPulse).mul(max(float(0.0), u.uVeinGlow)).mul(1.1)
      );
    });

    // 5. Electric: time-stepped flickering lightning filaments
    If(u.uElectric.greaterThan(0.001), () => {
      const tStep = floor(u.uDummyTime.mul(18.0).add(u.uDummySeed.mul(5.0)));
      const ep = dLP
        .mul(5.8)
        .add(vec3(sin(tStep.mul(1.73)).mul(3.2), u.uDummyTime.mul(1.5), sin(tStep.mul(2.41).add(1.5707963)).mul(3.2)));
      const a1 = float(1.0).sub(abs(dNoise3(ep).mul(2.0).sub(1.0)));
      const a2 = float(1.0).sub(
        abs(dNoise3(ep.mul(1.9).add(vec3(5.2, -3.7, 1.9))).mul(2.0).sub(1.0))
      );
      const filament = dSafePow(a1, float(11.0)).add(dSafePow(a2, float(13.0)).mul(0.72));
      const flicker = float(0.58).add(
        abs(sin(tStep.mul(12.9898).add(u.uDummySeed.mul(4.1)))).mul(0.42)
      );
      const eAmt = clamp(u.uElectric, 0.0, 1.0).mul(dStatusBody);
      const eCol = mix(u.uElectricColor, vec3(0.96, 0.98, 1.0), clamp(filament.mul(0.75), 0.0, 1.0));
      statusEmissive.addAssign(eCol.mul(filament).mul(flicker).mul(eAmt).mul(1.45));
      statusEmissive.addAssign(
        u.uElectricColor.mul(dSafePow(float(1.0).sub(ndv), float(3.0))).mul(0.22).mul(flicker).mul(eAmt)
      );
    });

    // 6. Holo: cyan-teal holographic fresnel + horizontal scanlines
    If(u.uHolo.greaterThan(0.001), () => {
      const hAmt = clamp(u.uHolo, 0.0, 1.0).mul(dStatusBody);
      const holoFres = dSafePow(float(1.0).sub(ndv), float(2.0));
      const scan = tslSmoothstep(
        0.32,
        0.84,
        float(0.5).add(sin(vDummyLocalPos.y.mul(62.0).sub(u.uDummyTime.mul(2.6))).mul(0.5))
      );
      const sweep = tslSmoothstep(
        0.86,
        1.0,
        float(0.5).add(sin(vDummyLocalPos.y.mul(5.2).sub(u.uDummyTime.mul(1.8))).mul(0.5))
      );
      statusEmissive.addAssign(
        u.uHoloColor.mul(holoFres.mul(0.92).add(scan.mul(0.14)).add(sweep.mul(0.28))).mul(hAmt)
      );
    });

    // 7. Drain: pale ghostly fresnel mist
    If(u.uDrain.greaterThan(0.001), () => {
      const dAmt = clamp(u.uDrain, 0.0, 1.0).mul(dStatusBody);
      const ghostFres = dSafePow(float(1.0).sub(ndv), float(2.2));
      statusEmissive.addAssign(u.uDrainColor.mul(float(0.05).add(ghostFres.mul(0.2))).mul(dAmt));
    });

    // 8. Generic glowing damage cracks
    If(u.uCrack.greaterThan(0.001).and(dCrackLine.greaterThan(0.001)), () => {
      const cCol = mix(u.uCrackColor, vec3(1.0, 0.99, 0.96), dCrackLine.mul(0.18));
      statusEmissive.addAssign(
        cCol.mul(dCrackLine).mul(clamp(u.uCrack, 0.0, 1.0)).mul(max(float(0.0), u.uCrackGlow)).mul(1.05)
      );
    });

    // Brief white-hot / coloured hit flash pop
    If(u.uHitFlash.greaterThan(0.001), () => {
      const bodyFlash = mix(0.18, 1.0, tslSmoothstep(0.16, 0.52, dHNorm));
      const flashFres = float(0.42).add(dSafePow(float(1.0).sub(ndv), float(1.5)).mul(0.58));
      statusEmissive.addAssign(
        u.uHitFlashColor.mul(min(u.uHitFlash, float(1.05))).mul(flashFres).mul(bodyFlash).mul(0.78)
      );
    });

    totalEmissive.addAssign(dSoftCapHDR(statusEmissive, float(1.1), float(1.35)));
    return totalEmissive;
  });

  const mat = new MeshStandardNodeMaterial({
    color: baseColor,
    roughness,
    metalness,
    envMapIntensity: 0.22
  });
  mat.name = 'TrainingDummy';
  mat.colorNode = colorNodeFn();
  mat.roughnessNode = roughnessNodeFn();
  mat.metalnessNode = metalnessNodeFn();
  mat.emissiveNode = emissiveNodeFn();

  mat.userData.dummyUniforms = u;
  mat.userData.rimScale = rimScale;

  environment.registerShadowCaster(mat);
  return mat;
}

/**
 * Three equal-size procedural training dummies (`'back'`, `'left'`, `'right'`)
 * spaced evenly (120 degrees apart) on the rune circle rim, exposed to every
 * shot via `ctx.dummies`. Legacy `'centre'` / `'center'` names alias to `'back'`.
 */
export class Dummies {
  constructor(environment) {
    this.environment = environment;
    this.group = new Group();
    this.group.name = 'TrainingDummies';

    // Shared procedural geometries across all 3 dummies.
    // Pole is pre-translated by +0.34 so all geometries share dummy-local Y in [0..1.764].
    const poleGeo = new CylinderGeometry(0.028, 0.032, 0.54, 14);
    poleGeo.translate(0, 0.34, 0);

    this._geos = {
      base: buildBaseGeometry(),
      pole: poleGeo,
      body: buildBodyGeometry(),
      waist: buildWaistBandGeometry(),
      armhole: new CircleGeometry(0.078, 18)
    };

    this._entries = new Map();
    this._materials = [];
    this._now = 0;

    for (const spec of DUMMY_SPECS) {
      const root = new Group();
      root.name = `Dummy_${spec.name}`;
      root.position.set(spec.x, spec.y, spec.z);
      root.rotation.set(0, spec.rotY, 0);
      root.scale.setScalar(spec.s ?? DUMMY_SCALE);

      // Weighted-stand pivot sits at the top of the base socket so the base stays planted.
      const pivot = new Group();
      pivot.name = `DummyPivot_${spec.name}`;
      pivot.position.set(0, PIVOT_Y, 0);

      // Offset rig downward by -PIVOT_Y so at rest every mesh sits at its exact local Y.
      const rig = new Group();
      rig.name = `DummyRig_${spec.name}`;
      rig.position.set(0, -PIVOT_Y, 0);
      pivot.add(rig);

      const seed = spec.index * 1.37 + 0.41;

      // Per-dummy material instances so each dummy carries independent statuses/flashes
      const bodyMat = createDummyMaterial(environment, {
        baseColor: 0x353c48,
        roughness: 0.84,
        metalness: 0.05,
        rimScale: 1.0,
        seed
      });
      const darkMat = createDummyMaterial(environment, {
        baseColor: 0x151a23,
        roughness: 0.62,
        metalness: 0.18,
        rimScale: 0.0,
        seed
      });
      const socketMat = new MeshStandardMaterial({
        color: 0x0b0e14,
        roughness: 0.92,
        metalness: 0.0
      });
      this._materials.push(bodyMat, darkMat, socketMat);

      const baseMesh = new Mesh(this._geos.base, darkMat);
      baseMesh.castShadow = true;
      baseMesh.receiveShadow = true;
      baseMesh.layers.set(LAYER.WORLD);

      const poleMesh = new Mesh(this._geos.pole, darkMat);
      poleMesh.castShadow = true;
      poleMesh.receiveShadow = true;
      poleMesh.layers.set(LAYER.WORLD);

      const bodyMesh = new Mesh(this._geos.body, bodyMat);
      bodyMesh.castShadow = true;
      bodyMesh.receiveShadow = true;
      bodyMesh.layers.set(LAYER.WORLD);

      const waistMesh = new Mesh(this._geos.waist, darkMat);
      waistMesh.castShadow = false;
      waistMesh.receiveShadow = true;
      waistMesh.layers.set(LAYER.WORLD);

      // Recessed dark circular armhole sockets on left & right shoulders
      const leftArm = new Mesh(this._geos.armhole, socketMat);
      leftArm.position.set(-0.286, 1.215, -0.005);
      leftArm.rotation.y = -Math.PI * 0.5;
      leftArm.scale.set(0.84, 1.05, 1.0);
      leftArm.layers.set(LAYER.WORLD);

      const rightArm = new Mesh(this._geos.armhole, socketMat);
      rightArm.position.set(0.286, 1.215, -0.005);
      rightArm.rotation.y = Math.PI * 0.5;
      rightArm.scale.set(0.84, 1.05, 1.0);
      rightArm.layers.set(LAYER.WORLD);

      rig.add(poleMesh, bodyMesh, waistMesh, leftArm, rightArm);
      root.add(baseMesh, pivot);
      this.group.add(root);

      const radLen = Math.hypot(spec.x, spec.z) || 1;
      const defaultDirX = spec.x / radLen;
      const defaultDirZ = spec.z / radLen;

      this._entries.set(spec.name, {
        spec,
        seed,
        root,
        pivot,
        rig,
        materials: [bodyMat, darkMat],
        defaultDirX,
        defaultDirZ,
        hits: [],
        freeze: 0,
        frozenAt: null,
        sag: 0,
        electric: 0,
        burnGlowExplicit: false
      });
    }
  }

  /** Normalize legacy `'centre'` / `'center'` aliases to `'back'`. */
  _resolve(name) {
    if (name === 'centre' || name === 'center') return this._entries.get('back') ?? null;
    return this._entries.get(name) ?? null;
  }

  /** Resolve one dummy name or `'all'` into an array of entries. */
  _resolveTargets(name) {
    if (name === 'all') return Array.from(this._entries.values());
    const entry = this._resolve(name);
    return entry ? [entry] : [];
  }

  /** Available dummy names: `['back', 'left', 'right']`. */
  get names() {
    return ['back', 'left', 'right'];
  }

  /**
   * Return the root `THREE.Object3D` for `'back' | 'left' | 'right'`
   * (legacy `'centre'` / `'center'` resolve to `'back'`).
   * Spells can transform (`position`, `rotation`, `scale`) or toggle `visible`.
   */
  get(name) {
    return this._resolve(name)?.root ?? null;
  }

  /**
   * Compute a world-space point on the dummy body (accounting for current tilt/squash).
   *
   * @param {string} name
   * @param {THREE.Vector3} [out]
   * @param {number} [localY=1.1] height in dummy-local metres (0=floor, 0.89=waist, 1.24=shoulders, 1.60=head)
   * @returns {THREE.Vector3|null}
   */
  getWorldPosition(name, out = new Vector3(), localY = 1.1) {
    const entry = this._resolve(name);
    if (!entry) return null;
    entry.root.updateMatrixWorld(true);
    out.set(0, clampRange(localY, 0, BODY_TOP_Y, 1.1), 0);
    return entry.rig.localToWorld(out);
  }

  /**
   * Toggle visibility for one dummy (`setVisible('back', false)`) or all
   * dummies at once (`setVisible(false)` / `setVisible('all', false)`).
   */
  setVisible(nameOrVisible, visible) {
    if (typeof nameOrVisible === 'boolean') {
      for (const entry of this._entries.values()) {
        entry.root.visible = nameOrVisible;
      }
      return;
    }
    for (const entry of this._resolveTargets(nameOrVisible)) {
      entry.root.visible = Boolean(visible);
    }
  }

  /** Tint a dummy's charcoal surface toward `colorHex` (`amount` 0..1). */
  setTint(name, colorHex, amount = 1) {
    for (const entry of this._resolveTargets(name)) {
      for (const mat of entry.materials) {
        const u = mat.userData.dummyUniforms;
        if (!u) continue;
        if (colorHex === null || colorHex === undefined) {
          u.uTintAmount.value = 0;
        } else {
          setColorUniform(u.uTintColor.value, colorHex);
          u.uTintAmount.value = clamp01(amount);
        }
      }
    }
  }

  /** Override a dummy's Fresnel rim colour and intensity. */
  setRim(name, colorHex, intensity = DEFAULT_RIM_INTENSITY) {
    for (const entry of this._resolveTargets(name)) {
      for (const mat of entry.materials) {
        const u = mat.userData.dummyUniforms;
        if (!u) continue;
        if (colorHex !== null && colorHex !== undefined) {
          setColorUniform(u.uRimColor.value, colorHex);
        }
        u.uRimIntensity.value = Math.max(0, Number(intensity) || 0) * mat.userData.rimScale;
      }
    }
  }

  /**
   * Record a deterministic analytical hit event on one or all dummies.
   *
   * Response = damped spring tilt around the base-top pivot (soft-capped <= 25 deg),
   * yaw twist, brief impact squash, and a fast (~0.15 s) coloured emissive hit flash.
   * Safe to schedule ahead of time in `onSpawn()` with explicit `time`, or trigger
   * during `onUpdate(t)`.
   *
   * @param {string} name  `'back' | 'left' | 'right' | 'centre' | 'all'`
   * @param {object} [opts]
   * @param {number} [opts.strength=0.7]         impact scale (~0.15 gentle .. 1.25 max)
   * @param {THREE.Vector3|{x:number,z:number}|number[]} [opts.dir] world horizontal dir (defaults away from origin)
   * @param {number} [opts.time]                 shot time in seconds (defaults to latest `update(now)`)
   * @param {number} [opts.stiffness=95]         spring stiffness k (`omega0 = sqrt(k)`)
   * @param {number} [opts.damping=0.28]         damping ratio zeta (`<1` wobbles, `~0.6` stiff, `>=1` no bounce)
   * @param {number} [opts.twist]                peak yaw twist radians (defaults to small deterministic twist)
   * @param {string|number|THREE.Color} [opts.flashColor='#ffffff'] hit flash tint
   * @param {number} [opts.flashIntensity]       hit flash strength (default auto from strength; pass `0` to suppress)
   */
  hit(name, opts = {}) {
    const targets = this._resolveTargets(name);
    if (!targets.length) return;

    const strength = clampRange(opts.strength, 0, 2.0, 0.7);
    if (strength <= 0) return;

    const hitTime = Number.isFinite(opts.time) ? Number(opts.time) : this._now;
    const stiffness = clampRange(opts.stiffness, 8, 600, 95);
    const damping = clampRange(opts.damping, 0.05, 3.0, 0.28);

    const flashHex = opts.flashColor ?? opts.color ?? '#ffffff';
    const flashCol = new Color();
    setColorUniform(flashCol, flashHex);

    const hasExplicitFlash =
      opts.flashIntensity !== undefined || opts.flash !== undefined;
    const flashIntensity = hasExplicitFlash
      ? clampRange(opts.flashIntensity ?? opts.flash, 0, 2.5, 0)
      : strength < 0.25
        ? 0
        : clampRange(strength * 1.25, 0.2, 1.65, 0.9);

    for (const entry of targets) {
      let wx = entry.defaultDirX;
      let wz = entry.defaultDirZ;

      const dir = opts.dir;
      if (dir) {
        let dx = 0;
        let dz = 0;
        if (Array.isArray(dir)) {
          dx = Number(dir[0]) || 0;
          dz = Number(dir.length >= 3 ? dir[2] : dir[1]) || 0;
        } else {
          dx = Number(dir.x) || 0;
          dz = Number(dir.z) || 0;
        }
        const len = Math.hypot(dx, dz);
        if (len > 1e-5) {
          wx = dx / len;
          wz = dz / len;
        }
      }

      // Transform world horizontal knockback direction into dummy-local XZ (undo root rotY)
      const cosR = Math.cos(entry.spec.rotY);
      const sinR = Math.sin(entry.spec.rotY);
      const lx = wx * cosR - wz * sinR;
      const lz = wx * sinR + wz * cosR;

      const hitIndex = entry.hits.length;
      const autoTwistSign = (entry.spec.index + hitIndex) % 2 === 0 ? 1 : -1;
      const twist = Number.isFinite(opts.twist)
        ? clampRange(opts.twist, -0.65, 0.65, 0)
        : autoTwistSign * Math.min(0.24, strength * 0.14);

      if (entry.hits.length >= MAX_HIT_EVENTS) {
        entry.hits.shift();
      }
      entry.hits.push({
        time: hitTime,
        strength,
        lx,
        lz,
        stiffness,
        damping,
        twist,
        flashColor: flashCol,
        flashIntensity
      });
    }
  }

  /** Remove recorded hit events for one dummy or all dummies. */
  clearHits(name = 'all') {
    for (const entry of this._resolveTargets(name)) {
      entry.hits.length = 0;
    }
  }

  /**
   * Freeze / stiffen one or all dummies (`amount` 0..1).
   * - Partial (`0 < amount < 1`): increases spring stiffness & damping and suppresses tremor.
   * - Full (`amount >= 0.999`): time-stops the dummy, holding its exact pose at `freezeTime` (or current `now`).
   */
  setFreeze(name, amount, freezeTime) {
    const amt = clamp01(amount);
    for (const entry of this._resolveTargets(name)) {
      const wasLocked = entry.freeze >= 0.999;
      entry.freeze = amt;
      if (amt >= 0.999) {
        if (Number.isFinite(freezeTime)) {
          entry.frozenAt = Number(freezeTime);
        } else if (!wasLocked || entry.frozenAt === null) {
          entry.frozenAt = this._now;
        }
      } else {
        entry.frozenAt = null;
      }
    }
  }

  /** Apply slow forward droop / slump (`amount` 0..1, e.g. poisoned or soul-drained). */
  setSag(name, amount) {
    const amt = clamp01(amount);
    for (const entry of this._resolveTargets(name)) {
      entry.sag = amt;
    }
  }

  /**
   * Drive a combinable damage status overlay on one or all dummies.
   *
   * Supported keys:
   * - `'frost'`    — icy crust climbing from base + sparkle (`opts: { color }`)
   * - `'burn'`     — soot char facing origin + ember cracks (`opts: { glow, color, origin }`)
   * - `'coat'`     — liquid/dust coat + shoulder drips (`opts: { color, metalness, roughness, drip, dripSpeed }`)
   * - `'veins'`    — glowing branching veins climbing from base (`opts: { color, glow }`)
   * - `'electric'` — flickering lightning filaments + transform tremor (`opts: { color }`)
   * - `'holo'`     — cyan-teal holographic Fresnel + scanlines (`opts: { color }`)
   * - `'drain'`    — pale ghostly desaturation (`opts: { color }`)
   * - `'crack'`    — generic glowing damage cracks (`opts: { color, glow, scale }`)
   */
  setStatus(name, key, amount, opts = null) {
    if (!STATUS_KEYS.includes(key)) return;
    const amt = clamp01(amount);

    for (const entry of this._resolveTargets(name)) {
      if (key === 'electric') {
        entry.electric = amt;
      }

      if (key === 'burn') {
        if (opts && opts.glow !== undefined) {
          entry.burnGlowExplicit = true;
        } else if (amt <= 0) {
          entry.burnGlowExplicit = false;
        }
      }

      for (const mat of entry.materials) {
        const u = mat.userData.dummyUniforms;
        if (!u) continue;

        switch (key) {
          case 'frost':
            u.uFrost.value = amt;
            if (opts?.color !== undefined) setColorUniform(u.uFrostColor.value, opts.color);
            break;

          case 'burn':
            u.uBurn.value = amt;
            if (opts && opts.glow !== undefined) {
              u.uBurnGlow.value = clamp01(opts.glow);
            } else if (!entry.burnGlowExplicit) {
              u.uBurnGlow.value = amt;
            }
            if (opts?.color !== undefined) setColorUniform(u.uBurnColor.value, opts.color);
            if (opts?.origin) {
              const o = opts.origin;
              if (Array.isArray(o)) {
                u.uBurnOrigin.value.set(Number(o[0]) || 0, Number(o[1]) || 0, Number(o[2]) || 0);
              } else {
                u.uBurnOrigin.value.set(Number(o.x) || 0, Number(o.y) || 0, Number(o.z) || 0);
              }
            }
            break;

          case 'coat':
            u.uCoat.value = amt;
            if (opts?.color !== undefined) setColorUniform(u.uCoatColor.value, opts.color);
            if (opts?.metalness !== undefined) u.uCoatMetalness.value = clamp01(opts.metalness);
            if (opts?.roughness !== undefined) u.uCoatRoughness.value = clampRange(opts.roughness, 0.04, 1.0, 0.92);
            if (opts?.drip !== undefined) u.uCoatDrip.value = clamp01(opts.drip);
            if (opts?.dripSpeed !== undefined) u.uCoatDripSpeed.value = clampRange(opts.dripSpeed, -4, 4, 0.35);
            break;

          case 'veins':
            u.uVeins.value = amt;
            if (opts?.color !== undefined) setColorUniform(u.uVeinColor.value, opts.color);
            if (opts?.glow !== undefined) u.uVeinGlow.value = clampRange(opts.glow, 0, 3.0, 1.0);
            break;

          case 'electric':
            u.uElectric.value = amt;
            if (opts?.color !== undefined) setColorUniform(u.uElectricColor.value, opts.color);
            break;

          case 'holo':
            u.uHolo.value = amt;
            if (opts?.color !== undefined) setColorUniform(u.uHoloColor.value, opts.color);
            break;

          case 'drain':
            u.uDrain.value = amt;
            if (opts?.color !== undefined) setColorUniform(u.uDrainColor.value, opts.color);
            break;

          case 'crack':
            u.uCrack.value = amt;
            if (opts?.color !== undefined) setColorUniform(u.uCrackColor.value, opts.color);
            if (opts?.glow !== undefined) u.uCrackGlow.value = clampRange(opts.glow, 0, 3.0, 1.0);
            if (opts?.scale !== undefined) u.uCrackScale.value = clampRange(opts.scale, 1.0, 12.0, 5.4);
            break;

          default:
            break;
        }
      }
    }
  }

  /**
   * Analytically evaluate all physical hit springs, hit flash decay, freeze/sag poses,
   * electric tremor, and shader animation time at shot time `now` (seconds).
   *
   * Pure function of `now` and recorded state — idempotent and seek-safe.
   */
  update(now) {
    const tNow = Number.isFinite(now) ? Math.max(0, Number(now)) : this._now;
    this._now = tNow;

    for (const entry of this._entries.values()) {
      const { pivot, materials, hits, freeze, sag, electric, seed } = entry;
      const isTimeStopped = freeze >= 0.999;
      const evalT = isTimeStopped && entry.frozenAt !== null ? entry.frozenAt : tNow;

      // Partial freeze stiffens spring & damps rebound slightly; full freeze holds evalT
      const stiffMul = isTimeStopped ? 1.0 : 1.0 + freeze * 0.45;
      const dampAdd = isTimeStopped ? 0.0 : freeze * 0.16;
      const ampMul = isTimeStopped ? 1.0 : lerp(1.0, 0.80, freeze);

      let leanX = 0;
      let leanZ = 0;
      let yawTwist = 0;
      let squash = 0;

      let flashWeight = 0;
      _flashAccum.setRGB(0, 0, 0);

      for (let i = 0; i < hits.length; i++) {
        const h = hits[i];
        const tau = evalT - h.time;
        if (tau < 0) continue;

        const kEff = h.stiffness * stiffMul;
        const zEff = Math.min(2.5, h.damping + dampAdd);

        const spring = evalSpringImpulse(tau, kEff, zEff);
        const angle = spring * h.strength * BASE_HIT_ANGLE * ampMul;
        leanX += h.lx * angle;
        leanZ += h.lz * angle;

        // Yaw twist follows a slightly softer spring so torso twists and untwists cleanly
        const twistSpring = evalSpringImpulse(tau, kEff * 0.72, Math.max(0.18, zEff * 0.92));
        yawTwist += twistSpring * h.twist * ampMul;

        // Impact squash: brief critically damped compression pulse peaking around tau ~ 0.055 s
        if (tau < 0.65) {
          const uSq = tau / 0.055;
          const sqPulse = Math.E * uSq * Math.exp(-uSq);
          squash += h.strength * 0.085 * sqPulse * ampMul;
        }

        // Hit flash: crisp pop at impact decaying over ~0.15 s (uses real tNow unless time-stopped)
        const flashTau = tNow - h.time;
        if (h.flashIntensity > 0 && flashTau >= 0 && flashTau < 0.6) {
          const env = Math.exp(-flashTau / 0.082);
          const w = h.flashIntensity * env;
          if (w > 1e-4) {
            _tmpColor.copy(h.flashColor).multiplyScalar(w);
            _flashAccum.r += _tmpColor.r;
            _flashAccum.g += _tmpColor.g;
            _flashAccum.b += _tmpColor.b;
            flashWeight += w;
          }
        }
      }

      // Forward sag droop along mannequin anatomical front (+local Z)
      if (sag > 0.001) {
        leanZ += sag * MAX_SAG_ANGLE;
        leanX += Math.sin(evalT * 1.35 + seed * 2.7) * 0.014 * sag;
      }

      // Deterministic high-frequency electric tremor (suppressed when frozen)
      let jitterX = 0;
      let jitterZ = 0;
      const tremorScale = electric * (1.0 - freeze);
      if (tremorScale > 0.001) {
        const burst = 0.55 + 0.45 * Math.sin(evalT * 17.3 + seed * 3.9);
        const tAmp = tremorScale * burst;
        leanX += (Math.sin(evalT * 47.3 + seed) * 0.6 + Math.sin(evalT * 73.1 + seed * 2.1) * 0.4) * 0.032 * tAmp;
        leanZ += (Math.sin(evalT * 53.7 + seed * 1.4) * 0.6 + Math.sin(evalT * 81.9 + seed * 3.3) * 0.4) * 0.032 * tAmp;
        yawTwist += Math.sin(evalT * 61.3 + seed * 0.7) * 0.042 * tAmp;
        jitterX = Math.sin(evalT * 67.1 + seed * 2.9) * 0.010 * tAmp;
        jitterZ = Math.cos(evalT * 59.3 + seed * 1.7) * 0.010 * tAmp;
      }

      // Build tilt quaternion around horizontal axis (up x leanDir) = (leanZ, 0, -leanX)
      const rawAngle = Math.hypot(leanX, leanZ);
      if (rawAngle > 1e-5) {
        const capped = softCapTilt(rawAngle);
        _tiltAxis.set(leanZ / rawAngle, 0, -leanX / rawAngle);
        _tiltQuat.setFromAxisAngle(_tiltAxis, capped);
      } else {
        _tiltQuat.identity();
      }

      if (Math.abs(yawTwist) > 1e-5) {
        _twistQuat.setFromAxisAngle(_upAxis, clampRange(yawTwist, -0.55, 0.55, 0));
        pivot.quaternion.copy(_tiltQuat).multiply(_twistQuat);
      } else {
        pivot.quaternion.copy(_tiltQuat);
      }

      const clampedSquash = Math.min(0.14, Math.max(0, squash)) + sag * 0.045;
      const xzScale = 1.0 + clampedSquash * 0.52;
      const yScale = 1.0 - clampedSquash;
      pivot.scale.set(xzScale, yScale, xzScale);
      pivot.position.set(jitterX, PIVOT_Y, jitterZ);

      // Push evaluated time + hit flash uniforms to body and dark materials
      const flashFinal = Math.min(1.75, flashWeight);
      if (flashWeight > 1e-4) {
        _flashAccum.multiplyScalar(1.0 / flashWeight);
      } else {
        _flashAccum.setRGB(1, 1, 1);
      }

      for (let m = 0; m < materials.length; m++) {
        const u = materials[m].userData.dummyUniforms;
        if (!u) continue;
        u.uDummyTime.value = evalT;
        u.uHitFlash.value = flashFinal;
        u.uHitFlashColor.value.copy(_flashAccum);
      }
    }
  }

  /** Restore every dummy to its default resting transform, visibility, rim, and clear all hits & statuses. */
  resetAll() {
    this._now = 0;

    for (const entry of this._entries.values()) {
      const { spec, root, pivot, materials } = entry;
      root.position.set(spec.x, spec.y, spec.z);
      root.rotation.set(0, spec.rotY, 0);
      root.scale.setScalar(spec.s ?? DUMMY_SCALE);
      root.visible = true;

      pivot.position.set(0, PIVOT_Y, 0);
      pivot.quaternion.identity();
      pivot.scale.set(1, 1, 1);

      entry.hits.length = 0;
      entry.freeze = 0;
      entry.frozenAt = null;
      entry.sag = 0;
      entry.electric = 0;
      entry.burnGlowExplicit = false;

      for (const mat of materials) {
        const u = mat.userData.dummyUniforms;
        if (!u) continue;
        u.uDummyTime.value = 0;

        u.uRimColor.value.set(DEFAULT_RIM_HEX);
        u.uRimIntensity.value = DEFAULT_RIM_INTENSITY * mat.userData.rimScale;
        u.uRimPower.value = DEFAULT_RIM_POWER;
        u.uTintColor.value.set('#ffffff');
        u.uTintAmount.value = 0;
        u.uExtraEmissiveColor.value.set('#ffffff');
        u.uExtraEmissive.value = 0;

        u.uHitFlashColor.value.set('#ffffff');
        u.uHitFlash.value = 0;

        u.uFrost.value = 0;
        u.uFrostColor.value.set('#a8e8ff');

        u.uBurn.value = 0;
        u.uBurnGlow.value = 0;
        u.uBurnColor.value.set('#ff5a12');
        u.uBurnOrigin.value.set(0, 0, 0);

        u.uCoat.value = 0;
        u.uCoatColor.value.set('#9c7e58');
        u.uCoatMetalness.value = 0;
        u.uCoatRoughness.value = 0.92;
        u.uCoatDrip.value = 0.85;
        u.uCoatDripSpeed.value = 0.35;

        u.uVeins.value = 0;
        u.uVeinColor.value.set('#58ff9a');
        u.uVeinGlow.value = 1.0;

        u.uElectric.value = 0;
        u.uElectricColor.value.set('#58c8ff');

        u.uHolo.value = 0;
        u.uHoloColor.value.set('#38f0e0');

        u.uDrain.value = 0;
        u.uDrainColor.value.set('#a8c8cc');

        u.uCrack.value = 0;
        u.uCrackColor.value.set('#e8f8ff');
        u.uCrackGlow.value = 1.0;
        u.uCrackScale.value = 5.4;
      }
    }
  }

  dispose() {
    for (const geo of Object.values(this._geos)) geo.dispose();
    for (const mat of this._materials) mat.dispose();
    this._materials.length = 0;
    this._entries.clear();
  }
}
