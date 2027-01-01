"use client";

import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Loader2, TriangleAlert, X } from "lucide-react";
import type { ChatMessage, Clarification, EditArtifact } from "@/lib/types";

const EXAMPLES = [
  {
    text: "Find the EGFR kinase domain bound to erlotinib, load the structure into the viewer and render a PyMOL image highlighting the ligand.",
    tag: "EGFR",
  },
  {
    text: "Compare human p53 experimental structure 1TUP with the AlphaFold model for P04637.",
    tag: "TP53",
  },
  {
    text: "Where are the domains in BRCA1? Highlight the RING domain.",
    tag: "BRCA1",
  },
  {
    text: "What does the SARS-CoV-2 main protease structure look like?",
    tag: "Mpro",
  },
  {
    text: "Build a 3D structure from a protein sequence.",
    tag: "Build",
  },
];

const DB_CHIPS = ["UniProt", "PDB", "AlphaFold", "InterPro", "NCBI"];

interface Props {
  messages: ChatMessage[];
  busy: boolean;
  thinking: string;
  contextLabel: string;
  onSend: (text: string) => void;
  onStop: () => void;
}

export default function AgentPanel({
  messages,
  busy,
  thinking,
  contextLabel,
  onSend,
  onStop,
}: Props) {
  const [input, setInput] = useState("");
  const streamRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const didMountRef = useRef(false);
  const prevCountRef = useRef(0);

  useEffect(() => {
    // Opening a saved conversation shows it from the first message. Only live
    // turns (a new message was added or the agent is working) follow the end.
    if (!didMountRef.current) {
      didMountRef.current = true;
      prevCountRef.current = messages.length;
      streamRef.current?.scrollTo({ top: 0, behavior: "auto" });
      return;
    }
    const grew = messages.length > prevCountRef.current;
    prevCountRef.current = messages.length;
    if (busy || grew) {
      endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [messages, busy]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [input]);

  const submit = () => {
    const text = input.trim();
    if (!text || busy) return;
    setInput("");
    onSend(text);
  };

  const draftInput = (text: string) => {
    setInput(text);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(0, 0);
      el.scrollTop = 0;
    });
  };

  let lastAssistantId: string | null = null;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === "assistant") {
      lastAssistantId = messages[i].id;
      break;
    }
  }

  return (
    <section className="surface-panel border-hairline flex min-h-0 w-full shrink-0 flex-col border-r lg:w-[360px] lg:min-w-[300px]">
      <div className="border-hairline shrink-0 space-y-1.5 border-b px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-primary text-[12px] font-semibold">Research Agent</span>
          <span
            className="font-mono-num text-muted max-w-[55%] truncate text-[10px]"
            title={contextLabel ? `Active context: ${contextLabel}` : "No active structure"}
          >
            Context: {contextLabel || "none"}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {DB_CHIPS.map((db) => (
            <span
              key={db}
              className="border-hairline surface-subtle font-mono-num text-secondary rounded-[3px] border px-1.5 py-[1px] text-[10px]"
            >
              {db}
            </span>
          ))}
        </div>
      </div>

      <div
        ref={streamRef}
        id="agentStream"
        className="min-h-0 flex-1 select-text space-y-3.5 overflow-y-auto p-3"
      >
        {messages.length === 0 ? (
          <div className="space-y-3">
            <div className="surface-subtle border-hairline rounded-[5px] border p-3">
              <div className="font-mono-num text-muted mb-1.5 text-[10px] uppercase tracking-wider">
                Structural biology workbench
              </div>
              <p className="text-primary text-[12.5px] leading-relaxed">
                Ask about a protein, gene, domain or drug target. The agent queries live public
                databases, mounts real coordinates in the viewports, and exposes plates with PyMOL.
              </p>
              <p className="text-secondary mt-2 text-[11.5px] leading-relaxed">
                Every database record and hosted-model result is catalogued below the stage.
              </p>
            </div>

            <div>
              <div className="font-mono-num text-muted mb-1.5 px-1 text-[10px] font-semibold uppercase tracking-wider">
                Try a query
              </div>
              <div className="space-y-1">
                {EXAMPLES.map((example) => (
                  <button
                    key={example.text}
                    type="button"
                    disabled={busy}
                    onClick={() => onSend(example.text)}
                    className="surface-panel border-hairline hover:bg-[var(--bg-hover)] flex w-full items-start justify-between gap-2 rounded-[4px] border px-2.5 py-2 text-left transition-colors"
                  >
                    <span className="text-primary text-[11.5px] leading-snug">{example.text}</span>
                    <span className="font-mono-num text-muted shrink-0 pt-0.5 text-[10px]">
                      {example.tag}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <>
            {messages.map((message) => (
              <Message
                key={message.id}
                message={message}
                busy={busy}
                thinking={message.id === lastAssistantId ? thinking : ""}
                onDraft={draftInput}
              />
            ))}
            <div ref={endRef} />
          </>
        )}
      </div>

      <div className="border-hairline surface-subtle shrink-0 border-t p-2.5">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
          className="space-y-1.5"
        >
          <div className="flex items-end gap-1.5">
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  submit();
                }
              }}
              rows={2}
              placeholder="Ask about a gene, PDB ID, domain, or type /pymol..."
              className="surface-panel border-hairline text-primary placeholder:text-[var(--ink-muted)] max-h-36 min-h-[46px] flex-1 resize-none rounded-[5px] border px-2.5 py-1.5 text-[12px] leading-snug focus:border-[var(--accent)] focus:outline-none"
            />
            {busy ? (
              <button
                type="button"
                onClick={onStop}
                className="flex shrink-0 items-center gap-1 rounded-[5px] px-3 py-2 text-[12px] font-medium text-white transition-colors"
                style={{ backgroundColor: "var(--hotspot-ink)" }}
              >
                <X className="h-3.5 w-3.5" />
                Stop
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                className="hover:bg-[var(--accent-hover)] shrink-0 rounded-[5px] px-3 py-2 text-[12px] font-medium text-white transition-colors disabled:hover:bg-[var(--accent)]"
                style={{ backgroundColor: "var(--accent)" }}
              >
                Send
              </button>
            )}
          </div>
          <div className="font-mono-num text-muted flex items-center justify-between px-0.5 text-[10px]">
            <span>Enter to send · /pdb /uniprot /pymol</span>
            <span aria-live="polite">{busy ? "Running..." : "Idle"}</span>
          </div>
        </form>
      </div>
    </section>
  );
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function Message({
  message,
  busy,
  thinking,
  onDraft,
}: {
  message: ChatMessage;
  busy: boolean;
  thinking: string;
  onDraft: (text: string) => void;
}) {
  if (message.role === "user") {
    return (
      <div className="surface-subtle border-hairline text-primary select-text rounded-[5px] border px-3 py-2 text-[12px] leading-relaxed">
        <div className="font-mono-num text-muted mb-1 text-[10px]">USER</div>
        <div className="whitespace-pre-wrap">{message.content}</div>
      </div>
    );
  }

  const trace = message.trace ?? [];
  const totalMs = trace.reduce((sum, step) => sum + (step.durationMs ?? 0), 0);
  const pending = busy && !message.content && !message.error && !message.clarification;

  return (
    <div className="space-y-2.5">
      {(trace.length > 0 || thinking) && (
        <details
          className="surface-subtle border-hairline rounded-[5px] border px-2.5 py-1.5"
          open
        >
          <summary className="font-mono-num text-secondary cursor-pointer select-none text-[11px]">
            Tool Execution Trace ({trace.length} {trace.length === 1 ? "query" : "queries"}
            {totalMs > 0 ? ` · ${formatDuration(totalMs)}` : ""})
          </summary>
          <div className="border-hairline font-mono-num text-secondary mt-1.5 space-y-0.5 border-t pt-1.5 text-[10.5px] leading-5">
            {trace.map((step) => (
              <div key={step.id} className="flex items-start gap-1.5">
                <span className="mt-[3px] w-3 shrink-0">
                  {step.status === "running" ? (
                    <Loader2 className="h-2.5 w-2.5 animate-spin" />
                  ) : step.status === "ok" ? (
                    <Check className="h-2.5 w-2.5" style={{ color: "var(--ok-dot)" }} />
                  ) : (
                    <TriangleAlert className="h-2.5 w-2.5" style={{ color: "var(--down-dot)" }} />
                  )}
                </span>
                <span className="min-w-0 flex-1 break-words">
                  {step.title}
                  {step.summary && (
                    <span className="text-muted"> — {step.summary}</span>
                  )}
                </span>
                {typeof step.durationMs === "number" && (
                  <span className="text-muted shrink-0 text-[9.5px]">
                    {formatDuration(step.durationMs)}
                  </span>
                )}
              </div>
            ))}
            {thinking && (
              <details className="border-hairline mt-1.5 border-t pt-1.5">
                <summary className="text-muted cursor-pointer select-none text-[10px]">
                  Reasoning scratchpad · {thinking.length.toLocaleString()} chars
                </summary>
                <pre className="text-secondary mt-1 max-h-36 overflow-y-auto whitespace-pre-wrap break-words font-[inherit] text-[10px] leading-4">
                  {thinking}
                </pre>
              </details>
            )}
          </div>
        </details>
      )}

      {message.content && (
        <div className="chat-md select-text">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{message.content}</ReactMarkdown>
        </div>
      )}

      {message.edits?.map((edit) => <EditExplanationCard key={edit.id} edit={edit} />)}

      {message.clarification && (
        <ClarificationCard
          clarification={message.clarification}
          disabled={busy}
          onDraft={onDraft}
        />
      )}

      {pending && (
        <div className="flex items-center gap-1 py-1">
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="h-1.5 w-1.5 animate-pulse rounded-full"
              style={{
                backgroundColor: "var(--accent)",
                animationDelay: `${i * 180}ms`,
              }}
            />
          ))}
        </div>
      )}

      {message.error && (
        <div className="flex items-start gap-2 rounded-[4px] border border-[var(--hotspot-border)] bg-[var(--hotspot-bg)] px-2.5 py-2 text-[11.5px] leading-relaxed text-[var(--hotspot-ink)]">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{message.error}</span>
        </div>
      )}
    </div>
  );
}

function EditExplanationCard({ edit }: { edit: EditArtifact }) {
  const explanation = edit.explanation;
  return (
    <div className="surface-subtle border-hairline select-text space-y-2 rounded-[5px] border p-2.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-mono-num text-muted text-[10px] font-semibold uppercase tracking-wider">
          Molecule edit
        </span>
        <span
          className="font-mono-num rounded-[3px] border px-1.5 py-[1px] text-[10px] font-semibold"
          style={{
            borderColor: "var(--accent-border)",
            backgroundColor: "var(--accent-soft)",
            color: "var(--accent)",
          }}
        >
          Stage 1 · Original → Stage 2 · Modified
        </span>
      </div>
      <div className="font-mono-num text-secondary text-[10px] leading-relaxed">
        Viewport A = Stage 1 original ({edit.originalLabel || edit.originalSource}) · Viewport B =
        Stage 2 modified ({edit.modifiedLabel || edit.modifiedSource})
      </div>

      <div>
        <div className="font-mono-num text-muted mb-0.5 text-[10px] font-semibold uppercase tracking-wider">
          Brief explanation
        </div>
        <p className="text-primary text-[12px] leading-relaxed">{explanation.brief}</p>
      </div>

      {explanation.actions.length > 0 && (
        <div className="space-y-1.5">
          <div className="font-mono-num text-muted text-[10px] font-semibold uppercase tracking-wider">
            Actions &amp; consequences
          </div>
          {explanation.actions.map((action, index) => (
            <div
              key={`${action.op}-${index}`}
              className="surface-panel border-hairline rounded-[4px] border px-2.5 py-1.5"
            >
              <div className="text-primary text-[11.5px] font-semibold">
                {action.label}
                {action.target && (
                  <span className="text-muted font-normal"> · {action.target}</span>
                )}
              </div>
              <div className="font-mono-num text-secondary mt-0.5 text-[10.5px]">
                {action.summary}
              </div>
              <p className="text-secondary mt-1 text-[11.5px] leading-relaxed">
                {action.consequence}
              </p>
              {action.caveat && (
                <p className="mt-1 flex items-start gap-1 text-[11px] leading-snug text-[var(--hotspot-ink)]">
                  <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0" />
                  <span>{action.caveat}</span>
                </p>
              )}
            </div>
          ))}
        </div>
      )}

      <details
        className="surface-panel border-hairline rounded-[4px] border px-2.5 py-1.5"
        open
      >
        <summary className="font-mono-num text-secondary cursor-pointer select-none text-[11px]">
          Detailed explanation
        </summary>
        <div className="text-secondary mt-1.5 whitespace-pre-wrap text-[11.5px] leading-relaxed">
          {explanation.detailed}
        </div>
      </details>

      {explanation.caveats.length > 0 && (
        <details className="surface-panel border-hairline rounded-[4px] border px-2.5 py-1.5">
          <summary className="font-mono-num text-secondary cursor-pointer select-none text-[11px]">
            Caveats &amp; assumptions ({explanation.caveats.length})
          </summary>
          <ul className="text-secondary mt-1.5 list-disc space-y-1 pl-4 text-[11px] leading-relaxed">
            {explanation.caveats.map((caveat, index) => (
              <li key={index}>{caveat}</li>
            ))}
          </ul>
        </details>
      )}

      {explanation.sources.length > 0 && (
        <div className="font-mono-num text-muted text-[10px] leading-relaxed">
          Grounded in: {explanation.sources.join(" · ")}
        </div>
      )}
    </div>
  );
}

function ClarificationCard({
  clarification,
  disabled,
  onDraft,
}: {
  clarification: Clarification;
  disabled: boolean;
  onDraft: (text: string) => void;
}) {
  return (
    <div className="surface-subtle border-hairline space-y-2 rounded-[5px] border p-2.5">
      <div className="text-muted text-[11px] font-semibold uppercase tracking-wider">
        Clarification / Next Step
      </div>
      <p className="text-secondary text-[12px]">{clarification.question}</p>
      {clarification.hint && (
        <p className="text-muted text-[11px] leading-relaxed">{clarification.hint}</p>
      )}
      <div className="space-y-1">
        {clarification.options.map((option, index) => (
          <button
            key={option.id}
            type="button"
            disabled={disabled}
            onClick={() => onDraft(option.draft)}
            className="surface-panel border-hairline hover:bg-[var(--bg-hover)] text-primary flex w-full items-start justify-between gap-2 rounded-[4px] border px-2.5 py-1.5 text-left text-[11.5px]"
          >
            <span className="min-w-0">
              <span className="block">
                {index + 1}. {option.label}
              </span>
              {option.description && (
                <span className="text-muted mt-0.5 block text-[10.5px] leading-snug">
                  {option.description}
                </span>
              )}
            </span>
            <span className="font-mono-num text-muted shrink-0 pt-0.5 text-[10px] uppercase">
              {option.id}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
