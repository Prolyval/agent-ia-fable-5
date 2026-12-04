import { Vector3 } from 'three';
import { NovaShot } from './NovaShot.js';
import { DUMMY_NAMES } from './ExtraShot.js';
import { boltSeed, stepRand } from './StormShot.js';
import { settings } from '../../config/settings.js';
import { Easing, lerp, saturate, smoothstep } from '../../utils/math.js';
import { getColor } from '../../utils/color.js';
import { rng } from '../../utils/rng.js';
import { FloorMode, buildExtraFloorQuad, createExtraFloorMaterial } from '../../materials/shots/extra/ExtraKit.js';
import { buildRingBand, createOrbitRingMaterial } from '../../materials/shots/extra/NovaKit.js';

/* -------------------------------------------------------------------------- */
/* 19 — Solaris Lance (`solaris`)                                              */
/*                                                                            */
/*   0.00-1.10s  a star ignites above the circle: starburst + long anamorphic */
/*               streak, two gyroscope halos, golden sparks pulled into it    */
/*   1.15/1.35/1.55s  three lances of light fire from the star, one per dummy */
/*               — each impact erupts in a fountain of golden streaks         */
/*   2.25s       the star dives into the ground                               */
/*   2.40s       SUPERNOVA: a giant golden geyser, floor speed-lines, impact  */
/*               frame with radial lines and a white flash                    */
/*   2.6-5.6s    gold dust settles, fade                                      */
/* -------------------------------------------------------------------------- */
const DURATION = 5.6;
const T_LANCE = [1.15, 1.35, 1.55];
const LANCE_TRAVEL = 0.08;
const T_DIVE = 2.25;
const T_NOVA = 2.4;

const _p = new Vector3();
const _d = new Vector3();

export class SolarisAbility extends NovaShot {
  constructor(context) {
    super('solaris', context, DURATION);
  }

  build() {
    this.floorMesh = this.add(buildExtraFloorQuad(16), createExtraFloorMaterial(FloorMode.SUN), 3);
    this.floorMesh.position.y = 0.02;
    this.halos = [0, 1].map((i) => {
      const mat = createOrbitRingMaterial();
      mat.uniforms.uDashes.value = 5 + i * 3;
      const mesh = this.add(buildRingBand(1, 0.07, 128), mat, 18);
      return { mesh, mat };
    });
    this.buildStorm();
    this.buildScreen();
    this.starFlare = this.addFlare();
    this.novaFlare = this.addFlare();
    this.hitFlares = DUMMY_NAMES.map(() => this.addFlare());
    this.hitRings = DUMMY_NAMES.map(() => this.addRing(false));
    this.novaRing = this.addRing(false);
    this.novaRingB = this.addRing(true);
  }

  buildParticles() {
    this.buildStormParticles('solaris');
  }

  clearFx() {
    if (!this.floorMesh) return;
    this.floorMesh.visible = false;
    for (const h of this.halos) h.mesh.visible = false;
    this.hideScreen();
    this.clearStorm();
  }

  scheduleHits() {
    DUMMY_NAMES.forEach((name, k) => {
      this.hitDummy(name, T_LANCE[k] + LANCE_TRAVEL, 0.9, '#fff2c0', 2.4, 0.3);
      this.hitDummy(name, T_NOVA + 0.08 + k * 0.03, 1.0, '#ffffff', 2.8, 0.5 * (k - 1));
    });
  }

  _colors(cfg) {
    return {
      core: cfg.colorCore,
      glow: cfg.colorGold,
      edge: cfg.colorAmber,
      streakA: cfg.colorGold,
      streakB: cfg.colorAmber,
      spark: cfg.colorGold,
      ember: cfg.colorAmber,
      ink: cfg.colorInk
    };
  }

  tick(t, dt, fade) {
    const cfg = settings.solaris;
    const g = settings.global.glow;
    const col = this._colors(cfg);
    this.beginStorm(t, 12);
    const st = this.step;

    const charge = smoothstep(0.0, 1.1, t);
    const dive = Easing.inCubic(saturate((t - T_DIVE) / (T_NOVA - T_DIVE)));
    const H = cfg.starHeight * (1 - dive);
    const starOn = t < T_NOVA;
    const nova = t >= T_NOVA ? Math.exp(-(t - T_NOVA) * 2.4) : 0;
    const fs = cfg.flareSize;

    /* ---- floor ---- */
    const fu = this.floorMesh.material.uniforms;
    this.floorMesh.visible = fade > 0.003;
    fu.uShotTime.value = t;
    fu.uReveal.value = Easing.outCubic(saturate(t / 1.0));
    fu.uRadius.value = 6.5;
    fu.uIntensity.value = (0.25 + charge * 0.3 + nova * 0.35) * cfg.floorGlow * g * fade;
    fu.uColorA.value.set(col.core);
    fu.uColorB.value.set(col.glow);
    fu.uColorC.value.set(col.edge);

    /* ---- the star ---- */
    const throb = 1 + 0.12 * stepRand(1, st);
    const starI = starOn ? (0.25 + charge * 1.1) * throb * (1 + dive * 0.8) : 0;
    this.setFlare(this.starFlare, 0, H, 0, lerp(4, 16, charge) * fs, lerp(2, 5, charge) * fs, starI * cfg.starGlow * g * fade, t, col);
    this.starFlare.mat.uniforms.uRays.value = 10;
    this.starFlare.mat.uniforms.uStreak.value = 1.4;

    this.halos.forEach((h, i) => {
      h.mesh.visible = starOn && charge > 0.05 && fade > 0.003;
      if (!h.mesh.visible) return;
      const s = (1.0 + i * 0.55) * (0.4 + charge * 0.6) * (1 - dive * 0.7);
      h.mesh.position.set(0, H, 0);
      h.mesh.rotation.set(0.9 + i * 0.7, t * (1.6 - i * 3.1), 0.4 - i * 0.8);
      h.mesh.scale.set(s, s, s);
      const u = h.mat.uniforms;
      u.uShotTime.value = t;
      u.uStep.value = st;
      u.uSpeed.value = 1.2 + i * 0.6;
      u.uIntensity.value = charge * 1.2 * cfg.starGlow * g * fade;
      u.uColorCore.value.copy(getColor(col.core));
      u.uColorA.value.copy(getColor(col.glow));
    });

    // golden motes pulled into the star
    if (t < T_LANCE[0]) {
      this.emitRate(this.sparks, 'pull', 110 * charge, t, dt, () => {
        const a = rng.random() * Math.PI * 2;
        const e = (rng.random() - 0.3) * 1.2;
        const r = 3.5 + rng.random() * 1.5;
        _p.set(Math.cos(a) * Math.cos(e) * r, cfg.starHeight + Math.sin(e) * r, Math.sin(a) * Math.cos(e) * r);
        _d.set(-_p.x, cfg.starHeight - _p.y, -_p.z).normalize();
        _p.x += this.centre.x;
        _p.z += this.centre.z;
        return { position: _p, radius: 0.1, direction: _d, speed: r / 0.5, spread: 0.02, size: 0.06, life: 0.5, tint: getColor(col.glow) };
      });
    }

    /* ---- the lances ---- */
    DUMMY_NAMES.forEach((name, k) => {
      const dp = this._dummiesXZ[name];
      const tt = t - T_LANCE[k];
      const travel = saturate(tt / LANCE_TRAVEL);
      const hold = tt < LANCE_TRAVEL ? 1 : Math.exp(-(tt - LANCE_TRAVEL) * 7);
      if (tt >= 0 && tt < 0.7) {
        const sx = 0, sy = cfg.starHeight, sz = 0;
        const ex = dp.x, ey = 1.35, ez = dp.z;
        const hx = lerp(sx, ex, travel), hy = lerp(sy, ey, travel), hz = lerp(sz, ez, travel);
        const tail = saturate((tt - LANCE_TRAVEL) / 0.35);
        const pts = [];
        for (let j = 0; j <= 6; j++) {
          const s = lerp(tail, 1, j / 6);
          pts.push(this.pt(lerp(sx, hx, s), lerp(sy, hy, s), lerp(sz, hz, s)));
        }
        this.streak(pts, pts.length, 0.32 * cfg.lanceWidth, 1.9 * hold * cfg.lanceGlow, k * 3.1);
        this.bolt(boltSeed(10 + k, st), this.pt(sx, sy, sz), this.pt(hx, hy, hz), 0.06, 1.1 * hold, { levels: 5, jag: 0.12, branches: 2 });
      }
      // eruption at the dummy
      const er = (tt - LANCE_TRAVEL) / 1.2;
      this.geyser(20 + k, dp.x, dp.z, er, { count: 16, height: cfg.eruptionHeight * 0.7, radius: 0.55, lean: 0.6, width: 0.07, intensity: 1.4 * cfg.eruptionGlow });
      const fl = tt >= LANCE_TRAVEL ? Math.exp(-(tt - LANCE_TRAVEL) * 4.5) : 0;
      this.setFlare(this.hitFlares[k], dp.x, 1.4, dp.z, 8 * fs, 2.6 * fs, fl * 1.2 * cfg.flareGlow * g * fade, t, col);
      const rk = saturate((tt - LANCE_TRAVEL) / 0.7);
      this.setRing(this.hitRings[k], dp.x, 0.07, dp.z, 6, lerp(0.1, 0.9, Easing.outCubic(rk)), tt >= LANCE_TRAVEL ? (1 - rk) * 1.2 * cfg.ringGlow * g * fade : 0, t, col, 0.02);
      this.once(`lance${k}`, T_LANCE[k] + LANCE_TRAVEL, t, () => {
        this.impact(dp.x, dp.z, { radius: 2.4, intensity: 0.9, shake: 0.07, colorA: cfg.colorGold, colorB: '#ffffff' });
        this.impactBurst(dp.x, 1.3, dp.z, 1.0, col);
        this.flash('#fff1c8', 0.01, 0.15);
      });
    });

    /* ---- supernova ---- */
    {
      const tt = t - T_NOVA;
      const k = tt / 1.8;
      this.geyser(40, 0, 0, k, { count: 34, height: cfg.eruptionHeight * 1.4, radius: 1.3, lean: 0.9, width: 0.07, intensity: 0.75 * cfg.eruptionGlow });
      this.radialStreaks(41, 0, 0, saturate(tt / 0.9), { count: 36, reach: 9, length: 3, width: 0.12, intensity: 1.6 * cfg.eruptionGlow });
      this.setFlare(this.novaFlare, 0, 1.2, 0, 22 * fs, 6 * fs, nova * 1.1 * cfg.flareGlow * g * fade, t, col);
      const fk = saturate(tt / 0.9);
      this.setRing(this.novaRing, 0, 0.08, 0, 18, lerp(0.05, 0.95, Easing.outCubic(fk)), tt >= 0 ? (1 - fk) * 1.4 * cfg.ringGlow * g * fade : 0, t, col, 0.03);
      const bk = saturate(tt / 0.5);
      this.setRing(this.novaRingB, 0, 1.6, 0, lerp(2, 20, Easing.outCubic(bk)), 0.6, tt >= 0 ? (1 - bk) * 1.2 * cfg.ringGlow * g * fade : 0, t, col, 0.05);
      // impact frame: two snappy frames of radial lines and a white flash
      const frame = tt >= 0 && tt < 0.32 ? 1 - tt / 0.32 : 0;
      this.setScreen(t, {
        lines: frame * 0.85 * cfg.impactFrame,
        flash: tt >= 0 && tt < 0.06 ? 0.45 * cfg.impactFrame : 0,
        inner: 0.25,
        focus: _p.set(0, 1.2, 0),
        lineColor: '#fff7dc',
        flashColor: '#fff4d0'
      });
      this.aberration(nova * 2.6 * cfg.aberrationStrength);
      this.once('nova', T_NOVA, t, () => {
        this.flash('#fff1c8', 0.014, 0.25);
        this.impact(0, 0, { radius: 6, intensity: 0.7, shake: 0.2, colorA: cfg.colorGold, colorB: '#ffffff' });
        this.impactBurst(0, 0.6, 0, 1.3, col);
      });
    }

    // a lingering rain of gold dust
    if (t > T_NOVA && t < T_NOVA + 1.6) {
      this.emitRate(this.embers, 'dust', 60, t, dt, () => ({
        position: _p.set(this.centre.x + (rng.random() - 0.5) * 9, 5 + rng.random() * 2, this.centre.z + (rng.random() - 0.5) * 9),
        radius: 0.2, direction: _d.set(0, -1, 0), speed: 1.2, spread: 0.3, size: 0.05, life: 1.6, tint: getColor(col.glow)
      }));
    }

    this.endStorm(t, col);
    this.boltMat.uniforms.uIntensity.value = cfg.lanceGlow * g * fade;
    this.streakMat.uniforms.uIntensity.value = g * fade;
    this.streakMat.uniforms.uHeadPower.value = 1.2;
    this.paintParticles(col, g);

    /* ---- dummies ---- */
    DUMMY_NAMES.forEach((name, k) => {
      const burn = smoothstep(T_LANCE[k], T_LANCE[k] + 0.2, t) * (1 - smoothstep(4.2, 5.4, t));
      this.ctx.dummies?.setStatus?.(name, 'burn', burn * 0.6, {});
      this.ctx.dummies?.setRim?.(name, cfg.colorGold, 2.0 + burn * 2.0);
    });

    /* ---- runes + lights ---- */
    this.ctx.runes?.setGlow?.(cfg.colorGold, (0.2 + charge * 0.4 + nova * 0.7) * fade);
    const li = cfg.lightIntensity;
    this.lights(
      dt,
      { x: 0, y: H, z: 0, color: cfg.colorGold, intensity: (starOn ? charge * 3 * throb : 0) * li * fade * 4, distance: 16 },
      { x: 0, y: 1.0, z: 0, color: cfg.colorCore, intensity: nova * 2 * li * fade * 4, distance: 20 }
    );
  }
}
