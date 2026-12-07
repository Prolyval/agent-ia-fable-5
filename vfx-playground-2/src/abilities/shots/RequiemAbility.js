import { Group, Vector3 } from 'three';
import { NovaShot } from './NovaShot.js';
import { DUMMY_NAMES } from './ExtraShot.js';
import { boltSeed, stepRand } from './StormShot.js';
import { LAYER } from '../../core/Layers.js';
import { settings } from '../../config/settings.js';
import { Easing, lerp, saturate, smoothstep } from '../../utils/math.js';
import { getColor } from '../../utils/color.js';
import { rng } from '../../utils/rng.js';
import { vec3 } from 'three/tsl';
import { bindAuraState } from '../../materials/shots/aura/wraps/common.js';
import { ichorBurst, ichorPool } from '../../materials/shots/ichor/IchorKit.js';
import { PAL, beam, ribbonFan, spikeCrown, crescent, hash } from '../../materials/shots/requiem/RequiemKit.js';

/* -------------------------------------------------------------------------- */
/* Violet Requiem (`requiem`)                                                  */
/*                                                                            */
/*   0.00-0.70s  red charge at the caster: a red star, sparks, short red      */
/*               slash marks flickering around it                             */
/*   0.70-1.25s  a red-violet bolt falls from the sky onto the caster; red    */
/*               blades burst out of the ground, red shock ring               */
/*   1.25s       RELEASE: a magenta column, red streamers fanning up, two     */
/*               giant crescents, a splash of violet liquid; impact frame     */
/*   1.40-2.30s  three lines of slashes race to the dummies; crescent arcs    */
/*               keep popping over each line, sparks                          */
/*   2.30s       one wide red slash circles the arena through all three       */
/*   2.55-4.30s  a pillar erupts on each dummy: magenta column, fountain of   */
/*               violet ribbons, black blades with a violet rim, thin rays,   */
/*               black shards                                                 */
/*   4.30-5.60s  the pillars thin out and fade                                */
/*                                                                            */
/*   Pieces: materials/shots/requiem/RequiemKit.js (+ Storm/Nova kits for the */
/*   bolts, streaks, flares, rings, particles and the impact frame).          */
/* -------------------------------------------------------------------------- */
const DURATION = 5.6;
const T_STRIKE = 0.7;
const T_RELEASE = 1.25;
const T_DASH = 1.4;
const DASH_GAP = 0.08;
const DASH_TIME = 0.2;
const T_SLASH = 2.3;
const T_PILLAR = 2.55;
const PILLAR_HOLD = 1.75;
const PILLAR_FADE = 0.6;
const HOOPS = 4;

const VIOLET_SPLASH = { rim: vec3(1.0, 0.12, 0.85), hot: vec3(1.0, 0.75, 1.0), body: vec3(0.05, 0.012, 0.16) };

const _p = new Vector3();
const _d = new Vector3();

export class RequiemAbility extends NovaShot {
  constructor(context) {
    super('requiem', context, DURATION);
  }

  build() {
    this.buildStorm();
    this.buildScreen();
    this.casterFlare = this.addFlare();
    this.casterRing = this.addRing(false);
    this.slashRing = this.addRing(false);
    this.pillarFlares = DUMMY_NAMES.map(() => this.addFlare());
    this.pillarRings = DUMMY_NAMES.map(() => this.addRing(false));

    this.stage = new Group();
    this.root.add(this.stage);
    const S = (o, state, parent = this.stage) => {
      if (state) bindAuraState(o, state);
      this._own(o);
      parent.add(o);
      return o;
    };

    /* ---- strike: red blades ---- */
    this.sRed = { time: 0, level: 0 };
    this.redCrown = spikeCrown(10, { radius: 0.55, len: 1.7, width: 0.11, tilt: 0.9, glow: '#ff1c34', seed: 5 });
    S(this.redCrown.group, this.sRed);

    /* ---- release at the caster ---- */
    this.sBeam0 = { time: 0, level: 0 };
    this.beam0 = S(beam({ height: 11, r0: 0.16, r1: 0.5, seed: 2 }), this.sBeam0);
    this.redFan = ribbonFan(12, PAL.red, { radius: 1.5, height: 5.2, width: 0.3, tall: 0.85, seed: 4 });
    S(this.redFan.group, null);
    this.bigArcs = [
      { r: 3.1, a0: 205, a1: -25, pal: PAL.magenta, ry: 0.35, rz: 0.12, y: 0.0, delay: 0.0 },
      { r: 3.9, a0: -20, a1: 200, pal: PAL.red, ry: -0.55, rz: -0.1, y: 0.0, delay: 0.06 }
    ].map((A, i) => {
      const state = { time: 0, level: 0, reveal: 0 };
      const mesh = S(crescent({ r: A.r, a0: A.a0, a1: A.a1, width: 0.5, palette: A.pal, seed: 3 + i * 4 }), state);
      mesh.rotation.set(0, A.ry, A.rz);
      mesh.position.y = A.y;
      return { ...A, mesh, state };
    });
    this.sSplash = { time: 0, level: 0, k: 0, seed: 2.1 };
    this.splash = S(ichorBurst(7.5, [0, 1.7, 0], { lobes: 5, twist: 1.9, heat: 0.8, ...VIOLET_SPLASH }), this.sSplash);
    this.sStain = { time: 0, level: 0, k: 0, seed: 5.3 };
    this.stain = S(ichorPool(5.2, { lobes: 6, twist: 1.2, holeMax: 0.12, heat: 0.55, ...VIOLET_SPLASH }), this.sStain);

    /* ---- slash lines: crescent arcs popping over each line ---- */
    this.lines = DUMMY_NAMES.map((name, k) => {
      const pivot = new Group();
      this.stage.add(pivot);
      const hoops = [];
      for (let i = 0; i < HOOPS; i++) {
        const state = { time: 0, level: 0, reveal: 0 };
        const r = 0.7 + 0.8 * hash(k * 13 + i * 7 + 1);
        const flip = hash(k * 5 + i * 3) > 0.5;
        const mesh = crescent({ r, a0: flip ? 185 : -5, a1: flip ? -5 : 185, width: 0.15, palette: i % 2 ? PAL.red : PAL.magenta, teeth: 9, seed: k * 3 + i, segs: 60 });
        bindAuraState(mesh, state);
        this._own(mesh);
        pivot.add(mesh);
        hoops.push({ mesh, state, r, u: (i + 0.7) / (HOOPS + 0.4), tilt: (hash(k * 17 + i) - 0.5) * 0.7 });
      }
      return { name, pivot, hoops };
    });

    /* ---- the wide red slash around the arena ---- */
    this.sWide = { time: 0, level: 0, reveal: 0 };
    this.wide = S(crescent({ r: 4.95, a0: 100, a1: 100 + 345, width: 0.85, palette: PAL.red, teeth: 44, seed: 9, gain: 1.35, segs: 220 }), this.sWide);
    this.wide.rotation.x = -Math.PI / 2;
    this.wide.position.y = 1.0;

    /* ---- pillars ---- */
    this.pillars = DUMMY_NAMES.map((name, k) => {
      const g = new Group();
      this.stage.add(g);
      const sBeam = { time: 0, level: 0 };
      const bm = S(beam({ height: 11, r0: 0.2, r1: 0.62, seed: k * 3.1 }), sBeam, g);
      const fan = ribbonFan(18, PAL.violet, { radius: 3.4, height: 4.4, width: 0.56, tall: 0.5, seed: 11 + k });
      S(fan.group, null, g);
      const sSp = { time: 0, level: 0 };
      const crown = spikeCrown(9, { radius: 0.75, len: 2.5, width: 0.2, tilt: 0.85, rim: '#b040ff', seed: 21 + k });
      S(crown.group, sSp, g);
      return { name, g, bm, sBeam, fan, crown, sSp };
    });
  }

  /** VFX layer + dispose list. */
  _own(group) {
    group.traverse((o) => {
      if (!o.isMesh) return;
      o.layers.set(LAYER.VFX);
      o.frustumCulled = false;
      this._disposables.push(o.geometry, o.material);
    });
  }

  buildParticles() {
    this.buildStormParticles('requiem');
  }

  afterSpawn() {
    this.lines.forEach((L) => {
      const dp = this._dummiesXZ[L.name];
      L.pivot.rotation.y = -Math.atan2(dp.z, dp.x);
      L.dist = Math.hypot(dp.x, dp.z);
    });
    this.pillars.forEach((P) => {
      const dp = this._dummiesXZ[P.name];
      P.g.position.set(dp.x, 0, dp.z);
    });
  }

  clearFx() {
    if (!this.stage) return;
    this.stage.visible = false;
    this.hideScreen();
    this.clearStorm();
  }

  scheduleHits() {
    DUMMY_NAMES.forEach((name, k) => {
      this.hitDummy(name, T_DASH + k * DASH_GAP + DASH_TIME, 0.45, '#ff3df0', 1.2, 0.25);
      this.hitDummy(name, T_SLASH + 0.1, 0.6, '#ff1f3a', 1.3, -0.4);
      this.hitDummy(name, T_PILLAR + k * 0.05, 1.0, '#ffffff', 2.2, 0.5 * (k - 1));
    });
  }

  /** Storm-kit palette of the current phase: red strike → magenta slashes → violet pillars. */
  _colors(cfg, t) {
    if (t < T_RELEASE) {
      return { core: cfg.colorCore, glow: cfg.colorRed, edge: '#7a0a4a', streakA: cfg.colorRed, streakB: '#7a0a4a', spark: cfg.colorRed, ember: cfg.colorMagenta, ink: cfg.colorInk };
    }
    if (t < T_PILLAR) {
      return { core: cfg.colorCore, glow: cfg.colorMagenta, edge: cfg.colorRed, streakA: cfg.colorMagenta, streakB: cfg.colorRed, spark: cfg.colorMagenta, ember: cfg.colorRed, ink: cfg.colorInk };
    }
    return { core: cfg.colorCore, glow: cfg.colorMagenta, edge: cfg.colorViolet, streakA: cfg.colorMagenta, streakB: cfg.colorViolet, spark: cfg.colorMagenta, ember: cfg.colorViolet, ink: cfg.colorInk };
  }

  tick(t, dt, fade) {
    const cfg = settings.requiem;
    const g = settings.global.glow;
    const col = this._colors(cfg, t);
    this.beginStorm(t, 14);
    const st = this.step;
    this.stage.visible = fade > 0.003;

    /* ================= charge (0 → strike) ================= */
    const charge = smoothstep(0, T_STRIKE, t) * (t < T_RELEASE ? 1 : 0);
    if (t < T_STRIKE) {
      // short red slash marks flickering around the caster
      for (let i = 0; i < 5; i++) {
        if (stepRand(40 + i, st) > 0.35 + 0.5 * (1 - charge)) continue;
        const a = stepRand(50 + i, st) * Math.PI * 2;
        const r = 0.35 + stepRand(60 + i, st) * 0.7;
        const y = 0.7 + stepRand(70 + i, st) * 1.2;
        const a2 = a + (stepRand(80 + i, st) - 0.5) * 1.6;
        const len = 0.5 + stepRand(90 + i, st) * 0.6;
        const x0 = Math.cos(a) * r;
        const z0 = Math.sin(a) * r;
        const dy = (stepRand(95 + i, st) - 0.5) * 0.9;
        this.streak([this.pt(x0, y, z0), this.pt(x0 + Math.cos(a2) * len * 0.5, y + dy * 0.5, z0 + Math.sin(a2) * len * 0.5), this.pt(x0 + Math.cos(a2) * len, y + dy, z0 + Math.sin(a2) * len)], 3, 0.06, 1.3 * charge, i + st);
      }
      if (st % 2 === 0) this.crackle(0, 1.1, 0, Math.round(2 * charge), col);
    }

    /* ================= strike (0.70 → 1.25) ================= */
    const as = t - T_STRIKE;
    const strike = as >= 0 && t < T_RELEASE + 0.1 ? 1 : 0;
    if (strike) {
      const e = Math.exp(-as * 1.6) * (1 - smoothstep(T_RELEASE, T_RELEASE + 0.1, t));
      const jx = (stepRand(3, st) - 0.5) * 1.2;
      this.bolt(boltSeed(1, st), this.pt(jx, 15, -0.5), this.pt(0, 0.1, 0), 0.34 * cfg.boltSize, 1.7 * e * cfg.boltGlow, { levels: 6, jag: 0.16, branches: 3, branchLen: 0.22 });
      this.bolt(boltSeed(2, st), this.pt(-jx * 0.8, 15, 0.4), this.pt(0, 0.1, 0), 0.16 * cfg.boltSize, 1.1 * e * cfg.boltGlow, { levels: 6, jag: 0.22, branches: 2, branchLen: 0.3 });
      if (st % 2 === 0) this.crackle(0, 0.6, 0, 6, col);
    }
    this.sRed.time = t;
    this.sRed.level = strike * (1 - smoothstep(T_RELEASE - 0.1, T_RELEASE + 0.05, t)) * g;
    this.redCrown.group.visible = this.sRed.level > 0.003;
    for (const Sp of this.redCrown.spikes) {
      const u = Easing.outBack(saturate((as - 0.02 - Sp.delay) / 0.12));
      Sp.mesh.scale.set(1, Math.max(0.01, u * (0.85 + 0.15 * stepRand(7, st))), 1);
    }
    {
      const rk = saturate(as / 0.45);
      this.setRing(this.casterRing, 0, 0.06, 0, 5.5, lerp(0.08, 0.9, Easing.outCubic(rk)), as >= 0 && t < T_RELEASE ? (1 - rk) * 1.2 * cfg.ringGlow * g : 0, t, col, 0.03);
    }

    /* ================= release (1.25) ================= */
    const ar = t - T_RELEASE;
    const rel = ar >= 0 ? 1 : 0;
    // caster flare: charge glow → strike flash → release flash
    {
      const fl = t < T_STRIKE ? 0.25 * charge : t < T_RELEASE ? 0.4 + 0.8 * Math.exp(-as * 5) : 0.9 * Math.exp(-ar * 5.5);
      const w = t < T_STRIKE ? 2.4 : t < T_RELEASE ? 6 : 12;
      this.setFlare(this.casterFlare, 0, 1.2, 0, w * cfg.flareSize, w * 0.38 * cfg.flareSize, fl * cfg.flareGlow * g * fade, t, col);
    }
    this.sBeam0.time = t;
    this.sBeam0.level = rel * Math.exp(-ar * 3.2) * (1 - smoothstep(0.5, 0.9, ar)) * cfg.beamGlow * g;
    this.beam0.visible = this.sBeam0.level > 0.003;
    this.beam0.scale.set(1 + 1.6 * Math.exp(-ar * 9), 1, 1 + 1.6 * Math.exp(-ar * 9));

    this.redFan.group.visible = rel > 0 && ar < 0.9;
    for (const R of this.redFan.ribbons) {
      const f = saturate((ar - R.delay * 0.5) / 0.75);
      R.state.time = t + R.r * 5;
      R.state.reveal = Easing.outCubic(saturate(f / 0.3));
      R.state.erode = smoothstep(0.3, 1.0, f);
      R.state.level = rel * cfg.ribbonGlow * g;
      R.pivot.rotation.y = R.a0;
    }
    for (const A of this.bigArcs) {
      const a = ar - A.delay;
      A.state.time = t;
      A.state.reveal = Easing.outCubic(saturate(a / 0.16));
      A.state.level = (a >= 0 ? 1 : 0) * (1 - smoothstep(0.3, 0.7, a)) * cfg.slashGlow * g;
      A.mesh.visible = A.state.level > 0.003;
      A.mesh.scale.setScalar(1 + 0.25 * saturate(a / 0.7));
    }
    this.sSplash.time = t;
    this.sSplash.k = saturate(ar / 1.1);
    this.sSplash.level = rel * (1 - smoothstep(0.75, 1.05, ar)) * cfg.splashOpacity * g;
    this.splash.visible = this.sSplash.level > 0.003;
    this.sStain.time = t;
    this.sStain.k = saturate(ar / 4.2);
    this.sStain.level = rel * fade * cfg.splashOpacity * g;
    this.stain.visible = this.sStain.level > 0.003;

    /* ================= slash lines (1.40 → 2.55) ================= */
    this.lines.forEach((L, k) => {
      const dp = this._dummiesXZ[L.name];
      const dist = L.dist ?? Math.hypot(dp.x, dp.z);
      const nx = dp.x / dist;
      const nz = dp.z / dist;
      const a0 = t - T_DASH - k * DASH_GAP;
      const head = Easing.outCubic(saturate(a0 / DASH_TIME));
      const live = (a0 >= 0 ? 1 : 0) * (1 - smoothstep(T_PILLAR - 0.05, T_PILLAR + 0.25, t));
      if (live > 0.01) {
        // the racing head: one long bright line
        if (head < 1) {
          const h0 = Math.max(0.3, head * dist - 2.2);
          this.streak([this.pt(nx * h0, 0.5, nz * h0), this.pt(nx * (h0 + head * dist) * 0.5, 0.55, nz * (h0 + head * dist) * 0.5), this.pt(nx * head * dist, 0.6, nz * head * dist)], 3, 0.16, 2.2, k * 11);
        }
        // the strip: stepped slashes scattered along the line
        const n = 16;
        for (let i = 0; i < n; i++) {
          const r0 = stepRand(100 + k * 31 + i, st);
          if (r0 > 0.8) continue;
          const u = stepRand(200 + k * 31 + i, st) * head;
          const c = 0.5 + u * (dist - 0.9);
          const len = 0.5 + stepRand(300 + k * 31 + i, st) * 1.5;
          const lat = (stepRand(400 + k * 31 + i, st) - 0.5) * 0.8;
          const y = 0.06 + stepRand(500 + k * 31 + i, st) * 0.55;
          const rise = (stepRand(600 + k * 31 + i, st) - 0.3) * 0.5;
          const px = -nz * lat;
          const pz = nx * lat;
          const c0 = c - len * 0.5;
          const c1 = c + len * 0.5;
          this.streak(
            [this.pt(nx * c0 + px, y, nz * c0 + pz), this.pt(nx * c + px, y + rise * 0.6, nz * c + pz), this.pt(nx * c1 + px, y + rise, nz * c1 + pz)],
            3, 0.07 + 0.1 * r0, (1.0 + 0.9 * r0) * live * cfg.slashGlow, i * 3.1 + k
          );
        }
        if (head > 0.05 && st % 2 === 0) this.crackle(nx * dist * head * stepRand(9 + k, st), 0.3, nz * dist * head * stepRand(9 + k, st), 3, col);
      }
      // crescent arcs popping over the line, again and again
      L.hoops.forEach((H, i) => {
        const tPass = T_DASH + k * DASH_GAP + DASH_TIME * H.u;
        const period = 0.26 + 0.1 * hash(k * 9 + i);
        const ph = (t - tPass) / period;
        const cyc = Math.floor(ph);
        const f = ph - cyc;
        const on = ph >= 0 && t < T_PILLAR + 0.1 ? 1 : 0;
        H.state.time = t + i;
        H.state.reveal = Easing.outCubic(saturate(f / 0.4));
        H.state.level = on * (1 - smoothstep(0.55, 1.0, f)) * cfg.slashGlow * g;
        H.mesh.visible = H.state.level > 0.003;
        const jit = hash(cyc * 13 + i * 5 + k) - 0.5;
        H.mesh.position.set(dist * H.u + jit * 0.9, 0.05, 0);
        H.mesh.rotation.set(H.tilt + jit * 0.5, jit * 0.6, 0);
        H.mesh.scale.setScalar(0.8 + 0.6 * hash(cyc * 3 + i + k * 7));
      });
    });

    /* ================= the wide red slash (2.30) ================= */
    {
      const aw = t - T_SLASH;
      this.sWide.time = t;
      this.sWide.reveal = Easing.outCubic(saturate(aw / 0.18));
      this.sWide.level = (aw >= 0 ? 1 : 0) * (1 - smoothstep(0.22, 0.5, aw)) * cfg.slashGlow * g;
      this.wide.visible = this.sWide.level > 0.003;
      this.wide.rotation.z = 0.2;
      const rk = saturate(aw / 0.4);
      this.setRing(this.slashRing, 0, 0.07, 0, 13, lerp(0.5, 0.86, Easing.outCubic(rk)), aw >= 0 ? (1 - rk) * 0.3 * cfg.ringGlow * g : 0, t, col, 0.02);
    }

    /* ================= pillars (2.55 → 4.9) ================= */
    this.pillars.forEach((P, k) => {
      const dp = this._dummiesXZ[P.name];
      const ap = t - T_PILLAR - k * 0.05;
      const on = ap >= 0 ? 1 : 0;
      const out = 1 - smoothstep(PILLAR_HOLD, PILLAR_HOLD + PILLAR_FADE, ap);
      const ps = cfg.pillarSize;
      P.g.scale.setScalar(ps);
      P.g.visible = on > 0 && out > 0.003;

      // column: slams in wide, settles, thins as it dies
      const punch = 1 + 1.4 * Math.exp(-ap * 8);
      const thin = 0.25 + 0.75 * out;
      P.sBeam.time = t + k;
      P.sBeam.level = on * out * (0.85 + 0.15 * stepRand(11 + k, st)) * cfg.beamGlow * g;
      P.bm.scale.set(punch * thin, 1, punch * thin);

      // ribbons: each one shoots out, erodes, then comes back at another angle
      for (let j = 0; j < P.fan.ribbons.length; j++) {
        const R = P.fan.ribbons[j];
        const ph = (ap - R.delay) / R.period;
        const cyc = Math.floor(ph);
        const f = ph - cyc;
        const born = ph >= 0 && (cyc + 0.2) * R.period + R.delay < PILLAR_HOLD + 0.2 ? 1 : 0;
        R.state.time = t + j;
        R.state.reveal = Easing.outCubic(saturate(f / 0.32));
        R.state.erode = smoothstep(0.42, 1.0, f);
        R.state.level = born * cfg.ribbonGlow * g * fade;
        R.mesh.visible = born > 0;
        R.pivot.rotation.y = R.a0 + hash(cyc * 7 + j + k * 31) * 1.3;
      }

      // black blades
      P.sSp.time = t;
      P.sSp.level = on * (1 - smoothstep(PILLAR_HOLD - 0.3, PILLAR_HOLD + 0.2, ap)) * g;
      for (const Sp of P.crown.spikes) {
        const u = Easing.outBack(saturate((ap - Sp.delay) / 0.14)) * (1 - 0.6 * smoothstep(PILLAR_HOLD - 0.4, PILLAR_HOLD + 0.2, ap));
        Sp.mesh.scale.set(1, Math.max(0.01, u), 1);
      }

      // flare, floor ring, thin rays
      const fl = on * (Math.exp(-ap * 6) * 0.8 + 0.1 * out * (ap < PILLAR_HOLD ? 1 : 0));
      this.setFlare(this.pillarFlares[k], dp.x, 1.2, dp.z, 9 * cfg.flareSize * ps, 3.2 * cfg.flareSize * ps, fl * cfg.flareGlow * g * fade, t, col);
      const rk = saturate(ap / 0.55);
      this.setRing(this.pillarRings[k], dp.x, 0.06, dp.z, 7 * ps, lerp(0.08, 0.9, Easing.outCubic(rk)), on ? (1 - rk) * 1.2 * cfg.ringGlow * g : 0, t, col, 0.04);
      if (on && out > 0.05) {
        const period = 0.5;
        const c = Math.floor(ap / period);
        this.geyser(300 + k * 10 + (c % 4), dp.x, dp.z, (ap / period - c) * 0.98 + 0.01, { count: 12, height: 6.5 * ps, radius: 0.5 * ps, lean: 1.5, width: 0.035, intensity: 1.2 * out * cfg.beamGlow });
      }
      const k2 = on * out;
      this.ctx.dummies?.setRim?.(P.name, cfg.colorMagenta, 1.0 + k2 * 2.2);

      this.once(`pillar${k}`, T_PILLAR + k * 0.05, t, () => {
        this.impactBurst(dp.x, 0.6, dp.z, 1.2, col);
        this.impact(dp.x, dp.z, { radius: 2.6, intensity: 0.8, shake: 0.1, colorA: cfg.colorMagenta, colorB: cfg.colorViolet });
      });
      if (on && ap < PILLAR_HOLD) {
        this.emitRate(this.embers, `rise${k}`, 46, t, dt, () => ({
          position: _p.set(this.centre.x + dp.x, 0.3, this.centre.z + dp.z), radius: 1.2 * ps,
          direction: _d.set(0, 1, 0), speed: 5, spread: 0.7, size: 0.06, life: 0.9, tint: getColor(rng.random() > 0.5 ? cfg.colorMagenta : cfg.colorViolet)
        }));
      }
    });

    /* ================= screen, shake, one-shots ================= */
    {
      const fr = ar >= 0 && ar < 0.3 ? 1 - ar / 0.3 : 0;
      const aw = t - T_SLASH;
      const fw = aw >= 0 && aw < 0.25 ? 1 - aw / 0.25 : 0;
      const apl = t - T_PILLAR;
      const fp = apl >= 0 && apl < 0.3 ? 1 - apl / 0.3 : 0;
      this.setScreen(t, {
        lines: (fr * 0.8 + fw * 0.55 + fp * 0.7) * cfg.impactFrame,
        vignette: (charge * 0.22 + (apl >= 0 ? 0.3 * (1 - smoothstep(PILLAR_HOLD, PILLAR_HOLD + 0.6, apl)) : 0)) * cfg.vignetteStrength,
        flash: ((ar >= 0 && ar < 0.05) || (apl >= 0 && apl < 0.05) ? 0.3 : as >= 0 && as < 0.04 ? 0.18 : 0) * cfg.impactFrame,
        inner: 0.32,
        lineColor: '#0c0212',
        vignetteColor: t < T_RELEASE ? cfg.colorRed : cfg.colorViolet,
        flashColor: t < T_RELEASE ? '#ffe0dc' : '#ffe6ff'
      });
      const ab = (ar >= 0 ? Math.exp(-ar * 4) * 1.8 : 0) + (aw >= 0 ? Math.exp(-aw * 6) * 1.2 : 0) + (apl >= 0 ? Math.exp(-apl * 3.5) * 2.2 : 0) + (as >= 0 && t < T_RELEASE ? 0.5 * Math.exp(-as * 5) : 0);
      this.aberration(ab * cfg.aberrationStrength);
    }
    this.once('strike', T_STRIKE, t, () => {
      this.impactBurst(0, 0.3, 0, 0.9, col);
      this.impact(0, 0, { radius: 2.2, intensity: 0.7, shake: 0.09, colorA: cfg.colorRed, colorB: '#5a0010' });
      this.flash(cfg.colorRed, 0.01, 0.2);
    });
    this.once('release', T_RELEASE, t, () => {
      this.impactBurst(0, 1.0, 0, 1.3, col);
      this.impact(0, 0, { radius: 3.4, intensity: 0.8, shake: 0.14, colorA: cfg.colorMagenta, colorB: cfg.colorViolet });
      this.flash(cfg.colorMagenta, 0.014, 0.24);
    });
    this.once('wide', T_SLASH, t, () => {
      this.ctx.shake?.add?.(0.1 * settings.global.explosionIntensity, 4.2, 22);
      this.flash(cfg.colorRed, 0.008, 0.16);
    });
    this.once('pillars', T_PILLAR, t, () => {
      this.flash(cfg.colorMagenta, 0.018, 0.3);
      this.ctx.shake?.add?.(0.16 * settings.global.explosionIntensity, 4.2, 22);
    });

    /* ================= lights ================= */
    {
      const li = cfg.lightIntensity * fade * 4;
      const apl = t - T_PILLAR;
      const pOn = apl >= 0 ? 1 - smoothstep(PILLAR_HOLD, PILLAR_HOLD + PILLAR_FADE, apl) : 0;
      const cI = t < T_STRIKE ? 0.8 * charge : t < T_RELEASE ? 2.2 : 2.2 * Math.exp(-ar * 1.6);
      const l = this._dummiesXZ.left;
      const r = this._dummiesXZ.right;
      const b = this._dummiesXZ.back;
      if (pOn > 0.01) {
        this.lights(
          dt,
          { x: (l.x + r.x) * 0.5, y: 2.2, z: (l.z + r.z) * 0.5 + 0.5, color: cfg.colorMagenta, intensity: 1.5 * pOn * li, distance: 13 },
          { x: b.x, y: 2.2, z: b.z + 1.0, color: cfg.colorViolet, intensity: 1.4 * pOn * li, distance: 11 }
        );
      } else {
        this.lights(
          dt,
          { x: 0, y: 1.6, z: 0.4, color: t < T_RELEASE ? cfg.colorRed : cfg.colorMagenta, intensity: cI * li, distance: 11 },
          { x: 0, y: 3.5, z: 0, color: cfg.colorViolet, intensity: (t >= T_RELEASE ? 1.6 * Math.exp(-ar * 1.2) : 0) * li, distance: 12 }
        );
      }
    }

    this.endStorm(t, col);
    this.paintParticles(col, g);
  }
}

