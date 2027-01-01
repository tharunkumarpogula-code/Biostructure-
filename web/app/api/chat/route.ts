import { checkRateLimit, clientKeyFromRequest } from "@/lib/ai/rate-limit";
import { runAgent } from "@/lib/agent";
import { DEFAULT_MODEL } from "@/lib/llm";
import type { ToolContext, ViewportContext } from "@/lib/tools/shared";
import type { AgentEvent } from "@/lib/types";

export const maxDuration = 300;

interface ChatBody {
  model?: string;
  messages?: { role: "user" | "assistant"; content: string }[];
  context?: unknown;
}

const SOURCE_RE = /^[a-zA-Z]+:[A-Za-z0-9_-]{1,80}$/;

function sanitizeViewport(raw: unknown): ViewportContext | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const record = raw as Record<string, unknown>;
  const source = typeof record.source === "string" ? record.source.trim() : "";
  if (!source || !SOURCE_RE.test(source)) return undefined;
  const label =
    typeof record.label === "string" ? record.label.trim().slice(0, 160) : undefined;
  const stage =
    record.stage === "original" || record.stage === "modified" ? record.stage : undefined;
  return { source, ...(label ? { label } : {}), ...(stage ? { stage } : {}) };
}

function sanitizeContext(raw: unknown): ToolContext | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const record = raw as Record<string, unknown>;
  const viewportsRaw =
    record.viewports && typeof record.viewports === "object"
      ? (record.viewports as Record<string, unknown>)
      : {};
  const A = sanitizeViewport(viewportsRaw.A);
  const B = sanitizeViewport(viewportsRaw.B);
  if (!A && !B) return undefined;
  const activeKey = record.activeKey === "B" ? "B" : "A";
  const activeSource =
    (activeKey === "B" ? B?.source : A?.source) ?? A?.source ?? B?.source;
  return { viewports: { A, B }, activeKey, activeSource };
}

export async function POST(request: Request) {
  const rate = checkRateLimit(clientKeyFromRequest(request));
  if (!rate.allowed) {
    return Response.json(
      {
        error: `Rate limit reached (${rate.limit} requests per minute). Try again in ${rate.retryAfterSeconds}s.`,
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(rate.retryAfterSeconds),
          "X-RateLimit-Limit": String(rate.limit),
          "X-RateLimit-Remaining": "0",
          "X-RateLimit-Reset": String(Math.ceil(rate.resetAt / 1000)),
        },
      },
    );
  }

  let body: ChatBody;
  try {
    body = (await request.json()) as ChatBody;
  } catch {
    return new Response("Invalid JSON body", { status: 400 });
  }

  const history = (body.messages ?? []).filter(
    (m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string",
  );
  if (history.length === 0) {
    return new Response("No messages provided", { status: 400 });
  }

  const model = body.model?.trim() || DEFAULT_MODEL;
  const context = sanitizeContext(body.context);
  const controller = new AbortController();
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(ctrl) {
      const send = (event: AgentEvent) => {
        try {
          ctrl.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          /* client disconnected */
        }
      };
      // PyMOL renders can take a while on the free tier. Comment frames keep
      // Render's proxy from treating the SSE connection as idle.
      const heartbeat = setInterval(() => {
        try {
          ctrl.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          clearInterval(heartbeat);
        }
      }, 15000);

      try {
        await runAgent({
          model,
          history,
          context,
          signal: controller.signal,
          emit: send,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        send({ type: "error", message });
        send({ type: "done" });
      } finally {
        clearInterval(heartbeat);
        try {
          ctrl.close();
        } catch {
          /* already closed */
        }
      }
    },
    cancel() {
      controller.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
