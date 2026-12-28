"use client"

/**
 * The program's form of «Отчёт производства за смену» (ERP card 047a; rules B-491–B-494): the head, «Məhsul», «Qayıdan tullantılar», «Materiallar» with
 * the account, the group and the product of every line, «Doldurmaq» by the composition.
 */
import { useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Check, ListPlus, NotebookText, Plus, Save, Trash2, Undo2, X } from "lucide-react"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { AccountCode, useAccountsShown } from "@/components/erp/document-accounts"
import { entriesAddress } from "@/components/erp/document-entries"
import { ItemPicker } from "@/components/erp/document-pickers"
import { figure, GO } from "@/components/erp/payment-parts"
import { some, withUnit } from "@/components/erp/production-parts"
import type { ProductionWork } from "@/components/erp/production-state"
import { SettingsPage } from "@/components/erp/settings-page"
import { Tag } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { DOCUMENT_LIMITS, documentDateText, PRODUCTION_PAGE } from "@/lib/erp/documents"
import { cn } from "@/lib/utils"

const FIELD = "mt-1.5 h-9 w-full rounded-lg border border-input bg-background px-3 text-sm"
const CELL = "h-8 w-full min-w-32 rounded-lg border border-input bg-background px-2 text-sm"
const TABS = ["product", "waste", "material"] as const
type Tab = (typeof TABS)[number]

export function ProductionSheet({ work, looks, onWrite }: { work: ProductionWork; looks: ReactNode; onWrite: (how: "write" | "post", then: "stay" | "close") => void }) {
  const t = useTranslations("erpWork.production")
  const s = useTranslations("erpWork.production.sheet")
  const problems = useTranslations("erpWork.production.problems")
  const words = useTranslations("erpDocuments")
  const modules = useOrgModules()
  const { saved, form, frame, commands, busy, editable, posted, marked, sums, has, order } = work
  const [tab, setTab] = useState<Tab>("product")
  const [accountsShown] = useAccountsShown()
  const books = modules.has("accounting")
  const can = (one: (typeof commands)[number]) => commands.includes(one)
  const field = (name: string, id: string, content: ReactNode) => <div><Label htmlFor={id}>{name}</Label>{content}</div>
  const read = (name: string, id: string, value: string) => field(name, id, <Input id={id} value={value} readOnly tabIndex={-1} className="mt-1.5 bg-muted/40" />)
  const title = saved ? `${words("kinds.production")} ${words("numberOfDate", { number: saved.number, date: documentDateText(saved.date) })}` : s("creating")
  const TH = "px-3 py-2 align-bottom", NUMBER = "whitespace-nowrap px-3 py-1.5 text-right tabular-nums"
  const accountOf = (itemId: string | null, product = false) => (itemId ? frame.stockAccounts[work.items[itemId]?.kind ?? (product ? "product" : "goods")] ?? "" : null)
  const groupSelect = (value: string | undefined, usual: string | null | undefined, onChange: (id: string) => void, label: string) => (
    <select value={value ?? usual ?? ""} disabled={!editable} aria-label={label} onChange={(event) => onChange(event.target.value)} className={CELL}><option value="" />{frame.groups.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>
  )
  const groupOf = (itemId: string | null) => { const row = form.products.find((one) => one.itemId === itemId); return row ? row.itemGroupId ?? work.items[row.itemId ?? ""]?.groupId ?? "" : "" }
  const usualGroup = (madeItemId: string) => groupOf(madeItemId || form.products[0]?.itemId || null)
  const number = (value: string, onChange: (value: string) => void, label: string, wrong: boolean, testId: string) => <Input value={value} inputMode="decimal" autoComplete="off" disabled={!editable} aria-label={label} onFocus={(event) => event.currentTarget.select()} onChange={(event) => onChange(event.target.value)} className={cn("h-8 w-28 text-right tabular-nums", wrong && PROBLEM_FIELD)} data-testid={testId} />
  const removing = (part: "products" | "materials" | "waste", key: string, name: string) => editable && <Button variant="ghost" size="sm" aria-label={`${words("lines.remove")}: ${name}`} title={words("lines.remove")} onClick={() => work.remove(part, key)} data-testid={`sheet-remove-${key}`}><X className="size-4" aria-hidden /></Button>
  const madeSelect = (value: string, onChange: (id: string) => void) => (
    <select value={value} disabled={!editable} aria-label={s("made")} onChange={(event) => onChange(event.target.value)} className={CELL}><option value="">{s("auto")}</option>{form.products.filter((one) => one.itemId).map((one) => <option key={one.key} value={one.itemId!}>{one.itemName}</option>)}</select>
  )
  const costSelect = (value: string | undefined, onChange: (id: string) => void) => (
    <select value={value ?? frame.usualCostItemId} disabled={!editable} aria-label={s("costItem")} onChange={(event) => onChange(event.target.value)} className={CELL}><option value="" />{frame.costItems.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>
  )
  const count = { product: form.products.length, waste: form.waste.length, material: form.materials.length }
  const rowProblem = (key: string) => { const problem = work.problemOf(key); return problem && <span className="block text-xs font-semibold text-red-700 dark:text-red-300" role="alert" data-testid={`problem-row-${key}`}>{problems(problem === "itemId" ? "item" : problem === "tooBig" ? "amount" : problem)}</span> }
  // A line that is wrong stands on a tab that may be closed: the tab says so.
  const wrongOn = (one: Tab) => (one === "product" ? form.products : one === "waste" ? form.waste : form.materials).some((row) => work.problemOf(row.key)) || (one === "product" && has("products")) || (one === "material" && has("short"))
  const priced = (part: "product" | "waste", one: ProductionWork["products"][number] | ProductionWork["waste"][number]) => {
    const change = (next: { price?: string; amount?: string; said: "price" | "amount" }) => (part === "product" ? work.changeProduct(one.row.key, next) : work.changeWaste(one.row.key, next))
    const wrong = work.problemOf(one.row.key) === "amount"
    return sums && <>
      <td className="px-3 py-1.5">{number(one.row.said === "price" ? one.row.price : one.figures ? figure(one.figures.price.slice(0, one.figures.price.indexOf(".") + 3)) : "", (price) => change({ price, amount: "", said: "price" }), s(part === "product" ? "price" : "wastePrice"), false, `sheet-price-${one.row.key}`)}</td>
      <td className="px-3 py-1.5">{number(one.row.said === "amount" ? one.row.amount : one.figures && some(one.figures.amount) ? figure(one.figures.amount) : "", (amount) => change({ amount, price: "", said: "amount" }), s(part === "product" ? "amount" : "wasteAmount"), wrong, `sheet-amount-${one.row.key}`)}</td>
    </>
  }
  return (
    <SettingsPage back={{ href: PRODUCTION_PAGE, label: t("title") }} title={<span className={cn(marked && "text-muted-foreground line-through")} data-testid="production-title">{title}</span>} actions={(
      <div className="flex flex-wrap gap-2" data-testid="production-commands">
        {can("post") && <Button disabled={busy} onClick={() => onWrite("post", "close")} data-testid="command-postAndClose"><Check className="size-4" aria-hidden /> {words("commands.postAndClose")}</Button>}
        {can("write") && <Button variant="outline" disabled={busy} onClick={() => onWrite("write", "stay")} data-testid="command-write"><Save className="size-4" aria-hidden /> {words("commands.write")}</Button>}
        {can("post") && <Button variant="outline" disabled={busy} onClick={() => onWrite("post", "stay")} data-testid="command-post"><Check className="size-4" aria-hidden /> {words("commands.post")}</Button>}
        {(["unpost", "mark", "unmark"] as const).filter(can).map((one) => <Button key={one} variant="outline" disabled={busy} onClick={() => void work.pressState(one)} data-testid={`command-${one}`}>{one === "mark" ? <Trash2 className="size-4" aria-hidden /> : <Undo2 className="size-4" aria-hidden />} {words(`commands.${one}`)}</Button>)}
        {posted && books && <Button asChild variant="outline"><Link href={entriesAddress(saved!.id)} data-testid="command-entries"><NotebookText className="size-4" aria-hidden /> {words("commands.entries")}</Link></Button>}
      </div>
    )}>
      <div className="flex flex-wrap items-center justify-between gap-3">{saved ? <Tag tone={posted ? "good" : marked ? "bad" : "plain"}>{words(`states.${saved.state}`)}</Tag> : <span />}{looks}</div>
      {work.failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="production-failed">{work.failed}</p>}
      <section className="grid gap-4 rounded-xl border bg-card p-4 md:grid-cols-2 xl:grid-cols-4" data-testid="production-sheet">
        {read(words("head.number"), "sheet-number", saved?.number ?? words("head.numberLater"))}
        {field(words("head.date"), "sheet-date", <Input id="sheet-date" type="datetime-local" step={1} value={form.date} disabled={!editable} onChange={(event) => { const next = event.target.value; if (next) work.move({ date: next.length === 16 ? `${next}:00` : next }) }} className="mt-1.5" data-testid="sheet-date" />)}
        {field(words("head.organization"), "sheet-organization", <><select id="sheet-organization" value={form.legalEntityId} disabled={!editable || Boolean(saved)} onChange={(event) => work.move({ legalEntityId: event.target.value })} className={cn(FIELD, has("legalEntityId") && PROBLEM_FIELD)} data-testid="sheet-organization"><option value="">{words("head.chooseOrganization")}</option>{frame.legalEntities.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>{has("legalEntityId") && <FieldProblem text={t("when.noOrganization")} testId="problem-legalEntityId" />}</>)}
        {field(words("head.warehouse"), "sheet-warehouse", <><select id="sheet-warehouse" value={form.warehouseId ?? ""} disabled={!editable} onChange={(event) => work.move({ warehouseId: event.target.value || null })} className={cn(FIELD, has("warehouseId") && PROBLEM_FIELD)} data-testid="sheet-warehouse"><option value="">{words("head.chooseWarehouse")}</option>{frame.warehouses.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>{has("warehouseId") && <FieldProblem text={t("when.noWarehouse")} testId="problem-warehouseId" />}</>)}
        {field(s("costAccount"), "sheet-cost-account", <select id="sheet-cost-account" value={form.costAccount} disabled={!editable} onChange={(event) => work.change({ costAccount: event.target.value })} className={FIELD} data-testid="sheet-cost-account">{[...(frame.costAccounts.some((one) => one.code === form.costAccount) ? [] : [{ code: form.costAccount, name: "" }]), ...frame.costAccounts].map((one) => <option key={one.code} value={one.code}>{one.code}{one.name && ` ${one.name}`}</option>)}</select>)}
        {order && <div><Label>{s("order")}</Label><p className="mt-1.5 flex h-9 items-center"><Link href={`/manufacturing/orders/${order.id}`} className={cn("truncate text-sm font-semibold hover:underline", GO)} data-testid="sheet-order">{[order.number, order.customerName].filter(Boolean).join(" · ")}</Link></p></div>}
        <div className="md:col-span-2">{field(words("head.comment"), "sheet-comment", <Input id="sheet-comment" value={form.comment} disabled={!editable} maxLength={DOCUMENT_LIMITS.comment} autoComplete="off" onChange={(event) => work.change({ comment: event.target.value })} className="mt-1.5" data-testid="sheet-comment" />)}</div>
        {work.over && <label className={cn("flex items-center gap-2.5 self-end rounded-lg pb-2 text-sm md:col-span-2", has("over") && "text-red-700 dark:text-red-300")} data-testid={has("over") ? "problem-over" : undefined}><input type="checkbox" className="size-4" checked={form.over} disabled={!editable} onChange={(event) => work.change({ over: event.target.checked })} data-testid="sheet-over" /> {s("over", { left: withUnit(order!.left, form.products[0]?.unit ?? "") })}</label>}
      </section>
      <section className="rounded-xl border bg-card" data-testid="production-lines">
        <div className="flex flex-wrap items-center gap-2 border-b p-3" role="tablist">
          {TABS.map((one) => <button key={one} type="button" role="tab" aria-selected={tab === one} onClick={() => setTab(one)} className={cn("min-h-9 rounded-lg px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", tab === one ? "bg-muted" : "text-muted-foreground hover:text-foreground", wrongOn(one) && "text-red-700 dark:text-red-300")} data-testid={`sheet-tab-${one}`}>{s(`tabs.${one}`)}{count[one] > 0 && ` (${count[one]})`}</button>)}
          {editable && <span className="ml-auto flex flex-wrap items-center gap-2">
            {tab === "material" && <Button variant="outline" size="sm" disabled={busy || !form.products.length} onClick={() => void work.fill()} data-testid="sheet-fill"><ListPlus className="size-4" aria-hidden /> {s("fill")}</Button>}
          </span>}
        </div>
        <div className="overflow-x-auto pb-1"><table className="w-full text-sm">
          <thead><tr className="border-b bg-muted/40 text-left text-xs font-semibold text-muted-foreground">
            <th className={TH}>N</th><th className={TH}>{s(tab === "product" ? "product" : "item")}</th><th className={cn(TH, "text-right")}>{s("quantity")}</th>
            {tab !== "material" && sums && <><th className={cn(TH, "text-right")}>{s(tab === "product" ? "price" : "wastePrice")}</th><th className={cn(TH, "text-right")}>{s(tab === "product" ? "amount" : "wasteAmount")}</th></>}
            {accountsShown && <th className={TH}>{s("account")}</th>}{tab !== "product" && <><th className={TH}>{s("costItem")}</th><th className={TH}>{s("made")}</th></>}<th className={TH}>{s("group")}</th>
            {tab === "product" ? <th className={TH}>{s("spec")}</th> : tab === "material" && <><th className={cn(TH, "text-right")}>{s("norm")}</th><th className={cn(TH, "text-right")}>{s("stock")}</th></>}{editable && <th className="w-10" />}
          </tr></thead>
          <tbody>
            {tab === "product" && work.products.map((one, index) => (
              <tr key={one.row.key} className="border-b" data-testid={`sheet-product-${one.row.itemId ?? index}`}>
                <td className="px-3 py-1.5 tabular-nums">{index + 1}</td><td className="min-w-52 px-3 py-1.5"><ItemPicker kind="writeoff" line={one.row} disabled={!editable} invalid={work.problemOf(one.row.key) === "itemId"} onPick={(item) => work.changeProduct(one.row.key, { itemId: item.id, itemName: item.name, unit: item.unit })} />{rowProblem(one.row.key)}</td>
                <td className="px-3 py-1.5 text-right"><span className="inline-flex items-center gap-1.5">{number(one.row.quantity, (quantity) => work.changeProduct(one.row.key, { quantity }), s("quantity"), work.problemOf(one.row.key) === "quantity" || one.problem === "quantity", `sheet-quantity-${one.row.itemId ?? one.row.key}`)}<span className="min-w-8 text-left text-muted-foreground">{one.row.unit}</span></span></td>
                {priced("product", one)}{accountsShown && <td className="px-3 py-1.5"><AccountCode code={accountOf(one.row.itemId, true)} testId={`sheet-account-${one.row.itemId}`} /></td>}
                <td className="px-3 py-1.5">{groupSelect(one.row.itemGroupId, work.items[one.row.itemId ?? ""]?.groupId, (itemGroupId) => work.changeProduct(one.row.key, { itemGroupId }), s("group"))}</td>
                <td className="whitespace-nowrap px-3 py-1.5 text-muted-foreground">{one.row.specVersion ? s("version", { version: one.row.specVersion }) : ""}</td>{editable && <td className="px-2 text-right">{removing("products", one.row.key, one.row.itemName)}</td>}
              </tr>
            ))}
            {tab === "waste" && work.waste.map((one, index) => (
              <tr key={one.row.key} className="border-b" data-testid={`sheet-waste-${one.row.itemId ?? index}`}>
                <td className="px-3 py-1.5 tabular-nums">{index + 1}</td><td className="min-w-52 px-3 py-1.5"><ItemPicker kind="writeoff" line={one.row} disabled={!editable} invalid={work.problemOf(one.row.key) === "itemId"} onPick={(item) => work.changeWaste(one.row.key, { itemId: item.id, itemName: item.name, unit: item.unit })} />{rowProblem(one.row.key)}</td>
                <td className="px-3 py-1.5 text-right"><span className="inline-flex items-center gap-1.5">{number(one.row.quantity, (quantity) => work.changeWaste(one.row.key, { quantity }), s("quantity"), work.problemOf(one.row.key) === "quantity" || one.problem === "quantity", `sheet-quantity-${one.row.itemId ?? one.row.key}`)}<span className="min-w-8 text-left text-muted-foreground">{one.row.unit}</span></span></td>
                {priced("waste", one)}{accountsShown && <td className="px-3 py-1.5"><AccountCode code={accountOf(one.row.itemId)} /></td>}
                <td className="px-3 py-1.5">{costSelect(one.row.costItemId, (costItemId) => work.changeWaste(one.row.key, { costItemId }))}</td><td className="px-3 py-1.5">{madeSelect(one.row.madeItemId, (madeItemId) => work.changeWaste(one.row.key, { madeItemId, itemGroupId: groupOf(madeItemId) || undefined }))}</td>
                <td className="px-3 py-1.5">{groupSelect(one.row.itemGroupId, usualGroup(one.row.madeItemId), (itemGroupId) => work.changeWaste(one.row.key, { itemGroupId }), s("group"))}</td>{editable && <td className="px-2 text-right">{removing("waste", one.row.key, one.row.itemName)}</td>}
              </tr>
            ))}
            {tab === "material" && work.materials.map((one, index) => (
              <tr key={one.row.key} className="border-b" data-testid={`sheet-material-${one.row.itemId ?? index}`}>
                <td className="px-3 py-1.5 tabular-nums">{index + 1}</td><td className="min-w-52 px-3 py-1.5"><ItemPicker kind="writeoff" line={{ key: one.row.key, itemName: one.row.itemName || one.row.line?.name || "" }} disabled={!editable} invalid={!one.row.itemId || work.problemOf(one.row.key) === "itemId"} onPick={(item) => work.nameMaterial(one.row.key, item)} />{rowProblem(one.row.key)}</td>
                <td className="px-3 py-1.5 text-right"><span className="inline-flex items-center gap-1.5">{number(one.row.quantity, (quantity) => work.changeMaterial(one.row.key, { quantity, byHand: true }), s("quantity"), one.quantity === null, `sheet-quantity-${one.row.itemId ?? one.row.key}`)}<span className="min-w-8 text-left text-muted-foreground">{one.row.unit}</span></span></td>
                {accountsShown && <td className="px-3 py-1.5"><AccountCode code={accountOf(one.row.itemId)} testId={`sheet-account-${one.row.itemId}`} /></td>}
                <td className="px-3 py-1.5">{costSelect(one.row.costItemId, (costItemId) => work.changeMaterial(one.row.key, { costItemId }))}</td>
                {/* Naming the product puts its group, as the program does (rule B-493). */}
                <td className="px-3 py-1.5">{madeSelect(one.row.madeItemId, (madeItemId) => work.changeMaterial(one.row.key, { madeItemId, itemGroupId: madeItemId ? groupOf(madeItemId) : undefined }))}</td>
                <td className="px-3 py-1.5">{groupSelect(one.row.itemGroupId, usualGroup(one.row.madeItemId), (itemGroupId) => work.changeMaterial(one.row.key, { itemGroupId }), s("group"))}</td>
                <td className={cn(NUMBER, "text-muted-foreground")}>{one.norm === null ? "" : withUnit(one.norm, "")}</td><td className={cn(NUMBER, work.short.some((each) => each.itemId === one.row.itemId) && "font-semibold text-red-700 dark:text-red-300")} data-testid={`sheet-stock-${one.row.itemId}`}>{one.row.itemId ? withUnit(work.stock.get(one.row.itemId) ?? "0", "") : ""}</td>{editable && <td className="px-2 text-right">{removing("materials", one.row.key, one.row.itemName)}</td>}
              </tr>
            ))}
            {editable && <tr><td className="px-3 py-1.5 text-muted-foreground"><Plus className="size-4" aria-hidden /></td><td className="min-w-52 px-3 py-1.5" colSpan={11}><div className="max-w-sm"><ItemPicker key={`${tab}-${count[tab]}`} kind="writeoff" line={{ key: `new-${tab}`, itemName: "" }} disabled={busy} invalid={false} onPick={(item) => (tab === "product" ? work.addProduct(item) : tab === "waste" ? work.addWaste(item) : work.addMaterial(item))} /></div></td></tr>}
            {!editable && !count[tab] && <tr><td colSpan={12} className="px-3 py-8 text-center text-muted-foreground">{s("noLines")}</td></tr>}
          </tbody>
          {tab === "product" && sums && count.product > 0 && <tfoot><tr className="border-t bg-muted/30 font-semibold"><td /><td className="px-3 py-2">{s("whole")}</td><td /><td /><td className={NUMBER} data-testid="sheet-plan-sum">{figure(work.planSum)}</td><td colSpan={5} /></tr></tfoot>}
        </table></div>
        {has("products") && <div className="px-3 pb-3"><FieldProblem text={problems("products")} testId="problem-products" /></div>}
        {has("short") && <div className="px-3 pb-3"><FieldProblem text={work.short.map((one) => problems("short", { name: work.items[one.itemId]?.name ?? "", stock: withUnit(one.stock, ""), missing: withUnit(one.missing, "") })).join(" ")} testId="problem-short" /></div>}
      </section>
    </SettingsPage>
  )
}
