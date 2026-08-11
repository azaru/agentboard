import type { AuthInfo } from './auth.js';
import type { ProductResetActor } from '@agentboard/core';

/** HTTP maps the transport-neutral Product Reset application contract to routes. */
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
