/**
 * SPENDLY-810: where the app calls a serverless function, and when to try
 * the next host.
 *
 * The primary host is the share site (Netlify). The Cloudflare backup
 * (SPENDLY-621) serves the same functions, so a call that cannot reach the
 * primary, or finds the function missing there, is retried once against the
 * backup. Answers that describe the request itself (auth, input, rate limit)
 * are final: the backup would say the same.
 */

export const DEFAULT_FUNCTIONS_BACKUP_ORIGIN = "https://spendly-web-backup.pages.dev";

function trimOrigin(value: string | undefined | null): string {
  return (value ?? "").trim().replace(/\/$/, "");
}

/** The backup origin, from the build env or the known backup site. Empty disables the fallback. */
export function getFunctionsBackupOrigin(): string {
  const env = typeof process !== "undefined" ? process.env.EXPO_PUBLIC_FUNCTIONS_BACKUP_URL : undefined;
  if (env !== undefined && env !== null && env.trim() === "") return "";
  return trimOrigin(env) || DEFAULT_FUNCTIONS_BACKUP_ORIGIN;
}

/** Primary first, backup second, no blanks or duplicates. */
export function functionOrigins(primary: string, backup: string): string[] {
  const out: string[] = [];
  for (const origin of [trimOrigin(primary), trimOrigin(backup)]) {
    if (origin && !out.includes(origin)) out.push(origin);
  }
  return out;
}

export type FunctionAttemptOutcome = { kind: "response"; status: number } | { kind: "network" } | { kind: "timeout" };

/**
 * Whether the next host is worth trying: the host was unreachable, timed
 * out, does not have the function (404) or failed on its side (5xx). A 4xx
 * about the request is final.
 */
export function shouldTryNextOrigin(outcome: FunctionAttemptOutcome): boolean {
  if (outcome.kind === "network" || outcome.kind === "timeout") return true;
  return outcome.status === 404 || outcome.status >= 500;
}
