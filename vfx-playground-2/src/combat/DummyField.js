import { Box3, Group, MathUtils, Vector3 } from 'three';

import { settings } from '../config/settings.js';
import { disposeObject } from '../utils/dispose.js';
import { Dummy } from './Dummy.js';

const MODEL_URL = './models/dummy.fbx';
/** Mixamo exports in centimetres. */
const FBX_SCALE = 0.01;
/** Placement attempts to find a non-overlapping spot in the ring. */
const PLACEMENT_TRIES = 28;
const TAU = Math.PI * 2;

const _box = new Box3();
const _size = new Vector3();
const _center = new Vector3();
const _spot = new Vector3();
const _point = new Vector3();
const _delta = new Vector3();

/**
 * Field of rigged arena NPC enemies (`App#npcs`), ported to WebGPU/TSL.
 *
 * Keeps a ring of animated enemy targets around the caster at `settings.npcs`
 * distances, kills everyone within a spell's blast radius on `killInRadius`,
 * steps their ragdolls + dissolve shaders, and respawns cleared slots after
 * `settings.npcs.respawnDelay`.
 */
export class NpcField {
  /**
   * @param {import('../world/Environment.js').Environment} environment
   */
  constructor(environment) {
    this.environment = environment;

    this.group = new Group();
    this.group.name = 'Npcs';

    this.source = null;
    this.clip = null;
    this.scale = FBX_SCALE;
    this.offset = { x: 0, y: 0, z: 0 };
    this.forwardYaw = 0;

    /** @type {{ dummy: Dummy, wait: number }[]} */
    this.slots = [];
    this._anchor = new Vector3();
  }

  get loaded() {
    return this.source !== null;
  }

  /** How many NPCs are currently standing alive. */
  get aliveCount() {
    let count = 0;
    for (const slot of this.slots) if (slot.dummy.alive) count++;
    return count;
  }

  /* ------------------------------------------------------------------ */
  /* loading                                                             */
  /* ------------------------------------------------------------------ */

  /**
   * Load `./models/dummy.fbx`, normalise scale/grounding/forward once, and
   * spawn the initial ring of NPCs.
   *
   * @param {import('../loaders/AssetLoader.js').AssetLoader} assets
   */
  async load(assets) {
    const fbx = await assets.loadFBX(MODEL_URL);
    await assets.settled();

    fbx.scale.setScalar(FBX_SCALE);
    fbx.updateMatrixWorld(true);
    _box.setFromObject(fbx);
    _box.getSize(_size);

    this.scale = FBX_SCALE * (settings.npcs.height / Math.max(0.001, _size.y));

    fbx.scale.setScalar(this.scale);
    fbx.updateMatrixWorld(true);
    _box.setFromObject(fbx);
    _box.getCenter(_center);
    this.offset = { x: -_center.x, y: -_box.min.y, z: -_center.z };

    fbx.scale.setScalar(1);
    fbx.updateMatrixWorld(true);

    this.forwardYaw = measureForwardYaw(fbx);
    this.clip = (fbx.animations ?? [])[0] ?? null;
    if (!this.clip) console.warn('[NpcField] "dummy.fbx" carries no idle clip');

    this.source = fbx;
    this._resize(Math.max(0, Math.round(settings.npcs.count)));
    return this;
  }

  /* ------------------------------------------------------------------ */
  /* ring management                                                     */
  /* ------------------------------------------------------------------ */

  _make() {
    const dummy = new Dummy({
      source: this.source,
      clip: this.clip,
      scale: this.scale,
      offset: this.offset,
      forwardYaw: this.forwardYaw,
      environment: this.environment
    });
    this.group.add(dummy.root);
    return dummy;
  }

  _resize(count) {
    const target = Math.max(0, Math.round(count));
    while (this.slots.length < target) {
      const index = this.slots.length;
      const dummy = this._make();
      this._stand(dummy, index, target);
      this.slots.push({ dummy, wait: 0 });
    }
    while (this.slots.length > target) {
      this.slots.pop().dummy.dispose();
    }
  }

  /**
   * Place one NPC at an open ring position around `this._anchor` with varied
   * facing roughly toward the caster.
   *
   * When `sectorIndex` and `sectorCount` are provided (initial ring or reset),
   * angles are stratified around 360° starting ahead of the caster (`-Z`) so
   * the default third-person view immediately frames several targets.
   */
  _stand(dummy, sectorIndex = -1, sectorCount = 0) {
    const config = settings.npcs;
    const inner = Math.max(1.0, Math.min(config.minRadius, config.radius));
    const outer = Math.max(inner + 0.5, config.radius);
    const hasSector = sectorIndex >= 0 && sectorCount > 0;
    const sectorSpan = hasSector ? TAU / sectorCount : TAU;

    for (let attempt = 0; attempt < PLACEMENT_TRIES; attempt++) {
      let angle;
      if (hasSector && attempt < 10) {
        // Start sector 0 straight ahead (-Z, angle = PI) so front targets are always framed.
        const base = Math.PI + sectorIndex * sectorSpan;
        angle = base + (Math.random() - 0.5) * sectorSpan * 0.55;
      } else {
        angle = Math.random() * TAU;
      }

      // Bias front-most hero targets slightly closer to the sweet spot (~9.5..12.5 m)
      // while spreading the ring across [inner..outer].
      const tDist =
        hasSector && attempt === 0
          ? 0.22 + ((sectorIndex % 3) / 3) * 0.55 + Math.random() * 0.18
          : Math.sqrt(Math.random());
      const distance = MathUtils.lerp(inner, outer, MathUtils.clamp(tDist, 0, 1));

      _spot.set(
        this._anchor.x + Math.sin(angle) * distance,
        0,
        this._anchor.z + Math.cos(angle) * distance
      );
      if (attempt === PLACEMENT_TRIES - 1 || this._clear(_spot, dummy, config.separation)) break;
    }

    // Varied facing toward the caster so the crowd feels alive rather than robotic.
    const towardCaster = Math.atan2(this._anchor.x - _spot.x, this._anchor.z - _spot.z);
    const jitter = (Math.random() * 2 - 1) * (config.facingJitter ?? 0.45);
    dummy.place(_spot.x, _spot.z, towardCaster + jitter);
  }

  _clear(spot, self, separation) {
    const squared = separation * separation;
    for (const slot of this.slots) {
      const other = slot.dummy;
      if (other === self || other.state === 'gone') continue;
      const dx = other.position.x - spot.x;
      const dz = other.position.z - spot.z;
      if (dx * dx + dz * dz < squared) return false;
    }
    return true;
  }

  /** Respawn all NPCs immediately in a fresh ring around the caster. */
  reset() {
    const count = this.slots.length;
    for (let i = 0; i < count; i++) {
      this.slots[i].wait = 0;
      this._stand(this.slots[i].dummy, i, count);
    }
  }

  /* ------------------------------------------------------------------ */
  /* simulation                                                          */
  /* ------------------------------------------------------------------ */

  /**
   * @param {number} dt simulation delta
   * @param {import('three').Vector3} anchor caster position
   */
  update(dt, anchor) {
    const config = settings.npcs;
    if (!config.enabled || !this.source) return;

    this._anchor.copy(anchor);
    this._resize(config.count);

    for (const slot of this.slots) {
      const dummy = slot.dummy;
      dummy.update(dt, anchor);

      if (!dummy.finished) continue;
      slot.wait += dt;
      if (slot.wait < config.respawnDelay) continue;
      slot.wait = 0;
      this._stand(dummy);
    }
  }

  /* ------------------------------------------------------------------ */
  /* combat hits                                                         */
  /* ------------------------------------------------------------------ */

  /**
   * Kill every alive NPC within `radius` (XZ metres) of `centre`, throwing each
   * body radially outward from `centre` with lift, spin, and a brief hit flash.
   *
   * @param {{x: number, z: number}} centre spell cast point
   * @param {number} radius kill radius in metres (e.g. `zoneRadius + 0.6`)
   * @param {object} [options]
   * @param {{x: number, z: number}} [options.fallbackDir] fallback outward dir if dead-center
   * @param {number} [options.strength=1] spell hit strength scale
   * @param {string|import('three').Color} [options.flashColor]
   * @param {number} [options.flashIntensity]
   * @returns {number} number of NPCs killed by this call
   */
  killInRadius(centre, radius, options = {}) {
    const config = settings.npcs;
    const hit = config.hit;
    if (!config.enabled || !hit.enabled || !this.source) return 0;

    const squared = radius * radius;
    const strengthScale = MathUtils.clamp(0.85 + (options.strength ?? 1.0) * 0.2, 0.85, 1.3);
    const force = {
      impulse: hit.impulse * strengthScale,
      lift: hit.lift * strengthScale,
      spin: hit.spin
    };
    const killOpts = {
      flashColor: options.flashColor,
      flashIntensity: options.flashIntensity ?? hit.flashIntensity
    };

    let killed = 0;
    for (const slot of this.slots) {
      const dummy = slot.dummy;
      if (!dummy.alive) continue;

      _delta.set(dummy.position.x - centre.x, 0, dummy.position.z - centre.z);
      if (_delta.lengthSq() > squared) continue;

      if (_delta.lengthSq() < 1e-6) {
        if (options.fallbackDir) {
          _delta.set(options.fallbackDir.x, 0, options.fallbackDir.z);
        } else {
          _delta.set(centre.x - this._anchor.x, 0, centre.z - this._anchor.z);
        }
        if (_delta.lengthSq() < 1e-6) _delta.set(0, 0, -1);
      }
      _delta.normalize();

      if (dummy.kill(_delta.x, _delta.z, force, killOpts)) {
        killed++;
      }
    }

    return killed;
  }

  /** Return all alive NPCs sorted by proximity to `(x, z)`. */
  findTargets(x, z, radius, out = []) {
    out.length = 0;
    if (!settings.npcs.enabled) return out;

    const reach = radius + settings.npcs.bodyRadius;
    const squared = reach * reach;

    for (const slot of this.slots) {
      const dummy = slot.dummy;
      if (!dummy.alive) continue;
      const dx = dummy.position.x - x;
      const dz = dummy.position.z - z;
      const distance = dx * dx + dz * dz;
      if (distance > squared) continue;
      dummy._searchDistance = distance;
      out.push(dummy);
    }

    out.sort((a, b) => a._searchDistance - b._searchDistance);
    return out;
  }

  /** Return all non-gone bodies (standing or ragdolling) within `radius`. */
  findBodies(x, z, radius, out = []) {
    out.length = 0;
    if (!settings.npcs.enabled) return out;

    const reach = radius + settings.npcs.bodyRadius;
    const squared = reach * reach;

    for (const slot of this.slots) {
      const dummy = slot.dummy;
      if (dummy.state === 'gone') continue;
      const at = dummy.alive ? dummy.position : (dummy.bodyPoint(_point) ?? dummy.position);
      const dx = at.x - x;
      const dz = at.z - z;
      const distance = dx * dx + dz * dz;
      if (distance > squared) continue;
      dummy._searchDistance = distance;
      out.push(dummy);
    }

    out.sort((a, b) => a._searchDistance - b._searchDistance);
    return out;
  }

  /** Snapshot of all NPC states & world positions (useful for verification scripts). */
  getSnapshot() {
    return this.slots.map((slot, index) => {
      const d = slot.dummy;
      const body = d.alive ? d.position : (d.bodyPoint(_point) ?? d.position);
      return {
        index,
        state: d.state,
        dissolve: d.dissolve,
        x: body.x,
        y: body.y,
        z: body.z,
        spawnX: d.position.x,
        spawnZ: d.position.z
      };
    });
  }

  dispose() {
    for (const slot of this.slots) slot.dummy.dispose();
    this.slots.length = 0;
    if (this.source) disposeObject(this.source);
    this.source = null;
    this.clip = null;
    this.group.parent?.remove(this.group);
  }
}

export { NpcField as DummyField };

/** Derive the rig's own forward from its bind pose (LeftFoot -> LeftToeBase). */
function measureForwardYaw(root) {
  root.updateMatrixWorld(true);

  let foot = null;
  let toe = null;
  root.traverse((node) => {
    if (!node.isBone) return;
    const short = node.name.split(':').pop().replace(/^mixamorig/i, '');
    if (short === 'LeftFoot' && !foot) foot = node;
    else if (short === 'LeftToeBase' && !toe) toe = node;
  });
  if (!foot || !toe) return 0;

  const heel = foot.getWorldPosition(new Vector3());
  const tip = toe.getWorldPosition(new Vector3()).sub(heel).setY(0);
  return tip.lengthSq() > 1e-6 ? Math.atan2(tip.x, tip.z) : 0;
}
