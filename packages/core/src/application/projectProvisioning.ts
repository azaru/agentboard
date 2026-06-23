import type pg from 'pg';
import type {
  Db,
  Project,
  ProjectIntegration,
} from '../types.js';
import { withTransaction } from '../db.js';
import {
  createProject,
  createProjectIntegration,
} from '../projects.js';

export interface ProjectIntegrationProvisionInput {
  provider: string;
  name?: string;
  config?: Record<string, unknown>;
  credentialsRef?: string;
  credentials?: Record<string, unknown>;
  enabled?: boolean;
}

export interface ProjectProvisionInput {
  name: string;
  slug?: string;
  templateKey?: string;
  integrations?: ProjectIntegrationProvisionInput[];
}

export interface ProjectProvisionResult {
  project: Project;
  integrations: ProjectIntegration[];
}

export async function createProjectWithIntegrations(
  db: Db,
  input: ProjectProvisionInput,
): Promise<ProjectProvisionResult> {
  const provision = async (tx: pg.PoolClient): Promise<ProjectProvisionResult> => {
    const project = await createProject(tx, {
      name: input.name,
      slug: input.slug,
      templateKey: input.templateKey,
    });
    const integrations: ProjectIntegration[] = [];
    for (const integration of input.integrations ?? []) {
      integrations.push(await createProjectIntegration(tx, project.id, integration));
    }
    return { project, integrations };
  };

  if ('totalCount' in db) {
    return withTransaction(db as pg.Pool, provision);
  }
  return provision(db as pg.PoolClient);
}
