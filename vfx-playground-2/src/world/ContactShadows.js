import {
  Group,
  Mesh,
  PlaneGeometry,
  OrthographicCamera,
  RenderTarget,
  LinearFilter,
  Vector2,
  Color
} from 'three';
import { QuadMesh, NodeMaterial, MeshBasicNodeMaterial } from 'three/webgpu';
import {
  Fn,
  texture,
  uniform,
  uv,
  positionView,
  float,
  vec2,
  vec4,
  clamp
} from 'three/tsl';
import { settings } from '../config/settings.js';
import { LAYER } from '../core/Layers.js';

/**
 * Soft contact shadows under the MOBA character.
 *
 * Renders the character's orthographic depth from below into a 256×256 target,
 * runs two separable 9-tap Gaussian blur passes via `QuadMesh`, and projects
 * the shadow onto a ground plane.
 */
export class ContactShadows {
  constructor(renderer, { size = 5.5, resolution = 256, height = 3.2, blur = 2.4 } = {}) {
    this.renderer = renderer;
    this.size = size;
    this.resolution = resolution;
    this.height = height;
    this.blurAmount = blur;

    this.group = new Group();
    this.group.position.y = 0.015;

    const rtOpts = { minFilter: LinearFilter, magFilter: LinearFilter, stencilBuffer: false };
    this.renderTarget = new RenderTarget(resolution, resolution, rtOpts);
    this.renderTarget.texture.generateMipmaps = false;
    this.renderTargetBlur = new RenderTarget(resolution, resolution, { ...rtOpts, depthBuffer: false });
    this.renderTargetBlur.texture.generateMipmaps = false;

    const planeGeometry = new PlaneGeometry(size, size).rotateX(Math.PI / 2);

    this._uOpacity = uniform(settings.environment.contactShadow);
    this._shadowTex = texture(this.renderTarget.texture);

    const planeMat = new MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      fog: false
    });
    planeMat.name = 'ContactShadowPlane';
    // Flip V to match top-down RenderTarget orientation on the +PI/2 rotated plane.
    planeMat.fragmentNode = Fn(() => {
      const pUv = uv();
      const s = this._shadowTex.sample(vec2(pUv.x, float(1.0).sub(pUv.y)));
      return vec4(s.rgb, s.a.mul(this._uOpacity));
    })();

    this.plane = new Mesh(planeGeometry, planeMat);
    // Flip face winding so the +PI/2 rotated plane faces +Y (upward).
    this.plane.scale.y = -1;
    this.plane.renderOrder = 1;
    this.plane.layers.set(LAYER.WORLD);
    this.group.add(this.plane);

    this.shadowCamera = new OrthographicCamera(-size / 2, size / 2, size / 2, -size / 2, 0, height);
    this.shadowCamera.rotation.x = Math.PI / 2;
    this.shadowCamera.layers.set(LAYER.CONTACT);
    this.group.add(this.shadowCamera);

    // Custom linear-depth-to-alpha material replacing MeshDepthMaterial (unsupported in WebGPU).
    const uDarkness = uniform(0.8);
    this.depthMaterial = new MeshBasicNodeMaterial({
      fog: false,
      depthTest: false,
      depthWrite: false
    });
    this.depthMaterial.name = 'ContactShadowDepth';
    this.depthMaterial.userData.darkness = uDarkness;
    this.depthMaterial.fragmentNode = Fn(() => {
      const zFrac = clamp(positionView.z.negate().div(float(height)), 0.0, 1.0);
      return vec4(0.0, 0.0, 0.0, float(1.0).sub(zFrac).mul(uDarkness));
    })();

    // Single reusable QuadMesh + 9-tap separable Gaussian blur matching Horizontal/VerticalBlurShader.
    this._blurInput = texture(this.renderTarget.texture);
    this._blurStep = uniform(new Vector2(0, 0));

    const blurFrag = Fn(() => {
      const baseUv = uv();
      const lo = vec2(0.0, 0.0);
      const hi = vec2(1.0, 1.0);
      const st = this._blurStep;
      const sum = this._blurInput.sample(baseUv).mul(0.1633).toVar();
      sum.addAssign(this._blurInput.sample(clamp(baseUv.sub(st.mul(4.0)), lo, hi)).mul(0.051));
      sum.addAssign(this._blurInput.sample(clamp(baseUv.sub(st.mul(3.0)), lo, hi)).mul(0.0918));
      sum.addAssign(this._blurInput.sample(clamp(baseUv.sub(st.mul(2.0)), lo, hi)).mul(0.12245));
      sum.addAssign(this._blurInput.sample(clamp(baseUv.sub(st), lo, hi)).mul(0.1531));
      sum.addAssign(this._blurInput.sample(clamp(baseUv.add(st), lo, hi)).mul(0.1531));
      sum.addAssign(this._blurInput.sample(clamp(baseUv.add(st.mul(2.0)), lo, hi)).mul(0.12245));
      sum.addAssign(this._blurInput.sample(clamp(baseUv.add(st.mul(3.0)), lo, hi)).mul(0.0918));
      sum.addAssign(this._blurInput.sample(clamp(baseUv.add(st.mul(4.0)), lo, hi)).mul(0.051));
      return sum;
    });

    this._blurMaterial = new NodeMaterial();
    this._blurMaterial.name = 'ContactShadowBlur';
    this._blurMaterial.depthTest = false;
    this._blurMaterial.depthWrite = false;
    this._blurMaterial.fragmentNode = blurFrag();

    this._blurQuad = new QuadMesh(this._blurMaterial);
    this._clearColor = new Color();
  }

  /** Keep the shadow catcher under the character. */
  setPosition(x, z) {
    this.group.position.x = x;
    this.group.position.z = z;
  }

  render(scene) {
    const gl = this.renderer.gl;
    const strength = settings.environment.contactShadow;
    this._uOpacity.value = strength;
    if (strength <= 0.001) return;

    const previousBackground = scene.background;
    const previousOverride = scene.overrideMaterial;
    const previousAutoClear = gl.autoClear;
    gl.getClearColor(this._clearColor);
    const previousAlpha = gl.getClearAlpha();

    scene.background = null;
    scene.overrideMaterial = this.depthMaterial;
    this.plane.visible = false;
    gl.autoClear = true;

    gl.setRenderTarget(this.renderTarget);
    gl.setClearColor(0x000000, 0);
    gl.clear();
    gl.render(scene, this.shadowCamera);

    scene.overrideMaterial = previousOverride;
    this._blur(this.blurAmount);
    this._blur(this.blurAmount * 0.35);
    gl.setClearColor(this._clearColor, previousAlpha);

    gl.setRenderTarget(null);
    gl.autoClear = previousAutoClear;
    scene.background = previousBackground;
    this.plane.visible = true;
  }

  _blur(amount) {
    const gl = this.renderer.gl;
    const step = amount / this.resolution;

    this._blurInput.value = this.renderTarget.texture;
    this._blurStep.value.set(step, 0);
    gl.setRenderTarget(this.renderTargetBlur);
    this._blurQuad.render(gl);

    this._blurInput.value = this.renderTargetBlur.texture;
    this._blurStep.value.set(0, step);
    gl.setRenderTarget(this.renderTarget);
    this._blurQuad.render(gl);
  }

  dispose() {
    this.renderTarget.dispose();
    this.renderTargetBlur.dispose();
    this.plane.geometry.dispose();
    this.plane.material.dispose();
    this.depthMaterial.dispose();
    this._blurMaterial.dispose();
  }
}
