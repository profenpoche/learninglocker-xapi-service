import BaseError from '../../../commons/errors/BaseError';

// eslint-disable-next-line functional/no-class
export default class extends BaseError {
  constructor(public readonly statementId: string, public readonly algorithm: string) {
    super();
  }
}
