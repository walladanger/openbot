import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { assertLoopbackBind, SCOPES, startHttpBridge } from "../tools/openbot-support-bridge/server/http-bridge.mjs";

// Deterministic verification for the loopback HTTP support bridge adapter.
// No live OpenBot database, GPU worker, or tunnel is touched.

const root = resolve("tools/openbot-support-bridge");
const execFileAsync = promisify(execFile);
const temporary = await mkdtemp(join(tmpdir(), "openbot-http-bridge-e2e-"));
const support = join(temporary, "support");
const automation = join(temporary, "automation");
const servers = [];
const clients = [];
const bridges = [];
const checks = [];
const pass = (text) => {
  checks.push(text);
  console.log(`ok - ${text}`);
};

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

async function listen(handler) {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  servers.push(server);
  return server;
}

// --- Fixture: fake OpenBot local automation API -------------------------------
const automationToken = "automation-secret-fixture-123456789";
let posts = 0;
let upstreamCancels = 0;
let upstreamCancelStatus = 200;
let deliveryStatus = "completed";
let pendingApprovals = [];
const api = await listen(async (req, res) => {
  if (req.headers.authorization !== `Bearer ${automationToken}`) {
    res.writeHead(401);
    return res.end("{}");
  }
  let raw = "";
  for await (const data of req) raw += data;
  res.setHeader("Content-Type", "application/json");
  if (req.url === "/v1/agents") {
    return res.end(
      JSON.stringify([
        { id: "admin", name: "Support" },
        { id: "codex", name: "Codex" },
      ]),
    );
  }
  if (req.method === "POST" && req.url.endsWith("/messages")) {
    posts++;
    JSON.parse(raw || "{}");
    res.writeHead(202);
    return res.end(
      JSON.stringify({
        messageId: "m",
        deliveries: [{ id: "delivery1", recipientAgentId: "admin", status: "queued" }],
      }),
    );
  }
  if (req.method === "POST" && req.url.endsWith("/cancel")) {
    upstreamCancels++;
    if (upstreamCancelStatus !== 200) {
      res.writeHead(upstreamCancelStatus);
      return res.end("{}");
    }
    return res.end(JSON.stringify({ cancelled: true }));
  }
  if (req.url.includes("/deliveries/")) {
    return res.end(JSON.stringify({ id: "delivery1", status: deliveryStatus, answer: "verified answer" }));
  }
  if (req.url.endsWith("/pending")) {
    return res.end(JSON.stringify({ prompts: [], approvals: pendingApprovals, browserTakeovers: [] }));
  }
  res.end("{}");
});

try {
  restrictWindowsAcl(temporary);
  await mkdir(support, { mode: 0o700 });
  await mkdir(automation, { mode: 0o700 });
  await writeFile(join(automation, "url"), `http://127.0.0.1:${api.address().port}`, { mode: 0o600 });
  await writeFile(join(automation, "token"), automationToken, { mode: 0o600 });

  // Long worker log carrying secrets that must never leave the bridge verbatim.
  const longLog = [
    "boot ok",
    `client token=${automationToken}`,
    "provider key=sk-secretkey1234567890abcdef",
    "working",
  ];
  while (longLog.join("\n").length < 4096) longLog.push("heartbeat line without secrets");
  await writeFile(join(support, "worker1.log"), `${longLog.join("\n")}\n`, { mode: 0o600 });

  const readToken = "bridge-readonly-secret-token-0001";
  const runToken = "bridge-readrun-secret-token-0002";
  const runOnlyToken = "bridge-runonly-secret-token-0003";
  const tokenConfig = [
    { id: "reader", token: readToken, scopes: [SCOPES.READ] },
    { id: "operator", token: runToken, scopes: [SCOPES.READ, SCOPES.RUN] },
    { id: "runner", token: runOnlyToken, scopes: [SCOPES.RUN] },
  ];

  // --- 1. Loopback bind enforcement ------------------------------------------
  for (const invalidHost of ["0.0.0.0", "::", "::1", "localhost", "192.168.1.50", ""]) {
    assert.throws(() => assertLoopbackBind(invalidHost), /Refusing non-loopback bind/);
    await assert.rejects(
      () => startHttpBridge({ host: invalidHost, supportDir: support, automationDir: automation }),
      /Refusing non-loopback bind/,
    );
  }
  const badBindCli = spawn(process.execPath, [join(root, "server/http-bridge.mjs"), "--serve", "--host", "0.0.0.0"], {
    env: { ...process.env, OPENBOT_SUPPORT_DIR: support, OPENBOT_AUTOMATION_DIR: automation },
    stdio: ["ignore", "pipe", "pipe"],
  });
  clients.push(badBindCli);
  const [badBindCode] = await once(badBindCli, "exit");
  assert.notEqual(badBindCode, 0);
  pass("HTTP bridge binds only to 127.0.0.1 and refuses 0.0.0.0, ::, ::1, localhost, and LAN hosts");

  let bridge = await startHttpBridge({
    host: "127.0.0.1",
    port: 0,
    supportDir: support,
    automationDir: automation,
    tokens: tokenConfig,
    maxLogBytes: 1024,
  });
  bridges.push(bridge);

  const bridgeFetch = async (path, { method = "GET", token, body, headers = {} } = {}) => {
    const response = await fetch(`${bridge.origin}${path}`, {
      signal: AbortSignal.timeout(15000),
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const payload = await response.json();
    return { status: response.status, payload };
  };

  // --- 2. Authentication and browser-origin rejection ------------------------
  assert.equal((await bridgeFetch("/v1/status")).status, 401);
  assert.equal((await bridgeFetch("/v1/status", { token: "wrong-token" })).status, 401);
  assert.equal((await bridgeFetch("/v1/status", { token: "bridge-readonly-secret-token-9999" })).status, 401);
  assert.equal(
    (await bridgeFetch("/v1/status", { headers: { Authorization: `Basic ${Buffer.from("a:b").toString("base64")}` } }))
      .status,
    401,
  );
  assert.equal(
    (await bridgeFetch("/v1/status", { token: runToken, headers: { Origin: "https://evil.example" } })).status,
    403,
  );
  pass("HTTP bridge rejects missing, wrong, and non-bearer credentials with 401 and browser Origins with 403");

  // --- 3. Scope isolation and fixed tool allowlist ---------------------------
  const readStatus = await bridgeFetch("/v1/status", { token: readToken });
  assert.equal(readStatus.status, 200);
  assert.equal(readStatus.payload.ok, true);
  assert.equal(readStatus.payload.bind, `127.0.0.1:${bridge.port}`);
  assert.equal(readStatus.payload.connection.local, "connected");
  assert.equal(readStatus.payload.boundaries.approvalBypassAllowed, false);
  assert.equal(readStatus.payload.boundaries.arbitraryShellAllowed, false);

  assert.equal((await bridgeFetch("/v1/status", { token: runOnlyToken })).status, 403);
  assert.equal(
    (
      await bridgeFetch("/v1/tasks", {
        method: "POST",
        token: readToken,
        body: { agentId: "admin", text: "Blocked write", requestId: "blocked-1" },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await bridgeFetch("/v1/tools/send_task", {
        method: "POST",
        token: readToken,
        body: { agent_id: "admin", text: "Blocked tool write", request_id: "blocked-2" },
      })
    ).status,
    403,
  );
  assert.equal(
    (await bridgeFetch("/v1/tools/connection_status", { method: "POST", token: readToken, body: {} })).status,
    200,
  );
  assert.equal(
    (await bridgeFetch("/v1/tools/approve_request", { method: "POST", token: runToken, body: {} })).status,
    404,
  );
  assert.equal((await bridgeFetch("/v1/logs/notakind", { token: readToken })).status, 400);
  pass("HTTP bridge enforces openbot:read vs openbot:run scopes and a fixed tool allowlist");

  // --- 4. Opt-in boundary and idempotent delivery ---------------------------
  const postsBefore = posts;
  const nonOptIn = await bridgeFetch("/v1/tasks", {
    method: "POST",
    token: runToken,
    body: { agentId: "unapproved-agent", text: "Should not send", requestId: "optin-denied-1" },
  });
  assert.equal(nonOptIn.status, 403);
  assert.equal(nonOptIn.payload.error, "agent_not_opted_in");
  assert.equal(posts, postsBefore);

  const firstSend = await bridgeFetch("/v1/tasks", {
    method: "POST",
    token: runToken,
    headers: { "Idempotency-Key": "http-task-1" },
    body: { agentId: "admin", text: "Harmless verification task" },
  });
  assert.equal(firstSend.status, 202);
  assert.equal(firstSend.payload.idempotentReplay, false);
  assert.equal(posts, postsBefore + 1);

  const replaySend = await bridgeFetch("/v1/tasks", {
    method: "POST",
    token: runToken,
    headers: { "Idempotency-Key": "http-task-1" },
    body: { agentId: "admin", text: "Harmless verification task" },
  });
  assert.equal(replaySend.status, 200);
  assert.equal(replaySend.payload.idempotentReplay, true);
  assert.equal(posts, postsBefore + 1);

  const conflictSend = await bridgeFetch("/v1/tasks", {
    method: "POST",
    token: runToken,
    body: { agentId: "admin", text: "Mutated payload with same key", requestId: "http-task-1" },
  });
  assert.equal(conflictSend.status, 409);
  assert.equal(conflictSend.payload.error, "idempotency_conflict");

  const ledger = await readFile(join(support, "requests", "http-task-1.json"), "utf8");
  assert.ok(!ledger.includes("Harmless verification task"));
  const completedTask = await bridgeFetch("/v1/tasks/http-task-1", { token: readToken });
  assert.equal(completedTask.status, 200);
  assert.equal(completedTask.payload.status, "completed");
  assert.equal(completedTask.payload.answer, "verified answer");
  assert.equal((await bridgeFetch("/v1/tasks/http-task-1/cancel", { method: "POST", token: runToken })).status, 409);
  pass("HTTP bridge keeps the local-scripts opt-in boundary, dedupes by idempotency key, and stores no prompt text");

  // --- 5. Reconnect, approval visibility, and cancellation ------------------
  deliveryStatus = "running";
  pendingApprovals = [{ requestId: "apr-1", agentId: "admin", kind: "command", reason: "Needs local approval" }];
  const runningSend = await bridgeFetch("/v1/tasks", {
    method: "POST",
    token: runToken,
    body: { agentId: "admin", text: "Long job [stay-running]", requestId: "http-cancel-1" },
  });
  assert.equal(runningSend.status, 202);
  const postsBeforeReconnect = posts;

  await bridge.close();
  bridges.pop();
  bridge = await startHttpBridge({
    host: "127.0.0.1",
    port: 0,
    supportDir: support,
    automationDir: automation,
    tokens: tokenConfig,
    maxLogBytes: 1024,
  });
  bridges.push(bridge);

  const reconnected = await bridgeFetch("/v1/tasks/http-cancel-1", { token: readToken });
  assert.equal(reconnected.status, 200);
  assert.equal(reconnected.payload.status, "running");
  assert.equal(reconnected.payload.stale, false);
  assert.equal(reconnected.payload.pendingAttention.approvalBypassAllowed, false);
  assert.equal(reconnected.payload.pendingAttention.requiresLocalOpenBotApproval, true);
  assert.equal(posts, postsBeforeReconnect);

  const cancelled = await bridgeFetch("/v1/tasks/http-cancel-1/cancel", { method: "POST", token: runToken });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.payload.cancelled, true);
  assert.equal(cancelled.payload.upstreamCancelled, true);
  assert.equal(upstreamCancels, 1);
  assert.equal((await bridgeFetch("/v1/tasks/http-cancel-1", { token: readToken })).payload.status, "cancelled");
  const replayedCancel = await bridgeFetch("/v1/tasks/http-cancel-1/cancel", { method: "POST", token: runToken });
  assert.equal(replayedCancel.status, 200);
  assert.equal(replayedCancel.payload.idempotentReplay, true);
  assert.equal(replayedCancel.payload.cancellationConfirmed, true);
  assert.equal(upstreamCancels, 1);
  pass("HTTP bridge reconciles state after reconnect, surfaces pending approvals read-only, and cancels idempotently");

  // --- 5b. Cancellation is only reported once upstream confirms -------------
  deliveryStatus = "running";
  const unconfirmedSend = await bridgeFetch("/v1/tasks", {
    method: "POST",
    token: runToken,
    body: { agentId: "admin", text: "Long job [stay-running-2]", requestId: "http-cancel-2" },
  });
  assert.equal(unconfirmedSend.status, 202);
  upstreamCancelStatus = 503;
  const unconfirmed = await bridgeFetch("/v1/tasks/http-cancel-2/cancel", { method: "POST", token: runToken });
  assert.equal(unconfirmed.status, 200);
  assert.equal(unconfirmed.payload.cancelled, false);
  assert.equal(unconfirmed.payload.cancellationConfirmed, false);
  assert.equal(unconfirmed.payload.upstreamCancelled, false);
  assert.equal(unconfirmed.payload.status, "unchanged");

  // The record keeps reconciling with the host instead of pretending to stop.
  const stillLive = await bridgeFetch("/v1/tasks/http-cancel-2", { token: readToken });
  assert.equal(stillLive.status, 200);
  assert.equal(stillLive.payload.status, "running");
  assert.equal(stillLive.payload.cancelledAt, null);

  // A later attempt after the host recovers confirms the cancellation.
  upstreamCancelStatus = 200;
  const confirmedLater = await bridgeFetch("/v1/tasks/http-cancel-2/cancel", { method: "POST", token: runToken });
  assert.equal(confirmedLater.status, 200);
  assert.equal(confirmedLater.payload.cancelled, true);
  assert.equal(confirmedLater.payload.cancellationConfirmed, true);
  assert.equal((await bridgeFetch("/v1/tasks/http-cancel-2", { token: readToken })).payload.status, "cancelled");
  pass("HTTP bridge reports cancellation only when upstream confirms it and keeps reconciling otherwise");

  // --- 6. Bounded, redacted log excerpts ------------------------------------
  const bounded = await bridgeFetch("/v1/logs/worker1?maxBytes=512", { token: readToken });
  assert.equal(bounded.status, 200);
  assert.ok(bounded.payload.byteLength <= 512, JSON.stringify(bounded.payload));
  assert.equal(bounded.payload.truncated, true);
  assert.ok(!bounded.payload.text.includes(automationToken));
  assert.ok(!bounded.payload.text.includes("sk-secretkey1234567890abcdef"));
  assert.equal((await bridgeFetch("/v1/logs/worker1?maxBytes=8", { token: readToken })).status, 400);
  pass("HTTP bridge bounds log excerpts and redacts registered secrets before responding");

  // --- 7. CLI entrypoint ----------------------------------------------------
  const cliBridge = spawn(process.execPath, [join(root, "server/http-bridge.mjs"), "--serve"], {
    env: { ...process.env, OPENBOT_SUPPORT_DIR: support, OPENBOT_AUTOMATION_DIR: automation },
    stdio: ["ignore", "pipe", "pipe"],
  });
  clients.push(cliBridge);
  const cliExit = once(cliBridge, "exit");
  const startupLine = await new Promise((resolveLine, rejectLine) => {
    const rl = createInterface({ input: cliBridge.stdout });
    const timer = setTimeout(() => rejectLine(Error("CLI bridge startup timed out")), 20000);
    rl.once("line", (line) => {
      clearTimeout(timer);
      rl.close();
      resolveLine(JSON.parse(line));
    });
  });
  assert.equal(startupLine.ok, true);
  assert.match(startupLine.origin, /^http:\/\/127\.0\.0\.1:[0-9]+$/);

  // Non-blocking: the fake automation API runs in this process.
  const cliStatus = await execFileAsync(process.execPath, [join(root, "server/http-bridge.mjs"), "status"], {
    env: { ...process.env, OPENBOT_SUPPORT_DIR: support, OPENBOT_AUTOMATION_DIR: automation },
    encoding: "utf8",
    windowsHide: true,
  });
  const cliStatusPayload = JSON.parse(cliStatus.stdout);
  assert.equal(cliStatusPayload.ok, true);
  assert.equal(cliStatusPayload.boundaries.approvalBypassAllowed, false);
  await execFileAsync(process.execPath, [join(root, "server/http-bridge.mjs"), "shutdown"], {
    env: { ...process.env, OPENBOT_SUPPORT_DIR: support, OPENBOT_AUTOMATION_DIR: automation },
    encoding: "utf8",
    windowsHide: true,
  });
  await cliExit;
  pass("HTTP bridge CLI serves, reports status, and shuts down with owner-only key provisioning");
} finally {
  for (const activeBridge of bridges) await activeBridge.close().catch(() => {});
  for (const client of clients) if (client.exitCode === null) client.kill();
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise((resolveClose) => server.close(resolveClose));
  }
  if (process.env.E2E_KEEP) console.error("kept fixture dir:", temporary);
  else await rm(temporary, { recursive: true, force: true });
}

await mkdir(".openbot-build", { recursive: true });
const report = {
  passed: true,
  date: new Date().toISOString(),
  platform: process.platform,
  checks,
  limitations: [
    "Authenticated loopback HTTP bridge verified against a deterministic local automation fixture; the live OpenBot database is untouched by design.",
    "External cellular/mobile end-to-end verification requires a live paired device round-trip through a remote tunnel.",
  ],
};
await writeFile(".openbot-build/openbot-http-bridge-e2e.json", JSON.stringify(report, null, 2));
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
process.exit(0);
