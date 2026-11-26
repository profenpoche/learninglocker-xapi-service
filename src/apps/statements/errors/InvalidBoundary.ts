import BaseError from '../../../commons/errors/BaseError';

export default class extends BaseError {
  constructor(public readonly contentType: string) {
    super();
  }
}
