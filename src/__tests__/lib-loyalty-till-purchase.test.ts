/**
 * The till purchase's rules (owner 2026-12-07, mockup «Касса делает всё» — «Давай»): the bill less the promo code
 * less what the points pay, at the company's rate; who works the till; who cancels and until when; what a code for
 * points confirms. The database side is in loyalty-till-purchase-postgres.test.ts.
 */
import { describe, expect, it } from "vitest"
import {
  cancelRefusal,
  cancelUntil,
  cardTail,
  mayOperateTill,
  parsePointValue,
  pointValueUnits,
  pointsMoneyCents,
  priceTill,
  readPointsWanted,
  readPromoText,
  readRequestKey,
  readTillSetting,
} from "@/lib/loyalty/till-purchase"
import { readTillTarget, tillTargetKey } from "@/lib/loyalty/till-guard"
import { startOfDayIn } from "@/lib/loyalty/till-purchase-store"
import { tillMoney } from "@/components/loyalty/till-money"
import { loyaltyNumber } from "@/components/loyalty/loyalty-number"

describe("the rate «1 балл = 0,01 ₼»", () => {
  it("is read as a person types it, and refused when it is not a rate", () => {
    expect(parsePointValue("0,01")).toBe("0.01")
    expect(parsePointValue(" 0.01 ")).toBe("0.01")
    expect(parsePointValue(0.05)).toBe("0.05")
    expect(parsePointValue("1")).toBe("1")
    expect(parsePointValue("0.0025")).toBe("0.0025")
    expect(parsePointValue("")).toBeNull()
    expect(parsePointValue(null)).toBeNull()
    for (const bad of ["0", "-0.01", "0.00001", "abc", "1e-2", "1001", true, {}]) expect(parsePointValue(bad), String(bad)).toBe("invalid")
  })

  it("is kept in ten-thousandths, so the money is whole arithmetic", () => {
    expect(pointValueUnits("0.01")).toBe(100)
    expect(pointValueUnits("0.0025")).toBe(25)
    expect(pointValueUnits("2")).toBe(20_000)
    expect(pointValueUnits(null)).toBeNull()
    expect(pointsMoneyCents(200, 100)).toBe(200) // 200 points at 0,01 = 2 ₼
    expect(pointsMoneyCents(3, 25)).toBe(1) // 0,0075 ₼ rounds to a qəpik
  })

  it("is read from the company's settings, and a broken one is no rate", () => {
    expect(readTillSetting({ loyaltyTill: { pointValue: "0.01" } })).toEqual({ pointValue: "0.01" })
    expect(readTillSetting({ loyaltyTill: { pointValue: "x" } })).toEqual({ pointValue: null })
    expect(readTillSetting(null)).toEqual({ pointValue: null })
  })
})

describe("what a purchase comes to", () => {
  const base = { amountCents: 4850, promoDiscountCents: 485, pointValueUnits: 100, balance: 300, pointsWanted: 200 }

  it("the bill, less the promo code, less what the points pay — the mockup's numbers", () => {
    expect(priceTill(base)).toEqual({
      amountCents: 4850,
      promoDiscountCents: 485,
      afterPromoCents: 4365,
      pointsMax: 300,
      pointsSpent: 200,
      pointsValueCents: 200,
      paidCents: 4165,
      pointsProblem: null,
    })
  })

  it("points that cannot be taken as asked are not taken at all, and the reason is named", () => {
    expect(priceTill({ ...base, pointsWanted: 301 })).toMatchObject({ pointsProblem: "too_many", pointsSpent: 0, paidCents: 4365 })
    expect(priceTill({ ...base, pointValueUnits: null })).toMatchObject({ pointsProblem: "no_rate", pointsMax: 0, paidCents: 4365 })
    // Not more than what is left to pay: a purchase of 1 ₼ takes 100 points.
    expect(priceTill({ ...base, amountCents: 100, promoDiscountCents: 0, pointsWanted: 150 })).toMatchObject({ pointsMax: 100, pointsProblem: "too_many" })
    // A point worth less than a qəpik pays nothing on its own.
    expect(priceTill({ ...base, pointValueUnits: 25, pointsWanted: 1 })).toMatchObject({ pointsProblem: "too_few", pointsSpent: 0 })
    // Nothing asked — nothing taken, no reason.
    expect(priceTill({ ...base, pointsWanted: 0 })).toMatchObject({ pointsProblem: null, pointsSpent: 0, paidCents: 4365 })
  })

  it("points may pay the whole bill, never more; a discount never goes past the bill", () => {
    expect(priceTill({ ...base, amountCents: 300, promoDiscountCents: 0, pointsWanted: 300 })).toMatchObject({ pointsValueCents: 300, paidCents: 0 })
    expect(priceTill({ ...base, amountCents: 300, promoDiscountCents: 999, pointsWanted: 0 })).toMatchObject({ promoDiscountCents: 300, paidCents: 0, pointsMax: 0 })
    expect(priceTill({ ...base, balance: 50 })).toMatchObject({ pointsMax: 50, pointsProblem: "too_many" })
  })

  it("what the cashier sends is read strictly", () => {
    expect(readPointsWanted(undefined)).toBe(0)
    expect(readPointsWanted("")).toBe(0)
    expect(readPointsWanted(200)).toBe(200)
    expect(readPointsWanted(1.5)).toBeNull()
    expect(readPointsWanted(-1)).toBeNull()
    expect(readPointsWanted("200")).toBeNull()
    expect(readPromoText(" kofe 10 ")).toBe("KOFE10")
    expect(readPromoText("   ")).toBeNull()
    expect(readPromoText(10)).toBeNull()
    expect(readRequestKey("till-abc-123")).toBe("till-abc-123")
    expect(readRequestKey("short")).toBeNull()
    expect(readRequestKey("has space 123")).toBeNull()
  })
})

describe("who works the till", () => {
  it("whoever writes loyalty, and the Sales role; Support and viewers read it", () => {
    expect(mayOperateTill("admin")).toBe(true)
    expect(mayOperateTill("manager")).toBe(true)
    expect(mayOperateTill("sales")).toBe(true)
    expect(mayOperateTill("support")).toBe(false)
    expect(mayOperateTill("viewer")).toBe(false)
    expect(mayOperateTill(null)).toBe(false)
  })
})

describe("cancelling a purchase", () => {
  const at = new Date("2026-12-07T10:00:00Z")
  const purchase = { createdAt: at, createdBy: "user-aynur", cancelledAt: null }
  const minutes = (n: number) => new Date(at.getTime() + n * 60_000)

  it("its cashier or an administrator, within 30 minutes, once", () => {
    expect(cancelRefusal(purchase, { userId: "user-aynur", role: "sales" }, minutes(29))).toBeNull()
    expect(cancelRefusal(purchase, { userId: "user-aynur", role: "sales" }, minutes(30))).toBeNull()
    expect(cancelRefusal(purchase, { userId: "user-aynur", role: "sales" }, minutes(31))).toBe("too_late")
    expect(cancelRefusal(purchase, { userId: "user-kamran", role: "sales" }, minutes(5))).toBe("not_yours")
    expect(cancelRefusal(purchase, { userId: "user-leyla", role: "manager" }, minutes(5))).toBe("not_yours")
    expect(cancelRefusal(purchase, { userId: "user-rashad", role: "admin" }, minutes(5))).toBeNull()
    // Late is late for an administrator too.
    expect(cancelRefusal(purchase, { userId: "user-rashad", role: "admin" }, minutes(31))).toBe("too_late")
    expect(cancelRefusal({ ...purchase, cancelledAt: minutes(1) }, { userId: "user-aynur", role: "sales" }, minutes(2))).toBe("cancelled")
    expect(cancelUntil(at).toISOString()).toBe("2026-12-07T10:30:00.000Z")
  })
})

describe("the code for paying with points", () => {
  it("names exactly how many points it pays, and nothing else beside it", () => {
    expect(readTillTarget({ pointsPayment: 200 })).toEqual({ kind: "points", points: 200 })
    expect(tillTargetKey({ kind: "points", points: 200 })).toBe("points:200")
    expect(readTillTarget({ pointsPayment: 0 })).toBeNull()
    expect(readTillTarget({ pointsPayment: 1.5 })).toBeNull()
    expect(readTillTarget({ pointsPayment: "200" })).toBeNull()
    expect(readTillTarget({ pointsPayment: 200, rewardId: "rw-kofe" })).toBeNull()
    // A reward's code is still a reward's.
    expect(readTillTarget({ rewardId: "rw-kofe" })).toEqual({ kind: "reward", rewardId: "rw-kofe" })
  })
})

describe("the till's day and the card", () => {
  it("«Сегодня» starts at the company's midnight", () => {
    // 2026-12-07 01:30 in Baku is 2026-12-06 21:30 UTC; Baku's midnight is 20:00 UTC the day before.
    expect(startOfDayIn(new Date("2026-12-06T21:30:00Z"), "Asia/Baku").toISOString()).toBe("2026-12-06T20:00:00.000Z")
    expect(startOfDayIn(new Date("2026-12-07T19:59:59Z"), "Asia/Baku").toISOString()).toBe("2026-12-06T20:00:00.000Z")
    expect(startOfDayIn(new Date("2026-12-07T12:00:00Z"), "UTC").toISOString()).toBe("2026-12-07T00:00:00.000Z")
  })

  it("the card shows the member number's last four", () => {
    expect(cardTail("cm7q4kd2xa")).toBe("D2XA")
  })
})

describe("numbers on the Azerbaijani till", () => {
  it("are written as everywhere in the CRM, not as a browser without Azerbaijani data prints them", () => {
    // Chrome has no az number data: toLocaleString("az") printed «1,200» and «152.40» on the till (2026-12-07).
    expect(loyaltyNumber(1200, "az")).toBe(loyaltyNumber(1200, "ru"))
    expect(loyaltyNumber(1200, "az").replace(/\s/g, " ")).toBe("1 200")
    expect(tillMoney(152.4, "AZN", "az").replace(/\s/g, " ")).toBe("152,40 ₼")
    expect(tillMoney(152.4, "AZN", "en")).toBe("152.40 ₼")
  })
})
