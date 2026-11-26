import Redis from 'ioredis';
import { defaultTo, once } from 'lodash';
import { registerResource } from '../../../../commons/shutdown/resources';
import config from '../../../../config';
import logger from '../../../../logger';

export default once((): (() => Promise<Redis>) => {
  return once(async () => {
    logger.info('Creating redis connection');
    // ioredis 6 utilise RESP3 par défaut : protocol 2 garde le protocole de ioredis 4.
    const client = new Redis(defaultTo(config.redis.url, 'redis://127.0.0.1:6379/0'), {
      protocol: 2,
    });
    registerResource('client Redis', () => client.quit());
    return client;
  });
});
