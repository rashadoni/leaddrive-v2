import { attendanceDistanceMeters } from "@/lib/mtm/attendance-location-contract"

/**
 * Whom the live map is framed around when it shows the whole team.
 *
 * It used to be everybody with a point, however old. One phone that had last been heard from in California — an account given
 * to the reviewers of the app — made the map of a team in Baku open on the whole world (owner, 2026-12-31). An old point far
 * from everybody else no longer sets the frame. He stays on the map and in the list, and a press on his name flies to him;
 * whoever is sending his position now is always framed, wherever he is.
 */
export const FAR_FROM_TEAM_METERS = 1_500_000

interface Framed { latitude: number; longitude: number; freshness: string }

const live = (agent: Framed) => agent.freshness === "ONLINE" || agent.freshness === "DELAYED"
const middle = (values: number[]) => values.sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)]

export function framedOnLiveMap<T extends Framed>(agents: readonly T[]): T[] {
  const placed = agents.filter((agent) => Number.isFinite(agent.latitude) && Number.isFinite(agent.longitude))
  const now = placed.filter(live)
  const team = now.length > 0 ? now : placed
  // Two old points far apart: neither is the team.
  if (now.length === 0 && placed.length < 3) return placed
  // The middle one of the team, not the mean: a mean is drawn towards the very point that is to be told apart.
  const centre = { latitude: middle(team.map((agent) => agent.latitude)), longitude: middle(team.map((agent) => agent.longitude)) }
  return placed.filter((agent) => live(agent) || attendanceDistanceMeters(agent, centre) <= FAR_FROM_TEAM_METERS)
}
