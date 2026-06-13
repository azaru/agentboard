import { describe, it, expect } from 'vitest';
import { parseSseChunk } from './sse.js';

describe('parseSseChunk', () => {
  it('parses a single complete event', () => {
    const { events, buffer } = parseSseChunk('', 'id: 1\ndata: {"foo":"bar"}\n\n');
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({ id: '1', data: '{"foo":"bar"}' });
    expect(buffer).toBe('');
  });

  it('buffers an incomplete event', () => {
    const { events, buffer } = parseSseChunk('', 'id: 1\ndata: hello');
    expect(events).toHaveLength(0);
    expect(buffer).toBe('id: 1\ndata: hello');
  });

  it('handles an event split across two chunks', () => {
    const first = parseSseChunk('', 'id: 42\ndata: parti');
    expect(first.events).toHaveLength(0);

    const second = parseSseChunk(first.buffer, 'al\n\n');
    expect(second.events).toHaveLength(1);
    expect(second.events[0]).toEqual({ id: '42', data: 'partial' });
    expect(second.buffer).toBe('');
  });

  it('parses multiple events in one chunk', () => {
    const { events } = parseSseChunk(
      '',
      'id: 1\ndata: first\n\nid: 2\ndata: second\n\n',
    );
    expect(events).toHaveLength(2);
    expect(events[0].data).toBe('first');
    expect(events[1].data).toBe('second');
  });

  it('skips comment / heartbeat lines', () => {
    const { events, buffer } = parseSseChunk('', ': heartbeat\n\n');
    expect(events).toHaveLength(0);
    expect(buffer).toBe('');
  });

  it('skips blocks with no data field', () => {
    const { events } = parseSseChunk('', 'id: 99\nevent: ping\n\n');
    expect(events).toHaveLength(0);
  });

  it('handles event type field', () => {
    const { events } = parseSseChunk('', 'id: 5\nevent: task.created\ndata: {}\n\n');
    expect(events[0]).toEqual({ id: '5', event: 'task.created', data: '{}' });
  });

  it('strips leading space from value', () => {
    const { events } = parseSseChunk('', 'data: hello world\n\n');
    expect(events[0].data).toBe('hello world');
  });

  it('tracks last id across multiple calls', () => {
    const r1 = parseSseChunk('', 'id: 10\ndata: a\n\n');
    expect(r1.events[0].id).toBe('10');
    const r2 = parseSseChunk(r1.buffer, 'id: 11\ndata: b\n\n');
    expect(r2.events[0].id).toBe('11');
  });

  it('handles chunk boundary exactly at \\n\\n', () => {
    // First chunk ends right before the double newline
    const r1 = parseSseChunk('', 'id: 7\ndata: x\n');
    expect(r1.events).toHaveLength(0);
    const r2 = parseSseChunk(r1.buffer, '\n');
    expect(r2.events).toHaveLength(1);
    expect(r2.events[0].data).toBe('x');
  });
});
