import { Quaternion, Vector3 } from 'three';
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
/* 13 — Venom Bloom (`venom`)                                                  */
/*                                                                            */
/*   0.00-0.90s  a toxic pool bubbles up through the floor                    */
/*   0.80-1.60s  six geysers ring the arena, three more erupt under dummies   */
/*   1.50-2.60s  six thorned vines lash out of the pool and whip the arena    */
/*   2.20-3.20s  a spore dome swells; dummies take on green veins and sag     */
/*   3.20-4.80s  the geysers collapse, spores drift down                      */
/*   4.80-5.80s  fade, dummies recover                                        */
/* -------------------------------------------------------------------------- */
const DURATION = 5.8;
const T_POOL_END = 0.9;
const T_GEYSER_RING = 0.8;
const T_GEYSER_DUMMY = [1.1, 1.25, 1.4];
const T_VINES = 1.5;
const T_SPORE = 2.2;
const T_GEYSER_END = 3.6;
const T_RECOVER_START = 4.6;
const T_RECOVER_END = 5.6;

const RING_GEYSERS = 6;
const VINES = 6;

const _p = new Vector3();
const _d = new Vector3();
const _axis = new Vector3();
const _out = new Vector3();
const _up = new Vector3(0, 1, 0);
const _q = new Quaternion();
const _q2 = new Quaternion();

export class VenomAbility extends ExtraShot {
  constructor(context) {
    super('venom', context, DURATION);
  }

  build() {
    this.floorMesh = this.add(buildExtraFloorQuad(16), createExtraFloorMaterial(FloorMode.TOXIC), 3);
    this.floorMesh.position.y = 0.02;

    // Geysers: ring of 6 + one under each dummy.
    this.geysers = [];
    for (let i = 0; i < RING_GEYSERS + 3; i++) {
      const mat = createExtraShellMaterial();
      mat.uniforms.uStreaks.value = 7;
      mat.uniforms.uScroll.value = 1.6;
      mat.uniforms.uNoise.value = 1.0;
      mat.uniforms.uSeed.value = i * 2.3;
      mat.uniforms.uFadeTop.value = 0.5;
      const mesh = this.add(buildExtraTube({ radiusTop: 1.15, radiusBottom: 0.55, height: 1, radial: 28, heightSegs: 12 }), mat, 9);
      const ring = i < RING_GEYSERS;
      const a = (i / RING_GEYSERS) * Math.PI * 2 + 0.4;
      this.geysers.push({
        mesh,
        mat,
        ring,
        ang: a,
        x: Math.cos(a) * 3.1,
        z: Math.sin(a) * 3.1,
        start: ring ? T_GEYSER_RING + (i / RING_GEYSERS) * 0.35 : T_GEYSER_DUMMY[i - RING_GEYSERS],
        height: ring ? 3.2 : 4.4,
        width: ring ? 0.5 : 0.7
      });
    }

    // Vines.
    this.vines = [];
    for (let i = 0; i < VINES; i++) {
      const mat = createExtraShellMaterial();
      mat.uniforms.uStreaks.value = 5;
      mat.uniforms.uScroll.value = 1.0;
      mat.uniforms.uNoise.value = 1.0;
      mat.uniforms.uSeed.value = 9 + i;
      mat.uniforms.uFadeTop.value = 0.18;
      const mesh = this.add(buildExtraTube({ radiusTop: 0.25, radiusBottom: 1, height: 1, radial: 14, heightSegs: 22 }), mat, 10);
      this.vines.push({ mesh, mat, ang: (i / VINES) * Math.PI * 2 + 0.9, tilt: 0.75 + (i % 2) * 0.35, delay: i * 0.07 });
    }

    // Spore dome.
    this.sporeMat = createExtraShellMaterial();
    this.sporeMat.uniforms.uFresnel.value = 1.2;
    this.sporeMat.uniforms.uStreaks.value = 9;
    this.sporeMat.uniforms.uNoise.value = 1.0;
    this.sporeMesh = this.add(buildExtraDome({ radius: 1, radial: 56, rings: 18 }), this.sporeMat, 11);
  }

  buildParticles() {
    this.smoke = this.ctx.particles.get('venom.smoke', { capacity: 1200, shape: ParticleShape.SMOKE, additive: false });
    this.smoke.uniforms.uGravity.value.set(0, 0.8, 0);
    this.smoke.uniforms.uDrag.value = 0.8;
    this.smoke.uniforms.uEndSize.value = 2.4;
    this.bubbles = this.ctx.particles.get('venom.bubbles', { capacity: 1200, shape: ParticleShape.SOFT, additive: true });
    this.bubbles.uniforms.uGravity.value.set(0, 1.8, 0);
    this.bubbles.uniforms.uDrag.value = 0.7;
    this.bubbles.uniforms.uTurbulence.value = 1.2;
  }

  clearFx() {
    if (!this.floorMesh) return;
    this.floorMesh.visible = false;
    this.sporeMesh.visible = false;
    for (const g of this.geysers) g.mesh.visible = false;
    for (const v of this.vines) v.mesh.visible = false;
  }

  scheduleHits() {
    DUMMY_NAMES.forEach((name, k) => this.hitDummy(name, T_GEYSER_DUMMY[k] + 0.1, 0.7, '#a6ff4a', 1.6, 0.3 * (k - 1)));
  }

  afterSpawn() {
    DUMMY_NAMES.forEach((name, k) => {
      const g = this.geysers[RING_GEYSERS + k];
      g.x = this._dummiesXZ[name].x;
      g.z = this._dummiesXZ[name].z;
    });
  }

  tick(t, dt, fade) {
    const cfg = settings.venom;
    const g = settings.global.glow;
    const cToxic = getColor(cfg.colorToxic);
    const cAcid = getColor(cfg.colorAcid);
    const cDeep = getColor(cfg.colorVenomDeep);
    const cSpore = getColor(cfg.colorSpore);
    const cSmoke = getColor(cfg.colorSmoke);

    /* ---- pool ---- */
    const fu = this.floorMesh.material.uniforms;
    this.floorMesh.visible = t > 0.02 && fade > 0.003;
    fu.uShotTime.value = t;
    fu.uReveal.value = Easing.outCubic(saturate(t / T_POOL_END));
    fu.uRadius.value = cfg.sporeRadius * 0.95;
    fu.uIntensity.value = 0.65 * cfg.poolGlow * g * fade;
    fu.uColorA.value.copy(cAcid);
    fu.uColorB.value.copy(cToxic);
    fu.uColorC.value.copy(cDeep);

    /* ---- geysers ---- */
    for (const ge of this.geysers) {
      const tt = t - ge.start;
      const up = tt < 0 ? 0 : Easing.outBack(saturate(tt / 0.4));
      const down = 1 - Easing.inCubic(saturate((t - T_GEYSER_END - (ge.ring ? 0 : 0.2)) / 0.9));
      const k = Math.max(up, 0) * down;
      ge.mesh.visible = k * fade > 0.004;
      if (!ge.mesh.visible) continue;
      const w = ge.width * cfg.geyserScale * (0.8 + 0.2 * Math.sin(t * 9 + ge.ang * 5));
      ge.mesh.position.set(ge.x, 0, ge.z);
      ge.mesh.scale.set(w, ge.height * cfg.geyserScale * k, w);
      const u = ge.mat.uniforms;
      u.uShotTime.value = t;
      u.uIntensity.value = cfg.geyserGlow * 0.6 * g * Math.min(1, k) * fade;
      u.uColorA.value.copy(cAcid);
      u.uColorB.value.copy(cToxic);
      u.uColorC.value.copy(cDeep);
    }

    /* ---- vines ---- */
    for (const v of this.vines) {
      const tt = t - T_VINES - v.delay;
      const grow = Easing.outCubic(saturate(tt / 0.6));
      const wither = 1 - smoothstep(T_GEYSER_END - 0.2, T_GEYSER_END + 0.9, t);
      v.mesh.visible = grow * wither * fade > 0.004;
      if (!v.mesh.visible) continue;
      // a whip: the tilt overshoots as the vine lands, then settles
      const whip = tt > 0 ? Math.sin(tt * 5.5) * Math.exp(-tt * 1.6) * 0.45 : 0;
      const tilt = v.tilt + whip;
      _out.set(Math.cos(v.ang), 0, Math.sin(v.ang));
      _axis.crossVectors(_up, _out).normalize();
      _q.setFromAxisAngle(_axis, tilt);
      // add a slow corkscrew twist around the vine's own axis
      _q2.setFromAxisAngle(_up, tt * 1.4);
      v.mesh.quaternion.copy(_q).multiply(_q2);
      v.mesh.position.set(Math.cos(v.ang) * 0.7, 0, Math.sin(v.ang) * 0.7);
      const len = 5.6 * cfg.vineLength * grow * wither;
      const w = 0.42 * (0.6 + 0.4 * grow);
      v.mesh.scale.set(w, Math.max(len, 1e-3), w);
      const u = v.mat.uniforms;
      u.uShotTime.value = t;
      u.uIntensity.value = cfg.vineGlow * 0.8 * g * wither * fade;
      u.uColorA.value.copy(cToxic);
      u.uColorB.value.copy(cDeep);
      u.uColorC.value.copy(cAcid);
    }

    /* ---- spore dome ---- */
    {
      const tt = t - T_SPORE;
      const grow = Easing.outCubic(saturate(tt / 1.0));
      const env = tt < 0 ? 0 : 1 - smoothstep(T_RECOVER_START - 0.3, T_RECOVER_END, t);
      this.sporeMesh.visible = env * fade > 0.004;
      if (this.sporeMesh.visible) {
        const r = lerp(1.5, cfg.sporeRadius, grow);
        this.sporeMesh.scale.set(r, r * 0.8, r);
        const u = this.sporeMat.uniforms;
        u.uShotTime.value = t;
        u.uIntensity.value = cfg.sporeOpacity * 0.4 * g * env * fade;
        u.uColorA.value.copy(cSpore);
        u.uColorB.value.copy(cToxic);
        u.uColorC.value.copy(cAcid);
      }
    }

    /* ---- one-shots ---- */
    this.geysers.forEach((ge, i) => {
      this.once(`geyser${i}`, ge.start, t, () => {
        this.impact(ge.x, ge.z, {
          radius: ge.ring ? 1.3 : 1.9,
          intensity: ge.ring ? 0.45 : 0.7,
          shake: ge.ring ? 0.025 : 0.05,
          colorA: '#7dff32',
          colorB: '#e4ff8a'
        });
        this._gush(ge.x, ge.z, ge.ring ? 26 : 44);
      });
    });
    this.once('vines', T_VINES, t, () => this.ctx.shake?.add?.(0.06 * settings.global.explosionIntensity, 3.2, 20));
    this.once('spore', T_SPORE, t, () => {
      this.impact(0, 0, { radius: 4.2, intensity: 0.7, shake: 0.08, colorA: '#b45cff', colorB: '#d9ff4a' });
      this.flash('#a6ff4a', 0.011, 0.24);
    });

    /* ---- particles ---- */
    if (t > 0.5 && t < DURATION - 0.8) {
      this.emitRate(this.bubbles, 'bubbles', 48 * cfg.bubbleGlow, t, dt, () => {
        const a = rng.random() * Math.PI * 2;
        const r = Math.sqrt(rng.random()) * cfg.sporeRadius * 0.9;
        return {
          position: _p.set(this.centre.x + Math.cos(a) * r, 0.05, this.centre.z + Math.sin(a) * r),
          direction: _d.set(0, 1, 0),
          speed: 0.9,
          spread: 0.25,
          size: 0.11,
          life: 2.4,
          tint: rng.random() < 0.25 ? cSpore : cAcid
        };
      });
    }
    this.bubbles.setGradient(cAcid, cToxic, cToxic, cDeep);
    this.bubbles.uniforms.uGlow.value = cfg.bubbleGlow * 1.2 * g;
    this.smoke.setGradient(cToxic, cDeep, cSmoke, cSmoke);
    this.smoke.uniforms.uOpacity.value = 0.55;

    /* ---- dummies: green veins + sag ---- */
    DUMMY_NAMES.forEach((name, i) => {
      const poison = smoothstep(T_GEYSER_DUMMY[i] + 0.2, T_SPORE + 0.9, t) * (1 - smoothstep(T_RECOVER_START, T_RECOVER_END, t));
      this.ctx.dummies?.setStatus?.(name, 'veins', poison, {});
      this.ctx.dummies?.setSag?.(name, poison * 0.55);
      this.ctx.dummies?.setRim?.(name, '#' + cToxic.getHexString(), 2.0 + poison * 1.4);
    });

    /* ---- runes + lights ---- */
    this.ctx.runes?.setGlow?.(cfg.colorToxic, smoothstep(0.1, 0.7, t) * (1 - smoothstep(4.4, 5.6, t)) * 0.65);
    const li = cfg.lightIntensity;
    this.lights(
      dt,
      { x: 0, y: 0.8, z: 0, color: cfg.colorToxic, intensity: smoothstep(0.1, 1.0, t) * 1.5 * li * fade * 4, distance: 15 },
      { x: 0, y: 3.0, z: 0, color: cfg.colorSpore, intensity: smoothstep(T_SPORE, T_SPORE + 0.8, t) * 1.1 * li * fade * 4, distance: 16 }
    );
  }

  _gush(x, z, count) {
    this.bubbles.emit(count, {
      position: _p.set(this.centre.x + x, 0.3, this.centre.z + z),
      radius: 0.35,
      direction: _d.set(0, 1, 0),
      speed: 4.2,
      spread: 0.55,
      size: 0.14,
      life: 1.3,
      tint: getColor(settings.venom.colorAcid)
    });
    this.smoke.emit(Math.ceil(count * 0.4), {
      position: _p.set(this.centre.x + x, 0.5, this.centre.z + z),
      radius: 0.3,
      direction: _d.set(0, 1, 0),
      speed: 2.2,
      spread: 0.5,
      size: 0.9,
      life: 2.4,
      tint: getColor(settings.venom.colorToxic)
    });
  }
}
