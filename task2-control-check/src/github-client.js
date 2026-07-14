import { Octokit } from "octokit";

/**
 * Factory so checks/tests can inject a mock Octokit instance instead of hitting the real API.
 */
export function getOctokit({ token = process.env.GITHUB_TOKEN } = {}) {
  if (!token) {
    throw new Error(
      "GITHUB_TOKEN is not set. Provide a personal access token (repo scope) or GitHub App " +
        "installation token via the GITHUB_TOKEN env var.",
    );
  }
  return new Octokit({ auth: token });
}
