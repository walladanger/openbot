import { createHash, timingSafeEqual } from "node:crypto";
import { open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { callTool, defaultDir } from "./bridge.mjs";
import {
  ensureKey,
  identifier,
  jsonRequest,
  origin,
  privateDir,
  readPrivate,
  redact,
  secret,
  stateDir,
} from "./common.mjs";

export const LOOPBACK_HOST = "127.0.0.1";
export const SCOPES = Object.freeze({
  READ: "openbot:read",
  RUN: "openbot:run",
});

const READ_TOOLS = new Set([
  "connection_status",
  "list_agents",
  "delivery_status",
  "pending_requests",
  "list_team_agents",
  "list_models",
  "provider_status",
  "custom_providers",
  "read_instructions",
  "machine_metrics",
  "read_audit",
  "read_log",
  "inference_status",
]);

const RUN_TOOLS = new Set([
  "send_task",
  "save_instructions",
  "set_model",
  "inference_start",
  "inference_stop",
  "inference_shutdown",
  "local_tool_smoke",
  "local_completion",
  "dispatch_worker_task",
  "send_codex_task",
]);

const LOG_KINDS = new Set(["main", "providers", "account", "worker1", "worker2"]);

export function assertLoopbackBind(host) {
  if (typeof host !== "string" || host !== LOOPBACK_HOST) {
    throw Error("Refusing non-loopback bind: HTTP bridge must bind strictly to 127.0.0.1.");
  }
  return LOOPBACK_HOST;
}

function sha256Buffer(value) {
  return createHash("sha256").update(value, "utf8").digest();
}

function normalizeTokenEntries(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw Error("At least one HTTP bridge bearer token must be configured.");
  }
  return entries.map((entry, index) => {
    if (!entry || typeof entry !== "object") throw Error("Invalid token entry.");
    const rawToken = secret(entry.token);
    const id = entry.id ? identifier(entry.id) : `token-${index + 1}`;
    const scopes = new Set(Array.isArray(entry.scopes) ? entry.scopes : [SCOPES.READ, SCOPES.RUN]);
    for (const scope of scopes) {
      if (scope !== SCOPES.READ && scope !== SCOPES.RUN) {
        throw Error(`Unsupported HTTP bridge scope: ${scope}`);
      }
    }
    return {
      id,
      digest: sha256Buffer(rawToken),
      scopes,
    };
  });
}

async function loadBridgeTokens(supportDir, explicitTokens) {
  if (explicitTokens !== undefined) {
    return normalizeTokenEntries(explicitTokens);
  }
  try {
    const authConfig = JSON.parse(await readPrivate(join(supportDir, "http-bridge-auth.json")));
    return normalizeTokenEntries(authConfig.tokens);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  await privateDir(supportDir);
  const fullToken = await ensureKey(join(supportDir, "http-bridge.key"));
  const entries = [{ id: "local-admin", token: fullToken, scopes: [SCOPES.READ, SCOPES.RUN] }];
  try {
    const readOnlyToken = (await readPrivate(join(supportDir, "http-bridge-read.key"))).trim();
    entries.push({ id: "local-reader", token: readOnlyToken, scopes: [SCOPES.READ] });
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  return normalizeTokenEntries(entries);
}

async function registerLocalSecrets(supportDir, automationDir) {
  for (const file of [
    join(automationDir, "token"),
    ...["control.key", "worker1.key", "worker2.key", "http-bridge.key", "http-bridge-read.key"].map((name) =>
      join(supportDir, name),
    ),
  ]) {
    try {
      secret((await readPrivate(file)).trim());
    } catch {}
  }
  try {
    secret(JSON.parse(await readPrivate(join(supportDir, "team.json"))).token);
  } catch {}
}

function authenticateBearer(headerValue, compiledTokens) {
  if (typeof headerValue !== "string") return null;
  const match = /^Bearer\s+([^\s]+)$/i.exec(headerValue.trim());
  if (!match || match[1].length > 512) return null;
  const candidateDigest = sha256Buffer(match[1]);
  let matched = null;
  for (const entry of compiledTokens) {
    if (timingSafeEqual(candidateDigest, entry.digest)) {
      matched = entry;
    }
  }
  return matched;
}

function truncateUtf8Head(value, maxBytes) {
  const redacted = redact(value);
  if (Buffer.byteLength(redacted, "utf8") <= maxBytes) {
    return { text: redacted, truncated: false };
  }
  const buf = Buffer.from(redacted, "utf8");
  let end = maxBytes;
  while (end > 0 && (buf[end] & 0xc0) === 0x80) end--;
  return { text: redact(buf.subarray(0, end).toString("utf8")), truncated: true };
}

function truncateUtf8Tail(value, maxBytes) {
  const redacted = redact(value);
  if (Buffer.byteLength(redacted, "utf8") <= maxBytes) {
    return { text: redacted, truncated: false };
  }
  const buf = Buffer.from(redacted, "utf8");
  let start = buf.length - maxBytes;
  while (start < buf.length && (buf[start] & 0xc0) === 0x80) start++;
  const sliced = buf.subarray(start).toString("utf8");
  const newline = sliced.indexOf("\n");
  const clean = newline >= 0 && newline + 1 < sliced.length ? sliced.slice(newline + 1) : sliced;
  return { text: redact(clean), truncated: true };
}

async function readJsonBody(req, maxBytes = 32768) {
  const contentType = req.headers["content-type"] || "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    const err = Error("Content-Type must be application/json.");
    err.statusCode = 415;
    err.errorCode = "unsupported_media_type";
    throw err;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      const err = Error(`Request body exceeds ${maxBytes} bytes.`);
      err.statusCode = 413;
      err.errorCode = "payload_too_large";
      throw err;
    }
    chunks.push(Buffer.from(chunk));
  }
  if (size === 0) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw Error("Body must be a JSON object.");
    }
    return parsed;
  } catch {
    const err = Error("Invalid JSON object body.");
    err.statusCode = 400;
    err.errorCode = "bad_request";
    throw err;
  }
}

async function readTaskRecord(supportDir, taskId) {
  const file = join(supportDir, "requests", `${identifier(taskId)}.json`);
  try {
    return { file, entry: JSON.parse(await readFile(file, "utf8")) };
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw Error("Task record cannot be read.");
  }
}

async function tryUpstreamCancel(automationDir, agentId, deliveryId) {
  if (!deliveryId) return false;
  let base;
  let token;
  try {
    base = origin(await readFile(join(automationDir, "url"), "utf8"));
    token = secret((await readPrivate(join(automationDir, "token"))).trim());
  } catch {
    return false;
  }
  try {
    const response = await fetch(
      `${base}/v1/agents/${identifier(agentId)}/deliveries/${identifier(deliveryId)}/cancel`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: "{}",
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      },
    );
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

export async function startHttpBridge(options = {}) {
  const host = assertLoopbackBind(options.host ?? process.env.OPENBOT_HTTP_BRIDGE_HOST ?? LOOPBACK_HOST);
  const requestedPort = Number(options.port ?? process.env.OPENBOT_HTTP_BRIDGE_PORT ?? 0);
  if (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535) {
    throw Error("Invalid HTTP bridge port.");
  }
  const supportDir = options.supportDir ?? stateDir();
  const automationDir = options.automationDir ?? defaultDir();
  const maxLogBytes = Math.min(Math.max(Number(options.maxLogBytes ?? 16384), 64), 65536);
  const maxOutputBytes = Math.min(Math.max(Number(options.maxOutputBytes ?? 32768), 256), 65536);

  await privateDir(supportDir);
  const compiledTokens = await loadBridgeTokens(supportDir, options.tokens);

  const runWithDirs = async (fn) => {
    const previousSupport = process.env.OPENBOT_SUPPORT_DIR;
    process.env.OPENBOT_SUPPORT_DIR = supportDir;
    try {
      return await fn();
    } finally {
      if (previousSupport === undefined) delete process.env.OPENBOT_SUPPORT_DIR;
      else process.env.OPENBOT_SUPPORT_DIR = previousSupport;
    }
  };

  let boundPort = requestedPort;
  const server = createServer(async (req, res) => {
    await registerLocalSecrets(supportDir, automationDir);
    const send = (statusCode, payload) => {
      const serialized = redact(JSON.stringify(payload));
      res.writeHead(statusCode, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(serialized);
    };

    if (req.headers.origin) {
      return send(403, {
        error: "forbidden_origin",
        message: "Browser Origin headers are not permitted on loopback bridge.",
      });
    }
    if (req.headers.host !== `${LOOPBACK_HOST}:${boundPort}`) {
      return send(403, {
        error: "forbidden_host",
        message: "Host header must match loopback listener.",
      });
    }
    if (req.socket?.remoteAddress && req.socket.remoteAddress !== LOOPBACK_HOST) {
      return send(403, {
        error: "forbidden_remote",
        message: "Only IPv4 loopback connections are permitted.",
      });
    }

    const principal = authenticateBearer(req.headers.authorization, compiledTokens);
    if (!principal) {
      return send(401, {
        error: "unauthorized",
        message: "Valid bearer token required.",
      });
    }

    const requireScope = (scope) => {
      if (!principal.scopes.has(scope)) {
        send(403, {
          error: "forbidden_scope",
          message: `Missing required scope: ${scope}`,
          requiredScope: scope,
        });
        return false;
      }
      return true;
    };

    const parsedUrl = new URL(req.url || "/", `http://${LOOPBACK_HOST}:${boundPort}`);
    const pathname = parsedUrl.pathname;
    const method = req.method || "GET";

    try {
      if (method === "GET" && (pathname === "/v1/status" || pathname === "/v1/health")) {
        if (!requireScope(SCOPES.READ)) return;
        const connection = await runWithDirs(() => callTool("connection_status", {}, automationDir));
        let agents = [];
        if (connection.local === "connected") {
          try {
            const rawAgents = await runWithDirs(() => callTool("list_agents", {}, automationDir));
            if (Array.isArray(rawAgents)) {
              agents = rawAgents.map((agent) => ({
                id: agent.id,
                name: agent.name,
                optedIn: true,
              }));
            }
          } catch {}
        }
        return send(200, {
          ok: true,
          version: "0.2.0",
          bind: `${LOOPBACK_HOST}:${boundPort}`,
          principalId: principal.id,
          connection,
          agents,
          boundaries: {
            localScriptsOptInRequired: true,
            approvalBypassAllowed: false,
            arbitraryShellAllowed: false,
          },
        });
      }

      if (method === "GET" && pathname === "/v1/agents") {
        if (!requireScope(SCOPES.READ)) return;
        const agents = await runWithDirs(() => callTool("list_agents", {}, automationDir));
        return send(200, { agents });
      }

      if (method === "POST" && pathname === "/v1/tasks") {
        if (!requireScope(SCOPES.RUN)) return;
        const body = await readJsonBody(req);
        const rawAgentId = body.agentId ?? body.agent_id;
        const rawText = body.text;
        const bodyRequestId = body.requestId ?? body.request_id;
        const headerIdempotency = req.headers["idempotency-key"];
        if (
          typeof headerIdempotency === "string" &&
          bodyRequestId !== undefined &&
          headerIdempotency.trim() !== bodyRequestId
        ) {
          return send(400, {
            error: "idempotency_mismatch",
            message: "Idempotency-Key header must match requestId.",
          });
        }
        const rawRequestId =
          bodyRequestId ?? (typeof headerIdempotency === "string" ? headerIdempotency.trim() : undefined);
        let agentId;
        let requestId;
        try {
          agentId = identifier(rawAgentId);
          requestId = identifier(rawRequestId);
        } catch {
          return send(400, {
            error: "bad_request",
            message: "Valid agentId and requestId (or Idempotency-Key) are required.",
          });
        }
        if (typeof rawText !== "string" || !rawText.trim() || Buffer.byteLength(rawText, "utf8") > 24000) {
          return send(400, {
            error: "bad_request",
            message: "Task text must be a non-empty string up to 24000 UTF-8 bytes.",
          });
        }

        const cleanText = redact(rawText);
        const digest = createHash("sha256").update(`${agentId}\0${cleanText}`).digest("hex");
        const existingRecord = await readTaskRecord(supportDir, requestId);
        if (existingRecord) {
          const { entry } = existingRecord;
          if (entry.digest !== digest) {
            return send(409, {
              error: "idempotency_conflict",
              message: "Request ID already belongs to a different task.",
            });
          }
          if (entry.cancelledAt) {
            return send(409, {
              error: "task_cancelled",
              taskId: requestId,
              agentId: entry.agentId,
              status: "cancelled",
              cancelledAt: entry.cancelledAt,
            });
          }
          if (entry.receipt) {
            const delivery = entry.receipt?.deliveries?.[0];
            return send(200, {
              taskId: requestId,
              agentId,
              deliveryId: delivery?.id ?? null,
              status: delivery?.status ?? "queued",
              idempotentReplay: true,
              receipt: entry.receipt,
            });
          }
        }

        const optedInAgents = await runWithDirs(() => callTool("list_agents", {}, automationDir));
        if (!Array.isArray(optedInAgents) || !optedInAgents.some((row) => row.id === agentId)) {
          return send(403, {
            error: "agent_not_opted_in",
            message: "Target agent does not have Local scripts enabled.",
          });
        }

        const receipt = await runWithDirs(() =>
          callTool("send_task", { agent_id: agentId, text: rawText, request_id: requestId }, automationDir),
        );
        const delivery = receipt?.deliveries?.[0];
        return send(202, {
          taskId: requestId,
          agentId,
          deliveryId: delivery?.id ?? null,
          status: delivery?.status ?? "queued",
          idempotentReplay: false,
          receipt,
        });
      }

      const taskCancelMatch = /^\/v1\/tasks\/([A-Za-z0-9_-]{1,128})\/cancel$/.exec(pathname);
      if (method === "POST" && taskCancelMatch) {
        if (!requireScope(SCOPES.RUN)) return;
        const taskId = identifier(taskCancelMatch[1]);
        const record = await readTaskRecord(supportDir, taskId);
        if (!record) {
          return send(404, { error: "not_found", message: "Unknown task ID." });
        }
        const { file, entry } = record;
        const deliveryId = entry.receipt?.deliveries?.[0]?.id ?? null;
        if (entry.cancelledAt) {
          return send(200, {
            taskId,
            agentId: entry.agentId,
            deliveryId,
            cancelled: true,
            cancellationConfirmed: Boolean(entry.upstreamCancelled),
            upstreamCancelled: Boolean(entry.upstreamCancelled),
            status: "cancelled",
            cancelledAt: entry.cancelledAt,
            idempotentReplay: true,
          });
        }

        if (deliveryId) {
          try {
            const live = await runWithDirs(() =>
              callTool("delivery_status", { agent_id: entry.agentId, delivery_id: deliveryId }, automationDir),
            );
            if (live?.status === "completed") {
              return send(409, {
                error: "already_completed",
                taskId,
                status: "completed",
                message: "Completed delivery cannot be cancelled.",
              });
            }
          } catch {}
        }

        const lockFile = join(supportDir, "requests", `${taskId}.lock`);
        let lock;
        try {
          lock = await open(lockFile, "wx", 0o600);
        } catch {
          return send(409, { error: "task_busy", message: "Task record is currently locked." });
        }
        try {
          const upstreamCancelled = await tryUpstreamCancel(automationDir, entry.agentId, deliveryId);
          if (!upstreamCancelled) {
            // Never claim a cancellation the host did not confirm. The record
            // is left untouched so live status keeps reconciling and a later
            // retry can still cancel the running delivery.
            return send(200, {
              taskId,
              agentId: entry.agentId,
              deliveryId,
              cancelled: false,
              cancellationConfirmed: false,
              upstreamCancelled: false,
              status: "unchanged",
              message: "Upstream did not confirm cancellation; the task may still be running.",
              idempotentReplay: false,
            });
          }
          const cancelledAt = new Date().toISOString();
          const updated = {
            ...entry,
            cancelledAt,
            upstreamCancelled: true,
          };
          const temp = `${file}.cancel.tmp`;
          await writeFile(temp, JSON.stringify(updated), { mode: 0o600 });
          await rename(temp, file);
          return send(200, {
            taskId,
            agentId: entry.agentId,
            deliveryId,
            cancelled: true,
            cancellationConfirmed: true,
            upstreamCancelled: true,
            status: "cancelled",
            cancelledAt,
            idempotentReplay: false,
          });
        } finally {
          await lock.close();
          await rm(lockFile, { force: true });
        }
      }

      const taskGetMatch = /^\/v1\/tasks\/([A-Za-z0-9_-]{1,128})$/.exec(pathname);
      if (method === "GET" && taskGetMatch) {
        if (!requireScope(SCOPES.READ)) return;
        const taskId = identifier(taskGetMatch[1]);
        const record = await readTaskRecord(supportDir, taskId);
        if (!record) {
          return send(404, { error: "not_found", message: "Unknown task ID." });
        }
        const { entry } = record;
        const deliveryId = entry.receipt?.deliveries?.[0]?.id ?? null;
        let status = entry.cancelledAt ? "cancelled" : (entry.receipt?.deliveries?.[0]?.status ?? "queued");
        let answer = null;
        let answerTruncated = false;
        let stale = false;
        let pendingAttention = null;

        if (deliveryId && !entry.cancelledAt) {
          try {
            const live = await runWithDirs(() =>
              callTool("delivery_status", { agent_id: entry.agentId, delivery_id: deliveryId }, automationDir),
            );
            if (typeof live?.status === "string") status = live.status;
            if (typeof live?.answer === "string") {
              const bounded = truncateUtf8Head(live.answer, maxOutputBytes);
              answer = bounded.text;
              answerTruncated = bounded.truncated;
            }
          } catch {
            stale = true;
          }
        }

        if (!entry.cancelledAt && status !== "completed") {
          try {
            const pending = await runWithDirs(() =>
              callTool("pending_requests", { agent_id: entry.agentId }, automationDir),
            );
            const promptsCount = Array.isArray(pending?.prompts) ? pending.prompts.length : 0;
            const approvalsCount = Array.isArray(pending?.approvals) ? pending.approvals.length : 0;
            const browserTakeoversCount = Array.isArray(pending?.browserTakeovers)
              ? pending.browserTakeovers.length
              : 0;
            if (promptsCount > 0 || approvalsCount > 0 || browserTakeoversCount > 0) {
              pendingAttention = {
                promptsCount,
                approvalsCount,
                browserTakeoversCount,
                approvalBypassAllowed: false,
                requiresLocalOpenBotApproval: true,
              };
            }
          } catch {}
        }

        return send(200, {
          taskId,
          agentId: entry.agentId,
          deliveryId,
          status,
          stale,
          answer,
          answerTruncated,
          cancelledAt: entry.cancelledAt ?? null,
          pendingAttention,
          receipt: entry.receipt ?? null,
        });
      }

      const logMatch = /^\/v1\/logs\/([A-Za-z0-9_-]{1,32})$/.exec(pathname);
      if (method === "GET" && logMatch) {
        if (!requireScope(SCOPES.READ)) return;
        const kind = logMatch[1];
        if (!LOG_KINDS.has(kind)) {
          return send(400, { error: "bad_request", message: "Unsupported log category." });
        }
        const queryMax = parsedUrl.searchParams.get("maxBytes");
        let limit = maxLogBytes;
        if (queryMax !== null) {
          const parsed = Number(queryMax);
          if (!Number.isInteger(parsed) || parsed < 64 || parsed > 65536) {
            return send(400, { error: "bad_request", message: "maxBytes must be an integer between 64 and 65536." });
          }
          limit = Math.min(parsed, maxLogBytes);
        }
        const logs = await runWithDirs(() => callTool("read_log", { kind }, automationDir));
        const bounded = truncateUtf8Tail(typeof logs?.text === "string" ? logs.text : "", limit);
        return send(200, {
          kind,
          maxBytes: limit,
          truncated: Boolean(logs?.truncated) || bounded.truncated,
          byteLength: Buffer.byteLength(bounded.text, "utf8"),
          text: bounded.text,
        });
      }

      const toolMatch = /^\/v1\/tools\/([A-Za-z0-9_-]{1,64})$/.exec(pathname);
      if (method === "POST" && toolMatch) {
        const toolName = toolMatch[1];
        if (READ_TOOLS.has(toolName)) {
          if (!requireScope(SCOPES.READ)) return;
        } else if (RUN_TOOLS.has(toolName)) {
          if (!requireScope(SCOPES.RUN)) return;
        } else {
          return send(404, {
            error: "unsupported_tool",
            message: "Tool is not in the fixed bridge allowlist.",
          });
        }
        const args = await readJsonBody(req);
        const rawResult = await runWithDirs(() => callTool(toolName, args, automationDir));
        const serializedResult = redact(JSON.stringify(rawResult));
        if (Buffer.byteLength(serializedResult, "utf8") > maxOutputBytes) {
          const bounded = truncateUtf8Head(serializedResult, maxOutputBytes);
          return send(200, {
            tool: toolName,
            truncated: true,
            resultText: bounded.text,
          });
        }
        return send(200, {
          tool: toolName,
          truncated: false,
          result: JSON.parse(serializedResult),
        });
      }

      if (method === "POST" && pathname === "/v1/shutdown") {
        if (!requireScope(SCOPES.RUN)) return;
        res.setHeader("Connection", "close");
        send(200, { ok: true, stopping: true });
        setImmediate(() => {
          // A served CLI must terminate after a remote shutdown request even if a
          // lingering keep-alive socket delays server.close().
          if (options.exitOnShutdown) {
            setTimeout(() => process.exit(0), 250).unref?.();
          }
          void close().finally(() => {
            if (options.exitOnShutdown) process.exit(0);
          });
        });
        return;
      }

      return send(404, { error: "not_found", message: "Unknown route." });
    } catch (error) {
      const statusCode = Number.isInteger(error?.statusCode) ? error.statusCode : 502;
      const errorCode = typeof error?.errorCode === "string" ? error.errorCode : "bridge_error";
      return send(statusCode, {
        error: errorCode,
        message: redact(error instanceof Error ? error.message : "Bridge operation failed."),
      });
    }
  });

  server.requestTimeout = 30000;
  server.headersTimeout = 5000;

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(requestedPort, host, resolve);
  });
  const addr = server.address();
  boundPort = typeof addr === "object" && addr ? addr.port : requestedPort;
  const bridgeOrigin = `http://${LOOPBACK_HOST}:${boundPort}`;

  if (options.writeRecord !== false) {
    const temp = join(supportDir, `http-bridge.${process.pid}.tmp`);
    await writeFile(temp, JSON.stringify({ origin: bridgeOrigin, pid: process.pid, version: "0.2.0" }, null, 2), {
      mode: 0o600,
    });
    await rename(temp, join(supportDir, "http-bridge.json"));
  }

  const close = async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(() => resolve()));
    if (options.writeRecord !== false) {
      await rm(join(supportDir, "http-bridge.json"), { force: true }).catch(() => {});
    }
  };

  return {
    server,
    host: LOOPBACK_HOST,
    port: boundPort,
    origin: bridgeOrigin,
    close,
  };
}

function parseCliFlag(args, flag, fallback) {
  const index = args.indexOf(flag);
  if (index < 0 || index + 1 >= args.length) return fallback;
  return args[index + 1];
}

async function runCli() {
  const args = process.argv.slice(2);
  const command = args[0] || "--serve";
  const dir = stateDir();

  if (command === "--serve" || command === "serve") {
    const host = parseCliFlag(args, "--host", process.env.OPENBOT_HTTP_BRIDGE_HOST ?? LOOPBACK_HOST);
    const port = Number(parseCliFlag(args, "--port", process.env.OPENBOT_HTTP_BRIDGE_PORT ?? "0"));
    const started = await startHttpBridge({ host, port, supportDir: dir, writeRecord: true, exitOnShutdown: true });
    const stop = () => {
      setTimeout(() => process.exit(0), 250).unref?.();
      void started.close().finally(() => process.exit(0));
    };
    process.on("SIGTERM", stop);
    process.on("SIGINT", stop);
    process.stdout.write(`${JSON.stringify({ ok: true, origin: started.origin, version: "0.2.0" })}\n`);
    return;
  }

  if (command === "status" || command === "shutdown") {
    const record = JSON.parse(await readFile(join(dir, "http-bridge.json"), "utf8"));
    const key = secret((await readPrivate(join(dir, "http-bridge.key"))).trim());
    const path = command === "status" ? "/v1/status" : "/v1/shutdown";
    const method = command === "status" ? "GET" : "POST";
    const result = await jsonRequest(`${origin(record.origin)}${path}`, {
      method,
      token: key,
      ...(method === "POST" ? { body: {} } : {}),
      timeout: 10000,
    });
    process.stdout.write(`${redact(JSON.stringify(result, null, 2))}\n`);
    return;
  }

  throw Error("Use --serve [--host 127.0.0.1] [--port <port>], status, or shutdown.");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  runCli().catch((error) => {
    process.stderr.write(`${redact(error instanceof Error ? error.message : String(error))}\n`);
    process.exitCode = 1;
    process.exit(1);
  });
}
