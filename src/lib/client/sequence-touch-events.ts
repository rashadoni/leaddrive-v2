/**
 * A touch was closed, snoozed or a sequence started/stopped in this tab — the menu's number beside
 * «Сценарии продаж» reads its count again at once instead of waiting for its next read.
 */
export const SEQUENCE_TOUCHES_CHANGED = "sequence-touches-changed"

export function announceSequenceTouchesChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(SEQUENCE_TOUCHES_CHANGED))
}
