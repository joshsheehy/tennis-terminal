import { describe, expect, it } from 'vitest';
import { menuFor } from '../../components/ask/menu';
import { buildSystemPrompt } from './prompt';

describe('system prompt per audience', () => {
  it('owner: the saved profile is the person asking', () => {
    const p = buildSystemPrompt('2026-12-17', 'owner');
    expect(p).toMatch(/The saved profile is the person you are talking to/);
    expect(p).toMatch(/Call my_profile ONLY when the question is about their points/);
    expect(buildSystemPrompt('2026-12-17')).toBe(p);
  });

  it('public: no saved profile, ask for rankings, and no points questions', () => {
    const p = buildSystemPrompt('2026-12-17', 'public');
    expect(p).toMatch(/nothing is saved for this player/);
    expect(p).toMatch(/ask in ONE short question for the name/);
    expect(p).toMatch(/call player_profile/);
    expect(p).not.toMatch(/Call my_profile ONLY/);
    expect(p).not.toMatch(/otherwise the saved profile is used/);
    expect(p.match(/\n8\. /g)).toHaveLength(1);
  });
});

describe('menu per audience', () => {
  it('owner sees every topic', () => {
    expect(menuFor(true).map((c) => c.id)).toContain('ranking');
  });

  it('others look players up by name, and always give their own ranking first', () => {
    const m = menuFor(false);
    expect(m.find((c) => c.id === 'ranking')!.options.some((o) => o.question === 'What is ___ defending?')).toBe(true);
    const entries = m.find((c) => c.id === 'entries')!;
    expect(entries.options.every((o) => o.edit && o.question.includes('ranked ___'))).toBe(true);
    expect(JSON.stringify(m)).not.toMatch(/my biggest points/i);
  });
});

describe('links and the default season', () => {
  it('asks for a link on every tournament named, and never an invented one', () => {
    const p = buildSystemPrompt('2026-12-17');
    expect(p).toMatch(/Link every tournament you name/);
    expect(p).toMatch(/Never invent or guess a URL/);
  });

  it('uses the current season late in the year, with a button for the other one', () => {
    const late = buildSystemPrompt('2026-12-17');
    expect(late).toMatch(/use 2026 \(the current season/);
    expect(late).toMatch(/Show 2025 instead/);
  });

  it('uses the last full season early in the year', () => {
    const early = buildSystemPrompt('2026-03-10');
    expect(early).toMatch(/use 2025 \(the last full season/);
    expect(early).toMatch(/Show 2026 instead/);
  });
});

describe('answering the question that was asked', () => {
  it('points a named tournament and a partner question at the right lookup, for both audiences', () => {
    for (const who of ['owner', 'public'] as const) {
      const p = buildSystemPrompt('2026-12-20', who);
      expect(p).toMatch(/call entry_check with tournament set to that name, and nothing else/);
      expect(p).toMatch(/you cannot pick or name a person/);
      expect(p).toMatch(/https:\/\/tenniscuts\.com\/partners/);
      expect(p).toMatch(/No fixed template/);
      expect(p).not.toMatch(/ONE bold lead sentence/);
    }
  });
});

describe('how it chats', () => {
  it.each(['owner', 'public'] as const)('trusts its earlier replies and talks like a person (%s)', (audience) => {
    const p = buildSystemPrompt('2026-12-20', audience);
    expect(p).toMatch(/Your earlier replies in this chat were built from real lookups/);
    expect(p).toMatch(/A tournament already being talked about in this chat counts as named/);
    expect(p).toMatch(/HOW YOU TALK/);
    expect(p).toMatch(/never reuse their words or numbers/);
  });
});
