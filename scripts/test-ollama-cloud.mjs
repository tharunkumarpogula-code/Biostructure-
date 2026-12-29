#!/usr/bin/env node
/**
 * Ollama Cloud smoke test. It never prints OLLAMA_API_KEY.
 *
 * Usage:
 *   node --env-file=web/.env.local scripts/test-ollama-cloud.mjs
 *   APP_URL=http://127.0.0.1:3000 node --env-file=web/.env.local scripts/test-ollama-cloud.mjs
 *
 * Exit codes: 0 = all checks passed, 1 = a check failed, 2 = blocked/skipped
 * (for example missing credentials or an Ollama Cloud account with no credits).
 */

const rawBase = (process.env.OLLAMA_BASE_URL || "https://ollama.com/api").trim().replace(/\/+$/, "");
const base = (() => {
  try {
    const parsed = new URL(rawBase);
    if (parsed.pathname === "/" || parsed.pathname === "") return `${rawBase}/api`;
  } catch {
    /* let fetch report it */
  }
  return rawBase;
})();
const apiKey = (process.env.OLLAMA_API_KEY || "").trim();
const model = (process.env.OLLAMA_MODEL || "").trim();
const appUrl = (process.env.APP_URL || "").trim().replace(/\/+$/, "");
const think = ["1", "true", "yes"].includes((process.env.OLLAMA_THINK || "false").toLowerCase());
const timeoutMs = Number(process.env.OLLAMA_REQUEST_TIMEOUT_MS) > 0
  ? Number(process.env.OLLAMA_REQUEST_TIMEOUT_MS)
  : 120000;

const results = [];

function redact(text) {
  let output = String(text || "");
  if (apiKey) output = output.split(apiKey).join("[redacted]");
  return output.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]").replace(/\s+/g, " ").trim().slice(0, 300);
}

function record(status, name, detail) {
  results.push({ status, name, detail });
  const label = status.toUpperCase().padEnd(8);
  console.log(`${label} ${name}${detail ? ` — ${detail}` : ""}`);
}

function errorDetailFromBody(body) {
  try {
    const parsed = JSON.parse(body);
    const error = parsed?.error;
    if (typeof error === "string") return redact(error);
    if (error?.message) return redact(error.message);
  } catch {
    /* fall through */
  }
  return redact(body);
}

async function request(path, init = {}, timeout = timeoutMs) {
  const response = await fetch(`${base}${path}`, {
    ...init,
    signal: AbortSignal.timeout(timeout),
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${apiKey}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers || {}),
    },
  });
  const body = await response.text();
  return { response, body };
}

async function directCloudChecks() {
  if (!apiKey) {
    record("skip", "Ollama Cloud credentials", "OLLAMA_API_KEY is not set (use --env-file=web/.env.local)");
    record("skip", "Ollama Cloud model", "not checked without credentials");
    record("skip", "Ollama Cloud chat inference", "not checked without credentials");
    return;
  }
  if (!model) {
    record("fail", "Ollama Cloud model configuration", "OLLAMA_MODEL is not set");
  }

  // 1. Read-only authenticated account/usage check validates the key without inference.
  try {
    const { response, body } = await request("/usage", {}, 15000);
    if (response.ok) {
      record("pass", "Ollama Cloud API key", "accepted by GET /usage");
    } else if (response.status === 401 || response.status === 403) {
      record("fail", "Ollama Cloud API key", `authentication rejected (HTTP ${response.status})`);
    } else {
      record("fail", "Ollama Cloud API key", `GET /usage returned HTTP ${response.status}: ${errorDetailFromBody(body)}`);
    }
  } catch (error) {
    record("fail", "Ollama Cloud API key", `request failed: ${redact(error?.message || error)}`);
  }

  // 2. Cloud metadata endpoint.
  try {
    const { response, body } = await request("/tags", {}, 15000);
    if (!response.ok) {
      record("fail", "Ollama Cloud model catalogue", `GET /tags returned HTTP ${response.status}: ${errorDetailFromBody(body)}`);
    } else {
      const parsed = JSON.parse(body);
      const names = Array.isArray(parsed.models) ? parsed.models.map((item) => item.name || item.model).filter(Boolean) : [];
      if (names.length === 0) {
        record("fail", "Ollama Cloud model catalogue", "GET /tags returned no models");
      } else if (model && !names.includes(model)) {
        record("fail", "Ollama Cloud model catalogue", `configured model "${model}" is not listed (${names.length} cloud models available)`);
      } else {
        record("pass", "Ollama Cloud model catalogue", `${names.length} cloud models listed${model ? `; includes "${model}"` : ""}`);
      }
    }
  } catch (error) {
    record("fail", "Ollama Cloud model catalogue", `request failed: ${redact(error?.message || error)}`);
  }

  // 3. Model availability and tool capability.
  let supportsThinking = false;
  let modelReady = false;
  if (model) {
    try {
      const { response, body } = await request(
        "/show",
        { method: "POST", body: JSON.stringify({ model }) },
        30000,
      );
      if (!response.ok) {
        record("fail", "Ollama Cloud model capabilities", `POST /show returned HTTP ${response.status}: ${errorDetailFromBody(body)}`);
      } else {
        const parsed = JSON.parse(body);
        const capabilities = Array.isArray(parsed.capabilities) ? parsed.capabilities : [];
        supportsThinking = capabilities.includes("thinking");
        if (capabilities.includes("tools")) {
          modelReady = true;
          record("pass", "Ollama Cloud model capabilities", `${model}: ${capabilities.join(", ") || "tools advertised"}`);
        } else {
          record("fail", "Ollama Cloud model capabilities", `${model} does not advertise tools (capabilities: ${capabilities.join(", ") || "none"})`);
        }
      }
    } catch (error) {
      record("fail", "Ollama Cloud model capabilities", `request failed: ${redact(error?.message || error)}`);
    }

    // 4. Minimal real inference.
    if (modelReady) {
      const payload = {
        model,
        stream: false,
        messages: [{ role: "user", content: "Reply with exactly CLOUD_OK" }],
        options: { temperature: 0, num_predict: 32 },
        ...(supportsThinking ? { think } : {}),
      };
      try {
        const { response, body } = await request(
          "/chat",
          { method: "POST", body: JSON.stringify(payload) },
          Math.max(timeoutMs, 60000),
        );
        if (response.ok) {
          const parsed = JSON.parse(body);
          const content = String(parsed?.message?.content ?? "").trim();
          if (/CLOUD_OK/i.test(content)) {
            record("pass", "Ollama Cloud chat inference", `model "${model}" replied`);
          } else {
            record("fail", "Ollama Cloud chat inference", `model replied without CLOUD_OK: ${redact(content)}`);
          }
        } else {
          const detail = errorDetailFromBody(body);
          if (response.status === 402) {
            record("blocked", "Ollama Cloud chat inference", `HTTP 402 — account has no active inference credits/plan: ${detail}`);
          } else if (response.status === 429) {
            record("blocked", "Ollama Cloud chat inference", `HTTP 429 — rate/usage limit: ${detail}`);
          } else if (response.status === 401 || response.status === 403) {
            record("fail", "Ollama Cloud chat inference", `authentication rejected (HTTP ${response.status})`);
          } else {
            record("fail", "Ollama Cloud chat inference", `HTTP ${response.status}: ${detail}`);
          }
        }
      } catch (error) {
        record("fail", "Ollama Cloud chat inference", `request failed: ${redact(error?.message || error)}`);
      }
    }
  }
}

async function appChecks() {
  if (!appUrl) return;
  console.log(`\nApp checks: ${appUrl}`);

  try {
    const response = await fetch(`${appUrl}/api/health`, { signal: AbortSignal.timeout(30000) });
    const body = await response.json();
    if (!response.ok) {
      record("fail", "App health endpoint", `HTTP ${response.status}`);
    } else if (!body?.llm?.ok || !body?.pymol?.ok) {
      record("fail", "App health endpoint", `llm.ok=${Boolean(body?.llm?.ok)} pymol.ok=${Boolean(body?.pymol?.ok)} (${redact(body?.llm?.detail || "")})`);
    } else {
      record("pass", "App health endpoint", `llm=${body.llm.provider}/${body.llm.model}, pymol=${body.pymol.detail || "ready"}`);
    }
  } catch (error) {
    record("fail", "App health endpoint", redact(error?.message || error));
  }

  try {
    const response = await fetch(`${appUrl}/api/models`, { signal: AbortSignal.timeout(30000) });
    const body = await response.json();
    if (!response.ok || body.error || !Array.isArray(body.models) || body.models.length === 0) {
      record("fail", "App models endpoint", body.error || `HTTP ${response.status}`);
    } else {
      record("pass", "App models endpoint", `${body.models.length} model(s): ${body.models.map((item) => item.name).join(", ")}`);
    }
  } catch (error) {
    record("fail", "App models endpoint", redact(error?.message || error));
  }

  try {
    const response = await fetch(`${appUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "Reply with exactly CLOUD_OK" }] }),
      signal: AbortSignal.timeout(Math.max(timeoutMs, 120000)),
    });
    const text = await response.text();
    let textOut = "";
    let errorMessage = "";
    for (const line of text.split(/\r?\n/)) {
      if (!line.startsWith("data:")) continue;
      try {
        const event = JSON.parse(line.slice(5).trim());
        if (event.type === "text") textOut += event.delta || "";
        if (event.type === "error") errorMessage = String(event.message || "");
      } catch {
        /* ignore malformed diagnostics line */
      }
    }
    if (/CLOUD_OK/i.test(textOut)) {
      record("pass", "App chat endpoint", "streamed CLOUD_OK");
    } else if (errorMessage && /(HTTP 402|credits|usage limit|quota|balance)/i.test(errorMessage)) {
      record("blocked", "App chat endpoint", redact(errorMessage));
    } else if (errorMessage) {
      record("fail", "App chat endpoint", redact(errorMessage));
    } else {
      record("fail", "App chat endpoint", `no CLOUD_OK text (HTTP ${response.status}): ${redact(textOut || text)}`);
    }
  } catch (error) {
    record("fail", "App chat endpoint", redact(error?.message || error));
  }
}

console.log("BioStructure Ollama Cloud smoke test");
console.log(`Base URL: ${base}`);
console.log(`Model: ${model || "(not set)"}`);
console.log(`Key: ${apiKey ? "set (hidden)" : "not set"}`);
if (base && /^http:\/\//i.test(base)) {
  console.log("Warning: OLLAMA_BASE_URL is not HTTPS. Use https://ollama.com/api outside local tests.");
}
console.log();

await directCloudChecks();
await appChecks();

const counts = results.reduce((acc, item) => ({ ...acc, [item.status]: (acc[item.status] || 0) + 1 }), {});
console.log(`\nSummary: ${["pass", "fail", "blocked", "skip"].filter((key) => counts[key]).map((key) => `${counts[key]} ${key}`).join(", ") || "no checks"}`);
if (counts.fail) {
  process.exitCode = 1;
} else if (counts.blocked || counts.skip) {
  process.exitCode = 2;
}
