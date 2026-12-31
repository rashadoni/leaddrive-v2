"use client"

/** The pieces the screens of «Ввод остатков» share (ERP card 042; the owner's pictures docs/mockups/erp-opening-balances): the way back, the head, what comes after, what is written. */
import { useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowLeft, ChevronDown, Loader2, NotebookText, Trash2, Undo2 } from "lucide-react"
import { entriesAddress } from "@/components/erp/document-entries"
import { checkPage, homePage, startPage, type OpeningWork } from "@/components/erp/opening-state"
import { figure, GO } from "@/components/erp/payment-parts"
import { isSum } from "@/components/erp/payment-state"
import { GuideButton, GuidePanel, useScreenGuide, type GuideId } from "@/components/erp/screen-guide"
import { Block, Picture, StepsBar, Tag, useDays, type PictureFolder } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/** «31 dekabr 2026»: the day of the balances is always said with its year. */
export function useWholeDay() {
  const { day } = useDays()
  return (iso: string) => `${day(iso)} ${iso.slice(0, 4)}`
}
/** A sum inside a sentence never breaks between its digits or before ₼. */
export const unbroken = (sum: string) => sum.replace(/ /g, "\u00a0")
export const Page = ({ children }: { children: ReactNode }) => <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="opening-page">{children}</div>
export const Back = ({ href, children }: { href: string; children: ReactNode }) => <Link href={href} className={cn("inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold hover:underline", GO)} data-testid="opening-back"><ArrowLeft className="size-4 shrink-0" aria-hidden /> {children}</Link>
export const Failed = ({ text }: { text: string }) => (text ? <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="opening-failed">{text}</p> : null)
export const Waiting = () => <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div>

/** The head of a screen: what is asked, of which day, the two looks and «Necə işləyir?». */
export function SectionHead({ picture, from, title, text, looks, guide, tag }: { picture: string; from?: PictureFolder; title: string; text: ReactNode; looks?: ReactNode; guide: GuideId; tag?: ReactNode }) {
  const opened = useScreenGuide(guide)
  return (
    <>
      <div className="flex flex-wrap items-center gap-4">
        <Picture name={picture} from={from} size="lg" />
        <div className="min-w-0 flex-1 basis-60"><h1 className="break-words text-2xl font-extrabold leading-tight sm:text-3xl" data-testid="opening-title">{title}</h1><p className="break-words text-muted-foreground">{text}</p><GuideButton guide={opened} /></div>
        {tag}{looks}
      </div>
      {opened.open && <GuidePanel guide={opened} />}
    </>
  )
}

export type BeginStep = "enter" | "check" | "start"
/** From the previous program to the work here (card 042a): the balances, the comparison, the start. Each can be looked at at any time. */
export function BeginSteps({ at, organization, finished }: { at: BeginStep; organization: string; finished: readonly BeginStep[] }) {
  const t = useTranslations("erpWork.opening.begin")
  const router = useRouter()
  const pages: Record<BeginStep, string> = { enter: homePage(organization), check: checkPage(organization), start: startPage(organization) }
  const steps = (["enter", "check", "start"] as const).map((key, index) => ({ key, name: `${index + 1}. ${t(key)}` }))
  return <div className="-mb-5"><StepsBar steps={steps} at={at} reached={2} finished={finished} onGo={(key) => { if (key !== at) router.push(pages[key]) }} /></div>
}

/** «Что запишется в учёт?»: each balance and its two accounts, 000 on the other side. A side that has nothing is not shown. */
export function Writes({ rows }: { rows: readonly { id: string; name: string; sum: string; debit: string; credit: string }[] }) {
  const t = useTranslations("erpWork.opening")
  const shown = rows.filter((one) => isSum(one.sum))
  if (!shown.length) return null
  return (
    <Block title={t("writes")} testId="opening-writes">
      <ul className="space-y-2.5">{shown.map((one) => (
        <li key={one.id} className="space-y-1.5 rounded-2xl bg-muted/60 px-3.5 py-3" data-testid={`writes-${one.id}`}>
          <span className="flex flex-wrap items-baseline justify-between gap-x-3"><b className="min-w-0 break-words leading-snug">{one.name}</b><b className="whitespace-nowrap tabular-nums">{figure(one.sum)}</b></span>
          <span className="flex items-center gap-2 text-sm font-bold tabular-nums"><span className="rounded-lg border bg-card px-2 py-0.5" title={t("debit")}>{one.debit || "—"}</span><span className={GO} aria-hidden>←</span><span className="rounded-lg border bg-card px-2 py-0.5" title={t("credit")}>{one.credit || "—"}</span></span>
        </li>
      ))}</ul>
    </Block>
  )
}
/** «Что будет потом?»: how the work of the next months finds these rows. */
export function Next({ steps }: { steps: readonly { id: string; picture: string; from?: PictureFolder; name: string; text: string }[] }) {
  const t = useTranslations("erpWork.opening")
  return (
    <Block title={t("next")} testId="opening-next">
      <ul className="divide-y">{steps.map((one) => (
        <li key={one.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0" data-testid={`next-${one.id}`}><Picture name={one.picture} from={one.from} size="sm" /><span className="min-w-0"><b className="block leading-snug">{one.name}</b><span className="block text-sm leading-snug text-muted-foreground">{one.text}</span></span></li>
      ))}</ul>
    </Block>
  )
}

/** The state of the section's document beside its title. */
export function StateTag({ work }: { work: OpeningWork }) {
  const words = useTranslations("erpDocuments")
  if (!work.document.id) return null
  return <Tag tone={work.posted ? "good" : "plain"} testId="opening-state">{words(`states.${work.document.state ?? "draft"}`)}</Tag>
}

/** The one button, the draft beside it, and the program's other commands under «Daha çox». */
export function SectionFoot({ work, total, label, onSaved }: { work: OpeningWork; total: ReactNode; label: string; onSaved: () => void }) {
  const t = useTranslations("erpWork.opening")
  const words = useTranslations("erpDocuments")
  const text = useTranslations("erpWork.text")
  const { moment } = useDays()
  const { posted, busy, editable, commands, document, dirty } = work
  const [more, setMore] = useState(false)
  const quiet = commands.filter((one): one is "unpost" | "mark" => one === "unpost" || one === "mark")
  const write = async (how: "write" | "post") => { if (await work.write(how)) onSaved() }
  const main = posted ? t("saveChanges") : label
  /** Entered and nothing changed since: the button waits in its place and covers no row on a phone. */
  const still = posted && !dirty
  return (
    <>
      <div className="flex flex-wrap items-baseline justify-end gap-x-3.5 border-t-2 pt-3" data-testid="opening-total">{total}</div>
      <Failed text={work.failed} />
      {work.wrong.length > 0 && <p className="text-sm font-semibold text-destructive" role="alert" data-testid="opening-wrong">{t("wrong", { count: work.wrong.length })}</p>}
      {editable && (
        <div className="flex flex-wrap items-center justify-end gap-2.5 max-sm:contents">
          {(quiet.length > 0 || document.id) && <Button variant="ghost" className={cn("min-h-12 max-sm:w-full", GO)} aria-expanded={more} onClick={() => setMore((before) => !before)} data-testid="opening-more">{text("more")} <ChevronDown className={cn("size-4 transition-transform", more && "rotate-180")} aria-hidden /></Button>}
          {!posted && <Button variant="outline" className="min-h-12 bg-card max-sm:w-full" onClick={() => void write("write")} disabled={busy} data-testid="opening-draft">{t("draft")}</Button>}
          <div className={cn(!still && "max-sm:sticky max-sm:bottom-0 max-sm:z-10 max-sm:-mx-4 max-sm:-mb-4 max-sm:border-t max-sm:bg-card max-sm:p-3")}><Button className="min-h-13 px-7 text-base max-sm:w-full" onClick={() => void write("post")} disabled={busy || still} data-testid="opening-post">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{main}</Button></div>
        </div>
      )}
      {more && document.id && (
        <div className="space-y-3 rounded-2xl bg-muted/60 p-3.5" data-testid="opening-quiet">
          <p className="text-sm text-muted-foreground">{[`${words("kinds.opening_balance")} № ${document.number}`, moment(document.date), document.authorName].filter(Boolean).join(" · ")}</p>
          <div className="flex flex-wrap gap-2">
            {posted && <Button asChild variant="outline" className="min-h-10"><Link href={entriesAddress(document.id)} data-testid="opening-entries"><NotebookText className="size-4" aria-hidden /> {words("commands.entries")}</Link></Button>}
            {quiet.map((one) => <Button key={one} variant="outline" className="min-h-10" onClick={() => void work.press(one).then((done) => { if (done) onSaved() })} disabled={busy} data-testid={`command-${one}`}>{one === "mark" ? <Trash2 className="size-4" aria-hidden /> : <Undo2 className="size-4" aria-hidden />} {words(`commands.${one}`)}</Button>)}
          </div>
        </div>
      )}
    </>
  )
}
export const BackToOpening = ({ organization }: { organization: string }) => { const t = useTranslations("erpWork.opening"); return <Back href={homePage(organization)}>{t("title")}</Back> }
