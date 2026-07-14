const DIVIDER = "=".repeat(72);

export function formatConsoleReport(results, target) {
  const lines = [];
  lines.push(DIVIDER);
  lines.push(`Change Management Control Scan — ${target.owner}/${target.repo}@${target.branch}`);
  lines.push(DIVIDER);

  for (const result of results) {
    lines.push(`[${result.result}] ${result.checkName}`);
    lines.push(`  why: ${result.why}`);
  }

  lines.push(DIVIDER);
  const overallResult = results.every((r) => r.result === "PASS") ? "PASS" : "FAIL";
  lines.push(`Overall: ${overallResult} (${results.filter((r) => r.result === "PASS").length}/${results.length} checks passed)`);
  lines.push(DIVIDER);

  return lines.join("\n");
}

export function buildScanSummary({ results, target, scanId }) {
  return {
    scanId,
    timestamp: new Date().toISOString(),
    target,
    overallResult: results.every((r) => r.result === "PASS") ? "PASS" : "FAIL",
    checks: results,
  };
}
