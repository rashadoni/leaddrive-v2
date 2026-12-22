/** ERP card 009: the chart of accounts that comes with the program, account by account. */
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { areaOf, byCode, mayHaveSubaccounts, nextSuffix, parseSupply } from "@/lib/erp/chart"
import { CHART_SUPPLY } from "@/lib/erp/chart-supply"

const CHART = parseSupply(CHART_SUPPLY)
const of = (code: string) => CHART.find((account) => account.code === code)
const NAMES = JSON.parse(readFileSync("messages/az.json", "utf8")).erpChart.subkonto as Record<string, string>
const LANGUAGES = ["az", "ru", "en"]

describe("the supplied chart of accounts", () => {
  it("u1-A-32: nine sections, 149 three-digit accounts, their subaccounts, 000 and 001–011, and nothing of the Russian chart", () => {
    const codes = CHART.map((account) => account.code)
    expect(new Set(codes).size).toBe(codes.length)
    expect(codes.filter((code) => /^\d$/.test(code))).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9"])
    const three = codes.filter((code) => /^[1-9]\d\d$/.test(code))
    expect([three.length, three[0], three.at(-1)]).toEqual([149, "101", "902"])
    expect(codes.filter((code) => /^0\d\d$/.test(code))).toEqual(Array.from({ length: 12 }, (_, n) => String(n).padStart(3, "0")))
    expect(codes.filter((code) => /^[1-9]\d\d\.[^.]+$/.test(code)).length).toBeGreaterThan(300)
    expect(codes.filter((code) => /^[1-9]\d\d\.[^.]+\.[^.]+$/.test(code)).length).toBeGreaterThan(100)
    expect(codes.filter((code) => code.startsWith("ЯЯ"))).toEqual([])
  })

  it("u1-A-34: every code, name, kind, flag and subkonto is the one the program's own list prints", () => {
    // The list as it was printed, put together again from what is supplied. Its rows that are not
    // carried over: «ЯЯ…» (the rule above) and two bank subaccounts the demo company opened for itself.
    const printed = CHART.map((account) => [
      account.code, account.name, account.kind, `${account.currency ? "V" : ""}${account.quantity ? "Q" : ""}${account.offBalance ? "O" : ""}`,
      // The print cuts one name short at fifty signs.
      ...account.subkonto.map(({ kind, turnover }) => `${turnover ? "(об) " : ""}${kind === "research" ? NAMES[kind].slice(0, -4) : NAMES[kind]}`),
    ].join("\t").replace(/\t+$/, "")).join("\n") + "\n"
    expect(CHART).toHaveLength(672)
    expect(createHash("sha256").update(printed).digest("hex")).toBe("cbbcc9a93ad7063df976b3ddebb9cd6f641ef8ecc6b767bac17d76dfe5ffdc69")
  })

  it("u1-A-33: the accounts the documents of the first version work with, by the table", () => {
    const settlement = ["counterparties", "contracts", "settlementDocuments"]
    const TABLE: [code: string, name: string, kind: string, subkonto: string[], quantity?: true][] = [
      ["205.01", "Anbarlarda olan mallar", "A", ["items", "batches"], true],
      ["211.01", "Alıcıların qısamüddətli debitor borcları (manatla)", "A", settlement],
      ["543.01", "Alınmış avanslar üzrə hesablaşmalar", "P", settlement],
      ["531.01", "Tədarükçülərin qısamüddətli kreditor borcları (manatla)", "P", settlement],
      ["243.01", "Verilmiş qısamüddətli avanslar (manatla)", "A", settlement],
      ["221.01", "Təşkilatın kassası", "A", ["~cashFlowItems"]],
      ["223.01", "Hesablaşma hesabları", "A", ["bankAccounts", "~cashFlowItems"]],
      ["224.04.1", "ƏDV-nin depozit hesabı", "A", ["bankAccounts", "~cashFlowItems"]],
      ["241.03", "Əldə edilmiş maddi-istehsal ehtiyatları üzrə ƏDV", "A", ["counterparties", "receivedInvoices"]],
      ["241.04", "Əldə edilmiş xidmətlər üzrə ƏDV", "A", ["counterparties", "receivedInvoices"]],
      ["217.АВ", "Avanslar və qabaqcadan edilmiş ödənişlər üzrə ƏDV", "AP", ["counterparties", "issuedInvoices"]],
      ["521.02", "Əlavə dəyər vergisi", "AP", ["budgetPaymentKinds"]],
      ["601.01.1", "Təşkilatın gəlirləri", "P", ["~itemGroups", "~vatRates", "~items"], true],
      ["701.01", "İşlərin (xidmətlərin) maya dəyəri üzrə xərclər", "A", ["~itemGroups"]],
      ["721.05", "İnzibati məqsədlərlə bağlı digər xərclər", "A", ["~costItems"]],
      ["000", "Köməkçi hesab", "AP", []],
      ["177.02.1", "İddialar üzrə hesablaşmalar (manatla)", "A", ["counterparties", "contracts"]],
      ["611.10", "Digər əməliyyat gəlirləri", "P", ["~otherIncomeExpenses", "~soldAssets"], true],
      ["731.09", "Əvəzsiz olaraq verilmiş aktivlər", "A", []],
      ["731.10", "Digər əməliyyat xərcləri", "A", ["~otherIncomeExpenses", "~soldAssets"]],
      ["521.10", "Sair vergi və yığımlar", "AP", ["budgetPaymentKinds", "budgetLevels"]],
      ["701.05.1", "Əlavə dəyər vergisi", "A", ["~itemGroups", "~vatRates"]],
      ["222.01", "Yolda olan köçürmələr", "A", ["~cashFlowItems"]],
      ["201.01", "Xammal", "A", ["items", "batches"], true],
      ["113.03", "Tikilməkdə (istehsalatda) olan torpaq, tikili və avadanlıqlar", "A", ["constructionObjects", "~costItems", "~constructionMethods"]],
    ]
    for (const [code, name, kind, subkonto, quantity] of TABLE) {
      const account = of(code)
      expect(account && [account.name, account.kind, account.subkonto.map((item) => `${item.turnover ? "~" : ""}${item.kind}`), account.quantity], code).toEqual([name, kind, subkonto, quantity ?? false])
    }
    expect(CHART.filter(({ code }) => code === "241-1" || code.startsWith("226"))).toEqual([])
  })

  it("every account stands under one of the chart, and every analytics key has its name in the three languages", () => {
    const codes = new Set(CHART.map((account) => account.code))
    for (const { code, parentCode } of CHART) {
      if (parentCode) expect(codes.has(parentCode), code).toBe(true)
      else expect(code, code).toMatch(/^([1-9]|0\d\d|[^\d.]+)$/)
    }
    const kinds = new Set(CHART.flatMap((account) => account.subkonto.map((item) => item.kind)))
    for (const language of LANGUAGES) {
      expect(Object.keys(JSON.parse(readFileSync(`messages/${language}.json`, "utf8")).erpChart.subkonto).sort()).toEqual([...kinds].sort())
    }
    expect([...CHART].sort(byCode).map((account) => account.code)[0]).toBe("000")
  })

  it("knows which part of the books keeps an account, VAT before the settlements it stands in", () => {
    expect(["205.01", "211.01", "531.01", "221.01", "224.04.1", "241.03", "217.АВ", "217.01", "538.ВА", "521.02", "701.05.1", "601.01.1", "721.05", "101", "301"].map(areaOf))
      .toEqual(["goods", "settlements", "settlements", "money", "money", "vat", "vat", "settlements", "vat", "vat", "vat", "income_expense", "income_expense", "", ""])
  })

  it("u1-A-35: offers the next free code under a supplied account, not under a section or an own one", () => {
    const list = CHART.map(({ code, parentCode }) => ({ code, parentCode }))
    expect(nextSuffix({ code: "205" }, list)).toBe("13")
    expect(nextSuffix({ code: "205.01" }, list)).toBe("1")
    expect(nextSuffix({ code: "205.01" }, [...list, { code: "205.01.1", parentCode: "205.01" }])).toBe("2")
    expect(nextSuffix({ code: "731.09" }, list)).toBe("1")
    expect([{ code: "2", supplied: true }, { code: "20", supplied: true }, { code: "205", supplied: true }, { code: "205.01", supplied: true }, { code: "205.01.1", supplied: false }].map(mayHaveSubaccounts))
      .toEqual([false, false, true, true, false])
  })
})
