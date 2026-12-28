"use client";

import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowUp,
  ArrowUpRight,
  Atom,
  Boxes,
  Check,
  ChevronDown,
  Dna,
  ListChecks,
  Loader2,
  Square,
  TriangleAlert,
} from "lucide-react";
import type { ChatMessage, Clarification, ClarificationOption } from "@/lib/types";

const EXAMPLES = [
  "Show me the EGFR kinase domain bound to erlotinib",
  "What does the SARS-CoV-2 main protease structure look like?",
  "Compare human and E. coli dihydrofolate reductase",
  "Where are the domains in BRCA1? Highlight the RING domain",
  "Build a structure from a sequence",
];

const CLARIFY_ICONS: Record<ClarificationOption["id"], React.ElementType> = {
  protein: Atom,
  peptide: Boxes,
  dna: Dna,
  rna: Dna,
};

interface Props {
  messages: ChatMessage[];
  busy: boolean;
  model?: string;
  cloud?: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
}

export default function ChatPanel({
  messages,
  busy,
  model,
  cloud,
  onSend,
  onStop,
}: Props) {
  const [input, setInput] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, busy]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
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

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-4 py-10 text-center">
            <div className="seal size-14">
              <Atom className="size-6" strokeWidth={1.4} />
            </div>
            <p className="lab-label mt-5">Specimen intake · query desk</p>
            <h1 className="mt-2 max-w-[22rem] font-serif text-[23px] leading-[1.2] tracking-tight text-ink sm:text-[25px]">
              Ask about a protein.
              <br />
              <em className="text-ink-soft">See it in three dimensions.</em>
            </h1>
            <p className="mt-3 max-w-[22rem] text-[12.5px] leading-relaxed text-ink-faint">
              Ask about a protein, or paste a molecule name and sequence to build a 3D model. The
              workbench searches UniProt, RCSB PDB, AlphaFold DB, NCBI Gene and InterPro, mounts
              coordinates in the instrument, and exposes plates with PyMOL.
            </p>

            <div className="mt-7 w-full max-w-[22rem] border-t border-rule-strong sm:max-w-sm">
              {EXAMPLES.map((example, index) => (
                <button
                  key={example}
                  onClick={() => onSend(example)}
                  className="group flex w-full items-start gap-3 border-b border-rule py-2.5 text-left transition hover:bg-card"
                >
                  <span className="mt-0.5 font-mono text-[9.5px] text-brass">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <span className="flex-1 font-serif text-[12.5px] leading-snug text-ink-soft transition group-hover:text-ink">
                    {example}
                  </span>
                  <ArrowUpRight className="mt-0.5 size-3.5 shrink-0 text-rule-strong transition group-hover:text-ink-soft" />
                </button>
              ))}
            </div>

            <p className="lab-label mt-6">
              5 databases · 10 instruments · {cloud ? "cloud inference" : "local inference"}
            </p>
          </div>
        ) : (
          <>
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-rule bg-paper/95 px-4 py-2 backdrop-blur-sm">
              <span className="lab-label">Query log · session 01</span>
              <span className="font-mono text-[9.5px] uppercase tracking-[0.12em] text-ink-faint">
                {messages.length} entr{messages.length === 1 ? "y" : "ies"}
              </span>
            </div>
            <div className="space-y-6 px-4 py-5">
              {messages.map((message) => (
                <Message
                  key={message.id}
                  message={message}
                  busy={busy}
                  onDraft={draftInput}
                />
              ))}
              <div ref={endRef} />
            </div>
          </>
        )}
      </div>

      <div className="shrink-0 border-t-2 border-ink bg-paper px-2 pb-2.5 pt-2 sm:px-3 sm:pb-3 sm:pt-2.5">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="lab-label shrink-0">Specimen query</span>
          <span className="max-w-[55%] truncate font-mono text-[9px] uppercase tracking-[0.12em] text-ink-faint">
            model · {model || "auto"}
          </span>
        </div>
        <div className="border border-rule-strong bg-card transition focus-within:border-ink focus-within:shadow-[0_0_0_1px_rgba(27,26,23,0.15)]">
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            rows={1}
            placeholder="Ask about a protein, gene, drug target…"
            className="max-h-40 w-full resize-none bg-transparent px-3 pt-2.5 font-serif text-[14px] leading-relaxed text-ink outline-none placeholder:text-ink-faint/70"
          />
          <div className="flex items-center justify-between gap-2 border-t border-rule px-2 py-1.5">
            <span className="lab-label hidden whitespace-nowrap text-[8px] tracking-[0.1em] sm:inline">
              Enter to send · Shift+Enter = new line
            </span>
            {busy ? (
              <button
                onClick={onStop}
                className="flex shrink-0 items-center gap-1.5 whitespace-nowrap border border-rule-strong bg-paper-2 px-2.5 py-1.5 font-mono text-[9.5px] uppercase tracking-[0.12em] text-ink-soft transition hover:border-ink hover:text-ink"
              >
                <Square className="size-2.5 fill-current" /> Halt
              </button>
            ) : (
              <button
                onClick={submit}
                disabled={!input.trim()}
                className="flex shrink-0 items-center gap-1.5 whitespace-nowrap border border-ink bg-ink px-2.5 py-1.5 font-mono text-[9.5px] uppercase tracking-[0.12em] text-paper transition hover:bg-ink-soft disabled:border-rule-strong disabled:bg-paper-2 disabled:text-ink-faint"
              >
                Run query <ArrowUp className="size-3" />
              </button>
            )}
          </div>
        </div>
        <p className="lab-label mt-1.5 text-[8px] leading-snug sm:text-[8.5px]">
          Verify generated output against source records.
        </p>
      </div>
    </div>
  );
}

function Message({
  message,
  busy,
  onDraft,
}: {
  message: ChatMessage;
  busy: boolean;
  onDraft: (text: string) => void;
}) {
  const [openTrace, setOpenTrace] = useState(true);
  const isUser = message.role === "user";
  const pending = busy && message.role === "assistant" && !message.content && !message.error;
  const time = new Date(message.createdAt).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });

  if (isUser) {
    return (
      <div className="animate-rise border-l-2 border-brass pl-3">
        <div className="mb-1 flex items-center justify-between gap-2">
          <span className="lab-label-strong lab-label text-brass">Query</span>
          <span className="font-mono text-[9px] tracking-[0.1em] text-ink-faint">{time}</span>
        </div>
        <p className="font-serif text-[14px] leading-relaxed text-ink">{message.content}</p>
      </div>
    );
  }

  const totalSeconds = (
    (message.trace ?? []).reduce((sum, step) => sum + (step.durationMs ?? 0), 0) / 1000
  ).toFixed(1);

  return (
    <div className="animate-rise">
      <div className="mb-2 flex items-center justify-between gap-2 border-b border-rule pb-1.5">
        <span className="lab-label">Response</span>
        {pending ? (
          <span className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.12em] text-lab-green">
            <Loader2 className="size-2.5 animate-spin" /> working
          </span>
        ) : (
          <span className="font-mono text-[9px] tracking-[0.1em] text-ink-faint">{time}</span>
        )}
      </div>

      {message.trace && message.trace.length > 0 && (
        <div className="mb-3 border border-rule bg-card">
          <button
            onClick={() => setOpenTrace((v) => !v)}
            className="flex w-full items-center gap-2 border-b border-rule px-2.5 py-1.5 text-left transition hover:bg-paper-2/60"
          >
            <ListChecks className="size-3.5 text-brass" />
            <span className="lab-label-strong lab-label">Procedure log</span>
            <span className="ml-auto font-mono text-[9px] uppercase tracking-[0.08em] text-ink-faint">
              {message.trace.length} step{message.trace.length === 1 ? "" : "s"} · {totalSeconds}s
            </span>
            <ChevronDown
              className={`size-3 text-ink-faint transition ${openTrace ? "" : "-rotate-90"}`}
            />
          </button>
          {openTrace && (
            <ul className="divide-y divide-rule/80">
              {message.trace.map((step, index) => (
                <li key={step.id} className="flex items-start gap-2 px-2.5 py-1.5">
                  <span className="mt-0.5 w-4 shrink-0 font-mono text-[9px] text-ink-faint">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  {step.status === "running" ? (
                    <Loader2 className="mt-0.5 size-3 shrink-0 animate-spin text-lab-green" />
                  ) : step.status === "ok" ? (
                    <Check className="mt-0.5 size-3 shrink-0 text-lab-green" />
                  ) : (
                    <TriangleAlert className="mt-0.5 size-3 shrink-0 text-oxblood" />
                  )}
                  <div className="min-w-0 flex-1">
                    <span className="text-[11.5px] leading-snug text-ink-soft">{step.title}</span>
                    {step.summary && (
                      <span className="text-[10.5px] text-ink-faint"> — {step.summary}</span>
                    )}
                  </div>
                  {typeof step.durationMs === "number" && (
                    <span className="mt-0.5 shrink-0 font-mono text-[9px] text-ink-faint">
                      {step.durationMs < 1000
                        ? `${step.durationMs}ms`
                        : `${(step.durationMs / 1000).toFixed(1)}s`}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {message.content && (
        <div className="chat-md">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{message.content}</ReactMarkdown>
        </div>
      )}

      {message.clarification && (
        <ClarificationCard
          clarification={message.clarification}
          onDraft={onDraft}
          disabled={busy}
        />
      )}

      {pending && (
        <div className="flex items-center gap-1 py-1">
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="thinking-dot size-1.5 rounded-full bg-lab-green"
              style={{ animationDelay: `${i * 0.18}s` }}
            />
          ))}
        </div>
      )}

      {message.error && (
        <div className="mt-1 flex items-start gap-2 border-l-2 border-oxblood bg-oxblood/5 px-2.5 py-2">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-oxblood" />
          <span className="text-[11.5px] leading-relaxed text-oxblood">{message.error}</span>
        </div>
      )}
    </div>
  );
}

function ClarificationCard({
  clarification,
  onDraft,
  disabled,
}: {
  clarification: Clarification;
  onDraft: (text: string) => void;
  disabled: boolean;
}) {
  return (
    <div className="mt-3 overflow-hidden border border-ink/25 bg-card shadow-[3px_3px_0_0_rgba(27,26,23,0.08)]">
      <div className="border-b border-rule bg-paper-2/70 px-3 py-2.5">
        <p className="lab-label text-brass">Build desk · choose a molecule</p>
        <p className="mt-1 font-serif text-[15px] font-semibold leading-snug text-ink">
          {clarification.question}
        </p>
        {clarification.hint && (
          <p className="mt-1.5 text-[11.5px] leading-relaxed text-ink-faint">
            {clarification.hint}
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 gap-2 p-2.5 sm:grid-cols-2">
        {clarification.options.map((option) => {
          const Icon = CLARIFY_ICONS[option.id];
          return (
            <button
              key={option.id}
              type="button"
              disabled={disabled}
              onClick={() => onDraft(option.draft)}
              className="group flex flex-col border border-rule bg-paper/60 p-2.5 text-left transition hover:border-ink hover:bg-paper hover:shadow-[2px_2px_0_0_rgba(27,26,23,0.08)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="flex items-center gap-2">
                <span className="flex size-7 shrink-0 items-center justify-center border border-rule-strong bg-card text-brass transition group-hover:border-ink group-hover:text-ink">
                  <Icon className="size-3.5" strokeWidth={1.5} />
                </span>
                <span className="font-serif text-[13.5px] font-semibold tracking-tight text-ink">
                  {option.label}
                </span>
                <ArrowUpRight className="ml-auto size-3 shrink-0 text-rule-strong transition group-hover:text-ink" />
              </span>
              <span className="mt-2 text-[11px] leading-relaxed text-ink-faint">
                {option.description}
              </span>
              <span className="mt-2 font-mono text-[8px] uppercase tracking-[0.14em] text-brass">
                Use this template
              </span>
            </button>
          );
        })}
      </div>

      <div className="border-t border-rule bg-paper-2/40 px-3 py-1.5 font-mono text-[8.5px] uppercase tracking-[0.1em] text-ink-faint">
        Fill in the molecule name and sequence · then press Enter
      </div>
    </div>
  );
}
