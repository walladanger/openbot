import { readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { ensureKey, privateDir, readConfig, readPrivate, stateDir, validateConfig } from "./common.mjs";
import { ensureSupervisor, supervisorCall } from "./supervisor.mjs";

const dir = stateDir();
async function main() {
  const command = process.argv[2];
  if (command === "init") {
    await privateDir(dir);
    const input = JSON.parse((await readFile(resolve(process.argv[3]), "utf8")).replace(/^\uFEFF/, ""));
    // Refuse replacement; a running supervisor owns its loaded configuration.
    const file = join(dir, "inference.json");
    try {
      await stat(file);
      throw Error("Configuration already exists. Stop the supervisor before editing inference.json.");
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    await validateConfig(input);
    await writeFile(file, JSON.stringify(input, null, 2), { mode: 0o600, flag: "wx" });
    await readConfig(dir);
    for (const worker of input.workers) await ensureKey(join(dir, `${worker.id}.key`));
    process.stdout.write("Configuration saved. API keys stay in protected local files.\n");
    return;
  }
  if (command === "start") {
    await ensureSupervisor(dir);
    process.stdout.write(`${JSON.stringify(await supervisorCall("start", dir), null, 2)}\n`);
    return;
  }
  if (["status", "stop", "shutdown"].includes(command)) {
    process.stdout.write(`${JSON.stringify(await supervisorCall(command, dir), null, 2)}\n`);
    return;
  }
  if (command === "provider-file") {
    const config = await readConfig(dir);
    // Local-only handoff. No key is written to stdout or a prompt.
    const entries = [];
    for (const w of config.workers)
      entries.push({
        id: `local-${w.id}`,
        name: w.name,
        baseUrl: `http://127.0.0.1:${w.port}/v1`,
        apiKey: (await readPrivate(join(dir, `${w.id}.key`))).trim(),
        models: [{ id: w.id, name: w.name, contextWindow: w.context, maxOutputTokens: 2048 }],
        headers: [],
        harness: "pi",
      });
    await writeFile(join(dir, "local-providers.private.json"), JSON.stringify(entries, null, 2), { mode: 0o600 });
    process.stdout.write("Private provider handoff file saved. Import it only with authorized local OpenBot tools.\n");
    return;
  }
  throw Error("Use init <config.json>, start, status, stop, shutdown, or provider-file.");
}
main().catch((error) => {
  process.stderr.write(error.code === "ENOENT" ? "Required local file is missing.\n" : `${error.message}\n`);
  process.exitCode = 1;
});
