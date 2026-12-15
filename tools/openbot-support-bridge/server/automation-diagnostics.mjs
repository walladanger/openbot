import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { jsonRequest, origin, readPrivate, secret } from "./common.mjs";

// Never return the URL, credential, response bodies, or raw filesystem errors.
export async function inspectAutomation(dir, dependencies = {}) {
  const readUrl = dependencies.readUrl ?? ((file) => readFile(file, "utf8"));
  const readToken = dependencies.readToken ?? readPrivate;
  const request = dependencies.request ?? jsonRequest;
  let base, token;
  try {
    base = origin(await readUrl(join(dir, "url")));
  } catch (error) {
    if (error.code === "ENOENT")
      return { state: "not-configured", hint: "Start OpenBot and enable Local scripts for the intended agent." };
    return { state: "invalid-url", hint: "Check the OpenBot automation URL file on the host." };
  }
  try {
    token = secret((await readToken(join(dir, "token"))).trim());
  } catch (error) {
    if (error.code === "ENOENT")
      return { state: "not-configured", hint: "Restart OpenBot with Local scripts enabled for the intended agent." };
    return { state: "credential-unavailable", hint: "Check the local credential file and its owner-only permissions." };
  }
  try {
    const agents = await request(`${base}/v1/agents`, { token });
    if (!Array.isArray(agents)) return { state: "unexpected-response", hint: "Check the OpenBot version and API compatibility." };
    return { state: "connected", agentCount: agents.length };
  } catch (error) {
    const status = /^Service returned HTTP (\d{3})\.$/.exec(error.message)?.[1];
    if (status === "401" || status === "403")
      return { state: "access-denied", hint: "Check Local scripts permissions and restart OpenBot to refresh its credentials." };
    return { state: "service-unavailable", ...(status ? { httpStatus: Number(status) } : {}),
      hint: "Check that OpenBot is running on this host and retry." };
  }
}
