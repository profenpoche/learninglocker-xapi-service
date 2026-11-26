import assert from 'assert';

// eslint-disable-next-line @typescript-eslint/no-unsafe-function-type -- tout constructeur d'erreur.
export default (expectedConstructor: Function, promise: Promise<any>): Promise<void> => {
  return promise.then(() => {
    assert(false, 'Expected an error to be thrown');
  }, (err) => {
    const actualConstructor = err.constructor;
    if (actualConstructor === expectedConstructor) {
      return;
    }
    const x = new Error('Expected a different error constructor');
    x.stack = err.stack;
    throw x;
  });
};
