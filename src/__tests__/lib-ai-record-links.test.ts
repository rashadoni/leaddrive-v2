/** Links in Da Vinci's answer: only to records a tool returned, never to an address the model wrote by itself. */
import { describe, expect, it } from "vitest"
import { RecordLinks, recordName, withoutOpenLink } from "@/lib/ai/record-links"
import { markdownToHtml } from "@/lib/simple-markdown"
import { sanitizeRichHtml } from "@/lib/sanitize"

describe("links in Da Vinci's answer", () => {
  it("turns a record's mark into its page, and leaves the name alone when the mark is nobody's", () => {
    const links = new RecordLinks()
    expect(links.mark("/deals/d1")).toBe("r1")
    expect(links.mark("/leads/l1")).toBe("r2")
    expect(links.mark("/deals/d1")).toBe("r1")
    expect(links.resolve("[Nur](r1), [Aysel](r2), [Yox](r9)")).toBe("[Nur](/deals/d1), [Aysel](/leads/l1), Yox")
  })

  it("accepts an address only when a tool returned it or the conversation already had it", () => {
    const links = new RecordLinks("Əvvəl: [Köhnə](/deals/old)")
    links.mark("/deals/d1")
    expect(links.resolve("[A](/deals/d1) [B](/deals/old) [C](/deals/guess) [D](https://evil.test/x) [E](//evil.test) [F](javascript:alert)")).toBe("[A](/deals/d1) [B](/deals/old) C D E F")
  })

  it("links a name the model saw masked, and drops a mark left without a link", () => {
    const links = new RecordLinks()
    links.mark("/companies/c1")
    const reveal = (text: string) => text.replaceAll("[COMPANY_1]", "Nur Klinikası")
    expect(links.resolve("[COMPANY_1](r1) və [[COMPANY_1]](r1)", reveal)).toBe("[Nur Klinikası](/companies/c1) və [Nur Klinikası](/companies/c1)")
    // Seen from the live model: one bracket spared, the mask in the middle, a neighbour mask that is not part of it.
    expect(links.resolve("**[COMPANY_1] / CRM](r1)** — 5; [Satış: [COMPANY_1], filial](r1); [COMPANY_1] üçün [COMPANY_1] sayt](r1)", reveal))
      .toBe("**[Nur Klinikası / CRM](/companies/c1)** — 5; [Satış: Nur Klinikası, filial](/companies/c1); Nur Klinikası üçün [Nur Klinikası sayt](/companies/c1)")
    expect(links.resolve("**[COMPANY_1] — sayt** ([r1](r1)), **Nur** (r1), bax [r1](r1), sonra (r1).", reveal))
      .toBe("**[Nur Klinikası — sayt](/companies/c1)**, **[Nur](/companies/c1)**, bax [↗](/companies/c1), sonra.")
    expect(links.resolve("**[COMPANY_1](r1)** (r1)", reveal)).toBe("**[Nur Klinikası](/companies/c1)**")
    // A customer called like a link is a name, not a link.
    expect(links.resolve("[COMPANY_2] və [COMPANY_2](r1)", (text) => text.replaceAll("[COMPANY_2]", "[Bas](/api/logout)"))).toBe("Bas və [Bas (/api/logout)](/companies/c1)")
    expect(links.resolve("Bax (r3) — [a [b] c](r1)")).toBe("Bax (r3) — [a [b] c]")
  })

  it("reads a mark written as a word as the record it stands for", () => {
    // 2026-12-21, the demo organization: «r4 və r5 eyni adla görünür» — the marks are the CRM's, not the person's words.
    const links = new RecordLinks()
    links.mark("/deals/d1", "Restoran mebeli")
    links.mark("/deals/d2", "Uşaq otağı dəsti")
    links.mark("/deals/d3")
    expect(links.resolve("r1 və r2 eyni adla görünür; r3 də; r9 yoxdur; Ford r1x və kr2 deyil."))
      .toBe("[Restoran mebeli](/deals/d1) və [Uşaq otağı dəsti](/deals/d2) eyni adla görünür; [↗](/deals/d3) də; r9 yoxdur; Ford r1x və kr2 deyil.")
    expect(links.resolve("[Restoran mebeli](r1)")).toBe("[Restoran mebeli](/deals/d1)")
    // …and in brackets of its own: «(r1 и r2)», the Russian answer of the same day.
    expect(links.resolve("Проверьте две сделки (r1 и r2).")).toBe("Проверьте две сделки ([Restoran mebeli](/deals/d1) и [Uşaq otağı dəsti](/deals/d2)).")
    expect(recordName({ subject: "Printer", status: "open" })).toBe("Printer")
    expect(recordName({ invoiceNumber: "INV-7" })).toBe("INV-7")
  })

  it("shows only the name while a link is still being written", () => {
    for (const part of ["Ən böyük [Nur", "Ən böyük [Nur]", "Ən böyük [Nur](", "Ən böyük [Nur](r1", "Ən böyük [Nur](r1)"]) expect(withoutOpenLink(part)).toBe("Ən böyük Nur")
  })

  it("draws a link only to a page of the CRM", () => {
    const html = (text: string) => sanitizeRichHtml(markdownToHtml(text))
    expect(html("- **[Nur](/deals/d1)** — 5")).toContain('<a href="/deals/d1">Nur</a>')
    expect(html("| A |\n|---|\n| [Nur](/deals/d1) |")).toContain('<td><a href="/deals/d1">Nur</a></td>')
    for (const address of ["https://evil.test", "//evil.test", "javascript:alert(1)", '/x" onclick="a']) expect(html(`[Nur](${address})`)).not.toContain("<a")
  })
})
