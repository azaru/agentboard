import { z } from 'zod';

const IsoDateTimeStringSchema = z.string().datetime({ offset: true });
const UnknownRecordSchema = z.record(z.unknown());

export const ProjectEventSchema = z.object({
  id: z.string(),
  occurredAt: IsoDateTimeStringSchema,
  type: z.string(),
  projectId: z.string().nullable(),
  taskId: z.string().nullable(),
  runId: z.string().nullable(),
  actor: z.string(),
  payload: UnknownRecordSchema,
}).strict();

export const ProjectEventsQuerySchema = z.object({
  since: z.string().optional(),
  task: z.string().optional(),
  type: z.string().optional(),
  project: z.string().optional(),
  token: z.string().optional(),
}).strict();

export type ProjectEvent = z.infer<typeof ProjectEventSchema>;
export type ProjectEventsQuery = z.infer<typeof ProjectEventsQuerySchema>;
