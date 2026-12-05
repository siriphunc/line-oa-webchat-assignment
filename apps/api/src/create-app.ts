import cors from "cors";
import express, { type Express, type Request, type Response } from "express";
import { timingSafeEqual } from "node:crypto";
import { LineApiError, LineMessagingApi } from "./lib/line-messaging-api.js";
import { verifyLineSignature } from "./lib/webhook-signature.js";
import { ChatRepositoryError, type ChatRepository } from "./services/chat-repository.js";

type ApiDependencies = {
  lineApi: LineMessagingApi;
  repository: ChatRepository;
  channelSecret: string | undefined;
  adminApiKey: string | undefined;
};

type WebhookEvent = {
  type?: unknown;
  timestamp?: unknown;
  source?: unknown;
  message?: unknown;
};

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function createApiApp(dependencies: ApiDependencies): Express {
  return configureApiApp(express(), dependencies);
}

export function configureApiApp(
  app: Express,
  { lineApi, repository, channelSecret, adminApiKey }: ApiDependencies,
): Express {

  app.use(cors({ origin: process.env.WEB_ORIGIN ?? "http://localhost:3000" }));

  // Keep the webhook body as bytes until its LINE signature has been checked.
  app.post("/webhook", express.raw({ type: "application/json", limit: "1mb" }), async (request, response) => {
    await handleWebhook(request, response, { lineApi, repository, channelSecret, adminApiKey });
  });

  app.use(express.json({ limit: "32kb" }));

  app.get("/health", (_request, response) => {
    response.json({ status: "ok", service: "line-oa-api" });
  });

  app.get("/conversations", async (request, response) => {
    if (!authorizeAdmin(request, response, adminApiKey)) return;
    const pagination = parsePagination(request.query, 50);
    if (!pagination) {
      response.status(400).json({ error: "limit must be 1-100 and offset must be a non-negative integer." });
      return;
    }

    try {
      response.json(await repository.listConversations(pagination.limit, pagination.offset));
    } catch {
      response.status(500).json({ error: "Unable to load conversations." });
    }
  });

  app.get("/conversations/:conversationId/messages", async (request, response) => {
    if (!authorizeAdmin(request, response, adminApiKey)) return;
    if (typeof request.params.conversationId !== "string" || !uuidPattern.test(request.params.conversationId)) {
      response.status(400).json({ error: "A valid conversationId is required." });
      return;
    }

    const pagination = parsePagination(request.query, 50);
    if (!pagination) {
      response.status(400).json({ error: "limit must be 1-100 and offset must be a non-negative integer." });
      return;
    }

    try {
      response.json(await repository.listMessages(request.params.conversationId, pagination.limit, pagination.offset));
    } catch {
      response.status(500).json({ error: "Unable to load conversation messages." });
    }
  });

  app.post("/messages/send", async (request, response) => {
    if (!authorizeAdmin(request, response, adminApiKey)) return;
    const payload: unknown = request.body;
    if (!isRecord(payload) || typeof payload.conversationId !== "string" || !uuidPattern.test(payload.conversationId)) {
      response.status(400).json({ error: "A valid conversationId is required." });
      return;
    }
    if (typeof payload.text !== "string" || !payload.text.trim() || [...payload.text].length > 5000) {
      response.status(400).json({ error: "text must contain 1 to 5000 characters." });
      return;
    }

    let lineUserId: string | null;
    try {
      lineUserId = await repository.getConversationLineUserId(payload.conversationId);
    } catch {
      response.status(500).json({ error: "Unable to resolve the conversation recipient." });
      return;
    }
    if (!lineUserId) {
      response.status(404).json({ error: "Conversation not found." });
      return;
    }

    try {
      await lineApi.pushTextMessage(lineUserId, payload.text);
    } catch (error) {
      if (error instanceof LineApiError) {
        response.status(error.configurationError ? 503 : 502).json({
          error: "LINE message delivery failed.",
          ...(error.statusCode ? { lineStatus: error.statusCode } : {}),
        });
        return;
      }
      response.status(502).json({ error: "LINE message delivery failed." });
      return;
    }

    try {
      await repository.recordOutgoingTextMessage(payload.conversationId, payload.text);
    } catch {
      response.status(500).json({ error: "LINE accepted the message, but it could not be saved." });
      return;
    }

    response.status(200).json({ status: "sent" });
  });

  return app;
}

async function handleWebhook(
  request: Request,
  response: Response,
  dependencies: ApiDependencies,
): Promise<void> {
  if (!dependencies.channelSecret) {
    writeWebhookLog("error", { record_type: "request", processing_result: "rejected", reason: "channel_secret_not_configured", http_status: 503 });
    response.status(503).json({ error: "LINE webhook secret is not configured." });
    return;
  }
  if (!Buffer.isBuffer(request.body)) {
    writeWebhookLog("warn", { record_type: "request", processing_result: "rejected", reason: "invalid_content_type_or_body", http_status: 400 });
    response.status(400).json({ error: "Expected an application/json webhook body." });
    return;
  }

  const rawBody = request.body as Buffer;
  if (!verifyLineSignature(rawBody, request.get("x-line-signature"), dependencies.channelSecret)) {
    writeWebhookLog("warn", { record_type: "request", processing_result: "rejected", reason: "invalid_signature", http_status: 401 });
    response.status(401).json({ error: "Invalid LINE webhook signature." });
    return;
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody.toString("utf8"));
  } catch {
    writeWebhookLog("warn", { record_type: "request", processing_result: "rejected", reason: "invalid_json", http_status: 400 });
    response.status(400).json({ error: "Invalid JSON webhook body." });
    return;
  }

  if (!isRecord(body) || !Array.isArray(body.events)) {
    writeWebhookLog("warn", { record_type: "request", processing_result: "rejected", reason: "events_array_missing", http_status: 400 });
    response.status(400).json({ error: "Webhook body must contain an events array." });
    return;
  }

  for (const event of body.events as WebhookEvent[]) {
    const context = getEventLogContext(event);
    try {
      const result = await processWebhookEvent(event, dependencies);
      writeWebhookLog("info", { record_type: "event", ...context, ...result });
    } catch (error) {
      writeWebhookLog("error", {
        record_type: "event",
        ...context,
        processing_result: "failed",
        ...describeWebhookError(error),
      });
      writeWebhookLog("error", {
        record_type: "request",
        processing_result: "failed_retryable",
        event_count: body.events.length,
        http_status: 500,
      });
      // A non-2xx response lets LINE retry delivery. Duplicate message IDs are
      // ignored atomically by record_message, so already processed events are safe.
      response.status(500).json({ error: "Unable to process LINE webhook events." });
      return;
    }
  }

  writeWebhookLog("info", { record_type: "request", processing_result: "accepted", event_count: body.events.length, http_status: 200 });
  response.status(200).json({ status: "ok" });
}

type WebhookEventResult = {
  processing_result: "processed" | "duplicate" | "ignored";
  reason?: string;
};

async function processWebhookEvent(event: unknown, dependencies: ApiDependencies): Promise<WebhookEventResult> {
  if (!isRecord(event)) return { processing_result: "ignored", reason: "invalid_event" };

  if (event.type !== "follow" && event.type !== "message") {
    return { processing_result: "ignored", reason: "unsupported_event_type" };
  }

  if (!isRecord(event.source) || typeof event.source.userId !== "string") {
    return { processing_result: "ignored", reason: "source_user_id_missing" };
  }
  const lineUserId = event.source.userId;

  if (event.type === "follow") {
    const profile = await dependencies.lineApi.getProfile(lineUserId);
    const userRowId = await dependencies.repository.upsertLineUser(profile);
    await dependencies.repository.upsertConversation(userRowId);
    return { processing_result: "processed" };
  }

  if (!isRecord(event.message)) return { processing_result: "ignored", reason: "message_payload_invalid" };
  if (event.message.type !== "text") return { processing_result: "ignored", reason: "unsupported_message_type" };
  if (typeof event.message.id !== "string" || typeof event.message.text !== "string") {
    return { processing_result: "ignored", reason: "text_message_fields_missing" };
  }

  const profile = await dependencies.lineApi.getProfile(lineUserId);
  const userRowId = await dependencies.repository.upsertLineUser(profile);
  const conversationId = await dependencies.repository.upsertConversation(userRowId);
  const eventTime = typeof event.timestamp === "number" && Number.isFinite(event.timestamp)
    ? new Date(event.timestamp).toISOString()
    : new Date().toISOString();

  const inserted = await dependencies.repository.recordIncomingTextMessage(
    conversationId,
    event.message.id,
    event.message.text,
    eventTime,
  );
  return { processing_result: inserted ? "processed" : "duplicate" };
}

function getEventLogContext(event: unknown): { event_type: string; message_id?: string } {
  if (!isRecord(event)) return { event_type: "unknown" };

  const eventType = typeof event.type === "string" ? event.type : "unknown";
  const messageId = isRecord(event.message) && typeof event.message.id === "string"
    ? event.message.id
    : undefined;
  return { event_type: eventType, ...(messageId ? { message_id: messageId } : {}) };
}

function describeWebhookError(error: unknown): Record<string, string | number | boolean> {
  if (error instanceof ChatRepositoryError) {
    return {
      failure_source: "supabase",
      supabase_operation: error.operation,
      ...(error.code ? { supabase_code: error.code } : {}),
    };
  }

  if (error instanceof LineApiError) {
    return {
      failure_source: "line_api",
      ...(error.statusCode ? { line_status: error.statusCode } : {}),
      ...(error.configurationError ? { line_configuration_missing: true } : {}),
    };
  }

  return {
    failure_source: "processing",
    error_type: error instanceof Error ? error.name : "unknown",
  };
}

function writeWebhookLog(level: "info" | "warn" | "error", fields: Record<string, string | number | boolean | undefined>): void {
  const entry = JSON.stringify({ scope: "line_webhook", ...fields });
  if (level === "error") console.error(entry);
  else if (level === "warn") console.warn(entry);
  else console.info(entry);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function authorizeAdmin(request: Request, response: Response, configuredKey: string | undefined): boolean {
  if (!configuredKey) {
    response.status(503).json({ error: "Admin API access is not configured." });
    return false;
  }

  const providedKey = request.get("x-admin-api-key");
  if (!providedKey) {
    response.status(401).json({ error: "Admin API key is required." });
    return false;
  }

  const provided = Buffer.from(providedKey);
  const expected = Buffer.from(configuredKey);
  const valid = provided.length === expected.length && timingSafeEqual(provided, expected);
  if (!valid) {
    response.status(401).json({ error: "Invalid admin API key." });
    return false;
  }

  return true;
}

function parsePagination(
  query: Request["query"],
  defaultLimit: number,
): { limit: number; offset: number } | null {
  const limit = parseIntegerQuery(query.limit, defaultLimit);
  const offset = parseIntegerQuery(query.offset, 0);
  if (limit === null || offset === null || limit < 1 || limit > 100 || offset < 0 || offset > 1_000_000) return null;
  return { limit, offset };
}

function parseIntegerQuery(value: unknown, fallback: number): number | null {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !/^\d+$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : null;
}
