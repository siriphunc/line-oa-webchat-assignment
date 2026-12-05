import { isConversationId, parsePageParams, proxyApiRequest } from "@/lib/api-proxy";
import { withAdminSession } from "@/lib/auth/admin";

type RouteContext = { params: Promise<{ conversationId: string }> };

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  return withAdminSession(async () => {
    const { conversationId } = await context.params;
    if (!isConversationId(conversationId)) {
      return Response.json({ error: "A valid conversationId is required." }, { status: 400 });
    }

    const pagination = parsePageParams(new URL(request.url), 50);
    if (!pagination) {
      return Response.json({ error: "limit must be 1-100 and offset must be a non-negative integer." }, { status: 400 });
    }

    const query = new URLSearchParams({ limit: String(pagination.limit), offset: String(pagination.offset) });
    return proxyApiRequest(`/conversations/${encodeURIComponent(conversationId)}/messages?${query.toString()}`);
  });
}
