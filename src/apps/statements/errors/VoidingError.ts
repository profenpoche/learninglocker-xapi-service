import BaseError from '../../../commons/errors/BaseError';

export default class extends BaseError {
  constructor(public readonly voidedStatementIds: string[]) {
    super();
  }
}
