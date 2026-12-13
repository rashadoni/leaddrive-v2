import { describe, expect, it } from "vitest"

import { receiptLines } from "@/lib/pharmacy-orders/manager-notice"
import { correctedOrderText, orderLineText, orderListText, orderReceiptText } from "@/lib/pharmacy-orders/order-text"

const money = (value: string) => ({ toFixed: (places: number) => Number(value).toFixed(places) })
const found = (name: string, quantity = 1, price?: string) => ({ status: "resolved", productName: name, spokenText: name, quantity, unit: "qutu",
  unitPrice: price ? money(price) : null, lineTotal: price ? money(String(Number(price) * quantity)) : null })
const unknown = (words: string, quantity: number, unit = "qutu") => ({ status: "not_found", productName: null, spokenText: words, quantity, unit, unitPrice: null, lineTotal: null })

// The pharmacy's WhatsApp list in a template: one parameter, which Meta takes only
// on one line and inside a 1024-character body.
describe("receiptLines", () => {
  it("names found lines from the catalog and marks the ones a manager still has to find", () => {
    expect(receiptLines([
      found("Ketonal 2 ml № 10  /*qutu/*  \\*LEK ,Sloveniya\\*", 5),
      { status: "not_found", productName: null, spokenText: "fluimusil\naltı yüz", quantity: 3, unit: "ədəd" },
    ])).toBe("Ketonal 2 ml № 10 (qutu) (LEK, Sloveniya) — 5 qutu; fluimusil altı yüz (yoxlanılır) — 3 ədəd")
  })

  // Owner, 2026-12-13: «название продукта, количество, цена и итог».
  it("gives a priced line its price and its sum", () => {
    expect(receiptLines([found("Nurofen 200 mq № 20", 2, "4.5"), unknown("nimesil", 5)]))
      .toBe("Nurofen 200 mq № 20 — 2 qutu × 4.50 = 9.00 AZN; nimesil (yoxlanılır) — 5 qutu")
  })

  it("keeps whole lines and counts the rest when a long order does not fit", () => {
    const lines = Array.from({ length: 40 }, (_, index) => found(`Preparat nömrə ${index + 1} 500 mq № 20`, index + 1))
    const text = receiptLines(lines)
    expect(text.length).toBeLessThanOrEqual(700)
    expect(text).not.toMatch(/[\n\t]/u)
    const shown = text.split("; ").filter(part => part.startsWith("Preparat"))
    expect(text.endsWith(`; və daha ${40 - shown.length} mövqe`)).toBe(true)
    expect(shown.every((part, index) => part === `Preparat nömrə ${index + 1} 500 mq № 20 — ${index + 1} qutu`)).toBe(true)
  })

  it("never sends an empty parameter", () => {
    expect(receiptLines([])).toBe("—")
  })
})

// The same order as plain text in the pharmacy's chat: after the call, and after each of its corrections.
describe("the order as the pharmacy reads it in the chat", () => {
  const order = { lines: [found("Nurofen 200 mq № 20", 2, "4.5"), found("Nimesil 100 mq № 30", 5, "12.3"), unknown("salbutamol", 1)], totalAmount: money("70.5") }

  it("numbers the lines, a row each, with the price of one, the line's sum and the total", () => {
    expect(orderListText(order)).toBe([
      "1. Nurofen 200 mq № 20 — 2 qutu × 4.50 = 9.00 AZN",
      "2. Nimesil 100 mq № 30 — 5 qutu × 12.30 = 61.50 AZN",
      "3. salbutamol (yoxlanılır) — 1 qutu",
      "Cəmi: 70.50 AZN",
    ].join("\n"))
  })

  // «Aspirin 0,5 q» used to reach the pharmacy as «0, 5 q»: a comma inside a number is not a comma between words.
  it("leaves a decimal comma in a product's name alone", () => {
    expect(orderLineText(found("Ketonal 2,5 ml № 10  \\*LEK ,Sloveniya\\*", 1))).toBe("Ketonal 2,5 ml № 10 (LEK, Sloveniya) — 1 qutu")
  })

  it("keeps a price 1C gives in fractions of a qəpik as it is", () => {
    expect(orderLineText(found("Aspirin 0,5 q № 10", 8, "0.125"))).toBe("Aspirin 0,5 q № 10 — 8 qutu × 0.1250 = 1.00 AZN")
  })

  it("asks for corrections in the same chat after the call", () => {
    const text = orderReceiptText("TS-1012", order)
    expect(text.split("\n")[0]).toBe("Sifarişiniz TS-1012 qeydə alındı:")
    expect(text).toContain("Cəmi: 70.50 AZN\n\nDüzəliş lazımdırsa, bura yazın və ya səsli mesaj göndərin.")
  })

  it("answers a correction with the agent's sentence and the whole list under it, in the pharmacy's language", () => {
    expect(correctedOrderText("  Нурофен заменили на Нимесил. ", "TS-1012", { lines: [order.lines[1]], totalAmount: money("61.5") }, "ru")).toBe([
      "Нурофен заменили на Нимесил.", "", "Заказ TS-1012 сейчас:", "1. Nimesil 100 mq № 30 — 5 qutu × 12.30 = 61.50 AZN", "Итого: 61.50 AZN"].join("\n"))
    expect(orderLineText(unknown("сальбутамол", 1, "шт"), "ru")).toBe("сальбутамол (уточняется) — 1 шт")
  })
})
