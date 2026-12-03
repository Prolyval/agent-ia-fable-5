#!/usr/bin/env node
/**
 * Renders the README images straight from the running app (real GPU).
 *
 *   node tools/readme-shots.mjs --port 5381 --times prism=0.35,mercury=0.35,... \n *     [--editor <id>] [--variants <id> --recipes '[{...},{...}]']
 *   (times are fractions of each spell's duration)
 *
 * Writes docs/screenshots/:
 *   <id>.jpg          1280×720 clean frame of each spell (HUD hidden)
 *   editor.jpg        full UI: a spell frozen mid-cast with the Spell panel open
 *   variants-<id>.jpg the same frozen frame in three looks, tuned from the panel
 *   contact.jpg       the bottom-right card
 * The banner/grid is tiled afterwards by tools/readme-tiles.py.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import puppeteer from 'puppeteer';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'docs', 'screenshots');
fs.mkdirSync(OUT, { recursive: true });

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const port = Number(opt('port', 5381));
const times = Object.fromEntries(
  (opt('times', '') || '')
    .split(',')
    .filter(Boolean)
    .map((p) => p.split('='))
    .map(([k, v]) => [k, Number(v)])
);
const variantsShot = opt('variants', null);
const editorShot = opt('editor', null);

async function up(url) {
  try {
    return (await fetch(url)).ok;
  } catch {
    return false;
  }
}
const base = `http://127.0.0.1:${port}`;
let vite = null;
if (!(await up(base))) {
  vite = spawn(process.execPath, [path.join(ROOT, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: ROOT, stdio: 'ignore' });
  for (let i = 0; i < 120 && !(await up(base)); i++) await new Promise((r) => setTimeout(r, 250));
}

const { ELEMENTS } = await import(pathToFileURL(path.join(ROOT, 'src/config/settings.js')).href);
const browser = await puppeteer.launch({
  headless: 'new',
  protocolTimeout: 600000,
  args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist']
});

async function boot(hud, w, h) {
  const page = await browser.newPage();
  await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
  await page.evaluateOnNewDocument(() => {
    try {
      localStorage.setItem('chiro.contact.collapsed', '0');
    } catch {}
  });
  const q = hud ? '' : `?shot=${ELEMENTS[0]}&t=0.5&hud=0`;
  await page.goto(`${base}/${q}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(() => window.__vfxReady === true && window.app, { timeout: 180000 });
  return page;
}

const seek = (page, id, t) =>
  page.evaluate(async (id, t) => {
    const app = window.app;
    // `t` is a fraction of the spell's own duration.
    app.seekTo(id, 0);
    app.seekTo(id, t * app.shotDuration(id));
    app._render(0);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  }, id, t);

try {
  /* clean frames */
  const clean = await boot(false, 1280, 720);
  for (const id of ELEMENTS) {
    if (!(id in times)) continue;
    await seek(clean, id, times[id]);
    await clean.screenshot({ path: path.join(OUT, `${id}.jpg`), type: 'jpeg', quality: 90 });
    console.log('shot', id);
  }

  /* three looks of one frozen frame, retuned only through settings (what the panel binds to) */
  if (variantsShot) {
    const id = variantsShot;
    const recipes = JSON.parse(opt('recipes', '[]'));
    for (let i = 0; i < recipes.length; i++) {
      await clean.evaluate(async (id, patch) => {
        const { settings, DEFAULT_SETTINGS } = await import('/src/config/settings.js');
        Object.assign(settings[id], structuredClone(DEFAULT_SETTINGS[id]), patch);
      }, id, recipes[i]);
      await seek(clean, id, times[id]);
      await clean.screenshot({ path: path.join(OUT, `variant-${i}.jpg`), type: 'jpeg', quality: 90 });
    }
    await clean.evaluate(async (id) => {
      const { settings, DEFAULT_SETTINGS } = await import('/src/config/settings.js');
      Object.assign(settings[id], structuredClone(DEFAULT_SETTINGS[id]));
    }, id);
    console.log('variants', id);
  }

  /* full UI */
  if (editorShot) {
    const ui = await boot(true, 1600, 900);
    await ui.evaluate(async (id, t) => {
      const app = window.app;
      app.castShowcase(id);
      await new Promise((r) => setTimeout(r, 200));
      app.editor.spell.clock.time = t * app.shotDuration(id);
      await new Promise((r) => setTimeout(r, 400));
    }, editorShot, times[editorShot]);
    await ui.screenshot({ path: path.join(OUT, 'editor.jpg'), type: 'jpeg', quality: 90 });
    const box = await ui.evaluate(() => {
      const r = document.querySelector('.hud__contact .contact').getBoundingClientRect();
      return { x: r.x - 14, y: r.y - 14, width: r.width + 28, height: r.height + 28 };
    });
    await ui.screenshot({ path: path.join(OUT, 'contact.jpg'), type: 'jpeg', quality: 92, clip: box });
    const panel = await ui.evaluate(() => {
      const r = document.querySelector('.lil-gui.lil-root').getBoundingClientRect();
      return { x: r.x - 6, y: r.y - 6, width: r.width + 12, height: r.height + 12 };
    });
    await ui.screenshot({ path: path.join(OUT, 'panel.jpg'), type: 'jpeg', quality: 92, clip: panel });
    console.log('ui');
  }
} finally {
  await browser.close();
  vite?.kill();
}
