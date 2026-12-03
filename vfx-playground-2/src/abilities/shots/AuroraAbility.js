import { Color, Vector3 } from 'three';
import { ExtraShot, DUMMY_NAMES } from './ExtraShot.js';
import { ParticleShape } from '../../particles/ParticleSystem.js';
import { settings } from '../../config/settings.js';
import { Easing, lerp, saturate, smoothstep } from '../../utils/math.js';
import { getColor } from '../../utils/color.js';
import { rng } from '../../utils/rng.js';
import {
  FloorMode,
  buildExtraCurtain,
  buildExtraDome,
  buildExtraFloorQuad,
  buildExtraTube,
  createExtraFloorMaterial,
  createExtraShellMaterial
} from '../../materials/shots/extra/ExtraKit.js';

/* -------------------------------------------------------------------------- */
/* 14 — Aurora Veil (`aurora`)                                                 */
/*                                                                            */
/*   0.00-1.20s  ribbons of colour flow across the floor                      */
/*   0.30-1.90s  two layers of aurora curtains unfurl around the arena        */
/*   1.80-3.40s  light motes spiral upward; the curtains ripple               */
/*   2.60-3.40s  three shafts of aurora drop from the curtains onto the       */
/*               dummies, 0.3s apart                                          */
/*   3.20-4.60s  a shimmering dome closes over the arena                      */
/*   4.60-5.80s  curtains lift away and fade                                  */
/* -------------------------------------------------------------------------- */
const DURATION = 5.8;
const T_FLOOR_END = 1.2;
const T_CURTAIN = 0.3;
const T_BEAM = [2.6, 2.9, 3.2];
const T_DOME = 3.2;
const T_LIFT_START = 4.5;
const T_LIFT_END = 5.5;

const ARCS = 3;
const LAYERS = 2;

const _p = new Vector3();
const _d = new Vector3();
const _from = new Vector3();
const _to = new Vector3();
const _tint = new Color();

export class AuroraAbility extends ExtraShot {
  constructor(context) {
    super('aurora', context, DURATION);
  }

  build() {
    this.floorMesh = this.add(buildExtraFloorQuad(16), createExtraFloorMaterial(FloorMode.AURORA), 3);
    this.floorMesh.position.y = 0.02;

    // Curtains: LAYERS x ARCS strips bent around the arena.
    this.curtains = [];
    for (let l = 0; l < LAYERS; l++) {
      for (let a = 0; a < ARCS; a++) {
        const mat = createExtraShellMaterial();
        mat.uniforms.uStreaks.value = 9 + l * 5;
        mat.uniforms.uScroll.value = 0.45 + l * 0.2;
        mat.uniforms.uNoise.value = 0.9;
        mat.uniforms.uSeed.value = a * 4.1 + l * 7;
        mat.uniforms.uFadeBase.value = 0.18;
        mat.uniforms.uFadeTop.value = 0.55;
        const geo = buildExtraCurtain({
          radius: 1,
          arc: Math.PI * 2 / ARCS * 0.78,
          startAngle: (a / ARCS) * Math.PI * 2 + l * 0.9,
          height: 1,
          cols: 64,
          rows: 14
        });
        const mesh = this.add(geo, mat, 9 + l);
        this.curtains.push({ mesh, mat, layer: l, idx: a, delay: l * 0.25 + a * 0.12 });
      }
    }

    // Shafts onto dummies.
    this.beams = DUMMY_NAMES.map((_, i) => {
      const mat = createExtraShellMaterial();
      mat.uniforms.uStreaks.value = 7;
      mat.uniforms.uScroll.value = 2.2;
      mat.uniforms.uFadeBase.value = 0.1;
      mat.uniforms.uFadeTop.value = 0.12;
      mat.uniforms.uSeed.value = 21 + i;
      const mesh = this.add(buildExtraTube({ radiusTop: 1, radiusBottom: 1, height: 1, radial: 24, heightSegs: 14 }), mat, 12);
      return { mesh, mat };
    });

    this.domeMat = createExtraShellMaterial();
    this.domeMat.uniforms.uFresnel.value = 1.3;
    this.domeMat.uniforms.uStreaks.value = 16;
    this.domeMesh = this.add(buildExtraDome({ radius: 1, radial: 64, rings: 20 }), this.domeMat, 13);
  }

  buildParticles() {
    this.motes = this.ctx.particles.get('aurora.motes', { capacity: 1800, shape: ParticleShape.SOFT, additive: true, swirl: true });
    this.motes.uniforms.uGravity.value.set(0, 0.9, 0);
    this.motes.uniforms.uDrag.value = 0.5;
    this.motes.uniforms.uSwirl.value = 1.1;
    this.motes.uniforms.uTurbulence.value = 0.7;
    this.orbs = this.ctx.particles.get('aurora.orbs', { capacity: 80, shape: ParticleShape.SOFT, additive: true });
    this.orbs.uniforms.uGravity.value.set(0, 0, 0);
    this.orbs.uniforms.uDrag.value = 2.0;
  }

  clearFx() {
    if (!this.floorMesh) return;
    this.floorMesh.visible = false;
    this.domeMesh.visible = false;
    for (const c of this.curtains) c.mesh.visible = false;
    for (const b of this.beams) b.mesh.visible = false;
  }

  scheduleHits() {
    DUMMY_NAMES.forEach((name, k) => this.hitDummy(name, T_BEAM[k] + 0.1, 0.8, '#7affd0', 1.8, 0.3 * (k - 1)));
  }

  tick(t, dt, fade) {
    const cfg = settings.aurora;
    const g = settings.global.glow;
    const cGreen = getColor(cfg.colorGreen);
    const cCyan = getColor(cfg.colorCyan);
    const cViolet = getColor(cfg.colorViolet);
    const cPink = getColor(cfg.colorPink);

    /* ---- floor ---- */
    const fu = this.floorMesh.material.uniforms;
    this.floorMesh.visible = t > 0.02 && fade > 0.003;
    fu.uShotTime.value = t;
    fu.uReveal.value = Easing.outCubic(saturate(t / T_FLOOR_END));
    fu.uRadius.value = cfg.curtainRadius * 1.05;
    fu.uIntensity.value = 0.8 * cfg.floorGlow * g * fade;
    fu.uColorA.value.copy(cGreen);
    fu.uColorB.value.copy(cCyan);
    fu.uColorC.value.copy(cViolet);

    /* ---- curtains ---- */
    for (const c of this.curtains) {
      const tt = t - T_CURTAIN - c.delay;
      const grow = Easing.outCubic(saturate(tt / 1.3));
      const lift = smoothstep(T_LIFT_START, T_LIFT_END, t);
      c.mesh.visible = grow * (1 - lift) * fade > 0.004;
      if (!c.mesh.visible) continue;
      const radius = cfg.curtainRadius * (1 - 0.17 * c.layer);
      const ripple = 1 + 0.07 * Math.sin(t * 1.6 + c.idx * 2.1 + c.layer);
      const height = 6.4 * cfg.curtainHeight * (1 - 0.18 * c.layer) * ripple;
      c.mesh.scale.set(radius, height, radius);
      c.mesh.position.y = lift * 3.0 - 0.1;
      c.mesh.rotation.y = Math.sin(t * 0.55 + c.idx * 1.7) * 0.16 * (c.layer ? -1 : 1);
      const u = c.mat.uniforms;
      u.uShotTime.value = t;
      u.uReveal.value = grow;
      u.uIntensity.value = cfg.curtainGlow * 0.8 * g * (1 - lift) * fade;
      if (c.layer === 0) {
        u.uColorA.value.copy(cCyan);
        u.uColorB.value.copy(cGreen);
        u.uColorC.value.copy(cViolet);
      } else {
        u.uColorA.value.copy(cPink);
        u.uColorB.value.copy(cViolet);
        u.uColorC.value.copy(cCyan);
      }
    }

    /* ---- shafts onto dummies ---- */
    this.beams.forEach((b, i) => {
      const tt = t - T_BEAM[i];
      const env = tt < 0 ? 0 : Math.exp(-Math.max(0, tt - 0.35) * 2.0);
      b.mesh.visible = env * fade > 0.004;
      if (!b.mesh.visible) return;
      const dp = this._dummiesXZ[DUMMY_NAMES[i]];
      const ang = Math.atan2(dp.z, dp.x);
      _from.set(Math.cos(ang) * cfg.curtainRadius * 0.9, 6.2 * cfg.curtainHeight, Math.sin(ang) * cfg.curtainRadius * 0.9);
      _to.set(dp.x, 0.0, dp.z);
      const w = 0.3 * cfg.beamWidth * (1.0 + 0.5 * Math.exp(-tt * 4));
      this.placeBeam(b.mesh, _from, _to, w);
      const u = b.mat.uniforms;
      u.uShotTime.value = t;
      u.uReveal.value = Easing.outExpo(saturate(tt / 0.2));
      u.uIntensity.value = cfg.beamGlow * 0.85 * g * env * fade;
      _tint.set(i === 0 ? cfg.colorGreen : i === 1 ? cfg.colorCyan : cfg.colorPink);
      u.uColorA.value.set(1, 1, 1).lerp(_tint, 0.35);
      u.uColorB.value.copy(_tint);
      u.uColorC.value.copy(cViolet);
    });

    /* ---- dome ---- */
    {
      const tt = t - T_DOME;
      const grow = Easing.outCubic(saturate(tt / 0.9));
      const env = tt < 0 ? 0 : 1 - smoothstep(T_LIFT_START - 0.3, T_LIFT_END, t);
      this.domeMesh.visible = env * fade > 0.004;
      if (this.domeMesh.visible) {
        const r = lerp(1.5, cfg.curtainRadius * 1.02, grow);
        this.domeMesh.scale.set(r, r * 0.85, r);
        const u = this.domeMat.uniforms;
        u.uShotTime.value = t;
        u.uIntensity.value = 0.5 * cfg.curtainGlow * g * env * fade;
        u.uColorA.value.copy(cGreen);
        u.uColorB.value.copy(cCyan);
        u.uColorC.value.copy(cPink);
      }
    }

    /* ---- one-shots ---- */
    DUMMY_NAMES.forEach((name, i) => {
      this.once(`beam${i}`, T_BEAM[i], t, () => {
        const dp = this._dummiesXZ[name];
        this.impact(dp.x, dp.z, { radius: 2.0, intensity: 0.7, shake: 0.05, colorA: i === 1 ? '#3ad0ff' : '#3dffa0', colorB: '#ffffff' });
        this._orb(dp.x, 1.3, dp.z, 2.4, i === 0 ? cGreen : i === 1 ? cCyan : cPink);
      });
    });
    this.once('dome', T_DOME, t, () => {
      this.impact(0, 0, { radius: 5.0, intensity: 0.85, shake: 0.1, colorA: '#b05cff', colorB: '#3dffa0' });
      this.flash('#7affd0', 0.012, 0.3);
      this._orb(0, 2.6, 0, 4.6, cCyan);
    });
    this.once('curtains', 0.8, t, () => this.ctx.shake?.add?.(0.04 * settings.global.explosionIntensity, 2.4, 16));

    /* ---- particles ---- */
    if (t > 0.9 && t < DURATION - 1.0) {
      this.emitRate(this.motes, 'motes', (t > T_DOME ? 70 : 45) * cfg.moteGlow, t, dt, () => {
        const a = rng.random() * Math.PI * 2;
        const r = 1.0 + Math.sqrt(rng.random()) * cfg.curtainRadius * 0.9;
        const pick = rng.random();
        return {
          position: _p.set(this.centre.x + Math.cos(a) * r, 0.1, this.centre.z + Math.sin(a) * r),
          direction: _d.set(0, 1, 0),
          speed: 1.1,
          spread: 0.3,
          size: 0.1,
          life: 3.6,
          tint: pick < 0.4 ? cGreen : pick < 0.7 ? cCyan : pick < 0.88 ? cViolet : cPink
        };
      });
    }
    this.motes.setGradient(cCyan, cGreen, cViolet, cViolet);
    this.motes.uniforms.uGlow.value = cfg.moteGlow * 1.3 * g;
    this.orbs.setGradient(cCyan, cGreen, cViolet, cViolet);
    this.orbs.uniforms.uGlow.value = cfg.moteGlow * 1.0 * g;

    /* ---- dummies: holographic shimmer ---- */
    DUMMY_NAMES.forEach((name, i) => {
      const holo = smoothstep(T_BEAM[i] + 0.05, T_BEAM[i] + 0.5, t) * (1 - smoothstep(T_LIFT_START, T_LIFT_END + 0.2, t));
      this.ctx.dummies?.setStatus?.(name, 'holo', holo * 0.8, {});
      this.ctx.dummies?.setRim?.(name, '#' + cGreen.getHexString(), 2.0 + holo * 1.4);
    });

    /* ---- runes + lights ---- */
    this.ctx.runes?.setGlow?.(cfg.colorGreen, smoothstep(0.1, 0.8, t) * (1 - smoothstep(4.4, 5.6, t)) * 0.65);
    const li = cfg.lightIntensity;
    const swing = 0.5 + 0.5 * Math.sin(t * 1.3);
    this.lights(
      dt,
      { x: Math.cos(t * 0.7) * 2.5, y: 2.5, z: Math.sin(t * 0.7) * 2.5, color: cfg.colorGreen, intensity: smoothstep(0.3, 1.4, t) * (1.8 + swing) * li * fade * 4, distance: 16 },
      { x: -Math.cos(t * 0.7) * 2.5, y: 3.5, z: -Math.sin(t * 0.7) * 2.5, color: cfg.colorViolet, intensity: smoothstep(0.8, 1.8, t) * (1.6 + (1 - swing)) * li * fade * 4, distance: 16 }
    );
  }

  _orb(x, y, z, size, tint) {
    this.orbs.emit(1, {
      position: _p.set(this.centre.x + x, y, this.centre.z + z),
      direction: _d.set(0, 1, 0),
      speed: 0.1,
      spread: 0,
      size,
      life: 1.4,
      tint
    });
  }
}
