import type {
  CapabilityAdapter,
  DocumentationDocument,
  DocumentationCapability,
  DocumentationPublishResult,
  EnabledProjectIntegration,
  SyncRuntime,
} from '@agentboard/core';
import { ValidationError } from '@agentboard/core';
import {
  confluencePageUrl,
  getConfluencePageDetail,
  listConfluencePages,
  listConfluenceSpacePages,
  listConfluenceSpaces,
  parseConfluenceCredentials as parseCredentials,
  publishConfluencePage,
  resolveConfluenceSpaces,
} from './client.js';
import {
  asRecord,
  hasAnyLabel,
  lowerSet,
  normalizeSpaces,
  optionalString,
  pageLabels,
  parseConfluenceAdr,
  parseDecisionSyncConfig,
  stringArray,
} from './normalizers.js';
import {
  confluenceStorageToMarkdown,
  markdownToConfluenceStorage,
} from './renderers.js';

export {
  ConfluenceReadError,
  readConfluencePage,
  readConfluencePages,
  type ConfluenceReadErrorKind,
  type ReadConfluencePageInput,
  type ReadConfluencePageSelection,
  type ReadConfluencePagesInput,
} from './productReset.js';

type DocumentationPublishJob = Parameters<NonNullable<DocumentationCapability['publishJob']>>[0]['job'];

interface ConfluenceConfig {
  spaces?: unknown;
  labels?: unknown;
  decisionSync?: unknown;
  cql?: unknown;
  publish?: unknown;
}

export interface ConfluenceSyncResult {
  ok: true;
  provider: 'confluence';
  scanned: number;
  upserted: number;
  deleted: number;
  skipped: number;
  decisionUpserted: number;
  decisionDeleted: number;
  decisionSkipped: number;
  issues: number;
  spaces: string[];
}

export async function discoverConfluenceConfig(
  config: Record<string, unknown>,
  credentialsInput: Record<string, unknown> | undefined
): Promise<Record<string, unknown>> {
  const credentials = parseCredentials(credentialsInput);
  const spaces = await resolveConfluenceSpaces(credentials, normalizeSpaces(config['spaces']));
  return {
    ...config,
    spaces: spaces.map(space => ({
      id: space.id,
      key: space.key,
      name: space.name,
      homepageId: space.homepageId,
    })),
    labels: stringArray(config['labels']),
    decisionSync: parseDecisionSyncConfig(config),
  };
}

export async function syncConfluenceIntegration(
  runtime: SyncRuntime,
  integration: EnabledProjectIntegration,
  credentialsInput: Record<string, unknown> | null | undefined,
  actor: string
): Promise<ConfluenceSyncResult> {
  if (integration.provider !== 'confluence') {
    throw new ValidationError('integration provider must be confluence', ['integration provider must be confluence']);
  }
  const credentials = parseCredentials(credentialsInput);
  const config = asRecord(integration.config) as ConfluenceConfig;
  const labels = stringArray(config.labels);
  const labelSet = lowerSet(labels);
  const decisionSync = parseDecisionSyncConfig(asRecord(integration.config));
  const decisionLabelSet = lowerSet(decisionSync.labels);
  const spaces = await resolveConfluenceSpaces(credentials, normalizeSpaces(config.spaces));
  const activeExternalIds: string[] = [];
  const activeDecisionExternalIds: string[] = [];
  const activeDecisionIssueExternalIds: string[] = [];
  let scanned = 0;
  let upserted = 0;
  let skipped = 0;
  let decisionUpserted = 0;
  let decisionSkipped = 0;
  let latestSourceUpdatedAt: string | null = null;

  for (const space of spaces) {
    let cursor: string | undefined;
    do {
      const pageList = await listConfluenceSpacePages(credentials, { spaceId: space.id, bodyFormat: 'storage' }, cursor);

      for (const listedPage of pageList.results ?? []) {
        if (!listedPage.id) continue;
        scanned++;
        const page = await getConfluencePageDetail(credentials, listedPage.id);
        const pageId = page.id ?? listedPage.id;
        const labelsForPage = pageLabels(page);
        const pageLabelSet = lowerSet(labelsForPage);
        const storage = page.body?.storage?.value ?? listedPage.body?.storage?.value ?? '';
        const markdown = confluenceStorageToMarkdown(storage);
        const sourceUpdatedAt = page.version?.createdAt ?? listedPage.version?.createdAt ?? null;
        if (sourceUpdatedAt && (!latestSourceUpdatedAt || sourceUpdatedAt > latestSourceUpdatedAt)) {
          latestSourceUpdatedAt = sourceUpdatedAt;
        }
        const url = confluencePageUrl(credentials, page);
        const title = page.title ?? listedPage.title ?? pageId;

        if (hasAnyLabel(pageLabelSet, labelSet)) {
          await runtime.documentation.upsert({
            projectId: integration.project.id,
            integrationId: integration.id,
            externalId: pageId,
            spaceKey: space.key,
            title,
            url,
            labels: labelsForPage,
            versionNumber: page.version?.number ?? listedPage.version?.number ?? 0,
            sourceUpdatedAt,
            bodyStorage: storage,
            bodyMarkdown: markdown,
            metadata: { provider: 'confluence', spaceId: space.id, cql: optionalString(config.cql) },
          });
          activeExternalIds.push(pageId);
          upserted++;
        } else {
          skipped++;
        }

        if (decisionSync.enabled && hasAnyLabel(pageLabelSet, decisionLabelSet)) {
          const parsed = parseConfluenceAdr(storage);
          if (parsed.ok) {
            await runtime.documentation.resolveIssue({
              integrationId: integration.id,
              externalId: pageId,
              sourceType: 'decision',
            });
            await runtime.documentation.upsertDecision({
              projectId: integration.project.id,
              integrationId: integration.id,
              externalId: pageId,
              key: parsed.value.key,
              title,
              status: parsed.value.status,
              decisionType: parsed.value.decisionType,
              areaKeys: parsed.value.areaKeys,
              context: parsed.value.context,
              decision: parsed.value.decision,
              consequences: parsed.value.consequences,
              constraints: parsed.value.constraints,
              supersedesKey: parsed.value.supersedesKey,
              sourceUrl: url,
              sourceVersionNumber: page.version?.number ?? listedPage.version?.number ?? 0,
              sourceUpdatedAt,
              contentHash: parsed.value.contentHash,
              actor,
            });
            activeDecisionExternalIds.push(pageId);
            decisionUpserted++;
          } else {
            await runtime.documentation.recordIssue({
              projectId: integration.project.id,
              integrationId: integration.id,
              externalId: pageId,
              sourceType: 'decision',
              severity: 'error',
              message: 'Invalid ADR template',
              details: {
                errors: parsed.errors,
                metadata: parsed.metadata,
                title,
                url,
              },
            });
            activeDecisionIssueExternalIds.push(pageId);
            decisionSkipped++;
          }
        }
      }
      cursor = pageList.nextCursor;
    } while (cursor);
  }

  const deleted = await runtime.documentation.markMissingDeleted(integration.id, activeExternalIds);
  const decisionDeleted = decisionSync.enabled
    ? await runtime.documentation.markMissingDecisionsDeleted(integration.id, activeDecisionExternalIds)
    : 0;
  const resolvedIssues = decisionSync.enabled
    ? await runtime.documentation.resolveStaleIssues({
        integrationId: integration.id,
        sourceType: 'decision',
        activeExternalIdsWithIssues: activeDecisionIssueExternalIds,
      })
    : 0;
  await runtime.documentation.updateSyncState(integration.id, {
    cursor: null,
    lastSourceUpdatedAt: latestSourceUpdatedAt,
    metadata: {
      scanned,
      upserted,
      skipped,
      decisionSync,
      decisionUpserted,
      decisionSkipped,
      decisionDeleted,
      resolvedIssues,
      spaces: spaces.map(space => space.key),
    },
  });
  await runtime.documentation.recordEvent({
    type: 'documentation.synced',
    projectId: integration.project.id,
    actor,
    payload: {
      integrationId: integration.id,
      provider: 'confluence',
      scanned,
      upserted,
      deleted,
      skipped,
      decisionUpserted,
      decisionDeleted,
      decisionSkipped,
    },
  });

  return {
    ok: true,
    provider: 'confluence',
    scanned,
    upserted,
    deleted,
    skipped,
    decisionUpserted,
    decisionDeleted,
    decisionSkipped,
    issues: activeDecisionIssueExternalIds.length,
    spaces: spaces.map(space => space.key),
  };
}

export async function publishConfluenceJob(input: {
  job: DocumentationPublishJob;
  existingDocument?: DocumentationDocument | null;
  credentials?: Record<string, unknown> | null;
}): Promise<DocumentationPublishResult> {
  const credentials = parseCredentials(input.credentials);
  const { job, existingDocument } = input;
  const bodyStorage = markdownToConfluenceStorage(job.artifactContent);
  const page = await publishConfluencePage(credentials, {
    artifactName: job.artifactName,
    bodyStorage,
    existingPageId: existingDocument?.externalId,
    parentId: job.parentId,
    spaceKey: job.spaceKey,
    title: job.title,
  });
  const pageId = page.id ?? existingDocument?.externalId;
  if (!pageId) throw new Error('Confluence response did not include page id');

  return {
    externalId: pageId,
    spaceKey: job.spaceKey,
    title: page.title ?? job.title,
    url: confluencePageUrl(credentials, page),
    labels: job.labels,
    versionNumber: page.version?.number ?? ((existingDocument?.versionNumber ?? 0) + 1),
    sourceUpdatedAt: page.version?.createdAt ?? new Date(),
    bodyStorage,
    bodyMarkdown: job.artifactContent,
    metadata: { provider: 'confluence', publishedFromRunId: job.runId, artifactName: job.artifactName },
    publishKey: job.publishKey,
  };
}

export const confluenceAdapter: CapabilityAdapter = {
  provider: 'confluence',
  displayName: 'Confluence',
  kind: 'documentation',
  supportsProjectIntegration: true,
  capabilities: {
    discover: {
      discoverConfig: ({ config, credentials }) => discoverConfluenceConfig(config, credentials ?? undefined),
    },
    catalog: {
      listCatalog: async ({ resource, params, credentials }) => {
        const creds = parseCredentials(credentials ?? undefined);
        if (resource === 'spaces') {
          const spaces = await listConfluenceSpaces(creds);
          return {
            resource,
            options: spaces.map(space => ({
              value: space.key,
              label: space.name ? `${space.key} — ${space.name}` : space.key,
              detail: space.homepageId,
            })),
          };
        }
        if (resource === 'pages') {
          const spaceKey = optionalString(params?.['spaceKey']);
          if (!spaceKey) {
            throw new ValidationError('confluence catalog pages requires params.spaceKey', [
              'confluence catalog pages requires params.spaceKey',
            ]);
          }
          const pages = await listConfluencePages(creds, { spaceKey });
          return {
            resource,
            options: pages.map(page => ({
              value: page.id,
              label: page.title,
              detail: page.url,
            })),
          };
        }
        throw new ValidationError(
          `confluence catalog resource '${resource}' is not supported`,
          [`confluence catalog resource '${resource}' is not supported`]
        );
      },
    },
    sync: {
      sync: ({ runtime, integration, credentials, actor }) =>
        syncConfluenceIntegration(runtime, integration, credentials, actor),
    },
    documentation: {
      storage: 'documentation_documents',
      publishJob: ({ job, existingDocument, credentials }) =>
        publishConfluenceJob({ job, existingDocument, credentials }),
    },
  },
};
