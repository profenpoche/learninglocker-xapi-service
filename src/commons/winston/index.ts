import moment from 'moment';
import winston from 'winston';
import Config from './Config';

const getTime = () => {
  return moment().format('YYYY-MM-DD HH:mm:ss:SSS');
};

const createConsoleTransport = (config: Config): winston.TransportInstance => {
  return new winston.transports.Console({
    colorize: true,
    handleExceptions: true,
    humanReadableUnhandledException: true,
    level: config.console.level,
    prettyPrint: true,
    stderrLevels: ['error'],
    timestamp: getTime,
  });
};

export default (config: Config) => {
  winston.cli();
  return new winston.Logger({
    exitOnError: false,
    transports: [createConsoleTransport(config)],
  });
};
