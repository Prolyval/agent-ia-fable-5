import {
  Group,
  Mesh,
  CircleGeometry,
  LatheGeometry,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  Vector2,
  Matrix4,
  DataTexture,
  RGBAFormat
} from 'three';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import {
  Fn,
  uniform,
  texture,
  uv,
  positionWorld,
  cameraPosition,
  materialRoughness,
  float,
  vec2,
  vec3,
  vec4,
  abs,
  clamp,
  dot,
  floor,
  fract,
  length,
  max,
  min,
  mix,
  normalize,
  select,
  smoothstep
} from 'three/tsl';
import { settings } from '../config/settings.js';
import { getColor } from '../utils/color.js';
import { safePow } from '../shaders/tsl/common.js';
import { hash11, snoise, fbm3 } from '../shaders/tsl/noise.js';
import { LAYER } from '../core/Layers.js';

/** Radius of the circular polished marble arena floor, metres. */
const ARENA_RADIUS = 15.25;

/** Optional stone texture maps (kept compatible with the Editor toggle). */
const TEXTURE_URLS = {
  map: './textures/cathedral/color.jpg',
  normalMap: './textures/cathedral/normal.jpg',
  roughnessMap: './textures/cathedral/roughness.jpg',
  aoMap: './textures/cathedral/ao.jpg'
};

/** 1x1 black fallback texture so uniforms are always valid even without optional passes. */
function makeBlackTexture() {
  const tex = new DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

/** Subtle dark raised stone rim ringing the far edge of the arena (r ~14.9..16.0 m). */
function buildArenaRimGeometry() {
  const r0 = ARENA_RADIUS - 0.35;
  const pts = [
    new Vector2(r0, 0.0),
    new Vector2(r0 + 0.14, 0.05),
    new Vector2(r0 + 0.24, 0.22),
    new Vector2(r0 + 0.38, 0.27),
    new Vector2(r0 + 0.85, 0.25),
    new Vector2(r0 + 1.15, 0.08),
    new Vector2(r0 + 1.25, -0.35),
    new Vector2(r0, -0.35)
  ];
  const geo = new LatheGeometry(pts, 128);
  geo.computeVertexNormals();
  return geo;
}

/**
 * The polished dark navy-black marble arena floor, inlaid gold rune circle,
 * blurred planar reflection integration, and distant raised arena rim.
 *
 * Kept strictly flat at y = 0 so raycasting, decals, fissures, and all 10 shots
 * intersect cleanly without z-fighting.
 */
export class Ground {
  /**
   * @param {import('./Environment.js').Environment} environment
   * @param {import('./RuneCircle.js').RuneCircle} [runes]
   * @param {import('./PlanarReflection.js').PlanarReflection} [reflection]
   */
  constructor(environment, runes = null, reflection = null) {
    this.environment = environment;
    this.runes = runes;
    this.reflection = reflection;

    this._fallbackTex = makeBlackTexture();
    this._identityMat = new Matrix4();

    this.textures = null;
    this._textured = false;

    const uFloorColor = uniform(getColor(settings.environment.floorColor).clone());
    const uFloorTint = uniform(getColor(settings.environment.floorTint).clone());
    const uTexTint = uniform(settings.environment.floorTexTint);
    const uSheen = uniform(settings.environment.floorSheen);
    const uPool = uniform(settings.environment.floorPool);
    const uTime = uniform(0);
    const uReflectionStrength = uniform(1.12);
    const uUseMap = uniform(0);
    const uTexRepeat = uniform(1);

    this._mapTex = texture(this._fallbackTex);

    this.uniforms = {
      uFloorColor,
      uFloorTint,
      uTexTint,
      uSheen,
      uPool,
      uTime,
      uReflectionStrength
    };
    this._uUseMap = uUseMap;
    this._uTexRepeat = uTexRepeat;

    const runeU = runes?.uniforms ?? {
      uRuneMap: texture(this._fallbackTex),
      uRuneGlowMap: texture(this._fallbackTex),
      uRuneExtent: uniform(5.9),
      uRuneBaseColor: uniform(getColor('#b89452').clone()),
      uRuneRestEmissive: uniform(0.0),
      uRuneGlowColor: uniform(getColor('#ffaa33').clone()),
      uRuneGlowIntensity: uniform(0.0),
      uRuneTintColor: uniform(getColor('#ffffff').clone()),
      uRuneTintAmount: uniform(0.0)
    };

    const reflU = reflection?.uniforms ?? {
      uReflectionMap: texture(this._fallbackTex),
      uReflectionMatrix: uniform(this._identityMat)
    };

    /* ---- Shared procedural marble + inlaid rune + planar reflection graph ---- */
    const wp = positionWorld;
    const dist = length(wp.xz);

    // 1. Large polished marble slabs (3.2 m grid)
    const tileCoord = wp.xz.div(3.2).add(vec2(0.5, 0.5));
    const slabId = floor(tileCoord);
    const slabUv = fract(tileCoord);
    const slabHash = hash11(dot(slabId, vec2(127.1, 311.7)));

    const edgeDist = min(slabUv, vec2(1.0).sub(slabUv));
    const minEdge = min(edgeDist.x, edgeDist.y);
    const seamMask = float(1.0).sub(smoothstep(0.0025, 0.0095, minEdge));
    const bevelLip = smoothstep(0.006, 0.012, minEdge).mul(
      float(1.0).sub(smoothstep(0.012, 0.022, minEdge))
    );

    // 2. Fine wispy marble veins (broken per slab)
    const mp = wp.xz
      .mul(0.36)
      .add(vec2(slabHash.mul(19.7), fract(slabHash.mul(13.37)).mul(23.1)));
    const w1 = fbm3(vec3(mp.mul(0.72), 1.3));
    const w2 = fbm3(vec3(mp.mul(1.65).add(w1.mul(0.95)), 4.7));
    const nMain = abs(snoise(vec3(mp.mul(1.15).add(vec2(w1, w2).mul(1.05)), 2.1)));
    const veinMajor = safePow(float(1.0).sub(smoothstep(0.0, 0.085, nMain)), float(3.4));

    const nFine = abs(snoise(vec3(mp.mul(3.1).add(vec2(w2, w1.negate()).mul(1.15)), 7.9)));
    const veinFine = safePow(float(1.0).sub(smoothstep(0.0, 0.065, nFine)), float(3.8)).mul(0.45);

    const cloud = fbm3(vec3(mp.mul(0.48), 5.2)).mul(0.5).add(0.5);
    const veinMask = clamp(veinMajor.add(veinFine), 0.0, 1.0);
    const marblePerturb = vec2(w1, w2).add(slabUv.sub(0.5).mul(seamMask).mul(2.2));

    // 3. Inlaid gold rune circle (centred at origin, R = 5 m)
    // Sample unconditionally outside any branch for WGSL derivative uniformity on mipmapped uRuneMap.
    const runeUv = vec2(
      wp.x.div(runeU.uRuneExtent).mul(0.5).add(0.5),
      float(0.5).sub(wp.z.div(runeU.uRuneExtent).mul(0.5))
    );
    const inRuneBounds = runeUv.x
      .greaterThan(0.0)
      .and(runeUv.x.lessThan(1.0))
      .and(runeUv.y.greaterThan(0.0))
      .and(runeUv.y.lessThan(1.0));
    const runeInMask = select(inRuneBounds, float(1.0), float(0.0));
    const clampedRuneUv = clamp(runeUv, vec2(0.0), vec2(1.0));

    const rTex = runeU.uRuneMap.sample(clampedRuneUv);
    const rGlowTex = runeU.uRuneGlowMap.sample(clampedRuneUv);
    const runeMask = rTex.a.mul(runeInMask);
    const runeGlowHalo = rGlowTex.a.mul(runeInMask);
    const goldCol = mix(
      runeU.uRuneBaseColor,
      runeU.uRuneTintColor,
      clamp(runeU.uRuneTintAmount, 0.0, 1.0)
    );
    const runeGold = goldCol.mul(mix(0.75, 1.22, rTex.r));

    // Albedo (procedural obsidian marble or optional cathedral stone map)
    const colorNodeFn = Fn(() => {
      // Procedural obsidian navy-black marble
      const proc = mix(uFloorColor, uFloorTint, smoothstep(0.28, 0.86, cloud).mul(0.48)).toVar();
      proc.mulAssign(mix(0.91, 1.09, slabHash));

      const veinColor = uFloorTint.mul(2.5).add(vec3(0.042, 0.062, 0.098));
      proc.assign(mix(proc, veinColor, veinMask.mul(0.32)));
      proc.mulAssign(mix(1.0, 0.3, seamMask));
      proc.addAssign(vec3(0.01, 0.017, 0.03).mul(bevelLip));

      const outerGroove = float(1.0).sub(smoothstep(0.0, 0.09, abs(dist.sub(14.35))));
      proc.mulAssign(mix(1.0, 0.45, outerGroove));

      // Optional textured stone mode (Editor toggle)
      const mapSample = this._mapTex.sample(uv().mul(uTexRepeat)).rgb;
      const tl = max(float(1e-4), dot(uFloorTint, vec3(0.299, 0.587, 0.114)));
      const graded = mapSample.mul(uFloorTint.div(tl));
      const texCol = mix(mapSample, graded, clamp(uTexTint, 0.0, 1.0));

      const col = mix(proc, texCol, uUseMap).toVar();

      // Darken smoothly toward the raised outer stone rim
      const pool = mix(1.0, float(1.0).sub(smoothstep(5.5, 15.6, dist)), clamp(uPool, 0.0, 1.0));
      col.mulAssign(mix(0.22, 1.0, pool));

      // Inlaid gold rune diffuse
      col.assign(mix(col, runeGold, runeMask.mul(0.94)));
      return col;
    });

    // Roughness
    const polish = smoothstep(0.25, 0.82, fbm3(wp.mul(0.14).add(3.0)).mul(0.5).add(0.5));
    const roughnessExpr = Fn(() => {
      const r = materialRoughness
        .mul(mix(1.15, 0.72, polish.mul(clamp(uSheen, 0.0, 1.0))))
        .toVar();
      r.assign(mix(r, 0.42, veinMask.mul(0.35)));
      r.assign(mix(r, 0.72, seamMask));
      r.assign(mix(r, 0.28, runeMask));
      return r;
    });
    const finalRoughness = roughnessExpr();

    // Metalness
    const metalnessExpr = mix(float(0.06), float(0.82), runeMask);

    // Emissive: resting gold rune gleam + dynamic spell glow + blurred planar reflection
    const emissiveExpr = Fn(() => {
      const frontBoost = mix(0.8, 1.26, smoothstep(-5.0, 5.0, wp.z));
      const restGlow = runeGold
        .mul(runeU.uRuneRestEmissive)
        .mul(frontBoost)
        .mul(runeMask.add(runeGlowHalo.mul(0.14)));
      const spellGlow = runeU.uRuneGlowColor
        .mul(runeU.uRuneGlowIntensity)
        .mul(runeMask.mul(1.15).add(runeGlowHalo.mul(0.42)));

      // Blurred planar reflection of candles, sky, dummies, and bright spell VFX
      const reflCoord = reflU.uReflectionMatrix.mul(vec4(wp, 1.0));
      const reflUv = clamp(
        // Reflection UVs are top-down here (PlanarReflection._bias flips y), so the
        // GLSL's bottom-up marble wobble needs its y negated to bend the same way.
        reflCoord.xy
          .div(max(reflCoord.w, float(1e-4)))
          .add(marblePerturb.mul(vec2(0.0085, -0.0085))),
        vec2(0.003),
        vec2(0.997)
      );
      // Soft-cap the HDR reflection (candle flames, spell cores) so the mirror
      // never feeds bloom on its own: luminance above ~0.55 is compressed.
      const reflRaw = reflU.uReflectionMap.sample(reflUv).rgb;
      const reflRawLuma = dot(reflRaw, vec3(0.2126, 0.7152, 0.0722));
      const reflCol = reflRaw.div(max(float(1.0), reflRawLuma.div(0.55)));

      const viewDirW = normalize(cameraPosition.sub(wp));
      const ndv = clamp(viewDirW.y, 0.0, 1.0);
      const fresnel = mix(0.14, 0.68, safePow(float(1.0).sub(ndv), float(2.8)));
      const gloss = clamp(float(1.12).sub(finalRoughness.mul(0.85)), 0.15, 1.0);
      const reflMask = float(1.0).sub(seamMask.mul(0.85)).mul(float(1.0).sub(runeMask.mul(0.78)));
      const edgeFade = float(1.0).sub(smoothstep(13.8, 15.25, dist));

      const reflLuma = dot(reflCol, vec3(0.2126, 0.7152, 0.0722));
      const highlightWeight = mix(0.28, 1.65, smoothstep(0.028, 0.24, reflLuma));

      const reflTerm = reflCol
        .mul(fresnel)
        .mul(gloss)
        .mul(reflMask)
        .mul(edgeFade)
        .mul(uReflectionStrength)
        .mul(highlightWeight);

      return restGlow.add(spellGlow).add(reflTerm);
    });

    this.material = new MeshStandardNodeMaterial({
      color: 0xffffff,
      roughness: settings.environment.floorRoughness,
      metalness: 0.06,
      envMapIntensity: 0.14,
      dithering: true
    });
    this.material.name = 'ArenaMarbleFloor';
    this.material.normalScale = new Vector2(
      settings.environment.floorNormalScale,
      settings.environment.floorNormalScale
    );
    this.material.colorNode = colorNodeFn();
    this.material.roughnessNode = finalRoughness;
    this.material.metalnessNode = metalnessExpr;
    this.material.emissiveNode = emissiveExpr();

    environment.registerShadowCaster(this.material);

    this.mesh = new Mesh(new CircleGeometry(ARENA_RADIUS, 128), this.material);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = false;
    this.mesh.name = 'Ground';
    this.mesh.layers.set(LAYER.WORLD);
    this.mesh.matrixAutoUpdate = false;
    this.mesh.updateMatrix();

    /* ---- Subtle raised dark stone arena rim ---- */
    this.rimMaterial = new MeshStandardMaterial({
      color: 0x060b16,
      roughness: 0.72,
      metalness: 0.08,
      envMapIntensity: 0.08
    });
    this.rimMesh = new Mesh(buildArenaRimGeometry(), this.rimMaterial);
    this.rimMesh.receiveShadow = true;
    this.rimMesh.castShadow = false;
    this.rimMesh.name = 'ArenaRim';
    this.rimMesh.layers.set(LAYER.WORLD);
    this.rimMesh.matrixAutoUpdate = false;
    this.rimMesh.updateMatrix();

    this.group = new Group();
    this.group.name = 'ArenaFloorGroup';
    this.group.add(this.mesh, this.rimMesh);
  }

  async loadTextures(assets) {
    try {
      const entries = await Promise.all(
        Object.entries(TEXTURE_URLS).map(async ([slot, url]) => [slot, await assets.loadTexture(url)])
      );

      const maxAniso = this.environment.renderer?.getMaxAnisotropy?.() ?? 1;
      const textures = {};
      for (const [slot, tex] of entries) {
        tex.wrapS = RepeatWrapping;
        tex.wrapT = RepeatWrapping;
        tex.anisotropy = maxAniso;
        if (slot === 'map') tex.colorSpace = SRGBColorSpace;
        textures[slot] = tex;
      }

      this.textures = textures;
      this._applyTiling();
      this._setTextured(settings.environment.floorTexture);
    } catch {
      // Procedural marble is the default; ignore missing optional textures.
    }
  }

  _applyTiling() {
    if (!this.textures) return;
    const repeat = (ARENA_RADIUS * 2) / Math.max(0.1, settings.environment.floorTextureScale);
    if (repeat === this._repeat) return;
    this._repeat = repeat;
    this._uTexRepeat.value = repeat;
    for (const tex of Object.values(this.textures)) tex.repeat.set(repeat, repeat);
  }

  _setTextured(on) {
    if (!this.textures || on === this._textured) return;
    this._uUseMap.value = on ? 1 : 0;
    this._mapTex.value = on ? this.textures.map : this._fallbackTex;
    for (const slot of ['normalMap', 'roughnessMap', 'aoMap']) {
      this.material[slot] = on ? this.textures[slot] : null;
    }
    this.material.needsUpdate = true;
    this._textured = on;
  }

  update(elapsed) {
    const env = settings.environment;
    this.uniforms.uTime.value = elapsed;
    this.uniforms.uFloorColor.value.copy(getColor(env.floorColor));
    this.uniforms.uFloorTint.value.copy(getColor(env.floorTint));
    this.uniforms.uTexTint.value = env.floorTexTint;
    this.uniforms.uSheen.value = env.floorSheen;
    this.uniforms.uPool.value = env.floorPool;
    this.material.roughness = env.floorRoughness;
    this.material.normalScale.set(env.floorNormalScale, env.floorNormalScale);

    if (this.textures) {
      this._applyTiling();
      this._setTextured(env.floorTexture);
    }
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.rimMesh.geometry.dispose();
    this.rimMaterial.dispose();
    this._fallbackTex.dispose();
    if (this.textures) {
      for (const tex of Object.values(this.textures)) tex.dispose();
    }
  }
}
