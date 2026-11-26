# AGENTS.md

Consignes pour les agents de code (et les humains) qui travaillent sur ce dépôt.
Format ouvert [AGENTS.md](https://agents.md).

## Projet

xapi-service sert l'endpoint xAPI (`/data/xAPI/*`) de Learning Locker v2. Il partage la base MongoDB
et le Redis de Learning Locker. Il est migré vers la version « 2026 » (Node 24 LTS, driver MongoDB
récent, MongoDB 8) avec **compatibilité à 100 % des données et de la configuration**.

- `master` : code d'origine (v7.1.2), **référence intacte**. On n'y développe pas.
- `v2026` : travail de migration (lot 2 du plan).
- Le plan d'ensemble, les décisions et les consignes générales (environnement de travail, VM,
  outils de test) sont dans le dépôt `profenpoche/learninglocker`, branche `v2026` :
  `AGENTS.md` et `docs/07-plan-execution.md`. Les lire d'abord.

## Où lire

| Besoin | Fichier |
|---|---|
| Fonctionnement, points à retenir pour 2026 | `docs/README.md` |
| Routes, authentification, scopes, erreurs, écarts à la spec xAPI | `docs/01-api-auth.md` |
| Collections, index, événements Redis, stockage, variables d'environnement | `docs/02-donnees-config.md` |

## Règles

- **Contrats à ne pas casser** (détails dans `docs/`) :
  - formats d'erreur JSON `{errorId, message | warnings}` et leurs messages ;
  - notification du worker : `RPUSH {REDIS_PREFIX}:statement.new` + `PUBLISH {REDIS_PREFIX}:statement.notify`, message `{"statementId","organisationId"}` ;
  - `statements.hash` (object-hash 2.x, index unique `org_lrs_hash`) et extension des pièces jointes (mime-types) ;
  - noms des collections et des variables d'environnement.
- Un comportement est validé quand les cas `xapi.*` de la référence golden (`tools/golden` du dépôt
  Learning Locker) ne montrent aucun écart, et que la suite de conformité ADL passe.
- **Ne jamais lancer `npm test` ni `dist/conformanceServer.js` sur une base qui compte** : ils font
  un `dropDatabase()` sur `MONGO_URL`. Depuis l'étape E, ce `dropDatabase()` est refusé si le nom de
  la base ne commence pas par `ll_test` (par exemple `ll_test_xapi`), et `AUTH_REPO=test` aussi.
- Commits : [Conventional Commits](https://www.conventionalcommits.org) (configuration commitlint de `package.json`).
- Documentation en français. Langage simple, phrases courtes.
