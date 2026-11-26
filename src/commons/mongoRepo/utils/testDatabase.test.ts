import * as assert from 'assert';
import { Db } from 'mongodb';
import { dropTestDatabase, isTestDatabaseName } from './testDatabase';

const createFakeDb = (databaseName: string) => {
  const calls = { dropDatabase: 0 };
  const db = {
    databaseName,
    dropDatabase: async () => {
      calls.dropDatabase += 1;
      return true;
    },
  } as unknown as Db;
  return { db, calls };
};

describe('testDatabase', () => {
  it('should only accept database names starting with ll_test', () => {
    assert.strictEqual(isTestDatabaseName('ll_test_xapi'), true);
    assert.strictEqual(isTestDatabaseName('ll_test'), true);
    assert.strictEqual(isTestDatabaseName('learninglocker_v2'), false);
    assert.strictEqual(isTestDatabaseName('my_ll_test'), false);
    assert.strictEqual(isTestDatabaseName(''), false);
    assert.strictEqual(isTestDatabaseName(undefined), false);
  });

  it('should refuse to drop a database that is not a test database', async () => {
    const { db, calls } = createFakeDb('learninglocker_v2');
    await assert.rejects(dropTestDatabase(db), (err: Error) => {
      assert.ok(err.message.includes('dropDatabase() refusé'));
      assert.ok(err.message.includes('learninglocker_v2'));
      assert.ok(err.message.includes('ll_test'));
      return true;
    });
    assert.strictEqual(calls.dropDatabase, 0);
  });

  it('should drop a test database', async () => {
    const { db, calls } = createFakeDb('ll_test_xapi');
    await dropTestDatabase(db);
    assert.strictEqual(calls.dropDatabase, 1);
  });
});
