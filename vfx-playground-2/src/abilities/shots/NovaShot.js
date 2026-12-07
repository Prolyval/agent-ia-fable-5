import { MathUtils, Vector3 } from 'three';
import { StormShot } from './StormShot.js';
import { getColor } from '../../utils/color.js';
import { buildStormQuad } from '../../materials/shots/extra/StormKit.js';
import { createScreenFxMaterial } from '../../materials/shots/extra/NovaKit.js';

const _w = new Vector3();
const _f = new Vector3();

/**
 * Base for the five showcase spells (Solaris Lance, Abyss Gate, Crimson
 * Fissure, Chrono Tide, Nova Burst). Adds to `StormShot`:
 *
 *   - a camera-attached impact frame (speed lines, vignette, flash)
 *   - `geyser()` — a fountain of rising streaks, the "eruption" look
 *   - `radialStreaks()` — streaks shooting outward along the floor
 */
export class NovaShot extends StormShot {
  buildScreen() {
    this.screenMat = createScreenFxMaterial();
    this.screenMesh = this.add(buildStormQuad(), this.screenMat, 40);
    this.screenMesh.visible = false;
  }

  hideScreen() {
    if (this.screenMesh) this.screenMesh.visible = false;
  }

  /**
   * Park the impact-frame quad in front of the camera.
   * @param {object} o { lines, vignette, flash, inner, focus: Vector3 (local) | null,
   *                     lineColor, vignetteColor, flashColor }
   */
  setScreen(t, o) {
    const cam = this.ctx.camera;
    const lines = o.lines ?? 0;
    const vignette = o.vignette ?? 0;
    const flash = o.flash ?? 0;
    const on = cam && (lines > 0.004 || vignette > 0.004 || flash > 0.004);
    this.screenMesh.visible = !!on;
    if (!on) return;
    const d = 0.5;
    cam.getWorldDirection(_f);
    _w.copy(cam.position).addScaledVector(_f, d).sub(this.centre);
    this.screenMesh.position.copy(_w);
    this.screenMesh.quaternion.copy(cam.quaternion);
    const h = 2 * d * Math.tan(MathUtils.degToRad((cam.fov ?? 48) * 0.5)) * 1.04;
    const aspect = cam.aspect ?? 16 / 9;
    this.screenMesh.scale.set(h * aspect, h, 1);
    const u = this.screenMat.uniforms;
    u.uShotTime.value = t;
    u.uStep.value = this.step;
    u.uAspect.value = aspect;
    u.uLines.value = lines;
    u.uVignette.value = vignette;
    u.uFlash.value = flash;
    u.uLineInner.value = o.inner ?? 0.35;
    if (o.focus) {
      _w.copy(o.focus).add(this.centre).project(cam);
      u.uCenter.value.set(_w.x * 0.5 + 0.5, _w.y * 0.5 + 0.5);
    } else {
      u.uCenter.value.set(0.5, 0.5);
    }
    if (o.lineColor) u.uColorLines.value.copy(getColor(o.lineColor));
    if (o.vignetteColor) u.uColorVignette.value.copy(getColor(o.vignetteColor));
    if (o.flashColor) u.uColorFlash.value.copy(getColor(o.flashColor));
  }

  /**
   * Fountain of streaks rising from (x, z). `k` 0..1 is the eruption phase:
   * streaks shoot up, then the tails catch up with the heads and they vanish.
   */
  geyser(id, x, z, k, { count = 18, height = 5, radius = 0.6, lean = 0.5, width = 0.08, intensity = 1 } = {}) {
    if (k <= 0 || k >= 1) return;
    const headK = Math.min(1, k * 2.2);
    const tailK = Math.max(0, (k - 0.35) / 0.65);
    for (let i = 0; i < count; i++) {
      const r0 = rand(id * 131 + i);
      const r1 = rand(id * 131 + i + 57);
      const r2 = rand(id * 131 + i + 91);
      const a = r0 * Math.PI * 2;
      const rr = radius * Math.sqrt(r1);
      const hgt = height * (0.45 + 0.55 * r2);
      const hx = x + Math.cos(a) * (rr + lean * hgt * 0.25 * r1);
      const hz = z + Math.sin(a) * (rr + lean * hgt * 0.25 * r1);
      const bx = x + Math.cos(a) * rr;
      const bz = z + Math.sin(a) * rr;
      const pts = [];
      for (let j = 0; j <= 5; j++) {
        const s = tailK + (headK - tailK) * (j / 5);
        pts.push(this.pt(bx + (hx - bx) * s, hgt * s * (1 - 0.15 * s * s), bz + (hz - bz) * s));
      }
      if (headK - tailK > 0.01) this.streak(pts, pts.length, width * (0.6 + r2 * 0.8), intensity * (0.6 + 0.6 * r1), i * 0.37 + id);
    }
  }

  /** Streaks shooting outward along the floor from (x, z), the shockwave "speed lines". */
  radialStreaks(id, x, z, k, { count = 28, reach = 7, length = 2.2, y = 0.08, width = 0.09, intensity = 1 } = {}) {
    if (k <= 0 || k >= 1) return;
    for (let i = 0; i < count; i++) {
      const r0 = rand(id * 71 + i);
      const r1 = rand(id * 71 + i + 33);
      const a = (i / count) * Math.PI * 2 + r0 * 0.3;
      const head = reach * k * (0.6 + 0.4 * r1);
      const tail = Math.max(0, head - length * (1 - k * 0.5));
      const c = Math.cos(a);
      const s = Math.sin(a);
      const pts = [
        this.pt(x + c * tail, y, z + s * tail),
        this.pt(x + c * (tail + head) * 0.5, y, z + s * (tail + head) * 0.5),
        this.pt(x + c * head, y, z + s * head)
      ];
      this.streak(pts, 3, width * (0.5 + r1), intensity * (1 - k) * (0.6 + 0.6 * r0), i * 0.53 + id);
    }
  }
}

/** Deterministic 0..1 hash. */
export function rand(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}
