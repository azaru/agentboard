import { failure, type DomainResult } from '../domain/result.js';
import type { CollaborativeEditDomainError } from '../domain/errors.js';
import type {
  CollaborativeEditTransaction,
  CollaborativeEditUnitOfWork,
} from './ports.js';

/**
 * A policy callback may discover a domain failure after it has already claimed a job,
 * appended a turn, or enqueued an outbox row. Returning a failure value from a normal
 * Postgres transaction callback would still commit. This abort marker makes every
 * domain failure throw through the unit-of-work boundary, forcing rollback, while
 * preserving a discriminated result for callers.
 */
class DomainTransactionAbort extends Error {
  constructor(readonly error: CollaborativeEditDomainError) {
    super(error.message);
    this.name = 'DomainTransactionAbort';
  }
}

export async function runDomainTransaction<T>(
  unitOfWork: CollaborativeEditUnitOfWork,
  work: (transaction: CollaborativeEditTransaction) => Promise<DomainResult<T, CollaborativeEditDomainError>>,
): Promise<DomainResult<T, CollaborativeEditDomainError>> {
  try {
    return await unitOfWork.run(async transaction => {
      const result = await work(transaction);
      if (!result.ok) throw new DomainTransactionAbort(result.error);
      return result;
    });
  } catch (error) {
    if (error instanceof DomainTransactionAbort) return failure(error.error);
    throw error;
  }
}
