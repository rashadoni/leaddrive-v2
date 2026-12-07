/**
 * The rules of the company's join link (owner 2026-12-06, mockup «Клиент получает карту сам» — «Давай»): the link is
 * a signature over the organization, off until turned on; the number is never stored as itself; a name is a name.
 */
import { describe, expect, it } from "vitest"
import {
  joinCodeHash,
  joinPhoneKey,
  joinToken,
  joinUrl,
  phoneTail,
  readJoinLocale,
  readJoinName,
  readJoinToken,
  readLoyaltyJoinSetting,
} from "@/lib/loyalty/self-join"
import { cardToken } from "@/lib/loyalty/card-link"

const ENV = { NEXTAUTH_SECRET: "join-rules-test-secret-0123456789", NEXT_PUBLIC_APP_URL: "https://app.test/" } // gitleaks:allow — synthetic test key

describe("the company's join link", () => {
  it("is off until an administrator turns it on", () => {
    expect(readLoyaltyJoinSetting(undefined)).toEqual({ enabled: false })
    expect(readLoyaltyJoinSetting({ loyaltyJoin: {} })).toEqual({ enabled: false })
    expect(readLoyaltyJoinSetting({ loyaltyJoin: { enabled: "true" } })).toEqual({ enabled: false })
    expect(readLoyaltyJoinSetting({ loyaltyJoin: { enabled: true } })).toEqual({ enabled: true })
  })

  it("is a signature over the organization: it reads back, and nothing else does", () => {
    const token = joinToken("org-kofe-1", ENV)!
    expect(token).toMatch(/^org-kofe-1\.[A-Za-z0-9_-]{22}$/)
    expect(readJoinToken(token, ENV)).toBe("org-kofe-1")
    expect(joinUrl(token, ENV)).toBe(`https://app.test/k/join/${token}`)

    // Another organization's id with this signature, a changed letter, another server's secret: nothing.
    expect(readJoinToken(token.replace("org-kofe-1", "org-kofe-2"), ENV)).toBeNull()
    expect(readJoinToken(`${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`, ENV)).toBeNull()
    expect(readJoinToken(token, { NEXTAUTH_SECRET: "another-server-secret-0123456789" })).toBeNull() // gitleaks:allow — synthetic test key
    // A member's card token is not a join link, and a join link is not a card.
    expect(readJoinToken(cardToken("acc-kofe-1", 1, ENV), ENV)).toBeNull()
    expect(readJoinToken(undefined, ENV)).toBeNull()
    // No secret on the server: no link at all.
    expect(joinToken("org-kofe-1", {})).toBeNull()
    expect(readJoinToken(token, {})).toBeNull()
  })

  it("keeps the number only as an HMAC, one per organization, and binds the code to its row", () => {
    const key = joinPhoneKey("s".repeat(32), "org-a", "+994501112233")
    expect(key).toMatch(/^[0-9a-f]{64}$/)
    expect(key).not.toContain("501112233")
    expect(joinPhoneKey("s".repeat(32), "org-b", "+994501112233")).not.toBe(key)
    expect(joinPhoneKey("s".repeat(32), "org-a", "+994501112234")).not.toBe(key)
    const hash = joinCodeHash("s".repeat(32), "row-1", "123456")
    expect(joinCodeHash("s".repeat(32), "row-2", "123456")).not.toBe(hash)
    expect(joinCodeHash("s".repeat(32), "row-1", "123457")).not.toBe(hash)
  })

  it("takes a name, not markup or a link", () => {
    expect(readJoinName("  Səbinə   Əliyeva ")).toBe("Səbinə Əliyeva")
    expect(readJoinName("Анна-Мария")).toBe("Анна-Мария")
    expect(readJoinName("O'Neil")).toBe("O'Neil")
    expect(readJoinName("A")).toBeNull()
    expect(readJoinName("12")).toBeNull()
    expect(readJoinName("<b>Hi</b>")).toBeNull()
    expect(readJoinName("Visit https://spam.example")).toBeNull()
    expect(readJoinName("www.spam.az")).toBeNull()
    expect(readJoinName("x".repeat(81))).toBeNull()
    expect(readJoinName(42)).toBeNull()
  })

  it("reads the page's language and compares numbers by their last nine digits, like the till", () => {
    expect(readJoinLocale("ru")).toBe("ru")
    expect(readJoinLocale("de")).toBeNull()
    expect(phoneTail("+994 50 111-22-33")).toBe("501112233")
  })
})
