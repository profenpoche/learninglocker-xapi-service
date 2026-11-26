import { Router } from 'express';
import mixinCors from '../../../commons/expressPresenter/mixins/cors';
import mixinSecurityHeaders from '../../../commons/expressPresenter/mixins/securityHeaders';
import Config from './Config';
import deleteProfile from './deleteProfile';
import getFullAgent from './getFullAgent';
import getProfiles from './getProfiles';
import postProfile from './postProfile';
import putProfile from './putProfile';

export default (config: Config): Router => {
  const router = Router();

  router.use(mixinCors());
  router.use(mixinSecurityHeaders());

  router.delete('/profile', deleteProfile(config));
  router.get('/profile', getProfiles(config));
  router.put('/profile', putProfile(config));
  router.post('/profile', postProfile(config));
  router.get('', getFullAgent(config));

  return router;
};
