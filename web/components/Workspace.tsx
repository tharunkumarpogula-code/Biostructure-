"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type {
  AgentEvent,
  Artifact,
  ChatMessage,
  EvidenceRecord,
  ModelInfo,
  StructureInfo,
  ToolTrace,
} from "@/lib/types";
import {
  buildConversationTitle,
  clearAllConversations,
  getHistoryServerSnapshot,
  getHistorySnapshot,
  makeConversationId,
  removeConversation,
  subscribeHistory,
  upsertConversation,
} from "@/lib/history";
import {
  areInAppToastsEnabled,
  notifyTurnComplete,
  type SettingsTab,
} from "@/lib/settings";
import {
  buildPmlScript,
  residueLabel,
  sourceId,
  viewportTitle,
  type ChainResidues,
  type ExportKind,
  type HealthInfo,
  type LayoutMode,
  type SelectedResidue,
  type StructureColor,
  type StructureRep,
  type ThemeMode,
  type ViewportKey,
  type ViewportStage,
  type ViewportState,
} from "@/lib/workbench";
import AgentPanel from "./AgentPanel";
import BioInspector, { type InspectorTab, type RenderArtifact } from "./BioInspector";
import ExplorerRail, { type QuickSession } from "./ExplorerRail";
import SettingsModal from "./SettingsModal";
import StructureViewport, { type StructureViewportHandle } from "./StructureViewport";
import WorkbenchTopBar from "./WorkbenchTopBar";

// Every page load starts as a fresh empty chat. Quick Sessions only load when
// the user explicitly clicks one in the sidebar.
const emptyViewports = (
  previous?: Record<ViewportKey, ViewportState>,
): Record<ViewportKey, ViewportState> => ({
  A: {
    source: undefined,
    label: undefined,
    info: undefined,
    rep: "cartoon",
    color: "chain",
    bg: previous?.A.bg ?? "white",
  },
  B: {
    source: undefined,
    label: undefined,
    info: undefined,
    rep: "cartoon",
    color: "plddt",
    bg: previous?.B.bg ?? "white",
  },
});

const QUICK_RENDER_STYLE: Record<StructureRep, string> = {
  cartoon: "cartoon",
  surface: "surface",
  sticks: "sticks",
  "ball+stick": "ball-and-stick",
};

let sequence = 0;
const nextId = (prefix: string) => `${prefix}-${Date.now()}-${sequence++}`;

function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function wrapSequence(sequenceText: string): string {
  const chunks: string[] = [];
  for (let index = 0; index < sequenceText.length; index += 60) {
    chunks.push(sequenceText.slice(index, index + 60));
  }
  return chunks.join("\n");
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the legacy path */
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export default function Workspace() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [theme, setTheme] = useState<ThemeMode>("light");
  const [layout, setLayout] = useState<LayoutMode>("split");
  const [syncCamera, setSyncCamera] = useState(true);
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("seq");
  const [mobileView, setMobileView] = useState<"agent" | "stage">("agent");

  const [viewports, setViewports] =
    useState<Record<ViewportKey, ViewportState>>(() => emptyViewports());
  const [activeKey, setActiveKey] = useState<ViewportKey>("A");
  const [residueChains, setResidueChains] = useState<
    Record<ViewportKey, ChainResidues | undefined>
  >({ A: undefined, B: undefined });
  const [selectedResidue, setSelectedResidue] = useState<SelectedResidue | null>(null);

  const [evidence, setEvidence] = useState<EvidenceRecord[]>([]);
  const [renders, setRenders] = useState<RenderArtifact[]>([]);
  const [thinking, setThinking] = useState("");
  const [rendering, setRendering] = useState(false);
  const [renderingKey, setRenderingKey] = useState<ViewportKey | null>(null);

  const [models, setModels] = useState<ModelInfo[]>([]);
  const [model, setModel] = useState("");
  const [health, setHealth] = useState<HealthInfo | null>(null);

  const [breadcrumb, setBreadcrumb] = useState("New_Inquiry");
  const [activeSession, setActiveSession] = useState("");

  // Every page load starts with a fresh, empty draft conversation. Saved chats
  // stay in the sidebar until the user opens one; a conversation id is only
  // minted (client-side, on first send) once a message exists to persist.
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  // Remounts the message panel so newly opened chats start at the first message.
  const [panelKey, setPanelKey] = useState(0);
  const [railDrawerOpen, setRailDrawerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("profile");
  const conversations = useSyncExternalStore(
    subscribeHistory,
    getHistorySnapshot,
    getHistoryServerSnapshot,
  );

  const abortRef = useRef<AbortController | null>(null);
  const stepsRef = useRef<ToolTrace[]>([]);
  const viewportRefs = useRef<Record<ViewportKey, StructureViewportHandle | null>>({
    A: null,
    B: null,
  });
  const viewportsRef = useRef(viewports);
  const infoCacheRef = useRef(new Map<string, StructureInfo>());
  const infoInflightRef = useRef(new Map<string, Promise<StructureInfo | undefined>>());
  const nextTargetRef = useRef<ViewportKey>("A");

  useEffect(() => {
    viewportsRef.current = viewports;
  }, [viewports]);

  // Keep the active conversation snapshot in sync with the live workbench. The
  // history store persists it to localStorage (debounced) and notifies the sidebar.
  useEffect(() => {
    if (messages.length === 0 || !activeConversationId) return;
    upsertConversation({
      id: activeConversationId,
      title: buildConversationTitle(messages),
      createdAt: messages[0]?.createdAt ?? Date.now(),
      updatedAt: Date.now(),
      breadcrumb,
      activeSession,
      layout,
      activeKey,
      messages,
      evidence,
      renders,
      viewports,
    });
  }, [
    messages,
    evidence,
    renders,
    viewports,
    breadcrumb,
    activeSession,
    layout,
    activeKey,
    activeConversationId,
  ]);

  const showToast = useCallback((message: string) => {
    if (!areInAppToastsEnabled()) return;
    setToast(message);
  }, []);

  const openSettings = useCallback((tab: SettingsTab) => {
    setRailDrawerOpen(false);
    setSettingsTab(tab);
    setSettingsOpen(true);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(timer);
  }, [toast]);

  const ensureInfo = useCallback(async (source: string): Promise<StructureInfo | undefined> => {
    if (!source) return undefined;
    const cached = infoCacheRef.current.get(source);
    if (cached) return cached;
    const inflight = infoInflightRef.current.get(source);
    if (inflight) return inflight;

    const request = fetch(`/api/info?source=${encodeURIComponent(source)}`, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return undefined;
        return (await response.json()) as StructureInfo;
      })
      .then((info) => {
        if (!info) return undefined;
        infoCacheRef.current.set(source, info);
        setViewports((previous) => {
          let changed = false;
          const next = { ...previous };
          for (const key of ["A", "B"] as const) {
            if (next[key].source === source && !next[key].info) {
              next[key] = { ...next[key], info };
              changed = true;
            }
          }
          return changed ? next : previous;
        });
        return info;
      })
      .catch(() => undefined)
      .finally(() => {
        infoInflightRef.current.delete(source);
      });

    infoInflightRef.current.set(source, request);
    return request;
  }, []);

  const mountSource = useCallback(
    (
      target: ViewportKey,
      item: { source: string; label: string; stage?: ViewportStage },
      providedInfo?: StructureInfo,
    ) => {
      if (providedInfo) infoCacheRef.current.set(item.source, providedInfo);
      const cached = providedInfo ?? infoCacheRef.current.get(item.source);
      setViewports((previous) => ({
        ...previous,
        [target]: {
          ...previous[target],
          source: item.source,
          label: item.label,
          stage: item.stage,
          info: cached ?? (previous[target].source === item.source ? previous[target].info : undefined),
        },
      }));
      setResidueChains((previous) => ({ ...previous, [target]: undefined }));
      setSelectedResidue((previous) => (previous?.viewport === target ? null : previous));
      setActiveKey(target);
      if (target === "B") setLayout("split");
      if (!cached) void ensureInfo(item.source);
    },
    [ensureInfo],
  );

  // ---- bootstrap: models, health and initial metadata ---------------------
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch("/api/models", { cache: "no-store" });
        const data = (await response.json()) as {
          models: ModelInfo[];
          defaultModel: string;
          error?: string;
        };
        if (cancelled) return;
        if (data.error) setToast(data.error);
        setModels(data.models ?? []);
        const saved =
          typeof window !== "undefined" ? localStorage.getItem("bioagent.model") : null;
        const preferred =
          (saved && data.models.some((item) => item.name === saved) ? saved : null) ??
          data.defaultModel ??
          "";
        setModel(preferred);
      } catch {
        if (!cancelled) {
          setToast("Could not reach the model service. Check the deployment configuration.");
        }
      }
    })();

    const checkHealth = async () => {
      try {
        const response = await fetch("/api/health", { cache: "no-store" });
        const data = await response.json();
        if (cancelled) return;
        const pymolDetail = typeof data.pymol?.detail === "string" ? data.pymol.detail : "";
        setHealth({
          llm: Boolean(data.llm?.ok),
          pymol: Boolean(data.pymol?.ok),
          llmLabel:
            typeof data.llm?.label === "string"
              ? data.llm.label
              : data.llm?.provider === "ollama-cloud"
                ? "Ollama Cloud"
                : "AI",
          llmDetail: typeof data.llm?.detail === "string" ? data.llm.detail : undefined,
          pymolVersion:
            data.pymol?.ok && /^\d/.test(pymolDetail) ? pymolDetail : undefined,
        });
      } catch {
        if (!cancelled) setHealth({ llm: false, pymol: false });
      }
    };
    void checkHealth();
    const timer = setInterval(checkHealth, 25000);

    return () => {
      cancelled = true;
      clearInterval(timer);
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (model) localStorage.setItem("bioagent.model", model);
  }, [model]);

  const applyTheme = useCallback((next: ThemeMode) => {
    setTheme(next);
    setViewports((previous) => ({
      A: { ...previous.A, bg: next === "graphite" ? "dark" : "white" },
      B: { ...previous.B, bg: next === "graphite" ? "dark" : "white" },
    }));
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme === "graphite" ? "graphite" : "");
    localStorage.setItem("biostructure.theme", theme);
  }, [theme]);

  const handleResidues = useCallback(
    (key: ViewportKey, chains: ChainResidues | undefined) => {
      setResidueChains((previous) => ({ ...previous, [key]: chains }));
    },
    [],
  );

  const handleCameraChange = useCallback(
    (key: ViewportKey, camera: { orientation: number[]; distance: number }) => {
      if (!syncCamera) return;
      const other: ViewportKey = key === "A" ? "B" : "A";
      viewportRefs.current[other]?.applyCamera(camera);
    },
    [syncCamera],
  );

  const handleSyncCamera = useCallback((checked: boolean) => {
    setSyncCamera(checked);
    if (checked) {
      const camera = viewportRefs.current.A?.getCamera();
      if (camera) viewportRefs.current.B?.applyCamera(camera);
    }
  }, []);

  const handleRep = useCallback((key: ViewportKey, rep: StructureRep) => {
    setViewports((previous) => ({
      ...previous,
      [key]: { ...previous[key], rep },
    }));
  }, []);

  const handleColor = useCallback((key: ViewportKey, color: StructureColor) => {
    setViewports((previous) => ({
      ...previous,
      [key]: { ...previous[key], color },
    }));
  }, []);

  const handleToggleBg = useCallback((key: ViewportKey) => {
    setViewports((previous) => ({
      ...previous,
      [key]: { ...previous[key], bg: previous[key].bg === "white" ? "dark" : "white" },
    }));
  }, []);

  const handleResetCamera = useCallback(
    (key: ViewportKey) => {
      const targets: ViewportKey[] = syncCamera ? ["A", "B"] : [key];
      for (const target of targets) viewportRefs.current[target]?.resetCamera();
    },
    [syncCamera],
  );

  const handleSelectResidue = useCallback(
    (residue: SelectedResidue) => {
      setSelectedResidue(residue);
      setActiveKey(residue.viewport);
      viewportRefs.current[residue.viewport]?.focusResidue(residue.chain, residue.resno);
      showToast(`Focused ${residueLabel(residue)}`);
    },
    [showToast],
  );

  const handleSession = useCallback(
    (session: QuickSession) => {
      setRailDrawerOpen(false);
      nextTargetRef.current = "A";
      setActiveSession(session.id);
      setBreadcrumb(session.breadcrumb);
      setSelectedResidue(null);
      setResidueChains({ A: undefined, B: undefined });
      mountSource("A", session.a);
      mountSource("B", session.b);
      setActiveKey("A");
      setLayout("split");
      showToast(`Loaded session: ${session.breadcrumb}`);
    },
    [mountSource, showToast],
  );

  const handleLoadPinned = useCallback(
    (target: ViewportKey, item: { source: string; label: string }) => {
      setRailDrawerOpen(false);
      mountSource(target, item);
      showToast(`Loaded ${sourceId(item.source)} into Viewport ${target}`);
    },
    [mountSource, showToast],
  );

  // ---- agent stream -------------------------------------------------------
  const patchMessage = useCallback((id: string, patch: Partial<ChatMessage>) => {
    setMessages((previous) =>
      previous.map((message) => (message.id === id ? { ...message, ...patch } : message)),
    );
  }, []);

  const pushStep = useCallback(
    (step: ToolTrace, assistantId: string) => {
      const next = [...stepsRef.current, step];
      stepsRef.current = next;
      patchMessage(assistantId, { trace: next });
    },
    [patchMessage],
  );

  const updateStep = useCallback(
    (id: string, patch: Partial<ToolTrace>, assistantId: string) => {
      const next = stepsRef.current.map((step) =>
        step.id === id ? { ...step, ...patch } : step,
      );
      stepsRef.current = next;
      patchMessage(assistantId, { trace: next });
    },
    [patchMessage],
  );

  const applyArtifact = useCallback(
    (artifact: Artifact, assistantId?: string) => {
      if (artifact.kind === "edit") {
        // A molecule edit always occupies both stages: Viewport A = original,
        // Viewport B = modified. The explanation card is attached to the
        // assistant message that triggered it.
        if (assistantId) {
          setMessages((previous) =>
            previous.map((message) =>
              message.id === assistantId
                ? {
                    ...message,
                    edits: [
                      ...(message.edits ?? []).filter((item) => item.id !== artifact.id),
                      artifact,
                    ],
                  }
                : message,
            ),
          );
        }
        mountSource(
          "A",
          {
            source: artifact.originalSource,
            label: artifact.originalLabel || sourceId(artifact.originalSource),
            stage: "original",
          },
          artifact.originalInfo,
        );
        mountSource(
          "B",
          {
            source: artifact.modifiedSource,
            label: artifact.modifiedLabel || artifact.label || sourceId(artifact.modifiedSource),
            stage: "modified",
          },
          artifact.info,
        );
        setLayout("split");
        setActiveKey("B");
        setSelectedResidue(null);
        nextTargetRef.current = "A";
        return;
      }

      if (artifact.kind === "structure") {
        const current = viewportsRef.current;
        let target: ViewportKey;
        if (current.A.source === artifact.source) target = "A";
        else if (current.B.source === artifact.source) target = "B";
        else {
          target = nextTargetRef.current;
          nextTargetRef.current = target === "A" ? "B" : "A";
        }
        mountSource(
          target,
          { source: artifact.source, label: artifact.label },
          artifact.info,
        );
        return;
      }

      if (artifact.kind === "render") {
        setRenders((previous) =>
          [artifact, ...previous.filter((item) => item.id !== artifact.id)].slice(0, 8),
        );
        const current = viewportsRef.current;
        const mounted = (["A", "B"] as const).some(
          (key) => current[key].source === artifact.source,
        );
        if (!mounted && !current.A.source) {
          mountSource("A", {
            source: artifact.source,
            label: artifact.structure.title ?? artifact.caption ?? artifact.source,
          });
        }
        setInspectorTab("renders");
        setInspectorCollapsed(false);
        return;
      }

      if (artifact.kind === "evidence") {
        setEvidence((previous) =>
          previous.some(
            (record) =>
              record.database === artifact.record.database &&
              record.id === artifact.record.id,
          )
            ? previous
            : [...previous, artifact.record],
        );
      }
    },
    [mountSource],
  );

  const send = useCallback(
    async (text: string) => {
      if (busy) return;

      const userMessage: ChatMessage = {
        id: nextId("u"),
        role: "user",
        content: text,
        createdAt: Date.now(),
      };
      const assistantMessage: ChatMessage = {
        id: nextId("a"),
        role: "assistant",
        content: "",
        trace: [],
        createdAt: Date.now(),
      };

      const history = [...messages, userMessage].map((message) => ({
        role: message.role,
        content: message.content,
      }));

      // The first message of an empty draft mints its conversation id. Both
      // updates batch together so the history effect sees the id and messages.
      if (!activeConversationId) setActiveConversationId(makeConversationId());
      setMessages((previous) => [...previous, userMessage, assistantMessage]);
      setBusy(true);
      stepsRef.current = [];
      setThinking("");

      const controller = new AbortController();
      abortRef.current = controller;

      let assistantText = "";
      let thinkingText = "";
      let turnCompleted = false;
      let turnHadError = false;

      const live = viewportsRef.current;
      const workspaceContext = {
        activeKey,
        viewports: {
          A: live.A.source
            ? { source: live.A.source, label: live.A.label, stage: live.A.stage }
            : undefined,
          B: live.B.source
            ? { source: live.B.source, label: live.B.label, stage: live.B.stage }
            : undefined,
        },
      };

      try {
        const response = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messages: history,
            model: model || undefined,
            context: workspaceContext,
          }),
          signal: controller.signal,
        });

        if (!response.ok || !response.body) {
          let message = `Agent endpoint failed (${response.status})`;
          try {
            const payload = (await response.json()) as { error?: string };
            if (payload?.error) message = payload.error;
          } catch {
            /* response was not JSON */
          }
          throw new Error(message);
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let finished = false;

        while (!finished) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let boundary = buffer.indexOf("\n\n");
          while (boundary >= 0) {
            const raw = buffer.slice(0, boundary).trim();
            buffer = buffer.slice(boundary + 2);
            boundary = buffer.indexOf("\n\n");
            if (!raw.startsWith("data:")) continue;

            let event: AgentEvent;
            try {
              event = JSON.parse(raw.slice(5).trim()) as AgentEvent;
            } catch {
              continue;
            }

            switch (event.type) {
              case "text": {
                assistantText += event.delta;
                patchMessage(assistantMessage.id, { content: assistantText });
                break;
              }
              case "thinking": {
                thinkingText += event.delta;
                setThinking(thinkingText);
                break;
              }
              case "tool_start": {
                pushStep(
                  {
                    id: event.id,
                    name: event.name,
                    title: event.title,
                    args: event.args,
                    status: "running",
                    startedAt: Date.now(),
                  },
                  assistantMessage.id,
                );
                break;
              }
              case "tool_end": {
                updateStep(
                  event.id,
                  {
                    status: event.ok ? "ok" : "error",
                    summary: event.summary,
                    durationMs: event.durationMs,
                  },
                  assistantMessage.id,
                );
                break;
              }
              case "artifact": {
                applyArtifact(event.artifact, assistantMessage.id);
                break;
              }
              case "clarify": {
                patchMessage(assistantMessage.id, { clarification: event.clarification });
                break;
              }
              case "error": {
                turnHadError = true;
                patchMessage(assistantMessage.id, { error: event.message });
                break;
              }
              case "status":
                break;
              case "done":
                turnCompleted = true;
                finished = true;
                break;
            }
            if (finished) break;
          }
          if (finished) {
            await reader.cancel().catch(() => {});
          }
        }
      } catch (error) {
        if ((error as Error).name === "AbortError") {
          patchMessage(assistantMessage.id, { content: assistantText || "_Stopped._" });
        } else {
          const message = error instanceof Error ? error.message : String(error);
          patchMessage(assistantMessage.id, {
            error: message.includes("fetch failed")
              ? "Could not reach the agent service. Check the model and PyMOL services."
              : message,
          });
        }
      } finally {
        setBusy(false);
        abortRef.current = null;
        if (turnCompleted && !turnHadError && assistantText.trim()) {
          notifyTurnComplete();
        }
      }
    },
    [
      activeConversationId,
      activeKey,
      applyArtifact,
      busy,
      messages,
      model,
      patchMessage,
      pushStep,
      updateStep,
    ],
  );

  const stop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const newChat = useCallback(() => {
    abortRef.current?.abort();
    setBusy(false);
    setActiveConversationId(null);
    setPanelKey((value) => value + 1);
    setMessages([]);
    stepsRef.current = [];
    setThinking("");
    setEvidence([]);
    setRenders([]);
    setResidueChains({ A: undefined, B: undefined });
    setSelectedResidue(null);
    setViewports((previous) => emptyViewports(previous));
    setActiveKey("A");
    setLayout("split");
    setBreadcrumb("New_Inquiry");
    setActiveSession("");
    nextTargetRef.current = "A";
    setInspectorTab("seq");
    setInspectorCollapsed(false);
    setRailDrawerOpen(false);
    showToast("New session started");
  }, [showToast]);

  const clearLocalHistory = useCallback(() => {
    clearAllConversations();
    newChat();
  }, [newChat]);

  const openConversation = useCallback(
    (id: string) => {
      setRailDrawerOpen(false);
      if (id === activeConversationId) return;
      const conversation = conversations.find((item) => item.id === id);
      if (!conversation) return;

      abortRef.current?.abort();
      setBusy(false);
      stepsRef.current = [];
      setThinking("");
      setActiveConversationId(conversation.id);
      setPanelKey((value) => value + 1);
      setMessages(conversation.messages);
      setEvidence(conversation.evidence);
      setRenders(conversation.renders);

      const restored: Record<ViewportKey, ViewportState> = {
        A: { ...conversation.viewports.A },
        B: { ...conversation.viewports.B },
      };
      setViewports(restored);
      setActiveKey(conversation.activeKey === "B" ? "B" : "A");
      setLayout(conversation.layout === "single" ? "single" : "split");
      setBreadcrumb(conversation.breadcrumb || "New_Inquiry");
      setActiveSession(conversation.activeSession || "");
      setResidueChains({ A: undefined, B: undefined });
      setSelectedResidue(null);
      nextTargetRef.current = !restored.A.source
        ? "A"
        : !restored.B.source
          ? "B"
          : "A";
      setInspectorTab("seq");
      setInspectorCollapsed(false);

      for (const key of ["A", "B"] as const) {
        const source = restored[key].source;
        if (source && !restored[key].info) void ensureInfo(source);
      }
      showToast("Conversation opened");
    },
    [activeConversationId, conversations, ensureInfo, showToast],
  );

  const deleteConversation = useCallback(
    (id: string) => {
      removeConversation(id);
      if (id === activeConversationId) newChat();
    },
    [activeConversationId, newChat],
  );

  const handleHistory = useCallback(() => {
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(min-width: 1280px)").matches
    ) {
      setRailCollapsed((value) => !value);
    } else {
      setRailDrawerOpen((value) => !value);
    }
  }, []);

  const manualRender = useCallback(
    async (key: ViewportKey, style: string, highlightLigands: boolean) => {
      const viewport = viewports[key];
      const source = viewport.source;
      if (!source || rendering) return;

      setRendering(true);
      setRenderingKey(key);
      try {
        const response = await fetch("/api/render", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            source,
            style,
            color: "spectrum",
            background: viewport.bg === "dark" ? "black" : "white",
            views: "front",
            highlight_ligands: highlightLigands,
            label: viewportTitle(viewport),
          }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? data.detail ?? "Render failed");

        const artifact: RenderArtifact = {
          kind: "render",
          id: nextId("manual"),
          source,
          caption: `Manual ${style} render · Viewport ${key}`,
          images: data.images,
          structure: data.structure,
          spec: data.spec,
        };
        setRenders((previous) => [artifact, ...previous].slice(0, 8));
        setInspectorTab("renders");
        setInspectorCollapsed(false);
        showToast(`PyMOL plate ready · Viewport ${key}`);
      } catch (error) {
        showToast(error instanceof Error ? error.message : "Render failed");
      } finally {
        setRendering(false);
        setRenderingKey(null);
      }
    },
    [rendering, showToast, viewports],
  );

  const pmlScript = useMemo(
    () => buildPmlScript(viewports, selectedResidue),
    [viewports, selectedResidue],
  );

  const handleCopyPml = useCallback(async () => {
    const ok = await copyText(pmlScript);
    showToast(ok ? "Copied PyMOL script to clipboard" : "Could not copy the PyMOL script");
  }, [pmlScript, showToast]);

  const handleExport = useCallback(
    async (kind: ExportKind) => {
      const key: ViewportKey = viewports[activeKey]?.source ? activeKey : "A";
      const viewport = viewports[key];

      if (kind === "pml") {
        setInspectorTab("pml");
        setInspectorCollapsed(false);
        const ok = await copyText(pmlScript);
        showToast(ok ? "Copied PyMOL script to clipboard" : "Could not copy the PyMOL script");
        return;
      }

      if (!viewport.source) {
        showToast(`No structure is mounted in Viewport ${key}.`);
        return;
      }

      const id = sourceId(viewport.source);
      try {
        if (kind === "pdb") {
          const response = await fetch(
            `/api/structure?source=${encodeURIComponent(viewport.source)}`,
            { cache: "no-store" },
          );
          if (!response.ok) throw new Error(`Coordinates unavailable (${response.status})`);
          downloadBlob(`${id}.pdb`, await response.blob());
          showToast(`Exported ${id}.pdb`);
          return;
        }

        if (kind === "fasta") {
          const info = viewport.info ?? (await ensureInfo(viewport.source));
          const chains = info?.chains.filter((chain) => chain.sequence) ?? [];
          if (chains.length === 0) throw new Error("No polymer sequence is available for this structure.");
          const fasta = chains
            .map(
              (chain) =>
                `>${id}|chain ${chain.id}|${chain.residues} residues\n${wrapSequence(chain.sequence)}`,
            )
            .join("\n");
          downloadBlob(`${id}.fasta`, new Blob([fasta], { type: "text/plain;charset=utf-8" }));
          showToast(`Exported ${id}.fasta`);
          return;
        }

        const blob = await viewportRefs.current[key]?.snapshot();
        if (!blob) throw new Error("Viewport snapshot is not ready yet.");
        downloadBlob(`${id}_viewport.png`, blob);
        showToast(`Exported ${id}_viewport.png`);
      } catch (error) {
        showToast(error instanceof Error ? error.message : "Export failed");
      }
    },
    [activeKey, ensureInfo, pmlScript, showToast, viewports],
  );

  const handleViewportActivate = useCallback((key: ViewportKey) => {
    setActiveKey(key);
  }, []);

  const handleInspectorTab = useCallback((next: InspectorTab) => {
    setInspectorTab(next);
    setInspectorCollapsed(false);
  }, []);

  const setViewportRefA = useCallback((handle: StructureViewportHandle | null) => {
    viewportRefs.current.A = handle;
  }, []);
  const setViewportRefB = useCallback((handle: StructureViewportHandle | null) => {
    viewportRefs.current.B = handle;
  }, []);

  const activeViewport = viewports[activeKey];
  const contextLabel = activeViewport.source ? sourceId(activeViewport.source) : "none";

  return (
    <div className="text-primary flex h-dvh w-screen select-none flex-col overflow-hidden">
      <WorkbenchTopBar
        breadcrumb={breadcrumb}
        layout={layout}
        onLayout={setLayout}
        syncCamera={syncCamera}
        onSyncCamera={handleSyncCamera}
        theme={theme}
        onTheme={applyTheme}
        models={models}
        model={model}
        onModel={setModel}
        health={health}
        onNewChat={newChat}
        onHistory={handleHistory}
        historyCount={conversations.length}
        onExport={handleExport}
        mobileView={mobileView}
        onMobileView={setMobileView}
      />

      {railDrawerOpen && (
        <div className="fixed inset-0 z-40 flex xl:hidden">
          <button
            type="button"
            aria-label="Close workspace sidebar"
            className="absolute inset-0 bg-black/35"
            onClick={() => setRailDrawerOpen(false)}
          />
          <div className="relative z-10 flex h-full shadow-xl">
            <ExplorerRail
              collapsed={false}
              onToggle={() => setRailDrawerOpen(false)}
              activeSession={activeSession}
              onSession={handleSession}
              onLoad={handleLoadPinned}
              viewportSources={{ A: viewports.A.source, B: viewports.B.source }}
              conversations={conversations}
              activeConversationId={activeConversationId}
              onSelectConversation={openConversation}
              onDeleteConversation={deleteConversation}
              onNewChat={newChat}
              onOpenSettings={openSettings}
            />
          </div>
        </div>
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="hidden shrink-0 xl:flex">
          <ExplorerRail
            collapsed={railCollapsed}
            onToggle={() => setRailCollapsed((value) => !value)}
            activeSession={activeSession}
            onSession={handleSession}
            onLoad={handleLoadPinned}
            viewportSources={{ A: viewports.A.source, B: viewports.B.source }}
            conversations={conversations}
            activeConversationId={activeConversationId}
            onSelectConversation={openConversation}
            onDeleteConversation={deleteConversation}
            onNewChat={newChat}
            onOpenSettings={openSettings}
          />
        </div>

        <div
          className={`${mobileView === "agent" ? "flex" : "hidden"} min-h-0 w-full shrink-0 lg:flex lg:w-[360px]`}
        >
          <AgentPanel
            key={panelKey}
            messages={messages}
            busy={busy}
            thinking={thinking}
            contextLabel={contextLabel}
            onSend={send}
            onStop={stop}
          />
        </div>

        <main
          className={`${mobileView === "stage" ? "flex" : "hidden"} min-h-0 min-w-0 flex-1 flex-col overflow-hidden lg:flex`}
        >
          <div
            id="molecularStage"
            className="grid min-h-0 flex-1 overflow-hidden"
            style={{
              backgroundColor: "var(--border)",
              gap: "1px",
              gridTemplateColumns: layout === "single" ? "minmax(0, 1fr)" : "repeat(2, minmax(0, 1fr))",
            }}
          >
            <StructureViewport
              ref={setViewportRefA}
              viewportKey="A"
              viewport={viewports.A}
              selected={selectedResidue?.viewport === "A" ? selectedResidue : null}
              active={activeKey === "A"}
              rendering={rendering && renderingKey === "A"}
              onActivate={() => handleViewportActivate("A")}
              onRep={(rep) => handleRep("A", rep)}
              onColor={(color) => handleColor("A", color)}
              onToggleBg={() => handleToggleBg("A")}
              onReset={() => handleResetCamera("A")}
              onRender={() =>
                void manualRender("A", QUICK_RENDER_STYLE[viewports.A.rep], true)
              }
              onResidues={handleResidues}
              onCameraChange={handleCameraChange}
            />

            <StructureViewport
              ref={setViewportRefB}
              viewportKey="B"
              viewport={viewports.B}
              selected={selectedResidue?.viewport === "B" ? selectedResidue : null}
              active={activeKey === "B"}
              hidden={layout === "single"}
              rendering={rendering && renderingKey === "B"}
              onActivate={() => handleViewportActivate("B")}
              onRep={(rep) => handleRep("B", rep)}
              onColor={(color) => handleColor("B", color)}
              onToggleBg={() => handleToggleBg("B")}
              onReset={() => handleResetCamera("B")}
              onRender={() =>
                void manualRender("B", QUICK_RENDER_STYLE[viewports.B.rep], true)
              }
              onResidues={handleResidues}
              onCameraChange={handleCameraChange}
            />
          </div>

          <BioInspector
            tab={inspectorTab}
            onTab={handleInspectorTab}
            collapsed={inspectorCollapsed}
            onToggleCollapsed={() => setInspectorCollapsed((value) => !value)}
            viewports={viewports}
            activeKey={activeKey}
            residueChains={residueChains}
            selected={selectedResidue}
            onSelectResidue={handleSelectResidue}
            evidence={evidence}
            renders={renders}
            rendering={rendering}
            onRender={(key, style, highlightLigands) =>
              void manualRender(key, style, highlightLigands)
            }
            pmlScript={pmlScript}
            onCopyPml={() => void handleCopyPml()}
          />
        </main>
      </div>

      <div
        id="toast"
        role="status"
        aria-live="polite"
        className={`surface-panel border-hairline font-mono-num text-primary fixed bottom-4 right-4 z-50 rounded-[4px] border px-3 py-1.5 text-[11px] shadow-sm transition-opacity duration-150 ${
          toast ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      >
        {toast ?? ""}
      </div>

      {settingsOpen && (
        <SettingsModal
          initialTab={settingsTab}
          onClose={() => setSettingsOpen(false)}
          onClearHistory={clearLocalHistory}
          historyCount={conversations.length}
        />
      )}
    </div>
  );
}
