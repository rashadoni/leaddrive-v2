import { expect, it } from "vitest"
import { clearTwoFactorAttempts, takeTwoFactorAttempt, TWO_FACTOR_MAX_ATTEMPTS, TWO_FACTOR_WINDOW_MS } from "@/lib/two-factor-attempts"

it("stops an account after five codes, whatever address they come from, and only that account", () => {
  const now = 1_000_000
  for (let i = 0; i < TWO_FACTOR_MAX_ATTEMPTS; i++) expect(takeTwoFactorAttempt("a", now + i)).toBe(true)
  expect(takeTwoFactorAttempt("a", now + 10)).toBe(false)
  expect(takeTwoFactorAttempt("b", now + 10)).toBe(true)
  expect(takeTwoFactorAttempt("a", now + TWO_FACTOR_WINDOW_MS + 10)).toBe(true)
})
it("starts from zero after the right code", () => {
  for (let i = 0; i < TWO_FACTOR_MAX_ATTEMPTS; i++) takeTwoFactorAttempt("c", 5)
  clearTwoFactorAttempts("c")
  expect(takeTwoFactorAttempt("c", 6)).toBe(true)
})
