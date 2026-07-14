import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs, loadConfig, resolveCheckIds, ALL_CHECK_IDS, writeResultsFile } from "../src/run.js";

test("parseArgs reads --key value pairs", () => {
  const args = parseArgs(["--owner", "acme", "--repo", "app", "--since", "2026-01-01"]);
  assert.deepEqual(args, { owner: "acme", repo: "app", since: "2026-01-01" });
});

test("parseArgs treats a trailing flag with no value as boolean true", () => {
  const args = parseArgs(["--owner", "acme", "--verbose"]);
  assert.deepEqual(args, { owner: "acme", verbose: true });
});

test("resolveCheckIds returns all checks for 'all' or no argument", () => {
  assert.deepEqual(resolveCheckIds(undefined), ALL_CHECK_IDS);
  assert.deepEqual(resolveCheckIds("all"), ALL_CHECK_IDS);
});

test("resolveCheckIds parses a single check id", () => {
  assert.deepEqual(resolveCheckIds("branch-protection"), ["branch-protection"]);
});

test("resolveCheckIds parses a comma-separated list, preserving order", () => {
  assert.deepEqual(resolveCheckIds("status-checks,branch-protection"), [
    "status-checks",
    "branch-protection",
  ]);
});

test("resolveCheckIds throws on an unknown check id", () => {
  assert.throws(() => resolveCheckIds("not-a-real-check"), /Unknown check id/);
});

test("loadConfig takes owner/repo/branch/since/until only from CLI args, never from env", () => {
  const env = {
    GITHUB_OWNER: "env-owner",
    GITHUB_REPO: "env-repo",
    GITHUB_BRANCH: "develop",
  };
  const config = loadConfig(
    [
      "--owner", "cli-owner",
      "--repo", "cli-repo",
      "--branch", "cli-branch",
      "--since", "2026-01-01T00:00:00Z",
      "--until", "2026-06-01T00:00:00Z",
    ],
    env,
  );

  assert.equal(config.owner, "cli-owner");
  assert.equal(config.repo, "cli-repo");
  assert.equal(config.branch, "cli-branch");
  assert.equal(config.since, "2026-01-01T00:00:00Z");
  assert.equal(config.until, "2026-06-01T00:00:00Z");
  assert.deepEqual(config.checkIds, ALL_CHECK_IDS);
});

test("loadConfig throws when --owner/--repo are missing, even if GITHUB_OWNER/GITHUB_REPO are set in env", () => {
  assert.throws(() => loadConfig([], {}), /Missing target repo/);
  assert.throws(
    () => loadConfig([], { GITHUB_OWNER: "env-owner", GITHUB_REPO: "env-repo" }),
    /Missing target repo/,
  );
});

test("loadConfig throws when --branch is missing — there is no default", () => {
  assert.throws(() => loadConfig(["--owner", "o", "--repo", "r"], {}), /Missing --branch/);
});

test("loadConfig requires --since/--until when the (default 'all') check set includes pr-approval-audit or no-direct-commits", () => {
  assert.throws(
    () => loadConfig(["--owner", "o", "--repo", "r", "--branch", "main"], {}),
    /--since and --until are both required when running: pr-approval-audit, no-direct-commits/,
  );
});

test("loadConfig requires --since/--until when --check pr-approval-audit is requested alone", () => {
  assert.throws(
    () => loadConfig(["--owner", "o", "--repo", "r", "--branch", "main", "--check", "pr-approval-audit"], {}),
    /--since and --until are both required when running: pr-approval-audit/,
  );

  const config = loadConfig(
    [
      "--owner", "o", "--repo", "r", "--branch", "main", "--check", "pr-approval-audit",
      "--since", "2026-01-01T00:00:00Z", "--until", "2026-06-01T00:00:00Z",
    ],
    {},
  );
  assert.equal(config.since, "2026-01-01T00:00:00Z");
  assert.equal(config.until, "2026-06-01T00:00:00Z");
});

test("loadConfig requires --since/--until when --check no-direct-commits is requested alone", () => {
  assert.throws(
    () => loadConfig(["--owner", "o", "--repo", "r", "--branch", "main", "--check", "no-direct-commits"], {}),
    /--since and --until are both required when running: no-direct-commits/,
  );
});

test("loadConfig requires only one of --since/--until to be missing to throw", () => {
  assert.throws(
    () =>
      loadConfig(
        ["--owner", "o", "--repo", "r", "--branch", "main", "--check", "pr-approval-audit", "--since", "2026-01-01T00:00:00Z"],
        {},
      ),
    /--since and --until are both required/,
  );
});

test("loadConfig does NOT require --since/--until for branch-protection alone, defaulting to a 90-day lookback", () => {
  const config = loadConfig(["--owner", "o", "--repo", "r", "--branch", "main", "--check", "branch-protection"], {});

  const untilMs = new Date(config.until).getTime();
  const sinceMs = new Date(config.since).getTime();
  const ninetyDaysMs = 90 * 24 * 60 * 60 * 1000;

  assert.ok(Date.now() - untilMs < 5000, "until should default to ~now");
  assert.equal(untilMs - sinceMs, ninetyDaysMs);
});

test("loadConfig does NOT require --since/--until for status-checks alone", () => {
  const config = loadConfig(["--owner", "o", "--repo", "r", "--branch", "main", "--check", "status-checks"], {});
  assert.ok(config.since);
  assert.ok(config.until);
});

test("for checks that don't require a date range, --until can be set independently, still defaulting since to 90 days before it", () => {
  const config = loadConfig(
    ["--owner", "o", "--repo", "r", "--branch", "main", "--check", "branch-protection", "--until", "2026-06-01T00:00:00Z"],
    {},
  );
  assert.equal(config.until, "2026-06-01T00:00:00Z");
  assert.equal(config.since, "2026-03-03T00:00:00.000Z");
});

test("loadConfig passes --check through to checkIds", () => {
  const config = loadConfig(
    [
      "--owner", "o", "--repo", "r", "--branch", "main", "--check", "no-direct-commits",
      "--since", "2026-01-01T00:00:00Z", "--until", "2026-06-01T00:00:00Z",
    ],
    {},
  );
  assert.deepEqual(config.checkIds, ["no-direct-commits"]);
});

test("loadConfig defaults outPath and postEndpoint, overridable via --out/--endpoint", () => {
  const base = ["--owner", "o", "--repo", "r", "--branch", "main", "--check", "branch-protection"];

  const defaults = loadConfig(base, {});
  assert.equal(defaults.outPath, "./data/results.json");
  assert.equal(defaults.postEndpoint, "http://localhost:4000/scan-results");

  const overridden = loadConfig(
    [...base, "--out", "custom.json", "--endpoint", "http://example.com/hook"],
    {},
  );
  assert.equal(overridden.outPath, "custom.json");
  assert.equal(overridden.postEndpoint, "http://example.com/hook");
});

test("writeResultsFile writes pretty-printed JSON to the given path, creating directories as needed", () => {
  const dir = mkdtempSync(join(tmpdir(), "run-test-"));
  const outPath = join(dir, "nested", "results.json");
  const summary = { scanId: "abc", overallResult: "PASS", checks: [] };

  writeResultsFile(outPath, summary);

  const written = JSON.parse(readFileSync(outPath, "utf8"));
  assert.deepEqual(written, summary);
});
