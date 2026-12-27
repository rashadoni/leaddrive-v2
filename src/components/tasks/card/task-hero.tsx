"use client"

/** The dark band of a task: what it is, how it stands, the one thing to do now, how far it has come. */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { CalendarClock, Check, ClipboardCheck, Loader2, MessageCircle, Play, Repeat, RotateCcw } from "lucide-react"
import { fieldClass, HERO, LIGHT, localDay, QUIET } from "@/components/invoices/board/kit"
import { pipeStatusBucket } from "@/lib/tasks/status-pipeline"
import { cn } from "@/lib/utils"
import { useCardDays } from "./kit"
import { checklistOf, dayOf, daysTo, stageBack, stageFor, taskGroup, type CardCheck, type CardStage } from "./model"

export interface HeroTask {
  title: string
  status: string
  dueDate: string | null
  completedAt: string | null
  createdAt: string
  assignee?: { name: string } | null
}

export function TaskHero({ task, checklist, stages, stageLabel, link, repeats, busy, onStage, onWrite, onDue }: {
  task: HeroTask
  checklist: readonly CardCheck[]
  /** The columns of the task's board, or the three plain stages. */
  stages: readonly CardStage[]
  /** The task's own stage in words, also when the board has no such column. */
  stageLabel: string
  /** What the task is about: «Сделка — …». */
  link: { text: string; href: string } | null
  repeats: string | null
  busy: boolean
  onStage: (key: string) => void
  onWrite: () => void
  /** Saves another day; `false` — it was not taken, and the form stays. */
  onDue: (day: string) => Promise<boolean>
}) {
  const t = useTranslations("tasks.card")
  const locale = useLocale()
  const way = useRef<HTMLOListElement>(null)
  // A board may have more columns than a phone shows: the one the task stands in is brought into sight.
  useEffect(() => { const list = way.current, here = list?.querySelector<HTMLElement>("[aria-current]"); if (list && here) list.scrollLeft = here.offsetLeft - (list.clientWidth - here.offsetWidth) / 2 }, [task.status, stages.length])
  const { day } = useCardDays()
  const [moving, setMoving] = useState(false)
  const today = localDay()
  const { group, left } = taskGroup(task.status, task.dueDate, today)
  const checks = checklistOf(checklist)
  const until = left === null ? null : left === 0 ? t("dueToday") : t("daysLeft", { days: left })
  const headline = group === "late" ? t("late", { days: -(left ?? 0) }) : group === "done" ? t("done") : group === "off" ? t("off") : group === "new" ? t("notStarted") : until ? `${stageLabel}, ${until}` : stageLabel
  const overBy = group === "done" && task.dueDate && task.completedAt ? -(daysTo(task.dueDate, dayOf(task.completedAt)) ?? 0) : null
  const sub = group === "late" ? [t("dueWas", { day: day(task.dueDate) }), checks.next && t("checksLeft", { count: checks.total - checks.done })].filter(Boolean).join(" ")
    : group === "done" ? (task.completedAt ? `${t("doneOn", { day: day(task.completedAt) })}${overBy === null ? "" : `, ${overBy > 0 ? t("doneLate", { days: overBy }) : t("doneInTime")}`}` : "")
    : group === "off" ? t("offText")
    : checks.next ? t("nextCheck", { title: checks.next.title })
    : group === "new" ? (until ? t("startWithDue", { until: until.charAt(0).toLocaleUpperCase(locale) + until.slice(1) }) : t("startText"))
    : checks.total > 0 ? t("checksDone") : task.dueDate ? "" : t("noDue")

  const finish = stageFor(stages, "done")
  const start = stageFor(stages, "in_progress")
  const back = stageBack(stages)
  const quiet = cn(QUIET, "max-[480px]:flex-1 max-[480px]:gap-1.5 max-[480px]:px-1.5 max-[480px]:text-[14.5px]")
  const press = (id: string, icon: ReactNode, label: ReactNode, onClick: () => void, main: boolean) => (
    <button key={id} type="button" data-testid={`task-${id}`} disabled={busy} onClick={onClick} className={main ? cn(LIGHT, "max-[480px]:w-full") : quiet}>{main && busy ? <Loader2 className="animate-spin" aria-hidden /> : icon}{label}</button>
  )
  const finishing = (main: boolean) => finish && press("finish", <Check aria-hidden />, t("finish"), () => onStage(finish.key), main)
  const writing = press("write", <MessageCircle aria-hidden />, t("write"), onWrite, false)
  const due = (main: boolean) => press("due", <CalendarClock aria-hidden />, main ? t("moveDue") : <><span className="max-[480px]:sr-only">{task.dueDate ? t("moveDue") : t("setDue")}</span><span aria-hidden className="hidden max-[480px]:inline">{t("due")}</span></>, () => setMoving(true), main)
  const buttons = group === "late" ? [due(true), finishing(false), writing]
    : group === "new" ? [start ? press("start", <Play aria-hidden />, t("start"), () => onStage(start.key), true) : finishing(true), writing, due(false)]
    : group === "work" ? [finishing(true), writing, due(false)]
    : [back && press("back", <RotateCcw aria-hidden />, t("back"), () => onStage(back.key), true), writing]

  const current = stages.findIndex((stage) => pipeStatusBucket(stage.key) === pipeStatusBucket(task.status))
  const age = Math.max(0, -(daysTo(task.createdAt, today) ?? 0))
  const open = group !== "done" && group !== "off"
  const [measure, figure] = checks.total > 0 ? [t("checks"), t("checksOf", { done: checks.done, total: checks.total })]
    : open && left !== null ? (left < 0 ? [t("lateBy"), t("days", { days: -left })] : [t("untilDue"), left === 0 ? t("today") : t("days", { days: left })])
    : [t("age"), t("days", { days: age })]

  return (
    <section className={HERO} data-testid="task-hero" data-group={group}>
      <div className="grid gap-5 p-4 @[760px]:grid-cols-[minmax(0,1fr)_minmax(0,300px)] @[760px]:gap-7 @[760px]:p-6 @[1010px]:grid-cols-[minmax(0,1fr)_minmax(0,340px)] @[1010px]:p-7">
        <div className="grid content-start gap-2">
          <div className="flex items-center gap-3.5">
            <span aria-hidden className="grid h-[50px] w-[50px] shrink-0 place-items-center rounded-2xl bg-[#ffdcc4] text-[#7a2c03]"><ClipboardCheck className="h-6 w-6" /></span>
            <div className="min-w-0">
              <h1 className="text-[21px] font-bold leading-tight tracking-tight [overflow-wrap:anywhere]">{task.title}</h1>
              {link && <Link href={link.href} data-testid="task-link" className="mt-0.5 inline-block text-sm text-[#dcc9ba] underline underline-offset-4 [overflow-wrap:anywhere] hover:text-[#fff8f2]">{link.text}</Link>}
              {repeats && <p className="mt-0.5 flex items-center gap-1.5 text-sm text-[#dcc9ba]"><Repeat className="h-3.5 w-3.5 shrink-0" aria-hidden />{repeats}</p>}
            </div>
          </div>
          {moving ? <DueForm due={task.dueDate} onClose={() => setMoving(false)} onDue={onDue} /> : <>
            <p className={cn("mt-2 text-balance text-[27px] font-bold leading-[1.14] tracking-tight @[760px]:text-[32px]", group === "late" && "text-[#ffb3a8]")} data-testid="task-state">{headline}</p>
            {sub && <p className="max-w-[60ch] text-[#dcc9ba] [overflow-wrap:anywhere]" data-testid="task-sub">{sub}</p>}
            <div className="mt-2 flex flex-wrap gap-2.5">{buttons}</div>
          </>}
        </div>
        <div className="grid content-center gap-2 border-t border-white/15 pt-4 @[760px]:border-l @[760px]:border-t-0 @[760px]:pl-7 @[760px]:pt-0">
          <span className="font-medium text-[#dcc9ba]">{measure}</span>
          <strong className="text-[34px] font-bold leading-none tracking-[-0.03em] tabular-nums @[1010px]:text-[38px]" data-testid="task-measure">{figure}</strong>
          {checks.total > 0 && <span aria-hidden className="mt-1 block h-3 overflow-hidden rounded-full bg-white/15"><i className="block h-full rounded-full bg-[#6fd39d] transition-[width] duration-700 motion-reduce:transition-none" style={{ width: `${Math.round((checks.done / checks.total) * 100)}%` }} /></span>}
          <dl className="mt-1 grid grid-cols-2 gap-x-4 text-sm">
            <div className="min-w-0"><dt className="text-[#dcc9ba]">{t("due")}</dt><dd className="font-semibold">{task.dueDate ? day(task.dueDate) : t("none")}</dd></div>
            <div className="min-w-0"><dt className="text-[#dcc9ba]">{t("answers")}</dt><dd className="font-semibold [overflow-wrap:anywhere]">{task.assignee?.name ?? t("nobody")}</dd></div>
          </dl>
        </div>
      </div>
      <ol ref={way} className="relative flex gap-[3px] overflow-x-auto bg-black/20 [scrollbar-width:none]" aria-label={t("way")} data-tour-id="task-status">
        {stages.map((stage, index) => {
          const here = index === current
          const passed = current >= 0 && index < current && group !== "off"
          const when = index === 0 ? task.createdAt : here && group === "done" ? task.completedAt : null
          return (
            <li key={stage.columnKey ?? stage.key} className="-mr-[11px] flex min-w-[6.6rem] flex-1 last:mr-0">
              <button
                type="button" disabled={busy} aria-current={here ? "step" : undefined} data-stage={stage.key} data-crm-color-role="status" onClick={() => onStage(stage.key)}
                className={cn(
                  "flex min-h-[52px] w-full items-center justify-center gap-2 bg-white/[0.07] px-3 py-1.5 text-center text-[12px] font-semibold leading-tight text-[#dcc9ba] transition-colors hover:bg-white/[0.16] focus-visible:outline-none focus-visible:underline @[760px]:text-sm",
                  index === 0 ? "[clip-path:polygon(0_0,calc(100%-11px)_0,100%_50%,calc(100%-11px)_100%,0_100%)]" : index === stages.length - 1 ? "[clip-path:polygon(0_0,100%_0,100%_100%,0_100%,11px_50%)]" : "[clip-path:polygon(0_0,calc(100%-11px)_0,100%_50%,calc(100%-11px)_100%,0_100%,11px_50%)]",
                  here && "bg-[#ffdcc4] text-[#6b2703] hover:bg-[#ffdcc4]",
                )}
              >
                {passed && <Check className="hidden h-[18px] w-[18px] shrink-0 @[760px]:block" aria-hidden />}
                <span className="min-w-0 [overflow-wrap:break-word]">{stage.label}{when && <small className="block text-[11.5px] max-[480px]:hidden font-medium opacity-85 @[760px]:text-[13px]">{day(when)}</small>}</span>
              </button>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

/** Another day in two presses, without the whole form. */
function DueForm({ due, onClose, onDue }: { due: string | null; onClose: () => void; onDue: (day: string) => Promise<boolean> }) {
  const t = useTranslations("tasks.card")
  const [value, setValue] = useState(due ? dayOf(due) : "")
  const [saving, setSaving] = useState(false)
  const save = async (day: string) => {
    setSaving(true)
    const taken = await onDue(day).catch(() => false)
    setSaving(false)
    if (taken) onClose()
  }
  const submit = (event: FormEvent) => { event.preventDefault(); if (value) void save(value) }
  return (
    <form onSubmit={submit} className="mt-2 grid gap-3" data-testid="task-due-form" onKeyDown={(event) => { if (event.key === "Escape") onClose() }}>
      <p className="text-[22px] font-bold leading-tight">{t("dueAsk")}</p>
      <div className="flex flex-wrap gap-2">
        {([["tomorrow", 1], ["in3", 3], ["inWeek", 7]] as const).map(([id, shift]) => <button key={id} type="button" data-testid={`due-${id}`} disabled={saving} onClick={() => void save(localDay(shift))} className={cn(QUIET, "min-h-11")}>{t(id)}</button>)}
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        <input type="date" aria-label={t("due")} required value={value} onChange={(event) => setValue(event.target.value)} className={cn(fieldClass(true), "w-auto [color-scheme:dark]")} />
        <button type="submit" disabled={saving || !value} className={cn(LIGHT, "min-h-11")}>{saving && <Loader2 className="animate-spin" aria-hidden />}{t("save")}</button>
        <button type="button" disabled={saving} onClick={onClose} className={cn(QUIET, "min-h-11")}>{t("cancel")}</button>
      </div>
    </form>
  )
}
