"use client"

/**
 * «Mənim işlərim» — the worker's phone (docs/module-plans/manufacturing.md): what to do now, of what
 * size, by what day, and two big buttons. No prices and no customer: the route does not send them.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { Check, FileText, Loader2, Play, TriangleAlert } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { HelpButton } from "@/components/help/help-button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { FinishDialog } from "@/components/manufacturing/finish-dialog"
import { Chip, DrawingPicture, useWorkshopText, WorkshopError, workshopRequest, type Drawing } from "@/components/manufacturing/workshop"
import { startVisibleInterval } from "@/lib/client/visible-interval"
import { PROBLEMS } from "@/lib/manufacturing/order-state"

interface Job {
  stageId: string; stage: string; plannedMinutes: number; running: boolean; canStart: boolean; waitsFor: string | null; problem: string | null
  orderId: string; number: string; name: string; quantity: number; unit: string | null; dueDate: string; daysLate: number; note: string | null; drawing: Drawing | null
}

export default function MyWorkPage() {
  const t = useTranslations("manufacturing.work")
  const tc = useTranslations("manufacturing.common")
  const say = useWorkshopText()
  const [jobs, setJobs] = useState<Job[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [asking, setAsking] = useState<string | null>(null)
  const [finishing, setFinishing] = useState<Job | null>(null)
  const reads = useRef(0)

  const load = useCallback(async () => {
    const read = ++reads.current
    try {
      const data = await workshopRequest<{ jobs: Job[] }>("/my-work")
      if (read !== reads.current) return
      setJobs(data.jobs)
      setFailed(false)
    } catch {
      if (read === reads.current) setFailed(true)
    }
  }, [])
  useEffect(() => {
    void load()
    return startVisibleInterval(() => void load(), 60_000)
  }, [load])

  async function press(job: Job, body: Record<string, unknown>, done?: string) {
    if (busy) return
    setBusy(job.stageId)
    try {
      await workshopRequest(`/orders/${job.orderId}/stages/${job.stageId}`, { method: "PATCH", body })
      if (done) toast.success(done)
      setAsking(null)
    } catch (error) {
      const code = error instanceof WorkshopError ? error.code : ""
      if (code === "MINUTES_REQUIRED") { setFinishing(job); return }
      // Pressed twice, or the foreman was quicker: what was wanted is already so.
      if (code !== "ALREADY_STARTED" && code !== "ALREADY_DONE") toast.error(say.problem(error))
    } finally {
      await load()
      setBusy(null)
    }
  }

  // Everything under way is in front; with nothing under way — the one that can start.
  const running = jobs?.filter((job) => job.running) ?? []
  const now = running.length > 0 ? running : (jobs?.filter((job) => job.canStart).slice(0, 1) ?? [])
  const then = jobs?.filter((job) => !now.includes(job)) ?? []

  return (
    <div className="mx-auto w-full max-w-lg flex-1 p-4 pb-16 md:p-6" data-testid="my-work">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
        <HelpButton slug="manufacturing-my-work" variant="label" />
      </div>
      {jobs === null ? (
        failed ? <p className="mt-6 rounded-xl border border-dashed p-8 text-center text-sm">{tc("loadFailed")}</p>
          : <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted-foreground">{jobs.length > 0 ? t("count", { count: jobs.length }) : t("none")}</p>
          {jobs.length === 0 && <p className="mt-5 rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">{t("noneHint")}</p>}
          {jobs.length > 0 && now.length === 0 && <p className="mt-5 rounded-xl border bg-card p-4 font-semibold">{t("cannotStart")}</p>}
          {now.map((job) => (
            <JobNow
              key={job.stageId}
              job={job}
              busy={busy === job.stageId}
              asking={asking === job.stageId}
              onAsk={(open) => setAsking(open ? job.stageId : null)}
              onStart={() => void press(job, { action: "start" }, t("started", { stage: job.stage }))}
              onFinish={() => void press(job, { action: "finish" }, t("finished", { stage: job.stage }))}
              onProblem={(problem, note) => void press(job, { action: "problem", problem, note: note || null }, t("masterKnows"))}
            />
          ))}
          {then.length > 0 && (
            <section className="mt-7">
              <h2 className="px-0.5 pb-2 text-[15px] font-bold">{t("then")}</h2>
              <ul className="grid gap-2.5">
                {then.map((job) => (
                  <li key={job.stageId} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-xl border bg-card p-4">
                    <div className="min-w-0">
                      <b className="block">{job.stage}</b>
                      <span className="block text-sm text-muted-foreground">{job.name}, {say.pieces(job.quantity, job.unit)}</span>
                      {job.waitsFor && <span className="block text-sm text-muted-foreground">{t("waitsFor", { stage: job.waitsFor })}</span>}
                    </div>
                    <Chip tint={job.daysLate > 0 ? "bad" : "neutral"}>{say.shortDay(job.dueDate)}</Chip>
                    {job.canStart && <Button variant="outline" className="col-span-2 mt-2 h-11 w-full text-[15px]" disabled={busy !== null} onClick={() => void press(job, { action: "start" }, t("started", { stage: job.stage }))}><Play />{t("start")}</Button>}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
      <FinishDialog
        stage={finishing ? { id: finishing.stageId, name: finishing.stage } : null}
        onClose={() => setFinishing(null)}
        onFinish={async (minutes) => { if (finishing) await press(finishing, { action: "finish", minutes }, t("finished", { stage: finishing.stage })) }}
      />
    </div>
  )
}

function JobNow({ job, busy, asking, onAsk, onStart, onFinish, onProblem }: {
  job: Job; busy: boolean; asking: boolean
  onAsk: (open: boolean) => void
  onStart: () => void
  onFinish: () => void
  onProblem: (problem: string, note: string) => void
}) {
  const t = useTranslations("manufacturing.work")
  const tc = useTranslations("manufacturing.common")
  const tp = useTranslations("manufacturing.problems")
  const say = useWorkshopText()
  const [note, setNote] = useState("")
  const big = "h-14 w-full text-[17px] font-bold [&_svg]:size-5"
  return (
    <article className="mt-4 overflow-hidden rounded-2xl border bg-card shadow-sm" data-testid="job-now">
      {job.drawing?.image && <a href={job.drawing.url} target="_blank" rel="noopener"><DrawingPicture drawing={job.drawing} name={job.name} className="h-52 border-b p-3" /></a>}
      <div className="p-4">
        <h2 className="text-xl font-bold leading-tight">{job.stage}</h2>
        <p className="mt-1 text-[17px]">{job.name}, <b>{say.pieces(job.quantity, job.unit)}</b></p>
        {job.note && <p className="mt-3 whitespace-pre-wrap rounded-lg bg-muted/60 px-3 py-2.5 text-[15px]">{job.note}</p>}
        <p className="mt-3 text-sm text-muted-foreground">
          {job.plannedMinutes > 0 && <>{t("time", { time: say.time(job.plannedMinutes) })} · </>}
          <span className={job.daysLate > 0 ? "font-bold text-red-700 dark:text-red-300" : undefined}>{t("due", { date: say.day(job.dueDate) })}{job.daysLate > 0 && ` · ${tc("late", { count: job.daysLate })}`}</span>
        </p>
        {job.drawing && !job.drawing.image && <Button asChild variant="outline" className="mt-3 h-11"><a href={job.drawing.url} target="_blank" rel="noopener"><FileText />{tc("openDrawing")}</a></Button>}
        {job.problem && (
          <div className="mt-3" role="status">
            <Chip tint="bad"><TriangleAlert aria-hidden />{tp(job.problem as never)}</Chip>
            <span className="ml-2 text-sm text-muted-foreground">{t("masterKnows")}</span>
          </div>
        )}
        {asking ? (
          <div className="mt-4 grid gap-2.5">
            <b className="text-[17px]">{t("whatStops")}</b>
            <div className="space-y-1.5">
              <Label htmlFor={`note-${job.stageId}`} className="text-sm">{t("noteLabel")}</Label>
              <Input id={`note-${job.stageId}`} value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} className="h-12" />
            </div>
            {PROBLEMS.map((problem) => <Button key={problem} variant="outline" className="h-12 w-full justify-start text-[15px] font-semibold" disabled={busy} onClick={() => onProblem(problem, note.trim())}>{tp(problem)}</Button>)}
            <Button variant="ghost" className="h-12 w-full text-[15px]" onClick={() => onAsk(false)}>{t("back")}</Button>
          </div>
        ) : (
          <div className="mt-4 grid gap-2.5">
            {job.running
              ? <Button className={big} disabled={busy} onClick={onFinish}>{busy ? <Loader2 className="animate-spin" /> : <Check />}{t("finish")}</Button>
              : <Button className={big} disabled={busy} onClick={onStart}>{busy ? <Loader2 className="animate-spin" /> : <Play />}{t("start")}</Button>}
            {!job.problem && <Button variant="outline" className="h-12 w-full text-[15px]" disabled={busy} onClick={() => onAsk(true)}><TriangleAlert />{t("problem")}</Button>}
          </div>
        )}
      </div>
    </article>
  )
}
