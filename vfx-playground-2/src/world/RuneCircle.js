import { CanvasTexture, Color, LinearFilter, LinearMipmapLinearFilter, ClampToEdgeWrapping } from 'three';
import { uniform, texture } from 'three/tsl';

const TEX_SIZE = 2048;
const GLOW_TEX_SIZE = 512;
const OUTER_RADIUS = 5.0;
/** World-space half-extent of the rune texture (leaves room for outer cardinal medallions). */
const RUNE_EXTENT = 5.9;

const REST_BASE_HEX = '#d4b77a';
const REST_EMISSIVE = 0.36;

/**
 * Strokes for 24 angular elder-futhark / arcane runic glyphs drawn inside a
 * [-0.5, 0.5] x [-0.5, 0.5] local cell (Y pointing radially outward).
 */
const RUNE_GLYPHS = [
  // Fehu
  [[-0.22, -0.45, -0.22, 0.45], [-0.22, 0.1, 0.28, 0.45], [-0.22, -0.12, 0.22, 0.18]],
  // Uruz
  [[-0.25, -0.45, -0.25, 0.45], [-0.25, 0.45, 0.2, 0.1], [0.2, 0.1, 0.25, -0.45]],
  // Thurisaz
  [[-0.2, -0.45, -0.2, 0.45], [-0.2, 0.25, 0.28, 0.0], [0.28, 0.0, -0.2, -0.25]],
  // Ansuz
  [[-0.22, -0.45, -0.22, 0.45], [-0.22, 0.42, 0.26, 0.16], [-0.22, 0.12, 0.26, -0.14]],
  // Raido
  [[-0.22, -0.45, -0.22, 0.45], [-0.22, 0.45, 0.24, 0.2], [0.24, 0.2, -0.22, -0.02], [-0.08, 0.04, 0.26, -0.45]],
  // Kaunan
  [[0.22, 0.42, -0.24, 0.0], [-0.24, 0.0, 0.22, -0.42]],
  // Gebo
  [[-0.28, -0.42, 0.28, 0.42], [0.28, -0.42, -0.28, 0.42]],
  // Wunjo
  [[-0.2, -0.45, -0.2, 0.45], [-0.2, 0.45, 0.26, 0.2], [0.26, 0.2, -0.2, -0.05]],
  // Hagalaz
  [[-0.26, -0.45, -0.26, 0.45], [0.26, -0.45, 0.26, 0.45], [-0.26, 0.18, 0.26, -0.18]],
  // Naudiz
  [[0.0, -0.45, 0.0, 0.45], [-0.28, 0.18, 0.28, -0.22]],
  // Isa + cross
  [[0.0, -0.45, 0.0, 0.45], [-0.22, 0.0, 0.22, 0.0]],
  // Jera
  [[-0.24, 0.4, 0.06, 0.12], [0.06, 0.12, -0.24, -0.12], [0.24, 0.12, -0.06, -0.12], [-0.06, -0.12, 0.24, -0.4]],
  // Eihwaz
  [[0.0, -0.45, 0.0, 0.45], [0.0, 0.45, 0.26, 0.22], [0.0, -0.45, -0.26, -0.22]],
  // Perthro
  [[-0.26, -0.45, -0.26, 0.45], [-0.26, 0.45, 0.26, 0.45], [0.26, 0.45, 0.02, 0.18], [-0.26, -0.45, 0.26, -0.45], [0.26, -0.45, 0.02, -0.18]],
  // Algiz
  [[0.0, -0.45, 0.0, 0.45], [0.0, 0.08, -0.3, 0.42], [0.0, 0.08, 0.3, 0.42]],
  // Sowilo
  [[0.22, 0.45, -0.22, 0.06], [-0.22, 0.06, 0.22, -0.06], [0.22, -0.06, -0.22, -0.45]],
  // Tiwaz
  [[0.0, -0.45, 0.0, 0.45], [0.0, 0.45, -0.28, 0.16], [0.0, 0.45, 0.28, 0.16]],
  // Berkano
  [[-0.22, -0.45, -0.22, 0.45], [-0.22, 0.45, 0.22, 0.22], [0.22, 0.22, -0.22, 0.0], [-0.22, 0.0, 0.22, -0.22], [0.22, -0.22, -0.22, -0.45]],
  // Ehwaz
  [[-0.28, -0.45, -0.28, 0.45], [0.28, -0.45, 0.28, 0.45], [-0.28, 0.4, 0.0, 0.12], [0.0, 0.12, 0.28, 0.4]],
  // Mannaz
  [[-0.26, -0.45, -0.26, 0.45], [0.26, -0.45, 0.26, 0.45], [-0.26, 0.42, 0.26, -0.05], [0.26, 0.42, -0.26, -0.05]],
  // Laguz
  [[-0.18, -0.45, -0.18, 0.45], [-0.18, 0.45, 0.26, 0.12]],
  // Ingwaz
  [[0.0, 0.42, 0.28, 0.0], [0.28, 0.0, 0.0, -0.42], [0.0, -0.42, -0.28, 0.0], [-0.28, 0.0, 0.0, 0.42]],
  // Othala
  [[0.0, 0.45, 0.28, 0.12], [0.28, 0.12, -0.24, -0.45], [0.0, 0.45, -0.28, 0.12], [-0.28, 0.12, 0.24, -0.45]],
  // Dagaz
  [[-0.28, -0.42, -0.28, 0.42], [0.28, -0.42, 0.28, 0.42], [-0.28, 0.42, 0.28, -0.42], [-0.28, -0.42, 0.28, 0.42]]
];

function worldToPx(metres) {
  return (metres / RUNE_EXTENT) * (TEX_SIZE * 0.5);
}

/** Draw one angular rune centered at polar (r, angle), oriented tangentially. */
function drawRuneGlyph(ctx, cx, cy, radiusPx, angle, glyphIndex, scalePx, lineWidth) {
  const strokes = RUNE_GLYPHS[glyphIndex % RUNE_GLYPHS.length];
  ctx.save();
  ctx.translate(cx + Math.cos(angle) * radiusPx, cy + Math.sin(angle) * radiusPx);
  // Orient top of rune radially outward along the ring.
  ctx.rotate(angle + Math.PI * 0.5);
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  for (let i = 0; i < strokes.length; i++) {
    const [x0, y0, x1, y1] = strokes[i];
    ctx.moveTo(x0 * scalePx, -y0 * scalePx);
    ctx.lineTo(x1 * scalePx, -y1 * scalePx);
  }
  ctx.stroke();
  ctx.restore();
}

/** Draw a crisp concentric ring. */
function drawRing(ctx, cx, cy, radiusPx, lineWidth) {
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  ctx.arc(cx, cy, radiusPx, 0, Math.PI * 2);
  ctx.stroke();
}

/** Draw the ornate fleur / botanical arcane crest inside the front medallion. */
function drawFleurEmblem(ctx, r) {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // Central vertical spire
  ctx.lineWidth = r * 0.13;
  ctx.beginPath();
  ctx.moveTo(0, r * 0.62);
  ctx.lineTo(0, -r * 0.62);
  ctx.stroke();

  // Diamond core at top
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.66);
  ctx.lineTo(r * 0.16, -r * 0.26);
  ctx.lineTo(0, -r * 0.04);
  ctx.lineTo(-r * 0.16, -r * 0.26);
  ctx.closePath();
  ctx.fill();

  // Sweeping left and right petals
  ctx.lineWidth = r * 0.11;
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(0, r * 0.22);
    ctx.bezierCurveTo(s * r * 0.18, r * 0.02, s * r * 0.58, -r * 0.04, s * r * 0.52, -r * 0.34);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, r * 0.34);
    ctx.quadraticCurveTo(s * r * 0.32, r * 0.26, s * r * 0.42, r * 0.46);
    ctx.stroke();
  }

  // Horizontal cross bar
  ctx.lineWidth = r * 0.09;
  ctx.beginPath();
  ctx.moveTo(-r * 0.28, r * 0.22);
  ctx.lineTo(r * 0.28, r * 0.22);
  ctx.stroke();
}

/** Draw arcane compass / diamond sigil inside the side and rear medallions. */
function drawSideMedallionEmblem(ctx, r, variant) {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = r * 0.09;

  if (variant === 0) {
    // Diamond + inner circle + rays
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.58);
    ctx.lineTo(r * 0.46, 0);
    ctx.lineTo(0, r * 0.58);
    ctx.lineTo(-r * 0.46, 0);
    ctx.closePath();
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, r * 0.2, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, -r * 0.58);
    ctx.lineTo(0, r * 0.58);
    ctx.stroke();
  } else if (variant === 1) {
    // Interlocking crescent & star cross
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.38, -Math.PI * 0.75, Math.PI * 0.75);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-r * 0.48, 0);
    ctx.lineTo(r * 0.48, 0);
    ctx.moveTo(0, -r * 0.48);
    ctx.lineTo(0, r * 0.48);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(r * 0.16, 0, r * 0.14, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Tri-peak arcane crown
    ctx.beginPath();
    ctx.moveTo(-r * 0.46, r * 0.26);
    ctx.lineTo(-r * 0.32, -r * 0.38);
    ctx.lineTo(0, r * 0.05);
    ctx.lineTo(r * 0.32, -r * 0.38);
    ctx.lineTo(r * 0.46, r * 0.26);
    ctx.closePath();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, -r * 0.55);
    ctx.lineTo(0, r * 0.48);
    ctx.stroke();
  }
}

/** Small decorative alchemical sigils tucked into the pentagram's outer wedges. */
function drawWedgeSigil(ctx, x, y, angle, size, variant) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle + Math.PI * 0.5);
  ctx.lineWidth = size * 0.13;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (variant % 3 === 0) {
    // Mini fleur-cross
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.65);
    ctx.lineTo(0, size * 0.65);
    ctx.moveTo(-size * 0.5, -size * 0.1);
    ctx.quadraticCurveTo(0, -size * 0.45, size * 0.5, -size * 0.1);
    ctx.moveTo(-size * 0.35, size * 0.25);
    ctx.lineTo(size * 0.35, size * 0.25);
    ctx.stroke();
  } else if (variant % 3 === 1) {
    // Crescent & orb
    ctx.beginPath();
    ctx.arc(0, 0, size * 0.44, 0.4, Math.PI * 2 - 0.4);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(size * 0.12, 0, size * 0.16, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    // Triangle + vertical bar
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.55);
    ctx.lineTo(size * 0.48, size * 0.38);
    ctx.lineTo(-size * 0.48, size * 0.38);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.55);
    ctx.lineTo(0, size * 0.55);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Paint the 2048x2048 inlaid rune circle mask & metallic patina onto a Canvas2D.
 *
 * UV mapping on the floor (y = 0):
 *   u = worldX / RUNE_EXTENT * 0.5 + 0.5  (left -X -> u=0, right +X -> u=1)
 *   v = 0.5 - worldZ / RUNE_EXTENT * 0.5  (canvas Y=0 is top / -Z back; Y=TEX_SIZE is bottom / +Z front!)
 * Remember Three.js CanvasTexture defaults to flipY = true, so canvas bottom
 * (Y = TEX_SIZE) maps to texture v = 0, and canvas top (Y = 0) maps to v = 1!
 */
function buildRuneCanvases() {
  const canvas = document.createElement('canvas');
  canvas.width = TEX_SIZE;
  canvas.height = TEX_SIZE;
  const ctx = canvas.getContext('2d');

  const cx = TEX_SIZE * 0.5;
  const cy = TEX_SIZE * 0.5;

  ctx.clearRect(0, 0, TEX_SIZE, TEX_SIZE);
  ctx.strokeStyle = '#ffffff';
  ctx.fillStyle = '#ffffff';

  /* ---- 1. Outer double rings (r 4.18..5.00 m) ---- */
  const rOuter2 = worldToPx(5.0);
  const rOuter1 = worldToPx(4.9);
  const rInnerBand2 = worldToPx(4.26);
  const rInnerBand1 = worldToPx(4.16);
  const rGlyphMid = worldToPx(4.58);

  drawRing(ctx, cx, cy, rOuter2, 12.0);
  drawRing(ctx, cx, cy, rOuter1, 6.0);
  drawRing(ctx, cx, cy, rInnerBand2, 6.0);
  drawRing(ctx, cx, cy, rInnerBand1, 10.0);

  /* ---- 2. Outer band of runic glyphs ---- */
  const medallionAngles = [
    Math.PI * 0.5,  // front (+Z, bottom of canvas)
    -0.16,          // right-rear (cleanly visible behind the right dummy base)
    Math.PI + 0.16, // left-rear (cleanly visible behind the left dummy base)
    -Math.PI * 0.5  // back (-Z, top of canvas)
  ];
  const medallionClearance = 0.19; // radians skipped around each cardinal medallion
  const outerRuneCount = 54;

  for (let i = 0; i < outerRuneCount; i++) {
    const a = (i / outerRuneCount) * Math.PI * 2;
    let blocked = false;
    for (const ma of medallionAngles) {
      let diff = Math.abs(Math.atan2(Math.sin(a - ma), Math.cos(a - ma)));
      if (diff < medallionClearance) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;
    drawRuneGlyph(ctx, cx, cy, rGlyphMid, a, i, worldToPx(0.32), 6.2);
  }

  /* ---- 3. Pentagram (5-pointed interlaced star) + subtle inner geometry ---- */
  const rStar = worldToPx(4.14);
  // Orient star so one apex aims toward -Z (top) and the bottom-front wedge faces +Z cleanly.
  const starOffset = -Math.PI * 0.5;
  const starPts = [];
  for (let i = 0; i < 5; i++) {
    const a = starOffset + (i * Math.PI * 2) / 5;
    starPts.push([cx + Math.cos(a) * rStar, cy + Math.sin(a) * rStar, a]);
  }

  // Outer connecting pentagon hairline
  ctx.lineWidth = 4.5;
  ctx.globalAlpha = 0.65;
  ctx.beginPath();
  for (let i = 0; i < 5; i++) {
    const [x, y] = starPts[i];
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.stroke();
  ctx.globalAlpha = 1.0;

  // Double-line pentagram star (each chord drawn with a crisp inner parallel offset)
  const drawPentagram = (radiusOffset, width, alpha) => {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineWidth = width;
    ctx.lineJoin = 'miter';
    ctx.beginPath();
    const r = rStar + radiusOffset;
    for (let k = 0; k <= 5; k++) {
      const idx = (k * 2) % 5;
      const a = starOffset + (idx * Math.PI * 2) / 5;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      if (k === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  };

  drawPentagram(0, 8.5, 0.96);
  drawPentagram(-18, 4.2, 0.72);

  // Subtle decorative sigils in the 5 outer wedges between the star and the outer band
  const rWedge = worldToPx(3.45);
  for (let i = 0; i < 5; i++) {
    // Mid-angle between star vertices (places index 2 directly at +PI/2 = front +Z!)
    const a = starOffset + ((i + 0.5) * Math.PI * 2) / 5;
    drawWedgeSigil(
      ctx,
      cx + Math.cos(a) * rWedge,
      cy + Math.sin(a) * rWedge,
      a,
      worldToPx(0.36),
      i === 2 ? 0 : i
    );
  }

  /* ---- 4. Inner concentric rings (~2.6 m, ~2.0 m, and central target rings) ---- */
  // Mask out star lines cleanly inside r = 2.66 m so the inner sanctum rings stay super legible
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath();
  ctx.arc(cx, cy, worldToPx(2.63), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Outer-inner ring pair (~2.6 m)
  drawRing(ctx, cx, cy, worldToPx(2.65), 8.5);
  drawRing(ctx, cx, cy, worldToPx(2.55), 4.5);

  // Inner ring pair (~2.0 m)
  drawRing(ctx, cx, cy, worldToPx(2.04), 5.0);
  drawRing(ctx, cx, cy, worldToPx(1.94), 8.0);

  // Delicate inner rune band between r = 2.08 and 2.50
  ctx.globalAlpha = 0.82;
  const innerRuneCount = 36;
  const rInnerRune = worldToPx(2.29);
  for (let i = 0; i < innerRuneCount; i++) {
    const a = (i / innerRuneCount) * Math.PI * 2 + 0.08;
    drawRuneGlyph(ctx, cx, cy, rInnerRune, a, i * 5 + 3, worldToPx(0.24), 5.2);
  }
  ctx.globalAlpha = 1.0;

  // Inner concentric fine arcane framing rings encircling the centre dummy base
  drawRing(ctx, cx, cy, worldToPx(1.48), 5.5);
  drawRing(ctx, cx, cy, worldToPx(1.36), 3.2);
  drawRing(ctx, cx, cy, worldToPx(1.06), 6.0);
  drawRing(ctx, cx, cy, worldToPx(0.95), 3.0);

  // Subtle cardinal degree ticks on the 1.48 ring
  ctx.lineWidth = 3.5;
  ctx.globalAlpha = 0.7;
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const r0 = worldToPx(1.09);
    const r1 = worldToPx(i % 2 === 0 ? 1.33 : 1.24);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.stroke();
  }
  ctx.globalAlpha = 1.0;

  /* ---- 5. Four cardinal round medallions on the outer ring ---- */
  const medallionSpecs = [
    { angle: Math.PI * 0.5, radius: 0.72, type: 'fleur' },      // Front (+Z) — prominent like 01
    { angle: -0.16, radius: 0.56, type: 'side', variant: 0 },   // Right
    { angle: Math.PI + 0.16, radius: 0.56, type: 'side', variant: 1 }, // Left
    { angle: -Math.PI * 0.5, radius: 0.56, type: 'side', variant: 2 }  // Back (-Z)
  ];

  const rMedallionCenter = worldToPx(4.62);
  for (const spec of medallionSpecs) {
    const mx = cx + Math.cos(spec.angle) * rMedallionCenter;
    const my = cy + Math.sin(spec.angle) * rMedallionCenter;
    const mr = worldToPx(spec.radius);

    // Clear the outer rings cleanly underneath the medallion
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    ctx.arc(mx, my, mr * 1.04, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Double gold medallion border
    drawRing(ctx, mx, my, mr, 10.5);
    drawRing(ctx, mx, my, mr * 0.85, 5.2);

    // Ornate emblem oriented cleanly toward camera/radial axis
    ctx.save();
    ctx.translate(mx, my);
    if (spec.type === 'fleur') {
      drawFleurEmblem(ctx, mr * 0.78);
    } else {
      ctx.rotate(spec.angle + Math.PI * 0.5);
      drawSideMedallionEmblem(ctx, mr * 0.76, spec.variant);
    }
    ctx.restore();
  }

  /* ---- 6. Apply subtle inlaid patina variation (breaks sterile flat vector look) ---- */
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  // Warm slight tonal variation across quadrants so the gold catches light organically
  const grad = ctx.createRadialGradient(cx, cy + TEX_SIZE * 0.14, 120, cx, cy, TEX_SIZE * 0.52);
  grad.addColorStop(0.0, '#f3e6cc');
  grad.addColorStop(0.5, '#e8d7b6');
  grad.addColorStop(0.85, '#fff5de');
  grad.addColorStop(1.0, '#d6c198');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  ctx.restore();

  /* ---- 7. Soft blurred glow halo texture (512x512) for active spell rune glow ---- */
  const glowCanvas = document.createElement('canvas');
  glowCanvas.width = GLOW_TEX_SIZE;
  glowCanvas.height = GLOW_TEX_SIZE;
  const gctx = glowCanvas.getContext('2d');
  gctx.clearRect(0, 0, GLOW_TEX_SIZE, GLOW_TEX_SIZE);
  gctx.filter = 'blur(7px)';
  gctx.drawImage(canvas, 0, 0, GLOW_TEX_SIZE, GLOW_TEX_SIZE);
  gctx.filter = 'none';

  return { canvas, glowCanvas };
}

/**
 * Inlaid arcane gold rune circle centred at world origin (outer radius 5 m).
 *
 * Rendered directly inside the marble floor shader (zero z-fighting, full PBR
 * lighting and reflections). Spells access this via `ctx.runes` to light or
 * tint the floor circle on demand.
 */
export class RuneCircle {
  constructor(maxAnisotropy = 8) {
    this.radius = OUTER_RADIUS;
    this.extent = RUNE_EXTENT;

    const { canvas, glowCanvas } = buildRuneCanvases();

    this.texture = new CanvasTexture(canvas);
    this.texture.wrapS = ClampToEdgeWrapping;
    this.texture.wrapT = ClampToEdgeWrapping;
    this.texture.minFilter = LinearMipmapLinearFilter;
    this.texture.magFilter = LinearFilter;
    this.texture.anisotropy = Math.min(16, Math.max(1, maxAnisotropy));
    this.texture.generateMipmaps = true;
    this.texture.needsUpdate = true;

    this.glowTexture = new CanvasTexture(glowCanvas);
    this.glowTexture.wrapS = ClampToEdgeWrapping;
    this.glowTexture.wrapT = ClampToEdgeWrapping;
    this.glowTexture.minFilter = LinearFilter;
    this.glowTexture.magFilter = LinearFilter;
    this.glowTexture.generateMipmaps = false;
    this.glowTexture.needsUpdate = true;

    this._baseColor = new Color(REST_BASE_HEX);
    this._glowColor = new Color('#ffae42');
    this._tintColor = new Color(REST_BASE_HEX);
    this._pulseSpeed = 0;
    this._pulseAmount = 0;
    this._baseGlowIntensity = 0;

    /** Shared TSL uniform & texture nodes bound straight into `Ground`'s shader. */
    this.uniforms = {
      uRuneMap: texture(this.texture),
      uRuneGlowMap: texture(this.glowTexture),
      uRuneExtent: uniform(RUNE_EXTENT),
      uRuneBaseColor: uniform(this._baseColor),
      uRuneRestEmissive: uniform(REST_EMISSIVE),
      uRuneGlowColor: uniform(this._glowColor),
      uRuneGlowIntensity: uniform(0),
      uRuneTintColor: uniform(this._tintColor),
      uRuneTintAmount: uniform(0)
    };
  }

  /**
   * Multiplier on every spell's rune glow. 1 in showcase (the spell sits on the
   * circle); lower in caster mode, where the caster stands on it and the spell
   * lands elsewhere, so a full flare under his feet just blows out the bloom.
   */
  glowScale = 1;

  /**
   * Light up the inlaid runes with an emissive HDR glow (e.g. orange, teal, red).
   * Intensity > 1 pushes past the bloom threshold so the circle blooms cleanly.
   *
   * @param {string|number|Color} colorHex
   * @param {number} [intensity=0]
   */
  setGlow(colorHex, intensity = 0) {
    if (colorHex !== null && colorHex !== undefined) {
      if (colorHex.isColor) this._glowColor.copy(colorHex);
      else this._glowColor.set(colorHex);
    }
    this._baseGlowIntensity = Math.max(0, Number(intensity) || 0) * this.glowScale;
    this.uniforms.uRuneGlowIntensity.value = this._baseGlowIntensity;
  }

  /**
   * Tint the base metallic gold of the inlaid runes toward `colorHex`.
   * Pass `null` or `amount = 0` to restore the default antique gold.
   *
   * @param {string|number|Color|null} colorHex
   * @param {number} [amount=1]
   */
  setTint(colorHex, amount = 1) {
    if (colorHex === null || colorHex === undefined) {
      this.uniforms.uRuneTintAmount.value = 0;
      return;
    }
    if (colorHex.isColor) this._tintColor.copy(colorHex);
    else this._tintColor.set(colorHex);
    this.uniforms.uRuneTintAmount.value = Math.min(1, Math.max(0, Number(amount) || 0));
  }

  /** Optional sinusoidal pulse on top of the active glow intensity. */
  setPulse(speed = 0, amount = 0) {
    this._pulseSpeed = speed;
    this._pulseAmount = amount;
  }

  /** Restore dim resting metallic gold (called on cast / clear). */
  reset() {
    this._baseColor.set(REST_BASE_HEX);
    this.uniforms.uRuneRestEmissive.value = REST_EMISSIVE;
    this._baseGlowIntensity = 0;
    this.uniforms.uRuneGlowIntensity.value = 0;
    this.uniforms.uRuneTintAmount.value = 0;
    this._pulseSpeed = 0;
    this._pulseAmount = 0;
  }

  update(elapsed) {
    if (this._pulseAmount > 0 && this._baseGlowIntensity > 0) {
      const wave = 1.0 + Math.sin(elapsed * this._pulseSpeed) * this._pulseAmount;
      this.uniforms.uRuneGlowIntensity.value = Math.max(0, this._baseGlowIntensity * wave);
    }
  }

  dispose() {
    this.texture.dispose();
    this.glowTexture.dispose();
  }
}
