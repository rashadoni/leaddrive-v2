/**
 * Wrong second-factor codes, counted per account and not per address: whoever already has the password could otherwise
 * try codes from many addresses, each with its own allowance (pentest 2027-01-01). Kept in the memory of the web
 * process — sign-in must not depend on Redis, and a restart only gives back five attempts.
 */
export const TWO_FACTOR_MAX_ATTEMPTS = 5
export const TWO_FACTOR_WINDOW_MS = 15 * 60_000
const MAX_ACCOUNTS = 10_000

const attempts = new Map<string, number[]>()

/** Takes one attempt BEFORE the code is checked, so parallel requests cannot share one. False: none left. */
export function takeTwoFactorAttempt(userId: string, now = Date.now()): boolean {
  const recent = (attempts.get(userId) ?? []).filter((at) => now - at < TWO_FACTOR_WINDOW_MS)
  if (recent.length >= TWO_FACTOR_MAX_ATTEMPTS) {
    attempts.set(userId, recent)
    return false
  }
  recent.push(now)
  attempts.set(userId, recent)
  if (attempts.size > MAX_ACCOUNTS) {
    for (const [id, times] of attempts) if (times.every((at) => now - at >= TWO_FACTOR_WINDOW_MS)) attempts.delete(id)
  }
  return true
}

/** The right code was given: the account starts from zero. */
export function clearTwoFactorAttempts(userId: string): void {
  attempts.delete(userId)
}
