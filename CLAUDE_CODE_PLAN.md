# Task 2 Implementation Plan — GitHub Change Management Control Scanner

Hand this file to the Claude Code extension in VS Code as the working spec. It assumes
`TASK1_RISK_ANALYSIS.md` already exists (or will be generated alongside this) and that this
app automates verification of the Version Control stage controls from that table.

## 0. Scope recap

Build a Node.js/JavaScript, Dockerized CLI app that runs four control checks against a GitHub
repo via Octokit, emits a Pass/Fail per check with **who** (actor attribution) and **why**
(the specific evidence/reason behind the result), and writes results to an append-only,
tamper-evident hash-chained ledger.

## 1. Project structure

```
task2-control-check/
  src/
    github-client.js        # Octokit instance + auth
    checks/
      branch-protection.js
      pr-approval-audit.js
      no-direct-commits.js
      status-checks.js
    ledger/
      hash-chain.js         # append-only signed/hash-chained log
      ledger-store.js       # read/write/verify ledger file
    api-reporter.js          # POSTs scan summary to external API (mockable via env var)
    run.js                  # orchestrator: runs checks, builds result objects, writes ledger,
                              # then reports to API
    format-report.js        # renders console + JSON summary
  mock-server/
    index.js                # tiny local server accepting POST /scan-results for demo runs
  test/
    *.test.js               # unit tests per check (mock Octokit responses)
  Dockerfile
  docker-compose.yml         # optional, for mounting ledger volume
  .env.example
  README.md
  package.json
```

## 2. Auth setup (`github-client.js`)

- Use `octokit` package (`Octokit` from `"octokit"`), auth via `GITHUB_TOKEN` env var
  (personal access token or GitHub App installation token — document both in README, PAT is
  fine for a take-home).
- Wrap in a factory `getOctokit()` so checks/tests can inject a mock.
- Config inputs: `owner`, `repo`, `branch` (default `main`), all via env vars or CLI flags
  (use `process.argv` or a tiny arg parser — no need for a heavy CLI framework).

## 3. The four checks

Each check module exports an async function returning a **standard result object**:

```js
{
  checkId: "branch-protection",
  checkName: "Branch Protection Enforcement",
  result: "PASS" | "FAIL",
  timestamp: "2026-07-13T18:00:00Z",
  target: { owner, repo, branch },
  why: "Human-readable reason for the result — the specific finding",
  who: {
    // actor attribution relevant to this check — varies per check, see below
  },
  evidence: {
    // raw-ish supporting data pulled from GitHub, trimmed to what's needed to justify result
  }
}
```

This shape is what gets hash-chained into the ledger, so `why` and `who` are first-class
fields, not an afterthought.

### 3.1 Branch Protection Check (`branch-protection.js`)

**Risk it verifies (Task 1):** changes to source code merged without required approvals or
admin bypass enabled.

**Octokit calls:**
- `octokit.rest.repos.getBranchProtection({ owner, repo, branch })`

**Pass/Fail logic:**
- FAIL if the call 404s (no protection configured at all).
- FAIL if `required_pull_request_reviews.required_approving_review_count < 1`.
- FAIL if `enforce_admins.enabled === false` (admins/owners can bypass — this is the classic
  circumvention vector for GRC purposes).
- FAIL if `required_pull_request_reviews.dismiss_stale_reviews === false` (an approved review
  on old code could get silently re-approved after new pushes).
- PASS only if approvals ≥ 1, admin enforcement is on, and stale reviews are dismissed.

**who:** the repo owner/org and the actor who last modified the branch protection ruleset.
Branch protection changes aren't in the protection response itself — pull them from
`octokit.rest.repos.listRepoEvents` (or `GET /repos/{owner}/{repo}/events` filtered to
`type: "BranchProtectionRuleEvent"` if available) or, more reliably, from the audit log if
you have org-level access (`octokit.rest.orgs.getAuditLog` — Enterprise only, so note as a
stub/optional enhancement if the token doesn't have org admin scope). For the take-home,
document this as: "who" = repo `owner/name` + whichever GitHub user/token is doing the scan,
and note in README that full "who changed the protection rule" attribution requires org audit
log access which may be stubbed.

**why:** e.g. `"required_approving_review_count is 0; at least 1 is required"` or
`"enforce_admins is disabled, allowing repo admins to bypass branch protection"`.

### 3.2 PR Approval Audit (`pr-approval-audit.js`)

**Risk it verifies:** a merged PR that was approved by its own author, or merged without any
approving review at all (self-approval / rubber-stamp circumvention).

**Fetch, filter, and window sequence (important — follow this exact order):**

1. **Paginate** `pulls.list` — closed PRs on an active repo will exceed the 100-per-page max,
   so always use `octokit.paginate()`, never a single unpaginated call:
   ```js
   const allClosedPRs = await octokit.paginate(octokit.rest.pulls.list, {
     owner,
     repo,
     base: branch,        // filters by target/base branch, not head branch
     state: "closed",
     per_page: 100,
     sort: "updated",      // pulls.list has no "merged_at" sort option — see step 3
     direction: "desc",
   });
   ```
2. **Filter to actually-merged PRs** using `pr.merged_at !== null` (available directly on
   `pulls.list` results, no extra call needed). `state: "closed"` alone is not sufficient — it
   also includes PRs that were closed without merging, which must be excluded or they'll
   incorrectly show up as "0 approvals" findings for changes that never shipped.
3. **Sort client-side by `merged_at` descending.** `pulls.list` only supports sorting by
   `created`, `updated`, or `popularity` — there is no API-level `merged_at` sort. Sorting by
   `updated` (as in step 1) is a reasonable proxy since closed PRs get `updated_at` bumped at
   merge time, but it is not exact, so re-sort the filtered array yourself by `merged_at`
   before windowing.
4. **Apply the bounded window** (e.g. `.slice(0, 50)` or a date cutoff) only after the above
   filter + sort, so the window reflects the most recently *merged* PRs, not just the most
   recently *updated/created* ones.
5. **For each PR in the windowed set, fetch full details** via
   `octokit.rest.pulls.get({ owner, repo, pull_number })` — this is a single-resource call, so
   it does not need pagination. It's required because `merged_by` (needed for the "who" field)
   is only present on `pulls.get`, not on `pulls.list` results. `full.merged === true` can be
   used as a redundant confirmation of mergedness but should already agree with `merged_at`.
6. **For each PR, fetch reviews** via `octokit.rest.pulls.listReviews({ owner, repo,
   pull_number })`, wrapped in `octokit.paginate()`. A single PR is unlikely to exceed one page
   of reviews, but wrapping costs nothing when there's only one page and protects against the
   rare PR with an unusually long review history.

**Pass/Fail logic (per PR, then rolled up):**
- FAIL if no review has `state === "APPROVED"`.
- FAIL if the only `APPROVED` review(s) came from `review.user.login === pr.user.login`
  (author approving their own PR — should be structurally impossible on GitHub but worth
  checking, e.g. via a bot token or a case where the author role changed).
- FAIL if the approving reviewer is a bot account that isn't an explicitly allow-listed
  automation identity (catches "approval satisfied by a CI bot" circumvention).
- PASS if at least one `APPROVED` review exists from a human user who is not the PR author.

**who:**
- `author`: `pr.user.login`
- `approvers`: array of `{ login, submitted_at }` for each APPROVED review
- `mergedBy`: `pr.merged_by.login` (from `pulls.get`, since `pulls.list` may omit it —
  call `octokit.rest.pulls.get` per PR if you need `merged_by`)

**why:** e.g. `"PR #42 merged with 0 approving reviews"` or
`"PR #57 approved only by author (octocat) — self-approval"`.

Run this over a bounded, configurable window (e.g. last N merged PRs or PRs since a given
date) rather than full repo history, to keep it fast — document the window in README.

### 3.3 No Direct Commits to Default Branch (`no-direct-commits.js`)

**Risk it verifies:** someone pushes directly to `main`, bypassing PR review entirely — this
is the core "separation of duties" circumvention risk since it skips the entire approval
gate regardless of how good branch protection config looks.

**Octokit calls:**
- `octokit.rest.repos.listCommits({ owner, repo, sha: branch })` (paginate, bounded window)
- Reuse the paginated, merged-filtered PR set from 3.2 (`allClosedPRs` filtered to
  `merged_at !== null`) rather than re-fetching — build a set of all commit SHAs that are PR
  merge commits (`pr.merge_commit_sha`) from that same list.

**Pass/Fail logic:**
- For each commit on `branch` in the window: FAIL if its SHA is not in the merge-commit set
  AND it's not itself a merge commit joining a known PR head (handle squash-merge and
  rebase-merge strategies — squash merges create a new SHA not equal to any commit on the PR
  branch, so match by checking if the commit message contains `"(#<PR number>)"`, GitHub's
  default squash-merge commit message format, or by comparing against
  `pulls.list({...}).merge_commit_sha` directly, which works for squash too since GitHub
  still records the resulting SHA there).
- PASS if every commit on the branch traces back to a merged PR.

**who:** `commit.commit.author` (name/email) and `commit.author.login` (GitHub identity, if
linked) for each orphan/direct commit found.

**why:** e.g. `"Commit a1b2c3d on main has no associated merged PR — pushed directly by
jdoe"`.

Note in README: this check assumes force-pushes aren't rewriting history to hide direct
commits — that's a separate risk (branch protection's "restrict force pushes" setting, part
of 3.1) worth flagging as a dependency between checks.

### 3.4 Status Checks Validation (`status-checks.js`)

**Risk it verifies:** a PR merges to production despite failing or missing required CI
checks — the "tested prior to migration to production" objective.

**Octokit calls:**
- `octokit.rest.repos.getBranchProtection({ owner, repo, branch })` → read
  `required_status_checks.contexts` (the list of checks that are supposed to be required)
- For each merged PR (reuse the same paginated, merged-filtered, windowed set built in 3.2 —
  do not re-fetch): `octokit.rest.repos.getCombinedStatusForRef({
  owner, repo, ref: pr.merge_commit_sha })` and/or
  `octokit.rest.checks.listForRef({ owner, repo, ref: pr.merge_commit_sha })` (GitHub Checks
  API covers GitHub Actions and modern check-run based CI; combined status covers legacy
  external CI — call both since "status checks" per GitHub's docs unifies both mechanisms,
  see docs.github.com/en/pull-requests/collaborating-with-pull-requests/collaborating-on-repositories-with-code-quality-features/about-status-checks)

**Pass/Fail logic:**
- FAIL if `required_status_checks.contexts` is empty (nothing is actually required — a
  config gap even if CI exists).
- FAIL if any PR merged while one or more required contexts show `state !== "success"` or
  `conclusion !== "success"`.
- FAIL if a required context is simply missing from the PR's check results entirely (check
  never ran — shouldn't be mergeable if "Require branches to be up to date" + required checks
  are properly enforced, so a FAIL here also implies a config problem in 3.1).
- PASS if every required context succeeded before merge for every PR in the window.

**who:** the check/workflow run's triggering actor (`check_run.output` doesn't include this
directly — pull `actor` from the associated workflow run via
`octokit.rest.actions.listWorkflowRunsForRepo` filtered by `head_sha`, or simpler: attribute
to `pr.user.login` as the change author whose merge proceeded despite the gap, plus
`pr.merged_by.login` as the person who merged it).

**why:** e.g. `"PR #61 merged with required check 'ci/unit-tests' in 'failure' state"` or
`"PR #61 merged; required check 'ci/lint' never reported a status"`.

## 4. Ledger design (`hash-chain.js` + `ledger-store.js`)

- Append-only JSON Lines file (`ledger.jsonl`), one entry per check run.
- Each entry: `{ seq, timestamp, checkResult, prevHash, hash }`.
- `hash = SHA256(prevHash + canonicalJSON(checkResult) + timestamp)`.
- `prevHash` of entry 0 is a fixed genesis constant (e.g. `"0".repeat(64)`).
- `ledger-store.js` exposes:
  - `appendEntry(checkResult)` — computes hash, appends line, never rewrites prior lines.
  - `verifyChain()` — walks the file, recomputes each hash from its stored fields, confirms
    it matches the stored `hash` and that `prevHash` matches the prior entry's `hash`; returns
    `{ valid: boolean, brokenAtSeq?: number }`.
- Optional stronger variant (mention as an enhancement, not required): sign each `hash` with
  an HMAC using a secret key (`HMAC_SECRET` env var) instead of plain SHA256, so tampering
  requires the key, not just recomputation skill — call this out in README as
  "tamper-evident vs tamper-proof" distinction.
- Include a small `verify-ledger.js` CLI entry point (`npm run verify`) that runs
  `verifyChain()` and prints PASS/FAIL, plus a companion `demo-tamper.js` or documented manual
  step in README showing: edit one byte in `ledger.jsonl`, run verify, show it now reports
  `valid: false` at the corrupted seq.

## 5. Orchestrator (`run.js`)

- Reads config (owner/repo/branch/token/window) from env + optional CLI flags.
- Runs all four checks (can be sequential — no need for concurrency complexity here).
- For each result: `ledgerStore.appendEntry(result)`.
- After all checks complete, POST the full scan summary to an external API via
  `reportToApi()` (see 5.1) — this happens after ledger writes, so the ledger is always the
  source of truth even if the API call fails.
- Prints a summary table to console (`format-report.js`): checkName | PASS/FAIL | why.
- Exit code: `0` if all PASS, `1` if any FAIL (useful if this is later wired into CI as a gate
  — worth a one-line README note since it closes the loop with Task 1's "CI/CD process cannot
  circumvent controls" objective).

### 5.1 Mock API reporting (`api-reporter.js`)

Since the real downstream API contract isn't known yet, build this as a swappable, mockable
module so it's easy to point at the real endpoint later without touching check logic.

**Payload shape** (one POST per scan run, not per check):
```js
{
  scanId: "uuid-v4",                  // generate with crypto.randomUUID()
  timestamp: "2026-07-13T18:00:00Z",
  target: { owner, repo, branch },
  overallResult: "PASS" | "FAIL",      // FAIL if any individual check failed
  checks: [ /* the same result objects written to the ledger, in order */ ],
  ledgerHash: "<hash of the final ledger entry>"  // lets the API cross-reference the
                                                    // ledger entry this scan corresponds to
}
```

**Implementation:**
- `POST_ENDPOINT` env var holds the target URL. Default it to a local mock server
  (see below) so the app runs end-to-end out of the box without a real endpoint.
- Use plain `fetch` (Node 20+ has it built in — no extra dependency needed) or `axios` if the
  rest of the project already pulls it in.
- Wrap the call in try/catch with a small retry (2–3 attempts, short backoff) — a failed
  network call to a reporting API should log a warning and continue, **not** crash the scan or
  block the ledger write, since the ledger already has the authoritative record.
- Log the response status/body (or the caught error) to console and optionally to a
  `api-post.log` file for traceability, separate from the ledger itself (this log is not
  hash-chained — it's just operational logging, not evidence).

**Mock server for local/demo runs:**
- Spin up a tiny local mock using `json-server`, or even simpler, a 10-line Express (or plain
  `http`) listener in `mock-server/index.js` that accepts any POST to `/scan-results`, logs
  the body, and returns `201 { received: true }`.
- Document in README: `npm run mock-server` starts it on `http://localhost:4000`, and
  `POST_ENDPOINT=http://localhost:4000/scan-results` is the default in `.env.example`.
- This lets the whole pipeline (scan → ledger → API POST) be demoed end-to-end without any
  real external dependency, and makes swapping in the real endpoint later a one-line env var
  change with zero code changes.

## 6. Docker

- `Dockerfile`: `node:20-alpine` base, copy package files, `npm ci --omit=dev`, copy src,
  `ENTRYPOINT ["node", "src/run.js"]`.
- Mount a volume for `ledger.jsonl` so results persist across container runs
  (`-v $(pwd)/data:/app/data`, `LEDGER_PATH=/app/data/ledger.jsonl`).
- `.env.example` listing `GITHUB_TOKEN`, `GITHUB_OWNER`, `GITHUB_REPO`, `GITHUB_BRANCH`,
  `PR_WINDOW` (e.g. last 50 merged PRs).

## 7. README.md must include

- What each check does and which Task 1 risk it maps to (one line each).
- Build/run instructions (local `npm install && npm start`, and Docker: build + run with
  volume mount).
- Sample console output (one PASS, one FAIL, showing `who`/`why` fields).
- How to run `npm run verify` and a walkthrough of intentionally corrupting `ledger.jsonl`
  to demonstrate tamper detection.
- How to run `npm run mock-server` and how the scan's final API POST step points at it by
  default via `POST_ENDPOINT` — note explicitly that the real downstream API contract is
  unknown, this is a mock, and swapping in the real endpoint later is a one-line env var
  change.
- Explicit note on scope/stubs: org audit log for "who changed branch protection" is
  Enterprise-only and stubbed/noted as a limitation; PR window is bounded for performance.

## 8. Suggested build order for Claude Code

1. Scaffold project + package.json + Dockerfile skeleton.
2. `github-client.js` + `.env.example`.
3. `hash-chain.js` + `ledger-store.js` + unit tests (this has no GitHub dependency, do it
   first and get it fully tested).
4. `branch-protection.js` (simplest check, single API call) + test with mocked Octokit.
5. `pr-approval-audit.js` + test.
6. `no-direct-commits.js` + test.
7. `status-checks.js` + test.
8. `run.js` orchestrator + `format-report.js`.
9. `mock-server/index.js` (tiny Express/http listener) + `api-reporter.js` with retry/backoff
   and graceful failure handling; wire into `run.js` as the final step after ledger writes.
10. Wire Docker, write README, do an end-to-end run against a real (or test) repo.
11. Tamper-detection demo script/instructions.
