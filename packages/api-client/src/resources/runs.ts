import type {
  DeliveredContextPayload,
  FinishRunPayload,
  PendingRun,
  RunEvidenceSnapshot,
  WorkItem,
} from '@agentboard/contracts';
import {
  PendingRunSchema,
  RunEvidenceSnapshotSchema,
  WorkItemSchema,
} from '@agentboard/contracts';
import type { ApiRequester } from '../http.js';
import { throwApiResponseError } from '../http.js';

export class RunResource {
  constructor(private readonly api: ApiRequester) {}

  async listPendingRuns(): Promise<PendingRun[]> {
    const { status, body } = await this.api.request<unknown>(
      'GET',
      '/v1/runs?status=pending',
    );
    if (status !== 200) {
      throw new Error(`Failed to list pending runs: HTTP ${status}`);
    }
    return PendingRunSchema.array().parse(body);
  }

  async startRun(runId: string, worker: string): Promise<{ started: boolean }> {
    const { status } = await this.api.request<unknown>('POST', `/v1/runs/${runId}/start`, {
      worker,
    });
    if (status === 409) {
      return { started: false };
    }
    if (status !== 200) {
      throw new Error(`Failed to start run ${runId}: HTTP ${status}`);
    }
    return { started: true };
  }

  async getWorkItem(runId: string): Promise<WorkItem> {
    const { status, body } = await this.api.request<unknown>(
      'GET',
      `/v1/runs/${runId}/work-item`,
    );
    if (status !== 200) {
      throw new Error(`Failed to get work item for run ${runId}: HTTP ${status}`);
    }
    return WorkItemSchema.parse(body);
  }

  async recordRunDeliveredContext(runId: string, payload: DeliveredContextPayload): Promise<RunEvidenceSnapshot> {
    const { status, body } = await this.api.request<RunEvidenceSnapshot>(
      'POST',
      `/v1/runs/${runId}/delivered-context`,
      payload,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to record delivered context for run ${runId}: HTTP ${status}`,
      );
    }
    return RunEvidenceSnapshotSchema.parse(body);
  }

  async finishRun(runId: string, payload: FinishRunPayload): Promise<void> {
    const { status, body } = await this.api.request<unknown>(
      'POST',
      `/v1/runs/${runId}/finish`,
      payload,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to finish run ${runId}: HTTP ${status}`,
      );
    }
  }
}
