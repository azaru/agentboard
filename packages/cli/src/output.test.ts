import { describe, it, expect } from 'vitest';
import { formatTable, formatKeyValue } from './output.js';

describe('formatTable', () => {
  it('returns "(none)" for empty input', () => {
    expect(formatTable([])).toBe('(none)');
  });

  it('formats rows with aligned columns', () => {
    const rows = [
      { key: 'SOFT-1', state: 'intake', title: 'Fix bug' },
      { key: 'SOFT-2', state: 'ready-to-develop', title: 'Add feature' },
    ];
    const out = formatTable(rows);
    const lines = out.split('\n');
    // header, divider, 2 data rows
    expect(lines).toHaveLength(4);
    // header is uppercased
    expect(lines[0]).toContain('KEY');
    expect(lines[0]).toContain('STATE');
    expect(lines[0]).toContain('TITLE');
    // divider has dashes
    expect(lines[1]).toMatch(/^-+/);
    // data rows contain values
    expect(lines[2]).toContain('SOFT-1');
    expect(lines[3]).toContain('SOFT-2');
  });

  it('pads columns to equal width', () => {
    const rows = [
      { k: 'a', v: 'short' },
      { k: 'b', v: 'much longer value' },
    ];
    const out = formatTable(rows);
    const lines = out.split('\n');
    // all lines should have the same length (since both columns are padded)
    const lengths = lines.map((l) => l.length);
    expect(new Set(lengths).size).toBe(1);
  });

  it('handles null/undefined values as empty string', () => {
    const rows = [{ key: 'X', claimed_by: null }] as unknown as Record<string, unknown>[];
    const out = formatTable(rows);
    expect(out).toContain('X');
    expect(out).not.toContain('null');
  });
});

describe('formatKeyValue', () => {
  it('formats object as key: value lines', () => {
    const out = formatKeyValue({ key: 'SOFT-1', state: 'intake' });
    expect(out).toBe('key: SOFT-1\nstate: intake');
  });

  it('handles a single key', () => {
    expect(formatKeyValue({ x: 42 })).toBe('x: 42');
  });
});
