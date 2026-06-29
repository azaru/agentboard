import { appendEvent } from '../events.js';
import { recordWorkflowActionRun } from '../workflowActionRuns.js';
import { ValidationError } from '../errors.js';
import { parseAcceptance } from '../acceptance.js';
import {
  parseTechnicalScope,
  validateTechnicalScopeAcceptanceRefs,
} from '../technicalScope.js';
import { enqueueArtifactPublishJobs } from './publicationOutbox.js';
import type {
  AdapterArtifact,
  CapabilityAdapter,
} from '../adapters.js';
import type {
  Db,
  Run,
  RunVerificationResult,
  Task,
} from '../types.js';
import type { WorkflowAction } from '../config.js';

export interface WorkflowActionContext {
  projectId: string;
  workflowConfig: {
    states?: Record<string, {
      onEnter?: { actions?: WorkflowAction[] };
      onRunFinished?: { actions?: WorkflowAction[] };
    }>;
  };
  onEnterActions: WorkflowAction[];
  onRunFinishedActions: WorkflowAction[];
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function verificationTrust(verification: RunVerificationResult | undefined): 'self_reported' | 'attested' {
  return verification?.trust ?? (verification?.attestation?.verified ? 'attested' : 'self_reported');
}

export async function workflowActionContextForTask(db: Db, task: Task): Promise<WorkflowActionContext> {
  const res = await db.query<{
    project_id: string;
    config: WorkflowActionContext['workflowConfig'];
  }>(
    `SELECT project_id, config
     FROM project_workflow
     WHERE project_id = $1`,
    [task.projectId]
  );
  const row = res.rows[0];
  const state = row?.config?.states?.[task.state];
  return {
    projectId: row?.project_id ?? '',
    workflowConfig: row?.config ?? {},
    onEnterActions: state?.onEnter?.actions ?? [],
    onRunFinishedActions: state?.onRunFinished?.actions ?? [],
  };
}

export function contextPrepareSources(actions: WorkflowAction[]): string[] {
  return [...new Set(actions.flatMap(action =>
    action.type === 'context.prepare' ? action.sources ?? [] : []
  ))];
}

export function decisionCheckAreas(actions: WorkflowAction[]): string[] {
  return [...new Set(actions.flatMap(action =>
    action.type === 'decision.check' ? action.areas ?? [] : []
  ))];
}

export async function recordWorkItemActions(
  db: Db,
  input: {
    projectId: string;
    task: Task;
    run: Run;
    actor: string;
    actions: WorkflowAction[];
  }
): Promise<void> {
  for (const action of input.actions) {
    if (action.type !== 'context.prepare' && action.type !== 'decision.check') continue;
    await recordWorkflowActionRun(db, {
      projectId: input.projectId,
      taskId: input.task.id,
      runId: input.run.id,
      state: input.task.state,
      actionType: action.type,
      status: 'succeeded',
      input: action as unknown as Record<string, unknown>,
      output: action.type === 'context.prepare'
        ? { sources: action.sources ?? [] }
        : { areas: action.areas ?? [] },
    });
    await appendEvent(db, {
      type: 'workflow.action_succeeded',
      projectId: input.task.projectId,
      taskId: input.task.id,
      runId: input.run.id,
      actor: input.actor,
      payload: { actionType: action.type },
    });
  }
}

export async function executeRunFinishedActions(
  db: Db,
  input: {
    projectId: string;
    task: Task;
    run: Run;
    actor: string;
    status: 'succeeded' | 'failed' | 'waiting_on_human';
    verification?: RunVerificationResult;
    artifacts: AdapterArtifact[];
    comments: Array<{ body: string }>;
    actions: WorkflowAction[];
    artifactAdapters: CapabilityAdapter[];
  }
): Promise<{
  publishJobs: Array<{ provider: string; integrationId: string }>;
  handledDocumentationPublish: boolean;
  verifyGateFailed: boolean;
}> {
  const publishJobs: Array<{ provider: string; integrationId: string }> = [];
  let handledDocumentationPublish = false;
  let verifyGateFailed = false;

  for (const action of input.actions) {
    if (action.type === 'artifact.verify') {
      const required = action.required ?? true;
      const verification = input.verification;

      if (verification?.passed === true) {
        await recordWorkflowActionRun(db, {
          projectId: input.projectId,
          taskId: input.task.id,
          runId: input.run.id,
          state: input.task.state,
          actionType: action.type,
          status: 'succeeded',
          input: action as unknown as Record<string, unknown>,
          output: {
            passed: true,
            exitCode: verification.exitCode,
            checks: verification.checks ?? [],
          },
        });
        await appendEvent(db, {
          type: 'workflow.verify_passed',
          projectId: input.task.projectId,
          taskId: input.task.id,
          runId: input.run.id,
          actor: input.actor,
          payload: {
            checks: verification.checks ?? [],
            command: verification.command ?? null,
            exitCode: verification.exitCode,
            reportedBy: input.actor,
            principal: input.actor,
            source: 'daemon',
            trust: verificationTrust(verification),
            attestation: verification.attestation ?? null,
            timedOut: verification.timedOut,
          },
        });
        continue;
      }

      if (required) {
        const reason = verification ? 'verify failed' : 'missing verification';
        await recordWorkflowActionRun(db, {
          projectId: input.projectId,
          taskId: input.task.id,
          runId: input.run.id,
          state: input.task.state,
          actionType: action.type,
          status: 'failed',
          input: action as unknown as Record<string, unknown>,
          output: {
            passed: false,
            reason,
            exitCode: verification?.exitCode ?? null,
            checks: verification?.checks ?? [],
            stdoutTail: verification?.stdoutTail ?? null,
            stderrTail: verification?.stderrTail ?? null,
          },
          error: reason,
        });
        await appendEvent(db, {
          type: 'workflow.verify_failed',
          projectId: input.task.projectId,
          taskId: input.task.id,
          runId: input.run.id,
          actor: input.actor,
          payload: {
            checks: verification?.checks ?? [],
            command: verification?.command ?? null,
            exitCode: verification?.exitCode ?? null,
            reason,
            reportedBy: input.actor,
            principal: input.actor,
            source: 'daemon',
            trust: verificationTrust(verification),
            attestation: verification?.attestation ?? null,
            stderrTail: verification?.stderrTail ?? null,
            stdoutTail: verification?.stdoutTail ?? null,
            timedOut: verification?.timedOut ?? null,
          },
        });
        verifyGateFailed = true;
        continue;
      }

      await recordWorkflowActionRun(db, {
        projectId: input.projectId,
        taskId: input.task.id,
        runId: input.run.id,
        state: input.task.state,
        actionType: action.type,
        status: 'skipped',
        input: action as unknown as Record<string, unknown>,
        output: {
          reason: 'verify not required',
          passed: verification?.passed ?? null,
        },
      });
      continue;
    }

    if (action.type === 'artifact.validate') {
      if (input.status !== 'succeeded') {
        await recordWorkflowActionRun(db, {
          projectId: input.projectId,
          taskId: input.task.id,
          runId: input.run.id,
          state: input.task.state,
          actionType: action.type,
          status: 'skipped',
          input: action as unknown as Record<string, unknown>,
          output: { reason: `run status ${input.status}` },
        });
        continue;
      }
      const artifactsByName = new Map(input.artifacts.map(artifact => [artifact.name, artifact]));
      const missing = action.required.filter(name => {
        const artifact = artifactsByName.get(name);
        return !artifact || artifact.content.trim().length === 0;
      });
      if (missing.length > 0) {
        await recordWorkflowActionRun(db, {
          projectId: input.projectId,
          taskId: input.task.id,
          runId: input.run.id,
          state: input.task.state,
          actionType: action.type,
          status: 'failed',
          input: action as unknown as Record<string, unknown>,
          output: { missing },
          error: `Missing required artifacts: ${missing.join(', ')}`,
        });
        await appendEvent(db, {
          type: 'workflow.action_failed',
          projectId: input.task.projectId,
          taskId: input.task.id,
          runId: input.run.id,
          actor: input.actor,
          payload: { actionType: action.type, missing },
        });
        throw new ValidationError(`Missing required artifacts: ${missing.join(', ')}`, missing);
      }
      const acceptanceIds = new Set<string>();
      for (const name of action.acceptance ?? []) {
        const artifact = artifactsByName.get(name);
        if (!artifact || artifact.content.trim().length === 0) {
          await recordWorkflowActionRun(db, {
            projectId: input.projectId,
            taskId: input.task.id,
            runId: input.run.id,
            state: input.task.state,
            actionType: action.type,
            status: 'failed',
            input: action as unknown as Record<string, unknown>,
            output: { artifact: name, message: 'Missing acceptance artifact', fieldPath: name },
            error: `Missing acceptance artifact: ${name}`,
          });
          await appendEvent(db, {
            type: 'workflow.action_failed',
            projectId: input.task.projectId,
            taskId: input.task.id,
            runId: input.run.id,
            actor: input.actor,
            payload: { actionType: action.type, artifact: name, fieldPath: name },
          });
          throw new ValidationError(`Missing acceptance artifact: ${name}`, [name]);
        }
        try {
          const acceptance = parseAcceptance(artifact.content);
          acceptance.criteria.forEach(criterion => acceptanceIds.add(criterion.id));
        } catch (error: unknown) {
          if (!(error instanceof ValidationError)) throw error;
          const fieldPath = error.errors[0] ?? name;
          const message = `${name}: ${fieldPath}: ${error.message}`;
          await recordWorkflowActionRun(db, {
            projectId: input.projectId,
            taskId: input.task.id,
            runId: input.run.id,
            state: input.task.state,
            actionType: action.type,
            status: 'failed',
            input: action as unknown as Record<string, unknown>,
            output: { artifact: name, message: error.message, fieldPath },
            error: message,
          });
          await appendEvent(db, {
            type: 'workflow.action_failed',
            projectId: input.task.projectId,
            taskId: input.task.id,
            runId: input.run.id,
            actor: input.actor,
            payload: { actionType: action.type, artifact: name, fieldPath },
          });
          throw new ValidationError(message, [fieldPath]);
        }
      }
      const technicalScope = artifactsByName.get('technical-scope.json');
      if (technicalScope && action.required.includes('technical-scope.json')) {
        try {
          const scope = parseTechnicalScope(technicalScope.content);
          if (acceptanceIds.size > 0) {
            validateTechnicalScopeAcceptanceRefs(scope, acceptanceIds);
          }
        } catch (error: unknown) {
          if (!(error instanceof ValidationError)) throw error;
          const fieldPath = error.errors[0] ?? 'technical-scope.json';
          const message = `technical-scope.json: ${fieldPath}: ${error.message}`;
          await recordWorkflowActionRun(db, {
            projectId: input.projectId,
            taskId: input.task.id,
            runId: input.run.id,
            state: input.task.state,
            actionType: action.type,
            status: 'failed',
            input: action as unknown as Record<string, unknown>,
            output: { artifact: 'technical-scope.json', message: error.message, fieldPath },
            error: message,
          });
          await appendEvent(db, {
            type: 'workflow.action_failed',
            projectId: input.task.projectId,
            taskId: input.task.id,
            runId: input.run.id,
            actor: input.actor,
            payload: { actionType: action.type, artifact: 'technical-scope.json', fieldPath },
          });
          throw new ValidationError(message, [fieldPath]);
        }
      }
      await recordWorkflowActionRun(db, {
        projectId: input.projectId,
        taskId: input.task.id,
        runId: input.run.id,
        state: input.task.state,
        actionType: action.type,
        status: 'succeeded',
        input: action as unknown as Record<string, unknown>,
        output: { checked: action.required },
      });
      await appendEvent(db, {
        type: 'workflow.action_succeeded',
        projectId: input.task.projectId,
        taskId: input.task.id,
        runId: input.run.id,
        actor: input.actor,
        payload: { actionType: action.type, checked: action.required },
      });
      continue;
    }

    if (action.type === 'documentation.publish') {
      handledDocumentationPublish = true;
      if (input.status !== 'succeeded') {
        await recordWorkflowActionRun(db, {
          projectId: input.projectId,
          taskId: input.task.id,
          runId: input.run.id,
          state: input.task.state,
          actionType: action.type,
          status: 'skipped',
          input: action as unknown as Record<string, unknown>,
          output: { reason: `run status ${input.status}` },
        });
        continue;
      }
      const names = new Set(action.artifacts ?? []);
      const artifacts = names.size > 0
        ? input.artifacts.filter(artifact => names.has(artifact.name))
        : input.artifacts;
      if (artifacts.length === 0) {
        await recordWorkflowActionRun(db, {
          projectId: input.projectId,
          taskId: input.task.id,
          runId: input.run.id,
          state: input.task.state,
          actionType: action.type,
          status: 'skipped',
          input: action as unknown as Record<string, unknown>,
          output: { reason: 'no matching artifacts' },
        });
        continue;
      }
      for (const adapter of input.artifactAdapters) {
        const artifactCapability = adapter.capabilities.artifacts;
        if (!artifactCapability?.planPublication) continue;
        const jobs = await enqueueArtifactPublishJobs(db, {
          provider: adapter.provider,
          projectId: input.projectId,
          taskKey: input.task.key,
          runId: input.run.id,
          artifacts,
          actor: input.actor,
          plan: planInput => artifactCapability.planPublication!({
            ...planInput,
            runId: input.run.id,
            actor: input.actor,
          }),
        });
        publishJobs.push(...jobs.map(job => ({
          provider: adapter.provider,
          integrationId: job.integrationId,
        })));
      }
      await recordWorkflowActionRun(db, {
        projectId: input.projectId,
        taskId: input.task.id,
        runId: input.run.id,
        state: input.task.state,
        actionType: action.type,
        status: 'succeeded',
        input: action as unknown as Record<string, unknown>,
        output: { publishJobs },
      });
      await appendEvent(db, {
        type: 'workflow.action_succeeded',
        projectId: input.task.projectId,
        taskId: input.task.id,
        runId: input.run.id,
        actor: input.actor,
        payload: { actionType: action.type, jobCount: publishJobs.length },
      });
      continue;
    }

    if (action.type === 'comment.mirror') {
      await recordWorkflowActionRun(db, {
        projectId: input.projectId,
        taskId: input.task.id,
        runId: input.run.id,
        state: input.task.state,
        actionType: action.type,
        status: input.comments.length > 0 ? 'succeeded' : 'skipped',
        input: action as unknown as Record<string, unknown>,
        output: { commentCount: input.comments.length },
      });
      continue;
    }

    if (action.type === 'context.prepare' || action.type === 'decision.check') {
      await recordWorkflowActionRun(db, {
        projectId: input.projectId,
        taskId: input.task.id,
        runId: input.run.id,
        state: input.task.state,
        actionType: action.type,
        status: 'skipped',
        input: action as unknown as Record<string, unknown>,
        output: { reason: 'work-item phase action' },
      });
    } else {
      await recordWorkflowActionRun(db, {
        projectId: input.projectId,
        taskId: input.task.id,
        runId: input.run.id,
        state: input.task.state,
        actionType: String(asRecord(action)['type'] ?? 'unknown'),
        status: 'failed',
        input: asRecord(action),
        error: 'Unknown workflow action',
      });
    }
  }

  return { publishJobs, handledDocumentationPublish, verifyGateFailed };
}
