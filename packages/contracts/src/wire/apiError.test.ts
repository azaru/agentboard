import { describe, expect, it } from 'vitest';
import { ApiErrorSchema } from './apiError.js';

describe('ApiErrorSchema', () => {
  it('parses the public API error JSON shape', () => {
    expect(ApiErrorSchema.parse({
      code: 'not_found',
      message: 'Task not found.',
    })).toEqual({
      code: 'not_found',
      message: 'Task not found.',
    });
  });

  it('rejects unknown fields', () => {
    const parsed = ApiErrorSchema.safeParse({
      code: 'not_found',
      message: 'Task not found.',
      status: 404,
    });

    expect(parsed.success).toBe(false);
  });
});
