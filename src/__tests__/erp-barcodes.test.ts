/**
 * Barcodes without a screen or a database (ERP card 047e): the bars of a code, the company's own codes, a code read from a
 * camera's picture — drawn here as a camera gives it: blurred, tilted, in uneven light, printed too fat — and the labels.
 */
import { describe, expect, it } from "vitest"
import { LABEL_PAPERS, labelsFor, readCount } from "@/lib/erp/labels"
import { labelsPdf } from "@/lib/erp/labels-pdf"
import { barsOf, checkDigit, isEan13, isOwnCode, ownCode, readBarcode, readBarcodePicture, sameCodes } from "@/lib/products/barcode"

/** Repeatable noise. */
function noise(seed: number) {
  let at = seed
  const next = () => { at = (at * 1103515245 + 12345) & 0x7fffffff; return at / 0x7fffffff }
  return () => Math.sqrt(-2 * Math.log(next() + 1e-9)) * Math.cos(6.283 * next())
}
interface Look { unit?: number; blur?: number; grain?: number; tilt?: number; ink?: number; shade?: number; turned?: boolean }
/** A picture of a code: `unit` — points in a module, `ink` — how many modules each bar is too wide, `tilt` — degrees. */
function photo(code: string, { unit = 2.2, blur = 0.6, grain = 8, tilt = 0, ink = 0, shade = 0.35, turned = false }: Look = {}) {
  const width = 640, height = 60, bars = barsOf(code), random = noise(7)
  const edges: [number, number][] = []
  let at = 0
  bars.widths.forEach((wide, index) => { if (index % 2 === 0) edges.push([(at - ink / 2) * unit, (at + wide + ink / 2) * unit]); at += wide })
  const left = (width - bars.modules * unit) / 2, reach = Math.ceil(blur * 3)
  const weights = Array.from({ length: 2 * reach + 1 }, (_, index) => (blur ? Math.exp(-((index - reach) ** 2) / (2 * blur * blur)) : 1)), whole = weights.reduce((sum, one) => sum + one, 0)
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    const from = left + (y - height / 2) * Math.tan((tilt * Math.PI) / 180)
    const row = Array.from({ length: width }, (_, x) => { const point = (turned ? width - 1 - x : x) - from; return Math.min(1, edges.reduce((sum, [start, end]) => sum + Math.max(0, Math.min(end, point + 1) - Math.max(start, point)), 0)) })
    for (let x = 0; x < width; x += 1) {
      const dark = weights.reduce((sum, weight, index) => sum + weight * row[Math.min(width - 1, Math.max(0, x + index - reach))], 0) / whole
      const value = (205 - 165 * dark) * (1 - (shade * x) / width) + random() * grain, to = (y * width + x) * 4
      data[to] = data[to + 1] = data[to + 2] = value
      data[to + 3] = 255
    }
  }
  return { data, width, height }
}

describe("a barcode", () => {
  it("u2-B-611 a code is digits or Latin letters, and one of the trade is the same with its leading zero or without", () => {
    expect([" 4760001100128 ", "AB-12.7x", "123", "код 12", "", null, "1".repeat(65)].map(readBarcode)).toEqual(["4760001100128", "AB-12.7x", null, null, null, null, null])
    expect(sameCodes("036000291452")).toEqual(["036000291452", "0036000291452"])
    expect(sameCodes("0036000291452")).toEqual(["0036000291452", "036000291452"])
    expect(sameCodes("4760001100128")).toEqual(["4760001100128"])
  })

  it("u2-B-615 a code of the company's own: twenty, the number, the check digit", () => {
    expect([ownCode(1), ownCode(14), ownCode(2_000_000_000)]).toEqual(["2000000000015", "2000000000145", "2020000000006"])
    expect([1, 14, 999, 123_456].every((number) => isEan13(ownCode(number)) && isOwnCode(ownCode(number)))).toBe(true)
    expect([checkDigit("476000110012"), isOwnCode("4760001100128"), isOwnCode("2000000000016")]).toEqual(["8", false, false])
  })

  it("u2-B-616 is drawn as the trade draws it: ninety-five modules, sixty-seven for the short one, Code 128 for any other", () => {
    expect(["4760001100128", "96385074", "036000291452", "AB-12.7x"].map((code) => { const { kind, modules } = barsOf(code); return [kind, modules] })).toEqual([["ean13", 95], ["ean8", 67], ["ean13", 95], ["code128", 123]])
    // 5901234123457, the example of the standard itself: the first half and the second.
    const drawn = barsOf("5901234123457").widths.map((wide, index) => (index % 2 === 0 ? "1" : "0").repeat(wide)).join("")
    expect(drawn).toBe("10100010110100111011001100100110111101001110101010110011011011001000010101110010011101000100101")
  })

  it.each<[string, Look]>([
    ["straight", {}], ["small", { unit: 1.5, blur: 0.4 }], ["out of focus", { unit: 4.5, blur: 2 }], ["grainy", { grain: 18 }], ["tilted by twenty degrees", { tilt: 20 }],
    ["printed fat", { ink: 0.35 }], ["printed thin", { ink: -0.3 }], ["in a deep shade", { shade: 0.75 }], ["upside down", { turned: true }],
  ])("u2-B-617 is read from a camera's picture: %s", (_, look) => {
    for (const code of ["4760001100128", "8690003300249", "2000000000145", "9780201379624", "96385074", "036000291452"]) expect(readBarcodePicture(photo(code, look)), code).toBe(code)
  })

  it("u2-B-617 stripes that are no code are not read as one", () => {
    const random = noise(3), width = 640, height = 40
    for (let turn = 0; turn < 60; turn += 1) {
      const data = new Uint8ClampedArray(width * height * 4), columns: number[] = []
      while (columns.length < width) columns.push(...Array<number>(1 + Math.floor(Math.abs(random()) * 5)).fill(columns.at(-1)! > 128 ? 50 : 200))
      for (let at = 0; at < width * height; at += 1) data.fill(columns[at % width], at * 4, at * 4 + 3)
      expect(readBarcodePicture({ data, width, height })).toBeNull()
    }
  })
})

describe("labels of goods", () => {
  it("u2-B-616 as many as came: a begun kilo has its own, nothing has none", () => {
    expect(["12.000", "2.500", "0.200", "0.000", "-3.000", "5000.000"].map(labelsFor)).toEqual([12, 3, 1, 0, 0, 1000])
    expect(["12", " 1 000 ", "", "1001", "1,5", "-1", "x"].map(readCount)).toEqual([12, 1000, 0, null, null, null, null])
  })

  it("u2-B-616 a page for each on a tape, twenty-four on a sheet; the size of the page is the size of the label", () => {
    const rows = [{ name: "Qəhvə dənələri, 1 kq", price: "26.90", code: "4760001100128", count: 20 }, { name: "Чёрный чай «Граф», листовой, в подарочной жестяной банке, 100 г", price: null, code: "2000000000145", count: 5 }]
    const pages = (pdf: Uint8Array) => { const text = Buffer.from(pdf).toString("latin1"); return [text.match(/\/Type \/Page\b(?!s)/g)?.length, text.match(/\/MediaBox \[([^\]]+)\]/)?.[1].trim().split(/\s+/).slice(2).map((one) => Math.round(Number(one) * 0.352778))] }
    expect(LABEL_PAPERS.map((paper) => pages(labelsPdf(rows, { paper, name: true, price: true })))).toEqual([[25, [58, 40]], [25, [40, 25]], [2, [210, 297]]])
  })
})
