/* eslint-disable @typescript-eslint/no-explicit-any -- test-mode templates read loosely-typed tool JSON */
// Test mode (ASK_MOCK=1): no Claude, no API key. It picks a tool from keywords in the question, runs the REAL tool
// against the real database, and writes a templated answer from the result. It exists to try the screen, the
// tools and the limits on a phone before any money is spent. Every answer says it is scripted.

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

function pickTool(q: string): { name: string; input: Record<string, unknown> } {
  const text = q.toLowerCase();
  const today = new Date().toISOString().slice(0, 10);
  const plus = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const ranked = /ranked\s+(\d{2,4})/.exec(text);
  if (/\bplan\b|season|schedule/.test(text)) return { name: 'plan_year', input: {} };
  if (/defend|expir|my points|drop/.test(text)) return { name: 'my_profile', input: {} };
  if (/lowest|easiest|toughest|typical|median|hardest/.test(text) && /\bcut/.test(text)) {
    return { name: 'cuts_by_level', input: { year: new Date().getUTCFullYear() - 1, levels: [/atp 250/.test(text) ? 'ATP 250' : 'Challenger'], event: 'singles', draw: /qualif/.test(text) ? 'qualifying' : 'main' } };
  }
  const from = /january|jan\b/.test(text) ? `${Number(today.slice(0, 4)) + (Number(today.slice(5, 7)) > 1 ? 1 : 0)}-01-01` : today;
  const to = /january|jan\b/.test(text) ? `${from.slice(0, 4)}-01-31` : plus(56);
  return { name: 'entry_check', input: { from, to, levels: ['Challenger'], ...(ranked ? { singles_rank: Number(ranked[1]) } : {}) } };
}

const NEXT = '\n\nNEXT: Plan my season | What am I defending? | Check another month';
const md = (s: unknown) => String(s ?? '—').replace(/\|/g, '/');
const short = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

function answerFrom(name: string, raw: string): string {
  let data: any;
  try {
    data = JSON.parse(raw);
  } catch {
    return `The lookup failed: ${raw.slice(0, 200)}${NEXT}`;
  }
  if (name === 'entry_check') {
    const rows = (data.events ?? []).slice(0, 8).map((e: any) => {
      const s = e.singles ? `${e.singles.verdict}${e.singles.main_draw_pct != null ? ` (${e.singles.main_draw_pct}%)` : ''}` : '—';
      const d = e.doubles ? `${e.doubles.verdict}${e.doubles.entry_pct != null ? ` (${e.doubles.entry_pct}%)` : ''}` : '—';
      const dl = e.entry_deadlines?.[0] ? `${e.entry_deadlines[0].date}` : '—';
      return `| ${short(e.week_of)} | [${md(e.name)}](${e.page_url}) | ${md(s)} | ${md(d)} | ${dl} |`;
    });
    return `**${data.events_total} events** between ${data.window}. First ${rows.length}:\n\n| Week | Event | Singles | Doubles | Entry deadline |\n|---|---|---|---|---|\n${rows.join('\n')}\n\n${data.projected_events ? `${data.projected_events} of these are projected from last season's dates.` : ''}${NEXT}`;
  }
  if (name === 'plan_year') {
    const s = data.summary;
    const rows = (data.schedule ?? []).slice(0, 6).map((e: any) => `| ${short(e.week_of)} | [${md(e.name)}](${e.page_url}) | ${md(e.country)} | ${(e.singles?.main_draw_pct ?? 0) + (e.singles?.qualifying_pct ?? 0)}% / ${e.doubles?.entry_pct}% |`);
    return `**${s.events_planned} events**, ${s.weeks_off} weeks off, about ${Number(s.total_travel_km).toLocaleString('en-US')} km. First weeks:\n\n| Week | Event | Country | Singles / doubles odds |\n|---|---|---|---|\n${rows.join('\n')}\n\nDoubles ranking at year end: **#${s.year_end_outlook.doubles.rank.best_case}** best case, **#${s.year_end_outlook.doubles.rank.median}** middle, **#${s.year_end_outlook.doubles.rank.worst_case}** worst case.${NEXT}`;
  }
  if (name === 'my_profile') {
    const next = (data.doubles?.expiring_by_month ?? []).slice(0, 3).map((m: any) => `${m.month}: ${m.points_expiring} pts`).join(', ');
    return `**Doubles #${data.doubles.rank}** (${data.doubles.points} pts) and **singles #${data.singles.rank}** (${data.singles.points} pts). Next doubles points to drop: ${next}.${NEXT}`;
  }
  if (name === 'cuts_by_level') {
    const t = data.toughest;
    const e = data.easiest;
    return `Across ${data.events_with_cut} events in ${data.year}: toughest was **${t?.name} (${t?.cut})**, easiest **${e?.name} (${e?.cut})**, median **${data.median_cut}**. A lower number is harder to get into.${NEXT}`;
  }
  return `Done.${NEXT}`;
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
      for (const piece of text.match(/[\s\S]{1,40}/g) ?? []) {
        onText(piece);
        await new Promise((r) => setTimeout(r, 15));
      }
      return message([{ type: 'text', text }], 'end_turn');
    }
    const pick = pickTool(lastUserText(messages));
    return message([{ type: 'tool_use', id: `toolu_${Math.random().toString(36).slice(2)}`, name: pick.name, input: pick.input }], 'tool_use');
  };
}
