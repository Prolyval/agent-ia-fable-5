import {
  BufferGeometry,
  Float32BufferAttribute,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  PlaneGeometry,
  Vector3
} from 'three';

/** Flat floor quad lying on Y = 0, facing +Y. */
export function buildFloorQuad(size = 16) {
  return new PlaneGeometry(size, size).rotateX(-Math.PI * 0.5);
}

/** Deterministic trig hash for sculpting craggy volcanic rock meshes. */
function rockNoise3(x, y, z, seed) {
  const s = seed * 17.31;
  let n = 0.0;
  n += Math.sin(x * 2.3 + s) * Math.cos(y * 2.1 - s * 0.7) * Math.sin(z * 2.5 + s * 0.3) * 0.52;
  n += Math.sin(x * 4.7 - y * 3.9 + s * 1.4) * Math.cos(z * 4.3 + x * 2.7) * 0.28;
  n += Math.cos(x * 8.1 + z * 7.4 - s) * Math.sin(y * 7.8 + x * 4.1) * 0.14;
  return n;
}

/**
 * Craggy, faceted volcanic meteor boulder centered at origin (~radius 1.0).
 * Non-indexed so every facet carries sharp chiseled normals & deep crevice shading,
 * while preserving smooth local position for continuous 3D magma crack veins.
 */
export function buildMeteorRockGeometry(detail = 3, seed = 1.0) {
  const base = new IcosahedronGeometry(1.0, detail);
  const nonIdx = base.index ? base.toNonIndexed() : base;
  const pos = nonIdx.attributes.position;
  const v = new Vector3();

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const dir = v.clone().normalize();
    // Slight asteroid elongation + multi-octave craggy displacement + flat cleavage ridges
    const n = rockNoise3(dir.x, dir.y, dir.z, seed);
    const ridge = Math.abs(Math.sin(dir.x * 3.1 + dir.y * 2.4 + seed * 3.7) * Math.cos(dir.z * 3.4 - dir.x * 2.2));
    const r = 0.92 + n * 0.24 - ridge * 0.14;
    // Slight asymmetrical boulder proportions
    const sx = 1.04;
    const sy = 0.94;
    const sz = 1.12;
    pos.setXYZ(i, dir.x * r * sx, dir.y * r * sy, dir.z * r * sz);
  }

  nonIdx.computeVertexNormals();
  // Store undisplaced normalized direction as local coordinate for magma fissures
  const rawPos = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    rawPos[i * 3 + 0] = pos.getX(i);
    rawPos[i * 3 + 1] = pos.getY(i);
    rawPos[i * 3 + 2] = pos.getZ(i);
  }
  nonIdx.setAttribute('aRockPos', new Float32BufferAttribute(rawPos, 3));
  if (base !== nonIdx) base.dispose();
  return nonIdx;
}

/**
 * Compact faceted volcanic debris rock chunk (~radius 0.5) for instanced ballistic debris.
 */
export function buildDebrisRockGeometry() {
  const base = new IcosahedronGeometry(0.5, 1);
  const nonIdx = base.index ? base.toNonIndexed() : base;
  const pos = nonIdx.attributes.position;
  const v = new Vector3();

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const dir = v.clone().normalize();
    const n = rockNoise3(dir.x, dir.y, dir.z, 4.3);
    const r = 0.48 + n * 0.14;
    pos.setXYZ(i, dir.x * r * 1.18, dir.y * r * 0.84, dir.z * r * 1.02);
  }
  nonIdx.computeVertexNormals();
  if (base !== nonIdx) base.dispose();
  return nonIdx;
}

/**
 * 3D Aerodynamic Entry-Plasma Bow-Shock Sheath & Tapered Flame Wake.
 * Local +Z is the forward direction of travel (meteor nose at +Z, wake extending to -Z).
 * Built as a smooth closed-nose teardrop shell + inner flame tongue shell so it reads
 * cleanly from every 360° orbit angle.
 *   uv.x = circumferential angle [0..1]
 *   uv.y = axial distance from nose tip (0) to wake tail (1)
 *   aShellLayer = 0.0 (outer blue-white bow shock) or 1.0 (inner hotter flame core)
 */
export function buildPlasmaSheathGeometry(radialSegs = 24, lengthSegs = 22) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const layers = [];
  const indices = [];
  let vertOffset = 0;

  const shells = [
    { layer: 0.0, noseZ: 1.24, tailZ: -6.2, maxR: 1.32, power: 0.46 },
    { layer: 1.0, noseZ: 1.02, tailZ: -4.6, maxR: 1.04, power: 0.50 }
  ];

  for (const sh of shells) {
    const base = vertOffset;
    for (let j = 0; j <= lengthSegs; j++) {
      const v = j / lengthSegs; // 0 = nose tip, 1 = tail tip
      const z = sh.noseZ + (sh.tailZ - sh.noseZ) * Math.pow(v, 1.18);
      // Parabolic bow shock widening quickly around the boulder (v ~ 0.18), then tapering gently down wake
      let rad;
      if (v < 0.20) {
        rad = sh.maxR * Math.pow(Math.max(v / 0.20, 0.0), sh.power);
      } else {
        const tailU = (v - 0.20) / 0.80;
        rad = sh.maxR * (1.0 - Math.pow(tailU, 1.35) * 0.82);
      }
      rad = Math.max(rad, 0.015);

      for (let i = 0; i <= radialSegs; i++) {
        const u = i / radialSegs;
        const ang = u * Math.PI * 2;
        const cx = Math.cos(ang);
        const sy = Math.sin(ang);
        // Subtle scalloped flame flutings along the tail
        const flute = 1.0 + Math.sin(ang * 5.0 + v * 4.0) * 0.06 * v;
        const px = cx * rad * flute;
        const py = sy * rad * flute;
        positions.push(px, py, z);

        // Approximate outward normal
        const nz = v < 0.20 ? (1.0 - v / 0.20) * 0.75 : -0.14;
        const nl = Math.hypot(cx, sy, nz) || 1.0;
        normals.push(cx / nl, sy / nl, nz / nl);
        uvs.push(u, v);
        layers.push(sh.layer);
        vertOffset++;
      }
    }

    const row = radialSegs + 1;
    for (let j = 0; j < lengthSegs; j++) {
      for (let i = 0; i < radialSegs; i++) {
        const a = base + j * row + i;
        const b = a + 1;
        const c = a + row;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aShellLayer', new Float32BufferAttribute(layers, 1));
  geo.setIndex(indices);
  return geo;
}

/**
 * Crossed 3-plane 3D volumetric smoke/flame trail ribbon along local -Z (`z = 0` at head to `z = -1` at tail).
 * Scale `(radius, radius, length)` to span any meteor's full descent trail!
 *   uv.x = across ribbon [0..1]
 *   uv.y = along trail [0=meteor tail .. 1=upper sky trail]
 */
export function buildSmokeTrailRibbonGeometry(segments = 24) {
  const positions = [];
  const uvs = [];
  const planeIds = [];
  const indices = [];
  let vertOffset = 0;

  const angles = [0, Math.PI / 3, (2 * Math.PI) / 3];
  for (let p = 0; p < angles.length; p++) {
    const ca = Math.cos(angles[p]);
    const sa = Math.sin(angles[p]);
    const base = vertOffset;

    for (let j = 0; j <= segments; j++) {
      const v = j / segments;
      const z = -v;
      // Trail starts tight behind meteor and billows slightly wider up the wake
      const halfW = 0.65 + v * 0.62;
      for (let side = 0; side <= 1; side++) {
        const s = side === 0 ? -1.0 : 1.0;
        positions.push(ca * s * halfW, sa * s * halfW, z);
        uvs.push(side, v);
        planeIds.push(p / 3.0);
        vertOffset++;
      }
    }

    for (let j = 0; j < segments; j++) {
      const a = base + j * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aPlaneId', new Float32BufferAttribute(planeIds, 1));
  geo.setIndex(indices);
  return geo;
}

/**
 * 3D Multi-Spike Kinetic Impact Starburst.
 * 4-sided diamond-section crystalline rays radiating outward in an upper-hemisphere crown
 * so the starburst looks razor-sharp and volumetric from every 360° orbit angle.
 *   aSpikeData: x = tip progress (0=base .. 1=tip), y = length hash, z = elevation bias
 */
export function buildImpactStarburstGeometry(spikeCount = 28, seed = 7.0) {
  const positions = [];
  const spikeData = [];
  const indices = [];
  let vertOffset = 0;

  const dir = new Vector3();
  const up = new Vector3(0, 1, 0);
  const alt = new Vector3(1, 0, 0);
  const t1 = new Vector3();
  const t2 = new Vector3();
  const pt = new Vector3();

  for (let i = 0; i < spikeCount; i++) {
    // Deterministic Fibonacci-like upper hemisphere + low horizontal skirt
    const frac = (i + 0.5) / spikeCount;
    const az = i * 2.39996323 + seed;
    const hHash = Math.abs(Math.sin(i * 19.37 + seed * 5.1));
    // Mix of steep upward spikes, angled 45° crown spikes, and low horizontal flare rays
    const elev = i < 10
      ? (0.04 + (i / 10) * 0.24)
      : (0.28 + Math.pow((i - 10) / Math.max(spikeCount - 10, 1), 0.78) * 1.15);

    const ce = Math.cos(elev);
    dir.set(Math.cos(az) * ce, Math.sin(elev), Math.sin(az) * ce).normalize();
    t1.crossVectors(dir, Math.abs(dir.y) < 0.92 ? up : alt).normalize();
    t2.crossVectors(dir, t1).normalize();

    const len = 0.92 + hHash * 0.95 + (i % 4 === 0 ? 0.56 : 0.0);
    const width = 0.052 + (1.0 - hHash) * 0.048;
    const midZ = len * 0.19;

    const base = vertOffset;
    // 0: origin base
    positions.push(0, 0, 0);
    spikeData.push(0.0, hHash, elev);
    vertOffset++;

    // 1..4: diamond cross-section waist
    const dirs4 = [
      [1, 0], [0, 1], [-1, 0], [0, -1]
    ];
    for (let k = 0; k < 4; k++) {
      pt.copy(dir).multiplyScalar(midZ)
        .addScaledVector(t1, dirs4[k][0] * width)
        .addScaledVector(t2, dirs4[k][1] * width);
      positions.push(pt.x, pt.y, pt.z);
      spikeData.push(0.24, hHash, elev);
      vertOffset++;
    }

    // 5: sharp spike tip
    pt.copy(dir).multiplyScalar(len);
    positions.push(pt.x, pt.y, pt.z);
    spikeData.push(1.0, hHash, elev);
    vertOffset++;

    for (let k = 0; k < 4; k++) {
      const kNext = (k + 1) % 4;
      indices.push(base, base + 1 + k, base + 1 + kNext);
      indices.push(base + 1 + k, base + 5, base + 1 + kNext);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('aSpikeData', new Float32BufferAttribute(spikeData, 3));
  geo.setIndex(indices);
  return geo;
}

/**
 * 3D V-Crown of Fiery Upward Splash Jets for each dummy meteor impact.
 * Crossed flame-jet fins angled outward 25°–65° around 360° so each impact blooms
 * with sharp blazing orange-yellow fire jets from every camera angle!
 */
export function buildMoltenSplashCrownGeometry(jetCount = 18) {
  const positions = [];
  const uvs = [];
  const seeds = [];
  const indices = [];
  let vertOffset = 0;

  const dir = new Vector3();
  const side = new Vector3();
  const perp = new Vector3();
  const up = new Vector3(0, 1, 0);
  const pt = new Vector3();

  for (let i = 0; i < jetCount; i++) {
    const az = (i / jetCount) * Math.PI * 2 + Math.sin(i * 11.7) * 0.14;
    const h = Math.abs(Math.sin(i * 23.13 + 1.9));
    const elev = 0.38 + h * 0.72; // 22°..63° upward flare crown
    const ce = Math.cos(elev);
    dir.set(Math.cos(az) * ce, Math.sin(elev), Math.sin(az) * ce).normalize();
    side.crossVectors(up, dir).normalize();
    perp.crossVectors(dir, side).normalize();

    const len = 1.45 + h * 1.45;
    const baseW = 0.16 + (1.0 - h) * 0.14;
    const tipW = 0.03;
    const rStart = 0.14 + h * 0.18;

    // Two crossed fins per jet for solid 360° read
    for (let fin = 0; fin < 2; fin++) {
      const axis = fin === 0 ? side : perp;
      const base = vertOffset;
      const steps = 4;
      for (let s = 0; s <= steps; s++) {
        const v = s / steps;
        const along = rStart + len * v;
        // Slight outward arch/droop at tip
        const droop = v * v * 0.22;
        const hw = baseW * (1.0 - v * 0.65) + tipW * v;
        for (let k = 0; k <= 1; k++) {
          const sg = k === 0 ? -1.0 : 1.0;
          pt.copy(dir).multiplyScalar(along)
            .addScaledVector(axis, sg * hw);
          pt.y = Math.max(0.02, pt.y - droop);
          positions.push(pt.x, pt.y, pt.z);
          uvs.push(k, v);
          seeds.push(h);
          vertOffset++;
        }
      }
      for (let s = 0; s < steps; s++) {
        const a = base + s * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, c, b, b, c, d);
      }
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aSeed', new Float32BufferAttribute(seeds, 1));
  geo.setIndex(indices);
  return geo;
}

/**
 * Overhead 3D Storm-Cloud Rift Canopy (slightly cupped disk tilted toward the arena).
 * Reads as the parting storm-cloud portal with glowing blue celestial opening
 * AND as a dramatic swirling storm cloud opening from 360° orbit!
 */
export function buildSkyRiftGeometry(radius = 5.4, segs = 28) {
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let iy = 0; iy <= segs; iy++) {
    const v = iy / segs;
    const ny = v * 2.0 - 1.0;
    for (let ix = 0; ix <= segs; ix++) {
      const u = ix / segs;
      const nx = u * 2.0 - 1.0;
      const r2 = nx * nx + ny * ny;
      const px = nx * radius;
      const py = ny * radius * 0.68;
      // Gentle dome curvature so cloud banks have 3D depth
      const pz = -r2 * radius * 0.14;
      positions.push(px, py, pz);
      uvs.push(u, v);
    }
  }

  const row = segs + 1;
  for (let iy = 0; iy < segs; iy++) {
    for (let ix = 0; ix < segs; ix++) {
      const a = iy * row + ix;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Instanced analytic GPU billboard buffer geometry (unit quad `[-1, 1]^2` × `count`).
 * Zero per-frame CPU updates — motion, growth, cooling, and fade evaluated purely from `uShotTime`.
 */
export function buildAnalyticBillboardGeometry(count) {
  const geo = new InstancedBufferGeometry();
  const quadPos = new Float32Array([
    -1, -1, 0,
     1, -1, 0,
     1,  1, 0,
    -1,  1, 0
  ]);
  const quadUv = new Float32Array([
    0, 0,
    1, 0,
    1, 1,
    0, 1
  ]);
  geo.setAttribute('position', new Float32BufferAttribute(quadPos, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(quadUv, 2));
  geo.setIndex([0, 1, 2, 0, 2, 3]);

  const start = new Float32Array(count * 3);
  const vel = new Float32Array(count * 3);
  const params = new Float32Array(count * 4);
  const extra = new Float32Array(count * 4);

  geo.setAttribute('aStart', new InstancedBufferAttribute(start, 3));
  geo.setAttribute('aVel', new InstancedBufferAttribute(vel, 3));
  geo.setAttribute('aParams', new InstancedBufferAttribute(params, 4));
  geo.setAttribute('aExtra', new InstancedBufferAttribute(extra, 4));
  geo.instanceCount = count;

  return { geo, start, vel, params, extra };
}
