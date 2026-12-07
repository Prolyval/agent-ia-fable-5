import {
  AnimationMixer,
  Color,
  DoubleSide,
  Group,
  MathUtils,
  Matrix4,
  Vector3
} from 'three';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import {
  Fn,
  If,
  uniform,
  varying,
  positionGeometry,
  positionLocal,
  normalView,
  positionViewDirection,
  materialColor,
  frontFacing,
  float,
  vec3,
  clamp,
  dot,
  max,
  mix,
  smoothstep
} from 'three/tsl';
import { clone as cloneRigged } from 'three/addons/utils/SkeletonUtils.js';

import { settings } from '../config/settings.js';
import { getColor } from '../utils/color.js';
import { safeNorm, safePow, softCapHDR } from '../shaders/tsl/common.js';
import { fbm3 } from '../shaders/tsl/noise.js';
import { LAYER } from '../core/Layers.js';
import { Ragdoll, collideRagdolls, stripNamespace } from './Ragdoll.js';

const LOWER_JOINTS = new Set([
  'Hips',
  'Spine',
  'LeftUpLeg',
  'LeftLeg',
  'LeftFoot',
  'LeftToeBase',
  'LeftToe_End',
  'RightUpLeg',
  'RightLeg',
  'RightFoot',
  'RightToeBase',
  'RightToe_End'
]);

const UPPER_JOINTS = new Set([
  'Hips',
  'Spine',
  'Spine1',
  'Spine2',
  'Neck',
  'Head',
  'HeadTop_End',
  'LeftShoulder',
  'LeftArm',
  'LeftForeArm',
  'LeftHand',
  'RightShoulder',
  'RightArm',
  'RightForeArm',
  'RightHand'
]);

const LOWER_CONTACTS = new Set([
  'Hips',
  'LeftUpLeg',
  'LeftLeg',
  'LeftFoot',
  'LeftToeBase',
  'LeftToe_End',
  'RightUpLeg',
  'RightLeg',
  'RightFoot',
  'RightToeBase',
  'RightToe_End'
]);

const UPPER_CONTACTS = new Set([
  'Spine2',
  'Neck',
  'Head',
  'HeadTop_End',
  'LeftShoulder',
  'LeftArm',
  'LeftForeArm',
  'LeftHand',
  'RightShoulder',
  'RightArm',
  'RightForeArm',
  'RightHand'
]);

const UP = /* @__PURE__ */ new Vector3(0, 1, 0);

const _cutNormal = /* @__PURE__ */ new Vector3();
const _cutNormalBind = /* @__PURE__ */ new Vector3();
const _cutNormalWorld = /* @__PURE__ */ new Vector3();
const _cutPoint = /* @__PURE__ */ new Vector3();
const _scratch = /* @__PURE__ */ new Vector3();
const _tmpColor = /* @__PURE__ */ new Color();

/** A node's transform relative to one of its ancestors (no world matrices required). */
function matrixRelativeTo(node, ancestor, out) {
  const chain = [];
  for (let current = node; current && current !== ancestor; current = current.parent) {
    chain.push(current);
  }

  out.identity();
  for (let i = chain.length - 1; i >= 0; i--) {
    chain[i].updateMatrix();
    out.multiply(chain[i].matrix);
  }
  return out;
}

/**
 * One rigged arena NPC enemy (WebGPU/TSL port): stands idling until killed by
 * a spell blast, hands its live skeleton pose directly to the PBD `Ragdoll`
 * solver, flashes on impact, tumbles outward, burns away via a procedural TSL
 * 3D-noise dissolve (`MeshStandardNodeMaterial` + `maskNode`), and is recycled
 * by `NpcField`.
 */
export class Dummy {
  /**
   * @param {object} options
   * @param {import('three').Object3D} options.source
   * @param {import('three').AnimationClip|null} options.clip
   * @param {number} options.scale
   * @param {{x: number, y: number, z: number}} options.offset
   * @param {number} options.forwardYaw
   * @param {import('../world/Environment.js').Environment} options.environment
   */
  constructor({ source, clip, scale, offset, forwardYaw, environment }) {
    this.environment = environment;
    this.forwardYaw = forwardYaw;
    this.facing = 0;
    /** 'alive' -> 'dead' -> 'burning' -> 'gone'. */
    this.state = 'alive';
    this.timer = 0;
    this.dissolve = 0;

    this._consumed = 0;
    this._corroded = 0;
    this._corrodeLook = null;
    this._flash = 0;
    this._flashColor = new Color('#ffffff');
    this._killEdgeColor = null;

    this.sliced = false;
    this._sunk = false;
    this.cutPoint = new Vector3();

    this.root = new Group();
    this.root.name = 'NpcEnemy';

    this._scale = scale;
    this.height = settings.npcs.height;
    this._localHeight = Math.max(1e-3, this.height / scale);
    this._base = new Vector3(-offset.x / scale, -offset.y / scale, -offset.z / scale);

    this._bindMatrix = new Matrix4();
    this._bindUp = new Vector3(0, 1, 0);
    this._bindBase = 0;
    this._bindHeight = 1;

    const model = cloneRigged(source);
    model.scale.setScalar(scale);
    model.position.set(offset.x, offset.y, offset.z);
    this.root.add(model);

    this._measureBind(model);
    this.parts = [this._makePart(model)];

    this.mixer = new AnimationMixer(this.model);
    this.action = clip ? this.mixer.clipAction(clip) : null;
    if (this.action) {
      this.action.play();
      this.action.time = Math.random() * this.action.getClip().duration;
      this.action.setEffectiveTimeScale(0.9 + Math.random() * 0.2);
    }
  }

  get model() {
    return this.parts[0].model;
  }

  get bones() {
    return this.parts[0].bones;
  }

  get alive() {
    return this.state === 'alive';
  }

  get finished() {
    return this.state === 'gone';
  }

  get position() {
    return this.root.position;
  }

  /* ------------------------------------------------------------------ */
  /* bind space measurement                                              */
  /* ------------------------------------------------------------------ */

  _measureBind(model) {
    let mesh = null;
    model.traverse((node) => {
      if (!node.isMesh && !node.isSkinnedMesh) return;
      node.updateMatrix();
      if (!mesh) mesh = node;
    });
    if (mesh) matrixRelativeTo(mesh, model, this._bindMatrix);

    const feet = this._toBindPlane(UP, this._base.y, this._bindUp);
    const head = this._toBindPlane(UP, this._base.y + this._localHeight, _scratch);
    this._bindBase = feet;
    this._bindHeight = Math.max(1e-4, head - feet);
  }

  _toBindPlane(normal, offset, out) {
    const e = this._bindMatrix.elements;
    out.set(
      e[0] * normal.x + e[1] * normal.y + e[2] * normal.z,
      e[4] * normal.x + e[5] * normal.y + e[6] * normal.z,
      e[8] * normal.x + e[9] * normal.y + e[10] * normal.z
    );
    const shifted = offset - (e[12] * normal.x + e[13] * normal.y + e[14] * normal.z);

    const length = out.length();
    if (length < 1e-9) {
      out.copy(normal);
      return offset;
    }
    out.multiplyScalar(1 / length);
    return shifted / length;
  }

  /* ------------------------------------------------------------------ */
  /* WebGPU / TSL material construction                                  */
  /* ------------------------------------------------------------------ */

  _makePart(model) {
    const part = {
      model,
      bones: new Map(),
      materials: [],
      uniforms: this._makeUniforms(),
      ragdoll: null,
      cutBone: null,
      rest: []
    };

    this._dress(part);

    model.traverse((node) => {
      if (!node.isBone) return;
      part.bones.set(node.name, node);
      const short = stripNamespace(node.name);
      if (short && !part.bones.has(short)) part.bones.set(short, node);
      part.rest.push({
        bone: node,
        position: node.position.clone(),
        quaternion: node.quaternion.clone()
      });
    });

    return part;
  }

  _restPose(part) {
    for (const entry of part.rest) {
      entry.bone.position.copy(entry.position);
      entry.bone.quaternion.copy(entry.quaternion);
    }
  }

  /** TSL `uniform()` nodes shared by every material on one body part. */
  _makeUniforms() {
    const look = settings.npcs.look;
    const cut = settings.npcs.slice;
    // Convert mesh-local vertex units into metres (works whether FBX vertices are cm or m).
    const vertexToMetres = this.height / Math.max(1e-4, this._bindHeight);
    return {
      uDissolve: uniform(0),
      uDetail: uniform(look.dissolveDetail * vertexToMetres),
      uEdgeWidth: uniform(look.edgeWidth),
      uEdgeColor: uniform(getColor(look.edgeColor).clone()),
      uEdgeEmissive: uniform(look.edgeEmissive),
      uRimColor: uniform(getColor(look.rimColor).clone()),
      uRimPower: uniform(look.rimPower),
      uRimEmissive: uniform(look.rimEmissive),
      uHitFlash: uniform(0),
      uHitFlashColor: uniform(new Color('#ffffff')),

      uCutSide: uniform(0),
      uCutNormal: uniform(new Vector3(0, 1, 0)),
      uCutOffset: uniform(0),
      uInteriorColor: uniform(getColor(cut.interiorColor).clone()),
      uInteriorEmissive: uniform(cut.interiorEmissive),
      uCutEdgeColor: uniform(getColor(cut.edgeColor).clone()),
      uCutEdgeEmissive: uniform(cut.edgeEmissive),
      uCutEdgeWidth: uniform(Math.max(1e-4, cut.edgeWidth * this._bindHeight))
    };
  }

  /**
   * Build the WebGPU `MeshStandardNodeMaterial` for an NPC body part:
   * - `maskNode`: bind-space cut plane + posed-space 3D fbm dissolve discard
   * - `maskShadowNode`: bind-space cut plane for shadow map pass (no MeshDepthMaterial)
   * - `colorNode`: PBR albedo with interior cross-section tint on back faces when cut
   * - `emissiveNode`: Fresnel silhouette rim + dissolve ember edge + kill hit flash
   */
  _createNodeMaterial(u) {
    const look = settings.npcs.look;
    const vBindPos = varying(positionGeometry, 'vNpcBindPos');

    const maskNodeFn = Fn(() => {
      const keep = float(1.0).toVar();
      If(u.uCutSide.notEqual(0.0), () => {
        const cutSide = dot(vBindPos, u.uCutNormal).sub(u.uCutOffset).mul(u.uCutSide);
        If(cutSide.lessThan(0.0), () => {
          keep.assign(0.0);
        });
      });
      If(keep.greaterThan(0.5).and(u.uDissolve.greaterThan(1e-4)), () => {
        const burn = clamp(fbm3(positionLocal.mul(u.uDetail)).mul(0.75).add(0.5), 0.0, 1.0);
        If(burn.lessThan(u.uDissolve), () => {
          keep.assign(0.0);
        });
      });
      return keep.greaterThan(0.5);
    });

    const maskShadowNodeFn = Fn(() => {
      const keep = float(1.0).toVar();
      If(u.uCutSide.notEqual(0.0), () => {
        const cutSide = dot(vBindPos, u.uCutNormal).sub(u.uCutOffset).mul(u.uCutSide);
        If(cutSide.lessThan(0.0), () => {
          keep.assign(0.0);
        });
      });
      return keep.greaterThan(0.5);
    });

    const colorNodeFn = Fn(() => {
      const col = materialColor.rgb.toVar();
      If(u.uCutSide.notEqual(0.0).and(frontFacing.not()), () => {
        col.assign(u.uInteriorColor);
      });
      return col;
    });

    const emissiveNodeFn = Fn(() => {
      const N = safeNorm(normalView);
      const V = safeNorm(positionViewDirection);
      const ndv = clamp(dot(N, V), 0.0, 1.0);

      const total = vec3(0.0).toVar();

      If(u.uCutSide.notEqual(0.0).and(frontFacing.not()), () => {
        total.addAssign(u.uInteriorColor.mul(u.uInteriorEmissive));
      });

      If(u.uCutSide.notEqual(0.0), () => {
        const cutSide = dot(vBindPos, u.uCutNormal).sub(u.uCutOffset).mul(u.uCutSide);
        const lip = float(1.0).sub(smoothstep(0.0, max(u.uCutEdgeWidth, float(1e-4)), cutSide));
        total.addAssign(u.uCutEdgeColor.mul(lip).mul(u.uCutEdgeEmissive));
      });

      If(frontFacing, () => {
        const rim = safePow(float(1.0).sub(ndv), u.uRimPower);
        const rimFade = float(1.0).sub(clamp(u.uDissolve.mul(1.2), 0.0, 0.75));
        total.addAssign(u.uRimColor.mul(rim).mul(u.uRimEmissive).mul(rimFade));
      });

      If(u.uDissolve.greaterThan(1e-4), () => {
        const burn = clamp(fbm3(positionLocal.mul(u.uDetail)).mul(0.75).add(0.5), 0.0, 1.0);
        const edge = float(1.0).sub(
          smoothstep(0.0, max(float(1e-4), u.uEdgeWidth), burn.sub(u.uDissolve))
        );
        const hotCol = mix(u.uEdgeColor, vec3(1.0, 0.92, 0.72), edge.mul(edge).mul(0.5));
        total.addAssign(hotCol.mul(edge).mul(u.uEdgeEmissive));
      });

      If(u.uHitFlash.greaterThan(1e-4), () => {
        const flashRim = float(0.45).add(safePow(float(1.0).sub(ndv), float(1.8)).mul(0.85));
        total.addAssign(u.uHitFlashColor.mul(u.uHitFlash).mul(flashRim));
      });

      return softCapHDR(total, float(2.8), float(0.35));
    });

    const mat = new MeshStandardNodeMaterial({
      name: 'NpcEnemy',
      color: getColor(look.color).clone(),
      roughness: look.roughness,
      metalness: look.metalness,
      side: DoubleSide
    });
    mat.maskNode = maskNodeFn();
    mat.maskShadowNode = maskShadowNodeFn();
    mat.colorNode = colorNodeFn();
    mat.emissiveNode = emissiveNodeFn();
    return mat;
  }

  _dress(part) {
    const converted = new Map();

    part.model.traverse((node) => {
      if (!node.isMesh && !node.isSkinnedMesh) return;

      node.castShadow = true;
      node.receiveShadow = true;
      node.frustumCulled = false;
      node.layers.set(LAYER.WORLD);

      const source = Array.isArray(node.material) ? node.material : [node.material];
      const result = source.map((material) => {
        if (converted.has(material)) return converted.get(material);

        const standard = this._createNodeMaterial(part.uniforms);
        this.environment.registerShadowCaster(standard);

        material?.dispose();
        converted.set(material, standard);
        part.materials.push(standard);
        return standard;
      });

      node.material = Array.isArray(node.material) ? result : result[0];
    });
  }

  _syncMaterials() {
    const look = settings.npcs.look;
    const cut = settings.npcs.slice;
    const eaten = this._corrodeLook;
    const stain = eaten ? this._corroded : 0;

    for (const part of this.parts) {
      for (const material of part.materials) {
        material.color.copy(getColor(look.color));
        material.roughness = look.roughness;
        material.metalness = look.metalness;
        if (stain > 0) material.color.lerp(getColor(eaten.color), stain);
      }

      const u = part.uniforms;
      u.uRimColor.value.copy(getColor(look.rimColor));
      u.uRimPower.value = look.rimPower;
      u.uRimEmissive.value = look.rimEmissive;
      u.uEdgeColor.value.copy(this._killEdgeColor ?? getColor(look.edgeColor));
      u.uEdgeEmissive.value = look.edgeEmissive;

      if (stain > 0) {
        u.uRimColor.value.lerp(getColor(eaten.rimColor), stain);
        u.uRimEmissive.value = MathUtils.lerp(look.rimEmissive, eaten.rimEmissive, stain);
        u.uEdgeColor.value.lerp(getColor(eaten.edgeColor), stain);
        u.uEdgeEmissive.value = MathUtils.lerp(look.edgeEmissive, eaten.edgeEmissive, stain);
      }

      u.uEdgeWidth.value =
        stain > 0 ? MathUtils.lerp(look.edgeWidth, eaten.edgeWidth, stain) : look.edgeWidth;
      const vertexToMetres = this.height / Math.max(1e-4, this._bindHeight);
      u.uDetail.value = look.dissolveDetail * vertexToMetres;
      u.uDissolve.value = this.dissolve;
      u.uHitFlash.value = this._flash;
      u.uHitFlashColor.value.copy(this._flashColor);

      u.uInteriorColor.value.copy(getColor(cut.interiorColor));
      u.uInteriorEmissive.value = cut.interiorEmissive;
      u.uCutEdgeColor.value.copy(getColor(cut.edgeColor));
      u.uCutEdgeEmissive.value = cut.edgeEmissive;
    }
  }

  _castShadows(on) {
    for (const part of this.parts) {
      part.model.traverse((node) => {
        if (node.isMesh || node.isSkinnedMesh) node.castShadow = on;
      });
    }
  }

  /* ------------------------------------------------------------------ */
  /* lifecycle                                                           */
  /* ------------------------------------------------------------------ */

  /** Stand the NPC up at `(x, 0, z)` facing `yaw`, alive and intact. */
  place(x, z, yaw) {
    while (this.parts.length > 1) this._disposePart(this.parts.pop());

    this.sliced = false;
    this._sunk = false;
    const part = this.parts[0];
    part.ragdoll = null;
    part.cutBone = null;
    part.uniforms.uCutSide.value = 0;
    this._castShadows(true);
    this._restPose(part);

    this.root.position.set(x, 0, z);
    this.facing = yaw;
    this.root.rotation.y = yaw - this.forwardYaw;
    this.root.visible = true;

    this.state = 'alive';
    this.timer = 0;
    this.dissolve = 0;
    this._consumed = 0;
    this._corroded = 0;
    this._corrodeLook = null;
    this._flash = 0;
    this._flashColor.set('#ffffff');
    this._killEdgeColor = null;

    if (this.action) {
      this.action.reset();
      this.action.play();
      this.action.time = Math.random() * this.action.getClip().duration;
    }
    this._syncMaterials();
    return this;
  }

  /** Trigger a brief emissive hit flash. */
  flash(color = '#ffffff', intensity = settings.npcs.hit.flashIntensity) {
    if (color?.isColor) this._flashColor.copy(color);
    else if (color) this._flashColor.set(color);
    else this._flashColor.set('#ffffff');
    this._flash = Math.max(this._flash, MathUtils.clamp(intensity, 0, 3.0));
  }

  /**
   * Kill this NPC, hand its live pose to the PBD ragdoll solver, throw it along
   * horizontal unit `(x, z)`, and trigger a brief hit flash.
   *
   * @param {number} x
   * @param {number} z
   * @param {{impulse: number, lift: number, spin: number}} force
   * @param {boolean|{slice?: boolean, flashColor?: string|Color, flashIntensity?: number}} [options]
   * @returns {boolean} false if already dead
   */
  kill(x, z, force, options = false) {
    if (!this.alive) return false;

    const opts = typeof options === 'boolean' ? { slice: options } : (options ?? {});
    const slice = Boolean(opts.slice);

    this.state = 'dead';
    this.timer = 0;

    // Brief hit flash + spell-tinted dissolve ember edge
    const flashIntensity = opts.flashIntensity ?? settings.npcs.hit.flashIntensity;
    this.flash(opts.flashColor ?? '#ffffff', flashIntensity);
    if (opts.flashColor) {
      if (opts.flashColor.isColor) _tmpColor.copy(opts.flashColor);
      else _tmpColor.set(opts.flashColor);
      this._killEdgeColor = getColor(settings.npcs.look.edgeColor)
        .clone()
        .lerp(_tmpColor, 0.45);
    }

    this.mixer.stopAllAction();
    this.root.updateWorldMatrix(true, true);

    if (slice && settings.npcs.slice.enabled && this._cut(x, z)) {
      const cut = settings.npcs.slice;
      this._fall(this.parts[0], x, z, force, cut.lower, LOWER_JOINTS, LOWER_CONTACTS);
      this._fall(this.parts[1], x, z, force, cut.upper, UPPER_JOINTS, UPPER_CONTACTS);
      this.parts[1].ragdoll?.displace(
        _cutNormalWorld.x * cut.separation,
        _cutNormalWorld.y * cut.separation,
        _cutNormalWorld.z * cut.separation
      );
      const split = Math.max(0, cut.split);
      if (split > 0) {
        this.parts[1].ragdoll?.shove(x * split, 0, z * split);
        this.parts[0].ragdoll?.shove(-x * split, 0, -z * split);
      }
      this._syncMaterials();
      return true;
    }

    this._fall(this.parts[0], x, z, force, null, null, null);
    this._syncMaterials();
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* external force & dissolve hooks                                     */
  /* ------------------------------------------------------------------ */

  bodyPoint(out) {
    return this.parts[0].ragdoll?.centre(out) ?? null;
  }

  bodyVelocity(out) {
    return this.parts[0].ragdoll?.velocity(out) ?? null;
  }

  carry(field, grab, grabY, buoyancy = 0) {
    for (const part of this.parts) {
      if (!part.ragdoll) continue;
      part.ragdoll.buoyancy = buoyancy;
      part.ragdoll.steer(field, grab, grabY);
    }
  }

  sink(depth) {
    const floor = -Math.max(0, depth);
    for (const part of this.parts) {
      if (part.ragdoll) part.ragdoll.floor = Math.min(part.ragdoll.floor, floor);
    }
    if (this._sunk) return;
    const hips = this.bodyPoint(_scratch);
    if (!hips || hips.y > -0.25) return;
    this._sunk = true;
    this._castShadows(false);
  }

  release() {
    for (const part of this.parts) {
      if (part.ragdoll) part.ragdoll.buoyancy = 0;
    }
    const hips = this.bodyPoint(_scratch);
    if (hips && hips.y < 0) return;
    for (const part of this.parts) {
      if (part.ragdoll) part.ragdoll.floor = 0;
    }
  }

  consume(amount) {
    if (this.state === 'alive' || this.state === 'gone') return this._consumed;

    const want = amount < 0 ? 0 : amount > 1 ? 1 : amount;
    if (want <= this._consumed) return this._consumed;
    this._consumed = want;

    if (this.state === 'dead') {
      this.state = 'burning';
      this.timer = 0;
      this._castShadows(false);
    }

    this.dissolve = Math.max(this.dissolve, this._consumed);
    return this._consumed;
  }

  corrode(amount, look) {
    if (this.state === 'gone') return this._corroded;
    const want = amount < 0 ? 0 : amount > 1 ? 1 : amount;
    this._corrodeLook = look;
    if (want > this._corroded) this._corroded = want;
    return this._corroded;
  }

  _fall(part, x, z, force, weights, joints, contacts) {
    const ragdoll = new Ragdoll(part.bones, { include: joints, collide: contacts });
    if (!ragdoll.valid) {
      console.warn('[Dummy] no ragdoll could be built from this rig — the body will not fall');
      return;
    }

    part.ragdoll = ragdoll;
    ragdoll.strike(
      x,
      z,
      weights
        ? {
            impulse: force.impulse * weights.impulse,
            lift: force.lift * weights.lift,
            spin: force.spin * weights.spin
          }
        : force
    );
  }

  _cut(x, z) {
    const cut = settings.npcs.slice;
    const yaw = this.root.rotation.y;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const dirX = x * cos - z * sin;
    const dirZ = x * sin + z * cos;

    const tilt = MathUtils.degToRad(cut.tilt);
    _cutNormal.set(-dirX * Math.sin(tilt), Math.cos(tilt), -dirZ * Math.sin(tilt)).normalize();

    _cutPoint.copy(this._base);
    _cutPoint.y += MathUtils.clamp(cut.height, 0.05, 0.95) * this._localHeight;
    const bindOffset = this._toBindPlane(_cutNormal, _cutNormal.dot(_cutPoint), _cutNormalBind);

    const upper = cloneRigged(this.parts[0].model);
    this.root.add(upper);
    this.parts.push(this._makePart(upper));
    this.root.updateWorldMatrix(true, true);

    for (const [index, part] of this.parts.entries()) {
      const u = part.uniforms;
      u.uCutSide.value = index === 0 ? -1 : 1;
      u.uCutNormal.value.copy(_cutNormalBind);
      u.uCutOffset.value = bindOffset;
      u.uCutEdgeWidth.value = Math.max(1e-4, cut.edgeWidth * this._bindHeight);
      part.cutBone = part.bones.get('Spine') ?? part.bones.get('Hips') ?? null;
    }

    this.sliced = true;

    const waist = this.parts[0].cutBone;
    if (waist) waist.getWorldPosition(this.cutPoint);
    else this.cutPoint.copy(this.root.position).setY(cut.height * this.height);
    _cutNormalWorld.copy(_cutNormal).applyAxisAngle(UP, yaw);

    return true;
  }

  update(dt, watch = null) {
    if (this.state === 'gone') return;

    if (this._flash > 0 && dt > 0) {
      const decay = Math.max(0.03, settings.npcs.hit.flashDuration);
      this._flash *= Math.exp(-dt / decay);
      if (this._flash < 0.005) this._flash = 0;
    }

    const config = settings.npcs;

    if (this.state === 'alive') {
      if (config.watch && watch) this._turnToward(watch, dt);
      this.mixer.timeScale = settings.global.animationSpeed;
      this.mixer.update(dt);
      this._syncMaterials();
      return;
    }

    for (const part of this.parts) part.ragdoll?.update(dt);
    if (this.sliced && collideRagdolls(this.parts[0].ragdoll, this.parts[1]?.ragdoll)) {
      for (const part of this.parts) {
        if (!part.ragdoll?.asleep) part.ragdoll?.repose();
      }
    }

    this.timer += dt;

    if (this.state === 'dead') {
      if (this.timer >= config.corpseTime) {
        this.state = 'burning';
        this.timer = 0;
        this._castShadows(false);
      }
      this._syncMaterials();
      return;
    }

    this.dissolve = Math.max(this._consumed, this.timer / Math.max(0.05, config.dissolveTime));
    this._syncMaterials();
    if (this.dissolve < 1.05 && this._consumed < 1) return;

    this.state = 'gone';
    this.root.visible = false;
  }

  _turnToward(target, dt) {
    if (dt <= 0) return;
    const yaw = Math.atan2(target.x - this.root.position.x, target.z - this.root.position.z);
    const delta = MathUtils.euclideanModulo(yaw - this.facing + Math.PI, Math.PI * 2) - Math.PI;
    const rate = MathUtils.clamp(settings.npcs.turnRate, 1e-6, 1);
    this.facing += delta * (1 - Math.pow(rate, dt));
    this.root.rotation.y = this.facing - this.forwardYaw;
  }

  _disposePart(part) {
    part.model.traverse((node) => {
      if (node.isSkinnedMesh) node.skeleton?.dispose();
    });
    for (const material of part.materials) material.dispose();
    part.materials.length = 0;
    part.bones.clear();
    part.ragdoll = null;
    part.model.parent?.remove(part.model);
  }

  dispose() {
    this.mixer.stopAllAction();
    this.action = null;
    for (const part of this.parts) this._disposePart(part);
    this.parts.length = 0;
    this.root.parent?.remove(this.root);
  }
}
