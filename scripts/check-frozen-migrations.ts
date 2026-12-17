import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { frozenMigrationProblems, MIGRATIONS_DIR } from "./frozen-migrations";

function git(...args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 });
}

export function releaseTagFrom(refs: string): string | undefined {
  return /(?:^|\/)(v\d+\.\d+\.\d+)$/m.exec(refs)?.[1];
}

// A recovered or fresh checkout may carry no v* tag at all, neither on origin nor locally. Then
// nothing is released yet, so the released-file rules have no baseline; the structural rules below
// still run. Tags appear again as soon as a release is made, and the check tightens by itself.
function newestReleaseTag(): string | undefined {
  let tags: string;
  try {
    tags = git("ls-remote", "--tags", "--refs", "--sort=-v:refname", "origin", "v*");
  } catch {
    tags = "";
  }
  return releaseTagFrom(tags) ?? releaseTagFrom(git("tag", "--list", "--sort=-v:refname", "v*"));
}

const tagFlag = process.argv.indexOf("--tag");
const tag = tagFlag === -1 ? newestReleaseTag() : (process.argv[tagFlag + 1] ?? "");
if (tag !== undefined) {
  try {
    git("rev-parse", "--verify", "--quiet", `refs/tags/${tag}^{commit}`);
  } catch {
    git("fetch", "--quiet", "--no-tags", "--depth=1", "origin", `refs/tags/${tag}:refs/tags/${tag}`);
  }
}

const releasedFiles = new Map<string, string>();
if (tag !== undefined) {
  for (const path of git("ls-tree", "--name-only", tag, "--", `${MIGRATIONS_DIR}/`).split("\n").filter(Boolean)) {
    releasedFiles.set(path.slice(MIGRATIONS_DIR.length + 1), git("show", `${tag}:${path}`));
  }
}
const current = new Map(
  readdirSync(MIGRATIONS_DIR).map((file) => [file, readFileSync(join(MIGRATIONS_DIR, file), "utf8")]),
);

const problems = frozenMigrationProblems(current, { tag: tag ?? "unreleased", files: releasedFiles });
if (problems.length > 0) {
  process.stderr.write(
    [
      `These migrations break the frozen-migration rules (compared with ${tag}):`,
      ...problems.map((problem) => `- ${MIGRATIONS_DIR}/${problem}`),
      "",
      "See src/backend/AGENTS.md#frozen-migrations.",
      "",
    ].join("\n"),
  );
  process.exit(1);
}
const scope =
  tag === undefined
    ? "no v* release tag yet, structural rules only"
    : releasedFiles.size > 0
      ? `${releasedFiles.size} released files unchanged`
      : "no frozen files in the tag yet";
process.stdout.write(`Migrations are frozen: ${tag ?? "unreleased"}, ${scope}.\n`);
