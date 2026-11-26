import { Server } from 'http';
import { Logger } from '../winston';
import * as pendingTasks from './pendingTasks';
import * as resources from './resources';

export interface Options {
  readonly server: Pick<Server, 'close'>;
  readonly logger: Logger;
  readonly timeoutMs: number;
  readonly exit?: (code: number) => void;
  // Injectables pour les tests.
  readonly countPendingTasks?: () => number;
  readonly waitForPendingTasks?: () => Promise<void>;
  readonly closeResources?: (logger: Logger) => Promise<boolean>;
}

// Arrêt propre sur SIGTERM/SIGINT :
// 1. plus de nouvelles connexions (server.close), attente des requêtes HTTP en cours ;
// 2. attente des tâches de fond suivies (mises à jour après réponse, notification Redis) ;
// 3. fermeture des clients MongoDB et Redis ;
// 4. sortie en code 0, ou 1 si le délai timeoutMs est dépassé ou si une étape échoue.
// Un second signal pendant l'arrêt force la sortie (code 1).
export default ({
  server,
  logger,
  timeoutMs,
  exit = (code) => process.exit(code),
  countPendingTasks = pendingTasks.countPendingTasks,
  waitForPendingTasks = pendingTasks.waitForPendingTasks,
  closeResources = resources.closeResources,
}: Options) => {
  let isShuttingDown = false;

  return (signal: string): Promise<void> => {
    if (isShuttingDown) {
      logger.warn(`${signal} reçu pendant l'arrêt propre : sortie immédiate`);
      exit(1);
      return Promise.resolve();
    }
    isShuttingDown = true;
    logger.info(signal);
    logger.info(`Arrêt propre : délai maximal ${timeoutMs} ms`);

    const timer = setTimeout(() => {
      logger.error(
        `Arrêt propre : délai de ${timeoutMs} ms dépassé (${countPendingTasks()} tâche(s) de fond non terminée(s)), sortie forcée`,
      );
      exit(1);
    }, timeoutMs);

    const shutdown = async () => {
      logger.info('Arrêt propre : fermeture du serveur HTTP, attente des requêtes en cours');
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      logger.info('Arrêt propre : requêtes HTTP terminées');

      logger.info(`Arrêt propre : attente de ${countPendingTasks()} tâche(s) de fond`);
      await waitForPendingTasks();
      logger.info('Arrêt propre : tâches de fond terminées');

      logger.info('Arrêt propre : fermeture des connexions MongoDB et Redis');
      const allClosed = await closeResources(logger);
      clearTimeout(timer);
      logger.info(`Arrêt propre terminé${allClosed ? '' : ' avec des erreurs de fermeture'}`);
      exit(allClosed ? 0 : 1);
    };

    return shutdown().catch((err: any) => {
      clearTimeout(timer);
      logger.error(`Arrêt propre : erreur inattendue (${err.message})`);
      exit(1);
    });
  };
};
