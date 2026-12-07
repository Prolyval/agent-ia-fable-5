# Three Live v5 pour Colisée

## Voir le résultat

Ouvrir **R15-Auras-et-Attaques-v5.rbxl** dans Studio et lancer **Play**. Le mannequin R15 porte les ailes de Nébuleuse puis lance son attaque. Les touches **1 à 9**, puis **0**, choisissent le rang. **R** relance le même sort. La démonstration fait ensuite défiler les rangs. Les deux catalogues sont intégrés dans la place.

## Installer ou reconvertir

1. Sous Windows, installer **Three-Live-Auras-et-Attaques-v5.rbxm** dans `%LOCALAPPDATA%\Roblox\Plugins`. Garder une seule copie active du plugin combiné. Studio charge les plugins locaux à son prochain démarrage.
2. En édition, **Three Live · Attaques → Importer les attaques** installe ou actualise le catalogue fourni. **Tester une attaque** utilise le catalogue de la place. Sélectionner un R15 puis une aura dans **Three Live · Auras v3**, nom historique de la barre des auras. Les catalogues remplacés par ces imports sont conservés dans `ServerStorage.ThreeLiveVersionsPrecedentes`. Inspecter ces sauvegardes avant de publier une place afin de maîtriser sa taille.
3. Pour ajouter les catalogues à un jeu qui gère déjà ses combats, importer **Colisee-10-auras-et-10-attaques-v5.rbxm**. Dans le dossier `ThreeLiveColisee`, placer les trois ModuleScripts dans `ReplicatedStorage` après comparaison avec les modules du jeu. Garder les branchements de combat et les réglages propres au projet.
4. Pour reconvertir des sources, extraire **Convertisseur-Three-Live-v5.zip** en entier. Sous Windows, utiliser Node.js 24 et Chrome ou Edge. Lancer `Demarrer.cmd` et choisir le dossier `vfx-playground-2` pour les attaques ou `aura-tiers` pour les auras compatibles. Dans Studio, activer les requêtes HTTP pour l’import local et cliquer sur **Reconvertir les sources**. Le serveur écoute sur `127.0.0.1:49334`. Une place équipée joue ensuite ses effets localement.

Le convertisseur détecte les classes concrètes dérivées de `AuraStrikeShot` avec un identifiant littéral, un kit et des réglages. Il capture les callbacks du kit, ses deux phases, sa lumière et ses émissions. Le format d’attaque v5 est le schéma 2. Déplacer le ModuleScript avec tous ses enfants. [Kits d’attaque Three.js](https://github.com/Prolyval/agent-ia-fable-5/tree/0724f5d98ee1c1197d0a176a4dab96d677a6d228/vfx-playground-2/src/materials/shots/aura/wraps) · [Sources d’auras utilisées](https://github.com/Prolyval/agent-ia-fable-5/tree/f7ef63caaa54629a6ea412427f3ef7b7a659fe31/aura-tiers)

## Brancher un porteur dans Colisée

```luau
local store = game:GetService("ReplicatedStorage")
local auras = require(store.ThreeLiveAuras)
local kits = require(store.ThreeLiveKitParRang)
local attaques = require(store.ThreeLiveStrikes)

-- R15, une fois par porteur côté client
local lecteur = auras(rig)
lecteur.equip(rang, debutAuraServeur)

-- Autre rig : fournir la pièce d’ancrage, les studs par unité source
-- et la distance verticale, dans le repère de la pièce, jusqu’aux pieds.
-- local lecteur = auras(monstre, {root = ancrage, scale = 0.75, footOffset = 2})

-- Préparer un lecteur par lancer. Chaque ligne suivante correspond
-- à un événement distinct du système de combat existant.
local effet = attaques.Prepare(kits[rangAuDepart], echelleDuSort)
effet:Charge(attacheDeLaMain)
effet:Launch(projectile)
effet:Hit(positionDuCoup, positionDuSol)
-- Tir manqué ou annulé : effet:Destroy()
-- Porteur retiré : lecteur.clear()
```

Le second argument de `equip` est facultatif. Pour synchroniser deux clients, répliquer la même valeur de `workspace:GetServerTimeNow()` relevée sur le serveur à l’attribution de l’aura. La lecture rattrape alors l’animation après chargement. Équiper une fois par changement de rang. Sur les attaques, garder le rang relevé au départ jusqu’à l’impact. Plusieurs tirs peuvent se chevaucher.

## Ce que mesure la v5

Les dix attaques utilisent au moins deux fois plus d’intervalles de pose que la v4. L’import augmente automatiquement la fréquence lorsqu’il reconnaît un changement discret cadencé par le temps dans le callback de géométrie. Pour Foudre, l’impact contient 529 poses sur 2,2 secondes. Le lecteur choisit directement la pose correspondant au temps écoulé à chaque mise à jour. La piste lumineuse du coup isolé est évaluée à environ 240 Hz à l’import, puis interpolée en jeu. L’enveloppe conserve sa fin de course pendant les 120 premières millisecondes de l’impact.

Les couleurs de sommets sont partagées lorsqu’elles suivent exactement la même évolution RGBA sur toute une phase. Les maillages fixes d’une même aura sont partagés tant qu’au moins un porteur les utilise. Les ailes animées, l’ancrage, la phase et les déformations restent propres à chaque porteur.

Le comparatif numérique porte sur les positions et l’alpha de points visibles communs, dans le repère source, sur vingt phases. Les positions de référence proviennent d’une autre exécution GPU de Three.js à des instants intermédiaires. Le reflet du sol, le bloom et la diffusion des lumières dépendent aussi du moteur Roblox. La réfraction du décor par Éclipse reste une différence connue. Les performances sur téléphone demandent une mesure sur appareil.
