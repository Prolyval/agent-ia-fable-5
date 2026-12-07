import {
  PerspectiveCamera,
  RenderTarget,
  HalfFloatType,
  LinearFilter,
  Matrix4,
  Vector2,
  Vector3,
  Color
} from 'three';
import { QuadMesh, NodeMaterial } from 'three/webgpu';
import { Fn, texture, uniform, uv, clamp, vec2 } from 'three/tsl';
import { LAYER } from '../core/Layers.js';

// Matches 960x540 half-res captures 1:1 (480x270) while trimming 44% fill at 720p/1080p.
const MAX_WIDTH = 480;
const MAX_HEIGHT = 270;

// Top-down RenderTarget UV bias: NDC y=+1 (top of mirrored camera image) -> v=0,
// NDC y=-1 (bottom) -> v=1, matching WebGPU & TSL TextureNode RT convention on both backends.
const _bias = new Matrix4().set(
  0.5,  0.0, 0.0, 0.5,
  0.0, -0.5, 0.0, 0.5,
  0.0,  0.0, 0.5, 0.5,
  0.0,  0.0, 0.0, 1.0
);

const _camPos = new Vector3();
const _camDir = new Vector3();
const _camUp = new Vector3();
const _lookAt = new Vector3();

/**
 * Half-resolution blurred planar reflection pass for the polished y = 0 floor.
 *
 * Uses a right-handed camera mirrored across y = 0 (no triangle winding flip,
 * no clipping-plane shader recompiles) projected directly via `uReflectionMatrix`.
 * An anisotropic separable blur (stronger vertically than horizontally) mimics
 * glossy marble specular elongation of candles, runes, and spells cheaply.
 */
export class PlanarReflection {
  constructor(renderer) {
    this.renderer = renderer;
    this.gl = renderer.gl;

    const size = this.gl.getSize(new Vector2());
    const pr = this.gl.getPixelRatio();
    const { w, h } = this._targetDims(size.x, size.y, pr);

    const opts = {
      type: HalfFloatType,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      depthBuffer: true,
      stencilBuffer: false
    };

    this.targetA = new RenderTarget(w, h, opts);
    this.targetA.texture.generateMipmaps = false;

    this.targetB = new RenderTarget(w, h, {
      ...opts,
      depthBuffer: false
    });
    this.targetB.texture.generateMipmaps = false;

    this.reflectCamera = new PerspectiveCamera();
    this.reflectCamera.layers.enable(LAYER.WORLD);
    this.reflectCamera.layers.enable(LAYER.VFX);

    this.textureMatrix = new Matrix4();
    this.uniforms = {
      uReflectionMap: texture(this.targetA.texture),
      uReflectionMatrix: uniform(this.textureMatrix)
    };

    // Dedicated QuadMesh for 7-tap linear HDR separable Gaussian blur
    this._tDiffuse = texture(this.targetA.texture);
    this._uStep = uniform(new Vector2(1 / w, 0));

    const blurFrag = Fn(() => {
      const baseUv = uv();
      const lo = vec2(0.001, 0.001);
      const hi = vec2(0.999, 0.999);
      const s1 = this._uStep.mul(1.384615);
      const s2 = this._uStep.mul(3.230769);

      const sum = this._tDiffuse.sample(baseUv).mul(0.227027).toVar();
      sum.addAssign(this._tDiffuse.sample(clamp(baseUv.add(s1), lo, hi)).mul(0.316216));
      sum.addAssign(this._tDiffuse.sample(clamp(baseUv.sub(s1), lo, hi)).mul(0.316216));
      sum.addAssign(this._tDiffuse.sample(clamp(baseUv.add(s2), lo, hi)).mul(0.07027));
      sum.addAssign(this._tDiffuse.sample(clamp(baseUv.sub(s2), lo, hi)).mul(0.07027));
      return sum;
    });

    this._blurMaterial = new NodeMaterial();
    this._blurMaterial.name = 'PlanarReflectionBlur';
    this._blurMaterial.depthTest = false;
    this._blurMaterial.depthWrite = false;
    this._blurMaterial.fragmentNode = blurFrag();

    this._blurQuad = new QuadMesh(this._blurMaterial);

    this._width = w;
    this._height = h;
    this._clearColor = new Color();
    this._prevObjects = [];
    this._prevStates = [];
  }

  _targetDims(cssWidth, cssHeight, pixelRatio) {
    const adaptiveCap = Math.min(1, pixelRatio);
    const maxW = Math.max(64, Math.floor(MAX_WIDTH * adaptiveCap));
    const maxH = Math.max(64, Math.floor(MAX_HEIGHT * adaptiveCap));
    const rawW = Math.max(64, Math.floor(cssWidth * pixelRatio * 0.5));
    const rawH = Math.max(64, Math.floor(cssHeight * pixelRatio * 0.5));
    const scale = Math.min(1, maxW / rawW, maxH / rawH);
    return {
      w: Math.max(64, Math.floor(rawW * scale)),
      h: Math.max(64, Math.floor(rawH * scale))
    };
  }

  setSize(cssWidth, cssHeight, pixelRatio) {
    const { w, h } = this._targetDims(cssWidth, cssHeight, pixelRatio);
    if (w === this._width && h === this._height) return;
    this._width = w;
    this._height = h;
    this.targetA.setSize(w, h);
    this.targetB.setSize(w, h);
  }

  /**
   * Render the mirrored scene into `targetA` and blur it for glossy marble reflections.
   *
   * @param {THREE.Scene} scene
   * @param {THREE.PerspectiveCamera} mainCamera
   * @param {THREE.Object3D[]} [hiddenObjects] objects hidden during the reflection draw (e.g. the floor)
   */
  render(scene, mainCamera, hiddenObjects = []) {
    const gl = this.gl;

    // Mirror mainCamera across y = 0 while keeping right-handed basis:
    //   pos' = (x, -y, z), forward' = (fx, -fy, fz), up' = (-ux, uy, -uz)
    mainCamera.updateMatrixWorld();
    _camPos.setFromMatrixPosition(mainCamera.matrixWorld);
    mainCamera.getWorldDirection(_camDir);
    _camUp.set(0, 1, 0).applyQuaternion(mainCamera.quaternion);

    const rc = this.reflectCamera;
    rc.fov = mainCamera.fov;
    rc.aspect = mainCamera.aspect;
    rc.near = mainCamera.near;
    rc.far = mainCamera.far;
    rc.projectionMatrix.copy(mainCamera.projectionMatrix);
    rc.projectionMatrixInverse.copy(mainCamera.projectionMatrixInverse);

    rc.position.set(_camPos.x, -_camPos.y, _camPos.z);
    rc.up.set(-_camUp.x, _camUp.y, -_camUp.z).normalize();
    _lookAt.set(
      rc.position.x + _camDir.x,
      rc.position.y - _camDir.y,
      rc.position.z + _camDir.z
    );
    rc.lookAt(_lookAt);
    rc.updateMatrixWorld(true);
    rc.matrixWorldInverse.copy(rc.matrixWorld).invert();

    // Project floor world position directly into top-down reflection texture UV
    this.textureMatrix
      .copy(_bias)
      .multiply(rc.projectionMatrix)
      .multiply(rc.matrixWorldInverse);

    // Hide the floor (and any excluded helpers) for the mirror capture
    const prevObjects = this._prevObjects;
    const prevStates = this._prevStates;
    prevObjects.length = 0;
    prevStates.length = 0;
    for (let i = 0; i < hiddenObjects.length; i++) {
      const obj = hiddenObjects[i];
      if (!obj) continue;
      prevObjects.push(obj);
      prevStates.push(obj.visible);
      obj.visible = false;
    }

    const prevTarget = gl.getRenderTarget();
    const prevAutoClear = gl.autoClear;
    gl.getClearColor(this._clearColor);
    const prevAlpha = gl.getClearAlpha();

    gl.autoClear = true;
    gl.setRenderTarget(this.targetA);
    gl.setClearColor(0x03060f, 1);
    gl.clear();
    gl.render(scene, rc);

    // Restore visibility immediately
    for (let i = 0; i < prevObjects.length; i++) {
      prevObjects[i].visible = prevStates[i];
    }

    // Two-pass anisotropic separable blur (horizontal gentle, vertical elongated)
    const invW = 1 / this._width;
    const invH = 1 / this._height;

    this._tDiffuse.value = this.targetA.texture;
    this._uStep.value.set(invW * 0.85, 0);
    gl.setRenderTarget(this.targetB);
    this._blurQuad.render(gl);

    this._tDiffuse.value = this.targetB.texture;
    this._uStep.value.set(0, invH * 2.1);
    gl.setRenderTarget(this.targetA);
    this._blurQuad.render(gl);

    // Second pass for smooth glossy floor specular elongation
    this._tDiffuse.value = this.targetA.texture;
    this._uStep.value.set(invW * 0.65, 0);
    gl.setRenderTarget(this.targetB);
    this._blurQuad.render(gl);

    this._tDiffuse.value = this.targetB.texture;
    this._uStep.value.set(0, invH * 3.0);
    gl.setRenderTarget(this.targetA);
    this._blurQuad.render(gl);

    gl.setClearColor(this._clearColor, prevAlpha);
    gl.autoClear = prevAutoClear;
    gl.setRenderTarget(prevTarget);
  }

  dispose() {
    this.targetA.dispose();
    this.targetB.dispose();
    this._blurMaterial.dispose();
  }
}
