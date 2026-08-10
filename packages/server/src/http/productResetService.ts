import type { AuthInfo } from './auth.js';
import type { ProductResetActor } from '@agentboard/core';

/**
 * HTTP keeps this module as a compatibility seam for the route layer while
 * the transport-neutral contract lives in core/application.
 */
export {
  ProductResetError as ProductResetHttpError,
  type ProductResetActor,
  type ProductResetApplicationService as ProductResetHttpService,
  type CollaborativeEditSessionListFilter,
  type ProductResetErrorCode,
} from '@agentboard/core';

export function productResetActor(identity: AuthInfo): ProductResetActor {
  return { id: identity.id, name: identity.name, role: identity.role };
}
