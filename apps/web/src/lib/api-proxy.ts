const conversationIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function proxyApiRequest(path: string, init: RequestInit = {}): Promise<Response> {
  const apiBaseUrl = process.env.API_BASE_URL ?? "http://localhost:4000";
  const adminApiKey = process.env.ADMIN_API_KEY;

  if (!adminApiKey) {
    return Response.json({ error: "The server API proxy is not configured." }, { status: 503 });
  }

  try {
    const upstream = await fetch(new URL(path, `${apiBaseUrl.replace(/\/$/, "")}/`), {
      ...init,
      cache: "no-store",
      headers: {
        ...init.headers,
        "x-admin-api-key": adminApiKey,
      },
    });
    const body = await upstream.text();
    return new Response(body, {
      status: upstream.status,
      headers: { "content-type": upstream.headers.get("content-type") ?? "application/json", "cache-control": "no-store" },
    });
  } catch {
    return Response.json({ error: "The API service is unavailable." }, { status: 502 });
  }
}

export function parsePageParams(url: URL, defaultLimit: number): { limit: number; offset: number } | null {
  const limit = parseInteger(url.searchParams.get("limit"), defaultLimit);
  const offset = parseInteger(url.searchParams.get("offset"), 0);
  if (limit === null || offset === null || limit < 1 || limit > 100 || offset < 0 || offset > 1_000_000) return null;
  return { limit, offset };
}

export function isConversationId(value: unknown): value is string {
  return typeof value === "string" && conversationIdPattern.test(value);
}

function parseInteger(value: string | null, fallback: number): number | null {
  if (value === null) return fallback;
  if (!/^\d+$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : null;
}
