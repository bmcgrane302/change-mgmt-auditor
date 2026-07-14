import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_BASE_DELAY_MS = 300;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function logLine(logPath, line) {
  try {
    const dir = dirname(logPath);
    if (dir && dir !== "." && !existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
    appendFileSync(logPath, `${line}\n`);
  } catch {
    // Best-effort operational logging only — a failure here must never affect the scan result.
  }
}

/**
 * POSTs the scan summary to an external API — this is where "mutability of results can be
 * validated" is expected to live in production (see README), so a real deployment would point
 * this at an append-only/audit-logged service. Wrapped in retry/backoff; a failure here logs a
 * warning and returns { success: false } rather than throwing — the local results.json file
 * was already written before this call, so the scan's local record is unaffected either way.
 */
export async function reportToApi({
  endpoint,
  payload,
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  baseDelayMs = DEFAULT_BASE_DELAY_MS,
  logPath = "./data/api-post.log",
  fetchImpl = fetch,
}) {
  let lastError = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const bodyText = await response.text();

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${bodyText}`);
      }

      logLine(logPath, `[${new Date().toISOString()}] POST ${endpoint} -> ${response.status} ${bodyText}`);
      console.log(`[api-reporter] scan summary posted to ${endpoint} (status ${response.status})`);
      return { success: true, status: response.status, body: bodyText };
    } catch (error) {
      lastError = error;
      console.warn(`[api-reporter] attempt ${attempt}/${maxAttempts} failed: ${error.message}`);
      if (attempt < maxAttempts) {
        await sleep(baseDelayMs * 2 ** (attempt - 1));
      }
    }
  }

  logLine(
    logPath,
    `[${new Date().toISOString()}] POST ${endpoint} FAILED after ${maxAttempts} attempts: ${lastError?.message}`,
  );
  console.warn(
    `[api-reporter] giving up after ${maxAttempts} attempts — scan summary was NOT reported to ` +
      "the API. The local results.json file was already written and is unaffected.",
  );
  return { success: false, error: lastError?.message ?? "unknown error" };
}
