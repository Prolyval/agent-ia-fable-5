/**
 * Shot sigils for the HUD — drawn inline so they inherit `currentColor` (the
 * slot's `--accent`) and need no image assets.
 *
 * A 100×100 box, stroke only, so each mark reads clearly at 30px in the bar.
 */

const WRAP = (body) =>
  `<svg class="glyph-svg" viewBox="0 0 100 100" aria-hidden="true" fill="none"
     stroke="currentColor" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

/** 01 Ink Kraken — a curling tentacle stroke rising out of a square seal. */
const INK = WRAP(`
  <rect x="30" y="58" width="40" height="30" rx="3"/>
  <path d="M40 70H60M40 78H52M56 76V82"/>
  <path d="M50 58C50 40 30 40 30 26C30 14 46 10 52 20C56 27 48 32 44 26"/>
`);

/** 02 Event Horizon — a black-hole core inside a tilted accretion ring. */
const HORIZON = WRAP(`
  <circle cx="50" cy="50" r="15"/>
  <ellipse cx="50" cy="52" rx="40" ry="12" transform="rotate(-14 50 52)"/>
  <path d="M28 30C36 22 64 22 72 30"/>
`);

/** 03 Tempest Crown — a spiral storm cloud over a forked bolt. */
const TEMPEST = WRAP(`
  <path d="M50 30C38 30 32 22 38 16C44 10 60 12 64 20C68 28 58 34 50 30"/>
  <path d="M20 30C26 36 74 36 80 30"/>
  <path d="M52 38L42 60H56L46 88"/>
  <path d="M49 72L60 80"/>
`);

/** 04 Paper Dragon — a folded origami crane. */
const PAPER = WRAP(`
  <path d="M14 58L50 46L86 58L50 70Z"/>
  <path d="M50 46L34 18L50 58M50 46L72 24L56 56"/>
  <path d="M14 58L8 44M86 58L94 40L84 42"/>
`);

/** 05 Thousand Blades — three swords falling point-down into a ring. */
const BLADES = WRAP(`
  <path d="M50 10V62M42 22H58M50 62L46 54M50 62L54 54"/>
  <path d="M28 20V56M22 30H34M28 56L25 50M28 56L31 50"/>
  <path d="M72 20V56M66 30H78M72 56L69 50M72 56L75 50"/>
  <ellipse cx="50" cy="78" rx="36" ry="10"/>
`);

/** 06 Blood Eclipse — an eclipse disc with corona spikes and a crescent blade. */
const ECLIPSE = WRAP(`
  <circle cx="50" cy="38" r="16"/>
  <path d="M50 12V18M50 58V64M24 38H30M70 38H76M32 20L36 24M68 20L64 24"/>
  <path d="M18 80C34 68 66 68 82 80C66 74 34 74 18 80Z"/>
`);

/** 07 Glitch Cascade — an offset wireframe cube shedding pixel blocks. */
const GLITCH = WRAP(`
  <rect x="22" y="34" width="36" height="36"/>
  <path d="M22 34L38 20H74V56L58 70M58 34L74 20"/>
  <rect x="72" y="66" width="8" height="8"/>
  <rect x="80" y="78" width="6" height="6"/>
  <rect x="64" y="82" width="6" height="6"/>
`);

/** 08 Sakura Tempest — a five-petal cherry blossom. */
const SAKURA = WRAP(`
  <circle cx="50" cy="50" r="6"/>
  <path d="M50 44C40 30 44 16 50 22C56 16 60 30 50 44Z"/>
  <path d="M56 48C70 40 84 44 78 50C84 56 70 62 56 52Z" transform="rotate(-18 50 50)"/>
  <path d="M54 56C62 70 58 84 52 78C46 84 44 70 54 56Z" transform="rotate(-20 50 50)"/>
  <path d="M46 56C38 70 24 72 26 64C20 60 30 50 46 54Z"/>
  <path d="M44 48C30 44 20 32 28 30C28 22 40 32 44 48Z" transform="rotate(10 50 50)"/>
`);

/** 09 Starfall Barrage — a meteor with a streak tail hitting a target ring. */
const STARFALL = WRAP(`
  <circle cx="58" cy="58" r="10"/>
  <path d="M51 51L16 16M60 47L34 12M47 60L12 34"/>
  <ellipse cx="62" cy="80" rx="28" ry="8"/>
`);

/** 10 Maelstrom Tide — a whirlpool beneath a curling wave. */
const MAELSTROM = WRAP(`
  <path d="M14 46C22 22 52 14 70 26C82 34 76 50 64 46C56 43 60 34 66 36"/>
  <path d="M50 84C30 84 22 74 32 66C42 58 66 60 70 70C73 78 60 80 54 74"/>
  <path d="M14 62C26 56 36 62 48 58"/>
`);

/** 11 Glacial Bloom — a six-armed frost crystal. */
const GLACIER = WRAP(`
  <path d="M50 12V88M17 31L83 69M17 69L83 31"/>
  <path d="M42 22L50 30L58 22M42 78L50 70L58 78M20 44L30 40L28 30M80 56L70 60L72 70M80 44L70 40L72 30M20 56L30 60L28 70"/>
`);

/** 12 Solar Judgment — a sun over a pillar of light. */
const SOLAR = WRAP(`
  <circle cx="50" cy="38" r="14"/>
  <path d="M50 10V16M50 60V66M22 38H28M72 38H78M30 18L34 22M70 18L66 22M30 58L34 54M70 58L66 54"/>
  <path d="M42 72H58M38 82H62M50 66V90"/>
`);

/** 13 Venom Bloom — a toxic droplet with rising bubbles. */
const VENOM = WRAP(`
  <path d="M50 12C50 12 24 44 24 62C24 77 36 88 50 88C64 88 76 77 76 62C76 44 50 12 50 12Z"/>
  <circle cx="42" cy="64" r="6"/>
  <circle cx="58" cy="74" r="3.5"/>
  <circle cx="56" cy="56" r="2.5"/>
`);

/** 14 Aurora Veil — flowing curtains of light under two stars. */
const AURORA = WRAP(`
  <path d="M14 82C26 62 26 40 38 20M38 82C50 62 50 40 62 20M62 82C74 62 74 40 86 20"/>
  <path d="M82 12V20M78 16H86M18 10V16M15 13H21"/>
`);

/** 15 Prism Array — a prism splitting a beam into three. */
const PRISM = WRAP(`
  <path d="M50 20L78 72H22Z"/>
  <path d="M6 54H34M66 50L94 36M66 58L94 58M66 66L94 80"/>
`);

/** 16 Raijin Descent — a forked bolt falling from a cloud. */
const RAIJIN = WRAP(`
  <path d="M24 30C24 20 36 14 46 20C52 10 70 12 72 26C82 26 84 40 74 42H28C20 42 18 32 24 30Z"/>
  <path d="M52 42L40 64H54L44 90M48 70L34 78"/>
`);

/** 17 Flash Step — a speed streak ending in an X slash. */
const FLASHSTEP = WRAP(`
  <path d="M8 70H44M14 58H40M20 82H42"/>
  <path d="M56 30L90 76M90 30L56 76"/>
`);

/** 18 Storm Vortex — a spiral funnel with a bolt inside. */
const CYCLONE = WRAP(`
  <path d="M14 22C34 14 70 14 86 22C70 30 34 30 20 36C36 44 66 42 76 48C64 56 40 54 32 62C42 68 58 66 60 74C54 80 46 82 48 90"/>
  <path d="M56 34L48 48H58L50 60"/>
`);

/** 19 Solaris Lance — a four-point star firing a lance downward. */
const SOLARIS = WRAP(`
  <path d="M50 8L56 30L78 36L56 42L50 64L44 42L22 36L44 30Z"/>
  <path d="M60 52L84 90M66 84H90M78 64L92 72"/>
`);

/** 20 Abyss Gate — a torn ring around a spiral. */
const ABYSS = WRAP(`
  <path d="M50 14L58 20L70 18L74 28L84 34L80 46L86 56L76 64L74 76L62 76L50 86L40 78L28 78L24 66L14 58L20 46L16 34L28 28L32 18L42 20Z"/>
  <path d="M50 50C56 50 58 44 54 40C48 34 38 40 38 50C38 62 54 66 62 58C72 48 64 30 50 28"/>
`);

/** 21 Crimson Fissure — three cracks fanning out from a point. */
const CRIMSON = WRAP(`
  <path d="M50 52L44 40L52 30L46 12M50 52L64 56L70 70L86 76M50 52L36 60L32 74L16 80"/>
  <circle cx="50" cy="52" r="5"/>
`);

/** 22 Chrono Tide — a clock face over a wave. */
const CHRONO = WRAP(`
  <circle cx="50" cy="36" r="24"/>
  <path d="M50 22V36L60 42M12 78C22 70 30 70 38 78C46 86 54 86 62 78C70 70 78 70 88 78"/>
`);

/** 23 Nova Burst — an orb inside crossed orbit rings, with rays. */
const NOVA = WRAP(`
  <circle cx="50" cy="50" r="12"/>
  <ellipse cx="50" cy="50" rx="34" ry="12" transform="rotate(-25 50 50)"/>
  <ellipse cx="50" cy="50" rx="34" ry="12" transform="rotate(35 50 50)"/>
  <path d="M50 4V14M50 86V96M4 50H14M86 50H96"/>
`);

/** 24 Spectral Roots — two roots curling into a heart over a crack. */
const ROOTS = WRAP(`
  <path d="M50 88C50 70 30 62 24 44C18 26 34 14 44 24C50 30 46 38 40 36"/>
  <path d="M50 88C50 70 70 62 76 44C82 26 66 14 56 24C50 30 54 38 60 36"/>
  <path d="M30 92L42 86M70 92L58 86"/>
`);

/** 25 Sapphire Storm — a floating slab split by a bolt. */
const SAPPHIRE = WRAP(`
  <path d="M22 26L48 18L56 30L30 36Z"/>
  <path d="M58 12L46 44H60L44 88"/>
  <path d="M68 46L84 42L86 52L70 56Z"/>
`);

/** 26 Nebula Wings — two swept wings around a small core. */
const NEBULA = WRAP(`
  <circle cx="50" cy="56" r="7"/>
  <path d="M44 52C34 30 18 22 8 26C18 36 20 52 30 62C36 66 42 62 44 58"/>
  <path d="M56 52C66 30 82 22 92 26C82 36 80 52 70 62C64 66 58 62 56 58"/>
`);

/** 27 Colosseum Eclipse — a black disc inside a segmented tilted ring. */
const COLOSSEUM = WRAP(`
  <circle cx="50" cy="44" r="16"/>
  <path d="M12 54C14 66 86 66 88 54" stroke-dasharray="9 6"/>
  <path d="M14 46C20 34 80 34 86 46" stroke-dasharray="9 6"/>
  <path d="M50 74V90M38 86H62"/>
`);

/** 28 Supernova Crown — a crown of blades over a star core. */
const SUPERNOVA = WRAP(`
  <circle cx="50" cy="60" r="9"/>
  <path d="M50 46V8M34 50L22 18M66 50L78 18M24 58L8 40M76 58L92 40"/>
  <path d="M30 84C40 76 60 76 70 84"/>
`);

/** 29 Roots Strike — a seed flying inside a coiled vine. */
const ROOTS_STRIKE = WRAP(`
  <circle cx="74" cy="30" r="8"/>
  <path d="M66 36C58 30 50 46 42 40C34 34 26 52 18 46"/>
  <path d="M64 26C52 18 46 34 36 28C28 24 22 34 12 30"/>
  <path d="M30 70L22 88M44 66L44 90M58 70L66 88"/>
`);

/** 30 Storm Strike — a bolt-wrapped projectile. */
const STORM_STRIKE = WRAP(`
  <circle cx="72" cy="32" r="9"/>
  <path d="M62 38L48 34L44 46L30 42L24 54L12 50"/>
  <path d="M54 90L60 70L50 68L58 52"/>
`);

/** 31 Nebula Strike — a star trailing a wide nebula wake. */
const NEBULA_STRIKE = WRAP(`
  <path d="M74 22L77 30L85 33L77 36L74 44L71 36L63 33L71 30Z"/>
  <path d="M64 40C48 52 30 50 12 64M60 30C44 30 28 22 14 26"/>
  <path d="M30 80C40 72 60 72 70 80"/>
`);

/** 32 Eclipse Strike — a black orb inside a ring, flying. */
const ECLIPSE_STRIKE = WRAP(`
  <circle cx="66" cy="38" r="10"/>
  <ellipse cx="66" cy="38" rx="7" ry="20" transform="rotate(30 66 38)"/>
  <path d="M50 46L18 62M48 36L14 40" stroke-dasharray="6 6"/>
  <path d="M34 84H66"/>
`);

/** 33 Crown Strike — a star core inside a ring of blades. */
const CROWN_STRIKE = WRAP(`
  <circle cx="62" cy="40" r="6"/>
  <path d="M62 18V28M62 52V62M40 40H50M74 40H84M47 25L54 32M77 55L70 48M77 25L70 32M47 55L54 48"/>
  <path d="M38 52L14 70"/>
`);

/** 34 Crescent Strike — a spinning crescent blade. */
const CRESCENT_STRIKE = WRAP(`
  <path d="M70 18C88 30 88 56 70 68C80 52 78 32 62 22Z"/>
  <path d="M40 60C22 48 22 22 40 10C30 26 32 46 48 56Z"/>
  <path d="M30 80H70M40 90H60"/>
`);

/** 35 Ivory Strike — two crossed blades over a triangle. */
const IVORY_STRIKE = WRAP(`
  <path d="M20 20L80 80M80 20L20 80"/>
  <path d="M50 30L66 58H34Z"/>
`);

/** 36 Ruin Strike — a stone block on a thread, with flames. */
const RUIN_STRIKE = WRAP(`
  <rect x="58" y="16" width="26" height="20" rx="2"/>
  <path d="M58 26L28 40"/>
  <path d="M24 90C16 76 26 70 22 58C32 66 36 78 30 90M46 90C40 80 46 72 44 64C52 72 54 82 50 90"/>
`);

/** 37 Jade Strike — a fletched arrow of feathers. */
const JADE_STRIKE = WRAP(`
  <path d="M86 50H30"/>
  <path d="M30 50L14 34M30 50L14 66M40 50L26 32M40 50L26 68"/>
  <path d="M86 50L76 44V56Z"/>
`);

/** 38 Cyclone Strike — a sideways tornado. */
const CYCLONE_STRIKE = WRAP(`
  <path d="M84 50C70 36 56 66 44 48C34 34 24 64 12 46"/>
  <path d="M80 38C64 30 52 40 40 34M80 62C64 70 52 60 40 66"/>
`);

/** 39 Ichor Bloom — a four-lobed splash of liquid around a hollow heart. */
const ICHOR = WRAP(`
  <path d="M50 38C40 22 46 10 52 8C56 20 64 24 58 38"/>
  <path d="M62 50C78 40 90 46 92 52C80 56 76 64 62 58"/>
  <path d="M50 62C60 78 54 90 48 92C44 80 36 76 42 62"/>
  <path d="M38 50C22 60 10 54 8 48C20 44 24 36 38 42"/>
  <circle cx="50" cy="50" r="6"/>
`);

/** 40 Violet Requiem — a pillar between two ribbons, a slash underneath. */
const REQUIEM = WRAP(`
  <path d="M46 8L42 70H58L54 8"/>
  <path d="M40 70C28 58 16 60 8 48M60 70C72 58 84 60 92 48"/>
  <path d="M36 70C26 72 20 78 14 76M64 70C74 72 80 78 86 76"/>
  <path d="M10 90C36 82 64 82 90 90"/>
`);

/** 41 Golden Lotus — an open lotus seen from the side. */
const BLOOM = WRAP(`
  <path d="M50 78C40 62 42 38 50 22C58 38 60 62 50 78Z"/>
  <path d="M50 78C34 72 24 54 26 38C38 46 46 60 50 78M50 78C66 72 76 54 74 38C62 46 54 60 50 78"/>
  <path d="M50 78C32 82 16 74 8 60C24 60 40 66 50 78M50 78C68 82 84 74 92 60C76 60 60 66 50 78"/>
  <path d="M24 88H76"/>
`);

/** Keyed by the ids in `ELEMENTS`. */
export const ELEMENT_SIGILS = {
  ink: INK,
  horizon: HORIZON,
  tempest: TEMPEST,
  paper: PAPER,
  blades: BLADES,
  eclipse: ECLIPSE,
  glitch: GLITCH,
  sakura: SAKURA,
  starfall: STARFALL,
  maelstrom: MAELSTROM,
  glacier: GLACIER,
  solar: SOLAR,
  venom: VENOM,
  aurora: AURORA,
  prism: PRISM,
  raijin: RAIJIN,
  flashstep: FLASHSTEP,
  cyclone: CYCLONE,
  solaris: SOLARIS,
  abyss: ABYSS,
  crimson: CRIMSON,
  chrono: CHRONO,
  nova: NOVA,
  roots: ROOTS,
  sapphire: SAPPHIRE,
  nebula: NEBULA,
  colosseum: COLOSSEUM,
  supernova: SUPERNOVA,
  rootsStrike: ROOTS_STRIKE,
  stormStrike: STORM_STRIKE,
  nebulaStrike: NEBULA_STRIKE,
  eclipseStrike: ECLIPSE_STRIKE,
  crownStrike: CROWN_STRIKE,
  crescentStrike: CRESCENT_STRIKE,
  ivoryStrike: IVORY_STRIKE,
  ruinStrike: RUIN_STRIKE,
  jadeStrike: JADE_STRIKE,
  cycloneStrike: CYCLONE_STRIKE,
  ichor: ICHOR,
  requiem: REQUIEM,
  bloom: BLOOM
};
