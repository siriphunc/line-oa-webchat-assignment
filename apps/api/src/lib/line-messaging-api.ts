export type LineProfile = {
  userId: string;
  displayName: string;
  pictureUrl?: string;
  statusMessage?: string;
};

export class LineApiError extends Error {
  constructor(
    message: string,
    readonly statusCode: number | null,
    readonly configurationError = false,
  ) {
    super(message);
    this.name = "LineApiError";
  }
}

export class LineMessagingApi {
  constructor(
    private readonly accessToken: string | undefined,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async getProfile(userId: string): Promise<LineProfile> {
    const response = await this.request(`https://api.line.me/v2/bot/profile/${encodeURIComponent(userId)}`);
    const profile: unknown = await response.json();

    if (!isRecord(profile) || typeof profile.userId !== "string" || typeof profile.displayName !== "string") {
      throw new LineApiError("LINE returned an invalid profile response.", response.status);
    }

    return {
      userId: profile.userId,
      displayName: profile.displayName,
      pictureUrl: typeof profile.pictureUrl === "string" ? profile.pictureUrl : undefined,
      statusMessage: typeof profile.statusMessage === "string" ? profile.statusMessage : undefined,
    };
  }

  async pushTextMessage(userId: string, text: string): Promise<void> {
    const response = await this.request("https://api.line.me/v2/bot/message/push", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ to: userId, messages: [{ type: "text", text }] }),
    });

    await response.body?.cancel();
  }

  private async request(url: string, init: RequestInit = {}): Promise<Response> {
    if (!this.accessToken) {
      throw new LineApiError("LINE channel access token is not configured.", null, true);
    }

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        ...init,
        headers: {
          ...init.headers,
          authorization: `Bearer ${this.accessToken}`,
        },
      });
    } catch {
      throw new LineApiError("LINE Messaging API could not be reached.", null);
    }

    if (!response.ok) {
      await response.body?.cancel();
      throw new LineApiError("LINE Messaging API rejected the request.", response.status);
    }

    return response;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
