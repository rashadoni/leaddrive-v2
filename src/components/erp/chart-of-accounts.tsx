"use client"

/** «План счетов» (ERP card 009): the supplied chart by sections, a description of any account, a subaccount of one's own. */
import { Fragment, useCallback, useEffect, useMemo, useState, type CSSProperties, type FormEvent, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ChevronDown, Loader2, Plus, Printer, Search, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import { chartListHtml, printHtml } from "@/components/erp/chart-print"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { SettingsPage } from "@/components/erp/settings-page"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { mayHaveSubaccounts, nextSuffix, SUFFIX, type ChartAccount } from "@/lib/erp/chart"
import { foldWallText } from "@/lib/module-wall"
import { cn } from "@/lib/utils"

/** The tab of the accounts that stand outside the nine sections. */
const OFF_BALANCE = "off"
const sectionOf = (account: ChartAccount) => (/^[1-9]/.test(account.code) ? account.code[0] : OFF_BALANCE)
const depthOf = (code: string) => (/^\d{1,2}$/.test(code) ? code.length - 1 : 1 + code.split(".").length)

export function ChartOfAccounts() {
  const t = useTranslations("erpChart")
  const problemText = useErpProblem()
  const [data, setData] = useState<{ accounts: ChartAccount[]; mayWrite: boolean } | null>(null)
  const [failed, setFailed] = useState("")
  const [section, setSection] = useState("1")
  const [query, setQuery] = useState("")
  const [opened, setOpened] = useState<string | null>(null)
  const [adding, setAdding] = useState<{ parent: string; suffix: string; name: string } | null>(null)
  const [removing, setRemoving] = useState<ChartAccount | null>(null)

  const load = useCallback(async () => {
    try {
      setData(await erpRequest("/accounts"))
    } catch (error) {
      setFailed(problemText(error))
    }
  }, [problemText])
  useEffect(() => { void load() }, [load])

  const accounts = useMemo(() => data?.accounts ?? [], [data])
  const subkontoName = useCallback((kind: string, turnover: boolean) => {
    const name = t.has(`subkonto.${kind}` as never) ? t(`subkonto.${kind}` as never) : kind
    return turnover ? t("turnoverOnly", { name }) : name
  }, [t])
  const kindName = useCallback((kind: string) => t(`kindShort.${kind}` as never), [t])
  const sections = useMemo(() => [
    ...accounts.filter((account) => /^[1-9]$/.test(account.code)).map((account) => ({ id: account.code, name: account.name })),
    { id: OFF_BALANCE, name: t("offBalanceTab") },
  ], [accounts, t])
  const shown = useMemo(() => {
    const words = foldWallText(query.trim())
    if (!words) return accounts.filter((account) => sectionOf(account) === section)
    return accounts.filter((account) => foldWallText(account.code).startsWith(words) || foldWallText(account.name).includes(words))
  }, [accounts, query, section])

  /** Opens an account wherever it stands and brings it into view. */
  const jump = (account: ChartAccount) => {
    setQuery("")
    setSection(sectionOf(account))
    setOpened(account.id)
    setTimeout(() => document.querySelector(`[data-account="${account.code}"]`)?.scrollIntoView?.({ block: "center" }), 0)
  }
  const startAdding = (parent: ChartAccount | null) => {
    setAdding({ parent: parent?.code ?? "", suffix: parent ? nextSuffix(parent, accounts) : "", name: "" })
  }
  const print = () => {
    const html = chartListHtml(accounts, {
      title: t("title"), code: t("code"), name: t("name"), currency: t("currencyShort"), quantity: t("quantityShort"), offBalance: t("offBalanceShort"), kind: t("kind"), subkonto: t("analytics"),
    }, kindName, subkontoName)
    if (!printHtml(t("title"), html)) toast.error(t("printBlocked"))
  }
  const added = (account: ChartAccount) => {
    setData((now) => now && { ...now, accounts: [...now.accounts, account].sort((a, b) => (a.code < b.code ? -1 : 1)) })
    setAdding(null)
    jump(account)
    toast.success(t("added", { code: account.code }))
  }
  const remove = async () => {
    if (!removing) return
    try {
      await erpRequest(`/accounts/${encodeURIComponent(removing.id)}`, { method: "DELETE" })
    } catch (error) {
      throw new Error(problemText(error))
    }
    setData((now) => now && { ...now, accounts: now.accounts.filter((account) => account.id !== removing.id) })
    toast.success(t("removed", { code: removing.code }))
  }

  return (
    <SettingsPage title={t("title")} description={t("text")} actions={data && (
      <>
        <Button variant="outline" onClick={print}><Printer className="mr-1.5 size-4" aria-hidden />{t("print")}</Button>
        {data.mayWrite && <Button onClick={() => startAdding(null)}><Plus className="mr-1.5 size-4" aria-hidden />{t("create")}</Button>}
      </>
    )}>
      <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm" data-testid="erp-chart-links">
        <li><Link href="/accounting/settings/parameters/chart" className="font-medium underline underline-offset-4">{t("links.setup")}</Link></li>
        <li><Link href="/accounting/settings/accounts" className="font-medium underline underline-offset-4" data-testid="link-item-accounts">{t("links.items")}</Link></li>
        {/* The program opens it from the same place: «Операции → Бухгалтерский учет» (rule D-7.11). */}
        <li><Link href="/accounting/reports/journal" className="font-medium underline underline-offset-4" data-testid="link-journal">{t("links.journal")}</Link></li>
        <li><Link href="/accounting/settings/accounts?table=settlements" className="font-medium underline underline-offset-4" data-testid="link-settlement-accounts">{t("links.counterparties")}</Link></li>
        <li className="text-muted-foreground">{t("links.inDocuments")} <span className="font-medium text-foreground">{t("links.show")}</span></li>
      </ul>

      {failed ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-destructive/40 p-4 text-sm">
          {failed}<Button variant="outline" size="sm" onClick={() => { setFailed(""); void load() }}>{t("retry")}</Button>
        </div>
      ) : !data ? (
        <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label={t("loading")} />
      ) : (
        <>
          {adding && !adding.parent && <NewAccount start={adding} accounts={accounts} onAdded={added} onCancel={() => setAdding(null)} />}
          <div className="space-y-3">
            <div className="relative max-w-md">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("search")} aria-label={t("search")} className="pl-9" />
            </div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("sections")}>
              {sections.map(({ id, name }) => (
                <button key={id} type="button" data-crm-filter="" data-state={!query.trim() && section === id ? "active" : "inactive"} aria-pressed={!query.trim() && section === id}
                  onClick={() => { setQuery(""); setSection(id) }} className="px-3 py-1.5 text-left text-sm">
                  {id !== OFF_BALANCE && <b className="mr-1.5">{id}</b>}{name}
                </button>
              ))}
            </div>
          </div>
          {shown.length === 0 ? <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">{t("nothing")}</p> : (
            <div className="overflow-clip rounded-xl border bg-card">
              <table className="w-full text-sm">
                <thead className="border-b bg-muted/40 text-left text-xs font-medium text-muted-foreground max-md:sr-only">
                  <tr>
                    <th scope="col" className="w-32 px-4 py-2.5">{t("code")}</th>
                    <th scope="col" className="px-2 py-2.5">{t("name")}</th>
                    <th scope="col" className="w-14 px-2 py-2.5">{t("kind")}</th>
                    <th scope="col" className="w-14 px-2 py-2.5">{t("quantityShort")}</th>
                    <th scope="col" className="w-14 px-2 py-2.5">{t("offBalanceShort")}</th>
                    {[1, 2, 3].map((n) => <th key={n} scope="col" className="w-40 px-2 py-2.5 max-lg:hidden">{t("analytics")} {n}</th>)}
                    <th className="w-10" aria-hidden />
                  </tr>
                </thead>
                <tbody>
                  {shown.map((account) => {
                    const open = opened === account.id
                    const depth = depthOf(account.code)
                    return (
                      <Fragment key={account.id}>
                        <tr data-account={account.code} className="cursor-pointer border-b last:border-b-0 hover:bg-muted/40 max-md:flex max-md:items-start max-md:gap-x-2 max-md:px-4 max-md:py-2.5"
                          onClick={() => setOpened(open ? null : account.id)}>
                          <td className={cn("px-4 py-2 align-top tabular-nums max-md:w-[5.5rem] max-md:shrink-0 max-md:p-0", depth <= 2 && "font-semibold")}>{account.code}</td>
                          <td className={cn("px-2 py-2 align-top max-md:min-w-0 max-md:flex-1 max-md:p-0 md:pl-[var(--erp-indent)]", depth <= 2 && "font-semibold")} style={{ "--erp-indent": `${0.5 + Math.max(0, depth - 2) * 0.9}rem` } as CSSProperties}>
                            <button type="button" aria-expanded={open} className="text-left" onClick={(event) => { event.stopPropagation(); setOpened(open ? null : account.id) }}>{account.name}</button>
                            {!account.supplied && <span className="ml-2 whitespace-nowrap rounded-full bg-muted px-2 py-0.5 text-xs font-medium">{t("own")}</span>}
                          </td>
                          <td className="px-2 py-2 align-top max-md:p-0">{kindName(account.kind)}</td>
                          <td className="px-2 py-2 align-top max-md:hidden">{account.quantity ? "+" : ""}</td>
                          <td className="px-2 py-2 align-top max-md:hidden">{account.offBalance ? "+" : ""}</td>
                          {[0, 1, 2].map((n) => (
                            <td key={n} className="px-2 py-2 align-top text-muted-foreground max-lg:hidden">{account.subkonto[n] && subkontoName(account.subkonto[n].kind, account.subkonto[n].turnover)}</td>
                          ))}
                          <td className="py-2 pr-3 align-top max-md:p-0"><ChevronDown className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden /></td>
                        </tr>
                        {open && (
                          <tr className="border-b bg-muted/20" data-account-description={account.code}>
                            <td colSpan={9} className="px-4 py-4">
                              <Description account={account} accounts={accounts} kindName={(kind) => t(`kindFull.${kind}` as never)} subkontoName={subkontoName} onOpen={jump}>
                                {data.mayWrite && mayHaveSubaccounts(account) && (
                                  <Button size="sm" variant="outline" onClick={() => startAdding(account)}><Plus className="mr-1.5 size-4" aria-hidden />{t("createUnder")}</Button>
                                )}
                                {data.mayWrite && !account.supplied && (
                                  <Button size="sm" variant="ghost" onClick={() => setRemoving(account)}><Trash2 className="mr-1.5 size-4" aria-hidden />{t("remove")}</Button>
                                )}
                              </Description>
                              {adding?.parent === account.code && <div className="mt-4"><NewAccount start={adding} accounts={accounts} onAdded={added} onCancel={() => setAdding(null)} /></div>}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      <ConfirmDialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)} onConfirm={remove}
        title={t("removeTitle")} description={t("removeText", { account: removing ? `${removing.code} ${removing.name}` : "" })} confirmLabel={t("remove")} />
    </SettingsPage>
  )
}

/** «Описание счёта»: what it keeps, where it stands and what is opened under it. */
function Description({ account, accounts, kindName, subkontoName, onOpen, children }: {
  account: ChartAccount
  accounts: readonly ChartAccount[]
  kindName: (kind: string) => string
  subkontoName: (kind: string, turnover: boolean) => string
  onOpen: (account: ChartAccount) => void
  children: ReactNode
}) {
  const t = useTranslations("erpChart")
  const parent = accounts.find((item) => item.code === account.parentCode)
  const under = accounts.filter((item) => item.parentCode === account.code)
  const flags = [account.quantity && t("flags.quantity"), account.currency && t("flags.currency"), account.offBalance && t("flags.offBalance")].filter(Boolean).join(", ")
  const link = (item: ChartAccount) => <button key={item.id} type="button" className="mr-3 text-left underline underline-offset-4" onClick={() => onOpen(item)}>{item.code} {item.name}</button>
  return (
    <div className="space-y-3">
      <h2 className="font-semibold">{t("description")}</h2>
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[10rem_1fr]">
        <dt className="text-muted-foreground">{t("kind")}</dt><dd>{kindName(account.kind)}</dd>
        <dt className="text-muted-foreground">{t("analytics")}</dt>
        <dd>{account.subkonto.length > 0 ? account.subkonto.map(({ kind, turnover }) => subkontoName(kind, turnover)).join("; ") : t("noAnalytics")}</dd>
        {flags && <><dt className="text-muted-foreground">{t("keeps")}</dt><dd>{flags}</dd></>}
        {parent && <><dt className="text-muted-foreground">{t("parent")}</dt><dd>{link(parent)}</dd></>}
        {under.length > 0 && <><dt className="text-muted-foreground">{t("under")}</dt><dd className="flex flex-col items-start gap-1">{under.map(link)}</dd></>}
      </dl>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  )
}

function NewAccount({ start, accounts, onAdded, onCancel }: {
  start: { parent: string; suffix: string; name: string }
  accounts: readonly ChartAccount[]
  onAdded: (account: ChartAccount) => void
  onCancel: () => void
}) {
  const t = useTranslations("erpChart")
  const problemText = useErpProblem()
  const [form, setForm] = useState(start)
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const parent = accounts.find((account) => account.code === form.parent.trim())
  const code = parent ? `${parent.code}.${form.suffix.trim()}` : ""
  const wrong = {
    parent: !parent ? t("problems.parent") : !mayHaveSubaccounts(parent) ? t("problems.parentNotAllowed") : "",
    suffix: !SUFFIX.test(form.suffix.trim()) ? t("problems.suffix") : accounts.some((account) => account.code === code) ? t("problems.taken", { code }) : "",
    name: !form.name.trim() ? t("problems.name") : "",
  }
  const choose = (value: string) => {
    const found = accounts.find((account) => account.code === value.trim())
    setForm((now) => ({ ...now, parent: value, suffix: found && mayHaveSubaccounts(found) ? nextSuffix(found, accounts) : now.suffix }))
  }
  const save = async (event: FormEvent) => {
    event.preventDefault()
    setTried(true)
    if (!parent || wrong.parent || wrong.suffix || wrong.name) return
    setBusy(true)
    try {
      onAdded((await erpRequest<{ account: ChartAccount }>("/accounts", { method: "POST", body: { parentId: parent.id, suffix: form.suffix.trim(), name: form.name.trim() } })).account)
    } catch (error) {
      toast.error(problemText(error))
      setBusy(false)
    }
  }
  return (
    <form onSubmit={save} noValidate className="max-w-4xl space-y-4 rounded-xl border bg-card p-4 md:p-5" data-testid="erp-new-account">
      <div>
        <h2 className="font-semibold">{t("newTitle")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t("newText")}</p>
      </div>
      <div className="grid gap-4 md:grid-cols-[14rem_9rem_1fr]">
        <div className="space-y-1.5">
          <Label htmlFor="erp-account-parent">{t("parent")}</Label>
          <Input id="erp-account-parent" autoFocus={!start.parent} autoComplete="off" value={form.parent} onChange={(event) => choose(event.target.value)} placeholder="205" className={cn(tried && wrong.parent && PROBLEM_FIELD)} />
          {tried && wrong.parent ? <FieldProblem text={wrong.parent} /> : <p className="text-xs leading-5 text-muted-foreground">{parent ? parent.name : t("parentHint")}</p>}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="erp-account-suffix">{t("suffix")}</Label>
          <Input id="erp-account-suffix" autoComplete="off" maxLength={6} value={form.suffix} onChange={(event) => setForm({ ...form, suffix: event.target.value })} className={cn(tried && wrong.suffix && PROBLEM_FIELD)} />
          {tried && wrong.suffix ? <FieldProblem text={wrong.suffix} /> : code && <p className="text-xs leading-5 text-muted-foreground">{t("willBe", { code })}</p>}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="erp-account-name">{t("name")}</Label>
          <Input id="erp-account-name" autoFocus={Boolean(start.parent)} autoComplete="off" maxLength={200} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} className={cn(tried && wrong.name && PROBLEM_FIELD)} />
          {tried && wrong.name && <FieldProblem text={wrong.name} />}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>{busy && <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden />}{t("save")}</Button>
        <Button type="button" variant="ghost" onClick={onCancel}>{t("cancel")}</Button>
      </div>
    </form>
  )
}
