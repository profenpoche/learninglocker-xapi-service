import BaseError from '../../../commons/errors/BaseError';
import Statement from '../models/Statement';

export default class extends BaseError {
  constructor(
    public readonly originalStatement: Statement,
    public readonly decodedStatement: unknown,
  ) {
    super();
  }
}
