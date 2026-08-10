import type { QueryResultRow } from 'pg';
import { z } from 'zod';
import type { Db } from '../../../types.js';

export type ProductResetDb = Db;

export function json(value: unknown): string {
  return JSON.stringify(value);
}

export function parseJson<T>(schema: z.ZodType<T>, value: unknown, label: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new Error(`Invalid ${label} persisted in PostgreSQL: ${parsed.error.message}`);
  }
  return parsed.data;
}

export function oneOrNull<T extends QueryResultRow>(rows: T[]): T | null {
  return rows[0] ?? null;
}

export function one<T extends QueryResultRow>(rows: T[], description: string): T {
  const row = rows[0];
  if (!row) throw new Error(`${description} was not found`);
  return row;
}

export function assertPositiveLimit(limit: number, name: string): void {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error(`${name} must be a positive integer`);
  }
}
