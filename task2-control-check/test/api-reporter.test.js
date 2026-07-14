import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reportToApi } from "../src/api-reporter.js";

function makeTempLogPath() {
  const dir = mkdtempSync(join(tmpdir(), "api-reporter-test-"));
  return join(dir, "api-post.log");
}

test("succeeds on the first attempt when the endpoint returns 201", async () => {
  let callCount = 0;
  const fetchImpl = async () => {
    callCount++;
    return { ok: true, status: 201, text: async () => JSON.stringify({ received: true }) };
  };

  const result = await reportToApi({
    endpoint: "http://localhost:4000/scan-results",
    payload: { scanId: "abc" },
    fetchImpl,
    logPath: makeTempLogPath(),
  });

  assert.equal(result.success, true);
  assert.equal(result.status, 201);
  assert.equal(callCount, 1);
});

test("retries on failure and eventually succeeds", async () => {
  let callCount = 0;
  const fetchImpl = async () => {
    callCount++;
    if (callCount < 3) {
      return { ok: false, status: 500, text: async () => "server error" };
    }
    return { ok: true, status: 201, text: async () => JSON.stringify({ received: true }) };
  };

  const result = await reportToApi({
    endpoint: "http://localhost:4000/scan-results",
    payload: { scanId: "abc" },
    fetchImpl,
    baseDelayMs: 1,
    logPath: makeTempLogPath(),
  });

  assert.equal(result.success, true);
  assert.equal(callCount, 3);
});

test("gives up after maxAttempts and returns success: false without throwing", async () => {
  let callCount = 0;
  const fetchImpl = async () => {
    callCount++;
    throw new Error("network unreachable");
  };

  const result = await reportToApi({
    endpoint: "http://localhost:4000/scan-results",
    payload: { scanId: "abc" },
    fetchImpl,
    maxAttempts: 2,
    baseDelayMs: 1,
    logPath: makeTempLogPath(),
  });

  assert.equal(result.success, false);
  assert.match(result.error, /network unreachable/);
  assert.equal(callCount, 2);
});

test("logs a failure line to logPath without throwing when the log directory doesn't exist yet", async () => {
  const logPath = join(mkdtempSync(join(tmpdir(), "api-reporter-test-")), "nested", "api-post.log");
  const fetchImpl = async () => ({ ok: true, status: 201, text: async () => "ok" });

  const result = await reportToApi({
    endpoint: "http://localhost:4000/scan-results",
    payload: { scanId: "abc" },
    fetchImpl,
    logPath,
  });

  assert.equal(result.success, true);
  const logContents = readFileSync(logPath, "utf8");
  assert.match(logContents, /POST http:\/\/localhost:4000\/scan-results -> 201/);
});
