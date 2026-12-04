import { Matrix4, Quaternion, Vector3 } from 'three';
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
  buildExtraSpike,
  createExtraFloorMaterial,
  createExtraShellMaterial,
  createExtraSolidMaterial
} from '../../materials/shots/extra/ExtraKit.js';

/* -------------------------------------------------------------------------- */
/* 11 — Glacial Bloom (`glacier`)                                              */
/*                                                                            */
/*   0.00-0.90s  hoar frost floods the floor, cracks spiderweb outward        */
/*   0.40-1.35s  three rings of ice spikes (8 / 14 / 22) punch out of the     */
/*               floor, each ring a beat after the last                       */
/*   1.20-1.60s  three giant lances spear through the dummies, who freeze     */
/*   1.80-3.00s  a lotus of eight crystal petals opens at the centre while a  */
/*               frost-mist dome swells over the arena                        */
/*   3.50-4.20s  everything shatters into shards; snow keeps falling          */
/*   4.30-5.60s  dummies thaw, frost fades                                    */
/* -------------------------------------------------------------------------- */
const DURATION = 5.6;
const T_FROST_END = 0.9;
const T_RING_START = 0.4;
const T_LANCE = 1.3;
const T_FREEZE = 1.55;
const T_BLOOM_START = 1.8;
const T_BLOOM_OPEN = 3.0;
const T_SHATTER = 3.55;
const T_THAW_START = 4.3;
const T_THAW_END = 5.2;

const RINGS = [
  { count: 8, radius: 1.7, height: 1.7, width: 0.34, delay: 0.0 },
  { count: 14, radius: 3.25, height: 2.1, width: 0.3, delay: 0.14 },
  { count: 22, radius: 4.9, height: 2.5, width: 0.32, delay: 0.28 }
];
const PETALS = 8;

const _m = new Matrix4();
const _p = new Vector3();
const _s = new Vector3();
const _q = new Quaternion();
const _axis = new Vector3();
const _out = new Vector3();
const _up = new Vector3(0, 1, 0);

export class GlacierAbility extends ExtraShot {
  constructor(context) {
    super('glacier', context, DURATION);
  }

  build() {
    this.floorMesh = this.add(buildExtraFloorQuad(16), createExtraFloorMaterial(FloorMode.FROST), 3);
    this.floorMesh.position.y = 0.02;

    // Ice spikes: ring spikes + 3 lances live in one instanced mesh.
    this._spikes = [];
    for (const ring of RINGS) {
      for (let i = 0; i < ring.count; i++) {
        const a = (i / ring.count) * Math.PI * 2 + ring.radius * 0.37;
        const jitter = 0.6 + 0.8 * hash(i * 7.3 + ring.radius);
        this._spikes.push({
          x: Math.cos(a) * ring.radius,
          z: Math.sin(a) * ring.radius,
          ang: a,
          h: ring.height * jitter,
          w: ring.width * (0.8 + 0.5 * hash(i * 3.1 + ring.radius * 2)),
          start: T_RING_START + ring.delay + (i / ring.count) * 0.55 + hash(i + ring.radius) * 0.08,
          lean: 0.18 + 0.22 * hash(i * 5.9 + ring.radius),
          shatter: T_SHATTER + hash(i * 9.1 + ring.radius) * 0.35,
          lance: false
        });
      }
    }
    for (const [k, name] of DUMMY_NAMES.entries()) {
      this._spikes.push({ name, lance: true, start: T_LANCE + k * 0.1, shatter: T_SHATTER + 0.1 * k, h: 4.6, w: 0.62, lean: 0.12, ang: 0, x: 0, z: 0 });
    }
    this.spikeMat = createExtraSolidMaterial();
    this.spikeMesh = this.addInstanced(buildExtraSpike(6), this.spikeMat, this._spikes.length, 9);

    // The lotus: eight big petals around the centre.
    this.petalMat = createExtraSolidMaterial();
    this.petalMesh = this.addInstanced(buildExtraSpike(5), this.petalMat, PETALS, 10);

    // Frost-mist dome.
    this.mistMat = createExtraShellMaterial();
    this.mistMat.uniforms.uFresnel.value = 1.1;
    this.mistMat.uniforms.uStreaks.value = 14;
    this.mistMesh = this.add(buildExtraDome({ radius: 1, radial: 56, rings: 18 }), this.mistMat, 11);
  }

  buildParticles() {
    this.snow = this.ctx.particles.get('glacier.snow', { capacity: 1400, shape: ParticleShape.SOFT, additive: true });
    this.snow.uniforms.uGravity.value.set(0, -0.9, 0);
    this.snow.uniforms.uDrag.value = 0.35;
    this.snow.uniforms.uTurbulence.value = 0.9;
    this.shards = this.ctx.particles.get('glacier.shards', { capacity: 900, shape: ParticleShape.CHIP, additive: true });
    this.shards.uniforms.uGravity.value.set(0, -9, 0);
    this.shards.uniforms.uDrag.value = 0.5;
  }

  clearFx() {
    if (!this.floorMesh) return;
    this.floorMesh.visible = false;
    this.spikeMesh.visible = false;
    this.petalMesh.visible = false;
    this.mistMesh.visible = false;
  }

  scheduleHits() {
    DUMMY_NAMES.forEach((name, k) => this.hitDummy(name, T_LANCE + 0.12 + k * 0.1, 0.75, '#bfeaff', 1.7, 0.2 * (k - 1)));
  }

  /** Bake the lance positions from where the dummies really stand. */
  afterSpawn() {
    for (const s of this._spikes) {
      if (!s.lance) continue;
      const dp = this._dummiesXZ[s.name];
      s.x = dp.x;
      s.z = dp.z;
      s.ang = Math.atan2(dp.z, dp.x);
    }
  }

  tick(t, dt, fade) {
    const cfg = settings.glacier;
    const g = settings.global.glow;
    const sc = cfg.spikeScale;
    const cCore = getColor(cfg.colorIceCore);
    const cEdge = getColor(cfg.colorIceEdge);
    const cDeep = getColor(cfg.colorIceDeep);
    const cFrost = getColor(cfg.colorFrost);
    const cMist = getColor(cfg.colorMist);

    /* ---- floor frost ---- */
    const floorU = this.floorMesh.material.uniforms;
    this.floorMesh.visible = t > 0.02 && fade > 0.003;
    floorU.uShotTime.value = t;
    floorU.uReveal.value = Easing.outCubic(saturate(t / T_FROST_END));
    floorU.uRadius.value = cfg.frostRadius;
    floorU.uIntensity.value = 0.8 * cfg.frostGlow * g * fade;
    floorU.uColorA.value.copy(cCore);
    floorU.uColorB.value.copy(cEdge);
    floorU.uColorC.value.copy(cFrost);

    /* ---- spikes ---- */
    this.spikeMesh.visible = t >= T_RING_START && fade > 0.003;
    if (this.spikeMesh.visible) {
      for (let i = 0; i < this._spikes.length; i++) {
        const s = this._spikes[i];
        const grow = Easing.outBack(saturate((t - s.start) / 0.32));
        const shrink = 1 - Easing.inCubic(saturate((t - s.shatter) / 0.4));
        const k = Math.max(grow, 0) * shrink;
        _out.set(Math.cos(s.ang), 0, Math.sin(s.ang));
        _axis.crossVectors(_up, _out).normalize();
        _q.setFromAxisAngle(_axis, s.lean);
        _p.set(s.x, 0, s.z);
        _s.set(s.w * sc * (0.55 + 0.45 * k), Math.max(s.h * sc * k, 1e-4), s.w * sc * (0.55 + 0.45 * k));
        _m.compose(_p, _q, _s);
        this.spikeMesh.setMatrixAt(i, _m);
      }
      this.spikeMesh.instanceMatrix.needsUpdate = true;
      this._writeSolid(this.spikeMat, t, cfg.spikeGlow * g * fade, cCore, cEdge, cDeep, 0.8);
    }

    /* ---- lotus ---- */
    const bloomIn = saturate((t - T_BLOOM_START) / 0.7);
    const open = Easing.outBack(saturate((t - T_BLOOM_START - 0.1) / (T_BLOOM_OPEN - T_BLOOM_START)));
    const bloomShrink = 1 - Easing.inCubic(saturate((t - T_SHATTER) / 0.45));
    this.petalMesh.visible = bloomIn > 0.001 && bloomShrink > 0.001 && fade > 0.003;
    if (this.petalMesh.visible) {
      for (let i = 0; i < PETALS; i++) {
        const a = (i / PETALS) * Math.PI * 2 + 0.2;
        _out.set(Math.cos(a), 0, Math.sin(a));
        _axis.crossVectors(_up, _out).normalize();
        _q.setFromAxisAngle(_axis, lerp(0.02, 0.62, Math.max(open, 0)));
        _p.set(Math.cos(a) * 0.55, 0, Math.sin(a) * 0.55);
        const h = cfg.bloomHeight * 4.8 * Easing.outCubic(bloomIn) * bloomShrink;
        const w = 0.55 * (0.7 + 0.3 * bloomIn);
        _s.set(w, Math.max(h, 1e-4), w);
        _m.compose(_p, _q, _s);
        this.petalMesh.setMatrixAt(i, _m);
      }
      this.petalMesh.instanceMatrix.needsUpdate = true;
      this._writeSolid(this.petalMat, t, cfg.spikeGlow * 1.15 * g * fade, cCore, cEdge, cDeep, 0.5);
    }

    /* ---- mist dome ---- */
    const mistIn = smoothstep(T_BLOOM_START + 0.3, T_BLOOM_OPEN + 0.4, t);
    const mistOut = 1 - smoothstep(T_SHATTER - 0.1, T_THAW_END, t);
    this.mistMesh.visible = mistIn * mistOut * fade > 0.003;
    if (this.mistMesh.visible) {
      const r = lerp(2.0, 6.4, Easing.outCubic(mistIn));
      this.mistMesh.scale.set(r, r * 0.72, r);
      const mu = this.mistMat.uniforms;
      mu.uShotTime.value = t;
      mu.uIntensity.value = cfg.mistOpacity * 0.55 * g * mistIn * mistOut * fade;
      mu.uColorA.value.copy(cFrost);
      mu.uColorB.value.copy(cMist);
      mu.uColorC.value.copy(cCore);
    }

    /* ---- one-shots ---- */
    this.once('lance', T_LANCE, t, () => {
      DUMMY_NAMES.forEach((name, k) => {
        const dp = this._dummiesXZ[name];
        this.impact(dp.x, dp.z, { radius: 1.8, intensity: 0.6, shake: 0.05, colorA: '#' + cEdge.getHexString(), colorB: '#ffffff' });
        this._burst(dp.x, dp.z, 28, 0.9);
      });
    });
    this.once('bloom', T_BLOOM_OPEN - 0.25, t, () => {
      this.impact(0, 0, { radius: 3.2, intensity: 0.7, shake: 0.07, colorA: '#7fd8ff', colorB: '#ffffff' });
      this.flash('#9fe4ff', 0.012, 0.22);
    });
    this.once('shatter', T_SHATTER, t, () => {
      this.ctx.shake?.add?.(0.1 * settings.global.explosionIntensity, 3.4, 20);
      this.flash('#d6f6ff', 0.014, 0.26);
      for (const ring of RINGS) {
        for (let k = 0; k < 4; k++) {
          const a = rng.random() * Math.PI * 2;
          this._burst(Math.cos(a) * ring.radius, Math.sin(a) * ring.radius, 26, 1.3);
        }
      }
      this._burst(0, 0, 60, 2.2);
    });

    /* ---- particles ---- */
    const snowOn = t > 0.5 && t < DURATION - 0.6;
    if (snowOn) {
      this.emitRate(this.snow, 'snow', 55 * cfg.snowDensity, t, dt, () => ({
        position: _p.set(this.centre.x, 5.6, this.centre.z),
        radius: 5.4,
        direction: _out.set(0, -1, 0),
        speed: 0.6,
        spread: 0.5,
        size: 0.075,
        life: 4.2,
        tint: cFrost
      }));
    }
    this.snow.setGradient(cCore, cFrost, cEdge, cMist);
    this.snow.uniforms.uGlow.value = cfg.snowGlow * 0.9 * g;
    this.shards.setGradient(cCore, cEdge, cDeep, cDeep);
    this.shards.uniforms.uGlow.value = cfg.spikeGlow * 1.1 * g;

    /* ---- dummies: freeze, frost overlay, thaw ---- */
    const freezeIn = smoothstep(T_FREEZE, T_FREEZE + 0.35, t);
    const thaw = 1 - smoothstep(T_THAW_START, T_THAW_END, t);
    const dummies = this.ctx.dummies;
    for (const name of DUMMY_NAMES) {
      dummies?.setStatus?.(name, 'frost', freezeIn * thaw, {});
      dummies?.setRim?.(name, '#' + cEdge.getHexString(), 1.9 + freezeIn * thaw * 1.2);
      dummies?.setFreeze?.(name, freezeIn * thaw > 0.98 ? 1 : freezeIn * thaw * 0.8);
    }

    /* ---- lights ---- */
    const li = cfg.lightIntensity;
    this.lights(
      dt,
      { x: 0, y: 1.1, z: 0, color: cfg.colorIceEdge, intensity: (smoothstep(0.1, 1.0, t) * 2.2) * li * fade * 4, distance: 15 },
      { x: 0, y: 3.4, z: 0, color: cfg.colorIceCore, intensity: (bloomIn * bloomShrink * 2.6 + Math.exp(-Math.max(0, t - T_SHATTER) * 5) * (t >= T_SHATTER ? 3 : 0)) * li * fade * 4, distance: 16 }
    );
  }

  /** Write the shared solid-material uniforms. */
  _writeSolid(mat, t, intensity, core, edge, deep, hueShift) {
    const u = mat.uniforms;
    u.uShotTime.value = t;
    u.uIntensity.value = intensity;
    u.uOpacity.value = Math.min(1, settings.global.opacity);
    u.uHueShift.value = hueShift;
    u.uColorCore.value.copy(core);
    u.uColorEdge.value.copy(edge);
    u.uColorDeep.value.copy(deep);
  }

  _burst(x, z, count, power) {
    this.shards.emit(count, {
      position: _p.set(this.centre.x + x, 0.9, this.centre.z + z),
      radius: 0.5,
      direction: _out.set(0, 1, 0),
      speed: 5.2 * power,
      spread: 0.9,
      size: 0.2,
      life: 1.5,
      spin: 6,
      tint: getColor(settings.glacier.colorIceCore)
    });
  }

}

function hash(n) {
  const s = Math.sin(n * 127.1) * 43758.5453123;
  return s - Math.floor(s);
}
