import { Router } from 'express';
import mixinCors from '../../../commons/expressPresenter/mixins/cors';
import mixinSecurityHeaders from '../../../commons/expressPresenter/mixins/securityHeaders';
import Config from './Config';
import deleteState from './deleteState';
import getStates from './getStates';
import postState from './postState';
import putState from './putState';

export default (config: Config): Router => {
  const router = Router();

  router.use(mixinCors());
  router.use(mixinSecurityHeaders());

  router.delete('', deleteState(config));
  router.get('', getStates(config));
  router.put('', putState(config));
  router.post('', postState(config));

  return router;
};
