import NoModel from '../../../../../../commons/errors/NoModel';
import assertError from '../../../../../../commons/tests/utils/assertError';
import getTestState from '../../../../utils/getTestState';

export default async () => {
  const promise = getTestState();
  await assertError(NoModel, promise);
};
