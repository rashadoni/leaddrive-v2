import { chmod, mkdtemp, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { PrismaClient } from "@prisma/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  AGREED_HOURS, bakuNight, HISTORY_DAYS, nextNightStart, REQUEST_GAP_MS, salesReadOpen,
  decodeSalesSoap, parseValueTable, productsOfSale, rankSalesProducts, refreshZeytunSalesHistory, salesFromSettlements,
  saleLines, seriesExpiry,
  popularSalesProducts, salesHistorySource, SalesHistoryStore, ZEYTUN_SALES_CONNECTION_FILE, type SalesFetch,
} from "@/lib/voice-agent/pharmacy/zeytun-sales-history"

// Owner 2026-11-11 («Да, подключай»): what 1C sold a pharmacy, for the line's ear.
// Shapes are 1C's own answers to Get_Sales on 2026-11-11, every value synthetic.

const ORG = "tenant-test"
const PHARMACY = "3ed36d74-0000-11e9-80cb-0894ef5e9ba2"
const A = "05bf4b43-5c22-11e9-80c5-0894ef5e9ba2", B = "15bf4b43-5c22-11e9-80c5-0894ef5e9ba2", C = "25bf4b43-5c22-11e9-80c5-0894ef5e9ba2"
const D = "35bf4b43-5c22-11e9-80c5-0894ef5e9ba2"
// Saturday 23:00 in Baku: the job reads 1C only on the Saturday night.
const NOW = Date.parse("2026-11-14T19:00:00Z")

const column = (name: string) => `<column><Name>${name}</Name><ValueType><Type>xs:string</Type><StringQualifiers><Length>0</Length></StringQualifiers></ValueType><Title>${name}</Title><Width>10</Width></column>`
const table = (columns: string[], rows: string[], nested = false) =>
  `<${nested ? 'Value xsi:type="ValueTable"' : 'ValueTable xmlns="http://v8.1c.ru/8.1/data/core" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"'}>${
    columns.map(column).join("")}${rows.map(row => `<row>${row}</row>`).join("")}</${nested ? "Value" : "ValueTable"}>`
const value = (text: string, type = "xs:string") => `<Value xsi:type="${type}">${text}</Value>`
const settlements = (sales: Array<[string, string]>) => table(
  ["Регистратор", "СуммаВзаиморасчетовПриход", "Период", "ДоговорКонтрагента"],
  [
    ...sales.map(([number, period]) => value(`Реализация товаров и услуг ${number} от 1/1/2026 12:00:00 AM`) + value("10.5", "xs:decimal") + value(period, "xs:dateTime") + value("Основной")),
    value("Платежное поручение входящее 000123 от 1/2/2026 9:00:00 AM") + value("10.5", "xs:decimal") + value("2026-11-01T09:00:00", "xs:dateTime") + value("Основной"),
  ])
const sale = (number: string, goods: Array<[string, string]>) => table(
  ["ГУИДДОКУМЕНТА", "Комментарий", "НомерДокумента", "ТаблицаТоваров", "Тип"],
  [value("4a00314c-dd95-11f1-9aa2-000c293cab90") + value(" ") + value(number) +
    table(["ГуидНоменклатуры", "Количество", "Цена", "УсловиеАвтоматическойСкидки", "ЗначениеУсловияАвтоматическойСкидки", "ХарактеристикаНоменклатуры"],
      goods.map(([id, quantity]) => value(id) + value(quantity, "xs:decimal") + value("7.52", "xs:decimal")
        + '<Value xmlns:d5p1="http://v8.1c.ru/8.1/data/enterprise/current-config" xsi:type="d5p1:EnumRef.УсловияСкидкиНаценки"/>'
        + '<Value xsi:nil="true"/>' + value("2029-10-01T00:00:00", "xs:dateTime")), true)
    + value("Реализация")])
/** A sale whose lines carry what the test says in «ХарактеристикаНоменклатуры»: a date, another value, or nothing (null). */
const saleOfSeries = (number: string, goods: Array<[string, string, string | null]>) => table(
  ["ГУИДДОКУМЕНТА", "Комментарий", "НомерДокумента", "ТаблицаТоваров", "Тип"],
  [value("4a00314c-dd95-11f1-9aa2-000c293cab90") + value(" ") + value(number) +
    table(["ГуидНоменклатуры", "Количество", "Цена", "ХарактеристикаНоменклатуры"],
      goods.map(([id, quantity, series]) => value(id) + value(quantity, "xs:decimal") + value("7.52", "xs:decimal")
        + (series === null ? '<Value xsi:nil="true"/>' : value(series, /^\d{4}-\d\d-\d\dT/.test(series) ? "xs:dateTime" : "xs:string"))), true)
    + value("Реализация")])
const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
const soap = (inner: string) => Buffer.from('<?xml version="1.0" encoding="UTF-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>'
  + '<m:SalesResponse xmlns:m="GetSales"><m:return xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
  + escape(inner) + "</m:return></m:SalesResponse></soap:Body></soap:Envelope>")

describe("Get_Sales answers", () => {
  it("lists only sales among the settlement documents, newest first, with their day", () => {
    const list = salesFromSettlements(parseValueTable(decodeSalesSoap(soap(settlements([["ZN000000001", "2026-10-01T10:00:00"], ["ZN000000002", "2026-11-10T12:45:37"]])))))
    expect(list).toEqual([{ number: "ZN000000002", date: "2026-11-10" }, { number: "ZN000000001", date: "2026-10-01" }])
  })

  it("reads a sale's products from its nested goods table, skipping zero quantities", () => {
    const parsed = parseValueTable(decodeSalesSoap(soap(sale("ZN000000002", [[A, "2"], [B, "0"], [C.toUpperCase(), "1"]]))))
    expect(productsOfSale(parsed, "ZN000000002")).toEqual([A, C])
    expect(productsOfSale(parsed, "ZN000000003")).toBeNull()
  })

  // Owner 2026-11-30: «проверь, 1С API должен выдавать срок годности… клиент хочет, чтоб ИИ говорил срок»; «Да,
  // сохраняй». The stock export has no date; a sale's lines carry one in «ХарактеристикаНоменклатуры».
  it("reads the expiry date of the series a sale shipped, in whatever way 1C wrote the date", () => {
    for (const [written, date] of [["2029-10-01T00:00:00", "2029-10-01"], ["2029-10-01", "2029-10-01"], ["01.10.2029", "2029-10-01"],
      ["01.10.2029 0:00:00", "2029-10-01"], ["10.2029", "2029-10-31"], ["02/2028", "2028-02-29"], [" 2027-03-31T00:00:00 ", "2027-03-31"]]) {
      expect(seriesExpiry(written), written).toBe(date)
    }
    // Nothing: no cell, an empty one, 1C's empty date.
    for (const none of [null, undefined, "", "  ", "0001-01-01T00:00:00"]) expect(seriesExpiry(none), String(none)).toBe("empty")
    // Something that is not a date is said to be so, never read as one.
    for (const odd of ["Серия 4417", "4a00314c-dd95-11f1-9aa2-000c293cab90", "2029-13-01", "32.10.2029", "13.2029", "1999-12-31", "2101-01-01",
      "2029-02-30", "20291001"]) expect(seriesExpiry(odd), odd).toBe("other")
    expect(seriesExpiry({ columns: [], rows: [] })).toBe("other")
  })

  it("keeps per product the earliest expiry among a sale's lines and counts what the lines held", () => {
    const parsed = parseValueTable(decodeSalesSoap(soap(saleOfSeries("ZN000000002", [
      [A, "2", "2029-10-01T00:00:00"], [A, "1", "2028-05-01T00:00:00"], [B, "3", null], [C, "1", "Серия 4417"],
      // A line of nothing sold is not a line of the sale: neither a product nor a date.
      [D, "0", "2027-01-01T00:00:00"]]))))
    const lines = saleLines(parsed, "ZN000000002")!
    expect(lines.products).toEqual([A, B, C])
    expect([...lines.shipped]).toEqual([[A, "2028-05-01"]])
    expect(lines.seen).toEqual({ dated: 2, empty: 1, other: 1 })
    expect(saleLines(parsed, "ZN000000003")).toBeNull()
    // The products are read as before, with or without the column.
    expect(productsOfSale(parsed, "ZN000000002")).toEqual([A, B, C])
  })

  it("refuses anything but 1C's SalesResponse, and never echoes it", () => {
    expect(() => decodeSalesSoap(Buffer.from("<html>Документ не найден ZN000000002</html>"))).toThrow(/^invalid_response$/)
    expect(() => parseValueTable('<!DOCTYPE x><ValueTable xmlns="http://v8.1c.ru/8.1/data/core"/>')).toThrow(/^invalid_response$/)
    expect(() => parseValueTable('<ValueTable xmlns="urn:other"/>')).toThrow(/^invalid_response$/)
  })
})

describe("what 1C's answer may hold without being refused", () => {
  // A stray control character in a comment or a name is not XML, and one of them refused the whole answer.
  it("reads an answer with a control character in a text, raw or as a character reference", () => {
    const withComment = (comment: string) => table(["Регистратор", "Период", "Комментарий"],
      [value("Реализация товаров и услуг ZN000000001 от 1/1/2026 12:00:00 AM") + value("2026-11-01T10:00:00", "xs:dateTime") + value(comment)])
    for (const comment of ["до\u000Bставка", "до&#x1;ставка", "до&#11;ставка", "до\uFFFEставка"]) {
      expect(salesFromSettlements(parseValueTable(decodeSalesSoap(soap(withComment(comment)))))).toEqual([{ number: "ZN000000001", date: "2026-11-01" }])
    }
    // A tab and a line break are text like any other.
    expect(parseValueTable(withComment("a&#9;b&#10;c")).rows[0][2]).toBe("a\tb\nc")
  })

  it("reads a value that holds a structure as an empty cell, and the rest of the row as it is", () => {
    const xml = table(["Регистратор", "Период", "ДоговорКонтрагента"],
      [value("Реализация товаров и услуг ZN000000001 от 1/1/2026 12:00:00 AM") + value("2026-11-01T10:00:00", "xs:dateTime")
        + '<Value xsi:type="Structure"><Property name="Код"><Value xsi:type="xs:string">17</Value></Property></Value>'])
    const parsed = parseValueTable(xml)
    expect(parsed.rows[0][2]).toBeNull()
    expect(salesFromSettlements(parsed)).toEqual([{ number: "ZN000000001", date: "2026-11-01" }])
  })

  it("says which check refused an answer, in its own words and 1C's tag names — never a value", () => {
    const why = (run: () => unknown) => { try { run() } catch (error) { return (error as { detail?: string }).detail } return "read" }
    expect(why(() => decodeSalesSoap(Buffer.from("")))).toBe("empty")
    expect(why(() => decodeSalesSoap(Buffer.from([0xff, 0xfe, 0x00])))).toBe("not_utf8")
    expect(why(() => decodeSalesSoap(Buffer.from("<a>секретный текст</b>")))).toBe("envelope_tag_0_a")
    expect(why(() => decodeSalesSoap(Buffer.from('<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><s:Fault><faultstring>Аптека «Тест»</faultstring></s:Fault></s:Body></s:Envelope>'))))
      .toBe("envelope_tag_2_Fault")
    expect(why(() => parseValueTable("<ТаблицаКлиента xmlns=\"http://v8.1c.ru/8.1/data/core\"/>"))).toBe("table_root_other")
    expect(why(() => parseValueTable(table(["Регистратор"], [value("x & y")])))).toBe("table_xml")
    expect(why(() => parseValueTable(table(["Регистратор"], ['<cell xmlns="http://v8.1c.ru/8.1/data/core">x</cell>'])))).toBe("table_tag_row_cell")
  })
})

describe("a pharmacy's 1C sales history", () => {
  let root: string
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "zeytun-sales-test-")) })
  afterEach(async () => { await rm(root, { recursive: true, force: true }) })

  // Owner 2026-11-20: «сделай три месяца».
  it("keeps three months of a pharmacy's sales", () => {
    expect(HISTORY_DAYS).toBe(90)
    const sales = new Map([["1", { date: "2026-08-17", products: [A] }], ["2", { date: "2026-08-15", products: [B] }]])
    expect(rankSalesProducts(sales, NOW)).toEqual([A])
  })

  it("ranks products by how many recent sales held them, ignoring sales older than the window", () => {
    const sales = new Map([
      ["1", { date: "2026-11-10", products: [A, B] }], ["2", { date: "2026-11-01", products: [A] }],
      ["3", { date: "2026-11-05", products: [C] }], ["4", { date: "2025-01-01", products: [C] }],
    ])
    expect(rankSalesProducts(sales, NOW)).toEqual([A, B, C])
  })

  it("stores per pharmacy and gives the line its products, never another pharmacy's", async () => {
    const store = new SalesHistoryStore(root, ORG)
    await store.save(PHARMACY, new Map([["ZN1", { date: "2026-11-10", products: [B, A] }], ["ZN2", { date: "2026-11-09", products: [A] }]]))
    const source = salesHistorySource(root, () => NOW)
    // The job's files are under the 1C source's organization; the order organization is another one (prod, 2026-11-28).
    const asked = (sourceOrganizationId: string | undefined, pharmacy = { companyId: null, guid: PHARMACY as string | null }) =>
      source.products({ organizationId: "order-org", sourceOrganizationId, catalogScopeKey: "x", pharmacy })
    expect(await asked(ORG)).toEqual([A, B])
    expect(await asked("other")).toEqual([])
    expect(await asked(undefined)).toEqual([])
    expect(await asked(ORG, { companyId: "c1", guid: null } as never)).toEqual([])
    expect(await salesHistorySource("", () => NOW).products({ organizationId: "order-org", sourceOrganizationId: ORG, catalogScopeKey: "x", pharmacy: { companyId: null, guid: PHARMACY } })).toEqual([])
  })

  // Owner 2026-11-28: the recognizer's hints came only from the line's own orders, a handful.
  it("counts what pharmacies buy most across every pharmacy the job read, once per pharmacy", async () => {
    const store = new SalesHistoryStore(root, ORG)
    const P2 = "22222222-2222-4222-8222-222222222222", P3 = "33333333-3333-4333-8333-333333333333"
    // A in three pharmacies, B in two (bought many times by one), C in one, D only long ago.
    await store.save(PHARMACY, new Map([["ZN1", { date: "2026-11-10", products: [A, B] }], ["ZN2", { date: "2026-11-09", products: [B] }],
      ["ZN3", { date: "2026-11-08", products: [B] }], ["ZN4", { date: "2025-01-01", products: [D] }]]))
    await store.save(P2, new Map([["ZN5", { date: "2026-11-10", products: [A, C] }]]))
    await store.save(P3, new Map([["ZN6", { date: "2026-11-10", products: [A, B] }]]))
    await store.saveIndex({ [PHARMACY]: { at: NOW, complete: true }, [P2]: { at: NOW, complete: true }, [P3]: { at: NOW, complete: true } })
    expect(await popularSalesProducts(root, ORG, NOW)).toEqual([A, B, C])
    expect(await popularSalesProducts(root, ORG, NOW, 2)).toEqual([A, B])
    // Another organization's files, a relative or empty folder, or nothing read yet: nothing.
    expect(await popularSalesProducts(root, "other", NOW)).toEqual([])
    expect(await popularSalesProducts("", ORG, NOW)).toEqual([])
    expect(await popularSalesProducts("relative/dir", ORG, NOW)).toEqual([])
  })

  it("keeps, per product, the expiry of the series its latest read sale shipped — and no pharmacy, price or quantity", async () => {
    const store = new SalesHistoryStore(root, ORG)
    expect(await store.loadShipped()).toEqual({ products: new Map(), seen: { dated: 0, empty: 0, other: 0 } })
    const lines = (shipped: Array<[string, string]>, seen = { dated: shipped.length, empty: 0, other: 0 }) =>
      ({ products: shipped.map(([id]) => id), shipped: new Map(shipped), seen })
    await store.addShipped([
      { soldAt: "2026-11-10", lines: lines([[A, "2029-10-01"], [B, "2027-06-30"]]) },
      // An older sale read later does not replace what a newer one shipped.
      { soldAt: "2026-10-01", lines: lines([[A, "2028-01-31"]]) },
    ])
    // Another pharmacy's sale on a later day: the product's date moves to that batch; the counts add up.
    await store.addShipped([{ soldAt: "2026-11-12", lines: lines([[B, "2028-12-31"]], { dated: 1, empty: 2, other: 1 }) }])
    // Two sales of one day: the batch that leaves first.
    await store.addShipped([{ soldAt: "2026-11-12", lines: lines([[B, "2028-03-31"]]) }, { soldAt: "2026-11-12", lines: lines([[B, "2028-09-30"]]) }])
    const kept = await new SalesHistoryStore(root, ORG).loadShipped()
    expect([...kept.products].sort()).toEqual([[A, { expiry: "2029-10-01", soldAt: "2026-11-10" }], [B, { expiry: "2028-03-31", soldAt: "2026-11-12" }]])
    expect(kept.seen).toEqual({ dated: 6, empty: 2, other: 1 })
    // Sales with no line at all write nothing.
    const before = await readdir(store.root)
    await store.addShipped([{ soldAt: "2026-11-13", lines: lines([]) }])
    expect(await readdir(store.root)).toEqual(before)
    // What is on disk: product, two days, three counters.
    const { readFile } = await import("node:fs/promises")
    const text = await readFile(join(store.root, "shipped-expiry.json"), "utf8")
    expect(Object.keys(JSON.parse(text)).sort()).toEqual(["format", "products", "seen"])
    expect(text).not.toContain(PHARMACY)
    expect(text).not.toContain("7.52")
  })

  describe("the job", () => {
    const instant = async () => {}
    const grantFile = () => join(root, "inbound-grant.json")
    // The line's orders live in the order organisation, not in the 1C source's: the mock answers only for the
    // organisation asked, as row security does. Until 2026-12-13 it answered whoever asked, and the job asked the
    // source's organisation — on prod no caller was ever read first.
    const ORDERS = "order-org"
    const db = (guids: string[], org = ORDERS) => ({ pharmacyPhoneOrder: {
      findMany: vi.fn(async (query: { where: { organizationId: string } }) => query.where.organizationId === org ? guids.map(pharmacyGuid => ({ pharmacyGuid })) : []),
    } }) as unknown as PrismaClient
    const grant = (source = ORG) => writeFile(grantFile(), JSON.stringify({
      version: 1, enabled: true, purpose: "zeytun_line", orderOrganizationId: ORDERS, approvedSource: { organizationId: source, scopeKey: "a".repeat(64) },
    }), { mode: 0o600 })
    const config = { organizationId: ORG, endpoint: "http://1c.example/ztnmain/ws/Get_Sales.1cws", username: "synthetic-user", password: "synthetic-secret", allowPlainHttp: true }
    let listed: Array<[string, string]>
    const download = vi.fn<SalesFetch>(async (_url, options) => {
      const body = String(options.body)
      const code = /<g:CodeSales>([^<]*)</.exec(body)![1]
      if (!code) return { ok: true, status: 200, bodyBytes: soap(settlements(listed)) } as unknown as Awaited<ReturnType<SalesFetch>>
      return { ok: true, status: 200, bodyBytes: soap(sale(code, code.endsWith("1") ? [[A, "1"]] : [[A, "2"], [B, "1"]])) } as unknown as Awaited<ReturnType<SalesFetch>>
    })
    beforeEach(async () => {
      await writeFile(join(root, ZEYTUN_SALES_CONNECTION_FILE), JSON.stringify(config), { mode: 0o600 })
      await grant()
      await chmod(root, 0o700)
      listed = [["ZN000000001", "2026-11-01T10:00:00"], ["ZN000000002", "2026-11-10T10:00:00"], ["ZN000000009", "2025-01-01T10:00:00"]]
      download.mockClear()
    })

    it("does nothing without its connection file", async () => {
      await rm(join(root, ZEYTUN_SALES_CONNECTION_FILE))
      expect(await refreshZeytunSalesHistory({ sleep: instant, db: db([PHARMACY]), env: { grantFile: grantFile(), cacheDir: root }, now: () => NOW, download }))
        .toEqual({ outcome: "not_configured" })
      expect(download).not.toHaveBeenCalled()
    })

    it("reads a caller's recent sales once, then only new ones, and drops a sale 1C no longer lists", async () => {
      const env = { grantFile: grantFile(), cacheDir: root }
      const first = await refreshZeytunSalesHistory({ sleep: instant, db: db([PHARMACY]), env, now: () => NOW, download })
      expect(first).toMatchObject({ outcome: "done", pharmacies: 1, sales: 2, failures: 0 })
      // The list, then the two sales inside the window: the 2025 one is never asked.
      expect(download).toHaveBeenCalledTimes(3)
      expect(download.mock.calls.map(([, options]) => /<g:CodeSales>([^<]*)</.exec(String(options.body))![1])).toEqual(["", "ZN000000002", "ZN000000001"])
      expect(await salesHistorySource(root, () => NOW).products({ organizationId: "order-org", sourceOrganizationId: ORG, catalogScopeKey: "x", pharmacy: { companyId: null, guid: PHARMACY } }))
        .toEqual([A, B])

      // Six hours on: the list again, one new sale, and ZN…1 is gone from 1C.
      listed = [["ZN000000002", "2026-11-10T10:00:00"], ["ZN000000003", "2026-11-11T08:00:00"]]
      download.mockClear()
      const later = NOW + 6 * 3_600_000
      expect(await refreshZeytunSalesHistory({ sleep: instant, db: db([PHARMACY]), env, now: () => later, download })).toMatchObject({ sales: 1 })
      expect(download).toHaveBeenCalledTimes(2)
      const kept = await new SalesHistoryStore(root, ORG).load(PHARMACY)
      expect([...kept!.keys()].sort()).toEqual(["ZN000000002", "ZN000000003"])

      // Not due yet: 1C is not asked at all.
      download.mockClear()
      expect(await refreshZeytunSalesHistory({ sleep: instant, db: db([PHARMACY]), env, now: () => later + 60_000, download })).toMatchObject({ pharmacies: 0, due: 0 })
      expect(download).not.toHaveBeenCalled()
    })

    // Owner 2026-11-30 («Да, сохраняй»): the same night reading keeps the shipped series' expiry. Not one request more.
    it("keeps the expiry dates the read sales shipped, with the same requests as before, and says what the column held", async () => {
      const env = { grantFile: grantFile(), cacheDir: root }
      const series: Record<string, Array<[string, string, string | null]>> = {
        ZN000000001: [[A, "1", "2028-01-31T00:00:00"], [C, "2", null]],
        ZN000000002: [[A, "2", "2029-10-01T00:00:00"], [B, "1", "Серия 4417"]],
      }
      const dated = vi.fn<SalesFetch>(async (_url, options) => {
        const code = /<g:CodeSales>([^<]*)</.exec(String(options.body))![1]
        return { ok: true, status: 200, bodyBytes: soap(code ? saleOfSeries(code, series[code]) : settlements(listed)) } as unknown as Awaited<ReturnType<SalesFetch>>
      })
      const run = await refreshZeytunSalesHistory({ sleep: instant, db: db([PHARMACY]), env, now: () => NOW, download: dated })
      expect(run).toMatchObject({ outcome: "done", pharmacies: 1, sales: 2, shipped: { dated: 2, empty: 1, other: 1 } })
      // The list and the two sales: what the job asked of 1C before it kept any date.
      expect(dated).toHaveBeenCalledTimes(3)
      const kept = await new SalesHistoryStore(root, ORG).loadShipped()
      // A's latest sale is ZN…2 of 10 November: its batch, not the older sale's.
      expect([...kept.products]).toEqual([[A, { expiry: "2029-10-01", soldAt: "2026-11-10" }]])
      expect(kept.seen).toEqual({ dated: 2, empty: 1, other: 1 })
      // The pharmacy's products are stored exactly as before.
      expect([...(await new SalesHistoryStore(root, ORG).load(PHARMACY))!.values()].map(sale => sale.products))
        .toEqual([[A, B], [A, C]])
      // Nothing new in 1C: the next run reads no sale again and adds nothing.
      dated.mockClear()
      const again = await refreshZeytunSalesHistory({ sleep: instant, db: db([PHARMACY]), env, now: () => NOW + 7 * 3_600_000, download: dated })
      expect(again).toMatchObject({ sales: 0, shipped: { dated: 0, empty: 0, other: 0 } })
      expect((await new SalesHistoryStore(root, ORG).loadShipped()).seen).toEqual({ dated: 2, empty: 1, other: 1 })
    })

    // 2026-12-13: the pilot pharmacy had no sales file on prod. The job looked for the line's callers among the
    // 1C source organisation's orders — there are none; every order is the order organisation's.
    it("takes the line's callers from the organisation that holds the orders", async () => {
      const env = { grantFile: grantFile(), cacheDir: root }
      // Orders under the source's own organisation are nobody's callers.
      expect(await refreshZeytunSalesHistory({ sleep: instant, db: db([PHARMACY], ORG), env, now: () => NOW, download }))
        .toMatchObject({ outcome: "done", pharmacies: 0, due: 0 })
      expect(download).not.toHaveBeenCalled()
      expect(await refreshZeytunSalesHistory({ sleep: instant, db: db([PHARMACY]), env, now: () => NOW, download }))
        .toMatchObject({ outcome: "done", pharmacies: 1, sales: 2 })
      // A grant that sells from another 1C source says nothing about this one's callers.
      await rm(join(root, (await readdir(root)).find(name => name.startsWith("sales-history-"))!), { recursive: true })
      await grant("another-source")
      download.mockClear()
      expect(await refreshZeytunSalesHistory({ sleep: instant, db: db([PHARMACY]), env, now: () => NOW, download }))
        .toMatchObject({ outcome: "done", pharmacies: 0, due: 0 })
      expect(download).not.toHaveBeenCalled()
    })

    // 2026-12-13: 190 pharmacies stood in the index as read with no file — one answer the reader refused threw
    // away the pharmacy's whole history, every week again, and nothing said which answer or why.
    it("loses one unreadable sale, not the pharmacy — writes down why, and does not ask for it again", async () => {
      const env = { grantFile: grantFile(), cacheDir: root }
      const answers = vi.fn<SalesFetch>(async (_url, options) => {
        const code = /<g:CodeSales>([^<]*)</.exec(String(options.body))![1]
        const bodyBytes = !code ? soap(settlements(listed))
          : code === "ZN000000002" ? Buffer.from(soap(sale(code, [[A, "1"]])).toString().replace("m:SalesResponse", "m:Fault").replace("/m:SalesResponse", "/m:Fault"))
          : soap(sale(code, [[A, "1"], [C, "3"]]))
        return { ok: true, status: 200, bodyBytes } as unknown as Awaited<ReturnType<SalesFetch>>
      })
      const run = await refreshZeytunSalesHistory({ sleep: instant, db: db([PHARMACY]), env, now: () => NOW, download: answers })
      expect(run).toMatchObject({ outcome: "done", pharmacies: 1, sales: 2, failures: 0, unread: 1, why: { "sale:envelope_tag_2_Fault": 1 } })
      // The sale that could be read is the pharmacy's history; the line gets its products.
      expect([...(await new SalesHistoryStore(root, ORG).load(PHARMACY))!.keys()]).toEqual(["ZN000000001"])
      expect(await salesHistorySource(root, () => NOW).products({ organizationId: ORDERS, sourceOrganizationId: ORG, catalogScopeKey: "x", pharmacy: { companyId: null, guid: PHARMACY } }))
        .toEqual([A, C])
      expect([...(await new SalesHistoryStore(root, ORG).loadUnread(PHARMACY))]).toEqual([["ZN000000002", "sale:envelope_tag_2_Fault"]])
      // What is on disk names the check and the sale's number: no product, price or text of the answer.
      const dir = (await readdir(root)).find(name => name.startsWith("sales-history-"))!
      const { readFile } = await import("node:fs/promises")
      expect(JSON.parse(await readFile(join(root, dir, `${PHARMACY}.unread.json`), "utf8")))
        .toEqual({ format: 1, reader: 2, at: NOW, unread: { "sale:envelope_tag_2_Fault": ["ZN000000002"] } })

      // Six hours on: 1C is asked for the list only. The refused sale is not asked again, and stays written down.
      answers.mockClear()
      const again = await refreshZeytunSalesHistory({ sleep: instant, db: db([PHARMACY]), env, now: () => NOW + 6 * 3_600_000, download: answers })
      expect(again).toMatchObject({ sales: 0, unread: 0 })
      expect(again.why).toBeUndefined()
      expect(answers).toHaveBeenCalledTimes(1)
      expect((await new SalesHistoryStore(root, ORG).loadUnread(PHARMACY)).size).toBe(1)

      // The next Saturday night 1C no longer lists it: nothing is remembered about it any more.
      listed = [["ZN000000001", "2026-11-01T10:00:00"]]
      expect(await refreshZeytunSalesHistory({ sleep: instant, db: db([PHARMACY]), env, now: () => NOW + 7 * 24 * 3_600_000, download: answers }))
        .toMatchObject({ outcome: "done", pharmacies: 1 })
      expect((await new SalesHistoryStore(root, ORG).loadUnread(PHARMACY)).size).toBe(0)
      expect((await readdir(join(root, dir))).filter(name => name.endsWith(".unread.json"))).toEqual([])
    })

    it("does not ask every week for a sale 1C lists and does not return", async () => {
      const env = { grantFile: grantFile(), cacheDir: root }
      const answers = vi.fn<SalesFetch>(async (_url, options) => {
        const code = /<g:CodeSales>([^<]*)</.exec(String(options.body))![1]
        // ZN…2 is listed, and its own answer holds another document.
        return { ok: true, status: 200, bodyBytes: soap(!code ? settlements(listed) : sale(code === "ZN000000002" ? "ZN000000777" : code, [[A, "1"]])) } as unknown as Awaited<ReturnType<SalesFetch>>
      })
      expect(await refreshZeytunSalesHistory({ sleep: instant, db: db([PHARMACY]), env, now: () => NOW, download: answers }))
        .toMatchObject({ sales: 2, unread: 1, why: { "sale:absent": 1 } })
      answers.mockClear()
      await refreshZeytunSalesHistory({ sleep: instant, db: db([PHARMACY]), env, now: () => NOW + 6 * 3_600_000, download: answers })
      expect(answers).toHaveBeenCalledTimes(1)
    })

    it("writes down why a pharmacy's list was refused, keeps what it had, and asks again when next due", async () => {
      const env = { grantFile: grantFile(), cacheDir: root }
      await refreshZeytunSalesHistory({ sleep: instant, db: db([PHARMACY]), env, now: () => NOW, download })
      const broken = vi.fn<SalesFetch>(async () => ({ ok: true, status: 200, bodyBytes: soap("<Structure xmlns=\"http://v8.1c.ru/8.1/data/core\"/>") }) as unknown as Awaited<ReturnType<SalesFetch>>)
      const later = NOW + 6 * 3_600_000
      const run = await refreshZeytunSalesHistory({ sleep: instant, db: db([PHARMACY]), env, now: () => later, download: broken })
      expect(run).toMatchObject({ outcome: "done", pharmacies: 0, failures: 1, why: { "list:table_root_Structure": 1 } })
      expect(broken).toHaveBeenCalledTimes(1)
      const dir = (await readdir(root)).find(name => name.startsWith("sales-history-"))!
      const { readFile } = await import("node:fs/promises")
      expect(JSON.parse(await readFile(join(root, dir, `${PHARMACY}.unread.json`), "utf8")))
        .toEqual({ format: 1, reader: 2, at: later, why: "list:table_root_Structure", unread: {} })
      // The history read before is still the line's.
      expect([...(await new SalesHistoryStore(root, ORG).load(PHARMACY))!.keys()].sort()).toEqual(["ZN000000001", "ZN000000002"])
      // Not due: not asked. Due again: asked, and a good answer clears the note.
      broken.mockClear()
      await refreshZeytunSalesHistory({ sleep: instant, db: db([PHARMACY]), env, now: () => later + 60_000, download: broken })
      expect(broken).not.toHaveBeenCalled()
      expect(await refreshZeytunSalesHistory({ sleep: instant, db: db([PHARMACY]), env, now: () => NOW + 7 * 24 * 3_600_000, download }))
        .toMatchObject({ outcome: "done", pharmacies: 1, failures: 0 })
      expect((await readdir(join(root, dir))).filter(name => name.endsWith(".unread.json"))).toEqual([])
    })

    it("stops at its budget and finishes the pharmacy next tick", async () => {
      const env = { grantFile: grantFile(), cacheDir: root }
      let clock = NOW
      const slow = vi.fn<SalesFetch>(async (url, options) => { clock += 3_000; return download(url, options) })
      expect(await refreshZeytunSalesHistory({ sleep: instant, db: db([PHARMACY]), env, now: () => clock, download: slow, budgetMs: 7_000 }))
        .toMatchObject({ outcome: "done", pharmacies: 1, sales: 1 })
      expect((await new SalesHistoryStore(root, ORG).loadIndex())[PHARMACY]).toMatchObject({ complete: false })
      clock += 60_000
      expect(await refreshZeytunSalesHistory({ sleep: instant, db: db([PHARMACY]), env, now: () => clock, download: slow, budgetMs: 600_000 }))
        .toMatchObject({ sales: 1 })
      expect((await new SalesHistoryStore(root, ORG).loadIndex())[PHARMACY]).toMatchObject({ complete: true })
    })

    it("stops at once when 1C refuses the account, stands down until the next night, keeps no prices or credentials", async () => {
      const env = { grantFile: grantFile(), cacheDir: root }
      await refreshZeytunSalesHistory({ sleep: instant, db: db([PHARMACY]), env, now: () => NOW, download })
      const dir = (await readdir(root)).find(name => name.startsWith("sales-history-"))!
      const { readFile } = await import("node:fs/promises")
      const stored = await readFile(join(root, dir, `${PHARMACY}.json`), "utf8")
      expect(stored).not.toMatch(/7\.52|synthetic|10\.5/)

      const refused = vi.fn<SalesFetch>(async () => ({ ok: false, status: 401, bodyBytes: Buffer.from("") }) as unknown as Awaited<ReturnType<SalesFetch>>)
      expect(await refreshZeytunSalesHistory({ sleep: instant, db: db([PHARMACY, A]), env, now: () => NOW, download: refused }))
        .toMatchObject({ outcome: "failed", error: "authentication_required" })
      expect(refused).toHaveBeenCalledTimes(1)
      expect(await refreshZeytunSalesHistory({ sleep: instant, db: db([PHARMACY, A]), env, now: () => NOW + 3_600_000, download: refused }))
        .toMatchObject({ outcome: "paused", until: new Date(nextNightStart(NOW)).toISOString() })
      expect(refused).toHaveBeenCalledTimes(1)
    })

    // 2026-11-11: ~4 requests a second dropped Zeytun's integrations with 1C. 2026-11-30, 01:00: every
    // night 22-07 loaded their database while they work; their programmer allowed only Saturday to Sunday.
    it("reads only on the Saturday night in Baku", async () => {
      const env = { grantFile: grantFile(), cacheDir: root }
      expect(bakuNight(Date.parse("2026-11-14T17:59:00Z"))).toBe(false) // Saturday 21:59 Baku
      expect(bakuNight(Date.parse("2026-11-14T18:00:00Z"))).toBe(true) // Saturday 22:00
      expect(bakuNight(Date.parse("2026-11-15T02:59:00Z"))).toBe(true) // Sunday 06:59
      expect(bakuNight(Date.parse("2026-11-15T03:00:00Z"))).toBe(false) // Sunday 07:00
      expect(bakuNight(Date.parse("2026-11-15T18:00:00Z"))).toBe(false) // Sunday 22:00: Monday is a working day
      expect(bakuNight(Date.parse("2026-11-29T21:00:00Z"))).toBe(false) // Monday 01:00, the night they saw us
      expect(bakuNight(Date.parse("2026-11-11T19:00:00Z"))).toBe(false) // Wednesday 23:00
      expect(bakuNight(Date.parse("2026-11-13T23:00:00Z"))).toBe(false) // Saturday 03:00: the night before is Friday's
      expect(new Date(nextNightStart(Date.parse("2026-11-15T03:00:00Z"))).toISOString()).toBe("2026-11-21T18:00:00.000Z")
      expect(new Date(nextNightStart(Date.parse("2026-11-29T21:00:00Z"))).toISOString()).toBe("2026-12-05T18:00:00.000Z")
      expect(new Date(nextNightStart(Date.parse("2026-11-14T17:59:00Z"))).toISOString()).toBe("2026-11-14T18:00:00.000Z")
      expect(new Date(nextNightStart(Date.parse("2026-11-14T18:00:00Z"))).toISOString()).toBe("2026-11-21T18:00:00.000Z")
      for (const at of ["2026-11-15T08:00:00Z", "2026-11-17T19:00:00Z"]) {
        expect(await refreshZeytunSalesHistory({ sleep: instant, db: db([PHARMACY]), env, now: () => Date.parse(at), download }))
          .toEqual({ outcome: "outside_hours" })
      }
      expect(download).not.toHaveBeenCalled()
      // The night ending mid-tick ends the tick.
      let clock = Date.parse("2026-11-15T02:59:55Z")
      const late = vi.fn<SalesFetch>(async (url, options) => { clock += 1_000; return download(url, options) })
      const run = await refreshZeytunSalesHistory({ sleep: async ms => { clock += ms }, db: db([PHARMACY]), env, now: () => clock, download: late })
      // The list and one sale fit before 07:00; the next request would start after it.
      expect(late).toHaveBeenCalledTimes(2)
      expect(run).toMatchObject({ outcome: "done", sales: 1 })
    })

    // Owner 2026-12-13, with the 1C programmer's word: one hour on the night to Tuesday, the line's callers first.
    it("also reads in the one agreed hour, and stops when the hour ends", async () => {
      for (const { from, until } of AGREED_HOURS) expect(Date.parse(until) - Date.parse(from)).toBeLessThanOrEqual(3_600_000)
      expect(salesReadOpen(Date.parse("2026-12-14T20:59:59Z"))).toBe(false) // Tuesday 00:59:59 Baku
      expect(salesReadOpen(Date.parse("2026-12-14T21:00:00Z"))).toBe(true) // 01:00
      expect(salesReadOpen(Date.parse("2026-12-14T21:59:59Z"))).toBe(true)
      expect(salesReadOpen(Date.parse("2026-12-14T22:00:00Z"))).toBe(false) // 02:00
      expect(salesReadOpen(Date.parse("2026-12-15T21:30:00Z"))).toBe(false) // the next night: not agreed

      const env = { grantFile: grantFile(), cacheDir: root }
      let clock = Date.parse("2026-12-14T21:59:54Z")
      listed = [["ZN000000001", "2026-12-10T10:00:00"], ["ZN000000002", "2026-12-11T10:00:00"]]
      const late = vi.fn<SalesFetch>(async (url, options) => { clock += 1_000; return download(url, options) })
      expect(await refreshZeytunSalesHistory({ sleep: async ms => { clock += ms }, db: db([PHARMACY]), env, now: () => clock, download: late }))
        .toMatchObject({ outcome: "done", sales: 1 })
      expect(late).toHaveBeenCalledTimes(2) // the list and one sale; the next request would start after 02:00
      expect(await refreshZeytunSalesHistory({ sleep: instant, db: db([PHARMACY]), env, now: () => Date.parse("2026-12-14T22:03:00Z"), download: late }))
        .toEqual({ outcome: "outside_hours" })
      expect(late).toHaveBeenCalledTimes(2)
    })

    // Owner 2026-11-21: «завтра не рабочий день, включи с утра до вечера».
    it("also reads through the daytime of a day the owner named, and only that day", async () => {
      expect(salesReadOpen(Date.parse("2026-11-21T08:00:00Z"))).toBe(false) // Saturday 12:00 Baku
      expect(salesReadOpen(Date.parse("2026-11-22T03:00:00Z"))).toBe(true) // Sunday 07:00
      expect(salesReadOpen(Date.parse("2026-11-22T17:59:00Z"))).toBe(true) // Sunday 21:59
      expect(salesReadOpen(Date.parse("2026-11-22T20:00:00Z"))).toBe(false) // Monday 00:00: not the Saturday night
      expect(salesReadOpen(Date.parse("2026-11-23T03:00:00Z"))).toBe(false) // Monday 07:00
      expect(salesReadOpen(Date.parse("2026-11-29T08:00:00Z"))).toBe(false) // next Sunday: not named

      const env = { grantFile: grantFile(), cacheDir: root }
      const noon = Date.parse("2026-11-22T08:00:00Z")
      expect(await refreshZeytunSalesHistory({ sleep: instant, db: db([PHARMACY]), env, now: () => noon, download }))
        .toMatchObject({ outcome: "done", sales: 2 })

      // A slow 1C on that day stops the job until the next Saturday 22:00.
      let clock = noon + 6 * 3_600_000
      listed = [["ZN000000003", "2026-11-22T10:00:00"]]
      const sluggish = vi.fn<SalesFetch>(async (url, options) => { clock += 9_000; return download(url, options) })
      expect(await refreshZeytunSalesHistory({ sleep: async ms => { clock += ms }, db: db([PHARMACY]), env, now: () => clock, download: sluggish }))
        .toMatchObject({ outcome: "stopped", error: "slow" })
      expect(await refreshZeytunSalesHistory({ sleep: instant, db: db([PHARMACY]), env, now: () => clock + 60_000, download }))
        .toMatchObject({ outcome: "paused", until: "2026-11-28T18:00:00.000Z" })
    })

    it("waits two seconds between requests", async () => {
      const env = { grantFile: grantFile(), cacheDir: root }
      let clock = NOW
      const starts: number[] = []
      const timed = vi.fn<SalesFetch>(async (url, options) => { starts.push(clock); clock += 300; return download(url, options) })
      await refreshZeytunSalesHistory({ sleep: async ms => { clock += ms }, db: db([PHARMACY]), env, now: () => clock, download: timed })
      expect(starts).toHaveLength(3)
      for (let i = 1; i < starts.length; i++) expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(REQUEST_GAP_MS + 300)
    })

    it("stands down until the next night when 1C answers slowly", async () => {
      const env = { grantFile: grantFile(), cacheDir: root }
      let clock = NOW
      const sluggish = vi.fn<SalesFetch>(async (url, options) => { clock += 9_000; return download(url, options) })
      expect(await refreshZeytunSalesHistory({ sleep: async ms => { clock += ms }, db: db([PHARMACY, A]), env, now: () => clock, download: sluggish }))
        .toMatchObject({ outcome: "stopped", error: "slow" })
      expect(sluggish).toHaveBeenCalledTimes(1)
      const asked = download.mock.calls.length
      expect(await refreshZeytunSalesHistory({ sleep: instant, db: db([PHARMACY, A]), env, now: () => clock + 60_000, download }))
        .toMatchObject({ outcome: "paused" })
      expect(download.mock.calls.length).toBe(asked)
      // The next night it reads again.
      const next = nextNightStart(clock) + 60_000
      expect(await refreshZeytunSalesHistory({ sleep: instant, db: db([PHARMACY]), env, now: () => next, download }))
        .toMatchObject({ outcome: "done" })
    })
  })
})
