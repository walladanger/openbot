### Added

- Channel response verbosity presets on desktop and mobile: minimal, concise, standard, detailed, or custom. Presets retain existing channel instructions and guide reporting without reducing investigation depth.
- Allow up to five independent active channel assignments instead of two. Shared resources and per-agent limits still apply.

### Changed

- Increase agent profile instructions to 16,000 characters across local validation, profile generation and fork Team API codecs. Channel instructions remain capped at 2,000 and workspace instruction files at 32,000. Hosts and remote clients must both use this fork for long profiles; existing unmodified upstream clients may reject them.
