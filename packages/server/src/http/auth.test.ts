import { describe, expect, it } from 'vitest';
import { createAuthHelpers } from './auth.js';

describe('createAuthHelpers', () => {
  it('fails closed when a route permission is not registered', () => {
    const { auth } = createAuthHelpers({} as never);

    expect(() => auth('unknown:permission' as never)).toThrow(/Unknown route permission/);
  });
});
