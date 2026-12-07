import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Fn, float, vec2, vec3, vec4, abs, exp, fract, max, min, mix, pow, smoothstep, sin, cos, uv, attribute, length, atan, floor, step, clamp, select, sign, dot } from 'three/tsl';
import { snoise, fbm3, hash11 } from '../../../shaders/tsl/noise.js';
import { uTime, vfxMat, softCap, bands, aaStep, aaLine, particleQuads, shapes, mulberry } from './tsl.js';

/* Higher-level VFX pieces shared by the tier auras: gaussian glow strips, flame
 * tongues, camera-facing lightning (repo: StormKit lightningPath + RibbonBatch),
 * bipyramid crystals and single billboards. */

const TAU = Math.PI * 2;

/** Gaussian line across a strip (uv.x 0..1): white-hot core inside a coloured glow. */
export function glowStripMaterial({ core, glow, coreW = 0.12, glowW = 0.45, gain = 1, fadeIn = 0.06, fadeOut = 0.1, flow = 0, level }) {
  const m = vfxMat();
  m.fragmentNode = Fn(() => {
    const s = uv().y;
    const d = abs(uv().x.sub(0.5)).mul(2.0);
    const c = exp(d.div(coreW).pow(2.0).negate());
    const g = exp(d.div(glowW).pow(2.0).negate());
    const fade = smoothstep(0.0, fadeIn, s).mul(float(1.0).sub(smoothstep(1.0 - fadeOut, 1.0, s)));
    const f = flow ? snoise(vec3(s.mul(flow).sub(uTime.mul(1.6)), 0.0, 3.0)).mul(0.35).add(0.85) : float(1.0);
    const col = core.mul(c).add(glow.mul(g).mul(0.7)).mul(fade).mul(f).mul(level).mul(gain);
    return vec4(softCap(col, 2.0, 0.8), 1.0);
  })();
  return m;
}

/** Straight strip from a to b (world/local), facing `normal`; returns geometry with uv.y along. */
export function lineStrip(a, b, w, normal = new THREE.Vector3(0, 0, 1), segs = 24, profile = () => 1) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const side = new THREE.Vector3().crossVectors(dir, normal).normalize();
  const pos = [];
  const uvs = [];
  const idx = [];
  for (let i = 0; i <= segs; i++) {
    const s = i / segs;
    const p = new THREE.Vector3().copy(a).addScaledVector(dir, s);
    const ww = w * profile(s);
    pos.push(p.x - side.x * ww, p.y - side.y * ww, p.z - side.z * ww, p.x + side.x * ww, p.y + side.y * ww, p.z + side.z * ww);
    uvs.push(0, s, 1, s);
    if (i < segs) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  return g;
}

/**
 * Lightning-flame tongue on a vertical strip: jagged, flickering, stepped anime
 * bands (edge → mid → white core). uv.y 0 at the base.
 */
export function flameTongueMaterial({ edge, mid, core, seed = 0, speed = 2.6, gain = 1, level, jag = 0.35 }) {
  const m = vfxMat();
  m.fragmentNode = Fn(() => {
    const s = uv().y;
    const x = uv().x;
    const t = uTime.mul(speed);
    const sway = snoise(vec3(s.mul(1.6).sub(t.mul(0.45)), seed, 1.0)).mul(0.16).mul(s.add(0.15));
    const d = abs(x.sub(0.5).sub(sway)).mul(2.0);
    const n = snoise(vec3(x.mul(3.0), s.mul(5.0).sub(t), seed + 4.0));
    const zig = abs(fract(s.mul(7.0).sub(t.mul(0.3)).add(n.mul(0.3))).sub(0.5)).mul(2.0);
    const w = pow(float(1.0).sub(s), 0.7).mul(float(0.78).add(n.mul(0.22)).sub(zig.mul(jag))).max(0.0);
    const mask = float(1.0).sub(aaStep(w, d));
    const v = float(1.0).sub(d.div(w.add(1e-3))).add(n.mul(0.12)).sub(s.mul(0.25));
    const col = bands(v, edge, mid, core, 0.22, 0.55);
    const base = smoothstep(0.0, 0.06, s);
    return vec4(softCap(col.mul(mask).mul(base).mul(level).mul(gain), 2.0, 0.8), 1.0);
  })();
  return m;
}

/* -------------------------------------------------------------------------- */
/* Lightning                                                                   */
/* -------------------------------------------------------------------------- */

/** Midpoint displacement between a and b (repo: StormKit lightningPath). */
export function lightningPath(a, b, rnd, { depth = 6, disp = 0.22, up = new THREE.Vector3(0, 0, 1) } = {}) {
  let pts = [a.clone(), b.clone()];
  let amp = a.distanceTo(b) * disp;
  const dir = new THREE.Vector3().subVectors(b, a).normalize();
  const s1 = new THREE.Vector3().crossVectors(dir, up);
  if (s1.lengthSq() < 1e-4) s1.set(1, 0, 0);
  s1.normalize();
  const s2 = new THREE.Vector3().crossVectors(dir, s1).normalize();
  for (let d = 0; d < depth; d++) {
    const next = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const m = pts[i].clone().lerp(pts[i + 1], 0.5);
      m.addScaledVector(s1, (rnd() - 0.5) * 2 * amp).addScaledVector(s2, (rnd() - 0.5) * amp * 0.6);
      next.push(m, pts[i + 1]);
    }
    pts = next;
    amp *= 0.55;
  }
  return pts;
}

/**
 * A batch of camera-facing lightning ribbons (repo: RibbonBatch). update(bolts, camera)
 * with bolts = [{ pts: Vector3[], w, bright }] rewrites the vertex buffer on the CPU.
 */
export function boltBatch(maxBolts, maxPts, { core, glow, level, gain = 1 }) {
  const nv = maxBolts * maxPts * 2;
  const pos = new Float32Array(nv * 3);
  const uvs = new Float32Array(nv * 2);
  const bright = new Float32Array(nv);
  const idx = [];
  for (let b = 0; b < maxBolts; b++) {
    for (let i = 0; i < maxPts; i++) {
      const v = (b * maxPts + i) * 2;
      uvs.set([0, i / (maxPts - 1), 1, i / (maxPts - 1)], v * 2);
      if (i < maxPts - 1) idx.push(v, v + 1, v + 2, v + 2, v + 1, v + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  const pa = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
  const ba = new THREE.BufferAttribute(bright, 1).setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('position', pa);
  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  g.setAttribute('aBright', ba);
  g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);

  const m = vfxMat();
  const aB = attribute('aBright', 'float');
  m.fragmentNode = Fn(() => {
    const d = abs(uv().x.sub(0.5)).mul(2.0);
    const c = exp(d.mul(d).mul(-26.0));
    const gl = exp(d.mul(d).mul(-3.2));
    const col = core.mul(c.mul(1.6)).add(glow.mul(gl).mul(0.55)).mul(aB).mul(level).mul(gain);
    return vec4(softCap(col, 2.4, 0.8), 1.0);
  })();
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 15;

  const tmp = new THREE.Vector3();
  const tan = new THREE.Vector3();
  const view = new THREE.Vector3();
  const side = new THREE.Vector3();
  const camW = new THREE.Vector3();
  const inv = new THREE.Matrix4();
  mesh.update = (bolts, camera) => {
    pos.fill(0);
    bright.fill(0);
    camera.updateMatrixWorld();
    mesh.updateWorldMatrix(true, false);
    inv.copy(mesh.matrixWorld).invert();
    camW.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inv);
    for (let b = 0; b < Math.min(bolts.length, maxBolts); b++) {
      const B = bolts[b];
      const P = B.pts;
      const n = Math.min(P.length, maxPts);
      for (let i = 0; i < maxPts; i++) {
        const k = Math.min(i, n - 1);
        const p = P[k];
        tan.subVectors(P[Math.min(k + 1, n - 1)], P[Math.max(k - 1, 0)]).normalize();
        view.subVectors(camW, p).normalize();
        side.crossVectors(tan, view).normalize();
        const s = k / Math.max(1, n - 1);
        const w = B.w * (B.taper === false ? 1 : 0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, s * 0.9 + 0.1)));
        const v = (b * maxPts + i) * 2;
        tmp.copy(p).addScaledVector(side, -w);
        pos.set([tmp.x, tmp.y, tmp.z], v * 3);
        tmp.copy(p).addScaledVector(side, w);
        pos.set([tmp.x, tmp.y, tmp.z], v * 3 + 3);
        bright[v] = bright[v + 1] = B.bright;
      }
    }
    pa.needsUpdate = true;
    ba.needsUpdate = true;
  };
  return mesh;
}

/* -------------------------------------------------------------------------- */
/* Crystals & billboards                                                       */
/* -------------------------------------------------------------------------- */

/** Faceted bipyramid (n sides), height h, radius r; non-indexed so facets stay flat. */
export function bipyramid(n = 6, h = 2, r = 0.4, h2 = null) {
  const pts = [new THREE.Vector2(0, -(h2 ?? h) / 2), new THREE.Vector2(r, 0), new THREE.Vector2(0, h / 2)];
  const g = new THREE.LatheGeometry(pts, n).toNonIndexed();
  g.computeVertexNormals();
  return g;
}

/** Long blade crystal (pointed both ends, flattened). */
export function bladeCrystal(len, width, thick, tipBias = 0.5) {
  const g0 = new THREE.OctahedronGeometry(1, 0);
  const g = g0.index ? g0.toNonIndexed() : g0;
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let y = p.getY(i);
    y = y > 0 ? y * len * tipBias : y * len * (1 - tipBias);
    p.setXYZ(i, p.getX(i) * width, y, p.getZ(i) * thick);
  }
  g.computeVertexNormals();
  return g;
}

export function merge(geos) {
  return mergeGeometries(geos.map((g) => (g.index ? g.toNonIndexed() : g)), false);
}

/** Single camera-facing quad (count-1 particle batch). shade(uv) → vec4. */
export function billboard(pos, size, shade, opts) {
  return particleQuads(
    1,
    () => ({ pos: vec3(pos[0], pos[1], pos[2]), size: float(size) }),
    (puv) => shade(puv),
    opts
  );
}

/** Radial flare: hot core, soft halo and 4 (or n) streaks. */
export function flareShade({ core, glow, rays = 4, level, gain = 1, pulse = 0 }) {
  return (puv) => {
    const q = puv.sub(0.5).mul(2.0);
    const r = length(q);
    const a = atan(q.y, q.x);
    const ray = pow(abs(sin(a.mul(rays / 2))), 40.0).mul(exp(r.mul(-3.0)));
    const ray2 = pow(abs(sin(a.mul(rays / 2).add(Math.PI / rays))), 60.0).mul(exp(r.mul(-6.0))).mul(0.5);
    const halo = exp(r.mul(r).mul(-9.0));
    const hot = exp(r.mul(r).mul(-90.0));
    const p = pulse ? sin(uTime.mul(pulse)).mul(0.15).add(1.0) : float(1.0);
    const col = core.mul(hot.mul(2.5).add(ray.mul(1.5)).add(ray2)).add(glow.mul(halo.mul(0.8))).mul(p);
    const edge = float(1.0).sub(smoothstep(0.85, 1.0, r));
    return vec4(softCap(col.mul(edge).mul(level).mul(gain), 2.4, 0.8), 1.0);
  };
}

/** Signed distance to an equilateral triangle (point up), circumradius-ish r (iq). */
export function sdTriangle(p, r) {
  const k = Math.sqrt(3);
  const px = abs(p.x).sub(r);
  const py = p.y.add(r / k);
  const c = px.add(py.mul(k)).greaterThan(0.0);
  const qx = select(c, px.sub(py.mul(k)).mul(0.5), px);
  const qy = select(c, px.mul(-k).sub(py).mul(0.5), py);
  const qx2 = qx.sub(clamp(qx, -2.0 * r, 0.0));
  return length(vec2(qx2, qy)).mul(sign(qy)).negate();
}

/** Signed distance to a regular hexagon (flat top/bottom), apothem r (iq). */
export function sdHexagon(p, r) {
  const kx = -0.866025404;
  const ky = 0.5;
  const kz = 0.577350269;
  const a = abs(p);
  const d = min(a.x.mul(kx).add(a.y.mul(ky)), 0.0).mul(2.0);
  const bx = a.x.sub(d.mul(kx));
  const by = a.y.sub(d.mul(ky));
  const cx = bx.sub(clamp(bx, -kz * r, kz * r));
  const cy = by.sub(r);
  return length(vec2(cx, cy)).mul(sign(cy));
}

/** Rotate a vec2 node by angle a (node or number). */
export function rot(p, a) {
  const c = cos(a);
  const s = sin(a);
  return vec2(p.x.mul(c).sub(p.y.mul(s)), p.x.mul(s).add(p.y.mul(c)));
}

/** Additive plane in local XY with an SDF-style shader: shade(p) where p is in metres. */
export function decalPlane(w, h, shade) {
  const m = vfxMat();
  m.fragmentNode = Fn(() => {
    const p = uv().sub(0.5).mul(vec2(w, h));
    return vec4(softCap(shade(p), 2.2, 0.8), 1.0);
  })();
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
  mesh.renderOrder = 10;
  return mesh;
}

/** Tube along a curve whose radius follows r(s); uv.x around, uv.y along (0 → 1). */
export function taperedTube(curve, segs = 120, radial = 10, r = () => 0.2) {
  const frames = curve.computeFrenetFrames(segs, false);
  const pos = [];
  const nor = [];
  const uvs = [];
  const idx = [];
  const P = new THREE.Vector3();
  const N = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    const s = i / segs;
    curve.getPointAt(s, P);
    const rr = r(s);
    for (let j = 0; j <= radial; j++) {
      const v = (j / radial) * Math.PI * 2;
      N.set(0, 0, 0).addScaledVector(frames.normals[i], Math.cos(v)).addScaledVector(frames.binormals[i], Math.sin(v)).normalize();
      pos.push(P.x + N.x * rr, P.y + N.y * rr, P.z + N.z * rr);
      nor.push(N.x, N.y, N.z);
      uvs.push(j / radial, s);
    }
  }
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * (radial + 1) + j;
      const b = a + radial + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.userData.frames = frames;
  return g;
}

export { TAU };
