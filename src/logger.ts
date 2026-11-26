import commonWinston, { Logger } from './commons/winston';
import config from './config';

const logger: Logger = commonWinston({
  console: {
    level: config.winston.console.level,
  },
});

export default logger;
