### Added

- Add a private OpenBot Support Bridge package with two local llama.cpp workers, one per
  configured GPU UUID. The package provides authenticated loopback process control, task
  receipts that survive MCP reconnects, scoped Team API management, bounded diagnostic logs
  with secret redaction, and a setup request for a Codex lead with two local workers.

### Changed

- The package is separate from the app runtime. It changes no released Team API or database
  schema. Live Windows GPU and model checks, automatic Team session provisioning, and paired
  ChatGPT/mobile access remain pending.
