import { Color, Group, InstancedMesh, DynamicDrawUsage, Mesh, Quaternion, Vector3 } from 'three';
import { ShotAbility } from './ShotAbility.js';
import { DecalType } from '../../effects/GroundDecals.js';
import { LAYER } from '../../core/Layers.js';
import { settings } from '../../config/settings.js';
import { fxPost } from '../../core/FrameUniforms.js';
import { saturate, smoothstep } from '../../utils/math.js';

/** Where the three training dummies stand when the real ones are not available. */
export const DEFAULT_DUMMIES = {
  left: { x: -4.287, z: 2.475 },
  right: { x: 4.287, z: 2.475 },
  back: { x: 0.0, z: -4.95 }
};
export const DUMMY_NAMES = ['back', 'left', 'right'];

const _up = new Vector3(0, 1, 0);
const _dir = new Vector3();
const _q = new Quaternion();
const _pos = new Vector3();
const _colA = new Color('#ffffff');
const _colB = new Color('#ffffff');
const _shockA = new Color('#ffffff');
const _shockB = new Color('#ffffff');
const _flash = new Color('#ffffff');

/**
 * Base class for the five "extra" spells.
 *
 * It removes the boilerplate every shot repeats — the root group at the cast
 * centre, two pooled lights, one-shot events on the local clock, dummy hit
 * scheduling, floor-decal + shake + flash impacts, beam placement, clean-up —
 * so a spell file contains only what makes the spell *that* spell: its
 * timeline, its shapes and its colours.
 *
 * Subclass contract:
 *   - `build()`            create meshes with `this.add(...)` / `this.addInstanced(...)`
 *   - `buildParticles()`   optional, create shared particle systems
 *   - `scheduleHits()`     optional, call `this.hitDummy(...)` for each strike
 *   - `tick(t, dt, fade)`  per-frame; `fade` is 1 → 0 across the last second
 *   - `clearFx()`          optional, hide meshes / reset state between casts
 *
 * Determinism rule: never read the wall clock inside `tick`. Everything derives
 * from `t`, so the editor timeline can scrub to any instant and land on the
 * same frame.
 */
export class ExtraShot extends ShotAbility {
  constructor(id, context, duration) {
    super(id, context, duration);
    // Set after super(): `createShaders()` runs inside the base constructor.
    this._baseDuration = duration;
  }

  /* ---------------------------------------------------------------- */
  /* Ability hooks                                                     */
  /* ---------------------------------------------------------------- */

  createShaders() {
    this.root = new Group();
    this.root.name = `${this.element}Root`;
    this.root.layers.set(LAYER.VFX);
    this.group.add(this.root);

    this._disposables = [];
    this._fired = new Set();
    this.lightA = null;
    this.lightB = null;
    this._dummiesXZ = DEFAULT_DUMMIES;
    this.build();
    this.clearFx();
  }

  createParticles() {
    this.buildParticles();
  }

  onSpawn() {
    this.duration = this._baseDuration * settings.global.lifetime;
    this.root.position.copy(this.centre);
    this.lightA = this.ctx.lights.acquire();
    this.lightB = this.ctx.lights.acquire();
    this._fired.clear();
    this._acc = {};
    this._dummiesXZ = {
      back: this._localDummy('back'),
      left: this._localDummy('left'),
      right: this._localDummy('right')
    };
    this.clearFx();
    this.scheduleHits();
    this.afterSpawn();
  }

  onUpdate(t, dt) {
    // The last second is a fade-out of everything; `fade` is 1 until then.
    const fade = 1 - smoothstep(this._baseDuration - 1.0, this._baseDuration, t);
    this.tick(t, dt, fade);
  }

  onDestroy() {
    this.ctx.lights?.release?.(this.lightA);
    this.ctx.lights?.release?.(this.lightB);
    this.lightA = null;
    this.lightB = null;
    this.ctx.runes?.reset?.();
    this.ctx.dummies?.resetAll?.();
    fxPost.aberration = 0;
    this.clearFx();
  }

  dispose() {
    for (const d of this._disposables) d?.dispose?.();
    this._disposables.length = 0;
    super.dispose();
  }

  /* ---------------------------------------------------------------- */
  /* Subclass hooks (defaults are no-ops)                              */
  /* ---------------------------------------------------------------- */

  build() {}
  buildParticles() {}
  scheduleHits() {}
  afterSpawn() {}
  clearFx() {}
  tick(_t, _dt, _fade) {}

  /* ---------------------------------------------------------------- */
  /* Building helpers                                                  */
  /* ---------------------------------------------------------------- */

  /** Add a mesh under the cast root and remember its GPU resources. */
  add(geo, mat, renderOrder = 8) {
    const mesh = new Mesh(geo, mat);
    mesh.layers.set(LAYER.VFX);
    mesh.renderOrder = renderOrder;
    mesh.frustumCulled = false;
    this.root.add(mesh);
    this._disposables.push(geo, mat);
    return mesh;
  }

  /** Like `add`, for an `InstancedMesh` of `count` instances. */
  addInstanced(geo, mat, count, renderOrder = 8) {
    const mesh = new InstancedMesh(geo, mat, count);
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.layers.set(LAYER.VFX);
    mesh.renderOrder = renderOrder;
    mesh.frustumCulled = false;
    this.root.add(mesh);
    this._disposables.push(geo, mat);
    return mesh;
  }

  /** Stand a unit tube (radius 1, height 1, base at y = 0) along `from → to`. */
  placeBeam(mesh, from, to, radius) {
    _dir.subVectors(to, from);
    const len = Math.max(_dir.length(), 1e-4);
    _dir.divideScalar(len);
    mesh.position.copy(from);
    mesh.quaternion.copy(_q.setFromUnitVectors(_up, _dir));
    mesh.scale.set(radius, len, radius);
  }

  /* ---------------------------------------------------------------- */
  /* Timeline helpers                                                  */
  /* ---------------------------------------------------------------- */

  /** True exactly once per cast, the first frame `t >= time`. */
  once(id, time, t, fn) {
    if (t >= time && !this._fired.has(id)) {
      this._fired.add(id);
      fn();
    }
  }

  /** Dummy position relative to the cast centre. */
  _localDummy(name) {
    const root = this.ctx.dummies?.get?.(name);
    if (!root) return DEFAULT_DUMMIES[name];
    return { x: root.position.x - this.centre.x, z: root.position.z - this.centre.z };
  }

  /** Schedule an analytic hit on a dummy (the dummies resolve it on their own clock). */
  hitDummy(name, time, strength, flashColor, flashIntensity = 1.6, twist = 0.3) {
    const dp = this._dummiesXZ[name];
    const dist = Math.max(0.001, Math.hypot(dp.x, dp.z));
    this.ctx.dummies?.hit?.(name, {
      time,
      strength,
      dir: { x: dp.x / dist, z: dp.z / dist },
      stiffness: 95,
      damping: 0.27,
      twist,
      flashColor,
      flashIntensity
    });
  }

  /** Floor shockwave + camera shake at a dummy (or any local XZ point). */
  impact(x, z, { radius = 1.6, intensity = 0.6, shake = 0.06, colorA = '#ffffff', colorB = '#ffffff' } = {}) {
    _pos.set(this.centre.x + x, 0, this.centre.z + z);
    _shockA.set(colorA);
    _shockB.set(colorB);
    this.ctx.decals?.spawn?.(DecalType.SHOCKWAVE, _pos, {
      radius,
      life: 0.5,
      colorA: _shockA,
      colorB: _shockB,
      intensity,
      width: 0.1,
      growth: 0.4,
      height: 0.025
    });
    this.ctx.shake?.add?.(shake * settings.global.explosionIntensity, 4.2, 22);
  }

  /** Capped full-screen flash (the post pipeline clamps it further). */
  flash(color, amount = 0.014, time = 0.24) {
    _flash.set(color);
    this.ctx.flash?.trigger?.(_flash, amount * settings.global.explosionIntensity, time);
  }

  /** Drive the two pooled lights. Positions are cast-local. */
  lights(dt, a, b) {
    if (a && this.lightA) {
      _pos.set(this.centre.x + a.x, a.y, this.centre.z + a.z);
      _colA.set(a.color);
      this.ctx.lights.set(this.lightA, _pos, _colA, a.intensity, a.distance ?? 14, dt);
    }
    if (b && this.lightB) {
      _pos.set(this.centre.x + b.x, b.y, this.centre.z + b.z);
      _colB.set(b.color);
      this.ctx.lights.set(this.lightB, _pos, _colB, b.intensity, b.distance ?? 14, dt);
    }
  }

  /**
   * Fractional-rate emission driven by the local clock, so the number of
   * particles emitted by time `t` is identical on every run.
   */
  emitRate(system, key, rate, t, dt, makeParams) {
    this._acc ??= {};
    this._acc[key] = (this._acc[key] ?? 0) + rate * settings.global.emissionRate * dt;
    const n = Math.min(Math.floor(this._acc[key]), 160);
    this._acc[key] -= n;
    if (n > 0) system.emit(n, makeParams());
  }

  /** Reset per-cast accumulators. Call from `afterSpawn`. */
  resetEmitters() {
    this._acc = {};
  }
}

export { saturate };
