/**
 * Time was written, corrected, or a timer started or stopped — somewhere on
 * this page. The strip with the running timer and «Vaxtım» read again at once;
 * neither asks the server on a clock.
 */
export const TIME_CHANGED_EVENT = "leaddrive:task-time-changed"

export function announceTimeChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(TIME_CHANGED_EVENT))
}
