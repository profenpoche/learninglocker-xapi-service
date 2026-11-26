import LocalFactoryConfig from './utils/localStorage/FactoryConfig';

export default interface Config {
  readonly facade?: string;
  readonly local?: LocalFactoryConfig;
}
