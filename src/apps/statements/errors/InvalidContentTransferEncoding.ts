import BaseError from '../../../commons/errors/BaseError';

// eslint-disable-next-line functional/no-class
export default class extends BaseError {
  constructor(public readonly contentTransferEncoding?: string) {
    super();
  }
}
