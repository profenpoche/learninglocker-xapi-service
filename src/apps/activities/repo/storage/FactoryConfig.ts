export default interface FactoryConfig {
  readonly factoryName: string;
  readonly local: {
    readonly storageDir: string;
  };
}
