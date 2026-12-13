/** The till's scanner and camera (owner 2026-12-13): what is a scan, what is a person typing, why the camera is shut. */
import { describe, expect, it } from "vitest"
import { cameraProblem, createScanReader, type ScanKey } from "@/lib/loyalty/till-scanner"

// Invented: an account, its link version and a signature of the right length.
const CARD = ["cmx7Wq-4p_0001w", "12", "Ab-dEfGhIjKl_nOpQrStUw"].join(".")
const CYRILLIC: Record<string, string> = { KeyC: "с", KeyM: "ь", KeyX: "ч", KeyW: "ц", KeyQ: "й", Period: "ю" }

/** A US-keyboard scanner's key for a character; `layout` is what the computer's own language makes of that key. */
function keyOf(character: string, layout: Record<string, string> = {}): Pick<ScanKey, "code" | "key" | "shiftKey"> {
  const code = /[a-z]/i.test(character) ? `Key${character.toUpperCase()}` : /\d/.test(character) ? `Digit${character}` : character === "." ? "Period" : "Minus"
  return { code, key: layout[code] ?? character, shiftKey: /[A-Z_]/.test(character) }
}

function feed(text: string, gap: number, options: { layout?: Record<string, string>; end?: "Enter" | null; endGap?: number } = {}) {
  const read = createScanReader()
  const codes: string[] = []
  let at = 1000
  let swallowedEnd = false
  const base = { ctrlKey: false, altKey: false, metaKey: false, repeat: false }
  for (const character of text) {
    at += gap
    const result = read({ ...base, ...keyOf(character, options.layout), timeStamp: at })
    if (result.code) codes.push(result.code)
  }
  if (options.end !== null) {
    at += options.endGap ?? gap
    const result = read({ ...base, code: "Enter", key: "Enter", shiftKey: false, timeStamp: at })
    if (result.code) codes.push(result.code)
    swallowedEnd = result.swallow
  }
  return { codes, swallowedEnd }
}

describe("the till's scanner", () => {
  it("reads a member's card once and keeps the scanner's Enter from the page", () => {
    expect(feed(CARD, 5)).toEqual({ codes: [CARD], swallowedEnd: true })
  })

  it("reads it without an Enter, and from a slow Bluetooth scanner", () => {
    expect(feed(CARD, 5, { end: null }).codes).toEqual([CARD])
    expect(feed(CARD, 90).codes).toEqual([CARD])
  })

  it("reads the same code with the computer set to another language", () => {
    expect(feed(CARD, 5, { layout: CYRILLIC }).codes).toEqual([CARD])
    // Azerbaijani Latin: «w» is «ü», the dot is «ş».
    expect(feed(CARD, 5, { layout: { KeyW: "ü", Period: "ş" } }).codes).toEqual([CARD])
  })

  it("reads the 8 characters of the app's QR", () => {
    expect(feed("7Q4KD2XA", 8)).toEqual({ codes: ["7Q4KD2XA"], swallowedEnd: true })
  })

  it("leaves a person's typing and their Enter alone", () => {
    for (const typed of ["7Q4KD2XA", "0501234567", "KOFE10"]) expect(feed(typed, 130)).toEqual({ codes: [], swallowedEnd: false })
    // A fast hand, then Enter after a look at the screen; and a short code however fast.
    expect(feed("0501234567", 40, { endGap: 300 })).toEqual({ codes: [], swallowedEnd: false })
    expect(feed("482915", 5)).toEqual({ codes: [], swallowedEnd: false })
  })
})

describe("why the camera did not open", () => {
  it("tells a page that must be loaded again from a person's refusal", () => {
    const refused = { name: "NotAllowedError" }
    expect(cameraProblem(refused, false)).toBe("reload")
    expect(cameraProblem(refused, true)).toBe("denied")
    // Safari and Firefox do not say what the page may do.
    expect(cameraProblem(refused, undefined)).toBe("denied")
    expect(cameraProblem({ name: "NotFoundError" }, true)).toBe("none")
    expect(cameraProblem({ name: "NotReadableError" }, true)).toBe("busy")
    expect(cameraProblem(new Error("x"), true)).toBe("unknown")
  })
})
