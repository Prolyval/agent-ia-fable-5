# Fire Style — Grand Fireball (three.js)

Une boule de feu style anime **peinte / cel-shadée** : bandes de couleur franches, contour
rouge sombre, flammes découpées nettes. Pas de sphère lumineuse floue : le volume vient de
plusieurs coques de flammes superposées qu'on voit à travers les trous des autres.

## Lancer

Il faut un petit serveur local (les textures sont chargées en `fetch`) :

```bash
cd fire-style-fireball
python3 -m http.server 8080
# puis ouvrir http://localhost:8080
```

three.js r170 est chargé depuis jsDelivr (import map dans `index.html`) ; aucune
installation n'est nécessaire.

**Commandes :** glisser = tourner autour, molette / pincement = zoom, bouton **Rejouer**,
curseurs **Taille** et **Vitesse**, case **Boucle**.
`?t=2.2` fige l'animation à 2,2 s, `&clean` cache l'interface.

## Déroulé

| Temps | Phase |
| --- | --- |
| 0 – 0,9 s | Charge : des braises convergent vers la bouche, la bouche s'illumine |
| 0,6 – 2,2 s | Jet de feu depuis la bouche qui gonfle la boule |
| 2,4 – 3,25 s | Lancement : la boule accélère avec une traînée de feu |
| 3,25 s | Impact : explosion, onde de choc au sol et en l'air, fissures incandescentes |
| 3,25 – 7 s | Les flammes se consument, les braises retombent |

## Couches de l'effet

| Couche | Technique |
| --- | --- |
| Cœur blanc-jaune | sphère, shader de bruit tournoyant, presque pas érodée |
| 3 coques de flammes | icosphère déplacée par le bruit (les flammes lèchent vers le haut, puis vers l'arrière en vol), recherche de bruit en **vortex**, érosion à seuil dur + contour encré, couleurs prises dans `fire_ramp.png` |
| 16 langues de flamme | rubans courbes doubles (lisibles sous tous les angles) texturés par `flame_mask.png`, pointe qui fouette |
| Jet de bouche / traînée | tube déformé, bruit qui défile le long, bords érodés |
| Particules de flamme | sprites instanciés lus dans `flame_flipbook.png` (8×8 images), se consument et refroidissent avec l'âge |
| Braises | sprites additifs `ember.png` étirés selon la vitesse |
| Sol | `ground_cracks.png` qui rougeoie sous la boule et à l'impact, lueur orange, `shockwave_ring.png` qui s'étend et s'érode |
| Lumières | point light orange qui suit la boule (scintillement), flash à l'impact, lumière de bouche |
| Post | distorsion de chaleur (`noise_seamless.png`) autour de la silhouette + bloom réglé serré |

## Textures (`textures/`)

Toutes générées par `tools/gen_textures.py` (numpy + Pillow, déterministe) :

| Fichier | Taille | Contenu |
| --- | --- | --- |
| `noise_seamless.png` | 512² | bruit **tileable** : R fbm, G fbm fin, B cellules worley, A bruit « ridged » |
| `flame_flipbook.png` | 1024² RGBA | 64 images (8×8) d'une flamme cel-shadée qui boucle |
| `flame_mask.png` | 256×512 RGBA | une langue de flamme recourbée : RGB = chaleur, A = masque |
| `ember.png` | 64² RGBA | étincelle étirée |
| `shockwave_ring.png` | 512² RGBA | anneau de feu dentelé avec stries radiales |
| `ground_cracks.png` | 1024² RGBA | réseau de fissures incandescentes |
| `fire_ramp.png` | 256×8 | palette anime en bandes (gauche = le plus chaud) |
| `baseplate_stud.png` | 128² | tuile de baseplate à plot (tileable) |

Régénérer : `python3 tools/gen_textures.py`.
