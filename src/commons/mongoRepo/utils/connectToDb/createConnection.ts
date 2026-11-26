import { MongoClient } from 'mongodb';
import { registerResource } from '../../../shutdown/resources';
import Config from './Config';
import Connection from './Connection';
import retryConnection from './retryConnection';

let connectionCount = 0;

export default async (config: Config, retries = 0): Promise<Connection> => {
  try {
    const client = await MongoClient.connect(config.url);
    const db = client.db(config.dbName);
    connectionCount += 1;
    registerResource(`client MongoDB n°${connectionCount}`, () => client.close());

    config.logger.info(`Created new Mongo connection`);

    return { client, db };
  } catch (error: any) {
    config.logger.error(`Failed Mongo connection: ${error.message}`);

    return retryConnection(config, retries + 1);
  }
};
