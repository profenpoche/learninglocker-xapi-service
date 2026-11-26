import { format as formatMessage, inspect } from 'util';
import moment from 'moment';
import winston from 'winston';
import Config from './Config';

// Journalisation console avec winston 3, en reproduisant à l'identique la sortie de la
// configuration winston 2 d'origine (transport Console avec colorize, prettyPrint, timestamp
// et stderrLevels ['error']) :
//   AAAA-MM-JJ HH:mm:ss:SSS - <niveau coloré>: <message>[ \n<méta inspectée en couleur>]
// Les niveaux sont ceux de npm dans winston 2 (sans « http »).

type LogMethod = (...args: any[]) => void;

export interface Logger {
  readonly error: LogMethod;
  readonly warn: LogMethod;
  readonly info: LogMethod;
  readonly verbose: LogMethod;
  readonly debug: LogMethod;
  readonly silly: LogMethod;
}

const levels = { error: 0, warn: 1, info: 2, verbose: 3, debug: 4, silly: 5 };
type Level = keyof typeof levels;

// Codes ANSI de la bibliothèque colors de winston 2, qui colorait toujours (même hors TTY).
const levelColors: { readonly [level in Level]: string } = {
  error: '\u001b[31m',
  warn: '\u001b[33m',
  info: '\u001b[32m',
  verbose: '\u001b[36m',
  debug: '\u001b[34m',
  silly: '\u001b[35m',
};
const RESET_FOREGROUND = '\u001b[39m';

const META = Symbol('meta');

const getTime = () => {
  return moment().format('YYYY-MM-DD HH:mm:ss:SSS');
};

const colorize = (level: string): string => {
  const color = levelColors[level as Level];
  return color === undefined ? level : `${color}${level}${RESET_FOREGROUND}`;
};

// Copie de cycle.decycle (paquet cycle 1.0.3, utilisé par winston 2 pour cloner la méta).
const decycle = (object: any): any => {
  const objects: any[] = [];
  const paths: string[] = [];
  const derez = (value: any, path: string): any => {
    if (
      typeof value === 'object' &&
      value !== null &&
      !(value instanceof Boolean) &&
      !(value instanceof Date) &&
      !(value instanceof Number) &&
      !(value instanceof RegExp) &&
      !(value instanceof String)
    ) {
      for (let i = 0; i < objects.length; i += 1) {
        if (objects[i] === value) {
          return { $ref: paths[i] };
        }
      }
      objects.push(value);
      paths.push(path);
      if (Object.prototype.toString.apply(value) === '[object Array]') {
        const nu: any[] = [];
        for (let i = 0; i < value.length; i += 1) {
          nu[i] = derez(value[i], `${path}[${i}]`);
        }
        return nu;
      }
      const nu: any = {};
      for (const name in value) {
        if (Object.prototype.hasOwnProperty.call(value, name)) {
          nu[name] = derez(value[name], `${path}[${JSON.stringify(name)}]`);
        }
      }
      return nu;
    }
    return value;
  };
  return derez(object, '$');
};

// Copie de common.clone de winston 2 (et de sa fonction interne clone).
const cloneMeta = (obj: any): any => {
  if (obj instanceof Error) {
    const copy: any = { message: obj.message };
    Object.getOwnPropertyNames(obj).forEach((key) => {
      copy[key] = (obj as any)[key];
    });
    return decycle(copy);
  } else if (!(obj instanceof Object)) {
    return obj;
  } else if (obj instanceof Date) {
    return new Date(obj.getTime());
  }
  // eslint-disable-next-line no-use-before-define
  return shallowClone(decycle(obj));
};

const shallowClone = (obj: any): any => {
  const copy: any = Array.isArray(obj) ? [] : {};
  for (const i in obj) {
    if (Object.prototype.hasOwnProperty.call(obj, i)) {
      if (Array.isArray(obj[i])) {
        copy[i] = obj[i].slice(0);
      } else if (obj[i] instanceof Buffer) {
        copy[i] = obj[i].slice(0);
      } else if (typeof obj[i] !== 'function') {
        copy[i] = obj[i] instanceof Object ? cloneMeta(obj[i]) : obj[i];
      } else {
        copy[i] = obj[i];
      }
    }
  }
  return copy;
};

// Mise en forme de common.log de winston 2 (cas prettyPrint et colorize).
const render = (level: string, message: any, meta: any): string => {
  const head = `${getTime()} - ${colorize(level)}: ${message}`;
  if (meta === null || meta === undefined) {
    return head;
  }
  if (typeof meta !== 'object') {
    return `${head} ${meta}`;
  }
  if (Object.keys(meta).length > 0) {
    return `${head} \n${inspect(meta, false, null, true)}`;
  }
  return head;
};

// Exceptions non capturées : même message et même méta que winston 2
// (date, process, os, trace, stack découpée en lignes).
const renderException = (info: any): string => {
  const err = info.error;
  const message = `uncaughtException: ${(err && err.message) || err}`;
  const meta = {
    date: info.date,
    process: info.process,
    os: info.os,
    trace: info.trace,
    stack: err && err.stack && err.stack.split('\n'),
  };
  return render(info.level, message, cloneMeta(meta));
};

const lineFormat = winston.format.printf((info: any) => {
  if (info.exception === true) {
    return renderException(info);
  }
  return render(info.level, info.message, info[META]);
});

// Séparation du message et de la méta comme Logger.prototype.log de winston 2.
const formatRegExp = /%[sdj%]/g;
const toInfo = (level: Level, args: any[]) => {
  const rest = [...args];
  while (rest[rest.length - 1] === null) {
    rest.pop();
  }
  if (typeof rest[rest.length - 1] === 'function') {
    rest.pop();
  }
  const first = rest[0];
  const hasFormat = Boolean(first && first.match && first.match(formatRegExp) !== null);
  const tokens: string[] = hasFormat ? first.match(formatRegExp) : [];
  const ptokens = tokens.filter((t) => t === '%%');
  let meta: any = {};
  if (rest.length - 1 - (tokens.length - ptokens.length) > 0 || rest.length === 1) {
    const candidate = rest[rest.length - 1] || rest;
    const metaType = Object.prototype.toString.call(candidate);
    const validMeta =
      metaType === '[object Object]' ||
      metaType === '[object Error]' ||
      metaType === '[object Array]';
    meta = validMeta ? rest.pop() : {};
  }
  return {
    level,
    message: formatMessage(...rest),
    [META]: meta !== null && meta !== undefined ? cloneMeta(meta) : meta,
  };
};

export default (config: Config): Logger => {
  const logger = winston.createLogger({
    exitOnError: false,
    levels,
    level: 'info',
    format: lineFormat,
    transports: [
      new winston.transports.Console({
        handleExceptions: true,
        level: config.console.level,
        stderrLevels: ['error'],
      }),
    ],
  });
  const method = (level: Level): LogMethod => {
    return (...args: any[]) => {
      logger.log(toInfo(level, args));
    };
  };
  return {
    error: method('error'),
    warn: method('warn'),
    info: method('info'),
    verbose: method('verbose'),
    debug: method('debug'),
    silly: method('silly'),
  };
};
