/**
 * Human-readable output helpers. No color libraries — plain text only.
 */

/**
 * Format an array of objects as a compact aligned table.
 * Columns are derived from the first object's keys.
 */
export function formatTable(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return '(none)';

  const keys = Object.keys(rows[0]);
  const widths: Record<string, number> = {};

  for (const k of keys) {
    widths[k] = k.length;
  }
  for (const row of rows) {
    for (const k of keys) {
      const val = String(row[k] ?? '');
      if (val.length > widths[k]) widths[k] = val.length;
    }
  }

  const header = keys.map((k) => k.toUpperCase().padEnd(widths[k])).join('  ');
  const divider = keys.map((k) => '-'.repeat(widths[k])).join('  ');
  const body = rows
    .map((row) => keys.map((k) => String(row[k] ?? '').padEnd(widths[k])).join('  '))
    .join('\n');

  return [header, divider, body].join('\n');
}

/**
 * Format an object as key: value lines.
 */
export function formatKeyValue(obj: Record<string, unknown>): string {
  return Object.entries(obj)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');
}
