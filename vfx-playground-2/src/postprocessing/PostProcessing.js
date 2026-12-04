import {
  RenderTarget,
  Vector2,
  Color,
  HalfFloatType,
  UnsignedByteType,
  LinearFilter
} from 'three';
import { RenderPipeline, MeshBasicNodeMaterial } from 'three/webgpu';
import {
  pass,
  renderOutput,
  convertToTexture,
  texture,
  uniform,
  vec4,
  positionView
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { distortionNode } from './distortionNode.js';
import { gradeNode } from './gradeNode.js';
import { LAYER } from '../core/Layers.js';
import { frame, fxPost } from '../core/FrameUniforms.js';
import { settings } from '../config/settings.js';

// The WebGL original asked for (0.5, 0.5, 0, 0) but WebGLRenderer premultiplies the
// clear colour by its alpha, so every shot was tuned against (0, 0, 0, 0). WebGPU
// does not premultiply, so clear to what WebGL actually produced on both backends.
const DISTORTION_CLEAR = new Color(0.0, 0.0, 0.0);
const DEPTH_CLEAR = new Color().setRGB(1000, 0, 0);

// Cap bloom's base input resolution (mip 0 runs at half of this -> max 480x270).
// Matches the 960x540 capture harness 1:1 while avoiding 4x wasted bloom fill at 1080p+.
const BLOOM_MAX_WIDTH = 960;
const BLOOM_MAX_HEIGHT = 540;

// UnrealBloomPass.js:503 multiplies the 5-mip composite by 3.0 * bloomStrength,
// whereas BloomNode.js:451 applies 1.0 * strength. Scaling by 3.0 matches
const BLOOM_STRENGTH_PARITY = 3.0;

/**
 * Full WebGPU/TSL render pipeline (replaces EffectComposer).
 *
 * Per frame:
 *   1. depth prepass  — opaque WORLD layer into a half-res HalfFloat linear-viewZ
 *                       buffer sampled by every VFX shader for soft intersections
 *   2. distortion     — half-res DISTORTION layer into an offset buffer
 *   3. RenderPipeline — scene pass (MSAA HDR) → distortion → bloom (960×540 cap)
 *                       → renderOutput (ACES + sRGB once) → display-space grade
 */
export class PostProcessing {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    this.gl = renderer.gl;
    this.scene = scene;
    this.camera = camera;

    const size = this.gl.getSize(new Vector2());
    const pixelRatio = this.gl.getPixelRatio();
    const width = Math.max(2, Math.floor(size.x * pixelRatio));
    const height = Math.max(2, Math.floor(size.y * pixelRatio));
    const halfW = Math.max(2, Math.floor(width / 2));
    const halfH = Math.max(2, Math.floor(height / 2));

    /* ---- auxiliary buffers ---- */
    // Linear eye-space depth (metres) in R channel of a filterable HalfFloat RT.
    // Replaces MeshDepthMaterial (unsupported in WebGPURenderer) and avoids MSAA
    // copyFramebufferToTexture conflicts on the main scene pass.
    this.depthTarget = new RenderTarget(halfW, halfH, {
      type: HalfFloatType,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      depthBuffer: true,
      stencilBuffer: false
    });
    this.depthTarget.texture.generateMipmaps = false;

    this.depthMaterial = new MeshBasicNodeMaterial({ fog: false });
    this.depthMaterial.name = 'SceneLinearDepthPrepass';
    this.depthMaterial.fragmentNode = vec4(positionView.z.negate(), 0.0, 0.0, 1.0);

    this.distortionTarget = new RenderTarget(halfW, halfH, {
      type: HalfFloatType,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      depthBuffer: true,
      stencilBuffer: false
    });
    this.distortionTarget.texture.generateMipmaps = false;

    frame.uSceneDepth.value = this.depthTarget.texture;
    frame.uCameraNear.value = camera.near;
    frame.uCameraFar.value = camera.far;
    frame.uResolution.value.set(width, height);

    /* ---- TSL RenderPipeline ---- */
    this.pipeline = new RenderPipeline(this.gl);
    // Tone mapping + sRGB conversion are inserted explicitly before gradeNode so
    // chromatic aberration, contrast, vignette, flash and grain match GradeShader's
    // post-OutputPass display-space math 1:1.
    this.pipeline.outputColorTransform = false;

    this.scenePass = pass(scene, camera);
    const sceneColorTex = this.scenePass.getTextureNode('output');

    this._distortionTex = texture(this.distortionTarget.texture);
    this._uDistortionScale = uniform(settings.post.enabled ? settings.post.distortion : 0);

    const distorted = distortionNode(sceneColorTex, this._distortionTex, this._uDistortionScale);

    const initialBloomStrength =
      settings.post.enabled && settings.post.bloomStrength > 0.001
        ? settings.post.bloomStrength * BLOOM_STRENGTH_PARITY
        : 0;
    this.bloomNode = bloom(
      distorted,
      initialBloomStrength,
      settings.post.bloomRadius,
      settings.post.bloomThreshold
    );
    this._resizeBloom(width, height);

    const bloomed = vec4(distorted.rgb.add(this.bloomNode.rgb), 1.0);
    const toneMapped = renderOutput(bloomed);

    // Bake display-space sRGB into a texture once so gradeNode can run 3-tap CA
    // on tone-mapped pixels identically to EffectComposer's OutputPass → GradeShader.
    this._toneMappedTex = convertToTexture(toneMapped, null, null, {
      type: UnsignedByteType,
      depthBuffer: false,
      stencilBuffer: false,
      minFilter: LinearFilter,
      magFilter: LinearFilter
    });

    this.gradeUniforms = {
      uTime: uniform(0),
      uAberration: uniform(settings.post.chromaticAberration),
      uVignette: uniform(settings.post.vignette),
      uContrast: uniform(settings.post.contrast),
      uSaturation: uniform(settings.post.saturation),
      uTemperature: uniform(settings.post.temperature),
      uLift: uniform(settings.post.lift),
      uGain: uniform(settings.post.gain),
      uGrain: uniform(settings.post.grain),
      uFlashColor: uniform(new Color(1, 1, 1)),
      uFlashStrength: uniform(0)
    };

    this.pipeline.outputNode = gradeNode(this._toneMappedTex, this.gradeUniforms);

    this._cssW = size.x;
    this._cssH = size.y;
    this._pixelRatio = pixelRatio;
    this._clearColor = new Color();
  }

  _resizeBloom(pixelWidth, pixelHeight) {
    const capScale = Math.min(
      1,
      BLOOM_MAX_WIDTH / Math.max(1, pixelWidth),
      BLOOM_MAX_HEIGHT / Math.max(1, pixelHeight)
    );
    // BloomNode defaults _resolutionScale to 0.5 (mip 0 = half input size).
    this.bloomNode.setResolutionScale(0.5 * capScale);
  }

  /** Opaque linear eye-space depth for soft particles. */
  _renderDepth() {
    const gl = this.gl;
    const scene = this.scene;
    const camera = this.camera;

    const previousBackground = scene.background;
    const previousOverride = scene.overrideMaterial;
    const mask = camera.layers.mask;
    gl.getClearColor(this._clearColor);
    const previousAlpha = gl.getClearAlpha();

    scene.background = null;
    scene.overrideMaterial = this.depthMaterial;
    camera.layers.set(LAYER.WORLD);

    gl.setRenderTarget(this.depthTarget);
    gl.setClearColor(DEPTH_CLEAR, 1);
    gl.clear();
    gl.render(scene, camera);

    scene.background = previousBackground;
    scene.overrideMaterial = previousOverride;
    camera.layers.mask = mask;
    gl.setClearColor(this._clearColor, previousAlpha);
  }

  /** Screen-space refraction offsets from LAYER.DISTORTION. */
  _renderDistortion() {
    const gl = this.gl;
    const scene = this.scene;
    const camera = this.camera;

    const previousBackground = scene.background;
    const mask = camera.layers.mask;
    gl.getClearColor(this._clearColor);
    const previousAlpha = gl.getClearAlpha();

    scene.background = null;
    camera.layers.set(LAYER.DISTORTION);

    gl.setRenderTarget(this.distortionTarget);
    gl.setClearColor(DISTORTION_CLEAR, 0); // alpha 0 = no coverage (see DISTORTION_CLEAR)
    gl.clear();
    gl.render(scene, camera);

    scene.background = previousBackground;
    camera.layers.mask = mask;
    gl.setClearColor(this._clearColor, previousAlpha);
    gl.setRenderTarget(null);
  }

  /** Push editor values into the TSL pipeline uniforms. Called once per frame. */
  sync(elapsed, flash) {
    const post = settings.post;

    this.bloomNode.strength.value =
      post.enabled && post.bloomStrength > 0.001
        ? post.bloomStrength * BLOOM_STRENGTH_PARITY
        : 0;
    this.bloomNode.radius.value = post.bloomRadius;
    this.bloomNode.threshold.value = post.bloomThreshold;

    const u = this.gradeUniforms;
    u.uTime.value = elapsed;
    u.uAberration.value = post.enabled ? post.chromaticAberration + fxPost.aberration : 0;
    u.uVignette.value = post.enabled ? post.vignette : 0;
    u.uContrast.value = post.enabled ? post.contrast : 1;
    u.uSaturation.value = post.enabled ? post.saturation : 1;
    u.uTemperature.value = post.enabled ? post.temperature : 0;
    u.uLift.value = post.lift;
    u.uGain.value = post.gain;
    u.uGrain.value = post.enabled ? post.grain : 0;
    u.uFlashStrength.value = flash.strength;
    u.uFlashColor.value.copy(flash.color);

    this._uDistortionScale.value = post.enabled ? post.distortion : 0;
  }

  /**
   * Precompile pipelines asynchronously for `root` keyed to the scene pass target.
   *
   * @returns {Promise} resolves once all visible pipelines are compiled
   */
  async compileAsync(root = this.scene) {
    const previous = this.gl.getRenderTarget();
    if (this.scenePass.renderTarget) {
      this.gl.setRenderTarget(this.scenePass.renderTarget);
    }
    try {
      await this.gl.compileAsync(root, this.camera, this.scene);
    } finally {
      this.gl.setRenderTarget(previous);
    }
  }

  render() {
    this._renderDepth();
    this._renderDistortion();
    this.pipeline.render();
    this.gl.setRenderTarget(null);
  }

  setSize(width, height, pixelRatio) {
    if (
      width === this._cssW &&
      height === this._cssH &&
      Math.abs(pixelRatio - this._pixelRatio) < 1e-4
    ) {
      return;
    }
    this._cssW = width;
    this._cssH = height;
    this._pixelRatio = pixelRatio;

    const w = Math.max(2, Math.floor(width * pixelRatio));
    const h = Math.max(2, Math.floor(height * pixelRatio));
    const halfW = Math.max(2, Math.floor(w / 2));
    const halfH = Math.max(2, Math.floor(h / 2));

    this._resizeBloom(w, h);
    this.depthTarget.setSize(halfW, halfH);
    this.distortionTarget.setSize(halfW, halfH);
    frame.uResolution.value.set(w, h);
  }

  dispose() {
    this.depthTarget.dispose();
    this.distortionTarget.dispose();
    this.depthMaterial.dispose();
    this.bloomNode.dispose();
    this._toneMappedTex.renderTarget?.dispose();
    this._toneMappedTex.dispose();
    this.scenePass.dispose();
    this.pipeline.dispose();
  }
}
