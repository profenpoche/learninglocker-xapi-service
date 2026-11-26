import { Logger } from '../winston';

// Connexions à fermer à l'arrêt (clients MongoDB et Redis), enregistrées à leur création.
interface Resource {
  readonly name: string;
  readonly close: () => Promise<unknown>;
}

const resources: Resource[] = [];
const DEFAULT_CLOSE_TIMEOUT_MS = 5000;

export const registerResource = (name: string, close: () => Promise<unknown>): void => {
  resources.push({ name, close });
};

export const countResources = (): number => resources.length;

const withTimeout = async (promise: Promise<unknown>, timeoutMs: number): Promise<void> => {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`délai de ${timeoutMs} ms dépassé`)), timeoutMs);
  });
  try {
    await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
};

// Ferme chaque ressource une seule fois ; une erreur est journalisée sans bloquer les autres.
export const closeResources = async (
  logger: Logger,
  timeoutMs = DEFAULT_CLOSE_TIMEOUT_MS,
): Promise<boolean> => {
  const toClose = resources.splice(0, resources.length);
  const results = await Promise.all(
    toClose.map(async ({ name, close }) => {
      try {
        await withTimeout(close(), timeoutMs);
        logger.info(`Arrêt : ${name} fermé`);
        return true;
      } catch (err: any) {
        logger.error(`Arrêt : échec de la fermeture de ${name} (${err.message})`);
        return false;
      }
    }),
  );
  return results.every((ok) => ok);
};
