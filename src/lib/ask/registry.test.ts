import { beforeAll, describe, expect, it, vi } from 'vitest';

// The tools import the database module, which wants an address at import time. Nothing here connects.
vi.stubEnv('DATABASE_URL', 'postgres://user:pass@localhost:5432/none');

let reg: typeof import('./registry');
beforeAll(async () => {
  reg = await import('./registry');
});

describe('tool list', () => {
  it('describes every tool as an object schema the API accepts', () => {
    const defs = reg.toolDefinitions();
    expect(defs.map((d) => d.name)).toEqual(['search_tournaments', 'tournament_cuts', 'cuts_by_level', 'my_profile', 'player_profile', 'entry_check']);
    for (const d of defs) {
      expect((d.description ?? '').length).toBeGreaterThan(40);
      expect(d.input_schema.type).toBe('object');
      expect(d.input_schema).not.toHaveProperty('$schema');
    }
  });

  it('asks for the things the model must supply', () => {
    const byName = Object.fromEntries(reg.toolDefinitions().map((d) => [d.name, d.input_schema as { required?: string[] }]));
    expect(byName.cuts_by_level.required).toEqual(expect.arrayContaining(['year', 'levels', 'event', 'draw']));
    expect(byName.tournament_cuts.required).toEqual(['slug']);
    expect(byName.entry_check.required ?? []).toEqual([]); // every field optional: defaults come from the profile
  });
});

describe('runTool', () => {
  it('rejects an unknown tool without throwing', async () => {
    expect(await reg.runTool('delete_everything', {})).toEqual({ ok: false, text: 'Error: there is no tool called "delete_everything".' });
  });

  it('rejects bad input and says which field was wrong', async () => {
    const r = await reg.runTool('entry_check', { top: 0, from: 'next tuesday' });
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/top/);
    expect(r.text).toMatch(/from/);
  });

  it('rejects a missing required field', async () => {
    const r = await reg.runTool('tournament_cuts', {});
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/slug/);
  });
});
