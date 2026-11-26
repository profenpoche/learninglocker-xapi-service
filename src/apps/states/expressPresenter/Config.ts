import CommonExpressConfig from '../../../commons/expressPresenter/Config';
import Tracker from '../../../commons/tracker/Tracker';
import Service from '../serviceFactory/Service';
import Translator from '../translatorFactory/Translator';

interface Config extends CommonExpressConfig {
  readonly service: Service;
  readonly translator: Translator;
  readonly tracker: Promise<Tracker>;
}

export default Config;
