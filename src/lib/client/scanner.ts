/**
 * A scanner on a page of the warehouse (ERP card 047e, rule B-612). To the browser it is a keyboard: it types the code
 * into whatever has the focus — the quantity of the line just added — and presses Enter. The code is read from any
 * place of the page, and the field gets back what stood in it before.
 */
import { createScanReader } from "@/lib/loyalty/till-scanner"

type Field = HTMLInputElement | HTMLTextAreaElement
const fieldOf = (target: EventTarget | null): Field | null => (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ? target : null)
/** Longer than this between two keys — another hand, another code. */
const PAUSE_MS = 120

function putBack(field: Field, value: string) {
  const proto = field instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(field, value)
  field.dispatchEvent(new Event("input", { bubbles: true }))
}

export function listenToScanner(onCode: (code: string) => void): () => void {
  const read = createScanReader()
  let before: { field: Field; value: string } | null = null
  let last = -Infinity
  const listen = (event: KeyboardEvent) => {
    if (event.timeStamp - last > PAUSE_MS) { const field = fieldOf(event.target); before = field ? { field, value: field.value } : null }
    last = event.timeStamp
    const { code, swallow } = read(event)
    if (swallow) { event.preventDefault(); event.stopPropagation() }
    if (!code) return
    if (before && before.field.isConnected && before.field.value !== before.value) putBack(before.field, before.value)
    // The next key begins another code, however soon it comes.
    before = null
    last = -Infinity
    onCode(code)
  }
  window.addEventListener("keydown", listen, true)
  return () => window.removeEventListener("keydown", listen, true)
}
