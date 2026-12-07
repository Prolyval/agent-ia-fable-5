# Colisée · Dix auras et leurs dix kits d’attaque

Le monstre porte une aura persistante. Quand il lance une compétence, le client utilise le rang de cette aura pour choisir l’enveloppe, la traînée, les particules et l’impact du lancer. Un même monstre peut donc changer de kit en changeant d’aura. Le serveur de Colisée garde la responsabilité des compétences et des coups.

**[Copier le prompt pour l’agent connecté à Studio](../../prompts/COLISEE_AURAS_ATTAQUES.md)** · [Télécharger la version v5](https://github.com/Prolyval/agent-ia-fable-5/releases/tag/three-live-colisee-v5.0.0)

[Guide v5](Guide-Three-Live-v5.md) · [Sources du convertisseur et des lecteurs](src) · [Mesures par sort](Mesures-Three-Live-v5.json)

## Choisir le bon fichier

| Besoin | Fichier |
| --- | --- |
| Mettre à jour le plugin local dans Studio | [Three-Live-Auras-et-Attaques-v5.rbxm](https://github.com/Prolyval/agent-ia-fable-5/releases/download/three-live-colisee-v5.0.0/Three-Live-Auras-et-Attaques-v5.rbxm) |
| Intégrer les données compilées dans Colisée via Studio ou MCP | [Colisee-10-auras-et-10-attaques-v5.rbxm](https://github.com/Prolyval/agent-ia-fable-5/releases/download/three-live-colisee-v5.0.0/Colisee-10-auras-et-10-attaques-v5.rbxm) |
| Jouer les dix auras et leurs attaques sur un R15 | [R15-Auras-et-Attaques-v5.rbxl](https://github.com/Prolyval/agent-ia-fable-5/releases/download/three-live-colisee-v5.0.0/R15-Auras-et-Attaques-v5.rbxl) |
| Recompiler après avoir modifié les sources Three.js | [Convertisseur Windows](https://github.com/Prolyval/agent-ia-fable-5/releases/download/three-live-colisee-v5.0.0/Convertisseur-Three-Live-v5.zip) |

Le pack d’intégration contient les deux lecteurs extraits du plugin et une table de correspondance. Ils sont prêts à jouer sans Node.js, Chrome ou serveur HTTP en jeu. Les quatre sorts dont Sakura relèvent du [plugin Playground HDR séparé](../three-live-playground/README.md).

## Installer ou mettre à jour

1. **Plugin local.** Télécharger le premier fichier et l’installer dans `%LOCALAPPDATA%\Roblox\Plugins`. Si une ancienne copie enregistre déjà les barres Three Live Auras ou Attaques, identifier cette copie et la sauvegarder hors du dossier des plugins avant de la remplacer. Conserver les autres plugins, dont Playground HDR. Studio charge le fichier local au prochain démarrage. Avec une session MCP déjà ouverte, intégrer directement le pack dans la place courante et laisser la session tourner.
2. **Place du jeu.** En mode édition, importer le deuxième fichier comme modèle local dans un dossier de préparation. Sa racine est `ThreeLiveColisee`. Dans `ReplicatedStorage`, placer **une seule copie** de ses enfants `ThreeLiveAuras`, `ThreeLiveStrikes` et `ThreeLiveKitParRang`. Garder les enfants de chaque module ensemble. Comparer les attributs de build avant de remplacer une ancienne copie. Préserver les adaptateurs de monstres et de combat propres à Colisée. Si un module a été personnalisé, comparer son code avant toute substitution.
3. **Vérification.** Le catalogue des auras a `ThreeLiveBuild = 06208ece130d00dc9ebc` et contient `T1` à `T10`. Le catalogue des attaques a `ThreeLiveStrikeBuild = ee3d550aa38bf34bc5f8df64380af03a3e411050f55ba3e02a0f41510c820176` et `require(ThreeLiveStrikes).List()` renvoie dix clés. Chaque kit possède `Config`, `wrap` et `impact`. Les émissions de particules sont décrites dans `Config` et jouées par `Trails` avec les silhouettes de `Masks`. [Empreintes des fichiers](https://github.com/Prolyval/agent-ia-fable-5/releases/download/three-live-colisee-v5.0.0/SHA256SUMS.txt)
4. **Essai des boutons.** Sur une place d’essai, sélectionner un R15 puis une aura dans **Three Live · Auras v3**. Le plugin combiné conserve ce nom de barre. Dans **Three Live · Attaques**, utiliser **Importer les attaques**, puis **Tester une attaque**. Le bouton installe le catalogue v5 de schéma 2. Lors du remplacement d’un catalogue reconnu, le plugin garde l’ancienne copie dans `ServerStorage.ThreeLiveVersionsPrecedentes`. Le branchement aux combats de Colisée se fait avec les modules, indépendamment du sélecteur clavier de la démo.

### Importer via MCP

Depuis la racine d’une copie locale du dépôt, ces commandes téléchargent les deux fichiers de Colisée et mettent uniquement le pack à disposition de Studio sur la machine. Le serveur requiert Node.js et vérifie le SHA-256 du pack avant de l’ouvrir.

```powershell
gh release download three-live-colisee-v5.0.0 --repo Prolyval/agent-ia-fable-5 --pattern "Colisee-10-auras-et-10-attaques-v5.rbxm" --pattern "Three-Live-Auras-et-Attaques-v5.rbxm" --dir .\livraison-colisee
node .\roblox\colisee\servir-pack.mjs .\livraison-colisee\Colisee-10-auras-et-10-attaques-v5.rbxm
```

Garder le processus local ouvert pendant le transfert. L’agent lit le fichier [preparer-import.luau](preparer-import.luau) et passe son contenu à `execute_luau` du MCP Studio, avec le bon `studio_id` et `datamodel_type = "Edit"`. Le script restaure le réglage HTTP après le transfert et renvoie `ServerStorage.ThreeLiveColisee`. Fermer ensuite le serveur local et effectuer la comparaison des modules de l’étape 2 avant de les installer dans `ReplicatedStorage`. Après validation, retirer le dossier de préparation devenu inutile.

## Associer le rang du porteur au bon effet

| Rang | Aura | Kit d’attaque |
| ---: | --- | --- |
| 1 | Croissant d’argent | `crescentStrike` |
| 2 | Croix d’ivoire | `ivoryStrike` |
| 3 | Sceau des ruines | `ruinStrike` |
| 4 | Racines spectrales | `rootsStrike` |
| 5 | Éventail de jade | `jadeStrike` |
| 6 | Cyclone d’émeraude | `cycloneStrike` |
| 7 | Orage de saphir (Foudre) | `stormStrike` |
| 8 | Ailes de nébuleuse | `nebulaStrike` |
| 9 | Éclipse du Colisée | `eclipseStrike` |
| 10 | Couronne supernova | `crownStrike` |

Utiliser l’attribut ou la configuration d’aura que le serveur de Colisée maintient déjà. Si le jeu n’en possède aucun, établir un rang répliqué sur le modèle du monstre, par exemple `AuraTier` de 1 à 10. Un rang absent ou 0 conserve le comportement habituel. Le tableau est aussi disponible en [ModuleScript](ThreeLiveKitParRang.luau).

```luau
-- Côté client. Conserver ce lecteur pour toute la durée de vie du porteur.
local store = game:GetService("ReplicatedStorage")
local lecteur = require(store.ThreeLiveAuras)(rigCompatible)
lecteur.equip(rang)
-- Lors d’un changement, appeler lecteur.equip(nouveauRang).
-- Au retrait de l’aura ou à la disparition du porteur, appeler lecteur.clear().
```

Le lecteur fourni cherche `HumanoidRootPart` et mesure les pièces du corps R15. Le contrôleur de démonstration cible un seul rig. Avec un autre squelette, passer `{root = ancrage, scale = echelle, footOffset = hauteurDesPieds}` au lecteur. Le second argument facultatif de `equip` accepte une heure de départ serveur partagée. Pour les monstres personnalisés, réutiliser l’adaptateur de Colisée ou adapter uniquement l’ancrage, la hauteur du corps, le niveau des pieds et le parent visuel. Mesurer le corps avant de lui ajouter l’aura. Utiliser un lecteur par porteur et exclure les objets du VFX des contours de combat et des mesures du monstre. [Code du lecteur d’auras](src/Runtime.luau)

```luau
-- Ces lignes correspondent à des événements DISTINCTS du combat.
local store = game:GetService("ReplicatedStorage")
local attaques = require(store.ThreeLiveStrikes)
local kits = require(store.ThreeLiveKitParRang)
local kit = kits[rangAuDepart]
if not kit then return end
local effet = attaques.Prepare(kit, echelle) -- conserver par identifiant de lancer
-- Début de charge facultatif
effet:Charge(attacheDuLanceur)
-- Départ confirmé
effet:Launch(projectileOuFonctionDePose)
-- Contact confirmé
effet:Hit(positionDuCoup, positionDuSol) -- le sol est facultatif
-- Si le tir manque sa cible ou est annulé, appeler effet:Destroy().
```

Conserver le kit choisi au départ jusqu’à la fin du lancer. Une seconde attaque, même du même monstre, a son propre lecteur. Pour un coup instantané, utiliser l’origine et le contact réels de la compétence. Après `Hit`, le lecteur termine lui-même son impact et ses particules. Supprimer la référence du registre du jeu et laisser l’effet finir. Protéger les préparations qui cèdent la main si la cible disparaît entre-temps. [Lecteur des attaques](src/Strikes.luau) · [Lecteur des particules](src/Trails.luau)

## Sources et reconversion

Les dix auras intégrées proviennent de la [révision compatible d’aura-tiers](https://github.com/Prolyval/agent-ia-fable-5/tree/f7ef63caaa54629a6ea412427f3ef7b7a659fe31/aura-tiers). Les dix attaques proviennent des [kits Three.js](https://github.com/Prolyval/agent-ia-fable-5/tree/0724f5d98ee1c1197d0a176a4dab96d677a6d228/vfx-playground-2/src/materials/shots/aura/wraps) et des [classes de compétences](https://github.com/Prolyval/agent-ia-fable-5/tree/0724f5d98ee1c1197d0a176a4dab96d677a6d228/vfx-playground-2/src/abilities/shots). Ces liens fixent les révisions pour retrouver les bonnes sources indépendamment des changements de branche.

Pour une reconversion, extraire le convertisseur Windows, utiliser Node.js 24 et Chrome ou Edge, puis passer le chemin absolu de `aura-tiers` ou `vfx-playground-2` à `Demarrer.ps1`. Le bouton **Reconvertir les sources** contacte `127.0.0.1:49334` en édition. Les dix kits utilisent le contrat `AuraStrikeShot`. Les matériaux et la géométrie des attaques sont échantillonnés. La distorsion du décor d’Éclipse et les traitements globaux du banc Three.js peuvent différer en jeu. Les mesures de performances du plugin Playground portent sur ses propres sorts.
