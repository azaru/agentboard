/** A small result type used by the product-reset domain.
 *
 * Domain policy returns data instead of throwing a broad transition exception.  Adapter
 * and persistence failures are still allowed to reject at the application boundary; this
 * type is reserved for decisions the domain can explain to a caller.
 */
export type DomainResult<T, E> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

export function success<T>(value: T): DomainResult<T, never> {
  return { ok: true, value };
}

export function failure<E>(error: E): DomainResult<never, E> {
  return { ok: false, error };
}
