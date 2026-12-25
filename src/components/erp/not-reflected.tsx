"use client"

/**
 * «Чего не хватает для учёта» — the program's «Не отражено: не настроены счета учета» (ERP cards 024, 026; rules D-1.9,
 * D-3.3, D-3.3a): the accounts nobody has set, each with the press that opens its own cell, and the documents that wait for
 * them. An account set, the entries are there at the next look: nothing is done to the documents.
 */
import { useEffect, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { ArrowLeft, Check, Loader2 } from "lucide-react"
import { KIND_PICTURES, PLAIN, ROLE_PICTURES } from "@/components/erp/account-rules"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { Block, BLOCK, KIND_PICTURE, Picture, Tag, useDays, type PictureFolder } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { useOrgModules } from "@/lib/client/use-org-modules"
import type { RuleKind, RuleRole } from "@/lib/erp/account-rules"
import { formatFigure, SCALE } from "@/lib/erp/document-math"
import { BOOK_PAGES, ofAccounting, type BookKind } from "@/lib/erp/documents"
import type { EntryRole, NotReflected as Waiting } from "@/lib/erp/reflection-store"
import { cn } from "@/lib/utils"

/** The cell of «Nə hansı hesaba düşür» where this account is set. */
export const cellAddress = ({ role, groupKey }: { role: RuleRole; groupKey: string }) => `/accounting/settings/accounts?${new URLSearchParams({ ...(groupKey ? { kind: groupKey } : { table: role === "money" ? "money" : "settlements" }), role }).toString()}`

/** The accounts that are not a rule: the document names its own, the policy names the one of the VAT split off. */
const OUTSIDE: Partial<Record<EntryRole, readonly [string, PictureFolder]>> = { ownIncome: ["surplus", "warehouse"], ownCost: ["writeoff", "warehouse"], splitVat: ["vat", "warehouse"], counter: ["other", "accounting"] }
const byRule = (cell: { role: EntryRole; groupKey: string }): cell is { role: RuleRole; groupKey: string } => cell.role in ROLE_PICTURES

export function NotReflectedPage() {
  const t = useTranslations("erpWork.missing")
  const kinds = useTranslations("erpWork.rules.kinds")
  const locale = useLocale()
  const problemText = useErpProblem()
  const guide = useScreenGuide("missing")
  const modules = useOrgModules()
  const { day } = useDays()
  const [data, setData] = useState<(Waiting & { mayWrite: boolean }) | null>(null)
  const [failed, setFailed] = useState("")
  useEffect(() => {
    let live = true
    erpRequest<Waiting & { mayWrite: boolean }>("/not-reflected").then((answer) => { if (live) setData(answer) }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [problemText])
  /** The storno of a document and the payments are of «Бухгалтерия», the others are of «Склад». */
  const opens = (kind: BookKind) => ofAccounting(kind) || modules.has("warehouse")
  /** Where this account is set: its cell among the rules, the policy, or the document itself — then the first one that waits. */
  const placeOf = (cell: { role: EntryRole; groupKey: string }): { href: string; label: string } | null => {
    if (byRule(cell)) return data?.mayWrite ? { href: cellAddress(cell), label: t("put") } : null
    if (cell.role === "splitVat") return { href: "/accounting/settings/policy", label: t("toPolicy") }
    const first = data?.documents.find((one) => opens(one.kind) && one.missing.some((each) => each.role === cell.role))
    return first ? { href: `${BOOK_PAGES[first.kind]}/${first.id}`, label: t("toDocument") } : null
  }
  const naming = ({ role, groupKey }: { role: EntryRole; groupKey: string }) => {
    const account = t.has(`roles.${role}` as never) ? t(`roles.${role}` as never) : t("roles.other")
    if (groupKey) return t("ofKind", { kind: kinds(`${groupKey as RuleKind}.name`), account })
    return byRule({ role, groupKey }) ? t("ofAll", { account }) : account.charAt(0).toLocaleUpperCase(locale) + account.slice(1)
  }
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="not-reflected">
      <Link href="/accounting" className="inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold text-orange-800 hover:underline dark:text-orange-300"><ArrowLeft className="size-4" aria-hidden /> {t("back")}</Link>
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")}>
        <Picture name="negative" size="lg" />
        <div className="min-w-0 flex-1 basis-56"><h1 className="text-3xl font-extrabold leading-tight">{t("title")}</h1><p className="text-muted-foreground">{t("text")}</p><GuideButton guide={guide} /></div>
      </section>
      <GuidePanel guide={guide} />
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="missing-failed">{failed}</p>}
      {!data ? !failed && <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("title")} /></div> : data.count === 0 ? (
        <section className="flex flex-wrap items-center gap-4 rounded-2xl bg-emerald-600/12 p-5" role="status" data-testid="nothing-missing">
          <span className="grid size-12 shrink-0 place-items-center rounded-full bg-emerald-600 text-white"><Check className="size-6" aria-hidden /></span>
          <div className="min-w-0 flex-1 basis-56"><p className="text-xl font-extrabold leading-tight">{t("fine")}</p><p className="text-muted-foreground">{t("fineText")}</p></div>
          <Button asChild variant="outline" className="min-h-11 bg-card max-sm:w-full"><Link href="/accounting/settings/accounts">{t("look")}</Link></Button>
        </section>
      ) : (
        <div className="grid items-start gap-4 @[56rem]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <Block title={t("set", { count: data.missing.length })} side={<Tag tone="hot" testId="waiting-count">{t("wait", { count: data.count })}</Tag>} testId="missing-accounts">
            <ul className="grid gap-2.5">
              {data.missing.map((one, index) => {
                const [picture, from] = one.groupKey ? KIND_PICTURES[one.groupKey as RuleKind] ?? PLAIN : byRule(one) ? ROLE_PICTURES[one.role] : OUTSIDE[one.role] ?? PLAIN
                const place = placeOf(one)
                return (
                  <li key={`${one.role}-${one.groupKey}`} className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl bg-muted/60 p-3.5" data-testid={`missing-${one.role}-${one.groupKey}`}>
                    <Picture name={picture} from={from} />
                    <span className="min-w-0 flex-1 basis-40"><b className="block break-words text-[1.05rem] leading-snug">{naming(one)}</b><span className="block break-words text-sm leading-snug text-muted-foreground">{[t("documents", { count: one.documents }), one.items.join(", ")].filter(Boolean).join(" · ")}</span></span>
                    {place && <Button asChild variant={index === 0 ? "default" : "outline"} className={cn("min-h-11 max-sm:w-full", index > 0 && "bg-card")}><Link href={place.href} data-testid={`set-${one.role}-${one.groupKey}`}>{place.label}</Link></Button>}
                  </li>
                )
              })}
            </ul>
            <p className="mt-3 flex items-start gap-3 rounded-2xl bg-emerald-600/12 px-4 py-3.5 font-semibold leading-snug text-emerald-800 dark:text-emerald-300" data-testid="missing-itself"><Check className="mt-0.5 size-5 shrink-0" aria-hidden />{t(!data.missing.some((one) => byRule(one) || one.role === "splitVat") ? "inDocument" : data.mayWrite ? "itself" : "onlyChief")}</p>
          </Block>
          <Block title={t("which")} testId="missing-documents">
            <ul className="divide-y border-t">
              {data.documents.map((one) => {
                const inside = (
                  <>
                    <Picture name={KIND_PICTURE[one.kind]} size="sm" />
                    <span className="min-w-0 flex-1"><b className="block break-words leading-snug">{one.counterpartyName || one.number}</b><span className="block text-sm leading-snug text-muted-foreground">{t("receiptOf", { kind: t(`kinds.${one.kind}`), day: day(one.date) })}</span>{data.missing.length > 1 && one.missing.map((cell) => <span key={`${cell.role}-${cell.groupKey}`} className="block text-sm leading-snug text-orange-800 dark:text-orange-300">{naming(cell)}</span>)}</span>
                    <b className="whitespace-nowrap tabular-nums">{formatFigure(one.amount, SCALE.money)}</b>
                  </>
                )
                return <li key={one.id} data-testid={`waiting-${one.id}`}>{opens(one.kind) ? <Link href={`${BOOK_PAGES[one.kind]}/${one.id}`} className="flex items-center gap-3 rounded-lg py-3 hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{inside}</Link> : <span className="flex items-center gap-3 py-3">{inside}</span>}</li>
              })}
            </ul>
            {data.count > data.documents.length && <p className="mt-2 text-sm text-muted-foreground">{t("rest", { count: data.count - data.documents.length })}</p>}
          </Block>
        </div>
      )}
    </div>
  )
}
