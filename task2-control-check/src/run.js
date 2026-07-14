import { randomUUID } from "node:crypto";
import { writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { getOctokit } from "./github-client.js";
import { checkBranchProtection } from "./checks/branch-protection.js";
import { checkPrApprovalAudit } from "./checks/pr-approval-audit.js";
import { checkNoDirectCommits } from "./checks/no-direct-commits.js";
import { checkStatusChecks } from "./checks/status-checks.js";
import { reportToApi } from "./api-reporter.js";
import { formatConsoleReport, buildScanSummary } from "./format-report.js";

const CHECK_REGISTRY = {
  "branch-protection": checkBranchProtection,
  "pr-approval-audit": checkPrApprovalAudit,
  "no-direct-commits": checkNoDirectCommits,
  "status-checks": checkStatusChecks,
};
const ALL_CHECK_IDS = Object.keys(CHECK_REGISTRY);

function resolveCheckIds(checkArg) {
  if (!checkArg || checkArg === "all") {
    return ALL_CHECK_IDS;
  }
  const requested = String(checkArg)
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  for (const id of requested) {
    if (!CHECK_REGISTRY[id]) {
      throw new Error(`Unknown check id '${id}'. Valid ids: ${ALL_CHECK_IDS.join(", ")}, or 'all'.`);
    }
  }
  return requested;
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      args[key] = next;
      i++;
    } else {
      args[key] = true;
    }
  }
  return args;
}

const DEFAULT_LOOKBACK_DAYS = 90;

// pr-approval-audit and no-direct-commits are PR/commit history audits — running them without
// an explicit date range risks silently auditing the wrong period, so --since/--until are
// required whenever either is selected. status-checks also accepts a range but falls back to
// the 90-day default when run on its own (e.g. `--check status-checks`), since it's more of a
// current-config check than a historical audit.
const DATE_RANGE_REQUIRED_CHECKS = new Set(["pr-approval-audit", "no-direct-commits"]);

function loadConfig(argv = process.argv.slice(2), env = process.env) {
  const args = parseArgs(argv);

  // Target repo and scan parameters are per-invocation CLI args, not env defaults — only
  // secrets (GITHUB_TOKEN) and true cross-run settings belong in .env.
  const owner = args.owner;
  const repo = args.repo;
  const branch = args.branch;
  const postEndpoint = args.endpoint || env.POST_ENDPOINT || "http://localhost:4000/scan-results";
  const outPath = args.out || env.OUTPUT_PATH || "./data/results.json";
  const checkIds = resolveCheckIds(args.check);

  if (!owner || !repo) {
    throw new Error("Missing target repo — pass --owner <owner> and --repo <repo>.");
  }
  if (!branch) {
    throw new Error("Missing --branch — pass --branch <branch> explicitly (no default).");
  }

  const dateRangeRequiringChecks = checkIds.filter((id) => DATE_RANGE_REQUIRED_CHECKS.has(id));
  let { since, until } = args;

  if (dateRangeRequiringChecks.length > 0) {
    if (!since || !until) {
      throw new Error(
        `--since and --until are both required when running: ${dateRangeRequiringChecks.join(", ")}.`,
      );
    }
  } else {
    until = until || new Date().toISOString();
    since =
      since ||
      new Date(new Date(until).getTime() - DEFAULT_LOOKBACK_DAYS * 24 * 60 * 60 * 1000).toISOString();
  }

  return { owner, repo, branch, since, until, postEndpoint, outPath, checkIds };
}

/** Each check is run standalone — no cross-check data sharing — so `--check <id>` always does
 * exactly the API calls that single check needs, nothing more. */
async function runScan({ owner, repo, branch, since, until, checkIds }, octokit) {
  const results = [];
  for (const id of checkIds) {
    const run = CHECK_REGISTRY[id];
    results.push(await run({ octokit, owner, repo, branch, since, until }));
  }
  return results;
}

function writeResultsFile(outPath, summary) {
  const dir = dirname(outPath);
  if (dir && dir !== "." && !existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  writeFileSync(outPath, `${JSON.stringify(summary, null, 2)}\n`);
}

async function main() {
  const config = loadConfig();
  const octokit = getOctokit();

  const results = await runScan(config, octokit);
  const target = { owner: config.owner, repo: config.repo, branch: config.branch };

  console.log(formatConsoleReport(results, target));

  const summary = buildScanSummary({ results, target, scanId: randomUUID() });
  writeResultsFile(config.outPath, summary);
  console.log(`Results written to ${config.outPath}`);

  // Reporting to an external API is where "mutability of results can be validated" lives in
  // production (e.g. an append-only audit service or WORM-storage-backed endpoint) — this is
  // stubbed locally via mock-server/, per the assignment's "feel free to stub any
  // functionality requiring infrastructure" allowance. See README.
  await reportToApi({ endpoint: config.postEndpoint, payload: summary });

  process.exit(summary.overallResult === "PASS" ? 0 : 1);
}

const isDirectlyExecuted = process.argv[1] && import.meta.url === `file://${process.argv[1]}`;
if (isDirectlyExecuted) {
  main().catch((error) => {
    console.error(`Scan failed: ${error.message}`);
    process.exit(1);
  });
}

export { parseArgs, loadConfig, runScan, resolveCheckIds, ALL_CHECK_IDS, writeResultsFile };
