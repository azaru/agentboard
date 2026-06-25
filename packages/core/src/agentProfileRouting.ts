import type { AgentProfileRouting, WorkflowConfig } from './config.js';
import type { Db, Task } from './types.js';

export type AgentProfileRoutingDecision = {
  agentProfileKey: string | undefined;
  reason: 'explicit' | 'task_type' | 'fallback' | 'none';
  taskType: string | null;
  ruleIndex?: number;
};

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim().toLowerCase() : undefined;
}

export function inferTaskType(task: Pick<Task, 'title' | 'description'>, workflowConfig: unknown): string | null {
  const cfg = asRecord(workflowConfig);
  const explicit = stringValue(cfg['task_type']) ?? stringValue(cfg['taskType']) ?? stringValue(cfg['type']) ?? stringValue(cfg['kind']);
  if (explicit) return explicit;

  const haystack = `${task.title}\n${task.description}`.toLowerCase();
  const prefix = haystack.match(/^\s*(?:\[|\()?([a-z][a-z0-9_-]{1,32})(?:\]|\)|:)/);
  if (prefix?.[1]) return prefix[1];
  if (/\bbug\b|\bfix\b|\bdefect\b|\bregression\b/.test(haystack)) return 'bug';
  if (/\bfeature\b|\brequest\b|\badd\b|\bimplement\b/.test(haystack)) return 'feature';
  return null;
}

export function selectAgentProfileByRouting(input: {
  routing?: AgentProfileRouting;
  fallbackAgentProfile?: string;
  task: Pick<Task, 'title' | 'description'>;
  workflowConfig?: unknown;
}): AgentProfileRoutingDecision {
  const taskType = inferTaskType(input.task, input.workflowConfig);
  for (const [index, rule] of (input.routing?.rules ?? []).entries()) {
    const candidates = [
      ...(rule.taskType ? [rule.taskType] : []),
      ...(rule.taskTypes ?? []),
    ].map(value => value.trim().toLowerCase()).filter(Boolean);
    if (taskType && candidates.includes(taskType)) {
      return {
        agentProfileKey: rule.agentProfile,
        reason: 'task_type',
        taskType,
        ruleIndex: index,
      };
    }
  }

  const fallback = input.routing?.fallbackAgentProfile ?? input.fallbackAgentProfile;
  if (fallback) {
    return {
      agentProfileKey: fallback,
      reason: 'fallback',
      taskType,
    };
  }

  return {
    agentProfileKey: undefined,
    reason: 'none',
    taskType,
  };
}

export async function loadStateAgentProfileRouting(
  db: Db,
  input: { projectId: string; state: string },
): Promise<{ routing?: AgentProfileRouting; fallbackAgentProfile?: string }> {
  const res = await db.query<{ config: WorkflowConfig }>(
    'SELECT config FROM project_workflow WHERE project_id = $1',
    [input.projectId]
  );
  const state = res.rows[0]?.config?.states?.[input.state];
  return {
    routing: state?.onEnter?.agentProfileRouting,
    fallbackAgentProfile: state?.onEnter?.agentProfile,
  };
}
