"use client"

/**
 * The pieces of «Записано вручную» (ERP card 027; the owner's pictures docs/mockups/erp-operations): a choice with a
 * search in it, an account of the chart by its plain name, the analytics under it, and what stands on accounts before
 * and after. Both looks take them from here.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import { ChevronDown, X } from "lucide-react"
import { PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { PLAIN_ACCOUNTS, useContractWords, usePlainAccount } from "@/components/erp/document-entries"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { useDays } from "@/components/erp/work-parts"
import { fromUnits, formatFigure, SCALE, toUnits } from "@/lib/erp/document-math"
import type { AboutChoice } from "@/lib/erp/operation-about-store"
import { balanceOf, type OperationAccount } from "@/lib/erp/operations"
import type { AboutShown } from "@/lib/erp/operations-store"
import { foldWallText } from "@/lib/module-wall"
import { cn } from "@/lib/utils"

/** A sum as the screens say it; below zero with a real minus. */
export const signed = (amount: string) => formatFigure(amount, SCALE.money).replace("-", "−")
export const isBelow = (amount: string) => amount.startsWith("-") && /[1-9]/.test(amount)
export const isSome = (amount: string) => /[1-9]/.test(amount)
export const negative = (amount: string, scale: number = SCALE.money) => fromUnits(-toUnits(amount, scale), scale)
export const MINUS = "text-orange-800 dark:text-orange-300"
/** «Бухгалтерская справка» of a written operation: the sheet itself, in a tab of its own. */
export const noteAddress = (id: string) => `/api/v1/accounting/operations/${encodeURIComponent(id)}/note/export`
export const SEEN_AT_ONCE = 8

export interface ChoiceOption { key: string; name: string; /** Before the name: the code of an account. */ lead?: string; text?: string }
/** One value out of many: a button that says what is chosen; pressed, it is a search with the first few under it. */
export function SearchChoice({ id, label, chosen, placeholder, find, options, more = false, onSearch, onPick, onClear, onWords, invalid = false, disabled = false, small = false, testId }: {
  id?: string; label: string; chosen: ReactNode; placeholder: string; /** What the search says while it is empty. */ find: string
  /** null — still being asked. */
  options: readonly ChoiceOption[] | null; more?: boolean; onSearch: (text: string) => void; onPick: (key: string) => void
  onClear?: () => void; /** What is typed may stand as it is: no list is kept of it. */ onWords?: (text: string) => void
  invalid?: boolean; disabled?: boolean; small?: boolean; testId: string
}) {
  const t = useTranslations("erpWork.operations.choice")
  const [open, setOpen] = useState(false)
  const [text, setText] = useState("")
  const box = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const list = useId()
  /** Inside the table of the sheet the list stands over the page: the table's own edge would cut it. */
  const [place, setPlace] = useState<{ left: number; top?: number; bottom?: number; width: number } | null>(null)
  useLayoutEffect(() => {
    if (!open || !small) return
    const put = () => {
      const edge = box.current?.getBoundingClientRect()
      if (!edge) return
      const width = Math.max(edge.width, 288)
      // Near the lower edge of the window it opens upwards.
      const up = window.innerHeight - edge.bottom < 480 && edge.top > window.innerHeight - edge.bottom
      setPlace({ left: Math.max(8, Math.min(edge.left, window.innerWidth - width - 8)), width, ...(up ? { bottom: window.innerHeight - edge.top + 4 } : { top: edge.bottom + 4 }) })
    }
    put()
    window.addEventListener("scroll", put, true)
    window.addEventListener("resize", put)
    return () => { window.removeEventListener("scroll", put, true); window.removeEventListener("resize", put) }
  }, [open, small])
  const search = (next: string) => { setText(next); onSearch(next) }
  /** The cursor goes back to the button only while nobody has it: taken from the next choice, already open, it would close that one. */
  const close = (back: boolean) => { setOpen(false); if (back) requestAnimationFrame(() => { if (!document.activeElement || document.activeElement === document.body) button.current?.focus() }) }
  const words = text.trim()
  const pick = (key: string) => { onPick(key); close(true) }
  const takeWords = () => { onWords?.(words); close(true) }
  const wordsStand = Boolean(onWords && words && !options?.some((one) => foldWallText(one.name) === foldWallText(words)))
  const row = "flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left leading-snug hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
  if (!open) {
    return (
      <span className="relative block">
        <button ref={button} id={id} type="button" disabled={disabled} aria-haspopup="listbox" aria-expanded={false} aria-label={label} data-invalid={invalid || undefined} onClick={() => { search(""); setOpen(true) }} data-testid={testId}
          className={cn("flex w-full items-center gap-2.5 rounded-xl border border-input bg-card text-left transition-colors hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-70",
            small ? "min-h-9 px-2.5 py-1 text-sm" : "min-h-12 px-3 py-2", onClear && chosen ? "pr-16" : "pr-9", invalid && PROBLEM_FIELD)}>
          <span className="min-w-0 flex-1 break-words leading-snug">{chosen || <span className="text-muted-foreground">{placeholder}</span>}</span>
          <ChevronDown className="absolute right-3 size-4 text-muted-foreground" aria-hidden />
        </button>
        {onClear && Boolean(chosen) && !disabled && <button type="button" onClick={onClear} title={t("clear")} data-testid={`${testId}-clear`} className="absolute right-8 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><X className="size-4" aria-hidden /><span className="sr-only">{t("clear")}</span></button>}
      </span>
    )
  }
  return (
    <div ref={box} className="relative" onBlur={(event) => { if (!box.current?.contains(event.relatedTarget as Node | null)) close(false) }}
      onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); close(true) } }}>
      <input autoFocus value={text} onChange={(event) => search(event.target.value)} placeholder={find} aria-label={label} role="combobox" aria-expanded aria-controls={list} autoComplete="off" data-testid={`${testId}-search`}
        onKeyDown={(event) => { if (event.key !== "Enter") return; event.preventDefault(); if (wordsStand) takeWords(); else if (words && options?.[0]) pick(options[0].key) }}
        className={cn("w-full rounded-xl border-2 border-primary bg-card px-3 outline-none", small ? "h-9 text-sm" : "h-12")} />
      <ul id={list} role="listbox" aria-label={label} style={small && place ? { position: "fixed", ...place, ...(place.top === undefined ? { top: "auto" } : {}), marginTop: 0 } : undefined} className="absolute left-0 z-30 mt-1.5 w-full min-w-72 max-w-[calc(100vw-3rem)] rounded-2xl border bg-popover p-1.5 shadow-lg" data-testid={`${testId}-list`}>
        {wordsStand && <li><button type="button" className={cn(row, "font-semibold")} onClick={takeWords} data-testid={`${testId}-words`}>{t("words", { text: words })}</button></li>}
        {options?.map((one) => (
          <li key={one.key} role="option" aria-selected={false}>
            <button type="button" className={row} onClick={() => pick(one.key)} data-option={one.key}>
              {one.lead && <span className="shrink-0 whitespace-nowrap rounded-md border bg-card px-1.5 text-sm font-bold tabular-nums">{one.lead}</span>}
              <span className="min-w-0"><span className="block break-words font-medium">{one.name}</span>{one.text && <span className="block break-words text-sm text-muted-foreground">{one.text}</span>}</span>
            </button>
          </li>
        ))}
        {options === null ? <li className="px-2.5 py-2 text-sm text-muted-foreground">{t("loading")}</li> : !options.length && !wordsStand && <li className="px-2.5 py-2 text-sm text-muted-foreground" data-testid={`${testId}-nothing`}>{words ? t("nothing", { text: words }) : t(onWords ? "typeIt" : "none")}</li>}
        {more && <li className="px-2.5 pb-1 pt-2 text-sm text-muted-foreground">{t("more")}</li>}
      </ul>
    </div>
  )
}

/** The accounts a person writes to by hand most often: offered before anything is typed. */
const USUAL = ["223.01", "221.01", "721.05", "731.10", "533.01", "531.01", "211.01", "611.10"]
export function useAccountOptions(accounts: readonly OperationAccount[], search: string) {
  const plain = usePlainAccount()
  return useMemo(() => {
    const words = foldWallText(search.trim())
    const own = accounts.filter((one) => !one.group)
    const found = words
      ? [...own.filter((one) => one.code.startsWith(search.trim())), ...own.filter((one) => !one.code.startsWith(search.trim()) && foldWallText(`${plain(one.code, one.name)} ${one.name}`).includes(words))]
      : USUAL.flatMap((code) => own.find((one) => one.code === code) ?? [])
    return {
      options: found.slice(0, SEEN_AT_ONCE).map((one): ChoiceOption => ({ key: one.code, lead: one.code, name: plain(one.code, one.name), ...(one.code in PLAIN_ACCOUNTS ? { text: one.name } : {}) })),
      more: found.length > SEEN_AT_ONCE,
    }
  }, [accounts, plain, search])
}

export function AccountChoice({ side, accounts, value, onPick, onClear, invalid, disabled, small, testId }: {
  side: "debit" | "credit"; accounts: readonly OperationAccount[]; value: OperationAccount | null; onPick: (account: OperationAccount) => void; onClear: () => void; invalid: boolean; disabled?: boolean; small?: boolean; testId: string
}) {
  const t = useTranslations("erpWork.operations")
  const entries = useTranslations("erpWork.entries")
  const plain = usePlainAccount()
  const [search, setSearch] = useState("")
  const { options, more } = useAccountOptions(accounts, search)
  return (
    <SearchChoice label={t(side === "debit" ? "where" : "from")} placeholder={t("pickAccount")} find={t("findAccount")} options={options} more={more} onSearch={setSearch} invalid={invalid} disabled={disabled} small={small} testId={testId}
      onPick={(code) => { const found = accounts.find((one) => one.code === code); if (found) onPick(found) }} onClear={onClear}
      chosen={value && (
        <span className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
          <span className="whitespace-nowrap rounded-lg border bg-card px-2 py-0.5 text-sm font-bold tabular-nums">{small ? value.code : `${entries(side === "debit" ? "dt" : "ct")} ${value.code}`}</span>
          <b className={cn("min-w-0 break-words", small && "font-medium")}>{plain(value.code, value.name)}</b>
        </span>
      )} />
  )
}

/** A value of analytics in the reader's language: a document by its name and day, a contract, a rate, or its own words. */
export function useAboutWords() {
  const entries = useTranslations("erpWork.entries")
  const words = useTranslations("erpDocuments")
  const contractOf = useContractWords()
  const { day } = useDays(undefined, true)
  return useCallback((kind: string, one: AboutChoice): string => {
    if (one.document) return `${entries(`papers.${one.document.kind}`)} ${one.document.number}, ${day(one.document.date)}`
    if (kind === "vatRates") return words(`rates.${one.text}` as never)
    return kind === "contracts" ? contractOf(one.text) : one.text
  }, [contractOf, day, entries, words])
}

/** One line of analytics under an account: out of the program's list, or typed where no list is kept yet. */
export function AboutField({ kind, value, onChange, legalEntityId, counterpartyId, invalid, disabled, small = false, testId }: {
  kind: string; value: AboutShown | null; onChange: (next: AboutShown | null) => void; legalEntityId: string; counterpartyId?: string; invalid: boolean; disabled?: boolean; small?: boolean; testId: string
}) {
  const t = useTranslations("erpWork.operations")
  const say = useAboutWords()
  const problemText = useErpProblem()
  const [found, setFound] = useState<{ of: string; choices: AboutChoice[]; more: boolean; listed: boolean } | null>(null)
  const [failed, setFailed] = useState("")
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const last = useRef(0)
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  const search = (text: string) => {
    if (timer.current) clearTimeout(timer.current)
    const mine = ++last.current
    timer.current = setTimeout(async () => {
      try {
        const query = new URLSearchParams({ kind, ...(text.trim() ? { search: text.trim() } : {}), ...(legalEntityId ? { organization: legalEntityId } : {}), ...(counterpartyId ? { counterparty: counterpartyId } : {}) })
        const answer = await erpRequest<{ choices: AboutChoice[]; more: boolean; listed: boolean }>(`/operations/about?${query.toString()}`)
        if (mine === last.current) { setFound({ of: text, ...answer }); setFailed("") }
      } catch (error) {
        if (mine === last.current) { setFound({ of: text, choices: [], more: false, listed: true }); setFailed(problemText(error)) }
      }
    }, text ? 200 : 0)
  }
  const keyOf = (one: AboutChoice) => one.id ?? one.text
  const label = t(`kinds.${kind}` as never)
  return (
    <div>
      <span className={cn("mb-1 block font-semibold text-muted-foreground", small ? "text-xs" : "text-sm")}>{label}</span>
      <SearchChoice label={label} placeholder={t("notChosen")} find={t(found && !found.listed ? "findOrType" : "find")} small={small} invalid={invalid} disabled={disabled} testId={testId} chosen={value && <b className="font-medium">{say(kind, value)}</b>}
        options={found && found.choices.slice(0, SEEN_AT_ONCE).map((one): ChoiceOption => ({ key: keyOf(one), name: say(kind, one) }))} more={Boolean(found && (found.more || found.choices.length > SEEN_AT_ONCE))} onSearch={search}
        onPick={(key) => { const one = found?.choices.find((each) => keyOf(each) === key); if (one) onChange({ kind, ...one }) }} onClear={() => onChange(null)}
        {...(found && !found.listed ? { onWords: (text: string) => onChange({ kind, text }) } : {})} />
      {failed && <p className="mt-1 text-sm text-destructive" role="alert">{failed}</p>}
    </div>
  )
}

/** What an operation makes of an account: what stood on it, and what will. */
export interface AccountChange { account: OperationAccount; before: string; after: string }
export function AccountChanges({ title, changes }: { title: string; changes: readonly AccountChange[] | null }) {
  const t = useTranslations("erpWork.operations")
  const plain = usePlainAccount()
  return (
    <section className="rounded-2xl border bg-card p-4 shadow-xs md:p-5" data-testid="account-changes">
      <h2 className="mb-3 text-lg font-bold leading-tight">{title}</h2>
      {!changes?.length ? <p className="leading-snug text-muted-foreground" data-testid="changes-none">{t("changesNone")}</p> : (
        <ul className="grid gap-4">
          {changes.map(({ account, before, after }) => {
            const [was, will] = [balanceOf(account.kind, before), balanceOf(account.kind, after)]
            const [a, b] = [Math.abs(Number(was.amount)), Math.abs(Number(will.amount))]
            const whole = Math.max(a, b)
            const kept = whole ? (Math.min(a, b) / whole) * 100 : 0
            return (
              <li key={account.code} data-testid={`change-${account.code}`}>
                <p className="break-words leading-snug">{plain(account.code, account.name)} <span className="whitespace-nowrap text-sm tabular-nums text-muted-foreground">{account.code}</span></p>
                <p className="mt-0.5 flex items-baseline justify-between gap-3 tabular-nums"><span className="text-muted-foreground">{signed(was.amount)}</span><b className="whitespace-nowrap"><span className="sr-only">{t("becomes")} </span><span aria-hidden>→ </span>{signed(will.amount)}</b></p>
                <span className="mt-1.5 flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-muted" aria-hidden>{whole > 0 && <><span className="block h-full rounded-full bg-foreground/20" style={{ width: `${Math.min(kept, 97)}%` }} />{a !== b && <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(3, 100 - kept)}%` }} />}</>}</span>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
