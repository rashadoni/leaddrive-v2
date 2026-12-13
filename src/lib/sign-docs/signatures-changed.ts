/** Said in this tab when a document was sent, signed, reminded about or taken back: the menu's number is read again at once. */
export const SIGNATURES_CHANGED = "signatures-changed"
export function announceSignaturesChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(SIGNATURES_CHANGED))
}
