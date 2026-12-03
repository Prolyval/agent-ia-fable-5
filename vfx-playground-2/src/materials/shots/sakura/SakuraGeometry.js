import {
  BufferAttribute,
  BufferGeometry,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Vector3
} from 'three';
import { createRng } from '../../../utils/rng.js';

const _v0 = new Vector3();
const _v1 = new Vector3();
const _v2 = new Vector3();
const _tan = new Vector3();
const _side = new Vector3();
const _upVec = new Vector3(0, 1, 0);
const _binorm = new Vector3();
const _pt = new Vector3();

/** Helper: evaluate cubic Bezier at t in [0, 1]. */
function evalCubicBezier(p0, p1, p2, p3, t, out) {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  const a = mt2 * mt;
  const b = 3 * mt2 * t;
  const c = 3 * mt * t2;
  const d = t2 * t;
  out.set(
    a * p0.x + b * p1.x + c * p2.x + d * p3.x,
    a * p0.y + b * p1.y + c * p2.y + d * p3.y,
    a * p0.z + b * p1.z + c * p2.z + d * p3.z
  );
  return out;
}

/**
 * Procedurally build the deterministic gnarled spirit cherry tree skeleton
 * (7 splayed roots + S-curved trunk + 7 primary boughs + ~26 secondary branches
 * + ~68 tertiary twigs) as continuous tapered tubes, plus ~2,200 natural canopy
 * blossom cluster anchors attached along secondary & tertiary branches.
 */
export function buildSakuraTreeGeometry() {
  const treeRng = createRng('sakura_spirit_tree_v2');

  const positions = [];
  const normals = [];
  const uvs = [];
  const growthAttr = []; // (cumulativeGrowth 0..1, branchOrder 0..3)
  const centerAttr = []; // centerline world-local xyz for radial grow-in taper
  const indices = [];

  const canopyAnchors = [];

  /** Append one tapered curved tube along a cubic Bezier curve. */
  function addTube(p0, p1, p2, p3, rStart, rEnd, growStart, growEnd, order, lengthSegs, radialSegs, fluteAmp = 0.0) {
    const baseVert = positions.length / 3;
    const pts = [];
    const tans = [];

    for (let i = 0; i <= lengthSegs; i++) {
      const u = i / lengthSegs;
      pts.push(evalCubicBezier(p0, p1, p2, p3, u, new Vector3()));
    }
    for (let i = 0; i <= lengthSegs; i++) {
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(lengthSegs, i + 1)];
      const tg = new Vector3().subVectors(next, prev);
      if (tg.lengthSq() < 1e-8) tg.set(0, 1, 0);
      else tg.normalize();
      tans.push(tg);
    }

    // Parallel transport frame along tube to prevent twist pinches
    const ref = Math.abs(tans[0].y) < 0.92 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
    let nAxis = new Vector3().crossVectors(tans[0], ref).normalize();
    let bAxis = new Vector3().crossVectors(tans[0], nAxis).normalize();

    for (let i = 0; i <= lengthSegs; i++) {
      const u = i / lengthSegs;
      const center = pts[i];
      const tg = tans[i];

      if (i > 0) {
        // Project previous normal perpendicular to current tangent
        const dotTN = tg.dot(nAxis);
        nAxis.addScaledVector(tg, -dotTN);
        if (nAxis.lengthSq() < 1e-6) {
          const alt = Math.abs(tg.y) < 0.9 ? _upVec : _v0.set(1, 0, 0);
          nAxis.crossVectors(tg, alt).normalize();
        } else {
          nAxis.normalize();
        }
        bAxis.crossVectors(tg, nAxis).normalize();
      }

      // Smooth organic taper with subtle gnarled flare at base
      const flare = order === 0 ? Math.pow(1 - u, 3.2) * 0.14 : 0.0;
      const radBase = rStart + (rEnd - rStart) * Math.pow(u, 0.85) + flare;
      const growVal = growStart + (growEnd - growStart) * u;

      for (let j = 0; j <= radialSegs; j++) {
        const vFrac = j / radialSegs;
        const ang = vFrac * Math.PI * 2;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);

        const flute = fluteAmp > 0
          ? 1.0 + fluteAmp * Math.sin(ang * 5.0 + u * 4.8) * (1.0 - u * 0.45)
          : 1.0;
        const rad = radBase * flute;

        const nx = nAxis.x * ca + bAxis.x * sa;
        const ny = nAxis.y * ca + bAxis.y * sa;
        const nz = nAxis.z * ca + bAxis.z * sa;

        positions.push(center.x + nx * rad, center.y + ny * rad, center.z + nz * rad);
        normals.push(nx, ny, nz);
        uvs.push(vFrac, u);
        growthAttr.push(growVal, order);
        centerAttr.push(center.x, center.y, center.z);
      }
    }

    const stride = radialSegs + 1;
    for (let i = 0; i < lengthSegs; i++) {
      for (let j = 0; j < radialSegs; j++) {
        const a = baseVert + i * stride + j;
        const b = baseVert + (i + 1) * stride + j;
        const c = baseVert + (i + 1) * stride + (j + 1);
        const d = baseVert + i * stride + (j + 1);
        indices.push(a, b, d, b, c, d);
      }
    }

    return { pts, tans };
  }

  /** Scatter organic blossom cluster tufts around a branch segment. */
  function scatterCanopyAlong(p0, p1, p2, p3, growStart, growEnd, count, spreadR, scaleMin, scaleMax, minT = 0.25) {
    for (let k = 0; k < count; k++) {
      const u = minT + (1.0 - minT) * Math.pow(treeRng.random(), 0.72);
      evalCubicBezier(p0, p1, p2, p3, u, _pt);

      // Bias blossoms slightly outward & upward from branch so underside wood stays clean!
      const theta = treeRng.random() * Math.PI * 2;
      const phi = Math.acos(treeRng.range(-0.32, 0.96));
      const rOff = spreadR * (0.28 + Math.pow(treeRng.random(), 0.65) * 0.85);

      const ox = Math.sin(phi) * Math.cos(theta) * rOff;
      const oy = Math.cos(phi) * rOff * 0.78 + 0.08;
      const oz = Math.sin(phi) * Math.sin(theta) * rOff;

      const cx = _pt.x + ox;
      const cy = Math.max(1.58, _pt.y + oy);
      const cz = _pt.z + oz;

      // Normalized outward crown direction & radial prominence (for rich shading)
      const relX = cx;
      const relY = cy - 2.45;
      const relZ = cz;
      const len = Math.max(0.001, Math.hypot(relX, relY, relZ));
      const crownDist = Math.min(1.0, Math.hypot(cx, (cy - 2.35) * 1.15, cz) / 2.65);

      const growAt = Math.min(0.995, growStart + (growEnd - growStart) * u + treeRng.range(-0.04, 0.05));
      canopyAnchors.push({
        x: cx,
        y: cy,
        z: cz,
        nx: relX / len,
        ny: relY / len,
        nz: relZ / len,
        growAt: Math.max(0.22, growAt),
        crownOut: Math.min(1.0, Math.max(0.0, crownDist * 0.78 + (cy - 1.8) * 0.14)),
        scale: treeRng.range(scaleMin, scaleMax),
        seed: treeRng.random()
      });
    }
  }

  /* ---- 1. 7 Splayed Gnarled Surface Roots hugging the arena floor ---- */
  for (let r = 0; r < 7; r++) {
    const az = (r / 7) * Math.PI * 2 + treeRng.range(-0.22, 0.22);
    const len = treeRng.range(0.82, 1.18);
    const bend = treeRng.range(-0.34, 0.34);
    const rp0 = new Vector3(Math.cos(az) * 0.14, 0.34, Math.sin(az) * 0.14);
    const rp1 = new Vector3(Math.cos(az + bend * 0.4) * len * 0.42, 0.14, Math.sin(az + bend * 0.4) * len * 0.42);
    const rp2 = new Vector3(Math.cos(az + bend * 0.85) * len * 0.76, 0.045, Math.sin(az + bend * 0.85) * len * 0.76);
    const rp3 = new Vector3(Math.cos(az + bend) * len, -0.015, Math.sin(az + bend) * len);
    addTube(rp0, rp1, rp2, rp3, 0.115, 0.016, 0.0, 0.15, 0, 8, 7, 0.08);
  }

  /* ---- 2. Iconic S-Curved Gnarled Main Trunk ---- */
  const t0 = new Vector3(0.0, -0.03, 0.0);
  const t1 = new Vector3(0.38, 0.48, 0.06);
  const t2 = new Vector3(0.24, 1.04, -0.05);
  const t3 = new Vector3(-0.04, 1.48, -0.02);
  addTube(t0, t1, t2, t3, 0.31, 0.165, 0.0, 0.30, 0, 14, 12, 0.10);

  /* ---- 3. 8 Wide-Spreading 3D Primary Boughs (Rounded Bonsai Dome in 360°) ---- */
  const boughSpecs = [
    // Iconic wide left sweeping bough
    {
      startT: 0.84, az: Math.PI + 0.06, reach: 2.18, endY: 2.36, archY: 2.06,
      r0: 0.128, r1: 0.036, twist: 0.22, secCount: 4
    },
    // Iconic wide right sweeping bough
    {
      startT: 0.86, az: -0.05, reach: 2.22, endY: 2.32, archY: 2.04,
      r0: 0.128, r1: 0.036, twist: -0.20, secCount: 4
    },
    // Upper-left domed crown bough
    {
      startT: 0.95, az: Math.PI - 0.40, reach: 1.52, endY: 3.16, archY: 2.52,
      r0: 0.112, r1: 0.034, twist: -0.16, secCount: 4
    },
    // Upper-right domed crown bough
    {
      startT: 0.95, az: 0.42, reach: 1.50, endY: 3.14, archY: 2.50,
      r0: 0.112, r1: 0.034, twist: 0.18, secCount: 4
    },
    // Rear crown spreading bough (full 360° volume)
    {
      startT: 0.93, az: -Math.PI * 0.54, reach: 1.65, endY: 3.04, archY: 2.42,
      r0: 0.104, r1: 0.032, twist: 0.15, secCount: 4
    },
    // Front crown spreading bough (full 360° volume)
    {
      startT: 0.93, az: Math.PI * 0.48, reach: 1.48, endY: 2.92, archY: 2.35,
      r0: 0.102, r1: 0.030, twist: -0.14, secCount: 3
    },
    // Central-left apex leader
    {
      startT: 0.98, az: 2.35, reach: 0.62, endY: 3.92, archY: 2.86,
      r0: 0.106, r1: 0.032, twist: 0.20, secCount: 4
    },
    // Central-right apex leader (full majestic domed crown top!)
    {
      startT: 0.98, az: 0.78, reach: 0.60, endY: 3.96, archY: 2.90,
      r0: 0.106, r1: 0.032, twist: -0.22, secCount: 4
    },
    // Central crown heart plume (eliminates any V-notch at the top center!)
    {
      startT: 0.99, az: -1.55, reach: 0.36, endY: 4.02, archY: 2.92,
      r0: 0.094, r1: 0.028, twist: 0.12, secCount: 3
    }
  ];

  for (let bi = 0; bi < boughSpecs.length; bi++) {
    const b = boughSpecs[bi];
    const bp0 = evalCubicBezier(t0, t1, t2, t3, b.startT, new Vector3());
    const ca = Math.cos(b.az);
    const sa = Math.sin(b.az);
    const caMid = Math.cos(b.az + b.twist * 0.55);
    const saMid = Math.sin(b.az + b.twist * 0.55);

    const bp1 = new Vector3(
      bp0.x + caMid * b.reach * 0.34,
      bp0.y + (b.archY - bp0.y) * 0.65,
      bp0.z + saMid * b.reach * 0.34
    );
    const bp2 = new Vector3(
      bp0.x + ca * b.reach * 0.72,
      b.archY + (b.endY - b.archY) * 0.68,
      bp0.z + sa * b.reach * 0.72
    );
    const bp3 = new Vector3(
      bp0.x + ca * b.reach,
      b.endY,
      bp0.z + sa * b.reach
    );

    const bGrow0 = 0.27;
    const bGrow1 = 0.64;
    addTube(bp0, bp1, bp2, bp3, b.r0, b.r1, bGrow0, bGrow1, 1, 10, 8, 0.05);

    // Subtle blossom puffs near outer tip of primary bough
    scatterCanopyAlong(bp0, bp1, bp2, bp3, bGrow0, bGrow1, 24, 0.36, 0.24, 0.40, 0.62);

    /* ---- 4. Secondary Branches off each Primary Bough ---- */
    for (let si = 0; si < b.secCount; si++) {
      const frac = 0.36 + (si / Math.max(1, b.secCount - 1)) * 0.58;
      const sp0 = evalCubicBezier(bp0, bp1, bp2, bp3, frac, new Vector3());
      const sideSign = si % 2 === 0 ? 1 : -1;
      const sAz = b.az + sideSign * treeRng.range(0.32, 0.88) + treeRng.range(-0.14, 0.14);
      const sReach = treeRng.range(0.62, 1.05) * (1.0 - frac * 0.22);
      const sRise = treeRng.range(0.32, 0.82);

      const sc = Math.cos(sAz);
      const ss = Math.sin(sAz);
      const sp1 = new Vector3(
        sp0.x + sc * sReach * 0.38,
        sp0.y + sRise * 0.55,
        sp0.z + ss * sReach * 0.38
      );
      const sp2 = new Vector3(
        sp0.x + sc * sReach * 0.78 + treeRng.range(-0.12, 0.12),
        sp0.y + sRise * 0.92,
        sp0.z + ss * sReach * 0.78 + treeRng.range(-0.12, 0.12)
      );
      const sp3 = new Vector3(
        sp0.x + sc * sReach,
        Math.min(4.12, sp0.y + sRise),
        sp0.z + ss * sReach
      );

      const sGrow0 = bGrow0 + (bGrow1 - bGrow0) * frac;
      const sGrow1 = Math.min(0.88, sGrow0 + 0.24);
      const sr0 = b.r0 * (1.0 - frac * 0.55) * 0.62;
      const sr1 = Math.max(0.015, sr0 * 0.34);

      addTube(sp0, sp1, sp2, sp3, sr0, sr1, sGrow0, sGrow1, 2, 7, 6, 0.0);
      scatterCanopyAlong(sp0, sp1, sp2, sp3, sGrow0, sGrow1, 34, 0.42, 0.24, 0.42, 0.26);

      /* ---- 5. Tertiary Twigs crowning each Secondary Branch ---- */
      const twigCount = si === b.secCount - 1 ? 3 : 2;
      for (let ti = 0; ti < twigCount; ti++) {
        const tFrac = 0.42 + (ti / Math.max(1, twigCount - 1)) * 0.54;
        const tp0 = evalCubicBezier(sp0, sp1, sp2, sp3, tFrac, new Vector3());
        const tAz = sAz + (ti % 2 === 0 ? 1 : -1) * treeRng.range(0.28, 0.85);
        const tReach = treeRng.range(0.32, 0.58);
        const tRise = treeRng.range(0.16, 0.52);

        const tc = Math.cos(tAz);
        const ts = Math.sin(tAz);
        const tp1 = new Vector3(tp0.x + tc * tReach * 0.45, tp0.y + tRise * 0.55, tp0.z + ts * tReach * 0.45);
        const tp2 = new Vector3(tp0.x + tc * tReach * 0.82, tp0.y + tRise * 0.90, tp0.z + ts * tReach * 0.82);
        const tp3 = new Vector3(tp0.x + tc * tReach, Math.min(4.42, tp0.y + tRise), tp0.z + ts * tReach);

        const tGrow0 = sGrow0 + (sGrow1 - sGrow0) * tFrac;
        const tGrow1 = Math.min(1.0, tGrow0 + 0.16);
        addTube(tp0, tp1, tp2, tp3, sr1 * 0.85, 0.009, tGrow0, tGrow1, 3, 5, 5, 0.0);
        scatterCanopyAlong(tp0, tp1, tp2, tp3, tGrow0, tGrow1, 22, 0.36, 0.22, 0.40, 0.15);
      }
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geo.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  geo.setAttribute('aGrowth', new BufferAttribute(new Float32Array(growthAttr), 2));
  geo.setAttribute('aCenter', new BufferAttribute(new Float32Array(centerAttr), 3));
  geo.setIndex(indices);

  return { geo, canopyAnchors };
}

/**
 * Build instanced 3D crossed-cupped sakura blossom cluster geometry
 * (~2,200 clusters anchored across the procedural canopy; 100% GPU animated).
 */
export function buildBlossomCanopyGeometry(anchors) {
  // Base 3-crossed-card 3D rosette sprig (reads lush and volumetric from ALL 360°!)
  const basePos = [];
  const baseUv = [];
  const baseIdx = [];
  const cardSpecs = [
    { yaw: 0.0, pitch: 0.28, yOff: 0.02, sz: 1.0 },
    { yaw: 2.094, pitch: -0.24, yOff: 0.06, sz: 0.94 },
    { yaw: 4.189, pitch: 0.32, yOff: -0.04, sz: 0.92 }
  ];

  const half = 0.5;
  for (let c = 0; c < cardSpecs.length; c++) {
    const cs = cardSpecs[c];
    const cy = Math.cos(cs.yaw);
    const sy = Math.sin(cs.yaw);
    const cp = Math.cos(cs.pitch);
    const sp = Math.sin(cs.pitch);
    const baseV = c * 4;

    const corners = [
      [-half * cs.sz, -half * cs.sz, 0, 0],
      [half * cs.sz, -half * cs.sz, 1, 0],
      [half * cs.sz, half * cs.sz, 1, 1],
      [-half * cs.sz, half * cs.sz, 0, 1]
    ];

    for (let k = 0; k < 4; k++) {
      const lx = corners[k][0];
      const ly = corners[k][1];
      // Slight pitch around X, then yaw around Y
      const py = ly * cp;
      const pz = ly * sp;
      const rx = lx * cy + pz * sy;
      const rz = -lx * sy + pz * cy;
      basePos.push(rx, py + cs.yOff, rz);
      baseUv.push(corners[k][2], corners[k][3]);
    }
    baseIdx.push(baseV, baseV + 1, baseV + 2, baseV, baseV + 2, baseV + 3);
  }

  const count = anchors.length;
  const instPos = new Float32Array(count * 3);
  const instNorm = new Float32Array(count * 3);
  const instMeta = new Float32Array(count * 4);

  for (let i = 0; i < count; i++) {
    const a = anchors[i];
    const i3 = i * 3;
    const i4 = i * 4;
    instPos[i3 + 0] = a.x;
    instPos[i3 + 1] = a.y;
    instPos[i3 + 2] = a.z;
    instNorm[i3 + 0] = a.nx;
    instNorm[i3 + 1] = a.ny;
    instNorm[i3 + 2] = a.nz;
    instMeta[i4 + 0] = a.growAt;
    instMeta[i4 + 1] = a.crownOut;
    instMeta[i4 + 2] = a.scale;
    instMeta[i4 + 3] = a.seed;
  }

  const geo = new InstancedBufferGeometry();
  geo.instanceCount = count;
  geo.setAttribute('position', new BufferAttribute(new Float32Array(basePos), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(baseUv), 2));
  geo.setIndex(baseIdx);
  geo.setAttribute('aInstPos', new InstancedBufferAttribute(instPos, 3));
  geo.setAttribute('aInstNorm', new InstancedBufferAttribute(instNorm, 3));
  geo.setAttribute('aInstMeta', new InstancedBufferAttribute(instMeta, 4));

  return geo;
}

/** Flat floor quad centered at origin on y = 0. */
export function buildFloorQuad(size = 16.0) {
  const h = size * 0.5;
  const geo = new BufferGeometry();
  geo.setAttribute(
    'position',
    new BufferAttribute(new Float32Array([
      -h, 0, -h,
      h, 0, -h,
      h, 0, h,
      -h, 0, h
    ]), 3)
  );
  geo.setAttribute(
    'uv',
    new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2)
  );
  geo.setIndex([0, 2, 1, 0, 3, 2]);
  return geo;
}

/**
 * Multi-strand 3D helical golden wind ribbons coiling tightly around the tree
 * roots & lower trunk.
 */
export function buildGoldVortexHelixGeometry(strandCount = 12, segs = 56) {
  const helixRng = createRng('sakura_gold_vortex_v1');
  const positions = [];
  const uvs = [];
  const strandData = []; // (speed, phase, radialBias, seed)
  const indices = [];

  for (let s = 0; s < strandCount; s++) {
    const rBase = 1.08 + (s / strandCount) * 1.18 + helixRng.range(-0.10, 0.10);
    const yBase = 0.07 + (s % 5) * 0.26 + helixRng.range(-0.03, 0.06);
    const ySpan = 0.34 + helixRng.range(0.16, 0.56);
    const turns = 1.30 + helixRng.range(0.25, 0.70);
    const ang0 = (s / strandCount) * Math.PI * 2 + helixRng.range(-0.3, 0.3);
    const halfW = 0.038 + helixRng.range(0.012, 0.034);
    const speed = (1.95 + helixRng.range(0.45, 1.35)) * (s % 5 === 4 ? -0.85 : 1.0);
    const tilt = helixRng.range(0.32, 0.72); // pitched ribbon normal so readable from top AND side!
    const seed = helixRng.random();

    const baseV = positions.length / 3;
    const ct = Math.cos(tilt);
    const st = Math.sin(tilt);

    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const ang = ang0 + u * turns * Math.PI * 2;
      const rad = rBase + Math.sin(u * Math.PI) * 0.24 + Math.sin(u * 9.0 + seed * 6.28) * 0.08;
      const cx = Math.cos(ang) * rad;
      const cy = yBase + u * ySpan + Math.sin(ang * 2.0 + seed * 5.0) * 0.06;
      const cz = Math.sin(ang) * rad;

      // Taper width smoothly at both ends
      const taper = Math.sin(u * Math.PI);
      const w = halfW * (0.18 + 0.82 * Math.pow(taper, 0.65));

      // Outward radial + vertical blended width vector (reads from all 360° & showcase elevation!)
      const rx = Math.cos(ang) * st;
      const ry = ct;
      const rz = Math.sin(ang) * st;

      positions.push(cx - rx * w, cy - ry * w, cz - rz * w);
      uvs.push(u, 0);
      strandData.push(speed, ang0, u, seed);

      positions.push(cx + rx * w, cy + ry * w, cz + rz * w);
      uvs.push(u, 1);
      strandData.push(speed, ang0, u, seed);
    }

    for (let i = 0; i < segs; i++) {
      const a = baseV + i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  geo.setAttribute('aStrand', new BufferAttribute(new Float32Array(strandData), 4));
  geo.setIndex(indices);
  return geo;
}

/**
 * Layered wispy translucent lilac-lavender swirling vortex crown above the
 * cherry canopy.
 */
export function buildUpperVortexGeometry(ringCount = 7, segs = 64) {
  const vRng = createRng('sakura_upper_vortex_v1');
  const positions = [];
  const uvs = [];
  const ringData = []; // (speed, phase, layerFrac, seed)
  const indices = [];

  for (let r = 0; r < ringCount; r++) {
    const frac = r / Math.max(1, ringCount - 1);
    // Airy nested oval wind rings crowning the canopy (NOT a hard-edged cone!)
    const radius = 1.56 + Math.sin(frac * Math.PI) * 0.76 + frac * 0.36 + vRng.range(-0.08, 0.08);
    const yMid = 3.30 + frac * 0.66 + vRng.range(-0.05, 0.05);
    const bandW = 0.12 + vRng.range(0.04, 0.10);
    const tiltX = vRng.range(-0.09, 0.09);
    const tiltZ = vRng.range(-0.09, 0.09);
    const pitch = 0.22 + frac * 0.14;
    const speed = 1.85 + (1.0 - frac) * 1.45 + vRng.range(-0.2, 0.2);
    const phase = vRng.random() * Math.PI * 2;
    const seed = vRng.random();

    const baseV = positions.length / 3;
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);

    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const ang = u * Math.PI * 2;
      const wob = 1.0 + 0.055 * Math.sin(ang * 2.0 + phase) + 0.03 * Math.cos(ang * 3.0 - phase);
      const rad = radius * wob;
      const cx = Math.cos(ang) * rad;
      const cz = Math.sin(ang) * rad;
      const cy = yMid + cx * tiltX + cz * tiltZ;

      const rx = Math.cos(ang) * cp;
      const ry = sp;
      const rz = Math.sin(ang) * cp;

      positions.push(cx - rx * bandW, cy - ry * bandW, cz - rz * bandW);
      uvs.push(u, 0);
      ringData.push(speed, phase, frac, seed);

      positions.push(cx + rx * bandW, cy + ry * bandW, cz + rz * bandW);
      uvs.push(u, 1);
      ringData.push(speed, phase, frac, seed);
    }

    for (let i = 0; i < segs; i++) {
      const a = baseV + i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  geo.setAttribute('aRing', new BufferAttribute(new Float32Array(ringData), 4));
  geo.setIndex(indices);
  return geo;
}

/**
 * Build 9 curved 3D crossed-blade pink slash-trail ribbons:
 *  - 3 inner/mid-canopy sweeping arcs
 *  - 6 wide outer sweeping blade ribbons engineered to pass DIRECTLY through
 *    each dummy ('back', 'left', 'right') twice at their exact hit timestamps!
 *
 * Each ribbon uses a crossed X-blade profile (2 orthogonal strips along the
 * exact same 3D spine) so the razor slash reads brightly from every 360° angle.
 */
export function buildSlashRibbonsGeometry(slashSpecs, segs = 60) {
  const positions = [];
  const uvs = [];
  const timingAttr = []; // (tStart, tDur, tailLen, intensity)
  const metaAttr = [];   // (seed, widthNorm, isOuter, dummyFlag)
  const indices = [];

  for (let s = 0; s < slashSpecs.length; s++) {
    const sp = slashSpecs[s];
    const spine = [];

    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const ang = sp.angStart + (sp.angEnd - sp.angStart) * u;

      // Radius swells smoothly toward peak radius near uHit (passing right through dummy!)
      const peakBell = Math.sin(u * Math.PI);
      const rad = sp.rInner + (sp.rOuter - sp.rInner) * Math.pow(peakBell, 0.58);

      // Diagonal sweeping elevation crossing yHit cleanly at u = uHit!
      const yLinear = sp.yHit + (u - sp.uHit) * sp.ySlope;
      const yArc = Math.sin((u - sp.uHit) * Math.PI) * sp.yBow;
      const y = Math.max(0.18, yLinear + yArc);

      spine.push(new Vector3(Math.cos(ang) * rad, y, Math.sin(ang) * rad));
    }

    // Build 2 crossed ribbon planes along the exact same spine (0° + 72° around tangent)
    const planeAngles = [0.0, 1.25];
    for (let pIdx = 0; pIdx < 2; pIdx++) {
      const pAng = planeAngles[pIdx];
      const cp = Math.cos(pAng);
      const spA = Math.sin(pAng);
      const baseV = positions.length / 3;

      for (let i = 0; i <= segs; i++) {
        const u = i / segs;
        const prev = spine[Math.max(0, i - 1)];
        const next = spine[Math.min(segs, i + 1)];
        _tan.subVectors(next, prev);
        if (_tan.lengthSq() < 1e-8) _tan.set(1, 0, 0);
        else _tan.normalize();

        // Radial-outward direction forms primary blade flat; cross with tangent for blade thickness
        _v1.set(spine[i].x, 0, spine[i].z);
        if (_v1.lengthSq() < 1e-6) _v1.set(1, 0, 0);
        else _v1.normalize();

        _binorm.crossVectors(_tan, _v1);
        if (_binorm.lengthSq() < 1e-6) _binorm.set(0, 1, 0);
        else _binorm.normalize();

        _side.crossVectors(_binorm, _tan).normalize();

        // Taper needle tips at ends, broad sweeping razor crescent through middle!
        const endTaper = Math.pow(Math.sin(u * Math.PI), 0.48);
        const hw = sp.halfWidth * (pIdx === 0 ? 1.0 : 0.78) * (0.12 + 0.88 * endTaper);

        const wx = (_side.x * cp + _binorm.x * spA) * hw;
        const wy = (_side.y * cp + _binorm.y * spA) * hw;
        const wz = (_side.z * cp + _binorm.z * spA) * hw;

        const c = spine[i];
        positions.push(c.x - wx, c.y - wy, c.z - wz);
        uvs.push(u, 0);
        timingAttr.push(sp.tStart, sp.tDur, sp.tailLen, sp.intensity);
        metaAttr.push(sp.seed, pIdx === 0 ? 1.0 : 0.72, sp.isOuter ? 1.0 : 0.0, 0.0);

        positions.push(c.x + wx, c.y + wy, c.z + wz);
        uvs.push(u, 1);
        timingAttr.push(sp.tStart, sp.tDur, sp.tailLen, sp.intensity);
        metaAttr.push(sp.seed, pIdx === 0 ? 1.0 : 0.72, sp.isOuter ? 1.0 : 0.0, 0.0);
      }

      for (let i = 0; i < segs; i++) {
        const a = baseV + i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, c, b, b, c, d);
      }
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  geo.setAttribute('aTiming', new BufferAttribute(new Float32Array(timingAttr), 4));
  geo.setAttribute('aMeta', new BufferAttribute(new Float32Array(metaAttr), 4));
  geo.setIndex(indices);
  return geo;
}

/**
 * 3D spiky pink slash-impact starburst geometry placed at each struck dummy's
 * chest.
 * Reads sharply from every 360° orbit angle.
 */
export function buildSlashStarburstGeometry() {
  const starRng = createRng('sakura_slash_starburst_v1');
  const positions = [];
  const uvs = [];
  const spikeData = []; // (lenNorm, seed)
  const indices = [];

  const spikeCount = 18;
  for (let i = 0; i < spikeCount; i++) {
    // Two long hero diagonal X-slash blades + 16 3D radial impact spikes
    let dir;
    let len;
    let halfW;
    if (i === 0) {
      dir = new Vector3(0.76, 0.62, 0.18).normalize();
      len = 1.65;
      halfW = 0.14;
    } else if (i === 1) {
      dir = new Vector3(-0.74, 0.64, -0.20).normalize();
      len = 1.55;
      halfW = 0.13;
    } else {
      const phi = Math.acos(starRng.range(-0.88, 0.92));
      const theta = ((i - 2) / (spikeCount - 2)) * Math.PI * 2 + starRng.range(-0.22, 0.22);
      dir = new Vector3(
        Math.sin(phi) * Math.cos(theta),
        Math.cos(phi),
        Math.sin(phi) * Math.sin(theta)
      ).normalize();
      len = starRng.range(0.68, 1.32);
      halfW = starRng.range(0.055, 0.105);
    }

    const ref = Math.abs(dir.y) < 0.9 ? _upVec : _v0.set(1, 0, 0);
    const sA = new Vector3().crossVectors(dir, ref).normalize();
    const sB = new Vector3().crossVectors(dir, sA).normalize();
    const seed = starRng.random();

    // Two crossed diamond blades along each spike axis so crisp from every angle
    const planes = [sA, sB];
    for (let p = 0; p < 2; p++) {
      const side = planes[p];
      const baseV = positions.length / 3;
      // Elongated diamond blade passing through origin (-0.25*len .. +1.0*len)
      const tail = dir.clone().multiplyScalar(-len * (i < 2 ? 0.92 : 0.22));
      const tip = dir.clone().multiplyScalar(len);
      const mid = dir.clone().multiplyScalar(len * (i < 2 ? 0.0 : 0.14));
      const left = mid.clone().addScaledVector(side, -halfW);
      const right = mid.clone().addScaledVector(side, halfW);

      positions.push(
        tail.x, tail.y, tail.z,
        left.x, left.y, left.z,
        tip.x, tip.y, tip.z,
        right.x, right.y, right.z
      );
      uvs.push(0, 0.5, 0.35, 0, 1, 0.5, 0.35, 1);
      for (let k = 0; k < 4; k++) spikeData.push(i < 2 ? 1.0 : 0.65, seed);
      indices.push(baseV, baseV + 1, baseV + 2, baseV, baseV + 2, baseV + 3);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  geo.setAttribute('aSpike', new BufferAttribute(new Float32Array(spikeData), 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * 3D radial fan of volumetric light shafts centered behind/within the tree heart
 * (warm golden under-canopy rays, dramatic saturated sakura-pink
 */
export function buildVolumetricRaysGeometry(rayCount = 30) {
  const rayRng = createRng('sakura_vol_rays_v1');
  const positions = [];
  const uvs = [];
  const rayMeta = []; // (phase, lengthNorm, widthNorm, seed)
  const indices = [];

  for (let i = 0; i < rayCount; i++) {
    // Upper hemisphere + slight side fan radial crown rays from all 360°!
    const az = (i / rayCount) * Math.PI * 2 + rayRng.range(-0.08, 0.08);
    const elev = rayRng.range(0.08, 1.34);
    const ce = Math.cos(elev);
    const dir = new Vector3(Math.cos(az) * ce, Math.sin(elev), Math.sin(az) * ce).normalize();

    const ref = Math.abs(dir.y) < 0.94 ? _upVec : _v0.set(1, 0, 0);
    const sA = new Vector3().crossVectors(dir, ref).normalize();
    const sB = new Vector3().crossVectors(dir, sA).normalize();

    const len = rayRng.range(4.2, 6.8);
    const wNear = rayRng.range(0.14, 0.26);
    const wFar = rayRng.range(0.58, 1.05);
    const phase = rayRng.random() * Math.PI * 2;
    const seed = rayRng.random();

    // Crossed dual planes per ray for seamless 360° readability
    for (let p = 0; p < 2; p++) {
      const side = p === 0 ? sA : sB;
      const baseV = positions.length / 3;

      const p0 = dir.clone().multiplyScalar(0.18).addScaledVector(side, -wNear);
      const p1 = dir.clone().multiplyScalar(0.18).addScaledVector(side, wNear);
      const p2 = dir.clone().multiplyScalar(len).addScaledVector(side, wFar);
      const p3 = dir.clone().multiplyScalar(len).addScaledVector(side, -wFar);

      positions.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z, p3.x, p3.y, p3.z);
      uvs.push(0, 0, 0, 1, 1, 1, 1, 0);
      for (let k = 0; k < 4; k++) rayMeta.push(phase, len / 6.8, p, seed);
      indices.push(baseV, baseV + 1, baseV + 2, baseV, baseV + 2, baseV + 3);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  geo.setAttribute('aRayMeta', new BufferAttribute(new Float32Array(rayMeta), 4));
  geo.setIndex(indices);
  return geo;
}

/**
 * Instanced 3D curved notched sakura petals driven 100% analytically on GPU:
 *  - Mode 0: Spiralling tornado tear-off around the tree
 *  - Mode 1: Peak bloom dome & descending shower
 *  - Mode 2: Glowing pink petal carpet settling on the arena floor
 *  - Mode 3: Local burst of petals at each dummy slash hit (Wave 1 & Wave 2)
 */
export function buildAnalyticPetalsGeometry(count) {
  // Single cupped notched 3D cherry blossom petal (8 triangles, iconic notched heart silhouette)
  const petalPos = new Float32Array([
    0.0,  0.00, -0.50,  // 0: stem base
   -0.36, 0.04, -0.14,  // 1: lower-left cheek
    0.36, 0.04, -0.14,  // 2: lower-right cheek
   -0.44, 0.09,  0.24,  // 3: upper-left lobe
    0.44, 0.09,  0.24,  // 4: upper-right lobe
   -0.18, 0.05,  0.50,  // 5: left tip
    0.00, 0.02,  0.34,  // 6: signature sakura notch!
    0.18, 0.05,  0.50,  // 7: right tip
    0.00, 0.00,  0.02   // 8: center cup
  ]);
  const petalUv = new Float32Array([
    0.50, 0.00,
    0.14, 0.36,
    0.86, 0.36,
    0.06, 0.74,
    0.94, 0.74,
    0.32, 1.00,
    0.50, 0.84,
    0.68, 1.00,
    0.50, 0.52
  ]);
  const petalIdx = [
    0, 1, 8,  0, 8, 2,
    1, 3, 8,  2, 8, 4,
    3, 5, 8,  5, 6, 8,
    8, 6, 7,  8, 7, 4
  ];

  const startPos = new Float32Array(count * 3);
  const velData = new Float32Array(count * 3);
  const params = new Float32Array(count * 4); // (tStart, life, size, seed)
  const extra = new Float32Array(count * 4);  // (mode, swirlOmega/drag, paramA, colorMix)

  const geo = new InstancedBufferGeometry();
  geo.instanceCount = count;
  geo.setAttribute('position', new BufferAttribute(petalPos, 3));
  geo.setAttribute('uv', new BufferAttribute(petalUv, 2));
  geo.setIndex(petalIdx);
  geo.setAttribute('aStartPos', new InstancedBufferAttribute(startPos, 3));
  geo.setAttribute('aVelData', new InstancedBufferAttribute(velData, 3));
  geo.setAttribute('aParams', new InstancedBufferAttribute(params, 4));
  geo.setAttribute('aExtra', new InstancedBufferAttribute(extra, 4));

  return { geo, startPos, velData, params, extra };
}

/** Analytic instanced billboard quad pool (golden pollen sparks & pink slash needles). */
export function buildAnalyticBillboardGeometry(count) {
  const quadPos = new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]);
  const quadUv = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
  const quadIdx = [0, 1, 2, 0, 2, 3];

  const start = new Float32Array(count * 3);
  const vel = new Float32Array(count * 3);
  const params = new Float32Array(count * 4); // (tStart, life, size, seed)
  const extra = new Float32Array(count * 4);  // (mode, auxA, stretch, brightness)

  const geo = new InstancedBufferGeometry();
  geo.instanceCount = count;
  geo.setAttribute('position', new BufferAttribute(quadPos, 3));
  geo.setAttribute('uv', new BufferAttribute(quadUv, 2));
  geo.setIndex(quadIdx);
  geo.setAttribute('aStart', new InstancedBufferAttribute(start, 3));
  geo.setAttribute('aVel', new InstancedBufferAttribute(vel, 3));
  geo.setAttribute('aParams', new InstancedBufferAttribute(params, 4));
  geo.setAttribute('aExtra', new InstancedBufferAttribute(extra, 4));

  return { geo, start, vel, params, extra };
}

/** Centered unit quad for soft optical core aura / horizon flare. */
export function buildCenteredUnitQuad() {
  const geo = new BufferGeometry();
  geo.setAttribute(
    'position',
    new BufferAttribute(new Float32Array([
      -0.5, -0.5, 0,
       0.5, -0.5, 0,
       0.5,  0.5, 0,
      -0.5,  0.5, 0
    ]), 3)
  );
  geo.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  return geo;
}
