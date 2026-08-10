import type { Pool } from 'pg';
import { processClarificationSlaBreaches } from '@agentboard/core';
import {
  appendEvent,
  claimCommentMirrorJobs,
  claimDocumentationPublishJobs,
  claimPrOpenJobs,
  claimWorkItemTransitionJobs,
  createEmbeddingProviderFromEnv,
  getDocumentationDocumentByPublishKey,
  getProjectIntegrationCredentials,
  listEnabledProjectIntegrationsByProvider,
  markCommentMirrorJobFailed,
  markCommentMirrorJobSucceeded,
  markDocumentationPublishJobFailed,
  markDocumentationPublishJobSucceeded,
  markPrOpenJobFailed,
  markPrOpenJobSucceeded,
  markWorkItemTransitionJobFailed,
  markWorkItemTransitionJobSucceeded,
  processSemanticMemoryIndexJobs,
  upsertDocumentationDocument,
} from '@agentboard/core/infra';
import {
  adaptersWithCapability,
  getAdapter,
} from './adapters/registry.js';
import { commentMirrorPlanners } from './adapters/commentMirrorPlanners.js';
import { processDueProductResetOutboxJobs } from './productResetOutbox.js';

export interface ApplicationEffects {
  processDueProductResetOutboxJobs: () => Promise<void>;
  processDueWorkItemTransitionJobs: () => Promise<void>;
  processDuePublishJobs: () => Promise<void>;
  processDueClarificationSlaBreaches: () => Promise<void>;
  processDueCommentMirrorJobs: () => Promise<void>;
  processDuePrOpenJobs: () => Promise<void>;
  processDueSemanticMemoryJobs: () => Promise<void>;
}

export function createApplicationEffects(pool: Pool): ApplicationEffects {
  const processIntegrationPublishJobs = async (
    provider: string,
    integrationId: string,
    eventContext: { runId?: string; actor?: string } = {}
  ): Promise<void> => {
    const adapter = getAdapter(provider);
    const publishJob = adapter?.capabilities.documentation?.publishJob;
    if (!publishJob) return;
    const integrations = await listEnabledProjectIntegrationsByProvider(pool, provider);
    const integration = integrations.find(candidate => candidate.id === integrationId);
    if (!integration) return;
    const credentials = await getProjectIntegrationCredentials(pool, integration.id);
    const actor = `${provider}-adapter`;
    try {
      const jobs = await claimDocumentationPublishJobs(pool, integration.id);
      for (const job of jobs) {
        try {
          const existingDocument = await getDocumentationDocumentByPublishKey(pool, job.projectId, job.publishKey);
          const result = await publishJob({
            integration,
            job,
            existingDocument,
            credentials,
          });
          await upsertDocumentationDocument(pool, {
            projectId: job.projectId,
            integrationId: job.integrationId,
            externalId: result.externalId,
            spaceKey: result.spaceKey || job.spaceKey,
            title: result.title || job.title,
            url: result.url,
            labels: result.labels ?? job.labels,
            versionNumber: result.versionNumber,
            sourceUpdatedAt: result.sourceUpdatedAt ?? new Date(),
            bodyStorage: result.bodyStorage,
            bodyMarkdown: result.bodyMarkdown ?? job.artifactContent,
            metadata: { provider, ...(result.metadata ?? {}) },
            publishKey: result.publishKey ?? job.publishKey,
          });
          await markDocumentationPublishJobSucceeded(pool, job.id, result.externalId);
          await appendEvent(pool, {
            type: 'documentation.published',
            taskId: job.taskId ?? undefined,
            runId: job.runId ?? undefined,
            actor,
            payload: {
              integrationId: job.integrationId,
              jobId: job.id,
              externalId: result.externalId,
              pageId: result.externalId,
              publishKey: job.publishKey,
            },
          });
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : String(err);
          await markDocumentationPublishJobFailed(pool, job.id, message);
          await appendEvent(pool, {
            type: 'documentation.publish_failed',
            taskId: job.taskId ?? undefined,
            runId: job.runId ?? undefined,
            actor,
            payload: { integrationId: job.integrationId, jobId: job.id, error: message },
          });
        }
      }
    } catch (publishErr: unknown) {
      try {
        await appendEvent(pool, {
          type: 'documentation.publish_process_failed',
          runId: eventContext.runId,
          actor: eventContext.actor ?? 'system',
          payload: { provider, integrationId, error: String(publishErr) },
        });
      } catch {
        // best-effort
      }
    }
  };

  const processCommentMirrorProvider = async (provider: string): Promise<void> => {
    const adapter = getAdapter(provider);
    const comments = adapter?.capabilities.comments;
    if (!comments) return;
    const jobs = await claimCommentMirrorJobs(pool, provider);
    const providerIntegrations = await listEnabledProjectIntegrationsByProvider(pool, provider);
    for (const job of jobs) {
      try {
        if (!(await comments.canMirror({ task: job.task, author: job.author }))) {
          await markCommentMirrorJobSucceeded(pool, job.id);
          continue;
        }
        const projectIntegrations = providerIntegrations.filter(
          integration => integration.project.id === job.projectId
        );
        const integration = comments.selectIntegration
          ? comments.selectIntegration({ task: job.task, integrations: projectIntegrations }) ?? null
          : projectIntegrations[0] ?? null;
        const credentials = integration
          ? await getProjectIntegrationCredentials(pool, integration.id)
          : undefined;
        await comments.mirror({
          task: job.task,
          author: job.author,
          body: job.body,
          integration,
          credentials,
          credentialsRef: integration?.credentialsRef ?? null,
        });
        await markCommentMirrorJobSucceeded(pool, job.id);
      } catch (mirrorErr: unknown) {
        await markCommentMirrorJobFailed(pool, job.id, String(mirrorErr));
        try {
          await appendEvent(pool, {
            type: 'comment.mirror_failed',
            taskId: job.taskId,
            actor: 'system',
            payload: { provider, jobId: job.id, error: String(mirrorErr) },
          });
        } catch {
          // best-effort
        }
      }
    }
  };

  const processWorkItemTransitionProvider = async (provider: string): Promise<void> => {
    const adapter = getAdapter(provider);
    const workItems = adapter?.capabilities.workItems;
    if (!workItems?.transition) return;
    const jobs = await claimWorkItemTransitionJobs(pool, provider);
    const providerIntegrations = await listEnabledProjectIntegrationsByProvider(pool, provider);
    for (const job of jobs) {
      const projectIntegrations = providerIntegrations.filter(
        integration => integration.project.id === job.projectId
      );
      const integration = workItems.selectIntegration
        ? workItems.selectIntegration({ task: job.task, integrations: projectIntegrations }) ?? null
        : projectIntegrations[0] ?? null;
      if (!integration) {
        await markWorkItemTransitionJobFailed(pool, job.id, 'no enabled integration for task');
        continue;
      }
      const credentials = await getProjectIntegrationCredentials(pool, integration.id);
      try {
        const result = await workItems.transition({
          task: job.task,
          from: job.fromState,
          to: job.toState,
          integration,
          credentials,
          credentialsRef: integration.credentialsRef ?? null,
        });
        if (result.action === 'skipped') {
          const reason = result.reason ?? 'transition_skipped';
          await markWorkItemTransitionJobFailed(pool, job.id, reason);
        } else {
          await markWorkItemTransitionJobSucceeded(pool, job.id);
        }
        await appendEvent(pool, {
          type: result.action === 'transitioned'
            ? 'external_work.transitioned'
            : 'external_work.transition_skipped',
          projectId: job.projectId,
          taskId: job.taskId,
          actor: `${provider}-adapter`,
          payload: {
            provider,
            integrationId: integration.id,
            jobId: job.id,
            externalId: job.task.externalId,
            from: job.fromState,
            to: job.toState,
            action: result.action,
            externalStatus: result.externalStatus ?? null,
            reason: result.reason ?? null,
            requestedBy: job.requestedBy,
          },
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        await markWorkItemTransitionJobFailed(pool, job.id, message);
        await appendEvent(pool, {
          type: 'external_work.transition_failed',
          projectId: job.projectId,
          taskId: job.taskId,
          actor: `${provider}-adapter`,
          payload: {
            provider,
            integrationId: integration.id,
            jobId: job.id,
            externalId: job.task.externalId,
            from: job.fromState,
            to: job.toState,
            error: message,
            requestedBy: job.requestedBy,
          },
        });
      }
    }
  };

  const processIntegrationPrOpenJobs = async (
    provider: string,
    integrationId: string
  ): Promise<void> => {
    const adapter = getAdapter(provider);
    const openPr = adapter?.capabilities.pullRequests?.openPr;
    if (!openPr) return;
    const integrations = await listEnabledProjectIntegrationsByProvider(pool, provider);
    const integration = integrations.find(candidate => candidate.id === integrationId);
    if (!integration) return;
    const credentials = await getProjectIntegrationCredentials(pool, integration.id);
    const actor = `${provider}-adapter`;
    const jobs = await claimPrOpenJobs(pool, integration.id);
    for (const job of jobs) {
      try {
        const result = await openPr({
          integration,
          job,
          credentials,
          credentialsRef: integration.credentialsRef ?? null,
        });
        await markPrOpenJobSucceeded(pool, job.id, { number: result.number, url: result.url });
        await appendEvent(pool, {
          type: 'pr.opened',
          projectId: job.projectId,
          taskId: job.taskId,
          runId: job.runId ?? undefined,
          actor,
          payload: {
            integrationId: job.integrationId,
            jobId: job.id,
            repository: job.repository,
            number: result.number,
            url: result.url,
          },
        });
      } catch (openErr: unknown) {
        const message = openErr instanceof Error ? openErr.message : String(openErr);
        await markPrOpenJobFailed(pool, job.id, message);
        try {
          await appendEvent(pool, {
            type: 'pr.open_failed',
            projectId: job.projectId,
            taskId: job.taskId,
            runId: job.runId ?? undefined,
            actor,
            payload: { integrationId: job.integrationId, jobId: job.id, error: message },
          });
        } catch {
          // best-effort
        }
      }
    }
  };

  const processDuePrOpenJobs: ApplicationEffects['processDuePrOpenJobs'] = async () => {
    for (const adapter of adaptersWithCapability('pullRequests')) {
      const openPr = adapter.capabilities.pullRequests?.openPr;
      if (!openPr) continue;
      const integrations = await listEnabledProjectIntegrationsByProvider(pool, adapter.provider);
      for (const integration of integrations) {
        await processIntegrationPrOpenJobs(adapter.provider, integration.id);
      }
    }
  };

  const processDuePublishJobs: ApplicationEffects['processDuePublishJobs'] = async () => {
    for (const adapter of adaptersWithCapability('documentation')) {
      const publishJob = adapter.capabilities.documentation?.publishJob;
      if (!publishJob) continue;
      const integrations = await listEnabledProjectIntegrationsByProvider(pool, adapter.provider);
      for (const integration of integrations) {
        await processIntegrationPublishJobs(adapter.provider, integration.id);
      }
    }
  };

  const processDueCommentMirrorJobs: ApplicationEffects['processDueCommentMirrorJobs'] = async () => {
    for (const adapter of adaptersWithCapability('comments')) {
      await processCommentMirrorProvider(adapter.provider);
    }
  };

  const processDueWorkItemTransitionJobs: ApplicationEffects['processDueWorkItemTransitionJobs'] = async () => {
    for (const adapter of adaptersWithCapability('workItems')) {
      await processWorkItemTransitionProvider(adapter.provider);
    }
  };

  const processDueClarificationSlaBreaches: ApplicationEffects['processDueClarificationSlaBreaches'] = async () => {
    const commentAdapters = adaptersWithCapability('comments');
    await processClarificationSlaBreaches(pool, {
      commentPlanners: commentMirrorPlanners(commentAdapters),
    });
  };

  const processDueSemanticMemoryJobs: ApplicationEffects['processDueSemanticMemoryJobs'] = async () => {
    await processSemanticMemoryIndexJobs({
      db: pool,
      embeddingProvider: createEmbeddingProviderFromEnv(),
    });
  };

  const processDueProductResetOutboxJobsEffect: ApplicationEffects['processDueProductResetOutboxJobs'] = async () => {
    await processDueProductResetOutboxJobs(pool);
  };

  return {
    processDueProductResetOutboxJobs: processDueProductResetOutboxJobsEffect,
    processDueClarificationSlaBreaches,
    processDueCommentMirrorJobs,
    processDuePublishJobs,
    processDuePrOpenJobs,
    processDueSemanticMemoryJobs,
    processDueWorkItemTransitionJobs,
  };
}
