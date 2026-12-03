# Energy Ball Explosion (three.js)

Une orbe d'énergie style « Unity VFX pack » qui se charge puis explose en dôme doré.
Style différent de la boule de feu cel-shadée : ici tout repose sur le **verre brillant**,
le **fresnel**, l'**or HDR additif** et le bloom.

## Lancer

```bash
cd energy-ball-explosion
python3 -m http.server 8080
# puis ouvrir http://localhost:8080
```

three.js r170 est chargé depuis jsDelivr (import map). Commandes : glisser = tourner,
molette / pincement = zoom, **Rejouer**, **Taille**, **Vitesse**, **Boucle**.
`?t=2.3` fige l'animation, `&clean` cache l'interface, `&cam=x,y,z&look=x,y,z` place la caméra.

## Déroulé

| Temps | Phase |
| --- | --- |
| 0 – 0,45 s | l'orbe d'obsidienne apparaît (rebond élastique) |
| 0,3 – 1,75 s | charge : rubans dorés qui spiralent vers l'orbe, particules aspirées, tourbillon au sol qui accélère, distorsion en spirale |
| 1,2 – 1,85 s | le verre se fissure (veines dorées), l'orbe se comprime et vibre |
| 1,85 s | explosion : flash, étoile + traînée anamorphique, pics radiaux, onde de choc réfractive avec aberration chromatique |
| 1,85 – 5,2 s | deux dômes d'énergie à réseau de fissures qui se dissolvent, couronne d'éclaboussures au sol qui se consume, étincelles qui rebondissent |

## Couches

| Couche | Technique |
| --- | --- |
| Orbe (verre) | réflexion d'environnement factice, spéculaire net, liseré or fresnel, veines `crackle.png` en triplanaire |
| Orbe (cœur) | sphère additive, bandes de bruit « ridged » qui tournoient, vue à travers le verre |
| Rubans de charge | arcs générés, tête brillante / queue effilée, bruit qui défile |
| Dômes | sphères fresnel additives + réseau `crackle.png` qui défile, dissolution par bruit avec bord incandescent |
| Couronne | 32 pétales courbes `splash_petal.png` en découpe, se consument des pointes vers la base |
| Pics / étincelles | sprites instanciés orientés selon la vitesse (`slash.png`, `spark.png`), gravité + rebond |
| Sol | `swirl.png` (charge), `shock_ring.png` au sol et en l'air, lueur, point light dorée |
| Post | passe de distorsion (spirale + anneau d'onde de choc, split RGB) + bloom |

## Textures (`textures/`, générées par `tools/gen_textures.py`)

| Fichier | Contenu |
| --- | --- |
| `noise_seamless.png` | bruit tileable : R fbm, G fbm fin, B worley, A ridged |
| `crackle.png` | réseau de fissures d'énergie (tileable) |
| `flare_star.png` | étoile 4 branches + halo |
| `spark.png` | étincelle étirée |
| `slash.png` | pic d'énergie effilé |
| `splash_petal.png` | pétale à 3 pointes : R chaleur, G ordre d'érosion, B bruit, A masque |
| `shock_ring.png` | anneau d'onde de choc |
| `swirl.png` | spirale du sol |
| `energy_ramp.png` | dégradé blanc → or → ambre → brun |
| `grid_floor.png` | sol gris quadrillé (tileable) |
