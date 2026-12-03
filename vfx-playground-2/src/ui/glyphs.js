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
  prism: PRISM
};
