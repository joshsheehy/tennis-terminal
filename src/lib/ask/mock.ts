/* eslint-disable @typescript-eslint/no-explicit-any -- test-mode templates read loosely-typed tool JSON */
// Test mode (ASK_MOCK=1): no Claude, no API key. It picks a tool from keywords in the question, runs the REAL tool
// against the real database, and writes a short templated answer; the screen draws the table itself from the
// tool's data. It cannot read a question the way the AI can, so it only recognises a handful of phrasings. It
// exists to try the screen and the tools before any money is spent. Every answer says it is scripted.

import type Anthropic from '@anthropic-ai/sdk';
import type { StreamTurn } from './engine';

type Block = Anthropic.ContentBlock;
const message = (content: unknown[], stop: 'tool_use' | 'end_turn'): Anthropic.Message =>
  ({
    id: `mock_${Math.random().toString(36).slice(2)}`,
    type: 'message',
    role: 'assistant',
    model: 'mock',
    content: content as Block[],
    stop_reason: stop,
    stop_sequence: null,
    usage: { input_tokens: 0, output_tokens: 0 },
  }) as unknown as Anthropic.Message;

function lastUserText(messages: Anthropic.MessageParam[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === 'user' && typeof m.content === 'string') return m.content;
  }
  return '';
}

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const short = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const NEXT = '\n\nNEXT: What am I defending? | Entry deadlines coming up | Main draws I made this year';

const SCHEDULING = /\bplan\b|schedule|swing|season|should i play|what to play/i;
const NO_SCHEDULING = `Season and schedule planning isn't available yet. I can show what you are defending, what you would get into, and when entries close.${NEXT}`;

const EXPLAIN = /based (off|on)|how (does|do|is|are|did)|why\b|explain|what does (this|that)|where (does|do|is|are)|how .* work/i;
const METHOD = `**How these numbers work**

- **Cuts are real.** Each is the last ranking that got into that draw, read from the official draw sheets, season by season. Nothing is predicted.
- **"3 of 5"** means your ranking would have got in during 3 of the last 5 seasons, using that event's real cut for each season. There are no percentages.
- **"Would have made it"** is a plain fact: would your ranking have made the latest real cut on record.
- **Doubles teams** enter on each player's best ranking (singles or doubles) added together.
- **Expected points** come from what players ranked near you scored at that level in 2025.

_(In test mode I can only recognise a few kinds of question. The real AI answers anything about this.)_${NEXT}`;

function pickTool(q: string): { name: string; input: Record<string, unknown> } {
  const text = q.toLowerCase();
  const today = iso(Date.now());
  const year = today.slice(0, 4);
  const plus = (days: number) => iso(Date.now() + days * 86_400_000);
  const ranked = /ranked\s+(\d{2,4})/.exec(text);
  const partner = /partner[^0-9]*(\d{2,4})/.exec(text);

  if (/deadline|due soon|closing|coming up/.test(text)) return { name: 'entry_check', input: { from: today, to: plus(35), levels: ['Challenger'], sort: 'deadline' } };
  if (/defend|expir|my points|dropping|drop off/.test(text)) return { name: 'my_profile', input: {} };
  if (/lowest|easiest|toughest|typical|median|hardest/.test(text) && /\bcut/.test(text)) {
    return { name: 'cuts_by_level', input: { year: Number(year) - 1, levels: [/atp 250/.test(text) ? 'ATP 250' : 'Challenger'], event: 'singles', draw: /qualif/.test(text) ? 'qualifying' : 'main' } };
  }
  if (/would have|gotten into|got into|this year|so far/.test(text)) {
    return { name: 'entry_check', input: { from: `${year}-01-01`, to: today, levels: ['Challenger'], ...(/main draw/.test(text) ? { show: 'singles_main_draw' } : {}) } };
  }
  const january = /january|jan\b/.test(text);
  const from = january ? `${Number(year) + (Number(today.slice(5, 7)) > 1 ? 1 : 0)}-01-01` : today;
  return {
    name: 'entry_check',
    input: {
      from,
      to: january ? `${from.slice(0, 4)}-01-31` : plus(56),
      levels: ['Challenger'],
      ...(ranked ? { singles_rank: Number(ranked[1]) } : {}),
      ...(partner ? { partner_rank: Number(partner[1]) } : {}),
    },
  };
}

function answerFrom(name: string, raw: string): string {
  let data: any;
  try {
    data = JSON.parse(raw);
  } catch {
    return `The lookup failed: ${raw.slice(0, 200)}${NEXT}`;
  }
  if (name === 'entry_check') {
    const events: any[] = data.events ?? [];
    if (events.length === 0) return `Nothing matched between ${data.window}. Try a wider window or a different level.${NEXT}`;
    if (data.sort === 'deadline' && events[0]?.next_deadline) {
      const first = events[0];
      return `**${events.length} events** still open. Soonest: **${first.name}**, ${first.next_deadline.draw.toLowerCase()} closes **${short(first.next_deadline.date)}** (${first.next_deadline.days_left} days).${NEXT}`;
    }
    const share = (e: any) => (e.singles.main_draw_record ? e.singles.main_draw_record.made / e.singles.main_draw_record.of : 0);
    const best = events.filter((e) => e.singles?.main_draw_record).sort((a, b) => share(b) - share(a)).slice(0, 3);
    const filter = data.filter ? ` (filtered: ${String(data.filter).replace(/_/g, ' ')}; ${data.events_before_filter} before filtering)` : '';
    const names = best.length ? ` Best singles records: ${best.map((e) => `**${e.name}** (main draw in ${e.singles.main_draw_record.made} of the last ${e.singles.main_draw_record.of} years)`).join(', ')}.` : '';
    const proj = data.projected_events ? ` ${data.projected_events} are projected from last season's dates.` : '';
    return `**${data.events_total} events** between ${short(data.window.split(' to ')[0])} and ${short(data.window.split(' to ')[1])}${filter}.${names}${proj}${NEXT}`;
  }
  if (name === 'my_profile') {
    const months: any[] = data.doubles?.expiring_by_month ?? [];
    const biggest = [...months].sort((a, b) => b.points_expiring - a.points_expiring)[0];
    return `**Doubles #${data.doubles.rank}** (${data.doubles.points} pts) and **singles #${data.singles.rank}** (${data.singles.points} pts).${biggest ? ` Your biggest doubles drop is **${biggest.month}** (${biggest.points_expiring} pts).` : ''}${NEXT}`;
  }
  if (name === 'cuts_by_level') {
    const t = data.toughest;
    const e = data.easiest;
    return `Across ${data.events_with_cut} events in ${data.year}: toughest was **${t?.name} (${t?.cut})**, easiest **${e?.name} (${e?.cut})**, median **${data.median_cut}**. A lower number is harder to get into.${NEXT}`;
  }
  return `Done.${NEXT}`;
}

async function stream(text: string, onText: (t: string) => void) {
  for (const piece of text.match(/[\s\S]{1,40}/g) ?? []) {
    onText(piece);
    await new Promise((r) => setTimeout(r, 12));
  }
}

export function mockStreamTurn(): StreamTurn {
  return async ({ messages, onText }) => {
    const last = messages[messages.length - 1];
    const resultBlock = Array.isArray(last?.content) ? (last.content as Anthropic.ToolResultBlockParam[]).find((b) => b.type === 'tool_result') : undefined;
    if (resultBlock) {
      const prior = messages[messages.length - 2];
      const toolName = Array.isArray(prior?.content) ? ((prior.content as Anthropic.ContentBlock[]).find((b) => b.type === 'tool_use') as Anthropic.ToolUseBlock | undefined)?.name ?? '' : '';
      const body = typeof resultBlock.content === 'string' ? resultBlock.content : '';
      const text = `_Test mode: a scripted answer from real data, not the AI._\n\n${answerFrom(toolName, body)}`;
      await stream(text, onText);
      return message([{ type: 'text', text }], 'end_turn');
    }
    const question = lastUserText(messages);
    if (SCHEDULING.test(question) && !/defend|deadline|cut|get into|gotten into/i.test(question)) {
      const text = `_Test mode: a scripted answer, not the AI._\n\n${NO_SCHEDULING}`;
      await stream(text, onText);
      return message([{ type: 'text', text }], 'end_turn');
    }
    if (EXPLAIN.test(question) && !/\bplan\b|cut|defend|deadline/i.test(question)) {
      const text = `_Test mode: a scripted answer, not the AI._\n\n${METHOD}`;
      await stream(text, onText);
      return message([{ type: 'text', text }], 'end_turn');
    }
    const pick = pickTool(question);
    return message([{ type: 'tool_use', id: `toolu_${Math.random().toString(36).slice(2)}`, name: pick.name, input: pick.input }], 'tool_use');
  };
}
