import CommonRepo from '../../../../commons/repoFactory/Repo';
import EmitNewStatementsSignature from './emitNewStatements/Signature';

export default interface Facade extends CommonRepo {
  readonly emitNewStatements: EmitNewStatementsSignature;
}
