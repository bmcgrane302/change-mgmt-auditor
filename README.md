# Change Management Auditor — InfoSec/GRC Take-Home

This repo contains both parts of the InfoSec/GRC automation take-home assignment: a risk
analysis of the ClickHouse change management pipeline, and a working automated control
scanner for one of the identified risk areas.

## Task 1 — Risk Analysis

See [`TASK1_RISK_ANALYSIS.md`](./TASK1_RISK_ANALYSIS.md) for the full Stage / Application /
Risk / Control table covering the Version Control → Workflow Runner → Container Registry →
CD Tool pipeline (GitHub → GitHub Actions → GHCR → Argo CD).

## Task 2 — Automated Control Scanner

See [`task2-control-check/`](./task2-control-check/) for a Dockerized Node.js CLI application
that automates verification of the Version Control stage controls from the Task 1 table:
branch protection configuration, PR approval legitimacy (including self-approval detection),
absence of direct commits to the protected branch, and required status check enforcement.

Results are Pass/Fail with "who" and "why" attribution, written to a local JSON file and
reported to an external API — the intended location for tamper-evident storage in a
production deployment (stubbed locally here). See
[`task2-control-check/README.md`](./task2-control-check/README.md) for build/run instructions
and sample output.

test