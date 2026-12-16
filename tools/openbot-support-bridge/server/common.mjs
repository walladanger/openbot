import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, open, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);
const aclCache = new Map();
async function checkWindowsAcl(file) {
  if (process.platform !== "win32") return;
  const info = await stat(file);
  const stamp = `${info.ctimeMs}:${info.mtimeMs}`;
  if (aclCache.get(file) === stamp) return;
  const systemRoot = process.env.SystemRoot ?? "C:\\Windows";
  const script =
    '$ErrorActionPreference="Stop"; $me=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value; $acl=Get-Acl -LiteralPath $env:OPENBOT_ACL_TARGET; foreach($rule in $acl.Access){if($rule.AccessControlType -eq "Allow"){ $sid=$rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value; if($sid -ne $me -and $sid -ne "S-1-5-18" -and $sid -ne "S-1-5-32-544"){exit 12}}}';
  let timer;
  try {
    // Race the probe against a hard deadline: a wedged powershell must never
    // block the bridge listener that is waiting on this check.
    await Promise.race([
      execute(
        join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
        ["-NoProfile", "-NonInteractive", "-Command", script],
        {
          windowsHide: true,
          timeout: 10000,
          env: {
            ...process.env,
            OPENBOT_ACL_TARGET: file,
            PSModulePath: join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "Modules"),
          },
        },
      ),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error("acl probe deadline exceeded")), 15000);
        timer.unref?.();
      }),
    ]);
  } catch (error) {
    if (process.env.ACL_DEBUG)
      console.error(
        "acl-fail",
        file,
        error?.code,
        JSON.stringify(error?.stderr || ""),
        JSON.stringify(error?.stdout || ""),
      );
    const reason = error instanceof Error ? error.message.split("\n")[0] : String(error);
    throw Error(`Support files require an owner-only Windows ACL. Run the Windows setup first. (${redact(reason)})`);
  } finally {
    clearTimeout(timer);
  }
  aclCache.set(file, stamp);
}

export const stateDir = () =>
  process.env.OPENBOT_SUPPORT_DIR || join(process.env.APPDATA || join(homedir(), ".config"), "OpenBotSupportBridge");
const secrets = new Set();
export function secret(value) {
  if (typeof value !== "string" || value.length < 16 || /[\r\n]/.test(value)) throw Error("Invalid credential file.");
  secrets.add(value);
  return value;
}
export function redact(value) {
  let text = typeof value === "string" ? value : JSON.stringify(value);
  for (const item of secrets) text = text.replaceAll(item, "[REDACTED]");
  return text
    .replace(/(Bearer\s+)[^\s"',}]+/gi, "$1[REDACTED]")
    .replace(/((?:api[_-]?key|token|password|secret|authorization)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, "$1[REDACTED]")
    .replace(/\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]+)\b/g, "[REDACTED]");
}
export function identifier(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) throw Error("Invalid identifier.");
  return value;
}
export function origin(raw) {
  if (typeof raw !== "string" || !/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}\/?$/.test(raw.trim()))
    throw Error("Only IPv4 loopback with a port is allowed.");
  const url = new URL(raw.trim());
  return url.origin;
}
export async function privateDir(dir) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await checkWindowsAcl(dir);
  if (process.platform !== "win32" && (await stat(dir)).mode & 0o077)
    throw Error("Support directory must be owner-only.");
}
export async function readPrivate(file) {
  await checkWindowsAcl(file);
  if (process.platform !== "win32" && (await stat(file)).mode & 0o077)
    throw Error("Credential file must be owner-only.");
  return readFile(file, "utf8");
}
export async function ensureKey(file) {
  try {
    return secret((await readPrivate(file)).trim());
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const value = randomBytes(32).toString("hex");
  const handle = await open(file, "wx", 0o600);
  try {
    await handle.writeFile(value);
  } finally {
    await handle.close();
  }
  return secret(value);
}
export async function jsonRequest(url, { method = "GET", token, body, headers = {}, timeout = 10000 } = {}) {
  let response;
  try {
    response = await fetch(url, {
      method,
      headers: {
        ...headers,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw Error(
      "Connection unavailable or timed out. Reconnect and retry reads; preserve request IDs for task retries.",
    );
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw Error(`Service returned HTTP ${response.status}.`);
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 2 * 1024 * 1024) throw Error("Response exceeds 2 MiB.");
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } finally {
    await reader.cancel().catch(() => {});
  }
}
export async function readConfig(dir = stateDir()) {
  return validateConfig(JSON.parse((await readFile(join(dir, "inference.json"), "utf8")).replace(/^\uFEFF/, "")));
}
export async function validateConfig(data) {
  if (data.version !== 1 || !Array.isArray(data.workers) || data.workers.length !== 2)
    throw Error("Configure exactly two workers first.");
  const { isAbsolute } = await import("node:path");
  if (!isAbsolute(data.executable) || !(await stat(data.executable)).isFile())
    throw Error("llama-server executable does not exist.");
  const ports = new Set();
  const gpus = new Set();
  const ids = new Set();
  for (const w of data.workers) {
    identifier(w.id);
    if (!["worker1", "worker2"].includes(w.id)) throw Error("Worker IDs must be worker1 and worker2.");
    if (!/^GPU-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(w.gpuUuid) || gpus.has(w.gpuUuid.toLowerCase()))
      throw Error("Workers must use two distinct full GPU UUIDs.");
    if (!Number.isInteger(w.port) || w.port < 1024 || w.port > 65535 || ports.has(w.port) || ids.has(w.id))
      throw Error("Worker IDs and ports must be distinct.");
    if (!isAbsolute(w.modelPath) || !/\.gguf$/i.test(w.modelPath) || !(await stat(w.modelPath)).isFile())
      throw Error("Select an existing GGUF file for each worker.");
    if (!Number.isInteger(w.context) || w.context < 512 || w.context > 32768)
      throw Error("Context must be between 512 and 32768.");
    if (typeof w.name !== "string" || !w.name || w.name.length > 80) throw Error("Invalid worker name.");
    ports.add(w.port);
    gpus.add(w.gpuUuid.toLowerCase());
    ids.add(w.id);
  }
  return data;
}
