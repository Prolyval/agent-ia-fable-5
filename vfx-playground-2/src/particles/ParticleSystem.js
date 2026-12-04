import {
  InstancedBufferGeometry,
  InstancedBufferAttribute,
  BufferAttribute,
  Mesh,
  AdditiveBlending,
  NormalBlending,
  Color,
  Vector3,
  Sphere,
  DynamicDrawUsage,
  DoubleSide
} from 'three';
import {
  Fn,
  If,
  Discard,
  attribute,
  uniform,
  varying,
  varyingProperty,
  positionLocal,
  modelViewMatrix,
  cameraProjectionMatrix,
  float,
  vec2,
  vec3,
  vec4,
  abs,
  atan,
  clamp,
  cos,
  dot,
  exp,
  length,
  max,
  mix,
  normalize,
  select,
  sin,
  smoothstep
} from 'three/tsl';
import { curlNoise, fbm3, rot2 } from '../shaders/tsl/noise.js';
import { gradient4, softDepthFade, createVfxNodeMaterial } from '../shaders/tsl/common.js';
import { frame, sharedUniforms } from '../core/FrameUniforms.js';
import { LAYER } from '../core/Layers.js';
import { rng } from '../utils/rng.js';

/** Fragment silhouettes. Everything is procedural — no sprite textures. */
export const ParticleShape = Object.freeze({
  SOFT: 0, // round, feathered — embers, droplets, dust
  SMOKE: 1, // fbm-eroded puff
  STREAK: 2, // velocity aligned spark
  LEAF: 3, // tapered leaf silhouette
  CHIP: 4, // angular rock fragment
  RING: 5 // thin expanding ring — shockwaves
});

/**
 * Packed per-instance attributes (4× vec4 + 1× float = 5 vertex buffers).
 * Keeping the total vertex buffer count <= 6 (1 geometry + 5 instanced) stays
 * safely below WebGPU's `maxVertexBuffers = 8` limit.
 *
 * Layout:
 * - `startSpawn` (vec4): start.xyz, spawn
 * - `originLife` (vec4): origin.xyz, life
 * - `velSize`    (vec4): velocity.xyz, size
 * - `colorSeed`  (vec4): color.rgb, seed
 * - `spin`       (float): spin
 */
const PACKED = {
  startSpawn: 4,
  originLife: 4,
  velSize: 4,
  colorSeed: 4,
  spin: 1
};

const _tmpVec = new Vector3();

/**
 * A pooled, GPU-simulated particle system in TSL.
 *
 * Uses `InstancedBufferGeometry` + 5 packed `InstancedBufferAttribute`s
 * (`Float32Array`, 4-byte aligned for native `addUpdateRange` partial uploads).
 */
export class ParticleSystem {
  constructor({
    name,
    capacity = 2000,
    shape = ParticleShape.SOFT,
    additive = true,
    curl = false,
    stretch = false,
    swirl = false,
    lit = false,
    softFade = 0.6
  }) {
    this.name = name;
    this.capacity = capacity;
    this.cursor = 0;

    /* ---------------- geometry ---------------- */
    const geometry = new InstancedBufferGeometry();
    geometry.setAttribute(
      'position',
      new BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3)
    );
    geometry.setIndex(new BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1));

    this.data = {};
    this.attributes = {};
    for (const [key, itemSize] of Object.entries(PACKED)) {
      const array = new Float32Array(capacity * itemSize);
      const attr = new InstancedBufferAttribute(array, itemSize).setUsage(DynamicDrawUsage);
      this.data[key] = array;
      this.attributes[key] = attr;
      geometry.setAttribute(`a${key[0].toUpperCase()}${key.slice(1)}`, attr);
    }
    geometry.instanceCount = capacity;
    geometry.boundingSphere = new Sphere(new Vector3(), 1e4);
    this.geometry = geometry;

    /* ---------------- material (TSL) ---------------- */
    const u = sharedUniforms({
      uGravity: uniform(new Vector3(0, -4.5, 0)),
      uDrag: uniform(0.9),
      uTurbulence: uniform(0.6),
      uTurbFrequency: uniform(0.45),
      uTurbSpeed: uniform(0.35),
      uSwirl: uniform(0),
      uSwirlExpand: uniform(0.4),
      uSpeedScale: uniform(1),
      uSizeScale: uniform(1),
      uLifeScale: uniform(1),
      uEndSize: uniform(0.4),
      uSizeIn: uniform(0.08),
      uFadeIn: uniform(0.08),
      uFadeOut: uniform(0.55),
      uOpacity: uniform(1),
      uGlow: uniform(1),
      uStretch: uniform(0.15),
      uSoftFade: uniform(softFade),
      uColor0: uniform(new Color(1, 1, 1)),
      uColor1: uniform(new Color(1, 0.7, 0.3)),
      uColor2: uniform(new Color(0.6, 0.15, 0.05)),
      uColor3: uniform(new Color(0.08, 0.06, 0.06)),
      uLightDir: uniform(new Vector3(0.4, 0.8, 0.35).normalize()),
      uSoftness: uniform(1)
    });

    const aStartSpawn = attribute('aStartSpawn', 'vec4');
    const aOriginLife = attribute('aOriginLife', 'vec4');
    const aVelSize = attribute('aVelSize', 'vec4');
    const aColorSeed = attribute('aColorSeed', 'vec4');
    const aSpin = attribute('aSpin', 'float');

    const aStart = aStartSpawn.xyz;
    const aSpawn = aStartSpawn.w;
    const aOrigin = aOriginLife.xyz;
    const aLife = aOriginLife.w;
    const aVelocity = aVelSize.xyz;
    const aSize = aVelSize.w;
    const aColor = aColorSeed.xyz;
    const aSeed = aColorSeed.w;

    const vUv = varying(positionLocal.xy.add(0.5), 'vPartUv');
    const vSeed = varying(aSeed, 'vPartSeed');
    const vTint = varying(aColor, 'vPartTint');
    const vT = varyingProperty('float', 'vPartT');
    const vFragDist = varyingProperty('float', 'vPartFragDist');
    const vNormalish = varyingProperty('vec3', 'vPartNormalish');

    const partVert = Fn(() => {
      const life = aLife.mul(u.uLifeScale);
      const age = u.uTime.sub(aSpawn);
      const t = age.div(max(life, float(1e-4)));
      vT.assign(t);
      vFragDist.assign(float(0.0));
      vNormalish.assign(vec3(0.0, 0.0, 1.0));

      const outClip = vec4(2.0, 2.0, 2.0, 1.0).toVar();

      If(age.greaterThanEqual(0.0).and(t.lessThanEqual(1.0)), () => {
        const vel = aVelocity.mul(u.uSpeedScale);
        const k = max(u.uDrag, float(1e-3));
        const travel = float(1.0).sub(exp(k.negate().mul(age))).div(k);

        const pos = aStart
          .add(vel.mul(travel))
          .add(u.uGravity.mul(0.5).mul(age).mul(age))
          .toVar();

        if (swirl) {
          const anchor = aOrigin.add(vel.mul(travel));
          const rel = aStart.sub(aOrigin);
          const ang = u.uSwirl.mul(age).add(aSeed.mul(6.2831));
          const c = cos(ang);
          const s = sin(ang);
          const rotated = vec3(
            rel.x.mul(c).sub(rel.z.mul(s)),
            rel.y,
            rel.x.mul(s).add(rel.z.mul(c))
          ).mul(float(1.0).add(u.uSwirlExpand.mul(t)));
          pos.assign(anchor.add(rotated).add(vec3(0.0, u.uGravity.y.mul(0.5).mul(age).mul(age), 0.0)));
        }

        if (curl) {
          const cn = curlNoise(
            aStart.mul(u.uTurbFrequency).add(vec3(0.0, u.uTime.mul(u.uTurbSpeed), 0.0)).add(aSeed.mul(4.0))
          );
          pos.addAssign(cn.mul(u.uTurbulence).mul(age));
        } else {
          const wobble = vec3(
            sin(age.mul(3.1).add(aSeed.mul(41.0))),
            cos(age.mul(2.3).add(aSeed.mul(17.0))),
            sin(age.mul(2.7).add(aSeed.mul(73.0)))
          );
          pos.addAssign(wobble.mul(u.uTurbulence).mul(age).mul(0.55));
        }

        const mvPos = modelViewMatrix.mul(vec4(pos, 1.0)).toVar();
        vFragDist.assign(mvPos.z.negate());

        const grow = smoothstep(0.0, max(u.uSizeIn, float(1e-3)), t);
        const sz = aSize.mul(u.uSizeScale).mul(mix(1.0, u.uEndSize, t)).mul(grow);
        const corner = positionLocal.xy.mul(sz).toVar();

        if (stretch) {
          const velView = modelViewMatrix.mul(vec4(vel, 0.0)).xyz;
          const dir = normalize(velView.xy.add(vec2(1e-5)));
          const perp = vec2(dir.y.negate(), dir.x);
          const stretchFactor = float(1.0).add(u.uStretch.mul(length(vel)));
          corner.assign(
            dir.mul(positionLocal.y.mul(sz).mul(stretchFactor)).add(perp.mul(positionLocal.x.mul(sz)))
          );
          vNormalish.assign(vec3(dir, 0.0));
        } else {
          const rot = aSpin.mul(age).add(aSeed.mul(6.2831));
          corner.assign(rot2(rot).mul(corner));
          vNormalish.assign(normalize(vec3(positionLocal.xy, 0.75)));
        }

        mvPos.xy.addAssign(corner);
        outClip.assign(cameraProjectionMatrix.mul(mvPos));
      });

      return outClip;
    });

    const partFrag = Fn(() => {
      // Sample linear depth prepass before any Discard() for WGSL uniformity.
      const soft = softDepthFade(u.uSoftFade, vFragDist);

      If(vT.lessThan(0.0).or(vT.greaterThan(1.0)), () => {
        Discard();
      });

      const c = vUv.sub(0.5).mul(2.0);
      const d = length(c);

      let mask;
      if (shape === ParticleShape.SOFT) {
        mask = float(1.0).sub(smoothstep(0.0, 1.0, d));
      } else if (shape === ParticleShape.SMOKE) {
        const n = fbm3(vec3(c.mul(1.6), vSeed.mul(21.0).add(u.uTime.mul(0.25))));
        mask = float(1.0).sub(smoothstep(0.05, 1.0, d.add(n.mul(0.42)))).mul(0.9);
      } else if (shape === ParticleShape.STREAK) {
        const core = float(1.0).sub(smoothstep(0.0, 1.0, abs(c.x).mul(3.4)));
        const len = float(1.0).sub(smoothstep(0.0, 1.0, abs(c.y)));
        mask = core.mul(len);
      } else if (shape === ParticleShape.LEAF) {
        const w = max(float(0.0), float(1.0).sub(c.y.mul(c.y)));
        const safeW = max(w, float(1e-4));
        const body = select(
          w.greaterThan(1e-4),
          float(1.0).sub(smoothstep(safeW.mul(0.3), safeW.mul(0.62), abs(c.x))),
          float(0.0)
        );
        const vein = float(1.0).sub(smoothstep(0.0, 0.06, abs(c.x))).mul(0.35);
        mask = clamp(body.sub(vein.mul(0.4)), 0.0, 1.0);
      } else if (shape === ParticleShape.CHIP) {
        const ang = atan(c.y, c.x);
        const r = float(0.62)
          .add(sin(ang.mul(5.0).add(vSeed.mul(30.0))).mul(0.24))
          .add(sin(ang.mul(9.0).sub(vSeed.mul(11.0))).mul(0.1));
        mask = float(1.0).sub(smoothstep(r.sub(0.14), r, d));
      } else {
        // RING
        mask = float(1.0).sub(smoothstep(0.0, 0.14, abs(d.sub(0.82))));
      }

      If(mask.lessThanEqual(0.004), () => {
        Discard();
      });

      const fade = smoothstep(0.0, max(u.uFadeIn, float(1e-3)), vT).mul(
        float(1.0).sub(smoothstep(clamp(u.uFadeOut, 0.0, 0.999), 1.0, vT))
      );
      const alpha = mask.mul(fade).mul(u.uOpacity).mul(soft);
      If(alpha.lessThan(0.004), () => {
        Discard();
      });

      const color = gradient4(u.uColor0, u.uColor1, u.uColor2, u.uColor3, vT).mul(vTint).toVar();
      if (lit) {
        const ndl = dot(normalize(vNormalish), u.uLightDir).mul(0.5).add(0.5);
        color.mulAssign(mix(0.45, 1.25, ndl));
      }
      color.mulAssign(u.uGlow.mul(u.uGlobalGlow));

      return vec4(color, alpha);
    });

    this.material = createVfxNodeMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: additive ? AdditiveBlending : NormalBlending,
      side: DoubleSide,
      uniforms: u
    });
    this.material.name = `Particles:${name}`;
    this.material.vertexNode = partVert();
    this.material.fragmentNode = partFrag();

    this.mesh = new Mesh(geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.layers.set(LAYER.VFX);
    this.mesh.renderOrder = additive ? 12 : 10;
    this.mesh.name = `Particles:${name}`;

    this._ranges = [];
    this._dirty = false;
  }

  get object3D() {
    return this.mesh;
  }

  get uniforms() {
    return this.material.uniforms;
  }

  emit(count, p) {
    if (count <= 0) return;
    count = Math.min(count, this.capacity);

    const {
      position,
      radius = 0,
      direction = null,
      speed = 1,
      speedVariance = 0.35,
      spread = 0.5,
      inherit = null,
      anchor = null,
      size = 0.2,
      sizeVariance = 0.4,
      life = 1,
      lifeVariance = 0.3,
      spin = 0,
      tint = null,
      time = frame.uTime.value
    } = p;

    const d = this.data;

    for (let n = 0; n < count; n++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % this.capacity;
      this._markDirty(i);

      const i4 = i * 4;

      let ox = 0;
      let oy = 0;
      let oz = 0;
      if (radius > 0) {
        const uVal = rng.random();
        const r = radius * Math.cbrt(uVal);
        const theta = rng.random() * Math.PI * 2;
        const phi = Math.acos(2 * rng.random() - 1);
        const s = Math.sin(phi);
        ox = r * s * Math.cos(theta);
        oy = r * Math.cos(phi);
        oz = r * s * Math.sin(theta);
      }
      d.startSpawn[i4 + 0] = position.x + ox;
      d.startSpawn[i4 + 1] = position.y + oy;
      d.startSpawn[i4 + 2] = position.z + oz;
      d.startSpawn[i4 + 3] = time;

      const a = anchor ?? position;
      d.originLife[i4 + 0] = a.x;
      d.originLife[i4 + 1] = a.y;
      d.originLife[i4 + 2] = a.z;

      if (direction) {
        _tmpVec.copy(direction);
      } else {
        _tmpVec.set(0, 1, 0);
      }
      if (spread > 0) {
        _tmpVec.x += (rng.random() - 0.5) * 2 * spread;
        _tmpVec.y += (rng.random() - 0.5) * 2 * spread;
        _tmpVec.z += (rng.random() - 0.5) * 2 * spread;
      }
      _tmpVec.normalize().multiplyScalar(speed * (1 + (rng.random() - 0.5) * 2 * speedVariance));
      if (inherit) _tmpVec.add(inherit);

      d.velSize[i4 + 0] = _tmpVec.x;
      d.velSize[i4 + 1] = _tmpVec.y;
      d.velSize[i4 + 2] = _tmpVec.z;

      // Preserve exact RNG draw order from main (spread -> speed -> life -> size -> seed -> spin).
      d.originLife[i4 + 3] = Math.max(0.05, life * (1 + (rng.random() - 0.5) * 2 * lifeVariance));
      d.velSize[i4 + 3] = Math.max(0.001, size * (1 + (rng.random() - 0.5) * 2 * sizeVariance));

      if (tint) {
        d.colorSeed[i4 + 0] = tint.r;
        d.colorSeed[i4 + 1] = tint.g;
        d.colorSeed[i4 + 2] = tint.b;
      } else {
        d.colorSeed[i4 + 0] = 1;
        d.colorSeed[i4 + 1] = 1;
        d.colorSeed[i4 + 2] = 1;
      }
      d.colorSeed[i4 + 3] = rng.random();
      d.spin[i] = (rng.random() - 0.5) * 2 * spin;
    }
  }

  countLive(time) {
    const { startSpawn, originLife } = this.data;
    const lifeScale = this.uniforms.uLifeScale.value;
    let live = 0;
    for (let i = 0; i < this.capacity; i++) {
      const i4 = i * 4;
      const age = time - startSpawn[i4 + 3];
      if (age >= 0 && age <= originLife[i4 + 3] * lifeScale) live++;
    }
    return live;
  }

  _markDirty(index) {
    this._dirty = true;
    const ranges = this._ranges;
    const last = ranges[ranges.length - 1];
    if (last && index === last[0] + last[1]) {
      last[1]++;
    } else {
      ranges.push([index, 1]);
    }
  }

  /** Upload only the slots that changed this frame. */
  flush() {
    if (!this._dirty) return;
    for (const [key, itemSize] of Object.entries(PACKED)) {
      const attr = this.attributes[key];
      attr.needsUpdate = true;
      attr.clearUpdateRanges?.();
      for (const [start, count] of this._ranges) {
        attr.addUpdateRange?.(start * itemSize, count * itemSize);
      }
    }
    this._ranges.length = 0;
    this._dirty = false;
  }

  setGradient(c0, c1, c2, c3) {
    const u = this.uniforms;
    u.uColor0.value.copy(c0);
    u.uColor1.value.copy(c1);
    u.uColor2.value.copy(c2);
    u.uColor3.value.copy(c3 ?? c2);
  }

  reset() {
    const { startSpawn, originLife } = this.data;
    for (let i = 0; i < this.capacity; i++) {
      startSpawn[i * 4 + 3] = -1e4;
      originLife[i * 4 + 3] = 0;
    }
    for (const key of Object.keys(PACKED)) this.attributes[key].needsUpdate = true;
    this._ranges.length = 0;
    this._dirty = false;
    this.cursor = 0;
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
}
