import { RequestHandler } from 'express';
import { StatusCodes } from 'http-status-codes';

// Route de santé (GET /health) : vérifie MongoDB et Redis, chacun avec un délai court.
// Réponse 200 {"status":"ok"} ou 503 {"status":"error","mongo":"…","redis":"…"} avec, pour
// chaque dépendance, "ok", "error" ou "timeout" (aucun message d'erreur ni adresse exposés).
export type CheckResult = 'ok' | 'error' | 'timeout';

export interface Options {
  readonly timeoutMs: number;
  readonly checks: {
    readonly mongo: () => Promise<unknown>;
    readonly redis: () => Promise<unknown>;
  };
}

export const runCheck = async (
  check: () => Promise<unknown>,
  timeoutMs: number,
): Promise<CheckResult> => {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<CheckResult>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), timeoutMs);
  });
  const result = (async (): Promise<CheckResult> => {
    try {
      await check();
      return 'ok';
    } catch {
      return 'error';
    }
  })();
  try {
    return await Promise.race([result, timeout]);
  } finally {
    clearTimeout(timer);
  }
};

export default ({ timeoutMs, checks }: Options): RequestHandler => {
  return async (_req, res) => {
    const [mongo, redis] = await Promise.all([
      runCheck(checks.mongo, timeoutMs),
      runCheck(checks.redis, timeoutMs),
    ]);
    res.setHeader('Cache-Control', 'no-store');
    if (mongo === 'ok' && redis === 'ok') {
      res.status(StatusCodes.OK).json({ status: 'ok' });
      return;
    }
    res.status(StatusCodes.SERVICE_UNAVAILABLE).json({ status: 'error', mongo, redis });
  };
};
