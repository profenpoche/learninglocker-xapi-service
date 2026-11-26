import { config } from 'dotenv';
import getBooleanOption from './commons/config/getBooleanOption';
import getNumberOption from './commons/config/getNumberOption';
import getStringOption from './commons/config/getStringOption';
import getDbFromUrl from './commons/mongoRepo/utils/getDbFromUrl';
import { defaultTo } from 'lodash';

// dotenv ≥ 17 écrit un message au chargement : quiet le supprime (sortie identique à dotenv 8).
config({ quiet: true });

const DEFAULT_EXPRESS_PORT = 8081;
const DEFAULT_TIMEOUT_MS = 55000; // 55 seconds.

const storageDir = `${process.cwd()}/storage`;
const expressPort = getNumberOption(
  defaultTo(process.env.EXPRESS_PORT, process.env.PORT),
  DEFAULT_EXPRESS_PORT,
);

const accessLogsDir = `${storageDir}/accessLogs`;
const defaultMongoUrl = 'mongodb://localhost:27017/learninglocker_v2';
const mongoUrl = getStringOption(process.env.MONGO_URL, defaultMongoUrl);

const authRepoName = getStringOption(process.env.AUTH_REPO, 'mongo');
const eventsRepoName = getStringOption(process.env.EVENTS_REPO, 'redis');
const modelsRepoName = getStringOption(process.env.MODELS_REPO, 'mongo');
const storageRepoName = getStringOption(process.env.STORAGE_REPO, 'local');

// Décision D2 : seuls le stockage local et la file d'événements Redis sont conservés.
// Une configuration qui demande une intégration retirée fait échouer le démarrage.
const unsupportedOptionErrors = [
  ...(['s3', 'google', 'azure'].includes(storageRepoName)
    ? [
        `STORAGE_REPO=${storageRepoName} n'est plus pris en charge : seul le stockage local (STORAGE_REPO=local) est disponible dans cette version.`,
      ]
    : []),
  ...(eventsRepoName === 'sqs'
    ? [
        "EVENTS_REPO=sqs n'est plus pris en charge : seule la file d'événements Redis (EVENTS_REPO=redis) est disponible dans cette version.",
      ]
    : []),
  ...(getStringOption(process.env.NEW_RELIC_LICENSE_KEY, '') !== ''
    ? [
        "NEW_RELIC_LICENSE_KEY est défini, mais le suivi New Relic n'est plus pris en charge dans cette version : retirez cette variable.",
      ]
    : []),
  ...(getBooleanOption(process.env.WINSTON_CLOUDWATCH_ENABLED, false)
    ? [
        "WINSTON_CLOUDWATCH_ENABLED est activé, mais la journalisation CloudWatch n'est plus prise en charge dans cette version : seule la console (WINSTON_CONSOLE_LEVEL) est disponible.",
      ]
    : []),
];
if (unsupportedOptionErrors.length > 0) {
  throw new Error(unsupportedOptionErrors.join('\n'));
}

export default {
  defaultTimeout: getNumberOption(process.env.DEFAULT_TIMEOUT_MS, DEFAULT_TIMEOUT_MS),
  isQueuePriorityEnabled: process.env.ENABLE_QUEUE_PRIORITY === 'true',
  express: {
    allowFormBody: getBooleanOption(process.env.EXPRESS_ALLOW_FORM_BODY, false),
    allowUndefinedMethod: getBooleanOption(process.env.EXPRESS_ALLOW_UNDEFINED_METHOD, false),
    bodyParserLimit: getStringOption(process.env.EXPRESS_BODY_PARSER_LIMIT, '5mb'),
    morganDirectory: getStringOption(process.env.EXPRESS_MORGAN_DIRECTORY, accessLogsDir),
    port: expressPort,
    xAPIPrefix: getStringOption(process.env.XAPI_PREFIX, '/data'),
  },
  lang: getStringOption(process.env.LANG, 'en'),
  localStorageRepo: {
    storageDir: getStringOption(process.env.FS_LOCAL_STORAGE_DIR, storageDir),
  },
  mongoModelsRepo: {
    dbName: getStringOption(process.env.MONGO_DB, getDbFromUrl(mongoUrl)),
    url: mongoUrl,
  },
  redis: {
    prefix: getStringOption(process.env.REDIS_PREFIX, 'LEARNINGLOCKER'),
    url: getStringOption(process.env.REDIS_URL, 'redis://127.0.0.1:6379/0'),
  },
  repoFactory: {
    authRepoName,
    eventsRepoName,
    modelsRepoName,
    storageRepoName,
  },
  statementsService: {
    awaitUpdates: getBooleanOption(
      defaultTo<any>(process.env.SERVICE_AWAIT_UPDATES, process.env.SERVICE_AWAIT_UODATES),
      false,
    ),
    enableActorLowerCasing: getBooleanOption(
      process.env.STATEMENTS_SERVICE_LOWERCASE_ACTORS,
      false,
    ),
    enableActivityUpdates: getBooleanOption(process.env.STATEMENTS_SERVICE_UPDATE_ACTIVITIES),
    enableAttachmentCreation: getBooleanOption(process.env.STATEMENTS_SERVICE_CREATE_ATTACHMENTS),
    enableAttachmentValidation: getBooleanOption(process.env.STATEMENTS_SERVICE_CHECK_ATTACHMENTS),
    enableConflictChecks: getBooleanOption(process.env.STATEMENTS_SERVICE_CHECK_CONFLICTS),
    enableNullRemoval: getBooleanOption(process.env.SERVICE_REMOVE_NULLS, false),
    enableReferencing: getBooleanOption(process.env.STATEMENTS_SERVICE_UPDATE_REFS),
    enableStatementCreation: getBooleanOption(process.env.STATEMENTS_SERVICE_CREATE_STATEMENTS),
    enableVoiding: getBooleanOption(process.env.STATEMENTS_SERVICE_UPDATE_VOIDS),
    enableVoidingChecks: getBooleanOption(process.env.STATEMENTS_SERVICE_CHECK_VOIDS),
  },
  storageSubFolders: {
    activities: getStringOption(process.env.SUB_FOLDER_ACTIVITIES, '/activities'),
    agents: getStringOption(process.env.SUB_FOLDER_AGENTS, '/agents'),
    state: getStringOption(process.env.SUB_FOLDER_STATE, '/state'),
    statements: getStringOption(process.env.SUB_FOLDER_STATEMENTS, '/statements'),
  },
  winston: {
    console: {
      level: getStringOption(process.env.WINSTON_CONSOLE_LEVEL, 'info'),
    },
  },
};
