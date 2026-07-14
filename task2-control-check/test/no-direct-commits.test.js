import { test } from "node:test";
import assert from "node:assert/strict";
import { checkNoDirectCommits } from "../src/checks/no-direct-commits.js";

function makeOctokit({ mergedPRs, commits }) {
  return {
    rest: {
      pulls: { list: async () => ({ data: mergedPRs }) },
      repos: { listCommits: async () => ({ data: commits }) },
    },
    paginate: async (fn, params) => {
      const { data } = await fn(params);
      return data;
    },
  };
}

test("PASSes when every commit matches a merge_commit_sha from a merged PR", async () => {
  const octokit = makeOctokit({
    mergedPRs: [
      { number: 1, merged_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z", merge_commit_sha: "aaa111" },
    ],
    commits: [{ sha: "aaa111", commit: { message: "Merge pull request #1", author: { name: "Author One", email: "a@example.com" } }, author: { login: "author1" } }],
  });

  const result = await checkNoDirectCommits({ octokit, owner: "o", repo: "r", branch: "main" });

  assert.equal(result.result, "PASS");
  assert.equal(result.evidence.directCommitCount, 0);
});

test("PASSes for a squash-merge commit matched via the '(#N)' message suffix", async () => {
  const octokit = makeOctokit({
    mergedPRs: [
      { number: 42, merged_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z", merge_commit_sha: "different-sha-than-commit" },
    ],
    commits: [
      {
        sha: "squash-sha-abc",
        commit: { message: "Add feature X (#42)", author: { name: "Author One", email: "a@example.com" } },
        author: { login: "author1" },
      },
    ],
  });

  const result = await checkNoDirectCommits({ octokit, owner: "o", repo: "r", branch: "main" });

  assert.equal(result.result, "PASS");
});

test("FAILs a commit with no associated merged PR (direct push)", async () => {
  const octokit = makeOctokit({
    mergedPRs: [],
    commits: [
      {
        sha: "d1r3ctc0mm1t",
        commit: { message: "quick hotfix, no PR", author: { name: "Jane Doe", email: "jane@example.com" } },
        author: { login: "jdoe" },
      },
    ],
  });

  const result = await checkNoDirectCommits({ octokit, owner: "o", repo: "r", branch: "main" });

  assert.equal(result.result, "FAIL");
  assert.match(result.why, /d1r3ctc/);
  assert.match(result.why, /pushed directly by jdoe/);
  assert.equal(result.who.directCommitAuthors[0].authorLogin, "jdoe");
});

test("does not flag a squash commit whose '(#N)' PR number isn't in the merged set", async () => {
  const octokit = makeOctokit({
    mergedPRs: [{ number: 7, merged_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z", merge_commit_sha: "sha7" }],
    commits: [
      {
        sha: "fake-squash-sha",
        commit: { message: "Sneaky change (#999)", author: { name: "Mallory", email: "mallory@example.com" } },
        author: { login: "mallory" },
      },
    ],
  });

  const result = await checkNoDirectCommits({ octokit, owner: "o", repo: "r", branch: "main" });

  assert.equal(result.result, "FAIL");
  assert.equal(result.evidence.directCommitCount, 1);
});
