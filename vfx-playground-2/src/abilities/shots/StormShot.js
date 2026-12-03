import { Vector3 } from 'three';
import { ExtraShot } from './ExtraShot.js';
import { ParticleShape } from '../../particles/ParticleSystem.js';
import { settings } from '../../config/settings.js';
import { fxPost } from '../../core/FrameUniforms.js';
import { getColor } from '../../utils/color.js';
import { rng } from '../../utils/rng.js';
import {
  PointPool,
  RibbonBatch,
  buildStormQuad,
  createBoltMaterial,
  createFlareMaterial,
  createShockRingMaterial,
  createStreakMaterial,
  lightningPath
} from '../../materials/shots/extra/StormKit.js';

const _cam = new Vector3();
const _p = new Vector3();
const _d = new Vector3();

/** Stable integer hash for (id, step) → bolt seed. */
export function boltSeed(id, step) {
  return ((id * 7919) ^ (step * 104729) ^ 0x5bd1e995) >>> 0;
}

/** 0..1 pseudo-random from an integer — for stepped flicker. */
export function stepRand(id, step) {
  const s = Math.sin(id * 12.9898 + step * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Base for the three anime-impact spells (Raijin Descent, Flash Step, Storm
 * Vortex). Adds to `ExtraShot`:
 *
 *   - one lightning batch and one streak batch, rebuilt every frame
 *   - billboard flares and chromatic shock rings
 *   - shared spark / ember / ink-shard particle systems
 *   - a chromatic-aberration punch that decays on its own
 *
 * Per frame a subclass calls `beginStorm(t)`, draws with `bolt()` / `streak()`,
 * then `endStorm()`.
 */
export class StormShot extends ExtraShot {
  /* ---------------- building ---------------- */

  buildStorm() {
    this.pool = new PointPool(16384);
    this.bolts = new RibbonBatch(4096);
    this.boltMat = createBoltMaterial();
    this.boltMesh = this.add(this.bolts.geometry, this.boltMat, 15);
    this.streaks = new RibbonBatch(2048);
    this.streakMat = createStreakMaterial();
    this.streakMesh = this.add(this.streaks.geometry, this.streakMat, 14);
    this._quad = buildStormQuad();
    this._disposables.push(this._quad);
    this.flares = [];
    this.rings = [];
    this.step = 0;
  }

  addFlare() {
    const mat = createFlareMaterial();
    mat.uniforms.uSeed.value = this.flares.length * 3.3;
    const mesh = this.add(this._quad, mat, 20);
    mesh.visible = false;
    const f = { mesh, mat };
    this.flares.push(f);
    return f;
  }

  /** `billboard` rings face the camera; otherwise they lie on the floor. */
  addRing(billboard = false) {
    const mat = createShockRingMaterial();
    mat.uniforms.uSeed.value = this.rings.length * 5.1;
    const mesh = this.add(this._quad, mat, billboard ? 19 : 4);
    if (!billboard) mesh.rotation.x = -Math.PI / 2;
    mesh.visible = false;
    const r = { mesh, mat, billboard };
    this.rings.push(r);
    return r;
  }

  buildStormParticles(prefix) {
    this.sparks = this.ctx.particles.get(`${prefix}.sparks`, { capacity: 1600, shape: ParticleShape.STREAK, additive: true, stretch: true });
    this.sparks.uniforms.uGravity.value.set(0, -7, 0);
    this.sparks.uniforms.uDrag.value = 1.2;
    this.embers = this.ctx.particles.get(`${prefix}.embers`, { capacity: 800, shape: ParticleShape.STREAK, additive: true, stretch: true });
    this.embers.uniforms.uGravity.value.set(0, -5, 0);
    this.embers.uniforms.uDrag.value = 0.9;
    this.ink = this.ctx.particles.get(`${prefix}.ink`, { capacity: 900, shape: ParticleShape.CHIP, additive: false });
    this.ink.uniforms.uGravity.value.set(0, -9, 0);
    this.ink.uniforms.uDrag.value = 0.7;
  }

  clearStorm() {
    if (!this.boltMesh) return;
    for (const f of this.flares) f.mesh.visible = false;
    for (const r of this.rings) r.mesh.visible = false;
    this.bolts.begin();
    this.bolts.end();
    this.streaks.begin();
    this.streaks.end();
  }

  /* ---------------- per frame ---------------- */

  beginStorm(t, fps) {
    this.step = Math.floor(t * fps);
    this.pool.reset();
    const cam = this.ctx.camera;
    if (cam) _cam.copy(cam.position).sub(this.centre);
    else _cam.set(0, 5, 15);
    this.bolts.begin(_cam);
    this.streaks.begin(_cam);
  }

  endStorm(t, colors) {
    this.bolts.end();
    this.streaks.end();
    const bu = this.boltMat.uniforms;
    bu.uShotTime.value = t;
    bu.uStep.value = this.step;
    bu.uColorCore.value.copy(getColor(colors.core));
    bu.uColorGlow.value.copy(getColor(colors.glow));
    bu.uColorEdge.value.copy(getColor(colors.edge));
    const su = this.streakMat.uniforms;
    su.uShotTime.value = t;
    su.uStep.value = this.step;
    su.uColorCore.value.copy(getColor(colors.core));
    su.uColorA.value.copy(getColor(colors.streakA ?? colors.glow));
    su.uColorB.value.copy(getColor(colors.streakB ?? colors.edge));
    this.boltMesh.visible = this.bolts.n > 0;
    this.streakMesh.visible = this.streaks.n > 0;
  }

  /** Draw one lightning bolt (trunk + branches) between two cast-local points. */
  bolt(seed, a, b, width, intensity, opts = {}) {
    lightningPath(seed, a, b, opts, this.pool, (pts, branch) => {
      if (branch) this.bolts.addPolyline(pts, (s) => width * 0.55 * (1 - 0.8 * s), intensity * 0.75, seed % 97);
      else this.bolts.addPolyline(pts, (s) => width * (1 - 0.55 * s), intensity, seed % 97);
    });
  }

  /** Draw a streak along `pts` (tail first). */
  streak(pts, count, width, intensity, seed) {
    this.streaks.addPolyline(pts, (s) => width * (0.25 + 0.75 * s), intensity, seed, count);
  }

  /** Grab a pooled point. */
  pt(x, y, z) {
    return this.pool.get().set(x, y, z);
  }

  setFlare(f, x, y, z, w, h, intensity, t, colors) {
    f.mesh.visible = intensity > 0.004;
    if (!f.mesh.visible) return;
    f.mesh.position.set(x, y, z);
    if (this.ctx.camera) f.mesh.quaternion.copy(this.ctx.camera.quaternion);
    f.mesh.scale.set(w, h, 1);
    const u = f.mat.uniforms;
    u.uShotTime.value = t;
    u.uStep.value = this.step;
    u.uAspect.value = w / h;
    u.uIntensity.value = intensity;
    u.uColorCore.value.copy(getColor(colors.core));
    u.uColorA.value.copy(getColor(colors.glow));
    u.uColorB.value.copy(getColor(colors.edge));
  }

  /** `radius01` is the ring radius as a fraction of the quad's half-size. */
  setRing(r, x, y, z, size, radius01, intensity, t, colors, split = 0.03) {
    r.mesh.visible = intensity > 0.004;
    if (!r.mesh.visible) return;
    r.mesh.position.set(x, y, z);
    if (r.billboard && this.ctx.camera) r.mesh.quaternion.copy(this.ctx.camera.quaternion);
    r.mesh.scale.set(size, size, 1);
    const u = r.mat.uniforms;
    u.uShotTime.value = t;
    u.uStep.value = this.step;
    u.uRadius.value = radius01;
    u.uSplit.value = split;
    u.uIntensity.value = intensity;
    u.uColorA.value.copy(getColor(colors.glow));
    u.uColorB.value.copy(getColor(colors.edge));
  }

  /** Chromatic-aberration punch, `amount` already enveloped by the caller. */
  aberration(amount) {
    fxPost.aberration = Math.max(0, amount);
  }

  /** The anime impact: sparks, orange embers and black ink shards. */
  impactBurst(x, y, z, power, colors) {
    const s = settings.global.particleCount;
    const at = (dy) => _p.set(this.centre.x + x, y + dy, this.centre.z + z);
    this.sparks.emit(Math.round(70 * power * s), {
      position: at(0), radius: 0.3, direction: _d.set(0, 0.4, 0), speed: 11 * Math.sqrt(power),
      spread: 1.6, size: 0.12, life: 0.8, tint: getColor(colors.spark)
    });
    this.embers.emit(Math.round(26 * power * s), {
      position: at(0), radius: 0.2, direction: _d.set(0, 0.6, 0), speed: 8 * Math.sqrt(power),
      spread: 1.4, size: 0.09, life: 0.9, tint: getColor(colors.ember)
    });
    this.ink.emit(Math.round(34 * power * s), {
      position: at(-0.2), radius: 0.4, direction: _d.set(0, 0.8, 0), speed: 6.5 * Math.sqrt(power),
      spread: 1.3, size: 0.32, life: 1.3, spin: 8, tint: getColor(colors.ink)
    });
  }

  /** Keep the shared particle gradients on the spell's palette. */
  paintParticles(colors, glow) {
    const core = getColor(colors.core);
    const spark = getColor(colors.spark);
    const glowC = getColor(colors.glow);
    const edge = getColor(colors.edge);
    const ember = getColor(colors.ember);
    const ink = getColor(colors.ink);
    this.sparks.setGradient(core, spark, glowC, edge);
    this.sparks.uniforms.uGlow.value = 1.6 * glow;
    this.embers.setGradient(core, ember, ember, ember);
    this.embers.uniforms.uGlow.value = 1.4 * glow;
    this.ink.setGradient(ink, ink, ink, ink);
    this.ink.uniforms.uGlow.value = 1.0;
  }

  /** Ambient sparks drifting off a point (used for crawling electricity). */
  crackle(x, y, z, count, colors) {
    if (count <= 0) return;
    this.sparks.emit(count, {
      position: _p.set(this.centre.x + x, y, this.centre.z + z), radius: 0.5,
      direction: _d.set(0, 1, 0), speed: 3, spread: 1.5, size: 0.07, life: 0.4,
      tint: getColor(colors.spark)
    });
  }
}

export { rng };
