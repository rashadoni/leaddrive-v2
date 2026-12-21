/**
 * A board team's own task types (Zeytun, 2026-12-02). Nazrin could not find where to add a «Type»:
 * in Bordio each team kept its own list. Owner: «Да, по командам»; mock — «Давай».
 *
 * - **One catalogue per company.** The types themselves stay `task_types`, so reports and filters
 *   work across every board. A team ticks the ones it uses (`BoardTeam.taskTypes`, names); a new
 *   type added from a team's page joins the catalogue and is ticked for that team only.
 * - **The board decides the list.** A team is linked to its top-level boards (`Division.boardTeamId`);
 *   a section board follows its department. A task offers the types of its board's team.
 * - **Nothing disappears.** No team, nothing ticked, or every ticked type retired — the whole list,
 *   as before. A task's current type is always offered, ticked or not. The server never refuses a
 *   type for not being the team's: the list is a choice made easy, not a rule (a task moved to
 *   another board keeps its type).
 *
 * Pure — the screens import it. The server side is lib/tasks/board-team-task-types.ts.
 */
export interface BoardTypeTeam {
  id: string
  name: string
  /** TaskType.name values the team ticked; empty = every type. */
  taskTypes: string[]
}

/** How many types a team may tick, and how many boards it may link — a guard, not a product limit. */
export const TEAM_TASK_TYPES_MAX = 300
export const TEAM_BOARDS_MAX = 100

/**
 * The types a task on a board offers, in the catalogue's order: the team's ticked ones plus the
 * task's current type; every type when the team ticked none (or none of its ticks is in `all`).
 */
export function offeredTaskTypes<T extends { name: string }>(
  all: readonly T[],
  teamTypes: readonly string[] | null | undefined,
  current?: string | null,
): T[] {
  if (!teamTypes || teamTypes.length === 0) return [...all]
  const ticked = new Set(teamTypes)
  if (!all.some((type) => ticked.has(type.name))) return [...all]
  return all.filter((type) => ticked.has(type.name) || (!!current && type.name === current))
}

/** The ticked names in the catalogue's order, without names the catalogue no longer has. */
export function tickedInCatalogueOrder(all: readonly { name: string }[], ticked: ReadonlySet<string>): string[] {
  return all.filter((type) => ticked.has(type.name)).map((type) => type.name)
}
