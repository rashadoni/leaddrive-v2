/**
 * The till's QR scanner and camera (owner 2026-12-13: «почему пишет, что камеру не может подключить… там сканер будет QR»).
 *
 * A USB or Bluetooth scanner is a keyboard to the browser: it types the code very fast and presses Enter. Two things
 * broke it at the till. It typed into whatever had the focus, so the cashier had to click the search field first. And
 * it presses the keys of a US keyboard, so with the computer set to Azerbaijani or Russian the card's code arrived in
 * other letters. The reader below listens to the whole page and takes the PHYSICAL keys, whatever language is on.
 */

/** The QR of a member's card (src/lib/loyalty/card-link.ts): `<accountId>.<version>.<mac>`. Complete only at its last character. */
const CARD_TOKEN = /^[A-Za-z0-9_-]{6,64}\.\d{1,6}\.[A-Za-z0-9_-]{22}$/
/** Between two characters of one code. A card's code is recognised by its shape, so a slow Bluetooth scanner may take longer. */
const TOKEN_GAP_MS = 120
/** A code without the card's shape (the 8 characters of the app's QR) is a scan only when no hand types so fast. */
const SHORT_CODE_GAP_MS = 50
const SHORT_CODE_MIN = 8
/** The Enter (or Tab) a scanner adds after the code: it must not press the button that happens to be focused. */
const SUFFIX_MS = 400

const SIGNS: Record<string, [string, string]> = {
  Minus: ["-", "_"],
  Period: [".", ">"],
  Slash: ["/", "?"],
  Semicolon: [";", ":"],
  Equal: ["=", "+"],
}

export type ScanKey = Pick<KeyboardEvent, "code" | "key" | "shiftKey" | "ctrlKey" | "altKey" | "metaKey" | "repeat" | "timeStamp">

/** The character this key has on the US keyboard scanners imitate; null for a key that is not part of a code. */
function scannedCharacter(event: ScanKey): string | null {
  if (!event.code) return event.key.length === 1 ? event.key : null
  const letter = /^Key([A-Z])$/.exec(event.code)
  // The shift key, not the resulting letter: Caps Lock turns the letters over, the scanner knows nothing of it.
  if (letter) return event.shiftKey ? letter[1] : letter[1].toLowerCase()
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(event.code)
  if (digit) return event.shiftKey && event.code.startsWith("Digit") ? null : digit[1]
  const sign = SIGNS[event.code]
  return sign ? sign[event.shiftKey ? 1 : 0] : null
}

/**
 * Feed every keydown of the page. `code` — a scan has just ended, this is what the QR says; `swallow` — the key belongs
 * to the scanner, not to the page. Everything else is a person typing and goes on as usual.
 */
export function createScanReader(): (event: ScanKey) => { code: string | null; swallow: boolean } {
  let text = ""
  let last = -Infinity
  let widest = 0
  let scannedAt = -Infinity
  const drop = () => {
    text = ""
    widest = 0
  }

  return (event) => {
    const at = event.timeStamp
    const nothing = { code: null, swallow: false }
    if (event.key === "Shift" || event.key === "CapsLock") return nothing
    if (event.repeat || event.ctrlKey || event.altKey || event.metaKey) {
      drop()
      return nothing
    }
    const gap = at - last
    if (gap > TOKEN_GAP_MS) drop()

    if (event.key === "Enter" || event.key === "Tab") {
      if (at - scannedAt <= SUFFIX_MS) {
        scannedAt = -Infinity
        return { code: null, swallow: true }
      }
      const code = text
      const scanned = code.length >= SHORT_CODE_MIN && Math.max(widest, gap) <= SHORT_CODE_GAP_MS
      drop()
      return scanned ? { code, swallow: true } : nothing
    }

    const character = scannedCharacter(event)
    if (character === null) {
      drop()
      return nothing
    }
    if (text) widest = Math.max(widest, gap)
    text += character
    last = at
    if (!CARD_TOKEN.test(text)) return nothing
    const code = text
    drop()
    scannedAt = at
    return { code, swallow: true }
  }
}

export type CameraProblem = "reload" | "denied" | "none" | "busy" | "unknown"

/**
 * Why the camera did not open. «reload» — this document was loaded by a page that may not use the camera (the sign-in
 * page): no permission helps, only loading the till again does.
 */
export function cameraProblem(error: unknown, documentAllowsCamera: boolean | undefined): CameraProblem {
  if (documentAllowsCamera === false) return "reload"
  switch ((error as { name?: unknown } | null)?.name) {
    case "NotAllowedError":
    case "SecurityError":
      return "denied"
    case "NotFoundError":
    case "OverconstrainedError":
      return "none"
    case "NotReadableError":
    case "AbortError":
      return "busy"
    default:
      return "unknown"
  }
}

/** What the browser says this document may do; undefined where it cannot say (Safari, Firefox) — not a «no». */
export function documentAllowsCamera(): boolean | undefined {
  try {
    const page = document as Document & {
      permissionsPolicy?: { allowsFeature(feature: string): boolean }
      featurePolicy?: { allowsFeature(feature: string): boolean }
    }
    return (page.permissionsPolicy ?? page.featurePolicy)?.allowsFeature("camera")
  } catch {
    return undefined
  }
}
