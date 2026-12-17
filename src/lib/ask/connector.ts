// The same lookups the Ask tab uses, offered to the owner's Claude app as a connector (MCP), so questions there run
// on their Claude plan instead of the site's API key. Claude in that app never sees prompt.ts, so the rules that
// matter travel with the server's instructions.

import { createHash, timingSafeEqual } from 'node:crypto';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { forModel } from './compact';
import { runTool, toolDefinitions } from './registry';

export const connectorEnabled = () => (process.env.ASK_CONNECTOR_TOKEN ?? '').length >= 32;

export function connectorAuthorized(headers: Headers): boolean {
  if (!connectorEnabled()) return false;
  const sha = (s: string) => createHash('sha256').update(s).digest();
  const expected = sha(process.env.ASK_CONNECTOR_TOKEN as string);
  // Claude's "API key" sign-in may send the key as a Bearer token or as x-api-key, and a pasted value may already
  // start with "Bearer ". Accept any of those, never in the URL.
  const candidates = [headers.get('authorization'), headers.get('x-api-key'), headers.get('api-key')]
    .map((v) => (v ?? '').replace(/^(bearer\s+)+/i, '').trim())
    .filter(Boolean);
  return candidates.some((c) => timingSafeEqual(sha(c), expected));
}

export const connectorInstructions = (today: string) =>
  [
    `TennisCuts data for professional tennis players. Today is ${today}. Use these tools for any question about entry cuts, deadlines, ranking points or what the player would get into; never answer those from memory.`,
    'Speak to the player as "you". The saved profile is theirs.',
    'Keep answers short: one lead sentence, then at most three short bullets with only what a player needs.',
    'No percentages. Say "you would have got in N of the last 5 years" and give the real cuts when useful.',
    'Show singles main draw and singles qualifying separately, and cover doubles too.',
    'Only report cuts that actually happened. Never predict a cut.',
    'Do not build a season plan or recommend what to play; that is not available yet.',
  ].join('\n');

/** Results bigger than this are cut off, with a note telling Claude to narrow the question. */
export const MAX_CONNECTOR_CHARS = 100_000;

export function createConnectorServer(today: string): Server {
  const server = new Server({ name: 'tenniscuts', version: '1.0.0' }, { capabilities: { tools: {} }, instructions: connectorInstructions(today) });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: toolDefinitions().map((t) => ({
      name: t.name,
      description: t.description ?? '',
      inputSchema: t.input_schema as { type: 'object' },
      annotations: { readOnlyHint: true, openWorldHint: false },
    })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const result = await runTool(params.name, params.arguments ?? {});
    const compact = forModel(params.name, result.text, MAX_CONNECTOR_CHARS);
    const text =
      compact.length > MAX_CONNECTOR_CHARS
        ? `${compact.slice(0, MAX_CONNECTOR_CHARS)}\n[cut off. Narrow the dates, levels or number of events and ask again.]`
        : compact;
    return { content: [{ type: 'text' as const, text }], ...(result.ok ? {} : { isError: true }) };
  });
  return server;
}
