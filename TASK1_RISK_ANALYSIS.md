# Task 1 — Risk Analysis: Version Control → Workflow Runner → Container Registry → CD Tool

Application choices used below (per the take-home's "feel free to leverage your preferred
variant" allowance): **GitHub** (version control), **GitHub Actions** (workflow runner),
**GitHub Container Registry / GHCR** (container registry), **Argo CD** (CD tool, GitOps-style
pull-based deployment).

| Stage | Application | Risk | Control |
|---|---|---|---|
| Version Control | GitHub | Changes to source code may be made without approval. | Branch protection rules on the default/production branch requiring at least 1 approving review from someone other than the author, with "Require review from Code Owners" enabled for sensitive paths. |
| Version Control | GitHub | Repo admins/owners can bypass branch protection rules entirely, merging unapproved changes. | Enable "Include administrators" (`enforce_admins`) on the branch protection rule so admins are subject to the same approval gate as everyone else. |
| Version Control | GitHub | A PR author approves their own change using a second personal account, a bot token, or a collaborator's credentials, satisfying the review count without independent review. | Require review from Code Owners for sensitive paths so approval must come from a designated reviewer group, not just any collaborator; periodically audit approver identity against author identity via automated PR approval audit (see Task 2). |
| Version Control | GitHub | An approved PR is force-pushed to after approval, changing the code that actually merges without re-triggering review. | Enable "Require branches to be up to date before merging" and "Dismiss stale pull request approvals when new commits are pushed," so any new push invalidates prior approvals. |
| Version Control | GitHub | Someone pushes directly to the default/production branch, bypassing the PR/approval process entirely. | Branch protection rule prevents direct pushes to the branch (only merges via approved PR are permitted); automated periodic scan cross-references commits on the branch against merged-PR commit SHAs to detect any that slipped through. |
| Version Control | GitHub | History is rewritten via force-push to hide evidence of a direct commit or an unapproved change after the fact. | Enable "Restrict force pushes" and "Restrict deletions" on the protected branch; back this with off-platform, tamper-evident logging (e.g. Task 2's scan results reported to an external audit/reporting service backed by append-only storage) so even a rewritten Git history can be checked against a separately-stored record. |
| Workflow Runner | GitHub Actions | A workflow definition (`.github/workflows/*.yml`) is modified to skip or fake the test stage, letting untested code reach the registry while still reporting "success." | Store workflow files in the same protected repo/branch so changes to CI logic itself require the same PR approval gate as application code; require the test-stage job as a required status check so PRs can't merge without it having actually run and passed. |
| Workflow Runner | GitHub Actions | A workflow run is manually re-triggered or re-run after being edited, or a job is granted `pull_request_target` permissions that allow a fork PR to execute with write access/secrets, effectively bypassing the review gate for what code actually executes. | Pin workflows to `pull_request` (not `pull_request_target`) for untrusted contributions; require environment protection rules/manual approval gates on any job with elevated permissions; restrict who can approve workflow runs from forks. |
| Workflow Runner | GitHub Actions | Someone with write access to the repo modifies a shared/reusable Action or workflow template to insert malicious steps that run with the repo's CI credentials, undermining separation of duties between "who approves code" and "who controls what CI executes." | Pin reusable Actions to a specific commit SHA (not a mutable tag/branch); restrict who can modify shared workflow templates via a separate, more tightly protected repo/branch; require CODEOWNERS review specifically on workflow files. |
| Container Registry | GHCR | An image is pushed to the registry directly (bypassing the CI pipeline entirely), so what runs in production was never built by, or tested in, the audited workflow. | Restrict registry push permissions to the CI service identity/token only — no human or personal token has direct push access; enforce this via registry-level IAM/branch of trust rather than convention alone. |
| Container Registry | GHCR | An image tag is overwritten or retagged after the fact (e.g. `latest` or a version tag is re-pushed pointing to different, unreviewed content), so what's deployed no longer matches what CI actually built and tested. | Enable immutable tags (or SHA-pinned deployment references instead of mutable tags); require image signing (e.g. Sigstore/cosign) at push time so any later substitution is cryptographically detectable. |
| Container Registry | GHCR | An image is deployed to production without any traceable link back to the specific approved PR/commit that produced it, making after-the-fact audit impossible. | CI attaches build provenance (commit SHA, PR number, workflow run ID) as image metadata/labels and/or a signed attestation (e.g. SLSA provenance), so every image is traceable to its originating change. |
| CD Tool | Argo CD | A user with CD tool access manually triggers deployment of an image or manifest that was never produced by the CI pipeline (e.g. an old, rolled-back, or locally-built image), bypassing the entire approval + test chain even though version control and CI both look clean. | Use GitOps-style deployment: Argo CD only deploys what's declared in a separately version-controlled manifest repo (itself under the same branch protection/approval rules), and only reconciles against image digests present in the registry with valid provenance — no manual "deploy this image" action outside that path. |
| CD Tool | Argo CD | Someone with CD tool admin access modifies the deployment target/sync policy to point at an unapproved image or a different registry entirely, circumventing the registry-level controls. | Restrict who can modify Argo CD Application manifests and sync policies to a small, audited group, separate from who can approve application code changes (separation of duties); require the manifest change itself to go through the same PR-approval-required Git flow. |
| CD Tool | Argo CD | Deployment happens automatically on registry push without any confirmation that the corresponding PR actually met approval/testing requirements, if CD is wired to trust the registry alone rather than the full chain. | CD tool's sync/promotion step should verify the image's attached provenance/attestation (from the Container Registry control above) before deploying, not just its existence in the registry, closing the loop so no single compromised stage can silently satisfy the whole chain. |

## Notes on separation-of-duties (cross-cutting)

The objectives explicitly require that no single part of the CI/CD chain can be used to
circumvent the others. The table above is structured so each stage's control depends on
evidence produced by the *previous* stage (approved PR → workflow that enforces tests as a
required check → registry entry with provenance tied to that workflow run → CD tool that
verifies provenance before deploying), rather than each stage trusting the previous one's
say-so. That chaining is what prevents, e.g., a compromised or over-privileged CD admin from
deploying something that never went through review, even though they have no direct access to
version control itself.

## Mapping to Task 2

Task 2 automates verification of the **Version Control** stage risks above — specifically
branch protection configuration, PR approval legitimacy (including self-approval detection),
absence of direct commits to the protected branch, and required status check enforcement —
since these are the foundational gate every downstream stage's trust chain depends on.
