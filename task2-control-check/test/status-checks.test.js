import { test } from "node:test";
import assert from "node:assert/strict";
import { checkStatusChecks } from "../src/checks/status-checks.js";

function makeOctokit({ protection, throwStatus, mergedPRs = [], statusesByRef = {}, checkRunsByRef = {}, prDetails = {} }) {
  return {
    rest: {
      repos: {
        getBranchProtection: async () => {
          if (throwStatus) {
            const error = new Error("Not Found");
            error.status = throwStatus;
            throw error;
          }
          return { data: protection };
        },
        getCombinedStatusForRef: async ({ ref }) => ({ data: { statuses: statusesByRef[ref] ?? [] } }),
        listCommits: async () => ({ data: [] }),
      },
      checks: {
        listForRef: async ({ ref }) => ({ data: { check_runs: checkRunsByRef[ref] ?? [] } }),
      },
      pulls: {
        list: async () => ({ data: mergedPRs }),
        get: async ({ pull_number }) => ({ data: prDetails[pull_number] }),
      },
    },
    paginate: async (fn, params) => {
      const { data } = await fn(params);
      return data;
    },
  };
}

test("FAILs when required_status_checks.contexts is empty", async () => {
  const octokit = makeOctokit({ protection: { required_status_checks: { contexts: [] } } });
  const result = await checkStatusChecks({ octokit, owner: "o", repo: "r", branch: "main" });

  assert.equal(result.result, "FAIL");
  assert.match(result.why, /No required status checks are configured/);
});

test("FAILs when branch protection is entirely absent (404)", async () => {
  const octokit = makeOctokit({ throwStatus: 404 });
  const result = await checkStatusChecks({ octokit, owner: "o", repo: "r", branch: "main" });

  assert.equal(result.result, "FAIL");
  assert.match(result.why, /No required status checks are configured/);
});

test("PASSes when every required context succeeded for every merged PR", async () => {
  const octokit = makeOctokit({
    protection: { required_status_checks: { contexts: ["ci/unit-tests"] } },
    mergedPRs: [{ number: 61, merged_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z", merge_commit_sha: "sha61" }],
    statusesByRef: { sha61: [{ context: "ci/unit-tests", state: "success" }] },
    checkRunsByRef: { sha61: [] },
  });

  const result = await checkStatusChecks({ octokit, owner: "o", repo: "r", branch: "main" });

  assert.equal(result.result, "PASS");
  assert.equal(result.evidence.violationCount, 0);
});

test("FAILs when a required check reports failure state", async () => {
  const octokit = makeOctokit({
    protection: { required_status_checks: { contexts: ["ci/unit-tests"] } },
    mergedPRs: [{ number: 61, merged_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z", merge_commit_sha: "sha61" }],
    statusesByRef: { sha61: [{ context: "ci/unit-tests", state: "failure" }] },
    checkRunsByRef: { sha61: [] },
    prDetails: { 61: { number: 61, user: { login: "author1" }, merged_by: { login: "merger1" } } },
  });

  const result = await checkStatusChecks({ octokit, owner: "o", repo: "r", branch: "main" });

  assert.equal(result.result, "FAIL");
  assert.match(result.why, /PR #61 merged with required check 'ci\/unit-tests' in 'failure' state/);
  assert.equal(result.who.violations[0].author, "author1");
  assert.equal(result.who.violations[0].mergedBy, "merger1");
});

test("FAILs when a required check never reported any status", async () => {
  const octokit = makeOctokit({
    protection: { required_status_checks: { contexts: ["ci/lint"] } },
    mergedPRs: [{ number: 61, merged_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z", merge_commit_sha: "sha61" }],
    statusesByRef: { sha61: [] },
    checkRunsByRef: { sha61: [] },
    prDetails: { 61: { number: 61, user: { login: "author1" }, merged_by: { login: "merger1" } } },
  });

  const result = await checkStatusChecks({ octokit, owner: "o", repo: "r", branch: "main" });

  assert.equal(result.result, "FAIL");
  assert.match(result.why, /never reported a status/);
});

test("resolves required context success via the modern Checks API conclusion field", async () => {
  const octokit = makeOctokit({
    protection: { required_status_checks: { contexts: ["build"] } },
    mergedPRs: [{ number: 5, merged_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z", merge_commit_sha: "sha5" }],
    statusesByRef: { sha5: [] },
    checkRunsByRef: { sha5: [{ name: "build", conclusion: "success" }] },
  });

  const result = await checkStatusChecks({ octokit, owner: "o", repo: "r", branch: "main" });

  assert.equal(result.result, "PASS");
});
