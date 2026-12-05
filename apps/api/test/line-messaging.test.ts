import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import { afterEach, describe, it } from "node:test";
import type { AddressInfo } from "node:net";
import type { Express } from "express";
import { createApiApp } from "../src/create-app.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ChatRepositoryError, SupabaseChatRepository, type ChatRepository } from "../src/services/chat-repository.js";
import { LineMessagingApi } from "../src/lib/line-messaging-api.js";
import { verifyLineSignature } from "../src/lib/webhook-signature.js";

const channelSecret = "unit-test-channel-secret";
const adminApiKey = "unit-test-admin-api-key";
const conversationId = "db9e7ab1-1128-45a3-9ecb-f09f4e4d9012";

class MemoryRepository implements ChatRepository {
  readonly messageIds = new Set<string>();
  readonly operations: string[] = [];
  incomingInsertAttempts = 0;
  savedOutgoing: Array<{ conversationId: string; text: string }> = [];
  lastReadArguments: number[] = [];

  async listConversations(limit: number, offset: number) {
    this.lastReadArguments = [limit, offset];
    return { items: [], pagination: { limit, offset, hasMore: true } };
  }

  async listMessages(_conversationId: string, limit: number, offset: number) {
    this.lastReadArguments = [limit, offset];
    return { items: [], pagination: { limit, offset, hasMore: false } };
  }

  async upsertLineUser(profile: { userId: string }): Promise<string> {
    this.operations.push(`profile:${profile.userId}`);
    return "line-user-row-id";
  }

  async upsertConversation(): Promise<string> {
    this.operations.push("conversation");
    return conversationId;
  }

  async recordIncomingTextMessage(_conversationId: string, lineMessageId: string): Promise<boolean> {
    this.incomingInsertAttempts += 1;
    if (this.messageIds.has(lineMessageId)) return false;
    this.messageIds.add(lineMessageId);
    this.operations.push("incoming-message");
    return true;
  }

  async getConversationLineUserId(): Promise<string | null> {
    return "U_trusted_database_recipient";
  }

  async recordOutgoingTextMessage(id: string, text: string): Promise<void> {
    this.operations.push("outgoing-message");
    this.savedOutgoing.push({ conversationId: id, text });
  }
}

let server: ReturnType<Express["listen"]> | undefined;
let baseUrl: string;

async function startApp(app: Express): Promise<void> {
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
}

async function stopApp(): Promise<void> {
  if (server) await new Promise<void>((resolve, reject) => server?.close((error) => error ? reject(error) : resolve()));
  server = undefined;
}

function sign(rawBody: string): string {
  return createHmac("sha256", channelSecret).update(rawBody).digest("base64");
}

function profileAndPushFetch(onPush?: () => void, pushStatus = 200): typeof fetch {
  return async (input) => {
    const url = String(input);
    if (url.includes("/v2/bot/profile/")) {
      return Response.json({ userId: "U_line_customer", displayName: "LINE Customer", pictureUrl: "https://example.test/avatar.png" });
    }
    if (url.endsWith("/v2/bot/message/push")) {
      onPush?.();
      return new Response(null, { status: pushStatus });
    }
    throw new Error(`Unexpected mocked LINE URL: ${url}`);
  };
}

async function postWebhook(rawBody: string, signature: string) {
  return fetch(`${baseUrl}/webhook`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-line-signature": signature },
    body: rawBody,
  });
}

describe("LINE Messaging API integration", () => {
  afterEach(async () => stopApp());

  it("keeps Supabase error operation and code without retaining its message", async () => {
    const client = {
      from: () => ({
        upsert: () => ({
          select: () => ({
            single: async () => ({ data: null, error: { code: "42501", message: "private database detail" } }),
          }),
        }),
      }),
    } as unknown as SupabaseClient;
    const repository = new SupabaseChatRepository(() => client);

    await assert.rejects(
      repository.upsertLineUser({ userId: "U_line_customer", displayName: "LINE Customer" }),
      (error: unknown) => {
        assert.ok(error instanceof ChatRepositoryError);
        assert.equal(error.operation, "upsert_line_user");
        assert.equal(error.code, "42501");
        assert.doesNotMatch(error.message, /private database detail/);
        return true;
      },
    );
  });

  it("verifies valid and invalid raw-body signatures", () => {
    const rawBody = Buffer.from('{"events":[]}');
    const valid = sign(rawBody.toString("utf8"));
    assert.equal(verifyLineSignature(rawBody, valid, channelSecret), true);
    assert.equal(verifyLineSignature(rawBody, `${valid.slice(0, -2)}xx`, channelSecret), false);
    assert.equal(verifyLineSignature(rawBody, undefined, channelSecret), false);
  });

  it("serves the unauthenticated health endpoint", async () => {
    const app = createApiApp({
      lineApi: new LineMessagingApi(undefined, profileAndPushFetch()),
      repository: new MemoryRepository(),
      channelSecret: undefined,
      adminApiKey: undefined,
    });
    await startApp(app);

    const response = await fetch(`${baseUrl}/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: "ok", service: "line-oa-api" });
  });

  it("rejects an invalid signature without processing or making LINE calls", async () => {
    const repository = new MemoryRepository();
    const app = createApiApp({
      lineApi: new LineMessagingApi("test-token", profileAndPushFetch()),
      repository,
      channelSecret,
      adminApiKey,
    });
    await startApp(app);

    const response = await postWebhook('{"events":[]}', "not-a-signature");
    assert.equal(response.status, 401);
    assert.deepEqual(repository.operations, []);
  });

  it("accepts a valid text event and safely ignores webhook redelivery duplicates", async () => {
    const repository = new MemoryRepository();
    let profileFetches = 0;
    const api = new LineMessagingApi("test-token", async (input, init) => {
      profileFetches += 1;
      return profileAndPushFetch()(input, init);
    });
    const app = createApiApp({ lineApi: api, repository, channelSecret, adminApiKey });
    await startApp(app);

    const eventBase = {
      type: "message",
      timestamp: 1_765_000_000_000,
      source: { type: "user", userId: "U_line_customer" },
      message: { type: "text", id: "line-message-123", text: "Hello Robolingo" },
    };
    const firstBody = JSON.stringify({ events: [{ ...eventBase, deliveryContext: { isRedelivery: false } }] });
    const redeliveryBody = JSON.stringify({ events: [{ ...eventBase, deliveryContext: { isRedelivery: true } }] });

    const first = await postWebhook(firstBody, sign(firstBody));
    const redelivery = await postWebhook(redeliveryBody, sign(redeliveryBody));

    assert.equal(first.status, 200);
    assert.equal(redelivery.status, 200);
    assert.equal(repository.incomingInsertAttempts, 2);
    assert.equal(repository.messageIds.size, 1);
    assert.equal(repository.operations.filter((operation) => operation === "incoming-message").length, 1);
    assert.deepEqual(repository.operations.slice(0, 3), ["profile:U_line_customer", "conversation", "incoming-message"]);
    assert.equal(profileFetches, 2);
  });

  it("returns 500 and logs safe Supabase diagnostics when webhook persistence fails", async () => {
    const repository = new MemoryRepository();
    repository.upsertLineUser = async () => {
      throw new ChatRepositoryError("upsert_line_user", "42501");
    };
    const app = createApiApp({
      lineApi: new LineMessagingApi("test-token", profileAndPushFetch()),
      repository,
      channelSecret,
      adminApiKey,
    });
    await startApp(app);

    const errorLogs: string[] = [];
    const originalError = console.error;
    console.error = (message?: unknown) => errorLogs.push(String(message));
    let response: Response;
    try {
      const rawBody = JSON.stringify({ events: [{
        type: "message",
        timestamp: 1_765_000_000_000,
        source: { type: "user", userId: "U_private_user_id" },
        message: { type: "text", id: "line-message-db-failure", text: "private customer message" },
      }] });
      response = await postWebhook(rawBody, sign(rawBody));
    } finally {
      console.error = originalError;
    }

    assert.equal(response.status, 500);
    const eventLog = errorLogs.map((line) => JSON.parse(line) as Record<string, unknown>)
      .find((entry) => entry.record_type === "event");
    assert.ok(eventLog);
    assert.equal(eventLog.scope, "line_webhook");
    assert.equal(eventLog.event_type, "message");
    assert.equal(eventLog.message_id, "line-message-db-failure");
    assert.equal(eventLog.processing_result, "failed");
    assert.equal(eventLog.failure_source, "supabase");
    assert.equal(eventLog.supabase_operation, "upsert_line_user");
    assert.equal(eventLog.supabase_code, "42501");
    assert.doesNotMatch(errorLogs.join("\n"), /U_private_user_id|private customer message|test-token|unit-test-channel-secret/);
  });

  it("accepts unsupported events without database writes and records why they were ignored", async () => {
    const repository = new MemoryRepository();
    const app = createApiApp({
      lineApi: new LineMessagingApi("test-token", profileAndPushFetch()),
      repository,
      channelSecret,
      adminApiKey,
    });
    await startApp(app);

    const infoLogs: string[] = [];
    const originalInfo = console.info;
    console.info = (message?: unknown) => infoLogs.push(String(message));
    let response: Response;
    try {
      const rawBody = JSON.stringify({ events: [{
        type: "message",
        source: { type: "user", userId: "U_line_customer" },
        message: { type: "image", id: "line-image-message" },
      }] });
      response = await postWebhook(rawBody, sign(rawBody));
    } finally {
      console.info = originalInfo;
    }

    assert.equal(response.status, 200);
    assert.deepEqual(repository.operations, []);
    const eventLog = infoLogs.map((line) => JSON.parse(line) as Record<string, unknown>)
      .find((entry) => entry.record_type === "event");
    assert.ok(eventLog);
    assert.equal(eventLog.event_type, "message");
    assert.equal(eventLog.message_id, "line-image-message");
    assert.equal(eventLog.processing_result, "ignored");
    assert.equal(eventLog.reason, "unsupported_message_type");
    assert.equal(infoLogs.some((line) => JSON.parse(line).processing_result === "accepted"), true);
  });

  it("creates a profile and conversation for follow events", async () => {
    const repository = new MemoryRepository();
    const app = createApiApp({
      lineApi: new LineMessagingApi("test-token", profileAndPushFetch()),
      repository,
      channelSecret,
      adminApiKey,
    });
    await startApp(app);

    const rawBody = JSON.stringify({ events: [{ type: "follow", source: { type: "user", userId: "U_line_customer" } }] });
    const response = await postWebhook(rawBody, sign(rawBody));

    assert.equal(response.status, 200);
    assert.deepEqual(repository.operations, ["profile:U_line_customer", "conversation"]);
  });

  it("pushes to the database-resolved recipient and saves only after LINE accepts", async () => {
    const repository = new MemoryRepository();
    const api = new LineMessagingApi("test-token", profileAndPushFetch(() => repository.operations.push("line-push")));
    const app = createApiApp({ lineApi: api, repository, channelSecret, adminApiKey });
    await startApp(app);

    const response = await fetch(`${baseUrl}/messages/send`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-admin-api-key": adminApiKey },
      body: JSON.stringify({ conversationId, text: "Thanks!", lineUserId: "U_untrusted_request_value" }),
    });

    assert.equal(response.status, 200);
    assert.deepEqual(repository.operations, ["line-push", "outgoing-message"]);
    assert.deepEqual(repository.savedOutgoing, [{ conversationId, text: "Thanks!" }]);
  });

  it("does not save an outgoing message when LINE rejects the push", async () => {
    const repository = new MemoryRepository();
    const app = createApiApp({
      lineApi: new LineMessagingApi("test-token", profileAndPushFetch(undefined, 403)),
      repository,
      channelSecret,
      adminApiKey,
    });
    await startApp(app);

    const unauthorizedSend = await fetch(`${baseUrl}/messages/send`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ conversationId, text: "hello" }),
    });
    assert.equal(unauthorizedSend.status, 401);
    assert.deepEqual(repository.operations, []);

    const response = await fetch(`${baseUrl}/messages/send`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-admin-api-key": adminApiKey },
      body: JSON.stringify({ conversationId, text: "This should not be stored" }),
    });

    assert.equal(response.status, 502);
    assert.deepEqual(repository.savedOutgoing, []);
    assert.equal(repository.operations.includes("outgoing-message"), false);
  });

  it("validates outgoing payloads", async () => {
    const repository = new MemoryRepository();
    const app = createApiApp({
      lineApi: new LineMessagingApi("test-token", profileAndPushFetch()),
      repository,
      channelSecret,
      adminApiKey,
    });
    await startApp(app);

    const response = await fetch(`${baseUrl}/messages/send`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-admin-api-key": adminApiKey },
      body: JSON.stringify({ conversationId: "not-a-uuid", text: "hello" }),
    });

    assert.equal(response.status, 400);
    assert.deepEqual(repository.operations, []);
  });

  it("protects read APIs and validates pagination and conversation IDs", async () => {
    const repository = new MemoryRepository();
    const app = createApiApp({
      lineApi: new LineMessagingApi("test-token", profileAndPushFetch()),
      repository,
      channelSecret,
      adminApiKey,
    });
    await startApp(app);

    const unauthorized = await fetch(`${baseUrl}/conversations`);
    assert.equal(unauthorized.status, 401);

    const conversations = await fetch(`${baseUrl}/conversations?limit=20&offset=40`, {
      headers: { "x-admin-api-key": adminApiKey },
    });
    assert.equal(conversations.status, 200);
    assert.deepEqual(await conversations.json(), { items: [], pagination: { limit: 20, offset: 40, hasMore: true } });
    assert.deepEqual(repository.lastReadArguments, [20, 40]);

    const invalidPagination = await fetch(`${baseUrl}/conversations?limit=1000`, {
      headers: { "x-admin-api-key": adminApiKey },
    });
    assert.equal(invalidPagination.status, 400);

    const invalidId = await fetch(`${baseUrl}/conversations/invalid/messages`, {
      headers: { "x-admin-api-key": adminApiKey },
    });
    assert.equal(invalidId.status, 400);
  });
});
