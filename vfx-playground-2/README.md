<div align="center">

<img src="docs/screenshots/banner.jpg" alt="Ten spells mid-cast on the same rune arena: ink tentacles, a black-hole detonation, a lightning crown, a paper dragon, raining swords, a blood eclipse, a voxel glitch, a cherry-blossom storm, a meteor fireball and a water serpent" width="100%">

# VFX Shots 2

**Ten more cinematic spells in real time, in your browser — and every one of them is yours to retune.**<br>
Freeze any frame, scrub the cast back and forth, and reshape a spell's size, glow and colours while you watch.

<br>

![three.js r185](https://img.shields.io/badge/three.js-r185-000000?logo=three.js&logoColor=white&style=flat-square)
![Vite 8](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white&style=flat-square)
![GLSL](https://img.shields.io/badge/shaders-custom%20GLSL-5586A4?style=flat-square)
![10 spells](https://img.shields.io/badge/spells-10-9dff2b?style=flat-square)
![200+ live controls](https://img.shields.io/badge/per--spell%20controls-200%2B-a878f0?style=flat-square)
![MIT](https://img.shields.io/badge/license-MIT-3fd8ff?style=flat-square)

[**The spells**](#the-spells) · [**Customise a spell**](#customise-a-spell) · [**Quick start**](#quick-start) · [**Controls**](#controls) · [**How it works**](#how-it-works)

</div>

<br>

## The spells

Press <kbd>1</kbd>–<kbd>0</kbd> (and <kbd>Q</kbd> <kbd>W</kbd> <kbd>E</kbd> <kbd>T</kbd> <kbd>Y</kbd> <kbd>U</kbd> <kbd>I</kbd> <kbd>O</kbd> for the extra spells) and the spell is cast on the rune arena, where three training dummies take the hit.
Every image here is the renderer's own output, straight from the running app.

<table>
<tr>
<td align="center" width="20%"><img src="docs/screenshots/thumbs/ink.jpg" alt="Ink Kraken"><br><b>Ink Kraken</b><br><sub><kbd>1</kbd></sub></td>
<td align="center" width="20%"><img src="docs/screenshots/thumbs/horizon.jpg" alt="Event Horizon"><br><b>Event Horizon</b><br><sub><kbd>2</kbd></sub></td>
<td align="center" width="20%"><img src="docs/screenshots/thumbs/tempest.jpg" alt="Tempest Crown"><br><b>Tempest Crown</b><br><sub><kbd>3</kbd></sub></td>
<td align="center" width="20%"><img src="docs/screenshots/thumbs/paper.jpg" alt="Paper Dragon"><br><b>Paper Dragon</b><br><sub><kbd>4</kbd></sub></td>
<td align="center" width="20%"><img src="docs/screenshots/thumbs/blades.jpg" alt="Thousand Blades"><br><b>Thousand Blades</b><br><sub><kbd>5</kbd></sub></td>
</tr>
<tr>
<td align="center"><img src="docs/screenshots/thumbs/eclipse.jpg" alt="Blood Eclipse"><br><b>Blood Eclipse</b><br><sub><kbd>6</kbd></sub></td>
<td align="center"><img src="docs/screenshots/thumbs/glitch.jpg" alt="Glitch Cascade"><br><b>Glitch Cascade</b><br><sub><kbd>7</kbd></sub></td>
<td align="center"><img src="docs/screenshots/thumbs/sakura.jpg" alt="Sakura Tempest"><br><b>Sakura Tempest</b><br><sub><kbd>8</kbd></sub></td>
<td align="center"><img src="docs/screenshots/thumbs/starfall.jpg" alt="Starfall Barrage"><br><b>Starfall Barrage</b><br><sub><kbd>9</kbd></sub></td>
<td align="center"><img src="docs/screenshots/thumbs/maelstrom.jpg" alt="Maelstrom Tide"><br><b>Maelstrom Tide</b><br><sub><kbd>0</kbd></sub></td>
</tr>
</table>

| | Spell | What happens |
| --- | --- | --- |
| <kbd>1</kbd> | **Ink Kraken** | Inked tentacles burst out of a glowing seal in the floor and lash the dummies. |
| <kbd>2</kbd> | **Event Horizon** | A black hole gathers above the arena, drinks in the light, then detonates as a white-hole shock dome. |
| <kbd>3</kbd> | **Tempest Crown** | A storm vortex crowns the arena, lightning pylons discharge, and the floor cracks open molten. |
| <kbd>4</kbd> | **Paper Dragon** | Origami cranes fold themselves into a paper dragon that coils around a burst of light; the scraps burn in blue fire. |
| <kbd>5</kbd> | **Thousand Blades** | Anime-style: a halo of swords rains down, a giant blade slams a dome over the arena, and it all shatters. |
| <kbd>6</kbd> | **Blood Eclipse** | A red eclipse rises, crimson slashes circle the arena and a pillar of blood light splits it. |
| <kbd>7</kbd> | **Glitch Cascade** | A wireframe cube lands, corrupts into voxels and sends neon grid shockwaves through the floor. |
| <kbd>8</kbd> | **Sakura Tempest** | A cherry tree grows from golden roots and bursts into a storm of petals and slashes. |
| <kbd>9</kbd> | **Starfall Barrage** | Meteors rain onto the dummies, then a last impact blooms into a fireball. |
| <kbd>0</kbd> | **Maelstrom Tide** | A water serpent rises out of a whirlpool and crashes over the arena. |

---

## Thirteen extra spells

Thirteen more spells were added on top of the original ten, built with a small shared kit
(`src/materials/shots/extra/ExtraKit.js` + `src/abilities/shots/ExtraShot.js`; the anime-impact spells add `StormKit.js` + `StormShot.js`, and the five showcase spells add `NovaKit.js` + `NovaShot.js`).
They show up in the HUD bar and in the editor like the others.

| Key | Spell | What happens |
| --- | --- | --- |
| <kbd>Q</kbd> | **Glacial Bloom** | Frost cracks flood the floor, three rings of ice spikes erupt, lances freeze the dummies, a crystal lotus opens under a frost dome, then everything shatters. |
| <kbd>W</kbd> | **Solar Judgment** | A sun-seal burns into the floor, runic halo bands rise, pillars of light fall on each dummy, then a verdict pillar and sun dome burst. |
| <kbd>E</kbd> | **Venom Bloom** | A toxic pool bubbles up, geysers erupt around and under the dummies, thorned vines lash out and a spore dome poisons the arena. |
| <kbd>T</kbd> | **Aurora Veil** | Two layers of aurora curtains unfurl, light motes spiral up, shafts of aurora strike the dummies and a shimmering dome closes. |
| <kbd>Y</kbd> | **Prism Array** | Six crystals orbit and beam into a giant prism that splits the light into three rainbow beams, then shatters into prismatic shards. |
| <kbd>U</kbd> | **Raijin Descent** | Anime-style storm: static crawls over the floor, warning strikes rain down, god-bolts hit each dummy, then six bolts converge into a starburst with an anamorphic streak, a chromatic shock ring and black ink shards. |
| <kbd>I</kbd> | **Flash Step** | Four light-speed dashes between the dummies carve X slashes; time stops, the slashes hang in the air, then all detonate at once. |
| <kbd>O</kbd> | **Storm Vortex** | A cyclone of speed-lined wind bands with lightning inside drags the dummies in, collapses into a needle of light and bursts, raining bolts and debris. |
| <kbd>Z</kbd> | **Solaris Lance** | A star ignites above the circle inside two gyroscope halos, fires three lances of light that each erupt in a fountain of golden streaks, then dives into the ground as a supernova with an impact frame. |
| <kbd>X</kbd> | **Abyss Gate** | The ground tears open on a spinning galaxy with a burnt black rim; it drags everything in, spits out a void orb that collapses and detonates. |
| <kbd>V</kbd> | **Crimson Fissure** | The frame bleeds red, three molten fissures with racing lightning rip toward the dummies, chain explosions run down them and the dummies detonate. |
| <kbd>B</kbd> | **Chrono Tide** | A clock sigil draws itself in the sky, drops a pillar of light into a whirlpool and stops time; the clock shatters and the tide crashes outward. |
| <kbd>N</kbd> | **Nova Burst** | An energy orb swells inside three spinning orbit rings, crushes down under converging speed lines, then goes nova: white impact frame, shock dome, floor speed-lines, bolts. |

### Five aura spells

A stone golem rises out of the floor and wears one of the tier auras of [`aura-tiers/`](../aura-tiers/)
(ported in `src/materials/shots/aura/`, shared timeline in `src/abilities/shots/AuraShot.js`):
the aura grows out of it, pulses a shockwave into the three dummies at 2.6 s, then dies down
as the golem sinks back.

| Key | Spell | What happens |
| --- | --- | --- |
| <kbd>A</kbd> | **Spectral Roots** | Glowing lime roots studded with thorns curl into a heart behind the golem, cracks run through the flagstones, leaf shards drift up. |
| <kbd>S</kbd> | **Sapphire Storm** | Stone slabs float around the golem, a jagged bolt and two lightning pillars crackle, anamorphic flares sweep the frame. |
| <kbd>D</kbd> | **Nebula Wings** | Huge violet-and-pink nebula wings full of stars unfold behind the golem over a floor infall vortex. |
| <kbd>F</kbd> | **Colosseum Eclipse** | Built on the Event Horizon path: event-horizon sphere, lensed halo, Keplerian accretion disk and screen-space lensing, ringed by a spinning golden colosseum. |
| <kbd>J</kbd> | **Supernova Crown** | A crown of crystal blades around a supernova core, crescent slashes and a wide celestial sigil. |

Each one has `scale`, `golem` (on/off), `auraGlow`, `pulseStrength`, `lightIntensity` and two colours in the editor.

### Aura attack particles (monster tests)

Each aura has a matching particle that wraps a monster's attacks, plus the impact it lands with
(`src/materials/shots/aura/wraps/`). Every test bench is the same: a golem carrying the aura throws three
wrapped attacks at the dummies (`src/abilities/shots/AuraStrikeShot.js`). Hold <kbd>Shift</kbd> with the aura's tier digit (<kbd>⇧1</kbd> … <kbd>⇧9</kbd>, <kbd>⇧0</kbd> = T10);
the five auras in the playground also answer to <kbd>Shift</kbd> + their letter.

| Key | Test | Around the attack | On impact |
| --- | --- | --- | --- |
| <kbd>⇧1</kbd> | **Crescent Strike (T1)** | Two silver crescent slashes spin around it like a buzz blade, thin arcs whirl behind, tiny ruin fragments tumble, shards glint. | Two giant crescents slash an X through the target, drawn tip-first, over the clock-dial ring. |
| <kbd>⇧2</kbd> | **Ivory Strike (T2)** | Two crossed violet-white crystal blades fly point first, a spinning triangle sigil at the crossing, orbiting shards, star dust. | Two giant blades slam down crossed, a hexagon of crystal bars rises, violet cracks and a hex seal. |
| <kbd>⇧3</kbd> | **Ruin Strike (T3)** | Three carved ruin blocks orbit it, strung by glowing threads with diamond beads; broken arcs ring the head, white flame tongues stream back. | A stone seal ring rises, three blocks slam down around the target, flame tongues erupt over the T3 star seal. |
| <kbd>⇧4</kbd> / <kbd>⇧A</kbd> / <kbd>K</kbd> | **Roots Strike (T4)** | Thorned vines coil around it, leaves and spores peel off, thorny bud at the head. | Spectral roots erupt and close on the target over a cracked seal. |
| <kbd>⇧5</kbd> | **Jade Strike (T5)** | Five jade blade-feathers fletch it like an arrow and beat open and shut, a jade boss at the head, cubes orbit, glints. | A fan of seven jade feathers rises behind the target and snaps open, cubes burst, the notched ring is cut in. |
| <kbd>⇧6</kbd> | **Cyclone Strike (T6)** | A small emerald tornado drills along it: jagged slash ribbons spiral back, wind streaks, orbiting crystals, flung leaves. | A tornado spins up around the target, crystals ride it, swirl rings turn on the floor. |
| <kbd>⇧7</kbd> / <kbd>⇧S</kbd> | **Storm Strike (T7)** | Lightning spine, arcs jumping around it and forks lunging ahead, orbiting stone chips, flare and anamorphic streak. | A bolt falls from the sky and re-strikes, arcs crawl on the floor, blue cracks. |
| <kbd>⇧8</kbd> / <kbd>⇧D</kbd> | **Nebula Strike (T8)** | A ribbon of nebula full of stars, four small galaxy wings beating around a star core, feathers. | A nebula bloom swells, galaxy swirl and infall vortex on the floor, feathers drift down. |
| <kbd>⇧9</kbd> / <kbd>⇧F</kbd> | **Eclipse Strike (T9)** | A mini event horizon: photon ring, lensed halo, accretion disk, real lensing, infalling streaks, golden shards. | The horizon swells and implodes, a golden core bursts, a ring of gold arches runs over a HUD seal. |
| <kbd>⇧0</kbd> / <kbd>⇧J</kbd> | **Crown Strike (T10)** | A spinning crown of crystal blades, crescent slashes and a dashed ring around a supernova core, diamond shards. | Seven blades rain into a ring around the target, a supernova flares, a star circle burns. |

![T1, T2, T3, T5, T6 attack particles — in flight (left) and on impact (right)](docs/img/aura-strikes-2.jpg)

**How to build your own:** see [`docs/AJOUTER_UN_SORT.md`](docs/AJOUTER_UN_SORT.md) (in French).

### Ichor Bloom — <kbd>L</kbd>

Black viscous liquid lit only by blood-red rims (`src/materials/shots/ichor/IchorKit.js`, spell in
`src/abilities/shots/IchorAbility.js`). One procedural field drives every piece: domain-warped noise inside a
four-lobed envelope with a hollow heart, which expands and then dries into broken strands. Every boundary gets a
hot red rim line, a red band just inside it, thin red veins and white-pink hot pools. Normal blending with
premultiplied alpha, so the black really darkens the scene and the red is added on top.

Ichor is drawn in and churns into an orb above the caster → the orb blooms into a flower of black liquid (facing
the camera and spread on the floor) and sprays droplets → three tendrils race along the ground, coil up the
dummies and bite with a small bloom each → they pull back, the pools dry, embers rise.
Settings: `scale`, `burstSize`, `poolSize`, `tendrils`, `glow`, `lightIntensity`, `colorLight`.

![Ichor Bloom — charge, bloom and tendrils, bite](docs/img/ichor-bloom.jpg)

▶ [Video of the full cast (MP4, 4.8 s)](docs/video/ichor-bloom.mp4)

### Violet Requiem — <kbd>;</kbd> (the key right of <kbd>L</kbd>)

Built by breaking a reference video down frame by frame, one shader per element, then matching its timings
(`src/abilities/shots/RequiemAbility.js`, pieces in `src/materials/shots/requiem/RequiemKit.js`).

| Time | What happens |
| --- | --- |
| 0 – 0.7 s | Red charge at the caster: a red star, sparks, short red slash marks flickering around it. |
| 0.7 s | A red-violet bolt falls from the sky; red blades burst out of the ground, shock ring. |
| 1.25 s | Release: magenta column, red streamers, two giant crescents, a splash of violet liquid, impact frame. |
| 1.4 – 2.3 s | Three lines of slashes race to the dummies; crescent arcs keep popping over each line. |
| 2.3 s | One wide red slash circles the arena through all three dummies. |
| 2.55 – 4.3 s | A pillar on each dummy: magenta column, fountain of violet ribbons, black blades, thin rays, black shards. |

New pieces: `beam()` (column that reads as a volume), `ribbonFan()` (twisted ribbons with stepped bands that shoot
out, erode and come back at another angle), `spikeCrown()` (black blades with a violet rim, or glowing red),
`crescent()` (slash drawn tip-first). The violet splash is the ichor field with another palette. Bolts, streaks,
flares, rings, particles and the impact frame come from the Storm/Nova kits.

![Violet Requiem — strike, release, wide slash, pillars](docs/img/requiem.jpg)

▶ [Video of the full cast (MP4, 5.6 s)](docs/video/requiem.mp4)

### Golden Lotus — <kbd>'</kbd> (two keys right of <kbd>L</kbd>)

A single-target spell: everything happens on one dummy (`src/abilities/shots/BloomAbility.js`, pieces in
`src/materials/shots/bloom/BloomKit.js`).

| Time | What happens |
| --- | --- |
| 0 – 0.35 s | A seed of light gathers at the caster over a small rosette. |
| 0.35 – 0.8 s | The seed arcs to the target, shedding petals. |
| 0.8 s | It lands: a rosette of light draws itself on the floor around the dummy. |
| 0.85 – 1.55 s | Vines spiral in; a giant bud grows closed around the dummy and swallows it. |
| 1.55 – 1.85 s | The bud trembles and heats up. |
| 1.85 s | Bloom: three rings of petals snap open, petals and pollen burst out. |
| 2.1 – 3.9 s | The lotus breathes, pollen spirals up, small blossoms pop open in a ring around it. |
| 3.9 – 4.7 s | The petals droop and burn away from their edges; the last ones are carried up. |

The petals are real meshes, not sprites: `petalGeo()` builds a curled, cupped petal, `petalMaterial()` shades it
(stepped gradient, veins, darker outside, golden rim, burn-away driven by `erode`), `flower()` arranges rings of
them and `poseFlower()` opens each ring with a small overshoot. `lotusRings()` and `blossomRings()` are the two
flower recipes; `vine()`, `mandala()`, `pollen()` and `heartGlow()` are the rest. Change the palette in `LOTUS`
or pass another one per ring to get a different flower.

![Golden Lotus — bud, bloom, open lotus, withering](docs/img/bloom.jpg)

▶ [Video of the full cast (MP4, 5.2 s)](docs/video/bloom.mp4)

---

<a id="customise-a-spell"></a>

## Customise a spell

The editor on the right opens on the spell you cast. Everything in it applies **on the next frame** — while the spell plays, and just as well on a frozen frame.

<table><tr>
<td width="64%"><img src="docs/screenshots/editor.jpg" alt="The Maelstrom Tide frozen mid-cast with the editor open: a Playback folder with play, a timeline, frame steps, speed and loop, then the spell's own sliders and colour pickers"></td>
<td width="36%" valign="top">

#### ▶ Playback

- **Play / Pause** and a **timeline** you can scrub
- **Frame steps** back and forward (1/60 s)
- **Speed** from a crawl to double time
- **Loop** the cast, or **replay** it from the top

#### ✦ The spell

Its own controls, grouped into **shape, size & motion**, **glow & intensity** and **colours**, with **Reset this spell** to go back to the shipped look.

</td>
</tr></table>

Scrubbing is a true re-simulation, not a recording: the cast is replayed deterministically up to the frame you
picked, so you can stop at any instant, orbit the camera around it, and tune what you see. Edit a slider while
paused and the frozen frame is re-simulated with the new value, so even values that act over time (a speed, a
spawn height) land exactly where they would have.

<img src="docs/screenshots/variants.jpg" alt="The same frozen frame of the Sakura Tempest three times: the shipped pink, an icy blue palette and an ember orange one, all picked in the editor" width="100%">

<sub>One frozen frame, three looks: the shipped palette, then two picked in the colour pickers. Picking a colour recolours the whole spell — petals, slashes, floor glow and sparks.</sub>

Looks you like can be saved as **presets** (export / import as JSON) from the Presets folder.

---

## Quick start

```bash
npm install
npm run dev
```

Open the URL Vite prints. To build for production:

```bash
npm run build
```

---

## Controls

| Input | Action |
| --- | --- |
| <kbd>1</kbd>–<kbd>9</kbd>, <kbd>0</kbd>, <kbd>Q</kbd> … <kbd>N</kbd>, <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> <kbd>F</kbd> <kbd>J</kbd> | Cast a spell (or arm it in MOBA mode) |
| **Drag** / **right drag** / **scroll** | Orbit / pan / zoom |
| <kbd>R</kbd> / **double-click** | Reset the view |
| <kbd>P</kbd> | Pause — the editor keeps applying |
| <kbd>G</kbd> | Show / hide the editor |
| <kbd>M</kbd> | Showcase mode / MOBA caster mode |
| **Left click** · <kbd>Esc</kbd> / **right click** | Cast · cancel (MOBA mode) |
| <kbd>C</kbd> | Clear effects |
| <kbd>H</kbd> | Hide the help panel |

In **MOBA mode** a rigged caster appears, the spell is aimed with a targeting circle, and the timeline replays the cast where it landed.

---

<a id="how-it-works"></a>

## How it works

<details>
<summary><b>Settings are the API</b></summary>

<br>

`src/config/settings.js` is the single source of truth. Shaders, particles and lights read it **every frame**, so the
editor binds straight to it and nothing is rebuilt when a value changes.

```js
import { settings } from './config/settings.js';
settings.maelstrom.serpentScale = 1.4;      // visible on the next frame
settings.sakura.colorPetalMid = '#6cc8ff';  // blue blossoms
settings.global.timeScale = 0.1;       // slow everything to a crawl
```

</details>

<details>
<summary><b>Deterministic time</b></summary>

<br>

Each spell runs on its own local clock and a seeded RNG. `app.seekTo(id, seconds)` re-seeds, recasts and steps the
whole simulation at a fixed 1/60 s, so any instant always produces the same frame. The editor's timeline uses it,
and so does the URL:

```
/?shot=<id>&t=<seconds>&hud=0
```

</details>

<details>
<summary><b>Recolouring authored colours</b></summary>

<br>

Spells mix carefully tuned literal colours around their settings. `src/shaders/lib/retint.glsl.js` re-colours each
literal relative to its setting — hue shift, saturation and brightness ratio against the default — so a new pick
recolours the whole spell, while the shipped default stays exactly as authored.

</details>

<details>
<summary><b>Checks</b></summary>

<br>

Two scripts run against the real GPU (Puppeteer, ANGLE D3D11) and keep the editor honest:

| Script | What it proves |
| --- | --- |
| `node tools/livecheck.mjs --all` | every spell control visibly changes a frozen frame, and seeking is deterministic |
| `node tools/colourcheck.mjs` | rotating a spell's colours recolours the spell, without blowing out to white or black |

</details>

---

## Project layout

```
src/
  abilities/shots/   one class per spell (local clock, onSpawn / onUpdate)
  materials/shots/   each spell's shaders and materials
  config/settings.js every tunable value, read live
  ui/                HUD, editor (Editor.js + SpellPanel.js), contact card
  world/             arena, rune circle, candles, training dummies
tools/               live-control, colour and README screenshot scripts
```

---

<div align="center">

Made by **Chiro** — [chirostudio.xyz](https://chirostudio.xyz) · [@chirovisuals](https://x.com/chirovisuals)

Open source under the [MIT license](LICENSE).

</div>
