# Aura Pack (three.js)

Trois auras de personnage **qui tournent en continu** autour d'un perso style Roblox,
chacune avec son propre style de shader. Changement d'aura en fondu.

## Lancer

```bash
cd aura-pack
python3 -m http.server 8080   # puis http://localhost:8080
```

three.js r170 via jsDelivr (import map). Commandes : boutons d'aura, **Intensité**, **Vitesse**,
**Caméra auto** ; glisser = tourner, molette / pincement = zoom.
`?aura=0|1|2` choisit l'aura, `?t=3` fige le temps, `&clean` cache l'interface, `&cam=x,y,z&look=x,y,z`.

## Les auras

| Aura | Couches |
| --- | --- |
| **Trou noir** (or) | horizon noir + lentille gravitationnelle en post (l'image se courbe autour), disque d'accrétion incliné à rotation différentielle (l'intérieur tourne plus vite) avec effet Doppler, anneau de photons + image lentillée du disque face caméra, 14 arcs dorés en orbite, tourbillon de cercles au sol, éclats aspirés en spirale |
| **Ailes nébuleuse** (rose) | 12 plumes-flammes (`feather.png`) déformées dans le vertex shader (ondulation + battement), intérieur de nébuleuse qui coule, étoiles qui scintillent, pointes qui vacillent ; galaxie spirale au sol ; étincelles qui montent |
| **Couronne supernova** (cyan) | étoile de 22 cristaux à facettes (normales plates via dérivées écran) sur deux couches en contre-rotation, flare pulsant + rayons, bulle holographique (fresnel, lignes de latitude, scan), 3 anneaux pointillés en orbite, anneaux HUD au sol avec onde, éclats de cristal |

Toutes les particules sont calculées **sur le GPU** : leur position est une fonction du temps,
donc l'aura boucle à l'infini sans coût CPU.

## Textures (`textures/`)

`tools/gen_textures.py` génère `feather.png` (plume : A masque, R distance au bord, G nervure),
`sparkle.png` (étoile 4 branches), `shard.png` (éclat de cristal), `streaks.png` (traînées tileables
pour le disque et le sol). `noise_seamless.png`, `flare_star.png` et `spark.png` viennent de
`energy-ball-explosion`.
