import type { ApplicationEffects } from './applicationEffects.js';

export interface OutboxScheduler {
  stop: () => void;
  runOnce: () => Promise<void>;
}

export function startOutboxScheduler(
  effects: Pick<ApplicationEffects,
    | 'processDueProductResetOutboxJobs'
    | 'processDueCommentMirrorJobs'
    | 'processDuePublishJobs'
    | 'processDueClarificationSlaBreaches'
    | 'processDuePrOpenJobs'
    | 'processDueSemanticMemoryJobs'
    | 'processDueWorkItemTransitionJobs'
  >,
  input: {
    intervalMs?: number;
    runImmediately?: boolean;
    onError?: (err: unknown) => void;
  } = {}
): OutboxScheduler {
  const intervalMs = input.intervalMs ?? 30_000;
  const onError = input.onError ?? ((err) => console.error('outbox scheduler failed', err));
  let running = false;

  const runOnce = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      await effects.processDueProductResetOutboxJobs();
      await effects.processDuePublishJobs();
      await effects.processDueSemanticMemoryJobs();
      await effects.processDueClarificationSlaBreaches();
      await effects.processDueCommentMirrorJobs();
      await effects.processDuePrOpenJobs();
      await effects.processDueWorkItemTransitionJobs();
    } catch (err) {
      onError(err);
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => {
    void runOnce();
  }, intervalMs);
  timer.unref?.();
  if (input.runImmediately !== false) void runOnce();

  return {
    runOnce,
    stop: () => clearInterval(timer),
  };
}
