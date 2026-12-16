// Runs the REAL Claude code path (SDK, streaming, tool round trip) against a fake Anthropic server on this
// machine, so the shape of what we send is checked without an API key or any cost.

import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('./registry', () => ({
  toolDefinitions: () => [{ name: 'my_profile', description: 'x'.repeat(50), input_schema: { type: 'object', properties: {} } }],
  runTool: vi.fn(async () => ({ ok: true, text: '{"doubles":{"rank":219}}' })),
}));

const sse = (events: object[]) => events.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
const start = { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 120, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 80 } } };

const toolTurn = sse([
  start,
  { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_1', name: 'my_profile', input: {} } },
  { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{}' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 15 } },
  { type: 'message_stop' },
]);
const textTurn = sse([
  start,
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'You are **#219** in doubles.' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '\n\nNEXT: Plan my season | What expires?' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 30 } },
  { type: 'message_stop' },
]);

const requests: { headers: http.IncomingHttpHeaders; body: Record<string, unknown> }[] = [];
let server: http.Server;

beforeAll(async () => {
  // The shared test setup is browser-like (jsdom), which the Anthropic SDK refuses to run in. This is server code.
  vi.stubGlobal('window', undefined);
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      requests.push({ headers: req.headers, body: JSON.parse(raw) });
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(requests.length === 1 ? toolTurn : textTurn);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  vi.stubEnv('ANTHROPIC_BASE_URL', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  vi.stubEnv('ANTHROPIC_API_KEY', 'test-key-not-real');
  vi.stubEnv('ASK_MODEL', '');
  vi.stubEnv('ASK_EFFORT', '');
});
afterAll(() => {
  server.close();
  vi.unstubAllGlobals();
});

describe('the real Claude request', () => {
  it('asks the cheapest model, streams, caches the instructions, sends the tools, and round-trips a tool call', async () => {
    const { runAsk } = await import('./engine');
    const { claudeStreamTurn, DEFAULT_MODEL } = await import('./claude');
    const events: { type: string; [k: string]: unknown }[] = [];
    await runAsk({
      system: 'You are the assistant.',
      history: [{ role: 'user', content: 'What am I defending?' }],
      streamTurn: claudeStreamTurn(),
      onEvent: (e) => events.push(e),
    });

    expect(requests).toHaveLength(2);
    const first = requests[0].body as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(DEFAULT_MODEL).toBe('claude-haiku-5-5');
    expect(first.model).toBe('claude-haiku-5-5');
    expect(first.stream).toBe(true);
    expect(first.max_tokens).toBe(4000);
    expect(first.output_config).toEqual({ effort: 'medium' });
    expect(first.system).toEqual([{ type: 'text', text: 'You are the assistant.', cache_control: { type: 'ephemeral' } }]);
    expect(first.tools[0]).toMatchObject({ name: 'my_profile', input_schema: { type: 'object' } });
    expect(first.messages).toEqual([{ role: 'user', content: 'What am I defending?' }]);
    expect(first).not.toHaveProperty('temperature'); // sampling settings are rejected on current models
    expect(first).not.toHaveProperty('tool_choice'); // forcing a tool is rejected on current models
    expect(requests[0].headers.authorization).toBe('Bearer test-key-not-real');

    // the second request replays the assistant's tool call and our result, as the API requires
    const second = requests[1].body as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(second.messages[1]).toMatchObject({ role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'my_profile' }] });
    expect(second.messages[2]).toEqual({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '{"doubles":{"rank":219}}' }] });

    const text = events.filter((e) => e.type === 'text').map((e) => e.text).join('');
    expect(text).toBe('You are **#219** in doubles.\n\nNEXT: Plan my season | What expires?');
    const done = events[events.length - 1] as { type: string; usage: { input: number; output: number; cacheWrite: number }; rounds: number; tools: string[] };
    expect(done).toMatchObject({ type: 'done', rounds: 2, tools: ['my_profile'] });
    expect(done.usage.input).toBe(240); // 120 per request
    expect(done.usage.cacheWrite).toBe(160);
    expect(events.filter((e) => e.type === 'tool').map((e) => e.status)).toEqual(['running', 'done']);
  });
});
