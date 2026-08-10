import { describe, expect, it, vi } from 'vitest';
import { startOutboxScheduler } from './outboxScheduler.js';

describe('outbox scheduler', () => {
  it('processes product-reset effects before publish and external effects', async () => {
    const calls: string[] = [];
    const scheduler = startOutboxScheduler({
      processDueProductResetOutboxJobs: vi.fn(async () => {
        calls.push('product-reset');
      }),
      processDuePublishJobs: vi.fn(async () => {
        calls.push('publish');
      }),
      processDueSemanticMemoryJobs: vi.fn(async () => {
        calls.push('semantic-memory');
      }),
      processDueClarificationSlaBreaches: vi.fn(async () => {
        calls.push('clarification-sla');
      }),
      processDueCommentMirrorJobs: vi.fn(async () => {
        calls.push('comments');
      }),
      processDuePrOpenJobs: vi.fn(async () => {
        calls.push('pr-open');
      }),
      processDueWorkItemTransitionJobs: vi.fn(async () => {
        calls.push('work-item-transition');
      }),
    }, {
      intervalMs: 60_000,
      runImmediately: false,
    });

    await scheduler.runOnce();
    scheduler.stop();

    expect(calls).toEqual(['product-reset', 'publish', 'semantic-memory', 'clarification-sla', 'comments', 'pr-open', 'work-item-transition']);
  });

  it('does not overlap runs', async () => {
    let release!: () => void;
    let markPublishStarted!: () => void;
    const publishStarted = new Promise<void>((resolve) => {
      markPublishStarted = resolve;
    });
    const publishCanFinish = new Promise<void>((resolve) => {
      release = resolve;
    });
    const processDuePublishJobs = vi.fn(async () => {
      markPublishStarted();
      await publishCanFinish;
    });
    const scheduler = startOutboxScheduler({
      processDueProductResetOutboxJobs: vi.fn(async () => {}),
      processDuePublishJobs,
      processDueSemanticMemoryJobs: vi.fn(async () => {}),
      processDueClarificationSlaBreaches: vi.fn(async () => {}),
      processDueCommentMirrorJobs: vi.fn(async () => {}),
      processDuePrOpenJobs: vi.fn(async () => {}),
      processDueWorkItemTransitionJobs: vi.fn(async () => {}),
    }, {
      intervalMs: 60_000,
      runImmediately: false,
    });

    const firstRun = scheduler.runOnce();
    await publishStarted;
    await scheduler.runOnce();
    release();
    await firstRun;
    scheduler.stop();

    expect(processDuePublishJobs).toHaveBeenCalledTimes(1);
  });
});
