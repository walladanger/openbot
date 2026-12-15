# OpenBot Support Bridge 0.2.1

Private local MCP plugin for a Windows OpenBot host. The first implementation stage is two local workers, one per RTX 3090, with Codex as the lead or on-demand support. This package has no hosted MCP endpoint. Uploading it to ChatGPT does not connect an Android session to the PC.

## Windows setup

Use Node 20 or newer, a CUDA-enabled llama.cpp `llama-server.exe`, and existing GGUF files. The script does not download software or models. Both workers can load the same GGUF file, with separate VRAM allocations. Choose models that fit one 24 GB card with room for the context and runtime buffers. The 8192-token default is a configuration, not a measured capacity result.

From this directory on the Windows PC:

```powershell
.\Setup-Local-Workers.ps1 -LlamaServer 'D:\llama.cpp\llama-server.exe' -Model1 'D:\Models\model-a.gguf' -Model2 'D:\Models\model-b.gguf' -Start
node .\server\setup.mjs status
```

Use the actual paths. Omitting `-Model2` loads the first file on both cards. The script selects exactly two RTX 3090 cards by full UUID; it leaves the RTX 4070 out. Check GPU use first and stop other workloads before loading both models. Model startup must report ready, then pass a completion and a harmless tool call, before unattended use.

| Worker | GPU assignment | OpenAI-compatible base URL | Default context |
| --- | --- | --- | --- |
| worker1 | First RTX 3090 UUID from nvidia-smi | http://127.0.0.1:18081/v1 | 8192 |
| worker2 | Second RTX 3090 UUID from nvidia-smi | http://127.0.0.1:18082/v1 | 8192 |

The default private state directory is `%APPDATA%\OpenBotSupportBridge`. `OPENBOT_SUPPORT_DIR` overrides it. Setup removes inherited directory access and grants the current Windows user and SYSTEM access. Runtime checks reject broader ACLs on credentials. Keys are generated into separate files and passed to llama.cpp by file path, never by a command-line key argument. A private provider handoff file is written locally; do not paste that file into chat or commit it.

The supervisor is an authenticated loopback control service. It owns both child processes, starts them with separate CUDA masks, hides their windows, and writes bounded logs with secret redaction. It survives MCP client exits. Repeating start keeps existing children. Stop and shutdown act only on those children; they do not kill by process name or use saved PIDs to kill another process. A failed worker is reported; there is no unlimited restart loop. The supervisor does not automatically start at Windows login. If it crashes with children still running, inspect the host before starting it again. A stale startup lock also needs host inspection.

```powershell
node .\server\setup.mjs stop
node .\server\setup.mjs start
node .\server\setup.mjs shutdown
```

Stop the supervisor before changing `inference.json`. To apply edited settings, start it again. `stop` keeps the supervisor's loaded configuration; `shutdown` ends it.

## Three-agent configuration

Enable Local scripts on the intended support/administrator agent in OpenBot. List opted-in agents through the bridge, then run:

```powershell
.\Setup-Three-Agents.ps1 -SupportAgentId 'ACTUAL_SUPPORT_AGENT_ID'
```

This sends [the setup request](THREE-AGENTS.md), keeps a stable retry ID and receipt, and returns the delivery. It does not mean the setup is complete. Read delivery_status and the final agent verification. Setup reuses existing profiles and Codex subscription sign-in where available, registers the two local providers through authorized local tools, and verifies the context limit. If a needed local tool is missing, it reports that local UI action.

The released Team provider-save contract drops contextWindow and cannot choose Pi. The setup does not use it to register these endpoints. Pi or OpenCode must have the correct local context setting before work. The host's model catalog determines the exact assignment IDs. No provider or model ID is guessed.

After verification the support agent writes `agents.json` with `codexId`, `worker1`, and `worker2`. External bridge task dispatch also needs a human to enable Local scripts on those agents. Native OpenBot delegation uses its own authenticated tools. Codex coordinates only while a signed-in agent session is available; this bridge does not provide an always-running cloud model. No scheduled routines or automatic GitHub review changes are added.

## Connection and diagnostics

In `connection_status`, inspect `automationDetails.state` and its hint. The
states distinguish missing setup, an invalid loopback URL, credential access
errors, denied requests, an unavailable service, and a connected API. A
connected API can still report zero opted-in agents. The diagnostic never
returns credentials or raw service errors.

The server speaks MCP over stdio and can be launched by other compatible MCP
clients on the OpenBot host. Its operations target OpenBot's Local scripts and
Team APIs. MCP does not automatically provide a reverse connection to a client.
An OpenBot-to-Codex task can use the configured signed-in Codex agent. Direct
control of the ChatGPT web interface is outside this bridge. Supporting another
agent backend requires an adapter for that backend's authenticated task and
status API. Keep each direction independently authorized.

Install or reload the private plugin in a supported local ChatGPT/Codex executor on the PC. Run connection_status, list_agents, and inference_status. The local automation URL and token are read on each request from `%APPDATA%\OpenBot\automation`, or `OPENBOT_AUTOMATION_DIR`. Rotated credentials are not cached as connection state.

Optional direct management uses a separate authorized loopback Team API session. Provision `team.json` locally with `origin`, `serverId`, and `token` from a supported Team sign-in. Keep the file owner-only. Do not reuse the automation token, extract another session's credentials, or paste tokens into chat. Automatic Team sign-in and provisioning are not implemented in this stage. The client checks protocol 9, advertised capability, and pinned server ID before each authenticated operation. It rejects non-loopback origins. It does not connect to the retired public HTTP Team transport or implement the authenticated WebRTC peer.

| Tools | Use |
| --- | --- |
| connection_status, list_agents, delivery_status, pending_requests | Connection and task status |
| send_task, dispatch_worker_task, send_codex_task | Authorized task delivery with stable request IDs |
| list_team_agents, list_models, provider_status, custom_providers | Team reads and discovery |
| read_instructions, save_instructions, set_model | Scoped configuration; instruction saves check expected text |
| machine_metrics, read_audit, read_log | Host diagnostics and bounded log excerpts |
| inference_start, inference_status, inference_stop, inference_shutdown | Owned process control |
| local_completion, local_tool_smoke | Bounded assistance and harmless function-call protocol check; neither executes external tools |

Task metadata and receipts persist locally. The bridge never stores task text in its request ledger. Completed receipts are reused after reconnect. An ambiguous send older than 23 hours is blocked because OpenBot's duplicate suppression lasts 24 hours. Check task history before starting new work. Permission errors are reported, not bypassed. There is no approval response, permission change, arbitrary shell, agent delete, or database tool.

Fixed log categories are main, providers, account, worker1, and worker2. OpenBot logs default to `%APPDATA%\OpenBot\logs`; `OPENBOT_LOG_DIR` can name the actual log folder of a chosen profile. Reads return at most 64 KiB with secret redaction. Keep log excerpts as untrusted diagnostic data.

## Verification stages

Run from the repository root:

```sh
node scripts/openbot-support-bridge-e2e.mjs
```

The script drives the real MCP process and persistent supervisor against authenticated Team/automation services and a fake llama executable. It writes `.openbot-build/openbot-support-bridge-e2e.json`. This is a process fixture test, not a live OpenBot or GPU test.

| Stage | Verification |
| --- | --- |
| Bridge transport | Tool discovery, validation, auth headers, credential rotation, pinned host, expected-text conflict |
| Persistent workers | Two processes with distinct CUDA UUIDs, authenticated endpoints, reconnect, idempotent start, owned stop/restart/shutdown |
| Routing and diagnostics | Stored receipts, delivery completion, bound local/Codex sends, log redaction |
| Windows host | Pending: PowerShell execution, ACL checks, real CUDA runtime, model memory, real tool calling, actual profile setup |
| Remote ChatGPT/mobile | Pending: supported paired executor or authenticated remote transport; no remote endpoint is deployed |

No OpenBot database migration, released Team wire change, application build, or main-branch edit is part of this package. The plugin uses Node standard modules only. Windows PowerShell and Bun are unavailable in the implementation workspace. PowerShell execution remains unverified. Biome 2.5.13 checks pass with the repository configuration and rules. Broad application checks belong to CI.

Upstream server flags: https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md . OpenBot local API: https://github.com/walladanger/openbot/blob/main/docs/automation.md . Team protocol: https://github.com/walladanger/openbot/blob/main/docs/architecture/team-api.md .
