import Tracker from '../../commons/tracker/Tracker';
import { Db } from 'mongodb';
import { Logger } from '../../commons/winston';

export default interface AppConfig {
  readonly logger: Logger;
  readonly tracker: Promise<Tracker>;
  readonly presenter: {
    readonly express: {
      readonly bodyParserLimit: string;
      readonly morganDirectory: string;
    };
  };
  readonly repo: {
    readonly storageSubFolder: string;
    readonly factory: {
      readonly authRepoName: string;
      readonly modelsRepoName: string;
      readonly storageRepoName: string;
    };
    readonly local: {
      readonly storageDir: string;
    };
    readonly mongo: {
      readonly db: () => Promise<Db>;
    };
  };
}
