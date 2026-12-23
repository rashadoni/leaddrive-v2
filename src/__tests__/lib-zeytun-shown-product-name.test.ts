import { describe, expect, it } from "vitest"

import { orderListText } from "@/lib/pharmacy-orders/order-text"
import { resolvePhoneOrderLines } from "@/lib/voice-agent/pharmacy/phone-orders"
import { ownNameAz, shownProductName } from "@/lib/voice-agent/pharmacy/shown-product-name"

// Vüsalə, 2026-12-22 (TS-1027): the ninth line of her order read «Ketiapin» — she had ordered Ketilept, and it was
// Ketilept. The names below are 1C's own, as they came that week.
const KETILEPT = { name: "Кетилепт 100 мг № 60 (Таблетки) (Egis) (Венгрия)",
  nameAz: "Ketiapin 100 mg N60   /*qutu/* \\*EGİS FARMASYUTİKALS PLC, Macarıstan ( Ketilept )\\*" }

describe("the product's name a person is shown", () => {
  it("is the product's own when the Azerbaijani one names the substance", () => {
    for (const item of [
      KETILEPT,
      { name: "Бетасерк 24 мг № 60 (Таблетки)", nameAz: "Betahistin dihidroxlorid 24 mq №60 /*qutu/* \\*EBBOTT\\*" },
      { name: "Но-шпа  40 мг № 24 (Таблетки)", nameAz: "Drotaverin hidroxlorid 40 mq №24/*qutu/*\\*XİNOİN\\*" },
      { name: "Нурофен  200 мг № 20 (Таблетки)", nameAz: "İbuprofen  200 mq № 20  /*qutu/* \\*Rekitt\\*" },
    ]) {
      expect(ownNameAz(item)).toBeNull()
      expect(shownProductName(item)).toBe(item.name)
    }
  })

  it("stays Azerbaijani when it is the same name, or one people wrote", () => {
    for (const item of [
      { name: "Кетилепт 200 мг № 60 (Таблетки) (Egis) (Венгрия)", nameAz: "KETILEPT 200 mq № 60 (Həb) (Egis) (Macarıstan)" },
      { name: "Эритромицин 100 мг № 20 (Таблетки) (Борщаговский ХФЗ)", nameAz: "Eritromisin 100 mq № 20 /*qutu/* \\*EiM BORŞAQOVSKiY\\*" },
      { name: "Подгузники Хаггис-3 4-9кг № 58", nameAz: "Uşaq bezi № 58 (Gigiyenik vasitə)" },
    ]) expect(shownProductName(item)).toBe(item.nameAz)
    expect(shownProductName({ name: "Вонаб 20 мг № 28 (Таблетки)", nameAz: null })).toBe("Вонаб 20 мг № 28 (Таблетки)")
  })

  it("reaches the order and the pharmacy's list", () => {
    const item = { externalId: "k", itemCode: "00000018102", ...KETILEPT, listPrice: { amount: "17.25", per: "qutu" } }
    const [line] = resolvePhoneOrderLines({ find: () => item } as never, [{ spoken: "Ketilept 100 mq № 60", quantity: 2, unit: "qutu", externalId: "k" }])
    expect(line.productName).toBe(KETILEPT.name)
    expect(line.sourceName).toBe(KETILEPT.name)
    const text = orderListText({ lines: [line], totalAmount: line.lineTotal } as never)
    expect(text).toContain("Кетилепт 100 мг № 60")
    expect(text).not.toContain("Ketiapin")
  })
})
