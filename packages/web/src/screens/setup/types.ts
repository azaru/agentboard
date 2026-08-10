import type { ProjectIntegration } from '@agentboard/contracts';
import type { UserFacingError, WebApiClient } from '../../api/client.js';

export type SetupRunners = Awaited<ReturnType<WebApiClient['listRunners']>>;
export type SetupRepositories = Awaited<ReturnType<WebApiClient['listProjectRepositories']>>;

export interface SetupPanelFeedback {
  onDone(text: string): void;
  onError(error: UserFacingError): void;
}

export interface IntegrationPanelProps extends SetupPanelFeedback {
  client: WebApiClient;
  projectId: string;
  integrations: ProjectIntegration[];
}
