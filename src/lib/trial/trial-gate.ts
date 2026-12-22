import { trialEnded } from "./trial"

/**
 * What a company whose trial is over may still reach (the proxy asks, before any route runs): the
 * «trial ended» screen and the few calls it makes — the session, sign-out, asking for a plan, taking
 * the data out. Everything else is closed: a page goes to that screen, an API call answers 403
 * `TRIAL_ENDED`. Nothing is deleted by this — the company is only not let in.
 *
 * Edge-safe: no database, no server-only import.
 */
/** The «choose a plan» page: where a trial company lands once the trial is over, and may go any day before. */
export const TRIAL_ENDED_PATH = "/trial"
export const TRIAL_ENDED_CODE = "TRIAL_ENDED"

const OPEN_AFTER_THE_END = [TRIAL_ENDED_PATH, "/api/auth", "/api/v1/trial", "/login"]

export function trialRequestDenial(input: { pathname: string; role?: string | null; trialEndsAt?: string | null; now?: number }): "ended" | null {
  // The platform's administrator belongs to a company of their own and is never on a trial.
  if (input.role === "superadmin") return null
  if (!trialEnded(input.trialEndsAt, input.now)) return null
  const path = input.pathname
  // On a path-segment boundary: `/api/v1/trial` and what is under it, never `/api/v1/trials`.
  return OPEN_AFTER_THE_END.some((open) => path === open || path.startsWith(`${open}/`)) ? null : "ended"
}
