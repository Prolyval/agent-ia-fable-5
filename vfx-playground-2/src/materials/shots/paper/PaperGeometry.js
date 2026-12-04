import {
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  PlaneGeometry,
  Vector3
} from 'three';
import { clamp, lerp } from '../../../utils/math.js';

const _vA = new Vector3();
const _vB = new Vector3();
const _vC = new Vector3();
const _nTmp = new Vector3();

/** Helper to push a crisp flat-shaded triangle into plain arrays with extra vertex attrs. */
function pushTri(pos, norm, attr, a, b, c, aa, ab, ac) {
  _vA.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  _vB.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
  _nTmp.crossVectors(_vA, _vB);
  const len = _nTmp.length();
  if (len > 1e-6) _nTmp.divideScalar(len);
  else _nTmp.set(0, 1, 0);

  pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  norm.push(
    _nTmp.x, _nTmp.y, _nTmp.z,
    _nTmp.x, _nTmp.y, _nTmp.z,
    _nTmp.x, _nTmp.y, _nTmp.z
  );
  if (attr) {
    attr.push(
      aa[0], aa[1], aa[2],
      ab[0], ab[1], ab[2],
      ac[0], ac[1], ac[2]
    );
  }
}

/** Helper to push a flat-shaded quad (2 triangles) into plain arrays. */
function pushQuad(pos, norm, attr, a, b, c, d, aa, ab, ac, ad) {
  pushTri(pos, norm, attr, a, b, c, aa, ab, ac);
  pushTri(pos, norm, attr, a, c, d, aa, ac, ad);
}

/** Flat floor quad lying on Y = 0, facing +Y. */
export function buildFloorQuad(size = 16.5) {
  return new PlaneGeometry(size, size).rotateX(-Math.PI * 0.5);
}

/**
 * Low-poly 3D Origami Crane (`tsuru`) geometry with unfolded flat-talisman morph
 * target (`aFlatPos`) and wing-hinge articulation weights (`aWingData`).
 *
 * Non-indexed triangles so every origami fold facet stays razor crisp.
 * Local space: +Z = beak forward, +Y = up, ±X = left/right wings (wingspan ~1.36).
 */
export function buildOrigamiCraneGeometry() {
  const pos = [];
  const flat = [];
  const norm = [];
  const wing = []; // (sideSign -1/0/+1, flapWeight 0..1, creaseEdge 0..1)

  const addFoldTri = (pA, pB, pC, fA, fB, fC, wA, wB, wC) => {
    _vA.set(pB[0] - pA[0], pB[1] - pA[1], pB[2] - pA[2]);
    _vB.set(pC[0] - pA[0], pC[1] - pA[1], pC[2] - pA[2]);
    _nTmp.crossVectors(_vA, _vB);
    const len = _nTmp.length();
    if (len > 1e-6) _nTmp.divideScalar(len);
    else _nTmp.set(0, 1, 0);

    pos.push(pA[0], pA[1], pA[2], pB[0], pB[1], pB[2], pC[0], pC[1], pC[2]);
    flat.push(fA[0], fA[1], fA[2], fB[0], fB[1], fB[2], fC[0], fC[1], fC[2]);
    norm.push(
      _nTmp.x, _nTmp.y, _nTmp.z,
      _nTmp.x, _nTmp.y, _nTmp.z,
      _nTmp.x, _nTmp.y, _nTmp.z
    );
    wing.push(
      wA[0], wA[1], wA[2],
      wB[0], wB[1], wB[2],
      wC[0], wC[1], wC[2]
    );
  };

  // Key folded crane vertices
  const topPeak = [0.0, 0.16, 0.02];
  const botKeel = [0.0, -0.10, 0.01];
  const chest = [0.0, 0.01, 0.25];
  const rump = [0.0, 0.02, -0.24];
  const shL = [-0.11, 0.05, 0.08];
  const shR = [0.11, 0.05, 0.08];
  const hipL = [-0.09, 0.04, -0.11];
  const hipR = [0.09, 0.04, -0.11];

  // Unfolded flat diamond paper sheet counterparts (in XZ plane)
  const fTop = [0.0, 0.005, 0.0];
  const fBot = [0.0, -0.005, 0.0];
  const fChest = [0.0, 0.0, 0.20];
  const fRump = [0.0, 0.0, -0.20];
  const fShL = [-0.15, 0.0, 0.08];
  const fShR = [0.15, 0.0, 0.08];
  const fHipL = [-0.14, 0.0, -0.10];
  const fHipR = [0.14, 0.0, -0.10];

  const b0 = [0, 0, 0.15];
  const bCrease = [0, 0, 0.9];

  // Central folded diamond pyramid torso (top + underside)
  addFoldTri(topPeak, shL, chest, fTop, fShL, fChest, bCrease, b0, b0);
  addFoldTri(topPeak, chest, shR, fTop, fChest, fShR, bCrease, b0, b0);
  addFoldTri(topPeak, hipL, shL, fTop, fHipL, fShL, bCrease, b0, b0);
  addFoldTri(topPeak, shR, hipR, fTop, fShR, fHipR, bCrease, b0, b0);
  addFoldTri(topPeak, rump, hipL, fTop, fRump, fHipL, bCrease, b0, b0);
  addFoldTri(topPeak, hipR, rump, fTop, fHipR, fRump, bCrease, b0, b0);

  // Underside keel facets
  addFoldTri(botKeel, chest, shL, fBot, fChest, fShL, bCrease, b0, b0);
  addFoldTri(botKeel, shR, chest, fBot, fShR, fChest, bCrease, b0, b0);
  addFoldTri(botKeel, shL, hipL, fBot, fShL, fHipL, bCrease, b0, b0);
  addFoldTri(botKeel, hipR, shR, fBot, fHipR, fShR, bCrease, b0, b0);
  addFoldTri(botKeel, hipL, rump, fBot, fHipL, fRump, bCrease, b0, b0);
  addFoldTri(botKeel, rump, hipR, fBot, fRump, fHipR, bCrease, b0, b0);

  // Swept folded neck + origami head/beak (+Z)
  const neckMidL = [-0.045, 0.22, 0.42];
  const neckMidR = [0.045, 0.22, 0.42];
  const neckTop = [0.0, 0.43, 0.56];
  const neckThroat = [0.0, 0.34, 0.53];
  const beakTip = [0.0, 0.34, 0.74];

  const fNeckL = [-0.08, 0.0, 0.30];
  const fNeckR = [0.08, 0.0, 0.30];
  const fNeckTop = [0.0, 0.0, 0.42];
  const fNeckThr = [0.0, 0.0, 0.38];
  const fBeak = [0.0, 0.0, 0.46];

  const wNeck = [0, 0, 0.45];
  const wTip = [0, 0, 1.0];

  addFoldTri(chest, shL, neckMidL, fChest, fShL, fNeckL, b0, b0, wNeck);
  addFoldTri(chest, neckMidR, shR, fChest, fNeckR, fShR, b0, wNeck, b0);
  addFoldTri(chest, neckMidL, neckTop, fChest, fNeckL, fNeckTop, b0, wNeck, wTip);
  addFoldTri(chest, neckTop, neckMidR, fChest, fNeckTop, fNeckR, b0, wTip, wNeck);
  addFoldTri(botKeel, neckMidL, chest, fBot, fNeckL, fChest, b0, wNeck, b0);
  addFoldTri(botKeel, chest, neckMidR, fBot, fChest, fNeckR, b0, b0, wNeck);
  // Head & pointed beak
  addFoldTri(neckTop, neckMidL, beakTip, fNeckTop, fNeckL, fBeak, wTip, wNeck, wTip);
  addFoldTri(neckTop, beakTip, neckMidR, fNeckTop, fBeak, fNeckR, wTip, wTip, wNeck);
  addFoldTri(neckMidL, neckThroat, beakTip, fNeckL, fNeckThr, fBeak, wNeck, wNeck, wTip);
  addFoldTri(neckThroat, neckMidR, beakTip, fNeckThr, fNeckR, fBeak, wNeck, wNeck, wTip);

  // Pointed swept-up origami tail (-Z)
  const tailMidL = [-0.042, 0.19, -0.43];
  const tailMidR = [0.042, 0.19, -0.43];
  const tailTip = [0.0, 0.42, -0.64];
  const fTailL = [-0.08, 0.0, -0.32];
  const fTailR = [0.08, 0.0, -0.32];
  const fTailTip = [0.0, 0.0, -0.46];

  addFoldTri(rump, hipL, tailMidL, fRump, fHipL, fTailL, b0, b0, wNeck);
  addFoldTri(rump, tailMidR, hipR, fRump, fTailR, fHipR, b0, wNeck, b0);
  addFoldTri(rump, tailMidL, tailTip, fRump, fTailL, fTailTip, b0, wNeck, wTip);
  addFoldTri(rump, tailTip, tailMidR, fRump, fTailTip, fTailR, b0, wTip, wNeck);
  addFoldTri(botKeel, rump, tailMidL, fBot, fRump, fTailL, b0, b0, wNeck);
  addFoldTri(botKeel, tailMidR, rump, fBot, fTailR, fRump, b0, wNeck, b0);

  // Broad sweeping articulated origami wings (left -X and right +X)
  // Two-panel creased wing per side for crisp geometric highlight catch!
  for (const s of [-1, 1]) {
    const sh = s < 0 ? shL : shR;
    const hip = s < 0 ? hipL : hipR;
    const fSh = s < 0 ? fShL : fShR;
    const fHip = s < 0 ? fHipL : fHipR;

    const wLead = [s * 0.42, 0.18, 0.18];
    const wMid = [s * 0.40, 0.22, -0.04];
    const wTrail = [s * 0.34, 0.14, -0.22];
    const wTipPt = [s * 0.72, 0.36, -0.10];

    const fwLead = [s * 0.36, 0.0, 0.18];
    const fwMid = [s * 0.36, 0.0, 0.0];
    const fwTrail = [s * 0.34, 0.0, -0.18];
    const fwTip = [s * 0.46, 0.0, 0.0];

    const aRoot = [s, 0.0, 0.25];
    const aMid = [s, 0.56, 0.65];
    const aEdge = [s, 0.52, 0.90];
    const aOuter = [s, 1.0, 1.0];

    if (s < 0) {
      addFoldTri(sh, wLead, wMid, fSh, fwLead, fwMid, aRoot, aEdge, aMid);
      addFoldTri(sh, wMid, hip, fSh, fwMid, fHip, aRoot, aMid, aRoot);
      addFoldTri(hip, wMid, wTrail, fHip, fwMid, fwTrail, aRoot, aMid, aEdge);
      addFoldTri(wLead, wTipPt, wMid, fwLead, fwTip, fwMid, aEdge, aOuter, aMid);
      addFoldTri(wMid, wTipPt, wTrail, fwMid, fwTip, fwTrail, aMid, aOuter, aEdge);
    } else {
      addFoldTri(sh, wMid, wLead, fSh, fwMid, fwLead, aRoot, aMid, aEdge);
      addFoldTri(sh, hip, wMid, fSh, fHip, fwMid, aRoot, aRoot, aMid);
      addFoldTri(hip, wTrail, wMid, fHip, fwTrail, fwMid, aRoot, aEdge, aMid);
      addFoldTri(wLead, wMid, wTipPt, fwLead, fwMid, fwTip, aEdge, aMid, aOuter);
      addFoldTri(wMid, wTrail, wTipPt, fwMid, fwTrail, fwTip, aMid, aEdge, aOuter);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('aFlatPos', new Float32BufferAttribute(flat, 3));
  geo.setAttribute('normal', new Float32BufferAttribute(norm, 3));
  geo.setAttribute('aWingData', new Float32BufferAttribute(wing, 3));
  return geo;
}

/**
 * Faceted overlapping origami dragon body scale-ring + jagged sawtooth dorsal fin.
 * Local space: +Z = forward toward dragon head, +Y = dorsal outward, ±X = lateral.
 * Non-indexed triangles for razor-sharp paper crease normals.
 *
 * `aPaperPart`: (edgeFlameWeight 0..1, creaseHighlight 0..1, dorsalMask 0..1)
 */
export function buildDragonSegmentGeometry() {
  const pos = [];
  const norm = [];
  const part = [];

  // Hexagonal-octagonal origami body prism that tapers slightly toward +Z
  // and flares slightly toward -Z so adjacent segments overlap like folded armor scales!
  const ringF = [
    [0.0, 0.34, 0.34],    // 0 top ridge
    [0.25, 0.22, 0.30],   // 1 upper-right
    [0.32, -0.02, 0.28],  // 2 mid-right
    [0.20, -0.26, 0.28],  // 3 lower-right
    [0.0, -0.33, 0.30],   // 4 belly keel
    [-0.20, -0.26, 0.28], // 5 lower-left
    [-0.32, -0.02, 0.28], // 6 mid-left
    [-0.25, 0.22, 0.30]   // 7 upper-left
  ];

  // Flared overlapping rear lip (-Z)
  const ringB = [
    [0.0, 0.42, -0.36],
    [0.31, 0.27, -0.34],
    [0.39, -0.02, -0.30],
    [0.24, -0.30, -0.30],
    [0.0, -0.37, -0.32],
    [-0.24, -0.30, -0.30],
    [-0.39, -0.02, -0.30],
    [-0.31, 0.27, -0.34]
  ];

  const ringAttrF = [
    [0.75, 1.0, 0.7],
    [0.35, 0.7, 0.4],
    [0.25, 0.85, 0.2],
    [0.15, 0.6, 0.0],
    [0.18, 0.8, 0.0],
    [0.15, 0.6, 0.0],
    [0.25, 0.85, 0.2],
    [0.35, 0.7, 0.4]
  ];

  const ringAttrB = [
    [0.95, 1.0, 0.85],
    [0.65, 0.85, 0.5],
    [0.55, 0.95, 0.3],
    [0.35, 0.7, 0.1],
    [0.30, 0.85, 0.05],
    [0.35, 0.7, 0.1],
    [0.55, 0.95, 0.3],
    [0.65, 0.85, 0.5]
  ];

  for (let i = 0; i < 8; i++) {
    const ni = (i + 1) % 8;
    pushQuad(
      pos, norm, part,
      ringF[i], ringB[i], ringB[ni], ringF[ni],
      ringAttrF[i], ringAttrB[i], ringAttrB[ni], ringAttrF[ni]
    );
  }

  // Front & rear bevel caps (prevents hollow gaps if viewed straight along coil)
  const frontCenter = [0, 0, 0.42];
  const backCenter = [0, 0, -0.22];
  const cAttr = [0.1, 0.2, 0.0];
  for (let i = 0; i < 8; i++) {
    const ni = (i + 1) % 8;
    pushTri(pos, norm, part, frontCenter, ringF[ni], ringF[i], cAttr, ringAttrF[ni], ringAttrF[i]);
    pushTri(pos, norm, part, backCenter, ringB[i], ringB[ni], cAttr, ringAttrB[i], ringAttrB[ni]);
  }

  // Dramatic iconic sawtooth origami dorsal spine fin pointing upward & backward!
  // Matches the crisp white origami dorsal teeth along the entire dragon crest
  const finBaseF = [0.0, 0.33, 0.32];
  const finBaseBL = [-0.11, 0.37, -0.34];
  const finBaseBR = [0.11, 0.37, -0.34];
  const finMidRidge = [0.0, 0.66, -0.06];
  const finTip = [0.0, 0.84, -0.58];

  const aFinRoot = [0.70, 0.8, 0.8];
  const aFinMid = [0.92, 1.0, 0.95];
  const aFinTip = [1.0, 1.0, 1.0];

  pushTri(pos, norm, part, finBaseF, finMidRidge, finBaseBL, aFinRoot, aFinMid, aFinRoot);
  pushTri(pos, norm, part, finBaseF, finBaseBR, finMidRidge, aFinRoot, aFinRoot, aFinMid);
  pushTri(pos, norm, part, finMidRidge, finTip, finBaseBL, aFinMid, aFinTip, aFinRoot);
  pushTri(pos, norm, part, finMidRidge, finBaseBR, finTip, aFinMid, aFinRoot, aFinTip);
  pushTri(pos, norm, part, finBaseBL, finTip, finBaseBR, aFinRoot, aFinTip, aFinRoot);

  // Subtle paired side scale-flaps sticking slightly out-back for extra origami silhouette crispness
  for (const s of [-1, 1]) {
    const sF = [s * 0.31, 0.06, 0.16];
    const sB = [s * 0.36, 0.04, -0.26];
    const sTip = [s * 0.50, 0.16, -0.44];
    const sLow = [s * 0.30, -0.14, -0.22];
    const aSR = [0.45, 0.75, 0.4];
    const aST = [0.85, 1.0, 0.75];
    if (s > 0) {
      pushTri(pos, norm, part, sF, sB, sTip, aSR, aSR, aST);
      pushTri(pos, norm, part, sF, sTip, sLow, aSR, aST, aSR);
      pushTri(pos, norm, part, sB, sLow, sTip, aSR, aSR, aST);
    } else {
      pushTri(pos, norm, part, sF, sTip, sB, aSR, aST, aSR);
      pushTri(pos, norm, part, sF, sLow, sTip, aSR, aSR, aST);
      pushTri(pos, norm, part, sB, sTip, sLow, aSR, aST, aSR);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new Float32BufferAttribute(norm, 3));
  geo.setAttribute('aPaperPart', new Float32BufferAttribute(part, 3));
  return geo;
}

/**
 * Sculpted faceted Origami Dragon Head (Eastern Lung Dragon in crisp folded paper).
 * Local space: +Z = snout forward, +Y = top of skull/horns, ±X = lateral.
 * Non-indexed triangles so every origami fold reads razor-sharp from 360°.
 */
export function buildDragonHeadGeometry() {
  const pos = [];
  const norm = [];
  const part = [];

  const aCore = [0.35, 0.75, 0.45];
  const aEdge = [0.75, 0.95, 0.80];
  const aTip = [1.0, 1.0, 1.0];
  const aJaw = [0.55, 0.85, 0.50];

  // ---- Upper Cranium & Angular Snout ----
  const skullBack = [0.0, 0.48, -0.52];
  const crown = [0.0, 0.52, 0.06];
  const bridge = [0.0, 0.32, 0.76];
  const noseTip = [0.0, 0.24, 1.38];
  const noseHook = [0.0, 0.40, 1.30];
  const palateBack = [0.0, -0.02, -0.30];
  const palateMid = [0.0, -0.04, 0.60];
  const upperLipTip = [0.0, 0.02, 1.28];

  for (const s of [-1, 1]) {
    const brow = [s * 0.34, 0.42, 0.14];
    const temple = [s * 0.44, 0.24, -0.34];
    const cheek = [s * 0.40, 0.02, 0.06];
    const snoutMid = [s * 0.24, 0.18, 0.76];
    const snoutLip = [s * 0.18, -0.02, 0.86];
    const nostril = [s * 0.12, 0.18, 1.22];

    const tri = (p1, p2, p3, a1, a2, a3) => {
      if (s > 0) pushTri(pos, norm, part, p1, p2, p3, a1, a2, a3);
      else pushTri(pos, norm, part, p1, p3, p2, a1, a3, a2);
    };

    // Skull & upper snout origami planes
    tri(skullBack, temple, crown, aEdge, aCore, aEdge);
    tri(crown, temple, brow, aEdge, aCore, aTip);
    tri(crown, brow, bridge, aEdge, aTip, aEdge);
    tri(bridge, brow, snoutMid, aEdge, aTip, aCore);
    tri(bridge, snoutMid, noseHook, aEdge, aCore, aTip);
    tri(noseHook, snoutMid, nostril, aTip, aCore, aEdge);
    tri(noseHook, nostril, noseTip, aTip, aEdge, aTip);

    // Side cheeks & upper lip ridge
    tri(temple, cheek, brow, aCore, aCore, aTip);
    tri(brow, cheek, snoutMid, aTip, aCore, aCore);
    tri(cheek, snoutLip, snoutMid, aCore, aJaw, aCore);
    tri(snoutMid, snoutLip, nostril, aCore, aJaw, aEdge);
    tri(nostril, snoutLip, upperLipTip, aEdge, aJaw, aTip);
    tri(nostril, upperLipTip, noseTip, aEdge, aTip, aTip);

    // Upper palate underside
    tri(temple, palateBack, cheek, aCore, aCore, aCore);
    tri(cheek, palateBack, palateMid, aCore, aCore, aCore);
    tri(cheek, palateMid, snoutLip, aCore, aCore, aJaw);
    tri(snoutLip, palateMid, upperLipTip, aJaw, aCore, aTip);

    // ---- Open Lower Origami Jaw (fierce open mouth silhouette) ----
    const jawHinge = [s * 0.28, -0.08, -0.22];
    const jawMid = [s * 0.20, -0.30, 0.44];
    const jawChin = [0.0, -0.44, 0.98];
    const jawTip = [0.0, -0.32, 1.12];
    const jawThroat = [0.0, -0.30, -0.28];

    tri(jawHinge, jawMid, jawTip, aJaw, aJaw, aTip);
    tri(jawHinge, jawThroat, jawMid, aJaw, aCore, aJaw);
    tri(jawMid, jawThroat, jawChin, aJaw, aCore, aEdge);
    tri(jawMid, jawChin, jawTip, aJaw, aEdge, aTip);

    // ---- Twin Long Swept-Back Origami Antlers / Horns ----
    const hBaseA = [s * 0.20, 0.46, -0.02];
    const hBaseB = [s * 0.34, 0.36, -0.14];
    const hBaseC = [s * 0.18, 0.38, -0.30];
    const hMidA = [s * 0.36, 0.80, -0.68];
    const hMidB = [s * 0.48, 0.68, -0.76];
    const hMidC = [s * 0.30, 0.66, -0.82];
    const hTip = [s * 0.56, 1.16, -1.52];

    tri(hBaseA, hBaseB, hMidB, aEdge, aEdge, aTip);
    tri(hBaseA, hMidB, hMidA, aEdge, aTip, aTip);
    tri(hBaseB, hBaseC, hMidC, aEdge, aEdge, aEdge);
    tri(hBaseB, hMidC, hMidB, aEdge, aEdge, aTip);
    tri(hBaseC, hBaseA, hMidA, aEdge, aEdge, aTip);
    tri(hBaseC, hMidA, hMidC, aEdge, aTip, aEdge);
    // Horn tapered tip
    tri(hMidA, hMidB, hTip, aTip, aTip, aTip);
    tri(hMidB, hMidC, hTip, aTip, aEdge, aTip);
    tri(hMidC, hMidA, hTip, aEdge, aTip, aTip);

    // Secondary forked antler tine
    const tineTip = [s * 0.62, 1.04, -0.88];
    tri(hMidA, hMidB, tineTip, aTip, aTip, aTip);
    tri(hMidB, hBaseB, tineTip, aTip, aEdge, aTip);
    tri(hBaseB, hMidA, tineTip, aEdge, aTip, aTip);

    // ---- Swept-Back Cheek Mane Fins & Origami Whisker Blades ----
    const fin1Root = [s * 0.40, 0.22, -0.18];
    const fin1Mid = [s * 0.64, 0.28, -0.62];
    const fin1Tip = [s * 0.82, 0.42, -1.28];
    const fin1Low = [s * 0.42, 0.04, -0.48];
    tri(fin1Root, fin1Low, fin1Mid, aEdge, aCore, aTip);
    tri(fin1Mid, fin1Low, fin1Tip, aTip, aCore, aTip);
    tri(fin1Root, fin1Mid, fin1Tip, aEdge, aTip, aTip);

    // Lower cheek / jaw flare fin
    const fin2Root = [s * 0.34, -0.02, -0.06];
    const fin2Low = [s * 0.46, -0.22, -0.44];
    const fin2Tip = [s * 0.72, -0.14, -1.04];
    tri(fin2Root, fin2Low, fin2Tip, aEdge, aEdge, aTip);
    tri(fin2Root, fin2Tip, fin1Low, aEdge, aTip, aCore);

    // Long flowing origami snout whisker ribbon
    const wRoot = [s * 0.18, 0.06, 0.96];
    const wMid = [s * 0.56, -0.08, 0.42];
    const wTip = [s * 0.86, 0.14, -0.46];
    const wRoot2 = [s * 0.22, 0.14, 0.86];
    tri(wRoot, wMid, wRoot2, aEdge, aTip, aEdge);
    tri(wRoot2, wMid, wTip, aEdge, aTip, aTip);
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new Float32BufferAttribute(norm, 3));
  geo.setAttribute('aPaperPart', new Float32BufferAttribute(part, 3));
  return geo;
}

/**
 * Folded origami dragon fore-claw / fin (visible sweeping outward near the dragon's
 */
export function buildDragonClawGeometry() {
  const pos = [];
  const norm = [];
  const part = [];
  const aRoot = [0.35, 0.7, 0.3];
  const aMid = [0.7, 0.9, 0.7];
  const aTip = [1.0, 1.0, 1.0];

  // Upper folded arm blade -> lower elbow -> 3 sharp origami claw talons
  const shA = [0.0, 0.12, 0.14];
  const shB = [0.0, -0.10, -0.12];
  const elbA = [0.42, -0.32, 0.18];
  const elbB = [0.32, -0.42, -0.08];
  const wrist = [0.28, -0.78, 0.42];
  const wristB = [0.16, -0.80, 0.24];

  pushQuad(pos, norm, part, shA, elbA, elbB, shB, aRoot, aMid, aMid, aRoot);
  pushQuad(pos, norm, part, elbA, wrist, wristB, elbB, aMid, aMid, aMid, aMid);

  const talons = [
    [0.44, -1.04, 0.76],
    [0.24, -1.12, 0.82],
    [0.06, -1.02, 0.68]
  ];
  for (let i = 0; i < talons.length; i++) {
    const t = talons[i];
    pushTri(pos, norm, part, wrist, t, wristB, aMid, aTip, aMid);
    pushTri(pos, norm, part, wristB, t, elbB, aMid, aTip, aMid);
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new Float32BufferAttribute(norm, 3));
  geo.setAttribute('aPaperPart', new Float32BufferAttribute(part, 3));
  return geo;
}

/**
 * Dynamic dual-crossed spline-following flame ribbon rig (zero per-frame heap allocations).
 * Two intersecting ribbon blades tilted ±34° off dorsal so sapphire spirit flame
 * reads volumetrically from every 360° camera angle.
 */
export function createFlameRibbonRig(lengthSegs = 56) {
  const blades = 2;
  const vertsPerBlade = (lengthSegs + 1) * 2;
  const vertCount = vertsPerBlade * blades;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const bladeSeeds = new Float32Array(vertCount);
  const indices = [];

  for (let b = 0; b < blades; b++) {
    const baseV = b * vertsPerBlade;
    for (let i = 0; i <= lengthSegs; i++) {
      const s = i / lengthSegs;
      const vi = baseV + i * 2;
      uvs[(vi + 0) * 2 + 0] = s;
      uvs[(vi + 0) * 2 + 1] = 0.0;
      uvs[(vi + 1) * 2 + 0] = s;
      uvs[(vi + 1) * 2 + 1] = 1.0;
      bladeSeeds[vi + 0] = b * 0.5;
      bladeSeeds[vi + 1] = b * 0.5;
    }
    for (let i = 0; i < lengthSegs; i++) {
      const a = baseV + i * 2;
      const c = a + 1;
      const bV = a + 2;
      const d = a + 3;
      indices.push(a, bV, c, bV, d, c);
    }
  }

  const geo = new BufferGeometry();
  const posAttr = new BufferAttribute(positions, 3);
  posAttr.setUsage(DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aBlade', new Float32BufferAttribute(bladeSeeds, 1));
  geo.setIndex(indices);

  return {
    geo,
    positions,
    posAttr,
    lengthSegs
  };
}

/**
 * Update the dual-crossed dorsal spirit flame ribbon in place along the dragon spine.
 */
export function updateFlameRibbonRig(rig, spinePos, spineDorsal, spineSide, {
  height = 1.25,
  rootOffset = 0.22,
  shotTime = 0.0,
  igniteSpread = 0.0
}) {
  const L = rig.lengthSegs;
  const pos = rig.positions;
  const vertsPerBlade = (L + 1) * 2;
  const tilts = [-0.48, 0.48];

  for (let b = 0; b < 2; b++) {
    const baseV = b * vertsPerBlade;
    const tilt = tilts[b];
    const ct = Math.cos(tilt);
    const st = Math.sin(tilt);

    for (let i = 0; i <= L; i++) {
      const s = i / L;
      const P = spinePos[i];
      const D = spineDorsal[i];
      const S = spineSide[i];

      // Taper flame slightly at very nose and tail tip
      const endEnv = Math.sin(clamp(s, 0, 1) * Math.PI);
      const localH = height * (0.35 + 0.65 * Math.pow(Math.max(0.0, endEnv), 0.48));
      const flicker = 1.0 + 0.16 * Math.sin(s * 18.0 - shotTime * 9.5 + b * 2.1);

      // Flame direction blends dorsal outward + upward buoyancy + blade tilt
      let fx = D.x * ct + S.x * st;
      let fy = D.y * ct + S.y * st + 0.42;
      let fz = D.z * ct + S.z * st;
      const fl = Math.hypot(fx, fy, fz);
      if (fl > 1e-4) {
        fx /= fl;
        fy /= fl;
        fz /= fl;
      } else {
        fx = 0;
        fy = 1;
        fz = 0;
      }

      const h = localH * flicker * (1.0 + igniteSpread * 0.45);
      const rOff = rootOffset * (0.4 + 0.6 * Math.sin(s * Math.PI));

      const i0 = (baseV + i * 2) * 3;
      const i1 = i0 + 3;

      pos[i0 + 0] = P.x + D.x * rOff;
      pos[i0 + 1] = P.y + D.y * rOff;
      pos[i0 + 2] = P.z + D.z * rOff;

      pos[i1 + 0] = P.x + D.x * rOff + fx * h;
      pos[i1 + 1] = P.y + D.y * rOff + fy * h;
      pos[i1 + 2] = P.z + D.z * rOff + fz * h;
    }
  }

  rig.posAttr.needsUpdate = true;
}

/**
 * 3D multi-plane spiky starburst core (14 crossed radial flame-shard blades in 3D)
 * so the blue ignition explosion inside the dragon coil looks explosive from every 360°.
 */
export function buildIgnitionStarburstGeometry() {
  const pos = [];
  const uvs = [];
  const seeds = [];
  const indices = [];

  // Golden-angle Fibonacci directions on the sphere for even 360° volumetric coverage
  const bladeCount = 16;
  const golden = Math.PI * (3 - Math.sqrt(5));
  let vBase = 0;

  for (let i = 0; i < bladeCount; i++) {
    const y = 1 - (i / (bladeCount - 1)) * 2;
    const rXZ = Math.sqrt(Math.max(0.0, 1 - y * y));
    const theta = golden * i;
    const dx = Math.cos(theta) * rXZ;
    const dy = y;
    const dz = Math.sin(theta) * rXZ;

    // Perpendicular tangent
    let px = -dz;
    let py = 0;
    let pz = dx;
    let pl = Math.hypot(px, py, pz);
    if (pl < 1e-4) {
      px = 1; py = 0; pz = 0; pl = 1;
    }
    px /= pl; py /= pl; pz /= pl;

    // Second perpendicular (cross)
    const qx = dy * pz - dz * py;
    const qy = dz * px - dx * pz;
    const qz = dx * py - dy * px;

    const len = 1.85 + (i % 3) * 0.28;
    const wid = 0.62 + ((i * 7) % 3) * 0.14;

    // Two crossed quads per radial axis for full 3D readability
    const perpAxes = [[px, py, pz], [qx, qy, qz]];
    for (let k = 0; k < 2; k++) {
      const ax = perpAxes[k][0] * wid;
      const ay = perpAxes[k][1] * wid;
      const az = perpAxes[k][2] * wid;
      const ex = dx * len;
      const ey = dy * len;
      const ez = dz * len;
      const sd = (i * 0.37 + k * 0.51) % 1.0;

      // Quad from center (-ax..+ax) out to tip (ex - ax*0.25 .. ex + ax*0.25)
      pos.push(
        -ax * 0.45, -ay * 0.45, -az * 0.45,
        ax * 0.45, ay * 0.45, az * 0.45,
        ex - ax * 0.28, ey - ay * 0.28, ez - az * 0.28,
        ex + ax * 0.28, ey + ay * 0.28, ez + az * 0.28
      );
      uvs.push(0, 0, 1, 0, 0, 1, 1, 1);
      seeds.push(sd, sd, sd, sd);
      indices.push(vBase, vBase + 1, vBase + 2, vBase + 1, vBase + 3, vBase + 2);
      vBase += 4;
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aSeed', new Float32BufferAttribute(seeds, 1));
  geo.setIndex(indices);
  return geo;
}

/**
 * 3D Volumetric radial god-ray light shafts shooting outward from the dragon's
 * ignition core. Uses 12 crossed-plane shafts oriented in upper hemisphere
 * + diagonal directions so rays read dramatically from all 360°.
 */
export function buildVolumetricRaysGeometry() {
  const pos = [];
  const uvs = [];
  const seeds = [];
  const indices = [];
  let vBase = 0;

  // Curated 3D rays: upper-left, upper-center, upper-right, diagonal-back/front (full 360°)
  const rayDirs = [
    [-0.66, 0.72, -0.18],
    [-0.24, 0.94, -0.22],
    [0.05, 0.98, 0.14],
    [0.42, 0.88, -0.18],
    [0.74, 0.64, 0.16],
    [-0.84, 0.44, 0.30],
    [0.86, 0.42, -0.28],
    [-0.48, 0.74, 0.46],
    [0.46, 0.72, 0.50],
    [-0.18, 0.70, -0.68],
    [0.24, 0.68, -0.68],
    [0.0, 0.52, 0.85]
  ];

  for (let i = 0; i < rayDirs.length; i++) {
    let [dx, dy, dz] = rayDirs[i];
    const dl = Math.hypot(dx, dy, dz) || 1;
    dx /= dl; dy /= dl; dz /= dl;

    let rx = 0, ry = 1, rz = 0;
    if (Math.abs(dy) > 0.92) { rx = 1; ry = 0; rz = 0; }
    // p = d x r
    let px = dy * rz - dz * ry;
    let py = dz * rx - dx * rz;
    let pz = dx * ry - dy * rx;
    const pl = Math.hypot(px, py, pz) || 1;
    px /= pl; py /= pl; pz /= pl;
    // q = d x p
    const qx = dy * pz - dz * py;
    const qy = dz * px - dx * pz;
    const qz = dx * py - dy * px;

    const len = 5.4 + (i % 3) * 1.15;
    const w0 = 0.28;
    const w1 = 1.25 + (i % 2) * 0.25;
    const sd = (i * 0.29 + 0.11) % 1.0;

    const axes = [[px, py, pz], [qx, qy, qz]];
    for (let k = 0; k < 2; k++) {
      const ax = axes[k][0];
      const ay = axes[k][1];
      const az = axes[k][2];
      pos.push(
        -ax * w0, -ay * w0, -az * w0,
        ax * w0, ay * w0, az * w0,
        dx * len - ax * w1, dy * len - ay * w1, dz * len - az * w1,
        dx * len + ax * w1, dy * len + ay * w1, dz * len + az * w1
      );
      uvs.push(0, 0, 1, 0, 0, 1, 1, 1);
      seeds.push(sd, sd, sd, sd);
      indices.push(vBase, vBase + 1, vBase + 2, vBase + 1, vBase + 3, vBase + 2);
      vBase += 4;
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aSeed', new Float32BufferAttribute(seeds, 1));
  geo.setIndex(indices);
  return geo;
}

/**
 * Subdivided 3D paper scrap sheet (`6x6` grid) so vertex shader can curl & flutter
 * each burning paper square realistically as it tumbles through the air.
 */
export function buildPaperScrapGeometry() {
  return new PlaneGeometry(0.46, 0.54, 6, 6);
}

/**
 * GPU-driven analytic billboard instanced geometry (zero per-frame JS matrix updates!).
 * Used for sapphire spirit-flame wisps, radial blue spark needles, and drifting ash/embers.
 */
export function buildAnalyticBillboardGeometry(count) {
  const base = new PlaneGeometry(1, 1);
  const geo = new InstancedBufferGeometry();
  geo.index = base.index;
  geo.attributes.position = base.attributes.position;
  geo.attributes.uv = base.attributes.uv;
  base.dispose();

  const start = new Float32Array(count * 3);
  const vel = new Float32Array(count * 3);
  const params = new Float32Array(count * 4); // (tStart, life, size, seed)
  const extra = new Float32Array(count * 4);  // mode / drag / swirl / intensity

  geo.setAttribute('aStart', new InstancedBufferAttribute(start, 3));
  geo.setAttribute('aVel', new InstancedBufferAttribute(vel, 3));
  geo.setAttribute('aParams', new InstancedBufferAttribute(params, 4));
  geo.setAttribute('aExtra', new InstancedBufferAttribute(extra, 4));
  geo.instanceCount = count;

  return { geo, start, vel, params, extra };
}

/**
 * Allocation-free Catmull-Rom spline sampler.
 */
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
 * Helper: evaluate an array of spine points & oriented dorsal-outward frames
 * around a reference center (zero heap allocations).
 */
export function computeDragonSpineFrames(ctrlPts, spinePos, spineTan, spineDorsal, spineSide, centerPos, count) {
  for (let i = 0; i < count; i++) {
    const u = i / Math.max(1, count - 1);
    sampleCatmullRom(ctrlPts, u, spinePos[i]);
  }

  for (let i = 0; i < count; i++) {
    if (i === 0) spineTan[i].subVectors(spinePos[1], spinePos[0]);
    else if (i === count - 1) spineTan[i].subVectors(spinePos[count - 1], spinePos[count - 2]);
    else spineTan[i].subVectors(spinePos[i + 1], spinePos[i - 1]);
    if (spineTan[i].lengthSq() < 1e-8) spineTan[i].set(0, 1, 0);
    else spineTan[i].normalize();
  }

  // Orient dorsal outward away from the coil center (with gentle upward bias)
  // so sawtooth dorsal fins always crown the OUTSIDE of the dragon's circular coil!
  for (let i = 0; i < count; i++) {
    const P = spinePos[i];
    const T = spineTan[i];
    _vA.set(P.x - centerPos.x, P.y - centerPos.y + 0.35, P.z - centerPos.z);
    // Project radial-outward perpendicular to tangent T
    const dot = _vA.dot(T);
    _vA.addScaledVector(T, -dot);
    if (_vA.lengthSq() < 1e-6) {
      _vA.set(0, 1, 0).addScaledVector(T, -T.y);
      if (_vA.lengthSq() < 1e-6) _vA.set(1, 0, 0);
    }
    _vA.normalize();

    // Smoothly align with previous frame to prevent any sudden flip
    if (i > 0 && _vA.dot(spineDorsal[i - 1]) < 0.0) {
      _vA.negate();
    }
    if (i > 0) {
      spineDorsal[i].copy(spineDorsal[i - 1]).lerp(_vA, 0.55);
      spineDorsal[i].addScaledVector(T, -spineDorsal[i].dot(T));
      if (spineDorsal[i].lengthSq() < 1e-6) spineDorsal[i].copy(_vA);
      else spineDorsal[i].normalize();
    } else {
      spineDorsal[i].copy(_vA);
    }

    spineSide[i].crossVectors(spineDorsal[i], T);
    if (spineSide[i].lengthSq() < 1e-6) spineSide[i].set(1, 0, 0);
    else spineSide[i].normalize();
  }
}

/** Simple lerp export for convenience. */
export { lerp };
