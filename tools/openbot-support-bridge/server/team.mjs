import { join } from "node:path";
import { jsonRequest, origin, readPrivate, secret, stateDir } from "./common.mjs";

const capabilities = [
  "open-providers-v1",
  "long-capability-lists-v1",
  "agent-instructions-v1",
  "agent-session-settings-v1",
  "providers-v8",
  "custom-provider-harness-v1",
  "machine-resources-v1",
  "server-audit-v1",
  "agent-update-v1",
];
export async function teamRequest(path, { method = "GET", body, capability } = {}, dir = stateDir()) {
  let config;
  try {
    config = JSON.parse(await readPrivate(join(dir, "team.json")));
  } catch {
    throw Error(
      "Team API session is not configured. Use an authorized loopback Team session; do not reuse the automation token.",
    );
  }
  const base = origin(config.origin);
  const token = secret(config.token);
  const headers = {
    "OpenBot-Protocol-Version": "9",
    "OpenBot-App-Version": "0.2.0",
    "OpenBot-Capabilities": capabilities.join(","),
  };
  const support = await jsonRequest(`${base}/v1/compatibility`, { headers });
  if (
    !Number.isSafeInteger(support.protocol?.minimum) ||
    !Number.isSafeInteger(support.protocol?.maximum) ||
    support.protocol.minimum < 1 ||
    support.protocol.minimum > 9 ||
    support.protocol.maximum < 9 ||
    !Array.isArray(support.capabilities) ||
    support.capabilities.length > 256 ||
    support.capabilities.some((value) => typeof value !== "string")
  )
    throw Error("Team API protocol 9 is required by this bridge version.");
  if (capability && !support.capabilities?.includes(capability))
    throw Error("The host does not support this operation.");
  const identity = await jsonRequest(`${base}/v1/identity`, { headers });
  if (!config.serverId || identity.serverId !== config.serverId)
    throw Error("Team host identity does not match the pinned server.");
  // Read credentials and compatibility on every call. Never retry a write automatically.
  return jsonRequest(base + path, { method, body, headers, token });
}
