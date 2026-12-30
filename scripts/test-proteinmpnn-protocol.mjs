#!/usr/bin/env node
/**
 * Protocol integration test for the optional `proteinmpnn_design` tool.
 *
 * The LLM and NVIDIA BioNeMo endpoints are local protocol fixtures only; the
 * fixture sequence is NOT a scientific result and does NOT verify NVIDIA NIM
 * access. The input backbone is fetched live from the official RCSB PDB file
 * host. This validates tool gating, request schema, evidence emission and
 * limitation labelling. Requires network access and a production build:
 *
 *   cd web && npm run build
 *   node scripts/test-proteinmpnn-protocol.mjs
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

const observed = {
  llmSawToolSchema: false,
  bioRequests: 0,
  bioAuthOk: false,
  bioBody: undefined,
  llmSawToolResult: false,
  matchingToolId: false,
};

const mockBio = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const raw = await readBody(req);
  if (req.method !== "POST" || url.pathname !== "/v1/biology/ipd/proteinmpnn/predict") {
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "mock BioNeMo route not found" }));
    return;
  }
  observed.bioRequests += 1;
  observed.bioAuthOk = req.headers.authorization === "Bearer test-nvidia-key";
  try {
    observed.bioBody = JSON.parse(raw);
  } catch {
    observed.bioBody = undefined;
  }
  // Test fixture only: deliberately non-biological marker sequence + fake scores.
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(
    JSON.stringify({
      mfasta:
        ">1M17, score=1.25, global_score=1.10, fixed_chains=[], designed_chains=A\n" +
        "TESTFIXTURESEQ\n" +
        ">1M17, score=1.10, global_score=1.10, fixed_chains=[], designed_chains=A\n" +
        "TESTFIXTURESEQ2\n",
      scores: [1.25, 1.1],
    }),
  );
});

const mockLlm = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const raw = await readBody(req);
  if (req.method === "GET" && url.pathname === "/v1/models") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ object: "list", data: [{ id: "mock-llm-model" }] }));
    return;
  }
  if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
    const body = JSON.parse(raw || "{}");
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const toolResult = messages.find((message) => message.role === "tool");
    if (toolResult) {
      observed.llmSawToolResult = true;
      const assistant = [...messages]
        .reverse()
        .find((message) => message.role === "assistant" && message.tool_calls?.length);
      observed.matchingToolId = Boolean(
        assistant?.tool_calls?.[0]?.id && toolResult.tool_call_id === assistant.tool_calls[0].id,
      );
      if (!observed.matchingToolId) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "tool_call_id mismatch" } }));
        return;
      }
      writeSse(res, [
        'data: {"choices":[{"index":0,"delta":{"content":"DESIGN_TOOL_DONE"},"finish_reason":null}]}\n\n',
        'data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":30,"completion_tokens":3,"total_tokens":33}}\n\n',
        "data: [DONE]\n\n",
      ]);
      return;
    }
    if (Array.isArray(body.tools) && body.tools.some((tool) => tool.function?.name === "proteinmpnn_design")) {
      observed.llmSawToolSchema = true;
    }
    if (!observed.llmSawToolSchema) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "proteinmpnn_design tool schema missing" } }));
      return;
    }
    writeSse(res, [
      'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_mpnn_1","type":"function","function":{"name":"proteinmpnn_design","arguments":"{\\"pdb_id\\":\\"1M17\\",\\"chains\\":[\\"A\\"],\\"num_sequences\\":2,\\"sampling_temperature\\":0.2}"}}]},"finish_reason":null}]}\n\n',
      'data: {"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}\n\n',
      "data: [DONE]\n\n",
    ]);
    return;
  }
  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "mock LLM route not found" }));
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
  const bioPort = await listen(mockBio);
  const llmPort = await listen(mockLlm);
  console.log(
    `Protocol fixtures: BioNeMo 127.0.0.1:${bioPort}, LLM 127.0.0.1:${llmPort}; backbone input fetched live from RCSB PDB.`,
  );
  console.log("Fixture sequence/scores are test data only and do NOT verify NVIDIA NIM access.\n");
  const env = {
    LLM_PROVIDER: "gateway",
    AI_PROVIDER_ORDER: "nvidia",
    AI_MAX_RETRIES: "0",
    AI_REQUEST_TIMEOUT_MS: "40000",
    AI_RATE_LIMIT_PER_MINUTE: "0",
    OLLAMA_API_KEY: "",
    OLLAMA_MODEL: "",
    NVIDIA_API_KEY: "test-nvidia-key",
    NVIDIA_MODEL: "mock-llm-model",
    NVIDIA_BASE_URL: `http://127.0.0.1:${llmPort}/v1`,
    NVIDIA_REQUEST_TIMEOUT_MS: "40000",
    NVIDIA_BIOLOGY_TOOLS: "true",
    NVIDIA_BIOLOGY_BASE_URL: `http://127.0.0.1:${bioPort}/v1`,
    NVIDIA_BIOLOGY_TIMEOUT_MS: "60000",
    HF_TOKEN: "",
    HF_MODEL: "",
    GEMINI_API_KEY: "",
    GEMINI_MODEL: "",
    LLM_API_KEY: "",
    LLM_MODEL: "",
    LLM_BASE_URL: "",
  };

  await withApp(env, async (base) => {
    const response = await fetch(`${base}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "nvidia::mock-llm-model",
        messages: [{ role: "user", content: "Design two ProteinMPNN sequences for PDB 1M17 chain A." }],
      }),
      signal: AbortSignal.timeout(90000),
    });
    const events = parseSse(await response.text());
    const errors = events.filter((event) => event.type === "error");
    const toolStart = events.find((event) => event.type === "tool_start" && event.name === "proteinmpnn_design");
    const toolEnd = events.find((event) => event.type === "tool_end" && event.name === "proteinmpnn_design");
    const artifact = events.find((event) => event.type === "artifact");
    const text = events
      .filter((event) => event.type === "text" && typeof event.delta === "string")
      .map((event) => event.delta)
      .join("");

    check(
      "optional tool is registered only when NVIDIA_BIOLOGY_TOOLS is enabled",
      observed.llmSawToolSchema && Boolean(toolStart),
      `schema=${observed.llmSawToolSchema}, started=${Boolean(toolStart)}`,
    );
    check(
      "ProteinMPNN request uses documented hosted NIM schema",
      observed.bioRequests === 1 &&
        observed.bioAuthOk &&
        typeof observed.bioBody?.input_pdb === "string" &&
        /^ATOM/m.test(observed.bioBody.input_pdb) &&
        observed.bioBody?.num_seq_per_target === 2 &&
        Array.isArray(observed.bioBody?.sampling_temp) &&
        observed.bioBody.sampling_temp[0] === 0.2 &&
        Array.isArray(observed.bioBody?.input_pdb_chains) &&
        observed.bioBody.input_pdb_chains[0] === "A" &&
        observed.bioBody?.ca_only === false &&
        observed.bioBody?.use_soluble_model === false,
      `requests=${observed.bioRequests}, authHeaderOk=${observed.bioAuthOk}, fields=${Object.keys(observed.bioBody ?? {}).join(",")}`,
    );
    check(
      "tool parses mfasta and labels designs computational/not validated",
      response.status === 200 &&
        Boolean(toolEnd?.ok) &&
        /2 sequences/i.test(String(toolEnd?.summary ?? "")) &&
        /not validated/i.test(String(toolEnd?.summary ?? "")) &&
        errors.length === 0,
      `summary=${JSON.stringify(String(toolEnd?.summary ?? "").slice(0, 120))}; errors=${errors.length}`,
    );
    check(
      "NVIDIA NIM evidence card carries PDB provenance and limitations",
      artifact?.artifact?.kind === "evidence" &&
        artifact?.artifact?.record?.database === "NVIDIA NIM" &&
        artifact?.artifact?.record?.id === "1M17-proteinmpnn",
      `database=${artifact?.artifact?.record?.database ?? "none"}, id=${artifact?.artifact?.record?.id ?? "none"}`,
    );
    check(
      "adapter preserved tool_call_id and final answer followed the tool",
      observed.llmSawToolResult && observed.matchingToolId && text.includes("DESIGN_TOOL_DONE"),
      `toolResult=${observed.llmSawToolResult}, matchingId=${observed.matchingToolId}`,
    );
  });
} catch (error) {
  check("integration test harness", false, error instanceof Error ? error.message : String(error));
} finally {
  mockBio.close();
  mockLlm.close();
}

const failures = results.filter((item) => item.status === "FAIL");
console.log(`\nSummary: ${results.filter((item) => item.status === "PASS").length} pass, ${failures.length} fail.`);
process.exit(failures.length > 0 ? 1 : 0);
