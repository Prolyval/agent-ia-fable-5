import {
  Mesh,
  PlaneGeometry,
  AdditiveBlending,
  NormalBlending,
  Color,
  Group
} from 'three';
import {
  Fn,
  If,
  Discard,
  uniform,
  varying,
  modelWorldMatrix,
  uv,
  float,
  vec2,
  vec3,
  vec4,
  abs,
  atan,
  clamp,
  cos,
  dot,
  floor,
  length,
  max,
  mix,
  normalize,
  select,
  sin,
  smoothstep,
  sqrt
} from 'three/tsl';
import { snoise, snoise01, fbm3, ridged, voronoi2 } from '../shaders/tsl/noise.js';
import { safePow, createVfxNodeMaterial } from '../shaders/tsl/common.js';
import { sharedUniforms } from '../core/FrameUniforms.js';
import { LAYER } from '../core/Layers.js';
import { ObjectPool } from '../utils/ObjectPool.js';
import { rng } from '../utils/rng.js';

export const DecalType = Object.freeze({
  SCORCH: 0,
  RIPPLE: 1,
  CRACK: 2,
  SHOCKWAVE: 3,
  DUSTRING: 4,
  FOAM: 5,
  FROST: 6,
  ARC: 7
});

const snowDepth = Fn(([q, seed, sharpness]) => {
  const drift = fbm3(vec3(q.mul(0.85), seed)).mul(0.5).add(0.5);
  const cell = voronoi2(q.mul(float(1.4).add(sharpness.mul(0.9))).add(seed.mul(7.0)));
  const slabs = smoothstep(0.0, 0.55, cell.x).mul(0.3).add(cell.y.mul(0.12));
  const grain = snoise01(vec3(q.mul(float(7.0).add(sharpness.mul(5.0))), seed.mul(3.0))).mul(0.15);
  return drift.mul(0.6).add(slabs).add(grain);
});

/**
 * Pooled procedural ground decals: scorch marks, ripples, cracks, shockwaves,
 * dust rings, foam, frost, and electric arcs.
 */
export class DecalSystem {
  constructor(scene) {
    this.group = new Group();
    this.group.name = 'GroundDecals';
    scene.add(this.group);

    this.geometry = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.active = [];
    this.pools = new Map();
  }

  _poolFor(type) {
    let pool = this.pools.get(type);
    if (!pool) {
      pool = new ObjectPool(() => this._createDecal(type), (decal) => {
        decal.mesh.visible = false;
        this.group.remove(decal.mesh);
      });
      this.pools.set(type, pool);
    }
    return pool;
  }

  _createDecal(type) {
    const additive =
      type === DecalType.RIPPLE || type === DecalType.SHOCKWAVE || type === DecalType.ARC;

    const u = sharedUniforms({
      uAge: uniform(0),
      uSeed: uniform(0),
      uIntensity: uniform(1),
      uWidth: uniform(0.12),
      uRadius: uniform(1),
      uColorA: uniform(new Color(0.1, 0.06, 0.05)),
      uColorB: uniform(new Color(1, 0.5, 0.15))
    });

    // Rotate uLightDir into the decal's own yawed local frame (needed by FROST).
    const ax = normalize(modelWorldMatrix.mul(vec4(1.0, 0.0, 0.0, 0.0)).xyz);
    const ay = normalize(modelWorldMatrix.mul(vec4(0.0, 1.0, 0.0, 0.0)).xyz);
    const az = normalize(modelWorldMatrix.mul(vec4(0.0, 0.0, 1.0, 0.0)).xyz);
    const vLight = varying(
      normalize(vec3(dot(u.uLightDir, ax), dot(u.uLightDir, ay), dot(u.uLightDir, az).negate())),
      'vDecalLight'
    );

    const decalFrag = Fn(() => {
      const c = uv().sub(0.5).mul(2.0);
      const d = length(c);
      If(d.greaterThan(1.0), () => {
        Discard();
      });

      const fadeOut = float(1.0).sub(smoothstep(0.55, 1.0, u.uAge));
      let colorExpr;
      let alphaExpr;

      if (type === DecalType.SCORCH) {
        const n = fbm3(vec3(c.mul(2.4), u.uSeed.mul(13.0)));
        const burn = float(1.0).sub(smoothstep(0.15, 1.0, d.add(n.mul(0.45))));
        const embers = safePow(
          max(float(0.0), snoise(vec3(c.mul(6.0), u.uSeed.mul(9.0).add(u.uTime.mul(0.35))))),
          float(4.0)
        );
        alphaExpr = burn.mul(0.85).mul(fadeOut);
        colorExpr = mix(u.uColorA, u.uColorB, embers.mul(float(1.0).sub(u.uAge))).add(
          embers.mul(u.uColorB).mul(2.5).mul(float(1.0).sub(smoothstep(0.0, 0.6, u.uAge)))
        );
      } else if (type === DecalType.RIPPLE) {
        const radius = mix(0.05, 1.0, sqrt(max(u.uAge, float(0.0))));
        const ring = float(1.0).sub(smoothstep(0.0, max(u.uWidth, float(1e-4)), abs(d.sub(radius))));
        const inner = float(1.0).sub(smoothstep(radius.sub(0.35), radius, d)).mul(0.22);
        const wobble = float(0.75).add(snoise(vec3(c.mul(5.0), u.uSeed.mul(4.0).add(u.uTime))).mul(0.25));
        alphaExpr = ring.mul(wobble).add(inner).mul(fadeOut);
        colorExpr = mix(u.uColorA, u.uColorB, ring);
      } else if (type === DecalType.CRACK) {
        const ang = atan(c.y, c.x);
        const branch = ridged(vec3(cos(ang), sin(ang), u.uSeed.mul(5.0)).mul(2.6), 4);
        const spread = smoothstep(0.0, 0.45, u.uAge);
        const safeSpread = max(spread, float(1e-4));
        const radial = select(
          spread.greaterThan(1e-4),
          float(1.0).sub(smoothstep(safeSpread.mul(0.35), safeSpread, d)),
          float(0.0)
        );
        const crack = smoothstep(float(0.55).sub(u.uWidth.mul(0.35)), 0.85, branch).mul(radial);
        const glow = crack.mul(float(1.0).sub(smoothstep(0.1, 0.8, u.uAge)));
        alphaExpr = clamp(crack.mul(0.95).mul(fadeOut), 0.0, 1.0);
        colorExpr = mix(u.uColorA, u.uColorB, glow).add(u.uColorB.mul(glow).mul(1.8));
      } else if (type === DecalType.SHOCKWAVE) {
        const radius = mix(0.0, 1.0, safePow(u.uAge, float(0.55)));
        const ring = float(1.0).sub(smoothstep(0.0, max(u.uWidth, float(1e-4)), abs(d.sub(radius))));
        alphaExpr = ring.mul(float(1.0).sub(u.uAge)).mul(0.9);
        colorExpr = mix(u.uColorA, u.uColorB, ring);
      } else if (type === DecalType.DUSTRING) {
        const radius = mix(0.1, 1.0, safePow(u.uAge, float(0.4)));
        const n = fbm3(vec3(c.mul(3.1), u.uSeed.mul(7.0).add(u.uTime.mul(0.2))));
        const puff = float(1.0)
          .sub(smoothstep(radius.mul(0.35), radius, d))
          .mul(float(0.6).add(n.mul(0.5)));
        alphaExpr = puff.mul(float(1.0).sub(u.uAge)).mul(0.7);
        colorExpr = mix(u.uColorA, u.uColorB, n.mul(0.5).add(0.5));
      } else if (type === DecalType.FROST) {
        const seed = u.uSeed.mul(37.0);
        const sharp = clamp(u.uWidth, 0.05, 4.0);
        const q = c.mul(max(float(0.35), u.uRadius));

        const warp = vec2(fbm3(vec3(q.mul(0.55), seed)), fbm3(vec3(q.mul(0.55), seed.add(5.7)))).mul(0.45);
        const lobes = fbm3(vec3(q.mul(0.8).add(warp), seed.add(13.0)));
        const grow = safePow(u.uAge, float(0.3));
        const reach = d.mul(float(1.0).sub(lobes.mul(0.4)));
        const cover = float(1.0).sub(smoothstep(grow.sub(0.38), grow, reach));
        If(cover.lessThan(0.004), () => {
          Discard();
        });

        const e = float(0.16);
        const h = snowDepth(q, seed, sharp);
        const hx = snowDepth(q.add(vec2(e, 0.0)), seed, sharp);
        const hy = snowDepth(q.add(vec2(0.0, e)), seed, sharp);
        const nrm = normalize(vec3(h.sub(hx).div(e).mul(0.3), 1.0, h.sub(hy).div(e).mul(0.3)));

        const lambert = clamp(dot(nrm, normalize(vLight)), 0.0, 1.0);
        const shade = float(0.36).add(safePow(lambert, float(0.8)).mul(0.64));
        const lie = smoothstep(0.1, 0.52, cover.mul(float(0.34).add(h.mul(0.78))));

        const baseFrostCol = mix(u.uColorB.mul(0.55), mix(u.uColorA, vec3(1.0), 0.45), shade);
        const glint = smoothstep(
          0.9,
          1.0,
          snoise01(vec3(q.mul(9.0), floor(u.uTime.mul(7.0)).mul(0.37).add(seed)))
        );
        const litCol = baseFrostCol.add(
          glint.mul(safePow(lambert, float(2.0))).mul(1.5).mul(float(1.0).sub(smoothstep(0.0, 0.7, u.uAge)))
        );
        const lip = float(1.0)
          .sub(smoothstep(0.0, 0.1, abs(reach.sub(grow))))
          .mul(float(1.0).sub(smoothstep(0.0, 0.5, u.uAge)));
        colorExpr = mix(litCol, mix(u.uColorB, vec3(1.0), 0.6), lip.mul(0.55));
        alphaExpr = clamp(lie.mul(fadeOut).mul(0.95).add(lip.mul(cover).mul(0.25).mul(fadeOut)), 0.0, 1.0);
      } else if (type === DecalType.FOAM) {
        const front = mix(0.12, 1.0, safePow(u.uAge, float(0.42)));
        const n = fbm3(vec3(c.mul(2.6), u.uSeed.mul(17.0).add(u.uTime.mul(0.12))));
        const ang = atan(c.y, c.x);
        const fingers = float(0.68).add(snoise(vec3(cos(ang), sin(ang), u.uSeed.mul(3.0)).mul(3.5)).mul(0.32));
        const edge = d.add(n.mul(0.26));
        const reach = front.mul(fingers);

        const sheet = float(1.0).sub(smoothstep(reach.sub(0.3), reach, edge));
        const drain = smoothstep(
          reach.mul(u.uAge).mul(0.9).sub(0.05),
          reach.mul(u.uAge).add(0.3),
          edge.add(n.mul(0.12))
        );
        const foam = sheet.mul(mix(1.0, drain, smoothstep(0.12, 0.85, u.uAge)));
        const cell = voronoi2(c.mul(9.0).add(u.uSeed.mul(30.0)));
        const bubbles = float(1.0).sub(smoothstep(0.04, 0.55, cell.x));
        const rim = float(1.0)
          .sub(smoothstep(0.0, 0.09, abs(edge.sub(reach))))
          .mul(float(1.0).sub(u.uAge));
        const wet = sheet.mul(float(1.0).sub(smoothstep(0.3, 1.0, u.uAge)));
        const mask = clamp(foam.mul(float(0.5).add(bubbles.mul(0.65))).add(rim.mul(0.9)), 0.0, 1.0);
        alphaExpr = clamp(wet.mul(0.5).add(mask), 0.0, 1.0).mul(fadeOut);
        colorExpr = mix(u.uColorA, u.uColorB, clamp(mask.mul(1.3), 0.0, 1.0));
      } else {
        // ARC
        const warp = fbm3(vec3(c.mul(1.7), u.uSeed.mul(3.0))).mul(0.5);
        const fil = ridged(vec3(c.mul(float(2.4).add(u.uWidth.mul(4.0))).add(warp), u.uSeed.mul(11.0)), 4);
        const veins = smoothstep(0.7, 0.96, fil);
        const grow = safePow(u.uAge, float(0.35));
        const safeGrow = max(grow, float(1e-4));
        const edge = d.add(fbm3(vec3(c.mul(2.2), u.uSeed.mul(5.0))).mul(0.25));
        const front = select(
          grow.greaterThan(1e-4),
          float(1.0).sub(smoothstep(safeGrow.mul(0.15), safeGrow, edge)),
          float(0.0)
        );
        const hot = veins.mul(front).mul(float(1.0).sub(smoothstep(0.0, 0.45, u.uAge)));
        alphaExpr = clamp(veins.mul(front).mul(1.1), 0.0, 1.0).mul(fadeOut);
        colorExpr = mix(u.uColorA, u.uColorB, clamp(veins.mul(1.4), 0.0, 1.0)).add(
          u.uColorB.mul(hot).mul(1.8)
        );
      }

      const alpha = alphaExpr.mul(u.uIntensity);
      If(alpha.lessThan(0.004), () => {
        Discard();
      });

      return vec4(colorExpr.mul(u.uGlobalGlow), alpha);
    });

    const material = createVfxNodeMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: additive ? AdditiveBlending : NormalBlending,
      uniforms: u
    });
    material.name = `GroundDecal_${type}`;
    material.fragmentNode = decalFrag();

    const mesh = new Mesh(this.geometry, material);
    mesh.layers.set(LAYER.VFX);
    mesh.renderOrder = additive ? 8 : 6;
    mesh.frustumCulled = false;

    return { mesh, material, type, age: 0, life: 1, radius: 1, growth: 0 };
  }

  prewarm() {
    const warmed = Object.values(DecalType).map((type) => {
      const decal = this._poolFor(type).acquire();
      decal.mesh.visible = true;
      this.group.add(decal.mesh);
      return decal;
    });

    return () => {
      for (const decal of warmed) this._poolFor(decal.type).release(decal);
    };
  }

  spawn(type, position, options = {}) {
    const {
      radius = 2,
      life = 2,
      colorA = null,
      colorB = null,
      intensity = 1,
      width = 0.12,
      growth = 0,
      height = 0.02
    } = options;

    const decal = this._poolFor(type).acquire();
    const u = decal.material.uniforms;

    decal.age = 0;
    decal.life = Math.max(0.05, life);
    decal.radius = radius;
    decal.growth = growth;

    u.uAge.value = 0;
    u.uSeed.value = rng.random();
    u.uIntensity.value = intensity;
    u.uWidth.value = width;
    u.uRadius.value = radius;
    if (colorA) u.uColorA.value.copy(colorA);
    if (colorB) u.uColorB.value.copy(colorB);

    decal.mesh.position.set(position.x, height, position.z);
    decal.mesh.rotation.y = rng.random() * Math.PI * 2;
    decal.mesh.scale.setScalar(radius * 2);
    decal.mesh.visible = true;

    this.group.add(decal.mesh);
    this.active.push(decal);
    return decal;
  }

  update(dt) {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const decal = this.active[i];
      decal.age += dt;
      const t = decal.age / decal.life;
      decal.material.uniforms.uAge.value = t;

      if (decal.growth !== 0) {
        decal.mesh.scale.setScalar(decal.radius * 2 * (1 + decal.growth * t));
      }

      if (t >= 1) {
        this.active.splice(i, 1);
        this._poolFor(decal.type).release(decal);
      }
    }
  }

  clear() {
    for (const decal of this.active) this._poolFor(decal.type).release(decal);
    this.active.length = 0;
  }

  dispose() {
    this.clear();
    for (const pool of this.pools.values()) pool.dispose((decal) => decal.material.dispose());
    this.pools.clear();
    this.geometry.dispose();
    this.group.parent?.remove(this.group);
  }
}
