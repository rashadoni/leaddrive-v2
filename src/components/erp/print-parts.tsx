"use client"

/**
 * «Печать» of a document (ERP card 037; rules D-1.1, D-41, D-42, B-901): the sheet speaks the language chosen for the paper, not the one of
 * the screen — the choice is this person's own and the browser remembers it. The sheet opens beside the page as a PDF.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"
import { useTranslations } from "next-intl"
import { Printer } from "lucide-react"
import { Segments } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { isReturnKind, type StockKind } from "@/lib/erp/documents"
import type { MoneyKind } from "@/lib/erp/money-documents"
import { printFormOf } from "@/lib/erp/print-forms"
import { isPrintLanguage, PRINT_LANGUAGES, type PrintLanguage } from "@/lib/erp/sum-words"
import { cn } from "@/lib/utils"

const KEY = "ld-erp-print-language", CHANGED = "ld-erp-print-language-changed"
const watch = (changed: () => void) => { window.addEventListener(CHANGED, changed); return () => window.removeEventListener(CHANGED, changed) }
const kept = (): PrintLanguage => { try { const was = window.localStorage.getItem(KEY); return isPrintLanguage(was) ? was : "az" } catch { return "az" } }
/** The language of the papers: Azerbaijani until this person chose another. */
export function usePrintLanguage(): [PrintLanguage, (next: PrintLanguage) => void] {
  const language = useSyncExternalStore(watch, kept, (): PrintLanguage => "az")
  return [language, useCallback((next: PrintLanguage) => { try { window.localStorage.setItem(KEY, next) } catch { /* it is asked again next time */ } window.dispatchEvent(new Event(CHANGED)) }, [])]
}
export function PrintLanguageSwitch() {
  const t = useTranslations("erpWork.print")
  const [language, setLanguage] = usePrintLanguage()
  return <Segments label={t("language")} value={language} onPick={setLanguage} testId="print-language" options={PRINT_LANGUAGES.map((key) => ({ key, name: t(`languages.${key}`) }))} />
}

const isCash = (kind: StockKind | MoneyKind): kind is "cash_in" | "cash_out" => kind === "cash_in" || kind === "cash_out"
/** The address of the sheet of a document; null — it has none. */
export function printAddress(kind: StockKind | MoneyKind, id: string, operation: string | null | undefined, language: PrintLanguage): string | null {
  if (!printFormOf(kind, operation)) return null
  return `/api/v1/${isCash(kind) ? "accounting/payments" : isReturnKind(kind) ? "warehouse/returns" : "warehouse/documents"}/${kind}/${encodeURIComponent(id)}/print/export?lang=${language}`
}

const GO = "font-semibold text-orange-800 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-orange-300"
/** The command «Печать»: two languages under one button. A document without a sheet has no such command. */
export function PrintCommand({ kind, id, operation, plain = false, tall = false }: {
  kind: StockKind | MoneyKind; id: string; operation?: string | null; /** In a row of a list: a link instead of a button. */ plain?: boolean; /** Beside the large buttons of the simple look. */ tall?: boolean
}) {
  const t = useTranslations("erpWork.print")
  const [, setLanguage] = usePrintLanguage()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (event: Event) => { if (event instanceof KeyboardEvent ? event.key === "Escape" : !box.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener("mousedown", away)
    document.addEventListener("keydown", away)
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", away) }
  }, [open])
  if (!printFormOf(kind, operation)) return null
  const choice = (one: PrintLanguage, className: string) => (
    <a key={one} role={plain ? undefined : "menuitem"} href={printAddress(kind, id, operation, one)!} target="_blank" rel="noopener" onClick={() => { setLanguage(one); setOpen(false) }} data-testid={`print-${one}`} className={className}>{t(`languages.${one}`)}</a>
  )
  // A list scrolls sideways and would cut a menu off: the languages stand in the row itself.
  if (plain && open) return <span ref={box} className="inline-flex gap-3" data-testid="print-menu">{PRINT_LANGUAGES.map((one) => choice(one, GO))}</span>
  return (
    <span ref={box} className="relative inline-flex" data-testid="print-command">
      {plain
        ? <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={GO} data-testid={`print-of-${id}`}>{t("print")}</button>
        : <Button type="button" variant="outline" className={cn(tall && "min-h-11 px-6 text-base")} aria-expanded={open} onClick={() => setOpen(!open)} data-testid="command-print"><Printer className="size-4" aria-hidden /> {t("print")}</Button>}
      {open && (
        <span className="absolute left-0 top-full z-30 mt-1 grid min-w-52 rounded-xl border bg-popover p-1.5 text-left shadow-lg max-sm:left-auto max-sm:right-0" role="menu" data-testid="print-menu">
          {PRINT_LANGUAGES.map((one) => choice(one, "flex min-h-10 items-center whitespace-nowrap rounded-lg px-3 text-sm font-semibold hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"))}
        </span>
      )}
    </span>
  )
}
