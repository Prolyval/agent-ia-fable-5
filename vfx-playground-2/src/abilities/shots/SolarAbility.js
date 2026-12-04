import { Vector3 } from 'three';
import { ExtraShot, DUMMY_NAMES } from './ExtraShot.js';
import { ParticleShape } from '../../particles/ParticleSystem.js';
import { settings } from '../../config/settings.js';
import { Easing, lerp, saturate, smoothstep } from '../../utils/math.js';
import { getColor } from '../../utils/color.js';
import { rng } from '../../utils/rng.js';
import {
  FloorMode,
  buildExtraDome,
  buildExtraFloorQuad,
  buildExtraTube,
  createExtraFloorMaterial,
  createExtraShellMaterial
} from '../../materials/shots/extra/ExtraKit.js';

/* -------------------------------------------------------------------------- */
/* 12 — Solar Judgment (`solar`)                                               */
/*                                                                            */
/*   0.00-0.80s  a golden sun-seal burns into the floor, rays turning         */
/*   0.60-2.80s  three runic halo bands rise and counter-rotate               */
/*   1.40-2.20s  three pillars of light fall, one per dummy, 0.3s apart       */
/*   2.70-3.10s  the verdict: a huge central pillar and a sun-dome burst      */
/*   3.10-4.60s  embers rise, bands thin out                                  */
/*   4.60-5.80s  fade                                                         */
/* -------------------------------------------------------------------------- */
const DURATION = 5.8;
const T_SEAL_END = 0.8;
const T_HALO_START = 0.6;
const T_STRIKE = [1.4, 1.7, 2.0]; // back, left, right
const T_VERDICT = 2.75;
const T_HALO_END = 4.4;

const HALOS = [
  { radius: 2.6, y: 0.4, rise: 1.6, height: 0.55, spin: 0.9, streaks: 14 },
  { radius: 3.6, y: 0.2, rise: 2.5, height: 0.8, spin: -0.65, streaks: 18 },
  { radius: 4.7, y: 0.1, rise: 3.5, height: 1.0, spin: 0.45, streaks: 22 }
];

const _p = new Vector3();
const _d = new Vector3();

export class SolarAbility extends ExtraShot {
  constructor(context) {
    super('solar', context, DURATION);
  }

  build() {
    this.floorMesh = this.add(buildExtraFloorQuad(16), createExtraFloorMaterial(FloorMode.SUN), 3);
    this.floorMesh.position.y = 0.02;

    // Halo bands: short wide tubes.
    this.halos = HALOS.map((h) => {
      const mat = createExtraShellMaterial();
      mat.uniforms.uFadeTop.value = 0.5;
      mat.uniforms.uFadeBase.value = 0.5;
      mat.uniforms.uStreaks.value = h.streaks;
      mat.uniforms.uScroll.value = 0.2;
      mat.uniforms.uNoise.value = 0.35;
      const mesh = this.add(buildExtraTube({ radiusTop: 1, radiusBottom: 1, height: 1, radial: 72, heightSegs: 4 }), mat, 9);
      return { mesh, mat, cfg: h };
    });

    // Pillars: 3 on the dummies + 1 verdict pillar (index 3).
    this.pillars = [0, 1, 2, 3].map((i) => {
      const mat = createExtraShellMaterial();
      mat.uniforms.uStreaks.value = i === 3 ? 12 : 8;
      mat.uniforms.uScroll.value = 1.8;
      mat.uniforms.uFadeTop.value = 0.25;
      mat.uniforms.uSeed.value = i * 3.7;
      const mesh = this.add(buildExtraTube({ radiusTop: 1, radiusBottom: 1, height: 1, radial: 36, heightSegs: 16 }), mat, 10);
      return { mesh, mat };
    });

    // Sun dome.
    this.domeMat = createExtraShellMaterial();
    this.domeMat.uniforms.uFresnel.value = 1.4;
    this.domeMat.uniforms.uStreaks.value = 20;
    this.domeMesh = this.add(buildExtraDome({ radius: 1, radial: 64, rings: 20 }), this.domeMat, 11);
  }

  buildParticles() {
    this.embers = this.ctx.particles.get('solar.embers', { capacity: 1600, shape: ParticleShape.SOFT, additive: true });
    this.embers.uniforms.uGravity.value.set(0, 1.4, 0);
    this.embers.uniforms.uDrag.value = 0.6;
    this.embers.uniforms.uTurbulence.value = 1.1;
    this.sparks = this.ctx.particles.get('solar.sparks', { capacity: 800, shape: ParticleShape.STREAK, additive: true, stretch: true });
    this.sparks.uniforms.uGravity.value.set(0, -6, 0);
    this.sparks.uniforms.uDrag.value = 0.9;
  }

  clearFx() {
    if (!this.floorMesh) return;
    this.floorMesh.visible = false;
    this.domeMesh.visible = false;
    for (const h of this.halos) h.mesh.visible = false;
    for (const p of this.pillars) p.mesh.visible = false;
  }

  scheduleHits() {
    DUMMY_NAMES.forEach((name, k) => this.hitDummy(name, T_STRIKE[k] + 0.08, 0.85, '#ffe08a', 1.9, 0.25 * (k - 1)));
  }

  tick(t, dt, fade) {
    const cfg = settings.solar;
    const g = settings.global.glow;
    const cGold = getColor(cfg.colorGold);
    const cHot = getColor(cfg.colorHot);
    const cAmber = getColor(cfg.colorAmber);
    const cHalo = getColor(cfg.colorHalo);

    /* ---- sun-seal floor ---- */
    const fu = this.floorMesh.material.uniforms;
    const verdictFlare = Math.exp(-Math.max(0, t - T_VERDICT) * 3.0) * (t >= T_VERDICT ? 1 : 0);
    this.floorMesh.visible = t > 0.02 && fade > 0.003;
    fu.uShotTime.value = t;
    fu.uReveal.value = Easing.outCubic(saturate(t / T_SEAL_END));
    fu.uRadius.value = cfg.sunRadius;
    fu.uIntensity.value = (0.6 + verdictFlare * 0.45) * cfg.floorGlow * g * fade;
    fu.uColorA.value.copy(cHot);
    fu.uColorB.value.copy(cGold);
    fu.uColorC.value.copy(cAmber);

    /* ---- halo bands ---- */
    for (const h of this.halos) {
      const k = saturate((t - T_HALO_START) / 0.9);
      const rise = Easing.outCubic(saturate((t - T_HALO_START) / (h.cfg.rise - T_HALO_START + 0.9)));
      const out = 1 - smoothstep(T_HALO_END - 0.8, T_HALO_END + 0.4, t);
      h.mesh.visible = k * out * fade > 0.003;
      if (!h.mesh.visible) continue;
      const r = h.cfg.radius * cfg.haloScale * (1 + verdictFlare * 0.12);
      h.mesh.scale.set(r, h.cfg.height * (0.4 + 0.6 * k), r);
      h.mesh.position.y = h.cfg.y + rise * h.cfg.rise;
      h.mesh.rotation.y = t * h.cfg.spin;
      const u = h.mat.uniforms;
      u.uShotTime.value = t;
      u.uIntensity.value = cfg.haloGlow * 0.95 * g * k * out * fade;
      u.uColorA.value.copy(cHalo);
      u.uColorB.value.copy(cGold);
      u.uColorC.value.copy(cHot);
    }

    /* ---- strike pillars ---- */
    for (let i = 0; i < 3; i++) {
      const p = this.pillars[i];
      const tt = t - T_STRIKE[i];
      const env = tt < 0 ? 0 : Math.exp(-Math.max(0, tt - 0.25) * 2.2);
      const vis = env * fade;
      p.mesh.visible = vis > 0.004;
      if (!p.mesh.visible) continue;
      const dp = this._dummiesXZ[DUMMY_NAMES[i]];
      const w = cfg.pillarScale * (0.45 + 0.25 * Math.exp(-tt * 3.0)) * lerp(1.0, 0.7, saturate(tt / 1.2));
      p.mesh.position.set(dp.x, 0, dp.z);
      p.mesh.scale.set(w, 14, w);
      const u = p.mat.uniforms;
      u.uShotTime.value = t;
      u.uReveal.value = Easing.outExpo(saturate(tt / 0.16));
      u.uIntensity.value = cfg.pillarGlow * 0.85 * g * vis;
      u.uColorA.value.copy(cHot);
      u.uColorB.value.copy(cGold);
      u.uColorC.value.copy(cAmber);
    }

    // verdict pillar
    {
      const p = this.pillars[3];
      const tt = t - T_VERDICT;
      const env = tt < 0 ? 0 : Math.exp(-Math.max(0, tt - 0.3) * 1.7);
      const vis = env * fade;
      p.mesh.visible = vis > 0.004;
      if (p.mesh.visible) {
        const w = cfg.pillarScale * (0.85 + 0.6 * Math.exp(-tt * 4.0)) * lerp(1.0, 0.5, saturate(tt / 1.6));
        p.mesh.position.set(0, 0, 0);
        p.mesh.scale.set(w, 20, w);
        const u = p.mat.uniforms;
        u.uShotTime.value = t;
        u.uReveal.value = Easing.outExpo(saturate(tt / 0.12));
        u.uIntensity.value = cfg.pillarGlow * 0.9 * g * vis;
        u.uColorA.value.copy(cHot);
        u.uColorB.value.copy(cHalo);
        u.uColorC.value.copy(cGold);
      }
    }

    /* ---- sun dome ---- */
    {
      const tt = t - T_VERDICT;
      const grow = Easing.outCubic(saturate(tt / 0.55));
      const env = tt < 0 ? 0 : 1 - smoothstep(0.3, 1.9, tt);
      this.domeMesh.visible = env * fade > 0.004;
      if (this.domeMesh.visible) {
        const r = lerp(0.6, cfg.sunRadius * 1.05, grow);
        this.domeMesh.scale.set(r, r * 0.9, r);
        const u = this.domeMat.uniforms;
        u.uShotTime.value = t;
        u.uIntensity.value = cfg.domeOpacity * 0.45 * g * env * fade;
        u.uColorA.value.copy(cHot);
        u.uColorB.value.copy(cGold);
        u.uColorC.value.copy(cAmber);
      }
    }

    /* ---- one-shots ---- */
    DUMMY_NAMES.forEach((name, i) => {
      this.once(`strike${i}`, T_STRIKE[i], t, () => {
        const dp = this._dummiesXZ[name];
        this.impact(dp.x, dp.z, { radius: 2.0, intensity: 0.75, shake: 0.06, colorA: '#ffb02e', colorB: '#fff4c8' });
        this._sparkBurst(dp.x, dp.z, 70, 1.0);
        this.flash('#ffd27a', 0.01, 0.18);
      });
    });
    this.once('verdict', T_VERDICT, t, () => {
      this.impact(0, 0, { radius: 4.6, intensity: 0.95, shake: 0.13, colorA: '#ffc84a', colorB: '#ffffff' });
      this.flash('#fff0c0', 0.016, 0.34);
      this._sparkBurst(0, 0, 140, 1.8);
    });

    /* ---- particles ---- */
    if (t > 0.9 && t < DURATION - 0.9) {
      const rate = (t < T_VERDICT ? 30 : 95) * cfg.emberGlow;
      this.emitRate(this.embers, 'embers', rate, t, dt, () => {
        const a = rng.random() * Math.PI * 2;
        const r = Math.sqrt(rng.random()) * cfg.sunRadius * 0.85;
        return {
          position: _p.set(this.centre.x + Math.cos(a) * r, 0.1, this.centre.z + Math.sin(a) * r),
          direction: _d.set(0, 1, 0),
          speed: 0.7,
          spread: 0.35,
          size: 0.1,
          life: 3.0,
          tint: cGold
        };
      });
    }
    this.embers.setGradient(cHot, cGold, cAmber, cAmber);
    this.embers.uniforms.uGlow.value = cfg.emberGlow * 1.2 * g;
    this.sparks.setGradient(cHot, cGold, cAmber, cAmber);
    this.sparks.uniforms.uGlow.value = cfg.emberGlow * 1.4 * g;

    /* ---- dummies: burning gold ---- */
    DUMMY_NAMES.forEach((name, i) => {
      const burn = smoothstep(T_STRIKE[i] + 0.05, T_STRIKE[i] + 0.4, t) * (1 - smoothstep(4.4, 5.6, t));
      this.ctx.dummies?.setStatus?.(name, 'burn', burn * 0.85, {});
      this.ctx.dummies?.setRim?.(name, '#' + cGold.getHexString(), 2.0 + burn * 1.5);
    });

    /* ---- runes + lights ---- */
    this.ctx.runes?.setGlow?.(cfg.colorGold, smoothstep(0.1, 0.6, t) * (1 - smoothstep(4.4, 5.6, t)) * 0.7);
    const li = cfg.lightIntensity;
    const strike = Math.max(...T_STRIKE.map((ts) => (t >= ts ? Math.exp(-(t - ts) * 3) : 0)));
    this.lights(
      dt,
      { x: 0, y: 1.0, z: 0, color: cfg.colorGold, intensity: (smoothstep(0.1, 0.9, t) * 2.0 + strike * 2.5) * li * fade * 4, distance: 15 },
      { x: 0, y: 3.2, z: 0, color: cfg.colorHot, intensity: verdictFlare * 3 * li * fade * 4, distance: 18 }
    );
  }

  _sparkBurst(x, z, count, power) {
    this.sparks.emit(count, {
      position: _p.set(this.centre.x + x, 0.4, this.centre.z + z),
      radius: 0.4,
      direction: _d.set(0, 1, 0),
      speed: 7 * power,
      spread: 1.1,
      size: 0.13,
      life: 1.1,
      tint: getColor(settings.solar.colorHot)
    });
  }
}
