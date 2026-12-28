"use client"

/**
 * «Hesab»: the invoice as the customer sees it, and beside it what of it may be changed. A place is pressed on the sheet
 * or in the list; what is written there stands on the sheet at once and goes to the server with «Yadda saxla».
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { ArrowLeft, Loader2, Plus } from "lucide-react"
import { toast } from "sonner"
import { HERO } from "@/components/invoices/board/kit"
import { InvoiceSheet, SHEET_PLACES, type DrawPlace, type SheetPlace } from "@/components/invoices/invoice-sheet"
import { Button } from "@/components/ui/button"
import type { FinanceSettingsData } from "@/lib/finance/settings-screen"
import { SHEET_COLORS, sheetHex } from "@/lib/invoices/look"
import { sampleInvoice } from "@/lib/invoices/sample"
import type { SheetLanguage } from "@/lib/invoices/sheet-words"
import { cn } from "@/lib/utils"
import { PAYMENT_BANK } from "@/lib/payments/kapitalbank/name"
import { CardAsk } from "./card-ask"
import { FirstQuestions } from "./first-questions"
import { ASK, askSettings, Go, INVOICE_API, LanguageSwitch, NOTE, SETTINGS_API, useSettingsWords } from "./kit"
import { bodyOf, daysOf, factsOf, realChange, sellerOfFacts, vatOf, waits, type FactChange, type InvoiceFacts } from "./model"
import { PlaceQuestion } from "./questions"

const PLACE = "relative -my-1 block w-full rounded-[11px] px-2.5 py-2 text-left transition-[background-color,box-shadow] duration-150 hover:bg-[#fff4ec] hover:shadow-[inset_0_0_0_1.5px_#f0b48e] focus-visible:outline-none focus-visible:shadow-[inset_0_0_0_2px_#c2500e] aria-pressed:bg-[#fff0e6] aria-pressed:shadow-[inset_0_0_0_2px_#c2500e]"
/** Where «Dəyiş» stands over a pressed place: never over the words of the line above. */
const TAG: Partial<Record<SheetPlace, string>> = { number: "right-2 @[420px]:left-2 @[420px]:right-auto", vat: "left-1/2 -translate-x-1/2" }
const RIGHT: readonly SheetPlace[] = ["number", "due"]
/** The places at the foot of the sheet: their question stands beside them, so what is typed is seen on the sheet. */
const FOOT: readonly SheetPlace[] = ["bank", "sign", "note", "card"]

export function InvoiceTab({ data, language, onLanguage, onSaved, onDirty }: {
  data: FinanceSettingsData; language: SheetLanguage; onLanguage: (language: SheetLanguage) => void
  onSaved: () => Promise<void>; onDirty: (dirty: boolean) => void
}) {
  const words = useSettingsWords()
  const { t, refusal } = words
  const stored = useMemo(() => factsOf(data), [data])
  const [change, setChange] = useState<FactChange>({})
  const [open, setOpen] = useState<SheetPlace | null>(null)
  const [busy, setBusy] = useState(false)
  // Only a company opened with nothing written is asked: answering the first question must not end the questions.
  const [step, setStep] = useState<number | null>(data.empty && data.may.invoice ? 0 : null)
  const may = data.may.invoice
  const facts: InvoiceFacts = { ...stored, ...change }
  const real = realChange(stored, change)
  const dirty = Object.keys(real).length > 0
  useEffect(() => { onDirty(dirty) }, [dirty, onDirty])
  // Another beginning of the number has a count of its own: the server says it, the sheet does not make it up.
  const [number, setNumber] = useState(data.invoice.number)
  const asked = useRef(0)
  const typed = facts.numberPrefix === stored.numberPrefix ? null : facts.numberPrefix
  useEffect(() => {
    const mine = ++asked.current
    if (typed === null) return void setNumber(data.invoice.number)
    const timer = setTimeout(() => {
      askSettings<{ number: string }>(`${SETTINGS_API}/number?prefix=${encodeURIComponent(typed)}`).then((answer) => { if (mine === asked.current) setNumber(answer.number) }, () => {})
    }, 250)
    return () => clearTimeout(timer)
  }, [typed, data.invoice.number])
  const patch = useCallback((next: FactChange) => setChange((before) => ({ ...before, ...next })), [])

  const panel = useRef<HTMLDivElement>(null)
  const go = (place: SheetPlace | null) => {
    setOpen(place)
    // On a narrow screen the question stands over the sheet: it is brought into view.
    requestAnimationFrame(() => {
      const box = panel.current
      if (!box) return
      const { top, bottom } = box.getBoundingClientRect()
      const away = top < 0 || top > window.innerHeight * 0.6 || bottom < 80
      // A question that fits the window is shown with its «Yadda saxla».
      const cut = bottom > window.innerHeight && bottom - top < window.innerHeight - 80
      if (place && (away || cut)) box.scrollIntoView?.({ behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: away ? "start" : "nearest" })
      box.querySelector<HTMLElement>("[data-back]")?.focus({ preventScroll: true })
    })
  }

  const save = async (what: FactChange): Promise<boolean> => {
    if (Object.keys(what).length === 0) return true
    setBusy(true)
    try {
      await askSettings(INVOICE_API, "PUT", bodyOf(what, data.invoice.vat))
      await onSaved()
      setChange((before) => Object.fromEntries(Object.entries(before).filter(([key, value]) => !(key in what) || what[key as keyof FactChange] !== value)) as FactChange)
      return true
    } catch (error) { toast.error(refusal(error)); return false } finally { setBusy(false) }
  }
  const press = async () => {
    if (!dirty) return void toast(t("nothing"))
    if (await save(real)) { toast.success(t("saved")); setOpen(null) }
  }
  const shut = () => {
    setOpen(null)
    if (!dirty) return
    const dropped = change
    setChange({})
    toast(t("dropped"), { duration: 8000, action: { label: t("undo"), onClick: () => { setChange(dropped); setOpen(open) } } })
  }

  const hasStamp = !!facts.companyStampUrl || (!may && data.invoice.pictures.hasStamp)
  const missing = waits(facts, hasStamp)
  const place: DrawPlace = (id, body, filled) => {
    if (!may) return filled ? <div className="px-2.5 py-2">{body}</div> : null
    if (!filled) return (
      <button type="button" data-crm-color-role="toggle" data-testid={`place-${id}`} aria-pressed={open === id} onClick={() => { setStep(null); go(id) }}
        className="flex min-h-[52px] w-full items-center gap-2 rounded-[11px] bg-[#fff8f3] px-3 py-2 text-left font-semibold text-[#a83e06] shadow-[inset_0_0_0_1.5px_#f0b48e] transition-colors hover:bg-[#fff0e6] focus-visible:outline-none focus-visible:shadow-[inset_0_0_0_2px_#c2500e] aria-pressed:shadow-[inset_0_0_0_2px_#c2500e]">
        <Plus aria-hidden className="h-[18px] w-[18px] shrink-0" />{t(`add.${id}`)}
      </button>
    )
    return (
      <button type="button" data-crm-color-role="toggle" data-testid={`place-${id}`} aria-pressed={open === id} onClick={() => { setStep(null); go(id) }} className={cn("group", PLACE, RIGHT.includes(id) && "@[420px]:text-right", id === "due" && "text-right", id === "card" && "w-auto")}>
        {body}
        <span aria-hidden className={cn("pointer-events-none absolute -top-2.5 rounded-full bg-[#c2500e] px-2.5 py-px text-[11.5px] font-bold text-white opacity-0 transition-opacity group-hover:opacity-100 group-aria-pressed:opacity-100", TAG[id] ?? "right-2")}>{t("change")}</span>
      </button>
    )
  }
  const seller = sellerOfFacts(facts)
  const sample = sampleInvoice(language, { number, terms: facts.defaultPaymentTerms, currency: facts.defaultCurrency, vat: vatOf(facts, data.invoice.vat), today: data.today })
  const pictures = {
    signature: facts.signerSignatureUrl, stamp: facts.companyStampUrl,
    missing: may && !facts.companyStampUrl ? <span className="inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-dashed border-[#e5ab86] px-2.5 py-1 text-[13px] font-semibold text-[#a83e06]"><Plus aria-hidden className="h-3.5 w-3.5" />{t("add.stamp")}</span> : undefined,
  }

  const value: Record<SheetPlace, string> = {
    company: facts.companyName.trim() || t("value.none"),
    bank: facts.bankAccount.trim() ? [facts.bankName.trim(), `…${facts.bankAccount.replace(/\s/g, "").slice(-6)}`].filter(Boolean).join(", ") : t("value.none"),
    vat: facts.payer === null ? t("value.vatAsk") : facts.payer ? t("value.vat", { rate: data.invoice.vat.rate || 18, currency: facts.defaultCurrency }) : t("value.noVat", { currency: facts.defaultCurrency }),
    due: daysOf(facts.defaultPaymentTerms) === 0 ? t("value.atOnce") : t("value.days", { days: daysOf(facts.defaultPaymentTerms) }),
    number,
    sign: !facts.signerName.trim() ? t("value.none") : hasStamp ? facts.signerName.trim() : t("value.noStamp", { name: facts.signerName.trim() }),
    note: facts.footerNote.trim() || facts.termsAndConditions.trim() || t("value.noNote"),
    card: !data.card.active ? t("value.cardOff") : data.card.test ? t("value.cardTest") : t("value.cardOn", { bank: PAYMENT_BANK }),
  }
  const row = (id: SheetPlace, go?: ReactNode) => <><span className="min-w-0"><b className="block text-[15px] font-semibold leading-snug">{t(`place.${id}`)}</b><small className={cn("block text-[13.5px] leading-snug [overflow-wrap:anywhere]", may && missing[id] ? "font-semibold text-amber-800 dark:text-amber-300" : "text-muted-foreground")}>{value[id]}</small></span>{go}</>

  return (
    <section className={HERO} data-testid="settings-invoice">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 p-3.5 @[760px]:p-6">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <div className="min-w-0 flex-[1_1_320px]">
            <h2 className="text-balance text-[25px] font-bold leading-[1.16] tracking-tight @[760px]:text-[27px]">{t(step !== null && step < 3 ? "desk.firstTitle" : "desk.title")}</h2>
            <p className="max-w-[62ch] text-[#dcc9ba]">{t(!may ? "desk.reader" : step !== null && step < 3 ? "desk.firstText" : "desk.text")}</p>
          </div>
          {may && (
            <div role="group" aria-label={t("desk.color")} className="flex flex-wrap items-center text-[14px] font-semibold text-[#dcc9ba]"><span className="mr-1.5">{t("desk.color")}</span>
              {SHEET_COLORS.map((one) => (
                <button key={one.id} type="button" data-crm-color-role="toggle" aria-label={t(`color.${one.id}`)} title={t(`color.${one.id}`)} aria-pressed={facts.accentColor === one.id} data-testid={`color-${one.id}`} disabled={busy}
                  onClick={() => { if (facts.accentColor === one.id) return; patch({ accentColor: one.id }); void save({ accentColor: one.id }).then((done) => { if (done) toast.success(t("saved")); else setChange(({ accentColor: _, ...rest }) => rest) }) }}
                  className="group grid h-10 w-10 place-items-center rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f]">
                  <i className="h-[22px] w-[22px] rounded-full ring-2 ring-white/25 group-aria-pressed:ring-[3px] group-aria-pressed:ring-[#fff8f1] group-aria-pressed:ring-offset-2 group-aria-pressed:ring-offset-[#3b2719]" style={{ background: sheetHex(one.id) }} />
                </button>
              ))}
            </div>
          )}
          <LanguageSwitch value={language} onChange={onLanguage} label={t("desk.language")} />
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 @[820px]:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] @[1080px]:grid-cols-[minmax(0,1.42fr)_minmax(0,1fr)]">
          <div className="relative grid justify-items-center @container @max-[819px]:order-last">
            {dirty && step === null && <span role="status" data-testid="unsaved" className="absolute -top-2.5 left-6 z-10 rounded-full bg-[#ffc46b] px-3 py-0.5 text-[12.5px] font-bold text-[#3d2503]">{t("unsaved")}</span>}
            <InvoiceSheet invoice={sample} seller={seller} place={place} pictures={pictures} payable={data.card.active} />
          </div>
          <div ref={panel} data-testid="ask-panel" className={cn("min-w-0 scroll-mb-4 scroll-mt-20 @container", step === null && open && FOOT.includes(open) && "@[820px]:self-end")}>
            {step !== null ? <FirstQuestions facts={facts} data={data} onChange={patch} onSave={() => save(real)} onAll={() => setStep(null)} step={step} onStep={setStep} />
              : open && may ? (
                <form className={ASK} data-testid={`ask-${open}`} onSubmit={(event) => { event.preventDefault(); if (open !== "card" && !busy) void press() }}>
                  <header className="flex min-h-10 items-center gap-1">
                    <button type="button" data-back aria-label={t("back")} className="-ml-2 grid h-10 w-10 shrink-0 place-items-center rounded-xl hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={shut}><ArrowLeft aria-hidden className="h-5 w-5" /></button>
                    <h3 className="text-[19px] font-bold leading-snug tracking-tight">{t(`place.${open}`)}</h3>
                  </header>
                  {open === "card" ? <CardAsk card={data.card} onDone={onSaved} /> : <PlaceQuestion place={open} facts={facts} data={data} number={number} onChange={patch} />}
                  <div className="flex flex-wrap items-center gap-2">
                    {open !== "card" && <Button type="submit" data-crm-accent="" className="h-12 !rounded-xl px-5 text-[15px]" disabled={busy} data-testid="ask-save">{busy && <Loader2 aria-hidden className="animate-spin motion-reduce:animate-none" />}{t("save")}</Button>}
                    <Button type="button" variant="ghost" className="h-12 !rounded-xl px-4 text-[15px]" data-testid="ask-close" onClick={shut}>{t("close")}</Button>
                  </div>
                </form>
              ) : (
                <div className={ASK} data-testid="place-list">
                  <h3 className="text-[19px] font-bold leading-snug tracking-tight">{t(may ? "list.title" : "list.readerTitle")}</h3>
                  {!may && <p className={NOTE}>{t("list.readerText")}</p>}
                  <ul className="-mx-2 divide-y">
                    {SHEET_PLACES.map((id) => (
                      <li key={id}>{may
                        ? <button type="button" data-testid={`list-${id}`} onClick={() => go(id)} className="grid min-h-[54px] w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-[13px] px-2 py-2 text-left transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{row(id, <Go />)}</button>
                        : <div className="min-h-[54px] px-2 py-2">{row(id)}</div>}</li>
                    ))}
                  </ul>
                </div>
              )}
          </div>
        </div>
      </div>
    </section>
  )
}
