import type {
  AgentProfile,
} from '../types.js';
import {
  createAgentProfile,
  listAgentProfiles,
  updateAgentProfile,
  type AgentProfileInput,
} from '../agentProfiles.js';
import type { Db } from '../types.js';

export interface ProjectAgentProfileManagementInput {
  projectId: string;
}

export interface ProjectAgentProfileCreateInput extends ProjectAgentProfileManagementInput {
  profile: AgentProfileInput;
}

export interface ProjectAgentProfileUpdateInput extends ProjectAgentProfileManagementInput {
  profileId: string;
  profile: Partial<AgentProfileInput>;
}

export async function listProjectAgentProfiles(
  db: Db,
  input: ProjectAgentProfileManagementInput,
): Promise<AgentProfile[]> {
  return listAgentProfiles(db, input.projectId);
}

export async function createProjectAgentProfile(
  db: Db,
  input: ProjectAgentProfileCreateInput,
): Promise<AgentProfile> {
  return createAgentProfile(db, input.projectId, input.profile);
}

export async function updateProjectAgentProfile(
  db: Db,
  input: ProjectAgentProfileUpdateInput,
): Promise<AgentProfile> {
  return updateAgentProfile(db, input.projectId, input.profileId, input.profile);
}
