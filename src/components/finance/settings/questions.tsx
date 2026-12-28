"use client"

/**
 * One place of the invoice, asked about beside the sheet (docs/mockups/finance-settings). Every field writes into the
 * change the page holds, so the sheet shows it at once; the page saves.
 */
import { useState, type ReactNode } from "react"
import { FileText, Loader2, Plus, Undo2, Upload } from "lucide-react"
import { toast } from "sonner"
import { RequisitesFromFileSheet } from "@/components/contracts/requisites-from-file"
import { MARK_MAX_DATA_URL_CHARS, MARK_SOURCE_MAX_BYTES, markPicture } from "@/components/settings/company-mark-picker"
import { Choice, dayText, fieldClass, Labelled } from "@/components/invoices/board/kit"
import type { SheetPlace } from "@/components/invoices/invoice-sheet"
import { Button } from "@/components/ui/button"
import { ibanValid } from "@/lib/clm/requisites-read"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import type { FinanceSettingsData } from "@/lib/finance/settings-screen"
import { cn } from "@/lib/utils"
import { askSettings, NOTE, TEXT_LINK, useSettingsWords } from "./kit"
import { BANK_FIELDS, daysOf, DUE_CHOICES, readNow, takenFromFile, type FactChange, type InvoiceFacts } from "./model"

export interface AskProps {
  facts: InvoiceFacts; data: FinanceSettingsData
  /** The number the next invoice takes with the beginning that is typed now. */
  number: string
  onChange: (change: FactChange) => void
}

const strong = (chunk: ReactNode) => <b className="whitespace-nowrap font-semibold">{chunk}</b>

function Field({ name, label, facts, onChange, mode, placeholder, problem, className }: { name: keyof InvoiceFacts; label: string; facts: InvoiceFacts; onChange: (change: FactChange) => void; mode?: "numeric" | "tel" | "email"; placeholder?: string; problem?: string | null; className?: string }) {
  return (
    <div className={className}>
      <Labelled label={label} htmlFor={`fact-${name}`} problem={problem}>
        <input id={`fact-${name}`} data-testid={`fact-${name}`} className={fieldClass(false, !!problem)} value={String(facts[name] ?? "")} placeholder={placeholder} inputMode={mode} autoComplete={NO_AUTOFILL} aria-invalid={problem ? true : undefined}
          onChange={(event) => onChange({ [name]: event.target.value })} />
      </Labelled>
    </div>
  )
}

export interface TaxCard { voen: string; name: string | null; address: string | null; director: string | null; vatPayer: boolean | null }

/** VÖEN with «Vergidən götür» beside it: the name and the address come from the register, never typed over what was asked. */
export function VoenField({ facts, onChange, button, onFound }: { facts: InvoiceFacts; onChange: (change: FactChange) => void; button: string; onFound: (card: TaxCard) => void }) {
  const { t, refusal } = useSettingsWords()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const digits = facts.companyVoen.replace(/\D/g, "")
  const find = async () => {
    setBusy(true); setProblem(null)
    try { onFound(await askSettings<TaxCard>("/api/v1/settings/setup-helper/taxpayer", "POST", { voen: digits })) } catch (error) { setProblem(refusal(error)) } finally { setBusy(false) }
  }
  return (
    <Labelled label="VÖEN" htmlFor="fact-companyVoen" problem={problem}>
      <div className="grid gap-2 @[330px]:grid-cols-[minmax(0,1fr)_auto]">
        <input id="fact-companyVoen" data-testid="fact-companyVoen" className={fieldClass(false, !!problem)} value={facts.companyVoen} inputMode="numeric" placeholder={t("company.digits")} autoComplete={NO_AUTOFILL}
          onChange={(event) => { setProblem(null); onChange({ companyVoen: event.target.value }) }} onKeyDown={(event) => { if (event.key === "Enter" && digits.length === 10 && !busy) { event.preventDefault(); void find() } }} />
        <Button type="button" variant="outline" className="h-11 !rounded-xl px-4 text-[15px]" disabled={busy || digits.length !== 10} data-testid="tax-find" onClick={() => void find()}>{busy && <Loader2 aria-hidden className="animate-spin motion-reduce:animate-none" />}{busy ? t("company.looking") : button}</Button>
      </div>
    </Labelled>
  )
}

export const fromTax = (card: TaxCard, facts: InvoiceFacts): FactChange => ({
  companyVoen: card.voen, ...(card.name ? { companyName: card.name } : {}), ...(card.address ? { companyAddress: card.address } : {}),
  // The director signs until the company names somebody else.
  ...(card.director && !facts.signerName.trim() ? { signerName: card.director, signerTitle: facts.signerTitle.trim() || "Direktor" } : {}),
})

/** A picture from the person's computer: a signature loses its white paper, a logo keeps it. */
function usePicture(onPicked: (url: string) => void, cut: boolean) {
  const { t } = useSettingsWords()
  return async (file: File | undefined) => {
    if (!file) return
    if (file.size > MARK_SOURCE_MAX_BYTES) return void toast.error(t("refused.MARK_TOO_LARGE"))
    try {
      const url = await markPicture(file, cut)
      if (url.length > MARK_MAX_DATA_URL_CHARS) return void toast.error(t("refused.MARK_TOO_LARGE"))
      onPicked(url)
    } catch { toast.error(t("refused.MARK_INVALID")) }
  }
}

function PickButton({ children, onFile, testId, className }: { children: ReactNode; onFile: (file: File | undefined) => void; testId: string; className?: string }) {
  return (
    <label className={cn("inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border bg-card px-3.5 text-[15px] font-semibold transition-colors focus-within:ring-2 focus-within:ring-ring hover:border-foreground/40 [&_svg]:h-[18px] [&_svg]:w-[18px]", className)}>
      {children}
      <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" data-testid={testId} onChange={(event) => { onFile(event.target.files?.[0]); event.target.value = "" }} />
    </label>
  )
}

function CompanyAsk({ facts, onChange }: AskProps) {
  const { t } = useSettingsWords()
  const [taken, setTaken] = useState(false)
  const pick = usePicture((url) => onChange({ companyLogoUrl: url }), false)
  return (
    <>
      <VoenField facts={facts} onChange={(change) => { setTaken(false); onChange(change) }} button={t("company.fromTax")} onFound={(card) => { onChange(fromTax(card, facts)); setTaken(true) }} />
      {taken && <p role="status" className="text-[14.5px] font-medium text-emerald-700 dark:text-emerald-400">{t("company.taken")}</p>}
      <Field name="companyName" label={t("company.name")} facts={facts} onChange={onChange} />
      <Field name="companyAddress" label={t("company.address")} facts={facts} onChange={onChange} />
      <div className="grid gap-3 @[380px]:grid-cols-2">
        <Field name="companyPhone" label={t("company.phone")} facts={facts} onChange={onChange} mode="tel" />
        <Field name="companyEmail" label={t("company.email")} facts={facts} onChange={onChange} mode="email" />
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <PickButton onFile={(file) => void pick(file)} testId="logo-file"><Upload aria-hidden />{t(facts.companyLogoUrl ? "company.logoChange" : "company.logoAdd")}</PickButton>
        {facts.companyLogoUrl && <button type="button" className={TEXT_LINK} data-testid="logo-remove" onClick={() => onChange({ companyLogoUrl: "" })}><Undo2 aria-hidden />{t("company.logoRemove")}</button>}
        <span className="text-[13.5px] text-muted-foreground">{t("company.logoHint")}</span>
      </div>
    </>
  )
}

export function BankFields({ facts, onChange, short }: { facts: InvoiceFacts; onChange: (change: FactChange) => void; short?: boolean }) {
  const { t } = useSettingsWords()
  const [file, setFile] = useState(false)
  const iban = facts.bankAccount.replace(/\s+/g, "")
  // Said once the number is as long as an account: while it is being typed it is not wrong yet.
  const wrong = iban.length >= 28 && !ibanValid(iban)
  return (
    <>
      <Button type="button" variant="outline" className="h-11 justify-self-start !rounded-xl px-4 text-[15px]" data-testid="bank-file" onClick={() => setFile(true)}><FileText aria-hidden />{t("bank.fromFile")}</Button>
      <Field name="bankAccount" label="IBAN" facts={facts} onChange={onChange} problem={wrong ? t("bank.ibanWrong") : null} />
      <Field name="bankName" label={t("bank.name")} facts={facts} onChange={onChange} />
      {!short && <>
        <div className="grid grid-cols-2 gap-3">
          <Field name="bankCode" label={t("bank.code")} facts={facts} onChange={onChange} mode="numeric" />
          <Field name="bankSwift" label="SWIFT" facts={facts} onChange={onChange} />
        </div>
        <Field name="bankCorrAccount" label={t("bank.corr")} facts={facts} onChange={onChange} />
        <Field name="bankVoen" label={t("bank.voen")} facts={facts} onChange={onChange} mode="numeric" />
      </>}
      <RequisitesFromFileSheet open={file} onOpenChange={setFile} subject={t("bank.subject")} whose="ours" endpoint="/api/v1/settings/invoice/requisites" fields={BANK_FIELDS} current={readNow(facts)} onTake={(values) => onChange(takenFromFile(values))} />
    </>
  )
}

function NumberAsk({ facts, data, number, onChange }: AskProps) {
  const { t } = useSettingsWords()
  return (
    <>
      <Field name="numberPrefix" label={t("number.ask")} facts={facts} onChange={onChange} placeholder="INV-" />
      <p className={NOTE} aria-live="polite" data-testid="next-number">{t.rich("number.next", { number, b: strong })}{number !== data.invoice.number && <span className="mt-1 block text-muted-foreground">{t("number.anew")}</span>}</p>
    </>
  )
}

function DueAsk({ facts, data, onChange }: AskProps) {
  const { t, locale } = useSettingsWords()
  const last = new Date(`${data.today}T00:00:00.000Z`)
  last.setUTCDate(last.getUTCDate() + daysOf(facts.defaultPaymentTerms))
  return (
    <>
      <p className="text-muted-foreground">{t("due.ask")}</p>
      <Choice label={t("due.ask")} value={facts.defaultPaymentTerms} onChange={(terms) => onChange({ defaultPaymentTerms: terms })} options={DUE_CHOICES.map((terms) => ({ id: terms as string, label: daysOf(terms) === 0 ? t("value.atOnce") : t("value.days", { days: daysOf(terms) }) }))} />
      <p className={NOTE}>{t.rich("due.until", { day: dayText(last.toISOString().slice(0, 10), locale), b: strong })}</p>
    </>
  )
}

export function VatChoice({ facts, data, onChange }: Omit<AskProps, "number">) {
  const { t } = useSettingsWords()
  return (
    <Choice label={t("vat.ask")} value={facts.payer === null ? null : facts.payer ? "yes" : "no"} onChange={(answer) => onChange({ payer: answer === "yes" })}
      options={[{ id: "yes", label: t("vat.yes", { rate: data.invoice.vat.rate || 18 }) }, { id: "no", label: t("vat.no") }]} />
  )
}

const CURRENCIES: Record<string, string> = { AZN: "AZN ₼", USD: "USD $", EUR: "EUR €" }
function VatAsk(props: AskProps) {
  const { t } = useSettingsWords()
  const { facts, data, onChange } = props
  const currencies = [...new Set([...Object.keys(CURRENCIES), data.invoice.currency])]
  return (
    <>
      <p className="text-muted-foreground">{t("vat.ask")}</p>
      <VatChoice {...props} />
      <p className="text-muted-foreground">{t("vat.currency")}</p>
      <Choice label={t("vat.currency")} value={facts.defaultCurrency} onChange={(currency) => onChange({ defaultCurrency: currency })} options={currencies.map((code) => ({ id: code, label: CURRENCIES[code] ?? code }))} />
      <p className={NOTE}>{t("vat.note")}</p>
    </>
  )
}

function Area({ name, label, facts, onChange, placeholder }: { name: "footerNote" | "termsAndConditions"; label: string; facts: InvoiceFacts; onChange: (change: FactChange) => void; placeholder?: string }) {
  return <Labelled label={label} htmlFor={`fact-${name}`}><textarea id={`fact-${name}`} data-testid={`fact-${name}`} rows={3} maxLength={name === "footerNote" ? 1000 : 5000} className={cn(fieldClass(), "leading-relaxed [field-sizing:content]")} value={facts[name]} placeholder={placeholder} onChange={(event) => onChange({ [name]: event.target.value })} /></Labelled>
}

function NoteAsk({ facts, data, onChange }: AskProps) {
  const { t } = useSettingsWords()
  return (
    <>
      <Area name="footerNote" label={t("note.ask")} facts={facts} onChange={onChange} placeholder={t("note.example")} />
      {/* The older page had two texts here; whoever wrote the second one keeps it. */}
      {(data.invoice.seller.terms || facts.termsAndConditions) && <Area name="termsAndConditions" label={t("note.terms")} facts={facts} onChange={onChange} />}
    </>
  )
}

type PictureField = "signerSignatureUrl" | "companyStampUrl" | "actSignerSignatureUrl"
function MarkPicture({ name, label, facts, onChange }: { name: PictureField; label: string; facts: InvoiceFacts; onChange: (change: FactChange) => void }) {
  const { t } = useSettingsWords()
  const pick = usePicture((url) => onChange({ [name]: url }), true)
  const url = facts[name]
  return (
    <div className="grid content-between justify-items-stretch gap-2.5 rounded-[14px] border p-3 text-center">
      <span className="grid h-20 place-items-center rounded-[10px] bg-white text-[14px] font-medium text-[#6b625b]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {url ? <img src={url} alt={label} className="max-h-[72px] max-w-full object-contain" /> : label}
      </span>
      <PickButton onFile={(file) => void pick(file)} testId={`${name}-file`} className="w-full px-2"><Upload aria-hidden />{t(url ? "sign.change" : "sign.upload")}<span className="sr-only">: {label}</span></PickButton>
      {url && <button type="button" className={cn(TEXT_LINK, "justify-center")} data-testid={`${name}-remove`} onClick={() => onChange({ [name]: "" })}>{t("sign.remove")}<span className="sr-only">: {label}</span></button>}
    </div>
  )
}

function SignAsk({ facts, data, onChange }: AskProps) {
  const { t } = useSettingsWords()
  const [act, setAct] = useState(!!data.invoice.act.name)
  return (
    <>
      <div className="grid gap-3 @[380px]:grid-cols-2">
        <Field name="signerName" label={t("sign.who")} facts={facts} onChange={onChange} />
        <Field name="signerTitle" label={t("sign.title")} facts={facts} onChange={onChange} />
      </div>
      <div className="grid grid-cols-2 gap-2.5">
        <MarkPicture name="signerSignatureUrl" label={t("sign.signature")} facts={facts} onChange={onChange} />
        <MarkPicture name="companyStampUrl" label={t("sign.stamp")} facts={facts} onChange={onChange} />
      </div>
      <p className={NOTE}>{t("sign.hint")}</p>
      {act ? (
        <div className="grid gap-3 border-t pt-4 @[380px]:grid-cols-2" data-testid="act-signer">
          <Field name="actSignerName" label={t("sign.actWho")} facts={facts} onChange={onChange} />
          <Field name="actSignerTitle" label={t("sign.title")} facts={facts} onChange={onChange} />
          <MarkPicture name="actSignerSignatureUrl" label={t("sign.actSignature")} facts={facts} onChange={onChange} />
        </div>
      ) : <button type="button" className={cn(TEXT_LINK, "justify-self-start")} data-testid="act-open" onClick={() => setAct(true)}><Plus aria-hidden />{t("sign.act")}</button>}
    </>
  )
}

export function PlaceQuestion({ place, ...props }: AskProps & { place: Exclude<SheetPlace, "card"> }) {
  const { t } = useSettingsWords()
  switch (place) {
    case "company": return <CompanyAsk {...props} />
    case "bank": return <><BankFields facts={props.facts} onChange={props.onChange} /><p className={NOTE}>{t("bank.note")}</p></>
    case "vat": return <VatAsk {...props} />
    case "due": return <DueAsk {...props} />
    case "number": return <NumberAsk {...props} />
    case "sign": return <SignAsk {...props} />
    case "note": return <NoteAsk {...props} />
  }
}
