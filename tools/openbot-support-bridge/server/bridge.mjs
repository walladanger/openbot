import { createHash } from "node:crypto";
import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  identifier,
  jsonRequest,
  origin,
  privateDir,
  readConfig,
  readPrivate,
  redact,
  secret,
  stateDir,
} from "./common.mjs";
import { ensureSupervisor, supervisorCall } from "./supervisor.mjs";
import { teamRequest } from "./team.mjs";
export const validateOrigin = origin;
export const defaultDir = () =>
  process.env.OPENBOT_AUTOMATION_DIR ||
  join(
    process.env.APPDATA ||
      (process.platform === "darwin" ? join(homedir(), "Library", "Application Support") : join(homedir(), ".config")),
    "OpenBot",
    "automation",
  );
async function automation(path, { method = "GET", body } = {}, dir = defaultDir()) {
  let base, token;
  try {
    base = origin(await readFile(join(dir, "url"), "utf8"));
    token = secret((await readPrivate(join(dir, "token"))).trim());
  } catch (error) {
    const reason = redact(error instanceof Error ? error.message : String(error));
    throw Error(
      `OpenBot local automation is unavailable. Start OpenBot and enable Local scripts for the intended support agent. (${reason})`,
    );
  }
  return jsonRequest(base + path, { method, body, token });
}
function text(value, max = 24000) {
  if (typeof value !== "string" || !value.trim() || Buffer.byteLength(value) > max)
    throw Error("Text is empty or exceeds the limit.");
  return redact(value);
}
async function sendTask(a, automationDir) {
  const id = identifier(a.request_id);
  const agent = identifier(a.agent_id);
  const message = text(a.text);
  const dir = join(stateDir(), "requests");
  await privateDir(stateDir());
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, `${id}.json`);
  const lockFile = join(dir, `${id}.lock`);
  let lock;
  try {
    lock = await open(lockFile, "wx", 0o600);
  } catch {
    throw Error("This request is being sent. Reuse the same request ID after the current send ends.");
  }
  const digest = createHash("sha256").update(`${agent}\0${message}`).digest("hex");
  try {
    let entry;
    try {
      entry = JSON.parse(await readFile(file, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw Error("Task record cannot be read.");
    }
    if (entry && entry.digest !== digest) throw Error("Request ID already belongs to a different task.");
    if (entry?.receipt) return entry.receipt;
    if (entry && Date.now() - entry.createdAt >= 23 * 3600000)
      throw Error("Retry window expired. Check OpenBot delivery history before starting new work.");
    entry ??= { digest, agentId: agent, createdAt: Date.now() };
    await writeFile(file, JSON.stringify(entry), { mode: 0o600 });
    const receipt = await automation(
      `/v1/agents/${agent}/messages`,
      { method: "POST", body: { text: message, clientMessageId: id } },
      automationDir,
    );
    const temp = `${file}.tmp`;
    await writeFile(temp, JSON.stringify({ ...entry, receipt: JSON.parse(redact(receipt)) }), { mode: 0o600 });
    await rename(temp, file);
    return receipt;
  } finally {
    await lock.close();
    await rm(lockFile, { force: true });
  }
}
async function readLog(kind) {
  const names = {
    main: ["main", "main.log"],
    providers: ["providers", "providers.log"],
    account: ["account", "account.log"],
    worker1: ["worker1.log"],
    worker2: ["worker2.log"],
  };
  if (!Object.hasOwn(names, kind)) throw Error("Unsupported log name.");
  const root = kind.startsWith("worker") ? stateDir() : process.env.OPENBOT_LOG_DIR || join(defaultDir(), "..", "logs");
  const file = await open(join(root, ...names[kind]), "r");
  try {
    const info = await file.stat();
    if (!info.isFile()) throw Error("Log is not a file.");
    const size = Math.min(info.size, 65536);
    const buffer = Buffer.alloc(size);
    await file.read(buffer, 0, size, info.size - size);
    const raw = buffer.toString("utf8");
    return {
      kind,
      truncated: info.size > size,
      text: redact(info.size > size ? raw.slice(raw.indexOf("\n") + 1) : raw),
    };
  } finally {
    await file.close();
  }
}
async function bindings() {
  const data = JSON.parse(await readFile(join(stateDir(), "agents.json"), "utf8"));
  identifier(data.codexId);
  for (const id of ["worker1", "worker2"]) identifier(data[id]);
  if (new Set(Object.values(data)).size !== 3) throw Error("Agent bindings must name three distinct agents.");
  return data;
}
export async function callTool(name, a = {}, automationDir = defaultDir()) {
  // Register known secrets before every output and send path, also after rotation.
  for (const file of [
    join(automationDir, "token"),
    ...["control.key", "worker1.key", "worker2.key"].map((name) => join(stateDir(), name)),
  ]) {
    try {
      secret((await readPrivate(file)).trim());
    } catch {}
  }
  try {
    secret(JSON.parse(await readPrivate(join(stateDir(), "team.json"))).token);
  } catch {}
  if (!a || typeof a !== "object" || Array.isArray(a)) throw Error("Arguments must be an object.");
  switch (name) {
    case "list_agents":
      return automation("/v1/agents", {}, automationDir);
    case "send_task":
      return sendTask(a, automationDir);
    case "delivery_status":
      return automation(
        `/v1/agents/${identifier(a.agent_id)}/deliveries/${identifier(a.delivery_id)}`,
        {},
        automationDir,
      );
    case "pending_requests":
      return automation(`/v1/agents/${identifier(a.agent_id)}/pending`, {}, automationDir);
    case "connection_status": {
      const result = {
        local: "unavailable",
        team: "unavailable",
        inference: "not-running",
        hostTest: "requires-live-Windows-host",
      };
      try {
        await automation("/v1/agents", {}, automationDir);
        result.local = "connected";
      } catch {}
      try {
        await teamRequest("/v1/agents");
        result.team = "connected";
      } catch {}
      try {
        result.inference = await supervisorCall("status");
      } catch {}
      return result;
    }
    case "list_team_agents":
      return teamRequest("/v1/agents");
    case "list_models":
      return teamRequest("/v1/agents/models");
    case "provider_status":
      return teamRequest("/v1/admin/providers/v8/runtimes/status", {
        method: "POST",
        body: {},
        capability: "providers-v8",
      });
    case "custom_providers":
      return teamRequest("/v1/admin/providers/custom-harness/list", {
        method: "POST",
        body: {},
        capability: "custom-provider-harness-v1",
      });
    case "read_instructions":
      return teamRequest("/v1/admin/agents/instructions", {
        method: "POST",
        body: { agentId: identifier(a.agent_id) },
        capability: "agent-instructions-v1",
      });
    case "save_instructions": {
      if (
        typeof a.text !== "string" ||
        a.text.length > 32000 ||
        typeof a.expected !== "string" ||
        a.expected.length > 256000
      )
        throw Error("Invalid instruction text or expected text.");
      if (redact(a.expected) !== a.expected)
        throw Error("Expected text contains a credential. Edit this file locally instead.");
      return teamRequest("/v1/admin/agents/instructions/save", {
        method: "POST",
        body: { agentId: identifier(a.agent_id), text: redact(a.text), expected: a.expected },
        capability: "agent-instructions-v1",
      });
    }
    case "machine_metrics":
      return teamRequest("/v1/admin/host/machine/metrics", {
        method: "POST",
        body: {},
        capability: "machine-resources-v1",
      });
    case "read_audit":
      return teamRequest("/v1/admin/host/audit", { method: "POST", body: {}, capability: "server-audit-v1" });
    case "set_model": {
      const body = {};
      for (const field of ["provider", "model", "reasoningEffort", "providerAccountId"]) {
        if (a[field] !== undefined) {
          if (typeof a[field] !== "string" || !a[field].trim() || a[field].length > 256)
            throw Error("Invalid model setting.");
          body[field] = a[field];
        }
      }
      if (!Object.keys(body).length) throw Error("No model settings supplied.");
      return automation(`/v1/agents/${identifier(a.agent_id)}/settings`, { method: "POST", body }, automationDir);
    }
    case "read_log": {
      // Register known local credentials before returning any file content.
      try {
        await automation("/v1/agents", {}, automationDir);
      } catch {}
      try {
        const cfg = JSON.parse(await readPrivate(join(stateDir(), "team.json")));
        secret(cfg.token);
      } catch {}
      for (const file of ["control.key", "worker1.key", "worker2.key"]) {
        try {
          secret((await readPrivate(join(stateDir(), file))).trim());
        } catch {}
      }
      return readLog(a.kind);
    }
    case "inference_start":
      await ensureSupervisor();
      return supervisorCall("start");
    case "inference_status":
      return supervisorCall("status");
    case "inference_stop":
      return supervisorCall("stop");
    case "inference_shutdown":
      return supervisorCall("shutdown");
    case "local_tool_smoke":
    case "local_completion": {
      const config = await readConfig();
      const w = config.workers.find((w) => w.id === a.worker_id);
      if (!w) throw Error("Unknown local worker.");
      const key = secret((await readPrivate(join(stateDir(), `${w.id}.key`))).trim());
      const smoke = name === "local_tool_smoke";
      const body = {
        model: w.id,
        messages: [
          {
            role: "user",
            content: smoke
              ? "Call report_test with result ok. This is a harmless tool protocol test."
              : text(a.text, 16000),
          },
        ],
        max_tokens: 512,
        temperature: 0.2,
        stream: false,
      };
      if (smoke) {
        body.tools = [
          {
            type: "function",
            function: {
              name: "report_test",
              description: "Return a test result without external actions.",
              parameters: {
                type: "object",
                properties: { result: { type: "string", enum: ["ok"] } },
                required: ["result"],
                additionalProperties: false,
              },
            },
          },
        ];
        body.tool_choice = { type: "function", function: { name: "report_test" } };
      }
      const result = await jsonRequest(`http://127.0.0.1:${w.port}/v1/chat/completions`, {
        method: "POST",
        token: key,
        timeout: 120000,
        body,
      });
      if (!smoke) return result;
      const calls = result.choices?.[0]?.message?.tool_calls;
      let passed = false;
      try {
        passed =
          calls?.length === 1 &&
          calls[0].type === "function" &&
          calls[0].function.name === "report_test" &&
          JSON.parse(calls[0].function.arguments).result === "ok";
      } catch {}
      return { worker: w.id, passed, scope: "Function-call response only. No external tool was executed." };
    }
    case "dispatch_worker_task":
    case "send_codex_task": {
      const map = await bindings();
      if (name === "dispatch_worker_task" && !["worker1", "worker2"].includes(a.worker_id))
        throw Error("Unknown worker.");
      const agentId = name === "send_codex_task" ? map.codexId : map[a.worker_id];
      const agents = await teamRequest("/v1/agents");
      const agent = agents.find((row) => row.id === agentId);
      if (
        !agent ||
        (name === "send_codex_task" ? agent.provider !== "codex" : !["opencode", "pi"].includes(agent.provider))
      )
        throw Error("Agent provider does not match the configured role.");
      if (name === "dispatch_worker_task" && !agent.model?.startsWith(`local-${a.worker_id}/`))
        throw Error("Worker is not assigned to its local endpoint.");
      return sendTask({ agent_id: agentId, text: a.text, request_id: a.request_id }, automationDir);
    }
    default:
      throw Error("Unsupported tool.");
  }
}
