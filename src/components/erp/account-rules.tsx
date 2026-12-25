"use client"

/**
 * «Nə hansı hesaba düşür» (ERP card 023, rules A-36–A-47): the program puts the accounts into the documents by itself —
 * here one sees which, on an example, and puts another from a day on. The three tables of the program («Счета учёта
 * номенклатуры», «Счета расчётов с контрагентами», «Счета учёта денежных средств») are the other look of the same rules.
 * What stands in a cell is decided by lib/erp/account-rules.ts: this screen asks it and decides nothing.
 */
import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowLeft, Check, Loader2, Plus } from "lucide-react"
import { toast } from "sonner"
import { PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { ChangeConfirm } from "@/components/erp/account-change"
import { ErpError, erpRequest, useErpProblem } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { Block, BLOCK, LookSwitch, Picture, Pill, Tag, Tile, useDays, useLook, type PictureFolder } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { RuleEdition } from "@/lib/erp/account-rules-store"
import { accountFor, BEGINNING, CASH_DESK, groupCodes, RULE_KINDS, RULE_ROLES, RULE_TABLES, rulesInForce, suits, type RuleKind, type RuleRole, type RuleTable } from "@/lib/erp/account-rules"
import type { Affected } from "@/lib/erp/reflection-store"
import { ITEM_KINDS, type ItemKind } from "@/lib/erp/nomenclature"
import type { ChartAccount } from "@/lib/erp/chart"
import { shortAccount } from "@/lib/erp/bank-accounts"
import { foldWallText } from "@/lib/module-wall"
import { cn } from "@/lib/utils"

interface Rules {
  editions: RuleEdition[]; accounts: ChartAccount[]; legalEntities: { id: string; name: string }[]; today: string; mayWrite: boolean
  /** Our bank accounts: the rows of the third table, the cash desk beside them. */
  places?: { id: string; bankName: string; accountNumber: string; vat: boolean }[]
}
/** One cell: what the account is for, of which kind, for which organization ("" — for all). */
interface Cell { role: RuleRole; groupKey: string; legalEntityId: string }

const TABLES: readonly { table: RuleTable; picture: string; from: PictureFolder }[] = [
  { table: "items", picture: "receive", from: "warehouse" }, { table: "settlements", picture: "party", from: "warehouse" }, { table: "money", picture: "finance", from: "modules" },
]
export const KIND_PICTURES: Partial<Record<RuleKind, readonly [string, PictureFolder]>> = {
  goods: ["receive", "warehouse"], materials: ["own", "warehouse"], services: ["clock", "kabinet"], product: ["manufacturing", "modules"], inventory: ["documents", "warehouse"],
}
export const PLAIN: readonly [string, PictureFolder] = ["documents", "warehouse"]
/** The kinds one meets every day; the rest of the program's stand behind a press. */
const FIRST_KINDS: readonly RuleKind[] = ["goods", "materials", "services", "product", "inventory"]
export const ROLE_PICTURES: Record<RuleRole, readonly [string, PictureFolder]> = {
  stock: ["stock", "warehouse"], inputVat: ["vat", "warehouse"], income: ["sale", "warehouse"], expense: ["cost", "warehouse"], saleVat: ["vat", "warehouse"],
  supplier: ["receive", "warehouse"], advanceOut: ["pay", "kabinet"], customer: ["sale", "warehouse"], advanceIn: ["finance", "modules"], money: ["finance", "modules"],
}
/** Ten packs of coffee bought at 12 and sold at 20: what each account gets. */
const EXAMPLE: Partial<Record<RuleRole, string>> = { stock: "120", inputVat: "21,60", income: "200", expense: "120", saleVat: "36" }
/** So many accounts near the one that stands are offered before all of them. */
const NEAR = 6
const firstOfNextMonth = (today: string) => { const [year, month] = today.split("-").map(Number); return month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, "0")}-01` }
const RARE_KINDS = RULE_KINDS.filter((one) => !FIRST_KINDS.includes(one))
const isItemKind = (kind: string): kind is ItemKind => (ITEM_KINDS as readonly string[]).includes(kind)

export function AccountRules() {
  const t = useTranslations("erpWork.rules")
  const problemText = useErpProblem()
  const guide = useScreenGuide("accounts")
  const [look, setLook] = useLook()
  const params = useSearchParams()
  const asked = params.get("table")
  const path = usePathname()
  const router = useRouter()
  const table: RuleTable = asked === "settlements" || asked === "money" ? asked : "items"
  const [data, setData] = useState<Rules | null>(null)
  const [failed, setFailed] = useState("")
  /** «Поставить счёт» of «Чего не хватает» opens its own cell and takes the person back (rule D-3.3). */
  const sent = useMemo<Cell | null>(() => {
    const role = RULE_ROLES.find((one) => one === params.get("role"))
    const groupKey = RULE_KINDS.find((one) => one === params.get("kind")) ?? ""
    return role && (groupKey || RULE_TABLES.settlements.includes(role as never)) ? { role, groupKey, legalEntityId: "" } : null
  }, [params])
  const [kind, setKind] = useState<RuleKind>((sent?.groupKey || "goods") as RuleKind)
  const [allKinds, setAllKinds] = useState(false)
  const [entity, setEntity] = useState("")
  const [cell, setCell] = useState<Cell | null>(sent)
  useEffect(() => {
    let live = true
    erpRequest<Rules>("/account-rules").then((answer) => { if (live) setData(answer) }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [problemText])
  const go = (next: RuleTable) => { setCell(null); window.history.pushState(null, "", next === "items" ? path : `${path}?table=${next}`) }
  const open = (next: Cell) => { setCell(next); if (typeof window !== "undefined" && window.innerWidth < 768) window.scrollTo?.({ top: 0 }) }

  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="account-rules">
      <Link href="/accounting/settings" className="inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold text-orange-800 hover:underline dark:text-orange-300"><ArrowLeft className="size-4" aria-hidden /> {t("back")}</Link>
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")}>
        <Picture name="accounting" from="modules" size="lg" />
        <div className="min-w-0 flex-1 basis-64">
          <h1 className="text-2xl font-extrabold leading-tight md:text-3xl">{t("title")}</h1>
          <p className="leading-snug text-muted-foreground">{t("text")}</p>
          <GuideButton guide={guide} />
        </div>
        {look && <LookSwitch look={look} onChange={(next) => { setCell(null); setLook(next) }} />}
      </section>
      <GuidePanel guide={guide} />
      <div className="grid gap-2.5 @[40rem]:grid-cols-3" role="group" aria-label={t("title")}>
        {TABLES.map((one) => <Tile key={one.table} picture={one.picture} from={one.from} name={t(`tables.${one.table}.name`)} text={t(`tables.${one.table}.text`)} on={table === one.table} onPress={() => go(one.table)} testId={`table-${one.table}`} />)}
      </div>
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="rules-failed">{failed}</p>}
      {data && data.legalEntities.length > 1 && table !== "money" && look !== "sheet" && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("organization")} data-testid="rules-organizations">
          <Pill on={entity === ""} onPress={() => { setEntity(""); setCell(null) }}>{t("everyOrganization")}</Pill>
          {data.legalEntities.map((one) => <Pill key={one.id} on={entity === one.id} onPress={() => { setEntity(one.id); setCell(null) }}>{one.name}</Pill>)}
        </div>
      )}
      {!data ? !failed && <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("loading")} /></div>
        : cell ? <Change key={[cell.role, cell.groupKey, cell.legalEntityId].join("|")} data={data} cell={cell} onSaved={(next, changed) => { setData(next); if (sent && changed) router.push("/accounting/not-reflected") }} onClose={() => (sent ? router.push("/accounting/not-reflected") : setCell(null))} />
            : table === "money" ? <MoneyPlaces data={data} table={look === "sheet"} onOpen={open} />
            : look === "sheet" ? <Sheet data={data} table={table} onOpen={open} />
              : table === "items" ? (
                <div className="grid items-start gap-4 @[56rem]:grid-cols-[20rem_minmax(0,1fr)]">
                  <Kinds kind={kind} all={allKinds} onAll={() => setAllKinds(true)} onChoose={setKind} />
                  <div className="grid gap-4">
                    <Roles data={data} table="items" groupKey={kind} entity={entity} onOpen={open} />
                    {/* Beside the tiles there is room for the rarely met kinds; a tile each would make that column three times as long. */}
                    {allKinds && <Block title={t("moreKinds", { count: RARE_KINDS.length })} testId="rule-kinds-rare" className="@max-[56rem]:hidden"><RareKinds kind={kind} onChoose={setKind} testId="kind" /></Block>}
                  </div>
                </div>
              ) : <Roles data={data} table="settlements" groupKey="" entity={entity} onOpen={open} />}
    </div>
  )
}

/** The name of a money place: a bank account by its bank and number, or the cash desk. */
function usePlaceName(data: Rules) {
  const t = useTranslations("erpWork.rules")
  return useCallback((id: string) => {
    if (id === CASH_DESK) return t("cashDesk")
    const one = data.places?.find((place) => place.id === id)
    return one ? [one.vat ? t("vatDeposit") : one.bankName, shortAccount(one.accountNumber)].filter(Boolean).join(", ") : ""
  }, [data.places, t])
}

/**
 * «Счета учёта денежных средств» (ERP card 031, rules A-39, A-60, A-60a): which account each bank account and the cash desk
 * stand on. The kind of a bank account changes nothing here: the deposit account of VAT is on 223.01 like the others.
 */
function MoneyPlaces({ data, table, onOpen }: { data: Rules; table: boolean; onOpen: (cell: Cell) => void }) {
  const t = useTranslations("erpWork.rules")
  const name = usePlaceName(data)
  const inForce = useMemo(() => rulesInForce(data.editions), [data.editions])
  const names = useMemo(() => new Map(data.accounts.map((account) => [account.code, account.name])), [data.accounts])
  const rows = [...(data.places ?? []).map((one) => ({ id: one.id, picture: one.vat ? "vatacc" : "bank" })), { id: CASH_DESK, picture: "cash" }]
    .map((one) => ({ ...one, code: accountFor(inForce, { role: "money", legalEntityId: "", groupKey: one.id, day: data.today }).code }))
  const press = (id: string) => onOpen({ role: "money", groupKey: id, legalEntityId: "" })
  return (
    <Block title={t(table ? "sheet.money" : "tables.money.name")} testId="rules-money" className="@container">
      <p className="-mt-1.5 mb-3.5 max-w-3xl text-muted-foreground">{t(data.places?.length ? "moneyText" : "moneyNoBank")} {!data.places?.length && <Link href="/accounting/settings/money" className="font-semibold text-orange-800 underline-offset-4 hover:underline dark:text-orange-300">{t("moneyAdd")}</Link>}</p>
      {table ? (
        <div className="overflow-x-auto rounded-xl border"><table className="w-full text-sm" data-testid="money-rules-table">
          <thead><tr className="border-b bg-muted/40 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground"><th className="px-3 py-2.5">{t("sheet.place")}</th><th className="px-3 py-2.5">{t("columns.money")}</th></tr></thead>
          <tbody>{rows.map((one) => <tr key={one.id} className="border-b last:border-b-0"><td className="px-3 py-2.5 font-medium">{name(one.id)}</td><td className="px-3 py-1.5"><button type="button" onClick={() => press(one.id)} className="min-h-8 min-w-14 rounded-md px-2 text-left tabular-nums hover:bg-muted" title={one.code ? names.get(one.code) : ""} data-testid={`money-${one.id}`}>{one.code}</button></td></tr>)}</tbody>
        </table></div>
      ) : (
        <ul className="grid gap-2.5">
          {rows.map((one) => (
            <li key={one.id} className="flex flex-wrap items-center gap-x-4 gap-y-2.5 rounded-2xl bg-muted/60 p-3.5" data-testid={`rule-money-${one.id}`}>
              <Picture name={one.picture} from="accounting" />
              <b className="min-w-0 flex-1 basis-44 break-words leading-snug">{name(one.id)}</b>
              <span className="flex min-w-0 items-center justify-end gap-3.5 max-sm:w-full">
                <span className="min-w-0 text-right max-sm:flex-1 max-sm:text-left"><b className="inline-block rounded-xl border bg-card px-3 py-1 text-lg tabular-nums" data-testid={`code-money-${one.id}`}>{one.code}</b><span className="block max-w-[16rem] break-words text-sm leading-snug text-muted-foreground">{one.code && names.get(one.code)}</span></span>
                <Button variant="outline" className="min-h-11 shrink-0 bg-card" onClick={() => press(one.id)} data-testid={`change-money-${one.id}`}>{t(data.mayWrite ? "change" : "look")}</Button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Block>
  )
}

function RareKinds({ kind, onChoose, testId }: { kind: RuleKind; onChoose: (kind: RuleKind) => void; testId: string }) {
  const t = useTranslations("erpWork.rules")
  return <div className="flex flex-wrap gap-2">{RARE_KINDS.map((one) => <Pill key={one} on={kind === one} onPress={() => onChoose(one)} testId={`${testId}-${one}`}>{t(`kinds.${one}.name`)}</Pill>)}</div>
}

function Kinds({ kind, all, onAll, onChoose }: { kind: RuleKind; all: boolean; onAll: () => void; onChoose: (kind: RuleKind) => void }) {
  const t = useTranslations("erpWork.rules")
  return (
    <Block title={t("whatIsIt")}>
      {/* On a phone the kinds are words in a row: what they are kept on stands right under them. */}
      <div className="flex flex-wrap gap-2 @[34rem]:hidden">{FIRST_KINDS.map((one) => <Pill key={one} on={kind === one} onPress={() => onChoose(one)} testId={`pill-${one}`}>{t(`kinds.${one}.name`)}</Pill>)}</div>
      <div className="grid gap-2.5 @max-[34rem]:hidden @max-[56rem]:grid-cols-2" data-testid="rule-kinds">
        {FIRST_KINDS.map((one) => {
          const [picture, from] = KIND_PICTURES[one] ?? PLAIN
          return <Tile key={one} picture={picture} from={from} name={t(`kinds.${one}.name`)} text={t(`kinds.${one}.text`)} on={kind === one} onPress={() => onChoose(one)} testId={`kind-${one}`} small />
        })}
      </div>
      {all ? <div className="pt-2.5 @[56rem]:hidden"><RareKinds kind={kind} onChoose={onChoose} testId="pill" /></div>
        : <Button variant="ghost" className="mt-2 min-h-10 text-orange-800 dark:text-orange-300" onClick={onAll} data-testid="kinds-all">{t("moreKinds", { count: RARE_KINDS.length })}</Button>}
    </Block>
  )
}

/** What a cell is for: a service is sold, it does not leave a warehouse. */
function useRoleWords() {
  const t = useTranslations("erpWork.rules")
  return (role: RuleRole, groupKey: string) => (role === "expense" && groupKey === "services"
    ? { name: t("roles.expense.service"), text: t("roles.expense.serviceText") }
    : { name: t(`roles.${role}.name`), text: t(`roles.${role}.text`) })
}

/** What stands in each cell of one kind, in the words of what it is for. */
function Roles({ data, table, groupKey, entity, onOpen }: { data: Rules; table: "items" | "settlements"; groupKey: string; entity: string; onOpen: (cell: Cell) => void }) {
  const t = useTranslations("erpWork.rules")
  const words = useRoleWords()
  const { day } = useDays(data.today)
  const inForce = useMemo(() => rulesInForce(data.editions), [data.editions])
  const names = useMemo(() => new Map(data.accounts.map((account) => [account.code, account.name])), [data.accounts])
  const cells = (RULE_TABLES[table] as readonly RuleRole[]).map((role) => {
    const answer = accountFor(inForce, { role, legalEntityId: entity, groupKey, day: data.today })
    // The nearest change that is still ahead and will really show.
    const ahead = [...new Set(inForce.filter((rule) => rule.role === role && rule.validFrom > data.today).map((rule) => rule.validFrom))].sort()
      .map((from) => ({ from, code: accountFor(inForce, { role, legalEntityId: entity, groupKey, day: from }).code })).find((one) => one.code !== answer.code)
    return { role, ...answer, ahead }
  })
  // A service does not lie in a warehouse: it has no such account, and is not asked for one.
  const shown = cells.filter((one) => !(one.role === "stock" && groupKey === "services" && !one.code && !one.ahead))
  const own = cells.some((one) => (one.rule && !one.rule.supplied) || one.ahead)
  const example = table === "items" && groupKey === "goods"
  const notInCard = table === "items" && !isItemKind(groupKey)
  return (
    <Block title={t(table === "items" ? `kinds.${groupKey as RuleKind}.name` : "tables.settlements.name")} side={<Tag tone={own ? "hot" : "good"} testId="rules-whose">{t(own ? "changed" : "byProgram")}</Tag>} testId="rule-cells" className="@container">
      {example && <p className="mb-3.5 flex items-center gap-3.5 rounded-2xl bg-primary/8 p-3.5 font-semibold leading-snug" data-testid="rules-example"><Picture name="opening" size="sm" /><span>{t("example")}</span></p>}
      {notInCard && <p className="mb-3.5 rounded-2xl bg-muted/60 p-3.5 text-sm leading-snug text-muted-foreground" data-testid="rules-ready">{!FIRST_KINDS.includes(groupKey as RuleKind) && <b className="mr-1.5 text-foreground">{t(`kinds.${groupKey as RuleKind}.name`)} — {t(`kinds.${groupKey as RuleKind}.text`)}.</b>}{t("kindReady")}</p>}
      <ul className="grid gap-2.5">
        {shown.map(({ role, code, ahead }) => {
          const [picture, from] = ROLE_PICTURES[role]
          return (
            <li key={role} className="flex flex-wrap items-center gap-x-4 gap-y-2.5 rounded-2xl bg-muted/60 p-3.5" data-testid={`rule-${role}`}>
              <Picture name={picture} from={from} />
              <div className="min-w-0 flex-1 basis-44"><b className="block leading-snug">{words(role, groupKey).name}</b><span className="block text-sm leading-snug text-muted-foreground">{example ? t(`roles.${role}.example` as "roles.stock.example", { sum: EXAMPLE[role] ?? "" }) : words(role, groupKey).text}</span></div>
              <div className="flex min-w-0 items-center justify-end gap-3.5 max-sm:w-full">
                <span className="min-w-0 text-right max-sm:flex-1 max-sm:text-left">
                  {code ? <><b className="inline-block rounded-xl border bg-card px-3 py-1 text-lg tabular-nums" data-testid={`code-${role}`}>{code}</b><span className="block max-w-[16rem] break-words text-sm leading-snug text-muted-foreground">{names.get(code)}</span></>
                    : <span className="font-semibold text-orange-800 dark:text-orange-300" data-testid={`code-${role}`}>{t("noAccount")}</span>}
                  {ahead && <span className="block text-sm font-semibold text-orange-800 dark:text-orange-300" data-testid={`ahead-${role}`}>{t("ahead", { day: day(ahead.from), code: ahead.code ?? "—" })}</span>}
                </span>
                <Button variant="outline" className="min-h-11 shrink-0 bg-card" onClick={() => onOpen({ role, groupKey, legalEntityId: entity })} data-testid={`change-${role}`}>{t(!data.mayWrite ? "look" : code ? "change" : "put")}</Button>
              </div>
            </li>
          )
        })}
      </ul>
    </Block>
  )
}

/** Another account in a cell: only the ones that suit it are offered, another is refused by its number (rule A-37). */
function Change({ data, cell, onSaved, onClose }: { data: Rules; cell: Cell; onSaved: (data: Rules, /** An account was put, not taken back. */ changed: boolean) => void; onClose: () => void }) {
  const t = useTranslations("erpWork.rules")
  const changes = useTranslations("erpWork.change")
  const roleWords = useRoleWords()
  const problemText = useErpProblem()
  const { day } = useDays(data.today)
  const { day: dayInside } = useDays(data.today, true)
  const { role, groupKey, legalEntityId } = cell
  const inForce = useMemo(() => rulesInForce(data.editions), [data.editions])
  const names = useMemo(() => new Map(data.accounts.map((account) => [account.code, account.name])), [data.accounts])
  const fitting = useMemo(() => { const groups = groupCodes(data.accounts); return data.accounts.filter((account) => suits(role, account, groups)) }, [data.accounts, role])
  const now = accountFor(inForce, { role, legalEntityId, groupKey, day: data.today }).code
  const nextMonth = firstOfNextMonth(data.today)
  const [query, setQuery] = useState("")
  const [all, setAll] = useState(false)
  const [code, setCode] = useState<string | null>(null)
  // Where there was no account at all, the documents that wait are the earlier ones: from the beginning.
  const [from, setFrom] = useState(now ? nextMonth : BEGINNING)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  const [refused, setRefused] = useState("")
  /** What the change that is being thought of does to the posted documents (rule D-3.4), and the change that waits for «Да». */
  const [effect, setEffect] = useState<Affected | null>(null)
  const [pending, setPending] = useState<{ validFrom: string; accountCode: string | null; done: string; next: string | null; affected: Affected } | null>(null)
  const ask = useCallback((validFrom: string, accountCode: string | null) => erpRequest<Affected>(`/account-rules/affected?${new URLSearchParams({ role, legalEntityId, groupKey, validFrom, ...(accountCode ? { accountCode } : {}) }).toString()}`), [groupKey, legalEntityId, role])
  useEffect(() => {
    setEffect(null)
    if (!code || !data.mayWrite) return
    let live = true
    ask(from, code).then((answer) => { if (live) setEffect(answer) }).catch(() => {})
    return () => { live = false }
  }, [ask, code, data.mayWrite, from])

  const near = useMemo(() => {
    const family = (now ?? "").slice(0, 3)
    const kin = family ? fitting.filter((account) => account.code.startsWith(family)) : []
    const list = kin.length > 1 ? kin : fitting
    // The one that stands is always among them.
    const at = Math.max(0, list.findIndex((account) => account.code === now) - 1)
    return list.slice(at, at + NEAR)
  }, [fitting, now])
  const words = foldWallText(query.trim())
  const found = words ? fitting.filter((account) => foldWallText(account.code).startsWith(words) || foldWallText(account.name).includes(words)) : []
  const wrong = refused || (words && !found.length ? query.trim() : "")
  const offered = words && found.length ? found : all ? fitting : near
  const choices = offered.slice(0, words ? 60 : all ? undefined : NEAR)

  const send = async (body: { validFrom: string; accountCode: string | null }, done: string) => {
    setBusy(true)
    setFailed("")
    try {
      onSaved(await erpRequest<Rules>("/account-rules", { method: "POST", body: { ...cell, ...body } }), body.accountCode !== null)
      setPending(null)
      toast.success(done)
      return true
    } catch (error) {
      if (error instanceof ErpError && error.code === "ACCOUNT_NOT_IN_LIST") setRefused(String(error.more.account ?? body.accountCode ?? ""))
      else setFailed(problemText(error))
      return false
    } finally {
      setBusy(false)
    }
  }
  /** Asked first: a change that touches posted documents is shown before it is made, another is made at once. */
  const propose = async (body: { validFrom: string; accountCode: string | null }, done: string, next: string | null) => {
    setBusy(true)
    setFailed("")
    try {
      const affected = await ask(body.validFrom, body.accountCode)
      if (affected.count > 0) { setPending({ ...body, done, next, affected }); return }
    } catch (error) {
      setFailed(problemText(error))
      return
    } finally {
      setBusy(false)
    }
    if (await send(body, done)) setCode(null)
  }
  const save = () => code && propose({ validFrom: from, accountCode: code }, t("saved", { code, day: from === BEGINNING ? t("fromBeginningInside") : dayInside(from) }), code)

  // Who changed this cell and when: every edition of its rules, the newest first, with what stood before it (rule A-47).
  const history = useMemo(() => {
    const ofCell = data.editions.filter((one) => one.role === role && one.groupKey === groupKey && one.legalEntityId === legalEntityId)
    return ofCell.map((one) => {
      const at = data.editions.indexOf(one)
      return { ...one, before: accountFor(rulesInForce(data.editions.slice(0, at)), { role, legalEntityId, groupKey, day: one.validFrom }).code, after: accountFor(rulesInForce(data.editions.slice(0, at + 1)), { role, legalEntityId, groupKey, day: one.validFrom }).code }
    }).reverse()
  }, [data.editions, groupKey, legalEntityId, role])
  const standing = new Set(inForce.map((rule) => rule.id))
  const programs = !history.some((one) => one.supplied)
  const [picture, folder] = ROLE_PICTURES[role]
  const organization = data.legalEntities.find((one) => one.id === legalEntityId)?.name
  const placeName = usePlaceName(data)
  const about = [role === "money" ? placeName(groupKey) : groupKey ? t(`kinds.${groupKey as RuleKind}.name`) : role in { stock: 1, inputVat: 1, income: 1, expense: 1, saleVat: 1 } ? t("everyKind") : "", organization ?? (data.legalEntities.length > 1 ? t("everyOrganization") : "")].filter(Boolean).join(" · ")
  if (pending) {
    return (
      <ChangeConfirm picture={picture} from={folder} name={roleWords(role, groupKey).name} about={about} today={data.today} affected={pending.affected} busy={busy} failed={failed}
        was={accountFor(inForce, { role, legalEntityId, groupKey, day: pending.validFrom }).code} next={pending.next}
        since={pending.validFrom === BEGINNING ? t("fromBeginningInside") : pending.validFrom === data.today ? changes("sinceToday") : changes("since", { day: day(pending.validFrom) })}
        onYes={() => void send({ validFrom: pending.validFrom, accountCode: pending.accountCode }, pending.done).then((done) => { if (done) setCode(null) })} onNo={() => { setPending(null); setFailed("") }} />
    )
  }
  return (
    <div className="grid items-start gap-4 @[56rem]:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]" data-testid="rule-change">
      <section className={BLOCK}>
        <div className="mb-4 flex items-center gap-3.5"><Picture name={picture} from={folder} />
          <div className="min-w-0"><h2 className="text-xl font-bold leading-tight">{roleWords(role, groupKey).name}</h2><p className="text-muted-foreground">{about}</p></div>
        </div>
        {failed && <p className="mb-3 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="change-failed">{failed}</p>}
        {!data.mayWrite ? <p className="text-lg"><b className="tabular-nums">{now ?? t("noAccount")}</b> {now && names.get(now)}<span className="mt-2 block text-sm text-muted-foreground">{t("onlyChief")}</span></p> : (
          <>
            <h3 className="mb-2.5 text-lg font-bold">{t("which")}</h3>
            <Input value={query} onChange={(event) => { setQuery(event.target.value); setRefused("") }} placeholder={t("find")} aria-label={t("which")} aria-invalid={Boolean(wrong)} className={cn("h-12 rounded-xl text-base", wrong && PROBLEM_FIELD)} data-testid="rule-search" autoComplete="off" />
            {wrong && <p className="mt-2 font-semibold text-destructive" role="alert" data-testid="rule-refused">{t("notInList", { code: wrong })}</p>}
            <ul className="mt-3 grid gap-2" data-testid="rule-choices">
              {choices.map((account) => (
                <li key={account.code}>
                  <button type="button" aria-pressed={code === account.code} onClick={() => { setCode(account.code); setRefused("") }} data-testid={`choice-${account.code}`}
                    className={cn("flex min-h-12 w-full items-center gap-3 rounded-xl border-2 border-transparent bg-muted/60 px-3.5 py-2 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", code === account.code && "border-primary bg-primary/8")}>
                    <b className="shrink-0 tabular-nums">{account.code}</b><span className="min-w-0 flex-1 break-words leading-snug">{account.name}{account.code === now && <span className="text-muted-foreground"> · {t("nowIs")}</span>}</span>
                    {code === account.code && <Check className="size-5 shrink-0 text-primary" aria-hidden />}
                  </button>
                </li>
              ))}
            </ul>
            {!all && fitting.length > choices.length && !(words && found.length) && <Button variant="ghost" className="mt-1 min-h-10 text-orange-800 dark:text-orange-300" onClick={() => { setAll(true); setQuery("") }} data-testid="rule-all">{t("all", { count: fitting.length })}</Button>}
            <h3 className="mb-2.5 mt-5 text-lg font-bold">{t("since")}</h3>
            <div className="flex flex-wrap items-center gap-2">
              <Pill on={from === nextMonth} onPress={() => setFrom(nextMonth)} testId="since-month">{t("fromDay", { day: day(nextMonth) })}</Pill>
              <Pill on={from === data.today} onPress={() => setFrom(data.today)} testId="since-today">{t("fromToday")}</Pill>
              <Pill on={from === BEGINNING} onPress={() => setFrom(BEGINNING)} testId="since-beginning">{t("fromBeginning")}</Pill>
              <Input type="date" value={from === BEGINNING ? "" : from} onChange={(event) => event.target.value && setFrom(event.target.value)} aria-label={t("since")} className="h-10 w-40 rounded-xl tabular-nums" data-testid="since-date" />
            </div>
            <p className="mt-2.5 text-sm text-muted-foreground" data-testid="since-means">{t(from === BEGINNING ? "everyDocument" : "earlierStay")}</p>
            {effect && <p className={cn("mt-1.5 font-semibold", effect.count > 0 ? "text-orange-800 dark:text-orange-300" : "text-muted-foreground")} data-testid="rule-effect">{effect.count > 0 ? changes("will", { count: effect.count }) : changes("nothing")}</p>}
            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              <Button size="lg" className="min-h-12 max-sm:w-full" disabled={busy || !code} onClick={() => void save()} data-testid="rule-save">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{t("save")}</Button>
              <Button variant="ghost" className="min-h-11 text-orange-800 dark:text-orange-300" onClick={onClose} data-testid="rule-cancel">{t("cancel")}</Button>
              {!code && <span className="text-sm text-muted-foreground">{t("choose")}</span>}
            </div>
          </>
        )}
        {!data.mayWrite && <Button variant="outline" className="mt-4 min-h-11" onClick={onClose} data-testid="rule-cancel">{t("cancel")}</Button>}
      </section>
      <Block title={t("history")} testId="rule-history">
        <ol className="grid">
          {history.map((one, index) => (
            <li key={one.id} className="relative pb-4 pl-7 last:pb-0" data-testid={`edition-${index}`}>
              <span className={cn("absolute left-1 top-1.5 size-3 rounded-full", index === 0 ? "bg-primary" : "bg-muted-foreground/40")} aria-hidden />
              {(index < history.length - 1 || programs) && <span className="absolute bottom-0 left-[0.55rem] top-5 w-0.5 bg-border" aria-hidden />}
              <b className="block tabular-nums">{one.supplied || one.before === one.after ? one.after ?? "—" : `${one.before ?? "—"} → ${one.after ?? "—"}`}</b>
              <span className="block text-sm leading-snug text-muted-foreground">{one.supplied ? t("putByProgram") : `${one.authorName || t("someone")}, ${dayInside(one.createdAt)} · ${one.accountCode === null ? t("takenBack") : one.validFrom === BEGINNING ? t("fromBeginningInside") : t("since_", { day: dayInside(one.validFrom) })}`}{one.reason && ` · ${one.reason}`}</span>
              {data.mayWrite && !one.supplied && standing.has(one.id) && <Button variant="ghost" size="sm" className="-ml-3 min-h-9 text-orange-800 dark:text-orange-300" disabled={busy} onClick={() => void propose({ validFrom: one.validFrom, accountCode: null }, t("undone"), accountFor(inForce.filter((rule) => rule.id !== one.id), { role, legalEntityId, groupKey, day: one.validFrom }).code)} data-testid={`undo-${index}`}>{t("undo")}</Button>}
            </li>
          ))}
          {programs && <li className="relative pl-7" data-testid="edition-program"><span className="absolute left-1 top-1.5 size-3 rounded-full bg-muted-foreground/40" aria-hidden /><b className="block tabular-nums">{accountFor([], { role, legalEntityId, groupKey, day: data.today }).code ?? "—"}</b><span className="block text-sm text-muted-foreground">{t("putByProgram")}</span></li>}
        </ol>
      </Block>
    </div>
  )
}

/** The columns in the program's order (rules A-40, A-41). */
const SHEET_COLUMNS: Record<"items" | "settlements", readonly RuleRole[]> = { items: ["stock", "income", "expense", "inputVat", "saleVat"], settlements: RULE_TABLES.settlements }

/** The tables as the program shows them: a row is a condition, its columns are the accounts (rules A-39–A-42). */
function Sheet({ data, table, onOpen }: { data: Rules; table: "items" | "settlements"; onOpen: (cell: Cell) => void }) {
  const t = useTranslations("erpWork.rules")
  const roles = SHEET_COLUMNS[table]
  const [adding, setAdding] = useState(false)
  const [condition, setCondition] = useState({ groupKey: table === "items" ? "goods" : "", legalEntityId: "" })
  const names = useMemo(() => new Map(data.accounts.map((account) => [account.code, account.name])), [data.accounts])
  const rows = useMemo(() => {
    const found = new Map<string, { legalEntityId: string; groupKey: string; validFrom: string; codes: Partial<Record<RuleRole, string>> }>()
    for (const rule of rulesInForce(data.editions)) {
      if (!roles.includes(rule.role)) continue
      const key = [rule.groupKey, rule.legalEntityId, rule.validFrom].join("|")
      const row = found.get(key) ?? { legalEntityId: rule.legalEntityId, groupKey: rule.groupKey, validFrom: rule.validFrom, codes: {} }
      row.codes[rule.role] = rule.accountCode ?? undefined
      found.set(key, row)
    }
    const place = (kind: string) => (RULE_KINDS as readonly string[]).indexOf(kind)
    return [...found.values()].sort((a, b) => place(a.groupKey) - place(b.groupKey) || (a.legalEntityId < b.legalEntityId ? -1 : a.legalEntityId > b.legalEntityId ? 1 : 0) || (a.validFrom < b.validFrom ? -1 : 1))
  }, [data.editions, roles])
  const entityName = (id: string) => data.legalEntities.find((one) => one.id === id)?.name ?? ""
  const column = useCallback((role: RuleRole) => t(`columns.${role}`), [t])
  const dayText = (day: string) => (day === BEGINNING ? "" : day.split("-").reverse().join("."))
  const missing = table === "items" ? ITEM_KINDS : []
  return (
    <section className="rounded-3xl border bg-card" data-testid="rules-sheet">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
        <h2 className="text-lg font-bold">{t(`sheet.${table}`)}</h2>
        {data.mayWrite && <Button variant="outline" onClick={() => setAdding((before) => !before)} aria-expanded={adding} data-testid="sheet-add"><Plus className="size-4" aria-hidden /> {t("sheet.add")}</Button>}
      </div>
      {adding && (
        <div className="grid gap-3 border-b bg-muted/40 p-4 sm:grid-cols-2" data-testid="sheet-new">
          <label className="text-sm font-medium">{t("sheet.organization")}
            <select value={condition.legalEntityId} onChange={(event) => setCondition((before) => ({ ...before, legalEntityId: event.target.value }))} className="mt-1.5 block h-9 w-full rounded-lg border border-input bg-background px-3 text-sm" data-testid="sheet-organization">
              <option value="">{t("everyOrganization")}</option>{data.legalEntities.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
            </select></label>
          {table === "items" && <label className="text-sm font-medium">{t("sheet.kind")}
            <select value={condition.groupKey} onChange={(event) => setCondition((before) => ({ ...before, groupKey: event.target.value }))} className="mt-1.5 block h-9 w-full rounded-lg border border-input bg-background px-3 text-sm" data-testid="sheet-kind">
              <option value="">{t("everyKind")}</option>{RULE_KINDS.map((one) => <option key={one} value={one}>{t(`kinds.${one}.name`)}</option>)}
            </select></label>}
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2"><span className="text-sm font-medium">{t("sheet.which")}</span>{roles.map((role) => <Button key={role} variant="outline" size="sm" className="min-h-9 bg-card" onClick={() => onOpen({ role, ...condition })} data-testid={`sheet-put-${role}`}>{column(role)}</Button>)}</div>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="border-b bg-muted/40 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <th className="px-3 py-2.5">{t("sheet.organization")}</th>{table === "items" && <th className="px-3 py-2.5">{t("sheet.kind")}</th>}
            {roles.map((role) => <th key={role} className="px-3 py-2.5" data-column={role}>{column(role)}</th>)}<th className="px-3 py-2.5">{t("sheet.validFrom")}</th>
          </tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={[row.groupKey, row.legalEntityId, row.validFrom].join("|")} className="border-b last:border-b-0" data-kind={row.groupKey} data-from={row.validFrom}>
                <td className="px-3 py-2.5">{entityName(row.legalEntityId)}</td>
                {table === "items" && <td className="px-3 py-2.5 font-medium">{row.groupKey ? t(`kinds.${row.groupKey as RuleKind}.name`) : ""}</td>}
                {roles.map((role) => {
                  const code = row.codes[role]
                  return <td key={role} className="px-3 py-1.5" data-role={role}><button type="button" onClick={() => onOpen({ role, groupKey: row.groupKey, legalEntityId: row.legalEntityId })} title={code ? names.get(code) : t("sheet.empty")} className="min-h-8 min-w-14 rounded-md px-2 text-left tabular-nums hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{code ?? ""}</button></td>
                })}
                <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">{dayText(row.validFrom)}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={roles.length + 3} className="px-3 py-8 text-center text-muted-foreground" data-testid="sheet-empty">{t("sheet.none")}</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="space-y-1 border-t px-4 py-3 text-sm text-muted-foreground" data-testid="sheet-program">
        <p>{t("sheet.program")}</p>
        {missing.map((kind) => <p key={kind}><b className="font-semibold text-foreground">{t(`kinds.${kind}.name`)}:</b> {roles.flatMap((role) => { const code = accountFor([], { role, legalEntityId: "", groupKey: kind, day: data.today }).code; return code ? [`${column(role)} ${code}`] : [] }).join(" · ")}</p>)}
        {table === "settlements" && <p>{roles.map((role) => `${column(role)} ${accountFor([], { role, legalEntityId: "", groupKey: "", day: data.today }).code ?? "—"}`).join(" · ")}</p>}
      </div>
    </section>
  )
}
