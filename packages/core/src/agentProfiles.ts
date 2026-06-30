import type {
  AgentExecutorType,
  AgentProfile,
  AgentProfileCapability,
  AgentProfileSnapshot,
  Db,
} from './types.js';
import { NotFoundError, ValidationError } from './errors.js';

type AgentProfileRow = {
  id: string;
  project_id: string;
  key: string;
  name: string;
  capability: string;
  capabilities?: AgentProfileCapability[] | unknown;
  executor_type: AgentExecutorType;
  executor_key: string;
  executor_config: Record<string, unknown>;
  prompt_template: string;
  model_config: Record<string, unknown>;
  enabled: boolean;
  created_at: Date;
  updated_at: Date;
};

export type AgentProfileInput = {
  key: string;
  name: string;
  capability: string;
  capabilities?: AgentProfileCapability[];
  executorType?: AgentExecutorType;
  executorKey?: string;
  executorConfig?: Record<string, unknown>;
  promptTemplate?: string;
  modelConfig?: Record<string, unknown>;
  enabled?: boolean;
};

export const DEFAULT_AGENT_PROFILES: AgentProfileInput[] = [
  {
    key: 'clarify',
    name: 'Clarify Agent',
    capability: 'clarify',
    capabilities: ['clarify'],
    executorType: 'remote_worker',
    promptTemplate:
      'Clarify by grilling the docs and code before you ask anything. Read the full work item, prior conversation, previous runs, context docs, and repo evidence; infer what can be inferred; challenge ambiguous terms; and only ask one blocking question at a time. If you ask, use waiting_on_human, include a recommended answer in the comment, and attach clarification-question-analysis.md explaining what you reviewed, what you inferred, why the question is not inferable, and why it blocks progress. If no question remains, attach the required clarify artifact with a concrete plan and succeed.',
  },
  {
    key: 'business-clarifier',
    name: 'Business Clarifier',
    capability: 'clarify',
    capabilities: ['clarify'],
    executorType: 'remote_worker',
    promptTemplate:
      'Clarify the business intent behind the work item, not AgentBoard mechanics. Before asking, review the task, conversation, previous runs, docs, and relevant repo/code evidence; infer what can be inferred; and challenge ambiguous product language. Ask exactly one blocking business question at a time only when it cannot be answered from the available evidence. The question comment must include a recommended answer. When you wait, attach clarification-question-analysis.md with reviewed sources, known facts, inferred answers, rejected interpretations, the blocking question, why it is not inferable, why it blocks, and the recommended answer. If no blocking question remains, attach refined-spec.md with sections for business objective, users/stakeholders, user stories, in scope, expected behavior, non-goals, acceptance criteria, business plan, inferred answers/evidence, assumptions, rejected interpretations, and residual risks/questions. If the original issue lacks user stories, expected behavior, or acceptance criteria, add concrete inferred versions to refined-spec.md instead of asking unless a genuinely blocking business decision is missing; then succeed.',
  },
  {
    key: 'technical-clarifier',
    name: 'Technical Clarifier',
    capability: 'clarify',
    capabilities: ['clarify'],
    executorType: 'remote_worker',
    promptTemplate:
      'Clarify the technical implementation path from refined-spec.md, task context, prior conversation, previous runs, docs, and repo/code evidence. Explore the existing code before asking, infer what can be inferred, and challenge ambiguous technical terms or scope. Ask exactly one blocking technical question at a time only when the answer is not recoverable from code, docs, or prior context. The question comment must include a recommended answer. When you wait, attach clarification-question-analysis.md with reviewed sources, known facts, inferred answers, rejected interpretations, the blocking question, why it is not inferable, why it blocks, and the recommended answer. If no blocking question remains, attach tech-spec.md with sections for implementation plan, components/paths, data/API/workflow changes, edge cases, verification plan, risks, inferred answers/evidence, assumptions, and rejected interpretations. Also attach acceptance.json using schemaVersion 2 with verifiable id/description/check criteria plus repo/cwd/scope when known, and technical-scope.json using schemaVersion 1 with affectedRepos, components, owners, reviewers, risks, noGoZones, verificationPlan entries referencing acceptance ids, and implementationNotes; then succeed.',
  },
  {
    key: 'claude-code',
    name: 'Claude Code',
    capability: 'implement',
    capabilities: ['implement', 'feature', 'bugfix', 'refactor', 'test'],
    executorType: 'remote_worker',
    executorKey: 'claude-code',
    executorConfig: { reference: true },
    promptTemplate:
      'Use the AgentBoard context file as the source of truth, make the requested code change in the worktree, write artifacts under .agentboard/artifacts, and leave verification to the runner.',
    modelConfig: { contextBudgetTokens: 120000 },
  },
  {
    key: 'codex-cli',
    name: 'Codex CLI',
    capability: 'implement',
    capabilities: ['implement', 'feature', 'bugfix', 'refactor', 'test'],
    executorType: 'remote_worker',
    executorKey: 'codex-cli',
    executorConfig: { reference: true },
    promptTemplate:
      'Use the AgentBoard context file as the source of truth, make the requested code change in the worktree, write artifacts under .agentboard/artifacts, and leave verification to the runner.',
    modelConfig: { contextBudgetTokens: 120000 },
  },
  {
    key: 'cursor-cli',
    name: 'Cursor CLI',
    capability: 'implement',
    capabilities: ['implement', 'feature', 'refactor'],
    executorType: 'remote_worker',
    executorKey: 'cursor-cli',
    executorConfig: { reference: true },
    promptTemplate:
      'Use the AgentBoard context file as the source of truth, make the requested code change in the worktree, write artifacts under .agentboard/artifacts, and leave verification to the runner.',
    modelConfig: { contextBudgetTokens: 120000 },
  },
  {
    key: 'openhands',
    name: 'OpenHands',
    capability: 'implement',
    capabilities: ['implement', 'feature', 'bugfix', 'test'],
    executorType: 'remote_worker',
    executorKey: 'openhands',
    executorConfig: { reference: true },
    promptTemplate:
      'Use the AgentBoard context file as the source of truth, make the requested code change in the worktree, write artifacts under .agentboard/artifacts, and leave verification to the runner.',
    modelConfig: { contextBudgetTokens: 120000 },
  },
];

export const REFERENCE_BYO_AGENT_PROFILE_KEYS = [
  'claude-code',
  'codex-cli',
  'cursor-cli',
  'openhands',
] as const;

export const AGENT_PROFILE_CAPABILITIES = [
  'clarify',
  'implement',
  'bugfix',
  'feature',
  'refactor',
  'test',
  'documentation',
  'review',
] as const satisfies readonly AgentProfileCapability[];

function normalizeKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) throw new ValidationError('agent profile key is required', ['agent profile key is required']);
  return trimmed;
}

function normalizeExecutorKey(key: string | undefined, executorType: AgentExecutorType): string {
  const trimmed = key?.trim();
  if (trimmed) return trimmed;
  return 'polling-worker';
}

function normalizeCapabilities(
  capabilities: AgentProfileInput['capabilities'] | unknown,
  fallbackCapability: string
): AgentProfileCapability[] {
  const raw = Array.isArray(capabilities) && capabilities.length > 0
    ? capabilities
    : [fallbackCapability];
  const allowed = new Set<string>(AGENT_PROFILE_CAPABILITIES);
  const normalized: AgentProfileCapability[] = [];
  const errors: string[] = [];
  for (const value of raw) {
    if (typeof value !== 'string' || !value.trim()) {
      errors.push('capabilities must contain non-empty strings');
      continue;
    }
    const capability = value.trim();
    if (!allowed.has(capability)) {
      errors.push(`unknown agent profile capability '${capability}'`);
      continue;
    }
    if (!normalized.includes(capability as AgentProfileCapability)) {
      normalized.push(capability as AgentProfileCapability);
    }
  }
  if (errors.length > 0) throw new ValidationError('invalid agent profile capabilities', errors);
  return normalized.length > 0 ? normalized : ['implement'];
}

function rowToAgentProfile(row: AgentProfileRow): AgentProfile {
  const capabilities = normalizeCapabilities(row.capabilities, row.capability);
  return {
    id: row.id,
    projectId: row.project_id,
    key: row.key,
    name: row.name,
    capability: row.capability,
    capabilities,
    executorType: row.executor_type,
    executorKey: row.executor_key,
    executorConfig: row.executor_config ?? {},
    promptTemplate: row.prompt_template,
    modelConfig: row.model_config ?? {},
    enabled: row.enabled,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function snapshotAgentProfile(profile: AgentProfile): AgentProfileSnapshot {
  return {
    id: profile.id,
    key: profile.key,
    name: profile.name,
    capability: profile.capability,
    capabilities: profile.capabilities,
    executorType: profile.executorType,
    executorKey: profile.executorKey,
    executorConfig: profile.executorConfig,
    promptTemplate: profile.promptTemplate,
    modelConfig: profile.modelConfig,
  };
}

export function fallbackAgentProfileSnapshot(workflow: string): AgentProfileSnapshot {
  return {
    id: null,
    key: workflow,
    name: workflow,
    capability: workflow,
    capabilities: ['implement'],
    executorType: 'remote_worker',
    executorKey: 'polling-worker',
    executorConfig: {},
    promptTemplate: '',
    modelConfig: {},
  };
}

export async function ensureDefaultAgentProfiles(db: Db, projectId: string): Promise<void> {
  for (const profile of DEFAULT_AGENT_PROFILES) {
    await db.query(
      `INSERT INTO agent_profiles (
         project_id, key, name, capability, capabilities, executor_type, executor_key, executor_config, prompt_template, model_config, enabled
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, true)
       ON CONFLICT (project_id, key) DO NOTHING`,
      [
        projectId,
        profile.key,
        profile.name,
        profile.capability,
        JSON.stringify(normalizeCapabilities(profile.capabilities, profile.capability)),
        profile.executorType ?? 'remote_worker',
        normalizeExecutorKey(profile.executorKey, profile.executorType ?? 'remote_worker'),
        JSON.stringify(profile.executorConfig ?? {}),
        profile.promptTemplate ?? '',
        JSON.stringify(profile.modelConfig ?? {}),
      ]
    );
  }
}

async function getProjectId(db: Db, projectIdOrSlug: string): Promise<string> {
  const res = await db.query<{ id: string }>(
    'SELECT id FROM projects WHERE id::text = $1 OR slug = $1',
    [projectIdOrSlug]
  );
  if (res.rows.length === 0) throw new NotFoundError(`Project '${projectIdOrSlug}' not found`);
  return res.rows[0]!.id;
}

export async function listAgentProfiles(db: Db, projectIdOrSlug: string): Promise<AgentProfile[]> {
  const projectId = await getProjectId(db, projectIdOrSlug);
  const res = await db.query<AgentProfileRow>(
    `SELECT * FROM agent_profiles
     WHERE project_id = $1
     ORDER BY capability, key`,
    [projectId]
  );
  return res.rows.map(rowToAgentProfile);
}

export async function createAgentProfile(
  db: Db,
  projectIdOrSlug: string,
  input: AgentProfileInput
): Promise<AgentProfile> {
  const projectId = await getProjectId(db, projectIdOrSlug);
  const key = normalizeKey(input.key);
  const name = input.name.trim();
  const capability = input.capability.trim();
  const executorType = input.executorType ?? 'remote_worker';
  const executorKey = normalizeExecutorKey(input.executorKey, executorType);
  const capabilities = normalizeCapabilities(input.capabilities, capability);
  if (!name) throw new ValidationError('agent profile name is required', ['agent profile name is required']);
  if (!capability) {
    throw new ValidationError('agent profile capability is required', ['agent profile capability is required']);
  }

  const res = await db.query<AgentProfileRow>(
    `INSERT INTO agent_profiles (
       project_id, key, name, capability, capabilities, executor_type, executor_key, executor_config, prompt_template, model_config, enabled
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING *`,
    [
      projectId,
      key,
      name,
      capability,
      JSON.stringify(capabilities),
      executorType,
      executorKey,
      JSON.stringify(input.executorConfig ?? {}),
      input.promptTemplate ?? '',
      JSON.stringify(input.modelConfig ?? {}),
      input.enabled ?? true,
    ]
  );
  return rowToAgentProfile(res.rows[0]!);
}

export async function updateAgentProfile(
  db: Db,
  projectIdOrSlug: string,
  profileId: string,
  input: Partial<AgentProfileInput>
): Promise<AgentProfile> {
  const projectId = await getProjectId(db, projectIdOrSlug);
  const current = await db.query<AgentProfileRow>(
    'SELECT * FROM agent_profiles WHERE project_id = $1 AND id = $2',
    [projectId, profileId]
  );
  if (current.rows.length === 0) throw new NotFoundError(`Agent profile '${profileId}' not found`);
  const existing = rowToAgentProfile(current.rows[0]!);

  const executorType = input.executorType ?? existing.executorType;
  const executorKey = input.executorKey !== undefined
    ? normalizeExecutorKey(input.executorKey, executorType)
    : input.executorType !== undefined
      ? normalizeExecutorKey(undefined, executorType)
      : existing.executorKey;

  const next = {
    key: input.key !== undefined ? normalizeKey(input.key) : existing.key,
    name: input.name !== undefined ? input.name.trim() : existing.name,
    capability: input.capability !== undefined ? input.capability.trim() : existing.capability,
    capabilities: input.capabilities !== undefined
      ? normalizeCapabilities(input.capabilities, input.capability ?? existing.capability)
      : existing.capabilities,
    executorType,
    executorKey,
    executorConfig: input.executorConfig ?? existing.executorConfig,
    promptTemplate: input.promptTemplate ?? existing.promptTemplate,
    modelConfig: input.modelConfig ?? existing.modelConfig,
    enabled: input.enabled ?? existing.enabled,
  };
  if (!next.name) throw new ValidationError('agent profile name is required', ['agent profile name is required']);
  if (!next.capability) {
    throw new ValidationError('agent profile capability is required', ['agent profile capability is required']);
  }

  const res = await db.query<AgentProfileRow>(
    `UPDATE agent_profiles
     SET key = $3,
         name = $4,
         capability = $5,
         capabilities = $6,
         executor_type = $7,
         executor_key = $8,
         executor_config = $9,
         prompt_template = $10,
         model_config = $11,
         enabled = $12,
         updated_at = now()
     WHERE project_id = $1 AND id = $2
     RETURNING *`,
    [
      projectId,
      profileId,
      next.key,
      next.name,
      next.capability,
      JSON.stringify(next.capabilities),
      next.executorType,
      next.executorKey,
      JSON.stringify(next.executorConfig),
      next.promptTemplate,
      JSON.stringify(next.modelConfig),
      next.enabled,
    ]
  );
  return rowToAgentProfile(res.rows[0]!);
}

export async function resolveAgentProfileForTask(
  db: Db,
  taskId: string,
  workflow: string,
  agentProfileKey?: string
): Promise<{ profileId: string | null; snapshot: AgentProfileSnapshot }> {
  const projectRes = await db.query<{ project_id: string }>(
    `SELECT project_id FROM tasks WHERE id = $1`,
    [taskId]
  );
  if (projectRes.rows.length === 0) {
    return { profileId: null, snapshot: fallbackAgentProfileSnapshot(workflow) };
  }

  const key = agentProfileKey?.trim() || workflow;
  const profileRes = await db.query<AgentProfileRow>(
    `SELECT *
     FROM agent_profiles
     WHERE project_id = $1 AND key = $2 AND enabled = true`,
    [projectRes.rows[0]!.project_id, key]
  );
  if (profileRes.rows.length === 0) {
    return { profileId: null, snapshot: fallbackAgentProfileSnapshot(workflow) };
  }
  const profile = rowToAgentProfile(profileRes.rows[0]!);
  return { profileId: profile.id, snapshot: snapshotAgentProfile(profile) };
}
