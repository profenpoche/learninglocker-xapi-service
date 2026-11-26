import { isTestDatabaseName, TEST_DATABASE_PREFIX } from '../mongoRepo/utils/testDatabase';

export interface StartupOptions {
  readonly authRepoName: string;
  readonly eventsRepoName: string;
  readonly storageRepoName: string;
  readonly newRelicLicenseKey: string;
  readonly cloudWatchEnabled: boolean;
  readonly dbName: string | undefined;
}

// Configurations refusées au démarrage : intégrations retirées (décision D2) et
// authentification désactivée (AUTH_REPO=test) hors d'une base de test.
export default (options: StartupOptions): string[] => [
  ...(['s3', 'google', 'azure'].includes(options.storageRepoName)
    ? [
        `STORAGE_REPO=${options.storageRepoName} n'est plus pris en charge : seul le stockage local (STORAGE_REPO=local) est disponible dans cette version.`,
      ]
    : []),
  ...(options.eventsRepoName === 'sqs'
    ? [
        "EVENTS_REPO=sqs n'est plus pris en charge : seule la file d'événements Redis (EVENTS_REPO=redis) est disponible dans cette version.",
      ]
    : []),
  ...(options.newRelicLicenseKey !== ''
    ? [
        "NEW_RELIC_LICENSE_KEY est défini, mais le suivi New Relic n'est plus pris en charge dans cette version : retirez cette variable.",
      ]
    : []),
  ...(options.cloudWatchEnabled
    ? [
        "WINSTON_CLOUDWATCH_ENABLED est activé, mais la journalisation CloudWatch n'est plus prise en charge dans cette version : seule la console (WINSTON_CONSOLE_LEVEL) est disponible.",
      ]
    : []),
  ...(options.authRepoName === 'test' && !isTestDatabaseName(options.dbName)
    ? [
        `AUTH_REPO=test désactive l'authentification : il n'est accepté qu'avec une base de test dont le nom commence par « ${TEST_DATABASE_PREFIX} » (base actuelle : « ${options.dbName} »). Utilisez AUTH_REPO=mongo.`,
      ]
    : []),
];
