import {
  mkdirSync,
  writeFileSync,
  existsSync,
  readFileSync,
  readdirSync,
} from 'node:fs';
import { join, basename, dirname } from 'node:path';

import type { FinishRunPayload, RunUsage, RunVerificationResult } from '@agentboard/api-client';

import type { ApiClient, PendingRun } from './api.js';
import {
  resolveWorkflowExecution,
  selectRunnerRepo,
  type MutationPolicy,
  type RunnerConfig,
  type RunnerRepoConfig,
  type WorkflowConfig,
} from './config.js';
import { runCommand } from './executor.js';
import { signVerificationResult } from './attestation.js';
import { runVerification } from './verify.js';
import { addWorktree, commitAndPushBranch, listWorktreeChanges, removeWorktree } from './worktree.js';
import {
  collectRepoContext,
  renderRepoContext,
  repoContextHash,
  repoContextMetadata,
  resolveRepoContextConfig,
} from './repoContext.js';
import {
  evaluateScopeGuard,
  findTechnicalScopeInDocs,
  resolveScopeGuardConfig,
  technicalScopeSummary,
  type ScopeGuardResult,
  type TechnicalScope,
} from './technicalScope.js';

interface DeliveredContextFile {
  path: string;
  content: string;
}

interface DeliveredContextManifestEntry {
  kind: 'task' | 'conversation' | 'previous-runs' | 'doc' | 'evidence' | 'repo';
  title: string;
  path: string;
  summary?: string;
  aliases?: string[];
}

interface DeliveredContextManifest {
  version: 1;
  files: DeliveredContextManifestEntry[];
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function optionalTrimmedString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function trimmedStringList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .map(item => item.trim());
  }
  const single = optionalTrimmedString(value);
  return single ? [single] : [];
}

function summarizeText(value: string | undefined, maxChars = 320): string {
  const normalized = (value ?? '')
    .replace(/\r/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return 'No content.';
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, Math.max(0, maxChars - 3)).trimEnd()}...`;
}

function formatJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function normalizedBasename(value: string): string {
  return basename(value.replace(/\\/g, '/'));
}

function sanitizeNamePart(value: string, fallback: string): string {
  const sanitized = value
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[._-]+|[._-]+$/g, '');
  return sanitized || fallback;
}

function splitFileName(value: string): { stem: string; ext: string } {
  const match = value.match(/^(.*?)(\.[A-Za-z0-9._-]+)?$/);
  const stem = sanitizeNamePart(match?.[1] ?? value, 'file');
  const ext = match?.[2] && /^\.[A-Za-z0-9._-]+$/.test(match[2]) ? match[2] : '';
  return { stem, ext };
}

function uniqueSafeFileName(
  inputName: string,
  fallbackBaseName: string,
  usedNames: Set<string>,
  forcedExtension?: string,
): string {
  const sourceName = normalizedBasename(inputName) || fallbackBaseName;
  const fallbackParts = splitFileName(fallbackBaseName);
  const sourceParts = splitFileName(sourceName);
  const stem = sourceParts.stem || fallbackParts.stem;
  const ext = forcedExtension ?? sourceParts.ext ?? fallbackParts.ext;
  let candidate = `${stem}${ext}`;
  let suffix = 2;
  while (usedNames.has(candidate)) {
    candidate = `${stem}-${suffix}${ext}`;
    suffix += 1;
  }
  usedNames.add(candidate);
  return candidate;
}

function writeDeliveredContextFile(
  contextDir: string,
  relativePath: string,
  content: string,
  deliveredFiles: DeliveredContextFile[],
): string {
  const normalizedPath = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const pathParts = normalizedPath.split('/').filter(Boolean);
  if (pathParts.length === 0 || pathParts.includes('..')) {
    throw new Error(`invalid context file path '${relativePath}'`);
  }
  const absolutePath = join(contextDir, ...pathParts);
  mkdirSync(dirname(absolutePath), { recursive: true });
  writeFileSync(absolutePath, content, 'utf8');
  const deliveredPath = `.agentboard/context/${pathParts.join('/')}`;
  deliveredFiles.push({ path: deliveredPath, content });
  return deliveredPath;
}

function renderCommentEntry(comment: {
  createdAt: string;
  author: string;
  externalId?: string | null;
  body: string;
}): string {
  const external = comment.externalId ? ` external:${comment.externalId}` : '';
  return `## ${comment.createdAt} ${comment.author}${external}\n\n${comment.body || '(empty comment)'}`;
}

function renderPreviousRunEntry(taskRun: {
  createdAt: string;
  workflow: string;
  status: string;
  worker?: string | null;
  error?: string | null;
}): string {
  const lines = [
    `- Created at: ${taskRun.createdAt}`,
    `- Workflow: ${taskRun.workflow}`,
    `- Status: ${taskRun.status}`,
    `- Worker: ${taskRun.worker ?? 'unknown'}`,
  ];
  if (taskRun.error) lines.push(`- Error: ${taskRun.error}`);
  return lines.join('\n');
}

function renderEvidenceFile(item: {
  sourceKey: string;
  provider: string;
  kind: string;
  title: string;
  content: string;
  url?: string | null;
  score?: number | null;
  metadata?: unknown;
}): string {
  const metadata = item.metadata !== undefined ? JSON.stringify(item.metadata) : undefined;
  return [
    `# ${item.title}`,
    '',
    `- Source: ${item.sourceKey}`,
    `- Provider: ${item.provider}`,
    `- Kind: ${item.kind}`,
    item.url ? `- URL: ${item.url}` : undefined,
    item.score !== undefined && item.score !== null ? `- Score: ${item.score}` : undefined,
    metadata ? `- Metadata: ${metadata}` : undefined,
    '',
    '## Content',
    '',
    item.content || 'No evidence content.',
    '',
  ].filter((line): line is string => line !== undefined).join('\n');
}

function renderTaskFile(task: { key: string; title: string; description: string }, technicalScope: TechnicalScope | undefined): string {
  return [
    `# ${task.title}`,
    '',
    `- Task key: ${task.key}`,
    '',
    '## Description',
    '',
    task.description || 'No task description provided.',
    '',
    '## Technical scope summary',
    '',
    technicalScope ? JSON.stringify(technicalScopeSummary(technicalScope), null, 2) : 'No technical scope provided.',
    '',
  ].join('\n');
}

function renderConversationFile(comments: Array<{
  createdAt: string;
  author: string;
  externalId?: string | null;
  body: string;
}>): string {
  return comments.length === 0
    ? '# Conversation\n\nNo comments yet.\n'
    : `# Conversation\n\n${comments.map(renderCommentEntry).join('\n\n')}\n`;
}

function renderPreviousRunsFile(previousRuns: Array<{
  createdAt: string;
  workflow: string;
  status: string;
  worker?: string | null;
  error?: string | null;
}>): string {
  return previousRuns.length === 0
    ? '# Previous runs\n\nNo previous runs.\n'
    : `# Previous runs\n\n${previousRuns.map(renderPreviousRunEntry).join('\n\n')}\n`;
}

function outputContractLines(workflowConfig: unknown): string[] {
  const cfg = asRecord(workflowConfig);
  const lines: string[] = [];
  const primaryOutput = optionalTrimmedString(cfg.output_artifact ?? cfg.outputArtifact);
  const outputs = trimmedStringList(cfg.output_artifacts ?? cfg.outputArtifacts);
  const technicalScopeArtifact = optionalTrimmedString(cfg.technical_scope_artifact ?? cfg.technicalScopeArtifact);
  const audience = optionalTrimmedString(cfg.audience);
  const requiredRole = optionalTrimmedString(cfg.required_role ?? cfg.requiredRole);
  if (audience) lines.push(`- Audience: ${audience}`);
  if (requiredRole) lines.push(`- Required role: ${requiredRole}`);
  if (primaryOutput) lines.push(`- Primary output: ${primaryOutput}`);
  if (outputs.length > 0) lines.push(`- Required outputs: ${outputs.join(', ')}`);
  if (technicalScopeArtifact) lines.push(`- Technical scope artifact: ${technicalScopeArtifact}`);
  return lines.length > 0 ? lines : ['- No explicit output contract declared in workflow_config.'];
}

function renderCommitMessage(
  template: string,
  vars: { taskKey: string; taskTitle: string; runId: string; workflow: string },
): string {
  return template
    .replace(/\{taskKey\}/g, vars.taskKey)
    .replace(/\{taskTitle\}/g, vars.taskTitle)
    .replace(/\{runId\}/g, vars.runId)
    .replace(/\{workflow\}/g, vars.workflow);
}

function profilePromptTemplate(agentProfile: unknown): string | undefined {
  if (!agentProfile || typeof agentProfile !== 'object') return undefined;
  const promptTemplate = (agentProfile as { promptTemplate?: unknown }).promptTemplate;
  return typeof promptTemplate === 'string' && promptTemplate.trim() ? promptTemplate.trim() : undefined;
}

function isClarifyCapableRun(workflow: string, agentProfile: unknown): boolean {
  if (workflow === 'clarify') return true;
  if (!agentProfile || typeof agentProfile !== 'object') return false;
  const typed = agentProfile as { capability?: unknown; capabilities?: unknown };
  if (typed.capability === 'clarify') return true;
  return Array.isArray(typed.capabilities) && typed.capabilities.includes('clarify');
}

function renderClarificationProtocol(): string {
  return [
    'Clarification question generation:',
    '1. Before asking humans anything, inspect the task title, description, conversation, context docs, context evidence, repository code/context, technical scope, previous runs, workflow config, and agent profile.',
    '2. Separate user intent from AgentBoard workflow mechanics. Workflow config tells you which artifacts to produce; it is not the business or technical goal unless the task explicitly says it is.',
    '3. Infer every answer that can reasonably be inferred from that documentation and code. If a question can be answered by exploring the codebase, explore the codebase instead. Treat inferred answers as answered; do not ask humans to restate them.',
    '4. Ask only for decisions that are still blocking after that analysis, one question at a time. Do not ask for information that is already knowable or reasonably inferable from the provided documentation, code, context, and repository.',
    '5. Each generated question must state why the answer cannot be inferred from the available documentation/code/context and why it blocks progress.',
    '6. When blocked, write the human-facing question to `.agentboard/waiting-on-human` and also write `.agentboard/artifacts/clarification-question-analysis.md`.',
    '7. The clarification audit artifact must include: checked documentation/code/context, known facts, inferred answers, inferred intent, rejected interpretations, missing blocking decisions, generated questions, and why each question is not inferable and blocking.',
    '8. If the task is clear enough to proceed, do not ask questions. Produce the expected clarify artifact for this workflow/profile and include a concise audit section with evidence reviewed, inferred answers, rejected interpretations, residual assumptions, and next step.',
    '9. Business clarify artifacts must describe user/business intent, user stories, expected behavior, scope, acceptance criteria, non-goals, and assumptions. If the original issue lacks user stories, expected behavior, or acceptance criteria, infer and add concrete versions instead of asking unless a genuinely blocking business decision is missing. Do not describe "creating the artifact" or "validating the workflow" as the business outcome unless the task explicitly asks to test AgentBoard itself.',
  ].join('\n');
}

function collectArtifacts(worktreeDir: string): Array<{ name: string; content: string; mimeType?: string }> {
  const artifactsDir = join(worktreeDir, '.agentboard', 'artifacts');
  if (!existsSync(artifactsDir)) return [];
  const artifacts: Array<{ name: string; content: string; mimeType?: string }> = [];
  for (const entry of readdirSync(artifactsDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const name = basename(entry.name);
    artifacts.push({
      name,
      content: readFileSync(join(artifactsDir, entry.name), 'utf8'),
      mimeType: name.endsWith('.md') ? 'text/markdown' : 'text/plain',
    });
  }
  return artifacts;
}

function collectUsage(worktreeDir: string): RunUsage | undefined {
  const usagePath = join(worktreeDir, '.agentboard', 'usage.json');
  if (!existsSync(usagePath)) return undefined;
  try {
    return JSON.parse(readFileSync(usagePath, 'utf8')) as RunUsage;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { source: `invalid usage.json: ${msg}` };
  }
}

function isRunnerManagedPath(path: string): boolean {
  return path === '.agentboard/context.md' ||
    path === '.agentboard/run.json' ||
    path.startsWith('.agentboard/context/');
}

function isArtifactAllowedPath(path: string): boolean {
  return isRunnerManagedPath(path) ||
    path === '.agentboard/usage.json' ||
    path === '.agentboard/waiting-on-human' ||
    path.startsWith('.agentboard/artifacts/');
}

function isReadonlyAllowedPath(path: string): boolean {
  return isRunnerManagedPath(path) ||
    path === '.agentboard/waiting-on-human';
}

function resolveMutationPolicy(workflowName: string, mutationPolicy?: MutationPolicy): MutationPolicy {
  return mutationPolicy ?? (workflowName === 'clarify' ? 'artifacts_only' : 'code');
}

function findMutationPolicyViolations(
  changes: Array<{ path: string }>,
  mutationPolicy: MutationPolicy,
): string[] {
  if (mutationPolicy === 'code') return [];
  const allowed = mutationPolicy === 'artifacts_only'
    ? isArtifactAllowedPath
    : isReadonlyAllowedPath;
  return changes
    .map(change => change.path)
    .filter(path => !allowed(path));
}

async function cleanupWorktree(repo: RunnerRepoConfig, worktreeDir: string): Promise<void> {
  try {
    await removeWorktree({ repoPath: repo.path, worktreeDir });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[runner] Failed to remove worktree ${worktreeDir}: ${msg}`);
  }
}

async function releaseRunTask(
  api: ApiClient,
  input: { projectId: string; taskKey: string; worker: string },
): Promise<void> {
  await api.releaseProjectTask(input.projectId, input.taskKey, input.worker);
}

async function releaseRunTaskBestEffort(
  api: ApiClient,
  input: { projectId: string; taskKey: string; worker: string },
): Promise<void> {
  try {
    await releaseRunTask(api, input);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[runner] Failed to release task ${input.taskKey}: ${msg}`);
  }
}

async function finishRunWithFailureFallback(
  api: ApiClient,
  runId: string,
  payload: FinishRunPayload,
): Promise<'reported' | 'fallback_failed'> {
  try {
    await api.finishRun(runId, payload);
    return 'reported';
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[runner] Failed to finish run ${runId} as ${payload.status}: ${msg}`);
    if (payload.status === 'failed') throw err;

    await api.finishRun(runId, {
      worker: payload.worker,
      status: 'failed',
      error: `runner failed to report ${payload.status}: ${msg}`,
      artifacts: payload.artifacts,
      usage: payload.usage,
      output: {
        ...(typeof payload.output === 'object' && payload.output !== null ? payload.output : {}),
        finish_report_failed: true,
        attempted_status: payload.status,
        finish_error: msg,
      },
    });
    return 'fallback_failed';
  }
}

export async function executeRun(
  api: ApiClient,
  config: RunnerConfig,
  run: PendingRun,
  signal?: AbortSignal,
): Promise<void> {
  const taskKey = run.task.key;
  let projectId = run.task.projectId;
  const runId = run.id;
  const workflowCfg: WorkflowConfig = config.workflows[run.workflow];
  let selectedRepo: RunnerRepoConfig;
  let selectedRepoReason: string;
  if (!projectId) {
    await api.finishRun(runId, {
      worker: config.worker,
      status: 'failed',
      error: 'run task is missing projectId',
    });
    return;
  }

  let workflowConfigForEnv: unknown = run.workflowConfig ?? {};
  let agentProfileForEnv: unknown = run.agentProfileSnapshot ?? {};
  let technicalScope: TechnicalScope | undefined;
  let taskTitle = taskKey;
  let workItem: Awaited<ReturnType<ApiClient['getWorkItem']>>;
  try {
    workItem = await api.getWorkItem(runId);
    const task = workItem.task;
    if (!task.projectId) {
      throw new Error('work item task is missing projectId');
    }
    projectId = task.projectId;
    taskTitle = task.title;
    workflowConfigForEnv = workItem.workflowConfig ?? workItem.run.workflowConfig ?? {};
    agentProfileForEnv = workItem.agentProfileSnapshot ?? workItem.run.agentProfileSnapshot ?? {};
    technicalScope = findTechnicalScopeInDocs(workItem.contextDocs);
    const selection = selectRunnerRepo(config, {
      workflow: run.workflow,
      workflowConfig: workflowConfigForEnv,
      task,
      technicalScope,
    });
    selectedRepo = selection.repo;
    selectedRepoReason = selection.reason;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    await api.finishRun(runId, {
      worker: config.worker,
      status: 'failed',
      error: `context fetch failed: ${msg}`,
    });
    await releaseRunTask(api, { projectId, taskKey, worker: config.worker });
    return;
  }

  // Prepare git worktree
  let worktreeDir: string;
  let branch: string;
  let baseBranch: string;
  let baseRef: string;
  try {
    ({ worktreeDir, branch, baseBranch, baseRef } = await addWorktree({
      repoPath: selectedRepo.path,
      worktreesDir: selectedRepo.worktrees,
      taskKey,
      runId,
      branchTemplate: selectedRepo.git.branchTemplate,
      repoKey: selectedRepo.key,
      remote: selectedRepo.git.remote,
      baseBranch: selectedRepo.git.baseBranch,
    }));
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    await api.finishRun(runId, { worker: config.worker, status: 'failed', error: `worktree setup failed: ${msg}` });
    await releaseRunTask(api, { projectId, taskKey, worker: config.worker });
    return;
  }

  // Fetch context and write to worktree
  const contextDir = join(worktreeDir, '.agentboard', 'context');
  mkdirSync(contextDir, { recursive: true });

  let contextMdPath: string;
  let repoContextForOutput: Record<string, unknown> | undefined;
  let repoContextHashForOutput: string | undefined;
  try {
    const task = workItem.task;
    const ctx = { docs: workItem.contextDocs };
    const comments = workItem.conversation.length > 0 ? workItem.conversation : workItem.comments;
    const evidence = workItem.contextEvidence ?? [];
    const deliveredContextFiles: DeliveredContextFile[] = [];
    const manifestEntries: DeliveredContextManifestEntry[] = [];
    const docFileNames = new Set<string>();
    const evidenceFileNames = new Set<string>();
    const taskFilePath = writeDeliveredContextFile(
      contextDir,
      'task.md',
      renderTaskFile(task, technicalScope),
      deliveredContextFiles,
    );
    manifestEntries.push({
      kind: 'task',
      title: `${task.key}: ${task.title}`,
      path: taskFilePath,
      summary: summarizeText(task.description),
    });
    const conversationFilePath = writeDeliveredContextFile(
      contextDir,
      'conversation.md',
      renderConversationFile(comments),
      deliveredContextFiles,
    );
    manifestEntries.push({
      kind: 'conversation',
      title: 'Conversation',
      path: conversationFilePath,
      summary: comments.length === 0
        ? 'No comments yet.'
        : `${comments.length} comment${comments.length === 1 ? '' : 's'} recorded.`,
    });
    const previousRunsFilePath = writeDeliveredContextFile(
      contextDir,
      'previous-runs.md',
      renderPreviousRunsFile(workItem.previousRuns),
      deliveredContextFiles,
    );
    manifestEntries.push({
      kind: 'previous-runs',
      title: 'Previous runs',
      path: previousRunsFilePath,
      summary: workItem.previousRuns.length === 0
        ? 'No previous runs.'
        : `${workItem.previousRuns.length} prior run${workItem.previousRuns.length === 1 ? '' : 's'}.`,
    });

    for (const doc of ctx.docs) {
      const safeName = uniqueSafeFileName(doc.name, 'doc.md', docFileNames);
      const canonicalPath = writeDeliveredContextFile(
        contextDir,
        join('docs', safeName),
        doc.content,
        deliveredContextFiles,
      );
      const aliases: string[] = [];
      if (safeName === 'acceptance.json' || safeName === 'technical-scope.json') {
        aliases.push(writeDeliveredContextFile(contextDir, safeName, doc.content, deliveredContextFiles));
      }
      manifestEntries.push({
        kind: 'doc',
        title: normalizedBasename(doc.name) || safeName,
        path: canonicalPath,
        summary: `${doc.content.length} chars`,
        ...(aliases.length > 0 ? { aliases } : {}),
      });
    }

    for (const item of evidence) {
      const safeName = uniqueSafeFileName(item.title, 'evidence.md', evidenceFileNames, '.md');
      const evidencePath = writeDeliveredContextFile(
        contextDir,
        join('evidence', safeName),
        renderEvidenceFile(item),
        deliveredContextFiles,
      );
      manifestEntries.push({
        kind: 'evidence',
        title: item.title,
        path: evidencePath,
        summary: `${item.kind} from ${item.sourceKey}${item.score !== undefined ? ` (score ${item.score})` : ''}`,
      });
    }

    const technicalScopeForMetadata = technicalScope ? technicalScopeSummary(technicalScope) : undefined;
    const repoContextConfig = resolveRepoContextConfig(workflowConfigForEnv);
    const repoContextEntries = collectRepoContext(config, repoContextConfig, technicalScope, selectedRepo.key);
    repoContextForOutput = repoContextMetadata(repoContextEntries);
    repoContextHashForOutput = repoContextHash(repoContextEntries);
    for (const entry of repoContextEntries) {
      const repoContextPath = writeDeliveredContextFile(
        contextDir,
        join('repo', `${sanitizeNamePart(entry.repoKey, 'repo')}.md`),
        `${renderRepoContext([entry])}\n`,
        deliveredContextFiles,
      );
      manifestEntries.push({
        kind: 'repo',
        title: entry.repoKey,
        path: repoContextPath,
        summary: `hash=${entry.hash} treeEntries=${entry.tree.length} indexedFiles=${entry.files.length}`,
      });
    }

    const manifestContent = formatJson({
      version: 1,
      files: manifestEntries,
    } satisfies DeliveredContextManifest);
    const manifestPath = writeDeliveredContextFile(
      contextDir,
      'manifest.json',
      manifestContent,
      deliveredContextFiles,
    );
    const runMetadata = {
      runId,
      workflow: run.workflow,
      repository: {
        key: selectedRepo.key,
        reason: selectedRepoReason,
      },
      technicalScope: technicalScopeForMetadata,
      repoContext: repoContextForOutput,
      repoContextHash: repoContextHashForOutput,
      workflowConfig: workflowConfigForEnv,
      agentProfile: agentProfileForEnv,
    };

    // Keep stable context first so resumes preserve the longest useful prompt prefix.
    const promptTemplate = profilePromptTemplate(agentProfileForEnv);
    const clarifyCapableRun = isClarifyCapableRun(run.workflow, agentProfileForEnv);
    const technicalScopePath = manifestEntries.find(entry => entry.kind === 'doc' && entry.title === 'technical-scope.json')?.path;
    const contextMdLines: string[] = [
      `# ${task.title}`,
      '',
      '## Task summary',
      '',
      `- Task key: ${task.key}`,
      `- Full task file: ${taskFilePath}`,
      `- Description: ${summarizeText(task.description, 500)}`,
      '',
      '## Direct instructions',
      '',
      promptTemplate ?? 'No direct profile prompt provided.',
      '',
      clarifyCapableRun
        ? `## Clarification protocol\n\n${renderClarificationProtocol()}`
        : undefined,
      '',
      '## Output contract',
      '',
      ...outputContractLines(workflowConfigForEnv),
      '',
      '## Consultable files',
      '',
      `- Manifest: ${manifestPath}`,
      ...manifestEntries.map((entry) => {
        const aliasSummary = entry.aliases && entry.aliases.length > 0
          ? ` aliases=${entry.aliases.join(', ')}`
          : '';
        return `- ${entry.kind}: ${entry.title} -> ${entry.path}${entry.summary ? ` (${entry.summary})` : ''}${aliasSummary}`;
      }),
      '',
      '## Evidence index',
      '',
      evidence.length === 0
        ? 'No gathered context evidence.'
        : evidence.map((item, index) => {
          const path = manifestEntries.filter(entry => entry.kind === 'evidence')[index]?.path ?? 'missing';
          return `- ${item.title} [${item.kind}] source=${item.sourceKey} provider=${item.provider}${item.score !== undefined ? ` score=${item.score}` : ''} file=${path}`;
        }).join('\n'),
      '',
      '## Technical scope',
      '',
      technicalScope
        ? `${JSON.stringify(technicalScopeSummary(technicalScope), null, 2)}\n- Full file: ${technicalScopePath ?? 'No technical scope file recorded.'}`
        : 'No technical scope provided.',
      '',
      '## Repo context index',
      '',
      repoContextEntries.length === 0
        ? 'No repo context configured.'
        : [
          `- Combined hash: ${repoContextHashForOutput}`,
          ...repoContextEntries.map((entry) => {
            const repoPath = manifestEntries.find(file => file.kind === 'repo' && file.title === entry.repoKey)?.path ?? 'missing';
            return `- ${entry.repoKey}: hash=${entry.hash} treeEntries=${entry.tree.length} indexedFiles=${entry.files.length} file=${repoPath}`;
          }),
        ].join('\n'),
      '',
      '## Conversation summary',
      '',
      comments.length === 0
        ? 'No comments yet.'
        : [
          `- Entries: ${comments.length}`,
          `- Full thread: ${conversationFilePath}`,
          ...comments.slice(-3).map((comment) => (
            `- ${comment.createdAt} ${comment.author}: ${summarizeText(comment.body, 180)}`
          )),
        ].join('\n'),
      '',
      '## Previous runs summary',
      '',
      workItem.previousRuns.length === 0
        ? 'No previous runs.'
        : [
          `- Entries: ${workItem.previousRuns.length}`,
          `- Full history: ${previousRunsFilePath}`,
          ...workItem.previousRuns.slice(-3).map((taskRun) => (
            `- ${taskRun.createdAt} ${taskRun.workflow} ${taskRun.status} worker=${taskRun.worker ?? 'unknown'}${taskRun.error ? ` error=${summarizeText(taskRun.error, 120)}` : ''}`
          )),
        ].join('\n'),
      '',
      '## Run metadata pointers',
      '',
      `- Run ID: ${runId}`,
      `- Workflow: ${run.workflow}`,
      `- Repository: ${selectedRepo.key} (${selectedRepoReason})`,
      `- Repo context hash: ${repoContextHashForOutput ?? 'none'}`,
      `- Run metadata JSON: .agentboard/run.json`,
      `- Workflow config and agent profile snapshot live in .agentboard/run.json`,
    ].filter((line): line is string => line !== undefined);
    const contextMdContent = contextMdLines.join('\n\n');
    contextMdPath = join(worktreeDir, '.agentboard', 'context.md');
    writeFileSync(contextMdPath, contextMdContent, 'utf8');
    writeFileSync(
      join(worktreeDir, '.agentboard', 'run.json'),
      formatJson(runMetadata),
      'utf8',
    );
    await api.recordRunDeliveredContext(runId, {
      worker: config.worker,
      renderedContext: contextMdContent,
      files: deliveredContextFiles,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    await api.finishRun(runId, {
      worker: config.worker,
      status: 'failed',
      error: `context preparation failed: ${msg}`,
    });
    await cleanupWorktree(selectedRepo, worktreeDir);
    await releaseRunTask(api, { projectId, taskKey, worker: config.worker });
    return;
  }

  const executionCfg = resolveWorkflowExecution(config, workflowCfg, agentProfileForEnv);

  // Build env vars for child process
  const childEnv: Record<string, string> = {
    ...process.env as Record<string, string>,
    AGENTBOARD_URL: config.url,
    AGENTBOARD_TOKEN: config.token,
    AGENTBOARD_WORKER: config.worker,
    AGENTBOARD_TASK: taskKey,
    AGENTBOARD_RUN: runId,
    AGENTBOARD_CONTEXT_FILE: contextMdPath,
    AGENTBOARD_REPO_KEY: selectedRepo.key,
    AGENTBOARD_REPO_PATH: selectedRepo.path,
    AGENTBOARD_REPO_REASON: selectedRepoReason,
    AGENTBOARD_TECHNICAL_SCOPE_FILE: technicalScope ? join(worktreeDir, '.agentboard', 'context', 'technical-scope.json') : '',
    AGENTBOARD_TECHNICAL_SCOPE_JSON: technicalScope ? JSON.stringify(technicalScopeSummary(technicalScope)) : '',
    AGENTBOARD_COMMAND_SOURCE: executionCfg.commandSource,
    AGENTBOARD_AGENT_EXECUTOR_KEY: executionCfg.agentExecutorKey ?? '',
    AGENTBOARD_WORKFLOW_CONFIG: JSON.stringify(workflowConfigForEnv),
    AGENTBOARD_AGENT_PROFILE: JSON.stringify(agentProfileForEnv),
  };

  const result = await runCommand({
    command: executionCfg.command,
    cwd: worktreeDir,
    env: childEnv,
    timeoutMs: (executionCfg.timeoutSeconds ?? config.timeoutSeconds) * 1000,
    graceMs: (executionCfg.graceSeconds ?? config.graceSeconds) * 1000,
    maxOutputBytes: executionCfg.maxOutputBytes ?? config.maxOutputBytes,
    signal,
  });

  const exitCode = result.exitCode;
  const stdoutTail = result.stdoutTail;
  const stderrTail = result.stderrTail;

  if (result.cancelled) {
    await api.finishRun(runId, {
      worker: config.worker,
      status: 'failed',
      error: 'cancelled by runner shutdown',
      output: {
        exit_code: exitCode,
        stdout_tail: stdoutTail,
        stderr_tail: stderrTail,
        truncated: result.truncated,
        timed_out: false,
        cancelled: true,
        repo_context: repoContextForOutput,
        repo_context_hash: repoContextHashForOutput,
      },
    });
    await cleanupWorktree(selectedRepo, worktreeDir);
    await releaseRunTask(api, { projectId, taskKey, worker: config.worker });
    return;
  }

  if (result.timedOut) {
    const seconds = executionCfg.timeoutSeconds ?? config.timeoutSeconds;
    await api.finishRun(runId, {
      worker: config.worker,
      status: 'failed',
      error: `timed out after ${seconds}s`,
      output: {
        exit_code: exitCode,
        stdout_tail: stdoutTail,
        stderr_tail: stderrTail,
        truncated: result.truncated,
        timed_out: true,
        cancelled: false,
        repo_context: repoContextForOutput,
        repo_context_hash: repoContextHashForOutput,
      },
    });
    await cleanupWorktree(selectedRepo, worktreeDir);
    await releaseRunTask(api, { projectId, taskKey, worker: config.worker });
    return;
  }

  const artifacts = collectArtifacts(worktreeDir);
  const usage = collectUsage(worktreeDir);
  const mutationPolicy = resolveMutationPolicy(run.workflow, executionCfg.mutationPolicy);
  const scopeGuardConfig = resolveScopeGuardConfig(workflowConfigForEnv);

  // Check for waiting-on-human file
  const waitingFile = join(worktreeDir, '.agentboard', 'waiting-on-human');
  const isWaiting = existsSync(waitingFile);

  let mutationViolations: string[];
  let scopeGuardResult: ScopeGuardResult | undefined;
  try {
    const worktreeChanges = await listWorktreeChanges(worktreeDir);
    mutationViolations = findMutationPolicyViolations(worktreeChanges, mutationPolicy);
    scopeGuardResult = evaluateScopeGuard(worktreeChanges, technicalScope, scopeGuardConfig, selectedRepo.key);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    await api.finishRun(runId, {
      worker: config.worker,
      status: 'failed',
      error: `mutation policy check failed: ${msg}`,
      artifacts,
      usage,
      output: {
        exit_code: exitCode,
        stdout_tail: stdoutTail,
        stderr_tail: stderrTail,
        truncated: result.truncated,
        timed_out: false,
        cancelled: false,
        mutation_policy: mutationPolicy,
        repo_context: repoContextForOutput,
        repo_context_hash: repoContextHashForOutput,
      },
    });
    await cleanupWorktree(selectedRepo, worktreeDir);
    await releaseRunTask(api, { projectId, taskKey, worker: config.worker });
    return;
  }

  if (mutationViolations.length > 0) {
    await api.finishRun(runId, {
      worker: config.worker,
      status: 'failed',
      error: `mutation policy '${mutationPolicy}' forbids changes outside allowed paths: ${mutationViolations.join(', ')}`,
      artifacts,
      usage,
      output: {
        exit_code: exitCode,
        stdout_tail: stdoutTail,
        stderr_tail: stderrTail,
        truncated: result.truncated,
        timed_out: false,
        cancelled: false,
        mutation_policy: mutationPolicy,
        mutation_policy_violations: mutationViolations,
        repo_context: repoContextForOutput,
        repo_context_hash: repoContextHashForOutput,
      },
    });
    await cleanupWorktree(selectedRepo, worktreeDir);
    await releaseRunTask(api, { projectId, taskKey, worker: config.worker });
    return;
  }

  const scopeGuardOutput = scopeGuardResult ? { scope_guard: scopeGuardResult } : {};
  if (scopeGuardResult?.status === 'warned') {
    console.warn(`[runner] scope guard warning for run ${runId}: ${scopeGuardResult.violations.map(v => v.path).join(', ')}`);
  }
  if (scopeGuardResult?.status === 'failed') {
    await api.finishRun(runId, {
      worker: config.worker,
      status: 'failed',
      error: `scope guard failed: changed paths outside technical scope: ${scopeGuardResult.violations.map(v => v.path).join(', ')}`,
      artifacts,
      usage,
      output: {
        exit_code: exitCode,
        stdout_tail: stdoutTail,
        stderr_tail: stderrTail,
        truncated: result.truncated,
        timed_out: false,
        cancelled: false,
        mutation_policy: mutationPolicy,
        repo_context: repoContextForOutput,
        repo_context_hash: repoContextHashForOutput,
        ...scopeGuardOutput,
      },
    });
    await cleanupWorktree(selectedRepo, worktreeDir);
    await releaseRunTask(api, { projectId, taskKey, worker: config.worker });
    return;
  }

  if (isWaiting) {
    let question: string;
    try {
      question = readFileSync(waitingFile, 'utf8').trim();
    } catch {
      question = '';
    }

    const finishResult = await finishRunWithFailureFallback(api, runId, {
      worker: config.worker,
      status: 'waiting_on_human',
      comments: question ? [{ body: question }] : [],
      artifacts,
      usage,
      output: {
        exit_code: exitCode,
        stdout_tail: stdoutTail,
        stderr_tail: stderrTail,
        truncated: result.truncated,
        timed_out: false,
        cancelled: false,
        mutation_policy: mutationPolicy,
        repo_context: repoContextForOutput,
        repo_context_hash: repoContextHashForOutput,
        ...scopeGuardOutput,
      },
    });
    await cleanupWorktree(selectedRepo, worktreeDir);
    if (finishResult === 'fallback_failed') {
      await releaseRunTaskBestEffort(api, { projectId, taskKey, worker: config.worker });
    }
    // Successful waiting_on_human releases lease server-side; skip explicit release.
    return;
  }

  if (exitCode === 0) {
    let verification: RunVerificationResult | undefined;
    verification = await runVerification({
      verifyCommand: executionCfg.verifyCommand,
      verifyTimeoutMs: (
        executionCfg.verifyTimeoutSeconds ??
        executionCfg.timeoutSeconds ??
        config.timeoutSeconds
      ) * 1000,
      graceMs: (executionCfg.graceSeconds ?? config.graceSeconds) * 1000,
      maxOutputBytes: executionCfg.maxOutputBytes ?? config.maxOutputBytes,
      cwd: worktreeDir,
      env: childEnv,
      contextDir: join(worktreeDir, '.agentboard', 'context'),
      selectedRepoKey: selectedRepo.key,
      repos: config.repos ?? [{ key: selectedRepo.key }],
      signal,
    });
    if (verification !== undefined) {
      verification = signVerificationResult(verification, config.verificationAttestation);
    }
    if (verification !== undefined) {
      if (!verification.passed) {
        await api.finishRun(runId, {
          worker: config.worker,
          status: 'failed',
          error: verification.timedOut
            ? 'verification timed out'
            : signal?.aborted
              ? 'cancelled by runner shutdown'
              : 'verification failed',
          artifacts,
          usage,
          verification,
          output: {
            exit_code: exitCode,
            stdout_tail: stdoutTail,
            stderr_tail: stderrTail,
            truncated: result.truncated,
            timed_out: false,
            cancelled: false,
            repo_context: repoContextForOutput,
            repo_context_hash: repoContextHashForOutput,
            ...scopeGuardOutput,
          },
        });
        await cleanupWorktree(selectedRepo, worktreeDir);
        await releaseRunTask(api, { projectId, taskKey, worker: config.worker });
        return;
      }
    }

    let head;
    if (mutationPolicy === 'code') {
      // Commit (rich message) + push the branch before reporting success, so the
      // server can open a PR for the pushed head. A push failure fails the run.
      try {
        const commitMessage = renderCommitMessage(selectedRepo.git.commitMessageTemplate, {
          taskKey,
          taskTitle,
          runId,
          workflow: run.workflow,
        });
        head = await commitAndPushBranch({
          worktreeDir,
          branch,
          baseBranch,
          baseRef,
          remote: selectedRepo.git.remote,
          message: commitMessage,
          push: selectedRepo.git.pushOnSuccess,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        await api.finishRun(runId, {
          worker: config.worker,
          status: 'failed',
          error: `commit/push failed: ${msg}`,
          artifacts,
          usage,
          ...(verification ? { verification } : {}),
          output: {
            exit_code: exitCode,
            stdout_tail: stdoutTail,
            stderr_tail: stderrTail,
            truncated: result.truncated,
            timed_out: false,
            cancelled: false,
            mutation_policy: mutationPolicy,
            repo_context: repoContextForOutput,
            repo_context_hash: repoContextHashForOutput,
            ...scopeGuardOutput,
          },
        });
        await cleanupWorktree(selectedRepo, worktreeDir);
        await releaseRunTask(api, { projectId, taskKey, worker: config.worker });
        return;
      }
    }

    await finishRunWithFailureFallback(api, runId, {
      worker: config.worker,
      status: 'succeeded',
      artifacts,
      usage,
      ...(head ? { head } : {}),
      ...(verification ? { verification } : {}),
      output: {
        exit_code: exitCode,
        stdout_tail: stdoutTail,
        stderr_tail: stderrTail,
        truncated: result.truncated,
        timed_out: false,
        cancelled: false,
        mutation_policy: mutationPolicy,
        repo_context: repoContextForOutput,
        repo_context_hash: repoContextHashForOutput,
        ...scopeGuardOutput,
        selected_repo: {
          key: selectedRepo.key,
          path: selectedRepo.path,
          reason: selectedRepoReason,
        },
        selected_agent_executor: executionCfg.agentExecutorKey
          ? {
            key: executionCfg.agentExecutorKey,
            source: executionCfg.commandSource,
          }
          : undefined,
      },
    });
    await cleanupWorktree(selectedRepo, worktreeDir);
    // Agent itself may have called done/move; release is best-effort
    await releaseRunTaskBestEffort(api, { projectId, taskKey, worker: config.worker });
  } else {
    await api.finishRun(runId, {
      worker: config.worker,
      status: 'failed',
      error: `exit code ${exitCode}`,
      artifacts,
      usage,
      output: {
        exit_code: exitCode,
        stdout_tail: stdoutTail,
        stderr_tail: stderrTail,
        truncated: result.truncated,
        timed_out: false,
        cancelled: false,
        repo_context: repoContextForOutput,
        repo_context_hash: repoContextHashForOutput,
        ...scopeGuardOutput,
      },
    });
    await cleanupWorktree(selectedRepo, worktreeDir);
    await releaseRunTask(api, { projectId, taskKey, worker: config.worker });
  }
}
