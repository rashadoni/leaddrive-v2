import { describe, expect, it } from "vitest"

import { listRows, receiptLines } from "@/lib/pharmacy-orders/manager-notice"
import { listTemplateBody, PHARMACY_LIST_TEMPLATE_LINES } from "@/lib/pharmacy-orders/order-templates"
import { correctedOrderText, orderLineText, orderListText, orderReceiptText, withoutMaker } from "@/lib/pharmacy-orders/order-text"

const money = (value: string) => ({ toFixed: (places: number) => Number(value).toFixed(places) })
const found = (name: string, quantity = 1, price?: string) => ({ status: "resolved", productName: name, spokenText: name, quantity, unit: "qutu",
  unitPrice: price ? money(price) : null, lineTotal: price ? money(String(Number(price) * quantity)) : null })
const unknown = (words: string, quantity: number, unit = "qutu") => ({ status: "not_found", productName: null, spokenText: words, quantity, unit, unitPrice: null, lineTotal: null })

// The pharmacy's WhatsApp list in a template: one parameter, which Meta takes only
// on one line and inside a 1024-character body.
describe("receiptLines", () => {
  it("names found lines from the catalog, the others in the pharmacy’s words with nothing about a check", () => {
    expect(receiptLines([
      found("Ketonal 2 ml № 10  /*qutu/*  \\*LEK ,Sloveniya\\*", 5),
      { status: "not_found", productName: null, spokenText: "fluimusil\naltı yüz", quantity: 3, unit: "ədəd" },
    ])).toBe("1) Ketonal 2 ml № 10 (qutu) (LEK, Sloveniya) — 5 qutu (qiyməti menecer bildirəcək); 2) fluimusil altı yüz — 3 ədəd (qiyməti menecer bildirəcək)")
  })

  // Owner, 2026-12-13: «название продукта, количество, цена и итог».
  it("gives a priced line its price and its sum", () => {
    expect(receiptLines([found("Nurofen 200 mq № 20", 2, "4.5"), unknown("nimesil", 5)]))
      .toBe("1) Nurofen 200 mq № 20 — 2 qutu × 4.50 = 9.00 AZN; 2) nimesil — 5 qutu (qiyməti menecer bildirəcək)")
  })

  it("keeps whole lines and counts the rest when a long order does not fit", () => {
    const lines = Array.from({ length: 40 }, (_, index) => found(`Preparat nömrə ${index + 1} 500 mq № 20`, index + 1, "1"))
    const text = receiptLines(lines)
    expect(text.length).toBeLessThanOrEqual(700)
    expect(text).not.toMatch(/[\n\t]/u)
    const shown = text.split("; ").filter(part => part.includes("Preparat"))
    expect(text.endsWith(`; və daha ${40 - shown.length} mövqe`)).toBe(true)
    expect(shown.every((part, index) => part === `${index + 1}) Preparat nömrə ${index + 1} 500 mq № 20 — ${index + 1} qutu × 1.00 = ${index + 1}.00 AZN`)).toBe(true)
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
      "3. salbutamol — 1 qutu (qiyməti menecer bildirəcək)",
      "Cəmi: 70.50 AZN",
    ].join("\n"))
  })

  // «Aspirin 0,5 q» used to reach the pharmacy as «0, 5 q»: a comma inside a number is not a comma between words.
  it("leaves a decimal comma in a product's name alone", () => {
    expect(orderLineText(found("Ketonal 2,5 ml № 10  \\*LEK ,Sloveniya\\*", 1, "2"))).toBe("Ketonal 2,5 ml № 10 (LEK, Sloveniya) — 1 qutu × 2.00 = 2.00 AZN")
  })

  it("keeps a price 1C gives in fractions of a qəpik as it is", () => {
    expect(orderLineText(found("Aspirin 0,5 q № 10", 8, "0.125"))).toBe("Aspirin 0,5 q № 10 — 8 qutu × 0.1250 = 1.00 AZN")
  })

  // TS-1017: «No-şpa ampula 10 qutu (yoxlanılır) — 10 qutu».
  it("does not say the count twice when the caller's words end with it", () => {
    expect(orderLineText(unknown("Ferson 10 qutu", 10))).toBe("Ferson — 10 qutu (qiyməti menecer bildirəcək)")
    expect(orderLineText(unknown("Ferson 10 qutu", 2))).toBe("Ferson 10 qutu — 2 qutu (qiyməti menecer bildirəcək)")
    expect(orderLineText(unknown("10 qutu", 10))).toBe("10 qutu — 10 qutu (qiyməti menecer bildirəcək)")
  })

  // Meta refuses a template that starts or ends with a value, skips a number, or has more values than words around them.
  it("writes a list template for every length Meta can take", () => {
    for (let lines = 1; lines <= PHARMACY_LIST_TEMPLATE_LINES; lines++) {
      const body = listTemplateBody(lines)
      expect([...body.matchAll(/\{\{(\d+)\}\}/gu)].map((match) => Number(match[1]))).toEqual(Array.from({ length: lines + 2 }, (_, index) => index + 1))
      expect(body).not.toMatch(/^\{\{|\}\}$|\n\n\n/u)
      expect(body.replace(/\{\{\d+\}\}/gu, "").match(/\p{L}+/gu)!.length).toBeGreaterThan(2 * (lines + 2))
    }
    expect(listTemplateBody(2).split("\n").slice(2, 4)).toEqual(["1. {{2}}", "2. {{3}}"])
  })

  // Pharmacy 443, TS-1022 (2026-12-16): ten 1C names with maker and country passed WhatsApp's 1024 characters, and
  // the list went on one line, cut after seven («və daha 3 mövqe»), though every list template was approved.
  it("fits ten lines of 1C names into one list message, dropping maker and country first", () => {
    const order = [
      found("Магнерот 500 мг № 50 (Таблетки) (Worwag Pharma GmbH) (Германия)", 2, "18.25"),
      found("Дефлю сильвер 30 мл (Спрей для горла) (Delta Medical) (Украина)", 3, "15.45"),
      found("Солвион 120 мл (Сироп) (Pharco Pharmaceuticals) (Египет)", 1, "7.02"),
      found("Делин Д3 30 мл (Капли) (Bion Life MMC) (Азербайджан)", 1, "22.3963"),
      found("Зерга 2,5мг/5мл 150 мл (Сироп) (Deva Holding A.S.) (Турция)", 1, "5.47"),
      found("Небилет  5 мг № 28 (Таблетки) (Berlin-Chemie) (Германия)", 5, "11.33"),
      found("Мидопс 50 мл (Капли) (FitoLab MMC) (Азербайджан)", 2, "26.6786"),
      found("Гепатромбин Г № 10 (Свечи) (Hemopharma) (Сербия)", 2, "5.33"),
      found("Прозерин 0,05% 1 мл № 10 (Ампулы) (Дарница) (Украина)", 5, "1.67"),
      found("Отривин 0,05% 10 мл (Капли) (Novartis-Farma) (Швейцария)", 6, "4.10"),
    ]
    const label = "TS-1022", total = "271.36"
    const room = 1024 - listTemplateBody(order.length).length - label.length - total.length
    const rows = listRows(order, room)!
    expect(rows).toHaveLength(10)
    expect(rows.join("").length).toBeLessThanOrEqual(room)
    expect(rows[0]).toBe("Магнерот 500 мг № 50 (Таблетки) — 2 qutu × 18.25 = 36.50 AZN")
    expect(rows[9]).toBe("Отривин 0,05% 10 мл (Капли) — 6 qutu × 4.10 = 24.60 AZN")
    // A short order keeps the whole name.
    expect(listRows(order.slice(0, 2), room)![0]).toContain("(Worwag Pharma GmbH) (Германия)")
    // Twelve long lines: the names are cut evenly, the counts and sums stay whole.
    const long = Array.from({ length: 12 }, (_, n) => found(`Очень длинное название препарата номер ${n} 500 мг № 50 (Таблетки) (Worwag Pharma GmbH) (Германия)`, 2, "18.25"))
    const cut = listRows(long, 1024 - listTemplateBody(12).length - label.length - total.length)!
    expect(cut.every(row => row.includes("… — 2 qutu × 18.25 = 36.50 AZN"))).toBe(true)
  })

  it("takes away a 1C name's maker and country, never its form", () => {
    expect(withoutMaker("Магнерот 500 мг № 50 (Таблетки) (Worwag Pharma GmbH) (Германия)")).toBe("Магнерот 500 мг № 50 (Таблетки)")
    expect(withoutMaker("Nebilet 5 mq № 28 (nebivolol) (Həb) (Berlin-Chemie) (Almaniya)")).toBe("Nebilet 5 mq № 28 (nebivolol) (Həb)")
    expect(withoutMaker("Ketonal 2 ml № 10 (qutu)")).toBe("Ketonal 2 ml № 10 (qutu)")
  })

  it("asks for corrections in the same chat after the call", () => {
    const text = orderReceiptText("TS-1012", order)
    expect(text.split("\n")[0]).toBe("Sifarişiniz TS-1012 qeydə alındı:")
    expect(text).toContain("Cəmi: 70.50 AZN\n\nDüzəliş lazımdırsa, bura yazın və ya səsli mesaj göndərin.")
  })

  it("answers a correction with the agent's sentence and the whole list under it, in the pharmacy's language", () => {
    expect(correctedOrderText("  Нурофен заменили на Нимесил. ", "TS-1012", { lines: [order.lines[1]], totalAmount: money("61.5") }, "ru")).toBe([
      "Нурофен заменили на Нимесил.", "", "Заказ TS-1012 сейчас:", "1. Nimesil 100 mq № 30 — 5 qutu × 12.30 = 61.50 AZN", "Итого: 61.50 AZN"].join("\n"))
    expect(orderLineText(unknown("сальбутамол", 1, "шт"), "ru")).toBe("сальбутамол — 1 шт (цену сообщит менеджер)")
  })
})
