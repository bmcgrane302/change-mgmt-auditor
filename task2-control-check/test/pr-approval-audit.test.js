import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPrApprovalAudit } from "../src/checks/pr-approval-audit.js";

function makeOctokit({ mergedPRs, prDetails, reviewsByPr }) {
  return {
    rest: {
      pulls: {
        list: async () => ({ data: mergedPRs }),
        get: async ({ pull_number }) => ({ data: prDetails[pull_number] }),
        listReviews: async ({ pull_number }) => ({ data: reviewsByPr[pull_number] ?? [] }),
      },
    },
    paginate: async (fn, params) => {
      const { data } = await fn(params);
      return data;
    },
  };
}

const humanUser = (login) => ({ login, type: "User" });
const botUser = (login) => ({ login, type: "Bot" });

test("PASSes when every merged PR has an independent human approval", async () => {
  const octokit = makeOctokit({
    mergedPRs: [{ number: 1, merged_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" }],
    prDetails: {
      1: { number: 1, user: humanUser("author1"), merged_by: humanUser("merger1"), merged: true },
    },
    reviewsByPr: {
      1: [{ state: "APPROVED", user: humanUser("reviewer1"), submitted_at: "2026-01-01T01:00:00Z" }],
    },
  });

  const result = await checkPrApprovalAudit({ octokit, owner: "o", repo: "r", branch: "main" });

  assert.equal(result.result, "PASS");
  assert.equal(result.evidence.violationCount, 0);
});

test("FAILs a PR merged with zero approving reviews", async () => {
  const octokit = makeOctokit({
    mergedPRs: [{ number: 42, merged_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" }],
    prDetails: {
      42: { number: 42, user: humanUser("author1"), merged_by: humanUser("merger1"), merged: true },
    },
    reviewsByPr: { 42: [] },
  });

  const result = await checkPrApprovalAudit({ octokit, owner: "o", repo: "r", branch: "main" });

  assert.equal(result.result, "FAIL");
  assert.match(result.why, /PR #42 merged with 0 approving reviews/);
});

test("FAILs a PR approved only by its own author (self-approval)", async () => {
  const octokit = makeOctokit({
    mergedPRs: [{ number: 57, merged_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" }],
    prDetails: {
      57: { number: 57, user: humanUser("octocat"), merged_by: humanUser("octocat"), merged: true },
    },
    reviewsByPr: {
      57: [{ state: "APPROVED", user: humanUser("octocat"), submitted_at: "2026-01-01T01:00:00Z" }],
    },
  });

  const result = await checkPrApprovalAudit({ octokit, owner: "o", repo: "r", branch: "main" });

  assert.equal(result.result, "FAIL");
  assert.match(result.why, /approved only by author \(octocat\) — self-approval/);
  assert.equal(result.who.violations[0].author, "octocat");
});

test("FAILs a PR approved only by a non-allowlisted bot account", async () => {
  const octokit = makeOctokit({
    mergedPRs: [{ number: 8, merged_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" }],
    prDetails: {
      8: { number: 8, user: humanUser("author1"), merged_by: humanUser("author1"), merged: true },
    },
    reviewsByPr: {
      8: [{ state: "APPROVED", user: botUser("some-ci-bot"), submitted_at: "2026-01-01T01:00:00Z" }],
    },
  });

  const result = await checkPrApprovalAudit({ octokit, owner: "o", repo: "r", branch: "main" });

  assert.equal(result.result, "FAIL");
  assert.match(result.why, /non-allowlisted bot account/);
});

test("ignores PENDING/COMMENTED reviews and only counts APPROVED state", async () => {
  const octokit = makeOctokit({
    mergedPRs: [{ number: 9, merged_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" }],
    prDetails: {
      9: { number: 9, user: humanUser("author1"), merged_by: humanUser("author1"), merged: true },
    },
    reviewsByPr: {
      9: [
        { state: "COMMENTED", user: humanUser("reviewer1"), submitted_at: "2026-01-01T00:30:00Z" },
        { state: "APPROVED", user: humanUser("reviewer2"), submitted_at: "2026-01-01T01:00:00Z" },
      ],
    },
  });

  const result = await checkPrApprovalAudit({ octokit, owner: "o", repo: "r", branch: "main" });

  assert.equal(result.result, "PASS");
});

test("rolls up multiple PRs, reporting only the violating ones", async () => {
  const octokit = makeOctokit({
    mergedPRs: [
      { number: 1, merged_at: "2026-01-02T00:00:00Z", updated_at: "2026-01-02T00:00:00Z" },
      { number: 2, merged_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" },
    ],
    prDetails: {
      1: { number: 1, user: humanUser("author1"), merged_by: humanUser("author1"), merged: true },
      2: { number: 2, user: humanUser("author2"), merged_by: humanUser("author2"), merged: true },
    },
    reviewsByPr: {
      1: [{ state: "APPROVED", user: humanUser("reviewer1"), submitted_at: "2026-01-02T01:00:00Z" }],
      2: [],
    },
  });

  const result = await checkPrApprovalAudit({ octokit, owner: "o", repo: "r", branch: "main" });

  assert.equal(result.result, "FAIL");
  assert.equal(result.evidence.violationCount, 1);
  assert.equal(result.who.violations[0].prNumber, 2);
});
