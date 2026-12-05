import { isConversationId, proxyApiRequest } from "@/lib/api-proxy";
import { withAdminSession } from "@/lib/auth/admin";

export async function POST(request: Request): Promise<Response> {
  return withAdminSession(async () => {
    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return Response.json({ error: "Request body must be valid JSON." }, { status: 400 });
    }

    if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
      return Response.json({ error: "Request body must be an object." }, { status: 400 });
    }
    const body = payload as Record<string, unknown>;
    if (!isConversationId(body.conversationId) || typeof body.text !== "string" || !body.text.trim() || [...body.text].length > 5000) {
      return Response.json({ error: "A valid conversationId and text of 1 to 5000 characters are required." }, { status: 400 });
    }

    return proxyApiRequest("/messages/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ conversationId: body.conversationId, text: body.text }),
    });
  });
}
