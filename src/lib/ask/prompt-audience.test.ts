import { describe, expect, it } from 'vitest';
import { menuFor } from '../../components/ask/menu';
import { buildSystemPrompt } from './prompt';

describe('system prompt per audience', () => {
  it('owner: the saved profile is the person asking', () => {
    const p = buildSystemPrompt('2026-12-17', 'owner');
    expect(p).toMatch(/The saved profile is the person you are talking to/);
    expect(p).toMatch(/call my_profile first/);
    expect(buildSystemPrompt('2026-12-17')).toBe(p);
  });

  it('public: no saved profile, ask for rankings, and no points questions', () => {
    const p = buildSystemPrompt('2026-12-17', 'public');
    expect(p).toMatch(/NO saved profile/);
    expect(p).toMatch(/ask for them in ONE short question/);
    expect(p).not.toMatch(/call my_profile first/);
    expect(p).not.toMatch(/otherwise the saved profile is used/);
    expect(p.match(/\n8\. /g)).toHaveLength(1);
  });
});

describe('menu per audience', () => {
  it('owner sees every topic', () => {
    expect(menuFor(true).map((c) => c.id)).toContain('ranking');
  });

  it('others have no points topic and always give their own ranking first', () => {
    const m = menuFor(false);
    expect(m.map((c) => c.id)).not.toContain('ranking');
    const entries = m.find((c) => c.id === 'entries')!;
    expect(entries.options.every((o) => o.edit && o.question.includes('ranked ___'))).toBe(true);
    expect(JSON.stringify(m)).not.toMatch(/defending|my biggest points/i);
  });
});
