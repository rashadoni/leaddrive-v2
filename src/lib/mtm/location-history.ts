import { calculateDistance } from "@/lib/geo-utils"

export const LOCATION_HISTORY_DISTANCE_FORMULA = "haversine-driving-v2"
export const LOCATION_HISTORY_MAX_RAW_POINTS = 5_001
export const LOCATION_HISTORY_MAX_OUTPUT_POINTS = 1_500
/**
 * Longest window the history shows at once. Owner 2026-09-22: «these days»,
 * then: picking an earlier start must leave the end on today — a week back
 * from today is eight calendar days, so the window is two weeks.
 */
export const LOCATION_HISTORY_MAX_RANGE_DAYS = 14
/** Raw rows read for a window longer than a day; the map still gets the downsampled output. */
export const LOCATION_HISTORY_MAX_RAW_POINTS_RANGE = 20_001

export type HistoryLocationPoint = {
  id: string
  latitude: number
  longitude: number
  accuracy: number | null
  speed: number | null
  heading: number | null
  battery: number | null
  isMoving: boolean
  recordedAt: Date
  workdayId: string | null
}

export type HistoryVisit = {
  id: string
  customerId: string
  status: string
  checkInAt: Date
  checkOutAt: Date | null
  checkInLat: number | null
  checkInLng: number | null
  customer: {
    name: string
    address: string | null
    latitude: number | null
    longitude: number | null
  }
}

export type HistoryStop = {
  id: string
  startedAt: Date
  endedAt: Date
  durationSeconds: number
  latitude: number
  longitude: number
  pointCount: number
  averageAccuracy: number | null
  batteryStart: number | null
  batteryEnd: number | null
  connectivity: "ONLINE" | "OFFLINE_GAPS"
  visit: {
    id: string
    customerId: string
    customerName: string
    customerAddress: string | null
    status: string
    confirmed: true
  } | null
}

export type HistoryGap = {
  id: string
  startedAt: Date
  endedAt: Date
  durationSeconds: number
  reason: "TELEMETRY_GAP" | "WORKDAY_PAUSED"
  startLatitude: number
  startLongitude: number
  endLatitude: number
  endLongitude: number
  /**
   * A lost signal cut short by a break: one of its ends is the break's edge,
   * where no fix was taken. Its two places are the one fix it has, so no line
   * and no distance may be read off it.
   */
  besideBreak?: true
}

export type HistoryAnomaly = {
  id: string
  type: "IMPOSSIBLE_JUMP" | "LOW_ACCURACY" | "MISSING_SEGMENT"
  startedAt: Date
  endedAt: Date
  detail: {
    distanceMeters?: number
    speedKmh?: number
    accuracyMeters?: number
    durationSeconds?: number
  }
}

export type HistoryTimelineEvent = {
  id: string
  at: Date
  endedAt: Date | null
  kind:
    | "WORKDAY_START"
    | "WORKDAY_END"
    | "PLANNED_STOP"
    | "VISIT"
    | "STOP"
    | "TELEMETRY_GAP"
    | "WORKDAY_PAUSE"
    | "IMPOSSIBLE_JUMP"
    | "LOW_ACCURACY"
  source: "WORKDAY" | "PLAN" | "VISIT" | "GPS"
  label: string
  relatedId: string | null
  confirmed: boolean
}

function isFiniteCoordinate(point: HistoryLocationPoint): boolean {
  return Number.isFinite(point.latitude)
    && Number.isFinite(point.longitude)
    && Math.abs(point.latitude) <= 90
    && Math.abs(point.longitude) <= 180
}

export function prepareHistoryPoints(
  rows: HistoryLocationPoint[],
  maxAccuracyMeters: number,
): {
  points: HistoryLocationPoint[]
  rejectedByAccuracy: number
  rejectedInvalid: number
  duplicateCount: number
} {
  const sorted = [...rows].sort((a, b) =>
    a.recordedAt.getTime() - b.recordedAt.getTime() || a.id.localeCompare(b.id),
  )
  const seen = new Set<string>()
  const points: HistoryLocationPoint[] = []
  let rejectedByAccuracy = 0
  let rejectedInvalid = 0
  let duplicateCount = 0

  for (const point of sorted) {
    const fingerprint = `${point.recordedAt.toISOString()}:${point.latitude}:${point.longitude}`
    if (seen.has(fingerprint)) {
      duplicateCount += 1
      continue
    }
    seen.add(fingerprint)
    if (!isFiniteCoordinate(point)) {
      rejectedInvalid += 1
      continue
    }
    if (point.accuracy != null && point.accuracy > maxAccuracyMeters) {
      rejectedByAccuracy += 1
      continue
    }
    points.push(point)
  }

  return { points, rejectedByAccuracy, rejectedInvalid, duplicateCount }
}

/** Deterministic first/last-preserving downsampling for a safe map payload. */
export function downsampleHistoryPoints(
  points: HistoryLocationPoint[],
  limit: number,
): HistoryLocationPoint[] {
  if (points.length <= limit) return points
  if (limit <= 1) return points.slice(0, 1)
  const result: HistoryLocationPoint[] = []
  for (let index = 0; index < limit; index += 1) {
    const sourceIndex = Math.round(index * (points.length - 1) / (limit - 1))
    result.push(points[sourceIndex])
  }
  return result
}

export function calculateHistoryDistance(points: HistoryLocationPoint[]): number {
  let meters = 0
  for (let index = 1; index < points.length; index += 1) {
    meters += calculateDistance(
      points[index - 1].latitude,
      points[index - 1].longitude,
      points[index].latitude,
      points[index].longitude,
    )
  }
  return Math.round(meters)
}

/** A stretch of the day the agent put the workday on hold. */
export type HistoryPauseInterval = { startedAt: Date; endedAt: Date | null }

type Span = { from: number; to: number }

const lengthSeconds = (span: Span) => Math.floor((span.to - span.from) / 1_000)

/** The breaks that are over, in time order; two that overlap or touch are one. */
function finishedBreaks(pauses: readonly HistoryPauseInterval[]): Span[] {
  const spans = pauses
    .flatMap((pause) => pause.endedAt ? [{ from: pause.startedAt.getTime(), to: pause.endedAt.getTime() }] : [])
    .filter((span) => span.to > span.from)
    .sort((a, b) => a.from - b.from)
  const merged: Span[] = []
  for (const span of spans) {
    const last = merged.at(-1)
    if (last && span.from <= last.to) last.to = Math.max(last.to, span.to)
    else merged.push({ ...span })
  }
  return merged
}

/** What is left of `span` outside the breaks (in time order, not overlapping). */
function outsideBreaks(span: Span, breaks: readonly Span[]): Span[] {
  const pieces: Span[] = []
  let from = span.from
  for (const pause of breaks) {
    if (pause.to <= from || pause.from >= span.to) continue
    if (pause.from > from) pieces.push({ from, to: pause.from })
    from = pause.to
  }
  if (from < span.to) pieces.push({ from, to: span.to })
  return pieces
}

/** True when the employee was on a break at some moment between two fixes. */
export function isHistoryBreakBetween(earlier: Date, later: Date, pauses: readonly HistoryPauseInterval[]): boolean {
  return pauses.some((pause) => pause.startedAt < later && (pause.endedAt === null || pause.endedAt > earlier))
}

/**
 * The fixes without the ones taken during a break. A break is the employee's
 * own time: where he spent it is told to nobody. Such fixes are refused since
 * 2026-10-11, but the days before it still hold them. The edges are work, as
 * for isDuringMtmWorkdayPause.
 */
export function withoutBreakPoints<T extends { recordedAt: Date }>(points: readonly T[], pauses: readonly HistoryPauseInterval[]): T[] {
  return points.filter((point) => !pauses.some((pause) =>
    point.recordedAt > pause.startedAt && (pause.endedAt === null || point.recordedAt < pause.endedAt)))
}

/**
 * Why the phone was silent decides what the day's card says. A pause the
 * agent pressed themselves is not a telemetry failure: calling it one accuses
 * him of a lost signal over an ordinary lunch, and a real outage no longer
 * stands out.
 *
 * A break is told by the workday's journal, not by the silence: every break
 * that is over is a gap of its own, however short, from the second of
 * «Перерыв» to the second of «Продолжить». Until 2026-12-25 a break had to be
 * guessed — a silence over the threshold, nine tenths of it one pause — so a
 * 30-minute lunch whose first fix came five minutes late was «Нет данных», a
 * four-minute break was a drive, and a break after the day's last fix was
 * nothing at all.
 *
 * What remains of a silence outside the breaks is work without a fix, and is
 * a lost signal only when that stretch alone is over the threshold. A break
 * still running has no end yet and is not a gap; a day without a fix has none.
 */
export function detectHistoryGaps(
  points: HistoryLocationPoint[],
  gapThresholdSeconds: number,
  pauses: readonly HistoryPauseInterval[] = [],
): HistoryGap[] {
  const first = points[0]
  const last = points.at(-1)
  if (!first || !last) return []
  const breaks = finishedBreaks(pauses)
  const gaps: HistoryGap[] = []
  const add = (id: string, span: Span, reason: HistoryGap["reason"], start: HistoryLocationPoint, end: HistoryLocationPoint, besideBreak = false) => {
    gaps.push({
      id,
      startedAt: new Date(span.from),
      endedAt: new Date(span.to),
      durationSeconds: lengthSeconds(span),
      reason,
      startLatitude: start.latitude,
      startLongitude: start.longitude,
      endLatitude: end.latitude,
      endLongitude: end.longitude,
      ...(besideBreak ? { besideBreak: true as const } : {}),
    })
  }

  for (const pause of breaks) {
    const before = points.findLast((point) => point.recordedAt.getTime() <= pause.from)
    const after = points.find((point) => point.recordedAt.getTime() >= pause.to)
    add(`break-${pause.from}`, pause, "WORKDAY_PAUSED", before ?? after ?? first, after ?? before ?? last)
  }

  const silence = (span: Span, before: HistoryLocationPoint, after: HistoryLocationPoint) => {
    const id = `gap-${before.id}-${after.id}`
    const interrupted = breaks.some((pause) => pause.from < span.to && pause.to > span.from)
    if (!interrupted) {
      if (lengthSeconds(span) > gapThresholdSeconds) add(id, span, "TELEMETRY_GAP", before, after)
      return
    }
    outsideBreaks(span, breaks).forEach((piece, index) => {
      if (lengthSeconds(piece) <= gapThresholdSeconds) return
      // Where he was at the break's edge no fix says: the piece has one fix,
      // the one after the silence for its last piece, else the one before.
      const fix = piece.to === span.to ? after : before
      add(`${id}-${index}`, piece, "TELEMETRY_GAP", fix, fix, true)
    })
  }
  const firstAt = first.recordedAt.getTime()
  const lastAt = last.recordedAt.getTime()
  // Between a break and the day's first or last fix: also work without a fix.
  if (breaks.length && breaks[0].from < firstAt) silence({ from: breaks[0].from, to: firstAt }, first, first)
  for (let index = 1; index < points.length; index += 1) {
    const before = points[index - 1]
    const after = points[index]
    silence({ from: before.recordedAt.getTime(), to: after.recordedAt.getTime() }, before, after)
  }
  const lastBreak = breaks.at(-1)
  if (lastBreak && lastBreak.to > lastAt) silence({ from: lastAt, to: lastBreak.to }, last, last)
  return gaps.sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime() || a.id.localeCompare(b.id))
}

export function detectHistoryAnomalies(input: {
  acceptedPoints: HistoryLocationPoint[]
  rawPoints: HistoryLocationPoint[]
  gaps: HistoryGap[]
  maxAccuracyMeters: number
  impossibleSpeedKmh: number
}): HistoryAnomaly[] {
  // A paused workday explains itself; only unexplained silence is an anomaly.
  const anomalies: HistoryAnomaly[] = input.gaps.filter((gap) => gap.reason === "TELEMETRY_GAP").map((gap) => ({
    id: `missing-${gap.id}`,
    type: "MISSING_SEGMENT",
    startedAt: gap.startedAt,
    endedAt: gap.endedAt,
    detail: { durationSeconds: gap.durationSeconds },
  }))

  for (let index = 1; index < input.acceptedPoints.length; index += 1) {
    const previous = input.acceptedPoints[index - 1]
    const current = input.acceptedPoints[index]
    const elapsedSeconds = (current.recordedAt.getTime() - previous.recordedAt.getTime()) / 1_000
    if (elapsedSeconds <= 0) continue
    const distanceMeters = calculateDistance(
      previous.latitude,
      previous.longitude,
      current.latitude,
      current.longitude,
    )
    const speedKmh = distanceMeters / elapsedSeconds * 3.6
    if (speedKmh > input.impossibleSpeedKmh) {
      anomalies.push({
        id: `jump-${previous.id}-${current.id}`,
        type: "IMPOSSIBLE_JUMP",
        startedAt: previous.recordedAt,
        endedAt: current.recordedAt,
        detail: {
          distanceMeters: Math.round(distanceMeters),
          speedKmh: Math.round(speedKmh * 10) / 10,
        },
      })
    }
  }

  for (const point of input.rawPoints) {
    if (point.accuracy != null && point.accuracy > input.maxAccuracyMeters) {
      anomalies.push({
        id: `accuracy-${point.id}`,
        type: "LOW_ACCURACY",
        startedAt: point.recordedAt,
        endedAt: point.recordedAt,
        detail: { accuracyMeters: point.accuracy },
      })
    }
  }

  return anomalies.sort((a, b) =>
    a.startedAt.getTime() - b.startedAt.getTime()
    || a.type.localeCompare(b.type)
    || a.id.localeCompare(b.id),
  )
}

function visitOverlapsStop(visit: HistoryVisit, startedAt: Date, endedAt: Date): boolean {
  const visitEnd = visit.checkOutAt ?? visit.checkInAt
  return visit.checkInAt <= endedAt && visitEnd >= startedAt
}

function confirmedVisitForStop(
  visits: HistoryVisit[],
  startedAt: Date,
  endedAt: Date,
): HistoryStop["visit"] {
  const visit = visits.find((candidate) => visitOverlapsStop(candidate, startedAt, endedAt))
  if (!visit) return null
  return {
    id: visit.id,
    customerId: visit.customerId,
    customerName: visit.customer.name,
    customerAddress: visit.customer.address,
    status: visit.status,
    confirmed: true,
  }
}

export function detectHistoryStops(input: {
  points: HistoryLocationPoint[]
  visits: HistoryVisit[]
  radiusMeters: number
  minimumSeconds: number
  offlineThresholdSeconds: number
  /** The day's breaks: a stop ends where one begins, so none tells where he spent it. */
  pauses?: readonly HistoryPauseInterval[]
}): HistoryStop[] {
  const pauses = input.pauses ?? []
  const { points, visits, radiusMeters, minimumSeconds, offlineThresholdSeconds } = input
  const stops: HistoryStop[] = []
  let startIndex = 0

  while (startIndex < points.length) {
    const anchor = points[startIndex]
    let endIndex = startIndex
    while (
      endIndex + 1 < points.length
      && !isHistoryBreakBetween(points[endIndex].recordedAt, points[endIndex + 1].recordedAt, pauses)
      && calculateDistance(
        anchor.latitude,
        anchor.longitude,
        points[endIndex + 1].latitude,
        points[endIndex + 1].longitude,
      ) <= radiusMeters
    ) {
      endIndex += 1
    }

    const endedAt = points[endIndex].recordedAt
    const durationSeconds = Math.floor((endedAt.getTime() - anchor.recordedAt.getTime()) / 1_000)
    if (endIndex > startIndex && durationSeconds >= minimumSeconds) {
      const cluster = points.slice(startIndex, endIndex + 1)
      const accuracies = cluster.flatMap((point) => point.accuracy == null ? [] : [point.accuracy])
      const batteries = cluster.flatMap((point) => point.battery == null ? [] : [point.battery])
      const hasOfflineGap = cluster.some((point, index) =>
        index > 0
        && point.recordedAt.getTime() - cluster[index - 1].recordedAt.getTime() > offlineThresholdSeconds * 1_000,
      )
      // A visit still open has no check-out to overlap: at the same place
      // after a break it goes on, it is not a stop without a visit.
      const previous = stops.at(-1)
      const goesOn = previous?.visit
        && isHistoryBreakBetween(previous.endedAt, anchor.recordedAt, pauses)
        && calculateDistance(previous.latitude, previous.longitude, anchor.latitude, anchor.longitude) <= radiusMeters
        && visits.some((visit) => visit.id === previous.visit?.id && visit.checkOutAt == null)
        ? previous.visit
        : null
      stops.push({
        id: `stop-${anchor.id}-${points[endIndex].id}`,
        startedAt: anchor.recordedAt,
        endedAt,
        durationSeconds,
        latitude: cluster.reduce((sum, point) => sum + point.latitude, 0) / cluster.length,
        longitude: cluster.reduce((sum, point) => sum + point.longitude, 0) / cluster.length,
        pointCount: cluster.length,
        averageAccuracy: accuracies.length
          ? Math.round(accuracies.reduce((sum, value) => sum + value, 0) / accuracies.length * 10) / 10
          : null,
        batteryStart: batteries[0] ?? null,
        batteryEnd: batteries.at(-1) ?? null,
        connectivity: hasOfflineGap ? "OFFLINE_GAPS" : "ONLINE",
        visit: confirmedVisitForStop(visits, anchor.recordedAt, endedAt) ?? goesOn,
      })
      startIndex = endIndex + 1
      continue
    }
    startIndex += 1
  }

  return stops
}

const TIMELINE_PRIORITY: Record<HistoryTimelineEvent["kind"], number> = {
  WORKDAY_START: 10,
  PLANNED_STOP: 20,
  VISIT: 30,
  STOP: 40,
  TELEMETRY_GAP: 50,
  WORKDAY_PAUSE: 50,
  IMPOSSIBLE_JUMP: 60,
  LOW_ACCURACY: 70,
  WORKDAY_END: 80,
}

export function buildHistoryTimeline(input: {
  workday: { id: string; startedAt: Date; completedAt: Date | null } | null
  plannedStops: Array<{ id: string; plannedTime: Date | null; label: string }>
  visits: HistoryVisit[]
  stops: HistoryStop[]
  gaps: HistoryGap[]
  anomalies: HistoryAnomaly[]
}): HistoryTimelineEvent[] {
  const events: HistoryTimelineEvent[] = []
  if (input.workday) {
    events.push({
      id: `workday-start-${input.workday.id}`,
      at: input.workday.startedAt,
      endedAt: null,
      kind: "WORKDAY_START",
      source: "WORKDAY",
      label: "workday_start",
      relatedId: input.workday.id,
      confirmed: true,
    })
    if (input.workday.completedAt) {
      events.push({
        id: `workday-end-${input.workday.id}`,
        at: input.workday.completedAt,
        endedAt: null,
        kind: "WORKDAY_END",
        source: "WORKDAY",
        label: "workday_end",
        relatedId: input.workday.id,
        confirmed: true,
      })
    }
  }
  for (const stop of input.plannedStops) {
    if (!stop.plannedTime) continue
    events.push({
      id: `plan-${stop.id}`,
      at: stop.plannedTime,
      endedAt: null,
      kind: "PLANNED_STOP",
      source: "PLAN",
      label: stop.label,
      relatedId: stop.id,
      confirmed: false,
    })
  }
  for (const visit of input.visits) {
    events.push({
      id: `visit-${visit.id}`,
      at: visit.checkInAt,
      endedAt: visit.checkOutAt,
      kind: "VISIT",
      source: "VISIT",
      label: visit.customer.name,
      relatedId: visit.id,
      confirmed: true,
    })
  }
  for (const stop of input.stops) {
    events.push({
      id: stop.id,
      at: stop.startedAt,
      endedAt: stop.endedAt,
      kind: "STOP",
      source: "GPS",
      label: stop.visit?.customerName ?? "gps_stop",
      relatedId: stop.visit?.id ?? null,
      confirmed: Boolean(stop.visit),
    })
  }
  for (const gap of input.gaps) {
    const paused = gap.reason === "WORKDAY_PAUSED"
    events.push({
      id: gap.id,
      at: gap.startedAt,
      endedAt: gap.endedAt,
      kind: paused ? "WORKDAY_PAUSE" : "TELEMETRY_GAP",
      source: paused ? "WORKDAY" : "GPS",
      label: paused ? "workday_pause" : "telemetry_gap",
      relatedId: null,
      confirmed: true,
    })
  }
  for (const anomaly of input.anomalies) {
    if (anomaly.type === "MISSING_SEGMENT") continue // represented by its gap event
    events.push({
      id: anomaly.id,
      at: anomaly.startedAt,
      endedAt: anomaly.endedAt,
      kind: anomaly.type,
      source: "GPS",
      label: anomaly.type.toLowerCase(),
      relatedId: null,
      confirmed: true,
    })
  }
  return events.sort((a, b) =>
    a.at.getTime() - b.at.getTime()
    || TIMELINE_PRIORITY[a.kind] - TIMELINE_PRIORITY[b.kind]
    || a.id.localeCompare(b.id),
  )
}

function csvCell(value: unknown): string {
  const text = value == null ? "" : String(value)
  return `"${text.replaceAll("\"", "\"\"")}"`
}

export function buildHistoryCsv(input: {
  agentName: string
  timezone: string
  date: string
  distanceMeters: number | null
  timeline: HistoryTimelineEvent[]
}): string {
  const rows: unknown[][] = [
    ["Agent", input.agentName],
    ["Date", input.date],
    ["Timezone", input.timezone],
    ["Distance meters", input.distanceMeters ?? "not_calculated"],
    [],
    ["Timestamp UTC", "End UTC", "Source", "Kind", "Label", "Confirmed", "Related ID"],
    ...input.timeline.map((event) => [
      event.at.toISOString(),
      event.endedAt?.toISOString() ?? "",
      event.source,
      event.kind,
      event.label,
      event.confirmed ? "yes" : "no",
      event.relatedId ?? "",
    ]),
  ]
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`
}
