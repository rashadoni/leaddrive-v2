/**
 * The newest fixes of the roster a test has given: each mocked employee carries his own `locations`, newest first. The query itself
 * is not mocked where it matters — mtm-mobile-location-break-postgres.test.ts reads it from a real Postgres.
 */
import { vi, type Mock } from "vitest"

export function newestFixesOfRoster(roster: () => Mock) {
  return {
    readNewestFixes: vi.fn(async (_db: unknown, asked: { agentIds: readonly string[]; take: number }) => {
      const given = (await Promise.all(roster().mock.results.map((one) => one.value as Promise<unknown>))).flat() as { id: string; locations?: object[] }[]
      return new Map(given.filter((agent) => asked.agentIds.includes(agent.id) && agent.locations?.length)
        .map((agent) => [agent.id, agent.locations!.slice(0, asked.take).map((fix) => ({ agentId: agent.id, ...fix }))]))
    }),
  }
}
