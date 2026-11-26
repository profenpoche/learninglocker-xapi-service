import Facade from './Facade';
import FactoryConfig from './FactoryConfig';
import localFactory from './utils/localStorage/factory';

export default (config: FactoryConfig): Facade => {
  switch (config.facade) {
    case 'local':
    default:
      return localFactory(config.local);
  }
};
