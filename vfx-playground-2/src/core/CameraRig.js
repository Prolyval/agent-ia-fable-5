import { PerspectiveCamera, Vector3, MathUtils, MOUSE, TOUCH } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { settings } from '../config/settings.js';
import { clamp, damp } from '../utils/math.js';
import { LAYER } from './Layers.js';

const _dir = new Vector3();
const _desiredTarget = new Vector3();

/**
 * Camera rig supporting both the fixed **showcase** preset and the third-person
 * MOBA orbit rig.
 *
 * - In showcase mode (`showcase = true`), the camera starts at the front
 *   preset and is then free: left-drag orbits,
 *   right-drag pans, the wheel zooms, R (or double-click) snaps back to the
 *   preset. `locked = true` (set for `?shot=` captures) pins it to the preset
 *   so captures stay pixel-identical.
 * - In MOBA mode (`showcase = false`), OrbitControls owns right-drag orbiting,
 *   the wheel drives `settings.camera.distance`, and the rig gently frames
 *   active casts.
 */
export class CameraRig {
  constructor(domElement) {
    this.showcase = true;

    this.camera = new PerspectiveCamera(
      settings.camera.showcaseFov,
      window.innerWidth / window.innerHeight,
      0.1,
      400
    );
    this.camera.position.set(-6.5, 6.0, 9.5);
    this.camera.layers.enable(LAYER.VFX);

    this.controls = new OrbitControls(this.camera, domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.075;
    this.controls.enablePan = false;
    this.controls.enableZoom = false; // the wheel drives `settings.camera.distance` instead
    this.controls.minPolarAngle = settings.camera.minPolar;
    this.controls.maxPolarAngle = settings.camera.maxPolar;
    this.controls.rotateSpeed = 0.65;

    // Free the left button for casting.
    this.controls.mouseButtons = { LEFT: null, MIDDLE: null, RIGHT: MOUSE.ROTATE };
    this.controls.touches = { ONE: null, TWO: TOUCH.DOLLY_ROTATE };

    this.anchor = new Vector3(0, 0, 0); // the character
    this.focus = new Vector3(0, 0, 0); // point of interest (ability head)
    this.focusWeight = 0;
    this.shakeOffset = new Vector3();
    this.shakeRoll = 0;

    // Saved caster third-person orbit position (behind & above the caster,
    // framing both the character and a full 10 m-wide spell ahead at 8..14 m).
    this._mobaPosition = new Vector3(2.6, 7.6, 13.8);
    this._mobaTarget = new Vector3(0, settings.camera.targetHeight, 0);

    this.controls.target.copy(this._mobaTarget);
    this.controls.update();

    this.distance = settings.camera.distance;

    this.domElement = domElement;
    this._onWheel = this._onWheel.bind(this);
    domElement.addEventListener('wheel', this._onWheel, { passive: false });

    /** Pin the showcase camera to the preset (deterministic captures). */
    this.locked = false;

    // Free orbit around the arena for showcase mode: every button is camera
    // control here, because shots are cast with the number keys.
    this.showcaseControls = new OrbitControls(this.camera, domElement);
    const sc = this.showcaseControls;
    sc.enableDamping = true;
    sc.dampingFactor = 0.08;
    sc.enablePan = true;
    sc.screenSpacePanning = true;
    sc.enableZoom = true;
    sc.zoomSpeed = 0.9;
    sc.rotateSpeed = 0.6;
    sc.minDistance = 2.5;
    sc.maxDistance = 70;
    sc.minPolarAngle = 0.05;
    sc.maxPolarAngle = Math.PI * 0.495; // stay above the floor
    sc.mouseButtons = { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN };
    sc.touches = { ONE: TOUCH.ROTATE, TWO: TOUCH.DOLLY_PAN };
    sc.enabled = false;
    this._lastShake = new Vector3();
    this._onDblClick = () => this.resetShowcaseView();
    domElement.addEventListener('dblclick', this._onDblClick);

    this.setShowcase(true);
    this.resetShowcaseView();
  }

  /** Switch between the fixed showcase camera and the MOBA orbit rig. */
  setShowcase(enabled) {
    const next = Boolean(enabled);
    if (next && !this.showcase) {
      this._mobaPosition.copy(this.camera.position);
      this._mobaTarget.copy(this.controls.target);
    }

    this.showcase = next;
    this.controls.enabled = !next;
    this.showcaseControls.enabled = next && !this.locked;

    if (next) {
      this._restoreShowcaseOrbit();
    } else {
      const cam = settings.camera;
      if (this.camera.fov !== cam.fov) {
        this.camera.fov = cam.fov;
        this.camera.updateProjectionMatrix();
      }
      this.camera.position.copy(this._mobaPosition);
      this.controls.target.copy(this._mobaTarget);
      this.controls.update();
    }
  }

  /** Snap the showcase camera back to its default framing. */
  resetShowcaseView() {
    const cam = settings.camera;
    this._lastShake.set(0, 0, 0);
    this.camera.position.set(cam.showcasePosX, cam.showcasePosY, cam.showcasePosZ);
    this.showcaseControls.target.set(0, cam.showcaseTargetY, 0);
    if (this.camera.fov !== cam.showcaseFov) {
      this.camera.fov = cam.showcaseFov;
      this.camera.updateProjectionMatrix();
    }
    this.showcaseControls.update();
    this._showcasePosition = this.camera.position.clone();
    this._showcaseTarget = this.showcaseControls.target.clone();
  }

  /** Snap the caster camera back behind and above the character. */
  resetCasterView() {
    const cam = settings.camera;
    this.focusWeight = 0;
    this.distance = cam.distance;
    this._mobaPosition.set(2.6, 7.6, 13.8);
    this._mobaTarget.set(this.anchor.x, cam.targetHeight, this.anchor.z);
    if (!this.showcase) {
      this.camera.position.copy(this._mobaPosition);
      this.controls.target.copy(this._mobaTarget);
      if (this.camera.fov !== cam.fov) {
        this.camera.fov = cam.fov;
        this.camera.updateProjectionMatrix();
      }
      this.controls.update();
    }
  }

  /** Coming back from MOBA mode: return to where the user left the orbit. */
  _restoreShowcaseOrbit() {
    if (!this._showcasePosition) return this.resetShowcaseView();
    this.camera.position.copy(this._showcasePosition);
    this.showcaseControls.target.copy(this._showcaseTarget);
    this.showcaseControls.update();
  }

  /** Lock (captures) or free the showcase camera. */
  setLocked(locked) {
    this.locked = Boolean(locked);
    this.showcaseControls.enabled = this.showcase && !this.locked;
    if (this.locked) this.resetShowcaseView();
  }

  _applyShowcase() {
    const cam = settings.camera;
    if (this.camera.fov !== cam.showcaseFov) {
      this.camera.fov = cam.showcaseFov;
      this.camera.updateProjectionMatrix();
    }
    this.camera.position.set(cam.showcasePosX, cam.showcasePosY, cam.showcasePosZ);
    this.camera.lookAt(0, cam.showcaseTargetY, 0);
  }

  /** Wheel zoom (MOBA mode only). Multiplicative, so each notch feels consistent. */
  _onWheel(event) {
    if (this.showcase) return;
    event.preventDefault();

    const cam = settings.camera;
    // Firefox reports lines (deltaMode 1) and pages (2) rather than pixels.
    const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1;
    const delta = (event.deltaY * scale) / 100;

    cam.distance = clamp(
      cam.distance * Math.exp(delta * 0.12 * cam.zoomSpeed),
      cam.minDistance,
      cam.maxDistance
    );
  }

  /** Point the rig should orbit around (character position). */
  setAnchor(x, y, z) {
    this.anchor.set(x, y, z);
  }

  /** Nudge the look-at point toward an ability. `weight` 0..1, decays on its own. */
  lookAt(point, weight = 1) {
    this.focus.copy(point);
    this.focusWeight = Math.max(this.focusWeight, weight);
  }

  update(dt) {
    if (this.showcase) {
      if (this.locked) {
        this._applyShowcase();
        if (this.shakeOffset.lengthSq() > 0) {
          this.camera.position.add(this.shakeOffset);
          this.camera.rotateZ(this.shakeRoll);
        }
        return;
      }
      // Take last frame's shake back out so the orbit never drifts with it.
      this.camera.position.sub(this._lastShake);
      this.showcaseControls.update();
      this._showcasePosition.copy(this.camera.position);
      this._showcaseTarget.copy(this.showcaseControls.target);
      this._lastShake.copy(this.shakeOffset);
      if (this.shakeOffset.lengthSq() > 0) {
        this.camera.position.add(this.shakeOffset);
        this.camera.rotateZ(this.shakeRoll);
      }
      return;
    }

    const cam = settings.camera;

    if (this.camera.fov !== cam.fov) {
      this.camera.fov = cam.fov;
      this.camera.updateProjectionMatrix();
    }
    this.controls.minPolarAngle = cam.minPolar;
    this.controls.maxPolarAngle = cam.maxPolar;

    // Blend the orbit target between the character and any active ability.
    const blend = MathUtils.clamp(this.focusWeight * cam.autoFrame, 0, 0.85);
    _desiredTarget.copy(this.anchor);
    _desiredTarget.y += cam.targetHeight;
    _desiredTarget.lerp(this.focus, blend);

    this.controls.target.set(
      damp(this.controls.target.x, _desiredTarget.x, cam.damping, dt),
      damp(this.controls.target.y, _desiredTarget.y, cam.damping, dt),
      damp(this.controls.target.z, _desiredTarget.z, cam.damping, dt)
    );

    this.focusWeight = damp(this.focusWeight, 0, 0.08, dt);

    this.controls.update();

    // Enforce the orbit distance (zoom and the editor slider both land here).
    this.distance = damp(this.distance, cam.distance, cam.zoomDamping, dt);
    _dir.copy(this.camera.position).sub(this.controls.target);
    const len = _dir.length() || 1;
    _dir.multiplyScalar(1 / len);
    this.camera.position.copy(this.controls.target).addScaledVector(_dir, this.distance);

    // Camera shake is additive and applied after the controls have settled.
    if (this.shakeOffset.lengthSq() > 0) {
      this.camera.position.add(this.shakeOffset);
      this.camera.rotateZ(this.shakeRoll);
    }
  }

  resize(width, height) {
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  dispose() {
    this.domElement.removeEventListener('wheel', this._onWheel);
    this.domElement.removeEventListener('dblclick', this._onDblClick);
    this.controls.dispose();
    this.showcaseControls.dispose();
  }
}
