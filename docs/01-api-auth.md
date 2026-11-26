# 01. API xAPI : routes, authentification, conformité

> [Index](README.md) · Fork `profenpoche/learninglocker-xapi-service`, branche `master` (v7.1.2 + 2 commits CI, août 2023).

Le comportement de `jscommons@6.0.0`, `@learninglocker/xapi-validation@4.0.0` et `rulr@4.0.2` a été lu dans leurs paquets npm publiés. Versions résolues (`yarn.lock` d'origine, reprises à l'identique dans `package-lock.json` en v2026) : express 4.17.3, mongodb 4.14.0, cors 2.8.5, helmet 3.23.3, winston 2.4.5, newrelic 7.5.0, query-string 6.14.1, jsonwebtoken 8.5.1.

## 0. À retenir

1. **Toute la couche HTTP repose sur `jscommons@6.0.0`.** C'est un paquet interne Learning Locker qui n'est plus maintenu. Il fournit :
   - les middlewares CORS et helmet ;
   - la gestion des signaux ;
   - le format des erreurs ;
   - les classes d'erreur (testées par `instanceof`) ;
   - `checkScopes` ;
   - la connexion Mongo ;
   - le logger winston 2.

   Il faudra le remplacer ou l'internaliser à l'identique.
2. **Aucun body-parser, aucun morgan, aucune route de santé.** Les corps sont lus en flux brut (`stream-to-string`). `EXPRESS_BODY_PARSER_LIMIT`, `EXPRESS_MORGAN_DIRECTORY` et `customRoute: '…/status'` sont passés en configuration mais jamais utilisés. Résultat : **pas de limite de taille de requête** et pas de journal d'accès.
3. **Authentification.** Le service accepte Basic (`client.api.basic_key` / `basic_secret` comparés en clair) ou Bearer (`oAuthTokens.accessToken`). Il fait 3 à 4 `findOne` Mongo à chaque requête, sans cache. Il n'y a **ni JWT ni `APP_SECRET`**. L'expiration des tokens OAuth n'est pas vérifiée dans le code : seul l'index TTL de Learning Locker (LL) la fait respecter.
4. **Scopes.** Le service n'interprète que `all`, `all/read`, `xapi/all`, `xapi/read`, `statements/read`, `statements/read/mine`, `statements/write`, `state` et `profile`. La règle est « au moins un scope en commun ». `statements/read/mine` filtre sur `statements.client`.
5. **Version xAPI.** Le service répond `X-Experience-API-Version: 1.0.3`. Il exige l'en-tête en requête, avec la regex `^1\.0(\.[0-9]+)?$`. Un client xAPI 2.0 (`2.0.0`) reçoit donc un 400.
6. **Écarts à la spec visibles dans le code** :
   - pas d'en-tête de version sur `/about` ;
   - `Last-Modified` au format ISO au lieu de la date HTTP ;
   - pas de contrôle de version sur POST multipart ;
   - pas de contrôle ETag sur State ;
   - pas de validation de `since`/`until` sur les statements ;
   - `more` sans encodage de `since`/`until` ;
   - la syntaxe alternative GET des statements semble rejeter les en-têtes passés dans le formulaire.
7. **Tests.** Il y a 325 fichiers mocha, qui s'exécutent sur `dist/`, avec Mongo et Redis réels. **Ils effacent la base pointée par `MONGO_URL`, qui vaut `learninglocker_v2` par défaut.** Les statements sont surtout testés au niveau service, pas HTTP. La suite ADL est lancée par `test.sh` (étape CI mal nommée « Performance Tests ») et peut servir de non-régression, à condition d'en épingler une version.
8. **Pièges de migration bloquants** :
   - le driver mongodb ≥ 6 ne renvoie plus `lastErrorObject` par défaut, or toute la logique ETag des profils et de State en dépend (16 occurrences) ;
   - le `atob` natif lève une exception sur un base64 invalide, alors que le paquet `atob` est tolérant ;
   - `query-string` ≥ 8 n'existe qu'en ESM ;
   - helmet ≥ 4 modifie les en-têtes par défaut ;
   - `newrelic` 7 ne fonctionne pas sous Node 24.

---

## 1. Démarrage et pile HTTP

### 1.1 Séquence de démarrage

| Étape | Fichier:ligne | Détail |
|---|---|---|
| Source maps | `src/server.ts:1-2` | `source-map-support`. Remplaçable par `node --enable-source-maps`. |
| Tracker | `src/server.ts:4`, `src/tracker.ts:7-18` | New Relic si `NEW_RELIC_LICENSE_KEY` est non vide, sinon un tracker vide. |
| Config | `src/config.ts:10` | `dotenv.config()` lit `.env` dans le répertoire courant. |
| Application | `src/server.ts:14-49` | Une seule application `express()`. Le routeur de `src/apps/app.ts` est monté à la racine. |
| Mongo | `src/utils/connectToMongoDb.ts:6-12` | `once(connectToDb({dbName, logger, url}))` (jscommons). |
| Redis | `src/utils/connectToRedis.ts:5-10` | `new Ioredis(REDIS_URL)`, paresseux. Branche `v2026` : ioredis 6 avec `protocol: 2` (RESP2, comme ioredis 4). |
| SQS | `src/utils/connectToSQS.ts:5-20` | Paresseux, seulement si `EVENTS_REPO=sqs`. |
| Écoute | `src/server.ts:51-58` | `expressApp.listen(port)` sans hôte, donc sur toutes les interfaces. Avertissement si le port vaut 80. Appelle ensuite `handleListen(logger)`. |

Connexion Mongo (code jscommons, `dist/mongoRepo/utils/connectToDb/*.js`) :
- `MongoClient.connect(url)` est appelé **sans options** : tout passe par l'URL.
- Il y a 3 tentatives, à 1 s d'intervalle.
- La fabrique ouvre une connexion dès sa construction (avec un `.catch` qui logue). L'appel enveloppé par `once` en ouvre une seconde. **Deux `MongoClient` coexistent donc au démarrage.**
- Si toutes les tentatives échouent, la promesse mise en cache par `once` reste rejetée. Toutes les requêtes répondent alors 500 jusqu'au redémarrage, sans que le processus s'arrête.

### 1.2 Montage des routeurs et préfixes

`src/apps/app.ts:92-98`. Le préfixe vient de `XAPI_PREFIX`, `/data` par défaut (`src/config.ts:41`).

| Ordre | Chemin monté | Routeur |
|---|---|---|
| 1 | `${XAPI_PREFIX}/xAPI/activities/profile` | activities (profils d'activité) |
| 2 | `${XAPI_PREFIX}/xAPI/activities/state` | states |
| 3 | `${XAPI_PREFIX}/xAPI/agents` | agents (`/profile` et racine Person) |
| 4 | `${XAPI_PREFIX}/xAPI/about` | `statementsRouter.aboutRouter` |
| 5 | `${XAPI_PREFIX}/xAPI/activities` | `statementsRouter.fullActivitiesRouter` (définition d'activité) |
| 6 | `${XAPI_PREFIX}/xAPI/statements` | `statementsRouter.statementsRouter` |

- L'ordre compte : `activities/profile` et `activities/state` sont montés avant `activities`.
- Les sous-routes sont déclarées avec le chemin `''` (par exemple `src/apps/statements/expressPresenter/index.ts:21,26,31-33`). Sous Express 4 (path-to-regexp 0.1, non strict, insensible à la casse), `/data/xapi/statements/` fonctionne donc aussi. Le comportement de `''` sous Express 5 / path-to-regexp 8 est **à tester**.
- Une route inconnue renvoie le 404 HTML par défaut d'Express. Il n'y a pas de gestionnaire d'erreur global.

### 1.3 Middlewares

Chaque sous-routeur applique `mixinCors()` puis `mixinHelmet()`. Fichiers : `statements/expressPresenter/index.ts:19-30`, `activities/expressPresenter/index.ts:13-14`, `agents/expressPresenter/index.ts:14-15`, `states/expressPresenter/index.ts:13-14`.

| Middleware | Configuration exacte (jscommons) | Effet |
|---|---|---|
| `cors` 2.8.5 | `{ credentials: true, exposedHeaders: ['ETag'], origin: true, preflightContinue: true }` | L'origine de la requête est renvoyée telle quelle, avec `Access-Control-Allow-Credentials: true`. Les méthodes par défaut sont `GET,HEAD,PUT,PATCH,POST,DELETE`. Les en-têtes demandés sont renvoyés tels quels. **Seul `ETag` est exposé** : un navigateur ne peut pas lire `X-Experience-API-Version` ni `X-Experience-API-Consistent-Through`. Avec `preflightContinue: true`, le preflight OPTIONS passe au routeur, qui répond lui-même 200 avec `Allow` (aucune route OPTIONS déclarée). |
| `helmet` 3.23.3 | `helmet({ frameguard: false })` | Défauts de helmet 3 : `X-DNS-Prefetch-Control: off`, suppression de `X-Powered-By` (seulement dans ces routeurs), HSTS, `X-Download-Options: noopen`, `X-Content-Type-Options: nosniff`, `X-XSS-Protection`. Pas de CSP ni de CORP. Branche `v2026` (étape D) : helmet est retiré ; `commons/expressPresenter/mixins/securityHeaders.ts` pose à la main les mêmes en-têtes, dans le même ordre et avec les mêmes valeurs (`X-XSS-Protection: 0` pour IE < 9 compris). |

Absents :
- **body-parser** (`json`, `urlEncoding`) : les mixins existent dans jscommons, mais ce dépôt ne les monte pas.
- **morgan**.
- `trust proxy`.
- compression.

Express génère aussi un **ETag faible automatique** sur `res.json` et peut répondre **304** à un `If-None-Match` sur un GET de statements. C'est le comportement par défaut d'Express, à conserver ou à documenter.

### 1.4 Limites de taille et délais

| Sujet | Constat | Fichier:ligne |
|---|---|---|
| Taille des corps | Pas de limite. Les corps sont lus entièrement en mémoire (`streamToString`, ou `getStreamData` en `'binary'`). | `statements/utils/getStreamData.ts:6-24`, `statements/expressPresenter/putStatement.ts:51`, `postStatements/index.ts:27` |
| `EXPRESS_BODY_PARSER_LIMIT` | Lu (`5mb` par défaut), transmis, jamais appliqué. Vérifié en v2026 (étape E) : aucune route ne l'applique, ni JSON, ni multipart avec pièces jointes, ni syntaxe alternative, ni State/profils ; un POST de statements de 20 Mo est accepté. Comportement conservé : limiter la taille en amont (proxy, par exemple `client_max_body_size` de nginx). | `src/config.ts:38`, `src/apps/app.ts:14,33,52,73` |
| Requêtes Mongo | `maxTimeMS(DEFAULT_TIMEOUT_MS)` (55 000 par défaut), seulement sur `GET /statements`. Le code d'erreur 50 devient `Timeout`, renvoyé en **400**. | `src/config.ts:13,33`, `statements/repo/modelsRepo/getStatements/mongo/index.ts:57,66-67`, `statements/expressPresenter/utils/handleError.ts:191-195` |
| Délais HTTP Node | Aucun réglage. Node 16 : `requestTimeout=0`. Node ≥ 18 : 300 s par défaut, ce qui peut couper les gros uploads multipart. La branche `v2026` tourne sous Node 24, donc avec 300 s. **Valeur conservée volontairement** : elle protège contre les connexions lentes, et le corps des requêtes est limité à 5 Mo par défaut (`EXPRESS_BODY_PARSER_LIMIT`). | — |

### 1.5 Port, signaux, cluster, santé

| Sujet | Constat |
|---|---|
| Port | `EXPRESS_PORT`, sinon `PORT`, sinon 8081 (`src/config.ts:12,17-20`). Le `Dockerfile` (`FROM node:16`) fait `EXPOSE 80` : il faut donc définir `EXPRESS_PORT=80` dans le conteneur. Branche `v2026` : `node:24-bookworm-slim`, `EXPOSE 8081`, utilisateur `node`. |
| Signaux | `handleListen` (jscommons) : si `process.send` existe, il logue « Process ready » et envoie `'ready'` (pour le `wait_ready` de pm2). Sur `SIGINT`, `SIGTERM`, `exit` et `uncaughtException`, il appelle **`process.exit()` immédiatement**, sans drainer les connexions ni fermer Mongo et Redis. Avec `SERVICE_AWAIT_UPDATES=false` (le défaut), les mises à jour lancées après la réponse peuvent être perdues : voiding, `fullActivities`, références, écriture des pièces jointes, `lrs.statementCount`, émission Redis. Voir `statements/service/storeStatements/index.ts:74-97`. **Branche `v2026` (étape E)** : `SIGTERM` et `SIGINT` déclenchent un arrêt propre (`src/commons/shutdown/gracefulShutdown.ts`) : `server.close()` (plus de nouvelles connexions, requêtes en cours terminées), attente des tâches de fond suivies (mises à jour après réponse et notification Redis), fermeture des clients MongoDB et Redis, puis sortie en code 0. Délai maximal `SHUTDOWN_TIMEOUT_MS` (30 s par défaut) : au-delà, sortie en code 1 ; un second signal force aussi la sortie en code 1. `exit` et `uncaughtException` gardent le comportement d'origine. |
| Cluster | Pas de module `cluster`. `pm2/xapi.json` et `pm2/xapi.json.dist` lancent 2 instances en mode cluster, avec `wait_ready`, `listen_timeout: 30000`, `max_memory_restart: 500M` et une surveillance de `.env`. |
| Santé | **Aucune route `/status`.** `customRoute: 'xAPI/statements/status'` (`statements/app.ts:82-83`) et ses équivalents dans `activities/app.ts:51`, `agents/app.ts:51` et `states/app.ts:51` ne sont pas câblés. En pratique, `GET /data/xAPI/about` (sans authentification ni base) sert de test de vivacité, mais il ne vérifie pas Mongo. **Branche `v2026` (étape E)** : `GET /health`, hors préfixe et sans authentification : `200 {"status":"ok"}` si MongoDB (`ping`) et Redis (`PING`) répondent en moins de 2 s chacun, sinon `503 {"status":"error","mongo":"ok|error|timeout","redis":"ok|error|timeout"}`, sans détail d'erreur. |
| Démarrage de dev | `nodemon.json` : `ts-node -r tsconfig-paths/register -r dotenv/config src/server.ts`. Branche `v2026` : nodemon et ts-node sont retirés ; `npm run dev` (`tsc -w`) puis `npm start`. |

### 1.6 Variables d'environnement qui touchent le HTTP

| Variable | Défaut | Utilisation |
|---|---|---|
| `EXPRESS_PORT` / `PORT` | 8081 | Port d'écoute. |
| `XAPI_PREFIX` | `/data` | Préfixe des routes. |
| `EXPRESS_ALLOW_FORM_BODY` | false | POST statements en JSON dont le corps commence par `content=`. |
| `EXPRESS_ALLOW_UNDEFINED_METHOD` | false | Corps de formulaire sans `?method=`, traité comme un POST. |
| `EXPRESS_BODY_PARSER_LIMIT`, `EXPRESS_MORGAN_DIRECTORY` | `5mb`, `storage/accessLogs` | **Non utilisées.** |
| `AUTH_REPO` | `mongo` | `test` active une fausse authentification (voir §3.6). |
| `DEFAULT_TIMEOUT_MS` | 55000 | `maxTimeMS` de `GET /statements`. |
| `WINSTON_CONSOLE_LEVEL`, `WINSTON_CLOUDWATCH_*` | `info`, désactivé | Logs. |
| `NEW_RELIC_LICENSE_KEY` (+ `NEW_RELIC_LOG*`) | vide | Active le tracker New Relic. |
| `LANG` | `en` | Lue (`src/config.ts:55`) mais **jamais utilisée**. |

---

## 2. Inventaire des routes

### 2.1 Règles communes

- **Authentification.** Chaque route sauf `/about` appelle `getClient(Authorization)` (voir §3).
- **Version.** `validateVersionHeader` utilise `rulr.maybe(rulr.required(xapi.version))`, avec la regex `^1\.0(\.[0-9]+)?$` (fichier `dist/regexValues/version.js` de xapi-validation). Un en-tête absent ou invalide donne 400 `{warnings:["Missing required value in 'header.X-Experience-API-Version'"]}`. L'ordre des contrôles varie :
  - le plus souvent, l'authentification passe d'abord ;
  - PUT `/statements` contrôle la version et les paramètres avant l'authentification (`putStatement.ts:22-27`).
- **Réponses de succès.** Elles posent toutes `X-Experience-API-Version: 1.0.3` (constantes `statements/utils/constants.ts:2`, `activities/utils/constants.ts:1`, `states/utils/constants.ts:1`, etc.), **sauf `/about`**.
- **HEAD.** Express sert HEAD avec le gestionnaire GET.
- **Syntaxe alternative** (POST + `?method=X` + corps `application/x-www-form-urlencoded`). Le corps est lu en brut puis décodé par `query-string.parse` (version 10 en v2026 : une séquence `%` invalide devient `\uFFFD` au lieu d'être conservée). Les clés du formulaire `Authorization`, `X-Experience-API-Version`, `Content-Type`, `If-Match`, `If-None-Match` et `content` remplacent les en-têtes réels. Pour les profils et State, elles sont mises en minuscules puis fusionnées avec `req.headers` (`activities/expressPresenter/utils/alternateProfileRequest.ts:26-32`). Les paramètres de ressource (`activityId`, `agent`, etc.) sont lus **dans le corps**, pas dans l'URL.

### 2.2 Statements, `/about`, `/activities`

| Méthode | Chemin | Gestionnaire | Entrées | Succès | En-têtes produits |
|---|---|---|---|---|---|
| GET | `/data/xAPI/about` | `statements/expressPresenter/getAbout.ts:7-17` | aucune (ni auth ni version) | 200 `{"extensions":{"X-Experience-API-Version":"1.0.3"},"version":["1.0.3"]}` | CORS et helmet uniquement. **Pas de `X-Experience-API-Version`.** |
| GET | `/data/xAPI/activities?activityId=` | `getFullActivity.ts:10-25` | `activityId` requis (400 sinon) | 200 `{objectType:"Activity", id, definition:{name, description, extensions, moreInfo?, type?}, context?}`. Si l'activité est inconnue : `name`, `description` et `extensions` vides, **jamais 404**. | Version. |
| GET | `/data/xAPI/statements` | `getStatements.ts:10-32`, puis `utils/getStatements/index.ts:25-47` | voir §2.3 | 200 JSON ou `multipart/mixed` | `X-Experience-API-Consistent-Through` (heure actuelle), version, `Last-Modified` (statement unique) |
| PUT | `/data/xAPI/statements?statementId=` | `putStatement.ts:18-68` | `Content-Type` `application/json*` ou `multipart/mixed*`, sinon 400 `InvalidContentType` | **204** | Version |
| POST | `/data/xAPI/statements` | `postStatements/index.ts:35-72` | JSON, multipart ou formulaire (`?method=`) | **200** avec un tableau d'ids (`storeStatements.ts:36-38`) | Version |

Requêtes Mongo de `GET /activities` (`statements/repo/modelsRepo/getFullActivity/mongo.ts:13-25`) :
- `fullActivities.findOne({organisation: OID, lrs_id: OID, activityId}, {projection:{_id:0,id:1,name:1,description:1,extensions:1,moreInfo:1,type:1,context:1}})` ;
- les clés `&46;` des extensions sont décodées en `.` (l. 40).

### 2.3 Paramètres de `GET /statements`

Liste blanche, sinon 400 `Cannot use unknown params '…'` :
- multiple : `getMultipleStatements.ts:27-43` ;
- unique : `getSingleStatement.ts:25-31`.

| Paramètre | Mode | Traitement | Fichier:ligne |
|---|---|---|---|
| `statementId` | unique | `statements.findOne({'statement.id', organisation, lrs_id, [client], voided:false})`. Un statement annulé renvoie 404. | `getStatement/mongo.ts:13-17` |
| `voidedStatementId` | unique | Idem avec `voided:true`. Les deux identifiants ensemble donnent 400 `QueryIds`. | `utils/getStatements/index.ts:30-44` |
| `agent` | multiple | `JSON.parse` (400 si invalide), **pas de validation**. Filtre `agents` ou `relatedAgents` sur l'identifiant `mbox`, `homePage|name`, `openid` ou `mbox_sha1sum`. **Un agent sans identifiant lève une `Error` simple, donc 500.** | `getStatementsOptions.ts:11-14`, `matchesAgentOption.ts:6-12`, `utils/getActorIdent.ts:3-14` |
| `verb` | multiple | `{verbs: verb}` | `matchesVerbOption.ts` |
| `activity` | multiple | `{activities}`, ou `{relatedActivities}` si `related_activities=true` | `matchesActivityOption.ts:4-9` |
| `registration` | multiple | `{registrations}`, sans validation UUID | `matchesRegistrationOption.ts` |
| `related_activities`, `related_agents` | multiple | Analysés par le paquet `boolean` | `getStatementsOptions.ts:18-23` |
| `since` / `until` | multiple | `stored $gt` / `$lte new Date(x)`, **sans validation** : une date invalide ne donne pas de 400 | `matchesSinceOption.ts`, `matchesUntilOption.ts` |
| `limit` | multiple | `Number()`. 0 ou NaN donnent 100, **sans maximum**. Le service demande `limit+1` pour savoir s'il y a une page suivante. | `getStatementsOptions.ts:26`, `service/getStatements.ts:9-16,36` |
| `ascending` | multiple | `false` par défaut. Tri `{stored: ±1, _id: ±1}`. | `getStatements/mongo/index.ts:34-39` |
| `format` | les deux | `exact` (défaut), `ids` ou `canonical` (ce dernier utilise `Accept-Language`). **Une valeur inconnue est traitée comme `exact`.** | `service/utils/formatStatements.ts:5-21`, `utils/getStatements/index.ts:18-23` |
| `attachments` | les deux | Si `true` : réponse `multipart/mixed; charset=UTF-8; boundary=zzzlearninglockerzzz` | `sendMultipartResult.ts:7`, `streamStatementsWithAttachments.ts:6-47` |
| `cursor` | multiple | `"<ObjectId>_<storedISO>"`, transformé en `$or:[{_id:{$gte|$lte}, stored}, {stored:{$gt|$lt}}]` | `matchesCursorOption.ts:9-21` |
| `offset`, `readonly` | les deux | Acceptés et **ignorés** (extension LL) | — |

Autres points :
- **Filtre de base** (`getStatements/mongo/index.ts:18-32`) : `{$and:[{voided:false}, cursor, {organisation, lrs_id[, client]}, agent, verb, activity, registration, until, since]}`, avec `.sort().skip(0).limit().maxTimeMS()`.
- **Lien `more`** (`getMoreLink.ts:18-55`) :
  - format `${req.originalUrl.pathname}?k=v&…&cursor=<id>_<iso>` : un chemin relatif qui contient le préfixe (`getUrlPath.ts:5-6`) ;
  - chaîne vide s'il n'y a pas de page suivante ;
  - le curseur est construit dans `service/getStatements.ts:42-45` ;
  - seuls `agent` (JSON encodé), `activity` et `verb` sont encodés par URI. **`since` et `until` ne le sont pas** : un `+01:00` reviendra sous forme d'espace.
- **Multipart sortant** : `Content-Length` de la partie JSON vaut `stringResponse.length`, en **caractères et non en octets** (`streamStatementsWithAttachments.ts:14`). Chaque pièce jointe porte `Content-Type`, `Content-Length` (s'il est connu), `Content-Transfer-Encoding: binary` et `X-Experience-API-Hash`.
- **`Last-Modified`** (statement unique) reçoit la valeur ISO de `stored`, pas une date HTTP (`getSingleStatement.ts:36`).

### 2.4 Écriture des statements (PUT/POST)

| Cas | Comportement | Fichier:ligne |
|---|---|---|
| PUT JSON | `statementId` requis (400 `MissingStatementId`). `body.id` doit être égal à `statementId` (400 `UnequalStatementId`). L'id est forcé. | `utils/storeStatement.ts:32-45` |
| PUT multipart | Même logique, statements extraits de la première partie | `putStatement.ts:36-48` |
| POST JSON | Objet ou tableau. Si `EXPRESS_ALLOW_FORM_BODY` vaut true et que le corps commence par `content=`, le formulaire est décodé. | `postStatements/index.ts:26-33,56-63` |
| POST multipart | `storeWithAttachments` : **aucun appel à `validateVersionHeader`** | `postStatements/storeWithAttachments.ts:17-31` |
| POST formulaire / `?method=` | `alternateRequest`, voir le tableau suivant | `postStatements/index.ts:65-67` |
| Autre `Content-Type` | 400 `Content-Type (x) is not supported` | `postStatements/index.ts:69` |
| Parsing multipart | Boundary extraite par regex. Corps entier lu en `'binary'`, découpé sur `--boundary`. La première partie doit être `application/json` (sinon 400 `NoStatements`). Les parties suivantes doivent avoir `Content-Transfer-Encoding: binary` (sinon 400). Le hash vient de `X-Experience-API-Hash`. | `getMultipartStatements.ts:12-54`, `getParts/*.ts` |
| Conflits | Id en double dans le lot : 400 `DuplicateId`. Id déjà stocké avec un hash différent : **409**. Même hash : ignoré, mais l'id est quand même renvoyé. | `service/storeStatements/getUnstoredModels.ts:32,66` |
| Voiding | Un voider ne peut pas annuler un autre voider (400 `VoidingError`) | `checkVoiders.ts:39-69` |
| Statements signés | Pièce jointe `usageType=…/signature`. Algorithme limité à RS256, RS384 ou RS512. `x5c` : `jwt.verify(token, cert)`. Sans `x5c`, **la signature n'est pas vérifiée** : seuls l'algorithme et l'égalité `object-hash.sha1(payload)` contre l'original sont contrôlés. | `postValidationSetup/checkSignedStatements.ts:15-89` |
| `authority` | Toujours **remplacée** par `client.authority`. `stored` est forcé. `timestamp` et `version` prennent `stored` et `1.0.0` par défaut. | `postValidationSetup/setupPostHashStatement.ts:4-12`, `postValidationSetup/index.ts:49-53` |
| Extension `priority` | `LOW` ou `MEDIUM`, sinon 400. Valeur par défaut `MEDIUM`. | `enums/statementProcessingPriority.enum.ts`, `validateStatementProcessingPriority.ts` |
| Extension `bypassQueues` | Liste séparée par des virgules dont chaque élément commence par `STATEMENT_` (« TODO : valider avec les vrais noms de queues » à la l. 8). Elle est stockée dans `completedQueues`. | `validateStatementBypassQueues.ts:3-14`, `postValidationSetup/index.ts:76` |

Syntaxe alternative des statements (`postStatements/alternateRequest.ts`) :

| `method` | Traitement | Point d'attention |
|---|---|---|
| (toute valeur) | `checkUnknownParams(req.query, ['method'])` (l. 53) | `?method=PUT&priority=…` ou `&bypassQueues=…` donne **400 `UnknownParams`**, alors que le code lit ces paramètres juste après (l. 55-62). |
| `POST`, ou `undefined` si `EXPRESS_ALLOW_UNDEFINED_METHOD` | Lit `content`, `Authorization`, `X-Experience-API-Version` et `Content-Type` (défaut `application/json`) dans le corps | l. 63-77 |
| `GET` | Passe **tout le formulaire** comme `queryParams` | l. 79-92. Si le formulaire contient `Authorization` ou `X-Experience-API-Version`, la liste blanche de `getMultipleStatements.ts:27-43` les rejette avec un 400. Défaut probable, à confirmer par un test. |
| `PUT` | Lit `statementId` dans le formulaire | l. 94-118 |
| Autre | 400 `Method (x) is invalid for alternate request syntax` | l. 120 |

### 2.5 Profils d'activité : `/data/xAPI/activities/profile`

Routeur : `activities/expressPresenter/index.ts:16-19`.

| Méthode | Paramètres | En-têtes lus | Succès | Fichier |
|---|---|---|---|---|
| GET (sans `profileId`) | `activityId` (IRI validée), `since` (timestamp validé) | Authorization, version | 200, tableau de `profileId` | `utils/getProfilesFromService.ts:17-29`, `service/getProfiles.ts` |
| GET (avec `profileId`) | `activityId`, `profileId` | idem | 200 avec le contenu brut, `ETag: "<sha1>"`, `Last-Modified` (**ISO**), `Content-Type` stocké | `utils/getProfileFromService.ts:18-33` |
| PUT | `activityId`, `profileId` | `Content-Type` (`application/json*` normalisé en `application/json`), `If-Match`, `If-None-Match` | 204 | `utils/overwriteProfileWithService.ts`, `service/overwriteProfile.ts` |
| POST (fusion JSON) | idem | idem | 204. Exige `application/json` et un objet JSON (sinon 400 `NonJsonObject`). | `utils/patchProfileWithService.ts`, `service/patchProfile.ts:19-26` |
| POST `?method=GET\|PUT\|POST\|DELETE` | paramètres dans le formulaire | clés du formulaire mises en minuscules | selon la méthode | `utils/alternateProfileRequest.ts:34-61` |
| DELETE | `activityId`, `profileId` | `If-Match` | 204, **même si la ressource n'existe pas** | `service/deleteProfile.ts:30-35` |

Collection `activityProfiles`. Filtre `{activityId, lrs: OID, organisation: OID, profileId}` (`mongoModelsRepo/*.ts`). Le contenu non JSON est stocké dans le stockage fichier, sous la clé `<_id>.<extension>`.

### 2.6 Profils d'agent et Person : `/data/xAPI/agents`

Routeur : `agents/expressPresenter/index.ts:17-21`.

| Méthode | Chemin | Paramètres | Succès |
|---|---|---|---|
| GET | `/agents/profile` | `agent` (JSON avec exactement un identifiant, validé par `validateAgent.ts:7-29`), `since` ou `profileId` | Comme pour les profils d'activité |
| PUT, POST, DELETE | `/agents/profile` | `agent`, `profileId` | Mêmes règles. Le POST accepte `?method=`. |
| GET | `/agents?agent=` | `agent` | 200 `{objectType:"Person", name:[], mbox:[…], mbox_sha1sum:[…], openid:[…], account:[…]}`. **Construit à partir du paramètre seul, sans lecture en base, `name` toujours vide** (`service/getFullAgent.ts:8-24`). |

Collection `agentProfiles`. Filtre : identifiant de l'agent + `lrs` + `organisation` [+ `profileId`] (`agents/mongoModelsRepo/utils/getProfilesFilter.ts`).

### 2.7 State : `/data/xAPI/activities/state`

Routeur : `states/expressPresenter/index.ts:16-19`.

| Méthode | Paramètres | Succès | Remarque |
|---|---|---|---|
| GET sans `stateId` | `activityId`, `agent`, `registration?` (UUID validé), `since?` | 200, tableau de `stateId` | `utils/getStatesFromService.ts` |
| GET avec `stateId` | idem + `stateId` | 200 avec contenu, `ETag`, `Last-Modified` (ISO), `Content-Type` | `utils/getStateFromService.ts:36-41` |
| PUT | idem + `stateId` | 204 | Upsert `$set`. **`If-Match` et `If-None-Match` ne sont pas lus.** Un `application/json` dont le corps ne ressemble pas à du JSON est stocké en `text/plain` (`service/utils/getContent.ts:6-29`). |
| POST | idem | 204 | Fusion JSON (sinon 400 `NonJsonObject`). `?method=` accepté. |
| DELETE avec `stateId` | idem | 204 | Ressource absente : 204 aussi. |
| DELETE sans `stateId` | `activityId`, `agent`, `registration?` | 204 | **Supprime tous les états qui correspondent.** |

Collection **`states`** (`states/mongoModelsRepo/utils/constants.ts`).

### 2.8 Concurrence (ETag)

| Ressource | `If-Match` | `If-None-Match` | Sans en-tête |
|---|---|---|---|
| Profils (PUT) | Mise à jour conditionnelle. Non-correspondance : 412. | Seul `*` est géré (412 si la ressource existe). Les autres valeurs sont ignorées. | La ressource existe : **409**. Elle n'existe pas : **400 `MissingEtags`** (`activities/service/overwriteProfile.ts:20-30`). |
| Profils (POST) | Conditionnel, 412 | `*` géré | Fusion ou création |
| Profils (DELETE) | Conditionnel, 412 | — | Suppression |
| Les deux en même temps | — | — | 400 `MaxEtags` |
| State | **Ignoré** | **Ignoré** | Écrasement |

Analyse de l'ETag (`utils/getEtag.ts`) : suppression des guillemets uniquement. `W/` et les listes ne sont pas gérés. L'ETag est un sha1 aléatoire (`service/utils/createEtag.ts`), régénéré à chaque écriture.

---

## 3. Authentification et autorisation

### 3.1 Lecture de l'en-tête

Code identique dans les quatre applications :
- statements : `src/apps/statements/repo/authRepo/getClient/mongo.ts` ;
- autres : `src/apps/{activities,agents,states}/mongoAuthRepo/getClient.ts`.

| Étape | Code | Conséquence |
|---|---|---|
| Découpage | `authToken.split(' ')` donne `[type, valeur]` (l. 37) | Le schéma est **sensible à la casse** (`Basic` / `Bearer`). Un double espace ou un en-tête absent (chaîne vide) donne 401. |
| Basic | `atob(valeur)` (paquet `atob` : `Buffer.from(x,'base64').toString('binary')`, tolérant), puis `split(':')`, puis `[key, secret]` (l. 25-34) | Un secret qui contient `:` est tronqué. Le décodage est en latin1 et non en UTF-8. |
| Autre schéma | `NoModel` donne `Unauthorised` (401) | Pas d'en-tête `WWW-Authenticate`. |

### 3.2 Requêtes Mongo exactes (à chaque requête, sans cache)

```js
// Basic
db.client.findOne({ 'api.basic_key': key, 'api.basic_secret': secret })
// Bearer
db.oAuthTokens.findOne({ accessToken })          // pas de test sur expireAt
db.client.findOne({ _id: tokenDoc.clientId })
// Puis en parallèle
db.organisations.findOne({ _id: clientDoc.organisation })
db.lrs.findOne({ _id: clientDoc.lrs_id })
```

Lignes : statements `mongo.ts:13-15,19-21,29-32,61-68`. Les autres applications sont identiques.

L'expiration des tokens Bearer repose uniquement sur l'index TTL `{expireAt:1}` créé par la migration LL n° 8 (`20190131000000_oauth_tokens`). Le moniteur TTL de Mongo passe toutes les 60 s environ : un token reste donc utilisable un peu après `expireAt`.

### 3.3 Contrôles et erreurs

| Condition | Erreur | HTTP | Message | Ligne |
|---|---|---|---|---|
| Aucun client trouvé, schéma inconnu, organisation ou LRS absents | `NoModel`, converti en `Unauthorised` par `service/getClient.ts:13-15` | 401 | `Unauthorised` | `mongo.ts:53-55,70-72` |
| `clientDoc.isTrusted === false` (strict : champ absent = client de confiance) | `UntrustedClientError` | 403 | `Your client has been disabled` | `mongo.ts:57-59` |
| `org.expiration !== null && org.expiration < now` (champ absent : pas d'expiration) | `ExpiredClientError` | 403 | `Your organisation has expired` | `mongo.ts:74-76` |
| Aucun scope en commun avec la route | `Forbidden` (jscommons `checkScopes`) | 403 | `Forbidden` | — |
| `client.authority` qui n'est pas du JSON (statements seulement) | `JsonSyntaxError` | 400 | `Expected valid JSON in client.authority` | `mongo.ts:81` |

### 3.4 `ClientModel` construit

| Champ | Source | Applications |
|---|---|---|
| `_id`, `lrs_id`, `organisation` | `ObjectId.toString()` | toutes |
| `isTrusted`, `scopes` | tels quels | toutes |
| `title`, `authority` | `title` ; `JSON.parse(client.authority)` | **statements seulement** (`mongo.ts:78-86`) |

L'`authority` n'est pas validée par xapi-service. Elle est copiée telle quelle dans chaque statement.

Les autres requêtes filtrent toutes sur `organisation` + `lrs_id`, ou `lrs` pour les profils et State.

### 3.5 Scopes

Définis dans `statements/utils/scopes.ts:1-35`, `activities/utils/scopes.ts`, `agents/utils/scopes.ts` et `states/utils/scopes.ts`. Le contrôle passe par `checkScopes(attendus, client.scopes)`, qui lève `Forbidden` si l'intersection est vide.

| Opération | Scopes acceptés | Fichier:ligne |
|---|---|---|
| GET statements (unique ou multiple) | `all`, `all/read`, `xapi/all`, `xapi/read`, `statements/read`, `statements/read/mine` | `statements/utils/scopes.ts:12-19`, `service/getStatements.ts:20`, `service/getStatement.ts:10` |
| PUT/POST statements | `all`, `xapi/all`, `statements/write` | `scopes.ts:23`, `storeStatements/index.ts:45` |
| GET `/activities` (définition) | `all`, `all/read`, `xapi/all`, `xapi/read`, `profile` | `statements/service/getFullActivity.ts:8` |
| GET profils d'activité ou d'agent, GET `/agents` | `all`, `all/read`, `xapi/all`, `xapi/read`, `profile` | `activities/utils/scopes.ts:8`, `agents/service/getFullAgent.ts:21` |
| PUT, POST, DELETE profils | `all`, `xapi/all`, `profile` | `activities/utils/scopes.ts:10` |
| GET State | `all`, `all/read`, `xapi/all`, `xapi/read`, `state` | `states/utils/scopes.ts:8` |
| PUT, POST, DELETE State | `all`, `xapi/all`, `state` | `states/utils/scopes.ts:10` |

Remarques :
- **`statements/read/mine`** : il n'est restrictif que si le client n'a aucun scope « lire tout » (`all`, `all/read`, `xapi/all`, `xapi/read`, `statements/read`). Il ajoute alors `client: ObjectId(client._id)` au filtre, **seulement** dans `getStatement` et `getStatements` (`repo/modelsRepo/utils/mongoModels/matchesClientOption.ts:6-24` ; appels avec `true` dans `getStatement/mongo.ts:15` et `getStatements/mongo/index.ts:23`). Les vérifications de conflit et de voiding restent au niveau du LRS entier.
- **`all/read`** est accepté par xapi-service mais n'apparaît pas dans l'interface LL (`learninglocker/lib/constants/scopes.js:16-33`).
- **`statements/delete`** existe côté LL mais n'est pas utilisé ici : xapi-service n'expose aucune suppression de statements.

### 3.6 Fausse authentification (`AUTH_REPO=test`)

- Sélection : `statements/repo/authRepo/factory.ts:7-13`, `activities/repo/auth/factory.ts:7-13` (de même pour agents et states). Une valeur inconnue retombe sur `mongo`.
- `testAuthRepo` / `getClient/fake.ts` renvoient `TEST_CLIENT` (`scopes: ['all']`) pour **n'importe quel token, y compris l'absence d'en-tête** (`statements/repo/authRepo/getClient/fake.ts:30-31`, `activities/testAuthRepo/getClient.ts:39-40`). Seuls quelques tokens magiques déclenchent des erreurs. **Ne jamais définir `AUTH_REPO=test` en production.**

### 3.7 JWT et `APP_SECRET`

Aucune vérification de JWT d'authentification. `jsonwebtoken` ne sert qu'aux statements signés (`checkSignedStatements.ts:2,17,75`). `APP_SECRET` n'est pas lu.

---

## 4. Validation, erreurs, logs, traductions

### 4.1 Validation

| Élément | Règle | Fichier:ligne |
|---|---|---|
| Statements | `rulr.maybe(rulr.restrictToCollection(() => xapi.statement))` (xapi-validation 4.0.0, rulr 4) | `statements/service/storeStatements/validateStatements.ts:4-7` |
| Pré-validation | `removeNulls` (`SERVICE_REMOVE_NULLS`), `lowerCaseActors` (`STATEMENTS_SERVICE_LOWERCASE_ACTORS`), `contextActivities` mises en tableaux | `preValidationSetup/preValidationSetup.ts` |
| En-tête de version | `xapi.version` | `*/expressPresenter/utils/validateVersionHeader.ts:4` |
| `activityId` | `xapi.iri` | `activities/service/utils/validateActivityId.ts` |
| `since` (profils, State) | `xapi.timestamp` | `*/service/utils/validateSince.ts` |
| `agent` (profils, State) | Schéma restreint + exactement un identifiant (`IfiCountWarning` / `NoIfiWarning`) | `agents/service/utils/validateAgent.ts:7-29` |
| `registration` (State) | UUID | `states/service/utils/validateRegistration.ts` |
| Paramètres GET statements | **Non validés** (voir §2.3) | — |

Les erreurs `Warnings` sont testées par `instanceof` sur la classe de **rulr 4**. xapi-validation 4 dépend de `rulr ^4.0.1` : les deux doivent partager la même instance de rulr, sinon les erreurs de validation deviennent des 500.

### 4.2 Format des corps d'erreur

Il vient de jscommons `sendObject` / `sendMessage` :

```json
{ "errorId": "<uuid v4>", "message": "<texte>" }
{ "errorId": "<uuid v4>", "warnings": ["<texte>", "..."] }
{ "errorId": "<uuid v4>", "message": "...", "statement": { } }
```

Le troisième format est réservé à `InvalidSignedStatement`.

En-têtes posés sur les erreurs :
- statements : `X-Experience-API-Consistent-Through` + `X-Experience-API-Version` (`statements/expressPresenter/utils/handleError.ts:49-51`) ;
- autres applications : `X-Experience-API-Version` seulement (`activities/expressPresenter/utils/handleError.ts:29`).

Chaque gestionnaire est enveloppé par `catchErrors` (`*/expressPresenter/utils/catchErrors.ts`), qui crée un `errorId`, le transmet au tracker et logue la requête au niveau `silly`.

### 4.3 Codes HTTP

| Code | Cas |
|---|---|
| 200 | GET ; POST statements (tableau d'ids) ; OPTIONS (réponse automatique d'Express) |
| 204 | PUT statement ; PUT, POST et DELETE de profils et de State |
| 304 | Possible sur GET statements (ETag automatique d'Express) |
| 400 | `Warnings` de rulr, `JsonSyntaxError`, `InvalidContentType`, `InvalidBoundary`, `InvalidContentTransferEncoding`, `NoStatements`, `InvalidMethod`, `UnknownParams`, `QueryIds`, `MissingStatementId`, `UnequalStatementId`, `DuplicateId`, `VoidingError`, `InvalidVoidType`, `MissingAttachments`, `ExtraAttachments`, erreurs de signature (`InvalidJws`, `InvalidX5C*`, `InvalidSignatureAlgorithm`, `InvalidSignedStatement`), **`Timeout`**, `MissingEtags`, `MaxEtags`, `NonJsonObject`, `InvalidAuth` |
| 401 | `Unauthorised` |
| 403 | `Forbidden` (scopes), `ExpiredClientError`, `UntrustedClientError` |
| 404 | `NoModel` (statement, profil ou State introuvable), route inconnue (HTML Express) |
| 409 | `Conflict` (statement : hash différent ; profil : PUT sans ETag sur une ressource existante) |
| 412 | `IfMatch`, `IfNoneMatch` (profils) |
| 500 | Tout le reste (`A server error occurred`, logué en `error`), plus `ChangedStatementRef` et `MissingLoadedId` |

Classes d'erreur jamais levées (code mort) : `DataBeforeFirstBoundary`, `DataBeyondFinalBoundary`, `ChangedStatementRef`.

### 4.4 Journalisation

- **Pile** : `src/logger.ts:5-20` appelle `jscommons/dist/winston` (winston **2.4.5**, type `LoggerInstance`, `@types/winston@2.4.4`).
  - Branche `v2026` (étape D) : winston 3 et type `Logger` de `src/commons/winston`, qui reproduit la sortie console de winston 2 (format de ligne, couleurs, méta, exceptions non capturées).
  - Transport console : coloré, `prettyPrint`, horodatage `YYYY-MM-DD HH:mm:ss:SSS` via moment, `handleExceptions`, niveau `error` envoyé vers stderr.
  - Transport CloudWatch optionnel : `winston-aws-cloudwatch@2`.
- **Contenu** :
  - 500 : `logger.error("<errorId>: jscommons handled - A server error occurred", err)` ;
  - statements : `MissingLoadedId` et `ChangedStatementRef` en `error` ;
  - contexte de la requête (en-têtes, y compris `Authorization` en clair) au niveau **`silly`** (`statements/expressPresenter/utils/catchErrors.ts:15-20`) ;
  - erreurs des mises à jour non attendues : `Error in unawaited updates` (`storeStatements/index.ts:80-83`).
- **Pas de journal d'accès.**
- **Tracker** : attributs New Relic `org_id`, `lrs_id`, `client_id` (`*/expressPresenter/utils/getClient.ts`), `errorId`, `batchSize` et `sentBatchSize`.

### 4.5 Traductions

- Un traducteur anglais par application (`*/translatorFactory/en.ts`), étendu par `jscommons/translatorFactory/en`. Les applications importent `en` directement (`statements/app.ts:5,8`). **`LANG` ne sert pas.**
- Le traducteur des statements ne définit pas `xapiTypeWarning`. Les `TypeWarning` de xapi-validation y deviennent donc génériques : `Problem in '<chemin>'. Received '<json>'`.
- Activités, agents et State produisent `Expected <type> in <chemin>. Received '…'`.
- **Ces textes forment un contrat implicite avec les clients et les tests.**

---

## 5. Conformité xAPI

### 5.1 Version

- En-tête de réponse : `1.0.3` (`statements/utils/constants.ts:2` et équivalents).
- `version` par défaut des statements stockés : `1.0.0` (`constants.ts:1`).
- En-tête de requête accepté : `1.0.x`.
- La documentation LL annonce « conforme 1.0.3 » (`learninglocker/docs/01-architecture.md`).

### 5.2 Écarts et particularités relevés dans le code

| # | Écart | Fichier:ligne |
|---|---|---|
| 1 | `/about` ne pose pas `X-Experience-API-Version` | `getAbout.ts:11-14` |
| 2 | POST multipart sans contrôle de l'en-tête de version | `storeWithAttachments.ts:17-31` |
| 3 | `Last-Modified` en ISO 8601 au lieu de la date HTTP (RFC 7231) | `getSingleStatement.ts:36`, `getProfileFromService.ts:29`, `getStateFromService.ts:38` |
| 4 | `since`, `until`, `registration`, `format` et `limit` non validés sur GET statements. Agent sans identifiant : 500. | `getStatementsOptions.ts`, `getActorIdent.ts:13` |
| 5 | `more` : `since` et `until` non encodés | `getMoreLink.ts:32-33` |
| 6 | Syntaxe alternative : paramètres d'URL autres que `method` refusés ; GET probablement cassé si les en-têtes sont dans le formulaire | `alternateRequest.ts:53,89` |
| 7 | State sans contrôle de concurrence (ETag renvoyé mais ignoré en écriture). xAPI 2.0 le rendrait obligatoire. | `states/expressPresenter/utils/*` |
| 8 | PUT de profil sans en-tête sur une ressource absente : 400 `MissingEtags`, comportement à confirmer avec la suite ADL. `If-None-Match` autre que `*` ignoré. | `activities/service/overwriteProfile.ts:20-30`, `mongoModelsRepo/overwriteProfile.ts:18` |
| 9 | `GET /agents` sans lecture en base (`name: []`) | `agents/service/getFullAgent.ts:8-17` |
| 10 | `GET /activities` ne renvoie jamais 404 ; 5 tests de contexte sont en `it.skip` | `getFullActivity/mongo.ts:27-34`, `tests/getFullActivity/getFullActivity.test.ts:99-175` |
| 11 | `Timeout` Mongo renvoyé en 400 et non en 5xx | `statements/expressPresenter/utils/handleError.ts:191-195` |
| 12 | Statement signé sans `x5c` : signature non vérifiée | `checkSignedStatements.ts:60-79` |
| 13 | Multipart sortant : `Content-Length` en caractères | `streamStatementsWithAttachments.ts:14` |
| 14 | `X-Experience-API-Version` non exposé en CORS | jscommons `mixins/cors.js` |
| 15 | Extensions propres à LL : `priority`, `bypassQueues`, `readonly`, `offset` ; `EXPRESS_ALLOW_FORM_BODY`, `EXPRESS_ALLOW_UNDEFINED_METHOD` | §2.3, §2.4 |

Un seul TODO dans le code : `validateStatementBypassQueues.ts:8`. Il n'existe pas de liste écrite des non-conformités.

### 5.3 Tests existants

| Élément | Constat |
|---|---|
| Volume | 325 fichiers `*.test.ts`, compilés vers `dist/` |
| Lancement | `yarn build` puis `yarn test-local`. Script : `SERVICE_AWAIT_UPDATES=true AUTH_REPO=test mocha $(find dist -name '*.test.js') --timeout 20000 --exit --bail`, avec `STORAGE_REPO=local` et nyc (`package.json` scripts). Variantes `test-s3`, `test-azure` et `test-google`. Branche `v2026` : `npm run build` puis `npm test` (sans nyc ni variantes). |
| Prérequis | Mongo et Redis réels. La CI (`.github/workflows/integration.yml`) utilise Node 16, mongo:3.7.9 et redis:3.2.12, avec `WINSTON_CONSOLE_LEVEL=none` et `EXPRESS_PORT=1337`. Branche `v2026` : un seul job Node 24, avec mongo:8.0 et redis:7. |
| **Danger** | `clearRepo` fait `dropDatabase()` sur la base de `MONGO_URL`, qui vaut **`learninglocker_v2`** par défaut (`statements/repo/modelsRepo/utils/mongoModels/factory.ts:30`, `*/mongoModelsRepo/index.ts:13`, tests `mongoAuthRepo`). Il fait aussi `DEL {REDIS_PREFIX}:statement.new` (`eventsRepo/clearRepo/redis.ts:10-19`). Il faut une base et un Redis dédiés. |
| Couverture HTTP | Activités, agents et State : tests supertest complets (GET, PUT, POST, DELETE, syntaxe alternative, ETag, erreurs). Statements : **4 fichiers HTTP seulement** (`getParts`, `readonly`, deux `bypassQueues`). Le reste (filtres, curseur, formats, voiding, conflits, pièces jointes, signatures, scopes, `authority`, queriables) est testé **au niveau service**. |
| Authentification | `AUTH_REPO=test` court-circuite l'authentification. Seuls les tests `*/mongoAuthRepo/tests/getClient.test.ts` et `statements/repo/authRepo/getClient/mongo.test.ts` passent par Mongo (Basic, Bearer, client non fiable, organisation expirée, organisation ou LRS absents). |
| Fiabilité | Les `.expect(async …)` de supertest 6 ne sont pas attendus. Les deux fichiers `bypassQueues.test.ts` attendent des comportements que le code contredit : 204 sur un POST (l. 47-53) ; 204 avec `bypassQueues` en mode alternatif (l. 56-78), alors que `alternateRequest.ts:53` renvoie 400. Ces assertions ne protègent rien. |
| Statut comme suite de non-régression | Utilisable, après portage vers le nouvel outillage. Il faut la compléter par des tests HTTP sur les statements, l'authentification réelle et des réponses de référence (« golden ») enregistrées sur la v7.1.2. |

### 5.4 Suite de conformité ADL

- `test.sh` démarre `node dist/conformanceServer.js`, clone `https://github.com/adlnet/lrs-conformance-test-suite` (branche **master**, non épinglée) dans `../conformance`, puis lance `node bin/console_runner.js -e http://localhost:$EXPRESS_PORT/data/xAPI -a -u AAA -p BBB -b`.
- La CI exécute ce script sous le nom « Performance Tests ».
- `test.sh:25` contient un chemin de logs codé en dur, `/root/conformance/logs/*`.
- **`src/conformanceServer.ts:39-47` fait `dropDatabase()`**, puis insère :
  - une organisation `5988f0f0…0000` ;
  - un LRS `…0001` ;
  - un client `AAA:BBB` avec `scopes: ['xapi/all','all']`, `isTrusted: true` et une authority JSON.

  À ne jamais lancer sur une base réelle.
- Recommandation : épingler un commit de la suite qui cible 1.0.3. C'est le meilleur filet de non-régression vis-à-vis des clients xAPI.

---

## 6. Obsolescence (Node 24/26, Express 5, dépendances)

| Élément | Où | Problème | Piste compatible |
|---|---|---|---|
| `jscommons@6.0.0` | partout : `server.ts:6`, `*/expressPresenter/index.ts:2-3`, `*/handleError.ts`, `config.ts:4-7`, `logger.ts:1`, `tracker.ts:1-3`, `utils/connectToMongoDb.ts:1`, `checkScopes` | Non maintenu. Il tire express ^4, helmet 3, winston 2, newrelic 7, knex 0.19, mongodb ^4.7, moment, boolean 0.1. Ses classes d'erreur sont testées par `instanceof`. | Internaliser `BaseError`, `NoModel`, `Unauthorised`, `Forbidden`, `checkScopes`, `sendObject`, `handleError`, les traducteurs et `handleListen`, en gardant les **mêmes messages et formats JSON**. |
| express 4.17.3 | `package.json` (`^4.14.1`) | CVE corrigées en 4.20 et 4.21. Express 5 : chemin `''` à tester ; `req.query` en lecture seule et analyseur `simple` par défaut (plus de `a[b]`) ; options de route qui changent. | Au minimum 4.21.x. En Express 5, définir `app.set('query parser','extended')` si l'on veut un comportement identique, et tester les routes `''`. |
| cors / helmet 3.23.3 | jscommons `mixins` | helmet ≥ 4 ajoute CSP, COOP, CORP, `Origin-Agent-Cluster`, etc. | Reproduire les en-têtes actuels de façon explicite. Envisager d'exposer `X-Experience-API-Version` et `X-Experience-API-Consistent-Through`. |
| `atob` / `btoa` (npm) | `statements/repo/authRepo/getClient/mongo.ts:1,26` ; `activities\|agents\|states/mongoAuthRepo/getClient.ts:1,25` ; tests `*/mongoAuthRepo/tests/getClient.test.ts`, `statements/.../mongo.test.ts:2` | Paquets dépréciés. Le `atob` global de Node lève une exception sur une entrée invalide, ce qui produirait un 500 au lieu d'un 401. | `Buffer.from(v,'base64').toString('latin1')` pour garder exactement le même comportement. |
| `query-string@6` | `statements/expressPresenter/postStatements/index.ts:3`, `alternateRequest.ts:3`, `activities\|agents/expressPresenter/utils/alternateProfileRequest.ts:3`, `states/expressPresenter/utils/alternateStateRequest.ts:3` | v8 et suivantes en ESM uniquement. | `URLSearchParams` : il décode aussi `+` en espace. Attention aux clés dupliquées (query-string renvoie un tableau). |
| `jsonwebtoken@8.5.1` | `statements/service/storeStatements/postValidationSetup/checkSignedStatements.ts:2,17,75` | CVE-2022-23539/40/41 ; v9 refuse les clés RSA de moins de 2048 bits et restreint les algorithmes par défaut. | v9 avec `algorithms: ['RS256','RS384','RS512']` explicite. Décider du sort des clés courtes. |
| `node-fetch@2` | **Pas utilisé dans `src/`** | Dépendance directe inutile. | Supprimer. |
| `redis@3`, `install`, `google-auth-library@7.0.4` | `package.json` | Aucun import direct dans `src/`. | Supprimer après vérification. |
| `source-map-support` | `server.ts:1-2`, `statements/tester.ts`, `*/utils/testService.ts` | Inutile sous Node récent. | `--enable-source-maps`. |
| `stream-to-string`, `boolean@0.2`, `bluebird`, `sha1`, `accept-language-parser` | voir les imports | Anciens mais sans blocage connu. | Remplacer par des API natives (`stream/consumers`, `crypto`) sans changer la sémantique. Pour `boolean`, garder les mêmes valeurs vraies. |
| `object-hash@2` | `postValidationSetup/index.ts:2,67`, `checkSignedStatements.ts:4,45,83` | Le hash sert à détecter les conflits (champ `statements.hash` en base). Si la sortie change, des PUT identiques renverraient 409. | Épingler la version, ou vérifier qu'un nouvel algorithme donne **exactement** les mêmes hash sur les données existantes. |
| `rulr@4` + `xapi-validation@4.0.0` | validateurs | API figée. Tests `instanceof Warnings` et `TypeWarning`. | Garder les deux ensemble, ou porter la validation avec des messages identiques. |
| `mongodb@4.14` | `*/mongoModelsRepo/*.ts` (16 usages de `lastErrorObject` : `activities/mongoModelsRepo/patchProfile.ts:81,106`, `overwriteProfile.ts:66,88,100`, `deleteProfile.ts:36`, `agents/...:59,82,94,29,69,91`, `states/mongoModelsRepo/overwriteState.ts:37`, `patchState.ts:60,84`, `deleteState.ts:21`) | Le driver 6 renvoie le document seul par défaut, ce qui casse la logique ETag (412, 409, création). | `includeResultMetadata: true` sur chaque `findOneAndUpdate` et `findOneAndDelete`, ou réécriture. |
| winston 2 + `@types/winston@2.4.4` | `logger.ts`, `AppConfig.ts:5` (`LoggerInstance`) | API supprimée dans winston 3. | Winston 3 ou pino. |
| `newrelic@7.5` (via jscommons) | `tracker.ts:8-14` | Ne prend pas en charge Node 24. | newrelic ≥ 12, ou suppression. |
| `ioredis@4` + `@types/ioredis` | `utils/connectToRedis.ts`, `AppConfig.ts:2` | ioredis 5 embarque ses propres types. | ioredis 5. |
| `typescript@4.3`, `@types/node@16`, `mocha@8`, `supertest@6`, `nyc`, `ts-node@9` | `package.json`, `tsconfig.json` (`extends @ht2-labs/typescript-project`) | Outillage figé sur Node 16. Configuration TypeScript de base externe. | TypeScript 5.x, configuration autonome. **Fait en v2026** : TypeScript 6.0, mocha 11, supertest 7, `tsconfig.json` autonome. |
| `patch-package` + `patches/@google-cloud+common+3.6.0.patch` | `postinstall` | Patch de débogage (`console.log`) appliqué à une bibliothèque de stockage Google. | À retirer en même temps que la mise à niveau de `@google-cloud/storage`. **Fait en v2026** (retrait de Google Cloud Storage). |
| `Dockerfile` (`node:16`, `EXPOSE 80`), `docker-compose.yml` (mongo:4.4, redis:4.0), CI (mongo 3.7.9, redis 3.2.12) | racine, `.github/workflows/integration.yml` | Versions obsolètes. | Node 24 LTS, Mongo 8, Redis 7 ou 8. **Fait en v2026** pour le `Dockerfile` et la CI ; `docker-compose.yml` reste à faire. |
| Arrêt du processus | jscommons `handleListen` | `process.exit()` immédiat. | Arrêt propre : `server.close()`, attente des mises à jour en cours, fermeture de Mongo et Redis. Délai `TimeoutStopSec` côté systemd. |

### Points de vigilance pour la version 2026 (compatibilité)

- Conserver les chemins, le préfixe `XAPI_PREFIX`, l'insensibilité à la casse, la tolérance au `/` final, les codes HTTP, le JSON `{errorId, message | warnings}` et les messages anglais.
- Conserver les extensions LL (`priority`, `bypassQueues`, `readonly`, `offset`, options `EXPRESS_ALLOW_*`) et le format du curseur `<oid>_<iso>`.
- Conserver l'en-tête `1.0.3` et l'acceptation de `1.0.x`. L'éventuel support de 2.0 doit être un ajout.
- Conserver la lecture des collections `client`, `oAuthTokens`, `organisations` et `lrs` telle quelle : secret en clair, `authority` en chaîne JSON, `isTrusted === false` strict, `expiration` null ou absente.
- Ajouter une limite de taille explicite, configurable, avec un défaut généreux pour ne pas casser les pièces jointes.
- Ajouter une route de santé qui interroge Mongo.
