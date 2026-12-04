import { Color, Matrix4, Quaternion, Vector3 } from 'three';
import { ExtraShot, DUMMY_NAMES } from './ExtraShot.js';
import { ParticleShape } from '../../particles/ParticleSystem.js';
import { settings } from '../../config/settings.js';
import { Easing, lerp, saturate, smoothstep } from '../../utils/math.js';
import { getColor } from '../../utils/color.js';
import { rng } from '../../utils/rng.js';
import {
  FloorMode,
  buildExtraCrystal,
  buildExtraFloorQuad,
  buildExtraTube,
  createExtraFloorMaterial,
  createExtraShellMaterial,
  createExtraSolidMaterial
} from '../../materials/shots/extra/ExtraKit.js';

/* -------------------------------------------------------------------------- */
/* 15 — Prism Array (`prism`)                                                  */
/*                                                                            */
/*   0.00-0.90s  a triangle lattice and a star are drawn on the floor         */
/*   0.40-1.30s  six crystals rise and orbit; a giant prism forms overhead    */
/*   1.30-2.30s  every crystal fires a beam into the prism, which charges     */
/*   2.30-3.30s  the prism splits the light into three rainbow beams that     */
/*               strike the dummies, 0.25s apart                              */
/*   3.50-4.10s  the crystals shatter into prismatic shards                   */
/*   4.10-5.60s  fade                                                         */
/* -------------------------------------------------------------------------- */
const DURATION = 5.6;
const T_FLOOR_END = 0.9;
const T_RISE = 0.4;
const T_FIRE = 1.3;
const T_SPLIT = [2.3, 2.55, 2.8];
const T_SHATTER = 3.5;
const CRYSTALS = 6;
const APEX = new Vector3(0, 3.7, 0);

const _m = new Matrix4();
const _p = new Vector3();
const _s = new Vector3();
const _q = new Quaternion();
const _d = new Vector3();
const _from = new Vector3();
const _to = new Vector3();
const _up = new Vector3(0, 1, 0);
const _hue = new Color();
const _hue2 = new Color();

export class PrismAbility extends ExtraShot {
  constructor(context) {
    super('prism', context, DURATION);
    this._crystalPos = Array.from({ length: CRYSTALS }, () => new Vector3());
  }

  build() {
    this.floorMesh = this.add(buildExtraFloorQuad(16), createExtraFloorMaterial(FloorMode.PRISM), 3);
    this.floorMesh.position.y = 0.02;

    // Crystals 0..5 orbit, instance 6 is the giant prism.
    this.crystalMat = createExtraSolidMaterial();
    this.crystalMesh = this.addInstanced(buildExtraCrystal(), this.crystalMat, CRYSTALS + 1, 10);

    // Inbound beams (crystal -> prism).
    this.inbound = [];
    for (let i = 0; i < CRYSTALS; i++) {
      const mat = createExtraShellMaterial();
      mat.uniforms.uStreaks.value = 4;
      mat.uniforms.uScroll.value = 2.5;
      mat.uniforms.uNoise.value = 0.5;
      mat.uniforms.uFadeBase.value = 0.05;
      mat.uniforms.uFadeTop.value = 0.05;
      mat.uniforms.uSeed.value = i * 1.7;
      const mesh = this.add(buildExtraTube({ radiusTop: 1, radiusBottom: 1, height: 1, radial: 10, heightSegs: 8 }), mat, 12);
      this.inbound.push({ mesh, mat });
    }

    // Outbound rainbow beams (prism -> dummy).
    this.outbound = DUMMY_NAMES.map((_, i) => {
      const mat = createExtraShellMaterial();
      mat.uniforms.uStreaks.value = 6;
      mat.uniforms.uScroll.value = 3.0;
      mat.uniforms.uNoise.value = 0.4;
      mat.uniforms.uFadeBase.value = 0.04;
      mat.uniforms.uFadeTop.value = 0.04;
      mat.uniforms.uSeed.value = 40 + i;
      const mesh = this.add(buildExtraTube({ radiusTop: 1, radiusBottom: 1, height: 1, radial: 16, heightSegs: 10 }), mat, 13);
      return { mesh, mat };
    });
  }

  buildParticles() {
    this.glow = this.ctx.particles.get('prism.glow', { capacity: 120, shape: ParticleShape.SOFT, additive: true });
    this.glow.uniforms.uGravity.value.set(0, 0, 0);
    this.glow.uniforms.uDrag.value = 2.0;
    this.shards = this.ctx.particles.get('prism.shards', { capacity: 1600, shape: ParticleShape.CHIP, additive: true });
    this.shards.uniforms.uGravity.value.set(0, -8, 0);
    this.shards.uniforms.uDrag.value = 0.5;
    this.dust = this.ctx.particles.get('prism.dust', { capacity: 1200, shape: ParticleShape.SOFT, additive: true });
    this.dust.uniforms.uGravity.value.set(0, 0.3, 0);
    this.dust.uniforms.uTurbulence.value = 1.0;
  }

  clearFx() {
    if (!this.floorMesh) return;
    this.floorMesh.visible = false;
    this.crystalMesh.visible = false;
    for (const b of this.inbound) b.mesh.visible = false;
    for (const b of this.outbound) b.mesh.visible = false;
  }

  scheduleHits() {
    DUMMY_NAMES.forEach((name, k) => this.hitDummy(name, T_SPLIT[k] + 0.08, 0.8, '#ffffff', 1.9, 0.3 * (k - 1)));
  }

  tick(t, dt, fade) {
    const cfg = settings.prism;
    const g = settings.global.glow;
    const cA = getColor(cfg.colorPrismA);
    const cB = getColor(cfg.colorPrismB);
    const cC = getColor(cfg.colorPrismC);
    const cCore = getColor(cfg.colorBeamCore);
    const cDeep = getColor(cfg.colorCrystalDeep);
    const sc = cfg.crystalScale;

    const rise = Easing.outBack(saturate((t - T_RISE) / 0.8));
    const shrink = 1 - Easing.inCubic(saturate((t - T_SHATTER) / 0.45));
    const charge = smoothstep(T_FIRE, T_SPLIT[0], t);
    const splitFlash = t >= T_SPLIT[0] ? Math.exp(-(t - T_SPLIT[0]) * 2.4) : 0;

    /* ---- floor ---- */
    const fu = this.floorMesh.material.uniforms;
    this.floorMesh.visible = t > 0.02 && fade > 0.003;
    fu.uShotTime.value = t;
    fu.uReveal.value = Easing.outCubic(saturate(t / T_FLOOR_END));
    fu.uRadius.value = cfg.orbitRadius * 1.55;
    fu.uIntensity.value = (0.8 + splitFlash * 0.7) * cfg.floorGlow * g * fade;
    fu.uColorA.value.copy(cA);
    fu.uColorB.value.copy(cB);
    fu.uColorC.value.copy(cC);

    /* ---- crystals ---- */
    this.crystalMesh.visible = rise > 0.001 && shrink > 0.001 && fade > 0.003;
    const orbitSpeed = 0.8 + charge * 1.4;
    for (let i = 0; i < CRYSTALS; i++) {
      const a = (i / CRYSTALS) * Math.PI * 2 + t * orbitSpeed;
      const r = cfg.orbitRadius;
      const y = lerp(-1.0, 2.1, Math.max(rise, 0)) + Math.sin(t * 2 + i) * 0.1;
      this._crystalPos[i].set(Math.cos(a) * r, y, Math.sin(a) * r);
      _q.setFromAxisAngle(_up, t * 2.2 + i);
      const k = Math.max(rise, 0) * shrink;
      _s.set(0.62 * sc * k, 1.9 * sc * k + 1e-4, 0.62 * sc * k);
      _m.compose(this._crystalPos[i], _q, _s);
      this.crystalMesh.setMatrixAt(i, _m);
    }
    {
      const apexIn = Easing.outCubic(saturate((t - 0.9) / 0.7));
      const k = apexIn * shrink * (1 + charge * 0.25 + splitFlash * 0.2);
      _q.setFromAxisAngle(_up, t * 1.2);
      _s.set(0.85 * sc * k, 2.2 * sc * k + 1e-4, 0.85 * sc * k);
      _m.compose(APEX, _q, _s);
      this.crystalMesh.setMatrixAt(CRYSTALS, _m);
    }
    this.crystalMesh.instanceMatrix.needsUpdate = true;
    {
      const u = this.crystalMat.uniforms;
      u.uShotTime.value = t;
      u.uIntensity.value = cfg.crystalGlow * (1.0 + charge * 0.6 + splitFlash * 0.8) * g * fade;
      u.uOpacity.value = Math.min(1, settings.global.opacity);
      u.uHueShift.value = 1.0;
      u.uColorCore.value.copy(cCore);
      u.uColorEdge.value.copy(cB);
      u.uColorDeep.value.copy(cDeep).lerp(cA, 0.25);
    }

    /* ---- inbound beams ---- */
    const beamOut = 1 - smoothstep(T_SHATTER - 0.2, T_SHATTER + 0.2, t);
    for (let i = 0; i < CRYSTALS; i++) {
      const b = this.inbound[i];
      const tt = t - T_FIRE - i * 0.05;
      const vis = tt < 0 ? 0 : beamOut * fade;
      b.mesh.visible = vis > 0.004;
      if (!b.mesh.visible) continue;
      const flicker = 0.75 + 0.25 * Math.sin(t * 40 + i * 5);
      this.placeBeam(b.mesh, this._crystalPos[i], APEX, 0.06 * cfg.beamWidth * (1 + charge * 1.0));
      const u = b.mat.uniforms;
      u.uShotTime.value = t;
      u.uReveal.value = Easing.outExpo(saturate(tt / 0.18));
      u.uIntensity.value = cfg.beamGlow * 0.9 * g * vis * flicker;
      _hue.setHSL((i / CRYSTALS + t * 0.05) % 1, 0.85, 0.62);
      u.uColorA.value.copy(cCore);
      u.uColorB.value.copy(_hue);
      u.uColorC.value.copy(cA);
    }

    /* ---- outbound rainbow beams ---- */
    this.outbound.forEach((b, i) => {
      const tt = t - T_SPLIT[i];
      const env = tt < 0 ? 0 : Math.exp(-Math.max(0, tt - 0.4) * 1.8);
      const vis = env * fade * beamOut;
      b.mesh.visible = vis > 0.004;
      if (!b.mesh.visible) return;
      const dp = this._dummiesXZ[DUMMY_NAMES[i]];
      _to.set(dp.x, 1.25, dp.z);
      const w = 0.15 * cfg.beamWidth * (1 + 0.7 * Math.exp(-tt * 5));
      this.placeBeam(b.mesh, APEX, _to, w);
      const u = b.mat.uniforms;
      u.uShotTime.value = t;
      u.uReveal.value = Easing.outExpo(saturate(tt / 0.14));
      u.uIntensity.value = cfg.beamGlow * 0.95 * g * vis;
      // each beam leans on a different part of the spectrum
      const base = [cA, cB, cC][i];
      const next = [cB, cC, cA][i];
      u.uColorA.value.copy(cCore);
      u.uColorB.value.copy(base);
      u.uColorC.value.copy(next);
    });

    /* ---- one-shots ---- */
    this.once('charge', T_FIRE, t, () => this._flare(APEX, 3.2, cA));
    this.once('split', T_SPLIT[0] - 0.05, t, () => {
      this.flash('#ffffff', 0.014, 0.3);
      this.ctx.shake?.add?.(0.07 * settings.global.explosionIntensity, 3.4, 20);
      this._flare(APEX, 5.2, cCore);
    });
    DUMMY_NAMES.forEach((name, i) => {
      this.once(`strike${i}`, T_SPLIT[i], t, () => {
        const dp = this._dummiesXZ[name];
        this.impact(dp.x, dp.z, { radius: 2.1, intensity: 0.8, shake: 0.06, colorA: ['#7ad0ff', '#ff7ae6', '#fff08a'][i], colorB: '#ffffff' });
        this._rainbowBurst(dp.x, 1.2, dp.z, 60, 4.0);
        this._flare(_p.set(dp.x, 1.25, dp.z), 2.6, [cA, cB, cC][i]);
      });
    });
    this.once('shatter', T_SHATTER, t, () => {
      this.flash('#ffe8ff', 0.015, 0.34);
      this.ctx.shake?.add?.(0.11 * settings.global.explosionIntensity, 3.2, 20);
      for (let i = 0; i < CRYSTALS; i++) {
        const c = this._crystalPos[i];
        this._rainbowBurst(c.x, c.y, c.z, 40, 5.0);
      }
      this._rainbowBurst(APEX.x, APEX.y, APEX.z, 160, 7.5);
      this._flare(APEX, 6.0, cCore);
    });

    /* ---- particles ---- */
    if (t > 0.9 && t < DURATION - 0.8) {
      this.emitRate(this.dust, 'dust', 50, t, dt, () => {
        const a = rng.random() * Math.PI * 2;
        const r = Math.sqrt(rng.random()) * cfg.orbitRadius * 1.4;
        _hue2.setHSL(rng.random(), 0.8, 0.65);
        return {
          position: _p.set(this.centre.x + Math.cos(a) * r, 0.2, this.centre.z + Math.sin(a) * r),
          direction: _d.set(0, 1, 0),
          speed: 0.8,
          spread: 0.5,
          size: 0.085,
          life: 3.0,
          tint: _hue2
        };
      });
    }
    this.glow.setGradient(cCore, cA, cB, cB);
    this.glow.uniforms.uGlow.value = cfg.shardGlow * 0.9 * g;
    this.shards.setGradient(cCore, cA, cB, cDeep);
    this.shards.uniforms.uGlow.value = cfg.shardGlow * 1.3 * g;
    this.dust.setGradient(cCore, cA, cB, cB);
    this.dust.uniforms.uGlow.value = cfg.shardGlow * 1.0 * g;

    /* ---- dummies ---- */
    DUMMY_NAMES.forEach((name, i) => {
      const holo = smoothstep(T_SPLIT[i] + 0.05, T_SPLIT[i] + 0.4, t) * (1 - smoothstep(T_SHATTER + 0.3, T_SHATTER + 1.6, t));
      this.ctx.dummies?.setStatus?.(name, 'holo', holo * 0.85, {});
      this.ctx.dummies?.setRim?.(name, '#' + [cA, cB, cC][i].getHexString(), 2.0 + holo * 1.5);
    });

    /* ---- runes + lights ---- */
    this.ctx.runes?.setGlow?.(cfg.colorPrismA, smoothstep(0.1, 0.7, t) * (1 - smoothstep(4.2, 5.4, t)) * 0.7);
    const li = cfg.lightIntensity;
    this.lights(
      dt,
      { x: 0, y: 1.0, z: 0, color: cfg.colorPrismA, intensity: smoothstep(0.1, 1.0, t) * 2.0 * li * fade * 4, distance: 15 },
      { x: 0, y: 3.4, z: 0, color: cfg.colorBeamCore, intensity: (charge * 3 + splitFlash * 6) * li * fade * 4, distance: 17 }
    );
  }

  _flare(pos, size, tint) {
    this.glow.emit(1, {
      position: _from.set(this.centre.x + pos.x, pos.y, this.centre.z + pos.z),
      direction: _d.set(0, 1, 0),
      speed: 0.05,
      spread: 0,
      size,
      life: 0.9,
      tint
    });
  }

  _rainbowBurst(x, y, z, count, speed) {
    for (let k = 0; k < count; k++) {
      _hue2.setHSL(rng.random(), 0.9, 0.62);
      this.shards.emit(1, {
        position: _p.set(this.centre.x + x, y, this.centre.z + z),
        radius: 0.3,
        direction: _d.set(0, 0.6, 0),
        speed,
        spread: 1.6,
        size: 0.2,
        life: 1.5,
        spin: 6,
        tint: _hue2
      });
    }
  }
}
