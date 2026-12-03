# Aura Tiers — 10 auras autour d'un golem de pierre

Dix auras en boucle, du **T1 (commun)** au **T10 (rare)**, rendues en temps réel avec la
même technique que le dépôt VFX Shots 2 : three.js r185 `WebGPURenderer` (repli WebGL2
automatique), matériaux nodaux TSL, bloom HDR + étalonnage, particules GPU déterministes.

| Tier | Rareté | Aura | Ce qu'on voit |
|---|---|---|---|
| T1 | Commun | Croissant d'argent | grand croissant tranchant argent-bleu (bandes anime, dents dentelées, stries qui coulent), arcs traînants, ruines flottantes (arche, colonne), cadran d'horloge au sol |
| T2 | Commun | Croix d'ivoire | deux lames de cristal violet-blanc croisées, triangle lumineux, éclats de cristal, anneau hexagonal de barres de cristal, fissures violettes |
| T3 | Commun | Sceau des ruines | 5 blocs de ruines en arc reliés par des fils lumineux à perles de diamant, arcs brisés autour de la tête, langues de flamme-éclair blanches, sceau de pierre avec étoile |
| T4 | Peu commun | Racines spectrales | racines épineuses lime en forme de cœur/arche (sève qui monte), fissures lime qui rayonnent depuis les pieds, feuilles lumineuses |
| T5 | Peu commun | Éventail de jade | éventail de 9 plumes-lames de jade à épaulements, cubes de cristal vert, anneau cranté au sol |
| T6 | Peu commun | Cyclone d'émeraude | 3 rubans tranchants dentelés en spirale (tornade), traits de vent, cristaux bipyramides, anneaux tourbillonnants |
| T7 | Rare | Orage de saphir | éclair central + 2 piliers, branches vers 4 dalles de pierre flottantes, flares aux impacts, anneau d'orage fissuré |
| T8 | Rare | Ailes de nébuleuse | ailes galaxie bleu/violet (nébuleuse fbm + étoiles scintillantes) à bords roses, vortex bleu au sol, scintillements |
| T9 | Rare | Éclipse du Colisée | **chemin Horizon** : sphère d'horizon noire à anneau de photons, halo lentille gravitationnelle (arcs Gargantua), disque d'accrétion képlérien, distorsion écran, traînées qui tombent dans le trou ; anneau d'or segmenté (arches de colisée) incliné, cristaux bleus et or, HUD bleu à segments dorés |
| T10 | Rare | Couronne supernova | couronne de 7 pics de cristal saphir à diamants, étoile centrale pulsante, arcs concentriques + lames croissant, grand cercle à pointes d'étoile, cercle magique au sol |

## Lancer

Servir le dossier (les modules ES ne marchent pas en `file://`) :

```bash
cd aura-tiers
python3 -m http.server 8080
# puis http://localhost:8080
```

Paramètres d'URL :

- `?aura=1..10` — aura affichée au chargement
- `?t=3` — temps figé (seek déterministe par pas de 1/60 s), utile pour les captures
- `&clean` — masque l'interface
- `&spin` — rotation automatique de la caméra
- `&backend=webgl` — force le repli WebGL2
- `&cam=x,y,z&look=x,y,z` — caméra manuelle

Interface : barre des tiers (défilable sur téléphone), curseurs **Intensité** et **Vitesse**,
case **Caméra auto**. Le changement d'aura fait un fondu sortie → entrée.

## Technique (reprise du dépôt)

- **TSL / node materials** : `MeshBasicNodeMaterial` additifs pour tout ce qui brille,
  `MeshStandardNodeMaterial` pour la pierre et le sol.
- **Soft cap HDR** (`softCapHDR` du dépôt) pour que les superpositions additives ne saturent pas.
- **Rampes en bandes** anti-aliasées avec `fwidth` (look anime) et lignes procédurales AA.
- **Éclairs** : déplacement du point milieu + rubans face caméra regénérés ~14×/s depuis
  une graine (équivalent de `lightningPath` / `RibbonBatch` du StormKit).
- **Particules GPU** : position = fonction pure du temps → seek déterministe.
- **Post** : `RenderPipeline` → `pass()` → `bloom()` → `renderOutput` → grade
  (contraste, saturation, vignette).
- Sol en dalles procédurales (Voronoï + fissures) avec flaque et fissures teintées par l'aura.

## Chemin « Horizon » (sort Event Horizon du dépôt)

`js/kit/horizon.js` porte la technique de `src/materials/shots/horizon/` du dépôt VFX Shots 2 :

- sphère d'horizon des événements noire + anneau de photons très fin ;
- halo lentille gravitationnelle (arcs supérieur/inférieur alignés sur la normale du disque, plasma en couloirs, Doppler) ;
- disque d'accrétion multicouche à cisaillement képlérien et beaming Doppler ;
- **distorsion écran** : proxys sur un calque dédié (RG = direction, B = force, A = couverture) rendus dans un buffer demi-résolution, puis la couleur de la scène est échantillonnée à travers ces décalages avant le bloom (le golem masque la distorsion derrière lui) ;
- traînées qui spiralent vers le centre, vortex au sol (bruit « ridged »), flare anamorphique, orbe central à rayons.

Utilisé par T9 (tout le chemin), T10 (orbe + flare anamorphique), T8 (vortex au sol) et T7 (flares anamorphiques aux impacts).

## Fichiers

```
index.html            page + importmap three r185
js/core.js            renderer, caméra, sol, golem, pierre, sceaux, cristaux, post
js/main.js            sélection des tiers, fondus, UI, boucle / seek
js/kit/tsl.js         helpers TSL (softCap, bands, aaLine, strips, arcs, particules)
js/kit/horizon.js     chemin Horizon (trou noir, lentille, disque, distorsion…)
js/kit/fx.js          glow strips, flammes, éclairs, cristaux, billboards, SDF
js/kit/noise.js       bruits simplex/fbm/voronoi (copié du dépôt VFX Shots 2, MIT)
js/auras/t01…t10      une aura par fichier
```
