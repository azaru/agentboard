import type {
  DesignDecision,
  DesignDecisionCreateInput,
  DocumentationDocument,
  DocumentationSearchResult,
  DocumentationSyncIssue,
  OutboxIssue,
  ProjectOutboxIssueRetryInput,
  RunEvidenceSnapshot,
  RunEvidenceSummary,
} from '@agentboard/contracts';
import {
  DesignDecisionSchema,
  DocumentationDocumentSchema,
  DocumentationSearchResultSchema,
  DocumentationSyncIssueSchema,
  OutboxIssueSchema,
  RunEvidenceSnapshotSchema,
  RunEvidenceSummarySchema,
} from '@agentboard/contracts';
import type { ApiRequester } from '../http.js';
import { throwApiResponseError } from '../http.js';

export class ProjectMemoryResource {
  constructor(private readonly api: ApiRequester) {}

  async searchProjectDocumentation(
    projectIdOrSlug: string,
    input: { query?: string; limit?: number } = {},
  ): Promise<DocumentationSearchResult[]> {
    const { status, body } = await this.api.request<DocumentationSearchResult[]>(
      'GET',
      `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/documentation${memoryQuery(input)}`,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to search documentation for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return DocumentationSearchResultSchema.array().parse(body);
  }

  async getProjectDocumentation(
    projectIdOrSlug: string,
    documentId: string,
  ): Promise<DocumentationDocument> {
    const { status, body } = await this.api.request<DocumentationDocument>(
      'GET',
      `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/documentation/${encodeURIComponent(documentId)}`,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to get documentation ${documentId} for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return DocumentationDocumentSchema.parse(body);
  }

  async listProjectDesignDecisions(
    projectIdOrSlug: string,
    input: { query?: string; area?: string; status?: DesignDecision['status']; limit?: number } = {},
  ): Promise<DesignDecision[]> {
    const { status, body } = await this.api.request<DesignDecision[]>(
      'GET',
      `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/design-decisions${designDecisionQuery(input)}`,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to list design decisions for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return DesignDecisionSchema.array().parse(body);
  }

  async getProjectDesignDecision(projectIdOrSlug: string, key: string): Promise<DesignDecision> {
    const { status, body } = await this.api.request<DesignDecision>(
      'GET',
      `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/design-decisions/${encodeURIComponent(key)}`,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to get design decision ${key} for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return DesignDecisionSchema.parse(body);
  }

  async createProjectDesignDecision(projectIdOrSlug: string, input: DesignDecisionCreateInput): Promise<DesignDecision> {
    const { status, body } = await this.api.request<DesignDecision>(
      'POST',
      `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/design-decisions`,
      input,
    );
    if (status !== 201) {
      throwApiResponseError(
        status,
        body,
        `Failed to create design decision for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return DesignDecisionSchema.parse(body);
  }

  async publishProjectDesignDecision(
    projectIdOrSlug: string,
    key: string,
  ): Promise<DesignDecision> {
    const { status, body } = await this.api.request<DesignDecision>(
      'POST',
      `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/design-decisions/${encodeURIComponent(key)}/publish`,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to publish design decision ${key} for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return DesignDecisionSchema.parse(body);
  }

  async listProjectMemorySyncIssues(
    projectIdOrSlug: string,
    input: { includeResolved?: boolean; limit?: number } = {},
  ): Promise<DocumentationSyncIssue[]> {
    const { status, body } = await this.api.request<DocumentationSyncIssue[]>(
      'GET',
      `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/memory/sync-issues${syncIssuesQuery(input)}`,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to list memory sync issues for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return DocumentationSyncIssueSchema.array().parse(body);
  }

  async listProjectOutboxIssues(
    projectIdOrSlug: string,
    input: { limit?: number } = {},
  ): Promise<OutboxIssue[]> {
    const { status, body } = await this.api.request<OutboxIssue[]>(
      'GET',
      `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/outbox-issues${outboxIssuesQuery(input)}`,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to list outbox issues for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return OutboxIssueSchema.array().parse(body);
  }

  async retryProjectOutboxIssue(
    projectIdOrSlug: string,
    jobId: string,
    input: ProjectOutboxIssueRetryInput,
  ): Promise<OutboxIssue> {
    const { status, body } = await this.api.request<OutboxIssue>(
      'POST',
      `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/outbox-issues/${encodeURIComponent(jobId)}/retry`,
      input,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to retry outbox issue ${jobId} for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return OutboxIssueSchema.parse(body);
  }

  async listProjectRunEvidence(
    projectIdOrSlug: string,
    input: { limit?: number } = {},
  ): Promise<RunEvidenceSummary[]> {
    const { status, body } = await this.api.request<RunEvidenceSummary[]>(
      'GET',
      `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/run-evidence${memoryQuery(input)}`,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to list run evidence for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return RunEvidenceSummarySchema.array().parse(body);
  }

  async getProjectRunEvidence(projectIdOrSlug: string, runId: string): Promise<RunEvidenceSnapshot> {
    const { status, body } = await this.api.request<RunEvidenceSnapshot>(
      'GET',
      `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/run-evidence/${encodeURIComponent(runId)}`,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to get run evidence ${runId} for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return RunEvidenceSnapshotSchema.parse(body);
  }
}

function memoryQuery(input: { query?: string; limit?: number }): string {
  const params = new URLSearchParams();
  if (input.query) params.set('query', input.query);
  if (input.limit !== undefined) params.set('limit', String(input.limit));
  return searchParamsQuery(params);
}

function designDecisionQuery(input: {
  query?: string;
  area?: string;
  status?: string;
  limit?: number;
}): string {
  const params = new URLSearchParams();
  if (input.query) params.set('query', input.query);
  if (input.area) params.set('area', input.area);
  if (input.status) params.set('status', input.status);
  if (input.limit !== undefined) params.set('limit', String(input.limit));
  return searchParamsQuery(params);
}

function syncIssuesQuery(input: { includeResolved?: boolean; limit?: number }): string {
  const params = new URLSearchParams();
  if (input.includeResolved) params.set('includeResolved', 'true');
  if (input.limit !== undefined) params.set('limit', String(input.limit));
  return searchParamsQuery(params);
}

function outboxIssuesQuery(input: { limit?: number }): string {
  const params = new URLSearchParams();
  if (input.limit !== undefined) params.set('limit', String(input.limit));
  return searchParamsQuery(params);
}

function searchParamsQuery(params: URLSearchParams): string {
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}
