import { Router } from 'express';
import mixinCors from '../../../commons/expressPresenter/mixins/cors';
import mixinSecurityHeaders from '../../../commons/expressPresenter/mixins/securityHeaders';
import Config from './Config';
import deleteProfile from './deleteProfile';
import getProfiles from './getProfiles';
import postProfile from './postProfile';
import putProfile from './putProfile';

export default (config: Config): Router => {
  const router = Router();

  router.use(mixinCors());
  router.use(mixinSecurityHeaders());

  router.delete('', deleteProfile(config));
  router.get('', getProfiles(config));
  router.put('', putProfile(config));
  router.post('', postProfile(config));

  return router;
};
