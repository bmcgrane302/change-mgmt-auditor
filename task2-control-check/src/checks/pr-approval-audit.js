import { getMergedPullRequests } from "./shared/merged-prs.js";

const CHECK_ID = "pr-approval-audit";
const CHECK_NAME = "PR Approval Audit";

/** Bot accounts allowed to satisfy an approval requirement (e.g. a designated release bot). */
const ALLOWLISTED_APPROVER_BOTS = new Set();

/**
 * Verifies the Task 1 risk: a merged PR approved by its own author, by an unallow-listed bot,
 * or merged without any approving review at all (self-approval / rubber-stamp circumvention).
 */
export async function checkPrApprovalAudit({ octokit, owner, repo, branch, since, until }) {
  const timestamp = new Date().toISOString();
  const target = { owner, repo, branch };

  const prs = await getMergedPullRequests({ octokit, owner, repo, branch, since, until });
  const violations = [];

  for (const prSummary of prs) {
    // pulls.list omits merged_by — pulls.get is required for that field. Single-resource
    // call, so no pagination needed.
    const { data: pr } = await octokit.rest.pulls.get({
      owner,
      repo,
      pull_number: prSummary.number,
    });

    const reviews = await octokit.paginate(octokit.rest.pulls.listReviews, {
      owner,
      repo,
      pull_number: prSummary.number,
      per_page: 100,
    });

    const approvals = reviews.filter((review) => review.state === "APPROVED");
    const independentApprovals = approvals.filter((review) => {
      const isAuthor = review.user.login === pr.user.login;
      const isUnallowlistedBot =
        review.user.type === "Bot" && !ALLOWLISTED_APPROVER_BOTS.has(review.user.login);
      return !isAuthor && !isUnallowlistedBot;
    });

    let reason = null;
    if (approvals.length === 0) {
      reason = `PR #${pr.number} merged with 0 approving reviews`;
    } else if (independentApprovals.length === 0) {
      const selfApproved = approvals.some((review) => review.user.login === pr.user.login);
      reason = selfApproved
        ? `PR #${pr.number} approved only by author (${pr.user.login}) — self-approval`
        : `PR #${pr.number} approved only by non-allowlisted bot account(s): ` +
          approvals.map((review) => review.user.login).join(", ");
    }

    if (reason) {
      violations.push({
        prNumber: pr.number,
        author: pr.user.login,
        mergedBy: pr.merged_by?.login ?? null,
        approvers: approvals.map((review) => ({
          login: review.user.login,
          submitted_at: review.submitted_at,
        })),
        reason,
      });
    }
  }

  const result = violations.length === 0 ? "PASS" : "FAIL";
  const why =
    result === "PASS"
      ? `All ${prs.length} merged PR(s) in range had >=1 independent human approval`
      : violations.map((violation) => violation.reason).join("; ");

  return {
    checkId: CHECK_ID,
    checkName: CHECK_NAME,
    result,
    timestamp,
    target,
    why,
    who: {
      violations: violations.map(({ prNumber, author, mergedBy, approvers }) => ({
        prNumber,
        author,
        mergedBy,
        approvers,
      })),
    },
    evidence: {
      since: since ?? null,
      until: until ?? null,
      mergedPRsExamined: prs.length,
      violationCount: violations.length,
    },
  };
}
