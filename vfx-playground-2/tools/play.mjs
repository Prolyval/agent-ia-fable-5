#!/usr/bin/env node
/**
 * Playable caster-mode verification harness.
 *
 * Usage:
 *   node tools/play.mjs [--shots ink,tempest,...] [--port 5771] [--backend webgpu|webgl]
 *
 * Starts Vite on --port 5771 (or reuses an existing server), launches real-GPU
 * Chrome via Puppeteer in caster mode (default load, no ?shot=), waits for
 * window.__ready, programmatically casts each spell at an alive NPC framed in
 * front of the wizard, captures screenshots at ~0.3s, peak, and post-hit
 * dissolve into shots/play/<id>_t<sec>.png, and reports console errors and
 * kills per cast.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import puppeteer from 'puppeteer';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const ALL_SHOTS = [
  'ink',
  'horizon',
  'tempest',
  'paper',
  'blades',
  'eclipse',
  'glitch',
  'sakura',
  'starfall',
  'maelstrom'
];

/**
 * Per-spell capture timestamps (seconds after cast):
 *   [castStart (~0.3s), peakImpact (VFX peak + ragdoll launch), postDissolve (~1.6s after kill)]
 */
const SPELL_TIMES = {
  paper: [0.3, 1.5, 2.5],
  eclipse: [0.3, 1.8, 2.6],
  tempest: [0.3, 1.9, 3.3],
  starfall: [0.3, 2.1, 3.4],
  ink: [0.3, 2.2, 3.6],
  blades: [0.3, 2.4, 3.7],
  maelstrom: [0.3, 2.3, 3.7],
  sakura: [0.3, 2.8, 4.1],
  glitch: [0.3, 2.9, 4.3],
  horizon: [0.3, 3.1, 4.5]
};

const DEFAULT_PORT = 5771;
const VIEWPORT = { width: 1280, height: 720, deviceScaleFactor: 1 };

function parseArgs(argv) {
  let shots = ALL_SHOTS;
  let port = DEFAULT_PORT;
  let backend = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--shots' || arg === '--shot') {
      const raw = argv[++i];
      if (!raw) throw new Error(`${arg} requires a value`);
      shots = raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      for (const id of shots) {
        if (!ALL_SHOTS.includes(id)) {
          throw new Error(`Unknown shot "${id}". Valid ids: ${ALL_SHOTS.join(', ')}`);
        }
      }
    } else if (arg === '--port') {
      port = Number.parseInt(argv[++i], 10);
      if (!Number.isInteger(port) || port <= 0) throw new Error('Invalid --port');
    } else if (arg === '--backend') {
      backend = argv[++i];
      if (backend !== 'webgpu' && backend !== 'webgl' && backend !== 'webgl2') {
        throw new Error('Invalid --backend (expected webgpu or webgl)');
      }
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node tools/play.mjs [--shots id1,id2,...] [--port 5771] [--backend webgpu|webgl]');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { shots, port, backend };
}

async function isServerUp(url) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1200);
    const response = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    return response.ok;
  } catch {
    return false;
  }
}

async function ensureVite(port) {
  const baseUrl = `http://127.0.0.1:${port}`;
  if (await isServerUp(baseUrl)) {
    console.log(`[play] reusing existing server at ${baseUrl}`);
    return { baseUrl, child: null };
  }

  const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  console.log(`[play] starting vite on ${baseUrl}...`);
  const child = spawn(
    process.execPath,
    [viteBin, '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe']
    }
  );

  let stderrBuf = '';
  child.stdout.on('data', () => {});
  child.stderr.on('data', (chunk) => {
    stderrBuf += chunk.toString();
  });

  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Vite exited early (code ${child.exitCode}):\n${stderrBuf}`);
    }
    if (await isServerUp(baseUrl)) {
      console.log(`[play] vite ready at ${baseUrl}`);
      return { baseUrl, child };
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  child.kill();
  throw new Error(`Timed out waiting for Vite on ${baseUrl}`);
}

async function loadAndWait(page, url) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 180000 });
      await page.waitForFunction(
        () => window.__ready === true && Boolean(window.__app),
        { timeout: 180000 }
      );
      return;
    } catch (err) {
      const msg = String(err?.message ?? err);
      const transient =
        msg.includes('ERR_ABORTED') || msg.includes('Execution context was destroyed');
      if (!transient || attempt === 2) throw err;
      await new Promise((resolve) => setTimeout(resolve, 600));
    }
  }
}

async function main() {
  const { shots, port, backend } = parseArgs(process.argv.slice(2));
  const outDir = path.join(ROOT, 'shots', 'play');
  fs.mkdirSync(outDir, { recursive: true });

  const { baseUrl, child: viteChild } = await ensureVite(port);

  let browser = null;
  const consoleErrors = [];

  try {
    browser = await puppeteer.launch({
      headless: 'new',
      args: [
        '--enable-gpu',
        '--enable-unsafe-webgpu',
        '--use-angle=d3d11',
        '--ignore-gpu-blocklist'
      ]
    });

    const page = await browser.newPage();
    await page.setViewport(VIEWPORT);

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        consoleErrors.push(text);
        console.error(`[browser console.error] ${text}`);
      }
    });
    page.on('pageerror', (err) => {
      const text = err?.message ?? String(err);
      consoleErrors.push(text);
      console.error(`[browser pageerror] ${text}`);
    });

    const url = backend ? `${baseUrl}/?backend=${backend}` : `${baseUrl}/`;
    await loadAndWait(page, url);

    // Wait a few frames so the loading veil finishes fading out cleanly.
    await page.evaluate(
      () => new Promise((resolve) => setTimeout(resolve, 950))
    );

    const bootInfo = await page.evaluate(() => {
      const app = window.__app;
      return {
        backend: window.__backend ?? 'unknown',
        showcase: app.showcase,
        characterLoaded: app._characterLoaded,
        characterVisible: app.character?.root?.visible ?? false,
        npcsLoaded: app._npcsLoaded,
        npcsVisible: app.npcs?.group?.visible ?? false,
        npcCount: app.npcs?.slots?.length ?? 0,
        aliveNpcs: app.npcs?.aliveCount ?? 0,
        showcaseDummiesVisible: app.dummies?.group?.visible ?? false
      };
    });

    console.log(
      `[play] backend=${bootInfo.backend} showcase=${bootInfo.showcase} ` +
        `character=${bootInfo.characterLoaded}/${bootInfo.characterVisible} ` +
        `npcs=${bootInfo.aliveNpcs}/${bootInfo.npcCount} (visible=${bootInfo.npcsVisible}) ` +
        `rimDummiesVisible=${bootInfo.showcaseDummiesVisible}`
    );

    if (bootInfo.showcase) {
      throw new Error('Expected caster mode by default, but app booted in showcase mode');
    }
    if (!bootInfo.characterLoaded || !bootInfo.characterVisible) {
      throw new Error('Character failed to load or is hidden in caster mode');
    }
    if (!bootInfo.npcsLoaded || !bootInfo.npcsVisible || bootInfo.aliveNpcs === 0) {
      throw new Error('NPCs failed to load or none are alive in caster mode');
    }
    if (bootInfo.showcaseDummiesVisible) {
      throw new Error('Showcase rim dummies should be hidden in caster mode');
    }

    const idlePath = path.join(outDir, '_idle.png');
    await page.screenshot({ path: idlePath });
    console.log(`[play] idle -> ${path.relative(ROOT, idlePath).replace(/\\/g, '/')}`);

    const results = [];

    for (const id of shots) {
      const times = SPELL_TIMES[id] ?? [0.3, 2.0, 2.5];

      // Reset arena state & stand a fresh ring of NPCs before each spell so every
      // cast targets an unobstructed front NPC framed by the default caster camera.
      const castSetup = await page.evaluate((spellId) => {
        const app = window.__app;
        app.clearEffects();
        app.rig.resetCasterView();
        app.resetNpcs();

        const snap = app.npcs.getSnapshot().filter((n) => n.state === 'alive');
        if (!snap.length) return null;

        // Pick the alive NPC most centered in front of the wizard (-Z), within sweet spot.
        snap.sort((a, b) => {
          const distA = Math.hypot(a.x, a.z);
          const distB = Math.hypot(b.x, b.z);
          const scoreA = -a.z / Math.max(1, distA) - Math.abs(distA - 10.5) * 0.04;
          const scoreB = -b.z / Math.max(1, distB) - Math.abs(distB - 10.5) * 0.04;
          return scoreB - scoreA;
        });
        const target = snap[0];
        const killsBefore = app.kills;
        const startElapsed = app.elapsed;
        app.castAt({ x: target.x, z: target.z }, spellId, { ignoreCooldown: true });

        return {
          target: { x: Number(target.x.toFixed(2)), z: Number(target.z.toFixed(2)) },
          killsBefore,
          startElapsed
        };
      }, id);

      if (!castSetup) {
        throw new Error(`No alive NPC available to target for "${id}"`);
      }

      const saved = [];
      let stateSummary = null;

      for (const sec of times) {
        await page.waitForFunction(
          (startT, targetSec) => (window.__app?.elapsed ?? 0) - startT >= targetSec,
          { timeout: 60000 },
          castSetup.startElapsed,
          sec
        );

        // Give one RAF to ensure the latest stepped simulation frame is presented.
        await page.evaluate(
          () => new Promise((resolve) => requestAnimationFrame(() => resolve()))
        );

        const outPath = path.join(outDir, `${id}_t${sec}.png`);
        await page.screenshot({ path: outPath });
        saved.push(path.relative(ROOT, outPath).replace(/\\/g, '/'));

        stateSummary = await page.evaluate(() => {
          const snap = window.__app.npcs.getSnapshot();
          const counts = { alive: 0, dead: 0, burning: 0, gone: 0 };
          let maxDissolve = 0;
          for (const n of snap) {
            counts[n.state] = (counts[n.state] ?? 0) + 1;
            if (n.dissolve > maxDissolve) maxDissolve = n.dissolve;
          }
          return {
            kills: window.__app.kills,
            counts,
            maxDissolve: Number(maxDissolve.toFixed(2))
          };
        });
      }

      const castKills = stateSummary.kills - castSetup.killsBefore;
      results.push({ id, castKills, totalKills: stateSummary.kills, stateSummary, saved });

      console.log(
        `[play] ${id.padEnd(9)} target=(${castSetup.target.x}, ${castSetup.target.z}) ` +
          `kills=+${castKills} (total=${stateSummary.kills}) ` +
          `states=${JSON.stringify(stateSummary.counts)} maxDissolve=${stateSummary.maxDissolve}`
      );
      for (const file of saved) console.log(`         -> ${file}`);
    }

    const spellsWithKills = results.filter((r) => r.castKills > 0).length;
    const totalKills = results.reduce((sum, r) => sum + r.castKills, 0);
    console.log(
      `[play] summary: spells=${results.length}, spellsWithKills=${spellsWithKills}, ` +
        `totalKills=${totalKills}, consoleErrors=${consoleErrors.length}`
    );

    if (consoleErrors.length > 0) {
      console.error(`[play] FAILED: ${consoleErrors.length} console/page error(s)`);
      process.exitCode = 1;
    }
    if (spellsWithKills < Math.min(3, results.length)) {
      console.error(`[play] FAILED: expected kills from at least 3 spells, got ${spellsWithKills}`);
      process.exitCode = 1;
    }
  } finally {
    if (browser) await browser.close();
    if (viteChild && viteChild.exitCode === null) {
      viteChild.kill();
    }
  }
}

main().catch((err) => {
  console.error('[play] failed:', err);
  process.exit(1);
});
