import { z } from 'zod';
import {
  ContentHashSchema,
  IsoDateTimeStringSchema,
  NonEmptyStringSchema,
} from './common.js';

const RepositoryKeySchema = NonEmptyStringSchema
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);

const RepositorySegmentSchema = NonEmptyStringSchema
  .max(100)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
const RepositoryFullNameSchema = NonEmptyStringSchema
  .max(201)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/);

/** A provider identity; no checkout or customer filesystem information. */
export const RepositoryIdentitySchema = z.object({
  provider: z.literal('github'),
  repositoryId: NonEmptyStringSchema,
  owner: NonEmptyStringSchema.max(100),
  name: NonEmptyStringSchema.max(100),
  fullName: NonEmptyStringSchema.max(201),
  webUrl: z.string().url().optional(),
  defaultBranch: NonEmptyStringSchema.max(255).optional(),
}).strict().superRefine((repository, context) => {
  if (repository.fullName !== `${repository.owner}/${repository.name}`) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['fullName'],
      message: 'fullName must match owner/name',
    });
  }
});

/**
 * Human/provider locator used when registering a repository. GitHub's numeric
 * id and provider-derived URL/branch are deliberately absent; the adapter
 * resolves and returns the canonical RepositoryIdentity before persistence.
 * A user may enter owner/name or the canonical fullName alone.
 */
export const RepositoryLocatorSchema = z.object({
  provider: z.literal('github'),
  owner: RepositorySegmentSchema.optional(),
  name: RepositorySegmentSchema.optional(),
  fullName: RepositoryFullNameSchema.optional(),
}).strict().superRefine((locator, context) => {
  const hasOwner = locator.owner !== undefined;
  const hasName = locator.name !== undefined;
  if (hasOwner !== hasName) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: [hasOwner ? 'name' : 'owner'],
      message: 'owner and name must be provided together',
    });
  }
  if (!locator.fullName && !hasOwner) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['fullName'],
      message: 'provide fullName or both owner and name',
    });
  }
  if (locator.fullName && hasOwner && hasName &&
      locator.fullName.toLowerCase() !== `${locator.owner}/${locator.name}`.toLowerCase()) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['fullName'],
      message: 'fullName must match owner/name',
    });
  }
});

/**
 * `mappingKey` identifies a runner-owned checkout mapping. The runner keeps
 * its local path private; the control plane never receives one.
 */
export const RepositoryMappingIdentitySchema = z.object({
  repository: RepositoryIdentitySchema,
  mappingKey: RepositoryKeySchema,
}).strict();

export const RepositoryMappingInputSchema = z.object({
  repository: RepositoryLocatorSchema,
  mappingKey: RepositoryKeySchema,
  enabled: z.boolean().optional(),
}).strict();

export const RepositoryMappingSchema = z.object({
  id: NonEmptyStringSchema,
  projectId: NonEmptyStringSchema,
  repository: RepositoryIdentitySchema,
  mappingKey: RepositoryKeySchema,
  enabled: z.boolean(),
  createdAt: IsoDateTimeStringSchema,
  updatedAt: IsoDateTimeStringSchema,
}).strict();

const RepositoryRelativePathSchema = NonEmptyStringSchema
  .max(2048)
  .refine((path) => {
    if (path.startsWith('/') || path.startsWith('\\')) return false;
    if (path.includes('\\')) return false;
    if (/^[A-Za-z]:/.test(path)) return false;
    const segments = path.split('/');
    return segments.every((segment) => segment !== '.' && segment !== '..');
  }, 'path must be relative to the repository');

const PositiveLineSchema = z.number().int().positive();

/**
 * Evidence deliberately contains metadata only. In particular, source body,
 * local paths and checkout details are not part of this server contract.
 */
export const RepositoryEvidenceReferenceSchema = z.object({
  kind: z.literal('repository'),
  repository: RepositoryIdentitySchema,
  sha: ContentHashSchema,
  path: RepositoryRelativePathSchema,
  lineStart: PositiveLineSchema.optional(),
  lineEnd: PositiveLineSchema.optional(),
  contentHash: ContentHashSchema.optional(),
}).strict().superRefine((reference, context) => {
  if (
    reference.lineStart !== undefined &&
    reference.lineEnd !== undefined &&
    reference.lineEnd < reference.lineStart
  ) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['lineEnd'],
      message: 'lineEnd must be greater than or equal to lineStart',
    });
  }
});

export const ConfluenceEvidenceReferenceSchema = z.object({
  kind: z.literal('confluence'),
  pageId: NonEmptyStringSchema,
  pageVersion: NonEmptyStringSchema,
  pageUrl: z.string().url(),
  anchor: NonEmptyStringSchema.optional(),
}).strict();

export const JiraEvidenceReferenceSchema = z.object({
  kind: z.literal('jira'),
  issueKey: NonEmptyStringSchema,
  revision: ContentHashSchema,
  field: NonEmptyStringSchema.optional(),
}).strict();

export const EvidenceReferenceSchema = z.union([
  RepositoryEvidenceReferenceSchema,
  ConfluenceEvidenceReferenceSchema,
  JiraEvidenceReferenceSchema,
]);

export type RepositoryIdentity = z.infer<typeof RepositoryIdentitySchema>;
export type RepositoryLocator = z.infer<typeof RepositoryLocatorSchema>;
export type RepositoryMappingIdentity = z.infer<typeof RepositoryMappingIdentitySchema>;
export type RepositoryMappingInput = z.infer<typeof RepositoryMappingInputSchema>;
export type RepositoryMapping = z.infer<typeof RepositoryMappingSchema>;
export type RepositoryEvidenceReference = z.infer<typeof RepositoryEvidenceReferenceSchema>;
export type ConfluenceEvidenceReference = z.infer<typeof ConfluenceEvidenceReferenceSchema>;
export type JiraEvidenceReference = z.infer<typeof JiraEvidenceReferenceSchema>;
export type EvidenceReference = z.infer<typeof EvidenceReferenceSchema>;
