import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { NextRequest, NextResponse } from 'next/server';
import { connectorAuthorized, connectorEnabled, createConnectorServer } from '@/lib/ask/connector';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

// The connector the owner adds to their Claude app. Off (404) unless ASK_CONNECTOR_TOKEN is set; every request must
// carry that token in the Authorization header (never in the URL). Read-only tools, no sessions kept on the server.
// It is in PUBLIC_API_PATHS because it does this check itself.

async function handle(request: NextRequest): Promise<Response> {
  if (!connectorEnabled()) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  if (!connectorAuthorized(request.headers)) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  // Only POST carries messages; there is no server-initiated stream to open.
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } });

  const server = createConnectorServer(new Date().toISOString().slice(0, 10));
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(request);
}

export { handle as GET, handle as POST, handle as DELETE };
