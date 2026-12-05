"use client";

import Image from "next/image";
import { FormEvent, KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { logoutAction } from "./auth-actions";

type ApiMessage = {
  id: string;
  direction: "incoming" | "outgoing";
  messageType: string;
  content: unknown;
  status: string;
  createdAt: string;
};

type Conversation = {
  id: string;
  profile: { displayName?: string; pictureUrl?: string; statusMessage?: string };
  lastMessage: ApiMessage | null;
  lastMessageAt: string | null;
  unreadCount: number;
  createdAt: string;
  updatedAt: string;
};

type PageResponse<T> = {
  items: T[];
  pagination: { limit: number; offset: number; hasMore: boolean };
};

function Icon({ name, size = 20 }: { name: "inbox" | "settings" | "search" | "more" | "smile" | "paperclip" | "send" | "check" | "menu"; size?: number }) {
  const common = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true as const };
  const paths = {
    inbox: <><path d="M4 4h16v15H4z" /><path d="M4 13h4l2 3h4l2-3h4" /></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.7a8 8 0 0 1-1.8 1l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.8-1l-1.7.7-1.4-2.4 1.4-1.1a7 7 0 0 1 0-2l-1.4-1.1 1.4-2.4 1.7.7a8 8 0 0 1 1.8-1l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.8 1l1.7-.7 1.4 2.4-1.4 1.1a7 7 0 0 1 0 2Z" transform="translate(-1 -1) scale(1.08)" /></>,
    search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>,
    more: <><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></>,
    smile: <><circle cx="12" cy="12" r="9" /><path d="M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01" /></>,
    paperclip: <path d="m8 12.5 6.7-6.7a3 3 0 0 1 4.2 4.2l-8.5 8.5a5 5 0 0 1-7.1-7.1l8.5-8.5" />,
    send: <><path d="m22 2-7 20-4-9-9-4Z" /><path d="M22 2 11 13" /></>,
    check: <><path d="m5 12 4 4L19 6" /><path d="m11 12 4 4 6-7" /></>,
    menu: <><path d="M4 6h16M4 12h16M4 18h16" /></>,
  };
  return <svg {...common}>{paths[name]}</svg>;
}

function displayName(conversation: Conversation) {
  return conversation.profile.displayName?.trim() || "LINE customer";
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "L";
}

function avatarColor(name: string) {
  const colors = ["lavender", "peach", "mint", "blue", "rose", "gold"];
  const hash = [...name].reduce((total, character) => total + character.charCodeAt(0), 0);
  return colors[hash % colors.length];
}

function Avatar({ conversation, large = false }: { conversation: Conversation; large?: boolean }) {
  const name = displayName(conversation);
  return (
    <span className={`avatar avatar-${avatarColor(name)} ${large ? "avatar-large" : ""}`} aria-label={name}>
      {initials(name)}
      {conversation.profile.pictureUrl && <Image src={conversation.profile.pictureUrl} alt="" width={42} height={42} unoptimized className="avatar-photo" />}
    </span>
  );
}

function getMessageText(message: ApiMessage | null) {
  if (!message) return "No messages yet";
  if (isRecord(message.content) && typeof message.content.text === "string") return message.content.text;
  return message.messageType === "text" ? "Text message" : `${message.messageType} message`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function formatTime(timestamp: string | null) {
  if (!timestamp) return "—";
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "—";
  const now = new Date();
  if (date.toDateString() !== now.toDateString()) {
    return new Intl.DateTimeFormat("en", { month: "short", day: "numeric" }).format(date);
  }
  return new Intl.DateTimeFormat("en", { hour: "numeric", minute: "2-digit" }).format(date);
}

function formatMessageTime(timestamp: string) {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("en", { hour: "numeric", minute: "2-digit" }).format(date);
}

function responseError(body: unknown, fallback: string) {
  return isRecord(body) && typeof body.error === "string" ? body.error : fallback;
}

export default function Home({ adminLabel }: { adminLabel: string }) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ApiMessage[]>([]);
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState("");
  const [mobileListOpen, setMobileListOpen] = useState(false);
  const [loadingConversations, setLoadingConversations] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [conversationError, setConversationError] = useState<string | null>(null);
  const [messageError, setMessageError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [listRefresh, setListRefresh] = useState(0);
  const [messageRefresh, setMessageRefresh] = useState(0);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const sendingRef = useRef(false);

  const selected = conversations.find((conversation) => conversation.id === selectedId) ?? null;
  const filteredConversations = useMemo(() => conversations.filter((conversation) => {
    const name = displayName(conversation).toLowerCase();
    const preview = getMessageText(conversation.lastMessage).toLowerCase();
    const normalizedQuery = query.trim().toLowerCase();
    return name.includes(normalizedQuery) || preview.includes(normalizedQuery);
  }), [conversations, query]);
  const unreadCount = conversations.reduce((total, conversation) => total + conversation.unreadCount, 0);
  const adminInitials = initials(adminLabel);

  useEffect(() => {
    let active = true;
    let requestInFlight = false;
    let firstLoad = true;

    async function loadConversations() {
      if (requestInFlight) return;
      requestInFlight = true;
      if (firstLoad) setLoadingConversations(true);
      try {
        const response = await fetch("/api/conversations?limit=100&offset=0", { cache: "no-store" });
        const body: unknown = await response.json();
        if (!response.ok) throw new Error(responseError(body, "Unable to load conversations."));
        if (!isRecord(body) || !Array.isArray(body.items)) throw new Error("The conversations response was invalid.");
        if (!active) return;
        const items = (body as PageResponse<Conversation>).items;
        setConversations(items);
        setSelectedId((current) => current && items.some((conversation) => conversation.id === current) ? current : items[0]?.id ?? null);
        setConversationError(null);
      } catch (error) {
        if (active) setConversationError(error instanceof Error ? error.message : "Unable to load conversations.");
      } finally {
        requestInFlight = false;
        if (firstLoad && active) setLoadingConversations(false);
        firstLoad = false;
      }
    }

    void loadConversations();
    const interval = window.setInterval(() => void loadConversations(), 10_000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [listRefresh]);

  useEffect(() => {
    if (!selectedId) {
      setMessages([]);
      setLoadingMessages(false);
      setMessageError(null);
      return;
    }
    const conversationId = selectedId;

    let active = true;
    let requestInFlight = false;
    let firstLoad = true;

    async function loadMessages() {
      if (requestInFlight) return;
      requestInFlight = true;
      if (firstLoad) setLoadingMessages(true);
      try {
        const response = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/messages?limit=100&offset=0`, { cache: "no-store" });
        const body: unknown = await response.json();
        if (!response.ok) throw new Error(responseError(body, "Unable to load messages."));
        if (!isRecord(body) || !Array.isArray(body.items)) throw new Error("The messages response was invalid.");
        if (!active) return;
        setMessages((body as PageResponse<ApiMessage>).items);
        setMessageError(null);
      } catch (error) {
        if (active) setMessageError(error instanceof Error ? error.message : "Unable to load messages.");
      } finally {
        requestInFlight = false;
        if (firstLoad && active) setLoadingMessages(false);
        firstLoad = false;
      }
    }

    void loadMessages();
    const interval = window.setInterval(() => void loadMessages(), 5_000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [selectedId, messageRefresh]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [selectedId, messages.length]);

  function selectConversation(id: string) {
    setSelectedId(id);
    setMobileListOpen(false);
    setSendError(null);
  }

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!selectedId || !text || sendingRef.current) return;
    const conversationId = selectedId;

    sendingRef.current = true;
    setSending(true);
    setSendError(null);
    try {
      const response = await fetch("/api/messages/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ conversationId, text }),
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(responseError(body, "Unable to send message."));
      setDraft("");
      setMessageRefresh((value) => value + 1);
      setListRefresh((value) => value + 1);
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "Unable to send message.");
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand-lockup">
          <span className="brand-mark"><span /><span /><span /><span /></span>
          <span className="brand-name">Robolingo <strong>Chat</strong></span>
        </div>
        <div className="workspace-label">WORKSPACE</div>
        <nav className="primary-nav" aria-label="Main navigation">
          <button className="nav-link nav-link-active" type="button"><Icon name="inbox" size={19} /><span>Inbox</span><span className="nav-count">{unreadCount}</span></button>
          <button className="nav-link" type="button"><Icon name="settings" size={19} /><span>Settings</span></button>
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-help"><span className="help-spark">✳</span><span><strong>Need a hand?</strong><small>We’re here to help you.</small></span><span className="help-arrow">↗</span></div>
          <div className="agent-profile"><span className="agent-avatar">{adminInitials}</span><span className="agent-copy"><strong>{adminLabel}</strong><small>Administrator</small></span><form action={logoutAction} className="logout-form"><button className="logout-button" type="submit">Log out</button></form></div>
        </div>
      </aside>

      <section className={`conversation-panel ${mobileListOpen ? "conversation-panel-open" : ""}`} aria-label="Conversations">
        <header className="list-header">
          <div className="list-heading"><div><h1>Inbox</h1><span className="inbox-subtitle">Your conversations, all in one place</span></div><button className="icon-button mobile-menu" type="button" aria-label="Close conversation list" onClick={() => setMobileListOpen(false)}><Icon name="menu" /></button></div>
          <div className="inbox-filter-row"><span className="filter-label">All conversations</span><span className="total-count">{conversations.length}</span></div>
          <label className="search-box"><Icon name="search" size={18} /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search conversations" aria-label="Search conversations" /><kbd>⌘ K</kbd></label>
        </header>
        <div className="conversation-list">
          {loadingConversations ? <div className="panel-state"><span className="loading-spinner" /> Loading conversations…</div>
            : conversationError && conversations.length === 0 ? <div className="panel-state panel-state-error"><strong>Couldn’t load inbox</strong><span>{conversationError}</span><button type="button" onClick={() => setListRefresh((value) => value + 1)}>Try again</button></div>
              : filteredConversations.length > 0 ? filteredConversations.map((conversation) => (
                <button key={conversation.id} type="button" className={`conversation-row ${selectedId === conversation.id ? "conversation-row-selected" : ""}`} onClick={() => selectConversation(conversation.id)}>
                  <Avatar conversation={conversation} />
                  <span className="conversation-details"><span className="conversation-topline"><strong>{displayName(conversation)}</strong><time>{formatTime(conversation.lastMessage?.createdAt ?? conversation.lastMessageAt)}</time></span><span className="conversation-bottomline"><span>{getMessageText(conversation.lastMessage)}</span>{conversation.unreadCount > 0 && <span className="unread-pill">{conversation.unreadCount}</span>}</span></span>
                </button>
              )) : conversations.length === 0 ? <div className="panel-state"><strong>No conversations yet</strong><span>New LINE messages will appear here.</span></div>
                : <div className="empty-search"><span className="empty-search-icon"><Icon name="search" size={22} /></span><strong>No conversations found</strong><span>Try another name or keyword.</span></div>}
          {conversationError && conversations.length > 0 && <div className="inline-error">Inbox refresh failed: {conversationError}</div>}
        </div>
        <div className="list-footer"><span className="sync-dot" /> {conversationError ? "Connection issue" : "Auto-sync on"} <span>·</span> Every 10 sec</div>
      </section>

      <section className="chat-panel" aria-label={selected ? `Chat with ${displayName(selected)}` : "Chat window"}>
        {selected ? <>
          <header className="chat-header">
            <button className="icon-button mobile-back" type="button" aria-label="Back to conversations" onClick={() => setMobileListOpen(true)}><Icon name="menu" /></button>
            <Avatar conversation={selected} />
            <div className="chat-contact"><strong>{displayName(selected)}</strong><span><i className="presence" />{selected.profile.statusMessage || "LINE customer"}</span></div>
            <div className="chat-header-actions"><span className="channel-label"><span className="line-badge">L</span> LINE</span><button className="icon-button" type="button" aria-label="More conversation options"><Icon name="more" /></button></div>
          </header>
          <div className="message-history" aria-live="polite">
            <div className="history-date"><span /> Message history <span /></div>
            {loadingMessages ? <div className="panel-state"><span className="loading-spinner" /> Loading messages…</div>
              : messageError && messages.length === 0 ? <div className="panel-state panel-state-error"><strong>Couldn’t load messages</strong><span>{messageError}</span><button type="button" onClick={() => setMessageRefresh((value) => value + 1)}>Try again</button></div>
                : messages.length === 0 ? <div className="panel-state"><strong>No messages yet</strong><span>Send a message to start the conversation.</span></div>
                  : messages.map((message, index) => {
                    const previousMessage = messages[index - 1];
                    const showAvatar = message.direction === "incoming" && previousMessage?.direction !== "incoming";
                    return (
                      <div key={message.id} className={`message-row message-${message.direction}`}>
                        {message.direction === "incoming" && (showAvatar ? <Avatar conversation={selected} /> : <span className="avatar-spacer" />)}
                        <div className="message-content"><div className="message-bubble">{getMessageText(message)}</div><div className="message-meta">{formatMessageTime(message.createdAt)}{message.direction === "outgoing" && <Icon name="check" size={14} />}</div></div>
                      </div>
                    );
                  })}
            {messageError && messages.length > 0 && <div className="inline-error">Message refresh failed: {messageError}</div>}
            <div ref={messagesEndRef} />
          </div>
          <div className="composer-area">
            {sendError && <div className="send-error" role="alert">{sendError}</div>}
            <form className="composer" onSubmit={sendMessage}>
              <textarea value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={handleComposerKeyDown} placeholder="Write a message..." aria-label="Write a message" rows={2} maxLength={5000} disabled={sending} />
              <div className="composer-toolbar"><div className="composer-tools"><button type="button" className="icon-button" aria-label="Add attachment" disabled><Icon name="paperclip" size={18} /></button><button type="button" className="icon-button" aria-label="Add emoji" disabled><Icon name="smile" size={18} /></button><span className="composer-hint">Press <kbd>Enter</kbd> to send</span></div><button type="submit" className="send-button" disabled={!draft.trim() || sending}><span>{sending ? "Sending…" : "Send"}</span><Icon name="send" size={16} /></button></div>
            </form>
            <div className="composer-disclaimer">Replies are sent to the customer’s LINE account</div>
          </div>
        </> : <div className="chat-empty"><div className="empty-search-icon"><Icon name="inbox" size={24} /></div><strong>{loadingConversations ? "Loading inbox…" : conversationError ? "Inbox unavailable" : "Choose a conversation"}</strong><span>{conversationError || "Select a customer from your inbox to view messages."}</span></div>}
      </section>
    </main>
  );
}
