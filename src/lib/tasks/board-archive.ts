/**
 * «Архив» of the boards — one place for every tenant (owner, 2026-12-03:
 * «это SaaS, надо продумать универсальное решение»; Zeytun asked for a place
 * for last year's boards, «зайти, посмотреть, взять какие-то данные»).
 *
 * An archived board (isActive=false) is gone from the main list, the side menu,
 * the tabs and every board picker, and is listed on /boards/archive. It still
 * opens and works as before — the owner chose «можно и менять» — and its open
 * tasks stay on their people's «Mənim işlərim» (owner: «оставить в 2026»).
 *
 * A folder goes to the archive with its live sections and comes back with the
 * ones that went with it (the same archivedAt). Before 2026-12-03 archiving a
 * folder detached its sections instead; that was the old, unopenable archive.
 */
import type { Prisma } from "@prisma/client"

type Db = Pick<Prisma.TransactionClient, "division">

export type ArchiveOutcome =
  | { status: "archived"; ids: string[]; name: string }
  | { status: "already"; name: string }
  | { status: "not_found" }

export async function archiveBoardTree(
  db: Db,
  args: { organizationId: string; divisionId: string; userId: string | null; at: Date },
): Promise<ArchiveOutcome> {
  const { organizationId, divisionId, userId, at } = args
  const board = await db.division.findFirst({
    where: { id: divisionId, organizationId },
    select: { id: true, name: true, isActive: true, isDepartment: true },
  })
  if (!board) return { status: "not_found" }
  if (!board.isActive) return { status: "already", name: board.name }
  const data = { isActive: false, archivedAt: at, archivedById: userId }
  // Compare-and-set on isActive: two clicks archive once, with one moment.
  const own = await db.division.updateMany({ where: { id: board.id, organizationId, isActive: true }, data })
  if (own.count === 0) return { status: "already", name: board.name }
  const ids = [board.id]
  if (board.isDepartment) {
    const sections = await db.division.findMany({
      where: { organizationId, parentDivisionId: board.id, isActive: true },
      select: { id: true },
    })
    if (sections.length > 0) {
      await db.division.updateMany({
        where: { organizationId, id: { in: sections.map((s) => s.id) }, isActive: true },
        data,
      })
      ids.push(...sections.map((s) => s.id))
    }
  }
  return { status: "archived", ids, name: board.name }
}

export type RestoreOutcome =
  | { status: "restored"; ids: string[]; name: string }
  | { status: "already"; name: string }
  | { status: "parent_archived"; parentId: string; parentName: string }
  | { status: "not_found" }

export async function restoreBoardTree(
  db: Db,
  args: { organizationId: string; divisionId: string },
): Promise<RestoreOutcome> {
  const { organizationId, divisionId } = args
  const board = await db.division.findFirst({
    where: { id: divisionId, organizationId },
    select: {
      id: true, name: true, isActive: true, isDepartment: true, archivedAt: true,
      parent: { select: { id: true, name: true, isActive: true } },
    },
  })
  if (!board) return { status: "not_found" }
  if (board.isActive) return { status: "already", name: board.name }
  // A section of a folder in the archive comes back with its folder, not alone:
  // alone it would stand in the menu as a board without its folder.
  if (board.parent && !board.parent.isActive) {
    return { status: "parent_archived", parentId: board.parent.id, parentName: board.parent.name }
  }
  const data = { isActive: true, archivedAt: null, archivedById: null }
  const own = await db.division.updateMany({ where: { id: board.id, organizationId, isActive: false }, data })
  if (own.count === 0) return { status: "already", name: board.name }
  const ids = [board.id]
  if (board.isDepartment && board.archivedAt) {
    const sections = await db.division.findMany({
      where: { organizationId, parentDivisionId: board.id, isActive: false, archivedAt: board.archivedAt },
      select: { id: true },
    })
    if (sections.length > 0) {
      await db.division.updateMany({ where: { organizationId, id: { in: sections.map((s) => s.id) } }, data })
      ids.push(...sections.map((s) => s.id))
    }
  }
  return { status: "restored", ids, name: board.name }
}

export interface ArchiveListBoard {
  id: string
  /** false — in «Архив»; a board read without the field is live. */
  isActive?: boolean
  parentDivisionId?: string | null
}

const live = (board: ArchiveListBoard) => board.isActive !== false

/**
 * The boards a list shows: the live ones, plus — on a board that is itself in
 * the archive — that board's own folder and sections, so its tabs and switcher
 * still lead between them. Other archived boards stay on /boards/archive.
 */
export function liveBoardsAnd<T extends ArchiveListBoard>(all: readonly T[], currentId: string | null): T[] {
  const current = currentId ? all.find((board) => board.id === currentId) : undefined
  if (!current || live(current)) return all.filter(live)
  const parent = current.parentDivisionId ? all.find((board) => board.id === current.parentDivisionId) : undefined
  // A section archived on its own, in a live folder: only it joins the live boards.
  if (parent && live(parent)) return all.filter((board) => live(board) || board.id === current.id)
  const rootId = parent ? parent.id : current.id
  return all.filter((board) => live(board) || board.id === rootId || board.parentDivisionId === rootId)
}

/** The archive's entries: archived folders and boards whose folder is not archived with them. */
export function archiveRoots<T extends ArchiveListBoard>(archived: readonly T[]): T[] {
  const archivedIds = new Set(archived.map((board) => board.id))
  return archived.filter((board) => !board.parentDivisionId || !archivedIds.has(board.parentDivisionId))
}
