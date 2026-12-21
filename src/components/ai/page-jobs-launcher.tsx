"use client"

/**
 * «Da Vinci» in the header of every page (owner 2026-12-21, mock `docs/mockups/menu-setup-davinci` — «Давай»): one
 * button with the number of things Da Vinci can do here. It opens the jobs with a file that this section already has
 * (src/lib/ai/page-jobs.ts) and a question to ask.
 *
 * It gives no right: a job is offered only to someone its own screen lets in, and opening it is going to that
 * screen. The question goes to the same Da Vinci conversation as every other entry (`davinci:open`).
 */
import { useState } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { ChevronRight, FileText, FileUp, ListPlus, ScanText, Send, Sparkles, type LucideIcon } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { NewMark } from "@/components/record-actions/record-actions"
import { useNewMark } from "@/components/record-actions/use-new-mark"
import { PAGE_JOBS, pageJobIds, pageQuestion, type PageJob, type PageJobId } from "@/lib/ai/page-jobs"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { isAdmin } from "@/lib/constants"
import { checkPermission, type Role } from "@/lib/permissions"

const JOB_ICONS: Record<PageJobId, LucideIcon> = {
  "bill-file": ScanText,
  "bank-statement": FileUp,
  "requisites-file": ScanText,
  "template-word": FileText,
  "price-list": ListPlus,
}

function JobRow({ job, onOpen }: { job: PageJob; onOpen: (job: PageJob) => void }) {
  const t = useTranslations("pageJobs")
  const mark = useNewMark(job.feature)
  const Icon = JOB_ICONS[job.id]
  return (
    <li>
      <button
        type="button"
        data-testid="page-job"
        data-job={job.id}
        onClick={() => { mark.seen(); onOpen(job) }}
        className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary" aria-hidden><Icon className="h-[18px] w-[18px]" /></span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 text-sm font-semibold leading-snug">{t(`jobs.${job.id}.title`)}{mark.isNew && <NewMark />}</span>
          <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">{t(`jobs.${job.id}.text`)}</span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
    </li>
  )
}

export function PageJobsLauncher() {
  const t = useTranslations("pageJobs")
  const pathname = usePathname() ?? ""
  const tab = useSearchParams()?.get("tab") ?? null
  const router = useRouter()
  const { data: session } = useSession()
  const { has } = useOrgModules()
  const [open, setOpen] = useState(false)
  const [asked, setAsked] = useState("")
  const mark = useNewMark("davinci.page")

  const role = ((session?.user as { role?: string } | undefined)?.role || "viewer") as Role
  const jobs = pageJobIds(pathname, tab).map((id) => PAGE_JOBS[id]).filter((job) => (
    has(job.module) && (!job.needs || has(job.needs)) && (!job.adminOnly || isAdmin(role))
      && checkPermission(role, job.scope, job.action)
  ))
  const answers = has("ai")
  const count = jobs.length + (answers ? 1 : 0)
  // Nothing to offer: no job of this section is this person's, and the organization has no Da Vinci to ask.
  if (count === 0) return null

  const example = t(`questions.${pageQuestion(pathname, has)}`)
  const ask = (question: string) => {
    const text = question.trim()
    if (!text) return
    setOpen(false)
    setAsked("")
    window.dispatchEvent(new CustomEvent("davinci:open", { detail: { query: text } }))
  }

  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); if (next) mark.seen() }}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid="page-jobs-open"
          data-count={count}
          title={t("open")}
          aria-label={`${t("open")} — ${t("count", { count })}`}
          className="relative flex shrink-0 items-center gap-1.5 rounded-full border border-input bg-card px-2.5 py-1.5 text-sm font-medium text-foreground transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-3"
        >
          <Sparkles className="h-4 w-4 text-primary" aria-hidden />
          <span className="hidden lg:inline">{t("button")}</span>
          <span className="rounded-full bg-primary/10 px-1.5 py-px text-xs font-semibold tabular-nums text-primary">
            <span className="sm:hidden">{count}</span>
            <span className="hidden sm:inline">{t("count", { count })}</span>
          </span>
          {mark.isNew && <NewMark className="absolute -right-2 -top-2" />}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(23rem,calc(100vw-1.5rem))] p-3" data-testid="page-jobs">
        <div className="flex items-center gap-2 px-2 pb-2">
          <Sparkles className="h-4 w-4 text-primary" aria-hidden />
          <h2 className="flex-1 text-sm font-semibold">{t("title")}</h2>
          <button type="button" className="text-xs font-medium text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={() => setOpen(false)}>{t("close")}</button>
        </div>
        {jobs.length > 0 ? (
          <ul className="space-y-0.5">
            {jobs.map((job) => <JobRow key={job.id} job={job} onOpen={(chosen) => { setOpen(false); router.push(chosen.href) }} />)}
          </ul>
        ) : <p className="px-2 pb-1 text-sm text-muted-foreground" data-testid="page-jobs-none">{t("jobsNone")}</p>}
        {answers && (
          <form className="mt-2 border-t border-border px-2 pt-3" onSubmit={(e) => { e.preventDefault(); ask(asked) }}>
            <label htmlFor="page-jobs-ask" className="text-xs font-semibold text-muted-foreground">{t("askLabel")}</label>
            <div className="mt-1.5 flex gap-2">
              <input
                id="page-jobs-ask"
                value={asked}
                onChange={(e) => setAsked(e.target.value)}
                placeholder={t("askPlaceholder")}
                maxLength={500}
                className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <button
                type="submit"
                data-testid="page-jobs-ask"
                data-crm-button="outline"
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border border-input bg-card px-3 text-sm font-medium transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Send className="h-3.5 w-3.5" aria-hidden /> {t("ask")}
              </button>
            </div>
            <button
              type="button"
              data-testid="page-jobs-example"
              onClick={() => ask(example)}
              className="mt-2 block w-full rounded-md px-1 py-1 text-left text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              {t("example")} <span className="font-medium text-foreground">«{example}»</span>
            </button>
          </form>
        )}
        {jobs.length > 0 && <p className="mt-2 px-2 text-[11px] leading-snug text-muted-foreground">{t("readsOnly")}</p>}
      </PopoverContent>
    </Popover>
  )
}
