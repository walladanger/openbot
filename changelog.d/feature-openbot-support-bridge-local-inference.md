### Added

- Add a private OpenBot Support Bridge package with two local llama.cpp workers, one per configured GPU UUID, providing authenticated loopback process control, task receipts that survive MCP reconnects, scoped Team API management, bounded diagnostic logs with secret redaction, and a setup request for a Codex lead with two local workers.
- Keep the package separate from the app runtime without changing released Team API or database schemas. Live Windows GPU and model checks, automatic Team session provisioning, and paired ChatGPT/mobile access remain pending.
