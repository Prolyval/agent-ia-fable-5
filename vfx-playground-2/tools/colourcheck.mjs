#!/usr/bin/env node
/**
 * Colour-control check: do a spell's colour pickers recolour the SPELL, or
 * just a corner of it?
 *
 *   node tools/colourcheck.mjs [--shot <id>] [--port 5331] [--times 0.3,0.5,0.7] [--save]
 *
 * For each sample time it renders the empty arena, the spell at its default
 * colours, and the spell with every `color*` setting hue-rotated by 120° and
 * by 240°. Among the spell's own coloured pixels (different from the empty
 * arena and saturated) it reports the share whose hue actually moved
 * ("recoloured"), plus how much the frame blew out to white or fell to black
 * compared with the default (a re-colour must not flood or go dark).
 *
 * --save writes the default / 120° / 240° frames to shots/_colourcheck/.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import puppeteer from 'puppeteer';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const port = Number(opt('port', 5331));
const times = opt('times', '0.3,0.5,0.7').split(',').map(Number);
const only = opt('shot', null);
const backend = opt('backend', null);
const save = args.includes('--save');

const up = async (u) => {
  try {
    return (await fetch(u)).ok;
  } catch {
    return false;
  }
};
const base = `http://127.0.0.1:${port}`;
let vite = null;
if (!(await up(base))) {
  vite = spawn(process.execPath, [path.join(ROOT, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: ROOT, stdio: 'ignore' });
  for (let i = 0; i < 160 && !(await up(base)); i++) await new Promise((r) => setTimeout(r, 250));
}
const { ELEMENTS } = await import(pathToFileURL(path.join(ROOT, 'src/config/settings.js')).href);
const shots = only ? only.split(',') : ELEMENTS;
const outDir = path.join(ROOT, 'shots', '_colourcheck');
if (save) fs.mkdirSync(outDir, { recursive: true });

const browser = await puppeteer.launch({
  headless: 'new',
  protocolTimeout: 900000,
  args: ['--enable-gpu', '--enable-unsafe-webgpu', '--use-angle=d3d11', '--ignore-gpu-blocklist']
});
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 640, height: 360, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const backendQuery = backend ? `&backend=${backend}` : '';
  await page.goto(`${base}/?shot=${shots[0]}&t=0.5&hud=0${backendQuery}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(() => (window.__ready === true || window.__vfxReady === true) && window.app, { timeout: 180000 });
  const activeBackend = await page.evaluate(() => window.__backend ?? 'unknown');
  console.log(`[colourcheck] backend=${activeBackend}`);

  for (const id of shots) {
    const r = await page.evaluate(
      async (id, times, save) => {
        const { settings, DEFAULT_SETTINGS } = await import('/src/config/settings.js');
        const app = window.app;
        const W = 200, H = 112;
        const c = document.createElement('canvas');
        c.width = W;
        c.height = H;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        const grab = async () => {
          app._render(0);
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          ctx.drawImage(document.getElementById('viewport'), 0, 0, W, H);
          return { px: ctx.getImageData(0, 0, W, H).data, url: save ? c.toDataURL('image/jpeg', 0.85) : null };
        };
        const hsv = (r, g, b) => {
          r /= 255; g /= 255; b /= 255;
          const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
          let h = 0;
          if (d > 1e-6) {
            if (mx === r) h = ((g - b) / d) % 6;
            else if (mx === g) h = (b - r) / d + 2;
            else h = (r - g) / d + 4;
            h /= 6;
            if (h < 0) h += 1;
          }
          return [h, mx > 0 ? d / mx : 0, mx];
        };
        const rot = (hex, turn) => {
          const n = parseInt(hex.slice(1), 16);
          const [h, s, v] = hsv((n >> 16) & 255, (n >> 8) & 255, n & 255);
          const hh = (h + turn) % 1;
          const f = (k) => {
            const kk = (k + hh * 6) % 6;
            return Math.round(255 * (v - v * s * Math.max(0, Math.min(kk, 4 - kk, 1))));
          };
          return '#' + [f(5), f(3), f(1)].map((x) => x.toString(16).padStart(2, '0')).join('');
        };
        const cfg = settings[id];
        const keys = Object.keys(cfg).filter((k) => /^color/.test(k));
        const restore = () => keys.forEach((k) => (cfg[k] = DEFAULT_SETTINGS[id][k]));
        app.seekTo(id, 0);
        const dur = app.shotDuration(id);
        const out = { keys: keys.length, samples: [], frames: [] };
        for (const f of times) {
          const t = dur * f;
          app.clearEffects();
          app._stepSimulation(0);
          const arena = (await grab()).px;
          restore();
          app.seekTo(id, t);
          const def = await grab();
          const rots = [];
          for (const turn of [1 / 3, 2 / 3]) {
            keys.forEach((k) => (cfg[k] = rot(DEFAULT_SETTINGS[id][k], turn)));
            app.seekTo(id, t);
            rots.push(await grab());
          }
          restore();
          app.seekTo(id, t);
          if (save) out.frames.push([f, def.url, rots[0].url, rots[1].url]);
          let mask = 0, moved = 0, whiteD = 0, whiteR = 0, blackD = 0, blackR = 0;
          const N = W * H;
          for (let i = 0; i < N * 4; i += 4) {
            const a = def.px, z = arena;
            const dd = Math.abs(a[i] - z[i]) + Math.abs(a[i + 1] - z[i + 1]) + Math.abs(a[i + 2] - z[i + 2]);
            const [h0, s0, v0] = hsv(a[i], a[i + 1], a[i + 2]);
            const isW = (p) => p[i] > 245 && p[i + 1] > 245 && p[i + 2] > 245;
            const isB = (p) => p[i] + p[i + 1] + p[i + 2] < 6;
            whiteD += isW(a); blackD += isB(a);
            for (const R of rots) { whiteR += isW(R.px) / 2; blackR += isB(R.px) / 2; }
            if (dd < 45 || s0 < 0.22 || v0 < 0.14) continue;
            mask++;
            let m = 0;
            for (const R of rots) {
              const p = R.px;
              const [h1, s1] = hsv(p[i], p[i + 1], p[i + 2]);
              const dh = Math.min(Math.abs(h1 - h0), 1 - Math.abs(h1 - h0));
              if (dh > 0.08 || s1 < s0 * 0.4) m++;
            }
            moved += m / 2;
          }
          out.samples.push({
            f,
            effectPx: mask / N,
            recoloured: mask ? moved / mask : 1,
            whiteGain: (whiteR - whiteD) / N,
            blackGain: (blackR - blackD) / N
          });
        }
        return out;
      },
      id,
      times,
      save
    );
    if (save) {
      for (const [f, a, b, c] of r.frames) {
        for (const [tag, url] of [['def', a], ['r120', b], ['r240', c]]) {
          fs.writeFileSync(path.join(outDir, `${id}_${f}_${tag}.jpg`), Buffer.from(url.split(',')[1], 'base64'));
        }
      }
    }
    const meaningful = r.samples.filter((s) => s.effectPx > 0.01);
    const rec = meaningful.length ? Math.min(...meaningful.map((s) => s.recoloured)) : 1;
    const wg = Math.max(...r.samples.map((s) => s.whiteGain));
    const bg = Math.max(...r.samples.map((s) => s.blackGain));
    console.log(
      `${id.padEnd(10)} colours ${String(r.keys).padStart(2)}  recoloured(min) ${(rec * 100).toFixed(0).padStart(3)}%  ` +
        `per-time [${r.samples.map((s) => `${s.f}:${(s.recoloured * 100).toFixed(0)}%/${(s.effectPx * 100).toFixed(0)}%px`).join(' ')}]  ` +
        `white+ ${(wg * 100).toFixed(2)}%  black+ ${(bg * 100).toFixed(2)}%  errors ${errors.length}`
    );
  }
} finally {
  await browser.close();
  vite?.kill();
}
