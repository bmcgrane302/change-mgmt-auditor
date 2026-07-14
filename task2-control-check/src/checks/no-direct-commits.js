import { getMergedPullRequests } from "./shared/merged-prs.js";

const CHECK_ID = "no-direct-commits";
const CHECK_NAME = "No Direct Commits to Protected Branch";

// GitHub's default squash-merge commit message format ends with "(#123)".
const SQUASH_MERGE_PR_REF = /\(#(\d+)\)\s*$/;

/**
 * Verifies the Task 1 risk: someone pushes directly to the protected branch, bypassing PR
 * review entirely. Reuses the merged-PR set from pr-approval-audit.js rather than re-fetching.
 *
 * Note: this check assumes force-pushes aren't rewriting history to hide a direct commit —
 * that's a separate risk covered by branch-protection.js's "restrict force pushes" setting.
 */
export async function checkNoDirectCommits({ octokit, owner, repo, branch, since, until }) {
  const timestamp = new Date().toISOString();
  const target = { owner, repo, branch };

  const prs = await getMergedPullRequests({ octokit, owner, repo, branch, since, until });
  const mergeCommitShas = new Set(prs.map((pr) => pr.merge_commit_sha).filter(Boolean));
  const mergedPrNumbers = new Set(prs.map((pr) => pr.number));

  // listCommits supports since/until natively (ISO 8601), so the date range is applied
  // server-side rather than fetched-then-sliced.
  const commitsInRange = await octokit.paginate(octokit.rest.repos.listCommits, {
    owner,
    repo,
    sha: branch,
    per_page: 100,
    ...(since ? { since } : {}),
    ...(until ? { until } : {}),
  });

  const directCommits = [];
  for (const commit of commitsInRange) {
    if (mergeCommitShas.has(commit.sha)) {
      continue;
    }

    // Squash/rebase merges produce a new SHA not equal to any commit on the PR branch — match
    // via GitHub's default squash commit message suffix instead.
    const message = commit.commit?.message ?? "";
    const squashMatch = message.match(SQUASH_MERGE_PR_REF);
    if (squashMatch && mergedPrNumbers.has(Number(squashMatch[1]))) {
      continue;
    }

    directCommits.push({
      sha: commit.sha,
      authorName: commit.commit?.author?.name ?? null,
      authorEmail: commit.commit?.author?.email ?? null,
      authorLogin: commit.author?.login ?? null,
      message: message.split("\n")[0],
    });
  }

  const result = directCommits.length === 0 ? "PASS" : "FAIL";
  const why =
    result === "PASS"
      ? `All ${commitsInRange.length} commit(s) examined on '${branch}' trace back to a merged PR`
      : directCommits
          .map(
            (c) =>
              `Commit ${c.sha.slice(0, 7)} on ${branch} has no associated merged PR — pushed ` +
              `directly by ${c.authorLogin ?? c.authorName ?? "unknown"}`,
          )
          .join("; ");

  return {
    checkId: CHECK_ID,
    checkName: CHECK_NAME,
    result,
    timestamp,
    target,
    why,
    who: {
      directCommitAuthors: directCommits.map((c) => ({
        sha: c.sha,
        authorName: c.authorName,
        authorEmail: c.authorEmail,
        authorLogin: c.authorLogin,
      })),
    },
    evidence: {
      since: since ?? null,
      until: until ?? null,
      commitsExamined: commitsInRange.length,
      mergedPRsInRange: prs.length,
      directCommitCount: directCommits.length,
    },
  };
}
