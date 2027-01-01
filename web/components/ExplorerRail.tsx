"use client";

import {
  History as HistoryIcon,
  Plus,
  Settings as SettingsIcon,
  Trash2,
  UserRound,
} from "lucide-react";
import { formatConversationTime, type Conversation } from "@/lib/history";
import type { SettingsTab } from "@/lib/settings";
import type { ViewportKey } from "@/lib/workbench";
import { sourceId } from "@/lib/workbench";

export interface QuickSession {
  id: string;
  label: string;
  breadcrumb: string;
  a: { source: string; label: string };
  b: { source: string; label: string };
}

export interface PinnedStructure {
  source: string;
  id: string;
  meta: string;
}

export const QUICK_SESSIONS: QuickSession[] = [
  {
    id: "tp53",
    label: "TP53 DNA-Binding",
    breadcrumb: "TP53_DNA_Binding_Study",
    a: { source: "pdb:1TUP", label: "p53–DNA complex" },
    b: { source: "alphafold:P04637", label: "TP53 · AlphaFold" },
  },
  {
    id: "egfr",
    label: "EGFR L858R Kinase",
    breadcrumb: "EGFR_L858R_Kinase_Study",
    a: { source: "pdb:1M17", label: "EGFR kinase + erlotinib" },
    b: { source: "alphafold:P00533", label: "EGFR · AlphaFold" },
  },
  {
    id: "brca1",
    label: "BRCA1 RING Domain",
    breadcrumb: "BRCA1_RING_Domain_Study",
    a: { source: "pdb:1JM7", label: "BRCA1 RING domain" },
    b: { source: "alphafold:P38398", label: "BRCA1 · AlphaFold" },
  },
];

export const PINNED_STRUCTURES: PinnedStructure[] = [
  { source: "pdb:1TUP", id: "1TUP", meta: "X-ray · p53–DNA complex" },
  { source: "alphafold:P04637", id: "AF-P04637-F1", meta: "AlphaFold DB · TP53" },
  { source: "pdb:1M17", id: "1M17", meta: "X-ray · EGFR + erlotinib" },
];

interface Props {
  collapsed: boolean;
  onToggle: () => void;
  activeSession: string;
  onSession: (session: QuickSession) => void;
  onLoad: (target: ViewportKey, item: { source: string; label: string }) => void;
  viewportSources: Record<ViewportKey, string | undefined>;
  conversations: Conversation[];
  activeConversationId: string | null;
  onSelectConversation: (id: string) => void;
  onDeleteConversation: (id: string) => void;
  onNewChat: () => void;
  onOpenSettings: (tab: SettingsTab) => void;
}

function SessionIcon() {
  return (
    <svg
      className="h-3.5 w-3.5 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      viewBox="0 0 24 24"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
      />
    </svg>
  );
}

export default function ExplorerRail({
  collapsed,
  onToggle,
  activeSession,
  onSession,
  onLoad,
  viewportSources,
  conversations,
  activeConversationId,
  onSelectConversation,
  onDeleteConversation,
  onNewChat,
  onOpenSettings,
}: Props) {
  return (
    <aside
      className="surface-subtle border-hairline rail-anim flex shrink-0 flex-col overflow-hidden border-r"
      style={{ width: collapsed ? 44 : 236 }}
    >
      <div className="border-hairline flex h-[34px] shrink-0 items-center justify-between border-b px-2.5">
        {!collapsed && (
          <span className="text-muted text-[11px] font-semibold uppercase tracking-wider">
            Workspace
          </span>
        )}
        <button
          type="button"
          onClick={onToggle}
          className="text-muted hover:text-primary hover:bg-[var(--bg-hover)] rounded-[4px] p-1"
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          <svg
            className={`h-3.5 w-3.5 transition-transform ${collapsed ? "rotate-180" : ""}`}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
          </svg>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-2 py-2.5">
        <div>
          {collapsed ? (
            <button
              type="button"
              onClick={onToggle}
              title={`History · ${conversations.length} conversation${conversations.length === 1 ? "" : "s"}`}
              aria-label="Expand sidebar to view conversation history"
              className="btn-flat relative mx-auto flex h-8 w-8 items-center justify-center"
            >
              <HistoryIcon className="h-3.5 w-3.5" />
              {conversations.length > 0 && (
                <span
                  className="font-mono-num absolute -right-1 -top-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full px-1 text-[8px] font-semibold text-white"
                  style={{ backgroundColor: "var(--accent)" }}
                >
                  {conversations.length > 9 ? "9+" : conversations.length}
                </span>
              )}
            </button>
          ) : (
            <>
              <div className="mb-1.5 flex items-center justify-between px-1.5">
                <span className="text-muted text-[10px] font-semibold uppercase tracking-wider">
                  History
                </span>
                <span className="font-mono-num text-muted text-[10px]">
                  {conversations.length}
                </span>
              </div>
              <button
                type="button"
                onClick={onNewChat}
                className="btn-flat mb-2 flex w-full items-center justify-center gap-1.5 px-2 py-1.5 text-[11.5px] font-medium"
                title="Start a new empty conversation"
              >
                <Plus className="h-3.5 w-3.5" />
                New chat
              </button>
              {conversations.length === 0 ? (
                <p className="text-muted px-1.5 text-[10.5px] leading-relaxed">
                  No conversations yet. Start a chat and it will be saved here.
                </p>
              ) : (
                <div className="max-h-[38vh] space-y-0.5 overflow-y-auto pr-0.5">
                  {conversations.map((conversation) => {
                    const active = activeConversationId === conversation.id;
                    const time = formatConversationTime(conversation.updatedAt);
                    return (
                      <div
                        key={conversation.id}
                        className={`group flex items-start gap-0.5 rounded-[4px] ${
                          active ? "btn-active" : "hover:bg-[var(--bg-hover)]"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onSelectConversation(conversation.id)}
                          title={`${conversation.title} · ${conversation.messages.length} messages · ${time}`}
                          className="min-w-0 flex-1 px-2 py-1.5 text-left"
                        >
                          <span
                            className={`line-clamp-2 text-[11.5px] font-medium leading-snug ${
                              active ? "" : "text-primary"
                            }`}
                          >
                            {conversation.title}
                          </span>
                          <span className="font-mono-num text-muted mt-0.5 block text-[9.5px]">
                            {conversation.messages.length} msg · {time}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            onDeleteConversation(conversation.id);
                          }}
                          className="text-muted hover:text-[var(--hotspot-ink)] mt-1 mr-1 shrink-0 rounded-[3px] p-1 opacity-100 hover:bg-[var(--bg-panel)] sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                          title="Delete conversation"
                          aria-label={`Delete conversation: ${conversation.title}`}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>

        <div className="border-hairline mt-5 border-t pt-3">
          {!collapsed && (
            <div className="text-muted mb-1.5 px-1.5 text-[10px] font-semibold uppercase tracking-wider">
              Quick Sessions
            </div>
          )}
          <div className="space-y-0.5">
            {QUICK_SESSIONS.map((session) => {
              const active = activeSession === session.id;
              return (
                <button
                  key={session.id}
                  type="button"
                  onClick={() => onSession(session)}
                  title={`${session.label} · ${session.breadcrumb}`}
                  className={`flex w-full items-center gap-2 rounded-[4px] px-2 py-1.5 text-left ${
                    active
                      ? "btn-active"
                      : "text-secondary hover:bg-[var(--bg-hover)] hover:text-primary"
                  } ${collapsed ? "justify-center" : ""}`}
                >
                  <SessionIcon />
                  {!collapsed && (
                    <span className="truncate text-[12px] font-medium">{session.label}</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <div className="border-hairline mt-5 border-t pt-3">
          {!collapsed ? (
            <>
              <div className="mb-2 flex items-center justify-between px-1.5">
                <span className="text-muted text-[10px] font-semibold uppercase tracking-wider">
                  Pinned Structures
                </span>
                <span className="font-mono-num text-muted text-[10px]">
                  {PINNED_STRUCTURES.length}
                </span>
              </div>
              <div className="space-y-1.5">
                {PINNED_STRUCTURES.map((item) => {
                  const inA = viewportSources.A === item.source;
                  const inB = viewportSources.B === item.source;
                  return (
                    <div
                      key={item.source}
                      className="surface-panel border-hairline rounded-[5px] border p-2"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span
                          className="font-mono-num text-primary truncate text-[12px] font-semibold"
                          title={item.source}
                        >
                          {item.id}
                        </span>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onLoad("A", { source: item.source, label: item.meta })}
                            className={`btn-flat font-mono-num px-1.5 py-[1px] text-[10px] ${
                              inA ? "btn-active" : ""
                            }`}
                            title={`Load ${item.id} into Viewport A`}
                          >
                            A
                          </button>
                          <button
                            type="button"
                            onClick={() => onLoad("B", { source: item.source, label: item.meta })}
                            className={`btn-flat font-mono-num px-1.5 py-[1px] text-[10px] ${
                              inB ? "btn-active" : ""
                            }`}
                            title={`Load ${item.id} into Viewport B`}
                          >
                            B
                          </button>
                        </div>
                      </div>
                      <div className="font-mono-num text-muted mt-0.5 truncate text-[10px]">
                        {item.meta}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="space-y-1.5">
              {PINNED_STRUCTURES.map((item) => (
                <button
                  key={item.source}
                  type="button"
                  onClick={() => onLoad("A", { source: item.source, label: item.meta })}
                  title={`Load ${item.id} into Viewport A`}
                  className="btn-flat font-mono-num flex w-full justify-center px-1 py-1 text-[9px]"
                >
                  {sourceId(item.source).slice(0, 4)}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="border-hairline mt-auto shrink-0 border-t p-2">
        {collapsed ? (
          <div className="flex flex-col items-center gap-1.5">
            <button
              type="button"
              onClick={() => onOpenSettings("profile")}
              title="Settings"
              aria-label="Open settings"
              className="btn-flat flex h-8 w-8 items-center justify-center"
            >
              <SettingsIcon className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onOpenSettings("profile")}
              title="Profile"
              aria-label="Open profile"
              className="btn-flat flex h-8 w-8 items-center justify-center"
            >
              <UserRound className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => onOpenSettings("profile")}
              title="Open settings"
              className="btn-flat flex items-center justify-center gap-1.5 px-2 py-1.5 text-[11px] font-medium"
            >
              <SettingsIcon className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Settings</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenSettings("profile")}
              title="Open profile settings"
              className="btn-flat flex items-center justify-center gap-1.5 px-2 py-1.5 text-[11px] font-medium"
            >
              <UserRound className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Profile</span>
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
