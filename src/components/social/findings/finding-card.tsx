"use client"

/**
 * One finding: who wrote, where, when and what, with the way to the original — and, once opened, what is done about it
 * (owner 2026-12-25, mock-up docs/mockups/social-monitoring, «Давай»). Opened in its place, nothing scrolls inside.
 */
import { useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Ban, Check, ChevronDown, Copy, ExternalLink, LifeBuoy, ListChecks, Loader2, PencilLine, Scale, UserPlus } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { PhoneInput, isFullPhone } from "@/components/ui/phone-input"
import { Textarea } from "@/components/ui/textarea"
import { CardRequestError, Chip, Pill, sendJson, useMoments, type Tone } from "@/components/person-card/kit"
import { findName, FINDING_TONES, type FindingTone } from "@/lib/social/findings/model"
import type { FindingBrand, FindingView } from "@/lib/social/findings/store"
import { cn } from "@/lib/utils"
import { PlaceSign, usePlaceName } from "./place"

export interface FindingRights { write: boolean; ticket: boolean; task: boolean; lead: boolean; legal: boolean; seeLegal: boolean }
export const PILL_OF: Record<FindingTone, Tone> = { bad: "bad", neu: "plain", good: "good" }
const TONE_WORD: Record<FindingTone, string> = { bad: "negative", neu: "neutral", good: "positive" }
const LINK = "inline-flex min-h-10 items-center gap-1.5 text-[15px] font-semibold text-orange-800 underline decoration-orange-300 underline-offset-4 hover:decoration-current focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-orange-300 dark:decoration-orange-500/50 [&_svg]:h-4 [&_svg]:w-4"

export function Marked({ text, words }: { text: string; words: string[] }) {
  const found = findName(text, words)
  if (!found) return <>{text}</>
  const [at, length] = found
  return <>{text.slice(0, at)}<mark className="rounded bg-amber-200 px-0.5 text-inherit dark:bg-amber-700/60">{text.slice(at, at + length)}</mark>{text.slice(at + length)}</>
}

function Act({ icon, tint, name, about, pressed, onClick, busy, testId }: { icon: ReactNode; tint: string; name: string; about: string; pressed?: boolean; onClick: () => void; busy?: boolean; testId: string }) {
  return (
    <button type="button" data-crm-color-role="toggle" data-testid={testId} aria-pressed={pressed} disabled={busy} onClick={onClick}
      className={cn("flex min-h-16 min-w-0 items-center gap-3 rounded-2xl border bg-card px-3 py-2 text-left transition-colors hover:border-orange-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60", pressed && "border-orange-400 bg-orange-50 dark:bg-orange-500/10")}>
      <span aria-hidden className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-xl [&_svg]:h-5 [&_svg]:w-5", tint)}>{busy ? <Loader2 className="animate-spin" /> : icon}</span>
      <span className="min-w-0"><b className="block text-[15px] font-semibold leading-tight">{name}</b><small className="mt-0.5 block text-[13px] leading-snug text-muted-foreground">{about}</small></span>
    </button>
  )
}

type Draft = { id: string; replyText: string | null; status: string }

export function FindingCard({ finding, brands, can, open, always, onToggle, onChanged }: {
  finding: FindingView
  brands: FindingBrand[]
  can: FindingRights
  open: boolean
  /** One at a time: open and nothing to fold. */
  always?: boolean
  onToggle?: () => void
  /** Something was decided: `undoable` — it can be taken back from the message. */
  onChanged: (what: { id: string; said: string; undoable: boolean }) => void
}) {
  const t = useTranslations("socialFindings")
  const placeName = usePlaceName()
  const { moment } = useMoments()
  const [step, setStep] = useState<"reply" | "task" | "lead" | null>(null)
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [reply, setReply] = useState("")
  const [people, setPeople] = useState<Array<{ id: string; name: string | null; email: string }> | null>(null)
  const [lead, setLead] = useState({ name: finding.author ?? "", phone: finding.phone ?? "" })
  const [noPicture, setNoPicture] = useState(false)

  const names = finding.brands.map((id) => brands.find((brand) => brand.id === id)?.name).filter(Boolean).join(", ")
  const base = `/api/v1/social/mentions/${encodeURIComponent(finding.id)}`

  async function run(key: string, work: () => Promise<void>) {
    if (busy) return
    setBusy(key)
    try { await work() } catch (error) {
      const code = error instanceof CardRequestError ? error.body.code : null
      // Somebody else has already decided: the list is read again and says who.
      if (error instanceof CardRequestError && error.status === 409) { toast.error(t("moved")); onChanged({ id: finding.id, said: "", undoable: false }) }
      else toast.error(code === "phone_required" ? t("leadPhone") : t("failed"))
    } finally { setBusy(null) }
  }
  const decide = (action: "seen" | "replied" | "not_ours", said: string) => run(action, async () => {
    await sendJson(`/api/v1/social/findings/${encodeURIComponent(finding.id)}`, "POST", { action })
    onChanged({ id: finding.id, said, undoable: true })
  })
  const give = (path: string, said: string, body: unknown = {}) => run(path, async () => {
    await sendJson(`${base}/${path}`, "POST", body)
    onChanged({ id: finding.id, said, undoable: false })
  })
  const writeDraft = (reason?: string) => run(reason ?? "draft", async () => {
    const made = (await sendJson(`${base}/ai-drafts`, "POST", { autoSendPositive: false, ...(reason ? { regenerateReason: reason, sourceDraftId: draft?.id } : {}) })).data as Draft
    setDraft(made)
    if (made.replyText && made.status !== "blocked") setReply(made.replyText)
    else toast.info(t("reply.noDraft"))
  })
  function openStep(next: "reply" | "task" | "lead") {
    setStep((now) => (now === next ? null : next))
    if (next === "reply" && !draft && !reply) void writeDraft()
    if (next === "task" && !people) void run("people", async () => {
      const response = await fetch("/api/v1/users/assignable?module=boards")
      if (!response.ok) throw new Error(String(response.status))
      setPeople((await response.json()).data)
    })
  }
  const copyAndOpen = () => {
    // The window first: a browser lets a page open one only straight from the press.
    if (finding.url) window.open(finding.url, "_blank", "noopener,noreferrer")
    void navigator.clipboard?.writeText(reply).then(() => toast.success(t("reply.copied")), () => toast.error(t("reply.notCopied")))
  }

  const undecided = finding.shelf === "new" && can.write
  const shown = undecided && (open || always)
  const views = finding.views === null ? null : t("views", { n: finding.views, shown: finding.views.toLocaleString("ru") })
  return (
    <article data-testid="finding" data-finding={finding.id} className={cn("min-w-0 rounded-2xl border bg-card", shown && !always && "border-orange-300 dark:border-orange-500/50")}>
      <div className="flex min-w-0 flex-wrap gap-x-4 gap-y-3 p-4 sm:flex-nowrap sm:px-5">
        <PlaceSign place={finding.place} className="max-sm:hidden" />
        <div className="flex min-w-0 flex-1 basis-full flex-col gap-1.5 sm:basis-auto">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            <b className="min-w-0 text-[15px] font-semibold [overflow-wrap:anywhere]">{finding.author ?? t("noAuthor")}</b>
            {finding.handle && <span className="text-sm text-muted-foreground [overflow-wrap:anywhere]">@{finding.handle}</span>}
            {finding.shelf === "own" ? <Pill>{t("ownPost")}</Pill> : <Pill tone={PILL_OF[finding.tone]}>{t(`tone.${finding.tone}`)}</Pill>}
            {finding.wantsToBuy && <Pill tone="warn">{t("wantsToBuy")}</Pill>}
          </div>
          <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-muted-foreground">
            <span>{placeName(finding.place)}{finding.kind === "comment" ? `, ${t("comment")}` : ""}</span><span>{moment(finding.at)}</span>{views && <span>{views}</span>}{names && <span>{names}</span>}
          </p>
          {finding.title && <h3 className="text-base font-semibold leading-snug [overflow-wrap:anywhere]"><Marked text={finding.title} words={finding.words} /></h3>}
          {finding.text && <p data-testid="finding-text" className={cn("max-w-[72ch] whitespace-pre-line text-base leading-relaxed [overflow-wrap:anywhere]", !shown && "line-clamp-3")}><Marked text={finding.text} words={finding.words} /></p>}
          {finding.reprints.length > 0 && (
            <details data-testid="finding-reprints" className="text-sm text-muted-foreground"><summary className="w-fit cursor-pointer font-semibold underline-offset-4 hover:underline">{t("reprints", { n: finding.reprints.length })}</summary>
              <ul className="flex max-w-[72ch] flex-col gap-1 pt-1.5">{finding.reprints.map((one) => <li key={one.url} className="[overflow-wrap:anywhere]"><a href={one.url} target="_blank" rel="noopener noreferrer" className="font-semibold underline underline-offset-4">{one.name}</a>{one.title && ` ${one.title}`}</li>)}</ul>
            </details>
          )}
          {finding.decision && (
            <p data-testid="finding-decision" className="flex w-fit flex-wrap items-center gap-x-3 rounded-xl bg-emerald-50 px-3 py-1.5 text-sm font-semibold text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-200">
              <span className="inline-flex items-center gap-1.5"><Check aria-hidden className="h-4 w-4" />{t(`did.${finding.decision.kind}`)}{finding.decision.who ? `: ${finding.decision.who}` : ""}</span>
              {finding.decision.href && <Link href={finding.decision.href} className="underline underline-offset-4">{t("openRecord")}</Link>}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            {finding.url && <a href={finding.url} target="_blank" rel="noopener noreferrer" className={LINK}><ExternalLink aria-hidden />{t(finding.kind === "news" ? "openNews" : "openPost")}</a>}
            {finding.parentUrl && <a href={finding.parentUrl} target="_blank" rel="noopener noreferrer" className={LINK}>{t("openParent")}</a>}
            {undecided && !always && <Button variant="outline" data-testid="finding-toggle" aria-expanded={open} onClick={onToggle} className="h-10 text-[15px]">{open ? t("fold") : t("decide")}<ChevronDown aria-hidden className={cn("transition-transform", open && "rotate-180")} /></Button>}
            {undecided && !always && !open && <button type="button" className={LINK} disabled={Boolean(busy)} onClick={() => void decide("seen", t("did.seen"))}><Check aria-hidden />{t("seen")}</button>}
            {finding.undo && can.write && <button type="button" className={LINK} disabled={Boolean(busy)} onClick={() => void run("undo", async () => {
              await sendJson(`/api/v1/social/findings/${encodeURIComponent(finding.id)}`, "POST", { action: "undo" })
              onChanged({ id: finding.id, said: t("undone"), undoable: false })
            })}>{t("undo")}</button>}
          </div>
        </div>
        {finding.image && !noPicture && (
          // eslint-disable-next-line @next/next/no-img-element -- a picture of somebody else's post, served by our own preview route
          <img src={finding.image} alt={t("picture")} loading="lazy" decoding="async" onError={() => setNoPicture(true)} className="h-20 w-28 shrink-0 rounded-xl object-cover max-sm:h-40 max-sm:w-full" />
        )}
      </div>
      {shown && (
        <div data-testid="finding-decide" className="flex flex-col gap-4 border-t p-4 sm:p-5">
          <h3 className="text-base font-semibold">{t("whatNow")}</h3>
          <div className="grid gap-2.5 [grid-template-columns:repeat(auto-fit,minmax(min(100%,230px),1fr))]">
            <Act testId="act-reply" icon={<PencilLine />} tint="bg-orange-100 text-orange-800 dark:bg-orange-500/15 dark:text-orange-300" name={t("act.reply")} about={t("act.replyAbout")} pressed={step === "reply"} onClick={() => openStep("reply")} />
            {can.task && <Act testId="act-task" icon={<ListChecks />} tint="bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300" name={t("act.task")} about={t("act.taskAbout")} pressed={step === "task"} onClick={() => openStep("task")} />}
            {can.ticket && <Act testId="act-ticket" icon={<LifeBuoy />} tint="bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-200" name={t("act.ticket")} about={t("act.ticketAbout")} busy={busy === "convert-to-ticket"} onClick={() => void give("convert-to-ticket", t("did.ticket"))} />}
            {can.lead && (finding.wantsToBuy || more) && <Act testId="act-lead" icon={<UserPlus />} tint="bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300" name={t("act.lead")} about={t("act.leadAbout")} pressed={step === "lead"} onClick={() => openStep("lead")} />}
            {more && can.legal && <Act testId="act-legal" icon={<Scale />} tint="bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300" name={t("act.legal")} about={t("act.legalAbout")} busy={busy === "legal-case"} onClick={() => void give("legal-case", t("did.legal"))} />}
            {more && <Act testId="act-not-ours" icon={<Ban />} tint="bg-muted text-foreground" name={t("act.notOurs")} about={t("act.notOursAbout")} busy={busy === "not_ours"} onClick={() => void decide("not_ours", t("did.not_ours"))} />}
          </div>
          {step === "reply" && (
            <div className="flex flex-col gap-3 rounded-2xl bg-muted/50 p-4">
              <Textarea aria-label={t("reply.label")} data-testid="reply-text" value={reply} onChange={(event) => setReply(event.target.value)} placeholder={busy === "draft" ? t("reply.writing") : t("reply.placeholder")} rows={4} className="bg-card text-base leading-relaxed [field-sizing:content]" />
              <div className="flex flex-wrap items-center gap-2">
                {draft?.replyText ? (["too_long", "softer", "too_formal"] as const).map((reason) => <Chip key={reason} disabled={Boolean(busy)} onClick={() => void writeDraft(reason)}>{busy === reason && <Loader2 className="animate-spin" />}{t(`reply.${reason}`)}</Chip>)
                  : <Chip disabled={Boolean(busy)} onClick={() => void writeDraft()}>{busy === "draft" && <Loader2 className="animate-spin" />}{t("reply.write")}</Chip>}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" disabled={!reply.trim()} onClick={copyAndOpen} className="h-11 text-[15px]"><Copy aria-hidden />{t(finding.url ? "reply.copyOpen" : "reply.copy")}</Button>
                <Button data-testid="reply-done" disabled={Boolean(busy)} onClick={() => void decide("replied", t("did.replied"))} className="h-11 text-[15px]"><Check aria-hidden />{t("reply.done")}</Button>
              </div>
              <p className="text-sm text-muted-foreground">{t("reply.note")}</p>
            </div>
          )}
          {step === "task" && (
            <div className="flex flex-col gap-3 rounded-2xl bg-muted/50 p-4">
              <b className="text-[15px] font-semibold">{t("task.who")}</b>
              {people ? <div className="flex flex-wrap gap-2">{people.map((person) => <Chip key={person.id} testId="task-person" disabled={Boolean(busy)} onClick={() => void give("convert-to-task", t("task.given", { name: person.name ?? person.email }), { assignedTo: person.id })}>{person.name ?? person.email}</Chip>)}</div> : <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />}
              <p className="text-sm text-muted-foreground">{t("task.note")}</p>
            </div>
          )}
          {step === "lead" && can.lead && (
            <form className="flex flex-col gap-3 rounded-2xl bg-muted/50 p-4" onSubmit={(event) => { event.preventDefault(); void give("convert-to-lead", t("did.lead"), { contactName: lead.name.trim() || undefined, phone: lead.phone }) }}>
              <label className="flex flex-col gap-1.5 text-sm font-semibold">{t("lead.name")}<Input value={lead.name} onChange={(event) => setLead({ ...lead, name: event.target.value })} className="h-11 max-w-md bg-card text-base font-normal" /></label>
              <div className="flex max-w-md flex-col gap-1.5 text-sm font-semibold">{t("lead.phone")}<PhoneInput aria-label={t("lead.phone")} value={lead.phone} onValueChange={(phone) => setLead({ ...lead, phone })} /></div>
              <Button type="submit" disabled={Boolean(busy) || !isFullPhone(lead.phone)} className="h-11 w-fit text-[15px]">{t("lead.create")}</Button>
              <p className="text-sm text-muted-foreground">{t("lead.note")}</p>
            </form>
          )}
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <Button variant="outline" data-testid="finding-seen" disabled={Boolean(busy)} onClick={() => void decide("seen", t("did.seen"))} className="h-11 border-foreground/40 text-[15px] font-semibold"><Check aria-hidden />{t("seenNothing")}</Button>
              <button type="button" data-testid="finding-more" aria-expanded={more} onClick={() => setMore(!more)} className={LINK}>{more ? t("less") : t("more")}<ChevronDown aria-hidden className={cn("transition-transform", more && "rotate-180")} /></button>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              {t("wrongTone")}
              {FINDING_TONES.filter((tone) => tone !== finding.tone).map((tone) => <Chip key={tone} disabled={Boolean(busy)} onClick={() => void run(`tone-${tone}`, async () => {
                await sendJson("/api/v1/social/mentions", "PATCH", { id: finding.id, sentiment: TONE_WORD[tone] })
                onChanged({ id: finding.id, said: t("toneKept"), undoable: false })
              })}>{t(`tone.${tone}`)}</Chip>)}
            </div>
          </div>
        </div>
      )}
    </article>
  )
}
