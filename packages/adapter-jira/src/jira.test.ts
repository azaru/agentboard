import { describe, it, expect } from 'vitest';
import { flattenAdf, deriveDeliveryId } from './index.js';

// ---- Unit: ADF flattening ----

describe('flattenAdf', () => {
  it('extracts text from a simple paragraph doc', () => {
    const doc = {
      type: 'doc',
      version: 1,
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Hello world' }],
        },
      ],
    };
    expect(flattenAdf(doc)).toBe('Hello world');
  });

  it('joins multiple paragraphs with newlines', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'First paragraph' }],
        },
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Second paragraph' }],
        },
      ],
    };
    expect(flattenAdf(doc)).toBe('First paragraph\nSecond paragraph');
  });

  it('handles nested text nodes within a paragraph', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Hello ' },
            { type: 'text', text: 'world' },
          ],
        },
      ],
    };
    expect(flattenAdf(doc)).toBe('Hello world');
  });

  it('returns empty string for doc with no content', () => {
    const doc = { type: 'doc', content: [] };
    expect(flattenAdf(doc)).toBe('');
  });

  it('returns text directly for a text node', () => {
    expect(flattenAdf({ type: 'text', text: 'hi' })).toBe('hi');
  });

  it('returns empty string for a text node with no text field', () => {
    expect(flattenAdf({ type: 'text' })).toBe('');
  });
});

// ---- Unit: delivery ID derivation ----

describe('deriveDeliveryId', () => {
  it('uses comment.id as suffix for comment_created events', () => {
    const body = {
      webhookEvent: 'comment_created',
      issue: { id: '10001' },
      comment: { id: '50001' },
    };
    expect(deriveDeliveryId(body)).toBe('comment_created:10001:50001');
  });

  it('uses changelog.id as suffix for issue_updated with changelog', () => {
    const body = {
      webhookEvent: 'jira:issue_updated',
      issue: { id: '10002' },
      changelog: { id: '99' },
    };
    expect(deriveDeliveryId(body)).toBe('jira:issue_updated:10002:99');
  });

  it('uses issue.fields.updated as suffix when no comment or changelog id', () => {
    const body = {
      webhookEvent: 'jira:issue_created',
      issue: { id: '10003', fields: { updated: '2024-01-01T00:00:00.000Z' } },
    };
    expect(deriveDeliveryId(body)).toBe('jira:issue_created:10003:2024-01-01T00:00:00.000Z');
  });

  it('produces different ids for different comment ids on same issue', () => {
    const base = { webhookEvent: 'comment_created', issue: { id: '10001' } };
    const id1 = deriveDeliveryId({ ...base, comment: { id: '1' } });
    const id2 = deriveDeliveryId({ ...base, comment: { id: '2' } });
    expect(id1).not.toBe(id2);
  });

  it('returns null when no stable identifier is available', () => {
    // Empty body has no comment.id, changelog.id, or fields.updated → unstable
    const id = deriveDeliveryId({});
    expect(id).toBeNull();
  });
});
