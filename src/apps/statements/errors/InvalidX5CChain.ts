import BaseError from '../../../commons/errors/BaseError';

export default class extends BaseError {
  constructor(public readonly statementId: string) {
    super();
  }
}
