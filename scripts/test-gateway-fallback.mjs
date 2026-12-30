#!/usr/bin/env node
/**
 * Integration tests for AI gateway fallback, timeout, malformed-response,
 * all-provider-failure and rate-limit behavior.
 *
 * This script starts two local mock HTTP servers and a temporary production
 * Next.js server on free localhost ports. The mock replies are protocol test
 * fixtures only and are NOT scientific results. No external network calls or
 * real credentials are used. Build the app first:
 *
 *   cd web && npm run build
 *   node scripts/test-gateway-fallback.mjs
 */

import http from "node:http";
import net from "node:net";
import path from "node:path";
import fs from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..");
const webDir = path.join(repoRoot, "web");
const nextBin = path.join(webDir, "node_modules", "next", "dist", "bin", "next");

if (!fs.existsSync(nextBin) || !fs.existsSync(path.join(webDir, ".next"))) {
  console.error("Run `npm run build` in web/ before running this integration test.");
  process.exit(1);
}

const results = [];
function check(name, condition, detail = "") {
  const status = condition ? "PASS" : "FAIL";
  results.push({ status, name, detail });
  console.log(`[${status}] ${name}${detail ? `: ${detail}` : ""}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", () => resolve(""));
  });
}

function writeSse(res, frames) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  for (const frame of frames) res.write(frame);
  res.end();
}

const mode = {
  ollama: "payment", // "payment" | "ok" | "slow"
  nvidia: "ok", // "ok" | "malformed" | "empty" | "error500" | "timeout"
};

const ollamaMock = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  await readBody(req);
  if (req.method === "GET" && url.pathname === "/api/usage") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/show") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        capabilities: ["completion", "tools"],
        details: { parameter_size: "mock" },
      }),
    );
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/chat") {
    if (mode.ollama === "payment") {
      res.writeHead(402, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Add usage credits or subscribe to a plan." }));
      return;
    }
    if (mode.ollama === "slow") {
      const timer = setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200, { "Content-Type": "application/x-ndjson" });
          res.end('{"message":{"role":"assistant","content":"LATE_OK"},"done":true}\n');
        }
      }, 1500);
      res.on("close", () => clearTimeout(timer));
      return;
    }
    res.writeHead(200, { "Content-Type": "application/x-ndjson" });
    res.end(
      '{"message":{"role":"assistant","content":"SECONDARY_OK"},"done":false}\n' +
        '{"message":{"role":"assistant","content":""},"done":true}\n',
    );
    return;
  }
  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "mock ollama route not found" }));
});

const nvidiaMock = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  await readBody(req);
  if (req.method === "GET" && url.pathname === "/v1/models") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ object: "list", data: [{ id: "mock-nvidia-model" }] }));
    return;
  }
  if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
    if (mode.nvidia === "error500") {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "mock upstream failure" } }));
      return;
    }
    if (mode.nvidia === "empty") {
      writeSse(res, ["data: [DONE]\\n\\n"]);
      return;
    }
    if (mode.nvidia === "malformed") {
      writeSse(res, ["data: {not-json}\n\n"]);
      return;
    }
    if (mode.nvidia === "timeout") {
      const timer = setTimeout(() => {
        if (!res.writableEnded) {
          writeSse(res, [
            'data: {"choices":[{"delta":{"content":"LATE_OK"},"finish_reason":"stop"}]}\n\n',
            "data: [DONE]\n\n",
          ]);
        }
      }, 1500);
      res.on("close", () => clearTimeout(timer));
      return;
    }
    writeSse(res, [
      'data: {"id":"mock","choices":[{"index":0,"delta":{"content":"FALLBACK_OK"},"finish_reason":null}]}\n\n',
      'data: {"id":"mock","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":11,"completion_tokens":3,"total_tokens":14}}\n\n',
      "data: [DONE]\n\n",
    ]);
    return;
  }
  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "mock nvidia route not found" }));
});

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return server.address().port;
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function parseSse(text) {
  const events = [];
  for (const block of text.split("\n\n")) {
    const raw = block.trim();
    if (!raw.startsWith("data:")) continue;
    try {
      events.push(JSON.parse(raw.slice(5).trim()));
    } catch {
      /* ignore malformed frame from app */
    }
  }
  return events;
}

function answerText(events) {
  return events
    .filter((event) => event.type === "text" && typeof event.delta === "string")
    .map((event) => event.delta)
    .join("");
}

async function postChat(base, body) {
  const response = await fetch(`${base}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  const text = await response.text();
  return { response, events: parseSse(text), text };
}

async function getJson(base, pathName) {
  const response = await fetch(`${base}${pathName}`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(15000),
  });
  const body = await response.json().catch(() => undefined);
  return { response, body };
}

function gatewayEnv(ollamaPort, nvidiaPort, overrides = {}) {
  return {
    LLM_PROVIDER: "gateway",
    AI_PROVIDER_ORDER: "ollama-cloud,nvidia",
    AI_MAX_RETRIES: "0",
    AI_REQUEST_TIMEOUT_MS: "5000",
    AI_RATE_LIMIT_PER_MINUTE: "0",
    OLLAMA_API_KEY: "test-ollama-key",
    OLLAMA_MODEL: "mock-ollama-model",
    OLLAMA_BASE_URL: `http://127.0.0.1:${ollamaPort}/api`,
    OLLAMA_THINK: "false",
    OLLAMA_REQUEST_TIMEOUT_MS: "5000",
    NVIDIA_API_KEY: "test-nvidia-key",
    NVIDIA_MODEL: "mock-nvidia-model",
    NVIDIA_BASE_URL: `http://127.0.0.1:${nvidiaPort}/v1`,
    NVIDIA_REQUEST_TIMEOUT_MS: "5000",
    NVIDIA_BIOLOGY_TOOLS: "false",
    HF_TOKEN: "",
    HF_MODEL: "",
    GEMINI_API_KEY: "",
    GEMINI_MODEL: "",
    LLM_API_KEY: "",
    LLM_MODEL: "",
    LLM_BASE_URL: "",
    ...overrides,
  };
}

async function withApp(env, fn) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [nextBin, "start", "-p", String(port)], {
    cwd: webDir,
    env: { ...process.env, ...env, NEXT_TELEMETRY_DISABLED: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  let exited = false;
  const capture = (chunk) => {
    if (logs.length < 8000) logs += chunk.toString();
  };
  child.stdout.on("data", capture);
  child.stderr.on("data", capture);
  child.on("exit", () => {
    exited = true;
  });

  try {
    const deadline = Date.now() + 25000;
    let ready = false;
    while (Date.now() < deadline) {
      if (exited) throw new Error(`Temporary Next server exited early:\n${logs.slice(-1500)}`);
      try {
        const response = await fetch(`${base}/api/usage`, { signal: AbortSignal.timeout(1000) });
        if (response.ok) {
          ready = true;
          break;
        }
      } catch {
        /* not ready yet */
      }
      await sleep(200);
    }
    if (!ready) throw new Error(`Temporary Next server was not ready:\n${logs.slice(-1500)}`);
    await fn(base);
  } finally {
    if (!exited) {
      child.kill();
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500);
        child.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
      if (child.exitCode === null && process.platform === "win32") {
        spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
      } else if (child.exitCode === null) {
        child.kill("SIGKILL");
      }
    }
  }
}

try {
  const ollamaPort = await listen(ollamaMock);
  const nvidiaPort = await listen(nvidiaMock);
  console.log(`Mock protocol fixtures listening on 127.0.0.1:${ollamaPort} (Ollama native) and 127.0.0.1:${nvidiaPort} (OpenAI-compatible).`);
  console.log("These fixtures are protocol tests only, not biological results.\n");

  // 1. Health + model list + primary failure (HTTP 402) falling back to NVIDIA.
  mode.ollama = "payment";
  mode.nvidia = "ok";
  await withApp(
    gatewayEnv(ollamaPort, nvidiaPort, { AI_PROVIDER_ORDER: "ollama-cloud,nvidia" }),
    async (base) => {
      const health = await getJson(base, "/api/health");
      check(
        "health reports both configured providers ready",
        Boolean(health.body?.llm?.ok) && health.body?.llm?.healthyProviders === 2 && health.body?.llm?.configuredProviders === 2,
        `healthy=${health.body?.llm?.healthyProviders}/${health.body?.llm?.configuredProviders}`,
      );
      const models = await getJson(base, "/api/models");
      check(
        "model list exposes both namespaced models",
        models.body?.models?.length === 2 &&
          models.body.models.some((item) => item.name === "ollama-cloud::mock-ollama-model") &&
          models.body.models.some((item) => item.name === "nvidia::mock-nvidia-model"),
        `default=${models.body?.defaultModel}`,
      );

      const chat = await postChat(base, {
        model: "ollama-cloud::mock-ollama-model",
        messages: [{ role: "user", content: "ping" }],
      });
      const text = answerText(chat.events);
      const errors = chat.events.filter((event) => event.type === "error");
      check(
        "402 primary failure falls back to NVIDIA",
        chat.response.status === 200 && text.includes("FALLBACK_OK") && errors.length === 0,
        `text=${JSON.stringify(text.slice(0, 80))}; errors=${errors.length}`,
      );
      const usage = await getJson(base, "/api/usage");
      check(
        "usage records primary failure, fallback attempt and token totals",
        usage.body?.totals?.fallbackAttempts >= 1 &&
          usage.body?.totals?.failures >= 1 &&
          usage.body?.totals?.successes === 1 &&
          usage.body?.providers?.["ollama-cloud"]?.failures >= 1 &&
          usage.body?.providers?.nvidia?.fallbacks >= 1 &&
          usage.body?.totals?.totalTokens >= 14,
        `attempts=${usage.body?.totals?.attempts}, fail=${usage.body?.totals?.failures}, fallbackAttempts=${usage.body?.totals?.fallbackAttempts}, tokens=${usage.body?.totals?.totalTokens}`,
      );
    },
  );

  // 2. Malformed upstream SSE before any content falls back to Ollama native.
  mode.ollama = "ok";
  mode.nvidia = "malformed";
  await withApp(
    gatewayEnv(ollamaPort, nvidiaPort, { AI_PROVIDER_ORDER: "nvidia,ollama-cloud" }),
    async (base) => {
      const chat = await postChat(base, {
        model: "nvidia::mock-nvidia-model",
        messages: [{ role: "user", content: "ping" }],
      });
      const text = answerText(chat.events);
      const errors = chat.events.filter((event) => event.type === "error");
      check(
        "malformed NVIDIA stream falls back to Ollama",
        chat.response.status === 200 && text.includes("SECONDARY_OK") && errors.length === 0,
        `text=${JSON.stringify(text.slice(0, 80))}; errors=${errors.length}`,
      );
      const usage = await getJson(base, "/api/usage");
      check(
        "malformed response is classified as bad_response",
        usage.body?.providers?.nvidia?.errorsByKind?.bad_response >= 1 &&
          usage.body?.providers?.["ollama-cloud"]?.fallbacks >= 1,
        `nvidia errors=${JSON.stringify(usage.body?.providers?.nvidia?.errorsByKind ?? {})}`,
      );
    },
  );

  // 2b. Empty upstream stream falls back to Ollama.
  mode.ollama = "ok";
  mode.nvidia = "empty";
  await withApp(
    gatewayEnv(ollamaPort, nvidiaPort, { AI_PROVIDER_ORDER: "nvidia,ollama-cloud" }),
    async (base) => {
      const chat = await postChat(base, {
        messages: [{ role: "user", content: "ping" }],
      });
      const text = answerText(chat.events);
      const errors = chat.events.filter((event) => event.type === "error");
      check(
        "empty NVIDIA stream falls back to Ollama",
        chat.response.status === 200 && text.includes("SECONDARY_OK") && errors.length === 0,
        `text=${JSON.stringify(text.slice(0, 80))}; errors=${errors.length}`,
      );
      const usage = await getJson(base, "/api/usage");
      check(
        "empty response is classified as bad_response",
        usage.body?.providers?.nvidia?.errorsByKind?.bad_response >= 1 &&
          usage.body?.providers?.["ollama-cloud"]?.fallbacks >= 1,
        `nvidia errors=${JSON.stringify(usage.body?.providers?.nvidia?.errorsByKind ?? {})}`,
      );
    },
  );

  // 3. Provider timeout falls back to Ollama.
  mode.ollama = "ok";
  mode.nvidia = "timeout";
  await withApp(
    gatewayEnv(ollamaPort, nvidiaPort, {
      AI_PROVIDER_ORDER: "nvidia,ollama-cloud",
      NVIDIA_REQUEST_TIMEOUT_MS: "250",
    }),
    async (base) => {
      const started = Date.now();
      const chat = await postChat(base, {
        model: "nvidia::mock-nvidia-model",
        messages: [{ role: "user", content: "ping" }],
      });
      const text = answerText(chat.events);
      const errors = chat.events.filter((event) => event.type === "error");
      const elapsed = Date.now() - started;
      check(
        "NVIDIA timeout falls back to Ollama",
        chat.response.status === 200 && text.includes("SECONDARY_OK") && errors.length === 0 && elapsed < 1500,
        `elapsed=${elapsed}ms; text=${JSON.stringify(text.slice(0, 80))}`,
      );
      const usage = await getJson(base, "/api/usage");
      check(
        "timeout is classified and recorded",
        usage.body?.providers?.nvidia?.errorsByKind?.timeout >= 1,
        `nvidia errors=${JSON.stringify(usage.body?.providers?.nvidia?.errorsByKind ?? {})}`,
      );
    },
  );

  // 4. All configured providers fail: SSE error event, no crashed stream.
  mode.ollama = "payment";
  mode.nvidia = "error500";
  await withApp(
    gatewayEnv(ollamaPort, nvidiaPort, { AI_PROVIDER_ORDER: "nvidia,ollama-cloud" }),
    async (base) => {
      const chat = await postChat(base, {
        model: "nvidia::mock-nvidia-model",
        messages: [{ role: "user", content: "ping" }],
      });
      const errors = chat.events.filter((event) => event.type === "error");
      const text = answerText(chat.events);
      check(
        "all-provider failure returns an SSE error event",
        chat.response.status === 200 &&
          errors.length === 1 &&
          /all configured ai providers failed/i.test(String(errors[0]?.message ?? "")) &&
          text.trim() === "",
        `error=${JSON.stringify(String(errors[0]?.message ?? "").slice(0, 140))}`,
      );
      const usage = await getJson(base, "/api/usage");
      check(
        "all-failure usage has two failures and no success",
        usage.body?.totals?.failures >= 2 && usage.body?.totals?.successes === 0 && usage.body?.totals?.fallbackAttempts >= 1,
        `attempts=${usage.body?.totals?.attempts}, failures=${usage.body?.totals?.failures}, fallbackAttempts=${usage.body?.totals?.fallbackAttempts}`,
      );
    },
  );

  // 5. Per-IP chat rate limit enforces HTTP 429 with Retry-After.
  mode.nvidia = "ok";
  await withApp(
    gatewayEnv(ollamaPort, nvidiaPort, {
      AI_PROVIDER_ORDER: "nvidia",
      AI_RATE_LIMIT_PER_MINUTE: "1",
    }),
    async (base) => {
      const first = await postChat(base, {
        messages: [{ role: "user", content: "ping" }],
      });
      const second = await postChat(base, {
        messages: [{ role: "user", content: "ping again" }],
      });
      let secondBody;
      try {
        secondBody = JSON.parse(second.text);
      } catch {
        secondBody = undefined;
      }
      check(
        "rate limit allows first request and rejects second with 429",
        first.response.status === 200 &&
          answerText(first.events).includes("FALLBACK_OK") &&
          second.response.status === 429 &&
          Number(second.response.headers.get("retry-after")) >= 1 &&
          /rate limit reached/i.test(String(secondBody?.error ?? "")),
        `first=${first.response.status}, second=${second.response.status}, retry-after=${second.response.headers.get("retry-after")}`,
      );
    },
  );
} catch (error) {
  check("integration test harness", false, error instanceof Error ? error.message : String(error));
} finally {
  ollamaMock.close();
  nvidiaMock.close();
}

const failures = results.filter((item) => item.status === "FAIL");
console.log(`\nSummary: ${results.filter((item) => item.status === "PASS").length} pass, ${failures.length} fail.`);
process.exit(failures.length > 0 ? 1 : 0);
