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
