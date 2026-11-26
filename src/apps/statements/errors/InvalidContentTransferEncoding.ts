import BaseError from '../../../commons/errors/BaseError';

export default class extends BaseError {
  constructor(public readonly contentTransferEncoding?: string) {
    super();
  }
}
