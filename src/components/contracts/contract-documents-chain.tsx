"use client"

/**
 * «Sənəd zənciri» in the contract card (owner 2026-11-25, mock «Протокол цены
 * и акт»): contract → price protocol → invoices → acceptance acts, each link
 * with its state, and the missing one lit with the button that makes it.
 * Below, the protocols and the invoices with their acts, and the supplementary
 * agreements (src/lib/clm/contract-amendment.ts) with «Новое соглашение».
 */
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { Check, Download, FileDown, FilePlus2, Layers, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Hint } from "@/components/hint"
import { moneyText } from "@/lib/clm/contract-documents"
import { changeKindsOf } from "@/lib/clm/contract-amendment"
import type { ContractMoney, InvoiceNowRefusal } from "@/lib/clm/contract-money"
import { ContractMoneySummary } from "@/components/contracts/contract-money-summary"
import type { ContractPartsView } from "@/lib/clm/contract-parts"
import { PACK_STATUSES } from "@/lib/clm/document-pack"

interface DocRow {
  id: string
  kind: "price_protocol" | "acceptance_act" | "amendment"
  number: number
  status: "draft" | "in_signing" | "signed" | "cancelled"
  documentDate: string
  validFrom: string | null
  validTo: string | null
  invoiceId: string | null
  currency: string
  totalAmount: number
  invoice: { id: string; invoiceNumber: string } | null
  /** An amendment: what it changes. */
  /** As stored: «lines», «term,text»… — an amendment may change several things. */
  changeKind?: string | null
  /** A protocol a signed amendment made: that amendment. */
  amendment?: { id: string; number: number } | null
}
interface InvoiceRow {
  id: string
  invoiceNumber: string
  status: string
  totalAmount: number
  paidAmount?: number
  balanceDue?: number
  dueDate?: string | null
  currency: string
  act: { id: string; status: DocRow["status"] } | null
}
interface ChainData {
  contract: { status: string; signedAt: string | null }
  documents: DocRow[]
  activeProtocol: { id: string; number: number; signed: boolean } | null
  invoices: InvoiceRow[] | null
  /** «Деньги по договору»; null for those who do not see invoices. */
  money?: ContractMoney | null
  /** The draft invoice waiting to be sent, and why «Выставить счёт» would make none; null for those who do not see invoices. */
  nextInvoice?: NextInvoice | null
  /** A contract in two parts (src/lib/clm/contract-parts.ts); null for those who do not see invoices. */
  parts?: ContractPartsView | null
}

/** What the card's next step offers about invoices (src/lib/clm/contract-money.ts `invoiceNowRefusal`). */
export interface NextInvoice {
  draft: { id: string; invoiceNumber: string } | null
  refusal: InvoiceNowRefusal | null
}

/** What the chain holds of «Создать документы»: a protocol that is not cancelled, an invoice that counts. */
export interface ChainSummary {
  protocol: boolean
  invoice: boolean
  /**
   * A contract in two parts whose advance — the share due at signing — has no invoice yet (src/lib/clm/contract-parts-server.ts):
   * «Создать документы» is still the next thing, and makes that invoice.
   */
  advance: boolean
  /** A price protocol waits for signature and none is signed — a renewal's copied prices, say: nothing is invoiced monthly until it is. */
  protocolToSign: boolean
  /** null — this person does not see invoices. */
  nextInvoice: NextInvoice | null
}

const day = (iso: string | null) => (iso ? new Date(iso).toISOString().slice(0, 10).split("-").reverse().join(".") : "…")

export function ContractDocumentsChain({
  contractId,
  canWrite,
  canInvoice,
  onMoney,
  onLoadFailed,
  onSummary,
  onMakePack,
  fresh = [],
  reloadKey = 0,
}: {
  contractId: string
  canWrite: boolean
  canInvoice: boolean
  /** The contract's money as this block loaded it — the simple card's «debt» figure reads it instead of asking again. */
  onMoney?: (money: ContractMoney | null) => void
  /** The chain could not be read: the card's money tile says so instead of «no debt». */
  onLoadFailed?: () => void
  /** What the chain holds — the card's «Что сделать сейчас» offers «Создать документы» while it holds nothing. */
  onSummary?: (summary: ChainSummary) => void
  /** Opens the card's «Создать документы»; the chain offers it while it holds nothing (src/lib/clm/document-pack.ts). */
  onMakePack?: () => void
  /** Documents and invoices «Создать документы» has just made: lit until the card is opened again. */
  fresh?: string[]
  /**
   * The card made a document outside this block (the next step's «Выставить счёт»): a new value reads the chain
   * again, so the money, the invoices and the next step built on them show it.
   */
  reloadKey?: number
}) {
  const t = useTranslations("contractDocuments")
  const locale = useLocale()
  const tInvoices = useTranslations("invoices")
  const router = useRouter()
  const [data, setData] = useState<ChainData | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    fetch(`/api/v1/contracts/${encodeURIComponent(contractId)}/documents`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        const loaded = json?.success ? (json.data as ChainData) : null
        setData(loaded)
        setFailed(!loaded)
        // a failed read is not «no money»: the tile is told apart (audit 2026-12-05)
        if (loaded) onMoney?.(loaded.money ?? null)
        else onLoadFailed?.()
        if (loaded) {
          onSummary?.({
            protocol: loaded.documents.some((d) => d.kind === "price_protocol" && d.status !== "cancelled"),
            invoice: (loaded.invoices ?? []).some((inv) => inv.status !== "cancelled" && inv.status !== "refunded"),
            protocolToSign:
              loaded.documents.some((d) => d.kind === "price_protocol" && (d.status === "draft" || d.status === "in_signing")) &&
              !loaded.documents.some((d) => d.kind === "price_protocol" && d.status === "signed"),
            nextInvoice: loaded.nextInvoice ?? null,
            advance: Boolean(loaded.parts?.advance && !loaded.parts.advance.invoiced),
          })
        }
      })
      .catch(() => {
        setData(null)
        setFailed(true)
        onLoadFailed?.()
      })
    // `onMoney` and `onSummary` are the page's state setters: stable, and a new identity must not load the chain again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contractId])
  useEffect(load, [load, reloadKey])

  const create = async (key: string, body: Record<string, unknown>) => {
    setBusy(key)
    setError(null)
    try {
      const res = await fetch(`/api/v1/contracts/${encodeURIComponent(contractId)}/documents`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        setError(
          json?.code === "CONTRACT_NOT_IN_FORCE" ? t("errNotInForce")
          : json?.code === "AMENDMENT_OPEN" ? t("errAmendmentOpen")
          : t("errCreate"),
        )
        return
      }
      router.push(`/contracts/${contractId}/documents/${json.data.id}`)
    } catch {
      setError(t("errCreate"))
    } finally {
      setBusy(null)
    }
  }

  const createInvoice = async () => {
    setBusy("invoice")
    setError(null)
    try {
      const res = await fetch(`/api/v1/contracts/${encodeURIComponent(contractId)}/create-invoice`, { method: "POST" })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        setError(
          json?.code === "FULLY_INVOICED" ? t("errFullyInvoiced")
          : json?.code === "CONTRACT_NOT_IN_FORCE" ? t("errInvoiceNotInForce")
          : json?.code === "USE_PAYMENT_SCHEDULE" ? t("errUsePaymentSchedule")
          : json?.code === "MONTH_ALREADY_INVOICED" ? t("errMonthAlreadyInvoiced")
          : t("errInvoice"),
        )
        return
      }
      router.push(`/invoices/${json.data.id}`)
    } catch {
      setError(t("errInvoice"))
    } finally {
      setBusy(null)
    }
  }

  if (failed && !data) {
    return (
      <section className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card p-4 text-sm" data-testid="contract-documents-chain-failed">
        <p role="alert" className="text-destructive">{t("chainLoadFailed")}</p>
        <Button size="sm" variant="outline" onClick={load} data-testid="contract-documents-chain-retry">{t("retry")}</Button>
      </section>
    )
  }
  if (!data) return null

  const statusLabel = (status: DocRow["status"]) => t(`status_${status}`)
  const statusClass = (status: DocRow["status"]) =>
    status === "signed"
      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200"
      : status === "cancelled"
        ? "bg-muted text-muted-foreground line-through"
        : status === "in_signing"
          ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
          : "bg-muted text-foreground"

  // What an invoice is to the customer now: its status, or «Просрочен» once its due date has passed unpaid.
  const invoiceState = (inv: InvoiceRow): string => {
    const owed = (inv.balanceDue ?? 0) > 0
    const past = inv.dueDate ? new Date(inv.dueDate).getTime() < new Date(new Date().toISOString().slice(0, 10)).getTime() : false
    if (owed && past && ["sent", "viewed", "partially_paid"].includes(inv.status)) return "overdue"
    return inv.status
  }
  const invoiceClass = (state: string) =>
    state === "paid"
      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200"
      : state === "overdue"
        ? "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200"
        : state === "partially_paid"
          ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
          : state === "cancelled" || state === "refunded"
            ? "bg-muted text-muted-foreground line-through"
            : "bg-muted text-foreground"

  const protocols = data.documents.filter((d) => d.kind === "price_protocol")
  const amendments = data.documents.filter((d) => d.kind === "amendment")
  // An amendment changes a contract in force.
  const canAmend = canWrite && (data.contract.status === "active" || data.contract.status === "renewing")
  const latestProtocol = protocols.find((p) => p.status !== "cancelled") ?? null
  const invoices = data.invoices
  const actsDone = invoices ? invoices.filter((i) => i.act && i.act.status !== "cancelled").length : 0
  const contractSigned = Boolean(data.contract.signedAt)
  const needs = !latestProtocol ? 2 : invoices && invoices.length === 0 ? 3 : invoices && actsDone < invoices.length ? 4 : 0
  // «Создать документы»: offered while the chain holds nothing, for a contract that is being written, agreed or in force
  const packOffered =
    Boolean(onMakePack) && canWrite && !latestProtocol && !(invoices ?? []).some((inv) => inv.status !== "cancelled" && inv.status !== "refunded") &&
    (PACK_STATUSES as readonly string[]).includes(data.contract.status)
  const isFresh = (id: string) => fresh.includes(id)
  // Everything in one PDF (owner 2026-12-20): the contract, its documents and — for whoever sees them — its invoices,
  // in the screen's language and the browser's zone for the sheets' times.
  const packPdfUrl = () => {
    const lang = locale === "ru" || locale === "en" ? locale : "az"
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone ?? ""
    return `/api/v1/contracts/${encodeURIComponent(contractId)}/documents/pack/pdf?download=1&lang=${lang}&tz=${encodeURIComponent(tz)}`
  }
  const freshChip = <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">{t("fresh")}</span>
  // A link of the chain: a card of its own from `sm` up; on a phone one row — number, name and
  // state, the button on the right — so the four links and the money fit one screen (mock «Договоры на телефоне»).
  // (On a phone the button goes under the name, in the same column: beside it a 300 px row left
  // «Hesab-fakturalar» 60 px and broke it mid-word — CI screenshot 31, 2026-12-01.)
  const linkClass = (n: number, done: boolean) =>
    `grid min-w-0 grid-cols-[1.75rem_minmax(0,1fr)] items-center gap-x-2.5 gap-y-1.5 rounded-xl border px-3 py-2.5 [&>:nth-child(3)]:col-start-2 [&>:nth-child(3)]:justify-self-start sm:flex sm:flex-col sm:items-stretch sm:p-3.5 ${needs === n ? "border-primary bg-primary/5" : done ? "border-emerald-300 bg-emerald-50/40 dark:border-emerald-800 dark:bg-emerald-950/20" : ""}`
  // The link's number is a step mark (owner 2026-12-09, mock «Вкладки карточки договора»): a green tick once the
  // link is done, a ringed number where the chain waits, a plain one ahead.
  const stepMark = (n: number, done: boolean) => (
    <span
      className={`grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 text-xs font-bold ${done ? "border-emerald-500 bg-emerald-500 text-white" : needs === n ? "border-primary text-primary ring-4 ring-primary/15" : "border-border text-muted-foreground"}`}
      data-testid={`chain-step-${n}`}
      data-done={done}
    >
      {done ? <Check className="h-3.5 w-3.5" aria-hidden /> : n}
    </span>
  )

  return (
    <section className="space-y-4 rounded-xl border bg-card p-4" data-testid="contract-documents-chain">
      {/* The money first: it is what the documents are for. */}
      {data.money && <ContractMoneySummary money={data.money} parts={data.parts ?? null} />}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{t("title")}</h2>
        <div className="flex flex-wrap items-center gap-2">
          {packOffered ? (
            <Hint text={t("makePackHint")} wrap>
              <Button size="sm" onClick={onMakePack} data-testid="chain-make-pack">
                <Layers className="mr-1 h-3.5 w-3.5" />
                {t("makePack")}
              </Button>
            </Hint>
          ) : (
            <span className="text-xs text-muted-foreground">{t("subtitle")}</span>
          )}
          <Hint text={t(invoices ? "packPdfHint" : "packPdfHintNoInvoices")} wrap>
            <Button size="sm" variant="outline" onClick={() => window.open(packPdfUrl(), "_blank")} data-testid="chain-pack-pdf">
              <Download className="mr-1 h-3.5 w-3.5" />
              {t("packPdf")}
            </Button>
          </Hint>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        <div className={linkClass(1, contractSigned)} data-testid="chain-contract">
          {stepMark(1, contractSigned)}
          <div className="flex min-w-0 flex-col gap-1.5">
            <b className="text-sm">{t("linkContract")}</b>
            <span className={`w-fit rounded-full px-2 py-0.5 text-[11px] ${contractSigned ? statusClass("signed") : statusClass("draft")}`}>
              {contractSigned ? t("status_signed") : t("contractNotSigned")}
            </span>
          </div>
        </div>

        <div className={linkClass(2, latestProtocol?.status === "signed")} data-testid="chain-protocol">
          {stepMark(2, latestProtocol?.status === "signed")}
          <div className="flex min-w-0 flex-col gap-1.5">
            <b className="text-sm">{t("linkProtocol")}</b>
            {latestProtocol ? (
              <Link href={`/contracts/${contractId}/documents/${latestProtocol.id}`} className="w-fit">
                <span className={`rounded-full px-2 py-0.5 text-[11px] ${statusClass(latestProtocol.status)}`}>
                  {t("annex", { n: latestProtocol.number })} · {statusLabel(latestProtocol.status)}
                </span>
              </Link>
            ) : (
              <span className="w-fit rounded-full bg-amber-100 px-2 py-0.5 text-[11px] text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">{t("none")}</span>
            )}
          </div>
          {canWrite && (
            <Hint text={latestProtocol ? t("newProtocolHint") : t("makeProtocolHint")} wrap>
              <Button size="sm" variant={latestProtocol ? "outline" : "default"} disabled={busy !== null} onClick={() => create("protocol", { kind: "price_protocol" })} data-testid="chain-make-protocol">
                {busy === "protocol" ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <FilePlus2 className="mr-1 h-3.5 w-3.5" />}
                {latestProtocol ? t("newProtocol") : t("makeProtocol")}
              </Button>
            </Hint>
          )}
        </div>

        <div className={linkClass(3, Boolean(invoices && invoices.length > 0))} data-testid="chain-invoices">
          {stepMark(3, Boolean(invoices && invoices.length > 0))}
          <div className="flex min-w-0 flex-col gap-1.5">
            <b className="text-sm">{t("linkInvoices")}</b>
            <span className="text-xs text-muted-foreground">{invoices ? t("invoiceCount", { count: invoices.length }) : t("invoicesHidden")}</span>
          </div>
          {canWrite && canInvoice && (
            <Hint text={data.activeProtocol ? t("makeInvoiceFromProtocolHint", { n: data.activeProtocol.number }) : t("makeInvoiceHint")} wrap>
              <Button size="sm" variant="outline" disabled={busy !== null} onClick={createInvoice} data-testid="chain-make-invoice">
                {busy === "invoice" ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <FilePlus2 className="mr-1 h-3.5 w-3.5" />}
                {t("makeInvoice")}
              </Button>
            </Hint>
          )}
        </div>

        <div className={linkClass(4, Boolean(invoices && invoices.length > 0 && actsDone === invoices.length))} data-testid="chain-acts">
          {stepMark(4, Boolean(invoices && invoices.length > 0 && actsDone === invoices.length))}
          <div className="flex min-w-0 flex-col gap-1.5">
            <b className="text-sm">{t("linkActs")}</b>
            <span className="text-xs text-muted-foreground">{invoices ? t("actCount", { done: actsDone, total: invoices.length }) : t("invoicesHidden")}</span>
          </div>
        </div>
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}

      {(protocols.length > 0 || (invoices && invoices.length > 0)) && (
        <div className="grid gap-3 lg:grid-cols-2">
          {protocols.length > 0 && (
            <div className="space-y-1.5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("protocols")}</h3>
              <ul className="divide-y rounded-md border text-sm">
                {protocols.map((p) => (
                  <li key={p.id} className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 ${isFresh(p.id) ? "bg-primary/5" : ""}`} data-testid={`chain-protocol-row-${p.id}`}>
                    <Link href={`/contracts/${contractId}/documents/${p.id}`} className="font-medium hover:underline">
                      {t("annex", { n: p.number })}
                    </Link>
                    <span className="text-xs text-muted-foreground">
                      {`${day(p.validFrom)} — ${day(p.validTo)}`}
                      {p.amendment ? ` · ${t("fromAmendment", { n: p.amendment.number })}` : ""}
                    </span>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] ${statusClass(p.status)}`}>{statusLabel(p.status)}</span>
                    {isFresh(p.id) && freshChip}
                    {data.activeProtocol?.id === p.id && (
                      <Hint text={data.activeProtocol.signed ? t("activeHint") : t("activeDraftHint")}>
                        <span tabIndex={0} className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary">
                          {data.activeProtocol.signed ? t("active") : t("activeDraft")}
                        </span>
                      </Hint>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {invoices && invoices.length > 0 && (
            <div className="space-y-1.5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("invoicesAndActs")}</h3>
              <ul className="divide-y rounded-md border text-sm">
                {invoices.map((inv) => (
                  <li key={inv.id} className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 ${isFresh(inv.id) ? "bg-primary/5" : ""}`} data-testid={`chain-invoice-row-${inv.id}`}>
                    <Link href={`/invoices/${inv.id}`} className="font-medium hover:underline">
                      {inv.invoiceNumber}
                    </Link>
                    {isFresh(inv.id) && freshChip}
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {[
                        `${moneyText(inv.totalAmount)} ${inv.currency}`,
                        inv.status === "partially_paid" && inv.paidAmount ? t("invoicePaidPart", { amount: `${moneyText(inv.paidAmount)} ${inv.currency}` }) : null,
                        inv.dueDate && invoiceState(inv) !== "paid" && inv.status !== "draft" ? t("invoiceDue", { date: day(inv.dueDate) }) : null,
                      ].filter(Boolean).join(" · ")}
                    </span>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] ${invoiceClass(invoiceState(inv))}`} data-testid={`chain-invoice-status-${inv.id}`}>
                      {tInvoices(`status.${invoiceState(inv)}` as never)}
                      {invoiceState(inv) !== "paid" && invoiceState(inv) !== "draft" && (inv.balanceDue ?? 0) > 0 && (inv.paidAmount ?? 0) > 0
                        ? ` · ${t("invoiceDebt", { amount: `${moneyText(inv.balanceDue ?? 0)} ${inv.currency}` })}`
                        : ""}
                    </span>
                    {inv.act ? (
                      <Link href={`/contracts/${contractId}/documents/${inv.act.id}`}>
                        <span className={`rounded-full px-2 py-0.5 text-[11px] ${statusClass(inv.act.status)}`}>
                          {t("act")} · {statusLabel(inv.act.status)}
                        </span>
                      </Link>
                    ) : (
                      canWrite && (
                        <Hint text={t("makeActHint")} wrap>
                          <Button size="sm" variant="outline" className="h-7" disabled={busy !== null} onClick={() => create(`act-${inv.id}`, { kind: "acceptance_act", invoiceId: inv.id })} data-testid={`chain-make-act-${inv.id}`}>
                            {busy === `act-${inv.id}` ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <FileDown className="mr-1 h-3 w-3" />}
                            {t("makeAct")}
                          </Button>
                        </Hint>
                      )
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {(amendments.length > 0 || canAmend) && (
        <div className="space-y-1.5" data-testid="chain-amendments">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("amendments")}</h3>
            {canAmend && (
              <Hint text={t("newAmendmentHint")} wrap>
                <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => create("amendment", { kind: "amendment" })} data-testid="chain-make-amendment">
                  {busy === "amendment" ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <FilePlus2 className="mr-1 h-3.5 w-3.5" />}
                  {t("newAmendment")}
                </Button>
              </Hint>
            )}
          </div>
          {amendments.length > 0 ? (
            <ul className="divide-y rounded-md border text-sm">
              {amendments.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <Link href={`/contracts/${contractId}/documents/${a.id}`} className="font-medium hover:underline">
                    {t("amendmentN", { n: a.number })}
                  </Link>
                  <span className="text-xs text-muted-foreground">{changeKindsOf(a.changeKind).map((k) => t(`amendmentKind_${k}`)).join(" · ")}</span>
                  <span className={`rounded-full px-2 py-0.5 text-[11px] ${statusClass(a.status)}`}>{statusLabel(a.status)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">{t("amendmentsNone")}</p>
          )}
        </div>
      )}
    </section>
  )
}
