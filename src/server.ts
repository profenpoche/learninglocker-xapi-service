import * as sourceMapSupport from 'source-map-support';
sourceMapSupport.install();

import tracker from './tracker';
import express from 'express';
import mixinSecurityHeaders from './commons/expressPresenter/mixins/securityHeaders';
import handleListen from './commons/expressPresenter/utils/handleListen';
import healthCheck from './commons/expressPresenter/utils/healthCheck';
import gracefulShutdown from './commons/shutdown/gracefulShutdown';
import app from './apps/app';
import config from './config';
import logger from './logger';
import connectToMongoDb from './utils/connectToMongoDb';
import connectToRedis from './utils/connectToRedis';

const HEALTH_CHECK_TIMEOUT_MS = 2000;

const expressApp = express();

// Route de santé, hors préfixe xAPI et sans authentification.
expressApp.get(
  '/health',
  mixinSecurityHeaders(),
  healthCheck({
    timeoutMs: HEALTH_CHECK_TIMEOUT_MS,
    checks: {
      mongo: async () => (await connectToMongoDb()).command({ ping: 1 }),
      redis: async () => (await connectToRedis()()).ping(),
    },
  }),
);

expressApp.use(
  app({
    logger,
    presenter: {
      express: config.express,
    },
    repo: {
      local: config.localStorageRepo,
      mongo: {
        db: connectToMongoDb,
        maxTimeMs: config.defaultTimeout,
      },
      redis: {
        client: connectToRedis(),
        prefix: config.redis.prefix,
        isQueuePriorityEnabled: config.isQueuePriorityEnabled,
      },
      repoFactory: config.repoFactory,
      storageSubFolders: config.storageSubFolders,
    },
    service: {
      statements: config.statementsService,
    },
    tracker,
  }),
);

const server = expressApp.listen(config.express.port, () => {
  const port80 = 80;
  if (config.express.port === port80) {
    logger.warn('Express port set to 80; this will not work on non-root Node processes');
  }
  logger.info(`Listening on port ${config.express.port}`);
  handleListen(logger, gracefulShutdown({ server, logger, timeoutMs: config.shutdownTimeoutMs }));
});
