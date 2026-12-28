/**
 * A barcode of a product, apart from any screen: what may be one, its check digit, the bars it is drawn by, a code of
 * the company's own, and how one is read from a line of a camera's picture. Shared by «Kassa» and «Anbar» (ERP card
 * 047e, rules B-611, B-615, B-617): the list of codes is one, `pos_barcodes`.
 */

/** A code as it is stored: the scanner's characters, nothing else. Null when it is not one. */
export function readBarcode(value: unknown): string | null {
  if (typeof value !== "string") return null
  const code = value.trim()
  return /^[0-9A-Za-z._-]{4,64}$/.test(code) ? code : null
}

/** The last digit of EAN-13, EAN-8 and UPC-A, counted from the ones before it. */
export function checkDigit(digits: string): string {
  const sum = [...digits].reverse().reduce((total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 3 : 1), 0)
  return String((10 - (sum % 10)) % 10)
}
const isChecked = (code: string, length: number) => code.length === length && /^\d+$/.test(code) && checkDigit(code.slice(0, -1)) === code.slice(-1)
export const isEan13 = (code: string) => isChecked(code, 13)
export const isEan8 = (code: string) => isChecked(code, 8)
export const isUpcA = (code: string) => isChecked(code, 12)

/** One and the same code as different scanners send it: UPC-A comes with its leading zero or without. */
export function sameCodes(code: string): string[] {
  if (isUpcA(code)) return [code, `0${code}`]
  if (isEan13(code) && code.startsWith("0")) return [code, code.slice(1)]
  return [code]
}

/** The company's own code of a product: EAN-13 of the range kept for use inside a company — 20, the number, the check digit. */
export const OWN_CODE_PREFIX = "20"
export const OWN_CODE_LAST = 2_000_000_000
export function ownCode(number: number): string {
  const body = `${OWN_CODE_PREFIX}${String(number).padStart(10, "0")}`
  return `${body}${checkDigit(body)}`
}
export const isOwnCode = (code: string) => isEan13(code) && code.startsWith(OWN_CODE_PREFIX)

/** Widths of the four bars and spaces of a digit; the left half of EAN draws it in one of two ways, the right in the first. */
const DIGITS: readonly (readonly [number, number, number, number])[] = [
  [3, 2, 1, 1], [2, 2, 2, 1], [2, 1, 2, 2], [1, 4, 1, 1], [1, 1, 3, 2], [1, 2, 3, 1], [1, 1, 1, 4], [1, 3, 1, 2], [1, 2, 1, 3], [3, 1, 1, 2],
]
/** Which of the six left digits are drawn turned over: that is how the first digit of EAN-13 is said. */
const TURNED = ["000000", "001011", "001101", "001110", "010011", "011001", "011100", "010101", "010110", "011010"]
const widthsOf = (digit: string, turned = false) => (turned ? [...DIGITS[Number(digit)]].reverse() : [...DIGITS[Number(digit)]])

/** Code 128, set B: the widths of each sign; the last one, the stop, has seven. */
const CODE_128 = (
  "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 "
  + "212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 "
  + "314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 "
  + "214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112"
).split(" ")
const START_B = 104
const STOP = 106

export interface Bars { kind: "ean13" | "ean8" | "code128"; /** Bar, space, bar… in modules, the first is a bar. */ widths: number[]; modules: number }
/** How a code is drawn: EAN for a code of the trade, Code 128 for any other. */
export function barsOf(code: string): Bars {
  const said = (kind: Bars["kind"], widths: number[]): Bars => ({ kind, widths, modules: widths.reduce((sum, one) => sum + one, 0) })
  const long = isUpcA(code) ? `0${code}` : code
  if (isEan13(long)) {
    const turned = TURNED[Number(long[0])]
    return said("ean13", [1, 1, 1, ...[...long.slice(1, 7)].flatMap((digit, index) => widthsOf(digit, turned[index] === "1")), 1, 1, 1, 1, 1, ...[...long.slice(7)].flatMap((digit) => widthsOf(digit)), 1, 1, 1])
  }
  if (isEan8(code)) return said("ean8", [1, 1, 1, ...[...code.slice(0, 4)].flatMap((digit) => widthsOf(digit)), 1, 1, 1, 1, 1, ...[...code.slice(4)].flatMap((digit) => widthsOf(digit)), 1, 1, 1])
  const values = [...code].map((sign) => sign.charCodeAt(0) - 32)
  const check = values.reduce((sum, value, index) => sum + value * (index + 1), START_B) % 103
  return said("code128", [START_B, ...values, check, STOP].flatMap((value) => [...CODE_128[value]].map(Number)))
}

/** The mean of a line around each of its points. */
function meanOf(line: ArrayLike<number>, near: number): Float64Array {
  const length = line.length, sums = new Float64Array(length + 1), mean = new Float64Array(length)
  for (let at = 0; at < length; at += 1) sums[at + 1] = sums[at] + line[at]
  for (let at = 0; at < length; at += 1) { const from = Math.max(0, at - near), to = Math.min(length, at + near + 1); mean[at] = (sums[to] - sums[from]) / (to - from) }
  return mean
}
/** A line out of focus made sharp again: what stands out of its own neighbourhood stands out more. */
function sharpened(line: ArrayLike<number>, near: number): Float64Array {
  const soft = meanOf(meanOf(line, near), near), sharp = new Float64Array(line.length)
  for (let at = 0; at < line.length; at += 1) sharp[at] = line[at] + 4 * (line[at] - soft[at])
  return sharp
}

/** The runs of dark and light along a line of a picture, with their edges found between the points. */
function runsOf(line: ArrayLike<number>): { widths: number[]; dark: boolean } | null {
  const length = line.length
  if (length < 60) return null
  // Light falls unevenly: a point is dark beside its own neighbourhood, not beside the whole picture.
  const mean = meanOf(line, Math.max(12, Math.round(length / 14)))
  const over = (at: number) => line[at] - mean[at]
  const edges: number[] = [0]
  let before = over(0)
  const dark = before < 0
  for (let at = 1; at < length; at += 1) {
    const now = over(at)
    if (before < 0 !== now < 0) edges.push(at - 1 + Math.abs(before) / (Math.abs(before) + Math.abs(now) || 1) + 0.5)
    before = now
  }
  edges.push(length)
  return { widths: edges.slice(1).map((edge, index) => edge - edges[index]), dark }
}

/** The digit four neighbouring runs stand for; null — none closely enough. */
function digitOf(runs: readonly number[], from: number, bothWays: boolean): { digit: string; turned: boolean } | null {
  const whole = runs[from] + runs[from + 1] + runs[from + 2] + runs[from + 3]
  const said = [0, 1, 2, 3].map((one) => (runs[from + one] / whole) * 7)
  let best: { digit: string; turned: boolean; off: number } | null = null
  let second = Infinity
  for (let digit = 0; digit < 10; digit += 1) {
    for (const turned of bothWays ? [false, true] : [false]) {
      const meant = widthsOf(String(digit), turned)
      // From an edge to the next edge of the same side: ink that spread and a blurred picture change it least.
      const off = Math.abs(said[0] + said[1] - meant[0] - meant[1]) + Math.abs(said[1] + said[2] - meant[1] - meant[2]) + 0.5 * said.reduce((sum, one, index) => sum + Math.abs(one - meant[index]), 0)
      if (!best || off < best.off) { second = best?.off ?? Infinity; best = { digit: String(digit), turned, off } } else if (off < second) second = off
    }
  }
  return best && best.off < 1.9 && second - best.off > 0.15 ? best : null
}

const even = (runs: readonly number[], from: number, count: number, unit: number) => runs.slice(from, from + count).every((one) => one > unit * 0.4 && one < unit * 1.8)
function eanAt(line: readonly number[], start: number, half: 4 | 6): string | null {
  const count = 3 + half * 4 + 5 + half * 4 + 3
  if (start + count > line.length) return null
  const unit = line.slice(start, start + count).reduce((sum, one) => sum + one, 0) / (half * 14 + 11)
  // Ink spreads: each bar is wider than it should be by as much as each space is narrower. The guards say by how much:
  // all of theirs are one module wide.
  const part = 3 + half * 4, guards = [0, 1, 2, part, part + 1, part + 2, part + 3, part + 4, count - 3, count - 2, count - 1]
  const bars = guards.filter((one) => one % 2 === 0), spaces = guards.filter((one) => one % 2 === 1)
  const wide = (those: number[]) => those.reduce((sum, one) => sum + line[start + one], 0) / those.length
  const ink = Math.max(-0.6 * unit, Math.min(0.6 * unit, (wide(bars) - wide(spaces)) / 2))
  const from = start > 0 ? 1 : 0
  const runs = line.slice(start - from, start + count + 1).map((one, index) => one + ((index - from) % 2 === 0 ? -ink : ink))
  const middle = from + part
  if (!even(runs, from, 3, unit) || !even(runs, middle, 5, unit) || !even(runs, from + count - 3, 3, unit)) return null
  // The white around the code: without it this is the inside of another one.
  if ((start > 1 && runs[0] < unit * 2.5) || (start + count < line.length - 1 && runs[from + count] < unit * 2.5)) return null
  let left = "", turned = "", right = ""
  for (let one = 0; one < half; one += 1) {
    const found = digitOf(runs, from + 3 + one * 4, half === 6)
    const other = digitOf(runs, middle + 5 + one * 4, false)
    if (!found || !other) return null
    left += found.digit
    turned += found.turned ? "1" : "0"
    right += other.digit
  }
  if (half === 4) return isEan8(left + right) ? left + right : null
  const first = TURNED.indexOf(turned)
  const code = first < 0 ? "" : `${first}${left}${right}`
  return isEan13(code) ? code : null
}

/** An EAN-13, EAN-8 or UPC-A code in one line of a picture (its brightness, point by point), read either way round. */
export function readBarcodeLine(line: ArrayLike<number>): string | null {
  // As it is first; then sharper and sharper: how far out of focus the picture is, nobody knows beforehand.
  for (const near of [0, 1, 2, 3, 5, 8]) {
    const code = near * 24 > line.length ? null : readSharp(near ? sharpened(line, near) : line)
    if (code) return code
  }
  return null
}
function readSharp(line: ArrayLike<number>): string | null {
  const found = runsOf(line)
  if (!found) return null
  for (const back of [false, true]) {
    const runs = back ? [...found.widths].reverse() : found.widths
    const firstDark = (back ? found.dark === (found.widths.length % 2 === 1) : found.dark) ? 0 : 1
    for (let at = firstDark; at < runs.length - 42; at += 2) {
      const code = eanAt(runs, at, 6) ?? eanAt(runs, at, 4)
      if (code) return isUpcA(code.slice(1)) && code.startsWith("0") ? code.slice(1) : code
    }
  }
  return null
}

/** A code in a picture (four bytes a point, as a canvas gives it): several lines are read, and two of them must agree. */
export function readBarcodePicture(picture: { data: ArrayLike<number>; width: number; height: number }): string | null {
  const { data, width, height } = picture
  const seen = new Map<string, number>()
  const line = new Float64Array(width)
  for (const part of [0.5, 0.42, 0.58, 0.34, 0.66, 0.46, 0.54, 0.26, 0.74, 0.38, 0.62]) {
    const row = Math.min(height - 3, Math.max(2, Math.round(height * part))), rows = [row - 2, row - 1, row, row + 1, row + 2]
    for (let at = 0; at < width; at += 1) {
      let sum = 0
      for (const y of rows) { const point = (y * width + at) * 4; sum += data[point] * 0.3 + data[point + 1] * 0.59 + data[point + 2] * 0.11 }
      line[at] = sum / rows.length
    }
    const code = readBarcodeLine(line)
    if (!code) continue
    const times = (seen.get(code) ?? 0) + 1
    if (times === 2) return code
    seen.set(code, times)
  }
  return null
}
