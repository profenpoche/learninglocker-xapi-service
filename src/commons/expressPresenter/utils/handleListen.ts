import { Logger } from '../../winston';

// onSignal (facultatif) prend en charge SIGINT et SIGTERM (arrêt propre). Sans lui, le
// comportement d'origine est conservé : journalisation puis process.exit() immédiat.
export default (logger: Logger, onSignal?: (signal: string) => void) => {
  const handleExit = (event: string) => {
    return (error?: any) => {
      if (error !== undefined) {
        logger.error(error.stack);
      }
      logger.info(event);
      process.exit();
    };
  };
  const handleSignal = (signal: string) => {
    return onSignal === undefined ? handleExit(signal) : () => onSignal(signal);
  };

  if (process.send !== undefined) {
    logger.info('Process ready');
    process.send('ready');
  }

  process.on('exit', handleExit('exit'));
  process.on('SIGINT', handleSignal('SIGINT'));
  process.on('SIGTERM', handleSignal('SIGTERM'));
  process.on('uncaughtException', handleExit('uncaughtException'));
};
