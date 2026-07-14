I'm completing an InfoSec/GRC automation take-home assignment. I have two planning documents
already written that fully spec out the work — read both in full before writing any code:

1. `TASK1_RISK_ANALYSIS.md` — the risk analysis table (Stage | Application | Risk | Control)
   covering the full Version Control → Workflow Runner → Container Registry → CD Tool
   pipeline.
2. `CLAUDE_CODE_PLAN.md` — the full implementation plan for Task 2: a Node.js/JavaScript,
   Dockerized CLI app that runs four GitHub control checks via Octokit, produces Pass/Fail
   results with "who" and "why" attribution, writes results to an append-only hash-chained
   ledger, and POSTs a scan summary to a mock API endpoint at the end of each run.

Build the full repo exactly as specified in `CLAUDE_CODE_PLAN.md`, in this order:

1. Create the top-level repo structure:
   - `README.md` at the root (top-level overview linking to `TASK1_RISK_ANALYSIS.md` and
     `task2-control-check/`)
   - `TASK1_RISK_ANALYSIS.md` (already written — just place it at the repo root, don't rewrite it)
   - `task2-control-check/` containing everything from the plan's Section 1 project structure

2. Follow the build order in Section 8 of the plan exactly:
   - Scaffold `package.json`, `Dockerfile`, `.env.example`
   - `ledger/hash-chain.js` + `ledger/ledger-store.js` first, with unit tests, since it has no
     GitHub dependency
   - `github-client.js` using the `octokit` package, auth via `GITHUB_TOKEN` env var
   - Each of the four checks in order (`branch-protection.js`, `pr-approval-audit.js`,
     `no-direct-commits.js`, `status-checks.js`), each with unit tests using mocked Octokit
     responses — follow the exact Octokit calls, pass/fail logic, and who/why field
     definitions given in Section 3 of the plan, including the pagination and
     filter-then-fetch sequence specified for the PR approval audit (Section 3.2)
   - `run.js` orchestrator + `format-report.js`
   - `mock-server/index.js` + `api-reporter.js` with retry/backoff, wired as the final step
     after ledger writes (Section 5.1)
   - Wire up Docker (with a volume mount for the ledger file) and `docker-compose.yml`
   - Write `task2-control-check/README.md` per Section 7 of the plan, including sample
     console output and a tamper-detection demo walkthrough

3. Use plain JavaScript (not TypeScript) per the plan, Node 20+, and prefer built-in `fetch`
   over adding `axios` unless there's a clear reason to.

4. After scaffolding, run the test suite and fix any failures before moving to the next
   module — don't wait until everything is written to test.

5. Once everything is built, do an end-to-end dry run: start the mock server, run the scan
   against a test/sample repo (ask me for repo details if you need them, or use a public repo
   with open PRs I can point you to), confirm the ledger is written, run `npm run verify` to
   confirm the chain validates, then demonstrate tamper detection by corrupting one byte in
   `ledger.jsonl` and re-running verify to show it now fails.

Ask me for my `GITHUB_TOKEN` and a target `owner/repo` only when you're ready to actually run
a live scan — don't block earlier steps on it, since most of the build can proceed with mocked
Octokit responses in tests.
