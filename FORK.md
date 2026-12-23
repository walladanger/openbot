# How this repo follows upstream OpenBot

Upstream ([nightly-labs/openbot](https://github.com/nightly-labs/openbot)) rewrites its git history, so a normal `git merge` from upstream can't work. Instead, each sync rebuilds this repo's files from a fresh copy of upstream:

1. `.fork/sync-upstream.mjs` fetches upstream (`main` unless you pick another ref).
2. It copies every upstream file except `.github/`.
3. It keeps this repo's own files on top (`own` in `.fork/config.json`: `.fork/`, `.github/` and this file). Your `.github/` folder is yours, so upstream's workflows never come back by themselves.
4. `.fork/upstream.json` records the upstream commit and version.

The upstream-sync workflow then runs `bun install` and the `check` command from `.fork/config.json`, commits the result to the `upstream-sync` branch and opens a pull request into `main`. Merge it with **Create a merge commit**.

The phone app and the Windows app also live on their own in [OpenBot-Android](https://github.com/walladanger/OpenBot-Android) and [OpenBot-Desktop](https://github.com/walladanger/OpenBot-Desktop), which follow upstream the same way.

## Your edits

Keep your own changes on `feat/walladanger-production-edit`, never on `main`. After each sync PR is merged, merge `main` into that branch (`Update-Forks.ps1 -Repo OpenBot` does this for you). Upstream's changes then reach your edits as a normal merge.

## When the workflow can't run

GitHub can block scheduled or event-started runs (owner-only Actions policies, new workflows). Start it from the Actions tab with **Run workflow**, or run the same thing on your PC:

```
node .fork/sync-upstream.mjs
git commit -m "chore: sync upstream OpenBot"
```

If GitHub refuses to let the workflow open pull requests, turn on **Settings > Actions > General > Allow GitHub Actions to create and approve pull requests**, or add a `SYNC_TOKEN` secret with a token that can.
