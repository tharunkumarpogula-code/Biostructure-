# Cloud AI Architecture

BioStructure now runs on a **provider-independent AI gateway** while preserving the existing
Next.js UI, the server-side streaming agent, all 10 original scientific/structure tools, the PyMOL
renderer and the SSE contract. Ollama Cloud remains the default provider; NVIDIA NIM, Hugging Face
Inference Providers and Google Gemini are optional server-configured providers. A legacy
OpenAI-compatible configuration (`LLM_*`) is still supported.

## High-level flow

```
Browser (Next.js 16 App Router / React 19)
  │  GET /api/models, /api/health, /api/usage
  │  POST /api/chat  (existing SSE event stream)
  ▼
Next.js route handlers
  ├─ per-client-IP rate limiter  (AI_RATE_LIMIT_PER_MINUTE)
  ├─ /api/chat → sanitize history → runAgent()
  │                 ├─ system prompt + scientific integrity rules
  │                 ├─ tool schemas from lib/tools (10 base + optional ProteinMPNN)
  │                 └─ lib/llm.ts facade → lib/ai/gateway.ts
  │                                           │
  │                     ┌─────────────────────┼─────────────────────────┐
  │                     ▼                     ▼                         ▼
  │             Ollama Cloud native     NVIDIA NIM (OpenAI SSE)   Hugging Face (SSE)
  │             lib/ollama-cloud.ts     Google Gemini (OpenAI SSE) Legacy LLM_* (SSE)
  │                     │                     │                         │
  │                     └─────────── timeouts, bounded retries, error classification
  │                                 fallback only before first output chunk
  ├─ tools → official APIs (UniProt, RCSB, AlphaFold DB, NCBI Gene, InterPro)
  │           ├─ TTL + size-bounded in-memory JSON cache (scientific hosts only)
  │           ├─ serialized NCBI E-utilities throttle
  │           └─ optional NVIDIA BioNeMo ProteinMPNN NIM (gated by NVIDIA_API_KEY)
  ├─ PyMOL service (FastAPI + pymol-open-source) — unchanged
  └─ in-memory usage/request metrics → /api/usage (never logs prompts or keys)
```

## Key modules

| Module | Responsibility |
| --- | --- |
| `web/lib/config.ts` | Server-only provider configuration, ordering, timeouts, retries, rate limit, cache and BioNeMo flags. No key is ever sent to the browser. |
| `web/lib/ai/gateway.ts` | Provider routing, composite model IDs, allow-list validation, fallback before first output, aggregated health, usage recording. |
| `web/lib/ai/providers.ts` | Provider definitions for Ollama Cloud, NVIDIA NIM, Hugging Face, Google Gemini and legacy OpenAI-compatible; read-only availability probes; configured-model catalogs. |
| `web/lib/ai/openai-compatible.ts` | Generic Chat Completions SSE adapter for the OpenAI-compatible providers; message/tool-id translation, tool-call assembly, retries, timeouts, malformed/empty stream detection and error classification. |
| `web/lib/ollama-cloud.ts` | Preserved native Ollama Cloud client (`/chat`, `/usage`, `/show`) with its existing NDJSON parsing, retry and error handling. |
| `web/lib/ai/usage.ts` | In-memory, credential-free per-provider counters, token totals, recent sanitized events and cache counters. |
| `web/lib/ai/rate-limit.ts` | In-memory fixed-window rate limit keyed by client IP (`x-forwarded-for` / `x-real-ip` / `anonymous`). |
| `web/lib/ai/errors.ts`, `http.ts`, `probe.ts` | Error kinds, abort/timeout helpers, secret redaction and read-only provider probes. |
| `web/lib/llm.ts` | Backward-compatible facade exporting `DEFAULT_MODEL`, `LLM_PROVIDER`, `streamChat`, `listModels`, `checkLlm`, `supportsThinking`, `normalizeToolCalls`. |
| `web/lib/tools/shared.ts` | Cached `fetchJson`, uncached `fetchText`, NCBI politeness throttle. |
| `web/app/api/health/route.ts` | Existing `{llm, pymol, ready}` contract; `llm` now includes the gateway `providers[]` details while keeping `ok`, `label`, `model`, `detail`. |
| `web/app/api/models/route.ts` | Returns namespaced `provider::model` selections, display labels, tool capability metadata, default model and non-fatal warnings. |
| `web/app/api/usage/route.ts` | Read-only usage/counters/config summary for operators. |
| `web/app/api/chat/route.ts` | Existing SSE contract; adds rate limiting and safe 429 JSON responses. |

## Provider selection and model IDs

- Configured providers are tried in `AI_PROVIDER_ORDER` (default
  `ollama-cloud,nvidia,huggingface,google`). If `AI_PROVIDER_ORDER` is unset, a legacy
  `LLM_PROVIDER` preference is placed first, followed by the default order. The legacy provider
  `openai` is appended when `LLM_*` is configured.
- A provider is **configured** only when its key and model are non-empty and its base URL is valid.
  Unconfigured providers are ignored for chat, listed as not configured in `/api/health`, and do not
  block startup.
- Model selections shown to the UI use `<provider>::<model>` (for example
  `ollama-cloud::gpt-oss:120b` or `nvidia::nvidia/nemotron-3.5-lightning-30b-a3b`).
- `/api/chat` never forwards an arbitrary client-supplied model ID. The gateway accepts the selected
  configured model, a bare configured model name, or an empty/stale bare value (falls back to the
  server default). An explicit composite selection that is unknown or not configured returns a
  safe configuration error.
- Exactly one env-configured model per provider is selectable, matching the earlier Ollama Cloud
  model-picker design and avoiding unbounded provider/cost fan-out from the browser.

## Streaming, tool calling and fallback

1. `/api/chat` validates the request and applies the rate limit. The existing agent loop calls
   `streamChat({ model, messages, tools, signal })`.
2. The gateway builds candidates: the selected configured provider first, then every other
   configured provider in order.
3. Each provider adapter streams `LlmChunk` values. The native Ollama adapter uses NDJSON
   (`message.content`, `message.thinking`, `message.tool_calls`); the generic adapter uses OpenAI
   Chat Completions SSE (`choices[0].delta.content`, reasoning fields, accumulated
   `delta.tool_calls`, `usage`, `[DONE]`/`finish_reason`).
4. **Fallback is pre-first-output only.** The gateway buffers done-only chunks until it sees
   meaningful content, thinking or tool calls. If a provider fails (config/auth/model/usage/rate
   limit/timeout/network/server/bad response/empty response) before emitting any meaningful output,
   the gateway records the failure and tries the next configured provider. Once output has been
   yielded, a failure is surfaced instead of retrying, preventing duplicated or mixed answers.
5. When all candidates fail, the SSE stream emits the existing `error` event followed by `done`.
   With a single configured provider the original safe provider error is preserved.
6. The agent consumes tool outputs as source of truth, deduplicates identical tool calls, and keeps
   the existing SSE events (`text`, `thinking`, `tool_start`, `tool_end`, `artifact`, `clarify`,
   `error`, `status`, `done`).

### OpenAI-compatible adaptation details

- Assistant tool calls receive deterministic IDs (`call_<messageIndex>_<toolIndex>`) because the
  native Ollama protocol does not require them; tool result messages are matched in order via
  `tool_call_id`.
- Tool names/arguments are merged safely across chunk fragments; final tool calls are emitted once.
- `reasoning_content` and `reasoning` deltas are mapped to `thinking`.
- `usage` (`prompt_tokens`, `completion_tokens`, `total_tokens`) is normalized when present.
- Malformed JSON data lines, an `error` field, an empty stream, or a stream ending without
  `[DONE]`/`finish_reason` are classified rather than silently skipped.
- Retries are bounded by `AI_MAX_RETRIES` (default 2, max 4) and apply only to transient network
  errors, HTTP 408/425/429-without-quota and 5xx; `Retry-After` is honoured up to 15 s. Auth,
  quota/402, missing-model, malformed and request-validation errors are not retried.
- Request bodies use `temperature: 0.15`, `top_p: 0.9`, `max_tokens: 1536`, `stream: true`,
  tool schemas and `tool_choice: "auto"` when tools are supplied. `reasoning_effort: "low"` is added
  only for `gpt-oss` model IDs (matching the previous adapter).

## Availability checks

`/api/health` runs read-only probes in parallel and reports per-provider `configured`, `ok`,
`model`, `detail`, `latencyMs`, `keyEnv`, `modelEnv` and `authValidated` where meaningful. Overall
`llm.ok` is true when at least one configured provider passes. Existing UI fields (`llm`,
`pymol`, `ready`, label/model) remain compatible.

| Provider | Probe | What it actually proves |
| --- | --- | --- |
| Ollama Cloud | Authenticated `GET /api/usage`, then `POST /api/show` for the configured model | Key accepted and model advertises tool capability. Does **not** prove credits exist; `/api/chat` can still return 402. |
| NVIDIA NIM | `GET {NVIDIA_BASE_URL}/models` with bearer header, verify configured model ID is listed | Catalog reachability and model availability. NVIDIA's `/v1/models` is public, so the key is not validated by this probe; `authValidated: false` and the key is checked on the first inference call. |
| Hugging Face | `GET https://huggingface.co/api/whoami-v2` with bearer token, then router `/models` containing configured model | Token validity and model listed by the router. Does not prove inference credits/plan availability. |
| Google Gemini | `GET {GEMINI_NATIVE_BASE_URL}/models?pageSize=1000` with `x-goog-api-key`, verify model name | Key validity and model availability in the project's catalog. Does not prove free-tier RPM/TPM/RPD allowance. |
| Legacy OpenAI-compatible | OpenRouter `/auth/key`, otherwise `/models` | OpenRouter key authorization, or endpoint/model-list reachability for other compatible gateways. |

Probes have a 10 s timeout and no retries. Raw provider error details are redacted of keys before
being returned to the UI/API.

## Biological data and cache layer

- `fetchJson` caches successful JSON responses **only** for trusted scientific hosts
  (`*.uniprot.org`, `*.rcsb.org`, `*.ebi.ac.uk`, `*.ncbi.nlm.nih.gov`), for GET requests and RCSB
  POST search/GraphQL requests. PyMOL/internal/hosted-model calls are never cached by this layer.
- Cache entries are TTL-bounded (`BIO_CACHE_TTL_SECONDS`, default 3600, 0 disables) and
  size-bounded (`BIO_CACHE_MAX_ENTRIES`, default 200) with LRU-style refresh on hits and expired
  entry sweeping. Values are cloned to avoid caller mutation.
- NCBI E-utilities requests are serialized with at least `NCBI_MIN_INTERVAL_MS` between calls
  (default 400 ms, <= 2.5 req/s), and include `tool=BioStructure`. Missing records/errors remain
  explicit tool errors; the agent prompt forbids inventing records.
- Cache hit/miss/entry counters are exposed through `/api/usage`.
- The optional `proteinmpnn_design` tool is registered only when `NVIDIA_API_KEY` is present and
  `NVIDIA_BIOLOGY_TOOLS` is not false. It is not part of the base 10-tool contract when NVIDIA is
  not configured.

## Usage, rate limits and observability

- Every provider attempt records provider, model, success/failure, error kind, latency, fallback
  flag and token usage if reported. Failures also record a redacted message. Totals include
  `attempts`, `successes`, `failures`, `fallbacks` (successful answers produced as a fallback),
  `fallbackAttempts` and token sums. Recent events are capped at 25 and contain no prompts or keys.
- `/api/usage` returns the snapshot plus non-secret configuration summary. All counters live in
  server process memory and reset on restart; multiple instances do not share counters.
- `/api/chat` enforces `AI_RATE_LIMIT_PER_MINUTE` (default 20, 0 disables) per client IP and returns
  HTTP 429 JSON with `Retry-After` and `X-RateLimit-*` headers. This is a best-effort in-process
  control, not a distributed quota service; `x-forwarded-for` is trusted as provided by the hosting
  proxy.
- Provider failures are logged to server stderr as structured fields (`provider`, `op`, `model`,
  `status`, `kind`, bounded redacted detail) without Authorization headers, API keys or message
  content.

## Security boundaries and known limits

- API keys exist only in server environment variables. No `NEXT_PUBLIC_*` key exists; the generic
  adapter only uses server-side `fetch`.
- Error messages and health probes redact the configured key, bearer tokens and query-string key
  patterns before returning or logging details.
- `/api/usage` exposes configured model names, provider IDs and counters to anyone who can reach
  the app. The app still has **no built-in user authentication**; add an access proxy/login before
  making it broadly public.
- The health lamp reflects read-only probe success; it cannot guarantee provider credits or
  free-tier quota. Chat remains the final source of truth for account inference availability.
- NVIDIA API Trial Service terms, Hugging Face credit rules and Gemini free-tier data/rate-limit
  terms are external and can change. See `AI_PROVIDER_AND_COST_ANALYSIS.md` and
  `BIOLOGICAL_MODEL_INTEGRATION.md` for the current interpretation and live verification status.
