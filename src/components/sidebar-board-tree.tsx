"use client"

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Archive, ChevronRight, Clock, Columns3, Folder, FolderOpen, Settings2, UserCheck, Users } from "lucide-react"
import { cn } from "@/lib/utils"
import { boardIdFromPath, boardNavTree, type BoardNavLeaf, type TabDivision } from "@/lib/tasks/board-tabs"
import { rememberBoardNames } from "@/lib/tasks/board-names-cache"
import { BOARDS_CHANGED_EVENT } from "@/lib/tasks/boards-changed"

/**
 * The folders and their boards inside the sidebar's «Boards» section (owner,
 * 2026-11-08: «каждый созданный каталог будет там как подраздел», so moving
 * between boards of one department needs no trip back). A folder folds and
 * unfolds and opens nothing, as in Bordio; the folder of the open board
 * unfolds by itself. Only what the person may open is listed — GET /api/v1/divisions filters by board access.
 *
 * While it is on screen it marks <html data-board-tree="on">, and the tabs
 * above a board step aside (globals.css): the same switch shown twice would
 * only take room. On a phone, or with the sidebar folded to icons, the tree is
 * not drawn and the tabs come back.
 *
 * One's own two pages, «Mənim işlərim» and «Vaxtım», stand here before there is a
 * single board (owner, 2026-12-14): tasks and their hours live outside boards too.
 */
const OPEN_KEY = "board-nav-open-folders"
const REREAD_MS = 30_000

export function SidebarBoardTree({ pathname, visible }: { pathname: string; visible: boolean }) {
  const t = useTranslations("nav.boardTree")
  const [divisions, setDivisions] = useState<TabDivision[] | null>(null)
  // «Mənim işlərim»: the person's open tasks on all boards, counted with the list.
  const [myOpenTasks, setMyOpenTasks] = useState<number | null>(null)
  // The teams (Bordio's «Teams»): each opens its people's tasks from every board.
  const [teams, setTeams] = useState<{ id: string; name: string }[]>([])
  const [canManageTeams, setCanManageTeams] = useState(false)
  // «Архив»: folders and boards taken off this list (board-archive.ts); the link shows while there are any.
  const [archivedCount, setArchivedCount] = useState(0)
  const readAt = useRef(0)
  // A board copied, archived or brought back: read again now (boards-changed.ts).
  const [changed, setChanged] = useState(0)
  useEffect(() => {
    const onChanged = () => { readAt.current = 0; setChanged((n) => n + 1) }
    window.addEventListener(BOARDS_CHANGED_EVENT, onChanged)
    return () => window.removeEventListener(BOARDS_CHANGED_EVENT, onChanged)
  }, [])
  const onBoards = pathname === "/boards" || pathname.startsWith("/boards/")

  // Read once, and again on coming back to the boards (a board added or
  // renamed meanwhile) — not more often than every 30 s.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  useEffect(() => {
    if (readAt.current && (!onBoards || Date.now() - readAt.current < REREAD_MS)) return
    readAt.current = Date.now()
    fetch("/api/v1/divisions")
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!Array.isArray(json?.data?.divisions)) return
        rememberBoardNames(json.data.divisions)
        if (!mounted.current) return
        setDivisions(json.data.divisions)
        setMyOpenTasks(typeof json.data.myOpenTasks === "number" ? json.data.myOpenTasks : null)
        setTeams(Array.isArray(json.data.teams) ? json.data.teams : [])
        setCanManageTeams(json.data.canManageTeams === true)
        setArchivedCount(typeof json.data.archivedCount === "number" ? json.data.archivedCount : 0)
      })
      .catch(() => { readAt.current = 0 })
  }, [pathname, onBoards, changed])

  const tree = useMemo(() => (divisions ? boardNavTree(divisions) : []), [divisions])
  const currentId = boardIdFromPath(pathname)
  const currentFolder = useMemo(
    () => tree.find((node) => node.id === currentId || node.children.some((child) => child.id === currentId))?.id ?? null,
    [tree, currentId],
  )

  const [open, setOpen] = useState<Set<string>>(new Set())
  const [hydrated, setHydrated] = useState(false)
  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(OPEN_KEY) || "[]") as unknown
      if (Array.isArray(stored)) setOpen(new Set(stored.filter((id): id is string => typeof id === "string")))
    } catch { /* a private window: start folded */ }
    setHydrated(true)
  }, [])
  useEffect(() => {
    if (!hydrated) return
    try { localStorage.setItem(OPEN_KEY, JSON.stringify([...open])) } catch { /* not kept, still works */ }
  }, [open, hydrated])
  // The folder of the open board is always unfolded.
  useEffect(() => {
    if (currentFolder) setOpen((previous) => (previous.has(currentFolder) ? previous : new Set(previous).add(currentFolder)))
  }, [currentFolder])

  const boardsShown = visible && tree.length > 0
  useEffect(() => {
    if (!boardsShown) return
    document.documentElement.dataset.boardTree = "on"
    return () => { delete document.documentElement.dataset.boardTree }
  }, [boardsShown])

  if (!visible) return null

  const toggle = (id: string) => setOpen((previous) => {
    const next = new Set(previous)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  return (
    <nav aria-label={t("title")} data-testid="sidebar-board-tree" className="mb-1 ml-5 space-y-0.5 border-l border-white/[0.08] pl-1.5">
      <NavRow
        href="/boards/mine"
        active={pathname === "/boards/mine"}
        icon={<UserCheck className="h-3.5 w-3.5 shrink-0 text-white/50" aria-hidden="true" />}
        label={t("myWork")}
        count={myOpenTasks}
        testId="sidebar-my-work-link"
      />
      <NavRow
        href="/boards/my-time"
        active={pathname === "/boards/my-time"}
        icon={<Clock className="h-3.5 w-3.5 shrink-0 text-white/50" aria-hidden="true" />}
        label={t("myTime")}
        count={null}
        testId="sidebar-my-time-link"
      />
      {(teams.length > 0 || (canManageTeams && boardsShown)) && (
        <div data-testid="sidebar-teams">
          <div className="flex min-h-7 items-center gap-1.5 pl-2 pr-1 pt-1.5 text-[11px] font-medium uppercase tracking-wide text-white/40">
            <Users className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="flex-1">{t("teams")}</span>
            {canManageTeams && (
              <Link
                href="/boards/teams"
                prefetch={false}
                data-testid="sidebar-teams-manage"
                title={t("manageTeams")}
                aria-label={t("manageTeams")}
                className={cn("rounded p-1 hover:bg-white/[0.08] hover:text-white", pathname === "/boards/teams" ? "text-white" : "text-white/50")}
              >
                <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            )}
          </div>
          {teams.map((team) => (
            <NavRow
              key={team.id}
              href={`/boards/team/${team.id}`}
              active={pathname === `/boards/team/${team.id}`}
              icon={null}
              label={team.name}
              count={null}
              testId="sidebar-team-link"
            />
          ))}
          {boardsShown && <div className="pl-2 pt-1.5 text-[11px] font-medium uppercase tracking-wide text-white/40">{t("boards")}</div>}
        </div>
      )}
      {tree.map((node) => {
        if (!node.isDepartment) return <BoardLink key={node.id} board={node} active={node.id === currentId} icon />
        const isOpen = open.has(node.id)
        const FolderIcon = isOpen ? FolderOpen : Folder
        return (
          <div key={node.id} data-testid="sidebar-board-folder" data-folder={node.id}>
            {/* A folder only folds and unfolds, as in Bordio (owner, 2026-11-08:
                «в бордио также открываются?» — there a folder is not a page). */}
            <button
              type="button"
              onClick={() => toggle(node.id)}
              aria-expanded={isOpen}
              aria-label={t(isOpen ? "collapse" : "expand", { name: node.name })}
              data-testid="sidebar-board-folder-toggle"
              className="flex min-h-8 w-full min-w-0 items-center gap-1.5 rounded-md py-1 pl-1 pr-1.5 text-left text-[13px] font-medium text-white/75 transition-colors hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 motion-reduce:transition-none"
            >
              <ChevronRight className={cn("h-3 w-3 shrink-0 text-white/40 transition-transform motion-reduce:transition-none", isOpen && "rotate-90")} aria-hidden="true" />
              <FolderIcon className="h-3.5 w-3.5 shrink-0 text-white/50" aria-hidden="true" />
              <span className="truncate">{node.name}</span>
            </button>
            {isOpen && node.children.length > 0 && (
              <div className="ml-6 space-y-0.5">
                {node.children.map((child) => <BoardLink key={child.id} board={child} active={child.id === currentId} />)}
              </div>
            )}
          </div>
        )
      })}
      {(archivedCount > 0 || pathname === "/boards/archive") && (
        <NavRow
          href="/boards/archive"
          active={pathname === "/boards/archive"}
          icon={<Archive className="h-3.5 w-3.5 shrink-0 text-white/50" aria-hidden="true" />}
          label={t("archive")}
          count={archivedCount > 0 ? archivedCount : null}
          testId="sidebar-boards-archive-link"
        />
      )}
    </nav>
  )
}

function BoardLink({ board, active, icon = false }: { board: BoardNavLeaf; active: boolean; icon?: boolean }) {
  return (
    <NavRow
      href={`/boards/${board.id}`}
      active={active}
      icon={icon ? <Columns3 className="h-3.5 w-3.5 shrink-0 text-white/50" aria-hidden="true" /> : null}
      label={board.name}
      count={board.count}
      testId="sidebar-board-link"
    />
  )
}

function NavRow({ href, active, icon, label, count, testId }: {
  href: string; active: boolean; icon: ReactNode; label: string; count: number | null; testId: string
}) {
  return (
    <Link
      href={href}
      prefetch={false}
      data-testid={testId}
      data-nav-active={active ? "true" : undefined}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative flex min-h-8 items-center gap-2 rounded-md px-2 py-1 text-[13px] transition-colors motion-reduce:transition-none",
        active
          ? "bg-white/[0.12] font-medium text-white before:absolute before:left-0 before:top-1/2 before:h-4 before:w-[3px] before:-translate-y-1/2 before:rounded-r before:bg-[#FF4D00]"
          : "text-white/60 hover:bg-white/[0.06] hover:text-white/90",
      )}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count !== null && <span className="shrink-0 text-[11px] tabular-nums text-white/40">{count}</span>}
    </Link>
  )
}
