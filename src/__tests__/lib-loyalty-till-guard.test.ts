/**
 * The rules that keep a loyalty card from being abused at the till (owner 2026-12-06, mockup «Защита карты» — «Давай»).
 * Pure: what the company's switch reads as, what a code confirms, when another may be sent, who may do what.
 * The routes that use them are proven on a real Postgres in loyalty-till-postgres.test.ts.
 */
import { describe, expect, it } from "vitest"
import {
  AWARDS_PER_CARD_PER_DAY,
  REWARD_CODE_TTL_MS,
  awardAllowed,
  checkRewardCode,
  isLoyaltyAdmin,
  newRewardCode,
  readLoyaltyGuardSetting,
  readPurchaseAmount,
  readRewardCode,
  readTillTarget,
  rewardCodeHash,
  rewardCodeSendDecision,
  tillTargetKey,
  type CodeState,
} from "@/lib/loyalty/till-guard"

const NOW = new Date("2026-12-06T12:00:00Z")
const ago = (ms: number) => new Date(NOW.getTime() - ms)
const blank: CodeState = { codeHash: null, codeExpiresAt: null, codeSentAt: null, codeAttempts: 0, codeSendCount: 0, codeWindowStartedAt: null }

describe("the company's switch", () => {
  it("protects unless it was turned off", () => {
    expect(readLoyaltyGuardSetting(undefined)).toEqual({ rewardCode: true })
    expect(readLoyaltyGuardSetting({})).toEqual({ rewardCode: true })
    expect(readLoyaltyGuardSetting({ loyaltyGuard: "off" })).toEqual({ rewardCode: true })
    expect(readLoyaltyGuardSetting({ loyaltyGuard: { rewardCode: "false" } })).toEqual({ rewardCode: true })
    expect(readLoyaltyGuardSetting({ loyaltyGuard: { rewardCode: true } })).toEqual({ rewardCode: true })
    expect(readLoyaltyGuardSetting({ loyaltyGuard: { rewardCode: false } })).toEqual({ rewardCode: false })
  })
})

describe("who may do what only an administrator may", () => {
  it("an administrator — not a manager at the till, not a reader", () => {
    expect(isLoyaltyAdmin("admin")).toBe(true)
    expect(isLoyaltyAdmin("superadmin")).toBe(true)
    for (const role of ["manager", "sales", "support", "viewer", "reviewer", "", null, undefined]) expect(isLoyaltyAdmin(role), String(role)).toBe(false)
  })

  it("a card is credited by the staff five times in 24 hours; past that, an administrator", () => {
    expect(AWARDS_PER_CARD_PER_DAY).toBe(5)
    expect(awardAllowed(0, "manager")).toBe(true)
    expect(awardAllowed(4, "manager")).toBe(true)
    expect(awardAllowed(5, "manager")).toBe(false)
    expect(awardAllowed(50, "admin")).toBe(true)
  })
})

describe("what the till sends", () => {
  it("a purchase amount is a positive number of money, not a string and not a typo", () => {
    expect(readPurchaseAmount(12)).toBe(12)
    expect(readPurchaseAmount(12.5)).toBe(12.5)
    expect(readPurchaseAmount(0.1 + 0.2)).toBe(0.3) // what a browser makes of 0.30
    for (const bad of [0, -1, 12.345, "12", null, undefined, Number.NaN, Number.POSITIVE_INFINITY, 1_000_001]) {
      expect(readPurchaseAmount(bad), String(bad)).toBeNull()
    }
  })

  it("a hand-over names exactly one thing: a reward or a waiting claim", () => {
    expect(readTillTarget({ rewardId: " rw-1 " })).toEqual({ kind: "reward", rewardId: "rw-1" })
    expect(readTillTarget({ redemptionId: "red-1" })).toEqual({ kind: "waiting", redemptionId: "red-1" })
    expect(readTillTarget({ rewardId: "rw-1", redemptionId: "red-1" })).toBeNull()
    expect(readTillTarget({})).toBeNull()
    expect(readTillTarget(null)).toBeNull()
    expect(readTillTarget({ rewardId: 5 })).toBeNull()
    expect(tillTargetKey({ kind: "reward", rewardId: "rw-1" })).toBe("reward:rw-1")
    expect(tillTargetKey({ kind: "waiting", redemptionId: "red-1" })).toBe("waiting:red-1")
  })
})

describe("the customer's code", () => {
  it("is six digits, read from whatever the cashier types", () => {
    for (let i = 0; i < 50; i++) expect(newRewardCode()).toMatch(/^\d{6}$/)
    expect(readRewardCode("123 456")).toBe("123456")
    expect(readRewardCode(" 12-34-56 ")).toBe("123456")
    expect(readRewardCode("12345")).toBeNull()
    expect(readRewardCode("1234567")).toBeNull()
    expect(readRewardCode(undefined)).toBeNull()
  })

  it("is bound to the member's row and to what it confirms", () => {
    const hash = rewardCodeHash("secret", "row-1", "reward:rw-1", "123456")
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    expect(hash).not.toContain("123456")
    expect(rewardCodeHash("secret", "row-1", "reward:rw-1", "123456")).toBe(hash)
    expect(rewardCodeHash("secret", "row-2", "reward:rw-1", "123456")).not.toBe(hash) // another member
    expect(rewardCodeHash("secret", "row-1", "reward:rw-2", "123456")).not.toBe(hash) // another reward
    expect(rewardCodeHash("other", "row-1", "reward:rw-1", "123456")).not.toBe(hash) // another server
  })

  it("lives five minutes, confirms only its target, and five wrong tries spend it", () => {
    expect(REWARD_CODE_TTL_MS).toBe(5 * 60_000)
    const target = "reward:rw-1"
    const right = rewardCodeHash("s", "row", target, "123456")
    const wrong = rewardCodeHash("s", "row", target, "654321")
    const live = { ...blank, target, codeHash: right, codeExpiresAt: new Date(NOW.getTime() + 1000) }

    expect(checkRewardCode(live, target, right, NOW)).toEqual({ ok: true })
    expect(checkRewardCode(live, target, wrong, NOW)).toEqual({ ok: false, reason: "wrong", attemptsLeft: 4 })
    expect(checkRewardCode({ ...live, codeAttempts: 4 }, target, wrong, NOW)).toEqual({ ok: false, reason: "wrong", attemptsLeft: 0 })
    expect(checkRewardCode({ ...live, codeAttempts: 5 }, target, right, NOW)).toEqual({ ok: false, reason: "locked" })
    expect(checkRewardCode({ ...live, codeExpiresAt: NOW }, target, right, NOW)).toEqual({ ok: false, reason: "expired" })
    // asked for one reward, typed for another: no code — and no try is spent on it
    expect(checkRewardCode(live, "reward:rw-2", right, NOW)).toEqual({ ok: false, reason: "none" })
    expect(checkRewardCode({ ...blank, target: null }, target, right, NOW)).toEqual({ ok: false, reason: "none" })
  })

  it("goes to a member once a minute, five times an hour", () => {
    expect(rewardCodeSendDecision(blank, NOW)).toEqual({ ok: true, windowStartedAt: NOW, sendCount: 1 })
    expect(rewardCodeSendDecision({ ...blank, codeSentAt: ago(20_000), codeWindowStartedAt: ago(20_000), codeSendCount: 1 }, NOW)).toEqual({
      ok: false, reason: "too_soon", retryAfterSeconds: 40,
    })
    const window = ago(10 * 60_000)
    expect(rewardCodeSendDecision({ ...blank, codeSentAt: ago(61_000), codeWindowStartedAt: window, codeSendCount: 4 }, NOW)).toEqual({
      ok: true, windowStartedAt: window, sendCount: 5,
    })
    expect(rewardCodeSendDecision({ ...blank, codeSentAt: ago(61_000), codeWindowStartedAt: window, codeSendCount: 5 }, NOW)).toEqual({
      ok: false, reason: "too_many", retryAfterSeconds: 50 * 60,
    })
    // an hour later the count starts over
    expect(rewardCodeSendDecision({ ...blank, codeSentAt: ago(61 * 60_000), codeWindowStartedAt: ago(61 * 60_000), codeSendCount: 5 }, NOW)).toEqual({
      ok: true, windowStartedAt: NOW, sendCount: 1,
    })
  })
})
