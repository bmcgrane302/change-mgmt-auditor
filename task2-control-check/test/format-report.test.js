import { test } from "node:test";
import assert from "node:assert/strict";
import { formatConsoleReport, buildScanSummary } from "../src/format-report.js";

const target = { owner: "acme", repo: "app", branch: "main" };

const passResult = {
  checkId: "branch-protection",
  checkName: "Branch Protection Enforcement",
  result: "PASS",
  why: "Branch 'main' requires >=1 approval",
};

const failResult = {
  checkId: "pr-approval-audit",
  checkName: "PR Approval Audit",
  result: "FAIL",
  why: "PR #42 merged with 0 approving reviews",
};

test("formatConsoleReport includes each check's name, PASS/FAIL, and why", () => {
  const report = formatConsoleReport([passResult, failResult], target);

  assert.match(report, /Branch Protection Enforcement/);
  assert.match(report, /\[PASS\]/);
  assert.match(report, /PR Approval Audit/);
  assert.match(report, /\[FAIL\]/);
  assert.match(report, /PR #42 merged with 0 approving reviews/);
});

test("formatConsoleReport reports overall FAIL when any check fails", () => {
  const report = formatConsoleReport([passResult, failResult], target);
  assert.match(report, /Overall: FAIL \(1\/2 checks passed\)/);
});

test("formatConsoleReport reports overall PASS when all checks pass", () => {
  const report = formatConsoleReport([passResult, { ...failResult, result: "PASS" }], target);
  assert.match(report, /Overall: PASS \(2\/2 checks passed\)/);
});

test("buildScanSummary rolls up overallResult and carries scanId through", () => {
  const summary = buildScanSummary({
    results: [passResult, failResult],
    target,
    scanId: "scan-123",
  });

  assert.equal(summary.overallResult, "FAIL");
  assert.equal(summary.scanId, "scan-123");
  assert.equal(summary.checks.length, 2);
  assert.equal(summary.target, target);
});
