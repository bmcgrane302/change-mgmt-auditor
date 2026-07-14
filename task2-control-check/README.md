# Task 2 — GitHub Change Management Control Scanner

A Dockerized Node.js CLI that runs automated control checks against a GitHub repo, producing
a Pass/Fail result per check with **who** (actor attribution) and **why** (evidence). Each run
writes a JSON results file locally and POSTs the same summary to an external API.

This automates verification of the **Version Control** stage risks identified in
[`../TASK1_RISK_ANALYSIS.md`](../TASK1_RISK_ANALYSIS.md) — the foundational gate every
downstream stage (Workflow Runner, Container Registry, CD Tool) depends on.

## What each check does

| Check (`checkId`) | What it verifies | Task 1 risk |
|---|---|---|
| `branch-protection` | Branch protection requires ≥1 approving review, enforces admins, and dismisses stale reviews on new pushes | "Changes to source code may be made without approval" / "Repo admins can bypass branch protection" |
| `pr-approval-audit` | Every merged PR in the scan's date range has at least one `APPROVED` review from an independent human (not the author, not an unallow-listed bot) | "A PR author approves their own change ... satisfying the review count without independent review" |
| `no-direct-commits` | Every commit on the protected branch (within the date range) traces back to a merged PR (handles merge, squash, and rebase merge strategies) | "Someone pushes directly to the default/production branch, bypassing the PR/approval process entirely" |
| `status-checks` | Required status check contexts are configured, and every merged PR in the date range had them succeed (checked via both the legacy Status API and the modern Checks API) before merging | "All changes to application logic MUST be tested prior to migration to production" |

Each check runs standalone (its own Octokit calls, no shared state) and returns a JSON object
with `checkId`, `checkName`, `result` (`PASS`/`FAIL`), `timestamp`, `target`, `why`, `who`, and
`evidence`.

## Project structure

```
task2-control-check/
  src/
    github-client.js        # Octokit instance + auth
    checks/
      branch-protection.js
      pr-approval-audit.js
      no-direct-commits.js
      status-checks.js
      shared/merged-prs.js   # shared fetch/filter/date-range helper (used by 3 of the 4 checks)
    api-reporter.js           # POSTs scan summary with retry/backoff
    run.js                    # orchestrator (CLI entry point)
    format-report.js          # console + JSON summary rendering
  mock-server/index.js        # accepts POST /scan-results for local demo runs
  test/*.test.js               # unit tests (mocked Octokit responses)
  Dockerfile
  docker-compose.yml
  .env.example
```

## Setup

```bash
cd task2-control-check
npm install
cp .env.example .env   # then fill in GITHUB_TOKEN
```

`GITHUB_TOKEN` needs read access to the target repo's contents, pull requests, branch
protection (Administration: Read), commit statuses, and checks. A classic PAT with the `repo`
scope (or `public_repo` for a public repo) is the simplest option; a fine-grained PAT works too
if granted those specific read permissions.

Only the token lives in `.env` — the target repo is a per-invocation parameter, passed via
`--owner`/`--repo`/`--branch` on every run rather than defaulted from the environment, so
running a scan against a different repo never risks silently reusing a stale env value.

## Running

`--owner`, `--repo`, and `--branch` are all required on every invocation — none of them
default. `--check <id>` (or a comma-separated list) runs a subset of checks; omit it to run
all four.

`--since`/`--until` (ISO 8601) scope PR/commit history to a date range rather than a fixed
"last N" lookback — this maps more naturally onto how a GRC audit is usually framed ("did
every change merged in Q2 pass controls?") than an arbitrary PR count would. **Both are
required** whenever `pr-approval-audit` and/or `no-direct-commits` are among the checks being
run (including the default "all four" case) — omitting them throws an error naming which
check(s) need them, rather than silently auditing an unexpected period. `branch-protection`
and `status-checks` don't require a date range on their own; if you run `--check
branch-protection` or `--check status-checks` alone without `--since`/`--until`, they fall
back to a 90-day lookback.

Other flags: `--out` (results JSON path, default `./data/results.json`), `--endpoint` (POST
target). Exit code is `0` if every requested check passes, `1` if any fails — intentional, so
the scanner can later be wired into CI as a gate.

Replace `<owner>`/`<repo>`/`<branch>` below with your target repo, and `<since>`/`<until>`
with your desired date range (e.g. `2025-01-01T00:00:00Z` / `2025-12-31T23:59:59Z`).

### Examples — npm (local)

```bash
npm run mock-server     # in one terminal — starts the local API stub on :4000
```

```bash
# in another terminal:

# all four checks (requires --since/--until, since pr-approval-audit and no-direct-commits are included)
npm run scan -- --owner <owner> --repo <repo> --branch <branch> --since <since> --until <until>

# one check at a time
npm run scan -- --owner <owner> --repo <repo> --branch <branch> --check branch-protection
npm run scan -- --owner <owner> --repo <repo> --branch <branch> --check pr-approval-audit --since <since> --until <until>
npm run scan -- --owner <owner> --repo <repo> --branch <branch> --check no-direct-commits --since <since> --until <until>
npm run scan -- --owner <owner> --repo <repo> --branch <branch> --check status-checks
```

### Examples — Docker Compose (recommended for Docker)

`docker compose run` builds the image if needed, starts the `mock-server` dependency
automatically, and mounts `./data` into the container so `results.json` persists on the host.

```bash
# all four checks (requires --since/--until, since pr-approval-audit and no-direct-commits are included)
docker compose run --rm control-check --owner <owner> --repo <repo> --branch <branch> --since <since> --until <until>

# one check at a time
docker compose run --rm control-check --owner <owner> --repo <repo> --branch <branch> --check branch-protection
docker compose run --rm control-check --owner <owner> --repo <repo> --branch <branch> --check pr-approval-audit --since <since> --until <until>
docker compose run --rm control-check --owner <owner> --repo <repo> --branch <branch> --check no-direct-commits --since <since> --until <until>
docker compose run --rm control-check --owner <owner> --repo <repo> --branch <branch> --check status-checks
```

`docker compose up --build` also works, but only runs the placeholder target baked into
`command:` in `docker-compose.yml` — use `docker compose run --rm control-check ...` (as
above) to target a real repo. Stop the mock server afterward with `docker compose down`.

### Examples — plain Docker (without Compose)

```bash
docker build -t task2-control-check .   # once
```

```bash
# all four checks (requires --since/--until, since pr-approval-audit and no-direct-commits are included)
docker run --rm --env-file .env -v "$(pwd)/data:/app/data" task2-control-check \
  --owner <owner> --repo <repo> --branch <branch> --since <since> --until <until>

# one check at a time
docker run --rm --env-file .env -v "$(pwd)/data:/app/data" task2-control-check \
  --owner <owner> --repo <repo> --branch <branch> --check branch-protection
docker run --rm --env-file .env -v "$(pwd)/data:/app/data" task2-control-check \
  --owner <owner> --repo <repo> --branch <branch> --check pr-approval-audit --since <since> --until <until>
docker run --rm --env-file .env -v "$(pwd)/data:/app/data" task2-control-check \
  --owner <owner> --repo <repo> --branch <branch> --check no-direct-commits --since <since> --until <until>
docker run --rm --env-file .env -v "$(pwd)/data:/app/data" task2-control-check \
  --owner <owner> --repo <repo> --branch <branch> --check status-checks
```

Note: with plain `docker run`, the container can't reach a mock server on `localhost:4000` on
your host (that's a container-networking gotcha, not a bug in the app) — the scan and
`results.json` write both still succeed either way, but the API POST step will retry 3 times
and log a warning. Either use Docker Compose (above), which handles this automatically via the
`mock-server` service hostname, or point the container at your host's mock server explicitly:

```bash
npm run mock-server   # on the host, in another terminal

docker run --rm --env-file .env -e POST_ENDPOINT=http://host.docker.internal:4000/scan-results \
  -v "$(pwd)/data:/app/data" task2-control-check \
  --owner <owner> --repo <repo> --branch <branch> --since <since> --until <until>
```

## Sample console output

Captured from a real run against a public personal repo with no branch protection and no PRs
(commits pushed directly to `master`) — a good illustration of a fully-failing baseline:

```
========================================================================
Change Management Control Scan — bmcgrane302/personalAccbackend@master
========================================================================
[FAIL] Branch Protection Enforcement
  why: No branch protection is configured on 'master'
[PASS] PR Approval Audit
  why: All 0 merged PR(s) in range had >=1 independent human approval
[FAIL] No Direct Commits to Protected Branch
  why: Commit ae338d5 on master has no associated merged PR — pushed directly by bmcgrane302; Commit d6247da on master has no associated merged PR — pushed directly by bmcgrane302; ...
[FAIL] Required Status Checks Enforcement
  why: No required status checks are configured on 'master' — nothing is enforced even if CI exists
========================================================================
Overall: FAIL (1/4 checks passed)
========================================================================
Results written to ./data/results.json
[api-reporter] scan summary posted to http://localhost:4000/scan-results (status 201)
```

The `who`/`evidence` fields (not shown in the console table, but present in `results.json` and
the API payload) attribute each finding — e.g. the `branch-protection` entry includes:

```json
"who": {
  "repo": "bmcgrane302/personalAccbackend",
  "scannedBy": "bmcgrane302",
  "note": "Full attribution of who last modified the branch protection rule requires GitHub Enterprise org audit log access and is stubbed here — see README scope notes."
},
"evidence": { "status": 404 }
```

and a `no-direct-commits` failure attributes each orphan commit by SHA and GitHub login:

```json
"who": {
  "directCommitAuthors": [
    { "sha": "ae338d5...", "authorName": "Brian McGrane", "authorEmail": "...", "authorLogin": "bmcgrane302" }
  ]
}
```

A PASS looks like this (from a repo with proper branch protection configured):

```
[PASS] Branch Protection Enforcement
  why: Branch 'main' requires >=1 approval, enforces admins, and dismisses stale reviews
```

## Result storage & mutability validation

Task 2 requires results to be "stored in a way that mutability of the results can be
validated." Each scan run:

1. Writes the full JSON summary to a local file (`--out`, default `./data/results.json`) —
   this is the artifact you'd inspect directly or hand to a grader.
2. POSTs that same JSON summary to an external API (`--endpoint` / `POST_ENDPOINT`, defaulting
   to the bundled `mock-server/`).

The API call is where tamper-evidence is intended to live in production: a real deployment
would point `POST_ENDPOINT` at a service backed by append-only/audit-logged storage (e.g.
object storage with WORM/object-lock enabled, an audit log service, or an insert-only
database) so that once a scan result is recorded there, it can't be silently edited after the
fact. Building that storage layer is out of scope for this take-home — per the assignment's
"feel free to stub any functionality requiring infrastructure" allowance, `mock-server/`
stands in for it here, and `api-reporter.js` is written so pointing `POST_ENDPOINT` at a real
service later is a one-line env var change with zero code changes.

The POST happens **after** the local `results.json` write, wrapped in retry/backoff (3
attempts, exponential delay). A failure here logs a warning (and a line to `api-post.log`,
plain operational logging, not evidence) but never crashes the scan — the local results file
was already written regardless of whether the reporting call succeeds.

## Scope notes / known limitations

- **Branch protection "who changed it" attribution**: GitHub doesn't expose branch protection
  rule change history on the protection object itself. Full attribution requires GitHub
  Enterprise org audit log access (`octokit.rest.orgs.getAuditLog`), which most tokens won't
  have. This check instead attributes `who` to the repo and the identity running the scan, and
  notes the limitation in the result's `who.note` field.
- **PR/commit/status-check date range**: the `pr-approval-audit`, `no-direct-commits`, and
  `status-checks` checks all operate over a bounded `[--since, --until]` window rather than
  full repo history, for scan speed. `--since`/`--until` are **required** whenever
  `pr-approval-audit` and/or `no-direct-commits` are selected (including the default "all
  four" run) — an omitted range for a historical PR/commit audit is more likely to be a
  mistake worth surfacing than a sensible default to silently apply. `status-checks` and
  `branch-protection` fall back to a 90-day lookback when run alone. `no-direct-commits`
  passes the range straight through to GitHub's `since`/`until` commit-list params; the
  PR-based checks filter client-side on `merged_at`, since `pulls.list` has no server-side
  merge-date filter.
- **Force-push history rewrites**: `no-direct-commits` assumes force-pushes aren't being used
  to rewrite history and hide a direct commit after the fact — that's a separate risk covered
  by `branch-protection`'s "restrict force pushes" setting (see `TASK1_RISK_ANALYSIS.md`).
- **Mutability validation is stubbed, not proven, locally**: see "Result storage & mutability
  validation" above — this take-home demonstrates the reporting mechanism and documents the
  intended production backing store, but doesn't itself prove tamper-detection the way a local
  hash chain would.

## Testing

```bash
npm test
```

Unit tests across all four checks, the shared merged-PR helper, the API reporter, report
formatting, and the CLI arg/config parsing — all using mocked Octokit responses, no network
access required.
