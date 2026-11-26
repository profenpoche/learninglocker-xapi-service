import { Db } from 'mongodb';

// Les bases jetables des tests (CI, scripts/test-in-docker.sh, test.sh) ont un nom qui commence
// par ce préfixe. Toute opération destructrice ou tout mode sans authentification est refusé
// ailleurs, pour ne jamais vider ni ouvrir une base Learning Locker réelle.
export const TEST_DATABASE_PREFIX = 'll_test';

export const isTestDatabaseName = (dbName: string | undefined): boolean => {
  return typeof dbName === 'string' && dbName.startsWith(TEST_DATABASE_PREFIX);
};

export const assertTestDatabaseName = (dbName: string | undefined, operation: string): void => {
  if (!isTestDatabaseName(dbName)) {
    throw new Error(
      `${operation} refusé sur la base « ${dbName} » : seules les bases dont le nom commence par ` +
        `« ${TEST_DATABASE_PREFIX} » sont acceptées (bases de test jetables).`,
    );
  }
};

// Remplace db.dropDatabase() dans les nettoyages de tests et dans conformanceServer.
export const dropTestDatabase = async (db: Db): Promise<void> => {
  assertTestDatabaseName(db.databaseName, 'dropDatabase()');
  await db.dropDatabase();
};
