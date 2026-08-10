import { z } from 'zod';

/** A string that is safe to use as a persisted/domain identifier. */
export const NonEmptyStringSchema = z.string().trim().min(1);

export const IsoDateTimeStringSchema = z.string().datetime({ offset: true });

/**
 * JSON values are used for Jira custom fields and for the parts of ADF that
 * Jira leaves provider-defined.  Keeping this schema recursive prevents
 * accidental `unknown` values crossing the control-plane boundary.
 */
export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

export const JsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number().finite(),
    z.boolean(),
    z.null(),
    z.array(JsonValueSchema),
    z.record(JsonValueSchema),
  ]),
);

export const JsonObjectSchema: z.ZodType<{ [key: string]: JsonValue }> =
  z.record(JsonValueSchema);

export const ContentHashSchema = NonEmptyStringSchema.max(256);

export type IsoDateTimeString = z.infer<typeof IsoDateTimeStringSchema>;
