import {
  Mesh,
  IcosahedronGeometry,
  AdditiveBlending,
  Color,
  Group,
  DoubleSide
} from 'three';
import {
  Fn,
  If,
  Discard,
  uniform,
  varying,
  positionLocal,
  positionWorld,
  normalLocal,
  normalWorld,
  cameraPosition,
  float,
  vec3,
  vec4,
  clamp,
  mix,
  normalize,
  smoothstep
} from 'three/tsl';
import { fbm4, ridged, voronoi2 } from '../shaders/tsl/noise.js';
import {
  fresnelTerm,
  dissolveMask,
  gradient4,
  softDepthFade,
  safePow,
  createVfxNodeMaterial
} from '../shaders/tsl/common.js';
import { sharedUniforms } from '../core/FrameUniforms.js';
import { LAYER } from '../core/Layers.js';
import { ObjectPool } from '../utils/ObjectPool.js';
import { Easing } from '../utils/math.js';
import { rng } from '../utils/rng.js';

export const BurstMode = Object.freeze({
  FIRE: 0,
  WATER: 1,
  AIR: 2,
  EARTH: 3,
  FROST: 4,
  STORM: 5
});

/**
 * Pooled expanding shells used for every element's impact.
 */
export class BurstSystem {
  constructor(scene) {
    this.group = new Group();
    this.group.name = 'Bursts';
    scene.add(this.group);

    this.geometry = new IcosahedronGeometry(1, 4);
    this.pools = new Map();
    this.active = [];
  }

  _poolFor(mode) {
    let pool = this.pools.get(mode);
    if (!pool) {
      pool = new ObjectPool(
        () => this._create(mode),
        (burst) => {
          burst.mesh.visible = false;
          this.group.remove(burst.mesh);
        }
      );
      this.pools.set(mode, pool);
    }
    return pool;
  }

  _create(mode) {
    const u = sharedUniforms({
      uAge: uniform(0),
      uSeed: uniform(rng.random()),
      uDisplace: uniform(0.45),
      uTurbulence: uniform(1),
      uIntensity: uniform(1),
      uFresnel: uniform(1),
      uOpacity: uniform(1),
      uColorA: uniform(new Color(1, 0.9, 0.6)),
      uColorB: uniform(new Color(1, 0.45, 0.1)),
      uColorC: uniform(new Color(0.4, 0.08, 0.03))
    });

    const np = normalLocal
      .mul(float(1.6).add(u.uAge.mul(1.4)))
      .add(vec3(u.uSeed.mul(13.0)))
      .sub(vec3(0.0, u.uTime.mul(0.6), 0.0));
    const dispNoise = fbm4(np).mul(0.6).add(ridged(np.mul(1.3), 4).mul(0.4));
    const vDisp = varying(dispNoise, 'vBurstDisp');

    const dispPos = positionLocal.add(
      normalLocal.mul(dispNoise).mul(u.uDisplace).mul(float(0.35).add(u.uAge.mul(0.9))).mul(u.uTurbulence)
    );

    const burstFrag = Fn(() => {
      const nW = normalize(normalWorld);
      const vDir = cameraPosition.sub(positionWorld);
      const fres = fresnelTerm(vDir, nW, float(2.2), float(1.0)).mul(u.uFresnel);
      const heat = clamp(vDisp.mul(0.5).add(0.5), 0.0, 1.0);
      const dis = dissolveMask(heat, u.uAge.mul(1.15).sub(0.15), float(0.3));
      const oneMinusAge = float(1.0).sub(u.uAge);

      let colorExpr;
      let alphaExpr;

      if (mode === BurstMode.FIRE) {
        colorExpr = gradient4(
          u.uColorA,
          u.uColorB,
          u.uColorC,
          u.uColorC.mul(0.15),
          float(1.0).sub(heat)
        ).add(dis.y.mul(u.uColorA).mul(3.0));
        alphaExpr = u.uOpacity.mul(oneMinusAge).mul(float(0.55).add(fres.mul(0.8))).mul(dis.x);
      } else if (mode === BurstMode.WATER) {
        const crestFoam = smoothstep(0.5, 0.95, heat);
        const bubbles = float(1.0).sub(
          smoothstep(0.05, 0.55, voronoi2(nW.xy.mul(11.0).add(nW.z.mul(4.0)).add(u.uSeed)).x)
        );
        const base = mix(u.uColorA, u.uColorB, heat.mul(0.85));
        colorExpr = mix(base, u.uColorC.mul(float(0.75).add(bubbles.mul(0.5))), crestFoam).add(
          u.uColorC.mul(fres).mul(0.9)
        );
        alphaExpr = u.uOpacity
          .mul(oneMinusAge)
          .mul(float(0.2).add(fres.mul(0.85)).add(crestFoam.mul(0.8)))
          .mul(dis.x);
      } else if (mode === BurstMode.AIR) {
        colorExpr = mix(u.uColorA, u.uColorB, fres);
        alphaExpr = u.uOpacity.mul(oneMinusAge).mul(fres).mul(0.85).mul(dis.x);
      } else if (mode === BurstMode.EARTH) {
        colorExpr = mix(u.uColorA, u.uColorB, heat.mul(0.8));
        alphaExpr = u.uOpacity.mul(oneMinusAge).mul(float(0.5).add(heat.mul(0.4))).mul(dis.x);
      } else if (mode === BurstMode.FROST) {
        const plates = smoothstep(0.42, 0.95, heat);
        const rime = float(1.0).sub(
          smoothstep(0.05, 0.55, voronoi2(nW.xy.mul(9.0).add(nW.z.mul(3.0)).add(u.uSeed)).x)
        );
        const base = mix(u.uColorA, u.uColorB, heat.mul(0.9));
        colorExpr = mix(base, u.uColorC.mul(float(0.7).add(rime.mul(0.6))), plates).add(
          u.uColorC.mul(fres).mul(1.3)
        );
        alphaExpr = u.uOpacity
          .mul(oneMinusAge)
          .mul(float(0.16).add(fres.mul(0.95)).add(plates.mul(0.7)))
          .mul(dis.x);
      } else {
        // STORM
        const fil = ridged(
          nW.mul(float(5.0).add(u.uAge.mul(7.0)))
            .add(vec3(u.uSeed.mul(9.0)))
            .add(vec3(0.0, u.uTime.mul(3.4), 0.0)),
          4
        );
        const arcs = smoothstep(0.8, 0.97, fil).mul(float(1.0).sub(u.uAge.mul(0.6)));
        const rim = safePow(fres, float(1.6));
        const base = mix(u.uColorA, u.uColorB, heat.mul(0.5));
        colorExpr = mix(base, u.uColorC, arcs)
          .add(u.uColorC.mul(rim).mul(1.2))
          .add(u.uColorC.mul(arcs).mul(2.4));
        alphaExpr = u.uOpacity.mul(oneMinusAge).mul(rim.mul(0.55).add(arcs.mul(0.9))).mul(dis.x);
      }

      const alpha = clamp(alphaExpr, 0.0, 1.0).mul(softDepthFade(float(0.6)));
      If(alpha.lessThan(0.004), () => {
        Discard();
      });

      const finalCol = colorExpr
        .mul(u.uIntensity)
        .mul(u.uGlobalGlow)
        .mul(mix(0.7, 1.0, u.uShaderIntensity));
      return vec4(finalCol, alpha);
    });

    const material = createVfxNodeMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: AdditiveBlending,
      side: DoubleSide,
      uniforms: u
    });
    material.name = `BurstSphere_${mode}`;
    material.positionNode = dispPos;
    material.fragmentNode = burstFrag();

    const mesh = new Mesh(this.geometry, material);
    mesh.layers.set(LAYER.VFX);
    mesh.renderOrder = 14;
    mesh.frustumCulled = false;

    return { mesh, material, mode, age: 0, life: 1, radius: 1, endRadius: 2 };
  }

  prewarm() {
    const warmed = Object.values(BurstMode).map((mode) => {
      const burst = this._poolFor(mode).acquire();
      burst.mesh.visible = true;
      this.group.add(burst.mesh);
      return burst;
    });

    return () => {
      for (const burst of warmed) this._poolFor(burst.mode).release(burst);
    };
  }

  spawn(mode, position, options = {}) {
    const {
      radius = 0.4,
      endRadius = 3,
      life = 0.9,
      intensity = 1,
      opacity = 1,
      fresnel = 1,
      displace = 0.45,
      turbulence = 1,
      colorA = null,
      colorB = null,
      colorC = null,
      squash = 1
    } = options;

    const burst = this._poolFor(mode).acquire();
    const u = burst.material.uniforms;

    burst.age = 0;
    burst.life = Math.max(0.05, life);
    burst.radius = radius;
    burst.endRadius = endRadius;
    burst.squash = squash;

    u.uAge.value = 0;
    u.uSeed.value = rng.random() * 10;
    u.uIntensity.value = intensity;
    u.uOpacity.value = opacity;
    u.uFresnel.value = fresnel;
    u.uDisplace.value = displace;
    u.uTurbulence.value = turbulence;
    if (colorA) u.uColorA.value.copy(colorA);
    if (colorB) u.uColorB.value.copy(colorB);
    if (colorC) u.uColorC.value.copy(colorC);

    burst.mesh.position.copy(position);
    burst.mesh.scale.setScalar(radius);
    burst.mesh.visible = true;
    this.group.add(burst.mesh);
    this.active.push(burst);
    return burst;
  }

  update(dt) {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const burst = this.active[i];
      burst.age += dt;
      const t = Math.min(1, burst.age / burst.life);
      burst.material.uniforms.uAge.value = t;

      const scale = burst.radius + (burst.endRadius - burst.radius) * Easing.outQuint(t);
      burst.mesh.scale.set(scale, scale * burst.squash, scale);

      if (t >= 1) {
        this.active.splice(i, 1);
        this._poolFor(burst.mode).release(burst);
      }
    }
  }

  clear() {
    for (const burst of this.active) this._poolFor(burst.mode).release(burst);
    this.active.length = 0;
  }

  dispose() {
    this.clear();
    for (const pool of this.pools.values()) pool.dispose((burst) => burst.material.dispose());
    this.pools.clear();
    this.geometry.dispose();
    this.group.parent?.remove(this.group);
  }
}
