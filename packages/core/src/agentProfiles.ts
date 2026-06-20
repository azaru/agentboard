import type { AgentExecutorType, AgentProfile, AgentProfileSnapshot, Db } from './types.js';
import { NotFoundError, ValidationError } from './errors.js';

type AgentProfileRow = {
  id: string;
  project_id: string;
  key: string;
  name: string;
  capability: string;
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
  executorType?: AgentExecutorType;
  executorKey?: string;
  executorConfig?: Record<string, unknown>;
  promptTemplate?: string;
  modelConfig?: Record<string, unknown>;
  enabled?: boolean;
};

const DEFAULT_PROFILES: AgentProfileInput[] = [
  {
    key: 'clarify',
    name: 'Clarify Agent',
    capability: 'clarify',
    executorType: 'remote_worker',
    promptTemplate:
      'Read the full work item, prior conversation, previous runs, and context docs. Ask blocking questions with waiting_on_human or attach the requested clarification artifact and succeed.',
  },
  {
    key: 'business-clarifier',
    name: 'Business Clarifier',
    capability: 'clarify',
    executorType: 'remote_worker',
    promptTemplate:
      'Clarify business intent. Review task, conversation, previous runs, and context docs before asking. If blocked, ask concise business questions and wait. If clear, attach refined-spec.md and succeed.',
  },
  {
    key: 'technical-clarifier',
    name: 'Technical Clarifier',
    capability: 'clarify',
    executorType: 'remote_worker',
    promptTemplate:
      'Clarify technical decisions. Review refined-spec.md, task, conversation, previous runs, and context docs before asking. If blocked, ask concise technical questions and wait. If clear, attach tech-spec.md and succeed.',
  },
];

function normalizeKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) throw new ValidationError('agent profile key is required', ['agent profile key is required']);
  return trimmed;
}

function normalizeExecutorKey(key: string | undefined, executorType: AgentExecutorType): string {
  const trimmed = key?.trim();
  if (trimmed) return trimmed;
  return executorType === 'remote_worker' ? 'polling-worker' : executorType;
}

function rowToAgentProfile(row: AgentProfileRow): AgentProfile {
  return {
    id: row.id,
    projectId: row.project_id,
    key: row.key,
    name: row.name,
    capability: row.capability,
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
    executorType: 'remote_worker',
    executorKey: 'polling-worker',
    executorConfig: {},
    promptTemplate: '',
    modelConfig: {},
  };
}

export async function ensureDefaultAgentProfiles(db: Db, projectId: string): Promise<void> {
  for (const profile of DEFAULT_PROFILES) {
    await db.query(
      `INSERT INTO agent_profiles (
         project_id, key, name, capability, executor_type, executor_key, executor_config, prompt_template, model_config, enabled
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, true)
       ON CONFLICT (project_id, key) DO NOTHING`,
      [
        projectId,
        profile.key,
        profile.name,
        profile.capability,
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
  if (!name) throw new ValidationError('agent profile name is required', ['agent profile name is required']);
  if (!capability) {
    throw new ValidationError('agent profile capability is required', ['agent profile capability is required']);
  }

  const res = await db.query<AgentProfileRow>(
    `INSERT INTO agent_profiles (
       project_id, key, name, capability, executor_type, executor_key, executor_config, prompt_template, model_config, enabled
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING *`,
    [
      projectId,
      key,
      name,
      capability,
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
         executor_type = $6,
         executor_key = $7,
         executor_config = $8,
         prompt_template = $9,
         model_config = $10,
         enabled = $11,
         updated_at = now()
     WHERE project_id = $1 AND id = $2
     RETURNING *`,
    [
      projectId,
      profileId,
      next.key,
      next.name,
      next.capability,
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
    `SELECT p.id AS project_id
     FROM tasks t
     JOIN projects p ON p.board_id = t.board_id
     WHERE t.id = $1`,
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
