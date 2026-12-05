import { parsePageParams, proxyApiRequest } from "@/lib/api-proxy";
import { withAdminSession } from "@/lib/auth/admin";

export async function GET(request: Request): Promise<Response> {
  return withAdminSession(async () => {
    const pagination = parsePageParams(new URL(request.url), 50);
    if (!pagination) {
      return Response.json({ error: "limit must be 1-100 and offset must be a non-negative integer." }, { status: 400 });
    }

    const query = new URLSearchParams({ limit: String(pagination.limit), offset: String(pagination.offset) });
    return proxyApiRequest(`/conversations?${query.toString()}`);
  });
}
