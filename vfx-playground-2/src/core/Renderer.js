import {
  PCFShadowMap,
  ACESFilmicToneMapping,
  SRGBColorSpace,
  Vector2
} from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { settings } from '../config/settings.js';

/**
 * Thin wrapper around WebGPURenderer (with automatic WebGL2 fallback) that owns
 * canvas sizing, pixel-ratio budgeting, backend reporting, and render-quality knobs.
 *
 * Pass `?backend=webgl` (or `?backend=webgl2`) in the URL to force the WebGL2 fallback,
 * `?msaa=0` to turn off 4x MSAA.
 */
export class Renderer {
  constructor(canvas) {
    const params = new URLSearchParams(window.location.search);
    const backendParam = params.get('backend');
    const forceWebGL = backendParam === 'webgl' || backendParam === 'webgl2';

    this.gl = new WebGPURenderer({
      canvas,
      antialias: params.get('msaa') !== '0', // ?msaa=0 disables 4x MSAA on the scene pass
      powerPreference: 'high-performance',
      stencil: false,
      alpha: false,
      forceWebGL
    });

    this._renderScale = 1.0;
    this._size = new Vector2();
    this._initialized = false;
    this.backend = null;

    this.gl.setPixelRatio(this.targetPixelRatio());
    this.gl.setSize(window.innerWidth, window.innerHeight, false);

    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = PCFShadowMap;
    // Note: WebGPURenderer does not expose shadowMap.autoUpdate; per-light
    // shadow caching is configured on Environment.sun.shadow.autoUpdate = false.

    // Tone mapping + sRGB conversion are executed once inside RenderPipeline via
    // renderOutput(), which reads these properties from the renderer.
    this.gl.toneMapping = ACESFilmicToneMapping;
    this.gl.toneMappingExposure = settings.post.exposure;
    this.gl.outputColorSpace = SRGBColorSpace;

    this.gl.info.autoReset = false;

    this._onResize = null;
  }

  /**
   * Initialize the WebGPU (or WebGL2 fallback) backend. Must be awaited before
   * creating PMREM textures, calling `getMaxAnisotropy()`, compiling, or rendering.
   */
  async init() {
    if (this._initialized) return this.backend;
    await this.gl.init();
    this._initialized = true;
    this.backend = this.gl.backend?.isWebGPUBackend ? 'webgpu' : 'webgl2';
    window.__backend = this.backend;
    console.log(`[Renderer] backend=${this.backend}`);
    return this.backend;
  }

  /** Maximum supported texture anisotropy (call only after `await init()`). */
  getMaxAnisotropy() {
    return this.gl.getMaxAnisotropy?.() ?? 8;
  }

  /** Cap the pixel ratio: 4K + heavy transparency is not worth the fill rate. */
  targetPixelRatio() {
    return Math.min(window.devicePixelRatio || 1, 1.75) * this._renderScale;
  }

  get renderScale() {
    return this._renderScale;
  }

  /**
   * Adjust internal render scale (0.6..1.0) without altering CSS canvas layout,
   * resizing the drawing buffer and all dependent render targets cleanly.
   */
  setRenderScale(scale) {
    const clamped = Math.max(0.6, Math.min(1.0, scale));
    if (Math.abs(clamped - this._renderScale) < 1e-4) return false;
    this._renderScale = clamped;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const pr = this.targetPixelRatio();
    this.gl.setPixelRatio(pr);
    this.gl.setSize(w, h, false);
    this._onResize?.(w, h, pr);
    return true;
  }

  get domElement() {
    return this.gl.domElement;
  }

  get size() {
    return this.gl.getSize(this._size);
  }

  onResize(callback) {
    this._onResize = callback;
    window.addEventListener('resize', this.handleResize, { passive: true });
  }

  handleResize = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.gl.setPixelRatio(this.targetPixelRatio());
    this.gl.setSize(w, h, false);
    this._onResize?.(w, h, this.gl.getPixelRatio());
  };

  /** Called once per frame before rendering so the editor can drive exposure. */
  syncSettings() {
    this.gl.toneMappingExposure = settings.post.exposure;
  }

  dispose() {
    window.removeEventListener('resize', this.handleResize);
    this.gl.dispose();
  }
}
