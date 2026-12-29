// The conversation loop: send the question to Claude, run any tools it asks for, send the results back,
// repeat until it answers. Everything the screen needs comes out as events.
// The model call is injected (StreamTurn) so the loop is tested with a fake model and no API key.

import type Anthropic from '@anthropic-ai/sdk';
import { forModel } from './compact';
import { runTool, toolDefinitions, type Audience } from './registry';

export type AskUsage = { input: number; output: number; cacheRead: number; cacheWrite: number };

export type AskEvent =
  | { type: 'text'; text: string }
  | { type: 'tool'; id: string; name: string; label: string; status: 'running' | 'done' | 'error'; ms?: number; input?: unknown }
  /** The raw result of a tool the screen can draw as a table or card. */
  | { type: 'data'; tool: string; data: unknown }
  | { type: 'done'; usage: AskUsage; rounds: number; tools: string[] }
  | { type: 'error'; message: string };

export type TurnRequest = {
  system: string;
  messages: Anthropic.MessageParam[];
  tools: Anthropic.Tool[];
  onText: (delta: string) => void;
};
export type StreamTurn = (req: TurnRequest) => Promise<Anthropic.Message>;

export type ChatTurn = { role: 'user' | 'assistant'; content: string };

const TOOL_LABEL: Record<string, string> = {
  search_tournaments: 'Finding the tournament',
  tournament_cuts: 'Reading its cuts',
  cuts_by_level: 'Comparing cuts',
  my_profile: 'Checking your points',
  player_profile: 'Looking up the player',
  entry_check: 'Checking what you would get into',
};
export const toolLabel = (name: string) => TOOL_LABEL[name] ?? 'Looking that up';

/** Tools whose result the screen draws as a card, so the answer shows a real table instead of paragraphs. */
export const CARD_TOOLS = new Set(['my_profile', 'player_profile', 'entry_check']);

export const MAX_TOOL_RESULT_CHARS = 60_000;
export const MAX_ROUNDS = 6;

function clip(text: string): string {
  if (text.length <= MAX_TOOL_RESULT_CHARS) return text;
  return `${text.slice(0, MAX_TOOL_RESULT_CHARS)}\n…[cut off: ${text.length - MAX_TOOL_RESULT_CHARS} more characters. Narrow the dates, levels or number of events and ask again.]`;
}

export async function runAsk(opts: {
  system: string;
  history: ChatTurn[];
  streamTurn: StreamTurn;
  onEvent: (e: AskEvent) => void;
  maxRounds?: number;
  /** Each model call's own usage, as soon as it is billed, so a run that ends early still gets counted. */
  onUsage?: (u: AskUsage) => void;
  /** owner (default) has the saved profile tools; public does not. */
  audience?: Audience;
}): Promise<void> {
  const { system, history, streamTurn, onEvent } = opts;
  const maxRounds = opts.maxRounds ?? MAX_ROUNDS;
  const audience = opts.audience ?? 'owner';
  const tools = toolDefinitions(audience);
  const messages: Anthropic.MessageParam[] = history.map((t) => ({ role: t.role, content: t.content }));
  const usage: AskUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const used: string[] = [];
  let retriedEmpty = false;

  for (let round = 1; round <= maxRounds; round++) {
    const message = await streamTurn({ system, messages, tools, onText: (text) => onEvent({ type: 'text', text }) });
    usage.input += message.usage?.input_tokens ?? 0;
    usage.output += message.usage?.output_tokens ?? 0;
    usage.cacheRead += message.usage?.cache_read_input_tokens ?? 0;
    usage.cacheWrite += message.usage?.cache_creation_input_tokens ?? 0;
    opts.onUsage?.({
      input: message.usage?.input_tokens ?? 0,
      output: message.usage?.output_tokens ?? 0,
      cacheRead: message.usage?.cache_read_input_tokens ?? 0,
      cacheWrite: message.usage?.cache_creation_input_tokens ?? 0,
    });

    const stop = String(message.stop_reason);
    if (stop === 'refusal') {
      onEvent({ type: 'error', message: "I can't help with that one." });
      return;
    }

    const calls = message.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
    // The length limit was used up before a single word of answer (long thinking): try once more instead of showing nothing.
    const wroteText = message.content.some((b) => b.type === 'text' && b.text.trim().length > 0);
    if (stop === 'max_tokens' && calls.length === 0 && !wroteText && !retriedEmpty) {
      retriedEmpty = true;
      round -= 1;
      continue;
    }
    if (stop === 'max_tokens' && calls.length === 0) {
      onEvent({ type: 'text', text: '\n\n_(That answer was cut off. Ask me to continue.)_' });
    }
    if (calls.length === 0 || stop !== 'tool_use') {
      onEvent({ type: 'done', usage, rounds: round, tools: used });
      return;
    }

    messages.push({ role: 'assistant', content: message.content });
    const results = await Promise.all(
      calls.map(async (call): Promise<Anthropic.ToolResultBlockParam> => {
        used.push(call.name);
        onEvent({ type: 'tool', id: call.id, name: call.name, label: toolLabel(call.name), status: 'running', input: call.input });
        const t0 = Date.now();
        const result = await runTool(call.name, call.input, audience);
        onEvent({ type: 'tool', id: call.id, name: call.name, label: toolLabel(call.name), status: result.ok ? 'done' : 'error', ms: Date.now() - t0 });
        // the model can say a sentence is enough (show_table: false), so not every lookup puts a table on the screen
        if (result.ok && CARD_TOOLS.has(call.name) && (call.input as { show_table?: boolean } | null)?.show_table !== false) {
          try {
            const data = JSON.parse(result.text);
            // a name that matched nobody (or several players) has nothing to draw
            if (!(call.name === 'player_profile' && data?.found === false)) onEvent({ type: 'data', tool: call.name, data });
          } catch {
            /* the model still gets the text; just no card */
          }
        }
        return { type: 'tool_result', tool_use_id: call.id, content: clip(forModel(call.name, result.text, MAX_TOOL_RESULT_CHARS)), ...(result.ok ? {} : { is_error: true }) };
      })
    );
    messages.push({ role: 'user', content: results });
  }

  onEvent({ type: 'text', text: '\n\n_(I stopped after several lookups. Try asking something narrower.)_' });
  onEvent({ type: 'done', usage, rounds: maxRounds, tools: used });
}
