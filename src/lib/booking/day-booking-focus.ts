/**
 * Which service and which people the day on «Görüşlər» speaks for.
 *
 * The day shows one service's free time — the filter's, or the first a client
 * can book. While «Müştərini yaz» is open the person is booking a service of
 * their own choosing, and until 2026-12-02 the day did not know which: a
 * 45-minute haircut was drawn as a two-hour block because the day's service
 * was a two-hour make-up lesson, «Yazılışdan əvvəl» listed the make-up lesson,
 * and the block turned red over a colleague's client although the master who
 * takes haircuts was free. Found while filming the help video.
 *
 * So the open form wins: its service, its person, its length. Pure — the
 * workspace passes in what it has.
 */

/** What the open «Müştərini yaz» form has chosen («» host — anyone free). */
export interface DayBookingChoice {
  pageId: string
  hostId: string
  /** The service's length, null until the form has loaded it. */
  durationMinutes: number | null
}

interface DayPage {
  id: string
  hostIds: string[]
}

export interface DayBookingFocus<P> {
  /** The service whose free time, name and length the day shows. */
  page: P | null
  /** Who takes the meeting being booked; «» — anyone free. */
  hostId: string
  /**
   * Whose meetings can be in the way: the person named, or everyone active
   * who gives the service. Empty when no service is known.
   */
  clashHostIds: string[]
  /** The length the form knows; null — take the day's own. */
  minutes: number | null
}

export function dayBookingFocus<P extends DayPage>(input: {
  /** Services a client could book right now. */
  pages: P[]
  /** The open form's choice; null when no form is open. */
  choice: DayBookingChoice | null
  /** The day's service filter, «» for none. */
  railPageId: string
  /** The day's person chip, «» for the whole team. */
  railHostId: string
  /** People who take bookings at all. */
  activeHostIds: string[]
}): DayBookingFocus<P> {
  const { pages, choice, railPageId, railHostId, activeHostIds } = input
  const page = (choice ? pages.find((item) => item.id === choice.pageId) : undefined)
    ?? pages.find((item) => item.id === railPageId)
    ?? pages[0]
    ?? null
  const hostId = choice ? choice.hostId : railHostId
  const clashHostIds = hostId
    ? [hostId]
    : (page?.hostIds ?? []).filter((id) => activeHostIds.includes(id))
  return { page, hostId, clashHostIds, minutes: choice?.durationMinutes ?? null }
}
