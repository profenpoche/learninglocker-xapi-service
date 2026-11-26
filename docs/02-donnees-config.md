# 02. Données, événements, stockage, configuration, dépendances

> [Index](README.md) · Fork `profenpoche/learninglocker-xapi-service`, branche `master` (v7.1.2 + 2 commits CI, août 2023).

Le code de `jscommons` 6.0.0, `@learninglocker/xapi-statements` 7.8.0 et `@ht2-labs/typescript-project` 2.0.60 a été lu dans leurs paquets npm publiés. Dernières versions des dépendances relevées sur npm le 26/11/2026.

## 0. À retenir

1. **Aucun index n'est créé par ce service.** Il n'y a aucun appel à `createIndex`, et les `migrate()` ne font rien (`src/apps/statements/repo/modelsRepo/utils/mongoModels/factory.ts:32`, `src/apps/states/mongoModelsRepo/index.ts:19`). Les index de `statements` et `fullActivities` viennent des migrations LL. Les collections `states`, `agentProfiles` et `activityProfiles` n'ont d'index dans aucun des deux dépôts.
2. **Le replica set n'est pas requis.** Le code n'utilise ni session, ni transaction, ni change stream. `replicaSet=rs0` n'apparaît que dans `.env.example:11` et `docker-compose.yml:4`.
3. **Écarts avec `learninglocker/docs/02-donnees.md`.**
   - La collection s'appelle `states` (et non `state`).
   - `states`, `agentProfiles` et `activityProfiles` utilisent le champ **`lrs`** (et non `lrs_id`).
   - `statements` reçoit deux champs non documentés : **`priority`** (`"MEDIUM"`/`"LOW"`) et **`completedQueues`**, initialisé par xapi (`[]` ou valeur de `?bypassQueues=`).
   - `fullActivities.context` n'est plus écrit, mais il est encore lu.
4. **Redis et préfixe.** Les noms produits sont `${REDIS_PREFIX}:statement.new` et `${REDIS_PREFIX}:statement.notify`, avec le message `{"statementId":"<uuid>","organisationId":"<hex>"}` : c'est compatible avec le worker LL. En revanche, `REDIS_PREFIX` vaut **`LEARNINGLOCKER` par défaut côté xapi**, contre **aucun préfixe** côté LL. Il faut donc la même valeur non vide des deux côtés.
5. **`EVENTS_REPO=sqs` est incompatible avec le worker LL actuel.**
   - xapi envoie l'UUID xAPI dans `{prefix}_STATEMENT_QUEUE`.
   - Le `statementHandler` LL attend le `_id` Mongo (`findById`) : le message est ignoré en silence.
   - La valeur `EVENTS_REPO=sentinel` n'est pas branchée côté xapi.
6. **Stockage des fichiers.** Les noms de variables diffèrent de LL (`STORAGE_REPO`, `FS_LOCAL_STORAGE_DIR`, `FS_S3_*`, `SUB_FOLDER_*`). Les clés S3 et Azure commencent par `/` (`/statements/...`). Avec les valeurs par défaut, les chemins des pièces jointes **ne coïncident pas** avec ceux que lit le worker LL en S3 et en Google.
7. **Driver Mongo et `jscommons`.**
   - Le driver déclaré est `^4.10`, résolu en 4.14.0.
   - Le principal changement d'API à traiter est le retour de `findOneAndUpdate`/`findOneAndDelete` (`lastErrorObject`, `.value`), à 26 endroits.
   - `jscommons` 6.0.0 est abandonné (février 2023). Il embarque sa propre copie de `mongodb ^4.7`, winston 2, helmet 3, knex 0.19 et newrelic 7. Il faut l'internaliser.
8. **Deux contrats de données dépendent de bibliothèques.**
   - `statements.hash` est calculé par `object-hash` sha1 et porte l'index unique LL `org_lrs_hash`.
   - Le nom de fichier des pièces jointes est recalculé à la lecture avec `mime-types` (épinglé en 2.1.35).
   - Toute montée de version de ces deux paquets doit être couverte par des tests de non-régression.

## 1. MongoDB

### 1.1 Connexion

- **URI** : `MONGO_URL`, défaut `mongodb://localhost:27017/learninglocker_v2` (`src/config.ts:25-26`).
- **Base** : `MONGO_DB`, sinon le nom extrait de l'URL par `jscommons/dist/mongoRepo/utils/getDbFromUrl` (`src/config.ts:60`).
  - La regex ne reconnaît que `mongodb://`, pas `mongodb+srv://`.
  - Si elle échoue, `dbName` vaut `undefined` et le driver utilise la base de l'URL, ou `test`.
- **Création du client** : `jscommons/dist/mongoRepo/utils/connectToDb/createConnection.js` fait `MongoClient.connect(url)` **sans aucune option**.
  - Pool, readPreference, writeConcern, TLS et timeouts ne se règlent que par l'URL.
  - Défauts du driver 4.x : `maxPoolSize` 100, `readPreference` primary, `retryWrites` true.
  - En cas d'échec, `retryConnection.js` refait 3 tentatives espacées de 1 s, puis lève `Too many retries`.
- **Connexions multiples** :
  - `jscommons` ouvre une connexion à la création du connecteur, puis une **nouvelle** au premier appel. `src/utils/connectToMongoDb.ts:6-12` l'enveloppe dans `once`.
  - Une seconde instance est chargée au démarrage : `src/apps/statements/repo/utils/connectToMongoDb.ts:6-12`, importée par `src/apps/statements/repo/modelsRepo/utils/mongoModels/factory.ts:1`.
  - Résultat : environ 3 `MongoClient` par processus, dont 2 inutilisés, soit 6 avec pm2 en cluster ×2.
- **Variables LL absentes** : xapi ne lit ni `MONGO_CONNECTION_POOLSIZE` ni `MONGO_SOCKET_TIMEOUT_MS`.
- **Timeout** : `maxTimeMS` vaut `DEFAULT_TIMEOUT_MS` (55 s, `src/config.ts:33`). Il ne s'applique qu'à `GET /statements` (`src/apps/statements/repo/modelsRepo/getStatements/mongo/index.ts:57`) ; le code d'erreur 50 donne `Timeout` (l.66).

### 1.2 Replica set

- Recherche de `startSession`, `withTransaction`, `.watch(`, `readPreference`, `writeConcern` et `replicaSet` dans `src` : **aucune occurrence**.
- Le replica set n'est qu'un exemple :
  - `.env.example:11` ;
  - `docker-compose.yml:4` (`--replSet rs0` sans `rs.initiate()` documenté : la connexion échoue tant qu'on ne l'a pas fait).
- La CI teste sur un `mongo:3.7.9` standalone (`.github/workflows/integration.yml:48`).

### 1.3 Collections et opérations

| Collection | Opérations | Fichier:ligne |
|---|---|---|
| `statements` | `insertMany` (ordonné, sans option) | `src/apps/statements/repo/modelsRepo/createStatements/mongo.ts:13-25` |
| | `updateMany {$set:{voided:true}}` | `.../voidStatements/mongo.ts:13-19` |
| | `updateOne {$addToSet:{agents,relatedAgents,verbs,activities,relatedActivities,registrations:{$each}}}` (références) | `.../setQueriables/mongo.ts:19-34` |
| | `find` + `project` (hash, voiders, refs, ids) | `getHashes/mongo.ts:17-26`, `getUpRefIds`, `getUpRefsByIds`, `getStatementsByIds`, `getVoidersBy*`, `utils/mongoModels/getStatements.ts:14-19` |
| | `findOne` | `getStatement/mongo.ts:13-19`, `getDownRefId/mongo.ts:19-30` |
| | `find.sort({stored,_id}).skip.limit.maxTimeMS` | `getStatements/mongo/index.ts:18-58` |
| `fullActivities` | bulk non ordonné `find().upsert().updateOne({$set})` | `.../updateFullActivities/mongo.ts:65-88` |
| | `findOne` avec projection | `.../getFullActivity/mongo.ts:12-25` |
| `lrs` | `updateOne({_id},{$inc:{statementCount:n}})` | `.../incrementStoreCount/mongo.ts:8-11` |
| | `findOne({_id: client.lrs_id})` (existence) | `src/apps/statements/repo/authRepo/getClient/mongo.ts:65` (dupliqué dans `states`, `agents` et `activities/mongoAuthRepo/getClient.ts:64`) |
| `client` | `findOne({'api.basic_key','api.basic_secret'})` (clé/secret en clair) ; `findOne({_id: token.clientId})` | `authRepo/getClient/mongo.ts:19-32` |
| `organisations` | `findOne({_id})`. Refus si `expiration !== null && expiration < now` | `mongo.ts:62,74-76` |
| `oAuthTokens` | `findOne({accessToken})`, **sans contrôle d'expiration** : on compte sur le TTL `expireAt_1` de LL | `mongo.ts:12-23` |
| `states` | `findOneAndUpdate` upsert (`$set` ou `$setOnInsert`), `findOneAndDelete`, `find`, `deleteMany`, `findOne` | `src/apps/states/mongoModelsRepo/*.ts`, nom fixé dans `utils/constants.ts:1` |
| `agentProfiles` | idem, avec ETag | `src/apps/agents/mongoModelsRepo/*.ts`, `utils/constants.ts:3` |
| `activityProfiles` | idem | `src/apps/activities/mongoModelsRepo/*.ts`, `utils/constants.ts:1` |

Le `client` lu doit contenir `isTrusted` (refus si `=== false`), `authority` (**chaîne JSON** parsée, l.81), `scopes`, `lrs_id`, `organisation` et `title`.

`src/conformanceServer.ts:40-46` fait un **`dropDatabase()`** puis insère `organisations`, `lrs` et `client`. `npm test` appelle aussi `clearRepo`, donc `dropDatabase`. Aucun des deux ne doit tourner sur un `.env` de production. Branche `v2026` (étape E) : `dropDatabase()` passe par `dropTestDatabase` (`src/commons/mongoRepo/utils/testDatabase.ts`), qui refuse toute base dont le nom ne commence pas par `ll_test`.

### 1.4 Documents `statements` écrits (comparaison avec `learninglocker/docs/02-donnees.md` §2.1)

Construction : `src/apps/statements/service/storeStatements/postValidationSetup/index.ts:30-78`, puis `createStatements/mongo.ts:13-22`.

| Champ | Type écrit | Origine | Écart avec `learninglocker/docs/02-donnees.md` |
|---|---|---|---|
| `_id` | OID (driver) | | = |
| `hasGeneratedId` | Bool | l.57 | = |
| `organisation`, `lrs_id`, `client` | OID | `createStatements/mongo.ts:17-19` | = |
| **`priority`** | String `MEDIUM` ou `LOW` | l.61, issu de `?priority=` | **absent de la doc** |
| `person` | `null` | l.62 | = |
| `active` | `true` | | = |
| `voided` | `false`, puis `true` via `updateMany` | | la doc mentionne `update(...,{multi:true})` ; c'est aujourd'hui `updateMany` |
| `timestamp` | Date (`new Date(statement.timestamp)`, précision ms) | l.54,65 | = |
| `stored` | Date (heure serveur, identique pour tout le lot) | l.30 | = |
| `hash` | String, sha1 `object-hash` de `preHashStatement` | l.67 | = ; voir la note sur le hash |
| `agents`, `relatedAgents` | [String] : `mbox`, puis `homePage\|name`, puis `openid`, puis `mbox_sha1sum` | `utils/getActorIdent.ts:3-13`, `queriables/getAgentsFromStatement.ts` | = ; `relatedAgents` inclut `authority`, `team`, `instructor` et la sous-déclaration |
| `verbs` | [verb.id] | | = |
| `activities` | [object.id si Activity] | | = |
| `relatedActivities` | objet + contextActivities + sous-déclaration | | = |
| `registrations` | [context.registration] ; sous-déclaration non incluse | | = |
| `statement` | statement xAPI complet. `timestamp`/`stored` en String ISO, `authority` = objet client parsé, `version` par défaut `1.0.0` (`utils/constants.ts:1`). Points des clés d'extensions encodés `&46;` | `encodeDotsInStatement`, `utils/mongoModels/replaceDotsInStatement.ts:71` | = |
| `metadata` | clés pré-encodées : `https://learninglocker&46;net/{result-duration{seconds}, sequencing-response, numeric-response, choice-response, matching-response, true-false-response, likert-response}` | `queriables/getMetadataFromStatement/*.ts` | la doc ne cite que `result-duration` |
| **`completedQueues`** | [String] = `bypassQueues` (`[]` par défaut) | l.76 | la doc l'attribue au seul worker |

**Encodage `&46;`.** Seules les clés des objets `extensions` sont encodées, y compris en profondeur dans les valeurs objets :
- `object.definition` ;
- `context.extensions` ;
- `context.contextActivities.*[].definition` ;
- `result.extensions` ;
- de façon récursive dans les sous-déclarations.

Les clés commençant par `$` ne sont pas encodées.

**Non écrits par xapi** : `personaIdentifier`, `processingQueues`, les champs de forwarding, `rev`, `refs`, `lrs` et `client_id` (worker, migrations ou héritage). C'est conforme à la doc.

**Hash.** `preHashStatement` est restreint à `id, actor, verb, object, context, result, attachments, timestamp` (`postValidationSetup/setupPreHashStatement.ts`). Il est calculé **après** :
- l'ajout des `objectType` par défaut ;
- `removeNulls` (`SERVICE_REMOVE_NULLS`) ;
- le passage en minuscules (`STATEMENTS_SERVICE_LOWERCASE_ACTORS`) ;
- `wrapContextActivitiesInArrays`.

Changer l'un de ces réglages, ou la version d'`object-hash`, modifie les hash. Un renvoi identique avec le même id rendrait alors `409 Conflict` (`getUnstoredModels.ts:65-66`).

**Unicité.** Il n'existe aucun index unique sur `statement.id` : `statementId_lrs_id` (LL) n'est pas unique, et le commentaire de `getUnstoredModels.ts:22` est trompeur. Deux PUT concurrents avec le même id et des contenus différents peuvent tous deux être insérés.

### 1.5 Autres documents écrits

**`fullActivities`** (`updateFullActivities/mongo.ts:45-77`, alimenté par `service/storeStatements/updateFullActivities.ts`)
- Champs issus du filtre d'upsert : `organisation` (OID), `lrs_id` (OID), `activityId` (String).
- `$set` :
  - `name.<lang>` et `description.<lang>` (fusion par langue) ;
  - `extensions.<clé encodée &46;>` (encodage récursif, l.46) ;
  - `moreInfo` et `type` s'ils sont présents.
- Pas d'horodatage.
- `context.contextActivities` n'est **plus écrit** : `$addToSet` est commenté (l.68,75). `getFullActivity/mongo.ts:22,43` le **relit** pour les documents hérités, et les tests correspondants sont en `it.skip` (`tests/getFullActivity/getFullActivity.test.ts:99-175`).
- **Anomalie probable, à confirmer par test.**
  - Une activité « objet » sans `definition`, mais avec des `contextActivities`, passe le filtre (`updateFullActivities.ts:90-98`).
  - Elle produit alors un update vide `{}` (`mongo.ts:73-76`).
  - Le driver 4.x lève dans ce cas « Update document requires atomic operators » à la construction du bulk.
  - Tout le lot de `fullActivities` est alors perdu ; l'erreur est seulement journalisée (« Error in unawaited updates »).

**`states`** (`src/apps/states/mongoModelsRepo/overwriteState.ts:14-35`, `patchState.ts:27-80`)
- Clés de filtre devenues champs à l'upsert : `stateId`, `activityId`, `agent.{mbox | mbox_sha1sum | openid | account.homePage + account.name}` (une seule IFI, sans name ni objectType), `registration` (si fourni), `lrs` (OID), `organisation` (OID).
- Données : `content` (objet JSON ou texte ; `undefined` si le contenu est stocké en fichier), `contentType`, `etag` (sha1 d'uuid + date), `extension`, `isObjectContent`, `updatedAt` (Date). Pas de `createdAt`.
- Patch : `$set` de `content.<clé>` au premier niveau. Une clé contenant `.` devient un chemin.

**`agentProfiles`** (`src/apps/agents/mongoModelsRepo/overwriteProfile.ts:26-80`)
- Clés : `agent.<IFI>`, `lrs`, `organisation`, `profileId`.
- Mêmes champs de données que `states`.
- Gestion des ETag `If-Match` et `If-None-Match` par `findOneAndUpdate` (`$set`, sinon upsert `$setOnInsert`).

**`activityProfiles`** (`src/apps/activities/mongoModelsRepo/overwriteProfile.ts:24-29`)
- Clés : `activityId`, `lrs`, `organisation`, `profileId`.
- Mêmes champs de données.

### 1.6 Index

| Collection | Index créé par xapi-service | Index LL dont dépendent les requêtes xapi (`learninglocker/docs/02-donnees.md` §4.4) |
|---|---|---|
| statements | **aucun** | `org_lrs_hash` (**unique** ; bloque un doublon de hash), `statementId_lrs_id` (getHashes, voiders, refs), `org_lrs_voided_stored__id` (GET + curseur), `organisation_1_lrs_id_1_{agents,verbs,activities,relatedActivities,relatedAgents,registrations}_1` (filtres GET), `org_lrs_voided_verbId_objId` (voiders) |
| fullActivities | aucun | `org_lrs_id_activityId` (**unique**, utilisé par l'upsert) |
| client | aucun | `apiKey_apiSecret` (unique) |
| oAuthTokens | aucun | `expireAt_1` (TTL) ; aucun index sur `accessToken` n'est listé |
| lrs, organisations | aucun | `_id` |
| states, agentProfiles, activityProfiles | **aucun** | **aucun dans LL non plus** : chaque requête fait un scan de collection |

Pour la version 2026 :
- vérifier en production `db.states.getIndexes()` et l'équivalent pour les deux autres collections ;
- créer les index manquants par une migration explicite, avec des noms neufs ;
- ne jamais recréer un index LL existant sous un autre nom (`IndexOptionsConflict`).

### 1.7 Paramètres de requête qui touchent le stockage

- **Curseur `more`** : `<_id>_<stored ISO>` (`matchesCursorOption.ts:9-21`). Les liens `more` existants dépendent de `_id` et de `stored`.
- **Lecture restreinte** : la portée `xapi/statements/read/mine` filtre sur `client` (`matchesClientOption.ts:14-24`).

## 2. Événements vers le worker LL

**Sélection** : `EVENTS_REPO` (`src/config.ts:77`), lu par `src/apps/statements/repo/eventsRepo/factory.ts:7-13`.
- `sqs` donne SQS.
- Toute autre valeur donne Redis, **y compris `sentinel`**. `utils/sentinel/factory.ts` existe mais n'est jamais branché.
- Il n'existe pas de dépôt d'événements « fake ».

**Message** (`src/apps/statements/service/storeStatements/index.ts:66-71`) : `JSON.stringify({statementId: <id xAPI>, organisationId: <hex>})`.
- Un message par statement **réellement inséré**. Les doublons hash-identiques sont exclus.
- L'émission n'est **pas attendue**, et elle part **avant** la fin des mises à jour non attendues (voiding, refs, fullActivities, `statementCount`, **écriture des pièces jointes**), sauf si `SERVICE_AWAIT_UPDATES=true` (l.74-97).
- Si `insertMany` échoue au milieu, les statements déjà insérés ne sont pas notifiés.

**Redis** (`repo/eventsRepo/emitNewStatements/redis.ts:7-19`, constantes dans `utils/constants.ts:1-2`)
- `RPUSH <P>:statement.new <msg1> <msg2>…`, puis `PUBLISH <P>:statement.notify ''`. Le `PUBLISH` n'est pas attendu.
- `<P>` = `REDIS_PREFIX`, défaut `LEARNINGLOCKER` (`config.ts:64`). Le repli `xapistatements` (`redisEvents/factory.ts:12`) ne sert jamais sur le chemin actif.
- Client : `new Ioredis(REDIS_URL)` (`src/utils/connectToRedis.ts:9`). Pas de `REDIS_HOST`, `REDIS_PORT`, `REDIS_DB`, `REDIS_PASSWORD` ni Sentinel séparés ; mot de passe et base passent par l'URL.
- **Compatibilité avec le worker LL** (`worker/src/handlers/statement/listenForRedisPublish.js:13-36`) :
  - le worker lit `JSON.parse(payload).statementId`, l'UUID : **c'est compatible** ;
  - le worker utilise `cachePrefix`, soit `clé` sans préfixe si `REDIS_PREFIX` est vide côté LL ;
  - côté xapi, un `REDIS_PREFIX` absent donne `LEARNINGLOCKER:` et une chaîne vide donne `:statement.new` (`getStringOption` ne remplace pas `''`) ;
  - il faut donc **la même valeur non vide** des deux côtés.

**Priorité** (`utils/getPrefixWithProcessingPriority.ts:3-19`)
- La valeur vient du **paramètre d'URL `?priority=LOW|MEDIUM`** sur `PUT` et `POST /statements`, y compris en requête alternative. Une valeur inconnue donne une erreur de validation (`expressPresenter/putStatement.ts:22-29`, `postStatements/index.ts:41-45`, `postStatements/alternateRequest.ts:55-58`, `utils/validateStatementProcessingPriority.ts`).
- Elle est stockée dans `statements.priority`.
- Elle n'a d'effet sur les clés que si `ENABLE_QUEUE_PRIORITY === 'true'` (comparaison stricte, `config.ts:34`). `LOW` donne alors `<P>_LOW:statement.new` et `<P>_LOW:statement.notify`.
- Le worker LL n'écoute pas ces clés : ces statements ne seraient jamais traités.

**`bypassQueues`**
- Paramètre d'URL `?bypassQueues=A,B`. Chaque nom doit commencer par `STATEMENT_` (`utils/validateStatementBypassQueues.ts:6-12`).
- Les noms sont écrits dans `completedQueues`.
- **Compatible avec le worker LL** : `addStatementToPendingQueues` saute les files présentes dans `completedQueues` (`statementHandler.js:42-52`). Noms utiles : `STATEMENT_PERSON_QUEUE`, `STATEMENT_QUERYBUILDERCACHE_QUEUE`, `STATEMENT_FORWARDING_QUEUE`.

**SQS** (`repo/eventsRepo/emitNewStatements/sqs.ts`)
- File : `GetQueueUrl` sur `${QUEUE_NAMESPACE}[_LOW]_STATEMENT_QUEUE` (l.46-54), avec `QUEUE_NAMESPACE` par défaut `DEV` (`config.ts:73`).
- La file **n'est pas créée** par xapi.
- Envoi par `SendMessageBatch` de 10 messages ; `MessageBody` = le JSON ci-dessus (l.18-33).
- **Bug** : l'URL est mise en cache dans une variable de module (l.16, 42-44). La première priorité rencontrée fixe la file pour toute la vie du processus.
- Identifiants AWS : `GLOBAL_AWS_REGION`, `GLOBAL_AWS_IAM_ACCESS_KEY_ID`, `GLOBAL_AWS_IAM_SECRET_ACCESS_KEY`, sinon la chaîne par défaut du SDK (`src/utils/connectToSQS.ts:10-20`). Ces noms diffèrent des `AWS_SQS_*` de LL.
- **Incompatible avec le worker LL** :
  - le consommateur de `STATEMENT_QUEUE` est `statementHandler`, qui fait `Statement.findById(statementId)` (`statementHandler.js:116-118`) ;
  - xapi envoie un UUID xAPI : erreur de cast ignorée, puis « No statement provided », et le message est perdu.

## 3. Stockage des fichiers

**Ce qui est stocké hors Mongo**
- Les pièces jointes des statements.
- Le contenu des states et des profils **non JSON** : si le `Content-Type` n'est pas JSON, `content` vaut `undefined` (`src/apps/states/service/utils/getContent.ts:87-98`).
- Le JSON, et le texte envoyé avec un type JSON, restent dans Mongo (`content`).

**Sélection** : `STORAGE_REPO` (`local` par défaut, `s3`, `google`, `azure`). `memory`, mentionné dans `.env.example:29`, n'est pas implémenté et retombe sur `local`.

**Chemin actif** : `server.ts`, puis `apps/app.ts`, puis le `app.ts` de chaque sous-application. Les factories `repo/index.ts`, `serviceFactory/index.ts` et `repoFactory/index.ts` ne servent qu'aux tests.

### 3.1 Clés et chemins réels avec les valeurs par défaut

| Type | Local | S3 (clé) | Google (objet) | Azure (blob) |
|---|---|---|---|---|
| Pièce jointe | `{FS_LOCAL_STORAGE_DIR}/{SUB_FOLDER_STATEMENTS}/{lrs_id}/attachments/{sha2}.{ext}` | `/statements/{lrs_id}/attachments/{sha2}.{ext}` (`/` initial conservé) | `statements/{lrs_id}/attachments/…` (`/` retiré) | `/statements/{lrs_id}/attachments/…` (`/` non retiré) |
| State | `{FS_LOCAL_STORAGE_DIR}/state/{lrs_id}/states/{_id}.{ext}` | `/state/{lrs_id}/states/{_id}.{ext}` | `state/{lrs_id}/states/…` | `state/{lrs_id}/states/…` |
| Profil d'agent | `…/agents/{lrs_id}/agentProfiles/{_id}.{ext}` | `/agents/…` | `agents/…` | `agents/…` |
| Profil d'activité | `…/activities/{lrs_id}/activityProfiles/{_id}.{ext}` | `/activities/…` | `activities/…` | `activities/…` |

Sources :
- `src/apps/statements/app.ts:39-58` (le local concatène `storageDir + '/' + '/statements'`) ;
- `src/apps/statements/utils/getAttachmentDir.ts:6-9` ;
- `getAttachmentFilename.ts`, et `getFileExtension.ts:4-9` (`mime-types.extension()`, `bin` si l'extension est inconnue) ;
- `repo/storageRepo/utils/{s3Storage/factory.ts:18, googleStorage/factory.ts:17, azureStorage/factory.ts:27-30}` ;
- `src/apps/states/app.ts:24-45`, `src/apps/states/repo/storage/factory.ts:13-53` (google et azure retirent le `/` initial, l.26 et l.45 ; S3 non) ;
- `src/apps/states/utils/getStorageDir.ts:16-17` et ses équivalents `agents/utils/getStorageDir.ts:17` et `activities/utils/getStorageDir.ts:17` ;
- clé `${_id}.${extension}` : `src/apps/states/service/overwriteState.ts:38-45`.

Pour les states et les profils, l'extension est **stockée** dans Mongo (`extension`). Pour les pièces jointes, elle est **recalculée à la lecture** à partir de `statement.attachments[].contentType` (`service/utils/getAttachments.ts:21-24`).

**Encodage des pièces jointes** : tout le corps multipart est lu en chaîne `binary` (latin1) (`expressPresenter/utils/getParts/index.ts:8`, `utils/getStreamData.ts`) puis réécrit en `binary` : `local.ts:19`, `s3.ts:19` (`Buffer.from(...,'binary')`), et `google.ts:19` (`contentEncoding:'binary'`). Les octets sont préservés. À garder en tête si l'on remplace `stream-to-string`.

**Écriture asynchrone** : sans `SERVICE_AWAIT_UPDATES=true`, les pièces jointes sont écrites **après** la réponse HTTP. Un arrêt du processus (`handleListen` → `process.exit()` sur SIGTERM, sans arrêt propre) peut perdre la pièce jointe d'un statement déjà stocké.

### 3.2 Correspondance avec Learning Locker

| Rôle | xapi-service (défaut) | Learning Locker (défaut) | Remarque |
|---|---|---|---|
| Choix du backend | `STORAGE_REPO` (`local\|s3\|google\|azure`) | `FS_REPO` (`local\|amazon\|google\|azure\|rackspace`) | valeurs différentes : `s3` contre `amazon` |
| Racine locale | `FS_LOCAL_STORAGE_DIR` (`<cwd xapi>/storage`) | `FS_LOCAL_ENDPOINT` (`<cwd LL>`) + `FS_SUBFOLDER` (`storage`) | aligner : `FS_LOCAL_STORAGE_DIR = FS_LOCAL_ENDPOINT/FS_SUBFOLDER` |
| Sous-dossier des statements | `SUB_FOLDER_STATEMENTS` (`/statements`) | local : `statements` codé en dur ; S3/Google : `FS_SUBFOLDER` (défaut `/storage` en S3 dans xapi-statements 7.8) | voir ci-dessous |
| S3 | `FS_S3_BUCKET` (`xapi-service`), `FS_S3_REGION`, `FS_S3_ACCESS_KEY_ID`, `FS_S3_SECRET_ACCESS_KEY`, repli `GLOBAL_AWS_*` | `FS_AWS_S3_BUCKET`, `FS_AWS_S3_REGION`, `FS_AWS_S3_ACCESS_KEY_ID`, `FS_AWS_S3_SECRET_ACCESS_KEY` | noms **différents** ; même bucket requis |
| Google | `FS_GOOGLE_CLOUD_BUCKET` (`xapi-server`), `FS_GOOGLE_CLOUD_KEY_FILENAME` (`<cwd>/google.keyfile.json`), `FS_GOOGLE_CLOUD_PROJECT_ID` (`ll`) | mêmes noms | `FS_GOOGLE_CLOUD_BUCKET_SUBFOLDER` est lu mais **ignoré** sur le chemin actif |
| Azure | `FS_AZURE_ACCOUNT`, `FS_AZURE_ACCOUNT_KEY`, `FS_AZURE_CONTAINER_NAME` (`ll`) | mêmes noms | `FS_AZURE_CONTAINER_SUBFOLDER` est lu mais **ignoré** sur le chemin actif ; le worker LL ne configure pas Azure pour les pièces jointes |
| Sous-dossiers states/profils | `SUB_FOLDER_STATE` (`/state`), `SUB_FOLDER_AGENTS` (`/agents`), `SUB_FOLDER_ACTIVITIES` (`/activities`) | — | propres à xapi |

**Compatibilité avec le worker LL** (`worker/src/handlers/statement/statementForwarding/getStatementsRepo.js:7-56`, avec la logique de xapi-statements 7.8.0 `utils/getAttachmentDir.js` : `${subFolder}/${lrs_id}/attachments`)
- **Local** : compatible si `FS_LOCAL_STORAGE_DIR` = `{FS_LOCAL_ENDPOINT}/{FS_SUBFOLDER}` et `SUB_FOLDER_STATEMENTS` = `statements` ou `/statements`.
  - Par défaut, les deux répertoires de travail (`cwd`) diffèrent, donc les chemins diffèrent.
- **S3** : le worker lit `{FS_SUBFOLDER}/{lrs}/…`, xapi écrit `{SUB_FOLDER_STATEMENTS}/{lrs}/…`.
  - Il faut `SUB_FOLDER_STATEMENTS` = `FS_SUBFOLDER` à l'identique, `/` initial compris.
  - Par défaut, ils diffèrent.
- **Google** : même règle ; les deux retirent le `/` initial.
- **Nommage** identique des deux côtés : `{sha2}.{mime-types.extension(contentType)}`. Les versions de `mime-types` diffèrent : 2.1.35 côté xapi, 2.1.24/2.1.27 dans le lock LL.

## 4. Configuration

Chargement : `dotenv` `config()` lit le `.env` du répertoire de travail (`src/config.ts:10`). Ce `.env` est distinct de celui de LL.

Sémantique des helpers (`jscommons/dist/config`) :
- `getStringOption` : `defaultTo(v, d)`. **Une chaîne vide est conservée.**
- `getNumberOption` : `defaultTo(Number(v), d)`. NaN donne le défaut, mais `''` donne 0.
- `getBooleanOption` : `boolean@0.1.3(defaultTo(v, d))`, défaut `true`. **Une chaîne vide donne `false`.**

### 4.1 Inventaire (`src/config.ts`, sauf mention contraire)

> **Décision D2 (branche `v2026`).** Seuls le stockage local et la file d'événements Redis sont conservés. Le stockage S3, Azure Blob et Google Cloud Storage, la file SQS, le tracker New Relic et le transport de logs CloudWatch ont été retirés. Les variables correspondantes sont marquées « Retirée (D2) » ci-dessous. Le démarrage échoue avec un message explicite si `STORAGE_REPO` vaut `s3`, `google` ou `azure`, si `EVENTS_REPO=sqs`, si `NEW_RELIC_LICENSE_KEY` n'est pas vide ou si `WINSTON_CLOUDWATCH_ENABLED` est vraie. Les autres variables retirées sont simplement ignorées. Les numéros de ligne renvoient à `src/config.ts` **avant** ce retrait.

| Variable | Défaut | Ligne | Rôle | `.env.example` |
|---|---|---|---|---|
| `EXPRESS_PORT`, sinon `PORT` | 8081 | 17-20 | port HTTP (le Dockerfile expose 80) | oui (`EXPRESS_PORT=8081`) ; `PORT` non |
| `NEW_RELIC_LICENSE_KEY` | `''` | 24 | **Retirée (D2), n'est plus prise en charge** (ancien rôle : activait New Relic s'il n'était pas vide). **Le démarrage échoue si elle n'est pas vide.** | non |
| `MONGO_URL` | `mongodb://localhost:27017/learninglocker_v2` | 25-26 | URI Mongo | oui (l.11, avec `replicaSet=rs0`) |
| `GLOBAL_AWS_REGION` | — | 28 | **Retirée (D2), n'est plus prise en charge** (ancien rôle : région par défaut pour S3, CloudWatch et SQS) ; ignorée | retirée du `.env.example` |
| `GLOBAL_AWS_IAM_ACCESS_KEY_ID` | — | 29 | **Retirée (D2), n'est plus prise en charge** ; ignorée | retirée du `.env.example` |
| `GLOBAL_AWS_IAM_SECRET_ACCESS_KEY` | — | 30 | **Retirée (D2), n'est plus prise en charge** ; ignorée | retirée du `.env.example` |
| `DEFAULT_TIMEOUT_MS` | 55000 | 33 | `maxTimeMS` de `GET /statements` | non |
| `SHUTDOWN_TIMEOUT_MS` | 30000 | — | **nouvelle (v2026, étape E)** : délai maximal de l'arrêt propre sur `SIGTERM`/`SIGINT` ; au-delà, sortie en code 1 | commentée |
| `ENABLE_QUEUE_PRIORITY` | false (`=== 'true'`) | 34 | clés et files `_LOW` | commentée (l.97) |
| `EXPRESS_ALLOW_FORM_BODY` | false | 36 | corps `content=` en formulaire | non |
| `EXPRESS_ALLOW_UNDEFINED_METHOD` | false | 37 | requête alternative sans `method` | non |
| `EXPRESS_BODY_PARSER_LIMIT` | `5mb` | 38 | **lue mais non utilisée** (aucun body-parser) ; vérifié en v2026 : aucune limite de taille sur aucune route | non |
| `EXPRESS_MORGAN_DIRECTORY` | `<cwd>/storage/accessLogs` | 39 | **non utilisée** (morgan non monté) | commentée |
| `XAPI_PREFIX` | `/data` | 41 | préfixe des routes `…/xAPI/*` (`apps/app.ts:93-98`) | non |
| `FS_AZURE_ACCOUNT` | `''` | 44 | **Retirée (D2), n'est plus prise en charge** (Azure) ; ignorée. Le démarrage échoue si `STORAGE_REPO=azure` | retirée du `.env.example` |
| `FS_AZURE_ACCOUNT_KEY` | `''` | 45 | **Retirée (D2), n'est plus prise en charge** (Azure) ; ignorée. Le démarrage échoue si `STORAGE_REPO=azure` | retirée du `.env.example` |
| `FS_AZURE_CONTAINER_NAME` | `ll` | 46 | **Retirée (D2), n'est plus prise en charge** (Azure) ; ignorée. Le démarrage échoue si `STORAGE_REPO=azure` | retirée du `.env.example` |
| `FS_AZURE_CONTAINER_SUBFOLDER` | `storage` | 47 | **Retirée (D2), n'est plus prise en charge** (Azure) ; ignorée. Le démarrage échoue si `STORAGE_REPO=azure` | retirée du `.env.example` |
| `FS_GOOGLE_CLOUD_BUCKET` | `xapi-server` | 50 | **Retirée (D2), n'est plus prise en charge** (GCS) ; ignorée. Le démarrage échoue si `STORAGE_REPO=google` | retirée du `.env.example` |
| `FS_GOOGLE_CLOUD_KEY_FILENAME` | `<cwd>/google.keyfile.json` | 51 | **Retirée (D2), n'est plus prise en charge** (GCS) ; ignorée. Le démarrage échoue si `STORAGE_REPO=google` | retirée du `.env.example` |
| `FS_GOOGLE_CLOUD_PROJECT_ID` | `ll` | 52 | **Retirée (D2), n'est plus prise en charge** (GCS) ; ignorée. Le démarrage échoue si `STORAGE_REPO=google` | retirée du `.env.example` |
| `FS_GOOGLE_CLOUD_BUCKET_SUBFOLDER` | `storage` | 53 | **Retirée (D2), n'est plus prise en charge** (GCS) ; ignorée. Le démarrage échoue si `STORAGE_REPO=google` | retirée du `.env.example` |
| `LANG` | `en` | 55 | non utilisée (et c'est aussi la variable de locale système) | non |
| `FS_LOCAL_STORAGE_DIR` | `<cwd>/storage` | 57 | racine du stockage local | commentée |
| `MONGO_DB` | nom extrait de `MONGO_URL` | 60 | nom de la base | oui (l.12) |
| `REDIS_PREFIX` | `LEARNINGLOCKER` | 64 | préfixe des clés d'événements | commentée (l.18) |
| `REDIS_URL` | `redis://127.0.0.1:6379/0` | 65 | Redis (mot de passe et base dans l'URL) | commentée |
| `QUEUE_NAMESPACE` | `DEV` | 73 | **Retirée (D2), n'est plus prise en charge** (ancien rôle : préfixe des files SQS) ; ignorée. Le démarrage échoue si `EVENTS_REPO=sqs` | retirée du `.env.example` |
| `AUTH_REPO` | `mongo` | 76 | **`test` = authentification factice par jetons codés en dur**. Branche `v2026` (étape E) : `test` n'est accepté qu'avec une base dont le nom commence par `ll_test`, sinon le démarrage échoue | non |
| `EVENTS_REPO` | `redis` | 77 | `redis` seulement ; toute autre valeur donne Redis. **`sqs` est retiré (D2) : le démarrage échoue avec `EVENTS_REPO=sqs`** | commentée |
| `MODELS_REPO` | `mongo` | 78 | seul `mongo` est implémenté | commentée (mentionne `memory`, non implémenté) |
| `STORAGE_REPO` | `local` | 79 | `local` seulement ; toute autre valeur donne `local`. **`s3`, `google` et `azure` sont retirés (D2) : le démarrage échoue avec ces valeurs** | commentée |
| `FS_S3_REGION` | `GLOBAL_AWS_REGION` | 84 | **Retirée (D2), n'est plus prise en charge** (S3) ; ignorée. Le démarrage échoue si `STORAGE_REPO=s3` | retirée du `.env.example` |
| `FS_S3_ACCESS_KEY_ID` | `GLOBAL_AWS_IAM_ACCESS_KEY_ID` | 87 | **Retirée (D2), n'est plus prise en charge** (S3) ; ignorée. Le démarrage échoue si `STORAGE_REPO=s3` | retirée du `.env.example` |
| `FS_S3_SECRET_ACCESS_KEY` | `GLOBAL_AWS_IAM_SECRET_ACCESS_KEY` | 88-91 | **Retirée (D2), n'est plus prise en charge** (S3) ; ignorée. Le démarrage échoue si `STORAGE_REPO=s3` | retirée du `.env.example` |
| `FS_S3_BUCKET` | `xapi-service` | 94 | **Retirée (D2), n'est plus prise en charge** (S3) ; ignorée. Le démarrage échoue si `STORAGE_REPO=s3` | retirée du `.env.example` |
| `SERVICE_AWAIT_UPDATES` (alias `SERVICE_AWAIT_UODATES`, faute de frappe) | false | 97-100 | attend les mises à jour secondaires avant de répondre | non |
| `STATEMENTS_SERVICE_LOWERCASE_ACTORS` | false | 101-104 | IFI en minuscules (modifie le hash) | non |
| `STATEMENTS_SERVICE_UPDATE_ACTIVITIES` | true | 105 | `fullActivities` | non |
| `STATEMENTS_SERVICE_CREATE_ATTACHMENTS` | true | 106 | écriture des pièces jointes | non |
| `STATEMENTS_SERVICE_CHECK_ATTACHMENTS` | true | 107 | validation des pièces jointes | non |
| `STATEMENTS_SERVICE_CHECK_CONFLICTS` | true | 108 | contrôle par hash | non |
| `SERVICE_REMOVE_NULLS` | false | 109 | suppression des null (modifie le hash) | commentée |
| `STATEMENTS_SERVICE_UPDATE_REFS` | true | 110 | `setQueriables` des références | non |
| `STATEMENTS_SERVICE_CREATE_STATEMENTS` | true | 111 | insertion des statements | non |
| `STATEMENTS_SERVICE_UPDATE_VOIDS` | true | 112 | `voided` | non |
| `STATEMENTS_SERVICE_CHECK_VOIDS` | true | 113 | contrôles du voiding | non |
| `SUB_FOLDER_ACTIVITIES` | `/activities` | 116 | voir §3 | commentée |
| `SUB_FOLDER_AGENTS` | `/agents` | 117 | voir §3 | commentée |
| `SUB_FOLDER_STATE` | `/state` | 118 | voir §3 | commentée |
| `SUB_FOLDER_STATEMENTS` | `/statements` | 119 | voir §3 | commentée |
| `NEW_RELIC_LOG` | `<cwd>/storage/newrelic-agent.log` | 124 | **Retirée (D2), n'est plus prise en charge** ; ignorée (n'est plus réinjectée dans `process.env`) | non |
| `NEW_RELIC_LOG_LEVEL` | `info` | 125 | **Retirée (D2), n'est plus prise en charge** ; ignorée | non |
| `NEW_RELIC_NO_CONFIG_FILE` | `true` | 126 | **Retirée (D2), n'est plus prise en charge** ; ignorée | non |
| `WINSTON_CLOUDWATCH_ACCESS_KEY_ID` | `GLOBAL_AWS_IAM_ACCESS_KEY_ID` | 132-135 | **Retirée (D2), n'est plus prise en charge** (logs CloudWatch) ; ignorée. Le démarrage échoue si `WINSTON_CLOUDWATCH_ENABLED` est vraie | retirée du `.env.example` |
| `WINSTON_CLOUDWATCH_REGION` | `GLOBAL_AWS_REGION` | 136 | **Retirée (D2), n'est plus prise en charge** (logs CloudWatch) ; ignorée. Le démarrage échoue si `WINSTON_CLOUDWATCH_ENABLED` est vraie | retirée du `.env.example` |
| `WINSTON_CLOUDWATCH_SECRET_ACCESS_KEY` | `GLOBAL_AWS_IAM_SECRET_ACCESS_KEY` | 137-140 | **Retirée (D2), n'est plus prise en charge** (logs CloudWatch) ; ignorée. Le démarrage échoue si `WINSTON_CLOUDWATCH_ENABLED` est vraie | retirée du `.env.example` |
| `WINSTON_CLOUDWATCH_ENABLED` | false | 142 | **Retirée (D2), n'est plus prise en charge** (ancien rôle : activait les logs CloudWatch). **Le démarrage échoue si elle vaut vrai** (`true`, `1`…) | retirée du `.env.example` |
| `WINSTON_CLOUDWATCH_LEVEL` | `info` | 143 | **Retirée (D2), n'est plus prise en charge** (logs CloudWatch) ; ignorée. Le démarrage échoue si `WINSTON_CLOUDWATCH_ENABLED` est vraie | retirée du `.env.example` |
| `WINSTON_CLOUDWATCH_LOG_GROUP_NAME` | `xapi-service` | 144 | **Retirée (D2), n'est plus prise en charge** (logs CloudWatch) ; ignorée. Le démarrage échoue si `WINSTON_CLOUDWATCH_ENABLED` est vraie | retirée du `.env.example` |
| `WINSTON_CLOUDWATCH_LOG_STREAM_NAME` | `os.hostname()` | 145 | **Retirée (D2), n'est plus prise en charge** (logs CloudWatch) ; ignorée. Le démarrage échoue si `WINSTON_CLOUDWATCH_ENABLED` est vraie | retirée du `.env.example` |
| `WINSTON_CONSOLE_LEVEL` | `info` | 148 | niveau des logs console | commentée |

**Variables lues de façon implicite**
- `NEW_RELIC_API_CUSTOM_ATTRIBUTES` était forcée par `tracker.ts:12`. L'agent newrelic lisait aussi ses propres `NEW_RELIC_*`. **Sans objet depuis D2** (New Relic retiré).
- La chaîne d'identifiants du SDK AWS (`AWS_ACCESS_KEY_ID`, `AWS_REGION`, `AWS_PROFILE`…) servait de repli pour SQS et S3. **Sans objet depuis D2** (SDK AWS retiré).
- `NODE_ENV` n'est utilisé que par `nodemon.json` (retiré en v2026 : plus aucun usage).
- `EXPRESS_PORT` sert aussi à `test.sh` ; `GCLOUD_SERVICE_KEY` ne servait qu'au job CI Google, retiré avec D2.

### 4.2 Valeurs à aligner sur le `.env` LL

| xapi-service | LL | Règle |
|---|---|---|
| `MONGO_URL` (+ `MONGO_DB`) | `MONGODB_PATH` | même base |
| `REDIS_URL` | `REDIS_URL`, ou `REDIS_HOST`, `REDIS_PORT`, `REDIS_DB`, `REDIS_PASSWORD` | même instance et même base ; xapi n'accepte que l'URL |
| `REDIS_PREFIX` | `REDIS_PREFIX` | identique et **non vide** |
| `EVENTS_REPO` | `EVENTS_REPO` | **même nom, sens différent** : LL accepte `redis` ou `sentinel`, xapi `redis` ou `sqs`. Sentinel n'est pas géré par xapi |
| `QUEUE_NAMESPACE` | `QUEUE_NAMESPACE` | identique seulement si `EVENTS_REPO=sqs`, mode incompatible de toute façon (§2) |
| `GLOBAL_AWS_*` | `AWS_SQS_*` | noms différents |
| Stockage | `FS_*` | voir le tableau §3.2 |
| `ENABLE_QUEUE_PRIORITY` | — | à laisser désactivée (le worker n'écoute pas `_LOW`) |

## 5. Build et exécution

> **Branche `v2026` (étape C).** npm et `package-lock.json` (mêmes versions runtime que l'ancien `yarn.lock`), Node 24 (`.nvmrc`, `engines`), TypeScript 6.0.3 avec un `tsconfig.json` autonome (CommonJS, `module` `node20`, `target` ES2023), ESLint 10 (`eslint.config.mjs`), `Dockerfile` multi-étapes (`node:24-bookworm-slim`, cible `test`, utilisateur `node`, `EXPOSE 8081`) et CI à un seul job. `nodemon.json`, `scripts/updateDeps.js`, `patches/`, semantic-release, nyc, codecov et husky sont retirés. Les puces ci-dessous décrivent l'état d'origine.

- **`tsconfig.json`** étend `./node_modules/@ht2-labs/typescript-project/configs/tsconfig.json`.
  - Base : `target es5`, `module commonjs`, `strict`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, `noUnusedParameters`, `esModuleInterop`, `declaration`, `sourceMap`.
  - Surcharges locales : `lib` es2015, es2016, es2018 et dom ; `typeRoots` `./@types` (déclaration `@types/sha1`) ; `outDir` `dist`.
- **`Dockerfile`**
  - Image `node:16`.
  - `yarn install --production --ignore-engines --frozen-lockfile`, puis copie des **`dist` déjà compilés sur l'hôte** et de `patches`.
  - `EXPOSE 80` alors que le port par défaut est 8081 : il faut `EXPRESS_PORT=80`, et le processus tourne en root.
- **`docker-compose.yml`** : `mongo:4.4 --replSet rs0` (sans initiation du replica set), `redis:4.0` avec AOF. La clé `version: '3.6'` est obsolète.
- **`pm2/xapi.json`** et **`xapi.json.dist`** :
  - `dist/server.js` en **cluster ×2** ;
  - `wait_ready` (le `process.send('ready')` vient de `jscommons handleListen`) et `listen_timeout` 30 s ;
  - `watch: [".env"]` : redémarrage à chaque modification du `.env` ;
  - `max_memory_restart` 500M ;
  - logs et pid en chemins relatifs (`logs/`, `pids/`).
- **`nodemon.json`** : `ts-node -r tsconfig-paths/register -r dotenv/config src/server.ts`.
- **Arrêt** : `handleListen` fait `process.exit()` sur SIGINT, SIGTERM, `exit` et `uncaughtException`, **sans arrêt propre**.
- **`scripts/updateDeps.js`** : obsolète. Il cible `@learninglocker/xapi-{activities,agents,state,statements}`, aujourd'hui fusionnés dans `src/apps/*`. Il utilise `simple-git`, `shelljs`, `rimraf` et `colors`.
- **`patches/@google-cloud+common+3.6.0.patch`** : ajoute uniquement des `console.log` de diagnostic (erreurs API et flux d'écriture GCS ; commits bdc84ba et 206f700, LLC-1156/LLC-1266).
  - Il n'y a aucune correction fonctionnelle.
  - Il est appliqué par `postinstall: patch-package`, d'où `patch-package` en dépendance de production.
  - Il casse l'installation si `@google-cloud/common` change de version.
- **`test.sh`**
  - Lance `dist/conformanceServer.js` (**`dropDatabase`**, puis client `AAA`/`BBB`).
  - Clone `adlnet/lrs-conformance-test-suite` (branche master, non épinglée) et lance `console_runner.js` sur `http://localhost:$EXPRESS_PORT/data/xAPI`.
- **`package.json`** :
  - `test` : `SERVICE_AWAIT_UPDATES=true AUTH_REPO=test mocha dist/**/*.test.js`. Les tests vident la base de `MONGO_URL`.
  - `test-{local,s3,azure,google}` : valeurs de `STORAGE_REPO`.
  - Couverture nyc ; `semantic-release` lance `ht2-release-public-circleci-lib`.
- **`.github/workflows/integration.yml`**
  - Node 16, actions v3, `mongo:3.7.9`, `redis:3.2.12`.
  - Jobs : build et lint, tests local, s3, azure et google avec secrets, release sémantique, push Docker `learninglocker/xapi-service`.
  - Erreurs dans le fichier : `SUB_FOLDER_AGENTS: SUB_FOLDER_AGENTS=gha/...` (l.98), `GIT_COMMIT` en double (l.331-332). Le job google (l.250-251) écrit la clé dans `./google.keyfile.json`.
- **`codeql-analysis.yml`** : `codeql-action@v2`, déprécié.
- **`renovate.json`** : preset `@ht2-labs:base`, qui appartient à l'organisation d'origine, plus `lockFileMaintenance` le lundi.

## 6. Dépendances

Statuts des dernières versions relevés via `npm view` le 26/11/2026.

### 6.1 Production

> **Branche `v2026` (étape D).** Versions retenues (avant → après) : `mongodb` 4.14.0 → 7.9.1 (les 14 appels `findOneAndUpdate`/`findOneAndDelete` passent `includeResultMetadata: true` pour garder `value` et `lastErrorObject`), `ioredis` 4.26.0 → 6.1.0 (`protocol: 2` ; mêmes clés et messages), `express` 4.17.3 → 4.22.3, `winston` 2.4.5 → 3.19.0 (sortie console identique, voir `src/commons/winston`), `dotenv` 8.2.0 → 18.0.10 (`quiet: true`), `cors` 2.8.5 → 2.8.6, `fs-extra` 8.1.0 → 11.4.1, `uuid` 8.3.2 → 14.0.3, `jsonwebtoken` 8.5.1 → 9.0.3, `http-status-codes` 2.1.4 → 2.3.0, `lodash` 4.17.21 → 4.18.1, `source-map-support` 0.5.19 → 0.5.21, `stream-to-string` 1.2.0 → 1.2.1. Retirés : `helmet` (en-têtes posés à la main, identiques), `boolean` (sémantique de 0.2.0 reprise dans `src/commons/utils/boolean.ts` ; la 3.x rend `on` vrai), `atob` et `btoa` (remplacés par le même code `Buffer` en latin1). Inchangés : `object-hash` 2.1.1 et `mime-types` 2.1.35 (épinglés, contrats de données), `rulr` 4.0.2 et `xapi-validation` 4.0.0 (épinglés), `sha1`, `bluebird`, `accept-language-parser`. Également montés pour la sécurité (`npm audit --omit=dev` : 0 vulnérabilité) : `moment` 2.29.4 → 2.31.0, et `query-string` 6.14.1 → 10.0.0 (ESM seul, chargé par `require()` sous Node 24), car `decode-uri-component` ≤ 0.5.0 est vulnérable à un déni de service sur les séquences `%` malformées. Seul écart, décidé selon D7 (corriger la sécurité) : dans la syntaxe de requête alternative, une séquence `%` invalide (par exemple `%E9`) est décodée en caractère de remplacement `\uFFFD` au lieu d'être laissée telle quelle. Aucun client conforme n'envoie de telles séquences. Le tableau ci-dessous décrit l'état d'origine.

| Paquet | Déclaré → résolu | Dernière | Statut et action pour Node 24/26 |
|---|---|---|---|
| `mongodb` | ^4.10.0 → 4.14.0 (+ copie ^4.7 via jscommons) | 7.9.1 (Node ≥20.19), 6.22.0 | 4.x n'est pas supporté pour MongoDB 8 ; MongoDB 8.0 est supporté à partir de 6.10. Viser 6.22 ou 7.x (voir §6.3) |
| `@aws-sdk/client-s3` | ^3.100.0 → 3.100.0 | 3.1178.0 (Node ≥20) | mettre à jour en 3.x récent |
| `@aws-sdk/client-sqs` | ^3.282.0 → 3.282.0 | 3.x (Node ≥20) | idem |
| `@aws-sdk/lib-storage` | ^3.100.0 → 3.100.0 | 3.x | idem |
| `@azure/storage-blob` | ^10.3.0 → 10.5.0 | 12.34.0 (Node ≥20/22) | **réécriture** : `Aborter`, `BlobURL`, `BlockBlobURL`, `ContainerURL`, `ServiceURL`, `SharedKeyCredential`, `StorageURL`, `uploadStreamToBlockBlob` et `listBlobFlatSegment` ont disparu en v12. 27 fichiers concernés (`*/azureStorageRepo/*`, `statements/repo/storageRepo/*/azure.ts`, `*/repo/storage/factory.ts`) |
| `@google-cloud/storage` | ^5.8.1 → 5.8.3 | 9.0.0 (Node ≥22), 7.22.0 (Node ≥18) | API utilisée stable (`file.save`, `createReadStream`, `createWriteStream`, `getMetadata`, `delete`, `deleteFiles`). Supprimer le patch |
| `google-auth-library` | 7.0.4 (épinglé) | 11.x | non importé par `src` ; à supprimer |
| `ioredis` | ^4.14.0 → 4.26.0 | 6.1.0 (Node ≥20), 5.11.1 | types intégrés depuis v5. Adapter `Ioredis.Redis` (`src/utils/connectToRedis.ts:6`, `statements/repo/utils/connectToRedis.ts:6`) et `import {Redis}` (`AppConfig.ts:2`, `redisEvents/*Config.ts`) |
| `redis` | ^3.0.0 → 3.1.2 | 6.4.0 | **non utilisé** ; à supprimer |
| `jscommons` | ^6.0.0 → 6.0.0 | 6.0.0 (février 2023) | abandonné, `engines` >16. Embarque mongodb ^4.7, winston 2 + winston-aws-cloudwatch 2 (aws-sdk v2 2.884), helmet 3.23, knex 0.19 (inutile), newrelic 7.5 (Node ≤16), moment, uuid 3, cors, file-stream-rotator. **À internaliser** : environ 35 modules importés 344 fois (erreurs, `checkScopes`, presenters, `config/*`, `connectToDb`, `getDbFromUrl`, `fsRepo`, `s3Repo`, `winston`, `tracker`, `handleListen`…) |
| `rulr` | ^4.0.0 → 4.0.2 | 12.0.3 (API refondue) | garder 4.x (pur JS) : `xapi-validation` 4 en dépend |
| `@learninglocker/xapi-validation` | ^4.0.0 → 4.0.0 | 4.0.0 (mai 2023) | non maintenu, pur JS ; garder ou vendoriser |
| `express` | ^4.14.1 → 4.17.3 | 5.3.0 | au minimum 4.21.x. En v5 : query parser `simple`, `req.query` en lecture seule, path-to-regexp récent. À tester pour les requêtes alternatives |
| `object-hash` | ^2.0.0 → 2.1.1 | 3.0.0 | **contrat** : `statements.hash` et l'index unique. Garder 2.x, ou prouver l'égalité des hash sur des statements réels |
| `mime-types` | 2.1.35 (épinglé) | 3.0.2 | **contrat** : extension des pièces jointes. Ne pas monter sans contrôle (ou figer la table) |
| `jsonwebtoken` | ^8.5.1 → 8.5.1 | 9.0.3 | v9 : clés RSA <2048 bits refusées par défaut ; tester les statements signés (`checkSignedStatements.ts:29-103`) |
| `uuid` | ^8.0.0 → 8.3.2 | 14.x | remplaçable par `crypto.randomUUID()` |
| `query-string` | ^6.8.2 → 6.14.1 | 10.0.0 (ESM seul) | garder 6/7 ou passer à `URLSearchParams`, avec tests des requêtes alternatives |
| `boolean` | ^0.2.0 → 0.2.0 (+ 0.1.3 via jscommons) | 3.2.0 (export nommé) | reproduire exactement la sémantique de `getBooleanOption` |
| `dotenv` | ^8.0.0 → 8.2.0 | 18.x | v17+ journalise au chargement (option `quiet`) |
| `fs-extra` | ^8.0.0 → 8.1.0 | 11.4.1 | sans risque |
| `lodash` | → 4.17.21 | | garder |
| `http-status-codes` | → 2.1.4 | 2.3.0 | garder |
| `accept-language-parser` | → 1.5.0 | 1.5.0 | inactif, garder |
| `atob`, `btoa`, `sha1`, `stream-to-string`, `bluebird`, `source-map-support` | 2.1.2, 1.2.1, 1.1.1, 1.2.0, 3.7.2, 0.5.19 | | remplaçables par `Buffer`, `crypto`, `stream/consumers` (attention au binaire), du natif et `--enable-source-maps` |
| `node-fetch`, `install`, `postinstall-postinstall` | 2.6.7, 0.13.0, 2.1.0 | | **non utilisés** ; à supprimer |
| `patch-package` | 6.4.7 | 8.0.1 | à supprimer avec le patch |
| `moment` | **non déclaré**, transitif via jscommons | | importé par `getDurationMetadata.ts:2`. `duration()` ISO 8601 calcule `metadata.result-duration.seconds` : en déclarer une version ou garantir une sémantique identique |
| `winston` | non déclaré (types `LoggerInstance` de winston 2) | 3.19.0 | à reprendre avec l'internalisation de jscommons |

### 6.2 Outils de build et de test

> **Branche `v2026` (étape C)** : ce tableau est traité (voir l'encadré du §5). Le tableau décrit l'état d'origine.

| Outil | Version | Action |
|---|---|---|
| `typescript` | 4.3.3 (plus 3.9.9 via `@ht2-labs/typescript-project`) | 5.x ou plus. Avec `useUnknownInCatchVariables` (strict, TS ≥4.4), `err?.code` ne compile plus (`getStatements/mongo/index.ts:66`). Passer `target` à ES2023 |
| `@ht2-labs/typescript-project` | 2.0.60 (tsconfig de base + tslint 5) | intégrer le tsconfig dans le dépôt, supprimer |
| `@ht2-labs/semantic-release` | 3.0.12 | supprimer ou remplacer |
| `eslint` 7.29, `@typescript-eslint/*` 4.22, plugins `functional`, `import`, `deprecation`, `prettier` | | eslint 9/10 en flat config |
| `mocha` 8.4, `nyc` 15.1, `ts-node` 9.1, `tsconfig-paths` 3.9, `supertest` 6.2, `nodemon` 2.0.16 | | mocha 11/12, c8, tsx ou ts-node 10, `node --watch` |
| `husky` 4.3.8, `commitlint` 12, `pretty-quick` 3, `prettier` 2.2 | | husky 9, versions récentes |
| `codecov` 3.8.2 | | **paquet déprécié** ; utiliser l'action GitHub |
| `@types/node` 16.18.13, `@types/ioredis` 3.2.24 (stub déprécié), `@types/redis`, `@types/winston` | | `@types/node` 24 ; supprimer les autres |
| `simple-git`, `shelljs`, `rimraf`, `colors` | | ne servent qu'à `updateDeps.js` ; supprimer |

### 6.3 Driver `mongodb` 4.14 vers 6.x/7.x : points d'API

1. **`findOneAndUpdate` et `findOneAndDelete`**. Depuis la 6.0, `includeResultMetadata` vaut `false` par défaut : le document est renvoyé directement. Il faut passer `includeResultMetadata: true` ou réécrire. 26 lectures de `lastErrorObject` ou `.value` :
   - `states/mongoModelsRepo/deleteState.ts:17,21,26`, `overwriteState.ts:26,37`, `patchState.ts:41,60,68,84` ;
   - `agents/mongoModelsRepo/deleteProfile.ts:20,29,34`, `overwriteProfile.ts:44,59,61,71,82,94`, `patchProfile.ts:50,69,76,91,97` ;
   - `activities/mongoModelsRepo/deleteProfile.ts:36,41`, `overwriteProfile.ts:66,68,88,100`, `patchProfile.ts:81,106,112`.
   - La logique ETag dépend de `lastErrorObject.n`, `.upserted` et `.updatedExisting`.
2. **Connexion.** La connexion et `getDbFromUrl` viennent de jscommons, qui garde son propre `mongodb ^4.7`. Les types `Db` et `ObjectId` ne correspondraient plus. Il faut réimplémenter la connexion (un seul `MongoClient`, options explicites, support de `mongodb+srv`).
3. **Bulk.** `initializeUnorderedBulkOp().find().upsert().updateOne()` (`updateFullActivities/mongo.ts:65-88`) existe toujours. Corriger au passage l'update vide (§1.5).
4. **Autres appels** : `find().project().sort().skip().limit().maxTimeMS().toArray()`, `findOne(q,{projection})`, `insertMany`, `updateOne`, `updateMany`, `deleteMany`, `dropDatabase`, `new ObjectId(hex)`, ainsi que les types `Sort`, `ReturnDocument` et `UnorderedBulkOperation`. Ils restent disponibles ; seul le typage `WithId<Document>` impose quelques ajustements de casts.
5. **Fonctions supprimées ou dépréciées.** Aucun appel à `insert`, `update`, `remove`, `count`, `ensureIndex`, `findAndModify`, `mapReduce`, ni aux callbacks : seul `ModifyResult` (point 1) est concerné.
6. **Driver 7.x** : Node ≥20.19 (vérifié sur npm). La version minimale du serveur MongoDB est à confirmer dans la matrice officielle.

### 6.4 Points spécifiques Node 24/26

- `--ignore-engines` est utilisé partout, car `jscommons` déclare `node >16`.
- newrelic 7.5 ne supporte pas Node >16. Il n'est chargé que si `NEW_RELIC_LICENSE_KEY` est défini (`require` paresseux dans `jscommons/dist/tracker/newrelic.js`).
- La chaîne Google 5 (gaxios 4, teeny-request 7, node-fetch 2) déclenche des avertissements de dépréciation, dont `punycode`.
- Aucun appel d'API Node dépréciée n'a été trouvé dans `src` (`new Buffer`, `url.parse`, `fs.exists`…).

## Risques pour la mise à jour 2026

1. **Hash et conflits.** Une variation d'`object-hash`, de `removeNulls`, du passage en minuscules ou des `objectType` par défaut produit des `409` à tort sur les renvois, et des collisions ou doublons autour de l'index unique `org_lrs_hash`. Prévoir un test de non-régression qui recalcule `hash` sur un échantillon de production.
2. **Pièces jointes introuvables** dans trois cas : montée de `mime-types` (extension recalculée à la lecture) ; normalisation involontaire du `/` initial des clés S3 et Azure ; changement des valeurs par défaut de `SUB_FOLDER_*`. Il faut conserver octet pour octet les clés existantes (`/statements/...`, `state/...`).
3. **Contrat Redis avec le worker.** Le défaut `REDIS_PREFIX=LEARNINGLOCKER` diffère de LL. `EVENTS_REPO` n'a pas le même sens des deux côtés (`sentinel` ignoré par xapi). `ENABLE_QUEUE_PRIORITY` et le mode SQS laissent des statements jamais traités par le worker actuel.
4. **ETag des documents.** La réécriture `findOneAndUpdate` du driver 6+ porte sur 26 sites et toute la gestion `If-Match`/`If-None-Match`. Il faut la couvrir par la suite de conformité ADL (`test.sh`, à épingler sur un commit).
5. **Index.** Aucun index n'existe sur `states`, `agentProfiles` et `activityProfiles`, et `statement.id` n'est pas unique. Toute création d'index en 2026 doit d'abord vérifier les données (doublons) et l'existant (`IndexOptionsConflict`).
6. **Opérations destructrices.** `conformanceServer.js` et `npm test` font un `dropDatabase` sur `MONGO_URL`. `AUTH_REPO=test` désactive l'authentification réelle. À neutraliser en production (garde-fous dans le code ou le déploiement).
7. **Pertes silencieuses.**
   - Les mises à jour secondaires et l'écriture des pièces jointes ne sont pas attendues ; il n'y a pas d'arrêt propre (pm2 `watch .env`, cluster).
   - L'anomalie probable `fullActivities` (update vide) fait perdre le lot.
   - Il faut décider de reproduire ou de corriger, et le documenter.
8. **Dette de dépendances.**
   - `jscommons` est abandonné (mongodb 4, winston 2, aws-sdk v2, helmet 3, knex 0.19).
   - `@azure/storage-blob` 10 impose une réécriture complète.
   - La CI repose sur Node 16, `mongo:3.7.9` et des actions v2/v3 (corrigé en v2026 : Node 24, mongo:8.0, actions v7) ; renovate dépend d'un preset `@ht2-labs` externe.
   - Le service n'a jamais été testé contre MongoDB ≥5. Points à valider sur 8.x : clés avec `.` ou `$` dans le `content` des states et profils (rejetées avant 5.0, acceptées depuis), comportement des `maxTimeMS`.
9. **Configuration.**
   - Chaîne vide : `''` désactive les booléens et met le port à 0.
   - Variables lues mais inutiles : `EXPRESS_BODY_PARSER_LIMIT`, `EXPRESS_MORGAN_DIRECTORY`, `LANG`, `FS_*_SUBFOLDER` Google et Azure.
   - Pour qu'un `.env` existant démarre tel quel, toutes ces variables doivent rester acceptées avec la même sémantique.
