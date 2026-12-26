#!/usr/bin/env node
// Rebuilds this repo's files from upstream OpenBot (nightly-labs/openbot).
//
// Upstream rewrites its git history, so a normal `git merge` from upstream
// does not work for this repo. Instead each sync takes a fresh copy of
// upstream, keeps only the paths .fork/config.json asks for, puts this repo's
// own files (the "own" list) back on top, and leaves the result staged.
// The caller (the upstream-sync workflow or Update-Forks.ps1) commits it.
//
// Usage:  node .fork/sync-upstream.mjs [--ref <upstream branch, tag or commit>]
// Run it from the repo root. Needs git and Node 18 or newer, and bun for the
// post-sync step that refreshes bun.lock.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = process.cwd();
const configPath = path.join(root, ".fork", "config.json");
if (!fs.existsSync(configPath)) {
  console.error("Run this from the repo root: .fork/config.json was not found.");
  process.exit(2);
}
const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
const refArg = process.argv.indexOf("--ref");
const ref = refArg > -1 ? process.argv[refArg + 1] : config.branch;

const git = (args, cwd = root, opts = {}) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 1 << 30,
    stdio: ["ignore", "pipe", "inherit"],
    ...opts,
  });

// A pattern ending in "/" matches everything under that folder; any other
// pattern matches that exact file.
const matches = (file, patterns) => (patterns ?? []).some((p) => (p.endsWith("/") ? file.startsWith(p) : file === p));

const own = config.own ?? [];
const keep = config.keep ?? null;
const remove = config.remove ?? [];
const removeExcept = config.removeExcept ?? [];

// 1. Fetch upstream into a temporary folder.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "openbot-upstream-"));
const up = path.join(tmp, "upstream");
console.log(`Fetching ${config.upstream} ${ref}`);
git(["init", "-q", up], tmp);
git(["remote", "add", "origin", config.upstream], up);
git(["fetch", "-q", "--depth", "1", "--no-tags", "origin", ref], up);
git(["-c", "advice.detachedHead=false", "checkout", "-q", "FETCH_HEAD"], up);
const upSha = git(["rev-parse", "HEAD"], up).trim();
const upDate = git(["log", "-1", "--format=%cI", "HEAD"], up).trim();
const upVersion = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(up, "package.json"), "utf8")).version ?? "";
  } catch {
    return "";
  }
})();

// 2. Work out which upstream files this repo takes.
const upstreamFiles = git(["ls-files", "-z"], up)
  .split("\0")
  .filter(Boolean)
  .filter((f) => (keep ? matches(f, keep) : true))
  .filter((f) => !matches(f, remove) || matches(f, removeExcept))
  .filter((f) => !matches(f, own));

// 3. Remove every tracked file that is not one of this repo's own files.
const tracked = git(["ls-files", "-z"]).split("\0").filter(Boolean);
for (const f of tracked) {
  if (matches(f, own)) continue;
  fs.rmSync(path.join(root, f), { force: true });
}
// Drop folders that are now empty (but never .git).
const pruneEmpty = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git") continue;
    if (entry.isDirectory()) {
      const p = path.join(dir, entry.name);
      pruneEmpty(p);
      if (fs.readdirSync(p).length === 0) fs.rmdirSync(p);
    }
  }
};
pruneEmpty(root);

// 4. Copy the chosen upstream files in, keeping symlinks and the executable bit.
for (const f of upstreamFiles) {
  const from = path.join(up, f);
  const to = path.join(root, f);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  const st = fs.lstatSync(from);
  if (st.isSymbolicLink()) {
    fs.rmSync(to, { force: true });
    fs.symlinkSync(fs.readlinkSync(from), to);
  } else {
    fs.copyFileSync(from, to);
    fs.chmodSync(to, st.mode & 0o777);
  }
}

// 5. Record which upstream commit this is.
fs.writeFileSync(
  path.join(root, ".fork", "upstream.json"),
  JSON.stringify({ repository: config.upstream, ref, commit: upSha, committed: upDate, version: upVersion }, null, 2) +
    "\n",
);

// 6. Repo-specific clean-up (package.json, bun.lock and so on).
if (config.postSync) {
  console.log(`Running ${config.postSync.join(" ")}`);
  execFileSync(config.postSync[0], config.postSync.slice(1), { cwd: root, stdio: "inherit" });
}

// 7. Point doc links at upstream where they lead to files this repo leaves out.
const fixLinks = path.join(root, ".fork", "fix-doc-links.mjs");
if (fs.existsSync(fixLinks)) execFileSync(process.execPath, [fixLinks], { cwd: root, stdio: "inherit" });

fs.rmSync(tmp, { recursive: true, force: true });
git(["add", "-A"]);
const changed = git(["diff", "--cached", "--name-only"]).split("\n").filter(Boolean).length;
console.log(
  `Upstream ${upSha.slice(0, 10)} (${upVersion || "no version"}, ${upDate}): ${changed} file(s) changed and staged.`,
);
if (process.env.GITHUB_OUTPUT) {
  fs.appendFileSync(
    process.env.GITHUB_OUTPUT,
    `sha=${upSha}\nshort=${upSha.slice(0, 10)}\nversion=${upVersion}\nchanged=${changed}\n`,
  );
}
