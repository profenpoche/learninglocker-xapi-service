import fakeTracker from './commons/tracker/fake';
import Tracker from './commons/tracker/Tracker';

/* istanbul ignore next */
const trackerFactory = async (): Promise<Tracker> => {
  return fakeTracker;
};

export default trackerFactory();
