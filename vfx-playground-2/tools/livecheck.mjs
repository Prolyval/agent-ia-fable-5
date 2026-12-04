#!/usr/bin/env node
/**
 * Live-control check: proves every per-spell setting changes the frame while
 * the simulation is PAUSED — the promise the Spell panel makes.
 *
 * Usage:
 *   node tools/livecheck.mjs [--shot <id>|--all] [--port 5331] [--times 0.3,0.5,0.75]
 *
 * For each shot it seeks to a few points of the cast (fractions of its
 * duration), freezes, then for every key in `settings.<id>` nudges the value,
 * re-runs a zero-length simulation step + render and measures how much of the
 * canvas changed. A key that never moves a pixel at any sample time is DEAD.
 *
 * It also checks that the timeline seek (`app.seekTo`) is deterministic and
 * that no frame contains NaN-black holes or console errors.
 *
 * Runs on the real GPU (ANGLE D3D11). Writes shots/_livecheck/<id>.json.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import puppeteer from 'puppeteer';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

/** Keys that are not visual (aiming / cooldown / which clip the caster throws). */
const SKIP = new Set(['cooldown', 'castAnim', 'zoneRadius', 'range', 'minRange']);

function parseArgs(argv) {
  const out = { shot: null, port: 5331, times: [0.3, 0.5, 0.75], backend: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--shot') out.shot = argv[++i];
    else if (a === '--all') out.shot = null;
    else if (a === '--port') out.port = Number(argv[++i]);
    else if (a === '--times') out.times = argv[++i].split(',').map(Number);
    else if (a === '--backend') out.backend = argv[++i];
  }
  return out;
}

async function isUp(url) {
  try {
    const r = await fetch(url);
    return r.ok;
  } catch {
    return false;
  }
}

async function ensureVite(port) {
  const base = `http://127.0.0.1:${port}`;
  if (await isUp(base)) return { base, child: null };
  const vite = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const child = spawn(process.execPath, [vite, '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: ROOT,
    stdio: 'ignore'
  });
  const end = Date.now() + 30000;
  while (Date.now() < end) {
    if (await isUp(base)) return { base, child };
    await new Promise((r) => setTimeout(r, 250));
  }
  child.kill();
  throw new Error('vite did not start');
}

/** Visibly different value for a setting. */
function perturb(value) {
  if (typeof value === 'boolean') return !value;
  if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) {
    // Swap channels and push away from the original so any hue/brightness use shows.
    const n = parseInt(value.slice(1), 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    const flip = (c) => (c > 127 ? Math.max(0, c - 150) : Math.min(255, c + 150));
    const v = (flip(b) << 16) | (flip(r) << 8) | flip(g);
    return '#' + v.toString(16).padStart(6, '0');
  }
  if (typeof value === 'number') {
    if (Number.isInteger(value) && value >= 2) return Math.max(1, Math.round(value * 0.5));
    if (value === 0) return 1;
    return value * 1.8;
  }
  return value;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { base, child } = await ensureVite(args.port);
  const browser = await puppeteer.launch({
    headless: 'new',
    args: [
      '--enable-gpu',
      '--enable-unsafe-webgpu',
      '--use-angle=d3d11',
      '--ignore-gpu-blocklist',
      '--enable-unsafe-swiftshader=false'
    ]
  });
  const outDir = path.join(ROOT, 'shots', '_livecheck');
  fs.mkdirSync(outDir, { recursive: true });

  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 640, height: 360, deviceScaleFactor: 1 });
    const errors = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    // Boot once in seek mode on the first shot; afterwards seek in-page.
    const { ELEMENTS } = await import(new URL(`file:///${path.join(ROOT, 'src/config/settings.js').replace(/\\/g, '/')}`));
    const shots = args.shot ? [args.shot] : ELEMENTS;

    const backendQuery = args.backend ? `&backend=${args.backend}` : '';
    await page.goto(`${base}/?shot=${shots[0]}&t=0.5&hud=0${backendQuery}`, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.waitForFunction(() => (window.__ready === true || window.__vfxReady === true) && window.app, { timeout: 120000 });
    const activeBackend = await page.evaluate(() => window.__backend ?? 'unknown');
    console.log(`[livecheck] backend=${activeBackend}`);

    await page.evaluate((src) => {
      window.__perturbSrc = src;
      // Read the presented frame as a small luminance+chroma grid.
      window.__grab = async () => {
        const app = window.app;
        app._stepSimulation(0);
        app._render(0);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const src = app.renderer.gl?.domElement ?? document.getElementById('viewport');
        const c = window.__c ?? (window.__c = document.createElement('canvas'));
        c.width = 160;
        c.height = 90;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(src, 0, 0, 160, 90);
        return Array.from(ctx.getImageData(0, 0, 160, 90).data);
      };
      window.__diff = (a, b) => {
        let changed = 0, sum = 0;
        for (let i = 0; i < a.length; i += 4) {
          const d = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
          sum += d;
          if (d > 12) changed++;
        }
        return { changed: changed / (a.length / 4), mean: sum / (a.length / 4) / 3 };
      };
      window.__black = (a) => {
        let black = 0;
        for (let i = 0; i < a.length; i += 4) if (a[i] + a[i + 1] + a[i + 2] < 3) black++;
        return black / (a.length / 4);
      };
    }, perturb.toString());

    const summary = {};
    for (const id of shots) {
      errors.length = 0;
      const res = await page.evaluate(
        async (id, times, skip) => {
          const app = window.app;
          const s = (await import('/src/config/settings.js')).settings;
          const cfg = s[id];
          const keys = Object.keys(cfg).filter((k) => !skip.includes(k));
          app.seekTo(id, 0);
          const dur = app.shotDuration(id);
          const out = { duration: dur, keys: {}, determinism: null, black: 0 };
          const perturb = new Function('v', `return (${window.__perturbSrc})(v)`);
          for (const k of keys) out.keys[k] = 0;
          for (const f of times) {
            const t = dur * f;
            app.seekTo(id, t);
            const base = await window.__grab();
            out.black = Math.max(out.black, window.__black(base));
            // determinism: seek again, compare
            app.seekTo(id, t);
            const again = await window.__grab();
            const det = window.__diff(base, again).changed;
            out.determinism = Math.max(out.determinism ?? 0, det);
            for (const k of keys) {
              const old = cfg[k];
              cfg[k] = perturb(old);
              const img = await window.__grab();
              cfg[k] = old;
              const d = window.__diff(base, img);
              out.keys[k] = Math.max(out.keys[k], d.changed);
            }
            await window.__grab();
          }
          // Re-seek fallback for the dead ones: does the value apply after a timeline re-seek?
          out.reseek = {};
          const t = dur * times[Math.floor(times.length / 2)];
          for (const k of keys) {
            if (out.keys[k] > 0.002) continue;
            app.seekTo(id, t);
            const base = await window.__grab();
            const old = cfg[k];
            cfg[k] = perturb(old);
            app.seekTo(id, t);
            const img = await window.__grab();
            cfg[k] = old;
            out.reseek[k] = window.__diff(base, img).changed;
          }
          app.seekTo(id, t);
          return out;
        },
        id,
        args.times,
        [...SKIP]
      );
      res.errors = [...new Set(errors)].slice(0, 10);
      const dead = Object.entries(res.keys).filter(([, v]) => v <= 0.002).map(([k]) => k);
      const reseekOnly = dead.filter((k) => (res.reseek[k] ?? 0) > 0.002);
      res.dead = dead.filter((k) => !reseekOnly.includes(k));
      res.reseekOnly = reseekOnly;
      summary[id] = { dead: res.dead, reseekOnly, determinism: res.determinism, black: res.black, errors: res.errors.length };
      fs.writeFileSync(path.join(outDir, `${id}.json`), JSON.stringify(res, null, 2));
      console.log(
        `${id.padEnd(10)} keys ${Object.keys(res.keys).length}  dead [${res.dead.join(', ')}]  reseek-only [${reseekOnly.join(', ')}]  nondet ${(res.determinism * 100).toFixed(2)}%  black ${(res.black * 100).toFixed(1)}%  errors ${res.errors.length}`
      );
    }
    fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2));
  } finally {
    await browser.close();
    child?.kill();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
