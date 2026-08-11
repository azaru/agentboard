import type pg from 'pg';

export type Db = pg.Pool | pg.PoolClient;

export interface Organization {
  id: string;
  slug: string;
  name: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface Project {
  id: string;
  organizationId: string;
  slug: string;
  name: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProjectIntegration {
  id: string;
  projectId: string;
  provider: string;
  name: string;
  config: Record<string, unknown>;
  credentialsRef: string | null;
  hasCredentials: boolean;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface EnabledProjectIntegration extends ProjectIntegration {
  project: {
    id: string;
    organizationId: string;
    slug: string;
    name: string;
  };
}
