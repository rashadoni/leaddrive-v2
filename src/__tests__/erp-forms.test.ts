/**
 * The lines of the balance sheet and the profit report without a database (ERP card 047o; rules D-16.1, D-16.2, D-16.6, D-16.7): the answers of an accountant of 29.12, each account written here
 * by hand. Both sides stay equal when an account stands in a wrong line, so the lines themselves are asked.
 */
import { describe, expect, it } from "vitest"
import { balanceOf, bothSides, natureOf, natureRows, profitByNatureRows, profitOf, profitRows, unevenBy } from "@/lib/erp/forms"
import type { AccountKind } from "@/lib/erp/chart"

const one = (code: string, sum: number, kind: AccountKind | null = null) => ({ code, name: code, kind, sum: sum.toFixed(2) })
const lineOf = (code: string, sum: number, kind: AccountKind | null = null) => Object.entries(balanceOf([one(code, sum, kind)]).lines).filter(([, value]) => Number(value) !== 0).map(([line, value]) => `${line} ${Number(value)}`)
const has = (sums: Readonly<Record<string, string>>) => Object.fromEntries(Object.entries(sums).filter(([, sum]) => Number(sum) !== 0).map(([key, sum]) => [key, Number(sum)]))
const pair = (debit: string, credit: string, amount: number) => ({ debit, credit, amount: amount.toFixed(2) })

describe("the lines of the official reports", () => {
  it("u4-D-16.1: each account stands where the accountant puts it, and a debt that has turned over stands on the other side", () => {
    const expected: [string, number, AccountKind | null, string[]][] = [
      ["205.01", 5, null, ["20 5"]], ["211.01", 5, null, ["21 5"]], ["211.01", -5, null, ["54 5"]], ["217.03.1", 5, null, ["21 5"]], ["217.АВ", -5, "AP", ["54 5"]], ["221.01", 5, null, ["22 5"]], ["223.01", 5, null, ["22 5"]], ["224.04.1", 5, null, ["22 5"]],
      ["241.03", 5, null, ["24 5"]], ["243.01", 5, null, ["24 5"]], ["244.01", 5, "AP", ["24 5"]], ["244.01", -5, "AP", ["54 5"]], ["245", 5, null, ["24 5"]], ["301.09", -5, "P", ["30 5"]], ["302", 5, null, ["30 -5"]], ["341", -5, "P", ["34 5"]], ["342", 5, "A", ["34 -5"]], ["343", -5, "AP", ["34 5"]], ["344", 5, null, ["34 -5"]],
      ["521.02", -5, "AP", ["52 5"]], ["521.04.1", 5, "AP", ["24 5"]], ["522.02", -5, "AP", ["52 5"]], ["531.01", -5, "P", ["53 5"]], ["531.01", 5, "P", ["24 5"]], ["533.01", -5, "AP", ["53 5"]], ["538.41", -5, "AP", ["53 5"]], ["543.01", -5, "P", ["54 5"]], ["545", -5, "P", ["54 5"]],
      ["401.01", -5, "P", ["40 5"]], ["501.01", -5, "P", ["50 5"]], ["111.03", 5, "A", ["11 5"]], ["112.01.3", -5, "P", ["11 -5"]],
    ]
    for (const [code, sum, kind, line] of expected) expect([code, sum, lineOf(code, sum, kind)]).toEqual([code, sum, line])
  })

  it("u4-D-16.1 u4-D-16.6: an account in a wrong line leaves the sides equal and the line wrong; one without a line is named, and nothing else moves", () => {
    const right = balanceOf([one("243.01", 100), one("223.01", 900), one("301.09", -1000)]), wrong = balanceOf([one("213.01", 100), one("223.01", 900), one("301.09", -1000)])
    expect([unevenBy(right.lines), unevenBy(wrong.lines)]).toEqual(["0.00", "0.00"])
    expect([has(right.lines), has(wrong.lines)]).toEqual([{ "22": 900, "24": 100, "30": 1000 }, { "21": 100, "22": 900, "30": 1000 }])
    const lost = balanceOf([one("280", 40), one("223.01", 960), one("301.09", -1000)])
    expect([lost.stray, has(lost.lines), unevenBy(lost.lines)]).toEqual([[{ code: "280", name: "280", sum: "40.00" }], { "22": 960, "30": 1000 }, "-40.00"])
  })

  it("u4-D-16.1: what is owed and what is owing are kept apart by the party and the contract; a line that names nobody closes the other side first", () => {
    const piece = (party: string, contract: string, sum: number) => ({ code: "211.01", party, contract, sum: sum.toFixed(2) })
    const sides = (...pieces: ReturnType<typeof piece>[]) => { const { owed, owing } = bothSides(pieces).get("211.01")!; return [Number(owed), Number(owing)] }
    expect(sides(piece("a", "1", 5000), piece("b", "2", -2000))).toEqual([5000, -2000])
    expect(sides(piece("a", "1", 5000), piece("a", "2", -2000))).toEqual([5000, -2000])
    expect(sides(piece("a", "1", 5000), piece("a", "1", -2000))).toEqual([3000, 0])
    expect(sides(piece("a", "1", 5000), piece("a", "", -2000), piece("", "", -500))).toEqual([2500, 0])
    expect(sides(piece("a", "1", 100), piece("b", "", -30), piece("", "", -300))).toEqual([0, -230])
    expect(sides(piece("", "", -300))).toEqual([0, -300])
  })

  it("u4-D-16.7: in a workshop nothing is counted twice, and the two forms have one profit", () => {
    // Materials 600, wages 300 and the wear 100 went into the work; 800 of it was finished, 500 sold; 50 of the goods were written off, 20 found.
    const pairs = [pair("202.01", "201.01", 600), pair("202.03.1", "533.01", 260), pair("202.03.1", "522.02", 40), pair("202.03.1", "112.01.3", 100), pair("204.01", "202.01", 800), pair("701.01", "204.01", 500), pair("211.01", "601.01.1", 900),
      pair("731.09", "204.01", 50), pair("204.01", "611.10", 20), pair("721.05", "531.01", 70), pair("731.10", "223.01", 5), pair("533.01", "522.02", 30), pair("533.01", "521.01", 10)]
    const profit = profitOf(pairs).lines, nature = natureOf(pairs)
    expect(has(nature)).toEqual({ growth: 500, materials: 600, staff: 300, wear: 100, other: 70 })
    const rows = (all: ReturnType<typeof profitRows>) => Object.fromEntries(all.map((row) => [row.key, Number(row.now)]))
    const [byFunction, byNature] = [rows(profitRows({ now: profit, before: null })), rows(profitByNatureRows({ now: profit, before: null }, { now: nature, before: null }))]
    expect([byFunction.net, byNature.net, byNature.operating, byNature["73"], byNature.growth]).toEqual([295, 295, 295, -55, 500])
    expect(rows(natureRows({ now: nature, before: null })).expenses).toBe(570)
    // Nobody has told the kinds of a part of the year: the second form is unknown, not nothing.
    expect(profitByNatureRows({ now: profit, before: null }, { now: null, before: null }).every((row) => row.now === null)).toBe(true)
  })
})
