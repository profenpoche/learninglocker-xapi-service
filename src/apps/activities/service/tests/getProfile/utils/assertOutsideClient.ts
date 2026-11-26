import NoModel from '../../../../../../commons/errors/NoModel';
import assertError from '../../../../../../commons/tests/utils/assertError';
import getTestProfile from '../../../../utils/getTestProfile';

export default async () => {
  const promise = getTestProfile();
  await assertError(NoModel, promise);
};
