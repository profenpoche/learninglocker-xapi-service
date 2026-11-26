// Déclarations minimales pour des modules sans types compatibles (utilisés par src/commons).
// Provisoire : helmet 3 et winston-aws-cloudwatch seront remplacés lors de la mise à jour des dépendances.
declare module 'winston-aws-cloudwatch';
declare module 'helmet' {
  import { RequestHandler } from 'express';
  const helmet: (options?: object) => RequestHandler;
  export default helmet;
}
