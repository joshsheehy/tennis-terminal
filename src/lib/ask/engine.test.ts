import type Anthropic from '@anthropic-ai/sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./registry', () => ({
  toolDefinitions: () => [{ name: 'entry_check', description: 'x', input_schema: { type: 'object' } }],
  runTool: vi.fn(),
}));

import { MAX_TOOL_RESULT_CHARS, runAsk, type AskEvent, type StreamTurn } from './engine';
import { runTool } from './registry';

const reply = (content: unknown[], stop: string, usage = { input_tokens: 10, output_tokens: 5 }): Anthropic.Message =>
  ({ id: 'm', type: 'message', role: 'assistant', model: 'fake', content, stop_reason: stop, stop_sequence: null, usage }) as unknown as Anthropic.Message;
const toolCall = (id = 't1') => reply([{ type: 'tool_use', id, name: 'entry_check', input: { from: '2027-01-01' } }], 'tool_use');
const answer = (text: string) => reply([{ type: 'text', text }], 'end_turn');

async function run(turns: Anthropic.Message[], extra: Partial<Parameters<typeof runAsk>[0]> = {}) {
  const events: AskEvent[] = [];
  const seen: Anthropic.MessageParam[][] = [];
  let i = 0;
  const streamTurn: StreamTurn = async ({ messages, onText }) => {
    seen.push(JSON.parse(JSON.stringify(messages)));
    const m = turns[Math.min(i++, turns.length - 1)];
    for (const b of m.content) if (b.type === 'text') onText(b.text);
    return m;
  };
  await runAsk({ system: 's', history: [{ role: 'user', content: 'q' }], streamTurn, onEvent: (e) => events.push(e), ...extra });
  return { events, seen };
}

describe('runAsk', () => {
  beforeEach(() => vi.mocked(runTool).mockReset());

  it('runs the tool the model asks for, sends the result back, and streams the answer', async () => {
    vi.mocked(runTool).mockResolvedValue({ ok: true, text: '{"events":[]}' });
    const { events, seen } = await run([toolCall(), answer('Here you go.\n\nNEXT: a | b')]);

    expect(events.filter((e) => e.type === 'tool').map((e) => (e as { status: string }).status)).toEqual(['running', 'done']);
    expect(events.find((e) => e.type === 'text')).toMatchObject({ text: 'Here you go.\n\nNEXT: a | b' });
    const done = events[events.length - 1] as Extract<AskEvent, { type: 'done' }>;
    expect(done).toMatchObject({ type: 'done', rounds: 2, tools: ['entry_check'] });
    expect(done.usage).toMatchObject({ input: 20, output: 10 });

    // the second request carries the assistant's tool call and our result
    const second = seen[1];
    expect(second[1].role).toBe('assistant');
    expect(JSON.stringify(second[2])).toContain('tool_result');
    expect(JSON.stringify(second[2])).toContain('{\\"events\\":[]}');
  });

  it('sends the raw result of a table tool to the screen, with the inputs of each lookup', async () => {
    vi.mocked(runTool).mockResolvedValue({ ok: true, text: '{"events":[{"name":"X"}]}' });
    const { events } = await run([toolCall(), answer('ok')]);
    expect(events.find((e) => e.type === 'data')).toEqual({ type: 'data', tool: 'entry_check', data: { events: [{ name: 'X' }] } });
    expect(events.find((e) => e.type === 'tool' && e.status === 'running')).toMatchObject({ input: { from: '2027-01-01' } });
  });

  it('does not send a card for a tool that has none, or for a failed lookup', async () => {
    vi.mocked(runTool).mockResolvedValue({ ok: false, text: 'Error: nope' });
    const failed = await run([toolCall(), answer('sorry')]);
    expect(failed.events.some((e) => e.type === 'data')).toBe(false);

    vi.mocked(runTool).mockResolvedValue({ ok: true, text: '{}' });
    const other = await run([reply([{ type: 'tool_use', id: 't9', name: 'cuts_by_level', input: {} }], 'tool_use'), answer('ok')]);
    expect(other.events.some((e) => e.type === 'data')).toBe(false);
  });

  it('tells the model when a tool failed, so it can recover or say so', async () => {
    vi.mocked(runTool).mockResolvedValue({ ok: false, text: 'Error: bad input' });
    const { events, seen } = await run([toolCall(), answer('Sorry.')]);
    expect(events.find((e) => e.type === 'tool' && e.status === 'error')).toBeTruthy();
    expect(JSON.stringify(seen[1][2])).toContain('is_error');
  });

  it('cuts off a runaway loop instead of looping forever', async () => {
    vi.mocked(runTool).mockResolvedValue({ ok: true, text: '{}' });
    const { events } = await run([toolCall()], { maxRounds: 3 });
    expect(vi.mocked(runTool)).toHaveBeenCalledTimes(3);
    expect(events.some((e) => e.type === 'text' && /stopped after several lookups/.test(e.text))).toBe(true);
    expect(events[events.length - 1]).toMatchObject({ type: 'done', rounds: 3 });
  });

  it('turns a refusal into a short message', async () => {
    const { events } = await run([reply([], 'refusal')]);
    expect(events).toEqual([{ type: 'error', message: "I can't help with that one." }]);
  });

  it('clips an enormous tool result before sending it to the model', async () => {
    vi.mocked(runTool).mockResolvedValue({ ok: true, text: 'x'.repeat(MAX_TOOL_RESULT_CHARS + 5000) });
    const { seen } = await run([toolCall(), answer('ok')]);
    const sent = (seen[1][2].content as { content: string }[])[0].content;
    expect(sent.length).toBeLessThan(MAX_TOOL_RESULT_CHARS + 300);
    expect(sent).toContain('cut off');
  });

  it('says so when an answer hit the length limit', async () => {
    const { events } = await run([reply([{ type: 'text', text: 'Partial' }], 'max_tokens')]);
    expect(events.some((e) => e.type === 'text' && /cut off/.test(e.text))).toBe(true);
  });

  it('tries once more when the length limit is used up before any words', async () => {
    const { events, seen } = await run([reply([{ type: 'thinking', thinking: '…' }], 'max_tokens'), answer('Here it is')]);
    expect(seen).toHaveLength(2);
    expect(events.some((e) => e.type === 'text' && /Here it is/.test(e.text))).toBe(true);
    expect(events.some((e) => e.type === 'text' && /cut off/.test(e.text))).toBe(false);
  });

  it('retries an empty cut-off only once', async () => {
    const empty = reply([{ type: 'thinking', thinking: '…' }], 'max_tokens');
    const { events, seen } = await run([empty, empty, empty]);
    expect(seen).toHaveLength(2);
    expect(events.some((e) => e.type === 'text' && /cut off/.test(e.text))).toBe(true);
  });

  it('leaves the table off when the model says a sentence is enough', async () => {
    vi.mocked(runTool).mockResolvedValue({ ok: true, text: '{"events":[]}' });
    const quiet = reply([{ type: 'tool_use', id: 'q1', name: 'entry_check', input: { show_table: false } }], 'tool_use');
    const { events } = await run([quiet, answer('No.')]);
    expect(events.filter((e) => e.type === 'data')).toHaveLength(0);
    const loud = await run([toolCall(), answer('Here.')]);
    expect(loud.events.filter((e) => e.type === 'data')).toHaveLength(1);
  });
});
