#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const FULL_SHA = /^[0-9a-f]{40}$/;
const REGULAR_FILE_MODE = "100644";
// An executable regular file. Every one in the tree is a box-kit script under
// ops/selfhost/; see entryModeIsSafe.
const EXECUTABLE_FILE_MODE = "100755";

const UI_STYLE_FILES = new Set(["src/app/globals.css"]);
const UI_PRESENTATION_COMPONENTS = new Set([
  "src/components/site-footer.tsx",
  "src/components/site-header.tsx",
]);
const UI_PUBLIC_ASSET =
  /\.(?:avif|gif|ico|jpe?g|mp4|png|svg|webm|webp|woff2?)$/i;

const STRICT_FILES = new Set([
  ".claude/launch.json",
  ".env",
  ".env.example",
  ".gitignore",
  ".nvmrc",
  ".vercelignore",
  "AGENTS.md",
  "CLAUDE.md",
  "README.md",
  "docs/ARCHITECTURE.md",
  "docs/DECISIONS.md",
  "docs/PRODUCTION-OPERATIONS.md",
  "docs/RELEASING.md",
  "eslint.config.mjs",
  "next.config.js",
  "next.config.mjs",
  "next.config.ts",
  "package-lock.json",
  "package.json",
  "playwright.config.ts",
  "playwright.midseason.config.ts",
  "playwright.postseason.config.ts",
  "postcss.config.js",
  "postcss.config.mjs",
  "postcss.config.ts",
  // The service worker behind phone alerts: code that stays on players'
  // phones between visits, unlike the artwork beside it in public/.
  "public/sw.js",
  // Runs once as each server process starts (it begins the page counts).
  "src/instrumentation.ts",
  // The Next proxy that re-issued the session cookie on page loads, removed
  // 2026-10-14 (a separate, often-cold Vercel function on every signed-in
  // page load; POST /api/auth/refresh does it weekly now). Named so its
  // deletion stays strict without impact flags; session-refresh.test.ts
  // refuses a new one.
  "src/proxy.ts",
  "tsconfig.json",
  "vercel.json",
  "vitest.config.mts",
  "vitest.integration.config.mts",
  "vitest.pg.config.mts",
]);

const STRICT_PREFIXES = [
  ".github/",
  "ops/",
  "prisma/",
  "scripts/",
  "src/app/actions/",
  "src/app/api/",
  "src/lib/",
];

const TEST_FILE = /(?:^|\/)[^/]+\.(?:test|spec)\.(?:[cm]?[jt]sx?)$/;
// The three Playwright suites with their helpers, seeds and global setups.
// The app never imports them and the PostgreSQL suite never loads them
// (src/lib/release-classification.test.ts checks both).
const BROWSER_TEST_PREFIXES = ["e2e/", "e2e-mid/", "e2e-postseason/"];
const TEST_PREFIXES = [...BROWSER_TEST_PREFIXES, "test/"];
const DOC_PREFIXES = ["docs/"];
// Artwork exports kept outside public/: Next serves only public/ and bundles
// only what code imports, and nothing imports these. They stay strict for
// review, with no DB or scheduler controls, and cannot move the ratchet. Any
// other kind of file under brand/ is still an unknown path.
const BRAND_ARTWORK_PREFIX = "brand/";

// The mutation ratchet (scripts/mutation-guard.mjs) deletes each protected
// guard and runs the PostgreSQL integration suite. Its verdict can only move
// when a change reaches the guarded code, that suite or anything it imports,
// or the scripts, configs, packages and workflow that run it. needs_mutation
// is false only when EVERY changed file is a kind none of that loads: a page
// or component, a presentation asset, documentation, or a browser/unit test.
// Every other path, unknown ones included, runs the ratchet. The prefixes
// below are refused even inside those kinds, and
// src/lib/release-classification.test.ts walks the suite's imports and the
// guard's FILES list so a file either of them reaches can never be neutral.
const MUTATION_SENSITIVE_PREFIXES = [
  ".github/",
  "ops/",
  "prisma/",
  "scripts/",
  "src/app/actions/",
  "src/app/api/",
  "src/lib/",
  "test/",
];
// Route handlers outside src/app/api are server entry points the suite can
// import directly (test/integration imports src/app/recap/route.ts).
const MUTATION_SENSITIVE_APP_FILE = /^src\/app\/(?:.+\/)?route\.[cm]?[jt]sx?$/;
const MUTATION_NEUTRAL_DOCS = new Set(["AGENTS.md", "CLAUDE.md", "README.md"]);

const SCHEDULER_PREFIXES = [
  "ops/",
  "src/app/api/cron/",
  "src/app/api/health/automation/",
];
const SCHEDULER_LIBRARY =
  /^src\/lib\/(?:automation(?:-|\.)|cron(?:-|\.)|external-automation-scheduler(?:\.|$))/;
// Everything under ops/ is scheduler plumbing unless it is named here. These
// are hosted or installed independently of the website release and its
// scheduler (they are the ops/ entries .vercelignore keeps out of the website
// upload), so they stay strict for review through STRICT_PREFIXES without
// selecting a scheduler pause. The self-hosting kit reaches the box only
// through install-kit.sh at a verified commit, a separate recorded operation,
// and the legacy-origin redirects deploy on their own. The list is an
// exemption, not an allowlist: a new ops/ folder, such as a second scheduler
// worker, selects scheduler controls until someone adds it here on purpose.
export const INDEPENDENT_OPS_PREFIXES = [
  "ops/dota-lobby-bot/",
  "ops/dota-lobby-relay/",
  "ops/selfhost/",
  "ops/vercel-redirect/",
];

function isSchedulerPath(path) {
  if (INDEPENDENT_OPS_PREFIXES.some((prefix) => path.startsWith(prefix))) {
    return false;
  }
  return (
    SCHEDULER_PREFIXES.some((prefix) => path.startsWith(prefix)) ||
    SCHEDULER_LIBRARY.test(path)
  );
}

// A plain deletion of a regular file is judged like a modification of that
// path, except in the schema and scheduler surfaces, where removing a file
// (a migration, the worker, the cron route or its libraries) still selects
// every control. Renames, copies and type changes stay fail-closed everywhere.
const DELETED_FILE_MODE = "000000";

function fail(message) {
  throw new Error(`release classifier: ${message}`);
}

function runGit(args, cwd) {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error) fail(`could not run git: ${result.error.message}`);
  if (result.signal) fail(`git ${args[0]} ended from signal ${result.signal}`);
  return result;
}

function requireGitSuccess(args, cwd) {
  const result = runGit(args, cwd);
  if (result.status !== 0) {
    const detail = [result.stderr, result.stdout]
      .filter(Boolean)
      .join("\n")
      .trim();
    fail(`git ${args[0]} failed${detail ? `: ${detail}` : ""}`);
  }
  return result.stdout;
}

function takeToken(tokens, cursor, label) {
  if (cursor.index >= tokens.length)
    fail(`malformed git diff: missing ${label}`);
  const value = tokens[cursor.index];
  cursor.index += 1;
  if (!value) fail(`malformed git diff: empty ${label}`);
  return value;
}

function nulTokens(output) {
  const tokens = output.split("\0");
  if (tokens.at(-1) === "") tokens.pop();
  return tokens;
}

/** Parse `git diff --name-status -z --find-renames`. */
export function parseNameStatus(output) {
  const tokens = nulTokens(output);
  const cursor = { index: 0 };
  const entries = [];

  while (cursor.index < tokens.length) {
    const status = takeToken(tokens, cursor, "status");
    if (!/^[A-Z][0-9]*$/.test(status)) {
      fail(`malformed git diff status ${JSON.stringify(status)}`);
    }
    const code = status[0];
    if (code === "R" || code === "C") {
      entries.push({
        status,
        code,
        oldPath: takeToken(tokens, cursor, "old path"),
        path: takeToken(tokens, cursor, "new path"),
      });
    } else {
      entries.push({
        status,
        code,
        oldPath: null,
        path: takeToken(tokens, cursor, "path"),
      });
    }
  }

  return entries;
}

/** Parse `git diff --raw -z --find-renames --no-abbrev`. */
export function parseRawDiff(output) {
  const tokens = nulTokens(output);
  const cursor = { index: 0 };
  const entries = [];

  while (cursor.index < tokens.length) {
    const header = takeToken(tokens, cursor, "raw header");
    const match = header.match(
      /^:([0-7]{6}) ([0-7]{6}) ([0-9a-f]+) ([0-9a-f]+) ([A-Z][0-9]*)$/,
    );
    if (!match) fail(`malformed raw git diff header ${JSON.stringify(header)}`);
    const [, oldMode, newMode, , , status] = match;
    const code = status[0];
    if (code === "R" || code === "C") {
      entries.push({
        status,
        code,
        oldMode,
        newMode,
        oldPath: takeToken(tokens, cursor, "raw old path"),
        path: takeToken(tokens, cursor, "raw new path"),
      });
    } else {
      entries.push({
        status,
        code,
        oldMode,
        newMode,
        oldPath: null,
        path: takeToken(tokens, cursor, "raw path"),
      });
    }
  }

  return entries;
}

function mergeDiffMetadata(named, raw) {
  if (named.length !== raw.length) {
    fail("name-status and raw git diffs disagree on the changed-file count");
  }
  return named.map((entry, index) => {
    const rawEntry = raw[index];
    if (
      entry.status !== rawEntry.status ||
      entry.path !== rawEntry.path ||
      entry.oldPath !== rawEntry.oldPath
    ) {
      fail("name-status and raw git diffs disagree on a changed file");
    }
    return { ...entry, oldMode: rawEntry.oldMode, newMode: rawEntry.newMode };
  });
}

function isTestPath(path) {
  return (
    TEST_FILE.test(path) ||
    TEST_PREFIXES.some((prefix) => path.startsWith(prefix))
  );
}

function isNeutralPath(path) {
  return (
    DOC_PREFIXES.some((prefix) => path.startsWith(prefix)) ||
    isTestPath(path)
  );
}

function isBrandArtwork(path) {
  return path.startsWith(BRAND_ARTWORK_PREFIX) && UI_PUBLIC_ASSET.test(path);
}

function isStrictPath(path) {
  return (
    STRICT_FILES.has(path) ||
    /^\.env(?:\.|$)/.test(path) ||
    STRICT_PREFIXES.some((prefix) => path.startsWith(prefix)) ||
    isBrandArtwork(path)
  );
}

function isUiOnlyEntry(entry) {
  return (
    UI_STYLE_FILES.has(entry.path) ||
    (UI_PRESENTATION_COMPONENTS.has(entry.path) &&
      entry.code === "M" &&
      entry.presentationSafe === true) ||
    (entry.path.startsWith("public/") && UI_PUBLIC_ASSET.test(entry.path))
  );
}

function normalizedStaticClassNameLine(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith("<") || !trimmed.endsWith(">")) return null;

  const attribute = /(^|[\s<])className\s*=\s*(?:"[^"\r\n]*"|'[^'\r\n]*')/g;
  const matches = [...line.matchAll(attribute)];
  if (matches.length !== 1) return null;

  const match = matches[0];
  if (match.index === undefined) return null;
  const prefix = match[1];
  return `${line.slice(0, match.index)}${prefix}className=__STATIC_CLASS_LIST__${line.slice(match.index + match[0].length)}`;
}

/**
 * Accept only zero-context hunks where an existing JSX tag's static className
 * string is the sole changed source text. This intentionally rejects imports,
 * expressions, multiline attributes, handlers, and any other logic change.
 */
export function isStaticClassNameOnlyDiff(patch) {
  const hunks = [];
  let current = null;

  for (const line of patch.split(/\r?\n/)) {
    if (line.startsWith("@@ ")) {
      current = { removed: [], added: [] };
      hunks.push(current);
      continue;
    }
    if (
      line === "" ||
      line.startsWith("diff --git ") ||
      line.startsWith("index ") ||
      line.startsWith("--- ") ||
      line.startsWith("+++ ")
    ) {
      continue;
    }
    if (!current) return false;
    if (line.startsWith("-")) {
      current.removed.push(line.slice(1));
      continue;
    }
    if (line.startsWith("+")) {
      current.added.push(line.slice(1));
      continue;
    }
    // Zero-context diffs should contain no context or metadata inside a hunk.
    return false;
  }

  if (hunks.length === 0) return false;
  return hunks.every(({ removed, added }) => {
    if (removed.length === 0 || removed.length !== added.length) return false;
    return removed.every((oldLine, index) => {
      const normalizedOld = normalizedStaticClassNameLine(oldLine);
      const normalizedNew = normalizedStaticClassNameLine(added[index]);
      return normalizedOld !== null && normalizedOld === normalizedNew;
    });
  });
}

function isAppPath(path) {
  return path.startsWith("src/app/") || path.startsWith("src/components/");
}

function isMutationNeutralPath(path) {
  if (
    MUTATION_SENSITIVE_PREFIXES.some((prefix) => path.startsWith(prefix)) ||
    MUTATION_SENSITIVE_APP_FILE.test(path)
  ) {
    return false;
  }
  return (
    MUTATION_NEUTRAL_DOCS.has(path) ||
    DOC_PREFIXES.some((prefix) => path.startsWith(prefix)) ||
    BROWSER_TEST_PREFIXES.some((prefix) => path.startsWith(prefix)) ||
    TEST_FILE.test(path) ||
    isAppPath(path) ||
    (path.startsWith("public/") && UI_PUBLIC_ASSET.test(path)) ||
    isBrandArtwork(path)
  );
}

function impactForStrictPath(path) {
  if (isTestPath(path)) {
    return { needsDbRelease: false, needsSchedulerPause: false };
  }

  // Strict review of release plumbing is not itself a reason to run a schema
  // writer. Only a committed Prisma/schema surface selects the DB-release
  // procedure; malformed/unknown changes are handled fail-closed by the caller.
  const needsDbRelease = path.startsWith("prisma/");
  const needsSchedulerPause = needsDbRelease || isSchedulerPath(path);
  return { needsDbRelease, needsSchedulerPause };
}

function isDeletionFailClosedPath(path) {
  return path.startsWith("prisma/") || isSchedulerPath(path);
}

function entryModeIsSafe(entry) {
  if (entry.code === "A") {
    return (
      entry.oldMode === DELETED_FILE_MODE && entry.newMode === REGULAR_FILE_MODE
    );
  }
  if (entry.code === "D") {
    return (
      entry.oldMode === REGULAR_FILE_MODE && entry.newMode === DELETED_FILE_MODE
    );
  }
  if (entry.code !== "M" || entry.oldMode !== entry.newMode) return false;
  if (entry.newMode === REGULAR_FILE_MODE) return true;
  // An edit that keeps an executable file executable is judged by its path,
  // like any edit, where that path is production-sensitive anyway (the box
  // kit's scripts). It used to select every control: #103's one-line edit to
  // ops/selfhost/provision-base.sh made the next release a maintenance
  // release. A new or deleted executable, a mode change, a symlink and a
  // submodule stay fail-closed, and so does an executable outside the strict
  // paths, which could otherwise reach the UI-only or application lanes.
  return entry.newMode === EXECUTABLE_FILE_MODE && isStrictPath(entry.path);
}

function resultFor(
  lane,
  changedFiles,
  reasons,
  {
    needsDbRelease = false,
    needsSchedulerPause = false,
    needsMutation = true,
  } = {},
) {
  if (!needsMutation) {
    reasons.push(
      "mutation ratchet not needed: no changed file reaches the guarded claims, the PostgreSQL suite or the tools that run it",
    );
  }
  return {
    lane,
    changedFiles,
    reasons,
    needs_postgres: lane !== "ui-only",
    needs_mutation: needsMutation,
    needs_e2e: true,
    needs_db_release: needsDbRelease,
    needs_scheduler_pause: needsSchedulerPause,
  };
}

export function classifyEntries(entries) {
  if (entries.length === 0) fail("base and head have no changed files");

  const changedFiles = entries.flatMap((entry) =>
    entry.oldPath ? [entry.oldPath, entry.path] : [entry.path],
  );
  const reasons = [];
  let sawUi = false;
  let sawApp = false;
  let sawStrict = false;
  let needsDbRelease = false;
  let needsSchedulerPause = false;
  let needsMutation = false;

  for (const entry of entries) {
    const label = entry.oldPath
      ? `${entry.oldPath} -> ${entry.path}`
      : entry.path;

    if (
      (entry.code !== "A" && entry.code !== "M" && entry.code !== "D") ||
      entry.status !== entry.code ||
      entry.oldPath !== null
    ) {
      sawStrict = true;
      needsDbRelease = true;
      needsSchedulerPause = true;
      needsMutation = true;
      reasons.push(
        `${entry.status} ${label}: only additions/modifications and plain deletions qualify`,
      );
      continue;
    }
    if (!entryModeIsSafe(entry)) {
      sawStrict = true;
      needsDbRelease = true;
      needsSchedulerPause = true;
      needsMutation = true;
      reasons.push(
        `${entry.status} ${label}: file type or mode is not an unchanged regular 100644 file (or an unchanged 100755 one on a production-sensitive path)`,
      );
      continue;
    }
    if (entry.code === "D" && isDeletionFailClosedPath(entry.path)) {
      sawStrict = true;
      needsDbRelease = true;
      needsSchedulerPause = true;
      needsMutation = true;
      reasons.push(
        `${entry.status} ${label}: deleting a schema or scheduler file requires database release and scheduler controls`,
      );
      continue;
    }
    // Judged per path, independently of the lane: an unknown path is never
    // mutation-neutral, so it still runs the ratchet below.
    if (!isMutationNeutralPath(entry.path)) needsMutation = true;
    if (isStrictPath(entry.path)) {
      sawStrict = true;
      const impact = impactForStrictPath(entry.path);
      needsDbRelease ||= impact.needsDbRelease;
      needsSchedulerPause ||= impact.needsSchedulerPause;
      const impactReason = impact.needsDbRelease
        ? "; database release and scheduler controls required"
        : impact.needsSchedulerPause
          ? "; scheduler controls required"
          : "";
      reasons.push(
        `${entry.status} ${label}: production-sensitive path${impactReason}`,
      );
      continue;
    }
    if (isNeutralPath(entry.path)) {
      reasons.push(`${entry.status} ${label}: neutral documentation/test path`);
      continue;
    }
    if (isUiOnlyEntry(entry)) {
      sawUi = true;
      reasons.push(`${entry.status} ${label}: verified UI-only change`);
      continue;
    }
    if (isAppPath(entry.path)) {
      sawApp = true;
      reasons.push(`${entry.status} ${label}: application path`);
      continue;
    }
    sawStrict = true;
    needsDbRelease = true;
    needsSchedulerPause = true;
    reasons.push(`${entry.status} ${label}: unknown path`);
  }

  if (sawStrict) {
    return resultFor("strict", changedFiles, reasons, {
      needsDbRelease,
      needsSchedulerPause,
      needsMutation,
    });
  }
  if (sawApp) return resultFor("app", changedFiles, reasons, { needsMutation });
  if (sawUi) {
    return resultFor("ui-only", changedFiles, reasons, { needsMutation });
  }

  reasons.push(
    "no deployable UI or application change established a fast lane",
  );
  return resultFor("strict", changedFiles, reasons, { needsMutation });
}

function verifyFullCommitSha(sha, label, cwd) {
  if (!FULL_SHA.test(sha))
    fail(`${label} must be a full lowercase 40-character SHA`);
  const resolved = requireGitSuccess(
    ["rev-parse", "--verify", `${sha}^{commit}`],
    cwd,
  ).trim();
  if (resolved !== sha)
    fail(`${label} did not resolve to the exact requested commit`);
}

export function classifyRelease({ base, head, cwd = process.cwd() }) {
  verifyFullCommitSha(base, "--base", cwd);
  verifyFullCommitSha(head, "--head", cwd);

  const ancestry = runGit(["merge-base", "--is-ancestor", base, head], cwd);
  if (ancestry.status === 1) fail("--base is not an ancestor of --head");
  if (ancestry.status !== 0) {
    const detail = ancestry.stderr.trim();
    fail(`could not verify commit ancestry${detail ? `: ${detail}` : ""}`);
  }

  const named = parseNameStatus(
    requireGitSuccess(
      [
        "diff",
        "--name-status",
        "-z",
        "--find-renames",
        "--find-copies-harder",
        base,
        head,
      ],
      cwd,
    ),
  );
  const raw = parseRawDiff(
    requireGitSuccess(
      [
        "diff",
        "--raw",
        "-z",
        "--find-renames",
        "--find-copies-harder",
        "--no-abbrev",
        base,
        head,
      ],
      cwd,
    ),
  );
  const entries = mergeDiffMetadata(named, raw).map((entry) => {
    if (
      !UI_PRESENTATION_COMPONENTS.has(entry.path) ||
      entry.code !== "M" ||
      !entryModeIsSafe(entry)
    ) {
      return entry;
    }
    const patch = requireGitSuccess(
      [
        "diff",
        "--unified=0",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        base,
        head,
        "--",
        entry.path,
      ],
      cwd,
    );
    return {
      ...entry,
      presentationSafe: isStaticClassNameOnlyDiff(patch),
    };
  });
  const result = classifyEntries(entries);
  return { baseSha: base, headSha: head, ...result };
}

function parseArgs(argv) {
  const values = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (!["--base", "--head", "--format"].includes(flag)) {
      fail(`unknown argument ${JSON.stringify(flag)}`);
    }
    if (values.has(flag)) fail(`duplicate argument ${flag}`);
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) fail(`missing value for ${flag}`);
    values.set(flag, value);
    index += 1;
  }
  for (const required of ["--base", "--head", "--format"]) {
    if (!values.has(required)) fail(`missing required argument ${required}`);
  }
  const format = values.get("--format");
  if (format !== "json" && format !== "github") {
    fail("--format must be json or github");
  }
  return {
    base: values.get("--base"),
    head: values.get("--head"),
    format,
  };
}

function githubOutput(result) {
  const keys = [
    "lane",
    "baseSha",
    "headSha",
    "needs_postgres",
    "needs_mutation",
    "needs_e2e",
    "needs_db_release",
    "needs_scheduler_pause",
  ];
  return keys.map((key) => `${key}=${String(result[key])}`).join("\n");
}

function main() {
  try {
    const { base, head, format } = parseArgs(process.argv.slice(2));
    const result = classifyRelease({ base, head });
    process.stdout.write(
      format === "json"
        ? `${JSON.stringify(result, null, 2)}\n`
        : `${githubOutput(result)}\n`,
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main();
}
