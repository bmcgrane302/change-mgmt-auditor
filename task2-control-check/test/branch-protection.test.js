import { test } from "node:test";
import assert from "node:assert/strict";
import { checkBranchProtection } from "../src/checks/branch-protection.js";

function makeOctokit({ protection, throwStatus } = {}) {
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
      },
      users: {
        getAuthenticated: async () => ({ data: { login: "scanner-bot" } }),
      },
    },
  };
}

const fullyCompliantProtection = {
  required_pull_request_reviews: {
    required_approving_review_count: 1,
    dismiss_stale_reviews: true,
  },
  enforce_admins: { enabled: true },
};

test("PASSes when approvals >=1, admins enforced, stale reviews dismissed", async () => {
  const octokit = makeOctokit({ protection: fullyCompliantProtection });
  const result = await checkBranchProtection({ octokit, owner: "acme", repo: "app", branch: "main" });

  assert.equal(result.result, "PASS");
  assert.equal(result.checkId, "branch-protection");
  assert.equal(result.who.scannedBy, "scanner-bot");
  assert.equal(result.evidence.required_approving_review_count, 1);
});

test("FAILs when branch has no protection configured (404)", async () => {
  const octokit = makeOctokit({ throwStatus: 404 });
  const result = await checkBranchProtection({ octokit, owner: "acme", repo: "app", branch: "main" });

  assert.equal(result.result, "FAIL");
  assert.match(result.why, /No branch protection is configured/);
  assert.equal(result.evidence.status, 404);
});

test("FAILs when required_approving_review_count is 0", async () => {
  const octokit = makeOctokit({
    protection: {
      required_pull_request_reviews: { required_approving_review_count: 0, dismiss_stale_reviews: true },
      enforce_admins: { enabled: true },
    },
  });
  const result = await checkBranchProtection({ octokit, owner: "acme", repo: "app", branch: "main" });

  assert.equal(result.result, "FAIL");
  assert.match(result.why, /required_approving_review_count is 0/);
});

test("FAILs when enforce_admins is disabled", async () => {
  const octokit = makeOctokit({
    protection: {
      required_pull_request_reviews: { required_approving_review_count: 1, dismiss_stale_reviews: true },
      enforce_admins: { enabled: false },
    },
  });
  const result = await checkBranchProtection({ octokit, owner: "acme", repo: "app", branch: "main" });

  assert.equal(result.result, "FAIL");
  assert.match(result.why, /enforce_admins is disabled/);
});

test("FAILs when dismiss_stale_reviews is disabled", async () => {
  const octokit = makeOctokit({
    protection: {
      required_pull_request_reviews: { required_approving_review_count: 1, dismiss_stale_reviews: false },
      enforce_admins: { enabled: true },
    },
  });
  const result = await checkBranchProtection({ octokit, owner: "acme", repo: "app", branch: "main" });

  assert.equal(result.result, "FAIL");
  assert.match(result.why, /dismiss_stale_reviews is disabled/);
});

test("propagates non-404 errors instead of swallowing them", async () => {
  const octokit = makeOctokit({ throwStatus: 500 });
  await assert.rejects(
    () => checkBranchProtection({ octokit, owner: "acme", repo: "app", branch: "main" }),
    /Not Found/,
  );
});

test("scannedBy is null when getAuthenticated fails (e.g. GitHub App token)", async () => {
  const octokit = makeOctokit({ protection: fullyCompliantProtection });
  octokit.rest.users.getAuthenticated = async () => {
    throw new Error("not supported for this token type");
  };
  const result = await checkBranchProtection({ octokit, owner: "acme", repo: "app", branch: "main" });
  assert.equal(result.who.scannedBy, null);
});
