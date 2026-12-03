# Golden Aura (three.js)

Une aura en **or massif** autour d'un perso style Roblox : pas de l'énergie ni des flammes, mais de
vraies pièces 3D en métal. Le matériau est un PBR métallique éclairé par une environment map, avec
des gravures lumineuses dessinées dans le shader.

## Lancer

```bash
cd golden-aura
python3 -m http.server 8080   # puis http://localhost:8080
```

Commandes : **Activer / Désactiver**, **Éclat** (reflet qui balaie tout l'or), **Intensité**,
**Vitesse**, **Caméra auto**. Glisser pour tourner, molette ou pincement pour zoomer.
URL : `?t=4` (temps figé), `&offAt=5` (désactive à 5 s), `&off` (démarre éteinte), `&clean`,
`&cam=x,y,z&look=x,y,z`.

## Pièces

| Pièce | Construction |
| --- | --- |
| Sceau au sol | 4 anneaux segmentés extrudés et biseautés ; gravures : double rainure + encoches, code-barres, veines craquelées, rainure simple ; 4 étoiles ornementales dans les trous ; rotations alternées |
| Lames en spirale | 4 lames hélicoïdales à section en losange (arête centrale + tranchants), qui se dessinent vers le haut à l'activation ; tranchants lumineux et reflet qui court le long de la lame |
| Croissants | 2 lames en croissant barbelées (forme générée, barbes orientées vers les pointes), tranchant intérieur lumineux, nervure gravée, gemme étoile sertie au centre |
| Halo | 9 tuiles gravées (bordure, étoile, chevrons) derrière la tête + cadran fin à 96 graduations |
| Orbites | 3 orbites fines inclinées portant des cristaux octaédriques et des perles lumineuses |
| Scintillements | sprites étoile à 4 branches qui tournent et clignotent |

## Le look « or massif »

- `MeshStandardMaterial` avec metalness 1, rugosité 0.22–0.42 et couleur or `#d9952a` ; les reflets
  viennent d'une `RoomEnvironment` passée par PMREM.
- `goldMat()` injecte du GLSL via `onBeforeCompile` :
  - `goldPattern(p, n)` dessine les gravures en espace objet. Elles sont antialiasées avec `fwidth`
    et restent nettes à tous les zooms.
  - un liseré de fresnel ;
  - un reflet « éclat » qui balaie l'aura en diagonale toutes les 5,5 s ;
  - la matérialisation : un seuil de bruit 3D avec un bord incandescent.
- Battement toutes les 2,6 s : les gravures pulsent et une onde lumineuse parcourt le sceau au sol.
- Le perso est anthracite avec un liseré doré. Une lumière ponctuelle dorée éclaire le sol à
  dalles sombres.

## Cycle

Activation (~2,5 s) : sceau au sol (de l'intérieur vers l'extérieur), lames, croissants, tuiles du
halo une à une, cadran, orbites, scintillements. Ensuite la boucle d'idle tourne en continu.
La désactivation rejoue la même timeline à l'envers, 1,4× plus vite.

## Fichiers

```
index.html, main.js
textures/   sparkle.png, tiles.png, face.png, noise_seamless.png
tools/gen_textures.py   (python3 + numpy + Pillow)
```
