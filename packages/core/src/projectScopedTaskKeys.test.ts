import { describe, expect, it } from 'vitest';
import { ValidationError } from './errors.js';
import { listEvents } from './events.js';
import { listRuns } from './runs.js';
import type { Db } from './types.js';

const unusedDb = {} as Db;

describe('project-scoped task keys', () => {
  it('rejects run filters by task key without project scope', async () => {
    await expect(listRuns(unusedDb, { taskKey: '1' })).rejects.toBeInstanceOf(ValidationError);
  });

  it('rejects event filters by task key without project scope', async () => {
    await expect(listEvents(unusedDb, { taskKey: '1' })).rejects.toBeInstanceOf(ValidationError);
  });
});
