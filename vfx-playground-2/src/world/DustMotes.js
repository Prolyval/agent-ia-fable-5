import {
  Sprite,
  InstancedBufferAttribute,
  AdditiveBlending,
  Vector3
} from 'three';
import { PointsNodeMaterial } from 'three/webgpu';
import {
  Fn,
  If,
  Discard,
  instancedBufferAttribute,
  uniform,
  varying,
  modelViewMatrix,
  uv,
  float,
  vec3,
  vec4,
  length,
  max,
  mix,
  mod,
  sin,
  smoothstep
} from 'three/tsl';
import { settings } from '../config/settings.js';
import { curlNoise } from '../shaders/tsl/noise.js';
import { LAYER } from '../core/Layers.js';
import { createRng } from '../utils/rng.js';

const COUNT = 2600;
const VOLUME = new Vector3(46, 14, 46);

/**
 * Ambient floating dust.
 *
 * Uses an instanced `Sprite` (`count = 2600`) with `PointsNodeMaterial` instead
 * of `THREE.Points` because WebGPU `point-list` primitives are fixed at 1×1 px.
 * The whole animation (drift, curl, twinkle, wrapping inside the volume) runs
 * in TSL on the GPU, so the CPU cost per frame is one uniform write.
 */
export class DustMotes {
  constructor() {
    const positions = new Float32Array(COUNT * 3);
    const seeds = new Float32Array(COUNT);

    const dustRng = createRng(42);
    for (let i = 0; i < COUNT; i++) {
      positions[i * 3 + 0] = (dustRng.random() - 0.5) * VOLUME.x;
      positions[i * 3 + 1] = dustRng.random() * VOLUME.y;
      positions[i * 3 + 2] = (dustRng.random() - 0.5) * VOLUME.z;
      seeds[i] = dustRng.random();
    }

    this._posAttr = new InstancedBufferAttribute(positions, 3);
    this._seedAttr = new InstancedBufferAttribute(seeds, 1);

    const aBasePos = instancedBufferAttribute(this._posAttr);
    const aSeed = instancedBufferAttribute(this._seedAttr);

    const uTime = uniform(0);
    const uAmount = uniform(1);
    const uSize = uniform(20);
    const uPixelRatio = uniform(1);
    const uVolume = uniform(VOLUME.clone());

    const computePos = Fn(() => {
      const p = aBasePos.toVar();
      const t = uTime.mul(float(0.05).add(aSeed.mul(0.06)));
      p.y.addAssign(mod(uTime.mul(float(0.12).add(aSeed.mul(0.25))), uVolume.y));
      p.y.assign(mod(p.y, uVolume.y));
      p.addAssign(curlNoise(p.mul(0.06).add(vec3(0.0, t, 0.0))).mul(1.35));
      return p;
    });

    const driftedPos = computePos();
    const mv = modelViewMatrix.mul(vec4(driftedPos, 1.0));
    const dist = mv.z.negate();

    const twinkle = float(0.55).add(
      sin(uTime.mul(float(1.1).add(aSeed.mul(2.6))).add(aSeed.mul(40.0))).mul(0.45)
    );
    const vAlpha = varying(
      twinkle.mul(float(1.0).sub(smoothstep(12.0, 90.0, dist))).mul(smoothstep(0.5, 4.0, dist)),
      'vDustAlpha'
    );
    const vSeed = varying(aSeed, 'vDustSeed');

    // PointsNodeMaterial multiplies `sizeNode` by `screenDPR` internally, so we
    // omit uPixelRatio here and set `sizeAttenuation: false` for exact pixel parity
    // with WebGL `gl_PointSize = uSize * uPixelRatio * (0.35 + aSeed * 0.9) / max(dist, 1.0)`.
    const sizeExpr = uSize.mul(float(0.35).add(aSeed.mul(0.9))).div(max(dist, float(1.0)));

    const dustFrag = Fn(() => {
      const p = uv().sub(0.5);
      const d = length(p);
      If(d.greaterThan(0.5), () => {
        Discard();
      });
      const mask = float(1.0).sub(smoothstep(0.02, 0.5, d));
      const tint = mix(vec3(1.0, 0.93, 0.78), vec3(0.78, 0.9, 1.0), vSeed);
      const a = mask.mul(vAlpha).mul(uAmount).mul(0.3);
      If(a.lessThan(0.002), () => {
        Discard();
      });
      return vec4(tint, a);
    });

    this.material = new PointsNodeMaterial({
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      fog: false,
      sizeAttenuation: false,
      alphaToCoverage: false
    });
    this.material.name = 'DustMotes';
    this.material.positionNode = driftedPos;
    this.material.sizeNode = sizeExpr;
    this.material.fragmentNode = dustFrag();
    this.material.uniforms = {
      uTime,
      uAmount,
      uSize,
      uPixelRatio,
      uVolume
    };

    this.points = new Sprite(this.material);
    this.points.count = COUNT;
    this.points.frustumCulled = false;
    this.points.layers.set(LAYER.VFX);
    this.points.renderOrder = -1;
    this.points.name = 'DustMotes';
  }

  setPixelRatio(ratio) {
    this.material.uniforms.uPixelRatio.value = ratio;
  }

  update(elapsed, anchor) {
    this.material.uniforms.uTime.value = elapsed;
    this.material.uniforms.uAmount.value = settings.environment.dustAmount;
    // Keep the volume centred on the action without re-uploading positions.
    if (anchor) this.points.position.set(anchor.x, 0, anchor.z);
  }

  dispose() {
    this.points.geometry.dispose();
    this.material.dispose();
  }
}
