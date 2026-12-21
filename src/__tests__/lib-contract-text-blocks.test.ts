/**
 * A contract's text read as a document (audit 2026-12-03): the name, the clause headings and the paragraphs —
 * src/lib/clm/contract-text-blocks.ts. The same reading lays out «Просмотр документа» and seeds the editor with
 * headings, so its outline is not empty; the seed must still give back the signed text byte for byte.
 */
import { describe, expect, it } from "vitest"
import { contractTextBlocks } from "@/lib/clm/contract-text-blocks"
import { seedBodyHtmlFromText } from "@/lib/clm/seed-body-html"
import { serializeContractBody } from "@/lib/clm/serialize-body"

const STARTER = [
  "XİDMƏT GÖSTƏRİLMƏSİ MÜQAVİLƏSİ",
  "№ XS/2026-0042",
  "Bakı şəhəri, 03.10.2026",
  "«Nümunə» MMC (bundan sonra — «Sifarişçi») bir tərəfdən və ...",
  "1. Müqavilənin predmeti",
  "1.1. İcraçı xidmətləri göstərir.",
  "1.2. Sifarişçi qəbul edir.",
  "2. Ödəniş",
  "2.1. Məbləğ 18 600,00 AZN təşkil edir.",
  "3. Tərəflərin rekvizitləri",
].join("\n")

describe("contractTextBlocks", () => {
  it("the name, the headings with their own sub-clauses, the rest paragraphs", () => {
    expect(contractTextBlocks(STARTER).map((b) => `${b.kind}: ${b.text}`)).toEqual([
      "title: XİDMƏT GÖSTƏRİLMƏSİ MÜQAVİLƏSİ",
      "paragraph: № XS/2026-0042",
      "paragraph: Bakı şəhəri, 03.10.2026",
      "paragraph: «Nümunə» MMC (bundan sonra — «Sifarişçi») bir tərəfdən və ...",
      "heading: 1. Müqavilənin predmeti",
      "paragraph: 1.1. İcraçı xidmətləri göstərir.",
      "paragraph: 1.2. Sifarişçi qəbul edir.",
      "heading: 2. Ödəniş",
      "paragraph: 2.1. Məbləğ 18 600,00 AZN təşkil edir.",
      // no «3.1» after it: a line that only looks like a heading stays a paragraph
      "paragraph: 3. Tərəflərin rekvizitləri",
    ])
  })

  it("a numbered list or a sentence starting with a number is not a heading", () => {
    const blocks = contractTextBlocks("Şərtlər:\n1. Birinci bənd\n2. İkinci bənd\n10 gün ərzində ödənilir.")
    expect(blocks.every((b) => b.kind === "paragraph")).toBe(true)
  })

  it("a first line in lower case, or a long one, is not the name", () => {
    expect(contractTextBlocks("Müqavilə\n1.1. x")[0].kind).toBe("paragraph")
    expect(contractTextBlocks(`${"A".repeat(81)}\nx`)[0].kind).toBe("paragraph")
  })

  it("empty lines are dropped and CRLF read as LF; nothing for no text", () => {
    expect(contractTextBlocks("A B\r\n\r\n  x  ").map((b) => b.text)).toEqual(["A B", "x"])
    expect(contractTextBlocks(null)).toEqual([])
    expect(contractTextBlocks("")).toEqual([])
  })
})

describe("the editor's seed with headings", () => {
  it("gives the editor a title and clause headings, and the same text back", () => {
    const html = seedBodyHtmlFromText(STARTER)
    expect(html).toContain("<h1>XİDMƏT GÖSTƏRİLMƏSİ MÜQAVİLƏSİ</h1>")
    expect(html).toContain("<h2>1. Müqavilənin predmeti</h2>")
    expect(html).toContain("<h2>2. Ödəniş</h2>")
    expect(html).not.toContain("<h2>3.")
    expect(serializeContractBody(html)).toBe(STARTER)
  })

  it("text without a name or headings seeds as before", () => {
    expect(seedBodyHtmlFromText("First.\nSecond.")).toBe("<p>First.</p><p>Second.</p>")
  })
})
