import {
  Group,
  Mesh,
  SphereGeometry,
  CylinderGeometry,
  Vector3,
  BackSide,
  NormalBlending
} from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import {
  Fn,
  If,
  Discard,
  uniform,
  varying,
  positionLocal,
  positionWorld,
  uv,
  float,
  vec2,
  vec3,
  vec4,
  abs,
  atan,
  clamp,
  cos,
  exp,
  floor,
  fract,
  length,
  max,
  mix,
  normalize,
  sin,
  smoothstep
} from 'three/tsl';
import { safePow } from '../shaders/tsl/common.js';
import { hash13, snoise, fbm4 } from '../shaders/tsl/noise.js';
import { LAYER } from '../core/Layers.js';

/** Crisp pinpoint star layer using a 3D cubic cell grid on the unit sphere. */
const starLayer = Fn(([dir, scale, density, timeScale, uTime]) => {
  const p = dir.mul(scale);
  const cell = floor(p);
  const local = fract(p).sub(0.5);
  const h = hash13(cell);
  const out = float(0.0).toVar();

  If(h.greaterThanEqual(density), () => {
    const offset = vec3(
      hash13(cell.add(vec3(19.1, 7.3, 3.7))),
      hash13(cell.add(vec3(41.7, 23.9, 11.3))),
      hash13(cell.add(vec3(67.3, 53.1, 29.7)))
    )
      .sub(0.5)
      .mul(0.64);

    const d = length(local.sub(offset));
    const mag = h.sub(density).div(float(1.0).sub(density));
    const mag2 = mag.mul(mag);
    const radius = mix(0.11, 0.21, mag2);
    const core = float(1.0).sub(smoothstep(radius.mul(0.14), radius, d));
    const twinkle = float(0.8).add(
      sin(uTime.mul(float(0.7).add(mag.mul(1.9))).mul(timeScale).add(h.mul(90.0))).mul(0.2)
    );
    out.assign(core.mul(mix(0.22, 1.0, mag2)).mul(twinkle));
  });

  return out;
});

/** Rounded cauliflower-like cumulus silhouette height. */
const billowWave = Fn(([ring, freq, zOff]) => {
  const n = snoise(vec3(ring.mul(freq), zOff));
  return float(1.0).sub(abs(n));
});

/**
 * Deep starry night sky dome + three low concentric billowing cloud bands along
 * the horizon, leaving the upper ~25-30% of the showcase frame clear starry sky.
 */
export class ArenaSky {
  constructor() {
    this.group = new Group();
    this.group.name = 'ArenaSky';

    const skyGeo = new SphereGeometry(185, 48, 32);
    const uSkyTime = uniform(0);

    const vWorldDir = varying(normalize(positionLocal), 'vSkyDir');
    const skyFrag = Fn(() => {
      const dir = normalize(vWorldDir);
      const y = dir.y;

      const zenith = vec3(0.001, 0.0026, 0.0105);
      const midSky = vec3(0.004, 0.0098, 0.027);
      const horizon = vec3(0.013, 0.0235, 0.049);
      const nadir = vec3(0.001, 0.0025, 0.008);

      const col = mix(horizon, midSky, smoothstep(0.0, 0.13, y)).toVar();
      col.assign(mix(col, zenith, smoothstep(0.1, 0.3, y)));
      col.assign(mix(nadir, col, smoothstep(-0.1, 0.02, y)));

      // Subtle cool blue-navy atmospheric band behind the horizon clouds
      const haze = exp(abs(y.sub(0.035)).mul(-18.0)).mul(0.01);
      col.addAssign(vec3(0.14, 0.24, 0.44).mul(haze));

      // Crisp fine pinpoint star field across the upper night sky above the clouds
      const starMask = smoothstep(0.04, 0.12, y);
      If(starMask.greaterThan(0.001), () => {
        const s1 = starLayer(dir, float(92.0), float(0.905), float(1.0), uSkyTime);
        const s2 = starLayer(
          dir.add(vec3(3.1, 1.7, 5.3)),
          float(165.0),
          float(0.915),
          float(0.7),
          uSkyTime
        );
        const starCol = mix(
          vec3(0.68, 0.8, 1.0),
          vec3(0.98, 0.94, 0.86),
          hash13(floor(dir.mul(92.0)).add(5.0))
        );
        col.addAssign(starCol.mul(s1.mul(0.32).add(s2.mul(0.16))).mul(starMask));
      });

      return vec4(col, 1.0);
    });

    this.skyMaterial = new MeshBasicNodeMaterial({
      side: BackSide,
      depthWrite: false,
      fog: false
    });
    this.skyMaterial.name = 'ArenaSkyDome';
    this.skyMaterial.fragmentNode = skyFrag();
    this.skyMaterial.uniforms = { uTime: uSkyTime };

    this.skyMesh = new Mesh(skyGeo, this.skyMaterial);
    this.skyMesh.layers.set(LAYER.WORLD);
    this.skyMesh.renderOrder = -100;
    this.skyMesh.frustumCulled = false;
    this.group.add(this.skyMesh);

    this.cloudLayers = [];
    const layerConfigs = [
      // Far faint blue-grey cloud ridges sitting cleanly around 24-32% from top
      {
        radius: 66,
        height: 14.5,
        yOffset: 2.2,
        speed: 0.0018,
        seed: 2.3,
        opacity: 0.88,
        ridgeBase: 0.58,
        ridgeAmp: 0.44,
        topColor: [0.022, 0.038, 0.074],
        bodyColor: [0.007, 0.014, 0.031],
        deepColor: [0.003, 0.006, 0.015],
        renderOrder: -94
      },
      // Mid dark billowing cumulus bank
      {
        radius: 44,
        height: 11.2,
        yOffset: 1.5,
        speed: -0.003,
        seed: 6.9,
        opacity: 0.94,
        ridgeBase: 0.54,
        ridgeAmp: 0.48,
        topColor: [0.018, 0.032, 0.062],
        bodyColor: [0.005, 0.01, 0.023],
        deepColor: [0.002, 0.005, 0.011],
        renderOrder: -92
      },
      // Near moody low dark cloud billows hugging right behind the arena edge
      {
        radius: 28,
        height: 7.4,
        yOffset: 0.95,
        speed: 0.0044,
        seed: 13.4,
        opacity: 0.96,
        ridgeBase: 0.48,
        ridgeAmp: 0.5,
        topColor: [0.013, 0.023, 0.046],
        bodyColor: [0.004, 0.007, 0.016],
        deepColor: [0.0015, 0.0035, 0.008],
        renderOrder: -90
      }
    ];

    for (const cfg of layerConfigs) {
      const geo = new CylinderGeometry(cfg.radius, cfg.radius, cfg.height, 72, 1, true);
      const u = {
        uTime: uniform(0),
        uSpeed: uniform(cfg.speed),
        uSeed: uniform(cfg.seed),
        uOpacity: uniform(cfg.opacity),
        uRidgeBase: uniform(cfg.ridgeBase),
        uRidgeAmp: uniform(cfg.ridgeAmp),
        uTopColor: uniform(new Vector3(...cfg.topColor)),
        uBodyColor: uniform(new Vector3(...cfg.bodyColor)),
        uDeepColor: uniform(new Vector3(...cfg.deepColor))
      };

      const cloudFrag = Fn(() => {
        const wp = positionWorld;
        const angle = atan(wp.x, wp.z).add(u.uTime.mul(u.uSpeed));
        const ring = vec2(cos(angle), sin(angle));

        const dome1 = billowWave(ring, float(2.6), u.uSeed.mul(1.7));
        const dome2 = billowWave(ring, float(5.4), u.uSeed.mul(3.1).add(4.2));
        const dome3 = billowWave(ring, float(10.5), u.uSeed.mul(5.3).add(9.8));
        const billow = dome1.mul(0.56).add(dome2.mul(0.3)).add(dome3.mul(0.14));
        const ridge = u.uRidgeBase.add(billow.sub(0.52).mul(u.uRidgeAmp));

        const y = uv().y;
        const topMask = float(1.0).sub(smoothstep(ridge.sub(0.036), ridge.add(0.048), y));
        const bottomMask = smoothstep(0.0, 0.14, y);
        const alpha = topMask.mul(bottomMask);

        If(alpha.lessThan(0.004), () => {
          Discard();
        });

        const p = vec3(ring.mul(4.2), y.mul(3.4).add(u.uSeed.mul(2.5)));
        const puff0 = fbm4(p);
        const puffUp = fbm4(p.add(vec3(0.0, 0.0, 0.24)));

        const depthFromTop = clamp(ridge.sub(y).div(max(float(0.18), u.uRidgeAmp.mul(1.15))), 0.0, 1.0);
        const crestLight = float(1.0).sub(smoothstep(0.0, 0.42, depthFromTop));
        const bulge = clamp(puff0.sub(puffUp).mul(1.7).add(0.45), 0.0, 1.0);
        const moonRim = safePow(crestLight, float(1.55)).mul(float(0.42).add(bulge.mul(0.58)));

        const densityMod = smoothstep(-0.4, 0.48, puff0.add(float(1.0).sub(depthFromTop).mul(0.2)));

        const col = mix(
          u.uDeepColor,
          u.uBodyColor,
          densityMod.mul(float(0.35).add(float(1.0).sub(depthFromTop).mul(0.65)))
        ).toVar();
        col.assign(mix(col, u.uTopColor, moonRim.mul(0.9)));

        const edgeGlow = smoothstep(ridge.sub(0.045), ridge.sub(0.005), y).mul(
          float(1.0).sub(smoothstep(ridge.sub(0.005), ridge.add(0.048), y))
        );
        col.addAssign(u.uTopColor.mul(edgeGlow).mul(0.36));

        const finalAlpha = alpha.mul(mix(0.82, 1.0, densityMod)).mul(u.uOpacity);
        return vec4(col, finalAlpha);
      });

      const mat = new MeshBasicNodeMaterial({
        side: BackSide,
        transparent: true,
        depthWrite: false,
        blending: NormalBlending,
        fog: false
      });
      mat.name = 'ArenaCloudBand';
      mat.fragmentNode = cloudFrag();
      mat.uniforms = u;

      const mesh = new Mesh(geo, mat);
      mesh.position.y = cfg.yOffset;
      mesh.layers.set(LAYER.WORLD);
      mesh.renderOrder = cfg.renderOrder;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.cloudLayers.push({ mesh, geo, mat });
    }
  }

  update(elapsed) {
    this.skyMaterial.uniforms.uTime.value = elapsed;
    for (let i = 0; i < this.cloudLayers.length; i++) {
      this.cloudLayers[i].mat.uniforms.uTime.value = elapsed;
    }
  }

  dispose() {
    this.skyMesh.geometry.dispose();
    this.skyMaterial.dispose();
    for (const layer of this.cloudLayers) {
      layer.geo.dispose();
      layer.mat.dispose();
    }
    this.cloudLayers.length = 0;
  }
}
