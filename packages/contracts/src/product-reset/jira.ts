import { z } from 'zod';
import {
  ContentHashSchema,
  IsoDateTimeStringSchema,
  JsonObjectSchema,
  JsonValueSchema,
  NonEmptyStringSchema,
} from './common.js';

const JiraProjectKeySchema = NonEmptyStringSchema
  .max(50)
  .regex(/^[A-Za-z][A-Za-z0-9_-]*$/);
const JiraIssueKeySchema = NonEmptyStringSchema
  .max(100)
  .regex(/^[A-Za-z][A-Za-z0-9_-]*-[0-9]+$/);
const JiraLabelSchema = NonEmptyStringSchema.max(255);
const JiraCustomFieldKeySchema = z.string().regex(/^customfield_[0-9]+$/);

/** Jira custom-field ids are the only keys allowed across the custom-fields boundary. */
export const JiraCustomFieldsSchema = z.record(
  JiraCustomFieldKeySchema,
  JsonValueSchema,
);

export const JiraAdfMarkSchema = z.object({
  type: NonEmptyStringSchema,
  attrs: JsonObjectSchema.optional(),
}).strict();

export type JiraAdfMark = z.infer<typeof JiraAdfMarkSchema>;

export interface JiraAdfNode {
  type: string;
  attrs?: { [key: string]: import('./common.js').JsonValue };
  content?: JiraAdfNode[];
  marks?: JiraAdfMark[];
  text?: string;
}

/**
 * ADF nodes are recursive but deliberately limited to JSON-compatible data.
 * Provider-specific node and mark types remain possible without opening the
 * rest of the Jira patch to arbitrary top-level fields.
 */
export const JiraAdfNodeSchema: z.ZodType<JiraAdfNode> = z.lazy(() =>
  z.object({
    type: NonEmptyStringSchema,
    attrs: JsonObjectSchema.optional(),
    content: z.array(JiraAdfNodeSchema).optional(),
    marks: z.array(JiraAdfMarkSchema).optional(),
    text: z.string().optional(),
  }).strict(),
);

export const JiraAdfDocumentSchema = z.object({
  version: z.literal(1),
  type: z.literal('doc'),
  content: z.array(JiraAdfNodeSchema),
}).strict();

export const JiraIssueIdentitySchema = z.object({
  provider: z.literal('jira'),
  siteUrl: z.string().url(),
  projectKey: JiraProjectKeySchema,
  issueKey: JiraIssueKeySchema,
  issueId: NonEmptyStringSchema,
}).strict();

/**
 * Human/provider locator accepted at an HTTP boundary. Jira's numeric issue id
 * is intentionally optional here: it is an internal provider identifier and
 * the adapter resolves it from the issue key before anything is persisted.
 */
export const JiraIssueLocatorSchema = z.object({
  provider: z.literal('jira'),
  siteUrl: z.string().url(),
  projectKey: JiraProjectKeySchema,
  issueKey: JiraIssueKeySchema,
  issueId: NonEmptyStringSchema.optional(),
}).strict();

/**
 * `revision` is the provider revision (or a stable equivalent) and `hash` is
 * the exact snapshot hash used for optimistic concurrency.
 */
export const JiraIssueRevisionSchema = z.object({
  revision: NonEmptyStringSchema,
  hash: ContentHashSchema,
  updatedAt: IsoDateTimeStringSchema.optional(),
}).strict();

export const JiraIssueFieldsSchema = z.object({
  summary: NonEmptyStringSchema,
  description: JiraAdfDocumentSchema.nullable(),
  labels: z.array(JiraLabelSchema).max(100),
  customFields: JiraCustomFieldsSchema,
}).strict();

/** A read-through Jira view. It is not an approved artifact copy. */
export const JiraIssueSnapshotSchema = z.object({
  identity: JiraIssueIdentitySchema,
  revision: JiraIssueRevisionSchema,
  fields: JiraIssueFieldsSchema,
}).strict();

/**
 * Jira edits intentionally expose only fields the collaborative stages are
 * allowed to change. The non-empty refinement prevents publishing a no-op.
 */
export const JiraIssuePatchSchema = z.object({
  summary: NonEmptyStringSchema.max(255).optional(),
  description: JiraAdfDocumentSchema.nullable().optional(),
  labels: z.array(JiraLabelSchema).max(100).optional(),
  customFields: JiraCustomFieldsSchema.optional(),
}).strict().superRefine((patch, context) => {
  if (Object.keys(patch).length === 0) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Jira issue patch must change at least one allowed field',
    });
  }
});

export type JiraAdfNodeType = z.infer<typeof JiraAdfNodeSchema>;
export type JiraAdfDocument = z.infer<typeof JiraAdfDocumentSchema>;
export type JiraIssueIdentity = z.infer<typeof JiraIssueIdentitySchema>;
export type JiraIssueLocator = z.infer<typeof JiraIssueLocatorSchema>;
export type JiraIssueRevision = z.infer<typeof JiraIssueRevisionSchema>;
export type JiraIssueFields = z.infer<typeof JiraIssueFieldsSchema>;
export type JiraIssueSnapshot = z.infer<typeof JiraIssueSnapshotSchema>;
export type JiraIssuePatch = z.infer<typeof JiraIssuePatchSchema>;
export type JiraCustomFields = z.infer<typeof JiraCustomFieldsSchema>;
