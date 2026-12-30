# AI Provider and Cost Analysis

**Status date:** 2026-12-31. Provider terms, free tiers, model catalogs and pricing change
frequently; re-check the linked official pages before relying on any quota. This project uses only
free developer tiers, existing account access or explicitly configured server-side keys. It does
**not** purchase credits, upgrade plans, provision GPU servers or deploy paid infrastructure
automatically.

## Provider comparison

| Provider | Gateway id | Endpoint / API shape | Credential env | Cost/free-tier finding | Current integration status |
| --- | --- | --- | --- | --- | --- |
| Ollama Cloud | `ollama-cloud` | Native `https://ollama.com/api` NDJSON (`/chat`, `/usage`, `/show`) | `OLLAMA_API_KEY`, `OLLAMA_MODEL` | Existing default. `/usage` validates the key without inference tokens, but `/api/chat` requires usage credits/plan. Live inference checks in this session still returned **HTTP 402** (`Add usage credits or subscribe...`). | Fully wired and preserved; default and first in provider order. |
| NVIDIA NIM / API Catalog | `nvidia` | OpenAI-compatible `https://integrate.api.nvidia.com/v1` Chat Completions | `NVIDIA_API_KEY`, `NVIDIA_MODEL` | Official docs describe a free developer API trial tier with no credit card; trial is intended for evaluation/prototyping and subject to **NVIDIA API Trial Service Terms**. Treat production/commercial use and model-specific licences as requiring separate review. No paid plan enabled. | Adapter, caching-independent health probe, streaming SSE/tool calling and fallback wired. Live inference unverified without a key. |
| NVIDIA hosted BioNeMo NIMs | tool path | REST base `https://health.api.nvidia.com/v1`, e.g. `/biology/ipd/proteinmpnn/predict` | same `NVIDIA_API_KEY` | Uses NVIDIA API key/trial terms. The Public model pages were reachable during research, but actual account access, quotas, latency and trial suitability could not be tested without a key. | Optional `proteinmpnn_design` tool gated by `NVIDIA_API_KEY` + `NVIDIA_BIOLOGY_TOOLS`; not enabled without a key. Other models investigated, not wired (see biological doc). |
| Hugging Face Inference Providers / Router | `huggingface` | OpenAI-compatible `https://router.huggingface.co/v1` | `HF_TOKEN` (alias `HUGGINGFACE_API_KEY`), `HF_MODEL` | Official 2026 docs reviewed state **Free accounts receive no monthly Inference Providers credits**; PRO receives **$2/month**; Team/Enterprise receive $2/seat; paid credits are required for usage beyond included amounts. Router docs note requests route through OpenRouter with unchanged base URL. | Adapter and health checks wired but **optional and disabled by default**; only enable with an account that has appropriate credits. Live inference unverified without a token. |
| Google Gemini | `google` | Official OpenAI-compatible `https://generativelanguage.googleapis.com/v1beta/openai`; native model-list probe `https://generativelanguage.googleapis.com/v1beta` | `GEMINI_API_KEY` (alias `GOOGLE_API_KEY`), `GEMINI_MODEL` | Google docs show a free tier with limited model access (e.g. Gemini Helium/Hydrogen in the reviewed pricing page) and per-project RPM/TPM/RPD rate limits; availability/pricing changes frequently. Free-tier data **may be used to improve Google products**. No paid billing enabled. | Adapter, native model-list health check, streaming/tool calling wired. Live inference unverified without a key. |
| Legacy OpenAI-compatible | `openai` | `LLM_BASE_URL` + `/chat/completions` | `LLM_API_KEY`, `LLM_MODEL`, `LLM_BASE_URL` | Depends entirely on the operator's configured gateway (e.g. OpenRouter). Kept for backward compatibility; not needed for the new providers. | Wired through the generic adapter; appears only when `LLM_*` is configured or explicitly listed. |

## Live verification log (session 2026-12-31)

These are the checks actually performed; no NVIDIA, Hugging Face or Google credentials were present
in the local env.

### Verified live or from official documentation

- **NVIDIA model catalog:** `GET https://integrate.api.nvidia.com/v1/models` returned HTTP 200 with
  33 models. Examples present in the live response included
  `nvidia/nemotron-3.5-lightning-30b-a3b`, `nvidia/nemotron-3.5-bolt-e4b`,
  `nvidia/nemotron-3.5-decision-8b`, `nvidia/nemotron-3.5-super-vl-120b-a12b`,
  `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`, `nvidia/nemotron-3-ultra-550b-a55b`,
  `nvidia/llama-3.1-nemotron-safety-guard-8b-v3` and embedding variants. The example model in
  `.env.example` is an operator choice, not a hardcoded application default.
- **NVIDIA auth-probe limitation:** the public `/v1/models` and `/v1/models/{id}` endpoints returned
  HTTP 200 with no key and with a deliberately bogus key; `/v1/health/ready` returned 404. Therefore
  NVIDIA health reports model availability with `authValidated: false` and validates the key on the
  first inference call; it does not falsely claim to have validated the key.
- **NVIDIA docs:** official API references confirm the OpenAI-compatible base URL, bearer auth and
  hosted BioNeMo paths (`/biology/ipd/proteinmpnn/predict`, `/biology/mit/boltz2/predict`,
  `/biology/openfold/openfold3/predict`, `/biology/ipd/rfdiffusion/predict`, `/biology/nvidia/esmfold`).
  `POST` to the ProteinMPNN path without auth/body was not used as a meaningful test; live NIM calls
  remain blocked by missing key.
- **Hugging Face model catalog:** `GET https://router.huggingface.co/v1/models` returned HTTP 200
  with 109 models in the live response. Official docs reviewed for the router and Inference
  Providers pricing confirm the credit model described above.
- **Hugging Face auth-probe behavior:** `GET https://huggingface.co/api/whoami-v2` returned HTTP 401
  without a valid token and with a bogus token, so it is used as the token-validity probe.
- **Gemini docs/catalog behavior:** official docs confirm the OpenAI-compatible endpoint and free-tier
  models/rate-limit model. `GET https://generativelanguage.googleapis.com/v1beta/models` returned 403
  without a key and 400 for a bogus key, so the native list endpoint with `x-goog-api-key` is used
  as the model/key availability probe.
- **BioNeMo NIM docs:** official API reference pages were fetched for ProteinMPNN, Boltz-2, OpenFold3,
  ESMFold and RFdiffusion. ProteinMPNN's input/output schema (PDB input, optional chains, CA-only /
  soluble flags, `num_seq_per_target`, `sampling_temp`, `mfasta` response) was inspected and used
  for the optional tool. The other models were investigated but not wired.
- **Third-party Evo 2 / hosted bio services:** third-party hosted services encountered during
  research (e.g. Corollary Labs credits) were **not** treated as approved integrations because
  official status, terms and licensing were not verified. No reliance is placed on them.

### Blocked or unverified live checks

- **Ollama Cloud generation:** key is accepted by `/api/usage` and model metadata by `/api/show`, so
  `/api/health` reports the provider healthy; live `/api/chat` still returns HTTP 402 without
  credits/plan. No plan or credits were purchased.
- **NVIDIA inference and BioNeMo NIM calls:** no `NVIDIA_API_KEY` in local env. Cannot confirm
  actual model tool-calling quality, trial quota, latency, or whether the signed-in account has
  BioNeMo model access.
- **Hugging Face inference:** no `HF_TOKEN`; cannot confirm credit balance, router model tool
  support or provider selection behavior for a chosen model.
- **Google Gemini inference:** no `GEMINI_API_KEY`; cannot confirm project free-tier model access,
  exact current RPM/TPM/RPD numbers or tool-call quality.
- **Render production deployment** of the new gateway has not been performed or verified. Only the
  local production build and local test servers were exercised.
- **PyMOL in the latest local gateway smoke run:** the renderer service was offline during the last
  live check (`pymol.ok=false`, `ready=false`); this is unrelated to AI gateway checks and the PyMOL
  service was not modified.

## Cost-control mechanisms implemented

1. **No paid infrastructure or automatic upgrades.** No Render plan change, GPU server, paid API
   credit purchase, or automatic deployment was made. All new keys are `sync: false` / empty-by-
   default env entries.
2. **Server-side allow-list.** Only env-configured provider + model pairs are exposed by
   `/api/models`; client-requested composite model IDs are validated against configured pairs, and
   unknown bare ids fall back to the server default instead of forwarding arbitrary model ids.
3. **Fallback without retry storms.** Provider retries are bounded (`AI_MAX_RETRIES=2`, max 4) and
   limited to transient errors. Quota/402, auth, missing-model and malformed responses are not
   retried. Fallback happens only before the first meaningful output chunk.
4. **Request timeouts.** Per-provider timeouts (`*_REQUEST_TIMEOUT_MS`, default 120 s) abort hung
   requests; BioNeMo has a longer configurable timeout (default 180 s). Health probes are 10 s with
   no retries.
5. **Chat rate limit.** `AI_RATE_LIMIT_PER_MINUTE` (default 20, `0` disables) limits `/api/chat` per
   client IP and returns HTTP 429 + `Retry-After`. This is in-memory per server instance, suitable
   for a small demo; it is not a distributed billing/quota control and does not cover manual
   `/api/render` requests.
6. **Scientific database cache.** `BIO_CACHE_TTL_SECONDS` (default 3600, `0` disables) and
   `BIO_CACHE_MAX_ENTRIES` (default 200) bound an in-memory LRU-style cache for official database
   lookups, reducing duplicate outbound calls. NCBI calls are serialized with a 400 ms minimum gap.
7. **Usage/request observability.** `/api/usage` exposes per-provider attempts/successes/failures/
   fallbacks, token sums when providers report them, error kinds, latency and cache counters. It
   returns no prompts, keys or client identifiers. Recent events cap at 25 and reset on restart.
8. **Optional providers disabled by default.** Hugging Face is not configured in any shipped default
   and its docs explicitly note lack of free monthly inference credits; enabling it requires
   deliberate env setup and credit awareness. NVIDIA BioNeMo tools are only registered when the
   NVIDIA key is present and the flag is not disabled.
9. **Actor isolation in deployment.** Models and keys remain server-side; the browser never receives
   provider keys or direct provider URLs. All outbound requests use official endpoints or official
   configurable base URLs.

## Residual cost and operational risks

- **Free tiers can change without notice.** NVIDIA trial terms, Google free-tier quotas/data-use
  terms and Hugging Face credit rules are external; monitor provider consoles and this document.
- **Health != credits.** All providers' read-only checks can pass while inference is denied due to
  credits, quota, model access or trial restrictions. Only a chat request proves generation access.
- **In-memory controls reset on restart / do not span instances.** A scaled deployment would need
  shared rate-limit/usage storage and proper authentication/proxy trust. The current app has no
  built-in user auth and should not be exposed as an unauthenticated public API with paid keys.
- **Public `/api/usage`.** It exposes provider/model names and counters (not keys). If that is a
  concern, place it behind the same access control you add for the whole app.
- **Provider-side token/credit accounting.** Token estimates are only recorded when providers send
  usage fields; some streaming responses omit them, so `/api/usage` is an observability aid, not a
  billing statement.
- **BioNeMo predictions can be long-running or input-size limited.** The optional ProteinMPNN tool
  guards against oversized PDB files and has a timeout, but NVIDIA quotas/latency remain account-
  dependent.

## Recommended operating posture

- Keep **Ollama Cloud** as default because it is the already-configured provider; use NVIDIA as the
  first optional fallback for free developer prototyping after adding `NVIDIA_API_KEY` and a
  verified tool-capable model.
- Add **Google Gemini** only for low-volume free-tier experimentation after confirming the project's
  model access and data-use expectations.
- Enable **Hugging Face** only when a PRO/paid-credit arrangement is intentional; do not assume free
  monthly inference where docs say none.
- Keep **NVIDIA BioNeMo ProteinMPNN** optional and clearly label predictions; do not enable other
  BioNeMo models until a key, licence/terms review and live validation are available.
- Before any broad public deployment, add authentication/access control, review `/api/usage` and
  `/api/health` exposure, and set conservative `AI_RATE_LIMIT_PER_MINUTE` and timeouts.

## Official references reviewed

- Ollama Cloud keys/plans/API: <https://ollama.com/settings/keys>, <https://ollama.com/plans>,
  Ollama Cloud API docs (`https://ollama.com/api`, `/usage`, `/show`, `/chat`).
- NVIDIA API catalog models: <https://integrate.api.nvidia.com/v1/models>;
  NVIDIA build portal: <https://build.nvidia.com>; NVIDIA API Trial Service terms linked from
  provider documentation.
- NVIDIA BioNeMo API references:
  - ProteinMPNN: <https://build.nvidia.com/ipd/proteinmpnn/apireference>
  - Boltz-2: <https://build.nvidia.com/mit/boltz2/apireference>
  - OpenFold3: <https://build.nvidia.com/openfold/openfold3/apireference>
  - ESMFold: <https://build.nvidia.com/meta/esmfold/apireference>
  - RFdiffusion: <https://build.nvidia.com/ipd/rfdiffusion/apireference>
- Hugging Face Inference Providers: <https://huggingface.co/docs/inference-providers/en/index>
  and pricing docs (Free/PRO/Team/Enterprise credit terms); router models:
  <https://router.huggingface.co/v1/models>.
- Google Gemini API: <https://ai.google.dev/gemini-api/docs/openai>,
  <https://ai.google.dev/gemini-api/docs/pricing>, and Gemini rate-limit docs.
