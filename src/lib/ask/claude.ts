// The real model call. Cheapest current model by default (set ASK_MODEL to change it); credentials come from
// ANTHROPIC_API_KEY (or an `ant auth login` profile on the developer's machine).

import Anthropic from '@anthropic-ai/sdk';
import type { StreamTurn } from './engine';

export const DEFAULT_MODEL = 'claude-haiku-5-5';

export function claudeStreamTurn(): StreamTurn {
  const client = new Anthropic({ timeout: 120_000 });
  const model = process.env.ASK_MODEL || DEFAULT_MODEL;
  const effort = (process.env.ASK_EFFORT || 'medium') as 'low' | 'medium' | 'high';
  return async ({ system, messages, tools, onText }) => {
    const stream = client.messages.stream({
      model,
      max_tokens: 4000,
      // The instructions and tool list are the same on every request, so cache them.
      system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
      tools,
      messages,
      output_config: { effort },
    });
    stream.on('text', onText);
    return stream.finalMessage();
  };
}

/** A sentence a player can read, for the failures people actually hit. The real error goes to the server log. */
export function friendlyClaudeError(e: unknown, audience: 'owner' | 'public' = 'owner'): string {
  const text = e instanceof Error ? e.message : String(e);
  // Setup and billing problems are the owner's to fix (the real error is in the server log); others just see this.
  if (audience === 'public' && (/could not resolve authentication|api key|x-api-key|authentication|credit balance/i.test(text) || e instanceof Anthropic.PermissionDeniedError)) {
    return 'Ask is unavailable right now. Try again later.';
  }
  if (/could not resolve authentication|api key|x-api-key|authentication/i.test(text)) {
    return "The assistant isn't connected to Claude yet (no API key is set up on this server).";
  }
  if (/credit balance/i.test(text)) return "The assistant's Claude account is out of credits.";
  if (e instanceof Anthropic.RateLimitError) return 'Claude is busy right now. Try again in a moment.';
  if (e instanceof Anthropic.APIConnectionError) return "Couldn't reach Claude. Check the connection and try again.";
  return 'Something went wrong on my side. Try again.';
}
