// Déclarations minimales pour des modules sans types compatibles (utilisés par src/commons).
// Provisoire : helmet 3 sera remplacé lors de la mise à jour des dépendances.
declare module 'helmet' {
  import { RequestHandler } from 'express';
  const helmet: (options?: object) => RequestHandler;
  export default helmet;
}
