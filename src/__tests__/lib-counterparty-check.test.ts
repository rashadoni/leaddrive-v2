/**
 * The counterparty check (owner 2026-12-04, mock «Проверка, реквизиты, документы» — «Давай»): how the tax registry's
 * answers are read and what the six rows say. The answers below have the shapes the registry gave on 2026-12-04
 * (new.e-taxes.gov.az, `authless/payers/risk/<VÖEN>`, `authless/taxpayer-history?tin=`, `authless/debtOverdue`); the
 * names and numbers are made up.
 */
import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/voip/fanum-pbx-control-transport", () => ({ secureFanumPbxControlFetch: vi.fn() }))

import { bakuDay, checkTaxpayer, readDebt, readHistory, readRisk, registryDay, type TaxpayerFacts } from "@/lib/companies/az-taxpayer-check"
import { checkIsOld, checkRows, companyQuestions, questionsOf, samePerson, unknownOf } from "@/lib/clm/counterparty-check"

const AT = new Date("2026-12-04T09:00:00Z")
const NAME = "«NÜMUNƏ LOGİSTİKA» MƏHDUD MƏSULİYYƏTLİ CƏMİYYƏTİ"

/** One row of the registry's history, as it writes them: the company's name always, then the field it is about. */
const row = (operationDate: string, operationName: string, fields: Record<string, string | null> = {}) => ({
  fullName: NAME,
  fullAddress: null,
  chiefName: null,
  charterCapital: null,
  legalForm: null,
  operationDate,
  operationName,
  ...fields,
})

describe("reading the registry's answers", () => {
  it("a day in any of the registry's spellings", () => {
    expect(registryDay("2026-07-24")).toBe("2026-07-24")
    expect(registryDay("2026-07-24T00:00:00")).toBe("2026-07-24")
    expect(registryDay("24.07.2026")).toBe("2026-07-24")
    expect(registryDay("")).toBeNull()
    expect(registryDay(null)).toBeNull()
  })

  it("the Baku calendar: late evening in UTC is already the next day", () => {
    expect(bakuDay(new Date("2026-12-04T21:30:00Z"))).toBe("2026-12-05")
  })

  it("the risk list: not listed, listed since the decision not taken back, and a shape that is not the registry's", () => {
    expect(readRisk({ riskyPayerInfoList: [], risky: false })).toEqual({ listed: false, since: null })
    expect(
      readRisk({
        risky: true,
        riskyPayerInfoList: [
          { addRiskDecisionDate: "2024-02-01", addRiskDecisionNo: "11", removeRiskDecisionDate: "2024-06-01", removeRiskDecisionNo: "12" },
          { addRiskDecisionDate: "12.03.2026", addRiskDecisionNo: "40", removeRiskDecisionDate: null, removeRiskDecisionNo: null },
        ],
      }),
    ).toEqual({ listed: true, since: "2026-03-12" })
    // taken off the list once: the registry says not risky, and so do we
    expect(readRisk({ risky: false, riskyPayerInfoList: [{ addRiskDecisionDate: "2024-02-01", removeRiskDecisionDate: "2024-06-01" }] })).toEqual({ listed: false, since: null })
    expect(readRisk({ applicationErrorCode: "111" })).toBeNull()
    expect(readRisk(null)).toBeNull()
  })

  it("the debt is as of the day before the question; zero is no debt; anything else is not learned", () => {
    expect(readDebt({ name: NAME, debt: 0, tasksAndObligations: "temporarily empty" }, AT)).toEqual({ amount: 0, asOf: "2026-12-03" })
    expect(readDebt({ name: NAME, debt: 1234.567 }, AT)).toEqual({ amount: 1234.57, asOf: "2026-12-03" })
    expect(readDebt({ name: NAME, debt: "250,5" }, AT)).toEqual({ amount: 250.5, asOf: "2026-12-03" })
    expect(readDebt({ applicationErrorCode: "authless-100" }, AT)).toBeNull()
    expect(readDebt({ debt: -1 }, AT)).toBeNull()
  })

  it("a re-registration that changes nothing is not a change — the same director before and after", () => {
    const changes = readHistory(
      {
        taxpayerHistory: [
          row("2026-12-04", "fakt", { fullAddress: "AZ1000, BAKI ŞƏHƏRİ, NÜMUNƏ PROSPEKTİ ev.21", chiefName: "QULİYEV HƏSƏN CƏFƏR OĞLU", charterCapital: "5000 manat", legalForm: "Məhdud məsuliyyətli cəmiyyət" }),
          row("2026-06-25", "dəyişmədən sonra", { chiefName: "QULİYEV HƏSƏN CƏFƏR OĞLU" }),
          row("2026-06-25", "dəyişmədən öncə", { chiefName: "QULİYEV HƏSƏN CƏFƏR OĞLU" }),
          row("2026-06-25", "dəyişmədən öncə", { charterCapital: "5000 manat" }),
          row("2026-06-25", "dəyişmədən sonra", { charterCapital: "5000 manat" }),
          // the address written again with other punctuation is the same address
          row("2026-06-25", "əlavə olunma", { fullAddress: "AZ1000, BAKI ŞƏHƏRİ, NÜMUNƏ PROSPEKTİ, ev 21" }),
          row("2025-01-16", "əlavə olunma", { fullAddress: "AZ1000, BAKI ŞƏHƏRİ, NÜMUNƏ PROSPEKTİ ev.21" }),
        ],
      },
      AT,
    )
    expect(changes).toEqual([])
  })

  it("a real change in twelve months — director and address — newest first; an older one does not count", () => {
    const changes = readHistory(
      {
        taxpayerHistory: [
          row("2026-12-04", "fakt", { chiefName: "HƏSƏNOV ELNUR" }),
          row("2026-10-22", "dəyişmədən öncə", { chiefName: "MƏMMƏDOVA RƏNA" }),
          row("2026-10-22", "dəyişmədən sonra", { chiefName: "HƏSƏNOV ELNUR" }),
          // no «before» that day: the value held last, on an earlier day, is what it changed from
          row("2026-09-03", "əlavə olunma", { fullAddress: "BAKI, YASAMAL R., NÜMUNƏ KÜÇ. 8" }),
          row("2024-05-01", "əlavə olunma", { fullAddress: "BAKI, NƏSİMİ R., NÜMUNƏ PR. 21" }),
          // more than twelve months ago
          row("2025-11-30", "dəyişmədən öncə", { charterCapital: "100 manat" }),
          row("2025-11-30", "dəyişmədən sonra", { charterCapital: "5000 manat" }),
        ],
      },
      AT,
    )
    expect(changes).toEqual([
      { field: "director", date: "2026-10-22" },
      { field: "address", date: "2026-09-03" },
    ])
  })

  it("a field written for the first time is not a change; an answer that is not the history is not learned", () => {
    expect(readHistory({ taxpayerHistory: [row("2026-09-03", "əlavə olunma", { fullAddress: "BAKI" })] }, AT)).toEqual([])
    expect(readHistory({ applicationErrorCode: "104", debug: "tax_payer_not_found" }, AT)).toBeNull()
  })
})

const facts = (over: Partial<TaxpayerFacts> = {}, card: Partial<TaxpayerFacts["card"]> = {}): TaxpayerFacts => ({
  voen: "1400000123",
  card: { voen: "1400000123", name: "«Nümunə Logistika» MMC", legalForm: "MMC", legalAddress: "Bakı", director: "Rəna Məmmədova", active: true, vatPayer: true, ...card },
  risky: { listed: false, since: null },
  changes: [],
  debt: { amount: 0, asOf: "2026-12-03" },
  ...over,
})

describe("what the six rows say", () => {
  it("a clean company: no questions, the signer the same person in other letters", () => {
    const rows = checkRows(facts(), "RƏNA MƏMMƏDOVA")
    expect(rows.map((r) => [r.key, r.state])).toEqual([
      ["activity", "good"], ["vat", "info"], ["risky", "good"], ["representative", "good"], ["changes", "good"], ["debt", "good"],
    ])
    expect(questionsOf(rows)).toBe(0)
  })

  it("risky, a debt, a changed director, another signer: four questions, and the signer can be fixed", () => {
    const rows = checkRows(
      facts({ risky: { listed: true, since: "2026-03-12" }, changes: [{ field: "director", date: "2026-10-22" }], debt: { amount: 980.4, asOf: "2026-12-03" } }, { director: "Elnur Həsənov" }),
      "Rəna Məmmədova",
    )
    expect(rows.find((r) => r.key === "representative")).toEqual({ key: "representative", state: "warn", name: "Elnur Həsənov", fix: "make_signer" })
    expect(rows.find((r) => r.key === "debt")).toMatchObject({ state: "bad", amount: 980.4 })
    expect(rows.find((r) => r.key === "risky")).toMatchObject({ state: "bad", date: "2026-03-12" })
    expect(questionsOf(rows)).toBe(4)
  })

  it("a stopped company is a question; parts the registry did not answer are «not learned», not «clean»", () => {
    const rows = checkRows(facts({ risky: null, changes: null, debt: null }, { active: false, vatPayer: null, director: null }), "x")
    expect(rows.map((r) => [r.key, r.state])).toEqual([
      ["activity", "bad"], ["vat", "unknown"], ["risky", "unknown"], ["representative", "unknown"], ["changes", "unknown"], ["debt", "unknown"],
    ])
    expect(questionsOf(rows)).toBe(1)
    expect(unknownOf(rows)).toBe(5)
  })

  it("the card and the list count without a contract's signer: the director is named, never a question", () => {
    expect(checkRows(facts({}, { director: "Elnur Həsənov" })).find((r) => r.key === "representative")).toEqual({ key: "representative", state: "info", name: "Elnur Həsənov" })
    expect(companyQuestions(facts({ debt: { amount: 10, asOf: "2026-12-03" } }, { director: "Elnur Həsənov" }))).toBe(1)
    // no signer typed in the contract yet: a question, with the fix
    expect(checkRows(facts(), "").find((r) => r.key === "representative")).toMatchObject({ state: "warn", fix: "make_signer" })
  })

  it("one person in other letters is one person; empty is nobody", () => {
    expect(samePerson("Fərid Hüseynov Arif oğlu", "FƏRİD HÜSEYNOV ARİF OĞLU")).toBe(true)
    expect(samePerson("", "")).toBe(false)
    expect(samePerson("Rəna", "Elnur")).toBe(false)
  })

  it("a check older than thirty days is old", () => {
    const now = new Date("2026-12-04T00:00:00Z")
    expect(checkIsOld("2026-11-10T00:00:00Z", now)).toBe(false)
    expect(checkIsOld("2026-11-01T00:00:00Z", now)).toBe(true)
  })
})

describe("asking the registry through the station", () => {
  const answer = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response
  const card = { taxpayers: [{ tin: "1400000123", active: true, vatPayer: false, legalTaxpayerStatus: { name: "«Nümunə Logistika» MMC", legalAddress: "Bakı", legitimate: "MƏMMƏDOVA RƏNA" } }] }

  it("four questions at once, each by its exact path; the card's director is a person's name", async () => {
    const asked: string[] = []
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      asked.push(`${init?.method} ${new URL(url).pathname}`)
      if (url.endsWith("/registry/az/find-taxpayer")) return answer(200, card)
      if (url.endsWith("/registry/az/payer-risk/1400000123")) return answer(200, { risky: false, riskyPayerInfoList: [] })
      if (url.endsWith("/registry/az/taxpayer-history/1400000123")) return answer(200, { taxpayerHistory: [] })
      if (url.endsWith("/registry/az/debt-overdue/1400000123")) return answer(200, { debt: 0 })
      return answer(404, {})
    }) as unknown as typeof fetch
    const got = await checkTaxpayer("1400000123", { at: AT, fetchImpl })
    expect(asked.sort()).toEqual([
      "GET /registry/az/debt-overdue/1400000123",
      "GET /registry/az/payer-risk/1400000123",
      "GET /registry/az/taxpayer-history/1400000123",
      "POST /registry/az/find-taxpayer",
    ])
    expect(got).toMatchObject({ card: { director: "Məmmədova Rəna", vatPayer: false }, risky: { listed: false }, changes: [], debt: { amount: 0, asOf: "2026-12-03" } })
  })

  it("a station that does not relay a part yet: that part is not learned, the rest still counts", async () => {
    const fetchImpl = vi.fn(async (url: string) => (url.endsWith("/registry/az/find-taxpayer") ? answer(200, card) : answer(404, { message: "Not Found" }))) as unknown as typeof fetch
    const got = await checkTaxpayer("1400000123", { at: AT, fetchImpl })
    expect(got).toMatchObject({ risky: null, changes: null, debt: null, card: { name: "«Nümunə Logistika» MMC" } })
  })

  it("no such taxpayer: null; the card itself unreachable: the whole check is unavailable", async () => {
    const missing = vi.fn(async () => answer(404, { debug: "tax_payer_not_found" })) as unknown as typeof fetch
    expect(await checkTaxpayer("1400000123", { at: AT, fetchImpl: missing })).toBeNull()
    const down = vi.fn(async () => {
      throw new Error("ECONNREFUSED")
    }) as unknown as typeof fetch
    await expect(checkTaxpayer("1400000123", { at: AT, fetchImpl: down })).rejects.toThrow(/ECONNREFUSED/)
  })
})
