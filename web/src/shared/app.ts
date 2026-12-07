/** The one place the repository address and the version live on the web side. */

export const REPO_URL = "https://github.com/unsleeved/unsleeved";
/**
 * Follows MARKETING_VERSION in project.yml. Kept as a literal so the page and worker
 * bundles don't carry package.json; test/app.test.ts checks it matches everywhere.
 */
export const VERSION = "0.1.0";
