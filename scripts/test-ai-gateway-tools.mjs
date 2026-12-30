#!/usr/bin/env node
/**
 * End-to-end integration test for the OpenAI-compatible tool-calling bridge,
 * the official RCSB PDB tool, SSE agent events and the scientific-host cache.
 *
 * A local mock OpenAI-compatible provider only orchestrates a `get_structure`
 * tool call (protocol fixture, not a scientific result). The scientific data
 * itself is fetched live from the official RCSB PDB API. Requires network
 * access and a production build:
 *
 *   cd web && npm run build
 *   node scripts/test-ai-gateway-tools.mjs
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

const observed = { toolSchemaPresent: false, chatRequests: 0, toolResultsSeen: 0 };

const mockProvider = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const raw = await readBody(req);
  if (req.method === "GET" && url.pathname === "/v1/models") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ object: "list", data: [{ id: "mock-tool-model" }] }));
    return;
  }
  if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
    observed.chatRequests += 1;
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "invalid JSON fixture request" } }));
      return;
    }
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const toolResult = messages.find((message) => message.role === "tool");
    if (toolResult) {
      observed.toolResultsSeen += 1;
      const toolCallMessage = [...messages].reverse().find((message) => message.role === "assistant" && message.tool_calls?.length);
      const toolCallId = toolCallMessage?.tool_calls?.[0]?.id;
      if (!toolCallId || toolResult.tool_call_id !== toolCallId) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "adapter did not supply a matching tool_call_id" } }));
        return;
      }
      writeSse(res, [
        'data: {"id":"mock-tool","choices":[{"index":0,"delta":{"content":"TOOL_DONE"},"finish_reason":null}]}\n\n',
        'data: {"id":"mock-tool","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":20,"completion_tokens":2,"total_tokens":22}}\n\n',
        "data: [DONE]\n\n",
      ]);
      return;
    }
    if (Array.isArray(body.tools) && body.tools.some((tool) => tool.function?.name === "get_structure")) {
      observed.toolSchemaPresent = true;
    } else {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "get_structure tool schema missing" } }));
      return;
    }
    writeSse(res, [
      'data: {"id":"mock-tool","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_mock_1","type":"function","function":{"name":"get_structure","arguments":"{\\"pdb_id\\":\\"1M17\\"}"}}]},"finish_reason":null}]}\n\n',
      'data: {"id":"mock-tool","choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}\n\n',
      "data: [DONE]\n\n",
    ]);
    return;
  }
  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "mock provider route not found" }));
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
      /* ignore malformed frame */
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

async function postChat(base) {
  const response = await fetch(`${base}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "nvidia::mock-tool-model",
      messages: [{ role: "user", content: "Look up PDB entry 1M17 and report what it is." }],
    }),
    signal: AbortSignal.timeout(60000),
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
        /* waiting */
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
  const mockPort = await listen(mockProvider);
  console.log(`Mock OpenAI-compatible protocol fixture on 127.0.0.1:${mockPort}; tool data comes live from RCSB PDB.\n`);
  const env = {
    LLM_PROVIDER: "gateway",
    AI_PROVIDER_ORDER: "nvidia",
    AI_MAX_RETRIES: "0",
    AI_REQUEST_TIMEOUT_MS: "30000",
    AI_RATE_LIMIT_PER_MINUTE: "0",
    OLLAMA_API_KEY: "",
    OLLAMA_MODEL: "",
    NVIDIA_API_KEY: "test-nvidia-key",
    NVIDIA_MODEL: "mock-tool-model",
    NVIDIA_BASE_URL: `http://127.0.0.1:${mockPort}/v1`,
    NVIDIA_REQUEST_TIMEOUT_MS: "30000",
    NVIDIA_BIOLOGY_TOOLS: "false",
    HF_TOKEN: "",
    HF_MODEL: "",
    GEMINI_API_KEY: "",
    GEMINI_MODEL: "",
    LLM_API_KEY: "",
    LLM_MODEL: "",
    LLM_BASE_URL: "",
    BIO_CACHE_TTL_SECONDS: "3600",
    BIO_CACHE_MAX_ENTRIES: "200",
  };

  await withApp(env, async (base) => {
    const first = await postChat(base);
    const firstErrors = first.events.filter((event) => event.type === "error");
    const firstStart = first.events.find((event) => event.type === "tool_start" && event.name === "get_structure");
    const firstEnd = first.events.find((event) => event.type === "tool_end" && event.name === "get_structure");
    const firstArtifact = first.events.find((event) => event.type === "artifact");
    check(
      "tool schema reached the OpenAI-compatible provider",
      observed.toolSchemaPresent,
      "get_structure present in request tools[]",
    );
    check(
      "agent executed get_structure via OpenAI-compatible tool-call bridge",
      first.response.status === 200 &&
        Boolean(firstStart) &&
        Boolean(firstEnd?.ok) &&
        /1M17/i.test(String(firstEnd?.summary ?? "")) &&
        firstErrors.length === 0,
      `summary=${JSON.stringify(String(firstEnd?.summary ?? "").slice(0, 100))}; errors=${firstErrors.length}`,
    );
    check(
      "official RCSB artefact was emitted as evidence",
      firstArtifact?.artifact?.kind === "evidence" &&
        firstArtifact?.artifact?.record?.database === "RCSB PDB" &&
        /1M17/i.test(String(firstArtifact?.artifact?.record?.id ?? "")),
      `kind=${firstArtifact?.artifact?.kind ?? "none"}, database=${firstArtifact?.artifact?.record?.database ?? "none"}, id=${firstArtifact?.artifact?.record?.id ?? "none"}`,
    );
    check(
      "final assistant text followed the tool result",
      answerText(first.events).includes("TOOL_DONE") && observed.toolResultsSeen >= 1,
      `text=${JSON.stringify(answerText(first.events).slice(0, 80))}`,
    );

    const firstUsage = (await getJson(base, "/api/usage")).body;
    const firstHits = firstUsage?.cache?.hits ?? 0;
    const firstMisses = firstUsage?.cache?.misses ?? 0;
    const firstEntries = firstUsage?.cache?.entries ?? 0;
    check(
      "first live PDB lookup populated the scientific-host cache",
      firstMisses >= 1 && firstEntries >= 1,
      `cache hits=${firstHits}, misses=${firstMisses}, entries=${firstEntries}`,
    );

    const second = await postChat(base);
    const secondErrors = second.events.filter((event) => event.type === "error");
    const secondEnd = second.events.find((event) => event.type === "tool_end" && event.name === "get_structure");
    const secondUsage = (await getJson(base, "/api/usage")).body;
    const secondHits = secondUsage?.cache?.hits ?? 0;
    const secondMisses = secondUsage?.cache?.misses ?? 0;
    check(
      "second tool call reuses the cached official RCSB response",
      second.response.status === 200 &&
        Boolean(secondEnd?.ok) &&
        answerText(second.events).includes("TOOL_DONE") &&
        secondErrors.length === 0 &&
        secondHits > firstHits,
      `hits ${firstHits} -> ${secondHits}; misses ${firstMisses} -> ${secondMisses}`,
    );
    check(
      "usage records provider successes and token totals from both chats",
      secondUsage?.totals?.successes >= 4 && secondUsage?.totals?.totalTokens >= 44,
      `successes=${secondUsage?.totals?.successes}, tokens=${secondUsage?.totals?.totalTokens}`,
    );
  });
} catch (error) {
  check("integration test harness", false, error instanceof Error ? error.message : String(error));
} finally {
  mockProvider.close();
}

const failures = results.filter((item) => item.status === "FAIL");
console.log(`\nSummary: ${results.filter((item) => item.status === "PASS").length} pass, ${failures.length} fail.`);
process.exit(failures.length > 0 ? 1 : 0);
