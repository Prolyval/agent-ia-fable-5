# Skills Pack (three.js)

Quatre compétences lancées par le même perso style Roblox, chacune construite couche par couche
d'après sa planche de décomposition : Boule de feu IMPACT+, Cascading Torrent, Photon Laser Beam et
Pyroclastic Impact. Tout est en three.js r170 avec des ShaderMaterial maison ; les textures sont
générées par `tools/gen_textures.py`, sans asset externe.

## Lancer

```bash
cd skills-pack
python3 -m http.server 8080   # puis http://localhost:8080
```

Commandes : 4 boutons de compétence, **Rejouer**, **Vitesse** (0.1–2), **Boucle**.
Glisser pour tourner, molette ou pincement pour zoomer.
URL : `?skill=0..3`, `?t=1.5` (temps figé, rendu déterministe), `&clean` (sans UI), `&cam=x,y,z&look=x,y,z`.

## 1. Boule de feu IMPACT+ (`js/skills/fireball.js`)

| Phase | Temps | Couches |
| --- | --- | --- |
| Charge | 0 – 0.7 s | noyau dans la main, 3 arcs qui tournent et se resserrent, étincelles qui convergent, lumière de main |
| Noyau | — | sphère blanc-jaune, scintillement de flammes à l'intérieur |
| Flammes extérieures | — | coque de flamme déformée dans le vertex shader, étirée vers l'arrière selon la vitesse |
| Traînée | 0.7 – 1.45 s | ruban de 40 points (historique de position) avec érosion de bruit, puffs de flamme |
| Flash | 1.45 s | étoile + trait horizontal (~0.02 s à pleine intensité), micro-éclairs fins |
| Explosion | +0.0 – 0.4 s | couronne de flammes, langues verticales, étincelles qui rebondissent, débris chauds |
| Anneaux et résidus | +0.4 – 3 s | 2 anneaux de feu au sol, brûlure, petites flammes au sol, braises, fumée |

## 2. Cascading Torrent (`js/skills/torrent.js`)

| Couche | Technique |
| --- | --- |
| Portail | disque d'écume qui s'ouvre au-dessus de la cible, gouttes au bord |
| Nappe d'eau | 2 nappes courbes (lèvre en Bézier puis chute) ; stries `water_streaks.png` qui défilent, front d'arrivée `uFront` et fin de coulée `uTail` |
| Écume qui éclabousse | gouttelettes étirées avec gravité et rebond, puffs d'écume, couronnes d'éclaboussures périodiques |
| Brume montante | puffs alpha bleutés qui montent et grossissent |
| Ondes et décal d'écume | disque de bassin, `foam_ring.png` au sol, 4 ondes qui s'étendent en boucle |

## 3. Photon Laser Beam (`js/skills/laser.js`)

| Couche | Technique |
| --- | --- |
| Charge de la bouche | étoile en hauteur qui grossit, photons qui convergent vers elle |
| Décal de visée | 2 cercles de runes (`rune_circle.png`) qui tournent en sens inverse et pulsent |
| Rayon central | 3 cylindres imbriqués : noyau blanc, lueur cyan avec stries, gaine fine (fresnel) |
| Spirales en hélice | 3 rubans en hélice générés dans le vertex shader, révélés depuis le haut |
| Impact | lueur au sol, onde de choc, brûlure, étincelles radiales qui rebondissent, brume cyan |

## 4. Pyroclastic Impact (`js/skills/pyroclastic.js`)

| Couche | Technique |
| --- | --- |
| Météore | roche en dodécaèdre avec fissures de lave, traînée de feu et de fumée |
| Flash et lueur | étoile, hémisphère de flash, grosse lumière ponctuelle |
| Boule de feu roulante | 24 sphères « billow » opaques déplacées par bruit triplanaire, qui roulent, montent et refroidissent du blanc-feu à la fumée sombre éclairée en orange par-dessous, puis se dissolvent |
| Étincelles et débris | étincelles étirées et 48 roches chaudes qui tournent et rebondissent |
| Onde de choc et poussière | anneau de feu au sol, mur de poussière qui roule vers l'extérieur, cratère |
| Fumée montante | colonne de billows et puffs de fumée, braises qui montent |

## Fichiers

```
index.html            UI + importmap three r170
js/core.js            scène, perso, caméra, sol, bloom, pools de particules (sparks / glow / smoke), débris, décals
js/main.js            boucle, sélection des compétences, temps figé
js/skills/*.js        une compétence par fichier : { name, duration, reset(), update(t, dt), hide() }
textures/*.png        générées par tools/gen_textures.py (python3 + numpy + Pillow)
```

Les particules sont des sprites instanciés gérés côté CPU, avec des couleurs par particule.
`spark` : sprites alignés sur la vitesse. `glow` : puffs additifs. `smoke` : puffs alpha avec érosion
de bruit. Les puffs ne passent jamais sous le sol, ce qui évite les bords coupés net.
