/** Said in this tab when a request of an agent was decided: the «Sorğular» number in the menu is read again at once. */
export const MTM_REQUESTS_CHANGED = "mtm-requests-changed"
export function announceMtmRequestsChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(MTM_REQUESTS_CHANGED))
}
