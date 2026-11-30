# Local workers and Codex support

Use the existing setup on the Windows host. Read ../../THREE-AGENTS.md for the three-agent roles and verification. Reuse Codex Backup as the lead when its existing profile and the user's intent fit; do not add a duplicate Codex agent.

Setup-Local-Workers.ps1 accepts the local llama-server.exe and GGUF paths, finds exactly two RTX 3090 cards with nvidia-smi, and assigns each by its full GPU UUID. The default context is 8192 per worker. Models, drivers, Node, and llama.cpp are not downloaded by this script. The two endpoints are loopback-only and require different generated API keys. A local supervisor remains running across MCP client restarts. It does not restart after Windows sign-out or reboot automatically. Unexpected supervisor failure requires host diagnostics; never kill a process from a stale PID file.

Use Setup-Three-Agents.ps1 only with the chosen opted-in support agent. It sends the included setup request through the existing Local scripts API. A stable request ID and receipt are saved locally. This queues setup; read the returned delivery before claiming success. A human must enable Local scripts on the specific agents used for external bridge dispatch. Agents cannot grant this to themselves.

Use available local OpenBot tools to register endpoint context limits and select Pi. The released Team provider-save route cannot set that context or choose Pi, so do not use it for this setup. If only OpenCode is available, report it and set its actual context limit before use. Select Codex from verified host model and account lists, with high reasoning if supported, and reuse subscription sign-in. Do not add an API key for Codex.

Read back all profiles and run harmless native delegation and tool-call checks. Persist only verified IDs in agents.json. Check Local scripts delivery separately if bridge dispatch is desired. Mobile use requires a supported paired executor or a separately implemented authenticated remote transport; this package provides no hosted MCP endpoint.
