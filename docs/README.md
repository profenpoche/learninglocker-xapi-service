# Documentation technique d'xapi-service

xapi-service implémente l'endpoint xAPI (`/data/xAPI/*`) du LRS Learning Locker v2. Il partage la base MongoDB et le Redis de Learning Locker. Cette documentation décrit le fork `profenpoche/learninglocker-xapi-service` (branche `master`, v7.1.2 + 2 commits CI, août 2023), pour préparer sa mise à jour en version 2026.

La documentation de Learning Locker lui-même se trouve dans le dépôt `profenpoche/learninglocker` (branche `v2026`), dossier `docs/`. Le plan d'ensemble de la version 2026 y est décrit dans `06-migration-2026.md`.

## Sommaire

| Document | Contenu |
|---|---|
| [01-api-auth.md](01-api-auth.md) | Démarrage et pile HTTP, toutes les routes xAPI (statements, State, profils d'activité et d'agent, `/about`, `/activities`, `/agents`), authentification Basic et Bearer, scopes, validation, format des erreurs, écarts à la spec xAPI 1.0.3, tests existants et suite de conformité ADL, obsolescence côté HTTP |
| [02-donnees-config.md](02-donnees-config.md) | Connexion MongoDB, collections et documents écrits, index, événements vers le worker Learning Locker (Redis, SQS), stockage des fichiers, **inventaire complet des variables d'environnement**, build, dépendances et risques pour 2026 |

## Fonctionnement en bref

- **Express 4 + TypeScript 6.0**, Node 24 (branche `v2026` ; TypeScript 4.3 et Node 16 à l'origine). Quatre sous-applications dans `src/apps/` : `statements`, `states`, `activities` (profils d'activité), `agents` (profils d'agent et Person).
- **Authentification** à chaque requête par lecture directe de la base Learning Locker : `client` (clé et secret Basic en clair), `oAuthTokens` (Bearer), `organisations` (expiration), `lrs`. Pas de JWT, pas d'`APP_SECRET`.
- **Écriture d'un statement** : validation, calcul du `hash` (object-hash), insertion dans `statements`, puis, sans attendre la fin : voiding, références, `fullActivities`, `lrs.statementCount`, pièces jointes, et notification du worker Learning Locker par Redis (`RPUSH {REDIS_PREFIX}:statement.new` + `PUBLISH {REDIS_PREFIX}:statement.notify`, message `{"statementId","organisationId"}`).
- **State et profils** : collections `states`, `agentProfiles`, `activityProfiles` ; contenu JSON en base, contenu binaire dans le stockage fichiers ; ETag pour les profils.
- **Socle commun** : presque toute l'infrastructure (erreurs, CORS, helmet, logs, connexion Mongo, gestion des signaux) vient du paquet interne `jscommons@6.0.0`, abandonné.

## Points à retenir pour la version 2026

1. **`jscommons` doit être internalisé**, en conservant à l'identique les formats d'erreur JSON (`{errorId, message | warnings}`) et les messages.
2. **Driver Mongo 4.14 → 6.x/7.x.** Le seul changement d'API bloquant porte sur `findOneAndUpdate`/`findOneAndDelete` (26 endroits, `lastErrorObject` et `.value`) : toute la gestion des ETag en dépend. Le service n'a jamais été testé sur MongoDB ≥ 5.
3. **Aucun index n'est créé par ce service.** Ceux de `statements` et `fullActivities` viennent des migrations de Learning Locker. `states`, `agentProfiles` et `activityProfiles` n'en ont aucun.
4. **Le replica set n'est pas requis** : `replicaSet=rs0` n'apparaît que dans les exemples.
5. **Contrats de données liés à des bibliothèques** : `statements.hash` (object-hash 2.x, index unique `org_lrs_hash`) et extension des pièces jointes (mime-types 2.1.35, recalculée à la lecture). Ne pas monter ces versions sans test de non-régression sur des données réelles.
6. **Alignement avec Learning Locker** :
   - `REDIS_PREFIX` identique et non vide des deux côtés (défaut ici `LEARNINGLOCKER`, aucun côté Learning Locker) ;
   - ne pas utiliser `EVENTS_REPO=sqs` ni `ENABLE_QUEUE_PRIORITY=true` avec le worker actuel : les statements ne seraient jamais traités ;
   - les variables de stockage ont d'autres noms que les `FS_*` de Learning Locker (tableau de correspondance dans [02-donnees-config.md §3.2](02-donnees-config.md)).
7. **Opérations destructrices** : `npm test` et `dist/conformanceServer.js` font un `dropDatabase()` sur `MONGO_URL` (base `learninglocker_v2` par défaut). `AUTH_REPO=test` désactive l'authentification. Ne jamais les lancer avec une configuration de production.
8. **Filets de non-régression disponibles** : 325 fichiers de tests mocha, et la suite de conformité LRS de l'ADL (`test.sh`, à épingler sur un commit). Les statements sont surtout testés au niveau service : ajouter des tests HTTP et des réponses de référence enregistrées sur la v7.1.2.

## Méthode

Documentation établie par lecture du code source. Les dépendances internes (`jscommons`, `xapi-validation`, `rulr`, `xapi-statements`) ont été lues dans leurs paquets npm publiés. Rien n'a été exécuté : les points marqués « à confirmer » ou « à tester » doivent être vérifiés sur une instance qui tourne.
