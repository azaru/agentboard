import { createHash } from 'node:crypto';
import {
  appendEvent,
} from '../events.js';
import {
  getProjectIntegrationCredentials,
  listEnabledProjectIntegrationsByProvider,
} from '../projects.js';
import {
  getContextEvidenceCache,
  setContextEvidenceCache,
} from '../contextEvidenceCache.js';
import { listDesignDecisions } from '../designDecisions.js';
import { searchDocumentation } from '../documentation.js';
import type {
  AdapterRuntime,
  CapabilityAdapter,
} from '../adapters.js';
import type {
  Comment,
  ContextDoc,
  ContextEvidence,
  Db,
  EnabledProjectIntegration,
  Run,
  Task,
} from '../types.js';

const DEFAULT_CONTEXT_LIMIT = 5;
const MAX_CONTEXT_LIMIT = 20;
const MAX_EVIDENCE_CONTENT_CHARS = 8000;
const DEFAULT_CACHE_TTL_SECONDS = 60;

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function uniqueStrings(values: unknown[]): string[] {
  return [...new Set(values.filter((value): value is string =>
    typeof value === 'string' && value.trim().length > 0
  ).map(value => value.trim()))];
}

export function contextSourcesForWorkflow(workflowConfig: unknown): string[] {
  const config = asRecord(workflowConfig);
  return uniqueStrings(Array.isArray(config['context_sources']) ? config['context_sources'] : []);
}

export function isBuiltInContextSource(source: string): boolean {
  return source === 'task.description' || source.startsWith('context.');
}

function numericConfig(config: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = config[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return undefined;
}

function limitForSource(source: string, workflowConfig: unknown): number {
  const config = asRecord(workflowConfig);
  const configured = source === 'project.decisions'
    ? numericConfig(config, ['decision_limit', 'decisionLimit', 'context_limit', 'contextLimit'])
    : source === 'project.docs'
    ? numericConfig(config, ['documentation_limit', 'documentationLimit', 'context_limit', 'contextLimit'])
    : numericConfig(config, ['context_limit', 'contextLimit']);
  return Math.min(Math.max(configured ?? DEFAULT_CONTEXT_LIMIT, 1), MAX_CONTEXT_LIMIT);
}

function decisionAreasForWorkflow(workflowConfig: unknown, extraAreas: string[] = []): string[] {
  const config = asRecord(workflowConfig);
  return uniqueStrings([
    ...(Array.isArray(config['decision_areas']) ? config['decision_areas'] : []),
    ...(Array.isArray(config['decisionAreas']) ? config['decisionAreas'] : []),
    ...extraAreas,
  ]);
}

function queryForWorkItem(task: Task, comments: Array<{ body: string }>): string {
  return [
    task.title,
    task.description,
    ...comments.slice(-5).map(comment => comment.body),
  ].filter(Boolean).join('\n');
}

type SimilarTaskRow = {
  id: string;
  key: string;
  title: string;
  description: string;
  state: string;
  created_at: Date;
  updated_at: Date;
  score: number;
};

type ContextDocRow = {
  name: string;
  version: number;
  content: string;
  created_by: string;
  created_at: Date;
};

function doneStateFromConfig(config: unknown): string {
  const record = asRecord(config);
  return typeof record['doneState'] === 'string' && record['doneState'].trim()
    ? record['doneState']
    : 'done';
}

function queryPatterns(query: string): string[] {
  const terms = query
    .split(/[^a-zA-Z0-9áéíóúüñÁÉÍÓÚÜÑ]+/)
    .filter(term => term.length > 2)
    .slice(0, 12);
  return terms.length > 0 ? terms.map(term => `%${term}%`) : ['%%'];
}

async function latestContextDocs(db: Db, taskId: string): Promise<ContextDoc[]> {
  const res = await db.query<ContextDocRow>(
    `SELECT name, version, content, created_by, created_at
     FROM context_docs
     WHERE task_id = $1
       AND version = (
         SELECT max(version)
         FROM context_docs latest
         WHERE latest.task_id = context_docs.task_id
           AND latest.name = context_docs.name
       )
     ORDER BY name`,
    [taskId]
  );
  return res.rows.map(row => ({
    name: row.name,
    version: row.version,
    content: row.content,
    createdBy: row.created_by,
    createdAt: row.created_at,
  }));
}

function renderSimilarTask(row: SimilarTaskRow, docs: ContextDoc[]): string {
  const lines = [
    `Task: ${row.key}`,
    `State: ${row.state}`,
    `Updated: ${row.updated_at.toISOString()}`,
    '',
    row.description || 'No description.',
  ];
  if (docs.length > 0) {
    lines.push('', 'Context docs:');
    for (const doc of docs) {
      lines.push('', `## ${doc.name} v${doc.version}`, doc.content);
    }
  }
  return lines.join('\n');
}

async function findSimilarTasks(input: {
  db: Db;
  task: Task;
  query: string;
  limit: number;
}): Promise<ContextEvidence[]> {
  const workflowRes = await input.db.query<{ config: unknown }>(
    'SELECT config FROM project_workflow WHERE project_id = $1',
    [input.task.projectId]
  );
  const doneState = doneStateFromConfig(workflowRes.rows[0]?.config);
  const patterns = queryPatterns(input.query);

  const matched = await input.db.query<SimilarTaskRow>(
    `SELECT id, key, title, description, state, created_at, updated_at,
            CASE
              WHEN title ILIKE ANY($4) THEN 1::float
              WHEN description ILIKE ANY($4) THEN 0.5::float
              ELSE 0.01::float
            END AS score
     FROM tasks
     WHERE project_id = $1
       AND id <> $2
       AND state = $3
       AND external_deleted_at IS NULL
       AND (title ILIKE ANY($4) OR description ILIKE ANY($4))
     ORDER BY score DESC, updated_at DESC
     LIMIT $5`,
    [input.task.projectId, input.task.id, doneState, patterns, input.limit]
  );

  const rows = matched.rows.length > 0
    ? matched.rows
    : (await input.db.query<SimilarTaskRow>(
      `SELECT id, key, title, description, state, created_at, updated_at, 0.01::float AS score
       FROM tasks
       WHERE project_id = $1
         AND id <> $2
         AND state = $3
         AND external_deleted_at IS NULL
       ORDER BY updated_at DESC
       LIMIT $4`,
      [input.task.projectId, input.task.id, doneState, input.limit]
    )).rows;

  const evidence: ContextEvidence[] = [];
  for (const row of rows) {
    const docs = await latestContextDocs(input.db, row.id);
    evidence.push({
      sourceKey: 'similar_tasks',
      provider: 'agentboard-context',
      kind: 'task',
      id: row.id,
      title: `${row.key}: ${row.title}`,
      content: renderSimilarTask(row, docs),
      score: row.score,
      metadata: {
        taskKey: row.key,
        state: row.state,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
        contextDocNames: docs.map(doc => doc.name),
      },
    });
  }
  return evidence;
}

function truncateEvidence(evidence: ContextEvidence): ContextEvidence {
  if (evidence.content.length <= MAX_EVIDENCE_CONTENT_CHARS) return evidence;
  return {
    ...evidence,
    content: evidence.content.slice(0, MAX_EVIDENCE_CONTENT_CHARS),
    metadata: {
      ...(evidence.metadata ?? {}),
      truncated: true,
      originalLength: evidence.content.length,
    },
  };
}

function hashInput(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function cacheHashForGather(input: {
  source: string;
  query: string;
  limit: number;
  workflowConfig: unknown;
  agentProfileSnapshot: unknown;
}): string {
  return hashInput(input);
}

function sourcesForWorkflow(workflowConfig: unknown, extraSources: string[] = []): string[] {
  return uniqueStrings([...contextSourcesForWorkflow(workflowConfig), ...extraSources])
    .filter(source => !isBuiltInContextSource(source));
}

function supportsSource(
  source: string,
  adapter: CapabilityAdapter,
  integration: EnabledProjectIntegration | null,
  workflowConfig: unknown
): boolean {
  const capability = adapter.capabilities.contextSources;
  if (!capability) return false;
  if (capability.sourceKeys.includes(source)) return true;
  return capability.supports?.({ source, integration, workflowConfig }) ?? false;
}

function buildRuntime(input: {
  db: Db;
  projectId: string;
}): AdapterRuntime {
  return {
    docs: {
      search: ({ projectId, query, limit }) => searchDocumentation(input.db, projectId, { query, limit }),
    },
    tasks: {
      findSimilar: async ({ task, query, limit }) =>
        findSimilarTasks({ db: input.db, task, query, limit }),
    },
    decisions: {
      search: async ({ projectId, query, areas, status, limit }) => {
        const decisions = new Map<string, Awaited<ReturnType<typeof listDesignDecisions>>[number]>();
        if (areas && areas.length > 0) {
          for (const area of areas) {
            for (const decision of await listDesignDecisions(input.db, projectId, { query, area, status, limit })) {
              decisions.set(decision.id, decision);
            }
          }
          return [...decisions.values()].slice(0, limit ?? 50);
        }
        return listDesignDecisions(input.db, projectId, { query, status, limit });
      },
    },
    events: {
      append: event => appendEvent(input.db, event),
    },
    credentials: {
      get: integrationId => getProjectIntegrationCredentials(input.db, integrationId),
    },
    cache: {
      get: async (cacheInput) => {
        const entry = await getContextEvidenceCache(input.db, cacheInput);
        return entry?.evidence ?? null;
      },
      set: async (cacheInput) => {
        await setContextEvidenceCache(input.db, cacheInput);
      },
    },
  };
}

export async function gatherContextEvidence(input: {
  db: Db;
  projectId: string;
  actor: string;
  task: Task;
  run: Run;
  workflowConfig: unknown;
  agentProfileSnapshot: unknown;
  contextDocs: ContextDoc[];
  comments: Comment[];
  previousRuns: Run[];
  contextAdapters: CapabilityAdapter[];
  extraSources?: string[];
  decisionAreas?: string[];
}): Promise<ContextEvidence[]> {
  const sources = sourcesForWorkflow(input.workflowConfig, input.extraSources);
  const evidence: ContextEvidence[] = [];
  const query = queryForWorkItem(input.task, input.comments);
  const runtime = buildRuntime({ db: input.db, projectId: input.projectId });

  for (const source of sources) {
    const limit = limitForSource(source, input.workflowConfig);
    let sourceHandled = false;
    for (const adapter of input.contextAdapters) {
      const capability = adapter.capabilities.contextSources;
      if (!capability) continue;

      if (adapter.supportsProjectIntegration) {
        const integrations = (await listEnabledProjectIntegrationsByProvider(input.db, adapter.provider))
          .filter(integration => integration.project.id === input.projectId);
        for (const integration of integrations) {
          if (!supportsSource(source, adapter, integration, input.workflowConfig)) continue;
          sourceHandled = true;
          const started = Date.now();
          try {
            const credentials = await getProjectIntegrationCredentials(input.db, integration.id);
            const contentHash = cacheHashForGather({
              source,
              query,
              limit,
              workflowConfig: input.workflowConfig,
              agentProfileSnapshot: input.agentProfileSnapshot,
            });
            const cached = await runtime.cache.get({
              projectId: input.projectId,
              sourceKey: source,
              subjectType: 'task',
              subjectId: input.task.id,
              provider: adapter.provider,
              contentHash,
            });
            if (cached) {
              evidence.push(...cached);
              await appendEvent(input.db, {
                type: 'context.gathered',
                projectId: input.task.projectId,
                taskId: input.task.id,
                runId: input.run.id,
                actor: input.actor,
                payload: {
                  source,
                  provider: adapter.provider,
                  integrationId: integration.id,
                  count: cached.length,
                  cached: true,
                  durationMs: Date.now() - started,
                },
              });
              continue;
            }
            const gathered = await capability.gather({
              runtime,
              projectId: input.projectId,
              task: input.task,
              run: input.run,
              source,
              query,
              limit,
              workflowConfig: input.workflowConfig,
              agentProfileSnapshot: input.agentProfileSnapshot,
              contextDocs: input.contextDocs,
              comments: input.comments,
              previousRuns: input.previousRuns,
              integration,
              credentials,
            });
            const truncated = gathered.map(truncateEvidence);
            evidence.push(...truncated);
            await runtime.cache.set({
              projectId: input.projectId,
              sourceKey: source,
              subjectType: 'task',
              subjectId: input.task.id,
              provider: adapter.provider,
              contentHash,
              evidence: truncated,
              ttlSeconds: DEFAULT_CACHE_TTL_SECONDS,
              metadata: { integrationId: integration.id },
            });
            await appendEvent(input.db, {
              type: 'context.gathered',
              projectId: input.task.projectId,
              taskId: input.task.id,
              runId: input.run.id,
              actor: input.actor,
              payload: {
                source,
                provider: adapter.provider,
                integrationId: integration.id,
                count: truncated.length,
                cached: false,
                durationMs: Date.now() - started,
              },
            });
          } catch (err: unknown) {
            await appendEvent(input.db, {
              type: 'context.gather_failed',
              projectId: input.task.projectId,
              taskId: input.task.id,
              runId: input.run.id,
              actor: input.actor,
              payload: {
                source,
                provider: adapter.provider,
                integrationId: integration.id,
                error: err instanceof Error ? err.message : String(err),
                durationMs: Date.now() - started,
              },
            });
          }
        }
        continue;
      }

      if (!supportsSource(source, adapter, null, input.workflowConfig)) continue;
      sourceHandled = true;
      const started = Date.now();
      try {
        const contentHash = cacheHashForGather({
          source,
          query,
          limit,
          workflowConfig: input.workflowConfig,
          agentProfileSnapshot: input.agentProfileSnapshot,
        });
        const cached = await runtime.cache.get({
          projectId: input.projectId,
          sourceKey: source,
          subjectType: 'task',
          subjectId: input.task.id,
          provider: adapter.provider,
          contentHash,
        });
        if (cached) {
          evidence.push(...cached);
          await appendEvent(input.db, {
            type: 'context.gathered',
            projectId: input.task.projectId,
            taskId: input.task.id,
            runId: input.run.id,
            actor: input.actor,
            payload: {
              source,
              provider: adapter.provider,
              count: cached.length,
              cached: true,
              durationMs: Date.now() - started,
            },
          });
          continue;
        }
        const gathered = await capability.gather({
          runtime,
          projectId: input.projectId,
          task: input.task,
          run: input.run,
          source,
          query,
          limit,
          workflowConfig: input.workflowConfig,
          agentProfileSnapshot: input.agentProfileSnapshot,
          contextDocs: input.contextDocs,
          comments: input.comments,
          previousRuns: input.previousRuns,
          integration: null,
          credentials: null,
        });
        const truncated = gathered.map(truncateEvidence);
        evidence.push(...truncated);
        await runtime.cache.set({
          projectId: input.projectId,
          sourceKey: source,
          subjectType: 'task',
          subjectId: input.task.id,
          provider: adapter.provider,
          contentHash,
          evidence: truncated,
          ttlSeconds: DEFAULT_CACHE_TTL_SECONDS,
        });
        await appendEvent(input.db, {
          type: 'context.gathered',
          projectId: input.task.projectId,
          taskId: input.task.id,
          runId: input.run.id,
          actor: input.actor,
          payload: {
            source,
            provider: adapter.provider,
            count: truncated.length,
            cached: false,
            durationMs: Date.now() - started,
          },
        });
      } catch (err: unknown) {
        await appendEvent(input.db, {
          type: 'context.gather_failed',
          projectId: input.task.projectId,
          taskId: input.task.id,
          runId: input.run.id,
          actor: input.actor,
          payload: {
            source,
            provider: adapter.provider,
            error: err instanceof Error ? err.message : String(err),
            durationMs: Date.now() - started,
          },
        });
      }
    }
    if (!sourceHandled) {
      await appendEvent(input.db, {
        type: 'context.precompute_missing',
        projectId: input.task.projectId,
        taskId: input.task.id,
        runId: input.run.id,
        actor: input.actor,
        payload: { source, projectId: input.projectId },
      });
    }
  }

  const decisionEvidence = evidence.filter(item => item.kind === 'decision');
  if (decisionEvidence.length > 0) {
    await appendEvent(input.db, {
      type: 'decision.evidence_attached',
      projectId: input.task.projectId,
      taskId: input.task.id,
      runId: input.run.id,
      actor: input.actor,
      payload: {
        count: decisionEvidence.length,
        keys: decisionEvidence.map(item => item.metadata?.['key']).filter(Boolean),
      },
    });
  }

  for (const area of decisionAreasForWorkflow(input.workflowConfig, input.decisionAreas)) {
    const accepted = await listDesignDecisions(input.db, input.projectId, {
      area,
      status: 'accepted',
      limit: 1,
    });
    if (accepted.length === 0) {
      await appendEvent(input.db, {
        type: 'decision.check_warning',
        projectId: input.task.projectId,
        taskId: input.task.id,
        runId: input.run.id,
        actor: input.actor,
        payload: { area, reason: 'No accepted design decision covers this area' },
      });
    }
  }

  return evidence;
}

export function documentationFromEvidence(evidence: ContextEvidence[]): Array<{
  id: string;
  title: string;
  url: string;
  spaceKey: string;
  score: number;
  content: string;
}> {
  return evidence
    .filter(item => item.kind === 'documentation')
    .map(item => ({
      id: item.id ?? '',
      title: item.title,
      url: item.url ?? '',
      spaceKey: typeof item.metadata?.['spaceKey'] === 'string' ? item.metadata['spaceKey'] : '',
      score: item.score ?? 0,
      content: item.content,
    }));
}
