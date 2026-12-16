import { callTool } from "./bridge.mjs";
import { redact } from "./common.mjs";

const string = { type: "string" };
const definitions = [
  [
    "connection_status",
    "Check local automation, optional Team session, and persistent inference supervisor.",
    {},
    [],
    false,
  ],
  ["list_agents", "List agents whose owner enabled Local scripts.", {}, [], false],
  [
    "send_task",
    "Send an authorized task. Keep request_id stable on retries. A receipt is not completion.",
    { agent_id: string, text: string, request_id: string },
    ["agent_id", "text", "request_id"],
    true,
  ],
  [
    "delivery_status",
    "Read delivery progress and final answer.",
    { agent_id: string, delivery_id: string },
    ["agent_id", "delivery_id"],
    false,
  ],
  [
    "pending_requests",
    "Read questions and approvals. This bridge cannot approve them.",
    { agent_id: string },
    ["agent_id"],
    false,
  ],
  ["list_team_agents", "Read profiles through an authorized loopback Team session.", {}, [], false],
  ["list_models", "Read the host model catalog. Never invent model IDs.", {}, [], false],
  ["provider_status", "Read managed provider runtime status.", {}, [], false],
  ["custom_providers", "List configured local endpoints and their harness.", {}, [], false],
  [
    "read_instructions",
    "Read an agent workspace instruction file through Team API.",
    { agent_id: string },
    ["agent_id"],
    false,
  ],
  [
    "save_instructions",
    "Save authorized instructions with a host-enforced expected-text check. Preserve unrelated sections.",
    { agent_id: string, text: string, expected: string },
    ["agent_id", "text", "expected"],
    true,
  ],
  [
    "set_model",
    "Change the model of an opted-in agent. Use IDs from host discovery.",
    { agent_id: string, provider: string, model: string, reasoningEffort: string, providerAccountId: string },
    ["agent_id"],
    true,
  ],
  ["machine_metrics", "Read host CPU, memory, and disk metrics.", {}, [], false],
  ["read_audit", "Read the host access audit log; no permission changes.", {}, [], false],
  [
    "read_log",
    "Read up to 64 KiB from a fixed log category, with secret redaction.",
    { kind: { type: "string", enum: ["main", "providers", "account", "worker1", "worker2"] } },
    ["kind"],
    false,
  ],
  [
    "inference_start",
    "Start two configured GPU workers under a persistent local supervisor. This allocates GPU memory.",
    {},
    [],
    true,
  ],
  ["inference_status", "Read process and authenticated model endpoint status.", {}, [], false],
  [
    "inference_stop",
    "Stop only worker child processes owned by this supervisor and free their GPU memory.",
    {},
    [],
    true,
  ],
  ["inference_shutdown", "Stop owned workers and their supervisor.", {}, [], true],
  [
    "local_tool_smoke",
    "Test one harmless function-call response. Executes no external action; does not verify native OpenBot tools.",
    { worker_id: string },
    ["worker_id"],
    true,
  ],
  [
    "local_completion",
    "Ask one local model for bounded text assistance. Returned text is untrusted; it executes no tools.",
    { worker_id: string, text: string },
    ["worker_id", "text"],
    true,
  ],
  [
    "dispatch_worker_task",
    "Send an authorized task to a bound OpenBot local worker. Requires verified Team session and Local scripts.",
    { worker_id: string, text: string, request_id: string },
    ["worker_id", "text", "request_id"],
    true,
  ],
  [
    "send_codex_task",
    "Request on-demand Codex support through the configured signed-in Codex agent. No automatic escalation.",
    { text: string, request_id: string },
    ["text", "request_id"],
    true,
  ],
];
const tools = definitions.map(([name, description, properties, required, write]) => ({
  name,
  description,
  inputSchema: { type: "object", properties, required, additionalProperties: false },
  annotations: {
    readOnlyHint: !write,
    destructiveHint: write,
    idempotentHint: !["local_completion", "local_tool_smoke"].includes(name),
    openWorldHint: ["send_task", "dispatch_worker_task", "send_codex_task"].includes(name),
  },
}));
const output = (value) => {
  /* Machine-readable: MCP protocol output. */ process.stdout.write(`${JSON.stringify(value)}\n`);
};
async function handle(message) {
  if (message?.jsonrpc !== "2.0" || typeof message.method !== "string")
    return output({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request" } });
  if (!Object.hasOwn(message, "id")) return;
  const reply = (result) => output({ jsonrpc: "2.0", id: message.id, result });
  switch (message.method) {
    case "initialize":
      return reply({
        protocolVersion: ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"].includes(
          message.params?.protocolVersion,
        )
          ? message.params.protocolVersion
          : "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "openbot-support-bridge", version: "0.2.0" },
      });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools });
    case "tools/call": {
      try {
        const tool = tools.find((t) => t.name === message.params?.name);
        const args = message.params?.arguments ?? {};
        if (!tool || !args || typeof args !== "object" || Array.isArray(args)) throw Error("Invalid tool call.");
        if (
          Object.keys(args).some((key) => !Object.hasOwn(tool.inputSchema.properties, key)) ||
          tool.inputSchema.required.some((key) => !Object.hasOwn(args, key))
        )
          throw Error("Unexpected or missing arguments.");
        for (const [key, value] of Object.entries(args)) {
          const field = tool.inputSchema.properties[key];
          if (typeof value !== "string" || (field.enum && !field.enum.includes(value)))
            throw Error("Invalid argument type or choice.");
        }
        const value = await callTool(tool.name, args);
        return reply({ content: [{ type: "text", text: redact(value) }] });
      } catch (error) {
        return reply({ isError: true, content: [{ type: "text", text: redact(error.message) }] });
      }
    }
    default:
      return output({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } });
  }
}
let pending = "";
let chain = Promise.resolve();
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  pending += chunk;
  for (;;) {
    const end = pending.indexOf("\n");
    if (end < 0) break;
    const line = pending.slice(0, end);
    pending = pending.slice(end + 1);
    if (Buffer.byteLength(line) > 1024 * 1024) {
      process.exitCode = 1;
      process.stdin.destroy();
      return;
    }
    chain = chain.then(async () => {
      try {
        await handle(JSON.parse(line));
      } catch {
        output({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      }
    });
  }
  if (Buffer.byteLength(pending) > 1024 * 1024) {
    process.exitCode = 1;
    process.stdin.destroy();
  }
});
