import type {
  Db,
  DesignDecision,
  DesignDecisionStatus,
} from '../types.js';
import {
  createDesignDecision,
  getDesignDecision,
  listDesignDecisions,
  updateDesignDecision,
  type DesignDecisionInput,
  type DesignDecisionUpdate,
} from '../designDecisions.js';
import { NotFoundError } from '../errors.js';

export interface ProjectDesignDecisionListInput {
  projectId: string;
  query?: string;
  area?: string;
  status?: DesignDecisionStatus;
  limit?: number;
}

export interface ProjectDesignDecisionGetInput {
  projectId: string;
  key: string;
}

export interface ProjectDesignDecisionCreateInput {
  projectId: string;
  decision: DesignDecisionInput;
}

export interface ProjectDesignDecisionUpdateInput {
  projectId: string;
  key: string;
  decision: DesignDecisionUpdate;
}

export async function listProjectDesignDecisions(
  db: Db,
  input: ProjectDesignDecisionListInput,
): Promise<DesignDecision[]> {
  return listDesignDecisions(db, input.projectId, {
    query: input.query,
    area: input.area,
    status: input.status,
    limit: input.limit,
  });
}

export async function getProjectDesignDecision(
  db: Db,
  input: ProjectDesignDecisionGetInput,
): Promise<DesignDecision> {
  const decision = await getDesignDecision(db, input.projectId, input.key);
  if (!decision) {
    throw new NotFoundError(`Design decision '${input.key}' not found`);
  }
  return decision;
}

export async function createProjectDesignDecision(
  db: Db,
  input: ProjectDesignDecisionCreateInput,
): Promise<DesignDecision> {
  return createDesignDecision(db, input.projectId, input.decision);
}

export async function updateProjectDesignDecision(
  db: Db,
  input: ProjectDesignDecisionUpdateInput,
): Promise<DesignDecision> {
  return updateDesignDecision(db, input.projectId, input.key, input.decision);
}
