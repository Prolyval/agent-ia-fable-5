# Three Live · Auras pour Roblox Studio

**Pour intégrer les dix auras et leurs particules d’attaque dans Colisée, suivre le [guide Colisée v4](../colisee/README.md).** Cette page documente le lecteur d’auras v3 également embarqué dans le plugin combiné.

Le plugin équipe un R15 avec l’une des dix auras du projet Three.js. Les mouvements, les particules et les matériaux animés sont compilés pour le lecteur Luau. Une fois le catalogue importé dans une place, il se joue localement dans le client Roblox.

**[Télécharger le plugin Roblox Studio](https://github.com/Prolyval/agent-ia-fable-5/releases/download/three-live-auras-v3.0.0/Three-Live-Auras-v3.rbxm)** · [Tous les fichiers de la version](https://github.com/Prolyval/agent-ia-fable-5/releases/tag/three-live-auras-v3.0.0)

## Essayer les auras

| Fichier | Utilisation |
| --- | --- |
| [Scène R15 avec les dix auras](https://github.com/Prolyval/agent-ia-fable-5/releases/download/three-live-auras-v3.0.0/R15-Auras-v3.rbxl) | Ouvrir dans Studio, lancer **Play**, puis appuyer sur **1** à **9** ou **0** pour choisir un rang. **Retour arrière** retire l’aura. |
| [Ailes de nébuleuse sur le joueur](https://github.com/Prolyval/agent-ia-fable-5/releases/download/three-live-auras-v3.0.0/Ailes-de-nebuleuse-R15-jouable.rbxl) | Lancer **Play** avec un avatar R15. Le rang 8 s’équipe automatiquement et suit le personnage pendant la marche. |
| [Catalogue Roblox des dix auras](https://github.com/Prolyval/agent-ia-fable-5/releases/download/three-live-auras-v3.0.0/Catalogue-10-auras-Roblox.rbxm) | Le module `ThreeLiveAuras` regroupe le lecteur Luau et les dix effets compilés pour une intégration dans sa propre place. |

| Touche | Aura | Touche | Aura |
| --- | --- | --- | --- |
| 1 | Croissant d’argent | 6 | Cyclone d’émeraude |
| 2 | Croix d’ivoire | 7 | Orage de saphir |
| 3 | Sceau des ruines | 8 | Ailes de nébuleuse |
| 4 | Racines spectrales | 9 | Éclipse du Colisée |
| 5 | Éventail de jade | 0 | Couronne supernova |

## Installer le plugin

1. Télécharger `Three-Live-Auras-v3.rbxm` et le placer dans le dossier des plugins locaux de Roblox Studio. Sous Windows, ce dossier est accessible à l’emplacement `%LOCALAPPDATA%\Roblox\Plugins`.
2. Relancer Studio et ouvrir une place. En mode édition, sélectionner le modèle R15 à équiper, puis cliquer sur l’aura voulue dans la barre **Three Live · Auras v3**.
3. Lancer **Play** pour tester l’effet. Dans une place sans rig de démonstration, cliquer sur une aura sans sélectionner de rig configure le R15 du joueur comme cible.

## Réimporter les fichiers Three.js

Le convertisseur portable Windows contient les dépendances JavaScript et Lune. Il utilise Node.js 24 et accepte le dossier `aura-tiers` contenant `js/auras`. [Convertisseur Windows](https://github.com/Prolyval/agent-ia-fable-5/releases/download/three-live-auras-v3.0.0/Convertisseur-Three-Live-v3.zip) · [Sources Three.js utilisées pour cette version](https://github.com/Prolyval/agent-ia-fable-5/tree/f7ef63caaa54629a6ea412427f3ef7b7a659fe31/aura-tiers)

1. Extraire le convertisseur puis lancer `Demarrer.cmd`. Sélectionner le dossier `aura-tiers`.
2. Dans Studio, cliquer sur **Reconvertir les sources**. Le plugin communique avec le convertisseur sur `127.0.0.1:49331`.
3. Sauvegarder la place après l’import. Les mouvements et les matériaux animés sont inclus dans le catalogue généré.

Le code du convertisseur et du lecteur se trouve dans ce dossier. Le catalogue publié porte l’identifiant `ceacbef3723c604d4578`. [Empreintes SHA-256 des fichiers](https://github.com/Prolyval/agent-ia-fable-5/releases/download/three-live-auras-v3.0.0/SHA256SUMS.txt)
