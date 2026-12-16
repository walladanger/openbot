import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

const root = resolve("tools/openbot-support-bridge");
function windowsSystemBinary(name) {
  const root = process.env.SystemRoot || "C:\\Windows";
  return join(root, "System32", name);
}

function restrictWindowsAcl(targetPath) {
  if (process.platform !== "win32") return;
  const csv = execFileSync(windowsSystemBinary("whoami.exe"), ["/user", "/fo", "csv", "/nh"], {
    encoding: "utf8",
    windowsHide: true,
  }).trim();
  const sidMatch = /"(S-1-5-[0-9-]+)"/.exec(csv);
  assert.ok(sidMatch, `Unable to parse Windows SID from whoami output: ${csv}`);
  try {
    execFileSync(
      windowsSystemBinary("icacls.exe"),
      [targetPath, "/inheritance:r", "/grant:r", `*${sidMatch[1]}:(OI)(CI)F`, "*S-1-5-18:(OI)(CI)F"],
      { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", windowsHide: true },
    );
  } catch (error) {
    throw Error(`Unable to restrict fixture ACL: ${error.stderr || error.message}`.trim());
  }
}

async function createFakeLlamaExecutable(dir) {
  const scriptSource = [
    "import { createServer } from 'node:http';",
    "import { readFileSync } from 'node:fs';",
    "const args = process.argv.slice(2);",
    "const value = (k) => args[args.indexOf(k) + 1];",
    "const key = readFileSync(value('--api-key-file'), 'utf8').trim();",
    "const id = value('--alias');",
    "process.stdout.write('token=' + key.slice(0, 10));",
    "setImmediate(() => process.stdout.write(key.slice(10) + '\\n'));",
    "const server = createServer(async (req, res) => {",
    "  if (req.headers.authorization !== 'Bearer ' + key) {",
    "    res.writeHead(401);",
    "    return res.end('{}');",
    "  }",
    "  let body = '';",
    "  for await (const c of req) body += c;",
    "  res.setHeader('Content-Type', 'application/json');",
    "  if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id }] }));",
    "  if (req.url === '/v1/chat/completions' && JSON.parse(body).tools) {",
    "    return res.end(JSON.stringify({ choices: [{ message: { tool_calls: [{ type: 'function', function: { name: 'report_test', arguments: JSON.stringify({ result: 'ok' }) } }] } }] }));",
    "  }",
    "  if (req.url === '/v1/chat/completions') {",
    "    return res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ worker: id, gpu: process.env.CUDA_VISIBLE_DEVICES, args }) } }] }));",
    "  }",
    "  res.writeHead(404);",
    "  res.end('{}');",
    "});",
    "server.listen(Number(value('--port')), '127.0.0.1');",
    "const stop = () => { server.closeAllConnections?.(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 100).unref(); };",
    "const ppid = Number(process.env.FAKE_LLAMA_PPID || 0);",
    "if (ppid > 0) setInterval(() => { try { process.kill(ppid, 0); } catch { stop(); } }, 40).unref();",
    "process.on('SIGTERM', stop);",
    "process.stdin.on('error', stop);",
    "process.stdin.resume();",
    "process.stdin.on('end', stop);",
    "process.stdin.on('close', stop);",
  ].join("\n");

  if (process.platform !== "win32") {
    const fakePath = join(dir, "llama-server");
    await writeFile(fakePath, `#!${process.execPath}\n${scriptSource}\n`, { mode: 0o700 });
    return fakePath;
  }

  const scriptPath = join(dir, "fake-llama-server.mjs");
  await writeFile(scriptPath, `${scriptSource}\n`, { mode: 0o600 });
  const csPath = join(dir, "FakeLlamaLauncher.cs");
  const exePath = join(dir, "llama-server.exe");
  const escapedNode = process.execPath.replaceAll("\\", "\\\\");
  const escapedScript = scriptPath.replaceAll("\\", "\\\\");
  const csSource = `
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Text;

class Program {
  static string Quote(string arg) {
    if (arg.Length > 0 && arg.IndexOfAny(new char[] { ' ', '\\t', '"' }) < 0) return arg;
    var sb = new StringBuilder();
    sb.Append('"');
    int bs = 0;
    foreach (char c in arg) {
      if (c == '\\\\') { bs++; }
      else if (c == '"') { sb.Append('\\\\', bs * 2 + 1); sb.Append('"'); bs = 0; }
      else { if (bs > 0) { sb.Append('\\\\', bs); bs = 0; } sb.Append(c); }
    }
    if (bs > 0) sb.Append('\\\\', bs * 2);
    sb.Append('"');
    return sb.ToString();
  }
  static int Main(string[] args) {
    var parts = new List<string>();
    parts.Add(Quote("${escapedScript}"));
    foreach (var a in args) parts.Add(Quote(a));
    var psi = new ProcessStartInfo("${escapedNode}", string.Join(" ", parts));
    psi.UseShellExecute = false;
    psi.RedirectStandardInput = true;
    psi.EnvironmentVariables["FAKE_LLAMA_PPID"] = Process.GetCurrentProcess().Id.ToString();
    var proc = Process.Start(psi);
    proc.WaitForExit();
    return proc.ExitCode;
  }
}
`;
  await writeFile(csPath, csSource, { mode: 0o600 });
  const csc = join(process.env.WINDIR || "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
  execFileSync(csc, ["/nologo", "/target:exe", `/out:${exePath}`, csPath], {
    stdio: "pipe",
    windowsHide: true,
  });
  return exePath;
}

const temporary = await mkdtemp(join(tmpdir(), "openbot-bridge-e2e-"));
restrictWindowsAcl(temporary);
const support = join(temporary, "support");
const automation = join(temporary, "automation");
await mkdir(support, { mode: 0o700 });
await mkdir(automation, { mode: 0o700 });
const checks = [];
const servers = [];
const clients = [];
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function listen(handler) {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  servers.push(server);
  return server;
}
async function freePort() {
  const s = await listen((_, res) => res.end());
  const port = s.address().port;
  await new Promise((r) => s.close(r));
  return port;
}
function client() {
  const process = spawn(globalThis.process.execPath, [join(root, "server/index.mjs")], {
    env: { ...globalThis.process.env, OPENBOT_SUPPORT_DIR: support, OPENBOT_AUTOMATION_DIR: automation },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let seq = 0;
  const pending = new Map();
  let stderr = "";
  process.stderr.on("data", (data) => {
    stderr += data;
    if (globalThis.process.env.E2E_DEBUG) console.error("mcp stderr:", String(data).trim());
  });
  createInterface({ input: process.stdout }).on("line", (line) => {
    const message = JSON.parse(line);
    pending.get(message.id)?.(message);
    pending.delete(message.id);
  });
  process.on("exit", () => {
    for (const resolve of pending.values()) resolve({ error: { message: `MCP process exited: ${stderr}` } });
    pending.clear();
  });
  clients.push(process);
  const rpc = (method, params) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(Error(`RPC timed out: ${method}`));
      }, 25000);
      pending.set(id, (value) => {
        clearTimeout(timer);
        resolve(value);
      });
      process.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  return {
    process,
    rpc,
    async tool(name, args = {}, expectError = false) {
      const result = await rpc("tools/call", { name, arguments: args });
      assert.equal(Boolean(result.result?.isError || result.error), expectError, JSON.stringify(result));
      if (expectError) return result;
      return JSON.parse(result.result.content[0].text);
    },
  };
}
let automationToken = "automation-secret-fixture-123456789";
let posts = 0;
let saved = "existing instructions";
const teamToken = "team-session-fixture-123456789";
try {
  const fake = await createFakeLlamaExecutable(temporary);
  const model = join(temporary, "fixture.gguf");
  await writeFile(model, "process fixture, not model weights");
  const ports = [await freePort(), await freePort()];
  const uuids = ["GPU-11111111-1111-1111-1111-111111111111", "GPU-22222222-2222-2222-2222-222222222222"];
  const config = {
    version: 1,
    executable: fake,
    workers: ports.map((port, i) => ({
      id: `worker${i + 1}`,
      name: `Local ${i}`,
      port,
      gpuUuid: uuids[i],
      modelPath: model,
      context: 8192,
    })),
  };
  await writeFile(join(support, "inference.json"), JSON.stringify(config), { mode: 0o600 });
  const api = await listen(async (req, res) => {
    if (req.headers.authorization !== `Bearer ${automationToken}`) {
      res.writeHead(401);
      return res.end("{}");
    }
    let raw = "";
    for await (const data of req) raw += data;
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/v1/agents")
      return res.end(
        JSON.stringify([
          { id: "admin", name: "Support" },
          { id: "codex", name: "Codex" },
        ]),
      );
    if (req.method === "POST" && req.url.endsWith("/messages")) {
      posts++;
      const body = JSON.parse(raw);
      assert.ok(body.clientMessageId);
      res.writeHead(202);
      return res.end(
        JSON.stringify({
          messageId: "m",
          deliveries: [{ id: "delivery1", recipientAgentId: "admin", status: "queued" }],
        }),
      );
    }
    if (req.url.includes("/deliveries/"))
      return res.end(JSON.stringify({ id: "delivery1", status: "completed", answer: "verified" }));
    res.end("{}");
  });
  await writeFile(join(automation, "url"), `http://127.0.0.1:${api.address().port}`, { mode: 0o600 });
  await writeFile(join(automation, "token"), automationToken, { mode: 0o600 });
  if (process.env.E2E_DEBUG) {
    for (const target of [temporary, join(automation, "url"), join(automation, "token")]) {
      console.error(`fixture ACL ${target}`);
      execFileSync(windowsSystemBinary("icacls.exe"), [target], { stdio: "inherit", encoding: "utf8" });
    }
  }
  const caps = [
    "agent-instructions-v1",
    "providers-v8",
    "machine-resources-v1",
    "server-audit-v1",
    "custom-provider-harness-v1",
  ];
  const team = await listen(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    assert.equal(req.headers["openbot-protocol-version"], "9");
    assert.ok(req.headers["openbot-capabilities"]);
    if (req.url === "/v1/compatibility")
      return res.end(JSON.stringify({ protocol: { minimum: 1, maximum: 9 }, capabilities: caps }));
    if (req.url === "/v1/identity") return res.end(JSON.stringify({ serverId: "host-pinned" }));
    if (req.headers.authorization !== `Bearer ${teamToken}`) {
      res.writeHead(401);
      return res.end("{}");
    }
    let raw = "";
    for await (const data of req) raw += data;
    if (req.url === "/v1/agents")
      return res.end(
        JSON.stringify([
          { id: "codex", provider: "codex" },
          { id: "local1", provider: "pi", model: "local-worker1/worker1" },
          { id: "local2", provider: "pi", model: "local-worker2/worker2" },
        ]),
      );
    if (req.url === "/v1/admin/agents/instructions")
      return res.end(JSON.stringify({ fileName: "AGENTS.md", exists: true, text: saved }));
    if (req.url === "/v1/admin/agents/instructions/save") {
      const data = JSON.parse(raw);
      if (data.expected !== saved) {
        res.writeHead(409);
        return res.end("{}");
      }
      saved = data.text;
      return res.end(JSON.stringify({ fileName: "AGENTS.md", exists: true, text: saved }));
    }
    res.end("{}");
  });
  const teamConfig = { origin: `http://127.0.0.1:${team.address().port}`, token: teamToken, serverId: "host-pinned" };
  await writeFile(join(support, "team.json"), JSON.stringify(teamConfig), { mode: 0o600 });
  await writeFile(
    join(support, "agents.json"),
    JSON.stringify({ codexId: "codex", worker1: "local1", worker2: "local2" }),
    { mode: 0o600 },
  );
  let c = client();
  assert.equal((await c.rpc("initialize", { protocolVersion: "2025-06-18" })).result.serverInfo.version, "0.2.0");
  const tools = (await c.rpc("tools/list")).result.tools;
  assert.ok(tools.some((t) => t.name === "inference_start"));
  assert.ok(!tools.some((t) => /approval.*respond/.test(t.name)));
  await c.tool("send_task", { agent_id: "../escape", text: "test", request_id: "one" }, true);
  await c.tool("list_agents", { unexpected: "test" }, true);
  assert.equal((await c.tool("list_agents")).length, 2);
  checks.push("MCP discovery, schema validation, fixed tool allowlist");
  let redirectedHits = 0;
  const target = await listen((_req, res) => {
    redirectedHits++;
    res.end("{}");
  });
  const redirector = await listen((_req, res) => {
    res.writeHead(302, { Location: `http://127.0.0.1:${target.address().port}/stolen` });
    res.end();
  });
  await writeFile(join(automation, "url"), `http://127.0.0.1:${redirector.address().port}`, { mode: 0o600 });
  await c.tool("list_agents", {}, true);
  assert.equal(redirectedHits, 0);
  await writeFile(join(automation, "url"), "https://example.invalid:12345", { mode: 0o600 });
  await c.tool("list_agents", {}, true);
  await writeFile(join(automation, "url"), `http://127.0.0.1:${api.address().port}`, { mode: 0o600 });
  checks.push("Redirect and non-loopback credential forwarding rejected");
  const task = { agent_id: "admin", text: "Inspect the configured model", request_id: "stable-1" };
  await c.tool("send_task", task);
  assert.equal(posts, 1);
  await c.tool("send_task", { ...task, text: "different work" }, true);
  c.process.stdin.end();
  await once(c.process, "exit");
  c = client();
  await c.tool("send_task", task);
  assert.equal(posts, 1);
  assert.equal((await c.tool("delivery_status", { agent_id: "admin", delivery_id: "delivery1" })).status, "completed");
  automationToken = "rotated-automation-fixture-123456789";
  await writeFile(join(automation, "token"), automationToken, { mode: 0o600 });
  assert.equal((await c.tool("list_agents")).length, 2);
  checks.push("Receipt persistence across MCP restart, task identity, credential rotation, delivery completion");
  assert.equal((await c.tool("read_instructions", { agent_id: "admin" })).text, saved);
  await c.tool("save_instructions", { agent_id: "admin", expected: "stale", text: "new" }, true);
  await c.tool("save_instructions", { agent_id: "admin", expected: saved, text: "new instructions" });
  assert.equal(saved, "new instructions");
  await c.tool("send_codex_task", { text: "Review a harmless fixture", request_id: "codex-1" });
  await c.tool("dispatch_worker_task", {
    worker_id: "worker1",
    text: "Review a harmless fixture",
    request_id: "worker-1",
  });
  await writeFile(join(support, "team.json"), JSON.stringify({ ...teamConfig, serverId: "wrong-host" }), {
    mode: 0o600,
  });
  await c.tool("list_team_agents", {}, true);
  await writeFile(join(support, "team.json"), JSON.stringify(teamConfig), { mode: 0o600 });
  checks.push(
    "Team protocol headers, pinned host identity, optimistic instruction save, bound worker and Codex dispatch",
  );
  await c.tool("inference_start");
  let status;
  for (let n = 0; n < 100; n++) {
    status = await c.tool("inference_status");
    if (status.workers.every((w) => w.state === "ready")) break;
    await pause(50);
  }
  assert.ok(
    status.workers.every((w) => w.state === "ready"),
    JSON.stringify(status),
  );
  const pids = status.workers.map((w) => w.pid);
  assert.deepEqual(
    (await c.tool("inference_start")).workers.map((w) => w.pid),
    pids,
  );
  for (let i = 0; i < 2; i++) {
    const result = await c.tool("local_completion", { worker_id: `worker${i + 1}`, text: "Return identity" });
    const data = JSON.parse(result.choices[0].message.content);
    assert.equal((await c.tool("local_tool_smoke", { worker_id: `worker${i + 1}` })).passed, true);
    assert.equal(data.gpu, uuids[i]);
    assert.equal(data.worker, `worker${i + 1}`);
    assert.ok(data.args.includes("--api-key-file"));
    assert.ok(!data.args.includes("--api-key"));
    assert.equal((await fetch(`http://127.0.0.1:${ports[i]}/v1/models`)).status, 401);
  }
  checks.push(
    "Two independent processes, distinct GPU UUID masks, loopback binding, API-key files, authenticated completions",
  );
  c.process.stdin.end();
  await once(c.process, "exit");
  c = client();
  assert.deepEqual(
    (await c.tool("inference_status")).workers.map((w) => w.pid),
    pids,
  );
  const record = JSON.parse(await readFile(join(support, "supervisor.json"), "utf8"));
  assert.equal((await fetch(`${record.origin}/status`, { method: "POST" })).status, 401);
  const logs = await c.tool("read_log", { kind: "worker1" });
  const workerKey = (await readFile(join(support, "worker1.key"), "utf8")).trim();
  assert.ok(logs.text.includes("[REDACTED]"));
  assert.ok(!logs.text.includes(workerKey));
  checks.push("Persistent supervisor reconnect, control endpoint authentication, redaction before log storage");
  assert.ok((await c.tool("inference_stop")).workers.every((w) => w.pid === null));
  const unrelated = createServer((_req, res) => res.end("still running"));
  unrelated.listen(ports[0], "127.0.0.1");
  await once(unrelated, "listening");
  servers.push(unrelated);
  await c.tool("inference_start");
  await c.tool("inference_stop");
  assert.equal(await (await fetch(`http://127.0.0.1:${ports[0]}/health`)).text(), "still running");
  await new Promise((resolve) => unrelated.close(resolve));
  await c.tool("inference_start");
  await c.tool("inference_shutdown");
  checks.push("Owned-process stop, restart, shutdown, and unrelated listener preservation");
} finally {
  try {
    const record = JSON.parse(await readFile(join(support, "supervisor.json"), "utf8"));
    const key = (await readFile(join(support, "control.key"), "utf8")).trim();
    await fetch(`${record.origin}/shutdown`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(20000),
    });
  } catch {}
  for (const c of clients)
    if (c.exitCode === null) {
      c.stdin.end();
      c.kill();
    }
  for (const s of servers) {
    s.closeAllConnections();
    await new Promise((r) => s.close(r));
  }
  if (process.env.E2E_KEEP) console.error("kept fixture dir:", temporary);
  else await rm(temporary, { recursive: true, force: true });
}
await mkdir(".openbot-build", { recursive: true });
const report = {
  passed: true,
  date: new Date().toISOString(),
  checks,
  limitations: [
    "Authenticated Team API fixture and inference process fixture; not a live Windows, CUDA, model-quality or OpenBot application test.",
    "Remote paired ChatGPT/mobile access remains unverified.",
  ],
};
await writeFile(".openbot-build/openbot-support-bridge-e2e.json", JSON.stringify(report, null, 2));
/* Machine-readable: E2E verification report. */ process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
