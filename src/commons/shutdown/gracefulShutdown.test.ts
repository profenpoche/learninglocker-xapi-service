import * as assert from 'assert';
import gracefulShutdown from './gracefulShutdown';
import { countPendingTasks, trackPendingTask, waitForPendingTasks } from './pendingTasks';

const createLogger = () => {
  const lines: string[] = [];
  const log = (msg: string) => {
    lines.push(msg);
  };
  return {
    lines,
    logger: { error: log, warn: log, info: log, verbose: log, debug: log, silly: log },
  };
};

const createDeferred = () => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

const SHORT_DELAY_MS = 20;
const delay = async (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('gracefulShutdown', () => {
  it('should wait for HTTP requests and background tasks, then close resources and exit 0', async () => {
    const { lines, logger } = createLogger();
    const steps: string[] = [];
    const request = createDeferred();
    const task = createDeferred();
    const exited = createDeferred();
    let exitCode: number | undefined;
    const server = {
      close: (callback?: (err?: Error) => void) => {
        steps.push('server.close');
        request.promise.then(() => {
          steps.push('requests done');
          callback?.();
        });
        return server as any;
      },
    };
    const shutdown = gracefulShutdown({
      server,
      logger,
      timeoutMs: 1000,
      exit: (code) => {
        exitCode = code;
        exited.resolve();
      },
      countPendingTasks: () => 1,
      waitForPendingTasks: async () => {
        await task.promise;
        steps.push('tasks done');
      },
      closeResources: async () => {
        steps.push('resources closed');
        return true;
      },
    });

    const done = shutdown('SIGTERM');
    await delay(SHORT_DELAY_MS);
    assert.deepStrictEqual(steps, ['server.close']);
    request.resolve();
    await delay(SHORT_DELAY_MS);
    assert.deepStrictEqual(steps, ['server.close', 'requests done']);
    task.resolve();
    await exited.promise;
    await done;
    assert.deepStrictEqual(steps, [
      'server.close',
      'requests done',
      'tasks done',
      'resources closed',
    ]);
    assert.strictEqual(exitCode, 0);
    assert.strictEqual(lines[0], 'SIGTERM');
    assert.strictEqual(lines[lines.length - 1], 'Arrêt propre terminé');
  });

  it('should exit 1 when the shutdown timeout is exceeded', async () => {
    const { lines, logger } = createLogger();
    const exited = createDeferred();
    let exitCode: number | undefined;
    const server = { close: () => server as any }; // Requête qui ne se termine jamais.
    gracefulShutdown({
      server,
      logger,
      timeoutMs: SHORT_DELAY_MS,
      exit: (code) => {
        exitCode = code;
        exited.resolve();
      },
      countPendingTasks: () => 0,
      waitForPendingTasks: async () => Promise.resolve(),
      closeResources: async () => true,
    })('SIGINT');
    await exited.promise;
    assert.strictEqual(exitCode, 1);
    assert.ok(lines.some((line) => line.includes('délai de 20 ms dépassé')));
  });

  it('should exit 1 immediately on a second signal', async () => {
    const { logger } = createLogger();
    const codes: number[] = [];
    const server = { close: () => server as any };
    const shutdown = gracefulShutdown({
      server,
      logger,
      timeoutMs: 1000,
      exit: (code) => {
        codes.push(code);
      },
      countPendingTasks: () => 0,
      waitForPendingTasks: async () => Promise.resolve(),
      closeResources: async () => true,
    });
    shutdown('SIGTERM');
    await shutdown('SIGTERM');
    assert.deepStrictEqual(codes, [1]);
  });
});

describe('pendingTasks', () => {
  it('should wait for tracked tasks, including rejected ones', async () => {
    const first = createDeferred();
    const before = countPendingTasks();
    trackPendingTask(first.promise);
    trackPendingTask(Promise.reject(new Error('ignorée'))).catch(() => undefined);
    const trackedTasks = 2;
    assert.strictEqual(countPendingTasks(), before + trackedTasks);
    let finished = false;
    const waiting = waitForPendingTasks().then(() => {
      finished = true;
    });
    await delay(SHORT_DELAY_MS);
    assert.strictEqual(finished, false);
    first.resolve();
    await waiting;
    assert.strictEqual(countPendingTasks(), 0);
  });
});
