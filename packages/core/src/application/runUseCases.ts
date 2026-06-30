import type pg from 'pg';
import { addComment, listComments } from '../comments.js';
import { attachContext, getContext } from '../context.js';
import { withTransaction } from '../db.js';
import { appendEvent } from '../events.js';
import { NotFoundError } from '../errors.js';
import { createPendingRun, finishRun, getRun, listRuns, startRun } from '../runs.js';
import {
  createRunContextEvidenceSnapshot,
  getRunContextEvidenceSnapshot,
  recordRunDeliveredContext,
} from '../runContextEvidenceSnapshots.js';
import {
  loadStableContextSourceState,
  stableContextHash,
} from '../runContextStableHash.js';
import { getProjectTask, moveProjectTask } from '../tasks.js';
import { enqueueCommentMirrorJobsForComment } from './commentMirroring.js';
import { enqueueArtifactPublishJobs } from './publicationOutbox.js';
import { enqueuePrOpenJobs } from './pullRequestOutbox.js';
import type {
  AdapterArtifact,
  CapabilityAdapter,
  RunHead,
} from '../adapters.js';
import type {
  Comment,
  CommentMirrorJob,
  ContextDoc,
  ContextEvidence,
  Db,
  Run,
  RunContextEvidenceSnapshot,
  RunVerificationResult,
  RunStatus,
  Task,
} from '../types.js';
import {
  contextSourcesForWorkflow,
  documentationFromEvidence,
  gatherContextEvidence,
} from './contextOrchestrator.js';
import { selectContextEvidence } from '../contextScoring.js';
import {
  contextPrepareSources,
  decisionCheckAreas,
  executeRunFinishedActions,
  recordWorkItemActions,
  workflowActionContextForTask,
} from './workflowActionEngine.js';
import { decideRepair } from './repairPolicy.js';

function resumeFromRunId(workflowConfig: unknown): string | null {
  if (workflowConfig === null || typeof workflowConfig !== 'object' || Array.isArray(workflowConfig)) return null;
  const value = (workflowConfig as Record<string, unknown>)['resume_from'];
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function stringValue(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function clarificationThreadId(taskId: string, workflow: string): string {
  return `${taskId}:${workflow}`;
}

function artifactContent(artifacts: AdapterArtifact[], name: string): string | null {
  return artifacts.find(artifact => artifact.name === name)?.content ?? null;
}

interface MarkdownSection {
  heading: string | null;
  body: string;
}

function cleanMarkdownInline(value: string): string {
  return value
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function collectMarkdownSections(markdown: string): MarkdownSection[] {
  const sections: MarkdownSection[] = [];
  const lines = markdown.replace(/\r/g, '').split('\n');
  let heading: string | null = null;
  let bodyLines: string[] = [];

  const pushSection = () => {
    const body = bodyLines
      .map(line => cleanMarkdownInline(line.replace(/^[-*]\s+/, '')))
      .filter(Boolean)
      .join(' ')
      .trim();
    if (body) sections.push({ heading, body });
    bodyLines = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('```')) continue;
    const headingMatch = line.match(/^#{1,6}\s+(.+)$/);
    if (headingMatch) {
      pushSection();
      heading = cleanMarkdownInline(headingMatch[1] ?? '');
      continue;
    }
    bodyLines.push(line);
  }
  pushSection();
  return sections;
}

function firstSectionMatching(
  sections: MarkdownSection[],
  patterns: RegExp[],
  usedBodies: Set<string>,
): string | null {
  for (const section of sections) {
    const heading = section.heading;
    if (!heading) continue;
    if (usedBodies.has(section.body)) continue;
    if (patterns.some(pattern => pattern.test(heading))) {
      usedBodies.add(section.body);
      return section.body;
    }
  }
  return null;
}

function firstUnusedSection(sections: MarkdownSection[], usedBodies: Set<string>): string | null {
  for (const section of sections) {
    if (usedBodies.has(section.body)) continue;
    usedBodies.add(section.body);
    return section.body;
  }
  return null;
}

function truncateSentence(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  const truncated = value.slice(0, maxChars - 3).trimEnd();
  return `${truncated}...`;
}

function formatClarifySuccessComment(input: {
  intro: string;
  sections: Array<{ label: string; value: string }>;
  trailingLines: string[];
}): string {
  return [
    input.intro,
    '',
    ...input.sections.map(section => `${section.label}: ${truncateSentence(section.value, 240)}`),
    ...input.trailingLines,
  ].join('\n');
}

export function buildBusinessClarifySuccessComment(markdown: string): string {
  const sections = collectMarkdownSections(markdown);
  const usedBodies = new Set<string>();
  const plan = firstSectionMatching(
    sections,
    [/business plan/i, /^plan$/i, /delivery plan/i, /rollout plan/i],
    usedBodies,
  ) ?? firstSectionMatching(
    sections,
    [/acceptance criteria/i, /acceptance/i, /success criteria/i],
    usedBodies,
  ) ?? firstUnusedSection(sections, usedBodies) ?? 'Business plan and delivery path are clarified.';
  const acceptance = firstSectionMatching(
    sections,
    [/acceptance criteria/i, /acceptance/i, /success criteria/i],
    usedBodies,
  ) ?? firstSectionMatching(
    sections,
    [/in scope/i, /scope/i, /users?/i, /stakeholders?/i],
    usedBodies,
  ) ?? firstUnusedSection(sections, usedBodies) ?? plan;
  const expectedBehavior = firstSectionMatching(
    sections,
    [/expected behavio[u]?r/i, /behavio[u]?r/i],
    usedBodies,
  ) ?? firstUnusedSection(sections, usedBodies) ?? acceptance;
  const userStories = firstSectionMatching(
    sections,
    [/user stories/i, /stories/i],
    usedBodies,
  ) ?? firstSectionMatching(
    sections,
    [/users?/i, /stakeholders?/i],
    usedBodies,
  ) ?? firstUnusedSection(sections, usedBodies) ?? plan;
  return formatClarifySuccessComment({
    intro: 'Clarify completed with no blocking business questions.',
    sections: [
      { label: 'Business plan', value: plan },
      { label: 'Acceptance', value: acceptance },
      { label: 'Expected behavior', value: expectedBehavior },
      { label: 'User stories', value: userStories },
    ],
    trailingLines: [
      'Artifacts: refined-spec.md',
      'Next step: Technical clarification can continue using the attached refined spec.',
    ],
  });
}

export function buildTechnicalClarifySuccessComment(markdown: string): string {
  const sections = collectMarkdownSections(markdown);
  const usedBodies = new Set<string>();
  const plan = firstSectionMatching(
    sections,
    [/implementation plan/i, /^plan$/i, /approach/i, /design/i, /architecture/i],
    usedBodies,
  ) ?? firstUnusedSection(sections, usedBodies) ?? 'Technical plan and implementation path are clarified.';
  const components = firstSectionMatching(
    sections,
    [/components?\/paths/i, /components?/i, /paths/i, /affected files/i],
    usedBodies,
  ) ?? firstSectionMatching(
    sections,
    [/data/i, /api/i, /workflow changes?/i, /interfaces?/i],
    usedBodies,
  ) ?? firstUnusedSection(sections, usedBodies) ?? plan;
  const verification = firstSectionMatching(
    sections,
    [/verification plan/i, /verification/i, /test plan/i],
    usedBodies,
  ) ?? firstSectionMatching(
    sections,
    [/edge cases?/i, /risks?/i, /dependencies?/i],
    usedBodies,
  ) ?? firstUnusedSection(sections, usedBodies) ?? plan;
  return formatClarifySuccessComment({
    intro: 'Clarify technical completed. No blocking questions.',
    sections: [
      { label: 'Implementation plan', value: plan },
      { label: 'Components', value: components },
      { label: 'Verification', value: verification },
    ],
    trailingLines: [
      'Artifacts: tech-spec.md, acceptance.json, technical-scope.json',
      'Next: Ready for implementation; claim the task from Ready to Develop.',
    ],
  });
}

function clarifySucceededComment(artifacts: AdapterArtifact[]): string | null {
  const technical = artifactContent(artifacts, 'tech-spec.md');
  if (technical) return buildTechnicalClarifySuccessComment(technical);
  const business = artifactContent(artifacts, 'refined-spec.md');
  if (business) return buildBusinessClarifySuccessComment(business);
  return null;
}

function autoAdvanceTarget(stateCfg: unknown): string | null {
  const state = stateCfg !== null && typeof stateCfg === 'object' && !Array.isArray(stateCfg)
    ? stateCfg as { exit?: { requires?: unknown; to?: unknown } }
    : {};
  if (state.exit?.requires === 'human_approve') return null;
  return typeof state.exit?.to === 'string' && state.exit.to.trim() ? state.exit.to : null;
}

export interface RunWorkItem {
  run: Run;
  task: Task;
  workflowConfig: unknown;
  agentProfileSnapshot: unknown;
  contextDocs: ContextDoc[];
  contextEvidence: ContextEvidence[];
  documentation: Array<{
    id: string;
    title: string;
    url: string;
    spaceKey: string;
    score: number;
    content: string;
  }>;
  comments: Comment[];
  conversation: Comment[];
  previousRuns: Run[];
}

export interface RunListInput {
  status?: RunStatus;
  workflow?: string;
  taskKey?: string;
  projectId?: string | null;
  capabilities?: string[] | null;
  limit?: number;
}

export async function listRunItems(
  db: Db,
  input: RunListInput,
): Promise<Run[]> {
  return listRuns(db, input);
}

export async function getRunById(
  db: Db,
  input: { runId: string },
): Promise<Run> {
  const run = await getRun(db, input.runId);
  if (!run) throw new NotFoundError(`Run '${input.runId}' not found`);
  return run;
}

export async function startRunWork(
  db: Db,
  input: { runId: string; worker: string },
): Promise<Run> {
  return startRun(db, input.runId, input.worker);
}

export async function recordRunDeliveredContextWork(
  db: Db,
  input: {
    runId: string;
    worker: string;
    renderedContext: string;
    files?: Array<{ path: string; content: string }>;
  },
): Promise<RunContextEvidenceSnapshot> {
  return recordRunDeliveredContext(db, input);
}

export async function getRunWorkItem(
  db: Db,
  input: {
    runId: string;
    taskKey: string;
    projectId: string;
    actor: string;
    contextAdapters: CapabilityAdapter[];
  }
): Promise<RunWorkItem> {
  const run = await getRun(db, input.runId);
  if (!run) throw new NotFoundError(`Run '${input.runId}' not found`);
  const taskRef = { projectId: input.projectId, taskKey: input.taskKey };
  const [task, contextDocs, comments, runs] = await Promise.all([
    getProjectTask(db, taskRef),
    getContext(db, taskRef),
    listComments(db, taskRef),
    listRuns(db, { taskKey: input.taskKey, projectId: input.projectId, limit: 20 }),
  ]);
  if (!task) throw new NotFoundError(`Task '${input.taskKey}' not found in project '${input.projectId}'`);
  const previousRuns = runs.filter(candidate => candidate.id !== run.id);
  const actionContext = await workflowActionContextForTask(db, task);
  const sourceKeys = [...new Set([
    ...contextSourcesForWorkflow(run.workflowConfig),
    ...contextPrepareSources(actionContext.onEnterActions),
  ])];
  const decisionAreas = decisionCheckAreas(actionContext.onEnterActions);
  const stableSourceState = await loadStableContextSourceState(db, input.projectId);
  const currentStableContextHash = stableContextHash({
    task: {
      title: task.title,
      description: task.description,
      state: task.state,
    },
    contextDocs,
    sourceKeys,
    decisionAreas,
    workflowConfig: run.workflowConfig,
    agentProfileSnapshot: run.agentProfileSnapshot,
    sourceState: stableSourceState,
  });
  const snapshot = await getRunContextEvidenceSnapshot(db, run.id);
  let contextEvidence = snapshot?.evidence;
  let documentation = snapshot?.documentation;
  let shouldRecordWorkItemActions = false;

  if (!snapshot) {
    const resumeFrom = resumeFromRunId(run.workflowConfig);
    const previousSnapshot = resumeFrom ? await getRunContextEvidenceSnapshot(db, resumeFrom) : null;
    const previousStableContextHash = previousSnapshot?.metadata?.['stableContextHash'];
    if (resumeFrom && previousSnapshot && previousStableContextHash === currentStableContextHash) {
      contextEvidence = previousSnapshot.evidence;
      documentation = previousSnapshot.documentation;
      await createRunContextEvidenceSnapshot(db, {
        projectId: input.projectId,
        runId: run.id,
        taskId: task.id,
        sourceKeys,
        evidence: contextEvidence,
        documentation,
        metadata: {
          workflow: run.workflow,
          actor: input.actor,
          stableContextHash: currentStableContextHash,
          reusedFromRunId: resumeFrom,
          contextSelection: {
            reused: true,
          },
        },
      });
      shouldRecordWorkItemActions = true;
    } else {
      if (resumeFrom) {
        await appendEvent(db, {
          type: 'context.resume_cache_invalidated',
          projectId: input.projectId,
          taskId: task.id,
          runId: run.id,
          actor: input.actor,
          payload: {
            resumeFrom,
            reason: previousSnapshot ? 'stable_context_changed' : 'previous_snapshot_missing',
            stableContextHash: currentStableContextHash,
            previousStableContextHash: previousStableContextHash ?? null,
          },
        });
      }
      const gatheredEvidence = await gatherContextEvidence({
      db,
      projectId: input.projectId,
      actor: input.actor,
      task,
      run,
      workflowConfig: run.workflowConfig,
      agentProfileSnapshot: run.agentProfileSnapshot,
      contextDocs,
      comments,
      previousRuns,
      contextAdapters: input.contextAdapters,
      extraSources: contextPrepareSources(actionContext.onEnterActions),
      decisionAreas,
    });
      const selection = selectContextEvidence({
        evidence: gatheredEvidence,
        agentProfileSnapshot: run.agentProfileSnapshot,
      });
      contextEvidence = selection.evidence;
      documentation = documentationFromEvidence(contextEvidence);
      if (selection.discarded.length > 0) {
        await appendEvent(db, {
          type: 'context.evidence_discarded',
          projectId: input.projectId,
          taskId: task.id,
          runId: run.id,
          actor: input.actor,
          payload: {
            count: selection.discarded.length,
            discarded: selection.discarded,
            budgetTokens: selection.budgetTokens,
            estimatedTokens: selection.estimatedTokens,
            charsPerToken: selection.charsPerToken,
          },
        });
      }
      await createRunContextEvidenceSnapshot(db, {
        projectId: input.projectId,
        runId: run.id,
        taskId: task.id,
        sourceKeys,
        evidence: contextEvidence,
        documentation,
        metadata: {
          workflow: run.workflow,
          actor: input.actor,
          stableContextHash: currentStableContextHash,
          contextSelection: {
            budgetTokens: selection.budgetTokens,
            estimatedTokens: selection.estimatedTokens,
            charsPerToken: selection.charsPerToken,
            discardedCount: selection.discarded.length,
            discarded: selection.discarded,
          },
        },
      });
      shouldRecordWorkItemActions = true;
    }
  }

  if (shouldRecordWorkItemActions) {
    await recordWorkItemActions(db, {
      projectId: input.projectId,
      task,
      run,
      actor: input.actor,
      actions: actionContext.onEnterActions,
    });
  }
  if (!contextEvidence || !documentation) throw new Error(`Run context evidence for '${run.id}' was not prepared`);
  return {
    run,
    task,
    workflowConfig: run.workflowConfig,
    agentProfileSnapshot: run.agentProfileSnapshot,
    contextDocs,
    contextEvidence,
    documentation,
    comments,
    conversation: comments,
    previousRuns,
  };
}

export async function finishRunWorkItem(
  db: pg.Pool,
  input: {
    runId: string;
    taskKey: string;
    projectId: string;
    worker: string;
    status: 'succeeded' | 'failed' | 'waiting_on_human';
    output?: unknown;
    usage?: unknown;
    error?: string;
    artifacts: AdapterArtifact[];
    comments: Array<{ body: string }>;
    artifactAdapters: CapabilityAdapter[];
    commentAdapters: CapabilityAdapter[];
    head?: RunHead;
    prAdapters?: CapabilityAdapter[];
    verification?: RunVerificationResult;
  }
): Promise<{
  result: Run;
  task: Task;
  publishJobs: Array<{ provider: string; integrationId: string }>;
  commentMirrorJobs: CommentMirrorJob[];
  prOpenJobs: Array<{ provider: string; integrationId: string }>;
}> {
  const taskRef = { projectId: input.projectId, taskKey: input.taskKey };
  const task = await getProjectTask(db, taskRef);
  if (!task) throw new NotFoundError(`Task '${input.taskKey}' not found in project '${input.projectId}'`);
  const actionContext = await workflowActionContextForTask(db, task);

  return withTransaction(db, async (tx) => {
    const runBeforeFinish = await getRun(tx, input.runId);
    if (!runBeforeFinish) throw new NotFoundError(`Run '${input.runId}' not found`);
    let finishedTask = task;
    const actionResult = await executeRunFinishedActions(tx, {
      projectId: input.projectId,
      task,
      run: runBeforeFinish,
      actor: input.worker,
      status: input.status,
      verification: input.verification,
      artifacts: input.artifacts,
      comments: input.comments,
      actions: actionContext.onRunFinishedActions,
      artifactAdapters: input.artifactAdapters,
    });
    const stateCfg = (actionContext.workflowConfig as any).states?.[task.state];
    const repairCfg = stateCfg?.repair;
    const currentAttempt = Number((runBeforeFinish.workflowConfig as Record<string, unknown> | undefined)?.['repair_attempt'] ?? 0);
    const decision = decideRepair({ verifyGateFailed: actionResult.verifyGateFailed, repair: repairCfg, currentAttempt });
    let createdRepairRun = false;
    if (decision.action === 'create') {
      createdRepairRun = true;
      const repairWorkflow = stateCfg?.onEnter?.runWorkflow ?? runBeforeFinish.workflow;
      const v = input.verification;
      await createPendingRun(tx, {
        taskRef,
        workflow: repairWorkflow,
        dedupKey: `repair:${input.runId}`,
        workflowConfig: {
          repair_from: input.runId,
          repair_attempt: decision.nextAttempt,
          verification: {
            passed: false,
            exitCode: v?.exitCode ?? null,
            stdoutTail: v?.stdoutTail ?? null,
            stderrTail: v?.stderrTail ?? null,
            failedChecks: (v?.checks ?? []).filter((c: any) => !c.passed),
          },
        },
        agentProfileKey: repairCfg?.agentProfile,
        actor: 'system',
        eventPayload: { repairFrom: input.runId, repairAttempt: decision.nextAttempt },
      });
    } else if (decision.action === 'exhausted') {
      await appendEvent(tx, {
        type: 'repair.budget_exhausted',
        projectId: input.projectId,
        taskId: task.id,
        runId: input.runId,
        actor: 'system',
        payload: { attempts: decision.attempts, maxAttempts: decision.maxAttempts },
      });
      await addComment(tx, taskRef, {
        author: 'system',
        body: `Repair budget exhausted after ${decision.maxAttempts} attempts on run ${input.runId}; human intervention required.`,
      });
    }
    for (const artifact of input.artifacts) {
      await attachContext(tx, taskRef, {
        name: artifact.name,
        content: artifact.content,
        createdBy: input.worker,
      });
    }
    const commentMirrorJobs: CommentMirrorJob[] = [];
    const addedComments: Array<{ id?: string; body: string }> = [];
    const commentsToAdd = [...input.comments];
    if (
      input.status === 'succeeded' &&
      runBeforeFinish.workflow === 'clarify' &&
      input.comments.length === 0
    ) {
      const inferredComment = clarifySucceededComment(input.artifacts);
      if (inferredComment) commentsToAdd.push({ body: inferredComment });
    }
    for (const comment of commentsToAdd) {
      const added = await addComment(tx, taskRef, {
        author: input.worker,
        body: comment.body,
      });
      if (added) {
        addedComments.push({ id: added.id, body: added.body });
        commentMirrorJobs.push(...await enqueueCommentMirrorJobsForComment(tx, {
          task,
          comment: added,
          author: input.worker,
          body: comment.body,
          commentAdapters: input.commentAdapters,
        }));
      }
    }
    const publishJobs: Array<{ provider: string; integrationId: string }> = [...actionResult.publishJobs];
    if (
      input.status === 'succeeded' &&
      runBeforeFinish.workflow !== 'clarify' &&
      !actionResult.handledDocumentationPublish
    ) {
      for (const adapter of input.artifactAdapters) {
        const artifactCapability = adapter.capabilities.artifacts;
        if (!artifactCapability?.planPublication) continue;
        const jobs = await enqueueArtifactPublishJobs(tx, {
          provider: adapter.provider,
          projectId: input.projectId,
          taskKey: input.taskKey,
          runId: input.runId,
          artifacts: input.artifacts,
          actor: input.worker,
          plan: planInput => artifactCapability.planPublication!({
            ...planInput,
            runId: input.runId,
            actor: input.worker,
          }),
        });
        publishJobs.push(...jobs.map(job => ({
          provider: adapter.provider,
          integrationId: job.integrationId,
        })));
      }
    }
    const prOpenJobs: Array<{ provider: string; integrationId: string }> = [];
    if (input.status === 'succeeded' && input.head && !actionResult.verifyGateFailed) {
      for (const adapter of input.prAdapters ?? []) {
        const prCapability = adapter.capabilities.pullRequests;
        if (!prCapability?.planPullRequest) continue;
        const jobs = await enqueuePrOpenJobs(tx, {
          provider: adapter.provider,
          projectId: input.projectId,
          taskKey: input.taskKey,
          runId: input.runId,
          head: input.head,
          actor: input.worker,
          plan: planInput => prCapability.planPullRequest!(planInput),
        });
        prOpenJobs.push(...jobs.map(job => ({
          provider: adapter.provider,
          integrationId: job.integrationId,
        })));
      }
    }
    const output = input.verification === undefined
      ? input.output
      : {
        ...(typeof input.output === 'object' && input.output !== null && !Array.isArray(input.output)
          ? input.output as Record<string, unknown>
          : {}),
        verification: input.verification,
      };
    const result = await finishRun(tx, input.runId, {
      worker: input.worker,
      status: input.status,
      output,
      usage: input.usage,
      error: input.error,
    });
    if (input.status === 'waiting_on_human') {
      const profile = runBeforeFinish.agentProfileSnapshot as Record<string, unknown>;
      const workflowConfig = runBeforeFinish.workflowConfig as Record<string, unknown>;
      const questionComment = addedComments[0];
      await appendEvent(tx, {
        type: 'clarification.question_opened',
        projectId: input.projectId,
        taskId: task.id,
        runId: input.runId,
        actor: input.worker,
        payload: {
          runId: input.runId,
          workflow: runBeforeFinish.workflow,
          agentProfileKey: stringValue(profile, 'key'),
          question: questionComment?.body ?? null,
          reason: input.error ?? null,
          audience: stringValue(workflowConfig, 'audience'),
          requiredRole: stringValue(workflowConfig, 'required_role'),
          askedCommentId: questionComment?.id ?? null,
          threadId: clarificationThreadId(task.id, runBeforeFinish.workflow),
        },
      });
    }
    const target = autoAdvanceTarget(stateCfg);
    if (
      input.status === 'succeeded' &&
      target &&
      !createdRepairRun &&
      !actionResult.verifyGateFailed
    ) {
      finishedTask = await moveProjectTask(tx, input.projectId, input.taskKey, target, {
        name: 'system',
        role: 'system',
      });
    }
    return { result, task: finishedTask, publishJobs, commentMirrorJobs, prOpenJobs };
  });
}
