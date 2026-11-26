import * as assert from 'assert';
import getStartupErrors, { StartupOptions } from './getStartupErrors';

const validOptions: StartupOptions = {
  authRepoName: 'mongo',
  eventsRepoName: 'redis',
  storageRepoName: 'local',
  newRelicLicenseKey: '',
  cloudWatchEnabled: false,
  dbName: 'learninglocker_v2',
};

describe('getStartupErrors', () => {
  it('should accept the production configuration', () => {
    assert.deepStrictEqual(getStartupErrors(validOptions), []);
  });

  it('should refuse AUTH_REPO=test outside a test database', () => {
    const errors = getStartupErrors({ ...validOptions, authRepoName: 'test' });
    assert.strictEqual(errors.length, 1);
    assert.ok(errors[0].startsWith("AUTH_REPO=test désactive l'authentification"));
    assert.ok(errors[0].includes('« learninglocker_v2 »'));
  });

  it('should refuse AUTH_REPO=test when the database name is unknown', () => {
    const errors = getStartupErrors({ ...validOptions, authRepoName: 'test', dbName: undefined });
    assert.strictEqual(errors.length, 1);
  });

  it('should accept AUTH_REPO=test with a test database', () => {
    const options = { ...validOptions, authRepoName: 'test', dbName: 'll_test_xapi' };
    assert.deepStrictEqual(getStartupErrors(options), []);
  });

  it('should still refuse the integrations removed by D2', () => {
    const errors = getStartupErrors({
      ...validOptions,
      storageRepoName: 's3',
      eventsRepoName: 'sqs',
      newRelicLicenseKey: 'abc',
      cloudWatchEnabled: true,
    });
    const removedIntegrations = 4;
    assert.strictEqual(errors.length, removedIntegrations);
    assert.ok(errors[0].startsWith("STORAGE_REPO=s3 n'est plus pris en charge"));
  });
});
