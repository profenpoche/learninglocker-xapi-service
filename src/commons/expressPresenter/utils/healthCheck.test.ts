import * as assert from 'assert';
import express from 'express';
import { StatusCodes } from 'http-status-codes';
import supertest from 'supertest';
import connectToMongoDb from '../../../utils/connectToMongoDb';
import connectToRedis from '../../../utils/connectToRedis';
import healthCheck, { Options } from './healthCheck';

const TEST_TIMEOUT_MS = 100;
const ok = async () => Promise.resolve();
const fail = async () => Promise.reject(new Error('connexion refusée sur 10.0.0.1:27017'));
const hang = async () => new Promise<void>(() => undefined);

const createApp = (checks: Options['checks']) => {
  const app = express();
  app.get('/health', healthCheck({ timeoutMs: TEST_TIMEOUT_MS, checks }));
  return supertest(app);
};

describe('GET /health', () => {
  it('should return 200 when MongoDB and Redis respond', async () => {
    const res = await createApp({ mongo: ok, redis: ok }).get('/health');
    assert.strictEqual(res.status, StatusCodes.OK);
    assert.deepStrictEqual(res.body, { status: 'ok' });
    assert.strictEqual(res.headers['cache-control'], 'no-store');
  });

  it('should return 503 without error details when MongoDB fails', async () => {
    const res = await createApp({ mongo: fail, redis: ok }).get('/health');
    assert.strictEqual(res.status, StatusCodes.SERVICE_UNAVAILABLE);
    assert.deepStrictEqual(res.body, { status: 'error', mongo: 'error', redis: 'ok' });
    assert.ok(!res.text.includes('10.0.0.1'));
  });

  it('should return 503 with a timeout when Redis does not answer in time', async () => {
    const res = await createApp({ mongo: ok, redis: hang }).get('/health');
    assert.strictEqual(res.status, StatusCodes.SERVICE_UNAVAILABLE);
    assert.deepStrictEqual(res.body, { status: 'error', mongo: 'ok', redis: 'timeout' });
  });

  it('should return 503 when both checks fail', async () => {
    const res = await createApp({ mongo: hang, redis: fail }).get('/health');
    assert.strictEqual(res.status, StatusCodes.SERVICE_UNAVAILABLE);
    assert.deepStrictEqual(res.body, { status: 'error', mongo: 'timeout', redis: 'error' });
  });

  it('should return 200 with the real MongoDB and Redis of the test environment', async () => {
    const realTimeoutMs = 2000;
    const app = express();
    app.get(
      '/health',
      healthCheck({
        timeoutMs: realTimeoutMs,
        checks: {
          mongo: async () => (await connectToMongoDb()).command({ ping: 1 }),
          redis: async () => (await connectToRedis()()).ping(),
        },
      }),
    );
    const res = await supertest(app).get('/health');
    assert.strictEqual(res.status, StatusCodes.OK);
    assert.deepStrictEqual(res.body, { status: 'ok' });
  });
});
