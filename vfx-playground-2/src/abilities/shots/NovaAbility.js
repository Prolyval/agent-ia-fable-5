import { Vector3 } from 'three';
import { NovaShot } from './NovaShot.js';
import { DUMMY_NAMES } from './ExtraShot.js';
import { boltSeed, stepRand } from './StormShot.js';
import { ParticleShape } from '../../particles/ParticleSystem.js';
import { settings } from '../../config/settings.js';
import { Easing, lerp, saturate, smoothstep } from '../../utils/math.js';
import { getColor } from '../../utils/color.js';
import { rng } from '../../utils/rng.js';
import {
  FloorMode,
  buildExtraDome,
  buildExtraFloorQuad,
  createExtraFloorMaterial,
  createExtraShellMaterial
} from '../../materials/shots/extra/ExtraKit.js';
import {
  buildOrbSphere,
  buildRingBand,
  createOrbMaterial,
  createOrbitRingMaterial
} from '../../materials/shots/extra/NovaKit.js';

/* -------------------------------------------------------------------------- */
/* 23 — Nova Burst (`nova`)                                                    */
/*                                                                            */
/*   0.00-1.60s  an energy orb swells above the circle inside three spinning  */
/*               gyroscope rings; light is sucked in, arcs crawl its surface  */
/*   1.60-2.00s  compression: the orb and rings crush down, the frame darkens */
/*               with converging speed lines                                  */
/*   2.00s       NOVA: white impact frame, giant starburst, an expanding      */
/*               shock dome, floor speed-lines, bolts onto every dummy        */
/*   2.3-5.6s    the dome thins out, debris rains, fade                       */
/* -------------------------------------------------------------------------- */
const DURATION = 5.6;
const T_CRUSH = 1.6;
const T_NOVA = 2.0;
const RINGS = [
  { tilt: [0.3, 0, 0.2], spin: 2.4, r: 1.0, dashes: 6 },
  { tilt: [1.2, 0.6, 0], spin: -3.1, r: 1.18, dashes: 8 },
  { tilt: [-0.9, 1.1, 0.5], spin: 1.7, r: 1.36, dashes: 5 }
];

const _p = new Vector3();
const _d = new Vector3();
const _a = new Vector3();

export class NovaAbility extends NovaShot {
  constructor(context) {
    super('nova', context, DURATION);
  }

  build() {
    this.floorMesh = this.add(buildExtraFloorQuad(16), createExtraFloorMaterial(FloorMode.STORM), 3);
    this.floorMesh.position.y = 0.02;
    this.orbMat = createOrbMaterial();
    this.orb = this.add(buildOrbSphere(), this.orbMat, 12);
    this.orbits = RINGS.map((cfg) => {
      const mat = createOrbitRingMaterial();
      mat.uniforms.uDashes.value = cfg.dashes;
      const mesh = this.add(buildRingBand(1, 0.06, 160), mat, 13);
      return { mesh, mat, cfg };
    });
    this.domeMat = createExtraShellMaterial();
    this.domeMat.uniforms.uStreaks.value = 26;
    this.domeMat.uniforms.uScroll.value = 1.5;
    this.domeMat.uniforms.uNoise.value = 0.9;
    this.domeMat.uniforms.uFresnel.value = 1.4;
    this.domeMat.uniforms.uFadeBase.value = 0.02;
    this.domeMat.uniforms.uFadeTop.value = 0.1;
    this.dome = this.add(buildExtraDome({ radius: 1, radial: 56, rings: 20 }), this.domeMat, 9);
    this.buildStorm();
    this.buildScreen();
    this.orbFlare = this.addFlare();
    this.novaFlare = this.addFlare();
    this.floorRing = this.addRing(false);
    this.airRing = this.addRing(true);
    this.hitFlares = DUMMY_NAMES.map(() => this.addFlare());
  }

  buildParticles() {
    this.buildStormParticles('nova');
    this.motes = this.ctx.particles.get('nova.motes', { capacity: 1400, shape: ParticleShape.STREAK, additive: true, swirl: true, stretch: true });
    this.motes.uniforms.uSwirl.value = 3.5;
    this.motes.uniforms.uDrag.value = 0.3;
  }

  clearFx() {
    if (!this.orb) return;
    this.floorMesh.visible = false;
    this.orb.visible = false;
    this.dome.visible = false;
    for (const r of this.orbits) r.mesh.visible = false;
    this.hideScreen();
    this.clearStorm();
  }

  scheduleHits() {
    DUMMY_NAMES.forEach((name, k) => {
      this.hitDummy(name, T_NOVA + 0.1 + k * 0.03, 1.1, '#ffffff', 3.0, 0.5 * (k - 1));
    });
  }

  _colors(cfg) {
    return {
      core: cfg.colorCore,
      glow: cfg.colorNova,
      edge: cfg.colorDeep,
      streakA: cfg.colorNova,
      streakB: cfg.colorDeep,
      spark: cfg.colorSpark,
      ember: cfg.colorEmber,
      ink: cfg.colorInk
    };
  }

  tick(t, dt, fade) {
    const cfg = settings.nova;
    const g = settings.global.glow;
    const col = this._colors(cfg);
    this.beginStorm(t, 12);
    const st = this.step;
    const H = cfg.orbHeight;
    const fs = cfg.flareSize;

    const swell = Easing.outCubic(saturate(t / 1.4));
    const crush = Easing.inCubic(saturate((t - T_CRUSH) / (T_NOVA - T_CRUSH)));
    const pre = t < T_NOVA;
    const nova = t >= T_NOVA ? Math.exp(-(t - T_NOVA) * 2.2) : 0;

    /* ---- floor ---- */
    const fu = this.floorMesh.material.uniforms;
    this.floorMesh.visible = fade > 0.003;
    fu.uShotTime.value = t;
    fu.uReveal.value = Easing.outCubic(saturate(t / 1.0));
    fu.uRadius.value = 6.0;
    fu.uIntensity.value = (0.25 + swell * 0.25 + crush * 0.4 + nova * 0.8) * cfg.floorGlow * g * fade;
    fu.uColorA.value.set(col.core);
    fu.uColorB.value.set(col.glow);
    fu.uColorC.value.set(col.edge);

    /* ---- orb + gyroscope ---- */
    const size = cfg.orbSize * swell * (1 - crush * 0.7) * (1 + 0.04 * stepRand(1, st));
    this.orb.visible = pre && size > 0.01 && fade > 0.003;
    if (this.orb.visible) {
      this.orb.position.set(0, H, 0);
      this.orb.scale.setScalar(size);
      const u = this.orbMat.uniforms;
      u.uShotTime.value = t;
      u.uStep.value = st;
      u.uCore.value = 0.45 + crush * 1.2;
      u.uScroll.value = 1.5 + crush * 4;
      u.uIntensity.value = (0.8 + crush * 0.9) * cfg.orbGlow * g * fade;
      u.uColorCore.value.copy(getColor(cfg.colorCore));
      u.uColorA.value.copy(getColor(cfg.colorNova));
      u.uColorB.value.copy(getColor(cfg.colorDeep));
    }
    this.orbits.forEach((r, i) => {
      const k = smoothstep(0.2 + i * 0.15, 0.7 + i * 0.15, t);
      r.mesh.visible = pre && k > 0.01 && fade > 0.003;
      if (!r.mesh.visible) return;
      const s = cfg.orbSize * 1.6 * r.cfg.r * k * (1 - crush * 0.75);
      r.mesh.position.set(0, H, 0);
      r.mesh.rotation.set(r.cfg.tilt[0] + t * 0.4 * (i - 1), r.cfg.tilt[1] + t * r.cfg.spin * (1 + crush * 3), r.cfg.tilt[2]);
      r.mesh.scale.setScalar(s);
      const u = r.mat.uniforms;
      u.uShotTime.value = t;
      u.uStep.value = st;
      u.uSpeed.value = 1.0 + crush * 4;
      u.uIntensity.value = k * (1 + crush) * cfg.ringGlow * g * fade;
      u.uColorCore.value.copy(getColor(cfg.colorCore));
      u.uColorA.value.copy(getColor(cfg.colorNova));
    });
    this.setFlare(this.orbFlare, 0, H, 0, lerp(4, 12, crush) * fs, lerp(2, 3.5, crush) * fs,
      pre ? (swell * 0.35 + crush * 1.0) * cfg.flareGlow * g * fade : 0, t, col);

    // arcs crawling over the orb
    if (pre && swell > 0.2) {
      for (let j = 0; j < 3; j++) {
        if (stepRand(j, st) < 0.4) continue;
        const a0 = stepRand(j + 3, st) * Math.PI * 2;
        const e0 = (stepRand(j + 6, st) - 0.5) * 2;
        const a1 = a0 + 1.2 + stepRand(j + 9, st);
        const rr = size * 1.03;
        this.bolt(boltSeed(j, st),
          this.pt(Math.cos(a0) * rr * Math.cos(e0), H + Math.sin(e0) * rr, Math.sin(a0) * rr * Math.cos(e0)),
          this.pt(Math.cos(a1) * rr, H + (stepRand(j + 12, st) - 0.5) * rr, Math.sin(a1) * rr),
          0.05, 1.1, { levels: 4, jag: 0.3, branches: 1 });
      }
    }
    // light sucked into the orb
    if (pre && swell > 0.1) {
      this.emitRate(this.motes, 'motes', 120 * swell, t, dt, () => {
        const a = rng.random() * Math.PI * 2;
        const e = (rng.random() - 0.3) * 1.3;
        const r = 4 + rng.random() * 2;
        _p.set(Math.cos(a) * Math.cos(e) * r, H + Math.sin(e) * r, Math.sin(a) * Math.cos(e) * r);
        _d.set(-_p.x, H - _p.y, -_p.z).normalize();
        _p.x += this.centre.x;
        _p.z += this.centre.z;
        return {
          position: _p, anchor: _a.set(this.centre.x, H, this.centre.z), direction: _d,
          speed: r / 0.6, spread: 0.05, size: 0.06, life: 0.6, tint: getColor(cfg.colorSpark)
        };
      });
    }
    this.motes.setGradient(getColor(cfg.colorCore), getColor(cfg.colorSpark), getColor(cfg.colorNova), getColor(cfg.colorDeep));
    this.motes.uniforms.uGlow.value = 1.5 * g;

    /* ---- the nova ---- */
    {
      const tt = t - T_NOVA;
      const dk = saturate(tt / 0.7);
      this.dome.visible = tt >= 0 && dk < 1 && fade > 0.003;
      if (this.dome.visible) {
        const rad = cfg.domeRadius * Easing.outCubic(dk);
        this.dome.scale.set(rad, rad * 0.8, rad);
        const u = this.domeMat.uniforms;
        u.uShotTime.value = t;
        u.uReveal.value = 1;
        u.uIntensity.value = (1 - dk) * (1 - dk) * 1.1 * cfg.domeGlow * g * fade;
        u.uColorA.value.copy(getColor(cfg.colorCore));
        u.uColorB.value.copy(getColor(cfg.colorDeep));
        u.uColorC.value.copy(getColor(cfg.colorNova));
      }
      this.setFlare(this.novaFlare, 0, H, 0, 28 * fs, 9 * fs, nova * 1.3 * cfg.flareGlow * g * fade, t, col);
      const fk = saturate(tt / 0.85);
      this.setRing(this.floorRing, 0, 0.09, 0, 2 * cfg.domeRadius * 1.3, lerp(0.05, 0.95, Easing.outCubic(fk)), tt >= 0 ? (1 - fk) * 1.4 * cfg.ringGlow * g * fade : 0, t, col, 0.035);
      const ak = saturate(tt / 0.5);
      this.setRing(this.airRing, 0, H, 0, lerp(2, 24, Easing.outCubic(ak)), 0.6, tt >= 0 ? (1 - ak) * 1.3 * cfg.ringGlow * g * fade : 0, t, col, 0.07);
      this.radialStreaks(50, 0, 0, saturate(tt / 0.7), { count: 44, reach: cfg.domeRadius * 1.3, length: 3.2, width: 0.13, intensity: 1.7 });
      this.geyser(51, 0, 0, tt / 1.0, { count: 26, height: 7, radius: 0.5, lean: 1.4, width: 0.08, intensity: 1.4 });

      const build = smoothstep(T_CRUSH, T_NOVA, t) * (pre ? 1 : 0);
      const frame = tt >= 0 && tt < 0.35 ? 1 - tt / 0.35 : 0;
      this.setScreen(t, {
        lines: (build * 0.5 + frame) * cfg.impactFrame,
        vignette: build * 0.6 * cfg.impactFrame,
        flash: tt >= 0 && tt < 0.06 ? 0.45 * cfg.impactFrame : 0,
        inner: lerp(0.5, 0.18, build),
        focus: _p.set(0, H, 0),
        lineColor: pre ? '#b9a6ff' : '#ffffff',
        vignetteColor: '#040209',
        flashColor: '#f4f0ff'
      });
      this.aberration((nova * 3.0 + build * 0.9) * cfg.aberrationStrength);

      DUMMY_NAMES.forEach((name, k) => {
        const dp = this._dummiesXZ[name];
        const bt = tt - 0.1 - k * 0.03;
        if (bt >= 0 && bt < 0.45) {
          const e = bt < 0.05 ? 1.5 : Math.exp(-(bt - 0.05) * 6);
          this.bolt(boltSeed(70 + k, st), this.pt(0, H, 0), this.pt(dp.x, 1.3, dp.z), 0.2, e * 1.5, { levels: 6, jag: 0.22, branches: 3 });
        }
        const fl = bt >= 0 ? Math.exp(-bt * 4.5) : 0;
        this.setFlare(this.hitFlares[k], dp.x, 1.4, dp.z, 8 * fs, 2.6 * fs, fl * 1.1 * cfg.flareGlow * g * fade, t, col);
        this.once(`hit${k}`, T_NOVA + 0.1 + k * 0.03, t, () => {
          this.impact(dp.x, dp.z, { radius: 2.4, intensity: 0.9, shake: 0.06, colorA: cfg.colorNova, colorB: '#ffffff' });
          this.impactBurst(dp.x, 1.3, dp.z, 1.1, col);
        });
      });
      this.once('nova', T_NOVA, t, () => {
        this.flash('#f4f0ff', 0.024, 0.3);
        this.impact(0, 0, { radius: 7, intensity: 1.2, shake: 0.24, colorA: cfg.colorNova, colorB: '#ffffff' });
        this.impactBurst(0, H, 0, 3.0, col);
      });
    }

    this.endStorm(t, col);
    this.boltMat.uniforms.uIntensity.value = cfg.boltGlow * g * fade;
    this.streakMat.uniforms.uHeadPower.value = 1.4;
    this.paintParticles(col, g);

    /* ---- dummies ---- */
    DUMMY_NAMES.forEach((name) => {
      const e = smoothstep(T_NOVA + 0.1, T_NOVA + 0.2, t) * (1 - smoothstep(4.2, 5.2, t));
      this.ctx.dummies?.setStatus?.(name, 'electric', e, {});
      this.ctx.dummies?.setRim?.(name, cfg.colorNova, 2.0 + swell * 0.6 + e * 2.2);
    });

    /* ---- runes + lights ---- */
    this.ctx.runes?.setGlow?.(cfg.colorNova, (0.2 + swell * 0.35 + nova * 0.7) * fade);
    const li = cfg.lightIntensity;
    this.lights(
      dt,
      { x: 0, y: H, z: 0, color: cfg.colorNova, intensity: (pre ? (swell * 2.2 + crush * 3) : nova * 8) * li * fade * 4, distance: 18 },
      { x: 0, y: 0.8, z: 0, color: cfg.colorCore, intensity: nova * 5 * li * fade * 4, distance: 20 }
    );
  }
}
