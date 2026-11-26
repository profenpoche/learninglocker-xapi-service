import BaseError from '../../../commons/errors/BaseError';

export default class extends BaseError {
  constructor(public readonly statementId: string, public readonly algorithm: string) {
    super();
  }
}
