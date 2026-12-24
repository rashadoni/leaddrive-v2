"use client"

/**
 * The fields of a document's head, each with its own place in the program's order (rules B-402, E-01, B-412, B-421,
 * B-431, B-444, B-454, B-461). The accountant's sheet draws them all; the steps — only what they do not ask themselves.
 */
import { useTranslations } from "next-intl"
import { PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { CostFields } from "@/components/erp/document-accounts"
import { CounterpartyPicker } from "@/components/erp/document-pickers"
import type { DocumentWork, HeadField } from "@/components/erp/document-state"
import { InvoiceField } from "@/components/erp/sale-invoice-field"
import { StocktakingField } from "@/components/erp/stocktaking-field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PROGRAM_SETTLEMENT_ACCOUNTS } from "@/lib/erp/account-rules"
import { DOCUMENT_LIMITS, documentDateText, incomingNumberOf } from "@/lib/erp/documents"
import { cn } from "@/lib/utils"

/** The three every document has beside its own. */
export type AnyHeadField = HeadField | "number" | "date" | "organization"
const EVERYWHERE: readonly AnyHeadField[] = ["number", "date", "organization"]

export function HeadFields({ work, only, plain = false }: { work: DocumentWork; /** None — all of them. */ only?: readonly AnyHeadField[]; /** The simple look calls the number what everybody calls it. */ plain?: boolean }) {
  const t = useTranslations("erpDocuments")
  const steps = useTranslations("erpWork.steps")
  const { card, form, entities, editable, has, change, chooseWarehouse, isProblem, problemLine, invoice, setInvoice, setLeft, invoicesOpen, warehouses, bankAccount } = work
  if (!form) return null
  const on = (field: AnyHeadField) => (EVERYWHERE.includes(field) || has(field as HeadField)) && (!only || only.includes(field))
  return (
    <>
      {on("operation") && form.operation && (
        <div className="md:col-span-3">
          <span className="text-sm font-medium">{t("head.operation")}</span>
          <p className="mt-1 text-sm" data-testid="document-operation">{t(`operations.${form.operation}`)}</p>
        </div>
      )}
      {on("incoming") && (
        <>
          <div>
            <Label htmlFor="document-incoming-number">{plain ? steps("eqaime") : t("head.incomingNumber")}</Label>
            <Input id="document-incoming-number" value={form.incomingNumber} disabled={!editable} maxLength={40} onChange={(event) => change({ incomingNumber: event.target.value })}
              onBlur={() => { const kept = incomingNumberOf(form.incomingNumber); if (kept !== null) change({ incomingNumber: kept }) }}
              placeholder="MT000000000000" className={cn("mt-1.5 tabular-nums", isProblem("incomingNumber") && PROBLEM_FIELD)} data-testid="document-incoming-number" autoComplete="off" />
            {problemLine("incomingNumber")}
            {/* Who gave the number and when: on a posted document it is the only trace of the change (rule E-06). */}
            {card?.eqaimeEntry && (
              <p className="mt-1 text-xs text-muted-foreground" data-testid="document-eqaime-entry">{t("head.eqaimeEntry", { name: card.eqaimeEntry.authorName, at: documentDateText(card.eqaimeEntry.at).slice(0, 16) })}</p>
            )}
          </div>
          <div>
            <Label htmlFor="document-incoming-date">{plain ? steps("eqaimeDate") : t("head.incomingDate")}</Label>
            <Input id="document-incoming-date" type="date" value={form.incomingDate} disabled={!editable} onChange={(event) => change({ incomingDate: event.target.value })}
              className="mt-1.5 tabular-nums" data-testid="document-incoming-date" />
          </div>
          <div className="max-md:hidden" />
        </>
      )}
      {on("number") && (
        <div>
          <Label htmlFor="document-number">{t("head.number")}</Label>
          <Input id="document-number" value={card?.number ?? ""} readOnly placeholder={t("head.numberLater")} className="mt-1.5 bg-muted/40 tabular-nums" data-testid="document-number" />
        </div>
      )}
      {on("date") && (
        <div>
          <Label htmlFor="document-date">{t("head.date")}</Label>
          <Input id="document-date" type="datetime-local" step={1} value={form.date} disabled={!editable}
            onChange={(event) => event.target.value && change({ date: event.target.value.length === 16 ? `${event.target.value}:00` : event.target.value.slice(0, 19) })}
            className="mt-1.5 tabular-nums" data-testid="document-date" />
        </div>
      )}
      {on("organization") && (
        <div>
          <Label htmlFor="document-organization">{t("head.organization")}</Label>
          <select id="document-organization" value={form.legalEntityId} disabled={!editable} onChange={(event) => change({ legalEntityId: event.target.value })}
            className={cn("mt-1.5 h-9 w-full rounded-lg border border-input bg-background px-3 text-sm", isProblem("legalEntityId") && PROBLEM_FIELD)} data-testid="document-organization">
            <option value="">{t("head.chooseOrganization")}</option>
            {entities.map((entity) => <option key={entity.id} value={entity.id}>{entity.name}</option>)}
          </select>
          {problemLine("legalEntityId")}
        </div>
      )}
      {on("counterparty") && (
        <div>
          <Label htmlFor="document-counterparty">{t("head.counterparty")}</Label>
          <CounterpartyPicker form={form} disabled={!editable} invalid={isProblem("counterpartyId")} onPick={(party) => change({ counterpartyId: party.id, counterpartyName: party.name })} />
          {problemLine("counterpartyId")}
        </div>
      )}
      {on("contract") && (
        <div>
          <Label htmlFor="document-contract">{t("head.contract")}</Label>
          <Input id="document-contract" value="" readOnly placeholder={t("head.noContract")} className="mt-1.5 bg-muted/40" data-testid="document-contract" />
        </div>
      )}
      {/* The CRM's invoice: for who sees invoices; the one that stands stays with everyone's change. */}
      {on("invoice") && invoicesOpen && (
        <InvoiceField chosen={invoice} counterpartyId={form.counterpartyId} disabled={!editable}
          onPick={(one) => { setInvoice(one); setLeft([]); change({ invoiceId: one?.id ?? "" }) }} />
      )}
      {on("warehouse") && (
        <div>
          <Label htmlFor="document-warehouse">{t(has("toWarehouse") ? "head.sender" : "head.warehouse")}</Label>
          <select id="document-warehouse" value={form.warehouseId} disabled={!editable} onChange={(event) => chooseWarehouse(event.target.value)}
            className={cn("mt-1.5 h-9 w-full rounded-lg border border-input bg-background px-3 text-sm", isProblem("warehouseId") && PROBLEM_FIELD)} data-testid="document-warehouse">
            <option value="">{t("head.chooseWarehouse")}</option>
            {warehouses.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
            {form.warehouseId && !warehouses.some((one) => one.id === form.warehouseId) && card?.warehouseName && <option value={form.warehouseId}>{card.warehouseName}</option>}
          </select>
          {problemLine("warehouseId")}
        </div>
      )}
      {on("toWarehouse") && (
        <div>
          <Label htmlFor="document-to-warehouse">{t("head.recipient")}</Label>
          <select id="document-to-warehouse" value={form.toWarehouseId} disabled={!editable} onChange={(event) => change({ toWarehouseId: event.target.value })}
            className={cn("mt-1.5 h-9 w-full rounded-lg border border-input bg-background px-3 text-sm", isProblem("toWarehouseId") && PROBLEM_FIELD)} data-testid="document-to-warehouse">
            <option value="">{t("head.chooseWarehouse")}</option>
            {warehouses.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
            {form.toWarehouseId && !warehouses.some((one) => one.id === form.toWarehouseId) && card?.toWarehouseName && <option value={form.toWarehouseId}>{card.toWarehouseName}</option>}
          </select>
          {problemLine("toWarehouseId")}
        </div>
      )}
      {on("responsible") && (
        <div>
          <Label htmlFor="document-responsible">{t("head.responsible")}</Label>
          <Input id="document-responsible" value={form.responsible} disabled={!editable} maxLength={DOCUMENT_LIMITS.responsible} onChange={(event) => change({ responsible: event.target.value })} className="mt-1.5" data-testid="document-responsible" autoComplete="off" />
        </div>
      )}
      {on("inventory") && (
        <StocktakingField chosen={card?.stocktaking ?? null} value={form.stocktakingId} legalEntityId={form.legalEntityId} warehouseId={form.warehouseId} disabled={!editable}
          onPick={(one) => change({ stocktakingId: one })} />
      )}
      {on("priceKind") && (
        <div>
          <span className="text-sm font-medium">{t("head.priceKind")}</span>
          <p className="mt-2.5 text-sm text-muted-foreground" data-testid="document-price-kind">{t("head.noPriceKind")}</p>
        </div>
      )}
      {on("costAccounts") && (
        <label className="flex items-start gap-2 text-sm md:col-span-3">
          <input type="checkbox" checked={form.costAccountsInLines} disabled={!editable} onChange={(event) => change({ costAccountsInLines: event.target.checked })}
            className="mt-0.5 size-4" data-testid="document-cost-accounts" />
          {t("head.costAccounts")}
        </label>
      )}
      {on("costAccounts") && work.accountsOpen && !form.costAccountsInLines && <CostFields work={work} value={form} idPrefix="document-cost" onChange={(next) => change(next)} />}
      {/* As in the program: an organization without a bank account has no such field. */}
      {on("bank") && bankAccount && (
        <div>
          <Label htmlFor="document-bank">{t("head.bank")}</Label>
          <Input id="document-bank" value={bankAccount} readOnly className="mt-1.5 bg-muted/40 tabular-nums" data-testid="document-bank" />
        </div>
      )}
      {on("settlement") && work.accountsOpen && (
        <div className="md:col-span-2">
          <span className="text-sm font-medium">{t("head.settlement")}</span>
          <p className="mt-2.5 text-sm text-muted-foreground" data-testid="document-settlement">{t("head.settlementText", { date: documentDateText(form.date).slice(0, 10), customer: work.taken.settlement?.customer ?? PROGRAM_SETTLEMENT_ACCOUNTS.customer ?? "", advance: work.taken.settlement?.advanceIn ?? PROGRAM_SETTLEMENT_ACCOUNTS.advanceIn ?? "" })}</p>
        </div>
      )}
    </>
  )
}
