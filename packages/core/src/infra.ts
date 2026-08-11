export { createPool, withTransaction } from './db.js';
export { migrate } from './migrate.js';
export { shouldSkipIntegrationTests } from './integrationTestGuard.js';

export type { Db } from './types.js';
export {
  getProjectIntegrationCredentials,
  listEnabledProjectIntegrationsByProvider,
} from './projects.js';

export { createPostgresCollaborativeEditUnitOfWork } from './product-reset/infra/pg/collaborativeEditUnitOfWork.js';
export { createPostgresProductResetPersistence } from './product-reset/infra/pg/productResetPersistence.js';
export {
  claimOutboxJobs,
  getOutboxJob,
  markOutboxJobFailed,
  markOutboxJobSucceeded,
} from './product-reset/infra/pg/outboxJobs.js';
export type {
  ClaimOutboxJobsInput,
  OutboxJob,
} from './product-reset/infra/pg/outboxJobs.js';
