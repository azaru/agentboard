import { describe, expect, it } from 'vitest';
import { parseConfluenceAdr } from './normalizers.js';

describe('confluence ADR parsing', () => {
  it('parses ADR metadata and sections from storage content', () => {
    const parsed = parseConfluenceAdr([
      '<table>',
      '<tr><th>Key</th><td>adr-memory-index</td></tr>',
      '<tr><th>Status</th><td>accepted</td></tr>',
      '<tr><th>Decision type</th><td>architecture</td></tr>',
      '<tr><th>Areas</th><td>memory, confluence</td></tr>',
      '<tr><th>Supersedes</th><td>adr-legacy-sync</td></tr>',
      '</table>',
      '<h2>Context</h2><p>Need one-way indexing.</p>',
      '<h2>Decision</h2><p>Read from Confluence and index.</p>',
      '<h2>Consequences</h2><p>Publishing stays explicit.</p>',
      '<h2>Constraints</h2><p>No DB access from adapter.</p>',
    ].join(''));

    expect(parsed).toMatchObject({
      ok: true,
      value: {
        key: 'adr-memory-index',
        status: 'accepted',
        decisionType: 'architecture',
        areaKeys: ['memory', 'confluence'],
        context: 'Need one-way indexing.',
        decision: 'Read from Confluence and index.',
        consequences: 'Publishing stays explicit.',
        constraints: 'No DB access from adapter.',
        supersedesKey: 'adr-legacy-sync',
      },
    });
    expect(parsed.ok && parsed.value.contentHash).toHaveLength(64);
  });

  it('returns structured errors when required metadata is missing', () => {
    const parsed = parseConfluenceAdr('<p>Status: accepted</p><h2>Decision</h2><p>Ship it.</p>');

    expect(parsed).toMatchObject({
      ok: false,
      metadata: {
        status: 'accepted',
      },
    });
    expect(parsed.ok).toBe(false);
    if (parsed.ok) {
      throw new Error('expected invalid ADR');
    }
    expect(parsed.errors).toContain('Key is required');
    expect(parsed.errors).toContain('Areas is required');
    expect(parsed.errors).toContainEqual(expect.stringContaining('Decision type must be one of'));
  });
});
