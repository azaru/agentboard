import type pg from 'pg';
import {
  enqueueDocumentationPublishJob,
  getDocumentationDocumentByPublishKey,
} from '../documentation.js';
import {
  getDesignDecision,
  listDesignDecisions,
  setDecisionConfluencePublishKey,
} from '../designDecisions.js';
import { listEnabledProjectIntegrationsByProvider } from '../projects.js';
import {
  type Db,
  type DesignDecision,
  type EnabledProjectIntegration,
} from '../types.js';
import { withTransaction } from '../db.js';
import { ValidationError } from '../errors.js';

const ADR_INDEX_PUBLISH_KEY = 'docs:agentboard:adr-decisions';

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function stringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map(item => typeof item === 'string' ? item.trim() : '').filter(Boolean);
  }
  if (typeof value === 'string') {
    return value.split(',').map(item => item.trim()).filter(Boolean);
  }
  return [];
}

function publishConfig(integration: EnabledProjectIntegration): {
  spaceKey: string;
  decisionsParentId: string;
  labels: string[];
} {
  const config = asRecord(integration.config);
  const publish = asRecord(config['publish']);
  const parents = asRecord(publish['parents']);
  const spaceKey = typeof publish['spaceKey'] === 'string' && publish['spaceKey'].trim()
    ? publish['spaceKey'].trim()
    : undefined;
  if (!spaceKey) {
    throw new ValidationError('Confluence publish spaceKey is required', ['Confluence publish spaceKey is required']);
  }
  const decisionsParentId = typeof parents['decisions'] === 'string' && parents['decisions'].trim()
    ? parents['decisions'].trim()
    : undefined;
  if (!decisionsParentId) {
    throw new ValidationError(
      'Confluence publish.parents.decisions is required',
      ['Confluence publish.parents.decisions is required']
    );
  }
  return {
    spaceKey,
    decisionsParentId,
    labels: stringArray(publish['labels']),
  };
}

function decisionPublishKey(decisionKey: string): string {
  return `docs:agentboard:adr:${decisionKey}`;
}

function renderDecisionMarkdown(decision: DesignDecision): string {
  return `ADR - ${decision.key} - ${decision.title}

Owner: AgentBoard core team
Audience: Ingeniería, producto y agentes
Status: ${decision.status}
Decision type: ${decision.decisionType}
Areas: ${decision.areaKeys.join(', ') || 'none'}
Decided at: ${decision.decidedAt?.toISOString() ?? 'pending'}
Last verified at: ${decision.lastVerifiedAt?.toISOString() ?? 'not verified'}

# ${decision.title}

## Context

${decision.context || 'No context recorded.'}

## Decision

${decision.decision || 'No decision recorded.'}

## Consequences

${decision.consequences || 'No consequences recorded.'}

## Constraints

${decision.constraints || 'No constraints recorded.'}

## Source links

${decision.sourceLinks.length > 0 ? decision.sourceLinks.map(link => `- ${link}`).join('\n') : '- none'}
`;
}

function renderDecisionIndexMarkdown(decisions: DesignDecision[]): string {
  const accepted = decisions.filter(decision => decision.status === 'accepted');
  const nonAccepted = decisions.filter(decision => decision.status !== 'accepted');
  return `90 - ADR / decisiones

Owner: AgentBoard core team
Audience: Ingeniería y agentes que evalúan cambios estructurales
Status: current
Last verified against: ${new Date().toISOString().slice(0, 10)}
Source evidence: design_decisions table; Confluence ADR pages.
Agent notes: Las decisiones canónicas viven en Postgres. Esta página es índice humano y de búsqueda.

# ADR / decisiones

## Decisiones vigentes

${accepted.length > 0
    ? accepted.map(decision => `- ${decision.key}: ${decision.title} (${decision.areaKeys.join(', ') || 'no areas'})`).join('\n')
    : '- No accepted decisions recorded.'}

## Otras decisiones

${nonAccepted.length > 0
    ? nonAccepted.map(decision => `- ${decision.key}: ${decision.title} [${decision.status}]`).join('\n')
    : '- No proposed, superseded or deprecated decisions recorded.'}

## Regla para futuras decisiones

Si cambia un contrato público, schema, workflow o capability adapter, crear o actualizar una ADR atómica y publicarla en Confluence.
`;
}

export async function publishDesignDecision(
  db: Db,
  projectId: string,
  key: string,
  actor: string,
): Promise<{
  decision: DesignDecision;
  integration: EnabledProjectIntegration;
  publishJobs: Array<{ provider: string; integrationId: string }>;
}> {
  const publish = async (tx: pg.PoolClient) => {
    const decision = await getDesignDecision(tx, projectId, key);
    if (!decision) {
      throw new ValidationError(`Design decision '${key}' not found`, [`Design decision '${key}' not found`]);
    }

    const integration = (await listEnabledProjectIntegrationsByProvider(tx, 'confluence'))
      .find(candidate => candidate.project.id === projectId);
    if (!integration) {
      throw new ValidationError('No enabled Confluence integration for project', ['No enabled Confluence integration for project']);
    }
    const config = publishConfig(integration);
    const indexDoc = await getDocumentationDocumentByPublishKey(tx, projectId, ADR_INDEX_PUBLISH_KEY);
    const publishKey = decisionPublishKey(decision.key);

    await enqueueDocumentationPublishJob(tx, {
      projectId,
      integrationId: integration.id,
      artifactName: `${decision.key}.md`,
      artifactContent: renderDecisionMarkdown(decision),
      artifactMimeType: 'text/markdown',
      publishKey,
      title: `ADR - ${decision.key} - ${decision.title}`,
      spaceKey: indexDoc?.spaceKey ?? config.spaceKey,
      parentId: config.decisionsParentId,
      labels: [...new Set(['agentboard', 'current', 'adr', ...config.labels, ...decision.areaKeys])],
    });

    const decisions = await listDesignDecisions(tx, projectId, { limit: 100 });
    await enqueueDocumentationPublishJob(tx, {
      projectId,
      integrationId: integration.id,
      artifactName: 'adr-index.md',
      artifactContent: renderDecisionIndexMarkdown(decisions),
      artifactMimeType: 'text/markdown',
      publishKey: ADR_INDEX_PUBLISH_KEY,
      title: '90 - ADR / decisiones',
      spaceKey: indexDoc?.spaceKey ?? config.spaceKey,
      parentId: config.decisionsParentId,
      labels: [...new Set(['agentboard', 'current', 'adr', ...config.labels])],
    });

    const updatedDecision = await setDecisionConfluencePublishKey(tx, projectId, key, publishKey, actor);

    return {
      decision: updatedDecision,
      integration,
      publishJobs: [{ provider: 'confluence', integrationId: integration.id }],
    };
  };

  if ('totalCount' in db) {
    return withTransaction(db as pg.Pool, publish);
  }
  return publish(db as pg.PoolClient);
}
