import { Matrix4, Quaternion, Vector3 } from 'three';
import { settings } from '../config/settings.js';

/**
 * Position-based dynamics (PBD) ragdoll solver for Mixamo's 25-bone skeleton.
 *
 * Predict -> project distance constraints, torso braces, limb hinge limits,
 * and ground plane -> derive post-projection velocities -> write joint
 * orientations back onto the skinned skeleton.
 */

/* -------------------------------------------------------------------- */
/* the rig                                                              */
/* -------------------------------------------------------------------- */

/** Joint, its parent, and the child it points at. Mixamo's 25-bone skeleton. */
const JOINTS = [
  ['Hips', null, 'Spine'],
  ['Spine', 'Hips', 'Spine1'],
  ['Spine1', 'Spine', 'Spine2'],
  ['Spine2', 'Spine1', 'Neck'],
  ['Neck', 'Spine2', 'Head'],
  ['Head', 'Neck', 'HeadTop_End'],
  ['HeadTop_End', 'Head', null],

  ['LeftShoulder', 'Spine2', 'LeftArm'],
  ['LeftArm', 'LeftShoulder', 'LeftForeArm'],
  ['LeftForeArm', 'LeftArm', 'LeftHand'],
  ['LeftHand', 'LeftForeArm', null],
  ['RightShoulder', 'Spine2', 'RightArm'],
  ['RightArm', 'RightShoulder', 'RightForeArm'],
  ['RightForeArm', 'RightArm', 'RightHand'],
  ['RightHand', 'RightForeArm', null],

  ['LeftUpLeg', 'Hips', 'LeftLeg'],
  ['LeftLeg', 'LeftUpLeg', 'LeftFoot'],
  ['LeftFoot', 'LeftLeg', 'LeftToeBase'],
  ['LeftToeBase', 'LeftFoot', 'LeftToe_End'],
  ['LeftToe_End', 'LeftToeBase', null],
  ['RightUpLeg', 'Hips', 'RightLeg'],
  ['RightLeg', 'RightUpLeg', 'RightFoot'],
  ['RightFoot', 'RightLeg', 'RightToeBase'],
  ['RightToeBase', 'RightFoot', 'RightToe_End'],
  ['RightToe_End', 'RightToeBase', null]
];

/** Inverse mass (lower = heavier torso/pelvis, higher = lighter limbs). */
const WEIGHTS = {
  Hips: 0.35,
  Spine: 0.45,
  Spine1: 0.5,
  Spine2: 0.5,
  Neck: 0.8,
  Head: 0.7,
  HeadTop_End: 0.9,
  LeftShoulder: 0.7,
  RightShoulder: 0.7,
  LeftUpLeg: 0.6,
  RightUpLeg: 0.6,
  LeftLeg: 0.9,
  RightLeg: 0.9
};
const DEFAULT_WEIGHT = 1.35;

/** Joint contact sphere multipliers used by `collideRagdolls`. */
const SIZES = {
  Hips: 1.4,
  Spine: 1.4,
  Spine1: 1.4,
  Spine2: 1.4,
  Neck: 0.8,
  Head: 1.35,
  HeadTop_End: 1,
  LeftShoulder: 1,
  RightShoulder: 1,
  LeftUpLeg: 1.25,
  RightUpLeg: 1.25,
  LeftLeg: 1,
  RightLeg: 1,
  LeftFoot: 0.85,
  RightFoot: 0.85,
  LeftToeBase: 0.6,
  RightToeBase: 0.6,
  LeftToe_End: 0.55,
  RightToe_End: 0.55,
  LeftArm: 0.9,
  RightArm: 0.9,
  LeftForeArm: 0.75,
  RightForeArm: 0.75,
  LeftHand: 0.65,
  RightHand: 0.65
};
const DEFAULT_SIZE = 1;

/** Extra constraints giving the torso and pelvis rigid shape. */
const BRACES = [
  ['Hips', 'Spine1'],
  ['Spine', 'Spine2'],
  ['Spine1', 'Neck'],
  ['Spine2', 'Head'],
  ['LeftUpLeg', 'RightUpLeg'],
  ['LeftUpLeg', 'Spine'],
  ['RightUpLeg', 'Spine'],
  ['LeftShoulder', 'RightShoulder'],
  ['LeftShoulder', 'Spine1'],
  ['RightShoulder', 'Spine1'],
  ['LeftArm', 'RightArm'],
  ['LeftArm', 'Spine1'],
  ['RightArm', 'Spine1']
];

/** Joint fold/extension limits: [root, hinge, tip, minFoldRatio]. */
const LIMITS = [
  ['LeftUpLeg', 'LeftLeg', 'LeftFoot', 0.42],
  ['RightUpLeg', 'RightLeg', 'RightFoot', 0.42],
  ['LeftArm', 'LeftForeArm', 'LeftHand', 0.38],
  ['RightArm', 'RightForeArm', 'RightHand', 0.38],
  ['Spine', 'Spine1', 'Spine2', 0.82],
  ['Hips', 'Spine', 'Spine1', 0.85]
];
const STRAIGHT = 0.995;

/** Joints whose full 3-DOF orientation is rebuilt from a 2-axis frame. */
const FRAMES = {
  Hips: ['Spine', 'LeftUpLeg', 'RightUpLeg'],
  Spine2: ['Neck', 'LeftShoulder', 'RightShoulder']
};

/** Fixed PBD simulation step. */
const STEP = 1 / 120;
/** Cap on substeps per frame. */
const MAX_STEPS = 5;

/* -------------------------------------------------------------------- */

const _v = new Vector3();
const _flow = new Vector3();
const _up = new Vector3();
const _right = new Vector3();
const _fwd = new Vector3();
const _dir = new Vector3();
const _cur = new Vector3();
const _q = new Quaternion();
const _qa = new Quaternion();
const _delta = new Quaternion();
const _basis = new Matrix4();

export class Ragdoll {
  /**
   * @param {Map<string, import('three').Bone>} bones
   * @param {object} [world]
   * @param {number} [world.groundY]
   * @param {Set<string>|null} [world.include]
   * @param {Set<string>|null} [world.collide]
   */
  constructor(bones, { groundY = 0, include = null, collide = null } = {}) {
    this.floor = groundY;
    this.buoyancy = 0;
    this._include = include;
    this._collide = collide;
    this.asleep = false;
    this._still = 0;
    this._accumulator = 0;

    this.index = new Map();
    this.px = [];
    this.py = [];
    this.pz = [];
    this.vx = [];
    this.vy = [];
    this.vz = [];
    this.w = [];
    this.grounded = [];
    this.prevX = [];
    this.prevY = [];
    this.prevZ = [];

    this.entries = [];
    this.constraints = [];
    this.limits = [];
    this.contacts = [];
    this.contactSize = [];

    this.hips = null;
    this._hipsParentInverse = new Matrix4();
    this._hipsParentQuat = new Quaternion();

    this._build(bones);
  }

  get valid() {
    return this.entries.length > 0 && this.hips !== null;
  }

  /* ------------------------------------------------------------------ */
  /* construction                                                        */
  /* ------------------------------------------------------------------ */

  _build(bones) {
    const world = new Map();

    for (const [name, parentName, aimName] of JOINTS) {
      const bone = bones.get(name);
      if (!bone) continue;
      if (this._include && !this._include.has(name)) continue;

      const position = bone.getWorldPosition(new Vector3());
      const index = this.px.length;

      this.index.set(name, index);
      this.px.push(position.x);
      this.py.push(position.y);
      this.pz.push(position.z);
      this.vx.push(0);
      this.vy.push(0);
      this.vz.push(0);
      this.w.push(WEIGHTS[name] ?? DEFAULT_WEIGHT);
      this.grounded.push(false);
      this.prevX.push(position.x);
      this.prevY.push(position.y);
      this.prevZ.push(position.z);
      world.set(name, position);

      this.entries.push({
        name,
        bone,
        index,
        parentName,
        aimName,
        rest: bone.getWorldQuaternion(new Quaternion()),
        aimLocal: new Vector3(),
        worldQuat: new Quaternion(),
        aimIndex: undefined,
        parent: null,
        staticParentQuat: null,
        frame: null
      });
    }

    if (!this.entries.length) return;

    const byName = new Map(this.entries.map((entry) => [entry.name, entry]));
    this.hips = byName.get('Hips') ?? this.entries[0];

    const hipsParent = this.hips.bone.parent;
    if (hipsParent) {
      hipsParent.updateWorldMatrix(true, false);
      this._hipsParentInverse.copy(hipsParent.matrixWorld).invert();
      hipsParent.getWorldQuaternion(this._hipsParentQuat);
    }

    for (const entry of this.entries) {
      entry.worldQuat.copy(entry.rest);

      const aim = entry.aimName ? world.get(entry.aimName) : null;
      if (aim) {
        _v.copy(aim).sub(world.get(entry.name));
        if (_v.lengthSq() > 1e-10) {
          entry.aimLocal.copy(_v).applyQuaternion(_qa.copy(entry.rest).invert()).normalize();
          entry.aimIndex = this.index.get(entry.aimName);
        } else {
          entry.aimIndex = undefined;
        }
      }

      const parentEntry = entry.bone.parent
        ? byName.get(stripNamespace(entry.bone.parent.name))
        : null;
      if (parentEntry && parentEntry !== entry) {
        entry.parent = parentEntry;
      } else {
        entry.staticParentQuat = entry.bone.parent
          ? entry.bone.parent.getWorldQuaternion(new Quaternion())
          : new Quaternion();
      }

      const frame = FRAMES[entry.name];
      if (frame && frame.every((name) => this.index.has(name))) {
        entry.frame = {
          up: this.index.get(frame[0]),
          left: this.index.get(frame[1]),
          right: this.index.get(frame[2]),
          restInverse: new Quaternion()
        };
        if (this._buildFrame(_q, entry, entry.frame)) entry.frame.restInverse.copy(_q).invert();
        else entry.frame = null;
      }
    }

    for (const entry of this.entries) {
      if (!entry.parentName) continue;
      const parent = this.index.get(entry.parentName);
      if (parent === undefined) continue;
      this._addConstraint(parent, entry.index, false);
    }
    for (const [a, b] of BRACES) {
      const ia = this.index.get(a);
      const ib = this.index.get(b);
      if (ia !== undefined && ib !== undefined) this._addConstraint(ia, ib, true);
    }

    for (const [root, hinge, tip, fold] of LIMITS) {
      const ia = this.index.get(root);
      const im = this.index.get(hinge);
      const ib = this.index.get(tip);
      if (ia === undefined || im === undefined || ib === undefined) continue;
      const span = this._distance(ia, im) + this._distance(im, ib);
      this.limits.push({ a: ia, b: ib, min: span * fold, max: span * STRAIGHT });
    }

    if (this._collide) {
      for (const [name, index] of this.index) {
        if (!this._collide.has(name)) continue;
        this.contacts.push(index);
        this.contactSize.push(SIZES[name] ?? DEFAULT_SIZE);
      }
    }

    let min = Infinity;
    let max = -Infinity;
    for (const y of this.py) {
      if (y < min) min = y;
      if (y > max) max = y;
    }
    this.height = Math.max(0.5, max - min);
  }

  _addConstraint(a, b, brace) {
    this.constraints.push({ a, b, rest: this._distance(a, b), brace });
  }

  _distance(a, b) {
    return Math.hypot(this.px[a] - this.px[b], this.py[a] - this.py[b], this.pz[a] - this.pz[b]);
  }

  _buildFrame(out, entry, frame) {
    _up.set(
      this.px[frame.up] - this.px[entry.index],
      this.py[frame.up] - this.py[entry.index],
      this.pz[frame.up] - this.pz[entry.index]
    );
    _right.set(
      this.px[frame.right] - this.px[frame.left],
      this.py[frame.right] - this.py[frame.left],
      this.pz[frame.right] - this.pz[frame.left]
    );

    if (_up.lengthSq() < 1e-10 || _right.lengthSq() < 1e-10) return false;
    _up.normalize();
    _fwd.crossVectors(_right, _up);
    if (_fwd.lengthSq() < 1e-10) return false;
    _fwd.normalize();
    _right.crossVectors(_up, _fwd).normalize();

    _basis.makeBasis(_right, _up, _fwd);
    out.setFromRotationMatrix(_basis);
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* impulses & external forces                                          */
  /* ------------------------------------------------------------------ */

  /**
   * Throw the body horizontally along unit `(x, z)` with vertical lift and
   * height-weighted torque (`spin`).
   */
  strike(x, z, config) {
    const hipsY = this.py[this.hips.index];
    const span = this.height;

    for (let i = 0; i < this.px.length; i++) {
      const above = (this.py[i] - hipsY) / span;
      const k = Math.max(0.15, 1 + config.spin * above);
      const jitter = 0.85 + Math.random() * 0.3;

      this.vx[i] = x * config.impulse * k * jitter;
      this.vz[i] = z * config.impulse * k * jitter;
      this.vy[i] = config.lift * (0.55 + Math.max(0, above)) * jitter;
    }

    this.asleep = false;
    this._still = 0;
  }

  shove(x, y, z) {
    for (let i = 0; i < this.px.length; i++) {
      this.vx[i] += x;
      this.vy[i] += y;
      this.vz[i] += z;
    }
    this.asleep = false;
    this._still = 0;
  }

  steer(field, grab, grabY = grab) {
    if (!this.valid) return;
    const kh = Math.min(1, Math.max(0, grab));
    const kv = Math.min(1, Math.max(0, grabY));
    if (kh <= 0 && kv <= 0) return;

    for (let i = 0; i < this.px.length; i++) {
      field(this.px[i], this.py[i], this.pz[i], _flow);
      this.vx[i] += (_flow.x - this.vx[i]) * kh;
      this.vy[i] += (_flow.y - this.vy[i]) * kv;
      this.vz[i] += (_flow.z - this.vz[i]) * kh;
    }

    this.asleep = false;
    this._still = 0;
  }

  repose() {
    if (this.valid) this._pose();
  }

  displace(x, y, z) {
    for (let i = 0; i < this.px.length; i++) {
      this.px[i] += x;
      this.py[i] += y;
      this.pz[i] += z;
      this.prevX[i] += x;
      this.prevY[i] += y;
      this.prevZ[i] += z;
    }
    this.asleep = false;
    this._still = 0;
  }

  centre(out) {
    if (!this.valid) return null;
    const i = this.hips.index;
    return out.set(this.px[i], this.py[i], this.pz[i]);
  }

  velocity(out) {
    if (!this.valid) return null;
    const i = this.hips.index;
    return out.set(this.vx[i], this.vy[i], this.vz[i]);
  }

  /* ------------------------------------------------------------------ */
  /* simulation                                                          */
  /* ------------------------------------------------------------------ */

  update(dt) {
    if (!this.valid || this.asleep || dt <= 0) return;

    const config = settings.npcs.ragdoll;

    this._accumulator += dt;
    let steps = 0;
    while (this._accumulator >= STEP && steps < MAX_STEPS) {
      this._accumulator -= STEP;
      steps++;
      this._step(STEP, config);
    }
    if (steps === 0) return;

    if (this._sleepy(dt, config)) return;
    this._pose();
  }

  _step(h, config) {
    const count = this.px.length;
    const gravity = config.gravity;
    const drag = Math.pow(Math.max(0, 1 - config.damping), h);
    const radius = config.radius;
    const iterations = Math.max(1, Math.round(config.iterations));
    const weight = 1 - Math.min(1, Math.max(0, this.buoyancy));

    for (let i = 0; i < count; i++) {
      this.vy[i] += gravity * weight * h;
      this.vx[i] *= drag;
      this.vy[i] *= drag;
      this.vz[i] *= drag;

      this.prevX[i] = this.px[i];
      this.prevY[i] = this.py[i];
      this.prevZ[i] = this.pz[i];

      this.px[i] += this.vx[i] * h;
      this.py[i] += this.vy[i] * h;
      this.pz[i] += this.vz[i] * h;
      this.grounded[i] = false;
    }

    for (let iteration = 0; iteration < iterations; iteration++) {
      this._solveConstraints(config);
      this._solveLimits();
      this._solveGround(radius);
    }

    const inverse = 1 / h;
    for (let i = 0; i < count; i++) {
      this.vx[i] = (this.px[i] - this.prevX[i]) * inverse;
      this.vy[i] = (this.py[i] - this.prevY[i]) * inverse;
      this.vz[i] = (this.pz[i] - this.prevZ[i]) * inverse;

      if (!this.grounded[i]) continue;
      const friction = Math.max(0, 1 - config.friction);
      this.vx[i] *= friction;
      this.vz[i] *= friction;
      if (this.vy[i] < 0) this.vy[i] = -this.vy[i] * config.bounce;
    }
  }

  _solveConstraints(config) {
    for (const constraint of this.constraints) {
      const { a, b, rest } = constraint;
      const stiffness = constraint.brace ? config.brace : 1;

      let dx = this.px[b] - this.px[a];
      let dy = this.py[b] - this.py[a];
      let dz = this.pz[b] - this.pz[a];
      const length = Math.hypot(dx, dy, dz);
      if (length < 1e-6) continue;

      const wa = this.w[a];
      const wb = this.w[b];
      const total = wa + wb;
      if (total < 1e-6) continue;

      const correction = ((length - rest) / length) * stiffness;
      dx *= correction;
      dy *= correction;
      dz *= correction;

      const ka = wa / total;
      const kb = wb / total;
      this.px[a] += dx * ka;
      this.py[a] += dy * ka;
      this.pz[a] += dz * ka;
      this.px[b] -= dx * kb;
      this.py[b] -= dy * kb;
      this.pz[b] -= dz * kb;
    }
  }

  _solveLimits() {
    for (const { a, b, min, max } of this.limits) {
      let dx = this.px[b] - this.px[a];
      let dy = this.py[b] - this.py[a];
      let dz = this.pz[b] - this.pz[a];
      const length = Math.hypot(dx, dy, dz);
      if (length < 1e-6) continue;

      const target = length < min ? min : length > max ? max : 0;
      if (target === 0) continue;

      const wa = this.w[a];
      const wb = this.w[b];
      const total = wa + wb;
      if (total < 1e-6) continue;

      const correction = (length - target) / length;
      dx *= correction;
      dy *= correction;
      dz *= correction;

      const ka = wa / total;
      const kb = wb / total;
      this.px[a] += dx * ka;
      this.py[a] += dy * ka;
      this.pz[a] += dz * ka;
      this.px[b] -= dx * kb;
      this.py[b] -= dy * kb;
      this.pz[b] -= dz * kb;
    }
  }

  _solveGround(radius) {
    const floor = this.floor + radius;
    for (let i = 0; i < this.px.length; i++) {
      if (this.py[i] >= floor) continue;
      this.py[i] = floor;
      this.grounded[i] = true;
    }
  }

  _sleepy(dt, config) {
    let fastest = 0;
    for (let i = 0; i < this.vx.length; i++) {
      const speed = Math.abs(this.vx[i]) + Math.abs(this.vy[i]) + Math.abs(this.vz[i]);
      if (speed > fastest) fastest = speed;
    }

    if (fastest > config.sleep) {
      this._still = 0;
      return false;
    }

    this._still += dt;
    if (this._still < 0.35) return false;

    this._pose();
    this.asleep = true;
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* back onto the skeleton                                              */
  /* ------------------------------------------------------------------ */

  _pose() {
    const hips = this.hips;

    _v.set(this.px[hips.index], this.py[hips.index], this.pz[hips.index]);
    hips.bone.position.copy(_v.applyMatrix4(this._hipsParentInverse));

    for (const entry of this.entries) {
      const parentQuat = entry.parent
        ? entry.parent.worldQuat
        : (entry.staticParentQuat ?? this._hipsParentQuat);

      _q.copy(parentQuat).multiply(entry.bone.quaternion);

      if (entry.frame) {
        if (this._buildFrame(_qa, entry, entry.frame)) {
          _q.copy(_qa).multiply(entry.frame.restInverse).multiply(entry.rest);
        }
      } else if (entry.aimIndex !== undefined) {
        _dir.set(
          this.px[entry.aimIndex] - this.px[entry.index],
          this.py[entry.aimIndex] - this.py[entry.index],
          this.pz[entry.aimIndex] - this.pz[entry.index]
        );
        if (_dir.lengthSq() > 1e-10) {
          _dir.normalize();
          _cur.copy(entry.aimLocal).applyQuaternion(_q).normalize();
          _delta.setFromUnitVectors(_cur, _dir);
          _q.premultiply(_delta);
        }
      }

      entry.worldQuat.copy(_q);
      entry.bone.quaternion.copy(_qa.copy(parentQuat).invert().multiply(_q));
    }
  }
}

/** `mixamorig:LeftArm` and `mixamorigLeftArm` are both `LeftArm`. */
export function stripNamespace(name) {
  return String(name).split(':').pop().replace(/^mixamorig/i, '');
}

/* -------------------------------------------------------------------- */
/* two bodies at once                                                    */
/* -------------------------------------------------------------------- */

export function collideRagdolls(a, b) {
  if (!a?.valid || !b?.valid) return false;
  if (!a.contacts.length || !b.contacts.length) return false;
  if (a.asleep && b.asleep) return false;

  const config = settings.npcs.slice.collide;
  if (!config.enabled) return false;
  const base = Math.max(0, config.radius);
  if (base <= 0) return false;

  const maxPush = Math.max(0, config.maxPush);
  const bounce = Math.max(0, config.bounce);
  const friction = Math.min(1, Math.max(0, config.friction));
  let touched = false;

  for (let ai = 0; ai < a.contacts.length; ai++) {
    const i = a.contacts[ai];
    const wa = a.asleep ? 0 : a.w[i];
    const ra = base * a.contactSize[ai];

    for (let bi = 0; bi < b.contacts.length; bi++) {
      const j = b.contacts[bi];
      const wb = b.asleep ? 0 : b.w[j];
      const total = wa + wb;
      if (total < 1e-6) continue;

      const reach = ra + base * b.contactSize[bi];
      let nx = b.px[j] - a.px[i];
      let ny = b.py[j] - a.py[i];
      let nz = b.pz[j] - a.pz[i];
      const squared = nx * nx + ny * ny + nz * nz;
      if (squared >= reach * reach) continue;

      const distance = Math.sqrt(squared);
      if (distance < 1e-6) {
        nx = 0;
        ny = 1;
        nz = 0;
      } else {
        const inverse = 1 / distance;
        nx *= inverse;
        ny *= inverse;
        nz *= inverse;
      }

      touched = true;

      const push = Math.min(reach - distance, maxPush);
      const ka = (wa / total) * push;
      const kb = (wb / total) * push;
      a.px[i] -= nx * ka;
      a.py[i] -= ny * ka;
      a.pz[i] -= nz * ka;
      b.px[j] += nx * kb;
      b.py[j] += ny * kb;
      b.pz[j] += nz * kb;

      let rvx = b.vx[j] - a.vx[i];
      let rvy = b.vy[j] - a.vy[i];
      let rvz = b.vz[j] - a.vz[i];
      const normal = rvx * nx + rvy * ny + rvz * nz;
      if (normal >= 0) continue;

      const impulse = (-(1 + bounce) * normal) / total;
      a.vx[i] -= nx * impulse * wa;
      a.vy[i] -= ny * impulse * wa;
      a.vz[i] -= nz * impulse * wa;
      b.vx[j] += nx * impulse * wb;
      b.vy[j] += ny * impulse * wb;
      b.vz[j] += nz * impulse * wb;

      rvx -= nx * normal;
      rvy -= ny * normal;
      rvz -= nz * normal;
      const slide = friction / total;
      a.vx[i] += rvx * slide * wa;
      a.vy[i] += rvy * slide * wa;
      a.vz[i] += rvz * slide * wa;
      b.vx[j] -= rvx * slide * wb;
      b.vy[j] -= rvy * slide * wb;
      b.vz[j] -= rvz * slide * wb;
    }
  }

  return touched;
}
