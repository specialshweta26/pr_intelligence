import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { readToken } from '@/lib/mcp';
import { createMarketingMcp } from '@/lib/marketing/mcp';
import { actorOfToken } from '@/lib/marketing/tokens';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** The marketing tools for chat assistants. Each key belongs to one person and one brand; the shared reading key of /api/mcp does not work here. */
export async function POST(req: Request): Promise<Response> {
  const actor = await actorOfToken(readToken(req.headers));
  if (!actor) return Response.json({ error: 'unauthorized' }, { status: 401, headers: { 'WWW-Authenticate': 'Bearer' } });
  const server = createMarketingMcp(actor);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  try {
    await server.connect(transport);
    return await transport.handleRequest(req);
  } finally {
    await transport.close().catch(() => {});
    await server.close().catch(() => {});
  }
}
