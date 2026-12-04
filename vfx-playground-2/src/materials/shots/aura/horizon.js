import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import {
  Fn,
  float,
  vec2,
  vec3,
  vec4,
  abs,
  atan,
  clamp,
  cos,
  cross,
  dot,
  exp,
  fract,
  length,
  max,
  mix,
  normalize,
  pow,
  select,
  sin,
  smoothstep,
  uv,
  attribute,
  varying,
  varyingProperty,
  positionGeometry,
  positionWorld,
  normalWorldGeometry,
  cameraPosition,
  cameraViewMatrix,
  cameraWorldMatrix,
  cameraProjectionMatrix,
  modelWorldMatrix
} from 'three/tsl';
import { snoise, fbm3, ridged } from '../../../shaders/tsl/noise.js';
import { uTime, vfxMat, softCap } from './tsl.js';

/* ==========================================================================
 * "Event Horizon" path from VFX Shots 2 (src/materials/shots/horizon/*):
 * black event-horizon sphere with a razor photon ring, gravitationally lensed
 * Gargantua halo (upper + lower arcs aligned to the disk normal), Keplerian
 * accretion disk with Doppler beaming, screen-space lensing proxy, infalling
 * spiral streaks, ridged floor infall vortex and anamorphic flare.
 * Ported to this kit: colours are parameters, `level` replaces the shot
 * envelope, and WGSL-unsafe Discard() is replaced by a zero (additive) output.
 * ========================================================================== */

const safePow = (x, p) => select(x.greaterThan(1e-5), pow(max(x, 1e-5), p), float(0.0));
const safeNorm = (v) => {
  const l = length(v);
  return select(l.greaterThan(1e-5), v.div(max(l, 1e-5)), vec3(0.0, 1.0, 0.0));
};
const safeNorm2 = (v) => {
  const l = length(v);
  return select(l.greaterThan(1e-5), v.div(max(l, 1e-5)), vec2(1.0, 0.0));
};
const col3 = (hex) => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
};

/** Quad [-1, 1]² (repo: buildCenteredUnitQuad); vertex shaders align it to the view. */
export function centeredQuad() {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 20);
  return g;
}

/** Camera-facing basis around the object's world centre. */
function viewBasis() {
  const centerW = modelWorldMatrix.mul(vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  const toCam = safeNorm(cameraPosition.sub(centerW));
  const camUp = cameraWorldMatrix.mul(vec4(0.0, 1.0, 0.0, 0.0)).xyz;
  const right = safeNorm(cross(camUp, toCam));
  const up = safeNorm(cross(toCam, right));
  // uniform scale of the object, so billboard sizes follow a scaled parent
  const scl = length(modelWorldMatrix.mul(vec4(1.0, 0.0, 0.0, 0.0)).xyz);
  return { centerW, toCam, right, up, camUp, scl };
}

/* 1. Black event horizon sphere + razor-thin photon ring ---------------------- */
export function eventHorizonSphereMaterial({ core = '#eef6ff', mid = '#3d86ff', level, rim = 1 }) {
  const m = new MeshBasicNodeMaterial({ fog: false });
  const vLocal = varying(positionGeometry, 'vEhLocal');
  m.colorNode = Fn(() => {
    const N = safeNorm(normalWorldGeometry);
    const V = safeNorm(cameraPosition.sub(positionWorld));
    const ndv = clamp(dot(N, V), 0.0, 1.0);
    const crisp = smoothstep(0.11, 0.0, ndv);
    const shimmer = float(0.88).add(snoise(safeNorm(vLocal).mul(7.0).add(vec3(uTime.mul(3.0), 0.0, uTime.mul(-2.4)))).mul(0.12));
    const rimCol = mix(col3(mid), col3(core), crisp);
    const col = rimCol.mul(crisp).mul(0.98).mul(shimmer).mul(rim).mul(level);
    return softCap(col, 1.05, 1.4);
  })();
  return m;
}

/* 2. Gravitationally lensed halo (upper + lower Gargantua arcs) ------------------ */
export function lensedHaloMaterial({ core, mid, outer, radius, diskNormal, level, glow = 0.96, spin = 0.6 }) {
  const m = vfxMat();
  const vLocal = varyingProperty('vec2', 'vHaloLocal');
  const vEdge = varyingProperty('float', 'vHaloEdge');
  m.vertexNode = Fn(() => {
    const B = viewBasis();
    const diskN = safeNorm(diskNormal);
    const projUp = diskN.sub(B.toCam.mul(dot(diskN, B.toCam)));
    const projLen = length(projUp);
    vEdge.assign(smoothstep(0.12, 0.58, projLen));
    const upInit = select(projLen.greaterThan(0.04), projUp.div(max(projLen, 1e-5)), safeNorm(B.camUp.sub(B.toCam.mul(dot(B.camUp, B.toCam)))));
    const rightAxis = safeNorm(cross(upInit, B.toCam));
    const upAxis = safeNorm(cross(B.toCam, rightAxis));
    const local = positionGeometry.xy.mul(2.45);
    vLocal.assign(local);
    const wp = B.centerW.add(rightAxis.mul(local.x).add(upAxis.mul(local.y)).mul(radius).mul(B.scl));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(wp, 1.0));
  })();
  const cCore = col3(core);
  const cMid = col3(mid);
  const cOut = col3(outer);
  m.fragmentNode = Fn(() => {
    const p = vLocal;
    const r = length(p);
    const inside = smoothstep(0.99, 1.0, r).mul(float(1.0).sub(smoothstep(2.4, 2.44, r)));
    const ang = atan(p.y, p.x);
    const sinA = p.y.div(max(r, 1e-4));
    const cosA = p.x.div(max(r, 1e-4));
    const spinT = uTime.mul(spin);
    const wingFlare = exp(p.y.mul(p.y).mul(-5.8)).mul(0.58).mul(vEdge);

    const photonCore = exp(safePow(abs(r.sub(1.015)).div(0.038), 2.0).negate());
    const photonGlow = exp(safePow(abs(r.sub(1.055)).div(0.095), 2.0).negate()).mul(0.34);
    const photonMask = photonCore.mul(0.95).add(photonGlow).mul(smoothstep(0.995, 1.012, r));

    const upperW = smoothstep(-0.18, 0.2, sinA).mul(vEdge);
    const rUpOut = float(1.64).add(wingFlare.mul(0.95));
    const uUp = clamp(r.sub(1.0).div(max(rUpOut.sub(1.0), 0.1)), 0.0, 1.0);
    const upperEnv = smoothstep(0.995, 1.028, r).mul(safePow(float(1.0).sub(uUp), 1.38)).mul(upperW);
    const lowerW = smoothstep(0.14, -0.24, sinA).mul(vEdge);
    const rLoOut = float(1.42).add(wingFlare.mul(0.65));
    const uLo = clamp(r.sub(1.0).div(max(rLoOut.sub(1.0), 0.1)), 0.0, 1.0);
    const lowerEnv = smoothstep(0.995, 1.028, r).mul(safePow(float(1.0).sub(uLo), 1.5)).mul(lowerW);
    const eqBalance = mix(float(0.68), float(1.0), smoothstep(0.08, 0.42, abs(sinA)));

    const flow = ang.add(spinT.mul(select(sinA.greaterThanEqual(0.0), float(-1.1), float(1.1))));
    const nRad = float(1.7).add(r.mul(0.8));
    const n1 = fbm3(vec3(cos(flow).mul(nRad), sin(flow).mul(nRad), r.mul(4.5).sub(uTime.mul(0.9))));
    const n2 = snoise(vec3(cos(flow.mul(2.0)).mul(2.4), sin(flow.mul(2.0)).mul(2.4), r.mul(9.5).add(uTime.mul(1.5))));
    const band1 = float(0.5).add(sin(r.mul(28.0).add(n1.mul(3.0)).sub(uTime.mul(2.0))).mul(0.5));
    const band2 = float(0.5).add(sin(r.mul(48.0).add(n2.mul(2.2)).add(uTime.mul(2.8))).mul(0.5));
    const lanes = safePow(band1, 1.45).mul(0.78).add(safePow(band2, 2.1).mul(0.35));
    const plasma = mix(float(0.28), float(1.18), lanes).mul(float(0.82).add(n1.mul(0.3)));

    const arch = upperEnv.mul(1.18).add(lowerEnv.mul(1.02)).mul(plasma).mul(eqBalance);
    const heat = clamp(float(1.0).sub(r.sub(1.0).div(0.68)), 0.0, 1.0);
    const doppler = mix(float(0.8), float(1.26), smoothstep(0.85, -0.85, cosA));
    const a0 = mix(cOut, cMid, smoothstep(0.05, 0.48, heat.mul(float(0.78).add(lanes.mul(0.35)))));
    const archCol = mix(a0, cCore, smoothstep(0.46, 0.88, heat.mul(float(0.76).add(lanes.mul(0.44)))));
    const photonCol = mix(cMid, cCore, clamp(photonCore.mul(1.1), 0.0, 1.0));
    const corona = exp(safePow(abs(r.sub(1.1)).div(0.34), 2.0).negate()).mul(0.11).mul(smoothstep(0.995, 1.05, r));
    const col = photonCol.mul(photonMask).mul(eqBalance).add(archCol.mul(arch)).add(cOut.mul(corona)).mul(doppler).mul(level).mul(glow).mul(inside);
    return vec4(softCap(col, 1.18, 1.45), 1.0);
  })();
  const mesh = new THREE.Mesh(centeredQuad(), m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  return mesh;
}

/* 3. Keplerian accretion disk with Doppler beaming ---------------------------------- */
export function accretionDiskGeometry(innerR = 1.0, outerR = 3.65, radialSegs = 28, thetaSegs = 120) {
  const layers = [
    { id: 0, yScale: 0, rIn: innerR, rOut: outerR, tiltX: 0, tiltZ: 0 },
    { id: 1, yScale: 0.085, rIn: innerR * 1.04, rOut: outerR * 0.92, tiltX: 0.045, tiltZ: -0.028 },
    { id: -1, yScale: -0.085, rIn: innerR * 1.04, rOut: outerR * 0.92, tiltX: -0.045, tiltZ: 0.028 }
  ];
  const pos = [];
  const uvs = [];
  const lay = [];
  const idx = [];
  let off = 0;
  for (const L of layers) {
    for (let ir = 0; ir <= radialSegs; ir++) {
      const u = ir / radialSegs;
      const r = L.rIn + (L.rOut - L.rIn) * (u * u * 0.55 + u * 0.45);
      const th = Math.sin(u * Math.PI) * (1 - u * 0.35);
      for (let it = 0; it <= thetaSegs; it++) {
        const v = it / thetaSegs;
        const a = v * Math.PI * 2;
        const x = Math.cos(a) * r;
        const z = Math.sin(a) * r;
        const y = L.yScale * th * r + x * L.tiltZ + z * L.tiltX;
        pos.push(x, y, z);
        uvs.push(u, v);
        lay.push(L.id);
      }
    }
    for (let ir = 0; ir < radialSegs; ir++) {
      for (let it = 0; it < thetaSegs; it++) {
        const a = off + ir * (thetaSegs + 1) + it;
        const b = a + thetaSegs + 1;
        idx.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    off += (radialSegs + 1) * (thetaSegs + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('aLayer', new THREE.Float32BufferAttribute(lay, 1));
  g.setIndex(idx);
  return g;
}
export function accretionDiskMaterial({ core, mid, outer, center, diskNormal, level, glow = 0.96, spin = 0.8 }) {
  const m = vfxMat();
  const vLocal = varying(positionGeometry, 'vDiskLocal');
  const vLayer = varying(attribute('aLayer', 'float'), 'vDiskLayer');
  const cCore = col3(core);
  const cMid = col3(mid);
  const cOut = col3(outer);
  m.fragmentNode = Fn(() => {
    const rN = clamp(uv().x, 0.0, 1.0);
    const ang = atan(vLocal.z, vLocal.x);
    const spinT = uTime.mul(spin);
    const shear = spinT.mul(float(1.75).div(float(0.34).add(rN))).sub(rN.mul(6.4));
    const a1 = ang.sub(shear);
    const a2 = ang.sub(shear.mul(1.55)).add(2.1);
    const r1 = float(1.6).add(rN.mul(2.6));
    const r2 = float(3.0).add(rN.mul(3.8));
    const f1 = fbm3(vec3(cos(a1).mul(r1), sin(a1).mul(r1), rN.mul(4.4).add(vLayer.mul(0.65)).sub(uTime.mul(0.65))));
    const f2 = snoise(vec3(cos(a2).mul(r2), sin(a2).mul(r2), rN.mul(8.2).sub(vLayer.mul(0.85)).add(uTime.mul(1.1))));
    const band1 = float(0.5).add(sin(rN.mul(26.0).add(f1.mul(4.2)).sub(uTime.mul(2.2))).mul(0.5));
    const band2 = float(0.5).add(sin(rN.mul(46.0).add(f2.mul(3.2)).add(a1.mul(2.0))).mul(0.5));
    const fil = safePow(band1, 1.65).mul(0.78).add(safePow(band2, 2.2).mul(0.42));
    const stream = smoothstep(-0.22, 0.52, f1.mul(0.85).add(f2.mul(0.35)).add(float(1.0).sub(rN).mul(0.38)));
    const innerFade = smoothstep(0.0, 0.06, rN);
    const outerEdge = float(1.0).sub(smoothstep(0.36, 0.98, rN.add(f1.mul(0.18))));
    const ribbon = exp(rN.mul(-5.6)).mul(0.52);
    const lw = select(abs(vLayer).lessThan(0.5), float(1.0), float(0.28));
    const density = innerFade.mul(outerEdge).mul(float(0.1).add(fil.mul(stream).mul(1.08)).add(ribbon)).mul(lw);
    const radW = positionWorld.sub(modelWorldMatrix.mul(vec4(0.0, 0.0, 0.0, 1.0)).xyz);
    const tangW = safeNorm(cross(safeNorm(diskNormal), radW));
    const toCam = safeNorm(cameraPosition.sub(positionWorld));
    const dop = dot(tangW, toCam);
    const beam = mix(float(0.64), float(1.36), clamp(dop.mul(0.5).add(0.5), 0.0, 1.0));
    const tShift = clamp(dop.mul(0.18), -0.15, 0.2);
    const heat = clamp(float(1.0).sub(rN.mul(0.86)).mul(float(0.62).add(fil.mul(0.55))).add(ribbon.mul(0.62)).add(tShift), 0.0, 1.0);
    const c0 = mix(cOut, cMid, smoothstep(0.06, 0.5, heat));
    const col = mix(c0, cCore, smoothstep(0.5, 0.9, heat)).mul(density).mul(beam).mul(level).mul(glow);
    return vec4(softCap(col, 1.18, 1.45), 1.0);
  })();
  return m;
}

/* 4. Gravitational lensing proxy (render on the distortion layer) ------------------- */
export function lensDistortionMesh({ radius, strength, level }) {
  const m = new MeshBasicNodeMaterial({ fog: false, transparent: true, depthWrite: false, depthTest: true, side: THREE.DoubleSide });
  const vLocal = varyingProperty('vec2', 'vLensLocal');
  m.vertexNode = Fn(() => {
    const B = viewBasis();
    const local = positionGeometry.xy.mul(2.15);
    vLocal.assign(local);
    const wp = B.centerW.add(B.right.mul(local.x).add(B.up.mul(local.y)).mul(radius).mul(B.scl));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(wp, 1.0));
  })();
  m.fragmentNode = Fn(() => {
    const r = length(vLocal);
    const inner = smoothstep(1.1, 1.38, r);
    const outer = smoothstep(2.1, 1.48, r);
    const diskProtect = mix(float(0.38), float(1.0), smoothstep(0.18, 0.65, abs(vLocal.y.div(max(r, 0.001)))));
    const mask = inner.mul(outer).mul(diskProtect);
    const radial = safeNorm2(vLocal);
    const swirl = vec2(radial.y.negate(), radial.x);
    const ripple = float(0.9).add(sin(r.mul(9.0).sub(uTime.mul(4.5))).mul(0.1));
    const dir = safeNorm2(radial.mul(0.88).add(swirl.mul(0.3)));
    return vec4(dir.mul(0.5).add(0.5), strength.mul(ripple).mul(level), mask);
  })();
  const mesh = new THREE.Mesh(centeredQuad(), m);
  mesh.frustumCulled = false;
  return mesh;
}

/* 5. Infalling spiral streaks (looping, instanced) ------------------------------------- */
export function infallStreaks({ count = 18, segs = 28, center, colA, colB, level, glow = 1.1, seed = 1, rMin = 3.2, rSpan = 3.0, width = 1 }) {
  const basePos = [];
  const baseUv = [];
  const idx = [];
  for (let strip = 0; strip < 2; strip++) {
    const b0 = basePos.length / 3;
    for (let i = 0; i <= segs; i++) {
      const s = i / segs;
      for (let side = -1; side <= 1; side += 2) {
        basePos.push(s, side, strip);
        baseUv.push(s, side * 0.5 + 0.5);
      }
    }
    for (let i = 0; i < segs; i++) {
      const a = b0 + i * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const g = new THREE.InstancedBufferGeometry();
  g.instanceCount = count;
  g.setAttribute('position', new THREE.Float32BufferAttribute(basePos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(baseUv, 2));
  g.setIndex(idx);
  const A = new Float32Array(count * 4);
  const Bv = new Float32Array(count * 4);
  let x = seed * 9301 + 49297;
  const rnd = () => ((x = (x * 9301 + 49297) % 233280) / 233280);
  for (let i = 0; i < count; i++) {
    A.set([rnd() * Math.PI * 2, (rnd() - 0.5) * 0.9, rMin + rnd() * rSpan, 2.2 + rnd() * 2.6], i * 4);
    // phase offset, period, width, colour mix
    Bv.set([rnd(), 1.6 + rnd() * 1.4, (0.07 + rnd() * 0.08) * width, rnd() < 0.55 ? 0 : 1], i * 4);
  }
  g.setAttribute('aOrbA', new THREE.InstancedBufferAttribute(A, 4));
  g.setAttribute('aOrbB', new THREE.InstancedBufferAttribute(Bv, 4));

  const aOrbA = attribute('aOrbA', 'vec4');
  const aOrbB = attribute('aOrbB', 'vec4');
  const vUv = varyingProperty('vec2', 'vStreakUv');
  const vMix = varyingProperty('float', 'vStreakMix');
  const vAlpha = varyingProperty('float', 'vStreakAlpha');
  const spiral = (p, a0, e0, r0, sw) => {
    const pc = clamp(p, 0.0, 1.0);
    const rad = mix(r0, float(0.18), safePow(pc, 1.65));
    const ang = a0.add(sw.mul(safePow(pc, 1.35)));
    const el = e0.mul(float(1.0).sub(safePow(pc, 1.4).mul(0.85)));
    const cE = cos(el);
    return center.add(vec3(cos(ang).mul(cE), sin(el), sin(ang).mul(cE)).mul(rad));
  };
  const m = vfxMat();
  m.vertexNode = Fn(() => {
    const s = positionGeometry.x;
    const side = positionGeometry.y;
    const strip = positionGeometry.z;
    const headProg = fract(uTime.div(aOrbB.y).add(aOrbB.x)).mul(1.36);
    const tailLen = mix(float(0.12), float(0.52), smoothstep(0.05, 0.85, headProg));
    const pHead = clamp(headProg, 0.0, 1.0);
    const pTail = clamp(headProg.sub(tailLen), 0.0, 1.0);
    const p = mix(pHead, pTail, s);
    const toW = (q) => modelWorldMatrix.mul(vec4(q, 1.0)).xyz;
    const scl = length(modelWorldMatrix.mul(vec4(1.0, 0.0, 0.0, 0.0)).xyz);
    const pos = toW(spiral(p, aOrbA.x, aOrbA.y, aOrbA.z, aOrbA.w));
    const nxt = toW(spiral(clamp(p.add(0.018), 0.0, 1.0), aOrbA.x, aOrbA.y, aOrbA.z, aOrbA.w));
    const tang = safeNorm(nxt.sub(pos));
    const toCam = safeNorm(cameraPosition.sub(pos));
    const sA = safeNorm(cross(tang, toCam));
    const sB = safeNorm(cross(tang, sA));
    const wDir = select(strip.lessThan(0.5), sA, sB);
    const prof = sin(clamp(s, 0.0, 1.0).mul(3.14159));
    const bulb = smoothstep(0.0, 0.14, s).mul(mix(float(1.18), float(0.14), safePow(s, 0.65)));
    const halfW = aOrbB.z.mul(max(prof.mul(0.42), bulb)).mul(scl);
    vUv.assign(uv());
    vMix.assign(aOrbB.w);
    vAlpha.assign(smoothstep(0.0, 0.14, headProg).mul(float(1.0).sub(smoothstep(0.94, 1.34, headProg))).mul(step01(pHead.sub(pTail))));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(pos.add(wDir.mul(side.mul(halfW))), 1.0));
  })();
  const cA = col3(colA);
  const cB = col3(colB);
  m.fragmentNode = Fn(() => {
    const s = vUv.x;
    const across = abs(vUv.y.mul(2.0).sub(1.0));
    const core = exp(across.mul(across).mul(-11.0));
    const halo = smoothstep(1.0, 0.0, across).mul(0.65);
    const along = smoothstep(0.0, 0.06, s).mul(safePow(float(1.0).sub(s), 1.2));
    const headHot = exp(s.mul(-8.5));
    const base = mix(cA, cB, vMix);
    const hot = mix(base, vec3(1.0, 0.97, 0.92), clamp(core.mul(0.82).add(headHot.mul(0.4)), 0.0, 1.0));
    const col = base.mul(halo).mul(1.15).add(hot.mul(core).mul(1.25)).mul(along).mul(vAlpha).mul(glow).mul(level);
    return vec4(softCap(col, 1.35, 1.15), 1.0);
  })();
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 14;
  return mesh;
}
const step01 = (x) => smoothstep(0.004, 0.01, x);

/* 6. Floor infall gravity vortex (ridged spiral streaks) ------------------------------ */
export function floorVortex({ radius = 6, inner, outer, level, intensity = 1, speed = 1 }) {
  const m = vfxMat();
  const vXZ = varying(positionGeometry.xz, 'vVortexXZ');
  const cIn = col3(inner);
  const cOut = col3(outer);
  const k = 6.0 / radius;
  m.fragmentNode = Fn(() => {
    const q = vXZ.mul(k);
    const r = length(q);
    const ang = atan(q.y, q.x);
    const t = uTime.mul(speed);
    const sa = ang.add(r.mul(0.72)).sub(t.mul(2.2));
    const sc = r.mul(1.65).add(t.mul(3.4));
    const s1 = ridged(vec3(cos(sa).mul(4.2), sin(sa).mul(4.2), sc.mul(0.55)));
    const s2 = snoise(vec3(cos(sa.mul(2.0)).mul(5.8), sin(sa.mul(2.0)).mul(5.8), sc.mul(0.85))).mul(0.5).add(0.5);
    const streaks = smoothstep(0.68, 0.96, s1).mul(float(0.4).add(s2.mul(0.6)));
    const env = smoothstep(0.45, 1.75, r).mul(smoothstep(5.8, 2.1, r));
    const pool = exp(r.mul(r).mul(-0.16)).mul(0.14);
    const sc2 = mix(cOut.mul(0.65), cIn, smoothstep(5.2, 1.5, r));
    const col = sc2.mul(streaks).mul(env).mul(0.52).add(cIn.mul(pool)).mul(intensity).mul(level);
    return vec4(softCap(col, 0.78, 1.5), 1.0);
  })();
  const g = new THREE.PlaneGeometry(radius * 2, radius * 2).rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(g, m);
  mesh.position.y = 0.025;
  mesh.renderOrder = 1;
  return mesh;
}

/* 7. Anamorphic flare (long horizontal streak, view aligned) --------------------------- */
export function anamorphicFlare({ width = 9.5, height = 0.36, core = '#f6ecff', mid = '#7e3eff', level, intensity = 1 }) {
  const m = vfxMat();
  const vLocal = varyingProperty('vec2', 'vFlareLocal');
  m.vertexNode = Fn(() => {
    const B = viewBasis();
    vLocal.assign(positionGeometry.xy);
    const wp = B.centerW.add(B.right.mul(positionGeometry.x.mul(width)).add(B.up.mul(positionGeometry.y.mul(height))).mul(B.scl));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(wp, 1.0));
  })();
  const cC = col3(core);
  const cM = col3(mid);
  m.fragmentNode = Fn(() => {
    const x = abs(vLocal.x);
    const y = abs(vLocal.y);
    const horiz = exp(x.mul(x).mul(-3.4)).mul(smoothstep(1.0, 0.12, x));
    const vCore = exp(y.mul(y).mul(-55.0));
    const vGlow = exp(y.mul(y).mul(-8.0)).mul(0.28);
    const col = mix(cM, cC, vCore.mul(exp(x.mul(-2.8)))).mul(horiz).mul(vCore.mul(0.72).add(vGlow)).mul(intensity).mul(level);
    return vec4(softCap(col, 0.95, 1.4), 1.0);
  })();
  const mesh = new THREE.Mesh(centeredQuad(), m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 16;
  return mesh;
}

/* 8. Core orb with noisy star rays (view aligned) -------------------------------------- */
export function coreOrb({ scale = 1, core = '#ffffff', mid = '#9e5cff', deep = '#4212b8', level, intensity = 1, rays = 0.7 }) {
  const m = vfxMat();
  const vLocal = varyingProperty('vec2', 'vOrbLocal');
  m.vertexNode = Fn(() => {
    const B = viewBasis();
    vLocal.assign(positionGeometry.xy);
    const wp = B.centerW.add(B.right.mul(positionGeometry.x).add(B.up.mul(positionGeometry.y)).mul(scale).mul(B.scl));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(wp, 1.0));
  })();
  const cC = col3(core);
  const cM = col3(mid);
  const cD = col3(deep);
  m.fragmentNode = Fn(() => {
    const r = length(vLocal);
    const ang = atan(vLocal.y, vLocal.x);
    const c = exp(r.mul(r).mul(-24.0));
    const ih = exp(r.mul(r).mul(-6.5));
    const oh = smoothstep(1.0, 0.0, r).mul(exp(r.mul(-3.2)));
    const rn = snoise(vec3(cos(ang).mul(7.0), sin(ang).mul(7.0), uTime.mul(2.5))).mul(0.5).add(0.5);
    const sr = safePow(rn, 3.5).mul(smoothstep(1.0, 0.14, r)).mul(smoothstep(0.04, 0.24, r)).mul(rays);
    const col = cD.mul(oh).mul(0.55).add(cM.mul(ih.mul(0.82).add(sr.mul(0.9)))).add(cC.mul(c).mul(1.85)).mul(intensity).mul(level);
    return vec4(softCap(col, 1.65, 1.1).mul(float(1.0).sub(smoothstep(0.98, 1.0, r))), 1.0);
  })();
  const mesh = new THREE.Mesh(centeredQuad(), m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 17;
  return mesh;
}
