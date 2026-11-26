/* eslint-disable functional/no-class */
import BaseError from '../../../commons/errors/BaseError';

/* istanbul ignore next */
export default class extends BaseError {
  constructor(public readonly statementId: string) {
    super();
  }
}
