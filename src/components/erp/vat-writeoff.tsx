"use client"

/**
 * «Bu ƏDV-ni əvəzləşdirmirik» (ERP card 040a; rules P-13, P-14a; the owner's pictures docs/mockups/erp-vat-deposit): the VAT of a receipt the accountant
 * decided not to take. The receipt says what and how much, the page — where it goes and what changes. «Cədvəl» is the program's form.
 */
import { useState, type ReactNode } from "react"
import Link from "next/link"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowLeft, Check, ChevronDown, Loader2, NotebookText, Pencil, Trash2, Undo2 } from "lucide-react"
import { FieldProblem } from "@/components/contracts/field-problem"
import { LeaveGuardDialog, useLeaveGuard } from "@/components/contracts/use-leave-guard"
import { entriesAddress, EntriesInPlace } from "@/components/erp/document-entries"
import { ChartChoice, GO, manat } from "@/components/erp/payment-parts"
import { isSum } from "@/components/erp/payment-state"
import { Effect, FromTo } from "@/components/erp/return-effects"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { shortNumber } from "@/components/erp/vat-month-parts"
import { useWriteoff, useWriteoffStart, WRITEOFF_PAGE, type WriteoffStart, type WriteoffWork } from "@/components/erp/vat-writeoff-state"
import { VatWriteoffSheet } from "@/components/erp/vat-writeoff-sheet"
import { BLOCK, LookSwitch, Picture, Pill, Tag, useDays, useLook, type Look } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { BOOK_PAGES } from "@/lib/erp/documents"
import { cn } from "@/lib/utils"

const Page = ({ children }: { children: ReactNode }) => <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="vat-writeoff">{children}</div>
const Back = ({ href, children }: { href: string; children: ReactNode }) => <Link href={href} className={cn("inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold hover:underline", GO)} data-testid="writeoff-back"><ArrowLeft className="size-4 shrink-0" aria-hidden /> {children}</Link>
const Failed = ({ text }: { text: string }) => (text ? <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="writeoff-failed">{text}</p> : null)
/** A sum inside a sentence keeps its «₼» beside it. */
const whole = (sum: string) => manat(sum).replace(/ /g, "\u00a0")
const MONTH_PAGE = "/accounting/vat"

export function VatWriteoffPage() {
  const t = useTranslations("erpWork.vatWriteoff")
  const params = useParams<{ id: string }>()
  const query = useSearchParams()
  const [look, setLook] = useLook()
  const id = params?.id && params.id !== "new" ? params.id : null
  const source = query?.get("source") ?? ""
  const { start, failed, reread } = useWriteoffStart(id, source)
  if (!id && !source) return <Page><Back href={MONTH_PAGE}>{t("back")}</Back><Failed text={t("noSource")} /></Page>
  if (!start || !look) return <Page><Back href={MONTH_PAGE}>{t("back")}</Back>{failed ? <Failed text={failed} /> : <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div>}</Page>
  return <Opened key={`${start.document.id ?? "new"}|${start.document.updatedAt}`} start={start} look={look} setLook={setLook} reread={reread} />
}

/** Where the document came from: the receipt, for who sees the warehouse. */
function useWayBack(work: WriteoffWork) {
  const t = useTranslations("erpWork.vatWriteoff")
  const modules = useOrgModules()
  return modules.has("warehouse") ? { href: `${BOOK_PAGES.receipt}/${work.source.id}`, label: t("receipt", { number: shortNumber(work.source.number) }) } : { href: MONTH_PAGE, label: t("back") }
}

function Opened({ start, look, setLook, reread }: { start: WriteoffStart; look: Look; setLook: (look: Look) => void; reread: () => void }) {
  const router = useRouter()
  const work = useWriteoff({ start, onSaved: () => { if (start.document.id) reread() } })
  const guard = useLeaveGuard(work.dirty)
  const [editing, setEditing] = useState(!work.posted)
  const back = useWayBack(work)
  const looks = <LookSwitch look={look} onChange={setLook} />
  const opened = (id: string) => router.replace(`${WRITEOFF_PAGE}/${id}`)
  return (
    <>
      {look === "sheet" ? <VatWriteoffSheet work={work} looks={looks} back={back} onWrite={async (how, then) => {
        const card = await work.write(how)
        if (!card) return
        if (then === "close") router.push(back.href)
        else if (!work.saved) opened(card.id!)
      }} /> : (
        <Page>
          <Back href={back.href}>{back.label}</Back>
          {work.nothing ? <Nothing work={work} looks={looks} /> : editing && work.editable
            ? <Press work={work} looks={looks} onStop={work.posted ? () => setEditing(false) : null} onDone={(id, how) => { if (how === "write") router.push(back.href); else if (!work.saved) opened(id) }} />
            : <Told work={work} looks={looks} onEdit={() => setEditing(true)} />}
        </Page>
      )}
      <LeaveGuardDialog guard={guard} />
    </>
  )
}

function Head({ work, title, looks, guide, tag, struck = false }: { work: WriteoffWork; title: string; looks: ReactNode; guide?: ReactNode; tag?: ReactNode; struck?: boolean }) {
  const t = useTranslations("erpWork.vatWriteoff")
  const { day } = useDays(undefined, true)
  return (
    <div className="flex flex-wrap items-center gap-4">
      <Picture name="writeoff" size="lg" />
      <div className="min-w-0 flex-1 basis-60"><h1 className={cn("break-words text-2xl font-extrabold leading-tight sm:text-3xl", struck && "text-muted-foreground line-through")} data-testid="writeoff-title">{title}</h1>
        <p className="break-words text-muted-foreground">{`${work.source.counterpartyName} · ${t("receiptOf", { number: shortNumber(work.source.number), day: work.source.date ? day(work.source.date) : "" })}`}</p>{guide}</div>
      {tag}{looks}
    </div>
  )
}

/** The rows as they came from the receipt. */
function Rows({ work }: { work: WriteoffWork }) {
  const t = useTranslations("erpWork.vatWriteoff")
  const kinds = useTranslations("erpWork.rules.kinds")
  const { day } = useDays()
  return (
    <ul className="divide-y border-y" data-testid="writeoff-rows">{work.form.lines.map((line, index) => (
      <li key={line.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3.5" data-testid={`writeoff-row-${index + 1}`}>
        <Picture name={line.itemKind === "services" ? "fee" : "vat"} from={line.itemKind === "services" ? "accounting" : "warehouse"} size="sm" />
        <span className="min-w-0 flex-1 basis-40"><b className="block break-words leading-snug">{kinds(`${line.itemKind}.name`)}</b><span className="block text-sm leading-snug text-muted-foreground">{t("ofSum", { sum: `${line.amount} ₼`, rate: line.vatRate })}</span></span>
        <Tag tone={line.paidOn ? "good" : "plain"}>{line.paidOn ? t("paidOn", { day: day(line.paidOn) }) : t("notPaid")}</Tag>
        <b className="min-w-28 whitespace-nowrap text-right text-xl font-extrabold tabular-nums max-sm:ml-auto">{line.vat} ₼</b>
      </li>
    ))}</ul>
  )
}

function Press({ work, looks, onStop, onDone }: { work: WriteoffWork; looks: ReactNode; onStop: (() => void) | null; onDone: (id: string, how: "write" | "post") => void }) {
  const t = useTranslations("erpWork.vatWriteoff")
  const guide = useScreenGuide("vatWriteoff")
  const { choice, form, account, total, busy, posted, saved } = work
  const usual = choice.costs.find((one) => one.code === choice.usual.account)
  const inCost = form.vatInCost, own = !inCost && form.costAccount !== null && form.costAccount === usual?.code
  const [other, setOther] = useState(!own && !inCost)
  const articles = account?.articles ? choice.articles[account.articles] : []
  const write = async (how: "write" | "post") => { const card = await work.write(how); if (card) onDone(card.id!, how) }
  return (
    <>
      <section className={cn(BLOCK, "space-y-5")}>
        <Head work={work} title={t("title")} looks={looks} guide={<GuideButton guide={guide} />} tag={saved && !posted ? <Tag testId="writeoff-draft-tag">{t("draftNo", { number: saved.number })}</Tag> : undefined} />
        {guide.open && <GuidePanel guide={guide} />}
        <Failed text={work.failed} />
        <div>
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1"><h2 className="text-xl font-extrabold leading-tight">{t("which")}</h2><p className="text-sm text-muted-foreground">{t("whichText")}</p></div>
          <Rows work={work} />
          {(work.has("lines") || work.has("vat")) && <FieldProblem text={t(work.has("lines") ? "problems.lines" : "problems.vat")} testId="problem-lines" />}
          {work.over && <p className="mt-3 rounded-2xl bg-primary/10 px-4 py-3 text-sm leading-snug" data-testid="writeoff-over">{t("over", { left: whole(work.left) })}</p>}
        </div>
        <div>
          <h2 className="mb-3 text-xl font-extrabold leading-tight">{t("where")}</h2>
          <div className="flex flex-wrap gap-2" data-testid="writeoff-accounts">
            <Pill on={!other && inCost} onPress={() => { setOther(false); work.putInCost() }} testId="writeoff-in-cost">{t("inCost")}</Pill>
            {usual && <Pill on={!other && own} onPress={() => { setOther(false); work.chooseAccount(usual.code) }} testId="writeoff-usual">{t("usual", { account: usual.code })}</Pill>}
            <Pill on={other} onPress={() => { setOther(true); if (inCost) work.change({ vatInCost: false }) }} testId="writeoff-other">{t("other")}</Pill>
          </div>
          {!other && inCost && <p className="mt-3 max-w-2xl leading-snug text-muted-foreground" data-testid="writeoff-in-cost-text">{t("inCostText")}</p>}
          {other && (
            <div className="mt-3 grid max-w-3xl gap-4 @[44rem]:grid-cols-2" data-testid="writeoff-other-fields">
              <ChartChoice work={{ start: { chart: choice.costs }, editable: work.editable }} value={form.costAccount} first={["721.05", "731.09", "731.10", "202.01"]} onPick={work.chooseAccount} label={t("account")} invalid={work.has("costAccount")} testId="writeoff-account" />
              {articles.length > 0 && <div><Label htmlFor="writeoff-article">{t("article")}</Label><select id="writeoff-article" value={form.articleId ?? ""} onChange={(event) => work.change({ articleId: event.target.value || null })} className="mt-1.5 h-11 w-full rounded-xl border border-input bg-card px-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="writeoff-article"><option value="">{t("noArticle")}</option>{articles.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select></div>}
            </div>
          )}
          {work.has("costAccount") && <FieldProblem text={t("problems.costAccount")} testId="problem-costAccount" />}
        </div>
      </section>
      <Effects work={work} />
      {/* On the phone the one button stays at hand, the others stand above it in the page. */}
      <div className="flex flex-wrap items-center justify-end gap-2.5 max-sm:contents">
        {onStop && <Button variant="ghost" className="min-h-12 max-sm:w-full" onClick={onStop} disabled={busy} data-testid="writeoff-stop">{t("stop")}</Button>}
        {!posted && <Button variant="outline" className="min-h-12 bg-card max-sm:w-full" onClick={() => void write("write")} disabled={busy} data-testid="writeoff-draft">{t("draft")}</Button>}
        <div className="max-sm:sticky max-sm:bottom-0 max-sm:z-10 max-sm:-mx-4 max-sm:-mb-4 max-sm:border-t max-sm:bg-card max-sm:p-3"><Button className="min-h-13 px-7 text-base max-sm:w-full" onClick={() => void write("post")} disabled={busy} data-testid="writeoff-post">{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />} {t(posted ? "postAgain" : "post", { sum: manat(total) })}</Button></div>
      </div>
    </>
  )
}

/** «Nə dəyişəcək?»: the VAT to be taken, the costs, and the debt, which stays. */
function Effects({ work }: { work: WriteoffWork }) {
  const t = useTranslations("erpWork.vatWriteoff.effects")
  const { source, total, left, after, account, form } = work
  if (!isSum(total)) return null
  const owes = isSum(source.debt)
  return (
    <div className="space-y-3 pt-1" data-testid="writeoff-effects">
      <h2 className="px-1 text-xl font-extrabold leading-tight">{t("title")}</h2>
      <div className="grid gap-3 @[56rem]:grid-cols-3">
        <Effect testId="effect-vat" picture="vat" name={t("vat")} big={<FromTo from={left} to={after} />} text={t(isSum(after) ? "vatPart" : "vatText")} />
        <Effect testId="effect-cost" picture="cost" name={t(form.vatInCost ? "inCost" : "cost")} big={`+${manat(total)}`} text={form.vatInCost ? t(form.lines.every((line) => line.itemKind === "services") ? "inCostServices" : "inCostGoods") : !account || account.code.startsWith("7") ? t("costText") : t("assetText", { account: `${account.code} ${account.name}` })} />
        <Effect testId="effect-debt" picture="party" name={t("debt")} big={manat(source.debt)} text={owes ? t("debtText", { party: source.counterpartyName }) : t("debtPaid")} />
      </div>
    </div>
  )
}

/** A receipt whose VAT is all taken or written off already. */
function Nothing({ work, looks }: { work: WriteoffWork; looks: ReactNode }) {
  const t = useTranslations("erpWork.vatWriteoff")
  return <section className={cn(BLOCK, "space-y-4")}><Head work={work} title={t("title")} looks={looks} /><p className="rounded-2xl bg-muted/60 p-4 leading-snug" data-testid="writeoff-nothing">{t("nothing")}</p></section>
}

/** A posted document: what it did, its entries, and the program's other commands under «Daha çox». */
function Told({ work, looks, onEdit }: { work: WriteoffWork; looks: ReactNode; onEdit: () => void }) {
  const t = useTranslations("erpWork.vatWriteoff")
  const words = useTranslations("erpDocuments")
  const text = useTranslations("erpWork.text")
  const { moment } = useDays()
  const { saved, posted, marked, commands, busy, document } = work
  const [more, setMore] = useState(false)
  const quiet = commands.filter((one): one is "unpost" | "mark" | "unmark" => one === "unpost" || one === "mark" || one === "unmark")
  return (
    <>
      <section className={cn(BLOCK, "space-y-5")}>
        <Head work={work} title={t(marked ? "title" : posted ? "done" : "title")} looks={looks} struck={marked} tag={<Tag tone={posted ? "good" : marked ? "bad" : "plain"} testId="writeoff-state">{words(`states.${document.state ?? "draft"}`)}</Tag>} />
        <Failed text={work.failed} />
        {marked && <p className="rounded-xl bg-muted/60 px-4 py-3 text-muted-foreground">{words("markedHint")}</p>}
        <Rows work={work} />
        <dl className="flex flex-wrap items-baseline justify-between gap-x-8 gap-y-2">
          <div><dt className="text-sm text-muted-foreground">{t("went")}</dt><dd className="font-semibold" data-testid="writeoff-went">{document.vatInCost ? t("wentCost") : [document.costAccount, document.costAccountName].filter(Boolean).join(" · ") || "—"}</dd></div>
          <div className="text-right"><dt className="text-sm text-muted-foreground">{t("total")}</dt><dd className="whitespace-nowrap text-3xl font-extrabold tabular-nums" data-testid="writeoff-total">{manat(work.total)}</dd></div>
        </dl>
        <p className="text-sm text-muted-foreground">{[`№ ${saved?.number ?? ""}`, moment(document.date), document.authorName, document.comment].filter(Boolean).join(" · ")}</p>
        <div className="flex flex-wrap items-center gap-2.5" data-testid="writeoff-commands">
          {commands.includes("write") && <Button variant="outline" className="min-h-11 px-6 text-base" onClick={onEdit} disabled={busy} data-testid="writeoff-edit"><Pencil className="size-4" aria-hidden /> {text("edit")}</Button>}
          {quiet.length > 0 && <Button variant="ghost" className={cn("min-h-11 px-5 text-base", GO)} aria-expanded={more} onClick={() => setMore((before) => !before)} data-testid="writeoff-more">{text("more")} <ChevronDown className={cn("size-4 transition-transform", more && "rotate-180")} aria-hidden /></Button>}
        </div>
        {more && (
          <div className="rounded-2xl bg-muted/60 p-3.5" data-testid="writeoff-quiet">
            <div className="flex flex-wrap gap-2">{quiet.map((one) => <Button key={one} variant="outline" className="min-h-10" onClick={() => void work.press(one)} disabled={busy} data-testid={`command-${one}`}>{one === "mark" ? <Trash2 className="size-4" aria-hidden /> : <Undo2 className="size-4" aria-hidden />} {words(`commands.${one}`)}</Button>)}</div>
            {commands.includes("unpost") && <p className="mt-3 text-sm text-muted-foreground">{t("unpostText")}</p>}
          </div>
        )}
      </section>
      {posted && saved && <EntriesInPlace id={saved.id!} version={saved.updatedAt} title={t("written")} side={<Link href={entriesAddress(saved.id!)} className={cn("inline-flex items-center gap-1.5 font-semibold hover:underline", GO)} data-testid="writeoff-entries"><NotebookText className="size-4" aria-hidden /> {t("inBooks")}</Link>} />}
    </>
  )
}
