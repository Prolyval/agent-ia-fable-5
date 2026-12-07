import { Vector3 } from 'three';
import { Ability, AbilityPhase } from '../Ability.js';
import { ELEMENT_META } from '../../config/settings.js';
import { saturate } from '../../utils/math.js';

const _up = new Vector3(0, 1, 0);

/**
 * Base class for the 10 timed VFX shots.
 *
 * Unlike linear skillshots that advance a travel front, a shot is anchored at a
 * single cast point (`this.centre`) and driven purely by its own local clock
 * `this.t` (seconds since spawn). That makes deterministic seeking trivial:
 * stepping `dt = 1/60` from `t = 0` to any target time reproduces the exact
 * frame every time.
 *
 * Subclasses override `createShaders()`, `createParticles()`, `onSpawn()`,
 * `onUpdate(t, dt)` and `onDestroy()`.
 */
export class ShotAbility extends Ability {
  /**
   * @param {string} element  shot id in `ELEMENTS`
   * @param {object} context  shared VFX systems from `AbilityManager`
   * @param {number} [duration=6] lifetime in seconds
   */
  constructor(element, context, duration = 6) {
    super(element, context);
    /** Local simulation clock, seconds since `spawn()`. */
    this.t = 0;
    /** Total duration before this shot retires, seconds. */
    this.duration = duration;
    /** World-space target centre of the cast (on y = 0). */
    this.centre = new Vector3();
  }

  /** Primary accent colour declared in `ELEMENT_META` for this shot. */
  get accentColor() {
    return ELEMENT_META[this.element]?.accent ?? '#ffffff';
  }

  /**
   * Begin a cast. For far casts (`CastShape.ZONE`), `centre` lands at the far
   * end of `(origin, direction, distance)`. Showcase mode casts directly at
   * the origin with `distance = 0`.
   *
   * @param {THREE.Vector3} origin
   * @param {THREE.Vector3} direction
   * @param {number} distance
   */
  spawn(origin, direction, distance) {
    this.origin.set(origin.x, 0, origin.z);
    if (direction && direction.lengthSq() > 1e-6) {
      this.direction.copy(direction).setY(0).normalize();
    } else {
      this.direction.set(0, 0, 1);
    }
    this.side.crossVectors(this.direction, _up).normalize();
    this.length = Math.max(0, distance);

    this.centre.copy(this.origin).addScaledVector(this.direction, this.length);
    this.position.copy(this.centre);

    this.t = 0;
    this.age = 0;
    this.front = this.length;
    this.u = 0;
    this.lightBoost = 0;
    this.phase = AbilityPhase.IMPACT;

    this.group.visible = true;
    this.onSpawn();
  }

  /**
   * Advance the local clock and invoke `onUpdate(t, dt)`.
   * Finishes once `this.t > this.duration`.
   */
  update(dt) {
    if (!this.isActive) return;
    this.t += dt;
    this.age = this.t;
    this.u = this.duration > 0 ? saturate(this.t / this.duration) : 1;

    this.onUpdate(this.t, dt);

    if (this.t > this.duration) {
      this.phase = AbilityPhase.DONE;
    }
  }

  /** Per-frame shot hook driven by the local clock. */
  onUpdate(_t, _dt) {}
}
