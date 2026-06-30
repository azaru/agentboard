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

interface MarkdownSection {
  heading: string | null;
  body: string;
  level: number;
}

interface SectionRequirement {
  fieldPath: string;
  patterns: RegExp[];
  minChars?: number;
}

const BUSINESS_CLARIFY_REQUIREMENTS: SectionRequirement[] = [
  { fieldPath: 'refined-spec.md#business-objective', patterns: [/business objective/i, /objective/i], minChars: 25 },
  { fieldPath: 'refined-spec.md#users-stakeholders', patterns: [/users?\s*\/\s*stakeholders?/i, /users?/i, /stakeholders?/i], minChars: 25 },
  { fieldPath: 'refined-spec.md#user-stories', patterns: [/user stories/i, /stories/i], minChars: 35 },
  { fieldPath: 'refined-spec.md#in-scope', patterns: [/in scope/i, /^scope$/i], minChars: 25 },
  { fieldPath: 'refined-spec.md#expected-behavior', patterns: [/expected behavio[u]?r/i, /behavio[u]?r/i], minChars: 35 },
  { fieldPath: 'refined-spec.md#non-goals', patterns: [/non-goals?/i, /out of scope/i], minChars: 20 },
  { fieldPath: 'refined-spec.md#acceptance-criteria', patterns: [/acceptance criteria/i, /success criteria/i, /acceptance/i], minChars: 30 },
  { fieldPath: 'refined-spec.md#business-plan', patterns: [/business plan/i, /^plan$/i, /delivery plan/i], minChars: 35 },
  { fieldPath: 'refined-spec.md#inferred-answers-evidence', patterns: [/inferred answers?\s*\/\s*evidence/i, /inferred answers?/i, /evidence/i], minChars: 30 },
  { fieldPath: 'refined-spec.md#assumptions', patterns: [/assumptions?/i], minChars: 20 },
  { fieldPath: 'refined-spec.md#rejected-interpretations', patterns: [/rejected interpretations?/i, /alternatives considered/i], minChars: 20 },
  { fieldPath: 'refined-spec.md#residual-risks-questions', patterns: [/residual risks?\s*\/\s*questions?/i, /residual risks?/i, /open questions?/i], minChars: 20 },
];

const TECHNICAL_CLARIFY_REQUIREMENTS: SectionRequirement[] = [
  { fieldPath: 'tech-spec.md#implementation-plan', patterns: [/implementation plan/i, /^plan$/i, /technical plan/i, /approach/i], minChars: 35 },
  { fieldPath: 'tech-spec.md#components-paths', patterns: [/components?\s*\/\s*paths/i, /components?/i, /paths/i], minChars: 25 },
  {
    fieldPath: 'tech-spec.md#data-api-workflow-changes',
    patterns: [
      /data\s*\/\s*api\s*\/\s*workflow changes/i,
      /data\s*\/\s*api\s*(?:or|\/)\s*workflow changes/i,
      /data\s+api\s+(?:or|and)\s+workflow changes/i,
      /data\s*,\s*api\s*,?\s*(?:or|and|\/)\s*workflow changes/i,
      /api changes/i,
      /workflow changes/i,
      /data changes/i,
    ],
    minChars: 25,
  },
  { fieldPath: 'tech-spec.md#edge-cases', patterns: [/edge cases?/i], minChars: 20 },
  { fieldPath: 'tech-spec.md#verification-plan', patterns: [/verification plan/i, /verification/i, /test plan/i], minChars: 25 },
  { fieldPath: 'tech-spec.md#risks', patterns: [/risks?/i], minChars: 20 },
  { fieldPath: 'tech-spec.md#inferred-answers-evidence', patterns: [/inferred answers?\s*\/\s*evidence/i, /inferred answers?/i, /evidence/i], minChars: 25 },
  { fieldPath: 'tech-spec.md#assumptions', patterns: [/assumptions?/i], minChars: 20 },
  { fieldPath: 'tech-spec.md#rejected-interpretations', patterns: [/rejected interpretations?/i, /alternatives considered/i], minChars: 20 },
];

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
  const lines = markdown.replace(/\r/g, '').split('\n');
  const headings: Array<{ index: number; level: number; heading: string }> = [];
  const rootBodyLines: string[] = [];

  for (const [index, rawLine] of lines.entries()) {
    const line = rawLine.trim();
    if (!line || line.startsWith('```')) continue;
    const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      headings.push({
        index,
        level: headingMatch[1]!.length,
        heading: cleanMarkdownInline(headingMatch[2] ?? ''),
      });
      continue;
    }
    if (headings.length === 0) rootBodyLines.push(line);
  }

  const cleanBody = (bodyLines: string[]) => bodyLines
    .map(line => cleanMarkdownInline(line.trim().replace(/^#{1,6}\s+/, '').replace(/^[-*]\s+/, '')))
    .filter(Boolean)
    .join(' ')
    .trim();

  const sections: MarkdownSection[] = [];
  const rootBody = cleanBody(rootBodyLines);
  if (rootBody) sections.push({ heading: null, level: 0, body: rootBody });

  for (const [headingIndex, heading] of headings.entries()) {
    const nextPeerOrParent = headings
      .slice(headingIndex + 1)
      .find(candidate => candidate.level <= heading.level);
    const endIndex = nextPeerOrParent?.index ?? lines.length;
    const body = cleanBody(lines.slice(heading.index + 1, endIndex));
    if (body) sections.push({ heading: heading.heading, level: heading.level, body });
  }
  return sections;
}

function isGenericMinimalText(value: string): boolean {
  const normalized = cleanMarkdownInline(value).toLowerCase();
  return normalized.length < 20
    || /^(none|n\/a|na|tbd|todo|unknown|same as above|see above|pending|not sure|no additional details?|none identified)\.?$/.test(normalized)
    || normalized.split(/\s+/).length < 4;
}

function requireMarkdownSections(
  artifactName: string,
  markdown: string,
  requirements: SectionRequirement[],
): void {
  const sections = collectMarkdownSections(markdown);
  for (const requirement of requirements) {
    const section = sections.find(candidate =>
      candidate.heading !== null && requirement.patterns.some(pattern => pattern.test(candidate.heading!))
    );
    if (!section) {
      throw new ValidationError(
        `${artifactName} is missing required section '${requirement.fieldPath.split('#')[1]}'`,
        [requirement.fieldPath],
      );
    }
    const minChars = requirement.minChars ?? 20;
    if (section.body.length < minChars || isGenericMinimalText(section.body)) {
      throw new ValidationError(
        `${artifactName} section '${requirement.fieldPath.split('#')[1]}' must contain concrete content`,
        [requirement.fieldPath],
      );
    }
  }
}

function countQuestionMarks(value: string): number {
  return (value.match(/\?/g) ?? []).length;
}

function validateClarifyQuestionComment(comments: Array<{ body: string }>): void {
  const question = comments.map(comment => comment.body.trim()).find(Boolean);
  if (!question) {
    throw new ValidationError(
      'Clarify waiting_on_human requires a blocking question comment',
      ['comments[0].body'],
    );
  }
  if (question.length < 25 || isGenericMinimalText(question)) {
    throw new ValidationError(
      'Clarify question comment must explain a concrete blocking question',
      ['comments[0].body'],
    );
  }
  if (countQuestionMarks(question) !== 1) {
    throw new ValidationError(
      'Clarify question comment must ask exactly one blocking question',
      ['comments[0].body'],
    );
  }
  if (!/(recommended answer|recommendation|respuesta recomendada|recomendaci[oó]n):/i.test(question)) {
    throw new ValidationError(
      'Clarify question comment must include a recommended answer',
      ['comments[0].body'],
    );
  }
}

async function recordArtifactValidationFailure(
  db: Db,
  input: {
    projectId: string;
    task: Task;
    run: Run;
    actor: string;
  },
  action: Extract<WorkflowAction, { type: 'artifact.validate' }>,
  output: Record<string, unknown>,
  errorMessage: string,
  fieldPath?: string,
): Promise<never> {
  await recordWorkflowActionRun(db, {
    projectId: input.projectId,
    taskId: input.task.id,
    runId: input.run.id,
    state: input.task.state,
    actionType: action.type,
    status: 'failed',
    input: action as unknown as Record<string, unknown>,
    output,
    error: errorMessage,
  });
  await appendEvent(db, {
    type: 'workflow.action_failed',
    projectId: input.task.projectId,
    taskId: input.task.id,
    runId: input.run.id,
    actor: input.actor,
    payload: fieldPath
      ? { actionType: action.type, artifact: output['artifact'] ?? null, fieldPath }
      : { actionType: action.type, ...output },
  });
  throw new ValidationError(errorMessage, fieldPath ? [fieldPath] : []);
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
  const syntheticArtifactValidateAction: Extract<WorkflowAction, { type: 'artifact.validate' }> = {
    type: 'artifact.validate',
    required: [],
  };

  if (input.run.workflow === 'clarify' && input.status === 'waiting_on_human') {
    try {
      validateClarifyQuestionComment(input.comments);
      const questionAudit = input.artifacts.find(artifact => artifact.name === 'clarification-question-analysis.md');
      if (!questionAudit || questionAudit.content.trim().length === 0) {
        throw new ValidationError(
          'Clarify waiting_on_human requires clarification-question-analysis.md',
          ['clarification-question-analysis.md'],
        );
      }
      validateClarificationQuestionAnalysis(questionAudit.content);
    } catch (error: unknown) {
      if (!(error instanceof ValidationError)) throw error;
      const fieldPath = error.errors[0] ?? 'clarification-question-analysis.md';
      await recordArtifactValidationFailure(
        db,
        input,
        syntheticArtifactValidateAction,
        {
          artifact: fieldPath === 'comments[0].body' ? 'comment' : 'clarification-question-analysis.md',
          message: error.message,
          fieldPath,
        },
        error.message,
        fieldPath,
      );
    }
  }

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
        await recordArtifactValidationFailure(
          db,
          input,
          action,
          { missing },
          `Missing required artifacts: ${missing.join(', ')}`,
        );
      }
      try {
        const refinedSpec = artifactsByName.get('refined-spec.md');
        if (refinedSpec && action.required.includes('refined-spec.md')) {
          requireMarkdownSections('refined-spec.md', refinedSpec.content, BUSINESS_CLARIFY_REQUIREMENTS);
        }
        const techSpec = artifactsByName.get('tech-spec.md');
        if (techSpec && action.required.includes('tech-spec.md')) {
          requireMarkdownSections('tech-spec.md', techSpec.content, TECHNICAL_CLARIFY_REQUIREMENTS);
        }
      } catch (error: unknown) {
        if (!(error instanceof ValidationError)) throw error;
        const fieldPath = error.errors[0] ?? 'artifact.validate';
        const artifactName = fieldPath.split('#')[0] ?? 'artifact.validate';
        await recordArtifactValidationFailure(
          db,
          input,
          action,
          { artifact: artifactName, message: error.message, fieldPath },
          error.message,
          fieldPath,
        );
      }
      const acceptanceIds = new Set<string>();
      for (const name of action.acceptance ?? []) {
        const artifact = artifactsByName.get(name);
        if (!artifact || artifact.content.trim().length === 0) {
          await recordArtifactValidationFailure(
            db,
            input,
            action,
            { artifact: name, message: 'Missing acceptance artifact', fieldPath: name },
            `Missing acceptance artifact: ${name}`,
            name,
          );
          continue;
        }
        try {
          const acceptance = parseAcceptance(artifact.content);
          acceptance.criteria.forEach(criterion => acceptanceIds.add(criterion.id));
        } catch (error: unknown) {
          if (!(error instanceof ValidationError)) throw error;
          const fieldPath = error.errors[0] ?? name;
          const message = `${name}: ${fieldPath}: ${error.message}`;
          await recordArtifactValidationFailure(
            db,
            input,
            action,
            { artifact: name, message: error.message, fieldPath },
            message,
            fieldPath,
          );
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
          await recordArtifactValidationFailure(
            db,
            input,
            action,
            { artifact: 'technical-scope.json', message: error.message, fieldPath },
            message,
            fieldPath,
          );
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

function validateClarificationQuestionAnalysis(markdown: string): void {
  const normalized = cleanMarkdownInline(markdown).toLowerCase();
  if (normalized.length < 400) {
    throw new ValidationError(
      'clarification-question-analysis.md must contain a concrete clarification audit',
      ['clarification-question-analysis.md'],
    );
  }
  const requiredSignals = [
    { field: 'reviewed sources', patterns: [/reviewed|source|evidence|context|documentation|repo/] },
    { field: 'inferred answers', patterns: [/infer|known fact|known input|intent/] },
    { field: 'rejected interpretations', patterns: [/reject|alternative|interpretation/] },
    { field: 'blocking question', patterns: [/question|decision/] },
    { field: 'not inferable', patterns: [/not inferable|cannot be inferred|could not be inferred|ambiguous/] },
    { field: 'blocking impact', patterns: [/block|blocks|blocking|progress/] },
  ];
  for (const signal of requiredSignals) {
    if (!signal.patterns.some(pattern => pattern.test(normalized))) {
      throw new ValidationError(
        `clarification-question-analysis.md must explain ${signal.field}`,
        ['clarification-question-analysis.md'],
      );
    }
  }
}
