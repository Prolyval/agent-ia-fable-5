import { Vector3 } from 'three';
import { StormShot, boltSeed, stepRand } from './StormShot.js';
import { DUMMY_NAMES } from './ExtraShot.js';
import { ParticleShape } from '../../particles/ParticleSystem.js';
import { settings } from '../../config/settings.js';
import { Easing, lerp, saturate, smoothstep } from '../../utils/math.js';
import { getColor } from '../../utils/color.js';
import { rng } from '../../utils/rng.js';
import {
  FloorMode,
  buildExtraFloorQuad,
  buildExtraTube,
  createExtraFloorMaterial,
  createExtraShellMaterial
} from '../../materials/shots/extra/ExtraKit.js';
import { buildHelixStrip, createStreakMaterial } from '../../materials/shots/extra/StormKit.js';

/* -------------------------------------------------------------------------- */
/* 18 — Storm Vortex (`cyclone`)                                               */
/*                                                                            */
/*   0.00-0.70s  wind gathers: floor crackles, first spiral bands appear      */
/*   0.30-2.90s  a cyclone funnel of speed-lined wind bands spins up; debris  */
/*               and sparks are sucked around it; lightning flickers inside   */
/*   1.30-2.60s  the dummies are dragged toward the eye                       */
/*   2.90-3.10s  the funnel collapses into a thin needle of light             */
/*   3.10s       BURST: starburst + chromatic ring; three bolts fall from the */
/*               top of the needle onto the dummies                           */
/*   3.30-5.60s  debris rains down, fade                                      */
/* -------------------------------------------------------------------------- */
const DURATION = 5.6;
const T_FUNNEL = 0.3;
const T_PULL = [1.3, 1.9, 2.4];
const T_COLLAPSE = 2.9;
const T_BURST = 3.1;
const BANDS = [
  { turns: 2.6, r0: 0.5, r1: 3.0, w: 0.75, phase: 0.0, spin: 2.6 },
  { turns: 3.2, r0: 0.4, r1: 2.6, w: 0.55, phase: 2.1, spin: 3.3 },
  { turns: 2.0, r0: 0.7, r1: 3.4, w: 0.9, phase: 4.2, spin: 2.0 },
  { turns: 3.8, r0: 0.3, r1: 2.2, w: 0.4, phase: 1.0, spin: 4.0 }
];

const _p = new Vector3();
const _d = new Vector3();
const _upDir = new Vector3(0, 1, 0);

export class CycloneAbility extends StormShot {
  constructor(context) {
    super('cyclone', context, DURATION);
  }

  build() {
    this.floorMesh = this.add(buildExtraFloorQuad(16), createExtraFloorMaterial(FloorMode.STORM), 3);
    this.floorMesh.position.y = 0.02;

    this.funnelMat = createExtraShellMaterial();
    this.funnelMat.uniforms.uStreaks.value = 18;
    this.funnelMat.uniforms.uScroll.value = 2.6;
    this.funnelMat.uniforms.uNoise.value = 1.0;
    this.funnelMat.uniforms.uFadeBase.value = 0.12;
    this.funnelMat.uniforms.uFadeTop.value = 0.4;
    this.funnelMesh = this.add(buildExtraTube({ radiusTop: 1, radiusBottom: 0.3, height: 1, radial: 48, heightSegs: 20 }), this.funnelMat, 9);

    this.bands = BANDS.map((b, i) => {
      const mat = createStreakMaterial();
      mat.uniforms.uLines.value = 18 + i * 4;
      mat.uniforms.uHeadPower.value = 0.6;
      const geo = buildHelixStrip({ turns: b.turns, r0: b.r0, r1: b.r1, height: 7, width: b.w, segs: 200, phase: b.phase });
      const mesh = this.add(geo, mat, 11 + i);
      return { mesh, mat, cfg: b };
    });

    this.buildStorm();
    this.burstFlare = this.addFlare();
    this.burstRing = this.addRing(true);
    this.burstFloorRing = this.addRing(false);
    this.hitFlares = DUMMY_NAMES.map(() => this.addFlare());
  }

  buildParticles() {
    this.buildStormParticles('cyclone');
    this.debris = this.ctx.particles.get('cyclone.debris', { capacity: 1400, shape: ParticleShape.CHIP, additive: false, swirl: true });
    this.debris.uniforms.uGravity.value.set(0, 0.6, 0);
    this.debris.uniforms.uSwirl.value = 3.2;
    this.debris.uniforms.uDrag.value = 0.6;
    this.motes = this.ctx.particles.get('cyclone.motes', { capacity: 1400, shape: ParticleShape.STREAK, additive: true, swirl: true, stretch: true });
    this.motes.uniforms.uGravity.value.set(0, 1.5, 0);
    this.motes.uniforms.uSwirl.value = 4.0;
    this.motes.uniforms.uDrag.value = 0.4;
  }

  clearFx() {
    if (!this.floorMesh) return;
    this.floorMesh.visible = false;
    this.funnelMesh.visible = false;
    for (const b of this.bands) b.mesh.visible = false;
    this.clearStorm();
  }

  scheduleHits() {
    // the pull: a light tug toward the eye (negative outward direction)
    DUMMY_NAMES.forEach((name, k) => {
      const dp = this._dummiesXZ[name];
      const dist = Math.max(0.001, Math.hypot(dp.x, dp.z));
      this.ctx.dummies?.hit?.(name, {
        time: T_PULL[k], strength: 0.35, dir: { x: -dp.x / dist, z: -dp.z / dist },
        stiffness: 60, damping: 0.3, twist: 0.6, flashColor: '#9fd8ff', flashIntensity: 1.2
      });
      this.hitDummy(name, T_BURST + 0.12 + k * 0.05, 1.0, '#ffffff', 2.6, 0.4 * (k - 1));
    });
  }

  _colors(cfg) {
    return {
      core: cfg.colorWindCore,
      glow: cfg.colorWind,
      edge: cfg.colorWindDeep,
      streakA: cfg.colorWind,
      streakB: cfg.colorWindDeep,
      spark: cfg.colorWindCore,
      ember: cfg.colorEmber,
      ink: cfg.colorDebris
    };
  }

  tick(t, dt, fade) {
    const cfg = settings.cyclone;
    const g = settings.global.glow;
    const col = this._colors(cfg);
    this.beginStorm(t, 12);
    const st = this.step;
    const R = cfg.funnelRadius / 3.0;
    const H = cfg.funnelHeight / 7.0;

    const spinUp = smoothstep(T_FUNNEL, T_FUNNEL + 1.0, t);
    const collapse = Easing.inCubic(saturate((t - T_COLLAPSE) / (T_BURST - T_COLLAPSE)));
    const gone = t >= T_BURST ? 1 : 0;
    const burst = t >= T_BURST ? Math.exp(-(t - T_BURST) * 2.6) : 0;
    const width = lerp(1, 0.08, collapse);

    /* ---- floor ---- */
    const fu = this.floorMesh.material.uniforms;
    this.floorMesh.visible = fade > 0.003;
    fu.uShotTime.value = t;
    fu.uReveal.value = Easing.outCubic(saturate(t / 0.8));
    fu.uRadius.value = cfg.funnelRadius * 1.9;
    fu.uIntensity.value = (0.4 + spinUp * 0.25 + burst * 1.2) * cfg.floorGlow * g * fade;
    fu.uColorA.value.set(col.core);
    fu.uColorB.value.set(col.glow);
    fu.uColorC.value.set(col.edge);

    /* ---- funnel body ---- */
    this.funnelMesh.visible = spinUp > 0.01 && !gone && fade > 0.003;
    if (this.funnelMesh.visible) {
      this.funnelMesh.scale.set(cfg.funnelRadius * width, cfg.funnelHeight * (1 + collapse * 0.4), cfg.funnelRadius * width);
      this.funnelMesh.rotation.y = -t * 3.0 * cfg.spinSpeed;
      const u = this.funnelMat.uniforms;
      u.uShotTime.value = t;
      u.uReveal.value = spinUp;
      u.uIntensity.value = 0.55 * cfg.windGlow * g * (1 + collapse * 1.5) * fade;
      u.uColorA.value.copy(getColor(col.core));
      u.uColorB.value.copy(getColor(col.edge));
      u.uColorC.value.copy(getColor(col.glow));
    }

    /* ---- wind bands ---- */
    this.bands.forEach((b, i) => {
      const k = smoothstep(T_FUNNEL + i * 0.12, T_FUNNEL + 0.6 + i * 0.12, t);
      b.mesh.visible = k > 0.01 && !gone && fade > 0.003;
      if (!b.mesh.visible) return;
      const breathe = 1 + 0.06 * Math.sin(t * 5 + i);
      b.mesh.scale.set(R * width * breathe, H * (1 + collapse * 0.4), R * width * breathe);
      b.mesh.rotation.y = -t * b.cfg.spin * cfg.spinSpeed;
      const u = b.mat.uniforms;
      u.uShotTime.value = t;
      u.uStep.value = st;
      u.uScroll.value = 6 + i * 1.5;
      u.uIntensity.value = 1.05 * k * cfg.windGlow * g * (1 + collapse * 1.2) * fade;
      u.uColorCore.value.copy(getColor(col.core));
      u.uColorA.value.copy(getColor(col.glow));
      u.uColorB.value.copy(getColor(col.edge));
    });

    /* ---- lightning inside the funnel ---- */
    if (spinUp > 0.3 && !gone) {
      for (let j = 0; j < 3; j++) {
        if (stepRand(j, st) < 0.45) continue;
        const a0 = stepRand(j + 2, st) * Math.PI * 2;
        const a1 = a0 + (stepRand(j + 4, st) - 0.5) * 2.5;
        const r0 = 0.3 * cfg.funnelRadius * width;
        const r1 = 0.8 * cfg.funnelRadius * width;
        this.bolt(boltSeed(30 + j, st),
          this.pt(Math.cos(a0) * r0, 0.4, Math.sin(a0) * r0),
          this.pt(Math.cos(a1) * r1, cfg.funnelHeight * (0.55 + 0.35 * stepRand(j + 6, st)), Math.sin(a1) * r1),
          0.11, 1.2 * spinUp, { levels: 5, jag: 0.3, branches: 2 });
      }
    }

    /* ---- the needle + bolts onto the dummies ---- */
    const top = cfg.funnelHeight * 1.2;
    if (t >= T_COLLAPSE && t < T_BURST + 0.25) {
      const e = t < T_BURST ? collapse : 1 - (t - T_BURST) / 0.25;
      this.bolt(boltSeed(60, st), this.pt(0, 0, 0), this.pt(0, top, 0), 0.25, 1.8 * e, { levels: 4, jag: 0.06, branches: 3 });
    }
    DUMMY_NAMES.forEach((name, k) => {
      const dp = this._dummiesXZ[name];
      const tt = t - (T_BURST + 0.1 + k * 0.05);
      if (tt >= 0 && tt < 0.4) {
        const e = tt < 0.05 ? 1.5 : Math.exp(-(tt - 0.05) * 6);
        this.bolt(boltSeed(70 + k, st), this.pt(0, top, 0), this.pt(dp.x, 1.3, dp.z), 0.2, e * 1.5, { levels: 6, jag: 0.22, branches: 3 });
      }
      const fl = tt >= 0 ? Math.exp(-tt * 5) : 0;
      this.setFlare(this.hitFlares[k], dp.x, 1.4, dp.z, 7 * cfg.flareSize, 2.6 * cfg.flareSize, fl * 1.1 * cfg.flareGlow * g * fade, t, col);
      this.once(`hit${k}`, T_BURST + 0.1 + k * 0.05, t, () => {
        this.impact(dp.x, dp.z, { radius: 2.2, intensity: 0.85, shake: 0.06, colorA: cfg.colorWind, colorB: '#ffffff' });
        this.impactBurst(dp.x, 1.3, dp.z, 0.9, col);
      });
    });

    /* ---- burst ---- */
    {
      const tt = t - T_BURST;
      this.setFlare(this.burstFlare, 0, top * 0.55, 0, 20 * cfg.flareSize, 6.5 * cfg.flareSize, burst * 1.7 * cfg.flareGlow * g * fade, t, col);
      const rk = saturate(tt / 0.6);
      this.setRing(this.burstRing, 0, top * 0.5, 0, lerp(3, 24, Easing.outCubic(rk)), 0.6, tt >= 0 ? (1 - rk) * 1.3 * cfg.ringGlow * g * fade : 0, t, col, 0.05);
      const fk = saturate(tt / 0.8);
      this.setRing(this.burstFloorRing, 0, 0.06, 0, 15, lerp(0.05, 0.92, Easing.outCubic(fk)), tt >= 0 ? (1 - fk) * 1.3 * cfg.ringGlow * g * fade : 0, t, col, 0.025);
      this.aberration(burst * 2.4 * cfg.aberrationStrength);
      this.once('burst', T_BURST, t, () => {
        this.flash('#eaf6ff', 0.02, 0.3);
        this.impact(0, 0, { radius: 5.5, intensity: 1.0, shake: 0.18, colorA: cfg.colorWind, colorB: '#ffffff' });
        this.impactBurst(0, top * 0.5, 0, 2.2, col);
        // the funnel's debris is flung outward
        this.debris.emit(Math.round(180 * settings.global.particleCount), {
          position: _p.set(this.centre.x, 2.5, this.centre.z), radius: 2.0,
          direction: _d.set(0, 0.5, 0), speed: 9, spread: 1.8, size: 0.3, life: 1.8, spin: 6,
          tint: getColor(col.ink)
        });
      });
    }

    /* ---- particles: debris and motes sucked into the spiral ---- */
    if (spinUp > 0.05 && !gone) {
      this.emitRate(this.debris, 'debris', 70 * cfg.debrisOpacity, t, dt, () => {
        const a = rng.random() * Math.PI * 2;
        const r = cfg.funnelRadius * (0.8 + rng.random() * 0.9);
        return {
          position: _p.set(this.centre.x + Math.cos(a) * r, 0.2, this.centre.z + Math.sin(a) * r),
          anchor: _d.set(this.centre.x, 0.2, this.centre.z),
          direction: _upDir,
          speed: 3.2, spread: 0.3, size: 0.2, life: 2.2, spin: 5, tint: getColor(col.ink)
        };
      });
      this.emitRate(this.motes, 'motes', 90 * cfg.windGlow, t, dt, () => {
        const a = rng.random() * Math.PI * 2;
        const r = cfg.funnelRadius * (0.5 + rng.random() * 0.8);
        return {
          position: _p.set(this.centre.x + Math.cos(a) * r, rng.random() * 2, this.centre.z + Math.sin(a) * r),
          anchor: _d.set(this.centre.x, 0, this.centre.z),
          direction: _upDir,
          speed: 4, spread: 0.2, size: 0.07, life: 1.4, tint: getColor(col.core)
        };
      });
    }
    this.debris.setGradient(getColor(col.ink), getColor(col.ink), getColor(col.ink), getColor(col.ink));
    this.debris.uniforms.uOpacity.value = cfg.debrisOpacity;
    this.motes.setGradient(getColor(col.core), getColor(col.glow), getColor(col.edge), getColor(col.edge));
    this.motes.uniforms.uGlow.value = 1.4 * cfg.windGlow * g;

    this.endStorm(t, col);
    this.boltMat.uniforms.uIntensity.value = cfg.boltGlow * g * fade;
    this.paintParticles(col, cfg.boltGlow * g);

    /* ---- dummies ---- */
    DUMMY_NAMES.forEach((name, k) => {
      const e = smoothstep(T_BURST + 0.1, T_BURST + 0.2, t) * (1 - smoothstep(4.4, 5.4, t));
      const pull = smoothstep(T_PULL[k], T_PULL[k] + 0.4, t) * (1 - smoothstep(T_BURST, T_BURST + 0.2, t));
      this.ctx.dummies?.setStatus?.(name, 'electric', e, {});
      this.ctx.dummies?.setRim?.(name, cfg.colorWind, 2.0 + pull * 1.0 + e * 2.0);
    });

    /* ---- runes + lights ---- */
    this.ctx.runes?.setGlow?.(cfg.colorWind, (0.25 + spinUp * 0.35 + burst * 0.6) * fade);
    const li = cfg.lightIntensity;
    const flick = 0.6 + 0.4 * stepRand(3, st);
    this.lights(
      dt,
      { x: 0, y: 2.0, z: 0, color: cfg.colorWind, intensity: (spinUp * 2.0 * flick * (1 - gone) + burst * 6) * li * fade * 4, distance: 16 },
      { x: 0, y: top * 0.6, z: 0, color: cfg.colorWindCore, intensity: (collapse * 3 * (1 - gone) + burst * 4) * li * fade * 4, distance: 18 }
    );
  }
}
