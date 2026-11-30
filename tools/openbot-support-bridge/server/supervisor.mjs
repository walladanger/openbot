import { spawn } from "node:child_process";
import { timingSafeEqual } from "node:crypto";
import { appendFile, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ensureKey,
  jsonRequest,
  origin,
  privateDir,
  readConfig,
  readPrivate,
  redact,
  secret,
  stateDir,
} from "./common.mjs";

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function supervisorCall(action, dir = stateDir()) {
  const record = JSON.parse(await readFile(join(dir, "supervisor.json"), "utf8"));
  const key = secret((await readPrivate(join(dir, "control.key"))).trim());
  return jsonRequest(`${origin(record.origin)}/${action}`, { method: "POST", token: key, body: {}, timeout: 20000 });
}
export async function ensureSupervisor(dir = stateDir()) {
  await privateDir(dir);
  try {
    await supervisorCall("status", dir);
    return;
  } catch {
    /* Reconnect without PID-based process control. */
  }
  let lock;
  try {
    lock = await (await import("node:fs/promises")).open(join(dir, "startup.lock"), "wx", 0o600);
  } catch {
    throw Error("Supervisor startup is locked. Check for an active start before removing startup.lock.");
  }
  try {
    // A caller can have completed startup before this caller obtained the lock.
    try {
      await supervisorCall("status", dir);
      return;
    } catch {}
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "--serve"], {
      detached: true,
      windowsHide: true,
      stdio: "ignore",
      env: { ...process.env, OPENBOT_SUPPORT_DIR: dir },
    });
    child.on("error", () => {});
    child.unref();
    for (let n = 0; n < 100; n++) {
      try {
        await supervisorCall("status", dir);
        return;
      } catch {
        await pause(50);
      }
    }
    throw Error("Supervisor did not start. Check inference.json and directory permissions.");
  } finally {
    await lock.close();
    await rm(join(dir, "startup.lock"), { force: true });
  }
}

async function serve() {
  const dir = stateDir();
  await privateDir(dir);
  const config = await readConfig(dir);
  const controlKey = await ensureKey(join(dir, "control.key"));
  const rows = new Map();
  for (const w of config.workers)
    rows.set(w.id, {
      worker: w,
      child: null,
      state: "stopped",
      code: null,
      key: await ensureKey(join(dir, `${w.id}.key`)),
      logs: Promise.resolve(),
    });
  let operations = Promise.resolve();
  const serial = (fn) => {
    const next = operations.then(fn);
    operations = next.catch(() => {});
    return next;
  };
  async function log(row, line) {
    const file = join(dir, `${row.worker.id}.log`);
    row.logs = row.logs
      .then(async () => {
        if ((await stat(file).catch(() => ({ size: 0 }))).size > 1024 * 1024)
          await rename(file, `${file}.1`).catch(() => {});
        await appendFile(file, `${new Date().toISOString()} ${redact(line).slice(0, 8192)}\n`, { mode: 0o600 });
      })
      .catch(() => {});
    await row.logs;
  }
  function capture(row, stream) {
    let buffer = "";
    let dropping = false;
    stream.setEncoding("utf8");
    stream.on("data", (part) => {
      buffer += part;
      for (;;) {
        const end = buffer.indexOf("\n");
        if (end < 0) break;
        if (!dropping) void log(row, buffer.slice(0, end));
        dropping = false;
        buffer = buffer.slice(end + 1);
      }
      // Drop overlong fragments: never split and persist a partial credential.
      if (buffer.length > 16384) {
        buffer = "";
        dropping = true;
      }
    });
    stream.on("end", () => {
      if (buffer && !dropping) void log(row, buffer);
    });
  }
  async function start() {
    for (const row of rows.values()) {
      if (row.child) continue;
      const w = row.worker;
      const args = [
        "--model",
        w.modelPath,
        "--alias",
        w.id,
        "--host",
        "127.0.0.1",
        "--port",
        String(w.port),
        "--api-key-file",
        join(dir, `${w.id}.key`),
        "--ctx-size",
        String(w.context),
        "--n-gpu-layers",
        "999",
        "--split-mode",
        "none",
        "--main-gpu",
        "0",
        "--flash-attn",
        "on",
        "--parallel",
        "1",
        "--jinja",
      ];
      // Remove inherited llama flags and CUDA masks before setting this worker's GPU.
      const env = Object.fromEntries(
        Object.entries(process.env).filter(
          ([name]) =>
            !/^(LLAMA_|CUDA_VISIBLE_DEVICES$|GGML_CUDA_)/.test(name) &&
            !/(?:TOKEN|SECRET|PASSWORD|API_KEY|PRIVATE_KEY)/i.test(name),
        ),
      );
      const child = spawn(config.executable, args, {
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...env, CUDA_VISIBLE_DEVICES: w.gpuUuid },
      });
      row.child = child;
      row.state = "starting";
      row.code = null;
      capture(row, child.stdout);
      capture(row, child.stderr);
      child.on("error", () => {
        row.state = "failed";
        void log(row, "Process could not start.");
      });
      child.on("close", (code) => {
        if (row.child === child) {
          row.child = null;
          if (row.state !== "stopping") row.state = "failed";
          else row.state = "stopped";
          row.code = code;
        }
      });
    }
    return status();
  }
  async function stop() {
    for (const row of rows.values()) {
      const child = row.child;
      if (!child) continue;
      row.state = "stopping";
      await new Promise((resolve) => {
        child.once("close", resolve);
        child.kill();
        const timer = setTimeout(() => {
          if (row.child === child) child.kill("SIGKILL");
        }, 5000);
        child.once("close", () => clearTimeout(timer));
      });
      await row.logs;
    }
    return status();
  }
  async function status() {
    const workers = [];
    for (const row of rows.values()) {
      const w = row.worker;
      if (row.child && row.state !== "stopping") {
        try {
          const models = await jsonRequest(`http://127.0.0.1:${w.port}/v1/models`, { token: row.key, timeout: 1500 });
          row.state = models.data?.some((m) => m.id === w.id) ? "ready" : "identity-mismatch";
        } catch {
          if (row.state !== "failed") row.state = "starting";
        }
      }
      workers.push({
        id: w.id,
        name: w.name,
        gpuUuid: w.gpuUuid,
        baseUrl: `http://127.0.0.1:${w.port}/v1`,
        model: w.id,
        context: w.context,
        state: row.state,
        pid: row.child?.pid ?? null,
        exitCode: row.code,
      });
    }
    return { version: "0.2.0", workers };
  }
  const server = createServer(async (req, res) => {
    const supplied = Buffer.from(req.headers.authorization || "");
    const expected = Buffer.from(`Bearer ${controlKey}`);
    const send = (code, body) => {
      res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(body));
    };
    if (
      req.headers.origin ||
      req.headers.host !== `127.0.0.1:${server.address().port}` ||
      supplied.length !== expected.length ||
      !timingSafeEqual(supplied, expected)
    )
      return send(401, { error: "Unauthorized" });
    if (req.method !== "POST" || !["/status", "/start", "/stop", "/shutdown"].includes(req.url))
      return send(404, { error: "Unknown action" });
    let size = 0;
    try {
      for await (const c of req) {
        size += c.length;
        if (size > 1024) {
          send(413, { error: "Request too large" });
          return;
        }
      }
      const result = await serial(() => (req.url === "/start" ? start() : req.url === "/status" ? status() : stop()));
      send(200, result);
      if (req.url === "/shutdown") server.close();
    } catch {
      send(500, { error: "Supervisor action failed" });
    }
  });
  server.requestTimeout = 10000;
  server.headersTimeout = 5000;
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const temp = join(dir, `supervisor.${process.pid}.tmp`);
  await writeFile(temp, JSON.stringify({ origin: `http://127.0.0.1:${server.address().port}`, pid: process.pid }), {
    mode: 0o600,
  });
  await rename(temp, join(dir, "supervisor.json"));
  process.on("SIGTERM", () => {
    void serial(stop).then(() => server.close());
  });
  process.on("SIGINT", () => {
    void serial(stop).then(() => server.close());
  });
}
if (process.argv[2] === "--serve")
  serve().catch(() => {
    process.exitCode = 1;
  });
