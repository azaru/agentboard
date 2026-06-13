/**
 * Minimal SSE parser for a byte stream.
 *
 * Splits on '\n\n' boundaries, tracks 'id:' field for reconnect,
 * and emits parsed events.
 */

export interface SseEvent {
  id?: string;
  event?: string;
  data?: string;
}

/**
 * Parse a batch of text (may span multiple or partial events).
 * Returns all complete events found and any leftover partial text.
 */
export function parseSseChunk(
  buffer: string,
  newText: string,
): { events: SseEvent[]; buffer: string } {
  const combined = buffer + newText;
  const parts = combined.split('\n\n');
  // last element is the incomplete trailing chunk
  const remaining = parts.pop() ?? '';
  const events: SseEvent[] = [];

  for (const block of parts) {
    const event = parseBlock(block);
    if (event !== null) events.push(event);
  }

  return { events, buffer: remaining };
}

function parseBlock(block: string): SseEvent | null {
  const lines = block.split('\n');
  const ev: SseEvent = {};
  let hasData = false;

  for (const line of lines) {
    if (line.startsWith(':')) {
      // comment / heartbeat — skip
      continue;
    }
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const field = line.slice(0, colonIdx).trim();
    const value = line.slice(colonIdx + 1).replace(/^ /, '');

    if (field === 'id') ev.id = value;
    else if (field === 'event') ev.event = value;
    else if (field === 'data') {
      ev.data = value;
      hasData = true;
    }
  }

  if (!hasData) return null;
  return ev;
}
