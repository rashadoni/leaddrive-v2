import { describe, expect, it } from "vitest"

import { ZeytunAvailableBalances } from "@/lib/voice-agent/pharmacy/zeytun-available-balances"
import { LINE_NOTES_MAX_CHARS, ZEYTUN_LINE_PROMPT } from "@/lib/voice-agent/pharmacy/zeytun-inbound-pilot"
import { NEW_GOODS_CARDS } from "@/lib/voice-agent/pharmacy/zeytun-new-goods"

import { context, payload, row } from "./fixtures/zeytun-balances"

// Synthetic items in the feed's shape: 1C numbers its cards in order, the highest is the newest.
let n = 0
function item(name: string, code: string, kind: string, quantity = 50) {
  const r = row()
  n += 1
  const id = `33333333-3333-4444-8555-${String(n).padStart(12, "0")}`
  r.Номенклатура = { ...r.Номенклатура, Наименование: name, НаименованиеАз: "", Guid: id, Номер: code, МассивШтрихкодов: [],
    ВидНоменклатуры: { ...r.Номенклатура.ВидНоменклатуры, Наименование: kind } }
  r.Количество = quantity
  return r
}
const card = (number: number) => `SN${String(number).padStart(9, "0")}`
const NEWEST = 27669
const rows = [
  item("Старый препарат 10 мг № 20 (Таблетки) (Тест) (Германия)", "00000004229", "Таблетки"),
  item("Прошлогодний 5 мг № 10 (Таблетки) (Тест) (Германия)", card(NEWEST - NEW_GOODS_CARDS), "Таблетки"),
  item("Котенсин Плюс 5 мг № 30 (Таблетки) (ZENTIVA) (Чехия)", card(27640), "Таблетки"),
  item("Шампунь кедр 500 мл (Шампунь) (<>) (Турция)", card(NEWEST), "Шампунь"),
  item("Гель для душа мандарин 500 мл (Гель) (<>) (Турция)", card(27668), "Гель"),
  item("Вода без газа 330 мл (Раствор) (Завод) (Азербайджан)", card(27653), "Раствор"),
  item("Оростоп Плюс 30 мл (Спрей) (Altug) (Турция)", card(27667), "Спрей"),
  item("Уже кончился 15 мл (Капли) (Тест) (Турция)", card(27666), "Капли", 0),
  item("Со странным кодом 15 мл (Капли) (Тест) (Турция)", "TMP-99999999", "Капли"),
]
const feed = new ZeytunAvailableBalances(payload(rows), context)
const names = (text: string, from = feed) => from.search("tenant-test", { text }).candidates.map((found) => found.name.split(" (")[0])

describe("new goods: on the phone line", () => {
  it("lists the products of the newest 1C cards, medicines before everyday goods, the newest first", () => {
    const newest = ["Оростоп Плюс 30 мл", "Котенсин Плюс 5 мг № 30", "Шампунь кедр 500 мл", "Гель для душа мандарин 500 мл", "Вода без газа 330 мл"]
    expect(names("new goods:")).toEqual(newest)
    // The model's own spellings of the request.
    expect(names(" New goods")).toEqual(newest)
    expect(names("new goods: hamısı")).toEqual(newest)
    expect(feed.search("tenant-test", { text: "new goods:" }).candidateCount).toBe(5)
  })

  it("finds nothing in a catalog without such cards, and leaves every other request alone", () => {
    const old = new ZeytunAvailableBalances(payload([rows[0], rows[8]]), context)
    expect(names("new goods:", old)).toEqual([])
    expect(names("Oroctop")[0]).toBe("Оростоп Плюс 30 мл")
  })

  it("the line's rules name the request, and the company's notes keep their room", () => {
    expect(ZEYTUN_LINE_PROMPT).toContain('search text "new goods:"')
    expect(LINE_NOTES_MAX_CHARS).toBeGreaterThanOrEqual(900)
  })
})
