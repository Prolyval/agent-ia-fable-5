# Prompt pour Claude Code relié à Roblox Studio

À copier tel quel dans la session Claude Code qui pilote ta map (Roblox Studio + MCP).

---

Tu travailles sur ma place Roblox Studio ouverte (map VFX). Objectif : remplacer les auras des monstres par les
10 auras « Three Live », et entourer les compétences de chaque monstre de la particule d'attaque de son aura.
Avance étape par étape et montre-moi ce que tu trouves avant toute suppression.

## Sources (dépôt GitHub Prolyval/agent-ia-fable-5)

- Plugin Studio (v3.0.0) : https://github.com/Prolyval/agent-ia-fable-5/releases/download/three-live-auras-v3.0.0/Three-Live-Auras-v3.rbxm
- Catalogue des 10 auras (module `ThreeLiveAuras` + lecteur Luau) : https://github.com/Prolyval/agent-ia-fable-5/releases/download/three-live-auras-v3.0.0/Catalogue-10-auras-Roblox.rbxm
- Empreintes SHA-256 : https://github.com/Prolyval/agent-ia-fable-5/releases/download/three-live-auras-v3.0.0/SHA256SUMS.txt
- Page de la version : https://github.com/Prolyval/agent-ia-fable-5/releases/tag/three-live-auras-v3.0.0
- Code du plugin et du lecteur (à lire avant d'écrire le script) : https://github.com/Prolyval/agent-ia-fable-5/tree/main/roblox/three-live-auras
  - `README.md` et `LIRE.txt` : installation et utilisation ;
  - `Client.luau` : exemple d'utilisation du module (`require(ReplicatedStorage.ThreeLiveAuras)(rig)` puis `reader.equip(index)`) ;
  - `Runtime.luau` : exigences du rig.
- Particules d'attaque (sources Three.js, référence visuelle seulement) :
  https://github.com/Prolyval/agent-ia-fable-5/tree/claude/brave-cannon-gxui1x/vfx-playground-2/src/materials/shots/aura/wraps
  - un fichier par aura (`crescentWrap.js` … `crownWrap.js`) : `createWrap()` = ce qui entoure l'attaque,
    `createImpact()` = l'impact, `trail` = traînée, `palette` = couleurs ;
  - descriptions : tableau « Aura attack particles » de
    https://github.com/Prolyval/agent-ia-fable-5/blob/claude/brave-cannon-gxui1x/vfx-playground-2/README.md
  - images : https://github.com/Prolyval/agent-ia-fable-5/blob/claude/brave-cannon-gxui1x/vfx-playground-2/docs/img/aura-strikes.png
    et https://github.com/Prolyval/agent-ia-fable-5/blob/claude/brave-cannon-gxui1x/vfx-playground-2/docs/img/aura-strikes-2.jpg

## Ce qu'il faut savoir avant de commencer

- Le plugin compile et joue **les auras** seulement. Il **ne convertit pas** les particules d'attaque : celles-ci
  sont à reconstruire en Roblox natif (étape 6).
- N'essaie pas de reconvertir les sources avec le convertisseur : utilise le catalogue déjà compilé de la v3.0.0.
- Le lecteur d'aura demande un **rig R15** : `Humanoid` (RigType R15), `HumanoidRootPart`, `UpperTorso`,
  `LowerTorso`, `Head`, `LeftFoot`, `RightFoot`. Le calcul tourne côté **client**.
- Index des auras : 1 Croissant d'argent, 2 Croix d'ivoire, 3 Sceau des ruines, 4 Racines spectrales,
  5 Éventail de jade, 6 Cyclone d'émeraude, 7 Orage de saphir, 8 Ailes de nébuleuse, 9 Éclipse du Colisée,
  10 Couronne supernova.

## Étapes

0. **État des lieux (lecture seule).** Liste : les monstres (modèles, type de rig), les auras actuelles (instances,
   scripts, dossiers qui les créent), et le système de compétences des monstres (quel script déclenche une attaque,
   où naît le projectile ou la hitbox, où l'impact est détecté). Montre-moi la liste.

1. **Sauvegarde.** Sauvegarde la place (Fichier > Enregistrer / Publier) et garde une copie locale `.rbxl` datée.
   Si tu ne peux pas le faire toi-même, demande-le-moi et attends ma confirmation.

2. **Installer le plugin.** Télécharge `Three-Live-Auras-v3.rbxm`, vérifie son SHA-256 avec `SHA256SUMS.txt`, puis
   copie-le dans `%LOCALAPPDATA%\Roblox\Plugins`.

3. **Redémarrer Studio.** Seulement après la sauvegarde confirmée : ferme Studio, relance-le, rouvre la place,
   vérifie que la barre « Three Live · Auras v3 » est là et que la connexion MCP est revenue.

4. **Importer le catalogue.** Télécharge `Catalogue-10-auras-Roblox.rbxm` et place son module `ThreeLiveAuras` dans
   `ReplicatedStorage` (si tu ne peux pas importer un fichier local, demande-moi de glisser le `.rbxm` dans Studio).

5. **Retirer les anciennes auras.** Supprime les auras listées à l'étape 0 (instances et scripts qui les recréent),
   sans toucher au reste des monstres. Donne-moi la liste de ce qui a été supprimé.

6. **Particules d'attaque (Roblox natif).** Crée un ModuleScript `ReplicatedStorage.AuraAttackFX` :
   - `AuraAttackFX.wrap(part, tier)` : accroche à la pièce de l'attaque (projectile, arme, hitbox) des
     `ParticleEmitter`, `Trail`, `Beam` et une `PointLight` qui reproduisent la particule de l'aura ; renvoie une
     fonction pour l'enlever ;
   - `AuraAttackFX.impact(position, tier)` : joue l'impact au sol (flash de 0 à 0,3 s, tenue jusqu'à 1,4 s, disparu à
     2,2 s), avec un cercle ou sceau au sol (`Decal`/`ImageLabel` sur une pièce plate ou `Beam` en anneau).
   - Couleurs (palette des fichiers sources) et idée de chaque particule :

     | Tier | Aura | Clair | Chaud | Moyen | Profond | Autour de l'attaque | Impact |
     | --- | --- | --- | --- | --- | --- | --- | --- |
     | 1 | Croissant d'argent | #a8c0ff | #f4f8ff | #86a6ff | #2440d8 | 2 croissants qui tournent comme une scie, éclats | 2 croissants géants en X, cadran au sol |
     | 2 | Croix d'ivoire | #b590ff | #f4ecff | #a88cff | #3a1c8c | 2 lames de cristal croisées, triangle lumineux | 2 lames géantes plantées en X, hexagone de cristaux |
     | 3 | Sceau des ruines | #bcd0ff | #ffffff | #9fc4ff | #3d6bff | 3 blocs de pierre en orbite reliés par des fils, flammes blanches | sceau de pierre, blocs qui tombent, flammes en cercle |
     | 4 | Racines spectrales | #9dff4a | #e9ffb0 | #9cff4a | #2f9a0a | lianes épineuses enroulées, feuilles et spores | racines qui jaillissent et se referment |
     | 5 | Éventail de jade | #3dff9a | #d8ffe9 | #17b56c | #04402a | 5 plumes de jade en empennage qui battent | éventail de 7 plumes qui s'ouvre |
     | 6 | Cyclone d'émeraude | #3dff90 | #c8ffd9 | #22d86a | #047a3c | petite tornade autour de l'attaque, feuilles | tornade qui se lève, anneaux au sol |
     | 7 | Orage de saphir | #6a9cff | #f2f8ff | #69a6ff | #1438c8 | éclairs autour, arcs, éclats de pierre | éclair tombé du ciel, arcs au sol |
     | 8 | Ailes de nébuleuse | #9b6dff | #ffe6fb | #b06dff | #3a1fb8 | ruban de nébuleuse étoilé, 4 petites ailes | nébuleuse qui gonfle, vortex au sol, plumes |
     | 9 | Éclipse du Colisée | #ffb84a | #fff4dc | #ffb347 | #1b3fd6 | mini trou noir : anneau lumineux, disque, éclats dorés | implosion, explosion dorée, arches d'or |
     | 10 | Couronne supernova | #5a8cff | #e8f0ff | #6aa0ff | #1b3aa8 | couronne de lames de cristal qui tourne | 7 lames qui tombent en cercle, supernova |

   - Garde la lumière modérée (pas d'écran blanc) et limite le nombre de particules pour tenir plusieurs monstres à la fois.

7. **Script des monstres.**
   - Chaque monstre qui porte une aura reçoit un attribut `AuraTier` (1 à 10) et le tag CollectionService `AuraMonster`.
   - Un LocalScript dans `StarterPlayerScripts` équipe l'aura des monstres tagués avec
     `require(ReplicatedStorage.ThreeLiveAuras)(monstre).equip(AuraTier)`. Il le fait seulement pour les monstres
     proches du joueur, et retire l'aura quand ils s'éloignent ou meurent. Vérifie dans `Runtime.luau` comment
     retirer une aura proprement.
   - Si un monstre n'est pas R15, ne force pas : signale-le-moi et propose une solution.
   - Dans le système de compétences : quand un monstre avec `AuraTier` lance une compétence, le serveur envoie un
     `RemoteEvent` (`AuraAttackFX`) aux clients avec la pièce de l'attaque et le tier. Les clients appellent
     `wrap(part, tier)`, puis `impact(position, tier)` au moment du coup.
   - Ne change pas les dégâts, la portée ni le rythme des compétences : uniquement le visuel.

8. **Test.** Lance Play et place au moins un monstre de chaque tier. Vérifie la sortie (aucune erreur), les FPS avec
   plusieurs monstres, et l'aura + la particule d'attaque sur chacun. Fais des captures et donne-moi un résumé.

9. **Sauvegarde finale** de la place une fois que tout marche.
