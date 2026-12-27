"use client"

/**
 * «Даты запрета изменения» (ERP card 046; rules D-6.1–D-6.6; the owner's pictures docs/mockups/erp-month-close). The last step of closing a month asks it in three
 * answers; the form of the settings has every date — for everyone, for a section, for a person — and who moved it.
 */
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { Check, Loader2, LockKeyhole } from "lucide-react"
import { Refused, Waiting } from "@/components/erp/ledger-parts"
import { compareAddress } from "@/components/erp/month-compare-state"
import { openAddress } from "@/components/erp/month-open"
import { GO } from "@/components/erp/payment-parts"
import { ErpError, erpRequest, useErpProblem } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { SettingsPage } from "@/components/erp/settings-page"
import { useMonthWords } from "@/components/erp/vat-month-parts"
import { Block, BLOCK, Picture, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { BAN_CHOICES, BAN_OF_CHOICE, movesBack, pins, type BanChoice, type BanScope, type BanSection } from "@/lib/erp/change-ban"
import type { BanMove, BanRow } from "@/lib/erp/change-ban-store"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import type { MonthClose } from "@/lib/erp/month-close-store"
import { lastDayOf } from "@/lib/erp/vat-offset"
import { cn } from "@/lib/utils"

export const BAN_PAGE = "/accounting/settings/ban"
const PICTURE: Record<BanChoice, string> = { nobody: "accounting/term", chief: "kabinet/team", books: "stock" }
type Asked = { section: BanSection; scope: BanScope; userId?: string; until: string | null; reason?: string }

/** Why a date was not taken: the month that is not closed is named with what is wrong with it (rule D-6.5a). */
export function useBanProblem(now: string) {
  const t = useTranslations("erpWork.changeBan.refused")
  const problemText = useErpProblem()
  const word = useMonthWords(now)
  return useCallback((error: unknown) => {
    if (error instanceof ErpError && error.code === "MONTH_NOT_DONE" && typeof error.more.month === "string") return t(String(error.more.why) as never, { month: word(error.more.month, "name", true) } as never)
    return problemText(error)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the words follow the language and the day alone
  }, [t, problemText, now])
}
const write = (legalEntityId: string, asked: Asked) => erpRequest<{ unsigned: string | null }>("/ban", { method: "PUT", body: { legalEntityId, userId: "", reason: "", ...asked } })

/** The third step of a closed month: who may still change what is up to its last day. */
export function BanStep({ month, now, mayClose, onDone }: { month: MonthClose; now: string; mayClose: boolean; onDone: () => Promise<void> }) {
  const t = useTranslations("erpWork.changeBan")
  const word = useMonthWords(now)
  const problem = useBanProblem(now)
  const { day, moment } = useDays(now.slice(0, 10), true)
  const [choice, setChoice] = useState<BanChoice>("nobody")
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  const until = lastDayOf(month.month), named = { day: day(until), month: word(month.month, "name", true) }
  const set = async (to: BanChoice) => {
    if (busy) return
    setBusy(true); setFailed("")
    try { await write(month.legalEntityId, { ...BAN_OF_CHOICE[to], until }); await onDone() } catch (error) { setFailed(problem(error)) } finally { setBusy(false) }
  }
  const dates = <Link href={`${BAN_PAGE}?${new URLSearchParams({ [ORGANIZATION_PARAM]: month.legalEntityId })}`} className={cn("inline-flex min-h-8 items-center text-sm font-semibold hover:underline", GO)} data-testid="ban-dates">{t("dates")}</Link>
  // A month nobody compared is closed all the same, with a warning (card 048, rule D-8.7).
  const compared = month.compared !== null && (
    <Link href={compareAddress(month.legalEntityId, month.month)} data-testid="ban-compared" data-state={month.compared ? "signed" : "waits"}
      className={cn("mt-4 flex items-center gap-3.5 rounded-2xl p-3.5 leading-snug hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", month.compared ? "bg-emerald-600/10" : "bg-primary/10")}>
      <Picture name="turnover" size="sm" /><span className="min-w-0"><b className="block">{t(month.compared ? "compared" : "notCompared", named)}</b><span className={cn("block text-sm", month.compared ? "text-muted-foreground" : cn("font-semibold", GO))}>{t(month.compared ? "comparedText" : "compare")}</span></span>
    </Link>
  )
  if (month.ban) {
    const { choice: held, setByName, setAt } = month.ban
    return (
      <Block className="min-w-0" testId="ban-held">
        <div className="flex items-start gap-3.5"><span className="grid size-12 shrink-0 place-items-center rounded-full bg-emerald-600 text-white"><LockKeyhole className="size-6" aria-hidden /></span>
          <div className="min-w-0"><h2 className="text-xl font-extrabold leading-tight" data-testid="ban-title">{t("held", named)}</h2>{setByName && <p className="text-sm text-muted-foreground"><b className="font-semibold text-foreground">{setByName}</b>, {moment(setAt)}</p>}</div></div>
        <p className="mb-2 mt-4 font-semibold">{t("who")}</p>
        <div className="flex items-center gap-3.5 rounded-2xl bg-muted/60 p-3.5"><Picture name={PICTURE[held]} size="sm" /><span className="min-w-0"><b className="block leading-snug">{t(`choices.${held}.name`)}</b><span className="block text-sm leading-snug text-muted-foreground">{t(`choices.${held}.text`)}</span></span></div>
        {compared}
        {failed && <p className="mt-3 text-destructive" role="alert" data-testid="ban-failed">{failed}</p>}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">{dates}{held !== "chief" && mayClose && <Button asChild variant="outline" className="min-h-11 bg-card px-6 font-semibold max-sm:w-full"><Link href={openAddress(month.legalEntityId, month.month)} data-testid="ban-open">{t("open", { whom: word(month.month, "whom"), whomFirst: word(month.month, "whom", true) })}</Link></Button>}{held !== "nobody" && mayClose && <Button disabled={busy} onClick={() => void set("nobody")} className="min-h-11 px-6 font-semibold max-sm:w-full" data-testid="ban-everyone">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />} {t("everyone")}</Button>}</div>
      </Block>
    )
  }
  if (!mayClose) return <Block title={t("ask", named)} className="min-w-0" testId="ban-step"><p className="leading-snug text-muted-foreground" data-testid="ban-read-only">{t("readOnly")}</p></Block>
  return (
    <Block className="min-w-0" testId="ban-step">
      <h2 className="text-xl font-extrabold leading-tight">{t("ask", named)}</h2>
      <p className="mt-1 leading-snug text-muted-foreground">{t("askText", named)}</p>
      <div className="mt-4 grid gap-2.5" role="radiogroup" aria-label={t("ask", named)}>
        {BAN_CHOICES.map((one) => (
          <button key={one} type="button" role="radio" aria-checked={choice === one} onClick={() => setChoice(one)} data-testid={`ban-${one}`}
            className={cn("flex w-full items-center gap-3.5 rounded-2xl border-2 p-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", choice === one ? "border-primary bg-primary/8" : "border-transparent bg-muted/60 hover:border-primary/40")}>
            <Picture name={PICTURE[one]} /><span className="min-w-0"><b className="block text-lg font-extrabold leading-snug">{t(`choices.${one}.name`)}</b><span className="block leading-snug text-muted-foreground">{t(`choices.${one}.text`)}</span></span>
          </button>
        ))}
      </div>
      {compared}
      {failed && <p className="mt-3 text-destructive" role="alert" data-testid="ban-failed">{failed}</p>}
      <Button disabled={busy} onClick={() => void set(choice)} className="mt-4 h-auto min-h-12 w-full whitespace-normal py-2.5 text-base font-semibold leading-snug" data-testid="ban-set">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />} {t("set", named)}</Button>
      <p className="mt-3 text-center">{dates}</p>
    </Block>
  )
}

/** «Что будет потом»: what a closed month still takes, and how a mistake is put right without opening it. */
export function AfterBan() {
  const t = useTranslations("erpWork.changeBan.after")
  const row = (picture: string, key: "number" | "mistake") => <li className="flex items-start gap-3.5"><Picture name={picture} size="sm" /><span className="min-w-0"><b className="block leading-snug">{t(`${key}.name`)}</b><span className="block text-sm leading-snug text-muted-foreground">{t(`${key}.text`)}</span></span></li>
  return <Block title={t("title")} className="min-w-0" testId="ban-after"><ul className="grid gap-3.5">{row("eqaime", "number")}{row("reversal", "mistake")}</ul></Block>
}

interface Answer { now: string; legalEntities: { id: string; name: string }[]; legalEntityId: string | null; bans: BanRow[]; moves: BanMove[]; people: { id: string; name: string }[]; pinnedUntil: string | null; mayWrite: boolean }

/** «Настроить» of the dates: the form (rule D-6.1). */
export function ChangeBanPage() {
  const t = useTranslations("erpWork.changeBan")
  const guide = useScreenGuide("changeBan")
  const problemText = useErpProblem()
  const query = useSearchParams()
  const [organization, setOrganization] = useState(query?.get(ORGANIZATION_PARAM) ?? "")
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [failed, setFailed] = useState("")
  const [added, setAdded] = useState<string[]>([])
  const [unsigned, setUnsigned] = useState<string | null>(null)
  const load = useCallback(() => erpRequest<Answer>(`/ban${organization ? `?${new URLSearchParams({ [ORGANIZATION_PARAM]: organization })}` : ""}`).then((next) => { setAnswer(next); setFailed("") }, (error) => setFailed(problemText(error))), [organization, problemText])
  useEffect(() => { void load() }, [load])
  const { day, moment } = useDays(answer?.now.slice(0, 10), true)
  const word = useMonthWords(answer?.now ?? "")
  const frame = (inside: ReactNode) => <SettingsPage title={t("title")} description={t("subtitle")} actions={<GuideButton guide={guide} />}><GuidePanel guide={guide} />{failed && <Refused text={failed} />}{inside}</SettingsPage>
  if (!answer) return frame(!failed && <Waiting />)
  if (!answer.legalEntityId) return frame(<Block><p className="text-muted-foreground" data-testid="ban-no-organization">{t("noOrganization")}</p></Block>)
  const { bans, legalEntityId, mayWrite, people } = answer
  const kept = (section: BanSection, scope: BanScope, userId = "") => bans.find((one) => one.section === section && one.scope === scope && one.userId === userId) ?? null
  const field = (section: BanSection, scope: BanScope, name: string, text: string, userId = "") => {
    const ban = kept(section, scope, userId)
    return <BanField key={`${legalEntityId}|${section}|${scope}|${userId}|${ban?.until ?? ""}`} legalEntityId={legalEntityId} now={answer.now} ban={ban} asked={{ section, scope, userId }} name={name} text={text} mayWrite={mayWrite} onDone={load} onUnsigned={setUnsigned} testId={userId || section || scope} />
  }
  const persons = [...bans.flatMap((one) => (one.scope === "user" && one.section === "" ? [{ id: one.userId, name: one.userName }] : [])), ...people.filter((one) => added.includes(one.id) && !kept("", "user", one.id))]
  const others = people.filter((one) => !persons.some((person) => person.id === one.id))
  const whose = (move: BanMove) => (move.scope === "user" ? move.userName : move.scope === "others" ? t("others") : t(`sections.${move.section || "all"}.name`))
  return frame(
    <div className="@container space-y-4" data-testid="change-ban">
      {answer.legalEntities.length > 1 && <select value={legalEntityId} aria-label={t("organization")} onChange={(event) => { setAdded([]); setOrganization(event.target.value) }} className="h-10 max-w-full rounded-lg border border-input bg-card px-3 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="ban-organization">{answer.legalEntities.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>}
      {unsigned && <p className="rounded-2xl bg-primary/10 px-4 py-3 leading-snug" role="status" data-testid="ban-unsigned"><b>{t("notCompared", { month: word(unsigned, "name", true) })}</b> <Link href={compareAddress(legalEntityId, unsigned)} className={cn("font-semibold hover:underline", GO)}>{t("compare")}</Link></p>}
      <div className="grid items-start gap-4 @[64rem]:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="grid min-w-0 gap-4">
          <Block title={t("forAll")} testId="ban-all"><ul className="grid gap-2.5">{field("", "all", t("sections.all.name"), t("sections.all.text"))}{field("operations", "all", t("sections.operations.name"), t("sections.operations.text"))}{field("accounting", "all", t("sections.accounting.name"), t("sections.accounting.text"))}</ul></Block>
          <Block title={t("forPeople")} testId="ban-people">
            <ul className="grid gap-2.5">{field("", "others", t("others"), t("othersText"))}{persons.map((one) => field("", "user", one.name, t("personText"), one.id))}</ul>
            {mayWrite && others.length > 0 && <select value="" aria-label={t("addPerson")} onChange={(event) => setAdded((before) => [...before, event.target.value])} className="mt-3 h-11 max-w-full rounded-xl border border-input bg-card px-3 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="ban-add"><option value="">{t("addPerson")}</option>{others.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>}
          </Block>
        </div>
        {mayWrite && (
          <Block title={t("moves")} testId="ban-moves">
            {answer.moves.length === 0 ? <p className="-mt-1.5 text-muted-foreground">{t("noMoves")}</p> : <ul className="grid gap-3.5">{answer.moves.map((move) => (
              <li key={move.id} className="border-b pb-3.5 last:border-b-0 last:pb-0">
                <span className="flex flex-wrap items-baseline justify-between gap-x-3"><b className="leading-snug">{move.authorName || "—"}</b><span className="text-sm text-muted-foreground">{moment(move.at)}</span></span>
                <span className="block text-sm leading-snug">{whose(move)}: {t(move.after === null ? "takenAway" : move.before === null ? "setTo" : "movedTo", { from: move.before ? day(move.before) : "", to: move.after ? day(move.after) : "" })}</span>
                {move.reason && <span className="mt-0.5 block break-words text-sm leading-snug text-muted-foreground">{move.reason}</span>}
              </li>
            ))}</ul>}
          </Block>
        )}
      </div>
    </div>,
  )
}

/** One date: whose it is, up to which day, and — moved back — why (rule D-6.10). */
function BanField({ legalEntityId, now, ban, asked, name, text, mayWrite, onDone, onUnsigned, testId }: {
  legalEntityId: string; now: string; ban: BanRow | null; asked: { section: BanSection; scope: BanScope; userId: string }; name: string; text: string; mayWrite: boolean; onDone: () => Promise<void>; /** The month was taken without a signed comparison. */ onUnsigned: (month: string) => void; testId: string
}) {
  const t = useTranslations("erpWork.changeBan")
  const problem = useBanProblem(now)
  const { day, moment } = useDays(now.slice(0, 10), true)
  const [until, setUntil] = useState(ban?.until ?? "")
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  const before = ban?.until ?? null, back = movesBack(before, until || null), changed = until !== (before ?? "")
  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !changed) return
    setBusy(true); setFailed("")
    try { const { unsigned } = await write(legalEntityId, { ...asked, until: until || null, reason }); if (unsigned) onUnsigned(unsigned); await onDone() } catch (error) { setFailed(problem(error)); setBusy(false) }
  }
  return (
    <li className={cn("rounded-2xl p-3.5", changed ? "bg-primary/8" : "bg-muted/60")} data-testid={`ban-row-${testId}`}>
      <form onSubmit={(event) => void save(event)} className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-56"><b className="block break-words leading-snug">{name}</b><span className="block text-sm leading-snug text-muted-foreground">{ban ? t("setBy", { name: ban.setByName || "—", at: moment(ban.setAt) }) : text}</span></div>
        {mayWrite
          ? <Input type="date" value={until} aria-label={t("untilOf", { name })} onChange={(event) => setUntil(event.target.value)} className="h-11 w-44 rounded-xl bg-card font-semibold tabular-nums max-sm:w-full" data-testid={`ban-until-${testId}`} />
          : <b className="tabular-nums" data-testid={`ban-until-${testId}`}>{ban ? day(ban.until) : t("notSet")}</b>}
        {changed && back && <div className="basis-full"><label htmlFor={`reason-${testId}`} className="mb-1 block text-sm font-semibold">{t("why")}</label><Input id={`reason-${testId}`} value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} className="h-11 rounded-xl bg-card" data-testid={`ban-reason-${testId}`} /></div>}
        {changed && (
          <div className="flex basis-full flex-wrap items-center justify-end gap-2.5">
            {pins(asked) && until && <span className="min-w-0 flex-1 basis-56 text-sm leading-snug text-muted-foreground">{t("wholeMonth")}</span>}
            <Button type="button" variant="outline" className="min-h-11 bg-card" onClick={() => { setUntil(before ?? ""); setReason(""); setFailed("") }}>{t("cancel")}</Button>
            <Button type="submit" disabled={busy || (back && !reason.trim())} className="min-h-11 px-6 font-semibold" data-testid={`ban-save-${testId}`}>{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />} {t(until ? "save" : "takeAway")}</Button>
          </div>
        )}
        {failed && <p className="basis-full text-destructive" role="alert" data-testid={`ban-failed-${testId}`}>{failed}</p>}
      </form>
    </li>
  )
}

/** Over a report: up to which day its figures do not change any more (rule D-7.10). */
export function PinnedNote({ until, from, to, today }: { until: string | null; from: string; to: string; today: string }) {
  const t = useTranslations("erpWork.changeBan")
  const { day } = useDays(today, true)
  if (!until) return null
  return <p className={cn(BLOCK, "flex items-center gap-2.5 py-3 text-sm leading-snug md:py-3")} data-testid="report-pinned"><LockKeyhole className="size-4 shrink-0 text-emerald-700 dark:text-emerald-300" aria-hidden /> {t(to <= until ? "pinnedWhole" : from <= until ? "pinnedPart" : "pinnedBefore", { day: day(until) })}</p>
}
