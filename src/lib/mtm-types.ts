/**
 * Shared MTM front-end types.
 *
 * Two pages historically each declared their own `AgentLocation` interface
 * with slightly different fields, which TypeScript reads as nominally
 * unrelated types ("Two different types with this name exist, but they
 * are unrelated") — F-38, introduced in the F-24 Leaflet rewrite.
 *
 * Single source of truth lives here. `LiveMapAgent` is the live-map
 * component's prop shape; `MtmDashboardAgent` is the dashboard's view
 * model (adds routeCompletion). Component-side fields stay optional to
 * tolerate sparse rows from older mtm_agent_locations entries.
 */

export type MtmGpsFreshness = "ONLINE" | "DELAYED" | "STALE" | "NO_LOCATION"
export type MtmCoordinateFreshness = Exclude<MtmGpsFreshness, "NO_LOCATION">

export interface MtmLiveMapFreshnessThresholds {
  onlineSeconds: number
  delayedSeconds: number
}

export interface MtmLiveMapContract {
  scope: "TEAM_OR_REGION" | "ORGANIZATION"
  today: string
  timezone: string
  maxRosterSize: number
  returnedAgents: number
  rosterTruncated: boolean
  markerCount: number
  workforceEnabled: boolean
  generatedAt: string
  polling: { minimumIntervalSeconds: number }
  freshnessThresholds: MtmLiveMapFreshnessThresholds
  maxAccuracyMeters: number
  /** The organization's check-in radius, for clients without one of their own. */
  geofenceRadiusMeters?: number
  /**
   * «Ссылка на местоположение» in an employee's card. Present only while the
   * organization has the links switched on and this viewer is let in to them;
   * `canWrite` — he may make and revoke one. Absent: the block is not drawn.
   */
  shareLinks?: { canWrite: boolean }
}

export interface LiveMapAgent {
  agentId: string
  name: string
  isOnline: boolean
  fieldStatus?: string
  latitude: number
  longitude: number
  accuracy?: number | null
  speed?: number | null
  /** The phone's course, degrees clockwise from north; 0 is north. */
  heading?: number | null
  battery?: number | null
  recordedAt: string
  freshness: MtmCoordinateFreshness
  /** Since when he has not moved, outside a visit. Only with STOPPED, and only where tracking was unbroken. */
  stationarySince?: string | null
  workdayState: "ACTIVE" | "PAUSED" | "CLOSED" | "NOT_STARTED"
  teamId?: string | null
  teamName?: string | null
  /** Whom the employee reports to, as his card says («Руководитель»). */
  managerId?: string | null
  managerName?: string | null
  /**
   * The labels a manager put on the card, and the key of the colour he gave
   * the employee on the map (src/lib/mtm/agent-tags.ts). The managers' own
   * notes about the person: empty for whoever is not given them — an
   * integration key, and the viewer's own row.
   */
  tags?: string[]
  mapColor?: string | null
  /** Optional — dashboard passes it for the route-completion ring overlay. */
  routeCompletion?: number
}

/** The next stop of an employee's day, as the live map is told it. */
export interface MtmLiveNextStop {
  pointId: string
  routeId: string
  customerName: string | null
  plannedTime: string | null
  /** When he arrives by the roads; null when the roads gave no answer or he is not on his way. */
  arrivesAt: string | null
  metersLeft: number | null
  /** Minutes past the planned time, beyond the tolerance. A stop without a planned time is never late. */
  lateMinutes: number | null
}

export interface MtmDashboardAgent extends Omit<LiveMapAgent, "latitude" | "longitude" | "recordedAt" | "freshness"> {
  /** The number to call him on: the work one, else the card's. Given to a person at a browser only. */
  phone?: string | null
  fieldStatus: string
  routeCompletion: number
  freshness: MtmGpsFreshness
  // Dashboard rows can be missing GPS when an agent has no recent ping.
  latitude?: number
  longitude?: number
  recordedAt?: string
  locationState: "AVAILABLE" | "NO_LOCATION_REPORTED" | "PERMISSION_NOT_GRANTED"
  lastSeenAt?: string | null
  workdayDate?: string | null
  workdayStartedAt?: string | null
  /**
   * Where the day was started: the workday's first GPS fix, if it came within
   * twenty minutes of «Начать день» (src/lib/mtm/workday-start-place.ts).
   * Null when nothing says it.
   */
  workdayStartPlace?: { latitude: number; longitude: number; accuracy: number | null; recordedAt: string } | null
  workdayCarryover?: boolean
  /** When the break he is on began — only while the workday is paused. */
  workdayPausedAt?: string | null
  /**
   * Seconds of break already over in this workday, as the workday row adds
   * them up. It grows each time a break ends, so the page knows a break lay
   * between two positions even when none of its answers fell inside it (the
   * live map's tail is never drawn across one). Workforce tenants only.
   */
  workdayPausedSeconds?: number | null
  /** When the workday was closed — only once it is. */
  workdayCompletedAt?: string | null
  /** When the visit the agent is in was opened — it may be an earlier day. Only with CHECKED_IN. */
  openVisitSince?: string | null
  /** At whom that visit is. Only with CHECKED_IN. */
  openVisitCustomer?: string | null
  /** Since when he has not moved, outside a visit. With STOPPED, or LATE while standing; only where tracking was unbroken. */
  stationarySince?: string | null
  /** With LATE: the route was not begun in time, or the next stop is reached later than planned. */
  lateReason?: "NOT_STARTED" | "NEXT_STOP" | null
  /** Where he goes next (src/lib/mtm/live-next-stop.ts). Null — nothing is left today. */
  nextStop?: MtmLiveNextStop | null
  /** Stops visited and stops in all of today's routes that count; 0 of 0 = no route. */
  routeVisited?: number
  routeTotal?: number
  /**
   * Metres to the point the dispatcher picked on the live map. Set by the
   * page, never by the API: `null` — a point is picked but this employee has
   * no coordinate to measure from; absent — no point is picked.
   */
  distanceMeters?: number | null
}

export interface LiveMapViewportBounds {
  north: number
  south: number
  east: number
  west: number
}

export const LIVE_MAP_MAX_RENDERED_AGENTS = 120

const FALLBACK_FRESHNESS_THRESHOLDS: MtmLiveMapFreshnessThresholds = {
  onlineSeconds: 300,
  delayedSeconds: 600,
}

function record(value: unknown): Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null
}

/** Fail closed when an older or malformed response omits the live-map contract. */
export function parseMtmLiveMapContract(value: unknown): MtmLiveMapContract | null {
  const input = record(value)
  const polling = record(input.polling)
  const thresholds = record(input.freshnessThresholds)
  const onlineSeconds = finiteNumber(thresholds.onlineSeconds)
  const delayedSeconds = finiteNumber(thresholds.delayedSeconds)
  const minimumIntervalSeconds = finiteNumber(polling.minimumIntervalSeconds)
  const maxRosterSize = finiteNumber(input.maxRosterSize)
  const returnedAgents = finiteNumber(input.returnedAgents)
  const markerCount = finiteNumber(input.markerCount)
  const maxAccuracyMeters = finiteNumber(input.maxAccuracyMeters)
  const geofenceRadiusMeters = finiteNumber(input.geofenceRadiusMeters)
  const shareLinks = record(input.shareLinks)
  const generatedAt = typeof input.generatedAt === "string" ? input.generatedAt : ""
  const today = typeof input.today === "string" ? input.today : ""
  const timezone = typeof input.timezone === "string" ? input.timezone : ""
  const rosterTruncated = typeof input.rosterTruncated === "boolean" ? input.rosterTruncated : null
  // Old cached responses came from the bundled MTM product where Workforce
  // was always present. New Routes-only responses state the split explicitly.
  const workforceEnabled = typeof input.workforceEnabled === "boolean" ? input.workforceEnabled : true
  const scope = input.scope

  if ((scope !== "TEAM_OR_REGION" && scope !== "ORGANIZATION") ||
      !/^\d{4}-\d{2}-\d{2}$/.test(today) ||
      !timezone ||
      !generatedAt || !Number.isFinite(Date.parse(generatedAt)) ||
      rosterTruncated == null ||
      maxRosterSize == null || maxRosterSize < 1 ||
      returnedAgents == null || returnedAgents < 0 || returnedAgents > maxRosterSize ||
      markerCount == null || markerCount < 0 || markerCount > returnedAgents ||
      maxAccuracyMeters == null || maxAccuracyMeters < 0 ||
      minimumIntervalSeconds == null || minimumIntervalSeconds < 1 ||
      onlineSeconds == null || onlineSeconds < 1 ||
      delayedSeconds == null || delayedSeconds < onlineSeconds) {
    return null
  }

  return {
    scope,
    today,
    timezone,
    maxRosterSize,
    returnedAgents,
    rosterTruncated,
    markerCount,
    workforceEnabled,
    generatedAt,
    polling: { minimumIntervalSeconds },
    freshnessThresholds: { onlineSeconds, delayedSeconds },
    maxAccuracyMeters,
    // Optional: an answer cached before the field existed has none, and the
    // zones then fall back to each client's own radius.
    ...(geofenceRadiusMeters != null && geofenceRadiusMeters > 0 ? { geofenceRadiusMeters } : {}),
    // Optional, and closed by default: the block that lets a manager show an
    // employee's position to an outsider is drawn only on the server's exact
    // word. An answer without the field, or with anything but a boolean in
    // it, is an organization that has the links switched off.
    ...(typeof shareLinks.canWrite === "boolean" ? { shareLinks: { canWrite: shareLinks.canWrite } } : {}),
  }
}

export function liveMapIdentityKey(organizationId: string, viewerId: string): string {
  if (!organizationId || !viewerId) return ""
  return `${encodeURIComponent(organizationId)}::${encodeURIComponent(viewerId)}`
}

/** Agent portion of the IndexedDB key; the route date remains a separate key segment. */
export function liveMapRouteCacheScopeKey(
  organizationId: string,
  viewerId: string,
  agentId: string,
): string {
  const identity = liveMapIdentityKey(organizationId, viewerId)
  return identity && agentId ? `${identity}::${encodeURIComponent(agentId)}` : ""
}

function normalizedThresholds(
  value: MtmLiveMapFreshnessThresholds | null | undefined,
): MtmLiveMapFreshnessThresholds {
  if (!value || !Number.isFinite(value.onlineSeconds) || value.onlineSeconds < 1 ||
      !Number.isFinite(value.delayedSeconds) || value.delayedSeconds < value.onlineSeconds) {
    return FALLBACK_FRESHNESS_THRESHOLDS
  }
  return value
}

/**
 * Re-evaluate GPS freshness from the coordinate timestamp on the client.
 * Server state is a lower bound: a delayed/stale coordinate is never upgraded
 * because of clock skew, while an old successful response continues to age
 * after a polling/network failure.
 */
export function presentMtmGpsFreshness(
  serverFreshness: MtmGpsFreshness,
  recordedAt: string | null | undefined,
  thresholds: MtmLiveMapFreshnessThresholds | null | undefined,
  nowMs: number,
): MtmGpsFreshness {
  if (serverFreshness === "NO_LOCATION") return "NO_LOCATION"
  const recordedAtMs = recordedAt ? Date.parse(recordedAt) : Number.NaN
  if (!Number.isFinite(recordedAtMs)) return "STALE"
  const policy = normalizedThresholds(thresholds)
  const ageMs = Math.max(0, nowMs - recordedAtMs)
  const calculated: MtmCoordinateFreshness = ageMs <= policy.onlineSeconds * 1_000
    ? "ONLINE"
    : ageMs <= policy.delayedSeconds * 1_000
      ? "DELAYED"
      : "STALE"
  const rank: Record<MtmCoordinateFreshness, number> = { ONLINE: 0, DELAYED: 1, STALE: 2 }
  return rank[serverFreshness] > rank[calculated] ? serverFreshness : calculated
}

/**
 * Longer than this without a trustworthy still point, and nobody knows
 * whether he stood: «стоит N минут» is neither kept nor shown across such a
 * silence (the rules are in src/lib/mtm/stationary-anchor.ts).
 */
export const MTM_STATIONARY_MAX_SILENCE_MS = 10 * 60 * 1000

/**
 * How long after it was last heard from the field app still counts as there
 * while its owner is on a break. No GPS point comes during a break; the sign
 * is the app's bell asking for notifications every two minutes while one of
 * its main screens is open (NOTIFICATION_BELL_REFRESH_MS in leaddrive-mtm;
 * src/lib/mtm/break-presence.ts). Two minutes between signs plus the live
 * map's own thirty-second refresh: with the organization's «fresh» limit
 * shorter than that (it may be set down to 30 s) the app would read
 * «на связи» and «не на связи» by turns all through the break. A longer
 * limit of the organization's own stands.
 */
export const MTM_BREAK_APP_PRESENCE_SECONDS = 180

/**
 * How long after it was last heard from the field app still counts as there:
 * the organization's «fresh» limit, and on a break at least
 * MTM_BREAK_APP_PRESENCE_SECONDS. One rule for the page's «В сети», the hint
 * that explains it and the moment the page looks again — the hint said only
 * the organization's limit while somebody on a break was held for three
 * minutes, and the page looked again only at that limit.
 */
export function mtmAppPresenceSeconds(
  workdayState: LiveMapAgent["workdayState"],
  thresholds: MtmLiveMapFreshnessThresholds | null | undefined,
): number {
  const { onlineSeconds } = normalizedThresholds(thresholds)
  return workdayState === "PAUSED" ? Math.max(onlineSeconds, MTM_BREAK_APP_PRESENCE_SECONDS) : onlineSeconds
}

/**
 * Is this coordinate where the work stopped rather than where he is? Then it
 * is shown as the last known point (STALE, grey), never as a live position.
 * A break is the employee's own time (owner's rule) and no point is accepted
 * during it, so:
 *
 *   - his workday is paused: every point he has is from before the break;
 *   - it was recorded before his latest break ended: he is back at work, but
 *     the phone has not sent a fix since, and the newest point is still the
 *     one he left before the break. Drawn live, it would stand him where he
 *     paused, rank him among «Кто ближе» from there, and the first new fix
 *     would draw a line from it across the break. A point taken at the very
 *     second he resumed is the first of the new leg, as GPS ingestion counts
 *     it (isDuringMtmWorkdayPause).
 *
 * When the latest break ended is read off the workday's journal by the
 * server (src/lib/mtm/live-break-ends.ts), which applies the whole rule to
 * the freshness it sends; a page knows only the state, and keeps what the
 * server said (presentMtmGpsFreshness never upgrades a STALE).
 */
export function isMtmPositionHeldByBreak(input: {
  workdayState: LiveMapAgent["workdayState"]
  recordedAt: Date | string | null | undefined
  lastBreakEndedAt?: Date | string | null
}): boolean {
  if (input.workdayState === "PAUSED") return true
  if (input.workdayState !== "ACTIVE" || input.recordedAt == null || input.lastBreakEndedAt == null) return false
  const recordedMs = new Date(input.recordedAt).getTime()
  const endedMs = new Date(input.lastBreakEndedAt).getTime()
  return Number.isFinite(recordedMs) && Number.isFinite(endedMs) && recordedMs < endedMs
}

/** How a coordinate held by a break is shown: as a last known one. No coordinate stays none. */
export function mtmFreshnessAcrossBreak<F extends MtmGpsFreshness>(freshness: F, heldByBreak: boolean): F | "STALE" {
  return heldByBreak && freshness !== "NO_LOCATION" ? "STALE" : freshness
}

export function presentMtmDashboardAgent(
  agent: MtmDashboardAgent,
  thresholds: MtmLiveMapFreshnessThresholds | null | undefined,
  nowMs: number,
): MtmDashboardAgent {
  const aged = presentMtmGpsFreshness(agent.freshness, agent.recordedAt, thresholds, nowMs)
  // A break is the employee's own time (owner's rule): no point is accepted
  // during it, so the only coordinate he has is where the work stopped — not
  // where he is. From the first second of the break the page shows it the way
  // it shows any phone gone quiet: the grey last known point, «GPS неактивен»,
  // nobody's nearest. Until 2026-10-20 a break counted as a live position for
  // as long as that last point was fresh — ten minutes by default — so the
  // pre-break point stood on the map as a green, then amber marker, and was
  // ranked among «Кто ближе» (the demo clip shows it grey from the start).
  // The server applies the same rule to a point left before a break that has
  // just ended (isMtmPositionHeldByBreak); its STALE is never upgraded here.
  const heldByBreak = isMtmPositionHeldByBreak({ workdayState: agent.workdayState, recordedAt: agent.recordedAt })
  const freshness = mtmFreshnessAcrossBreak(aged, heldByBreak)
  const lastSeenAtMs = agent.lastSeenAt ? Date.parse(agent.lastSeenAt) : Number.NaN
  // On a break the app's only sign is the bell's poll every two minutes, so
  // the window is at least that long there (MTM_BREAK_APP_PRESENCE_SECONDS).
  const presenceSeconds = mtmAppPresenceSeconds(agent.workdayState, thresholds)
  const appPresent = agent.isOnline && Number.isFinite(lastSeenAtMs) &&
    Math.max(0, nowMs - lastSeenAtMs) <= presenceSeconds * 1_000
  // Between two answers of the server the page goes on counting «стоит N
  // минут». It stops when the coordinate behind it has grown older than the
  // silence the server itself would not count as standing — whatever the
  // organization's own idea of «свежая».
  const recordedAtMs = agent.recordedAt ? Date.parse(agent.recordedAt) : Number.NaN
  const standingStillKnown = Number.isFinite(recordedAtMs) && nowMs - recordedAtMs <= MTM_STATIONARY_MAX_SILENCE_MS
  // «Стоит N минут» explains a live position; on a break there is none.
  const forgetStanding = !standingStillKnown || heldByBreak
  return {
    ...agent,
    isOnline: appPresent,
    freshness,
    fieldStatus: freshness === "STALE" || freshness === "NO_LOCATION" ? "OFFLINE" : agent.fieldStatus,
    ...(agent.stationarySince && forgetStanding ? { stationarySince: null } : {}),
    // When he arrives was counted from a place that is no longer live: the next
    // stop stays named, the time and «gecikəcək» go with the position.
    ...(agent.nextStop && !isLiveMapAgentPositionVisible(freshness, agent.workdayState)
      ? { nextStop: { ...agent.nextStop, arrivesAt: null, metersLeft: null, lateMinutes: null } } : {}),
  }
}

/** Live mode must never present historical evidence as a current position. */
export function isLiveMapPositionVisible(freshness: MtmGpsFreshness): freshness is "ONLINE" | "DELAYED" {
  return freshness === "ONLINE" || freshness === "DELAYED"
}

/**
 * A recent coordinate is live only while the employee is at work: not before
 * the workday, not after it, and not on a break — then it is the last known
 * point, drawn grey (presentMtmDashboardAgent), never a live one.
 */
export function isLiveWorkdayPositionVisible(state: LiveMapAgent["workdayState"]): boolean {
  return state === "ACTIVE"
}

export function isLiveMapAgentPositionVisible(
  freshness: MtmGpsFreshness,
  workdayState: LiveMapAgent["workdayState"],
): freshness is "ONLINE" | "DELAYED" {
  return isLiveMapPositionVisible(freshness) && isLiveWorkdayPositionVisible(workdayState)
}

function validAgentCoordinate(agent: LiveMapAgent): boolean {
  return Number.isFinite(agent.latitude) && agent.latitude >= -90 && agent.latitude <= 90 &&
    Number.isFinite(agent.longitude) && agent.longitude >= -180 && agent.longitude <= 180
}

function isInsideViewport(agent: LiveMapAgent, viewport: LiveMapViewportBounds): boolean {
  if (agent.latitude < viewport.south || agent.latitude > viewport.north) return false
  return viewport.west <= viewport.east
    ? agent.longitude >= viewport.west && agent.longitude <= viewport.east
    : agent.longitude >= viewport.west || agent.longitude <= viewport.east
}

export interface LiveMapViewportSelection {
  agents: LiveMapAgent[]
  eligibleCount: number
  truncated: boolean
}

export interface LiveMapAgentMarker {
  kind: "AGENT"
  id: string
  latitude: number
  longitude: number
  agent: LiveMapAgent
}

export interface LiveMapClusterMarker {
  kind: "CLUSTER"
  id: string
  latitude: number
  longitude: number
  agents: LiveMapAgent[]
  freshnessCounts: Record<MtmCoordinateFreshness, number>
}

export type LiveMapMarker = LiveMapAgentMarker | LiveMapClusterMarker

export interface LiveMapClusterSelection {
  markers: LiveMapMarker[]
  eligibleCount: number
  representedCount: number
  truncated: boolean
}

/**
 * Structural large-team contract: Leaflet receives at most 120 employee DOM
 * markers, and—once bounds are known—only coordinates in the padded viewport.
 * A focused employee is retained even when a pan temporarily moves them out.
 */
export function selectLiveMapViewportAgents(
  agents: LiveMapAgent[],
  viewport: LiveMapViewportBounds | null,
  focusedAgentId: string | null,
  limit = LIVE_MAP_MAX_RENDERED_AGENTS,
): LiveMapViewportSelection {
  const safeLimit = Math.max(1, Math.min(LIVE_MAP_MAX_RENDERED_AGENTS, Math.floor(limit) || 1))
  const validAgents = agents.filter(validAgentCoordinate)
  const inViewport = viewport ? validAgents.filter((agent) => isInsideViewport(agent, viewport)) : validAgents
  const focused = focusedAgentId ? validAgents.find((agent) => agent.agentId === focusedAgentId) ?? null : null
  const eligible = focused && !inViewport.some((agent) => agent.agentId === focused.agentId)
    ? [focused, ...inViewport]
    : focused
      ? [focused, ...inViewport.filter((agent) => agent.agentId !== focused.agentId)]
      : inViewport

  return {
    agents: eligible.slice(0, safeLimit),
    eligibleCount: eligible.length,
    truncated: eligible.length > safeLimit,
  }
}

function liveMapEligibleAgents(
  agents: LiveMapAgent[],
  viewport: LiveMapViewportBounds | null,
  focusedAgentId: string | null,
): LiveMapAgent[] {
  const validAgents = agents.filter(validAgentCoordinate)
  const inViewport = viewport ? validAgents.filter((agent) => isInsideViewport(agent, viewport)) : validAgents
  const focused = focusedAgentId ? validAgents.find((agent) => agent.agentId === focusedAgentId) ?? null : null
  return focused
    ? [focused, ...inViewport.filter((agent) => agent.agentId !== focused.agentId)]
    : inViewport
}

function agentMarker(agent: LiveMapAgent): LiveMapAgentMarker {
  return {
    kind: "AGENT",
    id: `agent:${agent.agentId}`,
    latitude: agent.latitude,
    longitude: agent.longitude,
    agent,
  }
}

function projectedGridCell(agent: LiveMapAgent, zoom: number, gridSize: number): string {
  const worldSize = 256 * (2 ** zoom)
  const latitude = Math.max(-85.05112878, Math.min(85.05112878, agent.latitude))
  const sinLatitude = Math.sin(latitude * Math.PI / 180)
  const x = ((agent.longitude + 180) / 360) * worldSize
  const y = (0.5 - Math.log((1 + sinLatitude) / (1 - sinLatitude)) / (4 * Math.PI)) * worldSize
  return `${Math.floor(x / gridSize)}:${Math.floor(y / gridSize)}`
}

function meanLongitude(agents: LiveMapAgent[]): number {
  const sum = agents.reduce((accumulator, agent) => {
    const radians = agent.longitude * Math.PI / 180
    return {
      sin: accumulator.sin + Math.sin(radians),
      cos: accumulator.cos + Math.cos(radians),
    }
  }, { sin: 0, cos: 0 })
  if (Math.abs(sum.sin) < Number.EPSILON && Math.abs(sum.cos) < Number.EPSILON) {
    return agents[0]?.longitude ?? 0
  }
  return Math.atan2(sum.sin, sum.cos) * 180 / Math.PI
}

/**
 * Country-scale live-map contract. Nearby employees are grouped in Web
 * Mercator screen-space so the 500-person roster remains represented without
 * mounting hundreds of Leaflet nodes. The focused employee is always kept as
 * an individual marker, even when it sits outside the current viewport.
 */
export function clusterLiveMapViewportAgents(
  agents: LiveMapAgent[],
  viewport: LiveMapViewportBounds | null,
  zoom: number,
  focusedAgentId: string | null,
  markerLimit = LIVE_MAP_MAX_RENDERED_AGENTS,
  inputLimit = 500,
): LiveMapClusterSelection {
  const safeMarkerLimit = Math.max(1, Math.min(LIVE_MAP_MAX_RENDERED_AGENTS, Math.floor(markerLimit) || 1))
  const safeInputLimit = Math.max(1, Math.min(500, Math.floor(inputLimit) || 1))
  const safeZoom = Math.max(0, Math.min(22, Number.isFinite(zoom) ? zoom : 0))
  const eligible = liveMapEligibleAgents(agents, viewport, focusedAgentId)
  const input = eligible.slice(0, safeInputLimit)
  const focused = focusedAgentId ? input.find((agent) => agent.agentId === focusedAgentId) ?? null : null
  const remaining = focused ? input.filter((agent) => agent.agentId !== focused.agentId) : input
  let markers: LiveMapMarker[]

  if (safeZoom >= 14) {
    markers = [
      ...(focused ? [agentMarker(focused)] : []),
      ...remaining.map(agentMarker),
    ]
  } else {
    const groups = new Map<string, LiveMapAgent[]>()
    for (const agent of remaining) {
      const key = projectedGridCell(agent, safeZoom, 64)
      const group = groups.get(key)
      if (group) group.push(agent)
      else groups.set(key, [agent])
    }
    const groupedMarkers: LiveMapMarker[] = Array.from(groups, ([cell, group]) => {
      if (group.length === 1) return agentMarker(group[0])
      const freshnessCounts: Record<MtmCoordinateFreshness, number> = {
        ONLINE: 0,
        DELAYED: 0,
        STALE: 0,
      }
      for (const agent of group) freshnessCounts[agent.freshness] += 1
      return {
        kind: "CLUSTER",
        id: `cluster:${Math.floor(safeZoom)}:${cell}`,
        latitude: group.reduce((sum, agent) => sum + agent.latitude, 0) / group.length,
        longitude: meanLongitude(group),
        agents: group,
        freshnessCounts,
      } satisfies LiveMapClusterMarker
    })
    markers = [...(focused ? [agentMarker(focused)] : []), ...groupedMarkers]
  }

  const renderedMarkers = markers.slice(0, safeMarkerLimit)
  const representedCount = renderedMarkers.reduce(
    (count, marker) => count + (marker.kind === "AGENT" ? 1 : marker.agents.length),
    0,
  )
  return {
    markers: renderedMarkers,
    eligibleCount: eligible.length,
    representedCount,
    truncated: eligible.length > safeInputLimit || markers.length > safeMarkerLimit,
  }
}

/**
 * Field-status enum. Derived UI value (not a Prisma column) — computed
 * from check-in state, last-seen-at, and route adherence in the agent
 * locations endpoint. Union-typed so any typo in keys/maps below fails
 * compile rather than silently rendering the literal string at runtime.
 */
export type MtmFieldStatus = "CHECKED_IN" | "ON_ROAD" | "STOPPED" | "ROUTE_FINISHED" | "LATE" | "OFFLINE"

/**
 * Single source of truth for MTM field-status → i18n label key mapping.
 * Both `live-map.tsx` (module-level Record) and `map/page.tsx`
 * (statusConfig with dot-class) consume this — previously each kept its
 * own copy, drift waiting to happen.
 *
 * Resolved at render-time via `t(\`mtmMap.fieldStatus.\${key}\`)`.
 */
export const FIELD_STATUS_LABEL_KEYS: Record<MtmFieldStatus, string> = {
  CHECKED_IN: "checkedIn",
  ON_ROAD: "onRoad",
  STOPPED: "stopped",
  ROUTE_FINISHED: "routeFinished",
  LATE: "late",
  OFFLINE: "offline",
}
