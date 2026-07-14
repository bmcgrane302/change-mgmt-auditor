import { getMergedPullRequests } from "./shared/merged-prs.js";

const CHECK_ID = "status-checks";
const CHECK_NAME = "Required Status Checks Enforcement";

/**
 * Verifies the Task 1 risk: a PR merges to production despite failing or missing required CI
 * checks — the "tested prior to migration to production" objective.
 *
 * Calls both the legacy Status API (getCombinedStatusForRef) and the modern Checks API
 * (checks.listForRef) since GitHub's "status checks" concept unifies both mechanisms.
 */
export async function checkStatusChecks({ octokit, owner, repo, branch, since, until }) {
  const timestamp = new Date().toISOString();
  const target = { owner, repo, branch };

  let requiredContexts = [];
  try {
    const { data: protection } = await octokit.rest.repos.getBranchProtection({ owner, repo, branch });
    requiredContexts = protection.required_status_checks?.contexts ?? [];
  } catch (error) {
    if (error.status !== 404) {
      throw error;
    }
    // No branch protection at all -> requiredContexts stays empty, handled below.
  }

  if (requiredContexts.length === 0) {
    return {
      checkId: CHECK_ID,
      checkName: CHECK_NAME,
      result: "FAIL",
      timestamp,
      target,
      why: `No required status checks are configured on '${branch}' — nothing is enforced even if CI exists`,
      who: { violations: [] },
      evidence: { requiredContexts: [], since: since ?? null, until: until ?? null, mergedPRsExamined: 0, violationCount: 0 },
    };
  }

  const prs = await getMergedPullRequests({ octokit, owner, repo, branch, since, until });
  const violations = [];

  for (const pr of prs) {
    if (!pr.merge_commit_sha) {
      continue;
    }
    const ref = pr.merge_commit_sha;

    const [{ data: combined }, { data: checkRuns }] = await Promise.all([
      octokit.rest.repos.getCombinedStatusForRef({ owner, repo, ref }),
      octokit.rest.checks.listForRef({ owner, repo, ref }),
    ]);

    const stateByContext = new Map();
    for (const status of combined.statuses ?? []) {
      stateByContext.set(status.context, status.state);
    }
    for (const run of checkRuns.check_runs ?? []) {
      stateByContext.set(run.name, run.conclusion);
    }

    for (const context of requiredContexts) {
      const state = stateByContext.get(context);
      if (state === undefined) {
        violations.push({
          prNumber: pr.number,
          context,
          reason: `PR #${pr.number} merged; required check '${context}' never reported a status`,
        });
      } else if (state !== "success") {
        violations.push({
          prNumber: pr.number,
          context,
          reason: `PR #${pr.number} merged with required check '${context}' in '${state}' state`,
        });
      }
    }
  }

  // Only fetch full PR details (for merged_by attribution) for PRs that actually violated,
  // keeping API usage proportional to findings rather than the number of PRs examined.
  const violatingPrNumbers = [...new Set(violations.map((v) => v.prNumber))];
  const prDetailsByNumber = new Map();
  for (const pull_number of violatingPrNumbers) {
    const { data } = await octokit.rest.pulls.get({ owner, repo, pull_number });
    prDetailsByNumber.set(pull_number, data);
  }

  const result = violations.length === 0 ? "PASS" : "FAIL";
  const why =
    result === "PASS"
      ? `All required status check(s) [${requiredContexts.join(", ")}] succeeded before merge ` +
        `for all ${prs.length} PR(s) in range`
      : violations.map((v) => v.reason).join("; ");

  return {
    checkId: CHECK_ID,
    checkName: CHECK_NAME,
    result,
    timestamp,
    target,
    why,
    who: {
      violations: violations.map((v) => {
        const pr = prDetailsByNumber.get(v.prNumber);
        return {
          prNumber: v.prNumber,
          context: v.context,
          author: pr?.user?.login ?? null,
          mergedBy: pr?.merged_by?.login ?? null,
        };
      }),
    },
    evidence: {
      requiredContexts,
      since: since ?? null,
      until: until ?? null,
      mergedPRsExamined: prs.length,
      violationCount: violations.length,
    },
  };
}
