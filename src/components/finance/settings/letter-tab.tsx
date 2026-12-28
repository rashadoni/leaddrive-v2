"use client"

/** «Məktub»: the letter the invoice goes with, written right in the letter. */
import { useCallback, useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { Loader2, Plus, Send, Undo2 } from "lucide-react"
import type { Editor } from "@tiptap/react"
import { toast } from "sonner"
import { HERO } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import type { FinanceSettingsData } from "@/lib/finance/settings-screen"
import { LETTER_FIELDS, letterValues, READY_LETTER } from "@/lib/invoices/letter"
import { sheetHex, sheetLetter } from "@/lib/invoices/look"
import { sampleInvoice } from "@/lib/invoices/sample"
import { SHEET_WORDS, type SheetLanguage } from "@/lib/invoices/sheet-words"
import { cn } from "@/lib/utils"
import { ASK, askSettings, INVOICE_API, LanguageSwitch, NOTE, TEXT_LINK, useSettingsWords } from "./kit"
import { insertField, LetterEditor } from "./letter-editor"

export function LetterTab({ data, language, onLanguage, onSaved, onDirty }: { data: FinanceSettingsData; language: SheetLanguage; onLanguage: (language: SheetLanguage) => void; onSaved: () => Promise<void>; onDirty: (dirty: boolean) => void }) {
  const { t, refusal } = useSettingsWords()
  // Every language keeps what is being written in it: switching to look at another loses nothing.
  const [written, setWritten] = useState<Partial<Record<SheetLanguage, string>>>({})
  const [busy, setBusy] = useState<"save" | "self" | null>(null)
  const [editor, setEditor] = useState<Editor | null>(null)
  const may = data.may.invoice
  const { seller, vat, terms } = data.invoice
  const company = seller.name || data.invoice.organization
  const text = written[language] ?? data.letters[language].text
  const dirty = Object.entries(written).some(([one, value]) => value !== data.letters[one as SheetLanguage].text)
  useEffect(() => { onDirty(dirty) }, [dirty, onDirty])
  const sample = sampleInvoice(language, { number: data.invoice.number, terms, currency: data.invoice.currency, vat: vat.payer ? vat.rate || 18 : null, today: data.today })
  const values = letterValues(language, { company, number: sample.number, amount: sample.total, currency: sample.currency, dueDate: `${sample.dueDate}T00:00:00.000Z` })
  const w = SHEET_WORDS[language]
  const change = useCallback((next: string) => setWritten((before) => ({ ...before, [language]: next })), [language])

  const save = async () => {
    const letters = Object.fromEntries(Object.entries(written).filter(([one, value]) => value !== data.letters[one as SheetLanguage].text).map(([one, value]) => [one, value.trim() === READY_LETTER[one as SheetLanguage] ? "" : value.trim()]))
    if (Object.keys(letters).length === 0) return void toast(t("nothing"))
    if (Object.values(written).some((value) => !value.trim())) return void toast.error(t("letter.empty"))
    setBusy("save")
    try { await askSettings(INVOICE_API, "PUT", { letters }); await onSaved(); setWritten({}); toast.success(t("done")) } catch (error) { toast.error(refusal(error)) } finally { setBusy(null) }
  }
  const self = async () => {
    if (!text.trim()) return void toast.error(t("letter.empty"))
    setBusy("self")
    try { const { to } = await askSettings<{ to: string }>(`${INVOICE_API}/trial-letter`, "POST", { language, text: text.trim() }); toast.success(t("letter.selfDone", { to })) } catch (error) { toast.error(refusal(error)) } finally { setBusy(null) }
  }
  const strong = (chunk: ReactNode) => <b className="font-semibold [overflow-wrap:anywhere]">{chunk}</b>
  const mail = (chunk: ReactNode) => <Link href="/settings/smtp-settings" className="font-semibold text-orange-800 underline underline-offset-4 dark:text-orange-300">{chunk}</Link>
  return (
    <section className={HERO} data-testid="settings-letter">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 p-3.5 @[760px]:p-6">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <div className="min-w-0 flex-[1_1_320px]">
            <h2 className="text-balance text-[25px] font-bold leading-[1.16] tracking-tight @[760px]:text-[27px]">{t("letter.title")}</h2>
            <p className="max-w-[62ch] text-[#dcc9ba]">{t(may ? "letter.text" : "letter.reader")}</p>
          </div>
          <LanguageSwitch value={language} onChange={onLanguage} label={t("letter.language")} />
        </div>
        <div className={cn("grid grid-cols-[minmax(0,1fr)] items-start gap-5", may && "@[820px]:grid-cols-[minmax(0,1.42fr)_minmax(0,1fr)]")}>
          <article lang={language} className={cn("w-full overflow-hidden rounded-[14px] bg-white text-[#1f1a16] shadow-[0_30px_60px_-30px_#000] [color-scheme:light]", !may && "max-w-[680px]")}>
            <header className="flex items-center gap-3 border-b border-[#e7e2dd] px-4 py-3.5 @[480px]:px-6">
              {seller.logo
                // eslint-disable-next-line @next/next/no-img-element
                ? <img src={seller.logo} alt="" className="h-11 max-w-[120px] shrink-0 object-contain" />
                : <span aria-hidden className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-xl font-bold text-white" style={{ background: sheetHex(data.invoice.color) }}>{sheetLetter(company)}</span>}
              <span className="min-w-0"><b className="block text-[15.5px] font-semibold [overflow-wrap:anywhere]">{company}</b><span className="block text-[13.5px] text-[#6b625b]">{w.invoice} {sample.number}</span></span>
            </header>
            <div className="grid justify-items-start gap-4 px-4 pb-6 pt-5 text-[15.5px] leading-[1.6] @[480px]:px-6">
              <div className={cn("w-full", may && "-mx-3 w-[calc(100%+24px)] rounded-xl bg-[#fffaf6] px-3 py-2.5 shadow-[inset_0_0_0_1.5px_#f0b48e] focus-within:shadow-[inset_0_0_0_2px_#c2500e]")}>
                <LetterEditor key={language} text={text} values={values} label={t("letter.body")} readOnly={!may} onChange={change} onEditor={setEditor} />
              </div>
              <span className="rounded-[11px] px-5 py-2.5 font-semibold text-white" style={{ background: sheetHex(data.invoice.color) }}>{data.card.active && data.invoice.currency === "AZN" ? w.payByCard : w.open}</span>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <span className="inline-flex max-w-full items-center gap-2.5 rounded-xl border border-[#dcd5ce] py-2 pl-2.5 pr-4 text-[14px] font-semibold"><img src="/icons/documents/pdf.svg" alt="" className="h-7 w-7" /><span className="min-w-0 [overflow-wrap:anywhere]">{sample.number}.pdf</span></span>
            </div>
          </article>
          {may && (
            <div className={cn(ASK, "@container")}>
              <h3 className="text-[19px] font-bold leading-snug tracking-tight">{t("letter.insert")}</h3>
              <div className="flex flex-wrap gap-2">
                {LETTER_FIELDS.map((field) => <button key={field} type="button" data-crm-color-role="toggle" data-testid={`insert-${field}`} onMouseDown={(event) => event.preventDefault()} onClick={() => insertField(editor, field)} className="inline-flex min-h-11 items-center gap-2 rounded-xl border bg-card px-3.5 text-[15px] font-medium transition-colors hover:border-foreground/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><Plus aria-hidden className="h-[18px] w-[18px]" />{t(`letter.field.${field}`)}</button>)}
              </div>
              <p className={NOTE} data-testid="letter-from">{data.mail ? t.rich("letter.from", { address: data.mail.address, b: strong }) : t.rich("letter.nowhere", { mail })}{data.mail?.via === "platform" && <span className="mt-1 block">{t.rich("letter.platform", { mail })}</span>}</p>
              <div className="flex flex-wrap items-center gap-2">
                <Button data-crm-accent="" className="h-12 !rounded-xl px-5 text-[15px]" disabled={busy !== null} data-testid="letter-save" onClick={() => void save()}>{busy === "save" && <Loader2 aria-hidden className="animate-spin motion-reduce:animate-none" />}{t("save")}</Button>
                <Button variant="outline" className="h-12 !rounded-xl px-4 text-[15px]" disabled={busy !== null} data-testid="letter-self" onClick={() => void self()}>{busy === "self" ? <Loader2 aria-hidden className="animate-spin motion-reduce:animate-none" /> : <Send aria-hidden />}{t("letter.self")}</Button>
              </div>
              {text.trim() !== READY_LETTER[language] && <button type="button" className={cn(TEXT_LINK, "justify-self-start")} data-testid="letter-ready" onClick={() => { change(READY_LETTER[language]); toast(t("letter.readyBack")) }}><Undo2 aria-hidden />{t("letter.ready")}</button>}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
