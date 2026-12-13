/** Said in this tab when a request was sent, decided, asked about, answered or taken back: the menu's number is read again at once. */
export const REQUESTS_CHANGED = "requests-changed"
export function announceRequestsChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(REQUESTS_CHANGED))
}
