import setupService from '../../../../../commons/tests/utils/setupService';
import { Agent } from 'supertest';
import Service from '../../../serviceFactory/Service';
import service from '../../../utils/testService';
import supertest from './supertest';

const setup = setupService(service);

export interface Result {
  readonly service: Service;
  readonly supertest: Agent;
}

export default (): Result => {
  setup();
  return { service, supertest };
};
