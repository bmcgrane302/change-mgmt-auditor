/**
 * Fetches and filters merged PRs targeting `branch`, bounded by a [since, until] merge-date
 * range. Used independently by pr-approval-audit.js, no-direct-commits.js, and
 * status-checks.js — each check runs standalone, so this fetch happens once per check, not
 * once per scan.
 *
 * Sequence (see CLAUDE_CODE_PLAN.md Section 3.2 — order matters):
 *  1. Paginate pulls.list — closed PRs on an active repo exceed the 100-per-page max.
 *  2. Filter to merged_at !== null — `state: "closed"` alone also includes PRs closed
 *     without merging.
 *  3. Filter to merged_at within [since, until] — pulls.list has no merged_at range filter,
 *     so this happens client-side after the fetch.
 *  4. Sort client-side by merged_at desc — pulls.list has no merged_at sort option; "updated"
 *     (used for the paginated fetch) is only a proxy for merge order, not exact.
 */
export async function getMergedPullRequests({ octokit, owner, repo, branch, since, until }) {
  const allClosedPRs = await octokit.paginate(octokit.rest.pulls.list, {
    owner,
    repo,
    base: branch,
    state: "closed",
    per_page: 100,
    sort: "updated",
    direction: "desc",
  });

  const sinceMs = since ? new Date(since).getTime() : -Infinity;
  const untilMs = until ? new Date(until).getTime() : Infinity;

  const merged = allClosedPRs.filter((pr) => {
    if (pr.merged_at === null) {
      return false;
    }
    const mergedMs = new Date(pr.merged_at).getTime();
    return mergedMs >= sinceMs && mergedMs <= untilMs;
  });

  merged.sort((a, b) => new Date(b.merged_at) - new Date(a.merged_at));

  return merged;
}
