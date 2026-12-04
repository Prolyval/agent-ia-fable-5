# Ajouter un sort (méthode utilisée pour les 5 sorts « extra »)

Les 5 sorts ajoutés — **Glacial Bloom** (`Q`), **Solar Judgment** (`W`), **Venom Bloom** (`E`),
**Aurora Veil** (`T`), **Prism Array** (`Y`) — suivent tous la même recette. Un nouveau sort = **1 fichier de
sort + 1 bloc de réglages + 4 lignes d'enregistrement**.

## 1. Le fichier du sort : `src/abilities/shots/<Nom>Ability.js`

Il hérite de `ExtraShot` (qui hérite de `ShotAbility`) et ne contient que ce qui le rend unique :

| Méthode | Rôle |
| --- | --- |
| `build()` | crée les meshes (`this.add(géométrie, matériau)` ou `this.addInstanced(...)`) |
| `buildParticles()` | récupère les systèmes de particules partagés (`this.ctx.particles.get(nom, {...})`) |
| `scheduleHits()` | programme les coups sur les mannequins (`this.hitDummy(nom, temps, force, couleur)`) |
| `tick(t, dt, fade)` | appelé à chaque frame ; **tout dérive de `t`** (jamais de `Date.now()`), ce qui rend la timeline scrubbable |

Aides fournies par `ExtraShot` : `this.once(id, temps, t, fn)` (événement unique), `this.impact(x, z, {...})`
(onde de choc au sol + secousse caméra), `this.flash(couleur)`, `this.lights(dt, a, b)` (2 lumières poolées),
`this.emitRate(...)` (émission de particules à débit fractionnaire), `this.placeBeam(mesh, from, to, rayon)`.

## 2. Les briques visuelles : `src/materials/shots/extra/ExtraKit.js`

* `createExtraFloorMaterial(FloorMode.X)` — motif au sol : `SUN`, `FROST`, `TOXIC`, `AURORA`, `PRISM`.
* `createExtraShellMaterial()` + `buildExtraTube / buildExtraCurtain / buildExtraDome` — faisceaux, piliers,
  rideaux, dômes additifs (stries animées, fondu base/sommet, fresnel).
* `createExtraSolidMaterial()` + `buildExtraSpike / buildExtraCrystal` — solides cristallins avec liseré fresnel.

Tous les uniforms sont exposés sur `material.uniforms` : le sort écrit `mat.uniforms.uIntensity.value = ...`
à chaque frame. Pour un nouveau motif, ajoutez un `FloorMode` et un bloc `If(...)` dans le shader du sol.

## 3. Les réglages : `src/config/settings.js`

Ajoutez un bloc `settings.<id>`. **L'éditeur se génère tout seul** à partir de ce bloc :

* une clé `#rrggbb` devient un sélecteur de couleur (`colorXxx`) ;
* une clé finissant par `Glow`, `Opacity`, `Intensity`, `Strength`… va dans « Glow & intensity » ;
* le reste va dans « Shape, size & motion » ;
* `cooldown`, `castAnim`, `zoneRadius`, `range`, `minRange` sont réservés au gameplay (cachés de l'éditeur).

## 4. L'enregistrement (4 endroits)

1. `settings.js` : ajouter l'id dans `ELEMENTS` et une entrée dans `ELEMENT_META` (label, couleur d'accent, touche).
2. `src/abilities/AbilityManager.js` : `import` + entrée dans `ABILITY_TYPES` + id dans `PORTED_SHOTS`.
3. `src/input/InputManager.js` : un `case 'KeyX':` qui émet `('action', 'ability', <index dans ELEMENTS>)`.
4. `src/ui/glyphs.js` : un pictogramme SVG et son entrée dans `ELEMENT_SIGILS`.

## 5. Tester

```bash
npm install
npm run dev
# aperçu figé d'un instant précis, sans interface :
#   http://127.0.0.1:5173/?shot=glacier&t=2.6&hud=0
```

## Conseils appris en route

* `vec3(vec3, float)` est invalide en TSL (4 composantes) : additionnez plutôt un flottant au vec3.
* Évitez les motifs en cellules `floor()` sans masque rond : ils donnent des carrés (voir les étincelles du givre).
* Additif + plusieurs couches = surexposition vite : les matériaux du kit passent par `softCapHDR`, et il vaut mieux
  commencer avec des intensités basses (0.5–1.0) puis monter.
* Gardez la durée ≤ 6 s : le curseur de la timeline de l'éditeur va de 0 à 6.

## Style « impact anime » (Raijin Descent `U`, Flash Step `I`, Storm Vortex `O`)

Ces trois sorts héritent de `StormShot` et utilisent `src/materials/shots/extra/StormKit.js` :

* **Éclairs** : `lightningPath()` génère un éclair (déplacement de points médians + branches) à partir d'une graine.
  La graine vaut `floor(t × flickerRate)` : l'éclair se redessine par à-coups, comme une animation dessinée
  « en deux images », au lieu de glisser. Ils sont dessinés par `RibbonBatch` en rubans face caméra.
* **Traînées / entailles / vent** : `createStreakMaterial()` (lignes de vitesse qui défilent, bords déchiquetés,
  tête blanche). `buildHelixStrip()` pour les bandes de vent en spirale.
* **Flash étoilé** : `createFlareMaterial()` (cœur, rayons qui sautent à chaque pas, longue traînée horizontale).
* **Onde de choc chromatique** : `createShockRingMaterial()` (R, V, B à des rayons décalés + lignes radiales).
* **Aberration chromatique plein écran** : `this.aberration(x)` pousse `fxPost.aberration` (ajouté au réglage
  `post.chromaticAberration` sans le modifier).
* **Contraste** : `impactBurst()` mélange étincelles bleues, braises orange et éclats d'encre noire (particules non
  additives) — c'est ce contraste qui donne le côté « top tier ».

## Style « showcase » (Solaris `Z`, Abyss `X`, Crimson `V`, Chrono `B`, Nova `N`)

Ces cinq sorts héritent de `NovaShot` (qui hérite de `StormShot`) et utilisent
`src/materials/shots/extra/NovaKit.js`, où tous les matériaux sont procéduraux (aucune texture) :

| Matériau | Ce qu'il dessine |
| --- | --- |
| `createPortalMaterial()` | faille au sol : bord déchiré noir + galaxie en spirale (bras, poussière, étoiles) |
| `createClockMaterial()` | horloge magique : anneaux, 60 graduations, glyphes, bande de runes, deux aiguilles |
| `createFissureMaterial('glow' / 'scorch')` | fissure : cœur blanc + lave, ou sol brûlé noir |
| `createWaterVortexMaterial()` | tourbillon d'eau : bras d'écume, vaguelettes, crête qui s'éloigne |
| `createOrbMaterial({ isVoid })` | orbe d'énergie (additif) ou orbe du vide (noir, bord coloré) |
| `createOrbitRingMaterial()` | anneau gyroscopique en tirets « comète » |
| `createScreenFxMaterial()` | **impact frame** collée à la caméra : lignes de vitesse radiales, vignette, flash |

Helpers de `NovaShot` : `setScreen(t, { lines, vignette, flash, focus, ... })` pour l'impact frame,
`geyser(...)` pour une fontaine de traits qui jaillit puis se résorbe, `radialStreaks(...)` pour les
traits de vitesse qui fusent au sol. Chaque sort règle `impactFrame` dans `settings.js` : mettez-le à `0`
si l'effet plein écran vous gêne.

## Style « aura » (Racines `A`, Orage de saphir `S`, Ailes de nébuleuse `D`, Éclipse du Colisée `F`, Couronne supernova `J`)

Ces cinq sorts héritent de `AuraShot` (qui hérite de `ExtraShot`). Chaque fichier de sort ne fait
qu'une chose : `createAura()` renvoie une aura de `src/materials/shots/aura/auras/` (copie des auras
de `aura-tiers/`). `AuraShot` fournit le reste : golem invoqué (`buildGolem()` dans `AuraCore.js`),
montée de l'aura, onde de choc sur les mannequins à 2,6 s, lumières, disparition.

Pour en ajouter une sixième :

1. copier l'aura de `aura-tiers/js/auras/tXX_*.js` dans `src/materials/shots/aura/auras/` et
   remplacer les imports (`../core.js` → `../AuraCore.js`, `../kit/*.js` → `../*.js`,
   `../kit/noise.js` → `../../../../shaders/tsl/noise.js`) ;
2. créer `src/abilities/shots/<Nom>AuraAbility.js` (10 lignes, voir `EclipseAuraAbility.js`) ;
3. l'enregistrer aux 4 endroits habituels (réglages + `ELEMENTS` + `ELEMENT_META`, `AbilityManager`,
   `InputManager`, `glyphs.js`).

Deux règles propres aux auras :

* **Horloge par objet.** TSL compile chaque shader une seule fois, donc `uTime` et `G.level` ne
  peuvent pas être de simples uniforms partagés : ils lisent `object.userData.aura` à chaque draw
  (`uniform(0).onObjectUpdate(...)`). `AuraShot` pose cet objet sur tous les meshes du sort, ce qui
  permet à deux lancers de la même aura de vivre avec leur propre horloge.
* **Espace local.** Les auras sont dessinées à l'échelle du golem (≈ 6,8 m) puis réduites (`scale`
  ≈ 0,34). Tout ce qui est calculé dans le vertex shader (billboards Horizon, traînées, particules)
  repasse donc par `modelWorldMatrix` et multiplie ses tailles par l'échelle de l'objet.

## Particules d'attaque des auras (tests : `Maj` + chiffre du palier)

Chaque aura a sa particule « d'attaque » pour les monstres qui la portent, dans
`src/materials/shots/aura/wraps/` : `crescentWrap.js` (T1), `ivoryWrap.js` (T2), `ruinWrap.js` (T3),
`rootsWrap.js` (T4), `jadeWrap.js` (T5), `cycloneWrap.js` (T6), `stormWrap.js` (T7), `nebulaWrap.js` (T8),
`eclipseWrap.js` (T9), `crownWrap.js` (T10). Chaque fichier exporte un **kit** (format décrit dans `common.js`) :

* `createWrap()` → `{ group, seed?, update?(t, state) }` : à accrocher sur l'attaque (projectile, dash, coup).
  Repère local : tête à l'origine, déplacement vers +Z (orienter avec `group.lookAt(cible)`) ;
* `createImpact()` → `{ group, update?(t, state) }` : à poser au sol sur la cible au moment de l'impact ;
* `trail` : la traînée laissée en espace monde (systèmes de `ctx.particles`) ;
* `palette` : couleurs pour lumières, flash et mannequins.

Chaque instance lit son état dans `object.userData.aura` (`bindAuraState(group, state)`) :
`{ time, level }` pour l'enveloppe, `{ time, level, grow, flash, age }` pour l'impact.

`AuraStrikeShot.js` est le banc de test commun (golem, 3 lancers, traînées, impacts, lumières) ;
un test d'aura tient en 10 lignes (voir `StormStrikeAbility.js`). Touches : `Maj` + le chiffre
du palier (`Maj+1` … `Maj+9`, `Maj+0` = T10). Les cinq auras du playground répondent aussi à `Maj` + leur
lettre (`Maj+A`/`K`, `Maj+S`, `Maj+D`, `Maj+F`, `Maj+J`).
