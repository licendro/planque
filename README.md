# Orion

Launcher Windows pour FiveM (version classique, GTA V Legacy) : un pseudo, une config de mods et un réglage ReShade par serveur.

- `src/core.js` : fichiers FiveM, ReShade, pseudo, statut des serveurs (testé par `npm test`)
- `src/packs.js` : packs graphiques (ENB, ReShade, textures, citizen), triés, posés et retirés
- `src/main.js` : fenêtre, lancement du jeu, données
- `src/ui/` : interface
- `src/scene/` : la planète 3D (three.js), assemblée dans `src/ui/scene.js` par `npm run scene`

Les mods désactivés sont déplacés dans `FiveM\Orion-reserve`, jamais supprimés. Avant la première modification d'un fichier de FiveM (`CitizenFX.ini`, `ReShade.ini`, `fivem.cfg`), une copie `.orion-original` est gardée à côté.

    npm install
    npm start        # lancer
    npm test         # tests
    npm run dist     # créer l'exe dans dist/

Les packs importés sont dans `FiveM\Orion-packs`. Quand un pack est en place, les fichiers d'origine attendent dans `Orion-packs\original` et reviennent dès qu'on le retire. « FiveM d'origine » retire le pack et remet les mods, l'ENB et le ReShade du joueur, notés dans `Orion-packs\perso.json`.

## Publier une mise à jour

1. Écrire les changements dans `NOUVEAUTES.txt` (une ou deux phrases, affichées dans le launcher).
2. Augmenter `version` dans `package.json`.
3. Pousser sur `main`.

GitHub teste sur Windows, compile l'exe et publie la version. Chaque launcher la voit au démarrage puis toutes les 6 heures, contrôle l'empreinte de l'installateur et s'installe en quittant. `Orion.exe` est un installateur silencieux : il pose Orion dans le compte Windows, sans droits administrateur, puis l'ouvre. Le dépôt doit être public pour que les launchers puissent la télécharger.

Qui contrôle ce compte GitHub contrôle le launcher de tout le monde : active la double authentification.
