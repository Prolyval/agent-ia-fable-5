# Three Live v4 · Mesures et essai sur téléphone

## Comparer sur ton téléphone

Ouvre la place de test **Playground-4-sorts-HDR-v4** depuis le client Roblox du téléphone si tu disposes d’une version de test accessible à ton compte. Dans la scène, touche **Mesurer les FPS**, puis **Sakura Tempest**. Le compteur écarte la préparation initiale et mesure le lancer complet. Il affiche la moyenne des FPS et le temps p95 en millisecondes. Une image sur vingt prend plus de temps que cette valeur. Pour comparer deux essais, garde le même appareil, la même scène et le même niveau graphique. Le compteur tourne uniquement pendant la mesure demandée.

## Résultats sur le PC de test

Le même script client a parcouru les 149 poses du cerisier dans l’ordre, trois fois, sur chaque version. Les valeurs mesurent le temps écoulé dans l’appel Luau qui applique une pose. Studio tournait masqué avec une vue de jeu de 1 × 1 pixel. Cette mesure exclut une charge graphique représentative d’un écran de téléphone.

| Lecture de Sakura | v3 médiane | v4 médiane | v3 p95 | v4 p95 |
|---|---:|---:|---:|---:|
| Premier passage | 31,7 ms | 13,7 ms | 55,9 ms | 30,5 ms |
| Deuxième passage | 20,5 ms | 7,1 ms | 45,6 ms | 17,5 ms |
| Troisième passage | 16,8 ms | 5,1 ms | 39,4 ms | 14,6 ms |

La première préparation de Sakura a pris 49,8 s en v3 et 51,9 s en v4 pendant cet essai. Les lancers suivants de la même session réutilisent les poses 3D préparées. En v3, préparer deux cerisiers simultanés a épuisé la mémoire de maillage disponible. En v4, deux lancers décalés de 0,55 s sont allés au bout en mode Play.

## Fidélité des textures et de la lumière

| Sort | Écritures de pixels évitées sur une lecture dans l’ordre | Échantillons de lumière importés |
|---|---:|---:|
| Sakura Tempest | 70,3 % | 744 |
| Crimson Fissure | 85,6 % | 672 |
| Chrono Tide | 84,4 % | 696 |
| Nova Burst | 81,3 % | 672 |

Ces pourcentages comptent les octets RGBA soumis au lecteur de textures. Studio a relu 559 textures animées et 36 poses supplémentaires en changeant d’instant. Les 595 empreintes SHA-256 correspondent aux données RGBA exportées. Cette comparaison porte sur les entrées du moteur de rendu.

Sur quatre instants du cerisier, dont un retour en arrière, 211 642 positions de sommets des couches visibles indépendantes de la caméra ont aussi été relues en mode édition. Elles correspondent aux positions 3D exportées, à leur précision d’encodage de 1/512 d’unité.

Les couleurs, positions et intensités des lampes, la couleur des runes et le flash sont échantillonnés dans le Playground à 120 Hz, indépendamment des 24 poses par seconde. Sur la deuxième lampe de Nova Burst à 2,033 s, la source vaut 1,70818. La v3 maintenait la valeur 0, tandis que le lecteur v4 a appliqué 1,70818 avant adaptation à l’atténuation de Roblox. L’éclairage des surfaces, le halo et les reflets dépendent aussi du moteur et de la scène.
