# Release and installer actions

Every installable version of OpenBot has one clearly defined action that produces it. This page maps
each artifact to its trigger, runner, output and signing requirements. The canonical definitions live
in `.github/workflows/`; this index is the operator-facing summary.

## Desktop and Windows installers (the main release path)

**Workflow:** `release.yml` — "Release desktop".

| Installable version | Action (trigger) | Runner | Output | Signing |
|---|---|---|---|---|
| Full release, all platforms | Push tag `v*.*.*` to `main` (tag must be a release commit on `main`) | per job | GitHub Release with macOS, Windows and Linux artifacts | macOS: Host signing keychain; Windows: Azure Artifact Signing; both need the tag-only `release` environment secrets |
| macOS desktop (signed) | Included in the tag push; `release.yml` job `macos` (matrix) | `macos-15` | Signed `.dmg`/zip per matrix entry | Host signing keychain (tag ref only) |
| Windows x64 installer (NSIS) | Tag push: job `windows` builds signed. Any ref: `gh workflow run release.yml -f mode=dry-run` builds **unsigned** | `windows-2025` | NSIS installer artifact (dry-run publishes nothing) | Signed only with Azure Artifact Signing secrets on a tag |
| Linux desktop (unsigned) | Tag push; job `linux` (matrix arch) | per matrix | Unsigned Linux artifacts | None |
| Docker image | Tag push; jobs `docker` + `docker-publish` | per matrix | Published Docker image | n/a |
| Windows signing check | `gh workflow run release.yml -f mode=windows-signing` (must run on a tag ref; builds nothing) | `windows-2025` | Exercises the Azure Artifact Signing keychain only | Check itself |
| macOS signing check | `gh workflow run release.yml -f mode=host-signing` (tag ref; builds nothing) | `macos-15` | Exercises the Host signing keychain only | Check itself |

Notes:

- Manual `dry-run` runs skip the macOS and publish jobs (they need tag-only secrets) and make no
  provenance attestation. Use it to validate the Windows installer path on any branch.
- All tag pushes share one concurrency queue (`release-push`, `queue: max`) so releases publish in
  tag order; two close tags never race the updater manifests.
- Publish (`publish` job) creates the GitHub Release; `hosted-release` publishes the boat-server
  snapshot; `discord-announce` posts to Discord.

## Windows installer verification and recovery

- `windows-installer-e2e.yml` — "Windows installer E2E": builds the PR's NSIS installer and runs the
  real install-update cycle on a Windows runner (`scripts/windows-home-install-update-e2e.ts`).
  Triggers: pull requests touching `build/installer.nsh`, the E2E script or the workflow, plus
  **`workflow_dispatch`** for an on-demand run.
- `windows-recovery-build.yml` — "Windows recovery test build": **`workflow_dispatch`** (and pushes
  to `recovery/support-bridge-0812`) produce the recovery test build on a Windows runner.

## Mobile installables

- `release-android.yml` — **`workflow_dispatch`** with `track` (internal/alpha) and `release_status`
  inputs: builds and uploads the Android app to Google Play.
- `release-android-apk.yml` — saves each store build's APK on a draft GitHub release.
- `publish-android-apk.yml` — makes the draft `android-v<version>` release public once the version is
  marked available in `mobile-features-config.ts` on `main`.
- `release-ios.yml` — **`workflow_dispatch`**: builds iOS and uploads to TestFlight.
- `mobile-ota.yml` — **`workflow_dispatch`** with `action` (publish/rollout/rollback): ships the
  mobile JS bundle over-the-air via `bun run mobile:ota:publish|rollout|rollback`.

## Other publishable artifacts

- `release-extension.yml` — browser extension release.
- `mobile-updates-deploy.yml`, `cloudflare-preview.yml`, `status-page.yml`,
  `remote-desktop-runtime.yml`, `provider-cli-canary.yml` — supporting deployments, each with its
  own trigger documented at the top of the workflow file.

## Adding a new installable version

1. Add (or extend) a workflow with an explicit `workflow_dispatch` entry so the artifact can be
   produced on demand without a tag.
2. Document it in this page: artifact, trigger command, runner, output location, signing needs.
3. Keep signing checks separate from build paths (the `host-signing`/`windows-signing` pattern in
   `release.yml`) so credential problems surface without publishing.