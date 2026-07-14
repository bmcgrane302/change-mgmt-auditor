const CHECK_ID = "branch-protection";
const CHECK_NAME = "Branch Protection Enforcement";

/**
 * Verifies the Task 1 risk: "Changes to source code may be made without approval" /
 * "Repo admins can bypass branch protection entirely."
 */
export async function checkBranchProtection({ octokit, owner, repo, branch }) {
  const timestamp = new Date().toISOString();
  const target = { owner, repo, branch };
  const who = await buildWho({ octokit, owner, repo });

  let protection;
  try {
    const response = await octokit.rest.repos.getBranchProtection({ owner, repo, branch });
    protection = response.data;
  } catch (error) {
    if (error.status === 404) {
      return {
        checkId: CHECK_ID,
        checkName: CHECK_NAME,
        result: "FAIL",
        timestamp,
        target,
        why: `No branch protection is configured on '${branch}'`,
        who,
        evidence: { status: 404 },
      };
    }
    throw error;
  }

  const reviews = protection.required_pull_request_reviews;
  const requiredApprovingReviewCount = reviews?.required_approving_review_count ?? 0;
  const enforceAdmins = protection.enforce_admins?.enabled ?? false;
  const dismissStaleReviews = reviews?.dismiss_stale_reviews ?? false;

  const reasons = [];
  if (requiredApprovingReviewCount < 1) {
    reasons.push(
      `required_approving_review_count is ${requiredApprovingReviewCount}; at least 1 is required`,
    );
  }
  if (!enforceAdmins) {
    reasons.push("enforce_admins is disabled, allowing repo admins to bypass branch protection");
  }
  if (!dismissStaleReviews) {
    reasons.push(
      "dismiss_stale_reviews is disabled, so an approval on old code remains valid after new pushes",
    );
  }

  const result = reasons.length === 0 ? "PASS" : "FAIL";
  const why =
    result === "PASS"
      ? `Branch '${branch}' requires >=1 approval, enforces admins, and dismisses stale reviews`
      : reasons.join("; ");

  return {
    checkId: CHECK_ID,
    checkName: CHECK_NAME,
    result,
    timestamp,
    target,
    why,
    who,
    evidence: {
      required_approving_review_count: requiredApprovingReviewCount,
      enforce_admins: enforceAdmins,
      dismiss_stale_reviews: dismissStaleReviews,
    },
  };
}

/**
 * Branch protection changes aren't exposed on the protection object itself. Full "who changed
 * the rule" attribution requires GitHub Enterprise org audit log access
 * (octokit.rest.orgs.getAuditLog), which most tokens won't have — stubbed here per README.
 */
async function buildWho({ octokit, owner, repo }) {
  const who = {
    repo: `${owner}/${repo}`,
    scannedBy: null,
    note:
      "Full attribution of who last modified the branch protection rule requires GitHub " +
      "Enterprise org audit log access and is stubbed here — see README scope notes.",
  };
  try {
    const { data } = await octokit.rest.users.getAuthenticated();
    who.scannedBy = data.login;
  } catch {
    // Token may lack user scope, or this is a GitHub App token — leave scannedBy null.
  }
  return who;
}
