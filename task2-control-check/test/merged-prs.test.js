import { test } from "node:test";
import assert from "node:assert/strict";
import { getMergedPullRequests } from "../src/checks/shared/merged-prs.js";

function makeOctokit(pulls) {
  return {
    rest: { pulls: { list: async () => ({ data: pulls }) } },
    paginate: async (fn, params) => {
      const { data } = await fn(params);
      return data;
    },
  };
}

test("filters out closed PRs that were never merged", async () => {
  const octokit = makeOctokit([
    { number: 1, merged_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-02T00:00:00Z" },
    { number: 2, merged_at: null, updated_at: "2026-01-03T00:00:00Z" }, // closed without merging
  ]);

  const merged = await getMergedPullRequests({ octokit, owner: "o", repo: "r", branch: "main" });

  assert.equal(merged.length, 1);
  assert.equal(merged[0].number, 1);
});

test("sorts by merged_at desc, not by updated_at", async () => {
  const octokit = makeOctokit([
    // updated_at order (desc) would put #2 first, but merged_at order (desc) should put #1 first
    { number: 2, merged_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-05T00:00:00Z" },
    { number: 1, merged_at: "2026-01-04T00:00:00Z", updated_at: "2026-01-04T00:00:00Z" },
  ]);

  const merged = await getMergedPullRequests({ octokit, owner: "o", repo: "r", branch: "main" });

  assert.deepEqual(merged.map((pr) => pr.number), [1, 2]);
});

test("with no since/until given, returns every merged PR", async () => {
  const octokit = makeOctokit([
    { number: 3, merged_at: "2026-01-03T00:00:00Z", updated_at: "2026-01-03T00:00:00Z" },
    { number: 99, merged_at: null, updated_at: "2026-01-10T00:00:00Z" }, // never merged
    { number: 2, merged_at: "2026-01-02T00:00:00Z", updated_at: "2026-01-02T00:00:00Z" },
    { number: 1, merged_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" },
  ]);

  const merged = await getMergedPullRequests({ octokit, owner: "o", repo: "r", branch: "main" });

  assert.deepEqual(merged.map((pr) => pr.number), [3, 2, 1]);
});

test("filters to PRs merged within [since, until], inclusive", async () => {
  const octokit = makeOctokit([
    { number: 1, merged_at: "2025-12-31T23:59:59Z", updated_at: "2025-12-31T23:59:59Z" }, // before since
    { number: 2, merged_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" }, // == since
    { number: 3, merged_at: "2026-01-15T00:00:00Z", updated_at: "2026-01-15T00:00:00Z" }, // inside range
    { number: 4, merged_at: "2026-02-01T00:00:00Z", updated_at: "2026-02-01T00:00:00Z" }, // == until
    { number: 5, merged_at: "2026-02-01T00:00:01Z", updated_at: "2026-02-01T00:00:01Z" }, // after until
  ]);

  const merged = await getMergedPullRequests({
    octokit,
    owner: "o",
    repo: "r",
    branch: "main",
    since: "2026-01-01T00:00:00Z",
    until: "2026-02-01T00:00:00Z",
  });

  assert.deepEqual(merged.map((pr) => pr.number).sort(), [2, 3, 4]);
});

test("since with no until means unbounded upper end", async () => {
  const octokit = makeOctokit([
    { number: 1, merged_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" },
    { number: 2, merged_at: "2099-01-01T00:00:00Z", updated_at: "2099-01-01T00:00:00Z" },
  ]);

  const merged = await getMergedPullRequests({
    octokit,
    owner: "o",
    repo: "r",
    branch: "main",
    since: "2026-01-01T00:00:00Z",
  });

  assert.deepEqual(merged.map((pr) => pr.number).sort(), [1, 2]);
});
