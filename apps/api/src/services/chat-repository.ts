import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseClient } from "../lib/supabase.js";
import type { LineProfile } from "../lib/line-messaging-api.js";

export type Page<T> = {
  items: T[];
  pagination: { limit: number; offset: number; hasMore: boolean };
};

export type MessageRecord = {
  id: string;
  direction: "incoming" | "outgoing";
  messageType: string;
  content: unknown;
  status: string;
  createdAt: string;
};

export type ConversationSummary = {
  id: string;
  profile: { displayName?: string | null; pictureUrl?: string | null; statusMessage?: string | null };
  lastMessage: MessageRecord | null;
  lastMessageAt: string | null;
  unreadCount: number;
  createdAt: string;
  updatedAt: string;
};

export interface ChatRepository {
  listConversations(limit: number, offset: number): Promise<Page<ConversationSummary>>;
  listMessages(conversationId: string, limit: number, offset: number): Promise<Page<MessageRecord>>;
  upsertLineUser(profile: LineProfile): Promise<string>;
  upsertConversation(lineUserRowId: string): Promise<string>;
  recordIncomingTextMessage(conversationId: string, lineMessageId: string, text: string, createdAt: string): Promise<boolean>;
  getConversationLineUserId(conversationId: string): Promise<string | null>;
  recordOutgoingTextMessage(conversationId: string, text: string): Promise<void>;
}

/** Safe repository failure metadata for server logs. Never retain query values. */
export class ChatRepositoryError extends Error {
  constructor(
    readonly operation: string,
    readonly code?: string,
  ) {
    super(`Chat repository operation failed: ${operation}${code ? ` (${code})` : ""}.`);
    this.name = "ChatRepositoryError";
  }
}

export class SupabaseChatRepository implements ChatRepository {
  private readonly getClient: () => SupabaseClient;

  constructor(getClient: () => SupabaseClient = getSupabaseClient) {
    this.getClient = () => {
      try {
        return getClient();
      } catch {
        throw new ChatRepositoryError("create_supabase_client");
      }
    };
  }

  async listConversations(limit: number, offset: number): Promise<Page<ConversationSummary>> {
    const { data, error } = await this.getClient()
      .from("conversation_inbox")
      .select("*")
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .order("id", { ascending: false })
      .range(offset, offset + limit);

    if (error) throw new ChatRepositoryError("list_conversations", error.code);

    const rows = (data ?? []) as Array<Record<string, unknown>>;
    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit).map((row): ConversationSummary => {
      const lastMessage = typeof row.latest_message_id === "string" ? {
        id: row.latest_message_id,
        direction: row.latest_message_direction as "incoming" | "outgoing",
        messageType: row.latest_message_type as string,
        content: row.latest_message_content,
        status: row.latest_message_status as string,
        createdAt: row.latest_message_created_at as string,
      } : null;

      return {
        id: row.id as string,
        profile: {
          displayName: row.display_name as string | null,
          pictureUrl: row.picture_url as string | null,
          statusMessage: row.status_message as string | null,
        },
        lastMessage,
        lastMessageAt: row.last_message_at as string | null,
        unreadCount: row.unread_count as number,
        createdAt: row.created_at as string,
        updatedAt: row.updated_at as string,
      };
    });

    return { items, pagination: { limit, offset, hasMore } };
  }

  async listMessages(conversationId: string, limit: number, offset: number): Promise<Page<MessageRecord>> {
    const { data, error } = await this.getClient()
      .from("messages")
      .select("id,direction,message_type,content,status,created_at")
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + limit);

    if (error) throw new ChatRepositoryError("list_messages", error.code);

    const rows = (data ?? []) as Array<Record<string, unknown>>;
    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit).reverse().map((row): MessageRecord => ({
      id: row.id as string,
      direction: row.direction as "incoming" | "outgoing",
      messageType: row.message_type as string,
      content: row.content,
      status: row.status as string,
      createdAt: row.created_at as string,
    }));

    return { items, pagination: { limit, offset, hasMore } };
  }

  async upsertLineUser(profile: LineProfile): Promise<string> {
    const { data, error } = await this.getClient()
      .from("line_users")
      .upsert({
        line_user_id: profile.userId,
        display_name: profile.displayName,
        picture_url: profile.pictureUrl ?? null,
        status_message: profile.statusMessage ?? null,
      }, { onConflict: "line_user_id" })
      .select("id")
      .single();

    if (error || !data) throw new ChatRepositoryError("upsert_line_user", error?.code);
    return data.id as string;
  }

  async upsertConversation(lineUserRowId: string): Promise<string> {
    const { data, error } = await this.getClient()
      .from("conversations")
      .upsert({ line_user_id: lineUserRowId }, { onConflict: "line_user_id" })
      .select("id")
      .single();

    if (error || !data) throw new ChatRepositoryError("upsert_conversation", error?.code);
    return data.id as string;
  }

  async recordIncomingTextMessage(conversationId: string, lineMessageId: string, text: string, createdAt: string): Promise<boolean> {
    return this.recordMessage({
      conversationId,
      lineMessageId,
      direction: "incoming",
      text,
      createdAt,
    });
  }

  async getConversationLineUserId(conversationId: string): Promise<string | null> {
    const { data: conversation, error: conversationError } = await this.getClient()
      .from("conversations")
      .select("line_user_id")
      .eq("id", conversationId)
      .maybeSingle();

    if (conversationError) throw new ChatRepositoryError("find_conversation", conversationError.code);
    if (!conversation) return null;

    const { data: user, error: userError } = await this.getClient()
      .from("line_users")
      .select("line_user_id")
      .eq("id", conversation.line_user_id as string)
      .maybeSingle();

    if (userError) throw new ChatRepositoryError("find_line_recipient", userError.code);
    return user ? user.line_user_id as string : null;
  }

  async recordOutgoingTextMessage(conversationId: string, text: string): Promise<void> {
    const inserted = await this.recordMessage({
      conversationId,
      lineMessageId: null,
      direction: "outgoing",
      text,
      createdAt: new Date().toISOString(),
    });

    if (!inserted) throw new Error("Outgoing message was not persisted.");
  }

  private async recordMessage(input: {
    conversationId: string;
    lineMessageId: string | null;
    direction: "incoming" | "outgoing";
    text: string;
    createdAt: string;
  }): Promise<boolean> {
    const { data, error } = await this.getClient().rpc("record_message", {
      p_conversation_id: input.conversationId,
      p_line_message_id: input.lineMessageId,
      p_direction: input.direction,
      p_message_type: "text",
      p_content: { text: input.text },
      p_status: input.direction === "incoming" ? "received" : "sent",
      p_created_at: input.createdAt,
    });

    if (error) throw new ChatRepositoryError("record_message", error.code);
    return data === true;
  }
}
