import { dropTestDatabase } from '../../../commons/mongoRepo/utils/testDatabase';
import ModelsRepo from '../repoFactory/ModelsRepo';
import Config from './Config';
import deleteProfile from './deleteProfile';
import getProfile from './getProfile';
import getProfiles from './getProfiles';
import hasProfile from './hasProfile';
import overwriteProfile from './overwriteProfile';
import patchProfile from './patchProfile';

export default (config: Config): ModelsRepo => {
  return {
    clearRepo: async () => {
      await dropTestDatabase(await config.db());
    },
    deleteProfile: deleteProfile(config),
    getProfile: getProfile(config),
    getProfiles: getProfiles(config),
    hasProfile: hasProfile(config),
    migrate: async () => Promise.resolve(),
    overwriteProfile: overwriteProfile(config),
    patchProfile: patchProfile(config),
    rollback: async () => Promise.resolve(),
  };
};
