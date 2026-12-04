# Gold / Silver Aura (three.js)

Système d'aura premium autour d'un perso style Roblox, deux variantes qui partagent les mêmes
shaders : un paramètre `uSharp` transforme les flammes douces (GOLD) en traits nets (SILVER) et la
palette passe en fondu.

| | GOLD | SILVER |
| --- | --- | --- |
| Énergie | or en fusion, reflets blanc-or | platine liquide, reflets blanc glacé |
| Rubans | `ribbon_flow.png` larges, bords en flammes | `ribbon_sharp.png` fins, segmentés |
| Particules | poussière scintillante (`dust.png`) | fragments métalliques qui tournent et flashent (`fragment.png`) |

## Lancer

```bash
cd gold-silver-aura
python3 -m http.server 8080   # puis http://localhost:8080
```

Commandes : **Gold / Silver**, **Activer / Désactiver**, **Surge** (déclenche une poussée), **Intensité**,
**Caméra auto** ; glisser = tourner, molette / pincement = zoom.
URL : `?v=silver`, `?t=3` (temps figé), `&clean`, `&cam=x,y,z&look=x,y,z`.

## Couches

| Couche | Technique |
| --- | --- |
| Énergie près du corps | 2 capsules déformées dans le vertex shader ; langues de flamme (ou stries) qui montent, découpées par seuil de bruit, dessinées surtout sur la silhouette (fresnel) pour garder le perso visible |
| Rubans montants | 10 rubans en hélice construits dans le vertex shader (rayon qui se resserre vers le haut, ondulation), texture qui défile vers le haut |
| Arcs en orbite | 6 arcs inclinés qui tournent lentement, segmentés en SILVER |
| Particules | GPU (position = fonction du temps) : poussière, fragments, étincelles, gerbe de surge |
| Sol | cercle orné `ground_ring.png` (2 couches en contre-rotation), ondes `ripple_ring.png` calées sur le battement, onde de choc de surge, lueur, lumière colorée sur la baseplate |

**Rythme :** battement double toutes les 1,6 s, turbulence continue, poussée d'énergie (surge) toutes les
4,5 – 7 s : flash, gerbe d'étincelles, grande onde au sol.

**Cycle :** activation 1,4 s (l'aura monte des pieds derrière un front lumineux, le cercle s'ouvre),
boucle d'idle sans couture, désactivation 1 s (l'aura redescend dans le sol).

## Textures (`textures/`, générées par `tools/gen_textures.py`)

| Fichier | Contenu |
| --- | --- |
| `noise_seamless.png` | bruit tileable (R fbm, G fbm fin, B worley, A ridged) |
| `ribbon_flow.png` | ruban d'énergie doux, transparent, tileable en x |
| `ribbon_sharp.png` | trait lumineux net segmenté, transparent, tileable en x |
| `spark.png` | étincelle étirée |
| `dust.png` | grain de poussière scintillant |
| `fragment.png` | éclat métallique à facettes |
| `ground_ring.png` | masque de cercle au sol (anneaux, graduations, pointillés, losanges) |
| `ripple_ring.png` | masque d'onde au sol |
| `baseplate_stud.png` | tuile de baseplate sombre à plot |
