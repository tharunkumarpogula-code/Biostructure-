#!/usr/bin/env node
/**
 * Credential-safe smoke test for the BioStructure AI gateway.
 *
 * Usage:
 *   node scripts/test-ai-gateway.mjs --base=http://127.0.0.1:3000
 *   node scripts/test-ai-gateway.mjs --base=http://127.0.0.1:3000 --chat
 *
 * The script only calls the running app's /api endpoints. It never prints API
 * keys. Provider quota/auth failures are reported honestly; use --chat to also
 * test a live default-model answer (this may consume provider quota).
 */

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  console.log("Usage: node scripts/test-ai-gateway.mjs [--base=http://127.0.0.1:3000] [--chat] [--model=<gateway::model>]");
  process.exit(0);
}

const baseArg = args.find((arg) => arg.startsWith("--base="));
const modelArg = args.find((arg) => arg.startsWith("--model="));
const base = (baseArg ? baseArg.slice("--base=".length) : process.env.BIO_BASE_URL || "http://127.0.0.1:3000").replace(/\/+$/, "");
const runChat = args.includes("--chat");
const requestedModel = modelArg ? modelArg.slice("--model=".length) : "";

const results = [];
function record(status, name, detail) {
  results.push({ status, name, detail });
  console.log(`[${status}] ${name}: ${detail}`);
}

async function getJson(path, timeoutMs = 45000) {
  const response = await fetch(`${base}${path}`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  return { response, text, body };
}

async function checkHealth() {
  try {
    const { response, body, text } = await getJson("/api/health");
    if (!response.ok || !body) {
      record("FAIL", "GET /api/health", `HTTP ${response.status}: ${text.slice(0, 180)}`);
      return null;
    }
    const llm = body.llm;
    if (!llm || typeof llm !== "object" || llm.provider !== "gateway" || !Array.isArray(llm.providers)) {
      record("FAIL", "Gateway health shape", "Expected llm.provider='gateway' with a providers[] list.");
      return null;
    }
    record("PASS", "GET /api/health", `HTTP ${response.status}; ready=${Boolean(body.ready)}; PyMOL=${body.pymol?.ok ? "ready" : "unavailable"}`);
    if (typeof llm.detail === "string") {
      record(llm.ok ? "PASS" : "FAIL", "Gateway LLM status", `${llm.ok ? "ready" : "offline"} — ${llm.detail}`);
    }
    for (const provider of llm.providers) {
      if (!provider.configured) {
        record("INFO", `Provider ${provider.id}`, `not configured (${provider.keyEnv} / ${provider.modelEnv})`);
      } else {
        const authNote = provider.authValidated === false ? " (read-only probe did not validate key)" : "";
        record(provider.ok ? "PASS" : "FAIL", `Provider ${provider.id}`, `${provider.ok ? "ready" : "unavailable"} — ${provider.model}: ${provider.detail}${authNote}`);
      }
    }
    if (!llm.ok) {
      record("FAIL", "At least one AI provider healthy", "No configured provider passed its availability check.");
    }
    if (!body.pymol?.ok) {
      record("INFO", "PyMOL status", "Renderer is offline or unreachable; AI gateway checks can still pass.");
    }
    return body;
  } catch (error) {
    record("FAIL", "GET /api/health", error instanceof Error ? error.message : String(error));
    return null;
  }
}

async function checkModels() {
  try {
    const { response, body, text } = await getJson("/api/models");
    if (!response.ok || !body) {
      record("FAIL", "GET /api/models", `HTTP ${response.status}: ${text.slice(0, 180)}`);
      return null;
    }
    if (body.error) {
      record("FAIL", "Model list", body.error);
      return body;
    }
    if (!Array.isArray(body.models) || body.models.length === 0) {
      record("FAIL", "Model list", "No models returned.");
      return body;
    }
    record("PASS", "Model list", `${body.models.length} configured model(s), default=${body.defaultModel}, provider=${body.provider}`);
    for (const model of body.models) {
      record(
        model.supportsTools ? "PASS" : "WARN",
        `Model ${model.label ?? model.name}`,
        `${model.name} · provider=${model.provider ?? "?"} · supportsTools=${Boolean(model.supportsTools)}`,
      );
    }
    if (!body.models.some((model) => model.name === body.defaultModel)) {
      record("FAIL", "Default model", "defaultModel is not present in models[].");
    } else {
      record("PASS", "Default model", body.defaultModel);
    }
    if (Array.isArray(body.warnings) && body.warnings.length > 0) {
      record("WARN", "Model list warnings", body.warnings.join("; "));
    }
    return body;
  } catch (error) {
    record("FAIL", "GET /api/models", error instanceof Error ? error.message : String(error));
    return null;
  }
}

async function checkUsage(label = "GET /api/usage") {
  try {
    const { response, body, text } = await getJson("/api/usage", 15000);
    if (!response.ok || !body) {
      record("FAIL", label, `HTTP ${response.status}: ${text.slice(0, 180)}`);
      return null;
    }
    const providers = body.config?.providers;
    if (!body.totals || !body.providers || !Array.isArray(providers) || !body.config?.rateLimit || !body.config?.databaseCache) {
      record("FAIL", "Usage shape", "Missing totals/providers/config fields.");
      return body;
    }
    record(
      "PASS",
      label,
      `attempts=${body.totals.attempts}, successes=${body.totals.successes}, failures=${body.totals.failures}, fallbacks=${body.totals.fallbacks}/${body.totals.fallbackAttempts}, tokens=${body.totals.totalTokens}, cache=${body.cache.hits}/${body.cache.misses} (entries ${body.cache.entries})`,
    );
    record(
      "INFO",
      "Runtime controls",
      `rateLimit=${body.config.rateLimit.perMinute}/min (${body.config.rateLimit.scope}); dbCacheTtl=${body.config.databaseCache.ttlSeconds}s max=${body.config.databaseCache.maxEntries}; providerOrder=${(body.config.providerOrder ?? []).join(",")}`,
    );
    return body;
  } catch (error) {
    record("FAIL", label, error instanceof Error ? error.message : String(error));
    return null;
  }
}

async function checkChat() {
  const payload = {
    messages: [{ role: "user", content: "Reply with exactly GATEWAY_OK and nothing else." }],
    ...(requestedModel ? { model: requestedModel } : {}),
  };
  try {
    const response = await fetch(`${base}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(180000),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      let detail = text.slice(0, 200);
      try {
        const parsed = JSON.parse(text);
        if (typeof parsed.error === "string") detail = parsed.error;
      } catch {
        /* not JSON */
      }
      const status = response.status === 429 ? "FAIL" : /402|quota|credit|usage|plan|balance|billing/i.test(detail) ? "BLOCKED" : "FAIL";
      record(status, "POST /api/chat", `HTTP ${response.status}: ${detail}`);
      return;
    }
    const text = await response.text();
    let answer = "";
    const errors = [];
    for (const block of text.split("\n\n")) {
      const raw = block.trim();
      if (!raw.startsWith("data:")) continue;
      try {
        const event = JSON.parse(raw.slice(5).trim());
        if (event.type === "text" && typeof event.delta === "string") answer += event.delta;
        if (event.type === "error") errors.push(String(event.message ?? "unknown error"));
      } catch {
        /* ignore malformed SSE frame from app? mark fail below if nothing parsed */
      }
    }
    if (errors.length > 0) {
      const joined = errors.join(" | ");
      const blocked = /402|quota|credit|usage|plan|balance|billing|no ai providers|not configured/i.test(joined);
      record(blocked ? "BLOCKED" : "FAIL", "POST /api/chat", `error event: ${joined}`);
      return;
    }
    if (answer.trim().length === 0) {
      record("FAIL", "POST /api/chat", "Stream returned no answer text and no error.");
      return;
    }
    if (answer.includes("GATEWAY_OK")) {
      record("PASS", "POST /api/chat", `answer received (${answer.trim().slice(0, 80)})`);
    } else {
      record("WARN", "POST /api/chat", `answer received without exact marker: ${answer.trim().slice(0, 120)}`);
    }
  } catch (error) {
    record("FAIL", "POST /api/chat", error instanceof Error ? error.message : String(error));
  }
}

const health = await checkHealth();
await checkModels();
await checkUsage();
if (runChat) {
  await checkChat();
  await checkUsage("GET /api/usage (after chat)");
}

const failures = results.filter((item) => item.status === "FAIL").length;
const blocked = results.filter((item) => item.status === "BLOCKED").length;
console.log(`\nSummary: ${results.filter((i) => i.status === "PASS").length} pass, ${failures} fail, ${blocked} blocked, ${results.filter((i) => i.status === "WARN").length} warn.`);
if (!health) process.exit(1);
process.exit(failures > 0 ? 1 : 0);
