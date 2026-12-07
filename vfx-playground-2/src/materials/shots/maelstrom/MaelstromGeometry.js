import {
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Vector3
} from 'three';
import { clamp, lerp, smoothstep } from '../../../utils/math.js';

const _refVec = new Vector3();
const _worldUp = new Vector3(0, 1, 0);
const _vA = new Vector3();
const _vB = new Vector3();
const _vC = new Vector3();
const _outward = new Vector3();
const _dorsal = new Vector3();
const _lateral = new Vector3();

/**
 * Polar ocean-water floor mesh (unit radius, scaled to maxRadius in shader).
 * Uses non-linear radial spacing for high resolution in the central whirlpool
 * throat while still smoothly resolving breaking tidal waves out to 13.5 m.
 */
export function buildPolarWaterGeometry(radialRings = 88, angularSegs = 144) {
  const vertCount = (radialRings + 1) * (angularSegs + 1);
  const positions = new Float32Array(vertCount * 3);
  const polars = new Float32Array(vertCount * 2);
  const indices = [];

  let vi = 0;
  for (let ri = 0; ri <= radialRings; ri++) {
    const u = ri / radialRings;
    const rNorm = u * u * 0.44 + u * 0.56;
    for (let ai = 0; ai <= angularSegs; ai++) {
      const ang = (ai / angularSegs) * Math.PI * 2 - Math.PI;
      positions[vi * 3 + 0] = Math.cos(ang) * rNorm;
      positions[vi * 3 + 1] = 0;
      positions[vi * 3 + 2] = Math.sin(ang) * rNorm;
      polars[vi * 2 + 0] = rNorm;
      polars[vi * 2 + 1] = ang;
      vi++;
    }
  }

  const stride = angularSegs + 1;
  for (let ri = 0; ri < radialRings; ri++) {
    for (let ai = 0; ai < angularSegs; ai++) {
      const a = ri * stride + ai;
      const b = a + 1;
      const c = (ri + 1) * stride + ai;
      const d = c + 1;
      // Counter-clockwise when viewed from +Y so FrontSide faces UP toward the camera!
      indices.push(a, d, c, a, b, d);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('aPolar', new Float32BufferAttribute(polars, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Sculptable 3D polar splash crown sheet (unit cylinder: u = angle/2pi, v = height 0..1).
 * Vertex shader displaces this into concave flaring ocean splash curtains and ragged foam crowns.
 */
export function buildSplashCrownGeometry(radialSegs = 160, heightSegs = 26) {
  const vertCount = (heightSegs + 1) * (radialSegs + 1);
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices = [];

  let vi = 0;
  for (let hi = 0; hi <= heightSegs; hi++) {
    const v = hi / heightSegs;
    for (let ri = 0; ri <= radialSegs; ri++) {
      const u = ri / radialSegs;
      const ang = u * Math.PI * 2;
      positions[vi * 3 + 0] = Math.cos(ang);
      positions[vi * 3 + 1] = v;
      positions[vi * 3 + 2] = Math.sin(ang);
      uvs[vi * 2 + 0] = u;
      uvs[vi * 2 + 1] = v;
      vi++;
    }
  }

  const stride = radialSegs + 1;
  for (let hi = 0; hi < heightSegs; hi++) {
    for (let ri = 0; ri < radialSegs; ri++) {
      const a = hi * stride + ri;
      const b = a + 1;
      const c = (hi + 1) * stride + ri;
      const d = c + 1;
      indices.push(a, c, d, a, d, b);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/** Smooth Catmull-Rom spline sampler (writes into `out`, zero allocations). */
export function sampleCatmullRom(pts, u, out) {
  const n = pts.length;
  const maxSeg = n - 1;
  const scaled = clamp(u, 0, 1) * maxSeg;
  const i1 = Math.min(maxSeg - 1, Math.floor(scaled));
  const t = scaled - i1;

  const p0 = pts[Math.max(0, i1 - 1)];
  const p1 = pts[i1];
  const p2 = pts[Math.min(maxSeg, i1 + 1)];
  const p3 = pts[Math.min(maxSeg, i1 + 2)];

  const t2 = t * t;
  const t3 = t2 * t;

  out.set(
    0.5 * ((2 * p1.x) + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    0.5 * ((2 * p1.y) + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
    0.5 * ((2 * p1.z) + (-p0.z + p2.z) * t + (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 + (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3)
  );
  return out;
}

/**
 * Pre-allocated dynamic Ocean Sea Serpent rig:
 *   - `geo`: swept organic fluid tube (`lengthSegs × radialSegs`) shared by both
 *            the refractive ocean-water mesh and the `LAYER.DISTORTION` refraction proxy
 *   - `crestGeo`: 3D crossed V-profile dorsal white-foam mane/crest fin swept
 *            along the exact same spine so it reads cleanly from all 360° orbit angles
 */
export function createSerpentRig(lengthSegs = 88, radialSegs = 28, ctrlCount = 9) {
  /* ---- 1. Main swept ocean-water tube ---- */
  const vertCount = (lengthSegs + 1) * (radialSegs + 1);
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const dorsalAttrArr = new Float32Array(vertCount);
  const indices = [];

  let vi = 0;
  for (let i = 0; i <= lengthSegs; i++) {
    const s = i / lengthSegs;
    for (let j = 0; j <= radialSegs; j++) {
      const u = j / radialSegs;
      uvs[vi * 2 + 0] = s;
      uvs[vi * 2 + 1] = u;
      vi++;
    }
  }

  const stride = radialSegs + 1;
  for (let i = 0; i < lengthSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = (i + 1) * stride + j;
      const d = c + 1;
      // Outward-facing CCW winding ((b-a) x (c-a) = B x T = +N outward!)
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new BufferGeometry();
  const posAttr = new BufferAttribute(positions, 3);
  const normAttr = new BufferAttribute(normals, 3);
  const dorsalAttr = new BufferAttribute(dorsalAttrArr, 1);
  posAttr.setUsage(DynamicDrawUsage);
  normAttr.setUsage(DynamicDrawUsage);
  dorsalAttr.setUsage(DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('normal', normAttr);
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aDorsal', dorsalAttr);
  geo.setIndex(indices);

  /* ---- 2. Crossed 3D dorsal white-foam crest (2 angled fins along spine) ---- */
  const crestRibs = 2;
  const crestCrossSegs = 4; // 5 rows from root (0) to ragged foam tip (1) for graceful back-curl
  const vertsPerFin = (lengthSegs + 1) * (crestCrossSegs + 1);
  const crestPos = new Float32Array(crestRibs * vertsPerFin * 3);
  const crestUvs = new Float32Array(crestRibs * vertsPerFin * 2);
  const crestIndices = [];

  let cvi = 0;
  for (let f = 0; f < crestRibs; f++) {
    const base = f * vertsPerFin;
    for (let i = 0; i <= lengthSegs; i++) {
      const s = i / lengthSegs;
      for (let k = 0; k <= crestCrossSegs; k++) {
        const v = k / crestCrossSegs;
        crestUvs[cvi * 2 + 0] = s;
        crestUvs[cvi * 2 + 1] = v;
        cvi++;
      }
    }
    const cStride = crestCrossSegs + 1;
    for (let i = 0; i < lengthSegs; i++) {
      for (let k = 0; k < crestCrossSegs; k++) {
        const a = base + i * cStride + k;
        const b = a + 1;
        const c = base + (i + 1) * cStride + k;
        const d = c + 1;
        crestIndices.push(a, c, b, b, c, d);
      }
    }
  }

  const crestGeo = new BufferGeometry();
  const crestPosAttr = new BufferAttribute(crestPos, 3);
  crestPosAttr.setUsage(DynamicDrawUsage);
  crestGeo.setAttribute('position', crestPosAttr);
  crestGeo.setAttribute('uv', new Float32BufferAttribute(crestUvs, 2));
  crestGeo.setIndex(crestIndices);

  return {
    geo,
    positions,
    normals,
    dorsalAttrArr,
    posAttr,
    normAttr,
    dorsalAttr,
    crestGeo,
    crestPos,
    crestPosAttr,
    crestCrossSegs,
    lengthSegs,
    radialSegs,
    ctrl: Array.from({ length: ctrlCount }, () => new Vector3()),
    spinePos: Array.from({ length: lengthSegs + 1 }, () => new Vector3()),
    spineTan: Array.from({ length: lengthSegs + 1 }, () => new Vector3()),
    spineNorm: Array.from({ length: lengthSegs + 1 }, () => new Vector3()),
    spineBinorm: Array.from({ length: lengthSegs + 1 }, () => new Vector3()),
    spineDorsal: Array.from({ length: lengthSegs + 1 }, () => new Vector3()),
    spineSide: Array.from({ length: lengthSegs + 1 }, () => new Vector3()),
    spineRadius: new Float32Array(lengthSegs + 1),
    cosRing: Float32Array.from({ length: radialSegs + 1 }, (_, j) => Math.cos((j / radialSegs) * Math.PI * 2)),
    sinRing: Float32Array.from({ length: radialSegs + 1 }, (_, j) => Math.sin((j / radialSegs) * Math.PI * 2))
  };
}

/**
 * Rebuild the ocean serpent tube + dorsal foam crest in place (zero allocations).
 */
export function updateSerpentRig(rig, {
  sStart = 0.0,
  sEnd = 1.0,
  baseRadius = 0.56,
  midRadius = 0.48,
  headWeight = 1.0,
  tailWhip = 0.0,
  crestHeight = 0.68,
  crestScale = 1.0,
  archFocusX = 0.0,
  archFocusY = 2.6,
  archFocusZ = 0.15,
  shotTime = 0.0,
  scale = 1.0
}) {
  const L = rig.lengthSegs;
  const R = rig.radialSegs;
  const {
    ctrl, spinePos, spineTan, spineNorm, spineBinorm, spineDorsal, spineSide,
    spineRadius, positions, normals, dorsalAttrArr, cosRing, sinRing,
    crestPos, crestCrossSegs
  } = rig;

  const span = Math.max(0.015, sEnd - sStart);
  for (let i = 0; i <= L; i++) {
    const u = sStart + (i / L) * span;
    sampleCatmullRom(ctrl, u, spinePos[i]);
    if (scale !== 1.0) spinePos[i].multiplyScalar(scale);
  }

  for (let i = 0; i <= L; i++) {
    if (i === 0) spineTan[i].subVectors(spinePos[1], spinePos[0]);
    else if (i === L) spineTan[i].subVectors(spinePos[L], spinePos[L - 1]);
    else spineTan[i].subVectors(spinePos[i + 1], spinePos[i - 1]);
    if (spineTan[i].lengthSq() < 1e-8) spineTan[i].set(0, 1, 0);
    else spineTan[i].normalize();
  }

  // Twist-free Bishop parallel transport frame for seamless cylindrical cross-sections
  _refVec.set(0, 0, 1);
  if (Math.abs(spineTan[0].dot(_refVec)) > 0.92) _refVec.set(1, 0, 0);
  spineNorm[0].copy(_refVec).addScaledVector(spineTan[0], -spineTan[0].dot(_refVec)).normalize();
  spineBinorm[0].crossVectors(spineTan[0], spineNorm[0]).normalize();

  for (let i = 1; i <= L; i++) {
    const T = spineTan[i];
    const prevN = spineNorm[i - 1];
    spineNorm[i].copy(prevN).addScaledVector(T, -prevN.dot(T));
    if (spineNorm[i].lengthSq() < 1e-8) {
      _refVec.set(1, 0, 0);
      if (Math.abs(T.dot(_refVec)) > 0.9) _refVec.set(0, 0, 1);
      spineNorm[i].copy(_refVec).addScaledVector(T, -T.dot(_refVec));
    }
    spineNorm[i].normalize();
    spineBinorm[i].crossVectors(T, spineNorm[i]).normalize();
  }

  // Compute smooth outward dorsal frame pointing away from arch/loop concavity center
  for (let i = 0; i <= L; i++) {
    const P = spinePos[i];
    const T = spineTan[i];
    _dorsal.set(P.x - archFocusX * scale, P.y - archFocusY * scale, P.z - archFocusZ * scale);
    // Gentle upward bias so vertical rise still puts the mane cleanly along the rear/outer back
    _dorsal.x += 0.25;
    _dorsal.y += 0.35;
    _dorsal.z -= 0.15;
    _dorsal.addScaledVector(T, -_dorsal.dot(T));
    if (_dorsal.lengthSq() < 1e-6) {
      _dorsal.copy(spineNorm[i]);
    } else {
      _dorsal.normalize();
    }
    if (i > 0 && _dorsal.dot(spineDorsal[i - 1]) < 0.0) {
      // Prevent sudden flips along inflection segments
      _dorsal.lerp(spineDorsal[i - 1], 0.5).addScaledVector(T, -_dorsal.dot(T));
      if (_dorsal.lengthSq() > 1e-6) _dorsal.normalize();
    }
    spineDorsal[i].copy(_dorsal);
    spineSide[i].crossVectors(T, _dorsal);
    if (spineSide[i].lengthSq() < 1e-6) spineSide[i].copy(spineBinorm[i]);
    else spineSide[i].normalize();
  }

  const stride = R + 1;
  for (let i = 0; i <= L; i++) {
    const s = i / L;
    const P = spinePos[i];
    const N = spineNorm[i];
    const B = spineBinorm[i];
    const D = spineDorsal[i];

    // Sculpted fluid serpent body thickness
    const baseFillet = Math.pow(1.0 - smoothstep(0.0, 0.20, s), 2.0) * 0.42 * (1.0 - tailWhip * 0.65);
    const bodyTaper = lerp(baseRadius, midRadius, smoothstep(0.05, 0.72, s));
    let r = bodyTaper * (1.0 + baseFillet);

    // Living ocean-water swells travelling upward along the serpent body
    const swell =
      Math.sin(s * 10.5 - shotTime * 3.8) * 0.068 +
      Math.sin(s * 18.0 - shotTime * 5.6) * 0.032;
    r *= 1.0 + swell * smoothstep(0.06, 0.20, s) * smoothstep(0.95, 0.78, s);

    // Seamless neck-to-head joint transition when dedicated sculpted head mesh is attached
    if (headWeight > 0.005) {
      const neckSleek = lerp(1.0, 0.86, smoothstep(0.58, 1.0, s));
      const rNeckJoint = r * neckSleek;
      r = lerp(r, rNeckJoint, headWeight);
    }

    // During closed vertical O-ring coil (headWeight ~ 0, tailWhip ~ 0), keep thick flowing water body with smooth ends
    if (headWeight < 0.995 && tailWhip < 0.995) {
      const endSmooth = smoothstep(0.0, 0.04, s) * smoothstep(1.0, 0.94, s);
      const loopFactor = (1.0 - headWeight) * (1.0 - tailWhip);
      r *= lerp(1.0, Math.max(0.18, endSmooth), loopFactor * 0.55);
    }

    // Slender whipping crescent water tail during release drain
    if (tailWhip > 0.005) {
      const whipProfile = Math.pow(Math.max(0.0, 1.0 - s * 0.96), 0.78) * (0.65 + 0.35 * Math.sin(s * Math.PI));
      const rWhip = baseRadius * 0.62 * whipProfile;
      r = lerp(r, Math.max(0.004, rWhip), tailWhip);
    }

    r *= scale;
    spineRadius[i] = r;

    for (let j = 0; j <= R; j++) {
      const ca = cosRing[j];
      const sa = sinRing[j];
      const ux = N.x * ca + B.x * sa;
      const uy = N.y * ca + B.y * sa;
      const uz = N.z * ca + B.z * sa;

      dorsalAttrArr[i * stride + j] = ux * D.x + uy * D.y + uz * D.z;

      const idx = (i * stride + j) * 3;
      positions[idx + 0] = P.x + ux * r;
      positions[idx + 1] = P.y + uy * r;
      positions[idx + 2] = P.z + uz * r;
    }
  }

  // Smooth outward vertex normals
  for (let i = 0; i <= L; i++) {
    const iPrev = Math.max(0, i - 1);
    const iNext = Math.min(L, i + 1);
    const P = spinePos[i];
    for (let j = 0; j <= R; j++) {
      const jPrev = (j - 1 + R) % R;
      const jNext = (j + 1) % R;

      const curIdx = (i * stride + j) * 3;
      const idxP = (iPrev * stride + j) * 3;
      const idxN = (iNext * stride + j) * 3;
      const idxL = (i * stride + jPrev) * 3;
      const idxR = (i * stride + jNext) * 3;

      _vA.set(positions[idxN] - positions[idxP], positions[idxN + 1] - positions[idxP + 1], positions[idxN + 2] - positions[idxP + 2]);
      _vB.set(positions[idxR] - positions[idxL], positions[idxR + 1] - positions[idxL + 1], positions[idxR + 2] - positions[idxL + 2]);

      if (i === L && tailWhip > 0.5) {
        _vC.copy(spineTan[L]);
      } else {
        _vC.crossVectors(_vA, _vB);
        _outward.set(positions[curIdx] - P.x, positions[curIdx + 1] - P.y, positions[curIdx + 2] - P.z);
        if (_vC.lengthSq() < 1e-10) {
          _vC.copy(_outward);
        } else if (_vC.dot(_outward) < 0) {
          _vC.negate();
        }
        if (_vC.lengthSq() < 1e-10) _vC.set(0, 1, 0);
        else _vC.normalize();
      }

      normals[curIdx + 0] = _vC.x;
      normals[curIdx + 1] = _vC.y;
      normals[curIdx + 2] = _vC.z;
    }
  }

  rig.posAttr.needsUpdate = true;
  rig.normAttr.needsUpdate = true;
  rig.dorsalAttr.needsUpdate = true;

  /* ---- 3. Update paired 3D crossed-V dorsal white-foam crest fins ---- */
  const cStride = crestCrossSegs + 1;
  const vertsPerFin = (L + 1) * cStride;
  const finAngles = [-0.36, 0.36]; // ±21° V-spread for 360° volumetric foam mane

  for (let f = 0; f < 2; f++) {
    const finBase = f * vertsPerFin;
    const ca = Math.cos(finAngles[f]);
    const sa = Math.sin(finAngles[f]);

    for (let i = 0; i <= L; i++) {
      const s = i / L;
      const P = spinePos[i];
      const T = spineTan[i];
      const D = spineDorsal[i];
      const S = spineSide[i];
      const rBody = spineRadius[i];

      // Lush arching mane height profile (peaks over upper back & arch crest, tapers near root/snout)
      const env = smoothstep(0.06, 0.24, s) * smoothstep(0.99, 0.80, s);
      const waveSpike = 0.76 + 0.24 * Math.sin(s * 24.0 - shotTime * 6.5 + f * 1.4);
      const hMax = crestHeight * crestScale * scale * env * waveSpike;

      // Tilted fin outward direction
      _lateral.set(
        D.x * ca + S.x * sa,
        D.y * ca + S.y * sa,
        D.z * ca + S.z * sa
      );

      for (let k = 0; k <= crestCrossSegs; k++) {
        const v = k / crestCrossSegs;
        // Root tucked slightly inside tube surface (0.82 * rBody), flaring outward & sweeping smoothly back along -T!
        const outDist = rBody * 0.80 + v * hMax;
        const sweepBack = -v * v * hMax * 0.68;
        const flutter = Math.sin(s * 18.0 - shotTime * 8.0 + v * 3.0 + f * 2.1) * 0.06 * v * hMax;

        const idx = (finBase + i * cStride + k) * 3;
        crestPos[idx + 0] = P.x + _lateral.x * outDist + T.x * sweepBack + S.x * flutter;
        crestPos[idx + 1] = P.y + _lateral.y * outDist + T.y * sweepBack + S.y * flutter;
        crestPos[idx + 2] = P.z + _lateral.z * outDist + T.z * sweepBack + S.z * flutter;
      }
    }
  }
  rig.crestPosAttr.needsUpdate = true;
}

/**
 * Dynamic multi-ribbon rig for 3D spiraling water streams & the delicate
 * overhead droplet-spray arc orbiting above the serpent's peak loop.
 * Uses crossed X-strips per ribbon so every ribbon reads from all 360° angles.
 */
export function createWaterRibbonRig(ribbonCount = 6, segs = 40) {
  const vertsPerStrip = (segs + 1) * 2;
  const vertsPerRibbon = vertsPerStrip * 2; // 2 orthogonal crossed strips
  const totalVerts = ribbonCount * vertsPerRibbon;

  const positions = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const ribbonId = new Float32Array(totalVerts);
  const indices = [];

  let vi = 0;
  for (let r = 0; r < ribbonCount; r++) {
    for (let st = 0; st < 2; st++) {
      const base = vi;
      for (let i = 0; i <= segs; i++) {
        const s = i / segs;
        for (let side = 0; side < 2; side++) {
          uvs[vi * 2 + 0] = s;
          uvs[vi * 2 + 1] = side;
          ribbonId[vi] = r;
          vi++;
        }
      }
      for (let i = 0; i < segs; i++) {
        const a = base + i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, c, b, b, c, d);
      }
    }
  }

  const geo = new BufferGeometry();
  const posAttr = new BufferAttribute(positions, 3);
  posAttr.setUsage(DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aRibbonId', new Float32BufferAttribute(ribbonId, 1));
  geo.setIndex(indices);

  return {
    geo,
    positions,
    posAttr,
    ribbonCount,
    segs,
    vertsPerStrip,
    vertsPerRibbon,
    pts: Array.from({ length: segs + 1 }, () => new Vector3())
  };
}

/** Write one ribbon's 3D centerline points (`rig.pts[0..segs]`) into its crossed-strip geometry. */
export function writeRibbonFromPoints(rig, ribbonIndex, halfWidth, alphaScale = 1.0) {
  const { segs, pts, positions, vertsPerRibbon, vertsPerStrip } = rig;
  const rBase = ribbonIndex * vertsPerRibbon;

  if (alphaScale <= 0.001) {
    const start = rBase * 3;
    const end = (rBase + vertsPerRibbon) * 3;
    positions.fill(0, start, end);
    return;
  }

  for (let i = 0; i <= segs; i++) {
    const s = i / segs;
    const P = pts[i];
    if (i === 0) _vA.subVectors(pts[1], pts[0]);
    else if (i === segs) _vA.subVectors(pts[segs], pts[segs - 1]);
    else _vA.subVectors(pts[i + 1], pts[i - 1]);
    if (_vA.lengthSq() < 1e-8) _vA.set(0, 1, 0);
    else _vA.normalize();

    _refVec.copy(_worldUp);
    if (Math.abs(_vA.dot(_refVec)) > 0.92) _refVec.set(1, 0, 0);
    _vB.crossVectors(_vA, _refVec).normalize();
    _vC.crossVectors(_vB, _vA).normalize();

    const taper = Math.sin(s * Math.PI);
    const hw = halfWidth * Math.pow(Math.max(0, taper), 0.55) * alphaScale;

    // Strip 0 along _vB
    const i0 = (rBase + i * 2) * 3;
    positions[i0 + 0] = P.x - _vB.x * hw;
    positions[i0 + 1] = P.y - _vB.y * hw;
    positions[i0 + 2] = P.z - _vB.z * hw;
    positions[i0 + 3] = P.x + _vB.x * hw;
    positions[i0 + 4] = P.y + _vB.y * hw;
    positions[i0 + 5] = P.z + _vB.z * hw;

    // Strip 1 along _vC (orthogonal crossed strip for 360° readability)
    const i1 = (rBase + vertsPerStrip + i * 2) * 3;
    positions[i1 + 0] = P.x - _vC.x * hw;
    positions[i1 + 1] = P.y - _vC.y * hw;
    positions[i1 + 2] = P.z - _vC.z * hw;
    positions[i1 + 3] = P.x + _vC.x * hw;
    positions[i1 + 4] = P.y + _vC.y * hw;
    positions[i1 + 5] = P.z + _vC.z * hw;
  }
}

/**
 * Shared instanced billboard geometry for deterministic zero-allocation GPU particles
 * (spray droplets, drifting sea mist, floating glowing aqua orbs).
 */
export function buildAnalyticBillboardGeometry(count) {
  const geo = new InstancedBufferGeometry();
  geo.instanceCount = count;

  const corners = new Float32Array([
    -0.5, -0.5, 0,
     0.5, -0.5, 0,
     0.5,  0.5, 0,
    -0.5,  0.5, 0
  ]);
  const uvs = new Float32Array([
    0, 0,
    1, 0,
    1, 1,
    0, 1
  ]);
  geo.setAttribute('position', new BufferAttribute(corners, 3));
  geo.setAttribute('uv', new BufferAttribute(uvs, 2));
  geo.setIndex([0, 1, 2, 0, 2, 3]);

  const start = new Float32Array(count * 3);
  const vel = new Float32Array(count * 3);
  const params = new Float32Array(count * 4); // (t0, life, size, seed)
  const extra = new Float32Array(count * 4);

  geo.setAttribute('aStart', new InstancedBufferAttribute(start, 3));
  geo.setAttribute('aVel', new InstancedBufferAttribute(vel, 3));
  geo.setAttribute('aParams', new InstancedBufferAttribute(params, 4));
  geo.setAttribute('aExtra', new InstancedBufferAttribute(extra, 4));

  return { geo, start, vel, params, extra };
}

/**
 * Procedural sculpted Ocean-Glass Sea-Dragon Head (normalized to neck joint radius = 1.0).
 *
 * Local axes (aligned to the spline tip's twist-free frame):
 *   +Z = forward along snout (z = -0.28 collar overlap .. +3.58 blunt-rounded snout tip, ~1.8x neck diameter)
 *   +Y = dorsal / top skull & brow ridges
 *   +X = lateral right cheek (-X = left cheek)
 *
 * Anatomical silhouette (pure sculpted water form — NO eyes, teeth, or cartoon face details):
 *   - Circular collar at z = 0 matching neck radius 1:1 with rear tuck-in overlap
 *   - Wide hydrodynamic skull & cheek flare, elongated tapered snout with slightly flattened bridge
 *   - Raised supraorbital brow ridges above sleek orbital hollows
 *   - Crisp recessed lateral mouth groove separating upper muzzle from slightly shorter lower jaw/chin
 */
export function buildDragonHeadGeometry(lenSegs = 46, radSegs = 40) {
  const vertCount = (lenSegs + 1) * (radSegs + 1);
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const dorsalArr = new Float32Array(vertCount);
  const featureArr = new Float32Array(vertCount * 2); // (mouthGroove, browAndRidge)
  const indices = [];

  const zStart = -0.14;
  const zEnd = 3.22;

  // Helper: evaluate sculpted sea-dragon head surface & anatomical features at (u in 0..1, theta in 0..2pi)
  function evalHeadVertex(u, theta, outP, outFeat) {
    const cx = Math.sin(theta); // ±1 lateral cheeks
    const cy = Math.cos(theta); // +1 dorsal crown, -1 ventral jaw/throat
    const absX = Math.abs(cx);

    const zBase = lerp(zStart, zEnd, u);
    // Ultra-smooth onset from circular neck sleeve (r=1.015 at u=0) into sculpted skull -> zero seam or bump!
    const skullMask = smoothstep(0.02, 0.34, u);
    const sleevePad = lerp(1.018, 1.0, smoothstep(0.0, 0.14, u));

    // 1. Sleek muscular sea-dragon cranium flowing smoothly into an elongated blunt-rounded snout
    const cheekFlare = Math.exp(-((u - 0.30) * (u - 0.30)) / (0.24 * 0.24)) * 0.16 * skullMask;
    const snoutWidthTaper = lerp(1.0, 0.56, Math.pow(smoothstep(0.14, 0.86, u), 1.12));
    let halfW = (snoutWidthTaper + cheekFlare) * sleevePad;

    // 2. Smooth aerodynamic crown sloping gracefully into a slightly flattened dragon snout bridge
    const crownDome = Math.exp(-((u - 0.28) * (u - 0.28)) / (0.22 * 0.22)) * 0.12 * skullMask;
    const dorsalSlope = lerp(1.0, 0.50, Math.pow(smoothstep(0.14, 0.88, u), 1.08));
    let hTop = (dorsalSlope + crownDome) * sleevePad;

    // Defined sleek lower jaw: sculpted jawline tapering smoothly into a strong rounded chin
    const jawAngle = Math.exp(-((u - 0.26) * (u - 0.26)) / (0.20 * 0.20)) * 0.06 * skullMask;
    const jawTaper = lerp(1.0, 0.44, Math.pow(smoothstep(0.12, 0.86, u), 0.98));
    let hBot = (jawTaper + jawAngle) * sleevePad;

    // Broad blunt-rounded dragon muzzle cap over u = 0.82..1.00
    let tipCap = 1.0;
    if (u > 0.82) {
      const ct = clamp((u - 0.82) / 0.18, 0, 1);
      tipCap = Math.pow(Math.max(0.0, 1.0 - ct * ct), 0.54);
      if (u >= 0.999) tipCap = 0.002;
    }

    const yCenter = Math.sin(smoothstep(0.06, 0.94, u) * Math.PI) * 0.06 - smoothstep(0.58, 1.0, u) * 0.05;

    let x = cx * halfW * tipCap;
    let y = (cy >= 0 ? cy * hTop : cy * hBot) * tipCap;

    // 3. Slightly flattened sleek dorsal snout bridge (reads crisply as a dragon head from profile & 3/4 orbit!)
    if (cy > 0.24) {
      const flatMask = smoothstep(0.28, 0.90, cy) * smoothstep(0.18, 0.48, u) * smoothstep(0.96, 0.80, u);
      y *= lerp(1.0, 0.86, flatMask);
    }

    // 4. Broad, fluidly sculpted supraorbital brow ridges (above where eyes sit) + gentle orbital cheek sweep
    const browLong = Math.exp(-((u - 0.38) * (u - 0.38)) / (0.19 * 0.19));
    const browAz = Math.exp(-((absX - 0.62) * (absX - 0.62)) / (0.26 * 0.26)) * smoothstep(0.18, 0.64, cy);
    const browRidge = browLong * browAz * skullMask;

    const orbitLong = Math.exp(-((u - 0.42) * (u - 0.42)) / (0.12 * 0.12));
    const orbitAz = smoothstep(0.62, 0.92, absX) * Math.exp(-((cy - 0.16) * (cy - 0.16)) / (0.20 * 0.20));
    const orbitHollow = orbitLong * orbitAz * skullMask;

    x += Math.sign(cx) * (browRidge * 0.16 - orbitHollow * 0.09) * tipCap;
    y += (browRidge * 0.18 - orbitHollow * 0.025) * tipCap;

    // Sleek median dorsal nasal bridge ridge
    const bridgeRidge = smoothstep(0.76, 0.98, cy) * smoothstep(0.30, 0.54, u) * smoothstep(0.92, 0.76, u);
    y += bridgeRidge * 0.055 * tipCap;

    // 5. Crisp continuous lateral mouth groove & defined lower jawline (sweeps gracefully from jaw corner to snout tip!)
    const mouthCy = lerp(-0.30, -0.05, smoothstep(0.20, 0.88, u))
      - Math.exp(-((u - 0.26) * (u - 0.26)) / (0.10 * 0.10)) * 0.06;
    const dMouth = cy - mouthCy;
    const mouthSpan = smoothstep(0.16, 0.28, u) * smoothstep(0.94, 0.80, u) * smoothstep(0.22, 0.68, absX);
    const mouthGroove = Math.exp(-(dMouth * dMouth) / (0.095 * 0.095)) * mouthSpan;

    // Clean upper lip overhang + lower jaw margin so the mouth slit catches ocean-glass Fresnel & shadow!
    const upperLip = Math.exp(-((dMouth - 0.13) * (dMouth - 0.13)) / (0.11 * 0.11)) * mouthSpan;
    const lowerLip = Math.exp(-((dMouth + 0.13) * (dMouth + 0.13)) / (0.11 * 0.11)) * mouthSpan;

    x *= 1.0 - 0.21 * mouthGroove + 0.075 * upperLip - 0.055 * lowerLip;
    y += (0.042 * upperLip - 0.032 * mouthGroove) * tipCap;

    // Gentle sleek dragon overbite (lower chin sweeps back cleanly under rounded upper muzzle)
    const zJawShift = smoothstep(-0.08, -0.78, cy) * smoothstep(0.50, 0.94, u) * -0.14;

    outP.set(x, y + yCenter, zBase + zJawShift);
    if (outFeat) {
      outFeat[0] = clamp(mouthGroove, 0, 1);
      outFeat[1] = clamp(browRidge * 1.05 + bridgeRidge * 0.50 + upperLip * 0.72 + lowerLip * 0.35, 0, 1);
    }
  }

  const pTmp = new Vector3();
  const featTmp = [0, 0];
  let vi = 0;
  for (let i = 0; i <= lenSegs; i++) {
    const u = i / lenSegs;
    for (let j = 0; j <= radSegs; j++) {
      const v = j / radSegs;
      const theta = v * Math.PI * 2;
      evalHeadVertex(u, theta, pTmp, featTmp);

      positions[vi * 3 + 0] = pTmp.x;
      positions[vi * 3 + 1] = pTmp.y;
      positions[vi * 3 + 2] = pTmp.z;
      // Continuous UV along spine: neck ends near 0.78, head flows smoothly 0.78 -> 1.0
      uvs[vi * 2 + 0] = lerp(0.76, 1.0, u);
      uvs[vi * 2 + 1] = v;
      dorsalArr[vi] = Math.cos(theta);
      featureArr[vi * 2 + 0] = featTmp[0];
      featureArr[vi * 2 + 1] = featTmp[1];
      vi++;
    }
  }

  // Outward-facing CCW triangles: (a, c, b) -> dU x dTheta = +OUTWARD
  const stride = radSegs + 1;
  for (let i = 0; i < lenSegs; i++) {
    for (let j = 0; j < radSegs; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = (i + 1) * stride + j;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  // Smooth outward vertex normals via finite differences on the lofted surface
  for (let i = 0; i <= lenSegs; i++) {
    const iPrev = Math.max(0, i - 1);
    const iNext = Math.min(lenSegs, i + 1);
    for (let j = 0; j <= radSegs; j++) {
      const jPrev = (j - 1 + radSegs) % radSegs;
      const jNext = (j + 1) % radSegs;

      const curIdx = (i * stride + j) * 3;
      const idxP = (iPrev * stride + j) * 3;
      const idxN = (iNext * stride + j) * 3;
      const idxL = (i * stride + jPrev) * 3;
      const idxR = (i * stride + jNext) * 3;

      _vA.set(positions[idxN] - positions[idxP], positions[idxN + 1] - positions[idxP + 1], positions[idxN + 2] - positions[idxP + 2]);
      _vB.set(positions[idxR] - positions[idxL], positions[idxR + 1] - positions[idxL + 1], positions[idxR + 2] - positions[idxL + 2]);

      if (i === lenSegs) {
        _vC.set(0, 0, 1);
      } else {
        _vC.crossVectors(_vA, _vB);
        if (_vC.lengthSq() < 1e-10) {
          const theta = (j / radSegs) * Math.PI * 2;
          _vC.set(Math.sin(theta), Math.cos(theta), 0.1).normalize();
        } else {
          _vC.normalize();
        }
      }
      normals[curIdx + 0] = _vC.x;
      normals[curIdx + 1] = _vC.y;
      normals[curIdx + 2] = _vC.z;
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aDorsal', new Float32BufferAttribute(dorsalArr, 1));
  geo.setAttribute('aHeadFeature', new Float32BufferAttribute(featureArr, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Swept-back water-dragon head crest (5 curved dorsal/crown fin blades flowing
 * from the brow/skull back along the neck) + 2 swept-back lateral jaw/cheek fins
 * with trailing whisker-like water tendrils.
 *
 * Built in the SAME normalized head-local frame (`R_joint = 1.0`, `+Z` snout,
 * `+Y` dorsal, `±X` cheeks) so attaching to `headGroup` keeps every blade locked
 * seamlessly to the skull across all poses and 360° orbit views.
 */
export function buildDragonHeadFinsGeometry() {
  const finSpecs = [
    // 0: Hero central dorsal crown fin sweeping high & back from mid-skull along neck
    {
      rootStart: [0.0, 0.90, 1.38],
      rootEnd:   [0.0, 0.90, -0.35],
      tipCtrl:   [0.0, 2.22, -1.25],
      tipEnd:    [0.0, 1.92, -2.95],
      cupAxis:   [1.0, 0.0, 0.0],
      cupAmp:    0.16,
      lenSegs: 16, widthSegs: 6, seed: 0.11, isWhisker: 0.0, swayAmp: 0.14
    },
    // 1 & 2: Twin swept-back upper crown horn-fins emerging from rear brow ridges
    {
      rootStart: [ 0.58, 0.86, 1.35],
      rootEnd:   [ 0.52, 0.80, 0.05],
      tipCtrl:   [ 1.28, 2.02, -0.82],
      tipEnd:    [ 1.56, 1.78, -2.55],
      cupAxis:   [ 0.45, 0.88, 0.0],
      cupAmp:    0.18,
      lenSegs: 16, widthSegs: 6, seed: 0.37, isWhisker: 0.0, swayAmp: 0.17
    },
    {
      rootStart: [-0.58, 0.86, 1.35],
      rootEnd:   [-0.52, 0.80, 0.05],
      tipCtrl:   [-1.28, 2.02, -0.82],
      tipEnd:    [-1.56, 1.78, -2.55],
      cupAxis:   [-0.45, 0.88, 0.0],
      cupAmp:    0.18,
      lenSegs: 16, widthSegs: 6, seed: 0.63, isWhisker: 0.0, swayAmp: 0.17
    },
    // 3 & 4: Twin rear occiput crest blades flowing seamlessly down the upper neck into the dorsal mane
    {
      rootStart: [ 0.30, 0.90, 0.52],
      rootEnd:   [ 0.24, 0.90, -0.85],
      tipCtrl:   [ 0.62, 1.82, -1.78],
      tipEnd:    [ 0.52, 1.44, -3.45],
      cupAxis:   [ 0.82, 0.56, 0.0],
      cupAmp:    0.16,
      lenSegs: 14, widthSegs: 5, seed: 0.84, isWhisker: 0.0, swayAmp: 0.15
    },
    {
      rootStart: [-0.30, 0.90, 0.52],
      rootEnd:   [-0.24, 0.90, -0.85],
      tipCtrl:   [-0.62, 1.82, -1.78],
      tipEnd:    [-0.52, 1.44, -3.45],
      cupAxis:   [-0.82, 0.56, 0.0],
      cupAmp:    0.16,
      lenSegs: 14, widthSegs: 5, seed: 0.21, isWhisker: 0.0, swayAmp: 0.15
    },
    // 5 & 6: Twin swept-back lateral jaw/cheek water fins sweeping gracefully DOWN-BACK beneath the jaw
    {
      rootStart: [ 0.92, -0.34, 1.08],
      rootEnd:   [ 0.86, -0.66, 0.08],
      tipCtrl:   [ 1.38, -1.24, -0.58],
      tipEnd:    [ 1.54, -1.86, -1.72],
      cupAxis:   [ 0.28, 0.95, 0.0],
      cupAmp:    0.16,
      lenSegs: 16, widthSegs: 6, seed: 0.49, isWhisker: 1.0, swayAmp: 0.22
    },
    {
      rootStart: [-0.92, -0.34, 1.08],
      rootEnd:   [-0.86, -0.66, 0.08],
      tipCtrl:   [-1.38, -1.24, -0.58],
      tipEnd:    [-1.54, -1.86, -1.72],
      cupAxis:   [-0.28, 0.95, 0.0],
      cupAmp:    0.16,
      lenSegs: 16, widthSegs: 6, seed: 0.77, isWhisker: 1.0, swayAmp: 0.22
    }
  ];

  const posArr = [];
  const normArr = [];
  const uvArr = [];
  const metaArr = []; // (seed, isWhisker, swayAmp)
  const indices = [];

  const p0 = new Vector3();
  const p1 = new Vector3();
  const p2 = new Vector3();
  const pRoot = new Vector3();
  const pLead = new Vector3();
  const pTrail = new Vector3();
  const pOut = new Vector3();
  const cupDir = new Vector3();

  for (let fi = 0; fi < finSpecs.length; fi++) {
    const sp = finSpecs[fi];
    const baseVert = posArr.length / 3;
    const L = sp.lenSegs;
    const W = sp.widthSegs;

    p0.set(sp.rootStart[0], sp.rootStart[1], sp.rootStart[2]);
    p1.set(sp.tipCtrl[0], sp.tipCtrl[1], sp.tipCtrl[2]);
    p2.set(sp.tipEnd[0], sp.tipEnd[1], sp.tipEnd[2]);
    pRoot.set(sp.rootEnd[0], sp.rootEnd[1], sp.rootEnd[2]);
    cupDir.set(sp.cupAxis[0], sp.cupAxis[1], sp.cupAxis[2]).normalize();

    // Generate curved swept crescent blade grid (v: 0=attached skull root -> 1=swept tip, u: 0=leading edge -> 1=trailing edge)
    const gridPts = [];
    for (let iv = 0; iv <= L; iv++) {
      const v = iv / L;
      const omt = 1.0 - v;
      // Leading edge quadratic Bezier curve from skull front root -> arched mid -> sharp swept tip
      pLead.set(
        omt * omt * p0.x + 2 * omt * v * p1.x + v * v * p2.x,
        omt * omt * p0.y + 2 * omt * v * p1.y + v * v * p2.y,
        omt * omt * p0.z + 2 * omt * v * p1.z + v * v * p2.z
      );
      // Trailing edge curves from rear skull root seamlessly toward the swept tip (crescent taper!)
      const trailMidX = lerp(pRoot.x, p1.x, 0.52);
      const trailMidY = lerp(pRoot.y, p1.y, 0.42);
      const trailMidZ = lerp(pRoot.z, p1.z, 0.56);
      pTrail.set(
        omt * omt * pRoot.x + 2 * omt * v * trailMidX + v * v * p2.x,
        omt * omt * pRoot.y + 2 * omt * v * trailMidY + v * v * p2.y,
        omt * omt * pRoot.z + 2 * omt * v * trailMidZ + v * v * p2.z
      );

      for (let iu = 0; iu <= W; iu++) {
        const u = iu / W;
        pOut.lerpVectors(pLead, pTrail, u);
        // Subtle curved cross-section cupping gives true 3D thickness from EVERY orbit angle!
        const cup = Math.sin(u * Math.PI) * Math.sin(v * Math.PI) * sp.cupAmp;
        pOut.addScaledVector(cupDir, cup);

        gridPts.push(pOut.x, pOut.y, pOut.z);
        posArr.push(pOut.x, pOut.y, pOut.z);
        uvArr.push(u, v);
        metaArr.push(sp.seed, sp.isWhisker, sp.swayAmp);
      }
    }

    // Analytic smooth normals across the curved blade surface
    const stride = W + 1;
    for (let iv = 0; iv <= L; iv++) {
      const iv0 = Math.max(0, iv - 1);
      const iv1 = Math.min(L, iv + 1);
      for (let iu = 0; iu <= W; iu++) {
        const iu0 = Math.max(0, iu - 1);
        const iu1 = Math.min(W, iu + 1);
        const a0 = (iv0 * stride + iu) * 3;
        const a1 = (iv1 * stride + iu) * 3;
        const b0 = (iv * stride + iu0) * 3;
        const b1 = (iv * stride + iu1) * 3;
        _vA.set(gridPts[a1] - gridPts[a0], gridPts[a1 + 1] - gridPts[a0 + 1], gridPts[a1 + 2] - gridPts[a0 + 2]);
        _vB.set(gridPts[b1] - gridPts[b0], gridPts[b1 + 1] - gridPts[b0 + 1], gridPts[b1 + 2] - gridPts[b0 + 2]);
        _vC.crossVectors(_vA, _vB);
        if (_vC.lengthSq() < 1e-10) _vC.copy(cupDir);
        else _vC.normalize();
        normArr.push(_vC.x, _vC.y, _vC.z);
      }
    }

    for (let iv = 0; iv < L; iv++) {
      for (let iu = 0; iu < W; iu++) {
        const a = baseVert + iv * stride + iu;
        const b = a + 1;
        const c = baseVert + (iv + 1) * stride + iu;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(posArr, 3));
  geo.setAttribute('normal', new Float32BufferAttribute(normArr, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvArr, 2));
  geo.setAttribute('aFinMeta', new Float32BufferAttribute(metaArr, 3));
  geo.setIndex(indices);
  return geo;
}
