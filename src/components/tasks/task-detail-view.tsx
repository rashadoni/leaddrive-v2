"use client"

import { useState, useEffect, useCallback, useRef } from "react"
import { useParams, useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import Link from "next/link"
import { ArrowLeft, Ban, CalendarPlus, ExternalLink, Loader2, Pencil, Route, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { AdvisorRecordWidget } from "@/components/ai/advisor-record-widget"
// Mixed-intent imports: DeleteConfirmDialog for the destructive "Delete task" dialog below; ConfirmDialog (same
// component, semantic-accurate alias) for the non-destructive "Stop series" one.
import { ConfirmDialog, DeleteConfirmDialog } from "@/components/delete-confirm-dialog"
import { HelpButton } from "@/components/help/help-button"
import { MadeThrough } from "@/components/mcp-connect/made-through"
import { MoreActions, type MoreItem } from "@/components/record-actions/record-actions"
import { TaskForm } from "@/components/task-form"
import { InlineCustomFieldCell, type CustomFieldDef } from "@/components/tasks/inline-tasks-table"
import { useAutoTour, useTour } from "@/components/tour/tour-provider"
import { Button } from "@/components/ui/button"
import { LinkedText } from "@/components/ui/linked-text"
import { VOICE_RECORD_CHANGED_EVENT, type VoiceRecordChangedDetail } from "@/lib/ai/voice/voice-confirmation"
import { describeRecurrence } from "@/lib/recurrence/parse"
import { CANONICAL_STAGES, STAGE_LABELS } from "@/lib/tasks/board-columns"
import { isClosedStatus } from "@/lib/tasks/status"
import { pipeStatusBucket } from "@/lib/tasks/status-pipeline"
import { cn } from "@/lib/utils"
import { Block, useCardDays } from "./card/kit"
import type { CardStage } from "./card/model"
import { TaskChecklist } from "./card/task-checklist"
import { TaskComments } from "./card/task-comments"
import { RELATED_TYPE_ROUTES, TaskDetails } from "./card/task-details"
import { TaskFiles } from "./card/task-files"
import { TaskHero } from "./card/task-hero"
import { TaskMeetingNotice } from "./task-meeting-notice"

interface ChecklistItem {
  id: string
  title: string
  completed: boolean
  sortOrder: number
}

interface TaskComment {
  id: string
  content: string
  isSystem: boolean
  createdAt: string
  user?: { id: string; name: string; avatar?: string | null } | null
}

interface TaskAttachment {
  id: string
  fileName: string
  originalName: string
  fileSize: number
  mimeType: string
  createdAt: string
}

interface TaskData {
  id: string
  title: string
  description: string | null
  status: string
  priority: string
  dueDate: string | null
  type?: string | null
  eventType?: string | null
  assignedTo: string | null
  assignee?: { id: string; name: string; avatar?: string | null } | null
  collaborators?: { user: { id: string; name: string; avatar?: string | null } }[]
  creator?: { id: string; name: string } | null
  relatedType: string | null
  relatedId: string | null
  relatedName?: string | null
  projectId?: string | null
  project?: { id: string; name: string; color?: string | null } | null
  divisionId?: string | null
  recurrenceRule?: string | null
  recurrenceEndAt?: string | null
  recurrenceCount?: number | null
  recurrenceParentId?: string | null
  recurrenceParent?: { id: string; title: string; status: string; dueDate: string | null } | null
  recurrenceChildren?: { id: string; title: string; status: string; dueDate: string | null }[]
  customFields?: Record<string, unknown> | null
  completedAt: string | null
  createdBy: string | null
  createdAt: string
  updatedAt: string
  checklist?: ChecklistItem[]
  comments?: TaskComment[]
  attachments?: TaskAttachment[]
}

const PLAIN_STAGES = ["pending", "in_progress", "completed"]
// The 6 canonical stages — used as the status-pipeline fallback for a board task
// whose division has NO custom columns (legacy/dead path: every board is seeded).
// Mirrors the board modal's own COLUMNS fallback (boards/[divisionId]/page.tsx),
// so the standalone page never disagrees with the board even on that edge.
const CANONICAL_PIPE_STAGES = CANONICAL_STAGES.map((s) => ({ key: s, label: STAGE_LABELS[s] }))
// ─── Recurrence Series Row ──────────────────────────────────────
// One row inside the SeriesPanel. Renders a clickable status pill +
// title + due date. The current task gets a primary outline so users
// know where they are in the timeline.
function SeriesRow({
  task, isCurrent, label,
}: {
  label: string
  task: { id: string; title: string; status: string; dueDate: string | null }
  isCurrent: boolean
}) {
  const { day } = useCardDays()
  const statusColor = task.status === "completed"
    ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400"
    : task.status === "cancelled"
    ? "bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-500"
    : task.status === "in_progress"
    ? "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400"
    : "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
  return (
    <Link
      href={`/tasks/${task.id}`}
      className={cn(
        "group flex min-h-11 items-center gap-2 rounded-lg px-2 py-1.5 text-sm transition-colors",
        isCurrent
          ? "border border-primary/40 bg-primary/[0.04] cursor-default pointer-events-none"
          : "hover:bg-muted",
      )}
    >
      <span className={cn(
        "shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold",
        statusColor,
      )}>
        {label}
      </span>
      <span className={cn(
        "flex-1 truncate",
        task.status === "completed" && "line-through text-muted-foreground",
      )}>
        {task.title}
      </span>
      {task.dueDate && (
        <span className="shrink-0 text-xs text-muted-foreground">
          {day(task.dueDate)}
        </span>
      )}
    </Link>
  )
}

/**
 * Full task detail + edit UI. Rendered two ways:
 *  · as the /tasks/[id] route (page mode — default props) with breadcrumb;
 *  · inside the board's task modal (modal mode) where the dialog frame owns
 *    the close affordance, so the breadcrumb is hidden and delete/close call
 *    back to the board instead of navigating.
 */

export function TaskDetailView({ taskIdProp, modal = false, onClose, onMutated, boardColumns }: { taskIdProp?: string; modal?: boolean; onClose?: () => void; onMutated?: () => void; boardColumns?: CardStage[] }) {
  const t = useTranslations("tasks")
  const tc = useTranslations("common")
  const tb = useTranslations("booking")
  const tForms = useTranslations("forms")
  const params = useParams()
  const router = useRouter()
  const { data: session } = useSession()
  const taskId = taskIdProp ?? (params.id as string)
  const orgId = session?.user?.organizationId
  const meetingScope = `${orgId ?? ""}:${session?.user?.id ?? ""}:${taskId}`
  const [blockedMeetingScope, setBlockedMeetingScope] = useState<string | null>(null)
  const mutationError = async (response: Response, fallback: string) => {
    const body = await response.json().catch(() => ({}))
    if (body.code === "BOOKING_MANAGED_TASK") {
      setBlockedMeetingScope(meetingScope)
      return tb("taskManagedError")
    }
    return typeof body.error === "string" ? body.error : fallback
  }

  const [task, setTask] = useState<TaskData | null>(null)
  useAutoTour("taskDetail")
  const { isTourCompleted, resetTour, startTour, activeTour } = useTour()
  const { day, moment } = useCardDays()
  const comment = useRef<HTMLTextAreaElement>(null)
  const [syncing, setSyncing] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [updatingStatus, setUpdatingStatus] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  // Stop-series dialog state. Lives separately from the task-delete
  // dialog because the destructive action is different (clear rule on
  // the series, NOT delete the task) — architect P1 from series-UI review.
  const [stopSeriesOpen, setStopSeriesOpen] = useState(false)
  const [users, setUsers] = useState<{ id: string; name: string }[]>([])
  const [customFieldDefs, setCustomFieldDefs] = useState<CustomFieldDef[]>([])
  // Board columns resolved from the task's own division — used by the status
  // pipeline when this view is NOT rendered inside the board modal (i.e. the
  // standalone /tasks/[id] page passes no boardColumns prop). Without this, a
  // board task on the standalone page falls back to the legacy 4-stage pipeline
  // and a `backlog`/`done` task highlights nothing + can't reach those columns.
  const [resolvedBoardColumns, setResolvedBoardColumns] = useState<CardStage[] | null>(null)

  // Load users for inline assignee edit (uses /assignable variant so non-admin roles work)
  useEffect(() => {
    fetch("/api/v1/users/assignable?module=boards", { headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string> })
      .then(async r => {
        if (r.status === 429) {
          console.warn("[users/assignable] 429 — user-list throttled (Roadmap #16 rate-limit)")
          toast.error("Too many user-list requests — try again in a minute")
          return null
        }
        return r.json()
      })
      .then(j => {
        if (!j || !j.success) return
        const raw = (j.data?.users || j.data || []) as Array<{ id: string; name: string | null; email: string | null }>
        setUsers(raw.map(u => ({ id: u.id, name: u.name || u.email || u.id })))
      })
      .catch(() => {})
  }, [orgId])

  // Load custom field definitions for task entity
  useEffect(() => {
    fetch("/api/v1/custom-fields?entityType=task", { headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string> })
      .then(r => r.json())
      .then(j => { if (j.success) setCustomFieldDefs((j.data || []).filter((d: CustomFieldDef) => d.isActive)) })
      .catch(() => {})
  }, [orgId])

  // When the board columns aren't supplied by a parent (standalone /tasks/[id]
  // page) and this is a board task, resolve the task's own board columns so the
  // status pipeline mirrors the board's real flow (BACKLOG/TO DO/IN PROGRESS/
  // DONE …) instead of the legacy generic 4 stages. Maps mapsToStatus→key +
  // sorts by sortOrder, identical to how the board modal builds boardColumns.
  const divisionId = task?.divisionId
  useEffect(() => {
    if (boardColumns && boardColumns.length) return // parent (board modal) already supplied them
    if (!divisionId) { setResolvedBoardColumns(null); return }
    let ignore = false // drop a stale /divisions response if divisionId changes mid-flight
    fetch("/api/v1/divisions?archived=include", { headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string> })
      .then(r => r.json())
      .then(j => {
        if (ignore) return
        const div = (j.data?.divisions ?? []).find((d: { id: string }) => d.id === divisionId)
        const cols = (div?.boardColumns ?? []) as { key: string; label: string; sortOrder: number; mapsToStatus: string }[]
        // A board with NO custom columns (legacy/dead path) falls back to the 6
        // canonical stages — same as the board modal's visibleColumns fallback,
        // NOT the generic 4-stage pipeline (which would re-introduce the
        // standalone-vs-board disagreement this resolve exists to remove).
        setResolvedBoardColumns(
          cols.length
            ? [...cols].sort((a, b) => a.sortOrder - b.sortOrder).map((c) => ({ key: c.mapsToStatus, label: c.label, columnKey: c.key }))
            : CANONICAL_PIPE_STAGES,
        )
      })
      .catch(() => { if (!ignore) setResolvedBoardColumns(null) })
    return () => { ignore = true }
  }, [boardColumns, divisionId, orgId])

  // Several fields in one save: the picker of the linked record writes its kind and id together
  // (the route refuses only one of the pair). `true` — it was taken.
  const patchTask = async (patch: Record<string, unknown>): Promise<boolean> => {
    let taken = false
    try {
      const res = await fetch(`/api/v1/tasks/${taskId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...(orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>) },
        body: JSON.stringify(patch),
      })
      taken = res.ok
      if (!res.ok) toast.error(await mutationError(res, t("updateFailed")))
      await fetchTask()
    } catch (err) { console.error(err); toast.error(t("updateFailed")) }
    return taken
  }

  // Update a single custom field value (server merges via JSONB partial-update).
  //
  // KNOWN LIMITATION (deferred to Roadmap #11 Phase C — optimistic updates):
  // No client-side queuing. Rapid double-click on two different cells fires
  // two concurrent PATCHes; the server reads `existing.customFields` for the
  // second request BEFORE the first commits, losing the first change. Same
  // pattern is in the list-view cells; addressed together with optimistic
  // updates + write-queue in Phase C.
  const updateCustomField = async (fieldName: string, value: unknown): Promise<void> => {
    const res = await fetch(`/api/v1/tasks/${taskId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...(orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>) },
      body: JSON.stringify({ customFields: { [fieldName]: value } }),
    })
    if (!res.ok) throw new Error(await mutationError(res, t("updateFailed")))
    fetchTask()
  }

  const STATUS_LABELS: Record<string, string> = {
    pending: t("statusTodo"),
    todo: t("statusTodo"),
    in_progress: t("statusInProgress"),
    completed: t("statusCompleted"),
    cancelled: t("statusCancelled"),
    // Canonical board stages — without these the header badge shows the raw
    // key (user-reported: lowercase "backlog" chip on a board task).
    backlog: t("statusBacklog"),
    testing: t("statusTesting"),
    review: t("statusReview"),
    done: t("statusCompleted"),
  }

  const fetchTask = useCallback(async () => {
    try {
      const res = await fetch(`/api/v1/tasks/${taskId}`, {
        headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
      })
      const json = await res.json()
      if (json.success) {
        setTask(json.data)
      } else {
        setError(json.error || t("failedToLoad"))
      }
    } catch {
      setError(t("failedToLoad"))
    } finally {
      setLoading(false)
    }
  }, [taskId, orgId, t])

  useEffect(() => { fetchTask() }, [fetchTask])
  // A voice edit to THIS task was just saved: show the new values, so the
  // user can see on the card whether everything is right.
  useEffect(() => {
    const onChanged = (event: Event) => {
      const detail = (event as CustomEvent<VoiceRecordChangedDetail>).detail
      if (detail?.entityType === "task" && detail.entityId === taskId) void fetchTask()
    }
    window.addEventListener(VOICE_RECORD_CHANGED_EVENT, onChanged)
    return () => window.removeEventListener(VOICE_RECORD_CHANGED_EVENT, onChanged)
  }, [fetchTask, taskId])

  const handleStatusChange = async (newStatus: string) => {
    if (!task || newStatus === task.status) return
    // A status alone cannot move a card between lanes: resolveLaneKey prefers
    // boardColumnKey, so the card would snap back to its old column on the next
    // load and the strip would look like it had done nothing. The board's list
    // view already co-writes the lane; the modal has to as well.
    const before = task.status
    const lane = (boardColumns ?? resolvedBoardColumns ?? []).find((c) => c.key === newStatus)?.columnKey
    setUpdatingStatus(true)
    try {
      const res = await fetch(`/api/v1/tasks/${taskId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>),
        },
        body: JSON.stringify(lane ? { status: newStatus, boardColumnKey: lane } : { status: newStatus }),
      })
      if (res.ok) {
        await fetchTask()
        // One press finishes a task, so one press takes it back.
        if (isClosedStatus(newStatus) && !isClosedStatus(before)) toast.success(t(newStatus === "cancelled" ? "card.off" : "card.done"), { duration: 8000, action: { label: t("card.undo"), onClick: () => void putBack(before) } })
      } else toast.error(await mutationError(res, t("updateFailed")))
    } catch (err) { console.error(err); toast.error(t("updateFailed")) } finally { setUpdatingStatus(false) }
  }

  const putBack = async (status: string) => {
    const lane = (boardColumns ?? resolvedBoardColumns ?? []).find((c) => c.key === status)?.columnKey
    await patchTask(lane ? { status, boardColumnKey: lane } : { status })
  }

  const addToCalendar = async () => {
    if (!task?.dueDate || syncing) return
    setSyncing(true)
    try {
      const res = await fetch("/api/v1/integrations/google-calendar", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>) },
        body: JSON.stringify({ summary: task.title, description: task.description || "", startTime: task.dueDate }),
      })
      const json = await res.json()
      if (json.success) toast.success(t("syncSuccess"))
      else if (res.status === 403 || json.error?.includes("not connected")) {
        if (confirm(t("syncNotConnected"))) window.location.href = "/settings/integrations"
      } else toast.error(json.error || t("syncFailed"))
    } catch { toast.error(t("syncFailed")) } finally { setSyncing(false) }
  }

  const handleDelete = async () => {
    const res = await fetch(`/api/v1/tasks/${taskId}`, {
      method: "DELETE",
      headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
    })
    if (!res.ok) throw new Error(await mutationError(res, tc("errorDeleteFailed")))
    if (modal) { onMutated?.(); onClose?.() } else { router.push("/tasks") }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    )
  }

  if (error || !task) {
    return (
      <div className="space-y-3">
        {modal ? (
          <Button variant="ghost" size="sm" onClick={onClose}><ArrowLeft className="h-4 w-4 mr-1" /> {tc("back")}</Button>
        ) : (
          <Link href="/tasks">
            <Button variant="ghost" size="sm"><ArrowLeft className="h-4 w-4 mr-1" /> {tc("back")}</Button>
          </Link>
        )}
        <p className="py-10 text-center text-muted-foreground">{error || t("taskNotFound")}</p>
      </div>
    )
  }

  // A board task walks its board's own columns; any other — three plain stages, and «cancelled» stands in «Ещё».
  const stages: CardStage[] = boardColumns?.length ? boardColumns
    : resolvedBoardColumns?.length ? resolvedBoardColumns
    : PLAIN_STAGES.map((key) => ({ key, label: STATUS_LABELS[key] }))
  const stageLabel = stages.find((stage) => pipeStatusBucket(stage.key) === pipeStatusBucket(task.status))?.label ?? STATUS_LABELS[task.status] ?? task.status
  const linked = task.relatedType && task.relatedId && task.relatedName && RELATED_TYPE_ROUTES[task.relatedType]
    ? { text: `${tc(task.relatedType)}: ${task.relatedName}`, href: `${RELATED_TYPE_ROUTES[task.relatedType]}/${task.relatedId}` } : null
  const org = orgId ? String(orgId) : undefined
  const more: MoreItem[] = [
    ...(task.dueDate ? [{ id: "calendar", label: t("card.toCalendar"), sub: "Google Calendar", icon: <CalendarPlus />, onClick: () => void addToCalendar(), testId: "more-calendar" }] : []),
    ...(isTourCompleted("taskDetail") && !activeTour ? [{ id: "tour", label: tc("replayTour"), sub: t("card.tourText"), icon: <Route />, onClick: () => { resetTour("taskDetail"); setTimeout(() => startTour("taskDetail"), 50) } }] : []),
    ...(isClosedStatus(task.status) ? [] : [{ id: "cancel", label: t("card.callOff"), sub: t("card.callOffText"), icon: <Ban />, onClick: () => void handleStatusChange("cancelled"), testId: "more-cancel" }]),
    { id: "delete", label: t("deleteTask"), sub: t("card.deleteText"), icon: <Trash2 />, onClick: () => setDeleteOpen(true), danger: true, testId: "more-delete" },
  ]
  const write = () => { comment.current?.scrollIntoView?.({ behavior: "smooth", block: "center" }); comment.current?.focus({ preventScroll: true }) }

  // The card is laid out by its own width: the menu beside it may be open or folded.
  return (
    <div className="grid gap-4 @container" data-testid="task-card">
      <TaskMeetingNotice taskId={taskId} blocked={blockedMeetingScope === meetingScope} onNavigate={modal ? onClose : undefined} />
      <div className="flex flex-wrap items-center gap-2">
        {modal ? <span className="mr-auto" /> : <Button asChild variant="ghost" className="mr-auto h-11 !rounded-xl px-2 text-[15px]"><Link href="/tasks" data-testid="card-back"><ArrowLeft aria-hidden />{t("card.list")}</Link></Button>}
        <MadeThrough type="task" id={task.id} />
        <span aria-hidden className="hidden basis-full max-[640px]:block" />
        <HelpButton slug="task-detail" variant="label" className="max-[640px]:h-11 max-[640px]:!rounded-xl max-[640px]:px-3 max-[640px]:[&_svg]:mr-1" />
        <Button variant="outline" className="h-11 !rounded-xl text-[15px] max-[640px]:min-w-0 max-[640px]:flex-1 max-[640px]:gap-1.5 max-[640px]:px-2" data-testid="card-edit" onClick={() => setFormOpen(true)}><Pencil aria-hidden /><span className="max-[640px]:hidden">{tc("edit")}</span><span className="hidden max-[640px]:inline">{t("card.change")}</span></Button>
        <MoreActions className="!flex-none" triggerClassName="min-h-11 whitespace-nowrap max-[640px]:px-3" items={more} />
      </div>

      <TaskHero
        task={task} checklist={task.checklist ?? []} stages={stages} stageLabel={stageLabel} link={linked}
        repeats={task.recurrenceRule ? describeRecurrence(task.recurrenceRule, tForms as any) : null}
        busy={updatingStatus} onStage={(key) => void handleStatusChange(key)} onWrite={write} onDue={(day) => patchTask({ dueDate: day })}
      />
      <AdvisorRecordWidget entityType="task" entityId={task.id} orgId={org} collapsed />

      <div className="grid items-start gap-4 @[900px]:grid-cols-[minmax(0,1.62fr)_minmax(0,1fr)]">
        <div className="grid min-w-0 gap-4">
          {task.description && <Block title={t("card.what")} testId="task-description"><p className="whitespace-pre-wrap [overflow-wrap:anywhere]"><LinkedText text={task.description} /></p></Block>}
          <TaskChecklist taskId={task.id} orgId={org} items={task.checklist ?? []} onRefresh={fetchTask} />
          <TaskComments taskId={task.id} orgId={org} comments={task.comments ?? []} inputRef={comment} onRefresh={fetchTask} />
        </div>
        <div className="grid min-w-0 gap-4">
          <TaskDetails task={task} users={users} orgId={org} onPatch={async (patch) => { await patchTask(patch) }} />
          <TaskFiles taskId={task.id} orgId={org} files={task.attachments ?? []} onRefresh={fetchTask} />

          {/* Recurrence series panel — Roadmap #22 follow-up.
              Two modes:
                · This task IS the parent (recurrenceRule set, no parentId):
                  list all child instances chronologically with status pills.
                · This task is a child (recurrenceParentId set): show a
                  compact "Part of series" link pointing back to the parent.
              "Stop series" button on the parent PATCHes recurrenceRule to
              null — existing children stay, no more spawns occur. */}
          {(task.recurrenceRule || task.recurrenceParentId) && (
            <Block title={tForms("seriesTitle") || "Series"} testId="task-series" side={task.recurrenceRule && <Button size="sm" variant="outline" onClick={() => setStopSeriesOpen(true)}>{tForms("seriesStopButton") || "Stop series"}</Button>}>
              <div className="space-y-2">
                {task.recurrenceParentId && task.recurrenceParent ? (
                  // Child mode — link back to the parent.
                  <div className="flex items-center gap-2 text-sm">
                    <span className="text-muted-foreground">{tForms("seriesPartOf") || "Part of"}:</span>
                    <Link
                      href={`/tasks/${task.recurrenceParent.id}`}
                      className="text-primary hover:underline flex items-center gap-1 truncate"
                    >
                      <ExternalLink className="h-3 w-3 shrink-0" />
                      <span className="truncate">{task.recurrenceParent.title}</span>
                    </Link>
                  </div>
                ) : (
                  // Parent mode — show parent + every child in order.
                  <>
                    <div className="mb-1 text-sm text-muted-foreground">
                      {describeRecurrence(task.recurrenceRule || "", tForms as any)}
                      {task.recurrenceCount !== null && task.recurrenceCount !== undefined && (
                        <span> · {tForms("seriesRemaining", { count: task.recurrenceCount }) || `${task.recurrenceCount} remaining`}</span>
                      )}
                    </div>
                    {/* Parent first, then children (each row is clickable) */}
                    <SeriesRow
                      task={{ id: task.id, title: task.title, status: task.status, dueDate: task.dueDate }}
                      isCurrent label={STATUS_LABELS[task.status] ?? task.status}
                    />
                    {(task.recurrenceChildren ?? []).map((child) => (
                      <SeriesRow
                        key={child.id}
                        task={child}
                        isCurrent={false} label={STATUS_LABELS[child.status] ?? child.status}
                      />
                    ))}
                  </>
                )}
              </div>
            </Block>
          )}

          {/* Custom Fields */}
          {customFieldDefs.length > 0 && (
            <Block title={t("customFieldsTitle")} testId="task-custom-fields">
              <div className="space-y-3">
                {customFieldDefs.map(def => (
                  <div key={def.id}>
                    <label className="mb-1 block text-sm text-muted-foreground">
                      {def.fieldLabel}
                      {def.isRequired && <span className="text-red-500 ml-0.5">*</span>}
                    </label>
                    <InlineCustomFieldCell
                      def={def}
                      value={task.customFields?.[def.fieldName]}
                      onSave={(v) => updateCustomField(def.fieldName, v)}
                    />
                  </div>
                ))}
              </div>
            </Block>
          )}
          <p className="px-1 text-sm text-muted-foreground">{task.creator ? t("card.madeBy", { name: task.creator.name, day: day(task.createdAt) }) : t("card.madeOn", { day: day(task.createdAt) })}, {t("card.changed", { when: moment(task.updatedAt) })}</p>
        </div>
      </div>

      {/* Edit Form */}
      <TaskForm
        open={formOpen}
        onOpenChange={setFormOpen}
        onSaved={fetchTask}
        initialData={task}
        orgId={orgId}
      />

      {/* Delete Dialog */}
      <DeleteConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        onConfirm={handleDelete}
        title={t("deleteTask")}
        itemName={task.title}
      />

      {/* Stop-series Dialog — Roadmap #22 follow-up. Calls the dedicated
          /stop-series endpoint which atomically clears the recurrenceRule
          on the parent AND every child (architect P0 fix — without this,
          completing any child respawns the series). */}
      <ConfirmDialog
        open={stopSeriesOpen}
        onOpenChange={setStopSeriesOpen}
        title={tForms("seriesStopButton") || "Stop series"}
        // Non-destructive: /stop-series only clears recurrenceRule on parent + children.
        description={tForms("seriesStopConfirm") || "Stop this series? Existing instances stay, but no new ones will be created."}
        confirmVariant="default"
        confirmLabel={tForms("seriesStopButton") || "Stop series"}
        loadingLabel={tForms("seriesStoppingLabel") || "Stopping..."}
        onConfirm={async () => {
          try {
            const res = await fetch(`/api/v1/tasks/${task.id}/stop-series`, {
              method: "POST",
            })
            if (!res.ok) throw new Error((await res.json()).error || "Failed")
            toast.success(tForms("seriesStoppedToast") || "Series stopped")
            fetchTask()
          } catch (e) {
            toast.error(e instanceof Error ? e.message : "Failed")
            // Re-throw so ConfirmDialog's handleConfirm keeps the
            // dialog open and shows the inline error — otherwise on API
            // failure the toast flashes once and the dialog closes as if
            // the stop succeeded (Codex review 2026-05-28).
            throw e
          }
        }}
      />
    </div>
  )
}
