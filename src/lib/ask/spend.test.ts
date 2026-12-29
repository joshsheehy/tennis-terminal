import { beforeEach, describe, expect, it } from 'vitest';
import { limitReason, recordTokens, resetLimits, startRun } from './access';
import { runAsk, type StreamTurn, type AskUsage } from './engine';

beforeEach(() => resetLimits());

describe('Ask spending', () => {
  it('counts a run that ends in a refusal', async () => {
    const counted: AskUsage[] = [];
    const turn = (async () => ({ stop_reason: 'refusal', content: [], usage: { input_tokens: 100, output_tokens: 5 } })) as unknown as StreamTurn;
    await runAsk({ system: '', history: [{ role: 'user', content: 'x' }], streamTurn: turn, onEvent: () => {}, onUsage: (u) => counted.push(u), audience: 'public' });
    expect(counted).toEqual([{ input: 100, output: 5, cacheRead: 0, cacheWrite: 0 }]);
  });

  it('gives one account one question at a time', () => {
    const end = startRun('user:a');
    expect(limitReason('user:a', Date.now(), 'public')).toMatch(/Still answering/);
    expect(limitReason('user:b', Date.now(), 'public')).toBeNull();
    end();
    expect(limitReason('user:a', Date.now(), 'public')).toBeNull();
  });

  it('holds part of the daily cap for questions still running', () => {
    recordTokens('x', 550_000);
    const ends = [startRun('user:a'), startRun('user:b')];
    expect(limitReason('user:c', Date.now(), 'public')).toMatch(/usage limit/);
    ends.forEach((end) => end());
    expect(limitReason('user:c', Date.now(), 'public')).toBeNull();
  });
});
