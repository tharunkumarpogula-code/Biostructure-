"use client";

import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowUp,
  Atom,
  Boxes,
  Check,
  ChevronDown,
  Loader2,
  Square,
  TriangleAlert,
} from "lucide-react";
import type { ChatMessage } from "@/lib/types";

const EXAMPLES = [
  "Show me the EGFR kinase domain bound to erlotinib",
  "What does the SARS-CoV-2 main protease structure look like?",
  "Compare human and E. coli dihydrofolate reductase",
  "Where are the domains in BRCA1? Highlight the RING domain",
];

interface Props {
  messages: ChatMessage[];
  busy: boolean;
  model?: string;
  onSend: (text: string) => void;
  onStop: () => void;
  onExample?: (text: string) => void;
}

export default function ChatPanel({ messages, busy, onSend, onStop }: Props) {
  const [input, setInput] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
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

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-6 text-center">
            <div className="relative mb-5 flex size-16 items-center justify-center rounded-2xl border border-cyan-400/20 bg-gradient-to-br from-cyan-400/15 to-violet-400/10">
              <Atom className="size-8 text-cyan-300" />
              <span className="absolute inset-0 animate-ping rounded-2xl border border-cyan-400/15" />
            </div>
            <h1 className="text-lg font-semibold tracking-tight text-slate-100">
              Ask about a protein. See it in 3D.
            </h1>
            <p className="mt-1.5 max-w-sm text-[13px] leading-relaxed text-slate-500">
              The agent searches UniProt, RCSB PDB, AlphaFold DB, NCBI Gene and InterPro, then loads
              coordinates into the viewer and ray-traces images with PyMOL.
            </p>
            <div className="mt-6 grid w-full max-w-sm gap-1.5">
              {EXAMPLES.map((example) => (
                <button
                  key={example}
                  onClick={() => onSend(example)}
                  className="group flex items-center gap-2 rounded-xl border border-white/8 bg-white/[0.025] px-3 py-2 text-left text-[12.5px] text-slate-400 transition hover:border-cyan-400/30 hover:bg-cyan-400/[0.06] hover:text-slate-200"
                >
                  <Boxes className="size-3.5 shrink-0 text-slate-600 transition group-hover:text-cyan-300" />
                  <span className="line-clamp-1">{example}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-5 px-4 py-5">
            {messages.map((message) => (
              <Message key={message.id} message={message} busy={busy} />
            ))}
            <div ref={endRef} />
          </div>
        )}
      </div>

      <div className="shrink-0 border-t border-white/8 bg-[#060a11]/80 p-3 backdrop-blur">
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] transition focus-within:border-cyan-400/40 focus-within:bg-white/[0.045]">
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
            className="max-h-40 w-full resize-none bg-transparent px-3.5 pt-3 text-[13.5px] leading-relaxed text-slate-100 outline-none placeholder:text-slate-600"
          />
          <div className="flex items-center justify-between gap-2 px-2.5 pb-2 pt-1">
            <span className="text-[10.5px] text-slate-600">
              Enter to send · Shift+Enter for a new line
            </span>
            {busy ? (
              <button
                onClick={onStop}
                className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 transition hover:bg-white/10"
              >
                <Square className="size-3 fill-current" /> Stop
              </button>
            ) : (
              <button
                onClick={submit}
                disabled={!input.trim()}
                className="flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-400 to-emerald-400 px-2.5 py-1.5 text-[11px] font-semibold text-[#04121a] transition disabled:opacity-30"
              >
                <ArrowUp className="size-3.5" /> Send
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Message({ message, busy }: { message: ChatMessage; busy: boolean }) {
  const [openTrace, setOpenTrace] = useState(true);
  const isUser = message.role === "user";
  const pending = busy && message.role === "assistant" && !message.content && !message.error;

  if (isUser) {
    return (
      <div className="flex justify-end animate-rise">
        <div className="max-w-[85%] rounded-2xl rounded-tr-sm border border-cyan-400/20 bg-cyan-400/10 px-3.5 py-2.5 text-[13.5px] leading-relaxed text-cyan-50">
          {message.content}
        </div>
      </div>
    );
  }

  return (
    <div className="flex gap-2.5 animate-rise">
      <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg border border-cyan-400/25 bg-gradient-to-br from-cyan-400/20 to-violet-400/15">
        <Atom className="size-4 text-cyan-300" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="mb-1 flex items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">
            BioStructure
          </span>
          {pending && (
            <span className="flex items-center gap-1 text-[10.5px] text-cyan-300/80">
              <Loader2 className="size-2.5 animate-spin" /> working
            </span>
          )}
        </div>

        {message.trace && message.trace.length > 0 && (
          <div className="mb-2">
            <button
              onClick={() => setOpenTrace((v) => !v)}
              className="flex items-center gap-1.5 text-[10.5px] text-slate-500 transition hover:text-slate-300"
            >
              <ChevronDown
                className={`size-3 transition ${openTrace ? "" : "-rotate-90"}`}
              />
              {message.trace.length} tool call{message.trace.length > 1 ? "s" : ""}
              <span className="text-slate-700">·</span>
              <span className="font-mono">
                {(message.trace.reduce((sum, s) => sum + (s.durationMs ?? 0), 0) / 1000).toFixed(1)}s
              </span>
            </button>
            {openTrace && (
              <ul className="mt-1.5 space-y-1 border-l border-white/8 pl-2.5">
                {message.trace.map((step) => (
                  <li key={step.id} className="flex items-start gap-1.5 text-[11px]">
                    {step.status === "running" ? (
                      <Loader2 className="mt-0.5 size-3 shrink-0 animate-spin text-cyan-400" />
                    ) : step.status === "ok" ? (
                      <Check className="mt-0.5 size-3 shrink-0 text-emerald-400" />
                    ) : (
                      <TriangleAlert className="mt-0.5 size-3 shrink-0 text-rose-400" />
                    )}
                    <div className="min-w-0">
                      <span className="text-slate-400">{step.title}</span>
                      {step.summary && (
                        <span className="text-slate-600"> — {step.summary}</span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {message.content && (
          <div className="chat-md text-[13.5px] text-slate-300">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{message.content}</ReactMarkdown>
          </div>
        )}

        {pending && (
          <div className="flex items-center gap-1 py-1">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className="thinking-dot size-1.5 rounded-full bg-cyan-300"
                style={{ animationDelay: `${i * 0.18}s` }}
              />
            ))}
          </div>
        )}

        {message.error && (
          <div className="mt-1 flex items-start gap-2 rounded-lg border border-rose-400/25 bg-rose-950/40 px-2.5 py-2 text-[11.5px] text-rose-200">
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
            <span className="leading-relaxed">{message.error}</span>
          </div>
        )}
      </div>
    </div>
  );
}
