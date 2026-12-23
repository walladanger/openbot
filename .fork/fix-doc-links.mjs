#!/usr/bin/env node
// Points Markdown links that this repo can't follow at upstream OpenBot instead.
//
// A fork keeps only part of upstream (and its own README.md), so some upstream
// docs link to files this repo leaves out (the keep/remove lists in
// .fork/config.json), or to sections of upstream's README that this repo's
// README doesn't have. Links that are broken upstream too are left alone. Those links are rewritten to the same file
// on GitHub in the upstream repo, so the docs stay readable and
// `bun run check:doc-links` passes. Run from the repo root after a sync.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const config = JSON.parse(fs.readFileSync(path.join(root, ".fork", "config.json"), "utf8"));
const upstreamWeb = `${config.upstream.replace(/\.git$/, "")}/blob/${config.branch ?? "main"}`;
const ownFiles = new Set((config.own ?? []).filter((p) => !p.endsWith("/")));
const matches = (file, patterns) => (patterns ?? []).some((p) => (p.endsWith("/") ? file.startsWith(p) : file === p));
// True for a path that upstream has but this repo leaves out on purpose.
const leftOut = (file) =>
  (config.keep ? !matches(file, config.keep) : false) ||
  (matches(file, config.remove) && !matches(file, config.removeExcept));

const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "-z", "--", "*.md"], {
  cwd: root,
  encoding: "utf8",
})
  .split("\0")
  .filter((f) => f && !f.startsWith(".fork/") && !ownFiles.has(f) && fs.existsSync(path.join(root, f)));

const isExternal = (target) => /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("#") || target.startsWith("/");

const rewrite = (file, target) => {
  if (isExternal(target)) return null;
  const hash = target.indexOf("#");
  const linkPath = hash === -1 ? target : target.slice(0, hash);
  const anchor = hash === -1 ? "" : target.slice(hash);
  if (!linkPath) return null;
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(file), decodeURI(linkPath)));
  if (resolved.startsWith("..")) return null;
  const missing = !fs.existsSync(path.join(root, resolved)) && leftOut(resolved);
  const ownSection = anchor !== "" && ownFiles.has(resolved);
  if (!missing && !ownSection) return null;
  return `${upstreamWeb}/${resolved}${anchor}`;
};

let changedLinks = 0;
let changedFiles = 0;
for (const file of files) {
  const full = path.join(root, file);
  const text = fs.readFileSync(full, "utf8");
  let count = 0;
  const swap = (whole, target, build) => {
    const next = rewrite(file, target);
    if (!next) return whole;
    count += 1;
    return build(next);
  };
  const fixProse = (prose) =>
    prose
      // Inline links and images: [text](target) or [text](target "title")
      .replace(/(\]\()([^)\s]+)((?:\s+"[^"]*")?\))/g, (whole, open, target, close) =>
        swap(whole, target, (next) => `${open}${next}${close}`),
      )
      // Reference definitions: [name]: target
      .replace(/^(\s{0,3}\[[^\]]+\]:\s*)(\S+)/gm, (whole, lead, target) =>
        swap(whole, target, (next) => `${lead}${next}`),
      );
  // Leave fenced code blocks and inline code alone: links there are examples.
  const out = text
    .split(/(^[ \t]*(?:```|~~~)[^\n]*\n[\s\S]*?^[ \t]*(?:```|~~~)[ \t]*$|`[^`\n]+`)/m)
    .map((part, i) => (i % 2 === 1 ? part : fixProse(part)))
    .join("");
  if (count > 0) {
    fs.writeFileSync(full, out);
    changedLinks += count;
    changedFiles += 1;
  }
}
console.log(`fix-doc-links: pointed ${changedLinks} link(s) in ${changedFiles} file(s) at upstream.`);
