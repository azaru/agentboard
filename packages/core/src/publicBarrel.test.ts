import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const indexPath = fileURLToPath(new URL('./index.ts', import.meta.url));
const infraPath = fileURLToPath(new URL('./infra.ts', import.meta.url));

function exportsName(source: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[\\s{,])(?:type\\s+)?${escaped}(?:\\s*,|\\s*})`, 'm').test(source);
}

function expectInfraOnly(rootBarrel: string, infraBarrel: string, names: string[]): void {
  for (const name of names) {
    expect(exportsName(rootBarrel, name)).toBe(false);
    expect(exportsName(infraBarrel, name)).toBe(true);
  }
}

describe('core public barrel', () => {
  it('keeps retryable job table shapes on the infra subpath', () => {
    const rootBarrel = fs.readFileSync(indexPath, 'utf8');
    const infraBarrel = fs.readFileSync(infraPath, 'utf8');

    expectInfraOnly(rootBarrel, infraBarrel, [
      'CommentMirrorJob',
      'CommentMirrorPlanInput',
      'DocumentationPublishJob',
      'PrOpenJob',
    ]);
  });

  it('keeps infrastructure database types on the infra subpath', () => {
    const rootBarrel = fs.readFileSync(indexPath, 'utf8');
    const infraBarrel = fs.readFileSync(infraPath, 'utf8');

    expectInfraOnly(rootBarrel, infraBarrel, ['Db']);
  });

  it('keeps retryable job table primitives on the infra subpath', () => {
    const rootBarrel = fs.readFileSync(indexPath, 'utf8');
    const infraBarrel = fs.readFileSync(infraPath, 'utf8');

    expectInfraOnly(rootBarrel, infraBarrel, [
      'claimCommentMirrorJobs',
      'enqueueCommentMirrorJob',
      'markCommentMirrorJobFailed',
      'markCommentMirrorJobSucceeded',
      'claimDocumentationPublishJobs',
      'enqueueDocumentationPublishJob',
      'markDocumentationPublishJobFailed',
      'markDocumentationPublishJobSucceeded',
      'claimPrOpenJobs',
      'enqueuePrOpenJob',
      'markPrOpenJobFailed',
      'markPrOpenJobSucceeded',
      'claimWorkItemTransitionJobs',
      'enqueueWorkItemTransitionJob',
      'markWorkItemTransitionJobFailed',
      'markWorkItemTransitionJobSucceeded',
    ]);
  });

  it('keeps application orchestration helpers out of the root barrel', () => {
    const rootBarrel = fs.readFileSync(indexPath, 'utf8');
    const infraBarrel = fs.readFileSync(infraPath, 'utf8');

    expectInfraOnly(rootBarrel, infraBarrel, [
      'enqueueCommentMirrorJobsForComment',
    ]);
    for (const helperExport of [
      'enqueuePrOpenJobs',
      'gatherContextEvidence',
      'readStateMap',
    ]) {
      expect(rootBarrel).not.toContain(helperExport);
    }
  });

  it('keeps raw task table helpers on the infra subpath', () => {
    const rootBarrel = fs.readFileSync(indexPath, 'utf8');
    const infraBarrel = fs.readFileSync(infraPath, 'utf8');

    expectInfraOnly(rootBarrel, infraBarrel, [
      'attachContext',
      'getContext',
      'listComments',
      'createRun',
      'listRuns',
    ]);
  });

  it('keeps workflow action-run helpers off the infra barrel', () => {
    const infraBarrel = fs.readFileSync(infraPath, 'utf8');

    for (const helperExport of [
      'listWorkflowActionRuns',
      'recordWorkflowActionRun',
    ]) {
      expect(infraBarrel).not.toContain(helperExport);
    }
  });

  it('keeps event writes infra-only while event reads remain public', () => {
    const rootBarrel = fs.readFileSync(indexPath, 'utf8');
    const infraBarrel = fs.readFileSync(infraPath, 'utf8');

    expect(exportsName(rootBarrel, 'listEvents')).toBe(true);
    expectInfraOnly(rootBarrel, infraBarrel, ['appendEvent']);
  });

  it('keeps raw documentation table helpers on the infra subpath', () => {
    const rootBarrel = fs.readFileSync(indexPath, 'utf8');
    const infraBarrel = fs.readFileSync(infraPath, 'utf8');

    expect(exportsName(rootBarrel, 'searchProjectDocumentation')).toBe(true);
    expect(exportsName(rootBarrel, 'getProjectDocumentationDocument')).toBe(true);
    expectInfraOnly(rootBarrel, infraBarrel, [
      'getDocumentationDocument',
      'getDocumentationDocumentByPublishKey',
      'markMissingDocumentationDeleted',
      'searchDocumentation',
      'updateDocumentationSyncState',
      'upsertDocumentationDocument',
    ]);
  });

  it('keeps documentation sync issue writes and raw queries on the infra subpath', () => {
    const rootBarrel = fs.readFileSync(indexPath, 'utf8');
    const infraBarrel = fs.readFileSync(infraPath, 'utf8');

    expect(exportsName(rootBarrel, 'listProjectMemorySyncIssues')).toBe(true);
    expectInfraOnly(rootBarrel, infraBarrel, [
      'listDocumentationSyncIssues',
      'recordDocumentationSyncIssue',
      'resolveDocumentationSyncIssue',
      'resolveStaleDocumentationSyncIssues',
    ]);
  });

  it('keeps raw context, comment, and run-evidence persistence on the infra subpath', () => {
    const rootBarrel = fs.readFileSync(indexPath, 'utf8');
    const infraBarrel = fs.readFileSync(infraPath, 'utf8');

    expect(exportsName(rootBarrel, 'addTaskCommentAndQueueMirrors')).toBe(true);
    expect(exportsName(rootBarrel, 'recordRunDeliveredContextWork')).toBe(true);
    expect(exportsName(rootBarrel, 'getProjectRunEvidence')).toBe(true);
    expectInfraOnly(rootBarrel, infraBarrel, [
      'addComment',
      'listComments',
      'attachContext',
      'getContext',
      'createRunContextEvidenceSnapshot',
      'getRunContextEvidenceSnapshot',
      'listRunContextEvidenceSnapshots',
      'recordRunDeliveredContext',
    ]);
  });

  it('keeps raw run operations on the infra subpath', () => {
    const rootBarrel = fs.readFileSync(indexPath, 'utf8');
    const infraBarrel = fs.readFileSync(infraPath, 'utf8');

    for (const publicRunUseCase of [
      'listRunItems',
      'getRunById',
      'getRunWorkItem',
      'startRunWork',
      'finishRunWorkItem',
      'recordRunDeliveredContextWork',
    ]) {
      expect(exportsName(rootBarrel, publicRunUseCase)).toBe(true);
    }
    expectInfraOnly(rootBarrel, infraBarrel, [
      'createRun',
      'createPendingRun',
      'getRun',
      'getRunProjectScope',
      'listRuns',
      'startRun',
      'finishRun',
    ]);
  });

  it('keeps design-decision persistence helpers on the infra subpath', () => {
    const rootBarrel = fs.readFileSync(indexPath, 'utf8');
    const infraBarrel = fs.readFileSync(infraPath, 'utf8');

    for (const publicDecisionExport of [
      'DECISION_STATUSES',
      'DECISION_TYPES',
      'createProjectDesignDecision',
      'listProjectDesignDecisions',
      'publishDesignDecision',
    ]) {
      expect(exportsName(rootBarrel, publicDecisionExport)).toBe(true);
    }
    expectInfraOnly(rootBarrel, infraBarrel, [
      'createDesignDecision',
      'getDesignDecision',
      'listDesignDecisions',
      'markMissingSyncedDesignDecisionsDeleted',
      'setDecisionConfluencePublishKey',
      'updateDesignDecision',
      'upsertSyncedDesignDecision',
    ]);
  });

  it('keeps integration and project mutation primitives on the infra subpath', () => {
    const rootBarrel = fs.readFileSync(indexPath, 'utf8');
    const infraBarrel = fs.readFileSync(infraPath, 'utf8');

    for (const publicProjectExport of [
      'deleteProject',
      'getProject',
      'listProjects',
      'listProjectTemplates',
      'createProjectWithIntegrations',
    ]) {
      expect(exportsName(rootBarrel, publicProjectExport)).toBe(true);
    }
    expectInfraOnly(rootBarrel, infraBarrel, [
      'createProject',
      'createProjectIntegration',
      'getDefaultOrganization',
      'getProjectTemplate',
      'getProjectIntegrationCredentials',
      'listEnabledProjectIntegrationsByProvider',
      'listProjectIntegrations',
      'updateProjectIntegration',
    ]);
  });

  it('keeps semantic-memory primitives on the infra subpath', () => {
    const rootBarrel = fs.readFileSync(indexPath, 'utf8');
    const infraBarrel = fs.readFileSync(infraPath, 'utf8');

    expect(exportsName(rootBarrel, 'searchProjectDocumentation')).toBe(true);
    expectInfraOnly(rootBarrel, infraBarrel, [
      'chunkSemanticText',
      'claimSemanticMemoryIndexJobs',
      'enqueueSemanticMemoryIndexJob',
      'findSimilarTasksByText',
      'findSimilarTasksSemantically',
      'hashSemanticContent',
      'indexDocumentationSemanticMemory',
      'indexTaskSemanticMemory',
      'processSemanticMemoryIndexJob',
      'processSemanticMemoryIndexJobs',
      'searchDocumentationSemantically',
      'ChunkTextOptions',
      'SemanticMemoryIndexJob',
      'SemanticMemoryIndexJobStatus',
      'SemanticMemoryIndexResult',
      'SemanticMemorySourceType',
      'SemanticSearchOptions',
    ]);
  });

  it('keeps concrete embedding factories on the infra subpath', () => {
    const rootBarrel = fs.readFileSync(indexPath, 'utf8');
    const infraBarrel = fs.readFileSync(infraPath, 'utf8');

    expect(exportsName(rootBarrel, 'EmbeddingProvider')).toBe(true);
    expectInfraOnly(rootBarrel, infraBarrel, [
      'createEmbeddingProviderFromEnv',
      'createOpenAICompatibleEmbeddingProvider',
      'EmbeddingProviderError',
      'OpenAICompatibleEmbeddingProviderConfig',
    ]);
  });

  it('keeps DB-coupled policy and run-usage helpers on the infra subpath', () => {
    const rootBarrel = fs.readFileSync(indexPath, 'utf8');
    const infraBarrel = fs.readFileSync(infraPath, 'utf8');

    expect(exportsName(rootBarrel, 'PolicyGateDecision')).toBe(true);
    expect(exportsName(rootBarrel, 'PolicyGateReason')).toBe(true);
    expectInfraOnly(rootBarrel, infraBarrel, [
      'evaluatePolicyGates',
      'normalizeRunUsage',
      'outputWithNormalizedUsage',
    ]);
  });
});
