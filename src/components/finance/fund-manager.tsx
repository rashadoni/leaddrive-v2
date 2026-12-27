"use client"

import { useState } from "react"
import { useTranslations, useLocale } from "next-intl"
import { formatDate } from "@/lib/format-date"
import { useFunds, useCreateFund, useDeleteFund, useFundTransactions, useCreateFundTransaction, useFundRules, useCreateFundRule, useUpdateFundRule, useDeleteFundRule, useFinanceAccess, useFundBalanceSource, useSetFundBalanceSource, FinanceApiError } from "@/lib/finance/hooks"
import { FieldProblem } from "@/components/contracts/field-problem"
import { CURRENCY_SYMBOLS, getCurrencySymbol } from "@/lib/currency"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Select } from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { Progress } from "@/components/ui/progress"
import { Plus, Trash2, ArrowDownToLine, ArrowUpFromLine, History, Settings2, PiggyBank, Check, Clock, Info } from "lucide-react"
import { Hint } from "@/components/hint"
import type { Fund } from "@/lib/finance/types"
import { toast } from "sonner"
import { fmt, money } from "./finance-shared"
import { bucketByCurrency, formatBucket } from "@/lib/deal-money"
import { useCurrencyField, useOrgCurrencySymbol } from "@/lib/use-org-default-currency"

const FUND_COLORS = ["#3b82f6", "#22c55e", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899", "#14b8a6"]


/**
 * What a movement of a fund is called, and which ones put money in. Until 2026-12-15 the list showed the stored code
 * («auto_allocation») and painted a rule's deposit as a red minus — the same set the ledger counts as credits
 * (src/lib/finance/fund-movement.ts).
 */
const MOVEMENT_KINDS = new Set(["deposit", "withdrawal", "transfer_in", "transfer_out", "auto_allocation"])
const INTO_FUND = new Set(["deposit", "transfer_in", "auto_allocation"])

export function FundManager() {
  const t = useTranslations("finance.funds")
  const cur = useOrgCurrencySymbol()
  const { data: funds, isLoading } = useFunds()
  const createFund = useCreateFund()
  const deleteFund = useDeleteFund()
  const { canWrite, canDelete } = useFinanceAccess()
  const { data: balanceSource } = useFundBalanceSource()
  const setBalanceSource = useSetFundBalanceSource()
  // Only an organization with the Kafka pilot has the switch (owner 2026-10-26).
  const kafkaAvailable = balanceSource?.available === true
  const fromKafka = kafkaAvailable && balanceSource?.source === "kafka"
  const [showCreate, setShowCreate] = useState(false)
  const [selectedFund, setSelectedFund] = useState<string | null>(null)
  const [showTx, setShowTx] = useState(false)
  const [showRules, setShowRules] = useState(false)

  if (isLoading) return <div className="p-8 text-center text-muted-foreground">{t("loading")}</div>

  // Each currency on its own. What the funds are covered by is not said: CRM has no cash balance to hold them against
  // (lib/finance/overview) — the warning that stood here compared them with a figure that was always 0.
  const totals = bucketByCurrency((funds || []).map((fund) => ({ valueAmount: fund.currentBalance, currency: fund.currency })))

  return (
    <div className="space-y-6">
      {/* Summary */}
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm text-muted-foreground">{t("totalBalance")}</p>
          <p className="text-2xl font-bold tabular-nums">{totals.length > 0 ? totals.map(formatBucket).join(" + ") : `0 ${cur}`}</p>
        </div>
        <div className="flex items-center gap-3">
          {kafkaAvailable && canWrite && (
            <div className="flex items-center gap-2">
              <span className="text-sm text-muted-foreground">{t("balanceFrom")}</span>
              <div className="inline-flex rounded-md border overflow-hidden" role="group" aria-label={t("balanceFrom")}>
                {(["crm", "kafka"] as const).map(source => {
                  const active = (fromKafka ? "kafka" : "crm") === source
                  return (
                    <Hint key={source} text={t(source === "kafka" ? "balanceFromKafkaHint" : "balanceFromCrmHint")}>
                      <button
                        type="button"
                        aria-pressed={active}
                        onClick={() => { if (!active && !setBalanceSource.isPending) setBalanceSource.mutate(source) }}
                        className={`px-3 py-1 text-sm ${active ? "bg-primary/10 text-primary font-medium" : "text-muted-foreground hover:bg-muted"}`}
                      >
                        {source === "kafka" ? "Kafka" : "CRM"}
                      </button>
                    </Hint>
                  )
                })}
              </div>
            </div>
          )}
          {canWrite && (
            <Button size="sm" onClick={() => setShowCreate(true)}>
              <Plus className="w-4 h-4 mr-1" /> {t("newFund")}
            </Button>
          )}
        </div>
      </div>
      {fromKafka && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Info className="w-4 h-4 shrink-0" /> {t("balanceFromKafkaNotice")}
        </p>
      )}

      {/* Fund Cards */}
      {funds && funds.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {funds.map((fund: Fund, i: number) => {
            const color = fund.color || FUND_COLORS[i % FUND_COLORS.length]
            const pct = fund.targetAmount ? Math.min(100, Math.round((fund.currentBalance / fund.targetAmount) * 100)) : null

            return (
              <Card key={fund.id} className="overflow-hidden">
                <div className="h-1" style={{ backgroundColor: color }} />
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-sm font-semibold flex items-center gap-2">
                      <PiggyBank className="w-4 h-4" style={{ color }} />
                      {fund.name}
                    </CardTitle>
                    {!fund.isActive && <Badge variant="secondary" className="text-[10px]">{t("inactive")}</Badge>}
                  </div>
                  {fund.description && <p className="text-xs text-muted-foreground">{fund.description}</p>}
                </CardHeader>
                <CardContent className="space-y-3">
                  <div>
                    <div className="flex justify-between items-baseline">
                      <span className="text-2xl font-bold tabular-nums" style={{ color }}>
                        {fmt(fund.currentBalance)}
                      </span>
                      <span className="text-xs text-muted-foreground">{fund.currency}</span>
                    </div>
                    {fromKafka && fund.balanceSource === "kafka" && (
                      <p className="mt-1 flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
                        <Check className="w-3 h-3" /> {t("balanceSourceKafka")}
                      </p>
                    )}
                    {fromKafka && fund.balanceSource === "kafka-catching-up" && (
                      <p className="mt-1 flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400">
                        <Clock className="w-3 h-3" /> {t("balanceSourceCatchingUp")}
                      </p>
                    )}
                    {fromKafka && fund.balanceSource === "crm" && (
                      <p className="mt-1 text-xs text-muted-foreground">{t("balanceSourceCrmOnly")}</p>
                    )}
                    {fund.targetAmount && (
                      <>
                        <div className="flex justify-between text-xs text-muted-foreground mt-1">
                          <span>{t("targetLabel")} {fmt(fund.targetAmount)}</span>
                          <span>{pct}%</span>
                        </div>
                        <Progress value={pct || 0} className="h-2 mt-1" />
                      </>
                    )}
                  </div>

                  {/* Rules count */}
                  {fund.rules && fund.rules.length > 0 && (
                    <p className="text-xs text-muted-foreground">{t("rulesCount", { count: fund.rules.length })}</p>
                  )}

                  {/* Actions */}
                  <div className="flex gap-1 pt-1">
                    <Button size="sm" variant="outline" className="h-7 text-xs flex-1" onClick={() => { setSelectedFund(fund.id); setShowTx(true) }}>
                      <ArrowDownToLine className="w-3 h-3 mr-1" /> {t("deposit")}
                    </Button>
                    <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => { setSelectedFund(fund.id); setShowRules(true) }}>
                      <Settings2 className="w-3 h-3 mr-1" /> {t("rulesButton")}
                    </Button>
                    {canDelete && (
                      <Button size="sm" variant="ghost" className="h-7 text-xs text-red-500" onClick={() => { if (confirm(t("confirmDelete", { name: fund.name }))) deleteFund.mutate(fund.id, { onError: () => { toast.error(t("deleteFailed")) } }) }}>
                        <Trash2 className="w-3 h-3" />
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      ) : (
        <div className="py-20 text-center text-muted-foreground">
          <PiggyBank className="w-12 h-12 mx-auto mb-3 opacity-30" />
          <p className="text-sm">{t("empty")}</p>
        </div>
      )}

      {/* Create Fund Dialog */}
      <CreateFundDialog open={showCreate} onClose={() => setShowCreate(false)} onCreate={createFund} />

      {/* Transaction Dialog */}
      {selectedFund && showTx && (
        <TransactionDialog fundId={selectedFund} onClose={() => { setShowTx(false); setSelectedFund(null) }} />
      )}

      {/* Rules Dialog */}
      {selectedFund && showRules && (funds || []).some((fund) => fund.id === selectedFund) && (
        <RulesDialog fund={(funds || []).find((fund) => fund.id === selectedFund)!} onClose={() => { setShowRules(false); setSelectedFund(null) }} />
      )}
    </div>
  )
}

function CreateFundDialog({ open, onClose, onCreate }: { open: boolean; onClose: () => void; onCreate: any }) {
  const t = useTranslations("finance.funds")
  const [form, setForm] = useState({ name: "", description: "", targetAmount: "", color: "#3b82f6" })
  // The company's currency until someone picks another: the fund's rules count payments in this one only.
  const { currency, setCurrency } = useCurrencyField(null)
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID())

  const updateForm = (next: typeof form) => {
    if (!onCreate.isPending) setIdempotencyKey(crypto.randomUUID())
    setForm(next)
  }

  const handleSubmit = () => {
    if (!form.name) return
    onCreate.mutate(
      { ...form, targetAmount: form.targetAmount || undefined, currency: currency || undefined, idempotencyKey },
      {
        onSuccess: () => {
          onClose()
          setForm({ name: "", description: "", targetAmount: "", color: "#3b82f6" })
          setIdempotencyKey(crypto.randomUUID())
        },
        // The window stays, with what was typed.
        onError: () => { toast.error(t("createFailed")) },
      },
    )
  }

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogHeader><DialogTitle>{t("createTitle")}</DialogTitle></DialogHeader>
      <DialogContent>
        <div className="grid gap-3">
          <div><Label>{t("fundName")} *</Label><Input value={form.name} onChange={(e) => updateForm({ ...form, name: e.target.value })} placeholder={t("fundNamePlaceholder")} /></div>
          <div><Label>{t("description")}</Label><Input value={form.description} onChange={(e) => updateForm({ ...form, description: e.target.value })} /></div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="fund-target">{t("targetAmount")}</Label>
              <div className="flex gap-2">
                <Input id="fund-target" className="min-w-0 flex-1" type="number" step="0.0001" value={form.targetAmount} onChange={(e) => updateForm({ ...form, targetAmount: e.target.value })} placeholder="50000" />
                <Select
                  id="fund-currency"
                  aria-label={t("currency")}
                  className="w-28"
                  value={currency}
                  onChange={(e) => { if (!onCreate.isPending) setIdempotencyKey(crypto.randomUUID()); setCurrency(e.target.value) }}
                >
                  {Object.entries(CURRENCY_SYMBOLS).map(([code, sign]) => <option key={code} value={code}>{code} {sign}</option>)}
                </Select>
              </div>
            </div>
            <div><Label>{t("color")}</Label><Input type="color" value={form.color} onChange={(e) => updateForm({ ...form, color: e.target.value })} /></div>
          </div>
          <p className="text-xs text-muted-foreground">{t("currencyHint")}</p>
        </div>
      </DialogContent>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{t("cancel")}</Button>
        <Button onClick={handleSubmit} disabled={onCreate.isPending}>{onCreate.isPending ? t("creating") : t("create")}</Button>
      </DialogFooter>
    </Dialog>
  )
}

function TransactionDialog({ fundId, onClose }: { fundId: string; onClose: () => void }) {
  const t = useTranslations("finance.funds")
  const locale = useLocale()
  const { data: transactions, isLoading } = useFundTransactions(fundId)
  const createTx = useCreateFundTransaction()
  const [type, setType] = useState("deposit")
  const [amount, setAmount] = useState("")
  const [desc, setDesc] = useState("")
  const [txError, setTxError] = useState("")
  // Keep the key after a transport/server error so a manual retry cannot
  // double-apply a command whose first response was lost.
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID())
  const { canWrite } = useFinanceAccess()

  const commandEdited = () => {
    if (!createTx.isPending) setIdempotencyKey(crypto.randomUUID())
  }

  const handleAdd = () => {
    if (!amount) return
    setTxError("")
    createTx.mutate(
      { fundId, type, amount, description: desc || undefined, idempotencyKey },
      {
        onSuccess: () => {
          setAmount("")
          setDesc("")
          setIdempotencyKey(crypto.randomUUID())
        },
        onError: (error) => {
          const left = error instanceof FinanceApiError && error.code === "INSUFFICIENT_BALANCE" ? error.details as { left: number; currency: string } | undefined : undefined
          setTxError(left ? t("txOver", { left: money(left.left, left.currency) }) : t("txFailed"))
        },
      }
    )
  }

  return (
    <Dialog open onOpenChange={onClose} widthClassName="max-w-md">
      <DialogHeader><DialogTitle>{t("txTitle")}</DialogTitle></DialogHeader>
      <DialogContent>
        {/* Add transaction form */}
        {canWrite && (
          <div className="grid gap-2 p-3 bg-muted/50 rounded-lg">
            <div className="flex gap-2">
              <select value={type} onChange={(e) => { commandEdited(); setType(e.target.value) }} className="h-9 rounded-md border border-input bg-background px-2 text-sm">
                <option value="deposit">{t("txDeposit")}</option>
                <option value="withdrawal">{t("txWithdrawal")}</option>
              </select>
              <Input type="number" step="0.0001" value={amount} onChange={(e) => { commandEdited(); setAmount(e.target.value) }} placeholder={t("txAmount")} className="flex-1" />
              <Button size="sm" onClick={handleAdd} disabled={createTx.isPending}>
                {type === "deposit" ? <ArrowDownToLine className="w-4 h-4" /> : <ArrowUpFromLine className="w-4 h-4" />}
              </Button>
            </div>
            <Input value={desc} onChange={(e) => { commandEdited(); setDesc(e.target.value) }} placeholder={t("txDescription")} />
          </div>
        )}

        {txError && (
          <div className="p-3 rounded-lg border border-red-200 bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-400">
            {txError}
          </div>
        )}
        {/* Transaction history */}
        <div className="max-h-[300px] overflow-y-auto space-y-1">
          {isLoading && <p className="text-sm text-muted-foreground text-center py-4">{t("loading")}</p>}
          {transactions && transactions.length > 0 ? transactions.map((tx) => (
            <div key={tx.id} data-testid="fund-movement" className="flex items-center justify-between py-2 px-1 border-b last:border-0">
              <div className="flex items-center gap-2">
                {INTO_FUND.has(tx.type) ? (
                  <ArrowDownToLine className="w-3.5 h-3.5 text-green-600" />
                ) : (
                  <ArrowUpFromLine className="w-3.5 h-3.5 text-red-600" />
                )}
                <div>
                  <p className="text-xs font-medium">{MOVEMENT_KINDS.has(tx.type) ? t(`txKinds.${tx.type}`) : tx.type}</p>
                  {tx.description && <p className="text-[10px] text-muted-foreground">{tx.description}</p>}
                </div>
              </div>
              <div className="text-right">
                <p className={`text-sm font-bold tabular-nums ${INTO_FUND.has(tx.type) ? "text-green-600" : "text-red-600"}`}>
                  {INTO_FUND.has(tx.type) ? "+" : "−"}{fmt(tx.amount)}
                </p>
                <p className="text-[10px] text-muted-foreground">{formatDate(tx.createdAt, locale)}</p>
              </div>
            </div>
          )) : (
            !isLoading && <p className="text-sm text-muted-foreground text-center py-4">{t("txEmpty")}</p>
          )}
        </div>
      </DialogContent>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{t("cancel")}</Button>
      </DialogFooter>
    </Dialog>
  )
}

/**
 * What a fund takes by itself (src/lib/finance/fund-rules.ts): a share of every customer payment, or a sum every month.
 * Each rule says what it has put in so far — a rule that never ran says so, not «active».
 */
function RulesDialog({ fund, onClose }: { fund: Fund; onClose: () => void }) {
  const t = useTranslations("finance.funds")
  const locale = useLocale()
  const { data: rules, isLoading } = useFundRules(fund.id)
  const createRule = useCreateFundRule()
  const updateRule = useUpdateFundRule()
  const deleteRule = useDeleteFundRule()
  const { canWrite, canDelete } = useFinanceAccess()
  const [name, setName] = useState("")
  const [kind, setKind] = useState<"revenue_percentage" | "fixed_monthly">("revenue_percentage")
  const [value, setValue] = useState("")
  const [problem, setProblem] = useState<{ field: "name" | "value" | "rule"; text: string; ruleId?: string } | null>(null)
  const sign = getCurrencySymbol(fund.currency)
  const day = (iso: string) => formatDate(iso, locale, { timeZone: "UTC" })
  const percentText = (share: number) => `${Number((share * 100).toFixed(2))}%`
  const amountText = (amount: number) => `${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${sign}`
  const refusal = (error: unknown) => {
    const code = error instanceof FinanceApiError ? error.code : undefined
    return code && t.has(`ruleProblem.${code}`) ? t(`ruleProblem.${code}`) : t("ruleProblem.other")
  }
  // The first 1st a new monthly rule pays in: next month's.
  const today = new Date()
  const firstDay = new Date(Date.UTC(today.getFullYear(), today.getMonth() + 1, 1)).toISOString().slice(0, 10)

  const add = () => {
    if (!name.trim()) { setProblem({ field: "name", text: t("ruleProblem.NAME_REQUIRED") }); return }
    const number = Number(value.replace(/\s/g, "").replace(",", "."))
    if (!value.trim() || !Number.isFinite(number) || number <= 0 || (kind === "revenue_percentage" && number > 100)) {
      setProblem({ field: "value", text: t(kind === "revenue_percentage" ? "ruleProblem.PERCENT_INVALID" : "ruleProblem.AMOUNT_INVALID") })
      return
    }
    setProblem(null)
    createRule.mutate(
      {
        fundId: fund.id,
        name: name.trim(),
        triggerType: kind,
        ...(kind === "revenue_percentage" ? { percentage: number / 100 } : { fixedAmount: number }),
      },
      {
        onSuccess: () => { setName(""); setValue("") },
        onError: (error) => setProblem({ field: "value", text: refusal(error) }),
      },
    )
  }

  return (
    // Two columns on a wide screen — what the rules did, and a new rule beside them — so the window fits without a
    // scroll of its own; on a phone it takes the screen.
    <Dialog open onOpenChange={onClose} widthClassName={canWrite ? "max-w-[56rem]" : "max-w-[34rem]"} maxHeightClassName="max-h-[92vh]" mobileFullscreen>
      <DialogHeader><DialogTitle>{t("rulesHeading", { name: fund.name })}</DialogTitle></DialogHeader>
      <DialogContent>
        <p className="mb-4 text-sm text-muted-foreground">{t("rulesIntro")}</p>

        <div className={canWrite ? "grid items-start gap-4 md:grid-cols-2" : ""}>
        <div className="space-y-2" data-testid="fund-rules">
          {isLoading && <p className="py-4 text-center text-sm text-muted-foreground">{t("loading")}</p>}
          {rules && rules.length === 0 && <p className="rounded-lg border border-dashed border-border py-4 text-center text-sm text-muted-foreground">{t("rulesNone")}</p>}
          {rules?.map((rule) => (
            <div key={rule.id} className="rounded-lg border border-border p-3" data-testid="fund-rule">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium">{rule.name}</p>
                  <p className="text-sm text-muted-foreground">
                    {rule.triggerType === "revenue_percentage" && rule.percentage != null && t("rulePercentText", { percent: percentText(rule.percentage), currency: fund.currency })}
                    {rule.triggerType === "fixed_monthly" && rule.fixedAmount != null && t("ruleMonthlyText", { amount: amountText(rule.fixedAmount) })}
                  </p>
                </div>
                {!rule.isActive && <Badge variant="secondary" className="shrink-0 text-[10px]">{t("ruleOff")}</Badge>}
              </div>
              {rule.legacy || !rule.runs ? (
                <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">{t("ruleLegacy")}</p>
              ) : rule.deposits ? (
                <p className="mt-2 text-xs text-emerald-700 dark:text-emerald-400">
                  {t("ruleDeposits", { count: rule.deposits.count, amount: amountText(rule.deposits.total), day: day(rule.deposits.lastAt) })}
                </p>
              ) : rule.isActive ? (
                <p className="mt-2 text-xs text-muted-foreground">
                  {rule.triggerType === "fixed_monthly" && rule.startsOn ? t("ruleFirstOn", { day: day(rule.startsOn) }) : t("ruleWaitsPayment")}
                </p>
              ) : null}
              {(canWrite || canDelete) && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {canWrite && rule.runs && (
                    <Button size="sm" variant="outline" className="h-7 text-xs" disabled={updateRule.isPending} onClick={() => {
                      setProblem(null)
                      updateRule.mutate({ id: rule.id, fundId: fund.id, isActive: !rule.isActive }, {
                        onError: (error) => setProblem({ field: "rule", ruleId: rule.id, text: refusal(error) }),
                      })
                    }}>
                      {rule.isActive ? t("ruleTurnOff") : t("ruleTurnOn")}
                    </Button>
                  )}
                  {canDelete && (
                    <Button size="sm" variant="ghost" className="h-7 text-xs text-red-600" disabled={deleteRule.isPending} onClick={() => {
                      if (confirm(t("ruleDeleteAsk", { name: rule.name }))) deleteRule.mutate({ id: rule.id, fundId: fund.id })
                    }}>
                      <Trash2 className="mr-1 h-3 w-3" /> {t("ruleDelete")}
                    </Button>
                  )}
                </div>
              )}
              {problem?.field === "rule" && problem.ruleId === rule.id && <FieldProblem text={problem.text} testId="fund-rule-problem" />}
            </div>
          ))}
        </div>

        {canWrite && (
          <div className="space-y-3 rounded-lg bg-muted/40 p-3" data-testid="fund-rule-new">
            <p className="text-sm font-medium">{t("ruleNew")}</p>
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t("ruleKind")}>
              {(["revenue_percentage", "fixed_monthly"] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={kind === option}
                  onClick={() => { setKind(option); setValue(""); setProblem(null) }}
                  className={`rounded-md border px-3 py-2 text-left text-sm ${kind === option ? "border-primary bg-primary/5 font-medium" : "border-border bg-background text-muted-foreground"}`}
                >
                  {t(option === "revenue_percentage" ? "kindPercent" : "kindMonthly")}
                </button>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_9rem]">
              <div>
                <Label htmlFor="fund-rule-name">{t("ruleName")}</Label>
                <Input id="fund-rule-name" value={name} onChange={(e) => { setName(e.target.value); setProblem(null) }} placeholder={t("ruleNamePlaceholder")} aria-invalid={problem?.field === "name"} />
                {problem?.field === "name" && <FieldProblem text={problem.text} testId="fund-rule-name-problem" />}
              </div>
              <div>
                <Label htmlFor="fund-rule-value">{t(kind === "revenue_percentage" ? "rulePercentLabel" : "ruleAmountLabel")}</Label>
                <div className="relative">
                  <Input id="fund-rule-value" inputMode="decimal" value={value} onChange={(e) => { setValue(e.target.value); setProblem(null) }} className="pr-10" aria-invalid={problem?.field === "value"} />
                  <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground">{kind === "revenue_percentage" ? "%" : sign}</span>
                </div>
              </div>
            </div>
            {problem?.field === "value" && <FieldProblem text={problem.text} testId="fund-rule-value-problem" />}
            <p className="text-xs text-muted-foreground">
              {kind === "revenue_percentage"
                ? t("percentExplain", { currency: fund.currency })
                : t("monthlyExplain", { day: day(firstDay) })}
            </p>
            <div className="flex justify-end">
              <Button size="sm" onClick={add} disabled={createRule.isPending}><Plus className="mr-1 h-3.5 w-3.5" /> {t("ruleAddButton")}</Button>
            </div>
          </div>
        )}
        </div>
      </DialogContent>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{t("close")}</Button>
      </DialogFooter>
    </Dialog>
  )
}
