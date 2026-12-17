import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../db', () => ({ pool: { query: vi.fn() }, getScheduleForYear: vi.fn() }));

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { connectorAuthorized, connectorEnabled, createConnectorServer } from './connector';

const token = 'x'.repeat(40);
const auth = (value: string) => new Headers({ authorization: value });

describe('connector gate', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it('is off without a long enough token', () => {
    process.env.ASK_CONNECTOR_TOKEN = 'short';
    expect(connectorEnabled()).toBe(false);
    expect(connectorAuthorized(auth('Bearer short'))).toBe(false);
  });

  it('accepts only the token', () => {
    process.env.ASK_CONNECTOR_TOKEN = token;
    expect(connectorAuthorized(auth(`Bearer ${token}`))).toBe(true);
    expect(connectorAuthorized(auth('Bearer nope'))).toBe(false);
    expect(connectorAuthorized(new Headers())).toBe(false);
    // other ways Claude's API-key sign-in may send it
    expect(connectorAuthorized(auth(token))).toBe(true);
    expect(connectorAuthorized(auth(`Bearer Bearer ${token}`))).toBe(true);
    expect(connectorAuthorized(new Headers({ 'x-api-key': token }))).toBe(true);
    expect(connectorAuthorized(new Headers({ 'x-api-key': 'nope', authorization: `Bearer ${token}` }))).toBe(true);
    expect(connectorAuthorized(new Headers({ 'x-api-key': 'nope' }))).toBe(false);
  });
});

describe('connector tools', () => {
  it('lists the same read-only tools as the Ask tab, with the rules', async () => {
    const server = createConnectorServer('2026-12-16');
    const client = new Client({ name: 'test', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(['search_tournaments', 'tournament_cuts', 'cuts_by_level', 'my_profile', 'player_profile', 'entry_check']);
    expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true);
    expect(client.getInstructions()).toMatch(/No percentages/);
  });
});
