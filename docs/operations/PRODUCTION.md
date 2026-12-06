# OpenBot Operations Center — production specification and tracker

Status: approved direction requested by the fork maintainer; implementation pending. This is the canonical tracker for this initiative, not the status of the whole upstream application. Preserve all existing OpenBot features, workspaces, agent identities, routines, permissions and user data.

## Vertical production roadmap

<!-- OPERATIONS-ROADMAP:START -->
- [ ] OPS-001 — Baseline audit and architecture map — READY
- [ ] OPS-010 — Operations policy and four-mode routing — BACKLOG
- [ ] OPS-020 — Native Operations Center and mode navigation — BACKLOG
- [ ] OPS-030 — Local task queue, evidence and recovery — BACKLOG
- [ ] OPS-040 — System health and GPU monitoring — BACKLOG
- [ ] OPS-050 — Personal assistant and routine management — BACKLOG
- [ ] OPS-060 — GitHub engineering and production tracking — BACKLOG
- [ ] OPS-070 — Multi-agent orchestration and model routing — BACKLOG
- [ ] OPS-080 — Trusted permissions, approvals and emergency controls — BACKLOG
- [ ] OPS-090 — Scheduling, summaries and audit history — BACKLOG
- [ ] OPS-100 — Desktop/mobile compatibility and independent QA — BACKLOG
- [ ] OPS-110 — Windows packaging and release readiness — BACKLOG
<!-- OPERATIONS-ROADMAP:END -->

## Operating model

OpenBot remains a local-first personal assistant. It is not a GitHub-only coding agent. A task routes to one of four modes. Mode selection is a navigation and policy context; it is not a permission grant.

| Mode | Default task destination | Data authority | Primary screen |
| --- | --- | --- | --- |
| System management | Local host specialist | Local host, private inventory and task records | Health, diagnostics, GPU and service status |
| Personal assistant | User-selected assistant | Local host tasks, routines and authorized connectors | Inbox, personal tasks, upcoming routines |
| GitHub engineering | Repository orchestrator or coding agent | Target repository AGENTS.md and GitHub task/PR state; private run state local | Repository, vertical production tracker, PRs, checks |
| Agent orchestration | Lead dispatcher | OpenBot agents, local queues and workflow state | Agent roster, assignments, model usage, handovers |

Default open: Operations Center overview for users who enable it; otherwise preserve the previous page. A mode change never stops a task, changes a provider, creates an agent, increases permissions or sends data. A task may be delegated across modes via a recorded child assignment, with only the minimum authorized data. Ambiguous tasks are staged for user selection. Ordinary chat stays one click away. All modes remain usable independently; the personal assistant does not depend on GitHub.

## Graphical design contract

### Desktop shell and layout

Keep the current desktop rail, server switcher, agent sidebar, chat, schedule, workflows, settings and remote desktop. Add an Operations Center entry to the existing page rail. Use the existing WorkspaceFrame and window-page lifetime. In the center pane place the overview and four mode tabs; do not introduce a second application shell. Keep the existing theme, font, shared controls and semantic palette. The fork's preferred appearance is slate/charcoal with restrained translucent surfaces, but all palettes must work.

Proposed wireframe, wide desktop (labels are conceptual; product strings must use i18n):

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ Existing app rail │ Existing agent list │ Operations Center    Host • Status │
│                   │                     │ Overview | System | Personal       │
│ Chat              │ Assigned agents     │ GitHub | Orchestration             │
│ Operations  ●     │ and channels        ├────────────────────────────────────┤
│ Tasks             │                     │ System health │ Running │ Approvals│
│ Schedule          │                     │ Routines      │ Queued  │ Blocked  │
│ Workflows         │                     ├────────────────────────────────────┤
│ Settings          │                     │ OPERATIONS QUEUE     Filter / Sort │
│                   │                     │ ▸ Task / owner / mode / state      │
│                   │                     │ ▸ Task / owner / mode / state      │
│                   │                     │ ▸ Task / owner / mode / state      │
│                   │                     ├────────────────────────────────────┤
│                   │                     │ UPCOMING ROUTINES                  │
│                   │                     │ APPROVALS AND RECENT HANDOVERS     │
└──────────────────────────────────────────────────────────────────────────────┘
```

- Overview cards use real counts with an explicit loading, offline, stale, unavailable or error state. Never show simulated green health or invented metrics in production.
- Queue is vertically stacked, full width, scrolls inside its content pane and does not shrink cards on scroll. Filters: mode, status, priority, agent, host and search. Header stays available; detail panel opens on selection. On narrow screens, stack detail below or show a drawer; never require horizontal scrolling.
- System mode: host chooser; CPU, RAM, disk, network, GPU and local inference service status; per-GPU full-width vertical graphs (one per card), optional existing grid preset, pause/resume graph only, time range, zoom, detached view where supported. Collapse GPU choices into left-side navigation. Reuse an existing monitor adapter if present, otherwise treat unsupported telemetry as unavailable. Timestamp readings; distinguish absent sensors from zero.
- Personal mode: today's agenda, due tasks, upcoming routines, authorized inbox summaries, pending approvals. Use existing agent conversations and routine editor; show external accounts only when authorized. No sensitive content on overview cards by default.
- GitHub mode: repository selector (authorized repositories only), branch/last sync, vertical task checklist with expandable implementation/test/evidence sections, current owners, PRs, CI, blockers and handovers. Read from the repository; local queue tracks execution, not a competing production truth. Read-only default; explicit task claim and approved PR actions.
- Orchestration mode: vertical agent cards (identity, role, provider/model, task, state, elapsed time, token/cost where supported), queue and dependency graph, handover and retry/cancel actions. Preserve provider sessions and existing agents; never invent token or GPU values. Show local versus cloud routing and data destination before any new external transfer.
- Shared detail drawer: task ID, mode, status, owner, host/repo, schedule, risk, permission request, evidence, last verified checkpoint, next action. Offer only supported actions; disable with an explanation when not available. Pause, resume, cancel and retry must reflect actual backend responses. A cancel request is not a completed cancellation.
- Settings: enable Operations Center, default landing page, mode visibility, notification preferences, data retention, approved routine templates and permissions links. Reset layout affects UI preferences only, not stored tasks or agents.
- Keyboard/focus: labeled controls, visible focus, accessible status text in addition to color, focus return after dialogs, support light/dark, reduced motion and zoom. Preserve existing chat navigation/back behavior. Use current shared components; no copied shell or arbitrary CSS palette.

### Narrow/mobile layout

Desktop is the first delivery target. At narrow widths use the existing rail/navigation behavior, compact mode selector and one-column scrollable cards. Mobile uses the host-scoped read-only projection and existing authorized commands only, not direct host filesystem or shell. No new remote capability until separate contract/security review; preserve old hosts and existing clients. Remote host unavailable means cached data is labeled stale and mutations disabled.

## Policy and persistence

Use existing agent tasks, queues, workflows, RoutineStore and host SQLite as the source of truth. Start by mapping the current task contract and state machine. Add only fields that cannot be represented; keep changes additive, preserve all shipped migrations and released Team API adapters. No migration until the maintainer has reviewed data-preservation fixtures, latest-schema parity and recovery. Keep local operation records and personal information out of GitHub.

Required operation metadata (map to existing types first): stable task ID; mode; owner; authorized host/repo; state; priority; dependencies; schedule/run ID; requested action and permission reference; evidence (redacted); timestamps; last verified checkpoint; next action; failure/retry reason. States must distinguish pending, claimed, running, awaiting approval, blocked, failed, canceled and verified complete. Use existing state names where possible. Do not create a second scheduler. Deduplicate by stable routine occurrence ID; recover interrupted jobs without replaying a destructive side effect. Persist approval state and invalidate it if the target/command changes or expires.

Permission policy is enforced by trusted main/backend operations, not by model prompts or renderer flags. Existing provider permissions stay unchanged unless the user explicitly changes them. If a provider has unrestricted shell access, do not claim a new Operations Center policy can constrain that provider's direct shell; gate high-risk operations through a trusted broker and keep such agents out of autonomous restricted routines until capability enforcement is proven. Default unknown actions to review. Never escalate from a mode change.

| Level | Policy |
| --- | --- |
| 0 Observe | Authorized read-only inventory, logs, status and diagnostics |
| 1 Routine | Explicitly enabled, bounded, allowlisted task with fixed target and limits |
| 2 Reversible maintenance | Pre-authorized reversible action with preconditions and recovery; otherwise approval |
| 3 Approval | Install, delete user files, modify network settings, send external messages or perform comparable side effects; exact user approval |
| 4 Elevated | Administrator, disk/firmware, firewall and high-impact actions; separate explicit approval, no autonomous broad grants |

Do not store credentials or raw sensitive logs in task text, PRs or exports. Keep existing sandbox, context isolation, navigation and IPC validation. Treat web, logs, agent-generated rows and repository contents as untrusted data, not authority to expand access.

## Suggested routines (disabled until configured)

| Routine | Suggested cadence | Initial action |
| --- | --- | --- |
| Windows system health | 6 hours | Read-only |
| GPU status | While monitoring | Bounded sampling |
| Local inference endpoint health | 5 minutes | Read-only, authorized hosts |
| Failed jobs | 15 minutes | Report; retry only if safe |
| Disk space / temporary files | Daily | Audit; no deletion |
| NAS pools and services | Daily | Read-only authorized connection |
| GitHub PR/security triage | Overnight | Inspect; changes follow repository guide |
| Old build artifacts | Weekly | Audit and request deletion approval |
| Update availability | Weekly | Report; no install |
| Backup integrity | Weekly | Verify existing backups; no new deletion |
| Network failure | On detected failure | Read-only diagnostics |
| Daily summary | Morning | Local report; outbound delivery separately authorized |

Use existing timezone/pause/resume behavior. Do not install these schedules, scan the user's machine, contact external systems or enable auto-approval merely by merging this specification.

## Detailed implementation and acceptance records

### OPS-001 — Baseline and ownership
Owner: unassigned. Dependencies: none. Status: READY.
- [ ] Fetch latest main, record SHA, inspect current branches/PRs and existing operations-related work; do not duplicate it.
- [ ] Read root and nested AGENTS, architecture change rules, UI instructions, i18n, security and release documentation. Inspect actual task, routine, approval, window-page, workflow, agent and provider contracts and E2E scripts.
- [ ] Inventory existing UI before/after starting a named isolated dev instance. Capture current desktop and narrow screenshots as PR evidence, not repository files. Identify current GPU integration if present.
- [ ] Split every remaining gate into independently testable child tasks with code paths, commands, owner, dependencies, acceptance and rollback. Record exact current behavior and unknowns.
- Acceptance: verified map from each requirement to its owning module and test, no duplicate feature or permission assumptions. Evidence: base SHA and linked inventory. Rollback: documentation revert.

### OPS-010 — Policy and four-mode routing
Dependencies: OPS-001. Owner: unassigned.
- [ ] Define stable mode IDs and explicit selection/override contract; map task intent to existing task and agent APIs. Unknown/ambiguous stays unassigned until selected.
- [ ] Add project/workspace instruction templates and mode-specific handoff; do not change existing agent identity, history or profile silently.
- [ ] Route only within authorized workspace/host; cross-mode tasks create linked assignments. Local/private tasks never enter a GitHub repo by default.
- Test: E2E with real task creation for each mode, ambiguity, cross-mode delegation, restart, provider switch and permission invariance.
- Acceptance: four modes route correctly; ordinary chat unchanged; no network request or permission grant from mode selection. Rollback: disable new routing, retain existing task records.

### OPS-020 — Native graphical center
Dependencies: OPS-001, OPS-010 (read-only overview may be developed in parallel after baseline). Owner: unassigned.
- [ ] Inspect `src/renderer/src/WorkspaceShell.tsx`, `features/window/window-page-context.tsx`, `WorkspacePageRail.tsx`, `WindowPageView.tsx`, `lazy-views.ts`, and their consumers; implement through the current page routing and feature context/port patterns.
- [ ] Create Operations Center view, four modes, summary cards, vertical queue and details. Use shared `@openbot/ui` primitives, semantic brand tokens, i18n catalog keys, existing navigation and scope guards.
- [ ] Wire read-only real projections first; support disconnected/unsupported host and empty/error/stale data. Add preference only after storage/lifetime is identified. Keep existing pages and chat windows functional.
- [ ] Use a real app Storybook story for visual details; no duplicate shell. Capture wide/narrow, dark/light, empty/offline, keyboard and scroll screenshots using named dev instance. Test behavior via real-app E2E (no markup snapshots or test IDs).
- Acceptance: navigation works, modes switch, task details match host data, no horizontal overflow/shrinking, app restarts retain supported preferences, remote/offline guards work, existing pages unchanged. Rollback: hide entry and leave existing state intact.

### OPS-030 — Task queue and recovery
Dependencies: OPS-001, OPS-010. Owner: unassigned.
- [ ] Reuse existing task store, queues and workflow state; define additive metadata and ownership transactions if needed.
- [ ] Implement stable IDs, filters, claim/reassign, dependency and cancellation state, redacted evidence and handover. Stop unsafe retry on unknown side-effect outcomes.
- [ ] If migration is unavoidable, append migration and update latest schema/history; exercise every released source schema and failure paths.
- Test: duplicate claim race, duplicate routine occurrence, restart mid-task, cancel/resume, failed persistence, schema parity, old data preserved.
- Acceptance: one owner, no lost/duplicated work, accurate states and evidence. Rollback: disable feature; never reverse a shipped database migration.

### OPS-040 — System health
Dependencies: OPS-020, OPS-030, OPS-080. Owner: unassigned.
- [ ] Find existing telemetry and GPU monitoring integration, build read-only bounded adapters behind trusted main, never spawn arbitrary shell from renderer. Support non-NVIDIA and unavailable metrics.
- [ ] Implement CPU/RAM/disk/network/GPU/service status, per-GPU stacked panels and presets; stop sampling when disabled, avoid resource-heavy polling, isolate remote host scopes.
- [ ] Use mock fixtures only for UI development; prove real Windows results with actual hardware when available.
- Test: no GPU, multiple GPU, unavailable sensor, poll failure, restart, detached panel, sampling pause and workload comparison.
- Acceptance: values and timestamps match OS/adapter, no fake data, no unapproved remote scans. Rollback: stop adapters/disable panels.

### OPS-050 — Personal mode
Dependencies: OPS-020, OPS-030, OPS-080. Owner: unassigned.
- [ ] Compose existing tasks, schedule/routines and authorized connector views; preserve personal data locality.
- [ ] Add links to existing editors and approval states, private daily summary, opt-in templates. No automatic messages or calendar edits absent authorization.
- Test: no connector, revoked connector, timezone, paused routine, private summary redaction, failed/retried approved routine.
- Acceptance: private task and routine state correctly shown; no new external writes. Rollback: remove mode entry; existing routines intact.

### OPS-060 — GitHub engineering
Dependencies: OPS-020, OPS-030, OPS-080. Owner: unassigned.
- [ ] Inspect existing GitHub integration and auth; support read-only repository/branch discovery, current AGENTS.md, canonical roadmap and PR/check evidence. Do not automatically clone arbitrary URLs or leak tokens.
- [ ] Use stable task IDs and remote evidence, link local execution to GitHub task; document missing guide and let user explicitly bootstrap it. Never overwrite existing instructions.
- [ ] Delegate code work to selected provider/agent in isolated worktree; each checkpoint is committed/pushed and tracker updated. Merge only under repository policy.
- Test: missing guide, stale branch, unauthorized repo, concurrent tracker edits, failed checks, approved documentation PR, blocked merge, redacted logs.
- Acceptance: remote tracker matches repository, no false complete or unsafe merge. Rollback: disable writes; retain references.

### OPS-070 — Agent orchestration
Dependencies: OPS-030, OPS-060, OPS-080. Owner: unassigned.
- [ ] Reuse agent identities, provider configuration, workflows and queue. Define lead, implementer, QA and reviewer assignments without claiming distinct review when one agent acts.
- [ ] Support user-selected local/cloud providers, explicit resource/cost/privacy limits, queue and failure recovery; preserve sessions and existing model configuration.
- [ ] Add handover evidence and status, retry/cancel with real backend outcomes. No new cloud fallback or private context sharing by default.
- Test: parallel independent tasks, dependency block, provider unavailable, cancellation, restart, no duplicate execution and authorized fallback.
- Acceptance: visible accountable assignments and durable handover; no silent permission or provider changes. Rollback: disable dispatcher, retain assignments/history.

### OPS-080 — Trusted permissions and approvals
Dependencies: OPS-001, OPS-010. Owner: unassigned.
- [ ] Map current Workspace only / Ask first / Full access and provider capability differences. Design trusted action broker using existing approval and IPC paths. Do not treat mode or text classification as authorization.
- [ ] Validate exact action/target, scope, identity, expiration, limits and recovery. Deny arbitrary shell in broker; protect against path traversal, symlink escape and stale approvals.
- [ ] Add pending approval details and emergency pause/stop with bounded cancellation; clearly indicate providers that cannot be stopped or confined. Resume is separate.
- Test: unauthorized IPC sender, malformed target, revoked/expired approval, changed target, elevated/destructive action, direct provider bypass analysis, pause/resume and no replay.
- Acceptance: unauthorized operations do not execute through the broker, user sees actual scope and limitations, existing security tests pass. Rollback: disable new automated actions; never loosen existing permissions.

### OPS-090 — Routines and summaries
Dependencies: OPS-030, OPS-040, OPS-050, OPS-080. Owner: unassigned.
- [ ] Reuse RoutineStore, workflow scheduler and existing run records; add disabled templates with cadence, scope, risk, timezone and resource bounds.
- [ ] Add opt-in activation, pause/resume, deduplicated occurrence IDs and summaries; separate reporting from side effects.
- Test: clock/timezone changes, overnight windows, duplicate triggers, restart, failed job and paused routine.
- Acceptance: no unsolicited schedules, no duplicate runs or unapproved mutation, accurate report. Rollback: pause new routines without deleting prior history.

### OPS-100 — Independent QA and compatibility
Dependencies: OPS-020 through OPS-090. Owner: unassigned.
- [ ] Run focused checks under existing AGENTS rules, then require CI for broad checks. Verify desktop, preview/mock bridge, public web and mobile impact; preserve frozen Team API and older hosts.
- [ ] Independently exercise end-to-end mode selection, task claim, test approval, cancellation/recovery, data preservation, remote offline, existing chat and routine behavior.
- [ ] Inspect access control, redaction, resource usage, dark/light/narrow UI and keyboard. Document failures as child tasks and retest exact candidate SHA.
- Acceptance: required checks pass, independent evidence exists and no material blocker remains. Rollback: feature flag off or revert unshipped changes.

### OPS-110 — Windows packaging and release
Dependencies: OPS-100. Owner: unassigned.
- [ ] Use existing Windows release/dry-run pipelines, no new signing secrets or production deploy. Produce candidate artifacts from exact reviewed SHA.
- [ ] Test clean install and upgrade with isolated profiles, verify data retention, startup, mode navigation, task persistence and uninstall. Verify hash/signature where applicable.
- [ ] Capture build artifact and evidence; request maintainer release approval. Do not publish an unverified installer.
- Acceptance: Windows candidate verified, compatibility checked, rollback/recovery documented; release separately authorized.

## Agent checkpoint requirements

Read root AGENTS.md and this guide first. Before changing code, claim a child ID in a remote issue/draft PR or tracker change; verify dependencies and owner. Use dedicated branch/worktree, preserve original rules, and push every coherent checkpoint. Update this guide and the README mirror in the same PR. An unchecked task remains open even if code exists. Only mark DONE when accepted tests and reviews are evidenced and integrated. Record UTC timestamp, owner, task ID, branch/base SHA, candidate revision, exact commands/exit codes, CI/PR links, blockers and next action. Keep redacted evidence, no secrets. Existing root instructions require narrow local checks, broad checks in CI, and real E2E except protected Vitest areas; follow them. No fake independent review, fake tests, fake live data or silent bypass. No automatic release.

Child record: ID / parent / owner / state / dependencies / requirement / current behavior / code paths / implementation steps / exact test commands and expected results / evidence / risks / rollback / PR / next action. Add each child vertically to both roadmap blocks. No task can claim completion from planning alone.

## Evidence and handover

Initial documentation checkpoint: this specification, operations profile and homepage roadmap establish the design and rules. No native renderer/backend, IPC, scheduler, migration or permissions implementation is verified by this checkpoint. Start OPS-001 on the current integration revision. The profile can be used manually in current OpenBot; it is guidance, not new authorization or enforcement.
