import checkScopes from '../../../../commons/service/utils/checkScopes';
import { STATE_READ_SCOPES } from '../../utils/scopes';

export default (scopes: string[]) => {
  checkScopes(STATE_READ_SCOPES, scopes);
};
