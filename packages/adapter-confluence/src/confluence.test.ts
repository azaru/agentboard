import { describe, expect, it } from 'vitest';
import { confluenceStorageToMarkdown, markdownToConfluenceStorage } from './index.js';

describe('confluence document conversion', () => {
  it('converts Confluence storage html to markdown-ish text', () => {
    const storage = '<h1>Runbook</h1><p>Deploy &amp; verify</p><ul><li>Check logs</li><li>Notify team</li></ul>';
    const markdown = confluenceStorageToMarkdown(storage);
    expect(markdown).toContain('# Runbook');
    expect(markdown).toContain('Deploy & verify');
    expect(markdown).toContain('- Check logs');
    expect(markdown).toContain('- Notify team');
  });

  it('converts markdown artifacts to Confluence storage html', () => {
    const storage = markdownToConfluenceStorage('# Refined spec\n\n- one\n- two\n\nShip <carefully>');
    expect(storage).toContain('<h1>Refined spec</h1>');
    expect(storage).toContain('<ul><li>one</li><li>two</li></ul>');
    expect(storage).toContain('<p>Ship &lt;carefully&gt;</p>');
  });
});
