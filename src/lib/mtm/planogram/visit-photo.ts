/** Photos a field agent takes of a planogram's shelf during a visit. */

export const PHOTO_STAGES = ["BEFORE", "AFTER"] as const
export type PhotoStage = (typeof PHOTO_STAGES)[number]

/** Retakes included; the visit's ordinary photo limit is not spent on shelves. */
export const PHOTOS_PER_SHELF = 8
/** An answer or a photo that waited for coverage is still about that visit for so long. */
export const LATE_DAYS = 3
const DAY_MS = 86_400_000

export const tooLate = (visit: { checkOutAt: Date | null }, now = new Date()) => !!visit.checkOutAt && now.getTime() - visit.checkOutAt.getTime() > LATE_DAYS * DAY_MS

/**
 * A photo taken during a visit that is over by now. The moment is the phone's
 * own word, and a phone's clock may be some minutes off.
 */
export function madeDuringVisit(visit: { checkInAt: Date; checkOutAt: Date | null }, madeAt: Date, now = new Date()): boolean {
  const slack = 10 * 60_000
  const end = visit.checkOutAt ?? now
  return madeAt.getTime() >= visit.checkInAt.getTime() - slack && madeAt.getTime() <= end.getTime() + slack && !tooLate(visit, now)
}
