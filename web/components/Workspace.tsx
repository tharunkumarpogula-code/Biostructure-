"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, X } from "lucide-react";
import type {
  AgentEvent,
  Artifact,
  ChatMessage,
  EvidenceRecord,
  ModelInfo,
  StructureInfo,
  ToolTrace,
} from "@/lib/types";
import ChatPanel from "./ChatPanel";
import Studio, { type StudioTab } from "./Studio";
import TopBar from "./TopBar";

type RenderArtifact = Extract<Artifact, { kind: "render" }>;

interface Health {
  llm: boolean;
  pymol: boolean;
  llmLabel?: string;
  pymolVersion?: string;
}

let seq = 0;
const nextId = (prefix: string) => `${prefix}-${Date.now()}-${seq++}`;

export default function Workspace() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [tab, setTab] = useState<StudioTab>("structure");
  const [source, setSource] = useState<string>();
  const [label, setLabel] = useState<string>();
  const [structure, setStructure] = useState<StructureInfo>();
  const [renders, setRenders] = useState<RenderArtifact[]>([]);
  const [evidence, setEvidence] = useState<EvidenceRecord[]>([]);
  const [steps, setSteps] = useState<ToolTrace[]>([]);
  const [thinking, setThinking] = useState("");
  const [rendering, setRendering] = useState(false);

  const [models, setModels] = useState<ModelInfo[]>([]);
  const [model, setModel] = useState("");
  const [health, setHealth] = useState<Health | null>(null);
  const [mobile, setMobile] = useState<"chat" | "studio">("chat");

  const abortRef = useRef<AbortController | null>(null);
  const stepsRef = useRef<ToolTrace[]>([]);
  const tabPinned = useRef(false);

  // ---- bootstrap: models + service health -------------------------------
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/models", { cache: "no-store" });
        const data = (await res.json()) as {
          models: ModelInfo[];
          defaultModel: string;
          error?: string;
        };
        if (cancelled) return;
        if (data.error) setToast(data.error);
        setModels(data.models ?? []);
        const saved = typeof window !== "undefined" ? localStorage.getItem("bioagent.model") : null;
        const preferred =
          (saved && data.models.some((m) => m.name === saved) ? saved : null) ??
          data.defaultModel ??
          "";
        setModel(preferred);
      } catch {
        if (!cancelled) setToast("Could not reach the model service. Check the deployment configuration.");
      }
    })();

    const checkHealth = async () => {
      try {
        const res = await fetch("/api/health", { cache: "no-store" });
        const data = await res.json();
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
                : "LLM",
          pymolVersion:
            data.pymol?.ok && /^\d/.test(pymolDetail) ? pymolDetail : undefined,
        });
      } catch {
        if (!cancelled) setHealth({ llm: false, pymol: false });
      }
    };
    checkHealth();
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

  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(null), 6000);
      return () => clearTimeout(timer);
    }
  }, [toast]);

  const handleTab = useCallback((next: StudioTab) => {
    tabPinned.current = true;
    setTab(next);
  }, []);

  const addEvidence = useCallback((record: EvidenceRecord) => {
    setEvidence((prev) => {
      if (prev.some((r) => r.database === record.database && r.id === record.id)) return prev;
      return [...prev, record];
    });
  }, []);

  const applyArtifact = useCallback(
    (artifact: Artifact) => {
      if (artifact.kind === "structure") {
        setSource(artifact.source);
        setLabel(artifact.label);
        if (artifact.info) setStructure(artifact.info);
        if (!tabPinned.current) setTab("structure");
      } else if (artifact.kind === "render") {
        setSource((prev) => prev ?? artifact.source);
        if (artifact.structure) setStructure(artifact.structure);
        setRenders((prev) => [artifact, ...prev].slice(0, 8));
        if (!tabPinned.current) setTab("renders");
      } else if (artifact.kind === "evidence") {
        addEvidence(artifact.record);
      }
    },
    [addEvidence],
  );

  const patchMessage = useCallback((id: string, patch: Partial<ChatMessage>) => {
    setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  }, []);

  const pushStep = useCallback(
    (step: ToolTrace, assistantId: string) => {
      const next = [...stepsRef.current, step];
      stepsRef.current = next;
      setSteps(next);
      patchMessage(assistantId, { trace: next });
    },
    [patchMessage],
  );

  const updateStep = useCallback(
    (id: string, patch: Partial<ToolTrace>, assistantId: string) => {
      const next = stepsRef.current.map((s) => (s.id === id ? { ...s, ...patch } : s));
      stepsRef.current = next;
      setSteps(next);
      patchMessage(assistantId, { trace: next });
    },
    [patchMessage],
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

      const history = [...messages, userMessage].map((m) => ({
        role: m.role,
        content: m.content,
      }));

      setMessages((prev) => [...prev, userMessage, assistantMessage]);
      setBusy(true);
      setSteps([]);
      stepsRef.current = [];
      setThinking("");
      tabPinned.current = false;

      const controller = new AbortController();
      abortRef.current = controller;

      let assistantText = "";
      let thinkingText = "";

      try {
        const response = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messages: history, model }),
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

        while (true) {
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
                applyArtifact(event.artifact);
                break;
              }
              case "clarify": {
                patchMessage(assistantMessage.id, { clarification: event.clarification });
                break;
              }
              case "error": {
                patchMessage(assistantMessage.id, { error: event.message });
                break;
              }
              case "status":
                break;
              case "done":
                finished = true;
                break;
            }
          }

          if (finished) {
            await reader.cancel().catch(() => {});
            break;
          }
        }
      } catch (error) {
        if ((error as Error).name === "AbortError") {
          patchMessage(assistantMessage.id, {
            content: assistantText || "_Stopped._",
          });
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
      }
    },
    [applyArtifact, busy, messages, model, patchMessage, pushStep, updateStep],
  );

  const stop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const newChat = useCallback(() => {
    abortRef.current?.abort();
    setMessages([]);
    setSteps([]);
    stepsRef.current = [];
    setThinking("");
    setSource(undefined);
    setLabel(undefined);
    setStructure(undefined);
    setRenders([]);
    setEvidence([]);
    setTab("structure");
    setMobile("chat");
    tabPinned.current = false;
  }, []);

  const manualRender = useCallback(
    async (style: string, highlightLigands: boolean) => {
      if (!source || rendering) return;
      setRendering(true);
      try {
        const response = await fetch("/api/render", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            source,
            style,
            color: "spectrum",
            background: "white",
            views: "front",
            highlight_ligands: highlightLigands,
            label: label ?? source,
          }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? data.detail ?? "Render failed");

        const artifact: RenderArtifact = {
          kind: "render",
          id: nextId("manual"),
          source,
          caption: `Manual ${style} render`,
          images: data.images,
          structure: data.structure,
          spec: data.spec,
        };
        setRenders((prev) => [artifact, ...prev].slice(0, 8));
        setTab("renders");
        tabPinned.current = true;
      } catch (error) {
        setToast(error instanceof Error ? error.message : "Render failed");
      } finally {
        setRendering(false);
      }
    },
    [label, rendering, source],
  );

  const selectedModelLabel = models.find((item) => item.name === model)?.label ?? model;

  return (
    <div className="flex h-dvh flex-col text-ink">
      <TopBar
        models={models}
        model={model}
        onModel={setModel}
        health={health}
        pymolVersion={health?.pymolVersion}
        onNewChat={newChat}
        mobile={mobile}
        onMobile={setMobile}
      />

      <div className="flex min-h-0 flex-1">
        <div
          className={`min-h-0 w-full shrink-0 flex-col border-r border-rule-strong bg-paper/70 lg:flex lg:w-[430px] xl:w-[470px] ${
            mobile === "chat" ? "flex" : "hidden"
          }`}
        >
          <ChatPanel
            messages={messages}
            busy={busy}
            model={selectedModelLabel}
            onSend={send}
            onStop={stop}
          />
        </div>

        <div
          className={`min-h-0 min-w-0 flex-1 lg:flex ${mobile === "studio" ? "flex" : "hidden"}`}
        >
          <Studio
            tab={tab}
            onTab={handleTab}
            source={source}
            label={label}
            structure={structure}
            renders={renders}
            evidence={evidence}
            steps={steps}
            thinking={thinking}
            busy={busy}
            rendering={rendering}
            onManualRender={manualRender}
          />
        </div>
      </div>

      {toast && (
        <div className="fixed bottom-4 right-4 z-50 flex max-w-sm animate-rise items-start gap-2.5 border border-rule-strong border-l-2 border-l-oxblood bg-card px-3 py-2.5 shadow-[4px_4px_0_0_rgba(27,26,23,0.12)]">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-oxblood" />
          <div className="min-w-0 flex-1">
            <p className="lab-label text-oxblood">Notice</p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-soft">{toast}</p>
          </div>
          <button
            onClick={() => setToast(null)}
            className="flex size-5 shrink-0 items-center justify-center text-ink-faint transition hover:text-ink"
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
