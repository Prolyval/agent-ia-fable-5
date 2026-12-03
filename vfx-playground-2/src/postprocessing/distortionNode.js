import { Fn, uv, clamp, vec2 } from 'three/tsl';

/**
 * TSL screen-space refraction pass reading the half-res `LAYER.DISTORTION` buffer.
 *
 * Faithful 1:1 port of `DistortionShader.js`: RG encodes the offset around 0.5,
 * B stores strength and A stores coverage mask.
 *
 * @param {import('three/webgpu').TextureNode} sceneTexNode `scenePass.getTextureNode('output')`
 * @param {import('three/webgpu').TextureNode} distortionTexNode `texture(distortionTarget.texture)`
 * @param {import('three/webgpu').UniformNode} uScale scalar distortion strength uniform
 */
export function distortionNode(sceneTexNode, distortionTexNode, uScale) {
  return Fn(() => {
    const baseUv = uv();
    const d = distortionTexNode.sample(baseUv);
    const rawOffset = d.rg.sub(0.5).mul(2.0).mul(d.b).mul(d.a).mul(uScale);
    // QuadMesh uv().y is top-down (0 = top, 1 = bottom), opposite of legacy WebGL
    // DistortionShader bottom-up vUv.y, so negate Y for vertical refraction parity.
    const offset = vec2(rawOffset.x, rawOffset.y.negate());
    const warpedUv = clamp(baseUv.add(offset), vec2(0.0), vec2(1.0));
    return sceneTexNode.sample(warpedUv);
  })();
}
