import BaseError from '../../../commons/errors/BaseError';

export default class extends BaseError {
  /* istanbul ignore next - Couldn't test without an unacceptable test duration. */
  constructor(public readonly timeoutMs: number) {
    super();
  }
}
