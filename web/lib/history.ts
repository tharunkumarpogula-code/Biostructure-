import type { Artifact, ChatMessage, EditArtifact, EvidenceRecord, ToolTrace } from "./types";
import type {
  LayoutMode,
  StructureColor,
  StructureRep,
  ViewportKey,
  ViewportState,
} from "./workbench";

export type StoredRenderArtifact = Extract<Artifact, { kind: "render" }>;

export interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  breadcrumb: string;
  activeSession: string;
  layout: LayoutMode;
  activeKey: ViewportKey;
  messages: ChatMessage[];
  evidence: EvidenceRecord[];
  renders: StoredRenderArtifact[];
  viewports: Record<ViewportKey, ViewportState>;
}

export const HISTORY_STORAGE_KEY = "biostructure.history.v1";
export const MAX_CONVERSATIONS = 40;

const REPS: StructureRep[] = ["cartoon", "surface", "sticks", "ball+stick"];
const COLORS: StructureColor[] = ["chain", "plddt", "secondary", "hydro"];

export function makeConversationId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `chat-${crypto.randomUUID()}`;
    }
  } catch {
    /* fall through to the timestamp id */
  }
  return `chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function buildConversationTitle(messages: ChatMessage[]): string {
  const firstUser = messages.find(
    (message) => message.role === "user" && message.content.trim().length > 0,
  );
  const text = (firstUser?.content ?? "Untitled conversation").replace(/\s+/g, " ").trim();
  if (!text) return "Untitled conversation";
  return text.length > 72 ? `${text.slice(0, 69).trimEnd()}…` : text;
}

export function formatConversationTime(timestamp: number, now = Date.now()): string {
  const diff = now - timestamp;
  if (!Number.isFinite(diff) || diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)}d ago`;
  const date = new Date(timestamp);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

function normalizeViewports(value: unknown): Record<ViewportKey, ViewportState> {
  const record =
    value && typeof value === "object"
      ? (value as Partial<Record<ViewportKey, Partial<ViewportState>>>)
      : {};

  const normalize = (key: ViewportKey, fallback: ViewportState): ViewportState => {
    const item = record[key];
    if (!item || typeof item !== "object") return fallback;
    return {
      source: typeof item.source === "string" && item.source ? item.source : undefined,
      label: typeof item.label === "string" && item.label ? item.label : undefined,
      info: item.info && typeof item.info === "object" ? item.info : undefined,
      stage:
        item.stage === "original" || item.stage === "modified" ? item.stage : undefined,
      rep: REPS.includes(item.rep as StructureRep) ? (item.rep as StructureRep) : fallback.rep,
      color: COLORS.includes(item.color as StructureColor)
        ? (item.color as StructureColor)
        : fallback.color,
      bg: item.bg === "dark" ? "dark" : "white",
    };
  };

  return {
    A: normalize("A", { rep: "cartoon", color: "chain", bg: "white" }),
    B: normalize("B", { rep: "cartoon", color: "plddt", bg: "white" }),
  };
}

function normalizeMessages(value: unknown): ChatMessage[] {
  if (!Array.isArray(value)) return [];
  const messages: ChatMessage[] = [];

  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const message = item as Partial<ChatMessage>;
    if (
      typeof message.id !== "string" ||
      (message.role !== "user" && message.role !== "assistant") ||
      typeof message.content !== "string"
    ) {
      continue;
    }

    let trace: ToolTrace[] | undefined;
    if (Array.isArray(message.trace)) {
      trace = message.trace
        .filter(
          (step): step is ToolTrace =>
            Boolean(step) && typeof step === "object" && typeof (step as ToolTrace).id === "string",
        )
        .map((step) =>
          step.status === "running"
            ? {
                ...step,
                status: "error" as const,
                summary: step.summary ?? "Interrupted when the page closed",
              }
            : step,
        );
    }

    let edits: EditArtifact[] | undefined;
    if (Array.isArray(message.edits)) {
      const valid = message.edits.filter(
        (item): item is EditArtifact =>
          Boolean(item) &&
          typeof item === "object" &&
          item.kind === "edit" &&
          typeof item.id === "string" &&
          typeof item.originalSource === "string" &&
          typeof item.modifiedSource === "string" &&
          Boolean(item.explanation) &&
          typeof item.explanation === "object",
      );
      if (valid.length > 0) edits = valid;
    }

    messages.push({
      id: message.id,
      role: message.role,
      content: message.content,
      createdAt:
        typeof message.createdAt === "number" && Number.isFinite(message.createdAt)
          ? message.createdAt
          : Date.now(),
      ...(trace ? { trace } : {}),
      ...(message.clarification ? { clarification: message.clarification } : {}),
      ...(edits ? { edits } : {}),
      ...(typeof message.error === "string" ? { error: message.error } : {}),
    });
  }

  return messages;
}

function normalizeConversation(value: unknown): Conversation | null {
  if (!value || typeof value !== "object") return null;
  const stored = value as Partial<Conversation>;
  if (typeof stored.id !== "string" || !stored.id) return null;

  const messages = normalizeMessages(stored.messages);
  if (messages.length === 0) return null;

  const now = Date.now();
  const createdAt =
    typeof stored.createdAt === "number" && Number.isFinite(stored.createdAt)
      ? stored.createdAt
      : (messages[0]?.createdAt ?? now);
  const updatedAt =
    typeof stored.updatedAt === "number" && Number.isFinite(stored.updatedAt)
      ? stored.updatedAt
      : createdAt;

  const evidence = Array.isArray(stored.evidence)
    ? (stored.evidence as EvidenceRecord[]).filter(
        (record) =>
          Boolean(record) &&
          typeof record === "object" &&
          typeof record.database === "string" &&
          typeof record.id === "string",
      )
    : [];

  const renders = Array.isArray(stored.renders)
    ? (stored.renders as StoredRenderArtifact[]).filter(
        (render) =>
          Boolean(render) &&
          typeof render === "object" &&
          render.kind === "render" &&
          Array.isArray(render.images),
      )
    : [];

  return {
    id: stored.id,
    title:
      typeof stored.title === "string" && stored.title.trim()
        ? stored.title
        : buildConversationTitle(messages),
    createdAt,
    updatedAt,
    breadcrumb:
      typeof stored.breadcrumb === "string" && stored.breadcrumb
        ? stored.breadcrumb
        : "New_Inquiry",
    activeSession: typeof stored.activeSession === "string" ? stored.activeSession : "",
    layout: stored.layout === "single" ? "single" : "split",
    activeKey: stored.activeKey === "B" ? "B" : "A",
    messages,
    evidence,
    renders,
    viewports: normalizeViewports(stored.viewports),
  };
}

export function loadConversations(): Conversation[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    let list: unknown[] = [];
    if (Array.isArray(parsed)) {
      list = parsed;
    } else if (
      parsed &&
      typeof parsed === "object" &&
      Array.isArray((parsed as { conversations?: unknown }).conversations)
    ) {
      list = (parsed as { conversations: unknown[] }).conversations;
    }
    return list
      .map(normalizeConversation)
      .filter((conversation): conversation is Conversation => conversation !== null)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_CONVERSATIONS);
  } catch {
    return [];
  }
}

/**
 * Persists conversations in the browser. If the quota is hit, older chats are
 * dropped first; as a last resort bulky rendered structure metadata and image
 * links are removed while chat messages stay intact.
 */
export function saveConversations(conversations: Conversation[]): boolean {
  if (typeof window === "undefined") return false;
  let list = conversations.slice(0, MAX_CONVERSATIONS);

  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      window.localStorage.setItem(
        HISTORY_STORAGE_KEY,
        JSON.stringify({ version: 1, conversations: list }),
      );
      return true;
    } catch {
      if (list.length <= 1) break;
      list = list.slice(0, Math.max(1, Math.floor(list.length / 2)));
    }
  }

  try {
    const slim = list.map((conversation) => ({
      ...conversation,
      renders: [],
      viewports: {
        A: { ...conversation.viewports.A, info: undefined },
        B: { ...conversation.viewports.B, info: undefined },
      },
    }));
    window.localStorage.setItem(
      HISTORY_STORAGE_KEY,
      JSON.stringify({ version: 1, conversations: slim }),
    );
    return true;
  } catch {
    return false;
  }
}

// ---- external store used by React through useSyncExternalStore -------------

const EMPTY_HISTORY: Conversation[] = [];
let cachedConversations: Conversation[] | null = null;
let persistTimer: number | null = null;
let flushBound = false;
const listeners = new Set<() => void>();

function notifyHistoryListeners(): void {
  for (const listener of listeners) listener();
}

function clientConversations(): Conversation[] {
  if (typeof window === "undefined") return EMPTY_HISTORY;
  if (cachedConversations === null) cachedConversations = loadConversations();
  return cachedConversations;
}

function flushPersist(): void {
  if (typeof window === "undefined") return;
  if (persistTimer !== null) {
    window.clearTimeout(persistTimer);
    persistTimer = null;
  }
  if (cachedConversations) saveConversations(cachedConversations);
}

function schedulePersist(): void {
  if (typeof window === "undefined") return;
  if (persistTimer !== null) window.clearTimeout(persistTimer);
  persistTimer = window.setTimeout(() => {
    persistTimer = null;
    if (cachedConversations) saveConversations(cachedConversations);
  }, 250);
}

function bindHistoryFlush(): void {
  if (flushBound || typeof window === "undefined") return;
  flushBound = true;
  window.addEventListener("pagehide", flushPersist);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushPersist();
  });
  window.addEventListener("storage", (event) => {
    if (event.key !== HISTORY_STORAGE_KEY) return;
    cachedConversations = loadConversations();
    notifyHistoryListeners();
  });
}

export function subscribeHistory(listener: () => void): () => void {
  bindHistoryFlush();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getHistorySnapshot(): Conversation[] {
  return clientConversations();
}

export function getHistoryServerSnapshot(): Conversation[] {
  return EMPTY_HISTORY;
}

export function upsertConversation(conversation: Conversation): void {
  const current = clientConversations();
  cachedConversations = [
    conversation,
    ...current.filter((item) => item.id !== conversation.id),
  ].slice(0, MAX_CONVERSATIONS);
  schedulePersist();
  notifyHistoryListeners();
}

export function removeConversation(id: string): void {
  const current = clientConversations();
  if (!current.some((item) => item.id === id)) return;
  cachedConversations = current.filter((item) => item.id !== id);
  schedulePersist();
  notifyHistoryListeners();
}

/** Clears every saved conversation from this browser immediately. */
export function clearAllConversations(): void {
  if (typeof window === "undefined") return;
  if (persistTimer !== null) {
    window.clearTimeout(persistTimer);
    persistTimer = null;
  }
  cachedConversations = [];
  try {
    window.localStorage.removeItem(HISTORY_STORAGE_KEY);
  } catch {
    /* ignore */
  }
  notifyHistoryListeners();
}
