import commonWinston from './commons/winston';
import { LoggerInstance } from 'winston';
import config from './config';

const logger: LoggerInstance = commonWinston({
  console: {
    level: config.winston.console.level,
  },
});

export default logger;
